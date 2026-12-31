'use strict'
const assert = require('node:assert/strict')
const { read, until, wheel } = require('./renderer.cjs')
const { contrast, galleryMotion } = require('./accessibility.cjs')
const { orbitID, gallerySeed } = require('../runtime/shops.cjs')
const { ShopTrust } = require('../console/shop-trust.cjs')

async function verifyTrust(desktop, paint) {
  const { menu, storage, contents } = desktop
  const { gallery, trust } = menu.shops
  const press = key => desktop.dispatch(key)
  const official = menu.home.game.id === 'teleos.comet-run'
  assert.equal(!!gallery, official)
  if (!gallery) {
    assert.ok(!menu.items.some(row => row.key === 'gameTrust'))
    return false
  }
  assert.equal(gallerySeed(gallery).id, gallery.id)
  assert.equal(trust.trusted(gallery), true)
  assert.equal(trust.trusted(structuredClone(gallery)), false)
  assert.ok(Object.isFrozen(gallery.items))
  const damaged = { values: { shopTrust: {} } }
  assert.equal(new ShopTrust(damaged).trusted(gallery), false)
  const broken = new ShopTrust({ values: {}, write() { throw new Error('Full') } })
  assert.throws(() => broken.save(gallery, false), /could not be saved/)
  assert.equal(broken.trusted(gallery), true)
  await press('click-gameTrust')
  assert.equal(new ShopTrust(storage).trusted(gallery), false)
  await press('click-gameTrust')
  assert.equal(menu.layer.key, 'trustReview')
  const old = menu.layer.action
  await until(contents, function trustWarning() {
    return document.activeElement?.dataset.id === 'back' && !!document.querySelector('[data-id^="confirmTrust-"]')
  })
  await paint(contents, 'trust')
  await press('select')
  assert.equal(menu.layer.key, 'shops')
  assert.equal(trust.trusted(gallery), false)
  await press('click-gameTrust')
  await press('click-' + old)
  assert.equal(menu.layer.focus, 'back')
  await desktop.dispatch('select', true)
  assert.equal(menu.layer.key, 'shops')
  assert.equal(trust.trusted(gallery), false)
  await press('click-gameTrust')
  await press('down')
  await press('select')
  assert.equal(new ShopTrust(storage).trusted(gallery), true)
  assert.doesNotMatch(JSON.stringify(storage.values.shopTrust), /github\.com|game-gallery|TeleOS/i)
  desktop.toast('')
  return true
}

function pointerClick(contents, pointer) {
  return selector => pointer(contents, function center(selector) {
    const node = document.querySelector(selector)
    if (!node?.matches(':enabled')) throw new Error('No active control at ' + selector)
    const box = node.getBoundingClientRect()
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }
  }, selector)
}

async function verifyDetail(desktop, { click, changed, paint }, index, expected, count) {
  const { menu, contents } = desktop
  await until(contents, function detail() {
    return document.querySelector('.enlarge img')?.naturalWidth > 0 &&
      document.activeElement?.matches('.listingAction.current:enabled')
  })
  const focus = menu.layer.focus
  assert.deepEqual(await read(contents, function listing() {
    const box = selector => document.querySelector(selector).getBoundingClientRect()
    const copy = box('.listingCopy'), media = box('.enlarge'), hints = box('.shopHints')
    const first = box('.listingAction'), second = box('.listingAction:nth-child(2)')
    const current = document.activeElement
    const ink = getComputedStyle(current).color
    return [document.getElementById('panelTitle').textContent, document.querySelectorAll('.thumbnail').length,
      document.querySelector('.thumbnail').matches('[aria-pressed=true]'),
      copy.right < media.left && media.width > copy.width && media.height > copy.height * .65,
      first.right < second.left && first.top === second.top && copy.bottom < hints.top,
      getComputedStyle(current.querySelector('svg')).color === ink && getComputedStyle(current).backgroundColor !== ink]
  }), [expected, count, true, true, true, true])
  if (!index) {
    await paint(contents, 'shopDetails')
    await contrast(contents, 'Shop')
    await desktop.dispatch('up', true)
    await until(contents, function listingTools() {
      return document.activeElement?.matches('.titleBar .wish.current[aria-current=true]') &&
        !document.querySelector('.listingAction.current') &&
        document.querySelector('.shopHints [data-action=select]')?.textContent.includes('wishlist')
    })
    await desktop.dispatch('back', true)
    await until(contents, function actionRestored() {
      return document.activeElement?.matches('.listingAction.current:enabled')
    })
    assert.equal(menu.layer.focus, focus)
  }
  await click('.thumbnail[aria-pressed=false]')
  await changed(function selectThumbnail() { return menu.layer.photo === 1 && menu.layer.focus === focus })
  await until(contents, function changedPreview() {
    const image = document.querySelector('.enlarge img')
    return image?.naturalWidth && image.src === document.querySelector('.thumbnail[aria-pressed=true] img')?.src &&
      document.querySelector('.enlarge').getAttribute('aria-label').startsWith('Enlarge preview 2 of ')
  })
  await click('.enlarge')
  await until(contents, function enlarged() { return document.querySelector('.shopPicture img')?.naturalWidth > 0 })
  await click('.shopPicture')
  await changed(function sameAction() { return menu.layer.key === 'listing' && menu.layer.focus === focus })
  assert.equal(menu.layer.photo, 1)
  await desktop.dispatch('previous')
  assert.equal(menu.layer.photo, 0)
}

