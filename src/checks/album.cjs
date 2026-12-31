'use strict'
const { driverWait, until } = require('./renderer.cjs')

const pause = () => new Promise(resolve => setTimeout(resolve, 25))
const failure = stage => new Error('Gallery check failed (' + stage + ')')

// Limit the extra wait to the offline x86-64 package harness. All six
// distinct images and the actual selected rendering are still required.
const workerWindow = driverWait(10000)

// An index scan and six separate worker requests precede the first paint.
// Renew the stall timer only for a completed scan or an additional thumbnail.
// The cap still applies to a worker that makes slow but continuous progress.
async function waitForAlbum(gallery, count) {
  const end = Date.now() + 2 * workerWindow
  let stall = Date.now() + workerWindow
  let loaded = -1
  for (;;) {
    if (!gallery.active || gallery.mode !== 'grid' || gallery.page !== 0) throw failure('selection')
    if (gallery.message) throw failure('worker')
    const now = Date.now()
    if (now >= end || now >= stall) throw failure(gallery.indexing ? 'index' : 'thumbnails')
    if (!gallery.indexing) {
      const { tiles } = gallery.view()
      if (gallery.skipped || gallery.items.length !== count || tiles.length !== 6) throw failure('count')
      const images = tiles.map(tile => tile.image).filter(Boolean)
      if (images.length === 6 && new Set(images).size === 6) return images
      if (!gallery.running) throw failure('thumbnails')
      if (images.length > loaded) {
        loaded = images.length
        stall = now + workerWindow
      }
    }
    await pause()
  }
}

async function albumReady(desktop, copy) {
  const images = await waitForAlbum(desktop.gallery, copy ? 7 : 6)
  await until(desktop.contents, function albumFrame(expected, copy) {
    const shown = [...document.querySelectorAll('.photoTile img')]
    const selected = document.querySelector('.photoTile.current')
    if (shown.length !== 6 || !shown.every((img, i) => img.getAttribute('src') === expected[i])) return false
    if (copy) return document.querySelectorAll('.usingPad .photoTile img').length === 6 &&
      selected?.querySelector('.filterName')?.textContent === 'Twilight' &&
      !!document.querySelector('[aria-label="Next page"]:enabled')
    return selected?.getAttribute('aria-label')?.includes('Original') &&
      document.querySelector('.photoSort span')?.textContent === 'Newest first'
  }, 4500, images, copy)
}

// A previous image can remain visible as a placeholder during a comparison.
// Wait for the worker before comparing the actual image in the renderer.
async function waitForPhoto(gallery, id) {
  const end = Date.now() + workerWindow
  for (;;) {
    if (!gallery.active || gallery.selected?.id !== id || gallery.mode === 'grid') throw failure('selection')
    if (Date.now() >= end) throw failure('photo')
    if (!gallery.rendering && gallery.large) return gallery.large
    if (!gallery.running) throw failure('photo')
    await pause()
  }
}

module.exports = { waitForAlbum, albumReady, waitForPhoto }
