package leads

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/chrisbirster/cleartify/internal/database"
)

const configFixture = `[
 {"organization":"alpha","id":"climate","name":"Northwind",
  "apps":["Forms","Leads","Clear"],
  "members":[{"role":"operator","key_env":"LEADS_OPERATOR"},{"role":"viewer","key_env":"LEADS_VIEWER"}],
  "forms":[{"site":"northwind.example","form_id":"12","expected_owner":"81","key_env":"LEADS_SITE"}],
  "hubspot_token_env":"LEADS_CRM"},
 {"organization":"other","id":"climate","name":"South",
  "apps":["Forms","Leads"],
  "members":[{"role":"operator","key_env":"LEADS_OTHER"}],
  "forms":[{"site":"south.example","form_id":"12","expected_owner":"82","key_env":"LEADS_OTHER_SITE"}],
  "hubspot_token_env":"LEADS_OTHER_CRM"}
]`

func env(name string) string { return name + strings.Repeat("a", 32) }

func testStore(t *testing.T) *database.Store {
	t.Helper()
	store, err := database.Open(t.Context(), database.Config{Path: filepath.Join(t.TempDir(), "leads.db")})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { store.Close() })
	if err = store.Migrate(t.Context()); err != nil {
		t.Fatal(err)
	}
	return store
}
func fixture(t *testing.T) (*Service, *time.Time, demoDirectory) {
	t.Helper()
	s, err := New(t.Context(), testStore(t), strings.NewReader(configFixture), env)
	if err != nil {
		t.Fatal(err)
	}
	d := demoDirectory{}
	for _, w := range s.workspaces {
		w.crm = d
	}
	now := time.Date(2026, 12, 15, 0, 1, 0, 0, time.UTC)
	s.now = func() time.Time { return now }
	s.demo = true
	return s, &now, d
}
func TestBadConfig(t *testing.T) {
	for _, pair := range [][2]string{{"alpha", "../alpha"}, {"other\"", "alpha\""}, {"LEADS_SITE", "LEADS_VIEWER"}, {"LEADS_OTHER", "LEADS_OPERATOR"}, {"LEADS_CRM", "LEADS_OPERATOR"}, {"LEADS_OTHER_CRM", "LEADS_CRM"}, {"LEADS_OTHER_CRM", "PATH"}, {"viewer", "admin"}, {"Forms", "Clear"}, {"Leads", "Other"}, {"northwind.example", "a/b"}, {"81", "none"}, {"\"12\"", "\"abc\""}, {"expected_owner", "owner"}} {
		cfg := strings.Replace(configFixture, pair[0], pair[1], 1)
		if _, err := New(t.Context(), nil, strings.NewReader(cfg), env); err == nil {
			t.Errorf("accepted %v", pair)
		}
	}
	if _, err := New(t.Context(), nil, strings.NewReader(configFixture), func(string) string { return "" }); err == nil {
		t.Fatal("accepted missing credentials")
	}
}

const recheckBody = `{"reference":"` + hubSpotTestRef + `"}`

