'use strict'
const assert = require('node:assert/strict')
const { entry } = require('../console/protocol.cjs')
const { read, until } = require('./renderer.cjs')
const { Notice, batteryHint } = require('../console/notice.cjs')
const { inspect: inspectPNG } = require('../photos/png.cjs')
const { decode } = require('../photos/pixels.cjs')
const { snapshot } = require('./snapshot.cjs')

function has(node, name, value) {
  return node.properties?.some(property => property.name === name && property.value?.value === value)
}

// Only a temporary Home window is inspected. Discard the tree in memory.
// No OS accessibility permission or connection to assistive software.
async function withClient(contents, task) {
  assert.ok(process.argv.includes('--smoke') && contents.isOffscreen() && !contents.session.isPersistent())
  assert.equal(contents.getURL(), entry)
  const client = contents.debugger
  client.attach('1.3')
  try {
    await task(client)
  } finally {
    if (client.isAttached()) client.detach()
  }
}

// Use real keyboard events and the same Home renderer even when the test
// machine's monitor is smaller than a TV. This is a CSS viewport check.
async function homeFocus(contents, keys) {
  await withClient(contents, async client => {
    try {
      for (const [width, height] of [[850, 510], [1920, 1080]]) {
        await client.sendCommand('Emulation.setDeviceMetricsOverride',
          { width, height, mobile: false, deviceScaleFactor: 1 })
        for (const [arrow, id] of [['Right', 'add'], ['Left', 'game']]) {
          keys(contents, arrow)
          await until(contents, id === 'add'
            ? function add() { return document.activeElement.dataset.id === 'add' }
            : function game() { return document.activeElement.dataset.id === 'game' })
          const visible = await read(contents, async function ring() {
            await new Promise(requestAnimationFrame)
            const node = document.activeElement
            await Promise.allSettled(node.closest('.shelfRow').getAnimations({ subtree: true })
              .filter(a => a.transitionProperty).map(a => a.finished))
            const rect = node.getBoundingClientRect()
            const style = getComputedStyle(node, '::before')
            const edge = -parseFloat(style.left)
            return [innerWidth, innerHeight, node.dataset.id, !!node.getAttribute('aria-label')?.trim(),
              node.matches('button.current:enabled') && style.backgroundImage !== 'none' &&
              parseFloat(style.paddingLeft) >= 2 && edge > 0 && rect.left >= edge && rect.right + edge <= innerWidth &&
              rect.top - edge > document.querySelector('.heading').getBoundingClientRect().bottom &&
              rect.bottom + edge < document.querySelector('.tools').getBoundingClientRect().top]
          })
          assert.deepEqual(visible, [width, height, id, true, true])
        }
      }
    } finally {
      await client.sendCommand('Emulation.clearDeviceMetricsOverride')
    }
  })
}

async function inspect(contents, task) {
  await withClient(contents, async client => {
    await client.sendCommand('Accessibility.enable')
    const { nodes } = await client.sendCommand('Accessibility.getFullAXTree')
    assert.equal(contents.getURL(), entry)
    await task(nodes.filter(node => !node.ignored))
  })
}

async function contrast(contents, screen) {
  await withClient(contents, async client => {
    const media = features => client.sendCommand('Emulation.setEmulatedMedia', { features })
    try {
      for (const [name, value, prefix] of [['prefers-contrast', 'more', 'contrast'], ['forced-colors', 'active', 'forced']]) {
        await media([{ name, value }])
        const visible = await read(contents, async function selection(name, value) {
          await new Promise(requestAnimationFrame)
          await new Promise(requestAnimationFrame)
          if (!matchMedia('(' + name + ': ' + value + ')').matches || document.querySelector('.sky').clientHeight) return false
          const node = document.activeElement
          if (!node.matches('.current')) return false
          if (node.matches('.listingAction, .selectorButton')) {
            if (getComputedStyle(node.querySelector('svg')).color !== getComputedStyle(node).color) {
              throw new Error('Check the active shop icon under ' + name + ' on ' + screen)
            }
            const labels = document.querySelectorAll('.listingAction span, .selectorButton span')
            for (const label of labels) {
              if (!label.clientWidth || label.scrollWidth > label.clientWidth) {
                throw new Error('Clipped shop action under ' + name + ': ' + label.parentElement.dataset.id +
                  ' (' + label.scrollWidth + ' in ' + label.clientWidth + ')')
              }
            }
          }
          if (node.matches('.cover')) {
            const ring = getComputedStyle(node, '::before')
            return ring.borderLeftStyle === 'solid' && parseFloat(ring.borderLeftWidth) >= 3 && ring.maskImage === 'none'
          }
          const style = getComputedStyle(node.closest('.volumeRow') || node)
          return style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 3 &&
            getComputedStyle(document.querySelector('#home')).visibility === 'hidden'
        }, name, value)
        assert.ok(visible, 'Check the active control under ' + name + ' on ' + screen)
        await snapshot(contents, prefix + screen)
      }
    } finally {
      await media([])
      await read(contents, async function restored() {
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
      })
    }
  })
}

