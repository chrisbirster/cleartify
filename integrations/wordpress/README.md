# Gravity Forms lead intake

This plugin monitors **one form per WordPress installation**. The existing Gravity Forms HubSpot feed continues to send contact details to HubSpot. Cleartify receives a separate receipt containing only a UUID, the UTC submission time and a form ID. A receipt means Gravity Forms accepted an entry. HubSpot delivery and owner assignment require separate verification.

## Set up a staging site

Use WordPress 5.7+, PHP 7.4+ and compatible versions of Gravity Forms and its HubSpot Add-On. Use a maintained PHP and WordPress release. Start with a staging site and a test HubSpot portal. Keep campaigns, external notifications and sales automation off for fixtures.

1. Select one lead form that sends every active entry to the same HubSpot portal and expects one owner. Skip feeds with conditional exclusions, payment gates or dynamic owner rules for this pilot. Configure its site, numeric form ID, expected owner ID and unique intake key in the Cleartify workspace. Use a separate random secret for each site/form, 32–128 characters from `A-Z a-z 0-9 _ -`. Keep HubSpot read credentials and workspace access keys off WordPress.
2. Create a single-line text **Contact** property in HubSpot with internal name `cleartify_submission_id`. Add a dedicated Gravity Forms **Hidden** field with no default, dynamic population or competing writers. Record its field ID. Avoid using this field in notification templates or confirmations.
3. In **Forms → select the form → Settings → HubSpot**, open the existing feed. Under **Add Additional Contact Fields**, map `cleartify_submission_id` to the Hidden field. Retain the email mapping. If the new property is absent, clear the custom field cache under **Forms → Settings → HubSpot**. Confirm the property's internal name and field mapping before proceeding.
4. Add the following before WordPress loads in `wp-config.php`. Replace the example URL and both integer IDs. Supply the same site key as the backend source's `key_env` through the PHP process environment. Keep the secret outside source control.

```php
define( 'CLEARTIFY_INTAKE_URL', 'https://intake.example.test/api/leads/intake' );
define( 'CLEARTIFY_SITE_KEY', getenv( 'CLEARTIFY_INTAKE_SECRET' ) );
define( 'CLEARTIFY_GF_FORM_ID', 12 );
define( 'CLEARTIFY_GF_FIELD_ID', 7 );
```

5. Copy only the `cleartify-lead-intake/` directory to `wp-content/plugins/` and activate **Cleartify Lead Intake for Gravity Forms**. Check the WordPress admin area for configuration errors. Enable reliable WP-Cron processing, especially on low-traffic sites. Synchronize server clocks.
6. In the isolated test environment, submit one synthetic inquiry. Confirm a new UUID appears on the saved entry, that the same value reaches the HubSpot contact, and that Cleartify records the correct form and owner after reconciliation. A second submission should have a different UUID. Test with a fresh address and browser session because HubSpot can update an existing contact. Confirm a spam entry produces no receipt. Check that the existing form still saves normally during an intake outage.

## Delivery and failure handling

The [pre-submission hook](https://docs.gravityforms.com/gform_pre_submission/) replaces browser input with a fresh server-generated UUIDv4 before entry storage. The [after-submission hook](https://docs.gravityforms.com/gform_after_submission/) accepts only an [active entry](https://docs.gravityforms.com/entry-object/) carrying that same reference. It sends an HTTPS POST to the configured URL with `Authorization: Bearer <site key>`, JSON content type, TLS verification, a three-second timeout and redirects disabled. Use the final endpoint without credentials, a query, fragment or trailing slash.

```json
{"reference":"57617da7-0001-4961-a707-5cc4b51df094","submitted_at":"2026-10-01T11:39:00Z","form_id":"12"}
```

- HTTP 201 acknowledges a new receipt and 200 acknowledges a duplicate. The first attempt runs during submission and may delay the confirmation. An intake failure doesn't undo the Gravity Forms entry.
- A transport error, HTTP 408, 429 or 5xx triggers up to three [WP-Cron retries](https://developer.wordpress.org/reference/functions/wp_schedule_single_event/), after 1, 5 and 15 minutes respectively. Timing depends on WP-Cron. Each job stores a local entry ID, reference, attempt, configuration fingerprint and original creation time. It [re-reads the entry](https://docs.gravityforms.com/searching-and-getting-entries-with-the-gfapi/) to skip spam, trashed, missing or changed records. Configuration changes, including key rotation, invalidate pending retries.
- Other responses stop delivery. For 400 check the source form ID and clock, for 401 check the site key, and for 3xx configure the final URL. A failed queue write or terminal delivery error leaves a sanitized admin notice for up to 24 hours. The plugin doesn't log headers, response bodies or submission contents. Ensure external HTTP debugging tools redact credentials.
- Deactivation removes pending retries and the notice. There is no historical backfill or guaranteed delivery during a crash or WP-Cron outage. Compare local entries with receipts after an outage. Repeated submissions can overwrite the contact property before lookup, so investigate a missing match before calling it a lost lead. See [Gravity Forms feed settings and repeat submission behavior](https://docs.gravityforms.com/creating-a-feed-for-the-hubspot-add-on/).

## Offline verification

Run from the repository root with PHP CLI. The stubs exercise configuration, UUID replacement, body minimization, UTC, status filtering, retry behavior and deactivation without network calls or real credentials.

```sh
php -l integrations/wordpress/cleartify-lead-intake/cleartify-lead-intake.php
php integrations/wordpress/tests/smoke.php
```

These checks simulate WordPress and Gravity Forms. Verify the actual feed mapping, CRM association and cron delivery on staging before relying on the integration.
