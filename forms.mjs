// The Worker checks request origin and abuse limits before dispatching here.
// Form ownership always comes from the verified user, never the request body.
import { isPro } from './billing.mjs'

const MAX_BYTES = 256 * 1024
const PAGE = 25
const ID = /^[a-zA-Z0-9_-]{1,64}$/
const LIMITS = { text: 1000, email: 254, phone: 50, textarea: 5000, select: 100 }
const record = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const json = (value, status = 200) =>
  Response.json(value, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  })

class InputError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}
function requireValue(ok, message, status) {
  if (!ok) throw new InputError(message, status)
}

async function readJson(request) {
  requireValue(
    /^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || ''),
    'Send a JSON request.',
    415,
  )
  requireValue(Number(request.headers.get('content-length')) <= MAX_BYTES, 'Request is too large.', 413)
  const reader = request.body?.getReader()
  requireValue(reader, 'A request body is required.')
  const decoder = new TextDecoder()
  let bytes = 0,
    text = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > MAX_BYTES) {
      await reader.cancel().catch(() => {})
      throw new InputError('Request is too large.', 413)
    }
    text += decoder.decode(value, { stream: true })
  }
  let data
  try {
    data = JSON.parse(text + decoder.decode())
  } catch {
    throw new InputError('Invalid JSON.')
  }
  requireValue(record(data), 'Expected a JSON object.')
  return data
}

function clean(value, name, limit, required = true) {
  requireValue(typeof value === 'string', 'Invalid ' + name + '.')
  const text = value.trim()
  requireValue(!required || text, 'Please enter ' + name + '.')
  requireValue(text.length <= limit, name + ' may contain up to ' + limit + ' characters.')
  return text
}

function definition(data, limit) {
  requireValue(
    data.notify === undefined || typeof data.notify === 'boolean',
    'Choose a notification setting.',
  )
  const title = clean(data.title, 'form title', 100)
  const description = clean(data.description ?? '', 'description', 1000, false)
  requireValue(typeof data.published === 'boolean', 'Choose whether to publish the form.')
  requireValue(
    Array.isArray(data.fields) && data.fields.length >= 1 && data.fields.length <= limit,
    'Include between 1 and ' + limit + ' fields.',
  )
  const ids = new Set()
  const choices = new Map()
  const fields = data.fields.map((f, i) => {
    requireValue(
      record(f) &&
        typeof f.id === 'string' &&
        ID.test(f.id) &&
        !Object.hasOwn(Object.prototype, f.id) &&
        !ids.has(f.id),
      'Each field needs a unique, valid ID.',
    )
    ids.add(f.id)
    requireValue(
      typeof f.type === 'string' && Object.hasOwn(LIMITS, f.type) && typeof f.required === 'boolean',
      'Invalid field settings.',
    )
    const label = clean(f.label, 'label for field ' + (i + 1), 120)
    const field = { id: f.id, label, type: f.type, required: f.required }
    if (f.type === 'select') {
      requireValue(
        Array.isArray(f.options) && f.options.length >= 1 && f.options.length <= 20,
        'Include between 1 and 20 choices.',
      )
      field.options = f.options.map((v) => clean(v, 'choice', 100))
      requireValue(new Set(field.options).size === field.options.length, 'Each choice must be unique.')
    }
    // Earlier dropdowns only. This also rules out cycles and self references.
    if (f.showIf !== undefined) {
      const rule = f.showIf
      requireValue(
        record(rule) && choices.get(rule.fieldId)?.includes(rule.equals),
        'Choose an option from an earlier dropdown for field ' + (i + 1) + '.',
      )
      field.showIf = { fieldId: rule.fieldId, equals: rule.equals }
    }
    if (field.options) choices.set(field.id, field.options)
    return field
  })
  return [title, description, JSON.stringify(fields), Number(data.published)]
}

