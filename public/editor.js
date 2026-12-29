/* Cleartify Forms · owner editor, submission history and public form.
   Render into a fresh child node so a stale request can never replace a newer route. */
;(() => {
  'use strict'
  const types = {
    text: 'Short text',
    email: 'Email',
    phone: 'Phone number',
    textarea: 'Long text',
    select: 'Dropdown',
  }
  const limits = { text: 1000, email: 254, phone: 50, textarea: 5000, select: 100 }
  const path = (id) => '/api/forms/' + encodeURIComponent(id)
  const publicUrl = (id) => location.origin + '/f/' + encodeURIComponent(id)
  const button = (action, text, cls = 'btn light', attr = '') =>
    `<button type="button" class="${cls}" data-editor-action="${action}" ${attr}>${text}</button>`
  const badge = (form) =>
    `<span class="status ${form.published ? '' : 'fe-draft'}">${form.published ? 'Published' : 'Draft'}</span>`
  const mark = `<a class="fe-mark" href="/" target="_blank" rel="noopener noreferrer"><img src="/logo.svg" alt="" width="22" height="22">Cleartify Forms</a>`
  const msg = (err) => err?.message || 'Something went wrong. Please try again.'
  const safeId = (id) => typeof id === 'string' && /^[\w-]{1,120}$/.test(id)
  const current = (root) => root.isConnected && root.dataset.editorRoute === location.href
  let editorRoot
  window.editorDirty = () => Boolean(editorRoot?.isConnected && editorRoot.dataset.changed === 'yes')

  function mount(isPublic = false) {
    const root = document.createElement('section')
    root.dataset.editorRoute = location.href
    root.className = isPublic ? 'fe fe-public' : 'fe'
    root.innerHTML = '<p role="status" class="fe-note">Loading…</p>'
    document.getElementById(isPublic ? 'app' : 'content').replaceChildren(root)
    return root
  }
  function failure(root, error, retry, isPublic = false) {
    if (!current(root)) return
    root.innerHTML = `<div class="panel fe-message"><h2>${isPublic ? 'Form unavailable' : 'Couldn’t load this form'}</h2>
      <p role="alert">${esc(msg(error))}</p><div class="fe-actions">
      ${isPublic ? '' : button('back', 'All forms')}${button('retry', 'Try again', 'btn primary')}</div></div>`
    root.querySelector('[data-editor-action=retry]').onclick = retry
    if (!isPublic) root.querySelector('[data-editor-action=back]').onclick = () => go('forms')
  }
  function share(form) {
    if (!form.published) return ''
    const url = esc(publicUrl(form.id))
    return `<div class="fe-share">
      <label>${ic('link', 18)}<input readonly type="text" aria-label="Public form link" value="${url}"></label>
      ${button('copy', 'Copy link', 'btn light')}
      <a class="textbtn" href="${url}" target="_blank" rel="noopener noreferrer">Open form</a></div>`
  }
  async function copy(root) {
    const input = root.querySelector('.fe-share input')
    try {
      await navigator.clipboard.writeText(input.value)
      if (current(root)) toast('Form link copied')
    } catch {
      if (!current(root)) return
      input.focus()
      input.select()
      toast('Select Copy to share the highlighted link.')
    }
  }
  function optionList(items, selected) {
    return items
      .map(
        (item) =>
          `<option value="${esc(item)}" ${item === selected ? 'selected' : ''}>${esc(item)}</option>`,
      )
      .join('')
  }

  // The live preview and the published form use identical controls and labels.
  function sheet(form, preview) {
    const fields = form.fields
      .map((f, index) => {
        const attributes = `name="answer-${index}" ${f.required ? 'required' : ''} maxlength="${limits[f.type]}"`
        let control
        if (f.type === 'textarea') control = `<textarea ${attributes} rows="4"></textarea>`
        else if (f.type === 'select') {
          control = `<span class="fe-select"><select name="answer-${index}" ${f.required ? 'required' : ''}>
          <option value="">Choose an option</option>${optionList(f.options || [])}</select>${ic('down', 16)}</span>`
        } else {
          const inputType = f.type === 'phone' ? 'tel' : f.type === 'email' ? 'email' : 'text'
          control = `<input type="${inputType}" ${attributes}>`
        }
        return `<label class="fe-entry"><span>${esc(f.label.trim() || 'Untitled field')}${f.required ? ' <b aria-hidden="true">*</b>' : ''}</span>${control}</label>`
      })
      .join('')
    return `<div class="fe-sheet">
      <div class="fe-sheet-title">
        <h${preview ? '3' : '1'}>${esc(form.title.trim() || 'Untitled form')}</h${preview ? '3' : '1'}>
        ${form.description.trim() ? `<p>${esc(form.description)}</p>` : ''}
      </div>
      <div class="fe-answers">
        ${form.fields.some((f) => f.required) ? '<p class="fe-hint"><b>*</b> Required fields</p>' : ''}
        ${fields}
        ${
          preview
            ? '<button type="button" disabled class="btn primary">Submit</button>'
            : `<label class="fe-trap" aria-hidden="true">Website<input type="text" name="website" autocomplete="off" tabindex="-1"></label>
          <p class="fe-hint">Your answers go to the form owner. Never share passwords or payment details.</p>
          <p role="alert" class="fe-error"></p><button type="submit" class="btn primary">Submit</button>`
        }
      </div>
    </div>`
  }

  window.renderPublicForm = async function renderPublicForm(id) {
    const root = mount(true)
    try {
      if (!safeId(id)) throw new Error('Check the link or contact the form owner.')
      const endpoint = '/api/public/' + encodeURIComponent(id)
      const { form } = await api(endpoint)
      if (!current(root)) return
      document.title = form.title + ' | Cleartify Forms'
      root.innerHTML = `<form class="fe-live" method="post">${sheet(form, false)}</form>${mark}`
      const el = root.querySelector('form')
      el.addEventListener('input', (event) => event.target.setCustomValidity(''))
      el.addEventListener('submit', async (event) => {
        event.preventDefault()
        event.stopPropagation()
        const submit = el.querySelector('[type=submit]')
        if (submit.disabled || !current(root)) return
        const data = new FormData(el)
        const answers = Object.create(null)
        for (const [n, f] of form.fields.entries()) {
          const key = 'answer-' + n
          const field = el.elements.namedItem(key)
          const value = String(data.get(key) || '').trim()
          if (f.required && !value) {
            field.setCustomValidity('Please fill in this field.')
            field.reportValidity()
            return
          }
          answers[f.id] = value
        }
        const error = el.querySelector('.fe-error')
        error.textContent = ''
        submit.disabled = true
        submit.textContent = 'Submitting…'
        for (const control of el.elements) control.disabled = true
        try {
          await api(endpoint, { method: 'POST', body: { answers, website: data.get('website') || '' } })
          if (!current(root)) return
          el.innerHTML = `<section class="fe-message panel" role="status" tabindex="-1"><span class="fe-tick">${ic('check', 27)}</span>
            <h1>Thanks for your response.</h1><p>Your submission was received.</p></section>`
          el.querySelector('[role=status]').focus()
        } catch (e) {
          if (!current(root)) return
          for (const control of el.elements) control.disabled = false
          submit.textContent = 'Submit'
          error.textContent = msg(e)
        }
      })
    } catch (e) {
      failure(root, e, () => renderPublicForm(id), true)
    }
  }

  function fresh() {
    return {
      title: 'Contact us',
      description: '',
      published: false,
      submissionCount: 0,
      fields: [
        { id: 'name', label: 'Full name', type: 'text', required: true },
        { id: 'email', label: 'Email address', type: 'email', required: true },
        { id: 'message', label: 'How can we help?', type: 'textarea', required: true },
      ],
    }
  }
  function optionEditor(f) {
    return `<label class="fe-label">Choices <small>One per line</small>
      <textarea rows="3" required data-fe-key="choices" maxlength="2020">${esc((f.options || []).join('\n'))}</textarea>
    </label>`
  }
  function fieldRow(f, index, length) {
    const move = (action, title, icon, disabled) =>
      button(
        action,
        ic(icon, 18),
        'plain fe-icon',
        `title="${title}" aria-label="${title} field ${index + 1}" ${disabled ? 'disabled' : ''}`,
      )
    return `<div class="fe-row" data-field-index="${index}">
      <div class="fe-between">
        <span class="fe-field-no">Field ${index + 1}</span>
        <div class="fe-icons">
          ${move('earlier', 'Move up', 'down', !index)}
          ${move('later', 'Move down', 'down', index === length - 1)}
          ${move('remove', 'Remove', 'x', length === 1)}
        </div>
      </div>
      <label class="fe-label">Label
        <input type="text" required maxlength="120" data-fe-key="label" placeholder="What would you like to ask?" value="${esc(f.label)}">
      </label>
      <div class="fe-between fe-format">
        <label class="fe-select"><select data-fe-key="type" aria-label="Type for field ${index + 1}">
          ${Object.entries(types)
            .map(
              ([key, label]) =>
                `<option value="${key}" ${key === f.type ? 'selected' : ''}>${label}</option>`,
            )
            .join('')}
        </select>${ic('down', 17)}</label>
        <label class="fe-check"><input type="checkbox" data-fe-key="required" ${f.required ? 'checked' : ''}> Required</label>
      </div>
      <div class="fe-choice-editor">${f.type === 'select' ? optionEditor(f) : ''}</div>
    </div>`
  }
  function normalize(model) {
    return {
      title: model.title.trim(),
      description: model.description.trim(),
      published: model.published,
      fields: model.fields.map((f) => {
        const out = { id: f.id, type: f.type, required: f.required, label: f.label.trim() }
        if (f.type === 'select') out.options = (f.options || []).map((x) => x.trim()).filter(Boolean)
        return out
      }),
    }
  }
  function builder(form) {
    const id = form.id
    const count = form.submissionCount || 0
    return `<div class="fe-between fe-back">
      ${button('back', 'All forms', 'textbtn')}
      ${id ? button('responses', `Submissions (${count})`, 'textbtn') : ''}
    </div>
    <div class="fe-between fe-head">
      <div class="fe-title"><h1>${id ? 'Edit form' : 'New form'}</h1>${badge(form)}</div>
      <div class="fe-actions">
        ${
          form.published
            ? button('unpublish', 'Unpublish') + button('save', 'Save changes', 'btn primary')
            : button('save', 'Save draft') + button('publish', 'Publish', 'btn primary')
        }
      </div>
    </div>
    ${share(form)}
    <div class="fe-switch">
      ${button('build', 'Edit', 'fe-mode', 'aria-pressed="true"')}
      ${button('preview', 'Preview', 'fe-mode', 'aria-pressed="false"')}
    </div>
    <p class="fe-error" role="alert"></p>
    <div class="fe-workbench">
      <form class="fe-builder" method="post">
        <fieldset>
          <div class="fe-section panel">
            <h2>Form details</h2>
            <label class="fe-label">Title
              <input type="text" required maxlength="100" data-fe-key="title" value="${esc(form.title)}">
            </label>
            <label class="fe-label">Description <small>Optional</small>
              <textarea rows="2" maxlength="1000" data-fe-key="description" placeholder="Tell people what to expect.">${esc(form.description)}</textarea>
            </label>
          </div>
          <div class="fe-fields panel">
            <div class="fe-between fe-field-top"><h2>Fields</h2><span class="fe-num"></span></div>
            <div class="fe-fields-list"></div>
            ${button('add', ic('plus', 17) + 'Add field', 'btn light fe-add')}
          </div>
        </fieldset>
        <div class="fe-between fe-bottom"><span class="fe-dirty" role="status"></span>
          ${button('save', form.published ? 'Save changes' : 'Save draft', 'btn primary')}</div>
      </form>
      <section class="fe-preview">
        <h2>Live preview</h2>
        <div class="fe-paper"><fieldset disabled class="fe-frame"></fieldset></div>
      </section>
    </div>`
  }

  window.renderEditor = async function renderEditor(id) {
    const root = mount()
    editorRoot = root
    let form
    try {
      if (!safeId(id)) throw new Error('Invalid form link.')
      form = id === 'new' ? fresh() : (await api(path(id))).form
      if (!current(root)) return
    } catch (e) {
      failure(root, e, () => renderEditor(id))
      return
    }
    let saved = JSON.stringify(normalize(form)),
      busy = false
    const find = (selector) => root.querySelector(selector)
    function preview() {
      const changed = JSON.stringify(normalize(form)) !== saved
      root.dataset.changed = changed ? 'yes' : 'no'
      find('.fe-dirty').textContent = changed ? 'Unsaved changes' : form.id ? 'Saved' : 'New form'
      find('.fe-frame').innerHTML = sheet(form, true)
    }
    function list() {
      const fields = form.fields
      find('.fe-fields-list').innerHTML = fields.map((f, i) => fieldRow(f, i, fields.length)).join('')
      find('.fe-num').textContent = fields.length + ' of 20'
      find('.fe-add').disabled = fields.length >= 20
      preview()
    }
    function draw() {
      root.innerHTML = builder(form)
      list()
    }
    function mode(previewing) {
      root.classList.toggle('fe-previewing', previewing)
      find('[data-editor-action=build]').setAttribute('aria-pressed', String(!previewing))
      find('[data-editor-action=preview]').setAttribute('aria-pressed', String(previewing))
    }
    function readInput(event) {
      const target = event.target
      const key = target.dataset.feKey
      if (!key || busy || !current(root)) return
      target.setCustomValidity('')
      find('.fe-error').textContent = ''
      const row = target.closest('[data-field-index]')
      if (!row) {
        form[key] = target.value
      } else {
        const field = form.fields[Number(row.dataset.fieldIndex)]
        if (key === 'choices') field.options = target.value.split('\n')
        else if (key === 'required') field.required = target.checked
        else field[key] = target.value
        if (key === 'type') {
          field.options ??= ['Option 1', 'Option 2']
          row.querySelector('.fe-choice-editor').innerHTML =
            field.type === 'select' ? optionEditor(field) : ''
        }
      }
      preview()
    }
    function validate(body) {
      const ownerForm = find('.fe-builder')
      const invalid = (node, message) => {
        mode(false)
        node.setCustomValidity(message)
        node.reportValidity()
        return false
      }
      if (!body.title) return invalid(find('[data-fe-key=title]'), 'Add a form title.')
      for (const [i, f] of body.fields.entries()) {
        const row = find(`[data-field-index="${i}"]`)
        if (!f.label) return invalid(row.querySelector('[data-fe-key=label]'), 'Add a field label.')
        if (f.type !== 'select') continue
        if (
          !f.options.length ||
          f.options.length > 20 ||
          f.options.some((s) => s.length > 100) ||
          new Set(f.options).size !== f.options.length
        ) {
          return invalid(
            row.querySelector('[data-fe-key=choices]'),
            'Use 1 to 20 distinct choices, each up to 100 characters.',
          )
        }
      }
      if (!ownerForm.checkValidity()) {
        mode(false)
        ownerForm.reportValidity()
        return false
      }
      return true
    }
    async function save(action) {
      if (!current(root) || busy) return
      const submit = normalize(form)
      if (!validate(submit)) return
      if (action === 'publish') submit.published = true
      if (action === 'unpublish') {
        if (
          !window.confirm(
            'Save your changes and stop accepting submissions? Existing responses will stay in your workspace.',
          )
        )
          return
        submit.published = false
      }
      busy = true
      root.dataset.changed = 'yes'
      const buttons = [...root.querySelectorAll('button:not(:disabled)')]
      buttons.forEach((button) => (button.disabled = true))
      find('.fe-builder fieldset').disabled = true
      find('.fe-dirty').textContent = 'Saving…'
      const error = find('.fe-error')
      error.textContent = ''
      try {
        const existing = Boolean(form.id)
        const result = await api(existing ? path(form.id) : '/api/forms', {
          method: existing ? 'PUT' : 'POST',
          body: submit,
        })
        if (!current(root)) return
        form = result.form
        root.dataset.changed = 'no'
        saved = JSON.stringify(normalize(form))
        toast(
          action === 'publish'
            ? 'Form published'
            : action === 'unpublish'
              ? 'Form unpublished'
              : 'Form saved',
        )
        if (!existing) {
          go('edit/' + form.id)
          return
        }
        draw()
        if (action === 'publish') find('.fe-share input')?.focus()
      } catch (e) {
        if (!current(root)) return
        buttons.forEach((button) => (button.disabled = false))
        find('.fe-builder fieldset').disabled = false
        preview()
        error.textContent = msg(e)
        error.scrollIntoView({ block: 'center' })
      } finally {
        busy = false
      }
    }
    draw()
    root.addEventListener('input', readInput)
    root.addEventListener('submit', (event) => {
      event.preventDefault()
      event.stopPropagation()
      save('save')
    })
    root.addEventListener('click', (event) => {
      const trigger = event.target.closest('[data-editor-action]')
      if (!trigger || busy || !current(root)) return
      const action = trigger.dataset.editorAction
      if (action === 'back') return go('forms')
      if (action === 'responses') return go('responses/' + form.id)
      if (action === 'copy') return copy(root)
      if (['publish', 'unpublish', 'save'].includes(action)) return save(action)
      if (action === 'build' || action === 'preview') return mode(action === 'preview')
      const fields = form.fields
      let index = Number(trigger.closest('[data-field-index]')?.dataset.fieldIndex)
      if (action === 'add' && fields.length < 20) {
        index = fields.length
        fields.push({ id: 'f_' + crypto.randomUUID(), label: '', type: 'text', required: false })
      } else if (action === 'remove' && fields.length > 1) {
        fields.splice(index, 1)
        index = Math.min(index, fields.length - 1)
      } else if (action === 'earlier' || action === 'later') {
        const next = index + (action === 'earlier' ? -1 : 1)
        if (next < 0 || next >= fields.length) return
        ;[fields[index], fields[next]] = [fields[next], fields[index]]
        index = next
      } else return
      list()
      find(`[data-field-index="${index}"] [data-fe-key=label]`).focus()
    })
  }

  function responseCard(submission, expanded) {
    const fields = submission.fields || []
    const values = submission.answers || {}
    const date = new Date(submission.createdAt).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    })
    const first = fields.find((field) => values[field.id])
    const name = first ? values[first.id].slice(0, 75) : 'Submission'
    return `<details class="fe-response" ${expanded ? 'open' : ''}>
      <summary><span>${esc(name)}</span><time datetime="${esc(submission.createdAt)}">${esc(date)}</time>${ic('down', 18)}</summary>
      <dl>${fields.map((f) => `<div><dt>${esc(f.label)}</dt><dd>${esc(values[f.id] || '—')}</dd></div>`).join('')}</dl>
    </details>`
  }
  window.renderResponses = async function renderResponses(id) {
    const root = mount()
    const retry = () => renderResponses(id)
    try {
      if (!safeId(id)) throw new Error('Invalid form link.')
      const [{ form }, data] = await Promise.all([api(path(id)), api(path(id) + '/submissions')])
      if (!current(root)) return
      const count = form.submissionCount ?? data.submissions.length
      root.innerHTML = `<div class="fe-between fe-back">${button('back', 'All forms', 'textbtn')}${badge(form)}</div>
        <div class="fe-between fe-head"><div><h1>Submissions</h1><p>${esc(form.title)}</p></div>
          <div class="fe-actions">${button('refresh', ic('cycle', 17) + 'Refresh')}${button('edit', 'Edit form', 'btn primary')}</div>
        </div>
        ${share(form)}
        <div class="panel fe-records">
          <div class="fe-between"><h2>${count} ${count === 1 ? 'response' : 'responses'}</h2><small>Newest first</small></div>
          <div class="fe-record-list">${
            data.submissions.map((submission, i) => responseCard(submission, i === 0)).join('') ||
            `<div class="fe-message">${ic('Forms', 28)}<h3>No submissions yet</h3><p>${form.published ? 'Share your form link to start collecting answers.' : 'Publish your form to start collecting answers.'}</p></div>`
          }</div>
          <p role="alert" class="fe-error"></p>
          ${button('more', 'Load more', 'btn light fe-more', data.nextCursor ? '' : 'hidden')}
        </div>`
      let cursor = data.nextCursor
      root.addEventListener('click', async (event) => {
        const trigger = event.target.closest('[data-editor-action]')
        if (!trigger || !current(root)) return
        const action = trigger.dataset.editorAction
        if (action === 'back') return go('forms')
        if (action === 'edit') return go('edit/' + id)
        if (action === 'copy') return copy(root)
        if (action === 'refresh') return retry()
        if (action !== 'more' || !cursor || trigger.disabled) return
        trigger.disabled = true
        const error = root.querySelector('.fe-error')
        error.textContent = ''
        try {
          const page = await api(path(id) + '/submissions?cursor=' + encodeURIComponent(cursor))
          if (!current(root)) return
          root
            .querySelector('.fe-record-list')
            .insertAdjacentHTML(
              'beforeend',
              page.submissions.map((item) => responseCard(item, false)).join(''),
            )
          cursor = page.nextCursor
          trigger.hidden = !cursor
        } catch (e) {
          if (current(root)) error.textContent = msg(e)
        } finally {
          trigger.disabled = false
        }
      })
    } catch (e) {
      failure(root, e, retry)
    }
  }
})()
