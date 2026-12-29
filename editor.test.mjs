import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setImmediate as flush } from 'node:timers/promises'
import { Script } from 'node:vm'
import { JSDOM } from 'jsdom'

const scripts = ['shared', 'editor'].map((name) => {
  const filename = 'public/' + name + '.js'
  return new Script(readFileSync(new URL(filename, import.meta.url), 'utf8'), { filename })
})
const action = (name) => `[data-editor-action="${name}"]`
const row = (index) => `[data-field-index="${index}"] `
const setting = (index, key) => row(index) + `[data-fe-key="${key}"]`
const answer = (index) => `[name="answer-${index}"]`

// Use the shipped editor and browser event handlers. No network or account is needed.
function page(t, route = '/#edit/new') {
  const dom = new JSDOM('<main id="app"><div id="content"></div></main><div id="toast"></div>', {
    url: 'https://example.test' + route,
    runScripts: 'outside-only',
  })
  const w = dom.window
  const errors = []
  w.addEventListener('error', (event) => errors.push(event.message))
  t.after(() => {
    w.close()
    assert.deepEqual(errors, [])
  })
  for (const script of scripts) script.runInContext(dom.getInternalVMContext())
  function find(selector) {
    const node = w.document.querySelector(selector)
    assert.ok(node, 'Expected ' + selector)
    return node
  }
  function input(selector, value) {
    const node = find(selector)
    node.value = value
    node.dispatchEvent(new w.Event('input', { bubbles: true }))
  }
  function drag(source, y) {
    // JSDOM does not lay out rows. Give each one a known 100px target.
    w.document.querySelectorAll('.fe-row').forEach((node, i) => {
      node.getBoundingClientRect = () => ({ top: i * 100, height: 100 })
    })
    const dataTransfer = { setData() {} }
    for (const type of ['dragstart', 'dragover', 'drop']) {
      const target = find(type === 'dragstart' ? source : '.fe-fields-list')
      const event = new w.MouseEvent(type, { bubbles: true, cancelable: true, clientY: y })
      Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
      target.dispatchEvent(event)
    }
  }
  return { w, find, input, drag }
}

function template() {
  return {
    title: 'Service request',
    description: '',
    published: false,
    fields: [
      { id: 'visit', label: 'Site visit?', type: 'select', options: ['Yes', 'No'], required: true },
      { id: 'day', label: 'Day', type: 'select', options: ['Mon', 'Tue'], required: true },
      { id: 'notes', label: 'Details', type: 'text', required: true },
    ],
  }
}

test('insert a palette field, drag to reorder, and use the keyboard-accessible move buttons', async (t) => {
  const { w, find, drag } = page(t)
  w.formTemplate = template
  w.formFieldLimit = () => 4
  await w.renderEditor('new')
  assert.equal(w.editorDirty(), false)
  drag('[data-new="phone"]', 110)
  assert.equal(find(setting(1, 'type')).value, 'phone')
  assert.equal(find('[data-new="email"]').disabled, true)
  assert.equal(w.editorDirty(), true)
  drag('[data-move="1"]', 390)
  assert.equal(find(setting(3, 'type')).value, 'phone')
  find(row(3) + action('earlier')).click()
  assert.equal(find(setting(2, 'type')).value, 'phone')
  assert.equal(w.document.activeElement, find(row(2) + action('earlier')))
  find(row(2) + action('remove')).click()
  assert.equal(find('[data-new="email"]').disabled, false)
  assert.equal(w.editorDirty(), false)
})

test('chained rules preview live, prevent broken dependencies and survive publication', async (t) => {
  const { w, find, input, drag } = page(t)
  let saved, route
  w.formTemplate = template
  w.go = (target) => (route = target)
  w.api = async (path, options) => {
    if (options?.method === 'POST') saved = { ...structuredClone(options.body), id: 'request' }
    return { form: saved }
  }
  await w.renderEditor('new')
  input(setting(1, 'source'), 'visit')
  input(setting(1, 'equals'), 'Yes')
  input(setting(2, 'source'), 'day')
  input(setting(2, 'equals'), 'Mon')
  assert.equal(find(answer(1)).disabled, true)
  input(answer(0), 'Yes')
  assert.equal(find(answer(1)).disabled, false)
  assert.equal(find(answer(2)).disabled, true)
  input(answer(1), 'Mon')
  assert.equal(find(answer(2)).disabled, false)
  input(answer(0), 'No')
  assert.equal(find(answer(2)).disabled, true)
  assert.equal(find(answer(1)).value, '')

  drag('[data-move="0"]', 290)
  find(row(0) + action('remove')).click()
  input(setting(0, 'type'), 'text')
  assert.equal(find(setting(0, 'type')).value, 'select')
  assert.equal(find(setting(1, 'source')).value, 'visit')
  input(setting(0, 'choices'), 'Sure\nNo')
  find(action('publish')).click()
  assert.equal(saved, undefined)
  assert.equal(find(setting(1, 'equals')).validity.valid, false)
  input(setting(1, 'equals'), 'Sure')
  find('[data-fe-key="notify"]').click()
  find(action('publish')).click()
  await flush()
  assert.equal(route, 'edit/request')
  assert.equal(saved.published, true)
  assert.equal(saved.notify, true)
  assert.deepEqual(saved.fields[1].showIf, { fieldId: 'visit', equals: 'Sure' })
  assert.deepEqual(saved.fields[2].showIf, { fieldId: 'day', equals: 'Mon' })
  await w.renderEditor(saved.id)
  assert.equal(find(setting(1, 'equals')).value, 'Sure')
  assert.equal(find('[data-fe-key="notify"]').checked, true)
})

test('public forms clear hidden answers, skip hidden required controls and recover from a failed submit', async (t) => {
  const { w, find, input } = page(t, '/f/request')
  const form = template()
  form.fields[1].showIf = { fieldId: 'visit', equals: 'Yes' }
  form.fields[2].showIf = { fieldId: 'day', equals: 'Mon' }
  const submissions = []
  w.api = async (path, options) => {
    if (!options) return { form }
    submissions.push(structuredClone(options.body.answers))
    if (submissions.length === 1) throw new Error('Retry later')
    return { ok: true }
  }
  await w.renderPublicForm('request')
  input(answer(0), 'Yes')
  input(answer(1), 'Mon')
  assert.equal(find('form').checkValidity(), false)
  input(answer(2), 'Should never be sent')
  input(answer(0), 'No')
  assert.equal(find(answer(2)).value, '')
  assert.equal(find('form').checkValidity(), true)
  find('[type="submit"]').click()
  await flush()
  assert.deepEqual(submissions, [{ visit: 'No' }])
  assert.equal(find('.fe-error').textContent, 'Retry later')
  assert.equal(find(answer(1)).disabled, true)
  assert.equal(find(answer(2)).disabled, true)
  input(answer(0), 'Yes')
  input(answer(1), 'Tue')
  find('[type="submit"]').click()
  await flush()
  assert.deepEqual(submissions[1], { visit: 'Yes', day: 'Tue' })
  assert.ok(find('.fe-tick'))
})
