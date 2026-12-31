'use strict'

// Settings, the shop, calendar and photo browser have their own shoulder actions.
// Other surfaces use shoulders like a horizontal step on the D-pad.
function padCommand(menu, key, reading = false) {
  if (key !== 'next' && key !== 'previous') return key
  // A shop can stay open under the log to restore the listing on exit.
  if (!reading && (menu.browsing || ['stats', 'gallery', 'settings'].includes(menu.layer?.key))) return key
  return key === 'next' ? 'right' : 'left'
}

function position({ menu, gallery }) {
  const { layer, shops } = menu
  if (!layer) return [menu.card, menu.focus]
  if (menu.browsing) return [layer.key, layer.focus, shops.index, shops.wishCursor, layer.shelf,
    layer.selection, shops.detail?.photo, layer.page, layer.source, layer.tool]
  if (layer.key === 'gallery') return ['gallery', gallery.cursor, gallery.effect]
  if (layer.key === 'stats') return ['stats', layer.cursor, layer.period, layer.totals, layer.rank]
  return [layer.key, layer.focus, menu.order, menu.settings.music]
}

// Read the visible selection again after navigation. An input reset on
// panel change must not cut short the pulse for the action that opened it.
// The hub checks the connection, game state, preference and rate limit.
function feedback(desktop, key) {
  const { menu } = desktop
  const ready = () => !desktop.log && !desktop.transitioning && menu.phase === 'home'
  if (!ready() || menu.recording || menu.layer?.key === 'test') return
  const before = position(desktop)
  return () => {
    if (!ready()) return
    if (key === 'select' || key === 'details') return 'select'
    const after = position(desktop)
    const moved = before.length !== after.length || after.some((value, i) => value !== before[i])
    if (key === 'back') return menu.layer || moved ? 'back' : undefined
    if (!moved || !['left', 'right', 'up', 'down', 'previous', 'next'].includes(key)) return
    if (!menu.layer && menu.cards.includes(menu.focus)) return 'cover'
    if (menu.layer?.tool) return 'tick'
    return ['gallery', 'browseShop'].includes(menu.layer?.key) ? 'cover' : 'tick'
  }
}

module.exports = { padCommand, feedback }