function submission(input, fields) {
  requireValue(record(input), 'Please submit your answers.')
  const keys = new Set(fields.map((f) => f.id))
  requireValue(
    Object.keys(input).every((k) => keys.has(k)),
    'The form changed. Refresh and try again.',
    409,
  )
  const answers = Object.create(null)
  for (const f of fields) {
    // Resolve dependencies against validated, visible answers only. Never persist
    // stale browser values or deliberately supplied answers to hidden fields.
    if (f.showIf && answers[f.showIf.fieldId] !== f.showIf.equals) continue
    const value = clean(
      Object.hasOwn(input, f.id) ? input[f.id] : '',
      f.label,
      LIMITS[f.type],
      f.required,
    )
    if (!value) continue
    if (f.type === 'email') {
      requireValue(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), 'Please enter a valid email address.')
    }
    if (f.type === 'phone') {
      requireValue(
        /^[+0-9(). #xX-]+$/.test(value) && /[0-9]/.test(value),
        'Please enter a valid phone number.',
      )
    }
    if (f.type === 'select') requireValue(f.options.includes(value), 'Choose an available option.')
    answers[f.id] = value
  }
  return JSON.stringify(answers)
}

const FORM_QUERY = `SELECT id, title, description, fields, published, created_at, updated_at,
  EXISTS (SELECT 1 FROM cf_form_alerts a WHERE a.form_id=f.id) AS notify,
  (SELECT count(*) FROM cf_submissions s WHERE s.form_id = f.id) AS submission_count
  FROM cf_forms f WHERE owner_id = ?`
function formatForm(row) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    fields: JSON.parse(row.fields),
    published: Boolean(row.published),
    notify: Boolean(row.notify),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    submissionCount: row.submission_count,
  }
}
const found = (row) => {
  requireValue(row, 'Form not found.', 404)
  return row
}
const unsupported = () => json({ error: 'Method not allowed.' }, 405)

async function publicForm(request, db, id, onSubmitted) {
  if (!['GET', 'POST'].includes(request.method)) return unsupported()
  const row = found(
    await db
      .prepare(
        `SELECT id, title, description, fields, version,
      EXISTS (SELECT 1 FROM cf_form_alerts WHERE form_id=cf_forms.id) AS notify
    FROM cf_forms WHERE id = ? AND published = 1`,
      )
      .bind(id)
      .first(),
  )
  const fields = JSON.parse(row.fields)
  if (request.method === 'GET')
    return json({ form: { id, title: row.title, description: row.description, fields } })

  const body = await readJson(request)
  // Bots that fill the hidden website field see the same response as real users.
  if (body.website) return json({ ok: true })
  const answers = submission(body.answers, fields)
  // Write the exact field definitions used for validation. Reject simultaneous
  // edits and unpublishing even when they occur between the read and write.
  const result = await db
    .prepare(
      `INSERT INTO cf_submissions(id, form_id, created_at, answers, fields)
    SELECT ?, id, ?, ?, fields FROM cf_forms WHERE id = ? AND published = 1 AND version = ?`,
    )
    .bind(crypto.randomUUID(), new Date().toISOString(), answers, id, row.version)
    .run()
  requireValue(result.meta.changes === 1, 'The form changed. Refresh and try again.', 409)
  if (row.notify && onSubmitted) onSubmitted(id)
  return json({ ok: true })
}

async function submissions(db, owner, id, cursor) {
  found(await db.prepare('SELECT 1 FROM cf_forms WHERE owner_id = ? AND id = ?').bind(owner, id).first())
  if (cursor !== null) requireValue(ID.test(cursor), 'Invalid cursor.')
  const query = `SELECT s.id, s.created_at, s.answers, s.fields
    FROM cf_submissions s JOIN cf_forms f ON f.id = s.form_id
    WHERE f.owner_id = ? AND s.form_id = ?
    ${cursor ? 'AND s.seq < (SELECT seq FROM cf_submissions WHERE form_id = ? AND id = ?)' : ''}
    ORDER BY s.seq DESC LIMIT ?`
  const { results } = await db
    .prepare(query)
    .bind(owner, id, ...(cursor ? [id, cursor] : []), PAGE + 1)
    .all()
  return json({
    submissions: results.slice(0, PAGE).map((s) => ({
      id: s.id,
      createdAt: s.created_at,
      fields: JSON.parse(s.fields),
      answers: JSON.parse(s.answers),
    })),
    nextCursor: results.length > PAGE ? results[PAGE - 1].id : null,
  })
}

