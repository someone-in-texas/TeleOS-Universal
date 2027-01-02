'use strict'
const { buildLabel, helpTitle, copyright, websiteRow } = require('./guide.cjs')

// Stable IDs keep navigation independent of labels, localization and the
// number of visible pages. No category or cursor is written to the profile.
const sections = [
  ['sound', 'Sound', 'volume'],
  ['display', 'Display', 'television'],
  ['controllers', 'Controllers', 'pad'],
  ['keyboard', 'Keyboard & Mouse', 'keys'],
  ['accessibility', 'Accessibility', 'accessibility'],
  ['saveData', 'Save Data', 'saveDisk'],
  ['shops', 'Shops', 'compass'],
  ['updates', 'Updates', 'update'],
  ['system', 'System', 'desktopWindow'],
  ['help', 'Help & About', 'question']
].filter(([, label]) => label).map(([id, label, icon]) => ({ id, key: 'category-' + id, label, icon }))

function settingsPanel(menu, row) {
  const { settings, settingsNav, pad, full, changing, mac, target, software } = menu
  const { id, label } = settingsNav.category
  const badge = software?.badge || ''
  const page = { title: 'Settings', category: id, heading: label, categories: sections, badge, pad,
    consoleBadge: menu.notices?.state.badge ? 'New' : '' }
  const toggle = (key, label, detail) => ({ ...row(key, label, settings[key] ? 'On' : 'Off'), detail })
  const link = (key, label, detail, value) => ({ ...row(key, label, value), detail })
  const shortcut = name => menu.shortcuts.values[name] ? menu.shortcuts.hint(name) : ''
  switch (id) {
    case 'sound':
      page.rows = [
        row('music', 'Home music', settings.music ? settings.music + ' / 5' : 'Off'),
        toggle('chimes', 'Menu sounds', 'Play cues when you move, select or go back.')
      ]
      page.level = settings.music
      break
    case 'display':
      page.rows = [
        toggle('tvScale', 'TV scaling', 'Enlarge menus in compatible games on big displays.'),
        toggle('fullAtLaunch', 'Start in full screen', 'Applies the next time you start TeleOS.'),
        { ...row('full', full ? 'Switch to windowed mode' : 'Switch to full screen', shortcut('fullScreen'),
          pad || changing), detail: 'Use a keyboard or mouse to change the current window.' }
      ]
      break
    case 'controllers': {
      const { desktopBlocked, wireless } = menu
      const windowHint = 'Use a keyboard or mouse in a window.'
      const pairing = !wireless?.settings ? 'Pair in your computer’s Bluetooth settings.' :
        desktopBlocked ? windowHint : wireless.message || 'Pair a controller on your computer.'
      page.rows = [
        link('controllers', 'Manage controllers', 'Set player order, test buttons and connect.', shortcut('controllers')),
        toggle('haptics', 'Menu haptics', 'Feel a light pulse on supported controllers.'),
        toggle('lights', 'Restore lights on connect', 'Show player numbers when supported.'),
        link('types', 'Controller Types', 'View installed controller profiles.', menu.home.profiles.length + ' installed'),
        { ...row('importProfile', 'Import Controller…', '', desktopBlocked), desktopOnly: true,
          detail: desktopBlocked ? windowHint : 'Add a mapping from your computer or GitHub.' },
        { ...row('bluetooth', 'Bluetooth Settings', '', desktopBlocked || !wireless?.settings || wireless.busy),
          desktopOnly: true, detail: pairing }
      ]
      break
    }
    case 'keyboard':
      page.rows = [link('keys', 'Edit shortcuts', 'Change, clear or restore keyboard shortcuts.')]
      page.note = 'Right-click a cover for game details. Move the pointer to the top of a game to reach Home.'
      break
    case 'accessibility':
      page.rows = [toggle('reduced', 'Reduce motion', 'Keep highlights steady and turn off decorative movement.')]
      page.note = 'TeleOS also follows the reduced motion setting on your computer.'
      break
    case 'saveData':
      page.rows = [
        link('saves-all', 'All Saves', 'Browse by game, last played or size.'),
        link('saves-import', 'Import Saves', 'Compare a file or backup before making changes.'),
        link('saves-export', 'Export Selected', 'Choose the files or scorebooks to share.'),
        link('saves-backup', 'Back Up All Saves', 'Check included files and exclusions.'),
        link('saves-history', 'Save History', 'Review, pin or restore past versions.'),
        link('saves-storage', 'Storage Management', 'Installed games, saves, history and free space.'),
        link('saves-gallery', 'Gallery', 'Check space, export or import screenshots.'),
        link('saves-removed', 'Saves for Uninstalled Games', 'Keep progress when a game leaves your library.')
      ]
      page.note = 'Use a mouse or keyboard in windowed mode to transfer or change data.'
      break
    case 'shops':
      page.rows = [link('shops', 'Manage Shops', 'Review subscriptions and choose which shops you trust.')]
      page.note = 'Use a keyboard or mouse in a window to add a shop or change permissions.'
      break
    case 'updates':
      page.rows = [link('updates', 'Review updates', 'Manage automatic checks and review available versions.', badge)]
      page.note = menu.suspended ? 'Close your suspended game before installing updates.' :
        'Use a keyboard or mouse in a window to check sources and install updates.'
      break
    case 'system': {
      const os = mac ? 'macOS' : target.startsWith('windows-') ? 'Windows' : 'Linux'
      page.info = [['Platform', os + '  ·  ' + (target.endsWith('arm64') ? 'ARM64' : 'x64')],
        ['Game runtime', 'Chromium'], ['Display mode', full ? 'Full screen' : 'Windowed']]
      page.rows = [link('about', 'About TeleOS Universal', buildLabel(menu))]
      if (menu.notices) {
        const { available, version, build } = menu.notices.state
        page.rows.push(link('teleosUpdates', 'TeleOS updates', 'Version ' + version + '  ·  Build ' + build,
          available ? available + ' available' : ''))
      }
      break
    }
    case 'help':
      page.rows = [link('help', helpTitle(mac), 'Learn the controls and how to mirror your display.'),
        link('consoleLog', 'TeleOS Developer Log', buildLabel(menu)),
        link('about', 'About TeleOS Universal', 'See version details or run Compatibility Check.'), websiteRow(menu, row)]
      page.note = 'TeleOS Universal  ·  ' + copyright()
      break
  }
  return page
}

