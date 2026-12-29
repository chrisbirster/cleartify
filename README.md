# Cleartify

The first live module is Forms. Owners create and edit drafts, preview desktop and mobile layouts, publish public links, and review answers in their own workspace. Unpublishing closes a form and keeps earlier submissions, including the labels shown at the time. Leads, Forge and third-party connections are examples in the separate in-memory demo. The previous assistant concept is preserved in [the project history](docs/assistant-concept.md).

## Run locally

Use Node 24 and npm.

```sh
npm ci
npm test
npm run db:local
npm run dev
```

Open http://127.0.0.1:8787/ or /demo. The local email binding does not deliver production email. Tests use SQLite and an in-memory mailbox. There is no production test login. Run `npx wrangler deploy --dry-run` to check the Worker bundle and bindings.

## Cloudflare

- Cloudflare Workers Builds deploys the root of `main` to the `cleartify` Worker after `npm test` passes. The deploy command is `npx wrangler deploy`. The Worker serves `public/` and the same-origin API.
- The `DB` binding uses the dedicated `cleartify-forms` D1 database. Apply `npm run db:remote` once for an empty environment. The initial schema uses additive `IF NOT EXISTS` statements. Keep later migrations separate.
- The production custom domain is `cleartify.com`, managed in Workers & Pages. The Worker redirects HTTP links to `https://cleartify.com`, keeping the path and query string. Account operations and submissions require the canonical origin. Only the root domain is connected.
- Verify the sending domain in Cloudflare Email Service and enable sending to the intended recipients. The `EMAIL` binding sends only from `login@cleartify.com`. Keep credentials in Cloudflare. Production links must never be pasted into issues, logs, or chat.
- `GET /api/health` checks the database schema. It does not confirm delivery. Test sign-in with an approved mailbox, confirm the link and check that a second use fails. Publish a disposable form, submit in a separate browser profile, then unpublish and verify the response remains private.

## Data and limits

Sign-in links expire after 15 minutes. Opening the link alone has no side effects. A confirmation POST consumes the link, invalidates outstanding links to that address, and sets a seven-day secure session cookie. D1 stores token digests. An hourly trigger clears expired rows. Sign-out revokes the session immediately.

The first release has one owner per account. Each form supports up to 20 questions. Public forms accept short or long text, email, phone, and dropdown answers. Treat public links as shareable. Forms and answers persist in D1 until removed by the operator. Avoid sensitive data. Billing, team invitations and external CRM writes are outside this release.

DM Sans is distributed under the [SIL Open Font License](public/OFL.txt).