func receipt(at time.Time) string {
	return fmt.Sprintf(`{"reference":"%s","form_id":"12","submitted_at":"%s"}`, hubSpotTestRef, at.Format(time.RFC3339))
}
func request(t *testing.T, s *Service, token, path, body string, status int) report {
	t.Helper()
	method := "GET"
	if body != "" {
		method = "POST"
	}
	req := httptest.NewRequest(method, "/api/leads/"+path, strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+env("LEADS_"+token))
	req.Header.Set("Content-Type", "application/json")
	out := httptest.NewRecorder()
	s.Handler().ServeHTTP(out, req)
	if out.Code != status || out.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("%s %s: %d %s (want %d)", token, path, out.Code, out.Body.String(), status)
	}
	if strings.Contains(out.Body.String(), "LEADS_") {
		t.Fatal("response exposed credential config")
	}
	var data report
	if status == 200 && method == "GET" {
		if err := json.Unmarshal(out.Body.Bytes(), &data); err != nil {
			t.Fatal(err)
		}
	}
	return data
}
func TestIntakeAndWorkspaceIsolation(t *testing.T) {
	s, now, _ := fixture(t)
	in := receipt(*now)
	request(t, s, "INVALID", "report", "", 401)
	request(t, s, "SITE", "report", "", 403)
	request(t, s, "OPERATOR", "intake", in, 403)
	request(t, s, "VIEWER", "intake", in, 403)
	request(t, s, "VIEWER", "recheck", recheckBody, 403)
	request(t, s, "VIEWER", "report?date=2026-02-30", "", 400)
	for _, bad := range []string{in + "{}", strings.Replace(in, "12\"", "13\"", 1), strings.Replace(in, hubSpotTestRef, "invalid", 1), receipt(now.Add(-8 * 24 * time.Hour)), receipt(now.Add(time.Minute * 2)), strings.Replace(in, "{", `{"email":"test@example.org",`, 1), strings.Repeat(" ", 2049) + in} {
		request(t, s, "SITE", "intake", bad, 400)
	}
	request(t, s, "SITE", "intake", in, 201)
	request(t, s, "SITE", "intake", in, 200)
	request(t, s, "SITE", "intake", receipt(now.Add(-time.Second)), 409)
	r := request(t, s, "VIEWER", "report", "", 200)
	if len(r.Rows) != 1 || r.Rows[0].Status != "pending" || r.Rows[0].ExpectedOwner != "81" || r.Role != "viewer" {
		t.Fatal(r)
	}
	request(t, s, "OTHER", "recheck", recheckBody, 404)
	r = request(t, s, "OTHER", "report?organization=alpha", "", 200)
	if len(r.Rows) != 0 || r.Counts["total"] != 0 || r.Archive != nil || r.Brief.Source != "off" {
		t.Fatal(r)
	}
	request(t, s, "OTHER_SITE", "intake", in, 201)
	r = request(t, s, "OTHER", "report", "", 200)
	if r.Rows[0].ExpectedOwner != "82" {
		t.Fatal(r)
	}
}

func TestGraceRepairAndDailyHistory(t *testing.T) {
	s, now, d := fixture(t)
	ctx := t.Context()
	request(t, s, "SITE", "intake", receipt(now.Add(-2*time.Minute)), 201)
	d[hubSpotTestRef] = Match{}
	yesterday := "report?date=2026-12-14"
	s.sweep(ctx)
	r := request(t, s, "VIEWER", yesterday, "", 200)
	if r.Counts["pending"] != 1 || r.Archive != nil || r.Rows[0].Attempts != 1 {
		t.Fatal(r)
	}
	*now = now.Add(3 * time.Minute)
	s.sweep(ctx)
	r = request(t, s, "VIEWER", yesterday, "", 200)
	if r.Counts["missing"] != 1 || r.Rows[0].Attempts != 2 {
		t.Fatal(r)
	}
	*now = now.Add(6 * time.Minute)
	s.sweep(ctx)
	r = request(t, s, "VIEWER", "report", "", 200)
	if r.Counts["total"] != 0 || r.Archive == nil || r.Archive.Date != "2026-12-14" || r.Archive.Counts["missing"] != 1 {
		t.Fatal(r)
	}
	d[hubSpotTestRef] = Match{Count: 1, OwnerID: "81"}
	request(t, s, "OPERATOR", "recheck", recheckBody, 200)
	*now = now.Add(20 * time.Minute)
	s.sweep(ctx)
	r = request(t, s, "VIEWER", yesterday, "", 200)
	if r.Counts["verified"] != 1 || r.Rows[0].Attempts != 3 || r.Archive.Counts["missing"] != 1 {
		t.Fatal(r)
	}
	d[hubSpotTestRef] = Match{}
	request(t, s, "OPERATOR", "recheck", recheckBody, 200)
	r = request(t, s, "VIEWER", yesterday, "", 200)
	if r.Counts["unavailable"] != 1 || !strings.Contains(r.Rows[0].Detail, "Previously matched") {
		t.Fatal(r)
	}
}

type blockedCRM struct{}

