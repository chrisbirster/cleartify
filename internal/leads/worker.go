package leads

import (
	"context"
	"errors"
	"log/slog"
	"time"
)

const grace = 5 * time.Minute

var errBusy = errors.New("CRM check busy")

// A contact's reference can change on a subsequent form fill. Keep evidence
// of earlier matches and never classify a failed provider call as absence.
func classify(m Match, err error, expected string, matched, beforeDeadline bool) (string, string) {
	switch {
	case err != nil:
		return "unavailable", "HubSpot could not confirm this check. Review the connection and retry."
	case m.Count > 1:
		return "ambiguous", "Several contacts matched this reference. Check the CRM for duplicates."
	case m.Count == 0 && matched:
		return "unavailable", "Previously matched. Check the contact history for a newer submission."
	case m.Count == 1 && m.OwnerID == expected:
		return "verified", "HubSpot matched this reference and the expected owner."
	case beforeDeadline:
		return "pending", "Allow five minutes from submission for indexing and assignment."
	case m.Count == 0:
		return "missing", "No matching reference. Check the feed, field mapping and repeat inquiries."
	case m.OwnerID == "":
		return "unassigned", "Matched one contact without an assigned owner."
	default:
		return "misrouted", "The assigned owner differs from the expected owner at intake."
	}
}

func (s *Service) check(ctx context.Context, w *workspace, ref string, automatic bool) error {
	if !s.checkMu.TryLock() {
		return errBusy
	}
	defer s.checkMu.Unlock()
	var expected string
	var matched, submitted, due int64
	err := s.store.DB.QueryRowContext(ctx, `SELECT expected_owner,matched_at,submitted_at,next_check
 FROM lead_submissions WHERE scope=? AND reference=?`, w.Scope(), ref).Scan(&expected, &matched, &submitted, &due)
	if err != nil {
		return err
	}
	now := s.now().UTC()
	if automatic && (due == 0 || due > now.Unix()) {
		return nil
	}
	if now.Before(s.blocked[w.Scope()]) {
		return errBusy
	}
	if delay := time.Until(s.nextCall); delay > 0 {
		select {
		case <-time.After(delay):
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	if !s.demo {
		s.nextCall = time.Now().Add(260 * time.Millisecond)
	}
	m, lookupErr := w.crm.Lookup(ctx, ref)
	if ctx.Err() != nil {
		return ctx.Err()
	}
	now = s.now().UTC()
	if errors.Is(lookupErr, ErrHubSpotRateLimited) {
		s.blocked[w.Scope()] = now.Add(time.Minute)
	}
	submittedAt := time.Unix(submitted, 0)
	deadline := submittedAt.Add(grace)
	status, detail := classify(m, lookupErr, expected, matched > 0, now.Before(deadline))
	var next int64
	switch {
	// Recheck even an early success once assignment rules have settled.
	case now.Before(deadline) && lookupErr == nil:
		next = deadline.Unix()
	case status != "verified" && now.Sub(submittedAt) < 24*time.Hour:
		next = now.Add(15 * time.Minute).Unix()
	}
	if lookupErr == nil && m.Count == 1 {
		matched = now.Unix()
	}
	_, err = s.store.DB.ExecContext(ctx, `UPDATE lead_submissions SET
 status=?,detail=?,owner_id=?,checked_at=?,attempts=attempts+1,matched_at=?,next_check=?
 WHERE scope=? AND reference=?`, status, detail, m.OwnerID, now.Unix(), matched, next, w.Scope(), ref)
	if err != nil {
		return err
	}
	return s.push(ctx, false)
}

// Close the cursor before performing network I/O or writing to the store.
func (s *Service) due(ctx context.Context, w *workspace) error {
	rows, err := s.store.DB.QueryContext(ctx, `SELECT reference FROM lead_submissions
 WHERE scope=? AND next_check>0 AND next_check<=? ORDER BY next_check,reference LIMIT 12`, w.Scope(), s.now().Unix())
	if err != nil {
		return err
	}
	defer rows.Close()
	var refs []string
	for rows.Next() {
		var ref string
		if err = rows.Scan(&ref); err != nil {
			return err
		}
		refs = append(refs, ref)
	}
	if err = rows.Err(); err != nil {
		return err
	}
	for _, ref := range refs {
		if err = s.check(ctx, w, ref, true); errors.Is(err, errBusy) {
			break
		} else if err != nil {
			return err
		}
	}
	return nil
}

func (s *Service) sweep(ctx context.Context) {
	if err := s.push(ctx, true); err != nil && ctx.Err() == nil {
		slog.Warn("lead sync retry deferred")
	}
	for _, w := range s.workspaces {
		if ctx.Err() != nil {
			return
		}
		if err := s.due(ctx, w); err != nil && ctx.Err() == nil {
			slog.Warn("lead reconciliation deferred")
		}
		if w.clear() {
			now := s.now().UTC()
			// Allow final submissions of the day to clear their assignment window.
			if now.Sub(now.Truncate(24*time.Hour)) >= 10*time.Minute {
				if err := s.archive(ctx, w, now); err != nil && ctx.Err() == nil {
					slog.Warn("daily lead briefing deferred")
				}
			}
		}
	}
}

func (s *Service) Run(ctx context.Context) {
	tick := time.NewTicker(30 * time.Second)
	defer tick.Stop()
	for {
		s.sweep(ctx)
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}