// Exercise the same Home renderer at normal speed and with the operating
// system override. This notice is a presentation fixture, never a saved visit.
async function homeMotion(contents, themed) {
  await withClient(contents, async client => {
    const media = features => client.sendCommand('Emulation.setEmulatedMedia', { features })
    const ordinary = [{ name: 'prefers-contrast', value: 'no-preference' }, { name: 'forced-colors', value: 'none' }]
    try {
      for (const reduced of [false, true]) {
        await media([{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }, ...ordinary])
        // Check the displayed resources as well as the build manifest. The
        // separate contrast check deliberately allows hiding the wallpaper.
        const art = await read(contents, async function homeArt() {
          const mark = document.getElementById('mark')
          const sky = document.querySelector('.sky')
          const background = getComputedStyle(sky).backgroundImage
          const visible = node => node.getBoundingClientRect().width > 0
          const fallback = document.querySelector('.brand .mark')
          if (mark.hidden) return [visible(fallback), !mark.hasAttribute('src'), !background.includes('Twilight.png')]
          const image = new Image()
          image.src = 'Twilight.png'
          await Promise.all([image.decode(), mark.decode()])
          return [visible(mark), !visible(fallback), mark.getAttribute('src') === 'Mark.png',
            visible(sky), background.includes(image.src), mark.naturalWidth, image.naturalWidth, image.naturalHeight]
        })
        assert.deepEqual(art, themed ? [true, true, true, true, true, 512, 1672, 941] : [true, true, true])
        const values = await read(contents, async function homeAnimations() {
          const shop = document.querySelector('.tools [data-id=shop]')
          const notice = shop.querySelector('.shopArrival')
          const settings = document.body.classList.contains('reduced')
          const star = document.getElementById('stars')
          const halo = document.querySelector('.halo')
          const motions = node => node.getAnimations({ subtree: true }).filter(a => a.playState === 'running')
          try {
            renderShelf({ ...state, game: { ...state.game, genre: 'Puzzle' }, shopNotice: 'Shop marked as unread' })
            await new Promise(requestAnimationFrame)
            const lights = motions(halo)
            const sparkles = motions(notice)
            const art = notice.querySelector('use').getBBox()
            const track = getComputedStyle(document.querySelector('.shelfRow'))
            const item = getComputedStyle(document.querySelector('.cover.game'))
            const rings = lights.filter(a => a.animationName.endsWith('Ring')).map(animation => {
              const { duration, delay } = animation.effect.getTiming()
              const node = animation.effect.target
              const previous = animation.currentTime
              // Sample in wallpaper coordinates. The view box follows the
              // trailing edge through scaling and cropping.
              animation.pause()
              animation.currentTime = duration + delay
              const start = halo.getScreenCTM().inverse().multiply(node.getScreenCTM())
              animation.currentTime += (duration - 5000) * .48
              const peak = Number(getComputedStyle(node).opacity).toFixed(2)
              animation.currentTime = 2 * duration + delay - 2500
              const dark = getComputedStyle(node).opacity
              animation.currentTime = previous
              animation.play()
              return [Math.round(start.e), Math.round(start.f), peak, dark]
            })
            return {
              settings, rings, twinkling: motions(star).length,
              genre: document.querySelector('.cover.game.current').getAttribute('aria-describedby') === 'genre' &&
                document.getElementById('genre').textContent === 'Puzzle' &&
                !document.getElementById('title').closest('[aria-live]'),
              slide: track.transitionProperty === 'translate' && track.transitionDuration === '0.27s',
              individualSlide: item.transitionProperty.includes('translate'),
              timings: lights.map(a => Math.round(a.effect.getTiming().duration)).sort((a, b) => a - b),
              pulse: motions(document.querySelector('.cover.new.current')).filter(a => a.animationName === 'arrival').length,
              visible: art.width > 20 && art.height > 20 && notice.getBoundingClientRect().width > 0 &&
                shop.getAttribute('aria-label') === 'Discover, Shop marked as unread',
              shimmer: sparkles.map(a => Math.round(a.effect.getTiming().duration)),
              wallpaper: !!star.clientHeight
            }
          } finally { renderShelf(state) }
        })
        assert.deepEqual(values, { settings: false, genre: true, twinkling: reduced ? 0 : 54,
          slide: !reduced, individualSlide: false,
          rings: themed && !reduced ? [[1190, 497, '0.32', '0'], [1519, 163, '0.32', '0']] : [],
          timings: themed && !reduced ? [12000, 14000, 17000, 19000, 19600, 23800, 26600, 28000, 34000] : [],
          pulse: reduced ? 0 : 1, visible: true, shimmer: reduced ? [] : [4050], wallpaper: !reduced })
      }
    } finally { await media([]) }
  })
}

