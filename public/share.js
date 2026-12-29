/* Public embeds and owner-only export. Loaded after shared.js. */
;(() => {
  'use strict'

  const embedded = /^\/embed\/([\w-]{1,64})\/?$/.exec(location.pathname)
  if (embedded) {
    document.documentElement.classList.add('cf-embedded')
    if (window.parent !== window) enableSizing(embedded[1])
  }

  // A shortcode's parent asks us to measure the form. Only send dimensions
  // back to the verified requesting window. Answers never leave the iframe.
  function enableSizing(id) {
    let origin
    let lastHeight = 0
    const app = document.getElementById('app')
    function measure() {
      if (!origin) return
      const height = Math.ceil(app.getBoundingClientRect().height)
      if (!height || height === lastHeight) return
      lastHeight = height
      window.parent.postMessage({ type: 'cleartify:height', id, height }, origin)
    }
    window.addEventListener('message', (event) => {
      if (
        event.source !== window.parent ||
        !/^https?:\/\//.test(event.origin) ||
        event.data?.type !== 'cleartify:measure' ||
        event.data.id !== id
      )
        return
      origin = event.origin
      lastHeight = 0
      measure()
    })
    if (typeof ResizeObserver === 'function') new ResizeObserver(measure).observe(app)
  }

  window.embedForm = function embedForm(form) {
    if (!form?.published || !/^[\w-]{1,64}$/.test(form.id)) {
      toast('Publish this form before embedding it.')
      return
    }
    const shortcode = `[cleartify_form id="${form.id}"]`
    const height = Math.min(
      1600,
      340 + form.fields.reduce((sum, field) => sum + (field.type === 'textarea' ? 180 : 106), 0),
    )
    const iframe = `<iframe src="https://cleartify.com/embed/${form.id}" title="${esc(form.title)}" width="100%" height="${height}" style="display:block;width:100%;border:0" loading="lazy" referrerpolicy="no-referrer"></iframe>`
    modal(
      'Embed form',
      `
      <section class="cf-share">
        <p class="cf-title">${esc(form.title)}</p>
        <div class="cf-methods" role="group" aria-label="Embed method">
          <button type="button" aria-pressed="true" data-method="wp">WordPress</button>
          <button type="button" aria-pressed="false" data-method="html">HTML iframe</button>
        </div>
        <div data-guide="wp">
          <ol>
            <li><a download href="/cleartify-forms.zip">Download the plugin</a> and upload the ZIP in WordPress under <b>Plugins → Add Plugin → Upload Plugin</b>.</li>
            <li>Activate Cleartify Forms. Paste this code in a <b>Shortcode</b> block. The form resizes automatically.</li>
          </ol>
        </div>
        <div data-guide="html" hidden>
          <p>Paste the iframe into your website or a WordPress <b>Custom HTML</b> block that allows iframes. Adjust the height in pixels to fit your page.</p>
        </div>
        <textarea readonly aria-label="Embed code" spellcheck="false" rows="3"></textarea>
        <p class="cf-copy-note" role="status" aria-live="polite"></p>
        <div class="dialogbuttons">
          <a class="textbtn" href="/embed/${form.id}" target="_blank" rel="noopener noreferrer">Preview form</a>
          <button type="button" class="btn primary" data-copy>Copy shortcode</button>
        </div>
      </section>`,
    )
    const panel = document.querySelector('dialog .cf-share')
    const code = panel.querySelector('textarea')
    const copy = panel.querySelector('[data-copy]')
    const note = panel.querySelector('[role=status]')
    code.value = shortcode
    code.addEventListener('click', () => code.select())
    for (const button of panel.querySelectorAll('[data-method]')) {
      button.onclick = () => {
        const method = button.dataset.method
        for (const b of panel.querySelectorAll('[data-method]'))
          b.setAttribute('aria-pressed', String(b === button))
        for (const guide of panel.querySelectorAll('[data-guide]'))
          guide.hidden = guide.dataset.guide !== method
        note.textContent = ''
        code.value = method === 'wp' ? shortcode : iframe
        code.rows = method === 'wp' ? 3 : 6
        copy.textContent = method === 'wp' ? 'Copy shortcode' : 'Copy HTML'
      }
    }
    copy.onclick = async () => {
      const value = code.value
      try {
        await navigator.clipboard.writeText(value)
        if (value === code.value) note.textContent = 'Copied to clipboard.'
      } catch {
        if (value !== code.value || !panel.isConnected) return
        code.focus()
        code.select()
        note.textContent = 'Use Copy on the highlighted code.'
      }
    }
  }

  // Keep quoted cells intact across commas, double quotes and line breaks.
  // Quote escaping alone does not protect spreadsheet users from formulas.
  function cell(value) {
    const text = String(value ?? '').replace(/\u0000/g, '')
    const prefix = /^[\s\p{Cc}\p{Cf}]*[=+@\-＝＋＠－]/u.test(text) || /^[\t\r\n]/.test(text) ? "'" : ''
    return '"' + prefix + text.replaceAll('"', '""') + '"'
  }

  async function buildCsv(form, button) {
    const header = ['Submission ID', 'Submitted at (UTC)']
    const labels = new Set(header.map((label) => label.toLowerCase()))
    const index = new Map()
    function column(field) {
      // A renamed question needs a separate column to preserve its original wording.
      const key = JSON.stringify([field.id, field.label])
      if (!index.has(key)) {
        let label = field.label
        let duplicate = 1
        while (labels.has(label.toLowerCase())) label = field.label + ' (' + ++duplicate + ')'
        labels.add(label.toLowerCase())
        index.set(key, header.length)
        header.push(label)
      }
      return index.get(key)
    }
    const rows = []
    const seen = new Set()
    let cursor = null
    do {
      const suffix = cursor ? '?cursor=' + encodeURIComponent(cursor) : ''
      const page = await api('/api/forms/' + encodeURIComponent(form.id) + '/submissions' + suffix)
      if (!button.isConnected) return
      for (const { id, createdAt, fields, answers } of page.submissions) {
        const row = [id, createdAt]
        for (const field of fields) row[column(field)] = answers[field.id] ?? ''
        rows.push(row)
      }
      button.textContent = `Exporting ${rows.length}…`
      cursor = page.nextCursor
      if (cursor && seen.has(cursor)) throw new Error('Export interrupted. Refresh and try again.')
      seen.add(cursor)
    } while (cursor)
    if (rows.length === 0) form.fields.forEach(column)
    // The UTF-8 byte order mark helps Excel open multilingual submissions.
    const parts = ['\uFEFF', header.map(cell).join(',') + '\r\n']
    for (const row of rows) parts.push(header.map((_, i) => cell(row[i])).join(',') + '\r\n')
    return { blob: new Blob(parts, { type: 'text/csv;charset=utf-8' }), count: rows.length }
  }

  window.exportFormCsv = async function exportFormCsv(form, button) {
    if (button.disabled) return
    const label = button.innerHTML
    button.disabled = true
    button.setAttribute('aria-busy', 'true')
    button.textContent = 'Exporting…'
    try {
      const data = await buildCsv(form, button)
      if (!data || !button.isConnected) return
      const link = document.createElement('a')
      const name = form.title
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 68)
      link.download = `cleartify-${name || form.id}-${new Date().toISOString().slice(0, 10)}.csv`
      link.href = URL.createObjectURL(data.blob)
      document.body.appendChild(link)
      try {
        link.click()
      } finally {
        link.remove()
        setTimeout(() => URL.revokeObjectURL(link.href), 60000)
      }
      toast(`CSV ready · ${data.count} ${data.count === 1 ? 'submission' : 'submissions'}`)
    } catch (error) {
      if (button.isConnected) toast(error.message || 'Couldn’t export. Please try again.')
    } finally {
      button.disabled = false
      button.removeAttribute('aria-busy')
      button.innerHTML = label
    }
  }
})()
