<?php
/**
 * Plugin Name: Cleartify Lead Intake for Gravity Forms
 * Description: Correlate one Gravity Forms form with its HubSpot feed using a per-submission reference.
 * Version: 0.1.0
 * Requires at least: 5.7
 * Requires PHP: 7.4
 * License: GPL-2.0-or-later
 */

namespace Cleartify\LeadIntake;

defined( 'ABSPATH' ) || exit;

const RETRY_HOOK = 'cleartify_lead_intake_retry';
const LAST_ERROR = 'cleartify_lead_intake_last_error';
const DELAYS     = array( 60, 300, 900 );

function valid_config( $url, $key, $form_id, $field_id ) {
	if ( ! is_int( $form_id ) || $form_id < 1 || strlen( (string) $form_id ) > 16 || ! is_int( $field_id ) || $field_id < 1
		|| ! is_string( $key ) || ! preg_match( '/^[A-Za-z0-9_-]{32,128}$/D', $key )
		|| ! is_string( $url ) || ! filter_var( $url, FILTER_VALIDATE_URL ) ) {
		return false;
	}
	$parts = wp_parse_url( $url );
	return is_array( $parts ) && 'https' === ( $parts['scheme'] ?? '' ) && ! empty( $parts['host'] )
		&& '/api/leads/intake' === ( $parts['path'] ?? '' )
		&& ! array_diff( array_keys( $parts ), array( 'scheme', 'host', 'port', 'path' ) );
}

function configured() {
	return defined( 'CLEARTIFY_INTAKE_URL' ) && defined( 'CLEARTIFY_SITE_KEY' )
		&& defined( 'CLEARTIFY_GF_FORM_ID' ) && defined( 'CLEARTIFY_GF_FIELD_ID' )
		&& valid_config( CLEARTIFY_INTAKE_URL, CLEARTIFY_SITE_KEY, CLEARTIFY_GF_FORM_ID, CLEARTIFY_GF_FIELD_ID );
}

function admin_notice() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	if ( ! configured() ) {
		$message = 'Monitoring disabled. Check the four constants in wp-config.php.';
	} elseif ( ! class_exists( 'GFAPI' ) ) {
		$message = 'Monitoring disabled. Enable Gravity Forms.';
	} else {
		$message = get_transient( LAST_ERROR );
	}
	if ( $message ) {
		echo '<div class="notice notice-error"><p>Cleartify Lead Intake — ' . esc_html( $message ) . '</p></div>';
	}
}

// Only fixed messages, timestamps and status codes. Never persist headers, response text or form data.
function report_failure( $reason ) {
	set_transient( LAST_ERROR, gmdate( 'Y-m-d H:i:s' ) . ' UTC — ' . $reason, DAY_IN_SECONDS );
}

final class Intake {
	private $reference;

	public function register() {
		add_action( 'gform_pre_submission_' . CLEARTIFY_GF_FORM_ID, array( $this, 'stamp' ), 100 );
		add_action( 'gform_after_submission_' . CLEARTIFY_GF_FORM_ID, array( $this, 'submitted' ) );
		add_action( RETRY_HOOK, array( $this, 'retry' ), 10, 5 );
	}

	public function stamp( $form ) {
		$this->reference = null;
		foreach ( $form['fields'] as $field ) {
			if ( CLEARTIFY_GF_FIELD_ID === (int) $field->id && 'hidden' === $field->type ) {
				// Replace any browser-supplied value before Gravity Forms stores the entry and runs feeds.
				$this->reference = wp_generate_uuid4();
				$_POST[ 'input_' . CLEARTIFY_GF_FIELD_ID ] = $this->reference;
				return;
			}
		}
		report_failure( 'Configured Hidden field missing. Check the form and field IDs.' );
	}

	public function submitted( $entry ) {
		$reference       = $this->reference;
		$this->reference = null;
		if ( null !== $reference ) {
			$this->deliver( $entry, $reference, 0 );
		}
	}