async function verifyCollections(desktop, { keys, click, paint, changed }) {
  const { menu, contents } = desktop
  const shelves = menu.shops.shelves
  const last = shelves.length - 1
  const final = 'collection-' + last
  await until(contents, function restoredListing() {
    return document.activeElement?.dataset.id === 'item-1'
  })
  const title = menu.view().panel.shop.cards[1].label
  assert.equal(await read(contents, function featured() { return document.querySelector('.shopCopy h3').textContent }), title)
  await click('[data-action="click-collections"]')
  await until(contents, function currentCollection() {
    return document.activeElement?.matches('.collection[aria-pressed=true]') &&
      document.querySelector('.market').inert && document.querySelectorAll('#panelTitle').length === 1
  })
  keys(contents, 'Down')
  await changed(function nextCollection() { return menu.layer.focus === 'collection-1' })
  keys(contents, 'Escape')
  await until(contents, function canceled() { return document.activeElement?.dataset.id === 'item-1' })
  assert.equal(menu.layer.shelf, 0)
  await click('[data-action="click-collections"]')
  await changed(function chooser() { return menu.layer.key === 'shopCollections' })
  for (let i = 0; i < last; i += 5) await desktop.dispatch('next')
  assert.equal(menu.layer.focus, final)
  await until(contents, function finalCollectionInView() {
    const list = document.querySelector('.collectionList')
    const last = list.lastElementChild
    const box = last.getBoundingClientRect(), bounds = list.getBoundingClientRect()
    return document.activeElement === last && box.top >= bounds.top - 1 && box.bottom <= bounds.bottom + 1
  })
  await paint(contents, 'collections')
  await click('.collection:last-child')
  await until(contents, function lastSelected() {
    return document.activeElement?.matches('.shopCard') &&
      document.querySelector('.shelfNavigation [data-action=down]')?.disabled
  })
  assert.equal(menu.layer.shelf, last)
  assert.equal(await read(contents, function name() { return document.querySelector('.shelfNavigation h3').textContent }),
    shelves[last].name)
  await desktop.dispatch('shelf-0')
  assert.equal(menu.layer.focus, 'item-1')
}

async function selectorSizes(desktop, manager = false) {
  const { window, contents } = desktop
  const original = window.getContentSize()
  for (const [width, height] of [[850, 510], [1304, 724], [1408, 792], original]) {
    window.setContentSize(width, height)
    desktop.resize()
    const clipped = await read(contents, async function selectorWidths(manager) {
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      const range = document.createRange()
      const controls = [...document.querySelectorAll(manager ? '.sourceActions .listingAction span' :
        '.storefront .selectorButton span')]
      if (manager ? !controls.length : controls.length !== 5) return ['Missing controls']
      if (manager) {
        const info = document.querySelector('.sourceIdentity, .emptySources')
        const columns = document.querySelector('.sourceColumns')
        const actions = document.querySelector('.sourceActions')
        if (info.scrollHeight > info.clientHeight + 1 || columns.scrollHeight > columns.clientHeight + 1 ||
            actions.scrollWidth > actions.clientWidth + 1) return ['Overflow in shop management', innerWidth, innerHeight]
      }
      return controls.flatMap(node => {
        range.selectNodeContents(node)
        const needs = range.getBoundingClientRect().width
        const space = node.getBoundingClientRect().width
        return space && needs <= space && node.scrollWidth <= node.clientWidth ? [] :
          [[node.parentElement.dataset.id, needs, space, innerWidth, innerHeight]]
      })
    }, manager)
    assert.deepEqual(clipped, [], 'Clipped shop action ' + JSON.stringify(clipped))
  }
}

