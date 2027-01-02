'use strict'
const { actions, label } = require('./shortcuts.cjs')
const { duration, spokenDuration, summary, orders, calendar, dateKey, validDay, civilDay } = require('./history.cjs')
const { controllerPanel } = require('./controller-panels.cjs')
const { supportsUSB } = require('../input/usb.cjs')
const { shopPanel } = require('./shop-panels.cjs')
const { noticePanel, panels: noticePanels } = require('./teleos-updates.cjs')
const { updatePanel } = require('./update-panels.cjs')
const { releases, buildLabel, guide, helpTitle, copyright, websiteRow } = require('./guide.cjs')
const row = (key, label, value = '', disabled = false) => ({ key, label, value, disabled })
const { settingsPanel } = require('./settings.cjs')
const periodNames = ['Day', 'Month', 'All time']
const format = fields => new Intl.DateTimeFormat(undefined, { calendar: 'gregory', timeZone: 'UTC', ...fields })
const medium = format({ dateStyle: 'medium' })
const fullDate = key => key ? medium.format(civilDay(key)) : '—'
// A formatter remembers the time zone in which it was created. Resolve
// the current zone for a timestamp, never for a recorded calendar day.
const lastPlayed = time => new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium', timeStyle: 'short', calendar: 'gregory'
}).format(time)
const dayLabel = format({ dateStyle: 'full' })
const weekday = format({ weekday: 'short' })
const monthLabel = format({ month: 'long', year: 'numeric' })
const selectedDay = format({ month: 'short', weekday: 'long', day: 'numeric' })
const locale = new Intl.Locale(medium.resolvedOptions().locale)
const week = (locale.getWeekInfo?.().firstDay ?? locale.weekInfo?.firstDay ?? 7) % 7

function statControls(layer) {
  return [row('period', periodNames[layer.period]), row('filter', 'Filter'), row('today', 'Today')]
}

function inputStatus(menu, profile) {
  if (menu.switchInputs?.has(profile.id)) {
    return menu.controllerMode === 'virtual' ? 'Virtual Bluetooth input selected.' : 'Bluetooth input selected for this session.'
  }
  if (menu.usbProfile?.id === profile.id) {
    if (menu.usbProfile.digest !== profile.manifest) return 'This mapping changed. Review it before restarting USB input.'
    return menu.controllerMode === 'virtual' ? 'Virtual USB test selected.' : 'Selected for USB input this session.'
  }
  if (!profile.report) return
  if (!supportsUSB(profile)) return 'Direct input is unavailable for this mapping. Matching OS aliases may still work.'
  return 'USB input is off for this mapping. To opt in at launch, see USB input in the controller guide.'
}

function stats(menu, layer) {
  const { cursor, period, filter } = layer
  const days = menu.history.timeline(filter)
  const dates = calendar(cursor, week)
  const peak = Math.max(60000, ...dates.map(key => days[key] || 0))
  const today = dateKey(new Date())
  const data = dates.map(key => {
    const date = civilDay(key)
    const time = duration(days[key], true)
    return {
      key, day: date.getUTCDate(), active: !!days[key], time, disabled: !validDay(key),
      label: dayLabel.format(date) + ', ' + spokenDuration(days[key], true),
      strength: Math.sqrt((days[key] || 0) / peak),
      inMonth: key.slice(0, 7) === cursor.slice(0, 7), today: key === today
    }
  })
  const prefix = [cursor, cursor.slice(0, 7), ''][period]
  const totals = summary({ days }, prefix)
  const games = menu.games
  const totalsFocused = !!(menu.pad && layer.totals)
  const ranking = menu.history.ranking(games, prefix, filter).map(({ id, index, title, total, cover }) =>
    ({ index, title, cover, time: duration(total), spoken: spokenDuration(total), share: total / totals.total,
      focused: totalsFocused && layer.rank === id }))
  const current = civilDay(cursor)
  const month = monthLabel.format(current)
  const selected = [selectedDay.format(current), month, 'Since your first game'][period]
  return {
    title: 'Play Stats', detail: filter ? games.find(game => game.id === filter)?.title ||
      menu.history.records[filter]?.title || filter : 'All Games',
    calendar: { data, cursor, period: periodNames[period], periods: periodNames, total: duration(totals.total),
      spoken: spokenDuration(totals.total), activeDays: totals.activeDays, selected, month, ranking,
      filtered: !!filter, pad: menu.pad, totalsFocused,
      cover: filter ? games.find(game => game.id === filter)?.cover : undefined,
      returnTo: menu.layers.length > 1 ? 'Back' : 'Home',
      empty: Object.values(menu.history.records).some(record => Object.keys(record.days).length)
        ? 'No play time recorded for this period.' : 'Play a game to start your calendar.',
      weekdays: dates.slice(0, 7).map(key => weekday.format(civilDay(key))) },
    rows: statControls(layer)
  }
}