function nearestEnabled(rows, from) {
  from = Math.min(from, rows.length - 1)
  for (let distance = 0; distance < rows.length; distance++) {
    for (const index of [from - distance, from + distance]) {
      if (rows[index] && !rows[index].disabled) return rows[index]
    }
  }
}

class SettingsNavigation {
  category = sections[0]
  #last = new Map()

  get key() { return this.category.key }
  onRail(layer) { return layer?.key === 'settings' && layer.focus === this.key }

  choose(menu, category, enter) {
    if (!category) return
    this.category = category
    menu.layer.focus = category.key
    if (enter) {
      const rows = menu.rows
      const from = Math.max(0, rows.findIndex(row => row.key === this.#last.get(category.id)))
      const selected = nearestEnabled(rows, from)
      if (selected) this.focus(menu, selected.key)
    }
  }

  focus(menu, key) {
    const category = sections.find(section => section.key === key)
    if (category) this.choose(menu, category, false)
    else {
      if (!menu.items.some(item => item.key === key)) return false
      menu.layer.focus = key
      this.#last.set(this.category.id, key)
    }
    return true
  }

  move(menu, command) {
    const { layer } = menu
    const rail = this.onRail(layer)
    const step = ['up', 'previous'].includes(command) ? -1 : 1
    if (['previous', 'next'].includes(command) || (rail && ['up', 'down'].includes(command))) {
      this.choose(menu, sections[sections.indexOf(this.category) + step], !rail)
    } else if (rail) {
      if (command === 'right' || command === 'select') this.choose(menu, this.category, true)
    } else if (command === 'left' && layer.focus !== 'music') {
      layer.focus = this.key
    } else if (command === 'up' || command === 'down') {
      const items = menu.items
      const item = items[items.findIndex(item => item.key === layer.focus) + step]
      if (item) this.focus(menu, item.key)
    } else return false
    return true
  }
}

module.exports = { SettingsNavigation, settingsPanel, nearestEnabled }
