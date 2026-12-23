'use strict'
const assert = require('node:assert/strict')
const { read, until } = require('./renderer.cjs')
const { orbitID } = require('../runtime/shops.cjs')

async function verifyShops(desktop, { keys, paint, changed }) {
  const { menu, contents, storage } = desktop
  const dispatch = key => desktop.dispatch(key)
  const stores = menu.home.shops
  const catalog = !!stores.length
  const orbit = stores.some(shop => shop.id === orbitID)
  await dispatch('shop')
  assert.equal(await dispatch('capture'), undefined)
  if (!catalog) {
    await until(contents, function emptyShop() { return document.querySelector('#panelTitle')?.textContent === 'Discover' })
    await paint(contents, 'shop')
    await dispatch('home')
    return { catalog, orbit, shopPreviews: false }
  }
  await until(contents, function selector() { return document.activeElement.dataset.id === 'store-0' })
  assert.equal(await read(contents, function choices() { return document.querySelectorAll('.storeCard').length }), stores.length)
  await paint(contents, 'selector')
  await dispatch('click-notifications')
  await dispatch('click-markShop')
  assert.equal(menu.view().shopNotice, 'Shop marked as unread')
  await dispatch('click-shops')
  assert.equal(menu.view().shopMusic, null)
  await dispatch('back')
  const tracks = new Set()
  for (let i = 0; i < stores.length; i++) {
    if (i) await dispatch('next')
    const shop = stores[i]
    assert.equal(menu.shop.id, shop.id)
    const music = menu.view().shopMusic
    assert.match(music, /^music\/[0-9a-f]{64}\.mp3$/)
    assert.ok(!tracks.has(music))
    tracks.add(music)
    assert.equal(await read(contents, async function decodeTrack(url) {
      const audio = new Audio(url)
      try {
        await audio.play()
        return audio.readyState >= 2 && audio.duration > 0 && audio.duration <= 180
      } catch { return false } finally { audio.pause() }
    }, music), true)
    keys(contents, 'M')
    await until(contents, function muted() {
      return document.querySelector('[data-id="shopMute"]')?.getAttribute('aria-pressed') === 'false'
    })
    assert.equal(menu.view().shopMusic, null)
    keys(contents, 'M')
    await changed(function restored() { return menu.view().shopMusic === music })
    desktop.toast('')
    await dispatch('select')
    const example = shop.id === orbitID
    await until(contents, function shelfLoaded() { return document.activeElement.dataset.id === 'item-0' })
    assert.equal(await read(contents, function listings() { return document.querySelectorAll('.shopCard').length }), example ? 1 : 5)
    if (!i) await paint(contents, 'shop')
    if (example) await paint(contents, 'orbit')
    if (!example) {
      await dispatch('shelf-' + (menu.shops.shelves.length - 1))
      await until(contents, function finalShelfInView() {
        const shelves = document.querySelector('.shelves')
        const last = shelves.lastElementChild
        const box = last.getBoundingClientRect(), bounds = shelves.getBoundingClientRect()
        return last.hasAttribute('aria-current') && box.left >= bounds.left - 1 && box.right <= bounds.right + 1
      })
      await dispatch('shelf-0')
    }
    await dispatch('click-item-' + (example ? 0 : 4))
    const expected = example ? 'Orbit Relay' : 'Sustain'
    assert.equal(menu.view().panel.title, expected)
    await dispatch('click-shopAbout')
    await until(contents, function textShown() { return !!document.querySelector('.shopText') })
    assert.ok(menu.layer.pages.flat().join(' ').includes(example ? 'packages/Orbit Relay' : 'https://github.com/'))
    if (!i) await paint(contents, 'shopAbout')
    await dispatch('back')
    await dispatch('click-shopPreview')
    await dispatch('previous')
    const last = example ? 1 : 3
    assert.equal(menu.view().panel.frame.index, last)
    await until(contents, function lastShot() {
      return document.querySelector('.shopMedia > img')?.naturalWidth > 0 &&
        ['2 / 2', '4 / 4'].includes(document.querySelector('.shopMedia .byline')?.textContent)
    })
    if (!i) await paint(contents, 'shopPreview')
    await dispatch('right')
    assert.equal(menu.view().panel.frame.index, 0)
    await dispatch('select')
    await dispatch('click-wish')
    await dispatch('back')
    assert.equal(menu.layer.focus, example ? 'item-0' : 'item-4')
    await dispatch('down')
    await dispatch('up')
    assert.equal(menu.layer.focus, example ? 'item-0' : 'item-4')
    await dispatch('back')
    assert.equal(menu.layer.key, 'shop')
    assert.equal(menu.view().shopNotice, null)
    await dispatch('details')
    assert.equal(menu.view().shopMusic, null)
    const { cards } = menu.view().panel.shop
    assert.equal(cards.length, i + 1)
    assert.ok(cards.every(card => card.saved))
    await dispatch('click-item-' + i)
    assert.equal(menu.view().panel.title, expected)
    await dispatch('back')
    assert.equal(menu.layer.key, 'shopWishes')
    await dispatch('back')
    assert.equal(menu.shop.id, shop.id)
    desktop.toast('')
  }
  assert.doesNotMatch(JSON.stringify(storage.values.discover), /github\.com|packages\/|games\.sustain|local\.orbit-arcade/)
  await dispatch('home')
  return { catalog, orbit, shopPreviews: true }
}

module.exports = { verifyShops }
