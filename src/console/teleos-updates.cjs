'use strict'
const { origin } = require('../updates/announcement.cjs')

const address = 'teleos.games/update-help'
const panels = new Set(['teleosUpdates', 'teleosOffer', 'teleosNews', 'teleosHelp', 'teleosConsent'])
const lastCheck = time => time === null ? 'No successful check yet.' :
  'Last successful check · ' + new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const link = (menu, row, key, label) => ({ ...row(key, label, '', menu.desktopBlocked), desktopOnly: true,
  detail: menu.desktopBlocked ? 'Use a keyboard or mouse in a window.' : 'Opens your browser.' })

function consoleSwitch(menu, row) {
  const { automatic, writable, ready } = menu.notices.state
  return { ...row('noticeAutomatic', 'TeleOS checks', automatic ? 'On' : 'Off',
    !writable || (!automatic && !ready)), detail: ready ?
    'Check GitHub daily on Home. Nothing installs automatically.' : 'See System → TeleOS updates for this copy.' }
}

function noticePanel(menu, layer, row) {
  const { version, build, succeeded, offer, message, ready, busy, writable } = menu.notices.state
  const installed = 'You’re running ' + version + '  ·  Build ' + build
  const available = offer && 'TeleOS ' + offer.version +
    (version === offer.version ? ' (build ' + offer.build + ')' : '') + ' is available'
  const done = row('back', 'Done')
  const help = row('noticeHelp', 'How to update')
  if (layer.key === 'teleosConsent') {
    return { title: 'Check automatically?', detail: 'TeleOS checks now if due. It waits 24 hours after a successful check and retries sooner if one fails.',
      text: 'TeleOS checks public releases on GitHub at launch or on Home. GitHub sees your IP address and request time. ' +
        'No login, device ID or game list is sent. Nothing installs.',
      rows: [row('back', 'Cancel'), row('noticeEnable', 'Enable automatic checks', '', !ready || !writable)] }
  }
  if (layer.key === 'teleosHelp') {
    return { title: 'How to update', detail: installed, address,
      text: 'Open this address on your phone or computer. Save and close your game. Back up all saves and export your Gallery separately. Then quit TeleOS and keep this copy with its library.',
      rows: [done, link(menu, row, 'noticeGuide', 'Open update guide')] }
  }
  if (layer.key === 'teleosNews') {
    if (!offer || layer.commit !== offer.commit) return { title: 'What’s new', text: 'Check again for the latest notice.', rows: [done] }
    return { title: 'What’s new in TeleOS ' + offer.version, detail: 'Build ' + offer.build,
      text: offer.summary, rows: [done, link(menu, row, 'noticeSource', 'Release notes on GitHub')] }
  }
  const choices = offer ? [row('noticeNews', 'What’s new'), help, row('noticeLater-' + offer.build, 'Later')] : [help]
  if (layer.key === 'teleosOffer' && offer) {
    return { title: available, detail: installed, address,
      text: [message, lastCheck(succeeded)].filter(Boolean).join('\n'), rows: choices }
  }
  return { title: 'TeleOS updates',
    detail: [available, installed, message, lastCheck(succeeded)].filter(Boolean).join('\n'),
    address, rows: [
      ...choices,
      { ...row('noticeCheck', busy ? 'Checking…' : 'Check now', '', !ready), busy,
        detail: ready ? 'Check the latest public Universal release on GitHub.' : 'Use the update guide for this copy.' },
      consoleSwitch(menu, row)
    ] }
}

function noticeAction(menu, key) {
  const { notices, layer } = menu
  const { offer, automatic } = notices.state
  if (layer.key === 'teleosConsent' && key === 'noticeEnable') {
    menu.back()
    notices.automatic(true)
  } else if (layer.key === 'teleosHelp' && key === 'noticeGuide' && !menu.desktopBlocked) {
    return 'noticeGuide'
  } else if (layer.key === 'teleosNews' && key === 'noticeSource' && !menu.desktopBlocked &&
      offer && offer.commit === layer.commit) {
    return 'noticeSource'
  } else if (layer.key === 'updates' || layer.key === 'teleosUpdates' || layer.key === 'teleosOffer') {
    if (key === 'noticeHelp') menu.show('teleosHelp')
    if (key === 'noticeCheck') notices.checkNow()
    if (key === 'noticeAutomatic') {
      if (automatic) notices.automatic(false)
      else menu.show('teleosConsent')
    }
    if (key === 'noticeNews' && offer) menu.show('teleosNews', { commit: offer.commit })
    if (offer && key === 'noticeLater-' + offer.build) {
      menu.back()
      notices.dismiss(offer.build)
    }
  }
}

// No arbitrary URL, command or update payload crosses the renderer boundary.
function noticeURL(menu, effect) {
  if (menu.desktopBlocked || menu.phase !== 'home') return
  if (effect === 'noticeGuide' && menu.layer?.key === 'teleosHelp') return 'https://' + address
  const offer = menu.notices?.state.offer
  if (effect === 'noticeSource' && menu.layer?.key === 'teleosNews' &&
      offer && offer.commit === menu.layer.commit) return origin.source + '/releases/tag/' + encodeURIComponent(offer.tag)
}

// Compare only visible values at existing checkpoints. Expiry and an
// offline/online change don't produce a network completion callback.
function noticeDisplay(menu) {
  if (!menu.notices) return
  const { badge, message, offer } = menu.notices.state
  return menu.layer ? JSON.stringify([badge, message, offer?.id, offer?.updated, offer?.summary]) : badge
}

function safeVisit(host) {
  const { menu } = host
  return host.ready && host.active && !host.ending && !host.transitioning && !host.sheetOpen && !host.log &&
    !host.compatibility && menu.phase === 'home' && !menu.changing && !menu.recording &&
    (!menu.layer || ['settings', 'updates', 'teleosUpdates', 'teleosOffer', 'teleosNews'].includes(menu.layer.key))
}

// Keep the initiating connection in the main process. A new pad in the
// same seat cannot act on an open notice or a pending opt-in.
function noticeInput(host, player) {
  const { menu } = host
  const first = menu.layers.find(layer => panels.has(layer.key))
  if (!first) return true
  const owner = first.owner
  if (owner && host.controllers.hub.players[owner.index]?.token !== owner.token) {
    while (menu.layers.includes(first)) menu.back()
    return false
  }
  if (player && !owner) first.owner = player
  return !owner || !player || (owner.token === player.token && owner.index === player.index)
}

module.exports = { panels, consoleSwitch, noticePanel, noticeAction, noticeURL, safeVisit, noticeInput, noticeDisplay }