func (blockedCRM) Lookup(context.Context, string) (Match, error) {
	return Match{}, ErrHubSpotRateLimited
}
func TestProviderBackoffAndAssignments(t *testing.T) {
	s, now, d := fixture(t)
	w := s.workspaces["alpha/climate"]
	request(t, s, "SITE", "intake", receipt(now.Add(-6*time.Minute)), 201)
	w.crm = blockedCRM{}
	request(t, s, "OPERATOR", "recheck", recheckBody, 200)
	request(t, s, "OPERATOR", "recheck", recheckBody, 429)
	*now = now.Add(time.Minute)
	if request(t, s, "VIEWER", "report?date=2026-12-14", "", 200).Counts["unavailable"] != 1 {
		t.Fatal("provider failure classified as a missed handoff")
	}
	w.crm = d
	for _, tt := range []struct {
		m      Match
		status string
	}{{Match{Count: 2}, "ambiguous"}, {Match{Count: 1}, "unassigned"}, {Match{Count: 1, OwnerID: "82"}, "misrouted"}, {Match{Count: 1, OwnerID: "81"}, "verified"}} {
		d[hubSpotTestRef] = tt.m
		request(t, s, "OPERATOR", "recheck", recheckBody, 200)
		r := request(t, s, "VIEWER", "report?date=2026-12-14", "", 200)
		if r.Counts[tt.status] != 1 || r.Rows[0].Status != tt.status {
			t.Fatal(r)
		}
	}
}
func TestDemoUsesRealStoreWithSyntheticDirectory(t *testing.T) {
	s, key, err := NewDemo(t.Context(), testStore(t))
	if err != nil {
		t.Fatal(err)
	}
	p, ok := s.registry.Resolve(key)
	if !ok || p.Role != "operator" {
		t.Fatal("no demo operator")
	}
	r, err := s.report(t.Context(), s.workspaces[p.Scope], p.Role, s.now().Truncate(24*time.Hour), 1)
	if err != nil || !r.Demo || r.Counts["total"] != 24 || r.Counts["verified"] != 20 || r.Archive == nil || r.Archive.Counts["total"] != 8 {
		t.Fatalf("demo failed %v %#v", err, r.Counts)
	}
}

func TestRoutingCanChangeAfterInitialMatch(t *testing.T) {
	s, now, d := fixture(t)
	w := s.workspaces["alpha/climate"]
	request(t, s, "SITE", "intake", receipt(*now), 201)
	d[hubSpotTestRef] = Match{Count: 1, OwnerID: "81"}
	if err := s.due(t.Context(), w); err != nil {
		t.Fatal(err)
	}
	first := request(t, s, "VIEWER", "report", "", 200)
	if first.Counts["verified"] != 1 {
		t.Fatal(first)
	}
	d[hubSpotTestRef] = Match{Count: 1, OwnerID: "99"}
	*now = now.Add(grace)
	if err := s.due(t.Context(), w); err != nil {
		t.Fatal(err)
	}
	last := request(t, s, "VIEWER", "report", "", 200)
	if last.Counts["misrouted"] != 1 || last.Rows[0].Attempts != 2 {
		t.Fatal(last)
	}
}

func TestReportPagesAndOptionalSchema(t *testing.T) {
	s, now, _ := fixture(t)
	ctx := t.Context()
	tx, err := s.store.DB.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	for i := 0; i < 201; i++ {
		ref := fmt.Sprintf("eb1b12de-2516-4cfe-8ab3-%012x", i)
		_, err := tx.ExecContext(ctx, `INSERT INTO lead_submissions(scope,reference,site,form_id,submitted_at,expected_owner,next_check)
   VALUES ('alpha/climate',?,'northwind.example','12',?,'81',1)`, ref, now.Unix())
		if err != nil {
			t.Fatal(err)
		}
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	if err := s.store.MigrateLeads(ctx); err != nil {
		t.Fatal(err)
	}
	request(t, s, "VIEWER", "report?page=-1", "", 400)
	first := request(t, s, "VIEWER", "report", "", 200)
	second := request(t, s, "VIEWER", "report?page=2", "", 200)
	if !first.Truncated || len(first.Rows) != 200 || second.Truncated || second.Counts["total"] != 201 || len(second.Rows) != 1 || second.Rows[0].Reference <= first.Rows[199].Reference {
		t.Fatal("incorrect report pagination")
	}
}
