'use strict'
const { setTimeout: wait } = require('node:timers/promises')
const { minimum, initialSize } = require('./window.cjs')
const { activeX11, wayland } = require('../host/linux-desktop.cjs')

// Use Electron's desktop-independent units throughout. Keep monitor IDs,
// names, physical pixels and scale factors out of saved preferences.
function frame(rect) {
  if (!rect || !['x', 'y', 'width', 'height'].every(key => Number.isSafeInteger(rect[key]))) return
  const { x, y, width, height } = rect
  if (Math.abs(x) > 1000000 || Math.abs(y) > 1000000 ||
      width < 1 || height < 1 || width > 65536 || height > 65536) return
  return { x, y, width, height }
}

function overlap(a, b) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  return Math.max(0, width) * Math.max(0, height)
}

function constrain(saved, workAreas) {
  const bounds = frame(saved)
  if (!bounds) return
  let best, largest = -1
  for (const area of workAreas) {
    const rect = frame(area)
    if (!rect) continue
    const size = overlap(bounds, rect)
    if (size > largest) {
      best = rect
      largest = size
    }
  }
  if (!best) return
  const width = Math.max(minimum.width, Math.min(bounds.width, best.width))
  const height = Math.max(minimum.height, Math.min(bounds.height, best.height))
  const offset = (at, size, limit) => Math.max(0, largest > 0 ?
    Math.min(at, limit - size) : Math.floor((limit - size) / 2))
  return {
    x: best.x + offset(bounds.x - best.x, width, best.width),
    y: best.y + offset(bounds.y - best.y, height, best.height),
    width, height
  }
}

function movable(platform = process.platform, env = process.env) {
  return !wayland(platform, env)
}

function place(window, screen, saved) {
  const current = window.getBounds()
  const areas = [screen.getPrimaryDisplay().workArea, ...screen.getAllDisplays().map(d => d.workArea)]
  const next = constrain(saved || current, areas)
  if (next && Object.keys(next).some(key => current[key] !== next[key])) window.setBounds(next)
}

// Wayland manages placement. When the window moves to a smaller
// output, compare Home's reported work area with the desktop list.
// Only ask to shrink an oversized window, using the same proportions
// as a fresh launch and accounting for the actual menu and frame.
function fitSize(window, screen, area) {
  const { width, height } = area
  if (!screen.getAllDisplays().some(d => sameWorkArea(d, area))) return
  const [w, h] = window.getSize()
  if (w <= width && h <= height) return
  const [cw, ch] = window.getContentSize()
  if (cw < 1 || ch < 1 || cw > w || ch > h) return
  const size = initialSize(area)
  const nextWidth = Math.min(w, Math.max(minimum.width, Math.min(width, size.width + w - cw)))
  const nextHeight = Math.min(h, Math.max(minimum.height, Math.min(height, size.height + h - ch)))
  if (nextWidth < w || nextHeight < h) {
    window.setSize(nextWidth, nextHeight)
    return true
  }
}

// Sway can keep an old floating position after a resize or removal.
// A new mapping lets the compositor place the window. During play only
// do this if the full-screen output disappeared. Preserve normal blur.
function remap(host, screen, removedArea) {
  const { window } = host
  if (!host.active || !window.isFocused() || !window.isVisible() ||
      !['home', 'playing'].includes(host.menu.phase)) return
  const displays = screen.getAllDisplays()
  if (!displays.length || (removedArea && displays.some(d => sameWorkArea(d, removedArea)))) return
  window.hide()
  if (!window.isDestroyed()) window.show()
}

function sameWorkArea(display, area) {
  return display?.workArea?.width === area.width && display.workArea.height === area.height
}

function remember(window, storage) {
  const prior = storage.values.windowBounds
  try {
    const normal = frame(window.getNormalBounds())
    if (!normal) return
    storage.values.windowBounds = normal
    storage.write()
  } catch {
    // A detached screen or failed preference write must never block quit.
    if (prior === undefined) delete storage.values.windowBounds
    else storage.values.windowBounds = prior
  }
}

