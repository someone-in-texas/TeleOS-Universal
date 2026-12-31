'use strict'
const { driverWait, until } = require('./renderer.cjs')

// The photo worker queues the selected preview before the remaining thumbnails.
// Let each finish independently. Polling Chromium for all nine images during
// rendering adds IPC traffic and loses which stage failed on a busy desktop.
async function waitForPreviews({ gallery, menu }, id, effect, pad) {
  for (const stage of ['preview', 'strip']) {
    const end = Date.now() + driverWait(10000)
    for (;;) {
      if (!gallery.active || gallery.mode !== 'filters' || gallery.selected?.id !== id ||
          gallery.applied !== effect || gallery.clean) throw new Error('Filter check failed (selection)')
      if (menu.pad !== pad) throw new Error('Filter check failed (input)')
      if (gallery.message) throw new Error('Filter check failed (worker)')
      if (Date.now() >= end) throw new Error('Filter check failed (' + stage + ')')
      if (gallery.canSave) {
        if (stage === 'preview') break
        const { filters, large } = gallery.view()
        if (filters.length === 8 && filters.every(item => item.image)) {
          return { main: large.image, strip: filters.map(item => item.image) }
        }
      }
      if (!gallery.running) throw new Error('Filter check failed (' + stage + ')')
      await new Promise(resolve => setTimeout(resolve, 20))
    }
  }
}

// Match the actual current images. An earlier frame can still be visible
// while a filter is changing. The caller also requires a successful decode.
async function filterReady(desktop, id, effect, pad) {
  const expected = await waitForPreviews(desktop, id, effect, pad)
  await until(desktop.contents, function filterFrame(expected, effect, pad) {
    const images = [...document.querySelectorAll('.filter img')]
    const save = document.querySelector('.albumActions [data-action="select"]:enabled kbd')
    return images.length === 8 && images.every((img, i) => img.getAttribute('src') === expected.strip[i]) &&
      document.querySelector('.mainPhoto[aria-busy="false"] img')?.getAttribute('src') === expected.main &&
      document.querySelector('.effectName')?.textContent === effect &&
      document.querySelector('.album')?.classList.contains('usingPad') === pad &&
      save?.textContent === (pad ? 'A' : '↵')
  }, 4500, expected, effect, pad)
}

module.exports = { waitForPreviews, filterReady }