function players(game) {
  const n = game.minPlayers === game.maxPlayers ? game.maxPlayers : game.minPlayers + '–' + game.maxPlayers
  return n ? n + (n === 1 ? ' player' : ' players') : ''
}

function gameHeading(history, game) {
  const record = history.entry(game)
  const time = record.lastPlayed
  const exact = Number.isFinite(time) && Number.isFinite(new Date(time).getTime())
  const day = exact ? null : summary(record).last
  return {
    cover: game.cover, unread: !!history.status(game).unread,
    byline: [game.genre, players(game), game.developer].filter(Boolean).join('  ·  '),
    release: [game.version && 'v' + game.version, game.updated && 'Updated ' + game.updated].filter(Boolean).join('  ·  '),
    last: exact ? lastPlayed(time) : day && fullDate(day)
  }
}

function libraryValue(menu, game) {
  const record = menu.history.entry(game)
  const stats = summary(record)
  switch (orders[menu.order]) {
    case 'First played': return stats.first ? fullDate(stats.first) : 'No record'
    case 'Last played': return record.lastPlayed != null ? fullDate(dateKey(new Date(record.lastPlayed))) :
      stats.last ? fullDate(stats.last) : 'Never played'
    case 'Play time': return duration(stats.total)
    case 'Days played': return stats.activeDays + (stats.activeDays === 1 ? ' day' : ' days')
    case 'Last updated': return game.updated || 'Undated'
    default: return players(game)
  }
}

