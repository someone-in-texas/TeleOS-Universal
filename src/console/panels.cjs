'use strict'
const { duration, summary, orders, calendar, dateKey, noon } = require('./history.cjs')
const row = (key, label, value = '', disabled = false) => ({ key, label, value, disabled })
const onOff = flag => flag ? 'On' : 'Off'
const periodNames = ['Day', 'Month', 'All time']
const fullDate = key => key ? noon(key).toLocaleDateString(undefined, { dateStyle: 'medium' }) : '—'

function stats(menu, layer) {
  const { cursor, period, filter } = layer
  const days = menu.history.timeline(filter)
  const locale = new Intl.Locale(Intl.DateTimeFormat().resolvedOptions().locale)
  const week = (locale.getWeekInfo?.().firstDay ?? locale.weekInfo?.firstDay ?? 7) % 7
  const dates = calendar(cursor, week)
  const data = dates.map(key => ({
    key, day: noon(key).getDate(), active: !!days[key], time: duration(days[key], true),
    inMonth: key.slice(0, 7) === cursor.slice(0, 7), today: key === dateKey(new Date())
  }))
  const prefix = [cursor, cursor.slice(0, 7), ''][period]
  const totals = summary({ days }, prefix)
  return {
    title: 'Play Stats', detail: filter ? menu.history.records[filter]?.title || menu.home.game.title : 'All games',
    calendar: { data, cursor, period: periodNames[period], total: duration(totals.total),
      activeDays: totals.activeDays, selected: fullDate(cursor),
      weekdays: dates.slice(0, 7).map(key => noon(key).toLocaleDateString(undefined, { weekday: 'short' })),
      month: noon(cursor).toLocaleDateString(undefined, { month: 'long', year: 'numeric' }) },
    rows: [row('period', periodNames[period]), row('filter', 'Filter'), row('today', 'Today')]
  }
}

function shop(menu, layer) {
  const catalog = menu.home.shops[0]
  if (!catalog) return { title: 'Discover', detail: 'This bundle includes no shops.',
    text: 'Choose a reviewed build with an offline catalog to browse its shelves.', rows: [row('back', 'Done')] }
  const { name, art, shelves, items } = catalog
  const ids = layer.wishlist ? menu.wishlist.filter(id => items[id]) : shelves[layer.shelf].ids
  const cards = ids.map(id => ({ ...items[id], saved: menu.wishlist.includes(id), installed: menu.home.game.id === id }))
  return { title: name, detail: catalog.publisher, shop: {
    art, cards, shelves: shelves.map(item => item.name), shelf: layer.shelf,
    wishlist: layer.wishlist, wishCount: menu.wishlist.length, version: catalog.version
  }, rows: [...cards.map((item, i) => row('item-' + i, item.label || item.id)),
    row('wishlist', layer.wishlist ? 'All shelves' : 'Wishlist'), row('back', 'Back')] }
}