async function verifyManager(desktop, click, changed) {
  const { menu, contents } = desktop
  const stores = menu.home.shops
  await until(contents, function ready() {
    return document.activeElement?.matches('.sourceActions .current') &&
      document.querySelector('#panelTitle').textContent === 'Manage Shops'
  })
  await selectorSizes(desktop, true)
  await contrast(contents, 'Manager')
  if (!stores.length) {
    assert.equal(await read(contents, function empty() {
      return document.querySelector('.emptySources h3')?.textContent
    }), 'No shops yet')
    return
  }
  assert.equal(await read(contents, function selected() {
    return document.querySelector('.managedSource[aria-pressed=true] b')?.textContent
  }), stores[0].name)
  if (stores.length > 1) {
    await click('.managedSource:nth-child(2)')
    await changed(function second() { return menu.shops.index === 1 })
    assert.equal(menu.shops.managed, undefined)
    assert.equal(menu.view().shopMusic, null)
    assert.ok(!menu.items.some(item => item.key === 'gameTrust' || item.key.startsWith('pkg')))
    await desktop.dispatch('previous', true)
    assert.equal(menu.shops.index, 0)
    assert.equal(menu.layer.focus, 'catalogChecks')
    await desktop.dispatch('right')
    assert.equal(menu.layer.focus, 'gameTrust')
    await desktop.dispatch('left')
    assert.equal(menu.layer.focus, 'catalogChecks')
  }
}

