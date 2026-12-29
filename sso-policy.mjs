// WorkOS's built-in test identity provider is distinct from customer SAML and
// OIDC providers. Restrict it to the local test server and its pinned fixture.
export const localOrigin = 'http://127.0.0.1:8787'
export function isLocalTest(env, domain, organization, connection) {
  return (
    env?.ORIGIN === localOrigin &&
    env.WORKOS_API_KEY?.startsWith('sk_test_') &&
    domain === 'example.com' &&
    /^org_[A-Za-z0-9]+$/.test(organization) &&
    /^conn_[A-Za-z0-9]+$/.test(connection) &&
    env.WORKOS_TEST_ORGANIZATION === organization &&
    env.WORKOS_TEST_CONNECTION === connection
  )
}
