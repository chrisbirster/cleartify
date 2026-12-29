import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { WorkOS } from '@workos-inc/node'
import { isLocalTest, localOrigin } from '../sso-policy.mjs'

// Use an isolated database on disk. This command never runs the production
// enrollment tool, accepts a remote flag or prints the staging key.
export async function testFixture(env, workos) {
  const { WORKOS_TEST_ORGANIZATION: org, WORKOS_TEST_CONNECTION: connection } = env
  if (
    !isLocalTest(env, 'example.com', org, connection) ||
    !/^client_[A-Za-z0-9]+$/.test(env.WORKOS_CLIENT_ID)
  )
    throw new Error('Invalid staging configuration')
  const [company, provider] = await Promise.all([
    workos.organizations.getOrganization(org),
    workos.sso.getConnection(connection),
  ])
  if (
    company.id !== org ||
    provider.id !== connection ||
    provider.organizationId !== org ||
    provider.type !== 'TestIdp' ||
    provider.state !== 'active' ||
    !company.domains.some(
      (d) =>
        d.domain === 'example.com' &&
        d.state === 'verified' &&
        (!d.organizationId || d.organizationId === org),
    )
  )
    throw new Error('Expected the active WorkOS test identity provider')
  // IDs were restricted to alphanumerics and the fixed WorkOS prefixes above.
  return `INSERT INTO sso_domains(domain,organization_id,connection_id,name,required)
    VALUES('example.com','${org}','${connection}','Test Organization',0)
    ON CONFLICT(domain) DO UPDATE SET name=excluded.name
    WHERE organization_id=excluded.organization_id AND connection_id=excluded.connection_id`
}

function wrangler(...args) {
  const child = spawnSync(
    process.execPath,
    ['node_modules/wrangler/bin/wrangler.js', ...args, '--local', '--persist-to', '.wrangler/sso-test'],
    { stdio: 'inherit' },
  )
  if (child.status !== 0) process.exit(child.status ?? 1)
}

if (import.meta.main) {
  try {
    const env = { ...parseEnv(readFileSync('.dev.vars', 'utf8')), ORIGIN: localOrigin }
    if (!env.WORKOS_API_KEY?.startsWith('sk_test_')) throw new Error('Missing staging key')
    const sql = await testFixture(env, new WorkOS(env.WORKOS_API_KEY))
    wrangler('d1', 'execute', 'cleartify-forms', '--file=schema.sql')
    wrangler('d1', 'execute', 'cleartify-forms', '--command', sql)
    console.log('Use Continue with SSO for an @example.com test user at ' + localOrigin + '/signin')
    wrangler(
      'dev',
      '--ip',
      '127.0.0.1',
      '--port',
      '8787',
      '--inspector-port',
      '0',
      '--var',
      'ORIGIN:' + localOrigin,
    )
  } catch {
    console.error(
      'Check .dev.vars, staging credentials and the test provider. See docs/enterprise-sso.md.',
    )
    process.exitCode = 1
  }
}
