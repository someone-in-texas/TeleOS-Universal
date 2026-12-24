'use strict'

function powerLabel(power) {
  if (power?.status === 2) return 'Wired'
  const level = Number.isInteger(power?.bars) && power.bars >= 0 && power.bars <= 4 ?
    power.bars + ' of 4 bars' : power?.percent >= 0 && power.status !== 0 ? power.percent + '%' : ''
  if (power?.status === 3) return [level, 'Charging'].filter(Boolean).join(' · ')
  if (power?.status === 4) return 'Charged'
  return level
}

function playerRow(key, index, label, value, disabled = false) {
  return { key: key + '-' + index, seat: index, label: 'Player ' + (index + 1) + label, value, disabled }
}

function controllerPanel(menu, layer, row) {
  const { players, controllerMode, settings, home } = menu
  const count = players.filter(Boolean).length
  const done = row('back', 'Done')
  const player = players[layer.index]
  const title = 'Player ' + (layer.index + 1)
  switch (layer.key) {
    case 'controllers': {
      const detail = controllerMode === 'virtual' ? 'Virtual controller test' :
        controllerMode === 'devices' ? 'Wake a paired controller or connect one by USB.' :
          'Controller input is off. Use the optional SDL helper to connect a gamepad.'
      const rows = players.map((p, i) => playerRow('player', i, p ? '  ·  ' + p.name : '',
        p ? powerLabel(p.power) || 'Connected' : controllerMode ? 'Wake to join' : 'Open', !p))
      return { title: 'Controllers', detail, controls: 'Player lights require a supported driver.',
        rows: [row('order', 'Change Order', count + ' of 4', !count), ...rows,
          row('types', 'Controller Types', home.profiles.length + ' installed'),
          row('lights', 'Restore player lights', settings.lights ? 'On' : 'Off'), done] }
    }
    case 'player':
      if (!player) return { title, detail: 'Disconnected', rows: [row('back', 'Back to Controllers')] }
      return { title, detail: player.name,
        text: [powerLabel(player.power), player.rumble ? 'Dual rumble' : 'Input only',
          player.switchLayout ? 'A on the right' : 'A at the bottom'].filter(Boolean).join('  ·  '),
        rows: [row('test', 'Test Buttons & Sticks'), done] }
    case 'test':
      return { title: 'Test Buttons & Sticks', detail: title, index: layer.index,
        tester: player ? { name: player.name, switchLayout: player.switchLayout } : null, rows: [done] }
    case 'order': {
      const moving = Number.isInteger(layer.source)
      const rows = players.flatMap((p, i) => {
        if (!moving && !p) return []
        const verb = !moving ? 'Move' : layer.source === i ? 'Keep' : p ? 'Swap' : 'Move here'
        return [playerRow('seat', i, '  ·  ' + (p?.name || 'Open seat'), verb)]
      })
      return { title: 'Change Order',
        detail: moving ? 'Choose a seat for Player ' + (layer.source + 1) : layer.feedback || 'Choose a controller to move.',
        controls: 'Press X on a controller to make it Player 1.',
        rows: [...rows, moving ? row('back', 'Cancel') : done] }
    }
  }
}

module.exports = { controllerPanel, powerLabel }
