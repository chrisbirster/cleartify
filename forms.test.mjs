import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { formsApi } from './forms.mjs'

const alice = { id: 'owner-a', email: 'alice@example.org' }
const bob = { id: 'owner-b', email: 'bob@example.org' }
const def = {
  title: 'Request a quote',
  description: 'Tell us about the job',
  published: true,
  fields: [
    { id: 'n', type: 'text', required: true, label: 'Name' },
    { id: 'e', type: 'email', required: true, label: 'Email' },
    { id: 'p', type: 'phone', required: false, label: 'Phone' },
    { id: 's', type: 'select', required: true, label: 'Service', options: ['Roof', 'Window'] },
    { id: 'notes', type: 'textarea', required: false, label: 'Details' },
  ],
}
const answers = { n: 'Alex', e: 'alex@example.org', s: 'Roof' }

function setup(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')
  db.exec(schema)
  db.exec(schema)
  const env = {
    DB: {
      prepare(sql) {
        const stmt = db.prepare(sql)
        return {
          bind(...args) {
            return {
              async first() {
                return stmt.get(...args) ?? null
              },
              async all() {
                return { results: stmt.all(...args) }
              },
              async run() {
                return { meta: stmt.run(...args) }
              },
            }
          },
        }
      },
    },
  }
  async function call(path, status = 200, data, user = alice, method = data ? 'POST' : 'GET') {
    const request = new Request('https://cleartify.com/api/' + path, {
      method,
      body: data ? JSON.stringify(data) : null,
      headers: { 'content-type': 'application/json' },
    })
    const response = await formsApi(request, env, user)
    const result = await response.json()
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.equal(response.status, status, path + ' ' + (result.error ?? ''))
    if (status >= 400) assert.equal(typeof result.error, 'string')
    return result
  }
  return { call, env, db }
}

test('draft to publish to unpublish, with historical field labels', async (t) => {
  const { call } = setup(t)
  const { form } = await call('forms', 201, { ...def, published: false })
  const privatePath = 'forms/' + form.id
  const publicPath = 'public/' + form.id
  assert.equal(form.submissionCount, 0)
  assert.equal(form.published, false)
  assert.ok(Date.parse(form.createdAt))
  await call(publicPath, 404, undefined, null)
  await call(publicPath, 404, { answers }, null)
  await call(privatePath, 200, def, alice, 'PUT')
  const pub = await call(publicPath, 200, undefined, null)
  assert.deepEqual(pub.form, {
    id: form.id,
    title: def.title,
    description: def.description,
    fields: def.fields,
  })
  assert.deepEqual(await call(publicPath, 200, { answers, website: '' }, null), { ok: true })
  assert.equal((await call(privatePath)).form.submissionCount, 1)
  await call(privatePath, 200, { ...def, fields: [def.fields[1]], published: false }, alice, 'PUT')
  await call(publicPath, 404, { answers }, null)
  const { submissions, nextCursor } = await call(privatePath + '/submissions')
  assert.equal(nextCursor, null)
  assert.equal(submissions.length, 1)
  assert.deepEqual(submissions[0].answers, answers)
  assert.deepEqual(submissions[0].fields, def.fields)
  assert.ok(Date.parse(submissions[0].createdAt))
})

test('private routes isolate owners, including responses and edits', async (t) => {
  const { call } = setup(t)
  const { form } = await call('forms', 201, { ...def, owner_id: bob.id })
  const path = 'forms/' + form.id
  await call('forms', 401, undefined, null)
  await call('forms', 401, def, null)
  await call(path, 401, undefined, null)
  await call(path + '/submissions', 401, undefined, null)
  await call(path, 404, undefined, bob)
  await call(path + '/submissions', 404, undefined, bob)
  await call(path, 404, { ...def, title: 'Changed' }, bob, 'PUT')
  assert.deepEqual((await call('forms', 200, undefined, bob)).forms, [])
  assert.deepEqual((await call('forms')).forms, [form])
  await call('public/' + form.id + '/submissions', 404, undefined, null)
  await call('public/' + form.id, 405, def, null, 'PUT')
  await call(path, 405, undefined, alice, 'DELETE')
})