async function galleryMotion(desktop) {
  const { contents, menu } = desktop
  const reduced = menu.settings.reduced
  await withClient(contents, async client => {
    const media = features => client.sendCommand('Emulation.setEmulatedMedia', { features })
    const inspect = async count => {
      await until(contents, function checkLights() {
        return !!document.querySelector('.galleryLights')
      })
      const actual = await read(contents, async function motions() {
        await new Promise(requestAnimationFrame)
        await new Promise(requestAnimationFrame)
        const lights = document.querySelector('.galleryLights')
        const animations = lights.getAnimations({ subtree: true })
        const bounds = lights.getBoundingClientRect()
        return [lights.childElementCount, lights.getAttribute('aria-hidden'), animations.length,
          bounds.width >= innerWidth - 1 && bounds.height >= innerHeight - 1,
          animations.every(a => a.playState === 'running' && a.effect.getTiming().direction === 'alternate')]
      })
      assert.deepEqual(actual, [27, 'true', count, count > 0, true])
    }
    const normal = [{ name: 'prefers-reduced-motion', value: 'no-preference' },
      { name: 'prefers-contrast', value: 'no-preference' }, { name: 'forced-colors', value: 'none' }]
    try {
      await media(normal)
      assert.equal(reduced, true)
      await inspect(0)
      // Temporarily enable the normal presentation without writing a setting.
      menu.settings.reduced = false
      desktop.present()
      await inspect(33)
      await media([{ name: 'prefers-reduced-motion', value: 'reduce' }, ...normal.slice(1)])
      await inspect(0)
      await media([normal[0], { name: 'prefers-contrast', value: 'more' }, normal[2]])
      await inspect(0)
    } finally {
      menu.settings.reduced = reduced
      desktop.present()
      await media([])
    }
  })
}

// Count only completed tree inspections from this Home window. Some painted
// frames are games or transitions and do not have a dialog to inspect.
const inspected = new WeakMap()
function record(contents, scene) {
  if (!inspected.has(contents)) inspected.set(contents, new Set())
  inspected.get(contents).add(scene)
}

function coreAccess(contents, { catalog, liveFlight }, session = 'all') {
  const seen = inspected.get(contents)
  inspected.delete(contents)
  const play = [
    'home', 'paused', 'details', 'settings', 'settingsControllers', 'settingsAccessibility',
    'settingsSaveData', 'settingsSystem', 'compatibility', 'compatibilityResults', 'compatibilityReport',
    'keys', 'import', 'types', 'paired', 'saveStorage', 'saveGallery', 'saveAlbum', 'saveBackup', 'saveFiles',
    'emptyGallery', 'album', 'photo', 'filter', 'stats', 'libraryActions', 'shop'
  ]
  const library = [
    'updated', 'record', 'libraryTwentieth', 'addGame', 'localReview', 'gameAccess', 'manageShop',
    'shopAccess', 'updateReview', 'power'
  ]
  if (catalog) play.push('shopDetails', 'shopPreview', 'wishlist')
  if (liveFlight) play.push('saveDetail')
  const paths = session === 'play' ? play : session === 'library' ? library : [...play, ...library]
  for (const scene of paths) assert.ok(seen?.has(scene), 'Missing accessibility inspection for ' + scene)
  return true
}

