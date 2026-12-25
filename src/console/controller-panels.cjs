'use strict'
const { lowPad } = require('../host/power.cjs')

function powerLabel(power) {
  if (power?.status === 2) return 'Wired'
  if (!power?.status) return ''
  const level = Number.isInteger(power.bars) && power.bars >= 0 && power.bars <= 4 ?
    power.bars + '/4' : power.percent >= 0 ? power.percent + '%' : ''
  const status = power.status === 3 ? 'Charging' : power.status === 4 ? 'Full' : ''
  return [level, status].filter(Boolean).join(' · ')
}

function battery(power) {
  const label = powerLabel(power)
  if (!label || label === 'Wired') return
  const percent = Number.isInteger(power.percent) && power.percent >= 0 && power.percent <= 100
  const fill = Number.isInteger(power.bars) ? power.bars :
    percent ? Math.floor((power.percent + 12) / 25) : null
  const critical = lowPad(power)
  return { label: critical ? label + ' · Critical' : label, fill, critical, charging: power.status === 3 }
}

function playerRow(key, index, pad, value, disabled = false) {
  return { key: key + '-' + index, seat: index, label: 'Player ' + (index + 1), value, disabled,
    ...(pad ? { detail: pad.name, rumble: pad.rumble, battery: battery(pad.power), lights: true } : {}) }
}

function controllerPanel(menu, layer, row) {
  const { players, controllerMode, settings, home, wireless, desktopBlocked } = menu
  const count = players.filter(Boolean).length
  const done = row('back', 'Done')
  const player = players[layer.index]
  const title = 'Player ' + (layer.index + 1)
  const paired = wireless ? [row('paired', 'Paired Controllers', '', desktopBlocked)] : []
  const bluetooth = wireless?.settings ? [row('bluetooth', 'Bluetooth Settings', '',
    desktopBlocked || wireless.busy && !wireless.scanning)] : []
  switch (layer.key) {
    case 'controllers': {
      const detail = controllerMode === 'virtual' ? 'Virtual controller test' :
        controllerMode === 'devices' ? 'Wake a paired controller or connect by USB. Select a player for options.' :
          'Controller input is off. Use the optional SDL helper to connect a gamepad.'
      const join = controllerMode && !desktopBlocked && wireless?.searchable && !wireless.busy
      const rows = players.map((p, i) => playerRow('player', i, p,
        p ? p.status || (p.power?.status === 2 ? 'Wired' : 'Connected') :
          join ? 'Join' : controllerMode ? 'Wake to join' : 'Open', !p && !join))
      const search = wireless?.searchable ? [row('search', wireless.scanning ? 'Stop searching' : 'Find Controllers',
        '', desktopBlocked || !controllerMode || wireless.busy && !wireless.scanning)] : []
      return { title: 'Controllers', detail: wireless?.message || detail,
        rows: [row('order', 'Change Order', '', !controllerMode && !count), ...rows,
          ...search, ...paired,
          row('types', 'Controller Types', home.profiles.length + ' installed'),
          { ...row('importProfile', 'Import Controller…', '', desktopBlocked), desktopOnly: true },
          row('lights', 'Restore lights on connect', settings.lights ? 'On' : 'Off'), ...bluetooth] }
    }
    case 'paired': {
      const prompt = desktopBlocked ? 'Use a mouse or keyboard in a window to manage connections.' :
        wireless.available ? 'Refresh to see paired Classic Bluetooth controllers.' :
          'Use Bluetooth Settings to manage controllers. The optional Bluetooth helper is off.'
      const rows = [...(desktopBlocked ? [] : wireless.rows()),
        row('refreshPairs', 'Refresh', '', desktopBlocked || wireless.busy || !wireless.available), ...bluetooth]
      if (rows.every(item => item.disabled)) rows.push(done)
      return { title: 'Paired Controllers', detail: wireless.message || prompt, rows }
    }
    case 'player':
      if (!player) return { title, detail: 'Controller disconnected. Press a button to wake it and restore this player’s connection.',
        rows: [row('back', 'Back to Controllers')] }
      return { title, detail: wireless?.message, player: {
        seat: layer.index, name: player.name, rumble: player.rumble, battery: battery(player.power),
        layout: player.switchLayout ? 'Switch layout' : 'Standard layout',
        hint: player.switchLayout ? 'A on the right' : 'A at the bottom' },
        rows: [row('test', 'Test Buttons & Sticks'),
          ...(player.light ? [{ ...row(player.light, 'Set Player ' + (layer.index + 1) + ' light', '', player.sleeping),
            detail: player.status }] : []),
          ...(player.sleep ? [{ ...row(player.sleep, 'Disconnect Controller', '', player.sleeping),
            detail: 'Put this pad to sleep. Press a button to wake it.' }] :
            [...paired.map(item => ({ ...item, detail: 'Connect or disconnect a Bluetooth gamepad.' })), ...bluetooth])] }
    case 'test':
      return { title: 'Test Buttons & Sticks', detail: title, index: layer.index,
        tester: player ? { name: player.name, switchLayout: player.switchLayout } : null, rows: [done] }
    case 'order': {
      const moving = Number.isInteger(layer.source)
      const rows = players.flatMap((p, i) => {
        if (!moving && !p) return []
        const verb = !moving ? 'Move' : layer.source === i ? 'Keep' : p ? 'Swap' : 'Move here'
        return [{ ...row('seat-' + i, 'Player ' + (i + 1), verb), seat: i, lights: !!p,
          detail: p ? p.name : 'Open seat' }]
      })
      const detail = moving ? 'Choose a new number for Player ' + (layer.source + 1) +
        '. If another controller has that number, the two will swap.' :
        !count ? 'Press a button to wake a paired controller.' :
          (layer.feedback || 'Select a controller to move it.') + ' Press X on any controller to make it Player 1.'
      return { title: 'Change Order', detail,
        rows: [...rows, moving ? row('back', 'Cancel') : done] }
    }
  }
}

module.exports = { controllerPanel, powerLabel, battery }
