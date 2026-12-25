'use strict'

const minimum = Object.freeze({ width: 850, height: 510 })

// Use display-independent coordinates. The Mac window extends behind the
// native controls. Other desktops already exclude their system title bar.
function initialSize({ width, height }) {
  const w = Math.max(minimum.width, Math.floor(Math.min(1440, width * .88, height * 1.51)))
  return { width: w, height: Math.max(minimum.height, Math.ceil(w * 9 / 16)) }
}

function layout([width, height], mac, full, tvScale, viewport, hint = '') {
  const inset = mac && !full ? 28 : 0
  const game = { x: 0, y: inset, width, height: Math.max(1, height - inset) }
  const zoom = viewport && tvScale ? Math.max(1, Math.min(4, Math.min(width, game.height * 16 / 9) / viewport)) : 1
  const size = Math.max(142, 105 + hint.length * 10)
  const edge = { x: Math.round((width - size) / 2), y: inset + 4, width: size, height: 42 }
  const bar = Math.max(55, Math.round(68 * Math.min(width / 1440, height / 810))) + 16
  return { game, zoom, edge, reader: { x: 0, y: 0, width, height: bar } }
}

function noticeFrame({ x, y, width, height }, kind, belowHeader, opposite) {
  const scale = Math.min(width / 1440, height / 810)
  const player = kind === 'player'
  const size = player ? 425 : 340
  let box
  if (kind === 'capture') {
    box = { x: Math.round(28 * scale), y: Math.round(26 * scale),
      width: Math.max(1, Math.round(350 * scale)), height: Math.max(1, Math.round(78 * scale)) }
  } else if (kind === 'power') {
    box = { x: width - size - 24, y: belowHeader ? Math.round(height * .15) : 24, width: size, height: 58 }
  } else {
    box = { x: Math.round((width - size) / 2), y: player ? height - 98 : 32, width: size, height: 58 }
  }
  if (opposite) box.y = height - box.y - box.height
  return { ...box, x: box.x + x, y: box.y + y }
}

const barURL = 'teleos-lab://home/toolbar.html'

function toolbarCommand(contents, event, args, generation, mode) {
  if (args.length !== 2 || args[0] !== generation || contents.isDestroyed() || event.sender !== contents ||
      !event.senderFrame || event.senderFrame !== contents.mainFrame || event.senderFrame.detached ||
      event.senderFrame.url !== barURL || contents.getURL() !== barURL) return
  const action = args[1]
  if (mode === 'game' && action === 'home') return action
  if (mode === 'reader' && ['home', 'back', 'reload', 'play'].includes(action)) return action
}

// Full screen can be asynchronous. Both native notifications and the
// fallback read the actual state. A late timer cannot finish a later request.
class DisplayRequests {
  constructor(host, schedule = setTimeout) {
    this.host = host
    this.schedule = schedule
  }

  toggle() {
    const { host } = this
    const { window } = host
    if (this.pending || host.smoke || host.sheetOpen || host.ending || window.isDestroyed()) return
    const full = window.isFullScreen()
    const request = this.pending = { target: !full }
    const started = host.display(full, true)
    request.timer = this.schedule(() => host.run(() => {
      if (this.pending === request && !host.ending && !window.isDestroyed()) return host.display(window.isFullScreen())
    }), 2500)
    try {
      window.setFullScreen(request.target)
    } catch {
      if (this.pending === request && !window.isDestroyed()) {
        return Promise.all([started, host.display(window.isFullScreen())])
      }
    }
    return started
  }

  finish(full) {
    const failed = !!this.pending && this.pending.target !== full
    clearTimeout(this.pending?.timer)
    this.pending = null
    return failed
  }
}

function detachView(window, view) {
  if (!window.isDestroyed() && window.contentView.children.includes(view)) window.contentView.removeChildView(view)
}

// On Linux a hidden WebContentsView can still report focused controls
// through AT-SPI. Detach it while hidden, keeping the same live document.
// Restore primary content below the controls and any visible notices.
function showView(host, view, visible, base = false) {
  if (!host.screenReader) return view.setVisible(visible)
  if (host.window.isDestroyed()) return
  const root = host.window.contentView
  if (visible && !root.children.includes(view)) {
    if (base) root.addChildView(view, 0)
    else root.addChildView(view)
  }
  view.setVisible(visible)
  if (!visible) detachView(host.window, view)
}

function showDocuments(host) {
  const { screen, menu, live } = host
  const playing = menu.phase === 'playing'
  if (live && !live.game.closing) {
    // Keep the first viewport attached during load, as in attachGame.
    if (menu.phase === 'loading') live.view.setVisible(false)
    else showView(host, live.view, playing, true)
  }
  showView(host, screen, !playing && !(host.screenReader && host.log), true)
}

module.exports = { minimum, initialSize, layout, noticeFrame, toolbarCommand, barURL, DisplayRequests,
  showDocuments, showView, detachView }
