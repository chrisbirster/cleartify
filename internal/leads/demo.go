package leads

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"time"

	"github.com/chrisbirster/cleartify/internal/business"
	"github.com/chrisbirster/cleartify/internal/database"
)

type demoDirectory map[string]Match

func (d demoDirectory) Lookup(_ context.Context, ref string) (Match, error) {
	match, ok := d[ref]
	if !ok {
		return Match{}, ErrHubSpotUnavailable
	}
	return match, nil
}

// NewDemo is for the separate disposable loopback command only. The pilot
// server cannot select this directory via config or request parameters.
func NewDemo(ctx context.Context, db *database.Store) (*Service, string, error) {
	directory := demoDirectory{}
	forms := []form{
		{"northwind.example", "12", "1042", "LEADS_ROOF"},
		{"evergreen.example", "8", "1085", "LEADS_LAWN"},
		{"summit.example", "3", "1026", "LEADS_AIR"},
	}
	w := workspace{Workspace: business.Workspace{Organization: "cedar", ID: "studio", Name: "Cedar Studio", Apps: []string{"Forms", "Leads", "Clear"}, Members: []business.Member{{Role: "operator", KeyEnv: "LEADS_OPERATOR"}}}, Forms: forms, crm: directory}
	var key string
	s, err := configure(ctx, db, []workspace{w}, func(name string) string {
		var b [24]byte
		rand.Read(b[:])
		value := hex.EncodeToString(b[:])
		if name == "LEADS_OPERATOR" {
			key = value
		}
		return value
	})
	if err != nil {
		return nil, "", err
	}
	now := time.Now().UTC().Truncate(24 * time.Hour).Add(17 * time.Hour)
	s.demo = true
	s.now = func() time.Time { return now }
	// Freeze time in the fixture so the assignment window is reproducible.
	for i := 0; i < 32; i++ {
		f := forms[i%len(forms)]
		ref := fmt.Sprintf("%08x-4411-454c-8561-%012x", uint32(i+1)*2654435761, i+1)
		at := now.Add(-time.Duration(i*17+1) * time.Minute)
		if i >= 24 {
			at = at.Add(-12 * time.Hour)
		}
		in := submission{Reference: ref, FormID: f.FormID, SubmittedAt: at}
		if _, err = s.record(ctx, w.Scope(), f, in); err != nil {
			return nil, "", err
		}
		correct := Match{Count: 1, OwnerID: f.ExpectedOwner}
		switch i {
		case 0, 3, 28:
			directory[ref] = Match{}
		case 2, 26:
			directory[ref] = Match{Count: 1}
		case 6:
			directory[ref] = Match{Count: 1, OwnerID: "1127"}
		default:
			directory[ref] = correct
		}
		if err = s.check(ctx, &w, ref, false); err != nil {
			return nil, "", err
		}
		directory[ref] = correct // simulate a repaired handoff on operator recheck
	}
	if err = s.archive(ctx, &w, now); err != nil {
		return nil, "", err
	}
	return s, key, nil
}