async function accessibleHome(contents, state, title) {
  await inspect(contents, nodes => {
    const buttons = nodes.filter(n => n.role.value === 'button')
    const focused = buttons.filter(n => has(n, 'focused', true))
    const available = nodes.some(n => n.role.value === 'main' && n.name?.value === 'Home')
    const controls = nodes.filter(n => n.role.value === 'toolbar' && n.name?.value === 'Game controls')
    const dialogs = nodes.filter(n => n.role.value === 'dialog')
    assert.ok(buttons.every(n => n.name?.value.trim()), 'Unnamed control on ' + state)
    assert.equal(focused.length, 1, 'Expected one focused button on ' + state)
    const name = focused[0].name.value
    if (['details', 'settings'].includes(state)) {
      assert.ok(!available && dialogs.length === 1 && has(dialogs[0], 'modal', true), 'Panel must own the page')
      assert.equal(controls.length, 0, 'Home shortcuts still visible behind the panel')
      assert.ok(!buttons.some(n => n.name.value.startsWith('Add Game')), 'Shelf still available behind panel')
      assert.equal(dialogs[0].name.value, title)
      if (state === 'settings') {
        assert.equal(name, 'Home music, 2 / 5')
        assert.ok(!nodes.some(n => n.name?.value === '2 / 5'), 'Repeated music level outside the button')
      } else assert.ok(name.startsWith('Play'), 'Check initial panel action')
    } else {
      assert.ok(available && !dialogs.length)
      // Desktop readers use the toolbar ancestor to pass Home shortcuts
      // through to TeleOS. A focusable button on its own stays in browse mode.
      assert.equal(controls.length, 1, 'Expected one Home toolbar')
      const groups = nodes.filter(n => n.parentId === controls[0].nodeId && n.role.value === 'group')
      const games = groups.find(n => n.name?.value === 'Games')
      assert.ok(games && games.childIds.includes(focused[0].nodeId), 'Selected game outside the toolbar')
      assert.ok(groups.some(n => n.name?.value === 'Console shortcuts'))
      assert.ok(nodes.some(n => n.role.value === 'heading' && n.name?.value === title))
      assert.ok(nodes.some(n => n.role.value === 'status' && has(n, 'live', 'polite') && has(n, 'atomic', true)))
      assert.ok(buttons.some(n => n.name.value === 'Add Game'))
      assert.ok(name.startsWith(title + ', '), 'Focused cover should name the selected game')
      assert.equal(name.includes('Suspended'), state === 'paused' || state === 'updated')
      assert.equal(name.includes(', Updated'), state === 'updated')
      assert.equal(name.includes('New, never played'), state === 'home')
    }
  })
  record(contents, state)
}

async function panelControls(contents, scene) {
  if (contents.getURL() !== entry) return
  const visible = await read(contents, function dialog() { return !document.getElementById('layer').hidden })
  if (!visible) return
  await inspect(contents, nodes => {
    const dialogs = nodes.filter(n => n.role.value === 'dialog')
    const controls = nodes.filter(n => ['button', 'textbox', 'checkbox', 'togglebutton'].includes(n.role.value))
    assert.ok(dialogs.length === 1 && dialogs[0].name?.value.trim() && has(dialogs[0], 'modal', true),
      'Missing dialog title on ' + scene)
    assert.ok(!nodes.some(n => n.role.value === 'main'), 'Background accessible on ' + scene)
    assert.ok(controls.length > 0 && controls.every(n => n.name?.value.trim() && !/^[‹›×]$/.test(n.name.value)),
      'Unnamed control on ' + scene)
    assert.equal(controls.filter(n => has(n, 'focused', true)).length, 1, 'Missing active control on ' + scene)
  })
  record(contents, scene)
}

async function quietHeader(desktop) {
  const { contents } = desktop
  await read(contents, function observeAnnouncements() {
    window.announced = 0
    const clock = document.getElementById('clock')
    window.monitor = new MutationObserver(changes => {
      if (changes.some(change => change.target !== clock)) window.announced++
    })
    for (const id of ['home', 'message', 'loading', 'shutdown', 'layer']) {
      window.monitor.observe(document.getElementById(id), {
        attributes: true, childList: true, characterData: true, subtree: true
      })
    }
  })
  desktop.present()
  desktop.present()
  const changes = await read(contents, async function changes() {
    await new Promise(requestAnimationFrame)
    window.monitor.disconnect()
    const count = window.announced
    delete window.monitor
    delete window.announced
    return count
  })
  assert.equal(changes, 0, 'An unchanged view rewrote Home or a live announcement')

  // Loading and closing reuse a live status region. A second presentation
  // must keep its title intact while still announcing a real phase change.
  const busy = await read(contents, function repeatStatus() {
    const original = state
    const note = document.getElementById('loading')
    const observer = new MutationObserver(() => {})
    try {
      return ['loading', 'stopping'].map(phase => {
        const next = { ...original, phase }
        render(next)
        observer.observe(note, { attributes: true, childList: true, characterData: true, subtree: true })
        render(next)
        const writes = observer.takeRecords().length
        observer.disconnect()
        return [note.hidden, note.querySelector('button').hidden, note.querySelector('h2').textContent, writes]
      })
    } finally {
      observer.disconnect()
      render(original)
    }
  })
  const title = desktop.menu.home.game.title
  assert.deepEqual(busy, [
    [false, false, 'Starting ' + title + '…', 0],
    [false, true, 'Closing ' + title + '…', 0]
  ])
}

