<?php
// Offline contract exercise. No WordPress installation, real sites, credentials or HTTP requests.
use function Cleartify\LeadIntake\valid_config;
use const Cleartify\LeadIntake\RETRY_HOOK;
use const Cleartify\LeadIntake\LAST_ERROR;

if ( PHP_SAPI !== 'cli' ) {
	exit;
}
define( 'ABSPATH', __DIR__ );
define( 'DAY_IN_SECONDS', 86400 );
define( 'CLEARTIFY_GF_FORM_ID', 12 );
define( 'CLEARTIFY_GF_FIELD_ID', 7 );
define( 'CLEARTIFY_SITE_KEY', str_repeat( 'test_', 8 ) );
define( 'CLEARTIFY_INTAKE_URL', 'https://intake.example.test/api/leads/intake' );
date_default_timezone_set( 'Pacific/Auckland' );

$hooks = $requests = $jobs = $errors = array();
$response = 201;
$schedule_success = true;
$checks = 0;
function check( $condition, $description ) {
	global $checks;
	if ( ! $condition ) {
		throw new RuntimeException( $description );
	}
	++$checks;
}
function add_action( $name, $callback, $priority = 10, $accepted = 1 ) {
	$GLOBALS['hooks'][ $name ] = array( $callback, $accepted );
}
function fire( $hook, ...$args ) {
	list( $callback, $accepted ) = $GLOBALS['hooks'][ $hook ];
	$callback( ...array_slice( $args, 0, $accepted ) );
}
function wp_parse_url( $url ) { return parse_url( $url ); }
function wp_json_encode( $body ) { return json_encode( $body, JSON_THROW_ON_ERROR ); }
function wp_generate_uuid4() {
	static $n = 0;
	return sprintf( 'aaaaaaaa-bbbb-4ccc-8ddd-%012d', ++$n );
}
function wp_is_uuid( $value, $version ) {
	return 4 === $version && preg_match( '/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/D', $value );
}
function register_deactivation_hook( $file, $callback ) { $GLOBALS['deactivate'] = $callback; }
function wp_unschedule_hook( $hook ) { $GLOBALS['jobs'] = array(); }
function set_transient( $key, $message, $ttl ) { $GLOBALS['errors'][ $key ] = $message; }
function delete_transient( $key ) { unset( $GLOBALS['errors'][ $key ] ); }
class WP_Error {
	public function get_error_code() { return 'test_failure'; }
	public function get_error_message() { return 'sensitive@example.test'; }
}
function is_wp_error( $r ) { return $r instanceof WP_Error; }
class GFAPI {
	public static $entries = array();
	public static function get_entry( $id ) { return self::$entries[ $id ] ?? new WP_Error(); }
}
function wp_safe_remote_post( $url, $args ) {
	global $requests, $response;
	$requests[] = array( $url, $args );
	return is_wp_error( $response ) ? $response : array( 'response' => array( 'code' => $response ), 'body' => 'sensitive@example.test' );
}
function wp_remote_retrieve_response_code( $response ) { return $response['response']['code']; }
function wp_schedule_single_event( $time, $hook, $args, $return_error ) {
	if ( ! $GLOBALS['schedule_success'] ) {
		return new WP_Error();
	}
	$GLOBALS['jobs'][] = array( $time, $hook, $args );
	return true;
}

require dirname( __DIR__ ) . '/cleartify-lead-intake/cleartify-lead-intake.php';

foreach ( array( 'http://example.test', 'https://user@example.test', 'https://example.test/sub' ) as $origin ) {
	check( ! valid_config( $origin . '/api/leads/intake', CLEARTIFY_SITE_KEY, 12, 7 ), 'unsafe origin' );
}
foreach ( array( '/', '?test', '#fragment' ) as $suffix ) {
	check( ! valid_config( CLEARTIFY_INTAKE_URL . $suffix, CLEARTIFY_SITE_KEY, 12, 7 ), 'wrong path or suffix' );
}
foreach ( array( '', str_repeat( 'b', 31 ), str_repeat( 'c', 129 ), CLEARTIFY_SITE_KEY . "\r\n" ) as $key ) {
	check( ! valid_config( CLEARTIFY_INTAKE_URL, $key, 12, 7 ), 'bad key' );
}
check( ! valid_config( CLEARTIFY_INTAKE_URL, CLEARTIFY_SITE_KEY, 0, 7 ), 'bad form' );
check( ! valid_config( CLEARTIFY_INTAKE_URL, CLEARTIFY_SITE_KEY, 12, 0 ), 'bad field' );
check( ! isset( $hooks['gform_pre_submission'] ) && ! isset( $hooks['gform_after_submission'] ), 'form-specific hooks only' );