async function verifyShops(desktop, { keys, paint, changed, pointer, checkTrack }) {
  const { menu, contents, storage } = desktop
  const click = pointerClick(contents, pointer)
  const dispatch = key => desktop.dispatch(key)
  const stores = menu.home.shops
  const catalog = !!stores.length
  const orbit = stores.some(shop => shop.id === orbitID)
  await dispatch('click-add')
  assert.equal(menu.layer.key, 'add')
  await dispatch('select')
  for (const pad of [false, true]) {
    assert.equal(menu.layer.key, 'shop')
    await desktop.dispatch('back', pad)
    await until(contents, function discoverButton() {
      return !document.getElementById('home').inert && document.activeElement.dataset.id === 'shop'
    })
    if (!pad) {
      await desktop.dispatch('up', true)
      assert.equal(menu.focus, 'add')
      await desktop.dispatch('select', true)
    }
  }
  await dispatch('select')
  assert.equal(await dispatch('capture'), undefined)
  if (!catalog) {
    await until(contents, function emptyShop() {
      return document.querySelector('#panelTitle')?.textContent === 'Discover' &&
        document.activeElement?.dataset.id === 'openManager' &&
        document.querySelector('.emptyShelves h3')?.textContent === 'No shops yet' &&
        getComputedStyle(document.activeElement.querySelector('svg')).color === getComputedStyle(document.activeElement).color
    })
    await paint(contents, 'shop')
    await contrast(contents, 'Selector')
    keys(contents, 'Return')
    await changed(function manageEmpty() { return menu.layer.key === 'shops' })
    await verifyManager(desktop, click, changed)
    await dispatch('home')
    return { catalog, orbit, shopTracks: 0, shopPreviews: false }
  }
  await until(contents, function selector() { return document.activeElement.dataset.id === 'store-0' })
  assert.equal(await read(contents, function choices() { return document.querySelectorAll('.storeCard').length }), stores.length)
  await paint(contents, 'selector')
  await selectorSizes(desktop)
  if (gallerySeed(stores[0])) await galleryMotion(desktop)
  assert.deepEqual(await read(contents, function shopOptions() {
    const box = selector => document.querySelector(selector).getBoundingClientRect()
    const intro = box('.introduction'), bar = box('.titleBar'), controls = box('.storeControls')
    const row = box('.storeList'), hints = box('.shopHints'), card = box('.storeCard')
    return [bar.bottom < intro.top && intro.bottom <= controls.top + 1, controls.bottom < row.top && row.bottom < hints.top,
      row.left === intro.left && card.width < row.width / 3,
      !!document.querySelector('.publisher .shopBadge[aria-label="Official TeleOS shop"] use[href="#officialShop"]'),
      document.querySelector('.shopHints [data-action=up]')?.hidden]
  }), [true, true, true, !!gallerySeed(stores[0]), false])
  await click('[data-id="notifications"]')
  await until(contents, function notifications() {
    return document.activeElement?.dataset.id === 'notifications' &&
      document.activeElement.getAttribute('aria-pressed') === 'false' &&
      document.querySelector('.shopMessage').textContent.includes('Show new arrivals') &&
      document.querySelector('.shopHints [data-action=up]').hidden
  })
  await contrast(contents, 'Selector')
  await dispatch('click-markShop')
  assert.equal(menu.view().shopNotice, 'Shop marked as unread')
  await until(contents, function remind() {
    return document.querySelector('.shopReminder')?.textContent === 'Unread' &&
      document.querySelector('.shopMessage').textContent.includes('Clear this shop')
  })
  await dispatch('back')
  await until(contents, function homeReminder() {
    const button = document.querySelector('.tools [data-id=shop]')
    const icon = button.querySelector('.shopArrival')
    const disk = button.querySelector('span').getBoundingClientRect()
    const light = icon.getBoundingClientRect()
    return !document.querySelector('#home').inert && light.width && light.right > disk.right && light.top < disk.top &&
      !icon.getAnimations({ subtree: true }).length && button.getAttribute('aria-label').includes('marked as unread')
  })
  await paint(contents, 'homeReminder')
  await dispatch('shop')
  await dispatch('click-shops')
  assert.equal(menu.view().shopMusic, null)
  await checkTrack(null)
  await verifyManager(desktop, click, changed)
  const galleryTrust = await verifyTrust(desktop, paint)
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
    await checkTrack(music)
    keys(contents, 'M')
    await until(contents, function muted() {
      return document.querySelector('[data-id="shopMute"]')?.getAttribute('aria-pressed') === 'false'
    })
    assert.equal(menu.view().shopMusic, null)
    await checkTrack(null)
    keys(contents, 'M')
    await changed(function restored() { return menu.view().shopMusic === music })
    desktop.toast('')
    await dispatch('select')
    const example = shop.id === orbitID
    await until(contents, function shelfLoaded() { return document.activeElement.dataset.id === 'item-0' })
    assert.deepEqual(await read(contents, function listings() {
      const box = selector => document.querySelector(selector).getBoundingClientRect()
      const copy = box('.shopCopy p'), nav = box('.shelfNavigation'), card = box('.shopCover')
      const end = box('.shopCard:last-child .shopCaption'), footer = box('.shopHints')
      return [document.querySelectorAll('.shopCard').length, !!document.querySelector('.shopBadge'),
        copy.bottom <= nav.top && nav.bottom < card.top && Math.abs(card.height - card.width) < 1,
        end.right <= footer.right + 1 && end.bottom < footer.top, document.activeElement.matches('.shopCard.current')]
    }), [example ? 1 : 5, !!gallerySeed(shop), true, true, true])
    if (!i) await paint(contents, 'shop')
    if (example) await paint(contents, 'orbit')
    assert.deepEqual(await read(contents, function shopTheme() {
      return [!!document.querySelector('[data-action="click-checkShop"]'), !!document.querySelector('.galleryLights')]
    }), [!example, !!gallerySeed(shop)])
    if (!example) {
      // Move without changing games. The header owns the only active
      // focus and Down returns to the same cover, including in full screen.
      await desktop.dispatch('right', true)
      await desktop.dispatch('left', true)
      await until(contents, function padHints() {
        const footer = document.querySelector('.shopHints.pad')
        return footer?.querySelector('[data-action=up]')?.textContent.includes('Shop options') &&
          footer.querySelector('[data-action=details]')?.textContent === 'XWishlist' &&
          footer.querySelector('[data-action=close]')?.textContent === 'YRefresh'
      })
      assert.deepEqual(await read(contents, function shelfHints() {
        const footer = document.querySelector('.shopHints')
        return [footer.querySelector('.shopVersion').textContent, footer.scrollWidth <= footer.clientWidth + 1]
      }), ['v' + shop.version, true])
      await paint(contents, 'shopShortcuts')
      await desktop.dispatch('up', true)
      await until(contents, function heart() {
        return document.activeElement?.matches('.titleBar .wish.current') && !document.querySelector('.shopCard.current')
      })
      await desktop.dispatch('right', true)
      await until(contents, function refresh() {
        return document.activeElement?.matches('[data-action=click-checkShop].current[aria-current=true]') &&
          document.querySelector('.shopHints [data-action=select]')?.textContent === 'ARefresh'
      })
      await paint(contents, 'shopTools')
      await desktop.dispatch('down', true)
      await until(contents, function firstAgain() {
        return document.activeElement?.dataset.id === 'item-0' && !document.querySelector('.titleBar .current')
      })
      await click('[data-action="click-checkShop"]')
      await until(contents, function galleryChecks() {
        return document.querySelector('#panelTitle')?.textContent === 'Gallery Checks'
      })
      assert.equal(menu.catalogChecks.store, menu.catalogChecks.included)
      assert.ok(!menu.catalogChecks.busy)
      keys(contents, 'Escape')
      await until(contents, function shelfAgain() { return document.activeElement?.dataset.id === 'item-0' })
      await wheel(contents, 60, 20)
      await changed(function secondItem() { return menu.layer.focus === 'item-1' })
      await wheel(contents, -12, 50)
      await changed(function secondShelf() { return menu.layer.shelf === 1 })
      await wheel(contents, 0, -50)
      await changed(function rememberItem() { return menu.layer.shelf === 0 && menu.layer.focus === 'item-1' })
      await verifyCollections(desktop, { keys, click, paint, changed })
    }
    await dispatch('click-item-' + (example ? 0 : 4))
    const expected = example ? 'Orbit Relay' : 'Sustain'
    assert.equal(menu.view().panel.title, expected)
    await verifyDetail(desktop, { click, changed, paint }, i, expected, example ? 2 : 4)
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
      return document.querySelector('.shopPicture img')?.naturalWidth > 0 &&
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
    await checkTrack(null)
    const { cards } = menu.view().panel.shop
    assert.equal(cards.length, i + 1)
    assert.ok(cards.every(card => card.saved))
    await dispatch('click-item-' + i)
    assert.equal(menu.view().panel.title, expected)
    await dispatch('back')
    assert.equal(menu.layer.key, 'shopWishes')
    assert.equal(menu.layer.focus, 'item-' + i)
    if (i === stores.length - 1) {
      await until(contents, function wishes() { return document.activeElement?.matches('.visitWish.current') })
      assert.deepEqual(await read(contents, function bookmark() {
        const row = document.activeElement
        return [row.querySelector('b').textContent, row.querySelector('.wishPublisher').textContent,
          row.nextElementSibling.getAttribute('aria-label'), document.querySelectorAll('.wishRow').length]
      }), [expected, shop.name, 'Remove ' + expected + ' from Wishlist', i + 1])
      await paint(contents, 'wishlist')
      await click('.wishRow .wish')
      await changed(function removed() { return menu.shops.data.wishlist.size === i })
      if (i) {
        assert.equal(menu.shops.matches[0].listing.label, expected)
        await dispatch('details')
      }
      await until(contents, function emptyWishlist() {
        return document.querySelector('.emptyWishes')?.textContent.includes('Save something for later') &&
          document.activeElement?.dataset.id === 'back'
      })
      await paint(contents, 'emptyWishlist')
    }
    await dispatch('back')
    assert.equal(menu.shop.id, shop.id)
    desktop.toast('')
  }
  assert.doesNotMatch(JSON.stringify(storage.values.discover), /github\.com|packages\/|games\.sustain|local\.orbit-arcade/)
  await dispatch('home')
  return { catalog, orbit, galleryTrust, shopTracks: tracks.size, shopPreviews: true }
}

module.exports = { verifyShops }
