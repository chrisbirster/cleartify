=== Cleartify Forms ===
Stable tag: 1.0.0
Requires PHP: 7.4
License: GPL-2.0-or-later

== Installation ==

1. Sign in at https://cleartify.com, create a form, and publish it.
2. Choose Embed and download cleartify-forms.zip.
3. In WordPress, open Plugins → Add Plugin → Upload Plugin. Upload the ZIP, install it, and activate Cleartify Forms.
4. Copy your shortcode from Embed in Cleartify. Paste it into a Shortcode block and preview your page.
5. Submit a sample response and check Submissions in your Cleartify workspace. Publish the WordPress page when ready.

Example for a form with the ID my-form-id

[cleartify_form id="my-form-id" title="Request a quote"]

The optional title describes the frame to screen reader users. Use a different title for each form on the same page. To stop accepting responses, unpublish the form in Cleartify. Remove the shortcode before deactivating this plugin.

== Requirements ==

The site must support plugin installation and allow frames from https://cleartify.com. The plugin enqueues a local script in the footer to fit the frame height to the form. If your theme omits wp_footer() or blocks scripts, the frame remains scrollable. If you cannot install a plugin, choose HTML iframe in Cleartify and paste the code into a Custom HTML block if permitted. You can always link directly to a published form.

== Data and privacy ==

The iframe loads from https://cleartify.com and sends answers directly to Cleartify. The plugin stores no responses in WordPress and needs no API keys. Only the form identifier and height are used for resizing. Disclose this external service and your intended use of responses to visitors before collection. Avoid collecting passwords, payment details or sensitive information.
