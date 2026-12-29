import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { enrollmentSql } from './scripts/enroll-sso.mjs'

const args = ['--domain', 'Example.COM', '--org', 'org_1', '--connection', 'conn_1']

function mockWorkOS(link = {}, org = {}) {
  return {
    organizations: {
      async getOrganization(id) {
        return {
          id,
          name: 'Acme',
          domains: [{ domain: 'example.com', state: 'verified', organizationId: id }],
          ...org,
        }
      },
    },
    sso: {
      async getConnection(id) {
        return { id, organizationId: 'org_1', state: 'active', type: 'OktaSAML', ...link }
      },
    },
  }
}

function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'))
  return db
}

test('enrollment accepts exact DNS names and WorkOS IDs only, before any SDK calls', async () => {
  for (const domain of [
    '*.example.com',
    'foo@example.com',
    'foo..com',
    "x.com';",
    'café.com',
    'a'.repeat(64) + '.com',
  ])
    await assert.rejects(enrollmentSql(null, ['--domain', domain, ...args.slice(2)]), /DNS/)
  await assert.rejects(enrollmentSql(null, [...args, '--org', "org_1'"]), /Usage/)
  await assert.rejects(enrollmentSql(null, [...args, '--connection', 'conn_1/other']), /Usage/)
  await assert.rejects(enrollmentSql(null, [...args, '--requre']), /Usage/)
})

test('both enrollment and enforcement require a matching active SAML or OIDC connection and verified domain', async () => {
  for (const sdk of [
    mockWorkOS({ id: 'conn_2' }),
    mockWorkOS({ organizationId: 'org_2' }),
    mockWorkOS({}, { id: 'org_2' }),
    mockWorkOS({ state: 'draft' }),
    mockWorkOS({ type: 'GoogleOAuth' }),
    mockWorkOS({ type: 'UnknownSAML' }),
    mockWorkOS({}, { domains: [{ domain: 'example.com', state: 'pending' }] }),
    mockWorkOS({}, { domains: [{ domain: 'sub.example.com', state: 'verified' }] }),
    mockWorkOS({}, { domains: [{ domain: 'example.com', state: 'verified', organizationId: 'org_2' }] }),
  ]) {
    for (const flags of [args, [...args, '--require']])
      await assert.rejects(enrollmentSql(sdk, flags), /organization|active/)
  }
})

test('a new enrollment starts optional, quotes names safely and refuses to replace a tenant or reset policy', async (t) => {
  const db = setup(t)
  const name = "O'Brien', 1); DELETE FROM sso_domains; --"
  db.exec(await enrollmentSql(mockWorkOS({ type: 'GenericOIDC' }, { name }), args))
  const row = () => ({
    ...db
      .prepare('SELECT domain, organization_id, connection_id, name, required FROM sso_domains')
      .get(),
  })
  assert.deepEqual(row(), {
    domain: 'example.com',
    organization_id: 'org_1',
    connection_id: 'conn_1',
    name,
    required: 0,
  })
  db.exec('UPDATE sso_domains SET required = 1')
  const prior = row()
  for (const id of ['org_1', 'org_2']) {
    const sql = await enrollmentSql(mockWorkOS({ organizationId: id }), [...args, '--org', id])
    assert.throws(() => db.exec(sql), /UNIQUE/)
    assert.deepEqual(row(), prior)
  }
})

test('enforcement checks the exact enrolled tenant and all matching accounts atomically', async (t) => {
  const db = setup(t)
  const sdk = mockWorkOS()
  db.exec(await enrollmentSql(sdk, args))
  const enforce = db.prepare(await enrollmentSql(sdk, [...args, '--require']))
  const user = db.prepare('INSERT INTO auth_users (id,email,created_at) VALUES (?,?,1)')
  const link = db.prepare(
    'INSERT INTO sso_identities (user_id,organization_id,connection_id,profile_id,created_at) VALUES (?,?,?,?,1)',
  )
  user.run('other', 'admin@dept.example.com')
  link.run('other', 'org_1', 'conn_1', 'profile_0')
  assert.equal(enforce.run().changes, 0)
  user.run('first', 'first@example.com')
  user.run('second', 'second@EXAMPLE.COM')
  link.run('first', 'org_1', 'conn_1', 'profile_1')
  assert.equal(enforce.run().changes, 0)
  link.run('second', 'org_2', 'conn_1', 'profile_2')
  assert.equal(enforce.run().changes, 0)
  db.exec(
    "UPDATE sso_identities SET organization_id='org_1', connection_id='conn_2' WHERE user_id='second'",
  )
  assert.equal(enforce.run().changes, 0)
  db.exec("UPDATE sso_identities SET connection_id='conn_1' WHERE user_id='second'")
  const mismatched = await enrollmentSql(sdk, [...args, '--connection', 'conn_2', '--require'])
  assert.equal(db.prepare(mismatched).run().changes, 0)
  assert.equal(enforce.run().changes, 1)
  assert.equal(db.prepare('SELECT required FROM sso_domains').get().required, 1)
  assert.equal(enforce.run().changes, 0)
})

test('only the dedicated local setup can seed the active WorkOS test connection', async (t) => {
  const { testFixture } = await import('./scripts/dev-sso.mjs')
  const db = setup(t)
  const config = {
    ORIGIN: 'http://127.0.0.1:8787',
    WORKOS_API_KEY: 'sk_test_demo',
    WORKOS_CLIENT_ID: 'client_1',
    WORKOS_TEST_ORGANIZATION: 'org_1',
    WORKOS_TEST_CONNECTION: 'conn_1',
  }
  const sdk = mockWorkOS({ type: 'TestIdp' })
  await assert.rejects(enrollmentSql(sdk, args), /active/)
  await assert.rejects(testFixture({ ...config, ORIGIN: 'https://cleartify.com' }, sdk))
  await assert.rejects(testFixture({ ...config, WORKOS_TEST_ORGANIZATION: "org_1'" }, sdk))
  await assert.rejects(testFixture(config, mockWorkOS({ type: 'TestIdp', state: 'draft' })))
  await assert.rejects(testFixture(config, mockWorkOS({ type: 'TestIdp' }, { domains: [] })))
  const sql = await testFixture(config, sdk)
  db.exec(sql)
  db.exec(sql)
  assert.equal(
    db.prepare('SELECT count(*) n FROM sso_domains WHERE domain=? AND required=0').get('example.com').n,
    1,
  )
})
