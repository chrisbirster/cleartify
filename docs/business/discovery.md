# M0 · Will agencies pay to find missed inquiries?

**Status — 0 of 15 interviews completed.** This is a research plan. The price and decision thresholds are hypotheses.

Interview one person at each of 15 independent agencies managing at least one active WordPress site with Gravity Forms feeding HubSpot. Include the person who investigates delivery failures or controls the maintenance budget. Recruit five agencies each managing 1–4, 5–19 and 20+ sites on this stack. Include agencies that have never reported a problem.

## A 20-minute interview

Ask the agency to keep its systems on its own screen. Explain that you only need counts and descriptions of the process. Skip anything they cannot share.

1. **Workflow, 3 minutes.** Walk me through the last quote request from form submission to sales assignment. How do you know who should get it? How long should delivery and assignment take?
2. **Recent evidence, 7 minutes.** In the last 90 days, when did the form say success but sales couldn't find the request or the right person didn't get it? How did you discover it? What did you check? If nothing went wrong, how did you verify delivery?
3. **Cost, 4 minutes.** Who handled the investigation? How much time did it take? How many hours did you spend last month checking or fixing handoffs across these sites? Which tools do you already pay for? What did they miss?
4. **Feasibility, 3 minutes.** Could you get permission to match a submission reference against a HubSpot record and check its assigned owner? What would block that? Who would act on an exception?
5. **Price test, 3 minutes.** Only now describe a daily list of missing, unassigned or misrouted inquiries, with evidence for each and a way to verify a fix. Ask, “At $249 per agency per month, what would this replace? Who would approve it? Would you set a date to review a pilot at that price?” Record the concrete next step or reason for declining. This conversation makes no commitment to deliver or charge.

## What counts as evidence

Ask the agency to compare its own entry history, CRM records and routing rules. Count an agency once if it confirms at least one genuine inquiry that should have synced but was missing, unassigned or assigned to the wrong owner after the agreed grace period. Exclude spam, test entries, intentionally filtered leads and updates correctly merged into an existing contact. A failed lookup or an unverified story stays unknown.

Use a **private copy** of [interviews.csv](interviews.csv). Keep the repository template empty. Never collect names, contact details, client identifiers, submission references, form contents, screenshots, exports or credentials. Leave unknown quantities blank. Enter zero only when confirmed.

| Column | Allowed entries |
| --- | --- |
| slot | Preassigned anonymous code, one per qualified agency |
| site_band | small (1–4), medium (5–19), large (20+) |
| role | operator, buyer, both |
| evidence_90d | missing, unassigned, misrouted, multiple, none, unknown |
| confirmed_incidents_90d | Count of distinct qualifying inquiries |
| check_fix_hours_last_month | Aggregate hours across these sites |
| access_feasible | yes, no, unknown |
| price_249 | dated_review, interested, declined, unknown |
| blocker | cost, access, coverage, workload, no_pain, other, none |
| complete | yes once all five topics were covered |

Use `dated_review` only if a budget holder agrees to a specific pilot review date at the stated price. Interest alone does not count. Keep scheduling information outside this tracker.

## Decision after 15 qualified interviews

Count agencies, never individual sites. Finish all three site bands before making a decision. Fix these thresholds before the first interview.

- **Test a paid pilot** if at least 8 agencies confirm an incident, at least 5 of those spend 2+ hours a month checking or fixing handoffs, and at least 3 of the agencies meeting both conditions have feasible access and a dated buyer review.
- **Revise the offer** if 5 or more agencies confirm an incident but the pilot criteria fail. Use the most frequent blocker to change one assumption and run another interview round.
- **Pause this use case** if fewer than 5 confirm an incident. If missing evidence drove the result, improve verification before drawing conclusions about demand.

These interviews measure buying intent. Only actual paid pilots and renewals can establish willingness to pay.