async function homeReceipts(desktop) {
  const host = Object.create(desktop)
  host.screenReader = true
  const { contents } = host
  const notice = new Notice(host)
  const warnings = new Notice(host, 'power')
  try {
    const rgba = Uint8Array.from({ length: 16 }, (_, i) => i % 2 ? 255 : 0)
    await warnings.show(batteryHint({ kind: 'pad', index: 3 }))
    await notice.show({ text: 'Screenshot saved', success: true, preview: { width: 2, height: 2, rgba } })
    assert.ok(!notice.surface && !warnings.surface)
    // This synthetic marker must outlive the compositor round trips.
    // Keep it in the test window until both captures restore receipts.
    // Otherwise expiry could be mistaken for successful suppression.
    assert.ok(notice.visible && notice.timer)
    clearTimeout(notice.timer)
    await until(contents, function samePage() {
      const card = document.querySelector('#receipts [data-kind=capture]')
      return card?.querySelector('[role=status]')?.textContent === 'Screenshot saved' &&
        card.querySelector('canvas').width === 2 && card.clientWidth > 50 &&
        document.querySelector('#receipts [data-kind=power] strong')?.textContent === 'Player 4  ·  Battery critical' &&
        document.querySelectorAll('#receipts [data-seat="3"] .seatLamps .on').length === 4 &&
        document.activeElement.matches('.cover.current') && getComputedStyle(card).pointerEvents === 'none'
    })
    const sample = await read(contents, async function marker() {
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      const rect = document.querySelector('#receipts [data-kind=capture] canvas').getBoundingClientRect()
      return { x: Math.round(rect.x + rect.width / 2) - 2, y: Math.round(rect.y + rect.height / 2) - 2,
        width: 4, height: 4 }
    })
    const visible = async () => {
      const image = await contents.capturePage(sample)
      const { width, height, rgba } = decode(inspectPNG(image.toPNG(), false))
      const i = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4
      return rgba[i] < 40 && rgba[i + 1] > 220 && rgba[i + 2] < 40
    }
    // Establish that the marker reached the compositor before trying to
    // suppress it. Both reads during capture must be clean on the first try.
    const marker = async () => {
      for (let tries = 0; !await visible(); tries++) {
        assert.ok(tries < 8, 'Missing test thumbnail')
        await read(contents, async function nextFrame() { await new Promise(requestAnimationFrame) })
      }
    }
    await marker()
    const a = host.captureTarget(), b = host.captureTarget()
    try {
      try {
        assert.deepEqual(await Promise.all([a.painted(), b.painted()]), [true, true])
        assert.ok(!await visible(), 'A Home receipt entered the saved frame')
      } finally {
        a.restoreNotices()
      }
      assert.ok(!await visible(), 'A concurrent capture revealed a receipt too soon')
    } finally {
      b.restoreNotices()
    }
    await until(contents, function visibleAgain() {
      return getComputedStyle(document.getElementById('receipts')).opacity === '1'
    })
    await marker()
  } finally {
    notice.close()
    warnings.close()
  }
  await until(contents, function cleared() {
    const region = document.getElementById('receipts')
    return !region.textContent && !region.querySelector('canvas[width]:not([width="0"])') &&
      document.activeElement.matches('.cover.current')
  })
}

// Offscreen documents update activeElement but do not emit focusin.
// Give just the disposable Home renderer desktop-style focus for this step.
async function focusControl(contents, selector) {
  await withClient(contents, async client => {
    const focus = enabled => client.sendCommand('Emulation.setFocusEmulationEnabled', { enabled })
    await focus(true)
    try {
      assert.equal(await read(contents, function move(selector) {
        const target = document.querySelector(selector)
        target.focus()
        return document.hasFocus() && document.activeElement === target
      }, selector), true)
    } finally {
      await focus(false)
    }
  })
}

module.exports = { accessibleHome, panelControls, coreAccess, quietHeader, contrast, homeReceipts, focusControl,
  homeMotion, galleryMotion, homeFocus }
