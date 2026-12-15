// Package leads reconciles Gravity Forms receipts with a read-only CRM.
// No credentials or workspace selectors are accepted in the request body.
package leads

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/chrisbirster/cleartify/internal/business"
	"github.com/chrisbirster/cleartify/internal/database"
)

type Match struct {
	Count              int
	ContactID, OwnerID string
}
type directory interface {
	Lookup(context.Context, string) (Match, error)
}

type form struct {
	Site          string `json:"site"`
	FormID        string `json:"form_id"`
	ExpectedOwner string `json:"expected_owner"`
	KeyEnv        string `json:"key_env"`
}
type workspace struct {
	business.Workspace
	Forms    []form `json:"forms"`
	TokenEnv string `json:"hubspot_token_env"`
	Model    string `json:"ollama_model"`
	crm      directory
}

func (w *workspace) clear() bool { return slices.Contains(w.Apps, "Clear") }

type Service struct {
	store      *database.Store
	registry   business.Registry
	workspaces map[string]*workspace
	now        func() time.Time
	demo       bool

	// Serialize checks across all workspaces on this single-writer pilot.
	pushMu    sync.Mutex
	retryPush bool
	checkMu   sync.Mutex
	nextCall  time.Time
	blocked   map[string]time.Time
}

var (
	referencePattern = regexp.MustCompile("^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$")
	formIDPattern    = regexp.MustCompile("^[1-9][0-9]{0,15}$")
	sitePattern      = regexp.MustCompile("^[a-z0-9][a-z0-9.-]{0,126}$")
)

func decode(src io.Reader, v any) error {
	d := json.NewDecoder(src)
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		return err
	}
	if d.Decode(new(any)) != io.EOF {
		return errors.New("extra content")
	}
	return nil
}

func New(ctx context.Context, store *database.Store, config io.Reader, getenv func(string) string) (*Service, error) {
	var settings []workspace
	if err := decode(config, &settings); err != nil || len(settings) == 0 {
		return nil, errors.New("invalid or empty lead workspace list")
	}
	return configure(ctx, store, settings, getenv)
}

func configure(ctx context.Context, store *database.Store, settings []workspace, getenv func(string) string) (*Service, error) {
	s := &Service{store: store, workspaces: map[string]*workspace{}, now: time.Now, blocked: map[string]time.Time{}}
	for i := range settings {
		w := &settings[i]
		if err := s.registry.Register(w.Workspace, getenv); err != nil {
			return nil, err
		}
		if len(w.Forms) == 0 {
			return nil, errors.New("workspace requires at least one source form")
		}
		sources := map[string]bool{}
		for _, f := range w.Forms {
			source := f.Site + "/" + f.FormID
			if sources[source] || !sitePattern.MatchString(f.Site) || !formIDPattern.MatchString(f.FormID) || !hubSpotID.MatchString(f.ExpectedOwner) {
				return nil, errors.New("invalid or duplicate source or expected owner")
			}
			sources[source] = true
			if err := s.registry.AddSource(w.Scope(), source, business.Secret(getenv, f.KeyEnv)); err != nil {
				return nil, err
			}
		}
		if w.Model != "" && (!w.clear() || !localModel.MatchString(w.Model) || strings.Contains(strings.ToLower(w.Model), "cloud")) {
			return nil, errors.New("invalid local Clear model configuration")
		}
		s.workspaces[w.Scope()] = w
	}
	// Do not share a portal credential across workspaces or use it as an access key.
	used := map[string]bool{}
	for _, w := range s.workspaces {
		if w.crm != nil {
			continue
		}
		token := business.Secret(getenv, w.TokenEnv)
		if _, exists := s.registry.Resolve(token); exists || used[token] || !hubSpotBearer.MatchString(token) {
			return nil, errors.New("missing, invalid or reused HubSpot token")
		}
		used[token] = true
		w.crm = HubSpot{Token: token}
	}
	if err := store.MigrateLeads(ctx); err != nil {
		return nil, errors.New("workspace schema unavailable")
	}
	return s, nil
}

type submission struct {
	Reference   string    `json:"reference"`
	FormID      string    `json:"form_id"`
	SubmittedAt time.Time `json:"submitted_at"`
}

var errInvalid = errors.New("invalid receipt")
var errConflict = errors.New("conflicting retry")

func (s *Service) record(ctx context.Context, scope string, f form, in submission) (bool, error) {
	now := s.now().UTC()
	at := in.SubmittedAt
	if !referencePattern.MatchString(in.Reference) || in.FormID != f.FormID || at.After(now.Add(time.Minute)) || at.Before(now.Add(-7*24*time.Hour)) {
		return false, errInvalid
	}
	result, err := s.store.DB.ExecContext(ctx, `INSERT INTO lead_submissions
 (scope,reference,site,form_id,submitted_at,expected_owner,next_check) VALUES (?,?,?,?,?,?,?)
 ON CONFLICT(scope,reference) DO NOTHING`, scope, in.Reference, f.Site, in.FormID, at.Unix(), f.ExpectedOwner, now.Unix())
	if err != nil {
		return false, err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return false, err
	}
	if n == 0 {
		var site, id string
		var t int64
		if err = s.store.DB.QueryRowContext(ctx, `SELECT site,form_id,submitted_at FROM lead_submissions WHERE scope=? AND reference=?`, scope, in.Reference).Scan(&site, &id, &t); err != nil {
			return false, err
		}
		if site != f.Site || id != in.FormID || t != at.Unix() {
			return false, errConflict
		}
	}
	// Retry the remote push even when the first local commit succeeded but sync failed.
	return n == 1, s.push(ctx, false)
}

// A completed receipt check may be the last write of the day. Recover
// from failed replica syncs even when no further receipts arrive.
func (s *Service) push(ctx context.Context, retryOnly bool) error {
	s.pushMu.Lock()
	defer s.pushMu.Unlock()
	if retryOnly && !s.retryPush {
		return nil
	}
	err := s.store.Push(ctx)
	s.retryPush = err != nil
	return err
}