// Let the window manager settle first. A move can issue several metric
// notifications. Never drag a full screen, minimized or modal window.
function watchDisplays(host, screen, power, {
  move = movable(), schedule = setTimeout, desktop = process.env.XDG_CURRENT_DESKTOP || ''
} = {}) {
  const { window } = host
  const sway = !move && desktop.toLowerCase().split(':').includes('sway')
  let closed = false, dirty = false, waitingForFrame = false
  let timer, area, previousArea, removedArea
  function live() {
    return !closed && !host.ending && !window.isDestroyed()
  }
  function adjust(saved) {
    if (window.isFullScreen()) return
    const missing = removedArea
    removedArea = undefined
    if (window.isMaximized()) return
    // Do this at most once per move. A compositor can repeat the same
    // metrics or decline the resize. Leave the initial placement alone.
    const smaller = previousArea && (area.width < previousArea.width || area.height < previousArea.height)
    previousArea = area
    let resized
    // Screen APIs can be momentarily unavailable at wake or hot unplug.
    try {
      if (move) place(window, screen, saved)
      else if (area) resized = fitSize(window, screen, area)
    } catch { /* Keep OS dimensions. */ }
    if (missing || (sway && smaller && resized && host.menu.phase === 'home')) {
      try { remap(host, screen, missing) } catch { /* Keep OS placement. */ }
    }
  }
  function settle() {
    if (!dirty || waitingForFrame || !live() || host.transitioning || host.sheetOpen || window.isMinimized()) return
    dirty = false
    adjust()
    host.resize()
    host.present()
  }
  function update() {
    if (!live()) return
    host.sheetRevision++
    host.navigation++
    host.serial++
    dirty = true
    clearTimeout(timer)
    timer = schedule(() => {
      waitingForFrame = false
      host.run(settle)
    }, 160)
  }
  function removed(event, display) {
    if (sway && live() && area && window.isFullScreen() && sameWorkArea(display, area)) removedArea = area
    update()
  }
  function leave() {
    // The old floating frame arrives after the full-screen notification.
    waitingForFrame = !!removedArea
    update()
  }
  screen.on('display-removed', removed)
  window.on('leave-full-screen', leave)
  const events = [
    [screen, ['display-added', 'display-metrics-changed']],
    [power, ['resume', 'unlock-screen']],
    [window, ['restore', 'unmaximize']]
  ]
  for (const [source, names] of events) for (const event of names) source.on(event, update)
  // On X11 the native menu changes height after the outer resize. Only
  // the content view sees the second change, including on the way back.
  const view = window.contentView
  function reflow() {
    if (live()) host.resize()
  }
  view.on('bounds-changed', reflow)
  function close() {
    closed = true
    clearTimeout(timer)
    view.off('bounds-changed', reflow)
    screen.off('display-removed', removed)
    window.off('leave-full-screen', leave)
    for (const [source, names] of events) for (const event of names) source.off(event, update)
  }
  return {
    close, settle,
    workArea: move ? undefined : (width, height) => {
      if (!live()) return
      area = { width, height }
      update()
    },
    restore() {
      const saved = frame(host.storage.values.windowBounds)
      if (saved && live()) adjust(saved)
    },
    save() {
      if (move && !closed && !window.isDestroyed()) remember(window, host.storage)
    }
  }
}

function showConsole(host) {
  // The saved frame includes the native menu. Installing it after
  // placement can grow the window by one menu height on every launch.
  host.menus.sync()
  host.displays.restore()
  host.resize()
  host.window.show()
  host.contents.focus()
  host.active = host.window.isFocused()
}

// A restored BaseWindow can leave its children in the hidden page
// lifecycle state. Republish visibility without changing which child is
// shown. Keep the suspended game hidden and let the OS decide activation.
async function restoreX11(host, active = activeX11, delay = wait) {
  const { window, sheetRevision, log } = host
  const visible = () => !host.ending && !window.isDestroyed() && window.isVisible() && !window.isMinimized()
  if (!visible()) return
  window.contentView.setVisible(false)
  window.contentView.setVisible(true)

  const contents = () => host.log ? host.log.reader?.contents : host.contents
  const target = contents()
  const current = () => visible() && !host.sheetOpen && !host.transitioning && !host.active &&
    !window.isFocused() && host.menu.phase === 'home' && host.sheetRevision === sheetRevision &&
    host.log === log && target && contents() === target && !target.isDestroyed()
  if (!current()) return
  // Let ordinary focus, blur and display notifications arrive first.
  // A switch to another window while the query is pending cancels it.
  await delay(75)
  if (current() && await active(window.getNativeWindowHandle()) && current()) target.focus()
}

module.exports = { constrain, movable, watchDisplays, restoreX11, showConsole }
