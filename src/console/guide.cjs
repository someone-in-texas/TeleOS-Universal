'use strict'
const { version } = require('../../package.json')

// History of the Mac edition at the pinned PanelScreen.swift. This list
// describes those releases only. A Universal payload identifies itself
// separately by the digest checked when its catalog was opened.
const releases = Object.freeze([
  ['2.1.0', 20, 'Trusted shop installs and updates by controller, plus menu haptics.'],
  ['2.0.0', 19, 'Wishlist, shop music and approvals for controller installs.'],
  ['1.11.0', 18, 'Free previews and play from the TeleOS Game Gallery.'],
  ['1.10.0', 17, 'Shop browsing during suspension and windowed game review.'],
  ['1.9.1', 16, 'Smoother course motion and leaning racers in Comet Run.'],
  ['1.9.0', 15, 'Offline checks for shop catalogs, games and controller listings.'],
  ['1.8.0', 14, 'Seven new landscapes in Comet Run 4 for existing pilots.'],
  ['1.7.0', 13, 'Version-based reminders for game and controller updates.'],
  ['1.6.0', 12, 'Mac power on Home and customizable keyboard shortcuts.'],
  ['1.5.0', 11, 'GitHub imports and update review in Settings.'],
  ['1.4.0', 10, 'Player 1 priority, capture sounds and night races in Comet Run.'],
  ['1.3.0', 9, 'Screenshots, effects, library sorting and controller profiles.'],
  ['1.2.1', 8, 'Player light order fixes and an A button shortcut to All Games.'],
  ['1.2.0', 7, 'Switch Pro lights, sleep, game rumble and battery warnings.'],
  ['1.1.1', 6, 'Gold highlights for unplayed games at the start of the shelf.'],
  ['1.1.0', 5, 'Update dots on Home and a solo campaign in Comet Run.'],
  ['1.0.3', 4, 'Release history in Settings and dimmed unavailable game logs.'],
  ['1.0.2', 3, 'Controller sleep on Power for supported models.'],
  ['1.0.1', 2, 'Player reordering while a game is suspended.'],
  ['1.0.0', 1, 'Local games, resume from Home and daily play history.']
].map(Object.freeze))

function buildLabel(menu) {
  return 'Version ' + version + '  ·  Build ' + (menu.home.buildID || 'Development')
}

function guide(menu) {
  const { mac, shortcuts } = menu
  const home = shortcuts.values.home && shortcuts.hint('home')
  const full = shortcuts.values.fullScreen && shortcuts.hint('fullScreen')
  return [
    ['Move', 'Use arrows or the left stick. Enter or A selects. Escape or B goes back. I or X shows details.'],
    ['All Games', 'On Home, press G or move down twice. Right-click a cover for details. ' +
      'L opens the selected game’s log. F6 moves to its controls.'],
    ['Suspend or resume', [home, mac ? '⌘Return' : 'Ctrl+Enter', 'Home'].filter(Boolean).join(' or ') +
      '. On a controller without Home, press Menu and View together. Escape stays with the game.'],
    ['Screenshots', 'Use Capture or ' + (mac ? '⇧⌘S' : 'Ctrl+Shift+S') +
      '. Press V on Home for Gallery. Capture is off in Discover and during reviews.'],
    ['Display', 'Choose Full Screen on Home' + (full ? ' or press ' + full : '') +
      '. Use a window for manual imports. ' + (mac ? 'For AirPlay, use Screen Mirroring in Control Center.' :
        'Use system display settings to mirror your screen.')],
    ['Discover', 'Press I or X to save a listing. Use the shoulder buttons for previews. Press M or Y to mute a shop.']
  ]
}

function helpTitle(mac) { return mac ? 'Controls & AirPlay' : 'Controls & Display' }

function copyright() { return '© ' + new Date().getFullYear() }

function websiteRow(menu, row) {
  return { ...row('website', 'www.teleos.games', '', menu.desktopBlocked), desktopOnly: true,
    detail: menu.desktopBlocked ? 'Use a keyboard or mouse in a window.' : 'Open the TeleOS website in your browser.' }
}

module.exports = { releases, buildLabel, guide, helpTitle, copyright, websiteRow }
