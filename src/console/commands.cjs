'use strict'
const { actions } = require('./shortcuts.cjs')
const { orders } = require('./history.cjs')
const { helpTitle } = require('./guide.cjs')
const { panels: noticePanels } = require('./teleos-updates.cjs')

function controlsAvailable(host) {
  const { menu } = host
  return host.ready && !host.ending && !host.transitioning && !host.sheetOpen && !menu.recording &&
    ['home', 'playing'].includes(menu.phase) && !noticePanels.has(menu.layer?.key) &&
    !['welcome', 'quit', 'power', 'confirmClose', 'confirmSwitch', 'problem', 'logError', 'importReview', 'shopReview', 'trustReview',
      'foundGames', 'localReview', 'forgetGame', 'packageChecks', 'updateReview', 'catalogReview', 'packageReview', 'packagePad',
      'repository', 'repositoryReview', 'gameAccess']
      .includes(menu.layer?.key)
}

// Checked both when drawing a menu and when a command arrives. Editing
// suppresses keyboard matching in routeKeys, not deliberate menu clicks.
function enabled(host, key) {
  if (!host.active || host.ending || host.transitioning || host.sheetOpen ||
      host.menu.recording || host.menu.phase === 'shutdown') return false
  if (key === 'quit' || key === 'closeWindow') return true
  if (host.compatibility?.active) return key === 'home'
  if (key === 'home' && host.menu.phase === 'loading') return true
  if (key === 'edit' && host.menu.layer?.key === 'repository' && host.menu.phase === 'home') return true
  if (host.ready && host.menu.phase === 'home' && host.menu.layer?.key === 'logError') {
    return key === 'home' || key === 'log' || (key === 'refresh' && !!host.menu.contextGame?.hasLog)
  }
  if (!controlsAvailable(host)) return false
  const { menu, log, live } = host
  switch (key) {
    case 'about':
    case 'add':
    case 'minimize': return !menu.full
    case 'capture': return !!host.capture.permitted()
    case 'close': return !!live && !live.game.closing
    case 'log': return !!log || !!menu.contextGame?.hasLog
    case 'refresh': return menu.phase === 'home' && (menu.layer?.key !== 'paired' ||
      !menu.desktopBlocked && menu.wireless?.available && !menu.wireless.busy)
    case 'edit': return !!log || menu.phase === 'playing'
    default: return ['controllers', 'settings', 'shop', 'home', 'hide', 'help', 'gallery', 'stats', 'full'].includes(key)
  }
}

function refreshLabel(host) {
  if (host.log || host.menu.layer?.key === 'logError') return 'Reload Developer Log'
  if (host.menu.browsing) return host.menu.shops.localSelection ? 'Check Local Catalog' : 'Check Included Catalogs'
  if (host.menu.layer?.key === 'gallery') return 'Refresh Gallery'
  if (host.menu.layer?.key === 'types') return 'Refresh Controller Types'
  if (host.menu.layer?.key === 'paired') return 'Refresh Paired Controllers'
  return 'Refresh Library'
}

function recent(menu) {
  const games = menu.home.games || [menu.home.game]
  return menu.history.ordered(games, orders.indexOf('Last played')).slice(0, 6)
}

// Resolve a shelf slot only against the current library. A menu item
// must still belong to this game, position and desktop interaction.
function coverCommands(host, slot) {
  const { menu, navigation, live } = host
  const index = menu.cards.indexOf(slot)
  const game = menu.covers(menu.games)[index]
  if (!game) return
  const { unread } = menu.history.status(game)
  const suspended = menu.suspendedID
  const current = () => controlsAvailable(host) && host.active && !host.log && !menu.layer && !menu.pad &&
    !menu.changing && menu.phase === 'home' && host.navigation === navigation && host.live === live &&
    menu.covers(menu.games)[index] === game && menu.suspendedID === suspended && menu.history.status(game).unread === unread
  if (!current()) return
  const items = [
    { id: 'details', label: 'Game Details', enabled: true },
    { id: 'log', label: 'Developer Log', enabled: !!game.hasLog }
  ]
  if (!unread) items.push({ id: 'mark', label: 'Mark as Unread', enabled: true })
  if (game.id === suspended && live?.revision.id === suspended && enabled(host, 'close')) {
    items.push({ id: 'close', label: 'Close Game…', enabled: true })
  }
  return { items, game, current }
}

function templates(host) {
  const { menu } = host
  const command = menu.mac ? '⌘' : 'Ctrl+'
  const shifted = menu.mac ? '⇧⌘' : 'Ctrl+Shift+'
  const separator = { type: 'separator' }
  const text = title => menu.mac ? title : title.replaceAll('&', '&&')
  // Display hints as labels. The keyboard router owns action bindings so
  // accelerators cannot run twice or bypass editing or recording guards.
  const item = (id, title, hint = '') => ({
    id, label: text(title + (hint ? '  ·  ' + hint : '')), enabled: enabled(host, id)
  })
  const binding = (name, key = name) => item(key, actions[name] + (name === 'settings' ? '…' : ''),
    menu.shortcuts.values[name] && menu.shortcuts.hint(name))
  const edit = role => ({ role, enabled: enabled(host, 'edit') })
  const available = controlsAvailable(host)
  const launch = [
    { id: 'showHome', label: 'Home', enabled: available },
    ...(menu.suspended ? [{ id: 'resume', label: 'Resume Game', enabled: available }] : []),
    separator,
    ...recent(menu).map(game => ({ id: 'play-' + game.id, label: text(game.title), enabled: available }))
  ]
  const main = [
    { label: 'TeleOS', submenu: [item('about', 'About TeleOS Universal'), binding('settings'), separator,
      binding('hide'), item('quit', 'Quit TeleOS', command + 'Q')] },
    { label: 'Game', submenu: [
      item('add', 'Add Game…', command + 'O'), item('refresh', refreshLabel(host), command + 'R'),
      separator, binding('home'), binding('controllers'), binding('shops', 'shop'),
      item('capture', 'Take Screenshot', shifted + 'S'), item('gallery', 'Gallery', shifted + 'G'),
      item('log', 'Developer Log', command + 'L'), item('stats', 'Play Stats', command + 'Y'),
      item('close', 'Close Game…', shifted + 'W')
    ] },
    { label: 'Edit', submenu: [edit('undo'), edit('redo'), separator, edit('cut'), edit('copy'),
      edit('paste'), edit('selectAll')] },
    { label: 'Window', submenu: [binding('fullScreen', 'full'), item('minimize', 'Minimize', command + 'M'),
      item('closeWindow', 'Close Window', command + 'W')] },
    { label: 'Help', submenu: [item('help', helpTitle(menu.mac), shifted + '/')] }
  ]
  if (!menu.mac) main.splice(2, 0, { label: 'Launch', submenu: launch })
  return { main, launch }
}

module.exports = { templates, controlsAvailable, enabled, recent, refreshLabel, coverCommands }