function describe(menu, layer) {
  const { home, settings, suspended, history, mac } = menu
  const { game, profiles } = home
  const play = row('play', suspended ? 'Resume' : 'Play')
  const log = row('log', game.hasLog ? 'Developer Log' : 'No log', '', !game.hasLog)
  const cancel = row('back', 'Cancel')
  const done = row('back', 'Done')
  const confirm = suspended ? [row('close', 'Close Game…')] : []
  const modifier = mac ? '⌘' : 'Ctrl+'
  const info = [game.developer, game.genre, game.version && 'v' + game.version].filter(Boolean).join('  ·  ')
  switch (layer.key) {
    case 'welcome':
      return { title: 'Playing on a Mac?', detail: 'TeleOS for Mac is the official, recommended Mac edition.',
        text: 'You can also test Universal here. It keeps a separate library and leaves your Mac games and saves alone.',
        rows: [row('getMac', 'Get TeleOS for Mac', '↗', menu.pad || menu.full), row('continue', 'Continue with Universal')] }
    case 'details':
      return { title: game.title, detail: info, text: game.description, controls: game.controls, cover: game.cover,
        rows: [play, ...confirm, ...(game.hasLog ? [log] : []), row('gameStats', 'Play Stats'),
          ...(!history.status(game).unread ? [row('mark', 'Mark as Unread')] : [])] }
    case 'library':
      return { title: 'All Games', detail: '1 game', rows: [
        row('sort', 'Sort by', orders[menu.order]), row('libraryGame', game.title, suspended ? 'Suspended' : info),
        row('add', 'Add Game'), row('refresh', 'Refresh')
      ] }
    case 'libraryGame':
      return { title: game.title, detail: info, rows: [play, row('go', 'Go To'), log, row('gameStats', 'Play Stats')] }
    case 'confirmClose':
      return { title: 'Close ' + game.title + '?', text: 'Any unsaved progress will be lost.',
        rows: [cancel, row('confirmClose', 'Close Game')] }
    case 'quit':
      return { title: 'Quit TeleOS?', text: 'Closing the game may lose unsaved progress.',
        rows: [cancel, row('confirmQuit', 'Close Game & Quit')] }
    case 'power':
      return { title: 'Power off TeleOS?', text: 'This closes the console. Your computer will stay on.' +
        (suspended ? ' Any unsaved game progress will be lost.' : ''),
      rows: [cancel, row('confirmQuit', 'Power Off TeleOS')] }
    case 'add':
      return { title: 'Add Game', rows: [row('shop', 'Discover'), row('manual', 'Add Manually')] }
    case 'manual':
      return { title: 'Add Manually', text: 'This development build runs reviewed offline bundles. To check a different selection, create a resource profile and stage it before starting TeleOS.',
        detail: 'See the offline resource guide in this checkout.', rows: [done] }
    case 'settings':
      return { title: 'Settings', rows: [
        row('music', 'Home music', settings.music ? settings.music + ' of 5' : 'Off'),
        row('chimes', 'Sound effects', onOff(settings.chimes)), row('haptics', 'Menu haptics', onOff(settings.haptics)),
        row('tvScale', 'Scale games for TV', onOff(settings.tvScale)),
        row('fullAtLaunch', 'Start full screen', onOff(settings.fullAtLaunch)),
        row('reduced', 'Reduce motion', onOff(settings.reduced)),
        row('keys', 'Keyboard & Mouse'), row('shops', 'Manage Shops'), row('updates', 'Updates'),
        row('help', 'Controls & Display'), row('about', 'TeleOS Developer Log')
      ] }
    case 'keys':
      return { title: 'Keyboard & Mouse', detail: 'Arrow keys move. Enter selects. Escape goes back.',
        rows: [row('home', 'Home', modifier + 'H'), row('controllers', 'Controllers', modifier + 'K'),
          row('shop', 'Discover', modifier + 'B'), row('library', 'All Games', 'G'),
          row('details', 'Details', 'I'), log, row('stats', 'Play Stats', modifier + 'Y'),
          row('full', menu.full ? 'Windowed' : 'Full Screen', mac ? '⌃⌘F' : 'F11'), done] }
    case 'help':
      return { title: 'Controls & Display', text: 'Use the arrows and Enter, or select with a mouse. Press ' +
        modifier + 'Return to go Home from a game. Escape stays with the game. Use a window when choosing desktop options.',
      rows: [row('controllers', 'Controllers'), row('keys', 'Keyboard & Mouse'), done] }
    case 'about':
      return { title: 'TeleOS Universal', detail: 'Development build  ·  ' + menu.target,
        text: 'Play an offline cartridge, open its developer log, or return Home and resume. TeleOS for Mac remains the recommended edition on macOS.',
        rows: [...(mac ? [row('getMac', 'Get TeleOS for Mac', '↗', menu.pad || menu.full)] : []), done] }
    case 'updates':
      return { title: 'Updates', detail: 'Offline development build',
        text: 'This checkout uses a pinned runtime and a reviewed catalog. Automatic updates are off.',
        rows: [row('about', 'About TeleOS Universal'), done] }
    case 'shops':
      return { title: 'Manage Shops', detail: 'Included with this build',
        rows: [...home.shops.map(item => row('shop', item.name, 'v' + item.version)), done] }
    case 'controllers':
      return { title: 'Controllers', detail: 'No connected controllers',
        text: 'Use a keyboard or mouse. Native controller access is unavailable in this build.',
        rows: [row('types', 'Controller Types', String(profiles.length)),
          row('lights', 'Restore player lights', onOff(settings.lights)), done] }
    case 'types':
      return { title: 'Controller Types', detail: 'Included with this build',
        rows: [...profiles.map((p, i) => row('profile-' + i, p.name, 'v' + p.version)), done] }
    case 'profile': {
      const profile = profiles[layer.index]
      return { title: profile.name, detail: profile.id + '  ·  v' + profile.version,
        text: [profile.layout === 'switch' ? 'Switch layout' : 'Standard layout', profile.device?.transport,
          profile.report ? profile.report.bytes + '-byte input report' : 'Built-in profile'].filter(Boolean).join('  ·  '),
        rows: [done] }
    }
    case 'stats': return stats(menu, layer)
    case 'gameStats': {
      const result = summary(history.entry(game))
      return { title: game.title, detail: 'Play Stats', text: duration(result.total) + ' across ' +
        result.activeDays + (result.activeDays === 1 ? ' day' : ' days') + '\nFirst played  ' +
        fullDate(result.first) + '\nLast played  ' + fullDate(result.last),
      rows: [row('peak', 'Most played', fullDate(result.peak), !result.peak), row('gameCalendar', 'Calendar'), done] }
    }
    case 'shop': return shop(menu, layer)
    case 'listing': {
      const item = home.shops[0].items[layer.id]
      const installed = item.id === game.id
      return { title: item.label, detail: [item.genre, installed ? 'In your library' : 'Offline catalog'].filter(Boolean).join('  ·  '),
        text: item.description, cover: item.cover, rows: [
          ...(installed ? [play, log] : []), row('wish', menu.wishlist.includes(item.id) ? 'Remove from Wishlist' : 'Add to Wishlist'), done] }
    }
    case 'gallery':
      return { title: 'Gallery', detail: 'No photos yet', text: 'Your console photos will appear here.', rows: [done] }
    case 'problem':
      return { title: layer.title, text: layer.text, rows: [done] }
    default: throw new Error('Unknown console panel')
  }
}

module.exports = { describe, periodNames }
