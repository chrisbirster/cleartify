<?php
/**
 * Plugin Name: Cleartify Forms
 * Description: Embed a published Cleartify form with a responsive shortcode.
 * Version: 1.0.0
 * Requires PHP: 7.4
 * License: GPL-2.0-or-later
 */

defined( 'ABSPATH' ) || exit;

function cleartify_forms_shortcode( $attributes ) {
    $args = shortcode_atts(
        array(
            'id'    => '',
            'title' => 'Cleartify form',
        ),
        $attributes
    );

    if ( ! is_string( $args['id'] ) || ! preg_match( '/^[a-zA-Z0-9_-]{1,64}$/D', $args['id'] ) ) {
        return '';
    }

    $title = trim( wp_strip_all_tags( (string) $args['title'] ) );
    if ( '' === $title ) {
        $title = 'Cleartify form';
    }

    wp_enqueue_script(
        'cleartify-forms-resize',
        plugins_url( 'resize.js', __FILE__ ),
        array(),
        '1.0.0',
        true
    );

    return sprintf(
        '<iframe data-cleartify-form="%1$s" src="%2$s" title="%3$s" width="100%%" height="800" style="display:block;width:100%%;border:0" loading="lazy" referrerpolicy="no-referrer"></iframe>',
        esc_attr( $args['id'] ),
        esc_url( 'https://cleartify.com/embed/' . $args['id'] ),
        esc_attr( $title )
    );
}
add_shortcode( 'cleartify_form', 'cleartify_forms_shortcode' );
