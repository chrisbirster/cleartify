package leads

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"time"
)

type row struct {
	Reference     string `json:"reference"`
	Site          string `json:"site"`
	FormID        string `json:"form_id"`
	SubmittedAt   string `json:"submitted_at"`
	Status        string `json:"status"`
	ExpectedOwner string `json:"expected_owner"`
	OwnerID       string `json:"owner_id"`
	Attempts      int    `json:"attempts"`
	CheckedAt     string `json:"checked_at"`
	Detail        string `json:"detail"`
}
type snapshot struct {
	Date        string         `json:"date"`
	GeneratedAt string         `json:"generated_at"`
	Counts      map[string]int `json:"counts"`
	Brief       Brief          `json:"brief"`
}
type report struct {
	snapshot
	Organization string    `json:"organization"`
	Workspace    string    `json:"workspace"`
	Role         string    `json:"role"`
	Demo         bool      `json:"demo"`
	Apps         []string  `json:"apps"`
	Rows         []row     `json:"rows"`
	Page         int       `json:"page"`
	Truncated    bool      `json:"truncated"`
	Archive      *snapshot `json:"archive,omitempty"`
}

func totals(ctx context.Context, tx *sql.Tx, scope string, day time.Time) (map[string]int, error) {
	counts := map[string]int{"total": 0, "pending": 0, "verified": 0, "unavailable": 0, "missing": 0, "unassigned": 0, "misrouted": 0, "ambiguous": 0}
	rows, err := tx.QueryContext(ctx, `SELECT status,COUNT(*) FROM lead_submissions WHERE scope=? AND submitted_at>=? AND submitted_at<? GROUP BY status`, scope, day.Unix(), day.AddDate(0, 0, 1).Unix())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var status string
		var count int
		if err = rows.Scan(&status, &count); err != nil {
			return nil, err
		}
		counts[status] = count
		counts["total"] += count
	}
	return counts, rows.Err()
}

func (s *Service) report(ctx context.Context, w *workspace, role string, day time.Time, page int) (report, error) {
	const pageSize = 200
	offset := (page - 1) * pageSize
	r := report{Page: page, Organization: w.Organization, Workspace: w.Name, Apps: w.Apps, Role: role, Demo: s.demo, Rows: []row{}}
	tx, err := s.store.DB.BeginTx(ctx, nil)
	if err != nil {
		return r, err
	}
	defer tx.Rollback()
	r.Date = day.Format(time.DateOnly)
	r.GeneratedAt = s.now().UTC().Format(time.RFC3339)
	r.Counts, err = totals(ctx, tx, w.Scope(), day)
	if err != nil {
		return r, err
	}
	if w.clear() {
		r.Brief = Advisor{}.Summarize(ctx, r.Counts)
		var raw string
		err = tx.QueryRowContext(ctx, `SELECT snapshot FROM lead_briefings WHERE scope=? ORDER BY day DESC LIMIT 1`, w.Scope()).Scan(&raw)
		if err == nil {
			if err = json.Unmarshal([]byte(raw), &r.Archive); err != nil {
				return r, err
			}
		} else if !errors.Is(err, sql.ErrNoRows) {
			return r, err
		}
	} else {
		r.Brief = Brief{Headline: "Clear is disabled for this workspace.", Actions: []string{}, Source: "off"}
	}
	rows, err := tx.QueryContext(ctx, `SELECT reference,site,form_id,submitted_at,status,expected_owner,owner_id,attempts,checked_at,detail
 FROM lead_submissions WHERE scope=? AND submitted_at>=? AND submitted_at<?
 ORDER BY submitted_at DESC,reference LIMIT ? OFFSET ?`, w.Scope(), day.Unix(), day.AddDate(0, 0, 1).Unix(), pageSize, offset)
	if err != nil {
		return r, err
	}
	defer rows.Close()
	for rows.Next() {
		var v row
		var submitted, checked int64
		if err = rows.Scan(&v.Reference, &v.Site, &v.FormID, &submitted, &v.Status, &v.ExpectedOwner, &v.OwnerID, &v.Attempts, &checked, &v.Detail); err != nil {
			return r, err
		}
		v.SubmittedAt = time.Unix(submitted, 0).UTC().Format(time.RFC3339)
		if checked > 0 {
			v.CheckedAt = time.Unix(checked, 0).UTC().Format(time.RFC3339)
		}
		r.Rows = append(r.Rows, v)
	}
	r.Truncated = r.Counts["total"] > offset+len(r.Rows)
	return r, rows.Err()
}

// Snapshot yesterday once, keeping the original evidence separate from
// live counts which can change after an operator rechecks a handoff.
func (s *Service) archive(ctx context.Context, w *workspace, now time.Time) error {
	day := now.UTC().Truncate(24*time.Hour).AddDate(0, 0, -1)
	date := day.Format(time.DateOnly)
	var seen int
	err := s.store.DB.QueryRowContext(ctx, `SELECT 1 FROM lead_briefings WHERE scope=? AND day=?`, w.Scope(), date).Scan(&seen)
	if err == nil {
		return nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	tx, err := s.store.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	counts, err := totals(ctx, tx, w.Scope(), day)
	tx.Rollback()
	if err != nil {
		return err
	}
	snap := snapshot{Date: date, GeneratedAt: now.UTC().Format(time.RFC3339), Counts: counts, Brief: Advisor{Model: w.Model}.Summarize(ctx, counts)}
	data, err := json.Marshal(snap)
	if err != nil {
		return err
	}
	_, err = s.store.DB.ExecContext(ctx, `INSERT INTO lead_briefings(scope,day,snapshot) VALUES(?,?,?) ON CONFLICT(scope,day) DO NOTHING`, w.Scope(), date, string(data))
	if err != nil {
		return err
	}
	return s.push(ctx, false)
}