	private function destination() {
		// Do not replay queued entries under a different site's configuration.
		return hash( 'sha256', implode( '|', array( CLEARTIFY_INTAKE_URL, CLEARTIFY_SITE_KEY, CLEARTIFY_GF_FORM_ID, CLEARTIFY_GF_FIELD_ID ) ) );
	}

	public function retry( $entry_id, $reference, $attempt, $destination, $created ) {
		if ( ! is_int( $attempt ) || $attempt < 1 || $attempt > count( DELAYS ) || $destination !== $this->destination() ) {
			report_failure( 'Retry cancelled. Check the site configuration.' );
			return;
		}
		$entry = class_exists( 'GFAPI' ) ? \GFAPI::get_entry( $entry_id ) : null;
		if ( ! is_array( $entry ) || ( $entry['date_created'] ?? null ) !== $created ) {
			report_failure( 'Retry cancelled. The Gravity Forms entry was unavailable or changed.' );
			return;
		}
		$this->deliver( $entry, $reference, $attempt );
	}

	private function deliver( $entry, $reference, $attempt ) {
		// Gravity Forms calls gform_after_submission for spam too. Recheck on every retry.
		if ( 'active' !== ( $entry['status'] ?? '' ) ) {
			return;
		}
		$created = $entry['date_created'] ?? '';
		$date    = \DateTimeImmutable::createFromFormat( '!Y-m-d H:i:s', $created, new \DateTimeZone( 'UTC' ) );
		if ( CLEARTIFY_GF_FORM_ID !== (int) ( $entry['form_id'] ?? 0 ) || empty( $entry['id'] )
			|| $reference !== ( $entry[ CLEARTIFY_GF_FIELD_ID ] ?? null ) || ! wp_is_uuid( $reference, 4 )
			|| ! $date || $date->format( 'Y-m-d H:i:s' ) !== $created ) {
			report_failure( 'Saved entry did not match. Check the reference field and submission time.' );
			return;
		}

		$response = wp_safe_remote_post(
			CLEARTIFY_INTAKE_URL,
			array(
				'user-agent'          => 'Cleartify-Lead-Intake/0.1.0',
				'timeout'             => 3,
				'redirection'         => 0,
				'sslverify'           => true,
				'limit_response_size' => 4096,
				'headers'             => array(
					'Content-Type'  => 'application/json',
					'Authorization' => 'Bearer ' . CLEARTIFY_SITE_KEY,
				),
				'body'                => wp_json_encode( array(
					'reference'    => $reference,
					'submitted_at' => $date->format( 'Y-m-d\TH:i:s\Z' ),
					'form_id'      => (string) CLEARTIFY_GF_FORM_ID,
				) ),
			)
		);
		$status = is_wp_error( $response ) ? 0 : (int) wp_remote_retrieve_response_code( $response );
		if ( 200 === $status || 201 === $status ) {
			return;
		}
		$transient = in_array( $status, array( 0, 408, 429 ), true ) || ( $status >= 500 && $status < 600 );
		if ( $transient && isset( DELAYS[ $attempt ] ) ) {
			$args = array( (int) $entry['id'], $reference, $attempt + 1, $this->destination(), $created );
			$queued = wp_schedule_single_event( time() + DELAYS[ $attempt ], RETRY_HOOK, $args, true );
			if ( true !== $queued && ! ( is_wp_error( $queued ) && 'duplicate_event' === $queued->get_error_code() ) ) {
				report_failure( 'Delivery failed and WP-Cron could not schedule a retry.' );
			}
			return;
		}
		report_failure( 'Delivery stopped after ' . ( $attempt + 1 ) . ' attempt(s). ' . ( $status ? 'HTTP ' . $status : 'Transport error.' ) );
	}
}

add_action( 'admin_notices', __NAMESPACE__ . '\admin_notice' );
register_deactivation_hook( __FILE__, static function () {
	wp_unschedule_hook( RETRY_HOOK );
	delete_transient( LAST_ERROR );
} );

if ( configured() ) {
	( new Intake() )->register();
}
