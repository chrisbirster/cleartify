# Cleartify Leads pilot

A WordPress agency needs to know whether a real quote request reached the expected HubSpot owner. Cleartify records a separate receipt for each form submission, looks for its reference in the CRM and shows the evidence to the agency. Nothing here sends messages to prospects, edits contacts, charges anyone or deploys software.

## Try the local demo

Use Go 1.26.1 and Node 24 from the repository root.

```sh
npm ci
npm run demo:leads
```

Open [the lead monitor](http://127.0.0.1:8096/leads) and enter the temporary operator key printed by the command. This runs the built Solid SPA with a disposable local Turso database and a simulated directory. It ignores production settings, uses the current UTC date at 17:00 and never calls an external CRM or AI model.

![Cleartify Leads demo with three inquiries to review](lead-monitor.png)

1. Confirm 24 sample inquiries, 20 verified, three needing review and one pending.
2. Choose **Needs review**. Expand the wrong-owner row and compare the expected and observed IDs. Copy the reference if you want to look it up again.
3. Choose **Recheck**. The demo simulates a corrected assignment. The verified count increases to 21 and two exceptions remain. In the pilot a recheck only reads the CRM.
4. Open **Last daily briefing**, then choose the previous day. The archived summary is fixed at generation time. The date selector shows live status for the eight receipts submitted that day.
5. Sign out. Refreshing also removes the workspace key from the app. Stop the command to end the demo.

## Milestones in the business track

These milestones are independent of the earlier social assistant roadmap. The existing home page, sessions, social profiles and protocols stay in place.

| Milestone | Implemented | Remaining evidence or limitation |
| --- | --- | --- |
| M0 · Discovery | [Interview guide and decision rules](discovery.md) and [15 empty slots](interviews.csv) | 0 interviews. Pricing and demand are unvalidated. |
| M1 · Platform | Organization and workspace registry, scoped keys, roles and enabled applications | Operator-provisioned pilot. Self-service team administration is outside this build. |
| M2 · Forms | [Gravity Forms plugin](../../integrations/wordpress/README.md), source registry and retry-safe receipt API | One existing form per WordPress installation. No drag-and-drop form builder. Test a real staging feed and cron. |
| M3 · CRM | Read-only HubSpot contact search by submission UUID | Confirm mapping and scope against a test portal. |
| M4 · Monitoring | Assignment checks, five-minute grace period, scheduled retries, operator rechecks and daily views | One expected owner per form. Dynamic routing and sales response tracking are outside the pilot. |
| M5 · Clear | Daily in-app snapshot, live rule-based explanation and optional local AI to prioritize an investigation | Verify a local model before relying on AI. No email or SMS delivery. |

## Configure a test workspace

Use an isolated database and synthetic contacts until an agency has authorized the integration. The API mounts no business routes and installs no business tables unless `LEADS_CONFIG_FILE` is set. An empty or invalid file fails startup. Existing Clear startup settings still apply.

1. Copy [workspaces.example.json](workspaces.example.json) outside the checkout. Assign one stable organization slug and workspace ID per client portal. Never reuse that pair for another client. It owns the historical receipts and reports. Each workspace uses its own HubSpot credential. Add more objects to the array for more clients.
2. Set `LEADS_CONFIG_FILE` to the absolute file path. Supply each named secret separately through the process environment. Use a different `openssl rand -hex 32` value per member and per source. Keep `APP_SECRET` separate. Keys have 32–128 characters using letters, digits, underscores and hyphens. Replace an environment value and restart to rotate a key. Coordinate pending WordPress retries before rotating.
3. Set `LEADS_ROOF_HUBSPOT` to a test portal private app token with `crm.objects.contacts.read`. Set the expected numeric owner ID and the site and form ID. [Connect the WordPress plugin](../../integrations/wordpress/README.md) using only the form key. Configure an unconditional feed that maps the generated hidden value to `cleartify_submission_id`. Keep any notification automations off in the test portal.
4. Launch the existing API with `go run ./cmd/cleartify`. Use `npm run build` and serve `dist` with a single-page fallback to `index.html` for `/leads`. Proxy `/api/leads/` on that same origin to the API. Use HTTPS for any non-loopback traffic and redact Authorization headers in all proxies. Use one writer process. Remote Turso replication has not been tested for this pilot.
5. Sign in with a viewer or operator key. Test the staging checklist below. Keep unneeded features off. To disable, remove `LEADS_CONFIG_FILE` and restart. The additive tables remain for review. Secure backups and decide deletion and retention before collecting real records.

## Handoff rules

The app stores a UUID, site, form number, organization/workspace scope, timestamps, expected and observed owner IDs, status and fixed diagnostics. WordPress and HubSpot retain the actual form contents. Treat references and owner IDs as private. The same reference retried with the same form and time is a no-op. A conflicting replay receives HTTP 409. A valid receipt must be no more than seven days old or one minute in the future.

The worker polls at startup and every 30 seconds with at most 12 due rows per workspace per pass. [HubSpot search](https://developers.hubspot.com/docs/api-reference/latest/crm/objects/contacts/search/search-contacts) is read-only. The worker spaces API calls by at least 260 ms, pauses a rate-limited workspace for one minute, and rechecks early matches after the five-minute assignment window. Unresolved checks are retried about every 15 minutes through the first day. An operator can recheck later.

| Evidence | Display |
| --- | --- |
| Waiting for a check or allowing the sync to settle | Pending |
| Exactly one match and the expected owner | Verified |
| No match after the grace period | Unconfirmed |
| One match without an owner or with a different owner | No owner or Wrong owner |
| More than one match | Multiple matches |
| Provider failure, inconclusive response or a previously matched reference disappeared | Check unavailable |

Repeated inquiries can overwrite a contact's reference. Delayed indexing, a mapping error or an intentional merge can also explain an unconfirmed result. Inspect the original entry and CRM history before drawing conclusions. The monitor cannot see submissions lost before the plugin records a receipt. An empty report alone cannot establish that forms are healthy.

## API and briefings

All endpoints require `Authorization: Bearer <key>`. Use `Content-Type: application/json` on POST. The registry determines scope from the key alone.

| Method | Role | Path and input |
| --- | --- | --- |
| POST | One form | `/api/leads/intake` with `reference`, `form_id` and `submitted_at` as in the plugin guide |
| GET | Viewer or operator | `/api/leads/report?date=2026-12-14&page=1`, UTC date defaults to today. Up to 200 rows per page with full-day counts. |
| POST | Operator | `/api/leads/recheck` with `{"reference":"<UUID>"}`. Read the refreshed status after the request. |

Clear saves the previous UTC day's snapshot on the first sweep after 00:10 UTC and exposes the latest snapshot in the report. A restarted process catches up for yesterday only. A live report always uses deterministic counts and recommendations. Remove `Clear` from the app list to disable the briefing. Forms and Leads must remain enabled together.

For optional prioritization, configure a locally installed GGUF model such as `qwen2.5:3b` in `ollama_model` on that workspace. Run Ollama on loopback port 11434 with `OLLAMA_NO_CLOUD=1`. Only exception counts are provided after local model checks. The model chooses an observed exception class. The application supplies the corresponding investigation step. Invalid results and timeouts fall back to rules. External actions and arbitrary model prose are never executed.

## Verification

```sh
go test -p 1 ./...
go test -race ./internal/leads
npm run build
php integrations/wordpress/tests/smoke.php
```

In a test portal, verify a correct handoff, an unassigned contact, an incorrect owner, an overwritten reference and a deliberately delayed sync using synthetic data. Confirm a viewer cannot recheck, a second workspace cannot see the records, a corrected owner clears the exception and the previous daily snapshot stays unchanged. Compare the saved Gravity Forms entries against the receipt count after a failed delivery. Verify WP-Cron retries and replica recovery separately before any customer use.
