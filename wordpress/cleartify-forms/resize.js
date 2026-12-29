/* Cleartify Forms 1.0.0 | GPL-2.0-or-later */
;(() => {
  'use strict'
  const source = 'https://cleartify.com'
  const selector = 'iframe[data-cleartify-form]'

  function requestSize(frame) {
    frame.contentWindow?.postMessage(
      { type: 'cleartify:measure', id: frame.dataset.cleartifyForm },
      source,
    )
  }
  window.addEventListener('message', (event) => {
    if (event.origin !== source || event.data?.type !== 'cleartify:height') return
    const { height, id } = event.data
    if (!Number.isInteger(height) || height < 1 || height > 40000) return
    for (const frame of document.querySelectorAll(selector)) {
      if (
        frame.contentWindow &&
        event.source === frame.contentWindow &&
        id === frame.dataset.cleartifyForm
      ) {
        frame.style.height = Math.max(160, height) + 'px'
        break
      }
    }
  })

  // Cover iframes already loaded as well as lazy-loaded and newly inserted blocks.
  document.addEventListener(
    'load',
    (event) => {
      if (event.target.matches?.(selector)) requestSize(event.target)
    },
    true,
  )
  document.querySelectorAll(selector).forEach(requestSize)
})()
