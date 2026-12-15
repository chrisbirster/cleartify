package database

import "context"

// The scope is the immutable organization/workspace key from the registry.
// No contact details, form answers, workspace keys or CRM tokens are stored.
var businessSchema = []string{
	`CREATE TABLE IF NOT EXISTS lead_submissions (
    scope TEXT NOT NULL, reference TEXT NOT NULL, site TEXT NOT NULL, form_id TEXT NOT NULL,
    submitted_at INTEGER NOT NULL, expected_owner TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN
        ('pending','verified','missing','unassigned','misrouted','ambiguous','unavailable')),
    checked_at INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0,
    owner_id TEXT NOT NULL DEFAULT '', matched_at INTEGER NOT NULL DEFAULT 0,
    next_check INTEGER NOT NULL, detail TEXT NOT NULL DEFAULT 'Waiting for the first HubSpot check.',
    PRIMARY KEY(scope, reference)
 )`,
	`CREATE INDEX IF NOT EXISTS lead_due ON lead_submissions(scope,next_check)`,
	`CREATE INDEX IF NOT EXISTS lead_by_date ON lead_submissions(scope,submitted_at DESC)`,
	`CREATE TABLE IF NOT EXISTS lead_briefings (
    scope TEXT NOT NULL, day TEXT NOT NULL, snapshot TEXT NOT NULL,
    PRIMARY KEY(scope,day)
 )`,
}

// MigrateLeads installs the additive pilot tables only after workspace
// validation. This leaves the existing Clear schema version untouched.
func (s *Store) MigrateLeads(ctx context.Context) error {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, stmt := range businessSchema {
		if _, err = tx.ExecContext(ctx, stmt); err != nil {
			return err
		}
	}
	if err = tx.Commit(); err != nil {
		return err
	}
	return s.Push(ctx)
}