$form = array( 'id' => 12, 'fields' => array( (object) array( 'id' => 7, 'type' => 'hidden' ) ) );
function save_entry( $status = 'active', $tamper = false ) {
	global $form;
	static $id = 100;
	$_POST = array( 'input_7' => 'aaaaaaaa-bbbb-4ccc-8ddd-999999999999', 'input_5' => 'sensitive@example.test' );
	fire( 'gform_pre_submission_12', $form );
	// This snapshot represents the saved value consumed by the existing HubSpot feed.
	$entry = array(
		'id' => (string) ++$id, 'form_id' => '12', 'date_created' => '2026-10-01 11:39:00',
		'status' => $status, 5 => $_POST['input_5'], 7 => $tamper ? wp_generate_uuid4() : $_POST['input_7'],
	);
	GFAPI::$entries[ $id ] = $entry;
	fire( 'gform_after_submission_12', $entry, $form );
	return $entry;
}

$first = save_entry();
check( count( $requests ) === 1 && ! $jobs && ! $errors, '201 requires no retries' );
list( $url, $args ) = $requests[0];
check( $url === CLEARTIFY_INTAKE_URL, 'endpoint' );
check( $args['headers'] === array( 'Content-Type' => 'application/json', 'Authorization' => 'Bearer ' . CLEARTIFY_SITE_KEY ), 'headers' );
check( 0 === $args['redirection'] && true === $args['sslverify'] && $args['timeout'] <= 3, 'bounded HTTPS without redirects' );
check( $first[7] !== 'aaaaaaaa-bbbb-4ccc-8ddd-999999999999' && wp_is_uuid( $first[7], 4 ), 'replace client reference' );
check( json_decode( $args['body'], true ) === array(
	'reference' => $first[7], 'submitted_at' => '2026-10-01T11:39:00Z', 'form_id' => '12',
), 'only three fields and UTC' );
fire( 'gform_after_submission_12', $first, $form );
save_entry( 'spam' );
save_entry( 'trash' );
save_entry( '' );
save_entry( 'active', true );
check( 1 === count( $requests ) && isset( $errors[ LAST_ERROR ] ), 'skip replay, spam, trash, unknown status and tampering' );
$form['fields'][0]->type = 'text';
save_entry();
check( 1 === count( $requests ) && 'aaaaaaaa-bbbb-4ccc-8ddd-999999999999' === $_POST['input_7'], 'leave visible fields alone' );
$form['fields'][0]->type = 'hidden';
$errors = array();
$response = 200;
$second = save_entry();
check( 2 === count( $requests ) && $second[7] !== $first[7] && ! $jobs && ! $errors, 'fresh reference and duplicate success' );

function run_retry( $delay ) {
	global $jobs;
	check( 1 === count( $jobs ), 'exactly one retry' );
	list( $timestamp, $hook, $args ) = array_shift( $jobs );
	check( abs( $timestamp - time() - $delay ) <= 2 && RETRY_HOOK === $hook, 'backoff and hook' );
	check( false === strpos( serialize( $args ), CLEARTIFY_SITE_KEY ) && false === strpos( serialize( $args ), 'sensitive@example.test' ), 'cron data minimization' );
	fire( $hook, ...$args );
}
$response = new WP_Error();
save_entry();
$response = 503;
run_retry( 60 );
$response = 429;
run_retry( 300 );
$response = 408;
run_retry( 900 );
check( 6 === count( $requests ) && ! $jobs && isset( $errors[ LAST_ERROR ] ), 'stop after four attempts' );
check( $requests[2] === $requests[3] && $requests[3] === $requests[4] && $requests[4] === $requests[5], 'same delivery on retries' );
foreach ( array( 302, 400, 401 ) as $response ) {
	$errors = array();
	save_entry();
	check( ! $jobs && false !== strpos( $errors[ LAST_ERROR ], 'HTTP ' . $response ), 'permanent failure' );
	check( false === strpos( serialize( $errors ), 'sensitive@example.test' ) && false === strpos( serialize( $errors ), CLEARTIFY_SITE_KEY ), 'redacted feedback' );
}
$response = 503;
$saved = save_entry();
GFAPI::$entries[ $saved['id'] ]['status'] = 'spam';
$previous = count( $requests );
run_retry( 60 );
check( count( $requests ) === $previous && ! $jobs, 'newly classified spam never retried' );
save_entry();
$jobs[0][2][3] = 'different destination';
$previous = count( $requests );
run_retry( 60 );
check( count( $requests ) === $previous && ! $jobs, 'skip retries after a site change' );
$saved = save_entry();
GFAPI::$entries[ $saved['id'] ]['date_created'] = '2026-10-01 12:00:00';
$previous = count( $requests );
run_retry( 60 );
check( count( $requests ) === $previous && ! $jobs, 'never retry with changed timestamp' );
$saved = save_entry();
unset( GFAPI::$entries[ $saved['id'] ] );
$previous = count( $requests );
run_retry( 60 );
check( count( $requests ) === $previous && ! $jobs, 'deleted entry stops retries' );
$errors = array();
save_entry();
$response = 200;
run_retry( 60 );
check( ! $jobs && ! $errors, 'idempotent retry ends after acknowledgement' );
$response = 503;
$schedule_success = false;
save_entry();
check( ! $jobs && false !== strpos( $errors[ LAST_ERROR ], 'WP-Cron' ), 'queue failure visible' );
$schedule_success = true;
save_entry();
$deactivate();
check( ! $jobs && ! $errors, 'cleanup on deactivation' );
echo "Cleartify Gravity Forms checks passed ($checks).\n";
