import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const share = readFileSync(new URL('./public/share.js', import.meta.url), 'utf8')
const resize = readFileSync(new URL('./wordpress/cleartify-forms/resize.js', import.meta.url), 'utf8')

function exporter(api) {
  const data = { clicks: 0 }
  const link = {
    click() {
      data.clicks++
    },
    remove() {},
  }
  const button = {
    isConnected: true,
    innerHTML: 'Export CSV',
    disabled: false,
    setAttribute() {},
    removeAttribute() {},
  }
  const window = {}
  runInNewContext(share, {
    window,
    api,
    location: { pathname: '/' },
    Blob,
    document: { createElement: () => link, body: { appendChild() {} } },
    URL: {
      createObjectURL(blob) {
        data.blob = blob
        return 'blob:export'
      },
    },
    toast(text) {
      data.notice = text
    },
    setTimeout() {},
  })
  return {
    button,
    data,
    link,
    run: () =>
      window.exportFormCsv(
        { id: 'form', title: 'Quote / 12', fields: [{ id: 'n', label: 'Name' }] },
        button,
      ),
  }
}

test('CSV uses every owner page, preserves historical labels, and protects spreadsheet cells', async () => {
  const paths = []
  const fixture = exporter(async (path) => {
    paths.push(path)
    const first = paths.length === 1
    return {
      submissions: first
        ? [
            {
              id: 's2',
              createdAt: 'now',
              fields: [
                { id: 'n', label: 'Name' },
                { id: 'b', label: 'Name' },
                { id: 'x', label: '=Test' },
              ],
              answers: { n: 'José, "J"\nX', b: ' @SUM(1)', x: '\u200B+123' },
            },
          ]
        : [
            {
              id: 's1',
              createdAt: 'yesterday',
              fields: [
                { id: 'n', label: 'Former name' },
                { id: 'd', label: 'Removed field' },
              ],
              answers: { n: '-5', d: 'old' },
            },
          ],
      nextCursor: first ? 's2' : null,
    }
  })
  await fixture.run()
  assert.deepEqual(paths, ['/api/forms/form/submissions', '/api/forms/form/submissions?cursor=s2'])
  assert.equal(fixture.data.clicks, 1)
  assert.equal(fixture.button.disabled, false)
  assert.equal(fixture.button.innerHTML, 'Export CSV')
  assert.match(fixture.link.download, /^cleartify-Quote-12-\d{4}-\d\d-\d\d\.csv$/)
  assert.equal(
    Buffer.from(await fixture.data.blob.arrayBuffer()).toString(),
    '\uFEFF"Submission ID","Submitted at (UTC)","Name","Name (2)","\'=Test","Former name","Removed field"\r\n' +
      '"s2","now","José, ""J""\nX","\' @SUM(1)","\'\u200B+123","",""\r\n' +
      '"s1","yesterday","","","","\'-5","old"\r\n',
  )
})

test('exports headers for empty forms and never downloads partial or stale data', async () => {
  const empty = exporter(async () => ({ submissions: [], nextCursor: null }))
  await empty.run()
  assert.equal(await empty.data.blob.text(), '"Submission ID","Submitted at (UTC)","Name"\r\n')
  const interrupted = exporter(async () => ({ submissions: [], nextCursor: 'loop' }))
  await interrupted.run()
  assert.equal(interrupted.data.clicks, 0)
  assert.match(interrupted.data.notice, /interrupted/)
  const denied = exporter(async () => {
    throw new Error('Please sign in.')
  })
  await denied.run()
  assert.equal(denied.data.clicks, 0)
  assert.equal(denied.data.notice, 'Please sign in.')
  const stale = exporter(async () => {
    stale.button.isConnected = false
    return { submissions: [], nextCursor: null }
  })
  await stale.run()
  assert.equal(stale.data.clicks, 0)
})

test('WordPress accepts sizes only from the matching Cleartify frame and origin', () => {
  const events = {}
  const requests = []
  const contentWindow = {
    postMessage(data, target) {
      requests.push([data.id, target])
    },
  }
  const frame = { dataset: { cleartifyForm: 'demo' }, contentWindow, style: {} }
  const second = { ...frame, contentWindow: { postMessage() {} }, style: {} }
  runInNewContext(resize, {
    window: {
      addEventListener(key, cb) {
        events[key] = cb
      },
    },
    document: { querySelectorAll: () => [frame, second], addEventListener() {} },
  })
  assert.deepEqual(requests, [['demo', 'https://cleartify.com']])
  const event = {
    source: contentWindow,
    origin: 'https://cleartify.com',
    data: { type: 'cleartify:height', id: 'demo', height: 700 },
  }
  events.message({ ...event, origin: 'https://other.example' })
  events.message({ ...event, source: {} })
  for (const patch of [
    { id: 'wrong' },
    { height: '30%' },
    { height: -1 },
    { height: 100000 },
    { type: 'unknown' },
  ]) {
    events.message({ ...event, data: { ...event.data, ...patch } })
  }
  assert.equal(frame.style.height, undefined)
  events.message(event)
  assert.equal(frame.style.height, '700px')
  assert.equal(second.style.height, undefined)
})

test('embedded pages send only form ID and dimensions to the requesting parent', () => {
  const sent = [],
    events = {}
  let height = 540.5
  const parent = {
    postMessage(data, target) {
      sent.push([JSON.stringify(data), target])
    },
  }
  const app = { getBoundingClientRect: () => ({ height }) }
  runInNewContext(share, {
    window: {
      parent,
      addEventListener(key, cb) {
        events[key] = cb
      },
    },
    location: { pathname: '/embed/demo' },
    document: { documentElement: { classList: { add() {} } }, getElementById: () => app },
    ResizeObserver: class {
      constructor(cb) {
        events.resize = cb
      }
      observe(node) {
        assert.equal(node, app)
      }
    },
  })
  const event = {
    origin: 'https://example.org',
    source: parent,
    data: { type: 'cleartify:measure', id: 'demo' },
  }
  events.message({ ...event, source: {} })
  events.message({ ...event, origin: 'null' })
  events.message({ ...event, data: { ...event.data, id: 'other' } })
  events.resize()
  assert.deepEqual(sent, [])
  events.message(event)
  events.resize()
  height = 300
  events.resize()
  assert.deepEqual(
    sent,
    [541, 300].map((h) => [
      JSON.stringify({ type: 'cleartify:height', id: 'demo', height: h }),
      event.origin,
    ]),
  )
})