test('reject invalid field definitions, answers, non-JSON and oversized bodies', async (t) => {
  const { call, env } = setup(t)
  const f = def.fields[0]
  for (const fields of [
    [],
    [f, f],
    Array(21).fill(f),
    [{ ...f, id: '__proto__' }],
    [{ ...f, type: 'password' }],
    [{ ...f, label: ' ' }],
    [{ ...f, type: 'select' }],
    [{ ...f, type: 'select', options: [' x ', 'x'] }],
  ]) {
    await call('forms', 400, { ...def, fields })
  }
  await call('forms', 400, { ...def, title: 'a'.repeat(101) })
  await call('forms', 413, { ...def, description: 'a'.repeat(270000) })
  const req = new Request('https://cleartify.com/api/forms', { method: 'POST', body: 'x' })
  assert.equal((await formsApi(req, env, alice)).status, 415)
  const { form } = await call('forms', 201, def)
  const url = 'public/' + form.id
  for (const change of [
    { n: ' ' },
    { n: true },
    { n: 'a'.repeat(1001) },
    { e: 'abc' },
    { e: '@example.org' },
    { p: 'bad' },
    { s: 'Custom' },
    { notes: 'a'.repeat(5001) },
  ]) {
    await call(url, 400, { answers: { ...answers, ...change } }, null)
  }
  await call(url, 409, { answers: { ...answers, stale: 'value' } }, null)
  await call(url, 200, { answers, website: 'spam.invalid' }, null)
  assert.equal((await call('forms')).forms[0].submissionCount, 0)
  await call(url, 200, { answers: { ...answers, p: '+1 (555) 010-1234' } }, null)
})

test('cursor pages are stable while new responses arrive', async (t) => {
  const { call } = setup(t)
  const { form } = await call('forms', 201, def)
  const path = 'forms/' + form.id + '/submissions'
  const send = (n) => call('public/' + form.id, 200, { answers: { ...answers, n: String(n) } }, null)
  for (let n = 0; n < 28; n++) await send(n)
  const page = await call(path)
  assert.equal(page.submissions.length, 25)
  assert.equal(page.submissions[0].answers.n, '27')
  assert.equal(page.submissions[24].answers.n, '3')
  await send(28)
  const rest = await call(path + '?cursor=' + page.nextCursor)
  assert.deepEqual(
    rest.submissions.map((s) => s.answers.n),
    ['2', '1', '0'],
  )
  assert.equal(rest.nextCursor, null)
})

test('submission cannot race an edit or unpublish', async (t) => {
  const { call, db, env } = setup(t)
  const { form } = await call('forms', 201, def)
  const orig = env.DB.prepare
  env.DB.prepare = (sql) => {
    if (sql.startsWith('INSERT INTO cf_submissions')) {
      db.prepare('UPDATE cf_forms SET version = version + 1 WHERE id = ?').run(form.id)
    }
    return orig(sql)
  }
  await call('public/' + form.id, 409, { answers }, null)
  assert.equal((await call('forms')).forms[0].submissionCount, 0)
})

test('conditional branches require visible answers and discard all hidden values, including child branches', async (t) => {
  const { call } = setup(t)
  const top = def.fields[3]
  const child = {
    ...top,
    id: 'part',
    options: ['Side', 'Center'],
    showIf: { fieldId: top.id, equals: 'Window' },
  }
  const grandchild = { ...def.fields[0], showIf: { fieldId: 'part', equals: 'Side' } }
  const fields = [top, child, grandchild]
  const { form } = await call('forms', 201, { ...def, fields })
  assert.deepEqual(form.fields, fields)
  await call('forms', 400, { ...def, fields: [child, top] })
  await call('forms', 400, {
    ...def,
    fields: [top, { ...child, showIf: { fieldId: 's', equals: 'Unknown' } }],
  })
  await call('forms', 400, { ...def, fields: [top, { ...child, showIf: null }] })
  await call('forms', 400, {
    ...def,
    fields: [def.fields[0], { ...child, showIf: { fieldId: 'n', equals: 'Any' } }],
  })
  const post = (status, answers) => call('public/' + form.id, status, { answers }, null)
  await post(400, { s: 'Window' })
  await post(400, { s: 'Window', part: 'Side' })
  await post(200, { s: 'Window', part: 'Side', n: 'Right' })
  await post(200, { s: 'Window', part: 'Center', n: 'Ignored' })
  await post(200, { s: 'Roof', part: 'Side', n: 'Hidden' })
  const result = await call('forms/' + form.id + '/submissions')
  assert.deepEqual(
    result.submissions.map((x) => x.answers),
    [{ s: 'Roof' }, { s: 'Window', part: 'Center' }, { s: 'Window', part: 'Side', n: 'Right' }],
  )
})
