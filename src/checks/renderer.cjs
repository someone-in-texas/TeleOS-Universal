'use strict'
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const { deadline } = require('../runtime/session.cjs')

// Only slow, offscreen Boot package tests opt in. Give the test driver
// longer to observe real events without changing product timeouts or the
// timing assertions for game, controller, teardown and consent behavior.
function driverWait(milliseconds) {
  const guest = process.platform === 'linux' && process.arch === 'x64' &&
    process.env.TELEOS_PREVIEW_CHECK === '1' && process.env.TELEOS_BOOT_GUEST_TEST === '1'
  return guest ? milliseconds * 5 : milliseconds
}

// close() starts Chromium teardown. Wait for the renderer to retire before
// switching profiles or reporting a failed smoke check to the launcher.
async function retire(contents, close) {
  if (contents.isDestroyed()) return
  const { promise, resolve } = Promise.withResolvers()
  contents.once('destroyed', resolve)
  try {
    await close()
    await deadline(promise, 3000, 'Renderer did not retire')
  } finally {
    contents.removeListener('destroyed', resolve)
  }
}

// Only the fixed tests below supply these functions. Run in the real game
// world, observing the API and DOM just as cartridge code does.
function read(contents, fn, ...args) {
  return deadline(contents.executeJavaScript('(' + fn.toString() + ')(...' + JSON.stringify(args) + ')'), driverWait(6000),
    'Renderer check timed out in ' + fn.name)
}

async function until(contents, check, timeout = 4500, ...args) {
  const end = Date.now() + driverWait(timeout)
  let delay = 5
  do {
    if (await read(contents, check, ...args)) return
    await wait(delay)
    delay = Math.min(20, delay * 2)
  } while (Date.now() < end)
  assert.fail('Missing expected renderer state in ' + check.name)
}

async function boundaries(contents) {
  const result = await read(contents, async function requests() {
    const denied = async (url, options) => {
      try { return !(await fetch(url, options)).ok } catch { return true }
    }
    const head = await fetch('./', { method: 'HEAD' })
    const first = await fetch('./?range', { headers: { Range: 'bytes=0-3' } })
    const bad = await fetch('./', { headers: { Range: 'bytes=999999999-' } })
    const locationPermission = await navigator.permissions.query({ name: 'geolocation' })
    return {
      head: [head.status, (await head.arrayBuffer()).byteLength],
      size: Number(head.headers.get('Content-Length')),
      partial: [first.status, first.headers.get('Content-Range'), await first.text()],
      range: bad.status,
      denied: await Promise.all([denied('./', { method: 'POST' }),
        denied('teleos://unrelated.test/index.html'), denied('https://network.invalid/check'),
        denied('teleos-lab://probe/index.html'), denied('./cartridge.xml'), denied('./missing')]),
      popup: window.open('./') === null,
      offline: !window.RTCPeerConnection && !window.webkitRTCPeerConnection,
      location: locationPermission.state,
      headers: [head.headers.get('cache-control'), head.headers.get('x-content-type-options')],
      wasm: (await WebAssembly.compile(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0))) instanceof WebAssembly.Module
    }
  })
  assert.ok(result.size > 0)
  assert.deepEqual(result.head, [200, 0])
  assert.deepEqual(result.partial, [206, 'bytes 0-3/' + result.size, '<!do'])
  assert.equal(result.range, 416)
  assert.ok(result.denied.every(Boolean))
  assert.ok(result.popup && result.wasm && result.offline)
  assert.equal(result.location, 'denied')
  assert.deepEqual(result.headers, ['no-store', 'nosniff'])
}

async function display(game) {
  const { contents } = game
  await read(contents, function buildControls() {
    const element = document.createElement('section')
    element.hidden = true
    element.id = 'test-mode'
    element.innerHTML = '<input type="file"><button disabled data-teleos-windowed></button><a download></a>'
    document.body.append(element)
    window.modeEvents = []
    addEventListener('teleos:fullscreenchange', () => modeEvents.push(window.TeleOS.fullscreen))
  })
  await game.displayMode(true)
  await game.displayMode(true)
  await read(contents, function addControl() {
    const button = document.createElement('button')
    button.setAttribute('data-teleos-windowed', '')
    document.getElementById('test-mode').append(button)
  })
  function state() {
    const [file, locked, link, late] = document.getElementById('test-mode').children
    return [TeleOS.fullscreen, document.documentElement.hasAttribute('data-teleos-fullscreen'),
      file.disabled, locked.disabled, link.inert, late.disabled, modeEvents]
  }
  assert.deepEqual(await read(contents, state), [true, true, true, true, true, true, [true]])
  await game.displayMode(false)
  assert.deepEqual(await read(contents, state), [false, false, false, true, false, false, [true, false]])
  await read(contents, function clean() { document.getElementById('test-mode').remove() })
}

async function lifecycle(game) {
  const { contents } = game
  await read(contents, async function prepare() {
    const emit = () => document.getElementById('pulse')?.click()
    emit()
    emit()
    const box = document.createElement('div')
    document.body.append(box)
    const animation = box.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 500, iterations: Infinity })
    await animation.ready
    window.activity = { events: [], frames: [], timers: [], animation, emit }
    for (const name of ['blur', 'focus', 'teleos:suspend', 'teleos:resume']) {
      addEventListener(name, event => {
        if (!event.isTrusted) activity.events.push([name, TeleOS.suspended])
      })
    }
    const pulse = () => activity.timers.push('interval')
    activity.interval = setInterval(pulse, 40)
  })
  await game.suspend()
  await game.suspend()
  assert.ok(contents.isAudioMuted())
  const frozen = await read(contents, function paused() {
    activity.timers.length = 0
    const handle = setTimeout(() => activity.timers.push('canceled'), 0)
    clearInterval(handle)
    const frame = requestAnimationFrame(() => activity.frames.push('canceled'))
    cancelAnimationFrame(frame)
    requestAnimationFrame(() => activity.frames.push(1))
    requestAnimationFrame(() => activity.frames.push(2))
    setTimeout(value => activity.timers.push(value), 50, 'deadline')
    return performance.now()
  })
  await wait(220)
  assert.deepEqual(await read(contents, function clocks() {
    return [performance.now(), activity.events, activity.frames, activity.timers, activity.animation.playState]
  }), [frozen, [['blur', true], ['teleos:suspend', true]], [], [], 'paused'])
  await game.resume()
  await game.resume()
  assert.equal(contents.isAudioMuted(), false)
  await until(contents, function advanced() {
    return activity.timers.includes('deadline') && activity.timers.includes('interval') && activity.frames.length >= 2
  })
  const resumed = await read(contents, function running() {
    clearTimeout(activity.interval)
    activity.emit()
    const playing = activity.animation.playState
    activity.animation.cancel()
    activity.animation.effect.target.remove()
    return [activity.events, activity.frames, !activity.timers.includes('canceled'), playing,
      document.getElementById('event')?.value || null]
  })
  assert.deepEqual(resumed, [[['blur', true], ['teleos:suspend', true],
    ['focus', false], ['teleos:resume', false]], [1, 2], true, 'running',
    game.metadata.id === 'example.bench' ? 'Pulse 3' : null])
}

async function wheel(contents, x, y) {
  assert.equal(await read(contents, function scroll(deltaX, deltaY) {
    return document.dispatchEvent(new WheelEvent('wheel', { cancelable: true, deltaX, deltaY }))
  }, x, y), false)
}

module.exports = { driverWait, read, until, retire, boundaries, display, lifecycle, wheel }
