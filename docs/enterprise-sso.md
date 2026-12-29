# Enterprise sign-in

Cleartify uses the WorkOS [standalone SSO API](https://workos.com/docs/sso) with its existing D1 accounts. Users start at [Sign in](https://cleartify.com/signin) and select **Continue with SSO**. Each account retains its own forms, submissions and billing. Organization membership does not give a user access to another user's data.

## Configure one environment

1. Apply `migrations/sso.sql` to an existing database before deploying the Worker. A new database gets the same tables from `schema.sql`. Check `/api/health` for database readiness. This endpoint does not call WorkOS.
2. Use a dedicated WorkOS environment for Cleartify. Register the exact production redirect URI `https://cleartify.com/api/auth/sso/callback`. Use a separate staging environment with the local URI `http://127.0.0.1:8787/api/auth/sso/callback` for the default local server. Keep the configured Worker origin, login origin and registered URI consistent.
3. Store matching `WORKOS_CLIENT_ID` and `WORKOS_API_KEY` as encrypted Worker secrets. Use Cloudflare's Worker settings or the interactive commands below. Keep keys out of source, chat, screenshots and shell history. For local testing use the ignored `.dev.vars` with staging values only.
4. Configure a SAML 2.0 or OpenID Connect connection for the customer's organization. Have their IT administrator restrict assignments to authorized users and supply each user's exact work email. Confirm domain control with a DNS challenge or other independent proof. WorkOS [treats domains added manually in the dashboard as verified](https://workos.com/docs/sso/domains). Keep its domain restrictions enabled. Never enroll a public mailbox service, shared domain or wildcard.

```sh
npx wrangler d1 execute cleartify-forms --remote --file=migrations/sso.sql
npx wrangler secret put WORKOS_CLIENT_ID
npx wrangler secret put WORKOS_API_KEY
```

## Run the WorkOS sandbox

Use the [WorkOS test identity provider](https://workos.com/docs/sso/test-sso) with the staging redirect URI above. Copy the staging values from the same project into the ignored `.dev.vars` file in the repository root. Replace each placeholder locally.

```dotenv
WORKOS_API_KEY=sk_test_REPLACE
WORKOS_CLIENT_ID=client_REPLACE
WORKOS_TEST_ORGANIZATION=org_REPLACE
WORKOS_TEST_CONNECTION=conn_REPLACE
```

Run `npm run dev:sso`. The command checks the test organization, connection and verified domain with WorkOS and initializes a separate local D1 database under `.wrangler/sso-test`. Open [the local sign-in page](http://127.0.0.1:8787/signin), enter `pilot@example.com`, select **Continue with SSO** and use the same email at the test provider. Confirm you can access Forms, sign out and sign back in. Only one sign-in attempt can be in progress in a browser at a time.

The seeded `TestIdp` connection is accepted only for the specified test organization and connection, a staging key, `example.com` and the exact loopback origin. The production enrollment tool rejects it. Keep sandbox credentials, test IDs and test domains out of the deployed Worker and production database.

## Pilot a customer connection

Use the same WorkOS environment for lookup and sign-in. With its API key available in the operator process, substitute the actual domain, organization and connection IDs below. The script reads WorkOS and prints SQL. It checks the exact verified domain, organization, connection type and active status. It cannot modify the provider or the database. Review the generated statement and confirm the destination before applying it. Keep customer-specific files outside the repository.

```sh
npm run db:local
pilot=$(mktemp)
node scripts/enroll-sso.mjs --domain example.com --org org_EXAMPLE --connection conn_EXAMPLE > "$pilot"
cat "$pilot"
npx wrangler d1 execute cleartify-forms --local --file="$pilot"
npm run dev
```

For an approved production pilot, regenerate the statement with production IDs and credentials and apply it with `--remote`. The insert starts in optional mode. A duplicate domain fails without changing the previous mapping. Enroll subdomains separately.

- A new user selects **Continue with SSO**. Check the expected identity provider, form access, sign-out and a second sign-in. New profiles create individual accounts.
- An existing user signs in by email, opens **Account → Link company sign-in**, then signs in at the provider using that same email. Confirm the user's previous forms remain visible. Matching email alone never links an existing account.
- Test denial at the provider, an unassigned user, a stale callback, and an unrelated domain. Check that the customer can still use approved recovery procedures. Complete the [launch checklist](https://workos.com/docs/sso/launch-checklist) before enforcing SSO.

## Require company sign-in

Repeat the lookup with `--require` for the enrolled domain. Review and apply the new statement in the same environment. It updates exactly one optional domain only if at least one user exists and **every** existing account on that domain is linked to the pinned organization and connection. If no row changed, check current policy, provider IDs and missing links before continuing.

```sh
policy=$(mktemp)
node scripts/enroll-sso.mjs --domain example.com --org org_EXAMPLE --connection conn_EXAMPLE --require > "$policy"
cat "$policy"
npx wrangler d1 execute cleartify-forms --local --file="$policy"
```

Confirm **SSO required** on the Account screen and test a new sign-in. Required domains route email requests to WorkOS, reject previously issued magic links and refuse sessions signed in by email, even during provider outages. Unrelated domains keep their existing sign-in paths.

## Session and recovery boundaries

The Worker chooses the connection using the exact email domain. It uses a five-minute, single-use state bound to an HttpOnly PKCE cookie. It exchanges codes server-side and checks organization, connection, protocol, email and stable WorkOS profile ID. D1 stores identity references and token digests. The Worker discards provider access tokens and profile attributes it does not need. Avoid logging callback queries, cookies or authorization codes.

SSO sessions expire after eight hours. Signing out ends the Cleartify session. The company identity provider may still have its own browser session. There is no SCIM synchronization or automatic upstream logout. When removing access, revoke assignment at the identity provider and revoke the affected user's Cleartify sessions. In optional mode the email method remains available. Revalidate domain ownership and connection settings periodically and whenever they change.

If the provider is down, restore it before considering a policy change. Never roll back to a Worker that predates SSO enforcement while a domain requires it. If the customer authorizes email recovery, review outstanding sessions and links, revoke stale ones, then change only that domain's `required` flag to 0 after confirming all three identifiers. Retain the mapping and identity records. Do not reassign an identity based on an email rename. Verify ownership independently before any migration.

Run `npm test` for the offline SDK, UI and D1 checks. The suite simulates the token endpoint. A successful sign-in with the customer's actual identity provider is the release check for that connection.