async function route(request, env, user, onSubmitted) {
  const db = env.DB
  const url = new URL(request.url)
  const path = /^\/api\/(forms|public)(?:\/([a-zA-Z0-9_-]{1,64})(\/submissions)?)?$/.exec(url.pathname)
  if (!path) return json({ error: 'Not found.' }, 404)
  const [, group, id, sub] = path
  if (group === 'public') {
    if (!id || sub) return json({ error: 'Not found.' }, 404)
    return publicForm(request, db, id, onSubmitted)
  }
  requireValue(user?.id, 'Please sign in.', 401)
  const method = request.method
  const owner = user.id
  if (sub)
    return method === 'GET' ? submissions(db, owner, id, url.searchParams.get('cursor')) : unsupported()
  if (method === 'GET' && !id) {
    const { results } = await db
      .prepare(FORM_QUERY + ' ORDER BY created_at DESC, id DESC')
      .bind(owner)
      .all()
    return json({ forms: results.map(formatForm) })
  }
  const get = async (key) =>
    formatForm(
      found(
        await db
          .prepare(FORM_QUERY + ' AND id = ?')
          .bind(owner, key)
          .first(),
      ),
    )
  if (method === 'GET') return json({ form: await get(id) })
  if ((!id && method === 'POST') || (id && method === 'PUT')) {
    const data = await readJson(request)
    const existing = id ? await get(id) : null
    // Keep existing longer forms editable after a plan change.
    let limit = Math.max(20, existing?.fields.length || 0)
    if (data.fields?.length > limit && (await isPro(env, owner))) limit = 50
    const values = definition(data, limit)
    const now = new Date().toISOString()
    const key = id || crypto.randomUUID()
    const save = id
      ? db
          .prepare(
            `UPDATE cf_forms SET title = ?, description = ?, fields = ?,
          published = ?, updated_at = ?, version = version + 1 WHERE owner_id = ? AND id = ?`,
          )
          .bind(...values, now, owner, key)
      : db
          .prepare(
            `INSERT INTO cf_forms
          (id, owner_id, title, description, fields, published, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(key, owner, ...values, now, now)
    if (data.notify !== undefined) {
      // Initialize to the newest submission when enabled. Saving again must
      // never advance the watermark or drop pending deliveries.
      const preference = data.notify
        ? db
            .prepare(
              `INSERT OR IGNORE INTO cf_form_alerts(form_id,seen_seq)
            SELECT id, COALESCE((SELECT MAX(seq) FROM cf_submissions s WHERE s.form_id=f.id),0)
            FROM cf_forms f WHERE f.id=? AND owner_id=?`,
            )
            .bind(key, owner)
        : db
            .prepare(
              `DELETE FROM cf_form_alerts WHERE form_id=? AND EXISTS
            (SELECT 1 FROM cf_forms WHERE id=? AND owner_id=?)`,
            )
            .bind(key, key, owner)
      const [result] = await db.batch([save, preference])
      found(result.meta.changes === 1)
    } else {
      found((await save.run()).meta.changes === 1)
    }
    return json({ form: await get(key) }, id ? 200 : 201)
  }
  return unsupported()
}

export async function formsApi(request, env, user, onSubmitted) {
  try {
    return await route(request, env, user, onSubmitted)
  } catch (error) {
    if (error instanceof InputError) return json({ error: error.message }, error.status)
    throw error // The Worker owns logging and generic 500 responses.
  }
}