function describe(menu, layer) {
  const { home, suspended, history, mac } = menu
  const { profiles } = home
  const selected = menu.contextGame
  const game = selected || home.game
  const paused = !!game && game.id === menu.suspendedID
  const log = row('log', 'Developer Log', game?.hasLog ? '' : 'No log', !game?.hasLog)
  const cancel = row('back', 'Cancel')
  const done = row('back', 'Done')
  const choose = row('chooseGame', 'Choose Local…', '', menu.desktopBlocked)
  const pending = home.pendingGames?.length
  const found = pending ? [row('reviewGames', 'Review New Games…', String(pending), menu.desktopBlocked)] : []
  const github = key => {
    const reason = menu.repositories?.reason ?? 'Needs channel helper'
    return row(key, 'From GitHub…', reason, !!reason || menu.desktopBlocked)
  }
  const forget = { ...row('forgetGame', 'Remove from Library…', '', menu.desktopBlocked),
    detail: 'Keep game files and saves.' }
  const confirm = paused ? [row('close', 'Close Game…')] : []
  if (noticePanels.has(layer.key)) return noticePanel(menu, layer, row)
  switch (layer.key) {
    case 'welcome':
      return { title: 'Playing on a Mac?', detail: 'TeleOS for Mac is the official, recommended Mac edition.',
        text: 'You can also test Universal here. It keeps a separate library and leaves your Mac games and saves alone.',
        rows: [row('getMac', 'Get TeleOS for Mac', '↗', menu.desktopBlocked), row('continue', 'Continue with Universal')] }
    case 'details':
      return { title: game.title, heading: gameHeading(history, game), text: game.description, controls: game.controls,
        rows: [row('play', paused ? 'Resume Game' : 'Play Game'), ...confirm, ...(game.hasLog ? [log] : []),
          row('gameStats', 'Play Stats'), row('saves-game', 'Save Data'),
          ...(!history.status(game).unread ? [row('mark', 'Mark as Unread')] : []),
          row('revealGame', mac ? 'Show in Finder' : 'Show in Folder', '', menu.desktopBlocked),
          ...((game.external || home.starter && game.id === home.starterID) && !paused ? [forget] : [])] }
    case 'library': {
      const titles = menu.libraryRows
      return { title: 'All Games', detail: titles.length + (titles.length === 1 ? ' game' : ' games'),
        order: orders[menu.order], issue: home.gameIssues?.[0], rows: [
        ...titles.map(({ game, key }) => ({ ...row(key, game.title, libraryValue(menu, game)),
          cover: game.cover, unread: !!history.status(game).unread })),
        ...found, row('add', 'Add Game'), row('refresh', 'Refresh Library')
      ] }
    }
    case 'libraryGame':
      if (!selected) return { title: 'Game', rows: [row('back', 'Back to All Games')] }
      return { title: game.title, heading: gameHeading(history, game), rows: [
        row('play', 'Play', paused ? 'Resume' : ''), { ...row('go', 'Go To'), detail: 'Select the cover on Home' },
        log, row('gameStats', 'Play Stats'), row('saves-game', 'Save Data')
      ] }
    case 'confirmClose':
      return { title: 'Close ' + (menu.pausedGame?.title || 'the game') + '?', text: 'Any unsaved progress will be lost.',
        rows: [cancel, row('confirmClose', 'Close Game')] }
    case 'confirmSwitch':
      return { title: 'Close ' + (menu.pausedGame?.title || 'the game') + ' to play ' + game.title + '?',
        text: 'Any unsaved progress will be lost.', rows: [cancel, row('confirmSwitch', 'Close & Play')] }
    case 'gameAccess':
      return { title: 'Allow Internet Access?', detail: [game.title, layer.version && 'v' + layer.version].filter(Boolean).join('  ·  '),
        text: 'This game can load code and send data, including its saves, over HTTPS and secure WebSockets. ' +
          'Access continues on Home until you close the game. Only allow a game you trust.',
        controls: layer.gameID, rows: [cancel, row(layer.offline, 'Play Offline'),
          row(layer.action, 'Allow Once & Play', menu.desktopBlocked ? 'Use a keyboard or mouse in a window' : '', menu.desktopBlocked)] }
    case 'quit':
      return { title: 'Quit TeleOS?', text: 'Closing the game may lose unsaved progress.',
        rows: [cancel, row('confirmQuit', 'Close Game & Quit')] }
    case 'power':
      return { title: layer.controller ? 'Power off TeleOS?' : 'Quit TeleOS?',
        text: [layer.controller && 'TeleOS will try to disconnect supported controllers before it quits. Your computer will stay on.',
          suspended && 'Closing the game may lose unsaved progress.'].filter(Boolean).join(' '),
        rows: [cancel, row(layer.action, layer.controller ? 'Power Off TeleOS' : 'Close Game & Quit', '', menu.changing)] }
    case 'add':
      return { title: 'Add Game', rows: [
        { ...row('shop', 'Discover'), detail: 'Browse games in your shops.' },
        { ...row('manual', 'Add Manually…', '', menu.desktopBlocked), desktopOnly: true,
          detail: menu.desktopBlocked ? 'Use a keyboard or mouse in a normal window.' :
            'Choose a local cartridge or enter a GitHub repository URL.' }
      ] }
    case 'manual':
      return { title: 'Add Manually', text: 'Choose a trusted game. Keep personal files outside its game folder.',
        rows: [choose, github('githubGame'), row('chooseGames', 'Find Games in a Folder…', '', menu.desktopBlocked), ...found,
          ...(home.missingGames || []).map((item, i) => row('missing-' + i, item.title, item.reason, menu.desktopBlocked)), done] }
    case 'foundGames':
      return { title: layer.personal ? 'New Games in MyCartridges' : 'Games in This Folder',
        text: 'Choose one game to review.' + (layer.skipped ? ' Skipped ' + layer.skipped +
          ' with duplicate IDs or unsupported files.' : ''),
        rows: [...layer.choices.map((item, i) => row('found-' + i, item.title, item.id, menu.desktopBlocked)), cancel] }
    case 'profileSource':
      return { title: 'Import Controller', text: 'Choose a trusted source. Only the mapping in Controller.xml is copied.',
        rows: [row('chooseProfile', 'Choose Local…', '', menu.desktopBlocked), github('githubProfile'), cancel] }
    case 'repository': {
      const authenticated = layer.kind !== 'shop' && menu.software?.loginEnabled
      return { title: layer.kind === 'shop' ? 'Add Shop from GitHub' :
        layer.kind === 'game' ? 'Add Game from GitHub' : 'Import Controller from GitHub',
        editor: layer.editor, invalid: !!layer.invalid,
        addressLabel: authenticated ? 'GitHub repository' : 'Public GitHub repository',
        text: layer.invalid ? 'Enter the repository URL without a branch, token, query or fragment.' :
          authenticated ? 'Enter a public or private project URL. You can review it before using your GitHub CLI login.' :
          'Use the public project URL without a branch or file path. You can review the address before contacting GitHub.',
        rows: [cancel] }
    }
    case 'missingGame':
      return { title: layer.title, detail: layer.id,
        text: 'This game changed, moved or has an ID conflict. Review the folder again or remove the reference.',
        rows: [row('reviewAgain', 'Review Again…', '', menu.desktopBlocked), ...(layer.id !== menu.suspendedID ? [forget] : []), done] }
    case 'localReview': {
      const { title, id, developer, version, minimum, files, bytes, played, replacing } = layer.review
      return { title: (replacing ? 'Update ' : 'Add ') + title + '?',
        detail: [developer, version && 'v' + version, minimum && 'Requires TeleOS ' + minimum].filter(Boolean).join('  ·  '),
        text: (layer.review.personal ? 'This game runs code from MyCartridges.' : 'This game runs code from the selected folder.') +
          ' Only continue if you trust its source.' +
          (played || replacing ? ' It can read and change existing saves for this ID.' : ''),
        controls: id + '\n' + files + ' files  ·  ' + Math.ceil(bytes / 1024).toLocaleString() + ' KiB  ·  ' +
          (layer.review.network === 'https' ? 'Asks for Internet access at launch' : 'Offline'),
        rows: [cancel, row(layer.action, replacing ? 'Use Reviewed Files' : 'Add to Library', '', menu.desktopBlocked)] }
    }
    case 'forgetGame':
      return { title: 'Remove ' + layer.review.title + '?', detail: layer.review.id,
        text: layer.review.starter ?
          'The game files move to a recovery folder. Your saves and play history stay here. Reinstall from Game Gallery.' :
          'This removes the library reference only. The game files, saves and play history stay on this computer.',
        rows: [cancel, row(layer.action, 'Remove from Library', '', menu.desktopBlocked)] }
    case 'settings': return settingsPanel(menu, row)
    case 'saves': return layer.panel
    case 'compatibility': return require('./compatibility-panels.cjs').panel(menu, layer.check, row)
    case 'keys': {
      const { shortcuts, recording } = menu
      const rows = []
      for (const [name, title] of Object.entries(actions)) {
        const auxiliary = 'bind-' + name
        rows.push(row(auxiliary, title, recording === name ? 'Cancel' : shortcuts.hint(name)),
          { ...row('clear-' + name, 'Clear', title, !shortcuts.values[name]), auxiliary },
          { ...row('reset-' + name, 'Reset', title + ' to ' + label(shortcuts.defaultFor(name), mac),
            !shortcuts.changed(name)), auxiliary })
      }
      const changed = Object.keys(shortcuts.overrides()).length > 0
      rows.push(row('restoreShortcuts', 'Restore All Defaults', changed ? '' : 'Defaults in use', !changed))
      const detail = recording
        ? 'Press a shortcut with ' + (mac ? '⌘' : 'Ctrl') + ' for ' + actions[recording] + '.'
        : 'Select a shortcut to change it. ' + (mac ? '⌘ Return' : 'Ctrl+Enter') + ' and Home still resume a game.'
      const help = recording
        ? 'Try a new combination, press Delete to clear, or Escape to cancel.'
        : 'Move the pointer to the top of a game for Home. Right-click a cover for details.'
      return { title: 'Keyboard & Mouse', detail, help, mac, error: layer.error, recording, rows }
    }
    case 'help':
      return { title: helpTitle(mac), guide: guide(menu), rows: [done] }
    case 'consoleLog':
      return { title: 'TeleOS Developer Log', detail: 'Universal development  ·  ' + buildLabel(menu),
        releases, pad: menu.pad,
        rows: releases.map(({ version }, index) => row('release-' + index, 'Version ' + version)) }
    case 'about':
      return { title: 'TeleOS Universal', detail: buildLabel(menu) + '  ·  ' + menu.target,
        text: copyright() + '  ·  Games run in Chromium with Electron.' +
          (mac ? ' TeleOS for Mac remains the recommended edition on macOS.' : ''),
        rows: [row('compatibility', 'Compatibility Check', '5 min'), row('consoleLog', 'TeleOS Developer Log'), websiteRow(menu, row),
          ...(mac ? [row('getMac', 'Get TeleOS for Mac', '↗', menu.desktopBlocked)] : []), done] }
    case 'updates':
    case 'packageChecks':
    case 'updateItem':
    case 'updateReview': return updatePanel(menu, layer, row)
    case 'repositoryReview':
    case 'packageReview': return require('./package-panels.cjs').packagePanel(menu, layer, row)
    case 'packagePad': return require('./package-consent.cjs').controllerPanel(layer, row)
    case 'shops':
    case 'catalogChecks':
    case 'catalogReview':
    case 'localShop':
    case 'shop':
    case 'listing':
    case 'browseShop':
    case 'shopCollections':
    case 'shopWishes':
    case 'shopPreview':
    case 'shopReview':
    case 'trustReview':
    case 'shopAbout': return shopPanel(menu, layer)
    case 'controllers':
    case 'paired':
    case 'player':
    case 'test':
    case 'order': return controllerPanel(menu, layer, row)
    case 'types': {
      const disabled = menu.desktopBlocked
      const issues = home.profileIssues || []
      const detail = menu.controllerMode && menu.profilesChanged ? 'Restart to use the new mappings.' :
        issues[0] || 'Choose a profile for details. Refresh after editing a mapping in MyControllers.'
      return { title: 'Controller Types', detail, rows: [
        ...(issues.length ? [row('profileIssues', 'Review Skipped Profiles', String(issues.length))] : []),
        ...profiles.map((p, i) => ({ ...row('profile-' + i, p.name, p.bundled ? 'Built in' : 'Personal'), personal: !p.bundled,
          detail: (p.report ? (p.device?.transport || '') + ' HID' :
            p.driver === 'gamecontroller' ? 'OS mapping' : 'Bluetooth') + '  ·  v' + p.version })),
        { ...row('importProfile', 'Import Controller…', '', disabled), desktopOnly: true },
        row('refreshTypes', 'Refresh Controller Types'),
        { ...row('openProfiles', 'Open MyControllers', '', disabled), desktopOnly: true }] }
    }
    case 'profileIssues':
      return { title: 'Skipped Profiles', detail: 'Check these folders in MyControllers.',
        text: home.profileIssues.slice(0, 4).join('\n'), rows: [done] }
    case 'importReview': {
      const p = layer.profile
      const controls = p.driver === 'hid' ? 'Direct input stays off unless you select an eligible USB profile at launch.' :
        'A mapping changes how TeleOS reads your controller.'
      return { title: 'Import ' + p.name + '?', detail: p.id + '  ·  v' + p.version,
        text: 'Copy Controller.xml into MyControllers. ' + controls,
        rows: [cancel, row('installProfile', 'Import Controller', '', menu.desktopBlocked)] }
    }
    case 'profile': {
      const profile = profiles[layer.index]
      const { device, report } = profile
      const hex = value => value.toString(16).toUpperCase().padStart(4, '0')
      const fields = [profile.layout === 'switch' ? 'Switch layout' : 'Standard layout']
      if (device) fields.push(device.product + '  ·  ' + device.transport + '  ·  ' +
        hex(device.vendorID) + ':' + hex(device.productID))
      if (report) {
        fields.push('Read-only HID  ·  Report ' + report.id + '  ·  ' + report.bytes + ' bytes',
          report.fields?.some(field => field.kind === 'button' && field.name === 'capture') ?
            'Capture button mapped' : 'No capture button mapped')
      } else fields.push(profile.driver === 'gamecontroller' ? 'Uses the system gamepad mapping.' :
        'Built-in profile. Direct Switch output is available only in simulation.')
      return { title: profile.name, detail: profile.id + '  ·  v' + profile.version,
        text: fields.join('\n'),
        controls: inputStatus(menu, profile),
        rows: [done] }
    }
    case 'stats': return stats(menu, layer)
    case 'gameStats': {
      const record = history.entry(game)
      const result = summary(record)
      const last = result.last ?? (record.lastPlayed == null ? null : dateKey(new Date(record.lastPlayed)))
      return { title: game.title, cover: game.cover,
        record: { total: duration(result.total), days: String(result.activeDays),
          first: fullDate(result.first), last: fullDate(last),
          peak: fullDate(result.peak) + (result.peak ? '  ·  ' + duration(result.peakTime) : '') },
        controls: result.activeDays ? undefined : 'No play time recorded yet. Time starts when the game opens.',
        rows: [row('gameCalendar', 'View Calendar', result.peak ? '' : 'No history', !result.peak), row('back', 'Back')] }
    }

    case 'gallery':
      return { title: 'Gallery', detail: 'No photos yet', text: 'Your console photos will appear here.', rows: [done] }
    case 'logError': {
      const back = row('back', 'Back')
      if (!selected?.hasLog) return { title: 'Developer Log', text: 'This log is no longer available.', rows: [back] }
      return { title: 'Developer Log', detail: selected.title,
        text: 'The log couldn’t open. Check the game files and try again.',
        rows: [row('log', 'Try Again'), row('play', paused ? 'Resume' : 'Play'), back] }
    }
    case 'problem':
      return { title: layer.title, text: layer.text, rows: [done] }
    default: throw new Error('Unknown console panel')
  }
}

module.exports = { describe, periodNames, statControls }
