# Cleartify

The first live module is Forms. Owners create and edit drafts, preview desktop and mobile layouts, publish public links, and review answers in their own workspace. Unpublishing closes a form and keeps earlier submissions, including the labels shown at the time. Leads, Forge and third-party connections are examples in the separate in-memory demo. The previous assistant concept is preserved in [the project history](docs/assistant-concept.md).

## Run locally

Use Node 24.15 or newer in the Node 24 line and npm.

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
- `GET /api/health` checks for the fourteen required tables. It does not confirm delivery. Test sign-in with an approved mailbox, confirm the link and check that a second use fails. Publish a disposable form, submit in a separate browser profile, then unpublish and verify the response remains private.

## Enterprise single sign-on

[Company sign-in](https://cleartify.com/signin) supports WorkOS SSO with SAML 2.0 and OpenID Connect. Enrollment is per exact email domain. Existing users sign in by email and select **Account → Link company sign-in** to keep their workspace. New SSO users receive individual workspaces. After everyone has linked, an operator can require SSO for the company. See [setup, testing and recovery](docs/enterprise-sso.md) before activating a domain. The core app and email sign-in work without WorkOS credentials for unenrolled domains.

## Data and limits

Sign-in links expire after 15 minutes. Opening the link alone has no side effects. A confirmation POST consumes the link, invalidates outstanding links to that address, and sets a seven-day secure session cookie. D1 stores token digests. An hourly trigger clears expired rows. Sign-out revokes the session immediately.

The first release has one owner per account. Free forms allow 20 questions. Active Pro accounts can create up to 50 questions per form. A downgrade keeps existing questions and submissions available. Public forms accept short or long text, email, phone, and dropdown answers. Treat public links as shareable. Forms and answers persist in D1 until removed by the operator. Avoid sensitive data. Team invitations and external CRM writes are outside this release.

DM Sans is distributed under the [SIL Open Font License](public/OFL.txt).

## Using Forms

Visit [Templates](https://cleartify.com/#templates) to preview nine examples without signing in. Try Event RSVP, then choose Yes twice to reveal the guest name. Use a template or start from scratch. Drag a new field into the list or preview, move it with the grip or arrow buttons, then save. A question can depend on one specific answer to a preceding dropdown. Conditional dropdowns can have dependent questions of their own.

Choose **Email me about new submissions** to notify the signed-in owner. Public submissions are stored before an alert is attempted. Email contains a private workspace link without answers. The Worker batches bursts by form, limits alerts separately from sign-in messages and retries pending alerts every five minutes. Delivery is best effort. Check the submissions page for the authoritative record. No message goes to the respondent.

After publication, **Embed** provides a standalone HTML iframe or a WordPress shortcode. The [plugin](https://cleartify.com/cleartify-forms.zip) runs without a WordPress API key. See [installation instructions](wordpress/cleartify-forms/readme.txt). Rebuild the distributed ZIP from the repository root after editing the plugin.

```sh
(cd wordpress && zip -X ../public/cleartify-forms.zip cleartify-forms/{cleartify-forms.php,resize.js,readme.txt})
```

**Submissions → Export CSV** fetches all pages for the current form into browser memory. The file contains UTC timestamps and preserves earlier question labels. Spreadsheet formula prefixes are escaped. Handle the file as private customer data.

## Database updates

For an existing Forms v1 database, apply `migrations/alerts.sql`, `migrations/billing.sql` and `migrations/sso.sql` to the correct D1 instance before deploying. These additive definitions are included in `schema.sql` for fresh installations. Backing out the new Worker does not require dropping any tables.

## Stripe subscriptions

The default deployment has no payment credentials and no public checkout. Free Forms and account sign-in work without Stripe. The billing screen is at [Plans & billing](https://cleartify.com/#billing). Checkout creates a recurring subscription using a single fixed monthly USD price. The Pro allowance follows the matching active or trialing subscription period. Redirects from Checkout never grant access.

### Sandbox setup

Run `npm run stripe:sandbox` with a sandbox key supplied in `STRIPE_SETUP_KEY` for that process only. Use a secure environment variable or secret manager. The setup key needs product, price and customer portal configuration read/write access. Keep this key separate from the running application. The script refuses live keys, checks for a Cleartify-specific lookup key and portal tag, and creates missing test objects. It leaves other configurations alone. The sandbox example is **Cleartify Pro, $49 USD per month**. This command never creates a subscriber or takes a payment.

1. Copy the printed settings to the ignored `.dev.vars` file. Preserve any other settings already in the file. Add the restricted sandbox runtime key as `STRIPE_SECRET_KEY`.
2. Sign in with the [Stripe CLI](https://docs.stripe.com/stripe-cli) in the same sandbox. Run `stripe listen --forward-to http://127.0.0.1:8787/api/billing/webhook`. Add the listener's signing secret to `.dev.vars` as `STRIPE_WEBHOOK_SECRET`. Leave the listener running.
3. Use `npm run dev:sso` with the local WorkOS test user as described in [the sandbox sign-in guide](docs/enterprise-sso.md#run-the-workos-sandbox). Open [local billing](http://127.0.0.1:8787/#billing). Confirm that the page shows test mode. Choose **Open test checkout**, use [Stripe test payment details](https://docs.stripe.com/testing), then select **Refresh status**. Check that Pro is active, invoices are visible, and cancellation through the portal keeps access until the paid period ends. Start the checkout in Cleartify so Stripe carries the matching account metadata.

### Production checklist

1. Create a monthly, licensed, fixed-price USD product price and set up the hosted customer portal for payment methods, invoice access and cancellation. Keep the catalog restricted to the intended price. Use separate Stripe environments for testing and production.
2. Store `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` as Worker secrets. Use a dedicated restricted key with access to customers, read-only prices and subscriptions, Checkout sessions and billing portal sessions. Keep all secrets out of Git and browser code.
3. Configure `STRIPE_PRICE_ID`, `STRIPE_MONTHLY_CENTS`, `STRIPE_PORTAL_CONFIGURATION_ID` and `STRIPE_MODE` in the deployment environment. Use the dedicated Cleartify portal ID (`bpc_…`) to isolate settings from other products. Omitting the ID selects the Stripe account default. These values must persist through Wrangler deployments. The example amount is 4900 cents. The API checks price, interval, currency, quantity and mode. Test checkout is available only on localhost or loopback with test credentials, e.g. in an ignored `.dev.vars`. Forward test events to `http://127.0.0.1:8787/api/billing/webhook` and use the forwarding secret locally.
4. For approved live sales, configure the event destination `https://cleartify.com/api/billing/webhook` with Stripe event snapshots matching the installed SDK. Subscribe to `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.paused`, `customer.subscription.resumed`, `checkout.session.completed`, `invoice.paid` and `invoice.payment_failed`. Use the live endpoint secret and explicitly set the mode to `live` only when ready to sell.
5. Verify checkout, portal access, cancellation and entitlement expiry in a sandbox. After checkout the user can refresh Billing to see the reconciled state. The automated test suite uses the real SDK with simulated provider responses.
