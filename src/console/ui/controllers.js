'use strict'

function indicators(players) {
  const names = []
  document.querySelectorAll('.players b').forEach((lamp, i) => {
    lamp.classList.toggle('connected', !!players[i])
    if (players[i]) names.push('Player ' + (i + 1))
  })
  const summary = names.length ? names.join(', ') + ' connected' : 'No players connected'
  setAttributeIfChanged($('.players'), 'aria-label', 'Controllers. ' + summary)
}

function playerLights(index) {
  const lamps = element('span', 'seatLamps')
  lamps.setAttribute('role', 'img')
  lamps.setAttribute('aria-label', index === 0 ? 'One player light' : (index + 1) + ' player lights')
  for (let i = 0; i < 4; i++) lamps.append(element('i', i <= index ? 'on' : ''))
  return lamps
}

function chargeBadge(battery) {
  const badge = element('span', 'chargeBadge')
  badge.classList.toggle('charging', battery.charging)
  badge.classList.toggle('critical', battery.critical)
  badge.setAttribute('role', 'img')
  badge.setAttribute('aria-label', 'Battery ' + battery.label.replace(/^([0-4])\/4\b/, '$1 of 4 bars'))
  if (battery.fill === null) badge.append(icon('bolt'))
  else {
    const body = element('span', 'chargeMeter')
    for (let i = 0; i < 4; i++) body.append(element('i', i < battery.fill ? 'on' : ''))
    badge.append(body)
  }
  badge.append(document.createTextNode(battery.label))
  return badge
}

function playerDetail(text, rumble) {
  const detail = element('span', 'padDetail')
  detail.append(element('span', '', text))
  if (rumble) {
    const tag = element('span', 'rumbleTag', 'Rumble')
    tag.prepend(icon('vibration'))
    tag.setAttribute('role', 'img')
    tag.setAttribute('aria-label', 'Supports vibration')
    detail.append(tag)
  }
  return detail
}

function padTitle(row) {
  const label = element('span', 'padLabel')
  const title = element('span', 'padTitle')
  title.append(element('span', 'name', row.label))
  if (row.lights || row.key.startsWith('pair-')) title.append(playerLights(row.seat))
  if (row.battery) title.append(chargeBadge(row.battery))
  label.append(title)
  if (row.detail) label.append(playerDetail(row.detail, row.rumble))
  return label
}

function playerHeader(player) {
  const header = element('div', 'padHeader')
  header.dataset.seat = player.seat
  const info = element('div', 'padLabel')
  const layout = playerDetail(player.layout, player.rumble)
  layout.title = player.hint
  layout.firstChild.append(element('span', 'layoutHint', ', ' + player.hint))
  info.append(element('strong', '', player.name), layout)
  header.append(icon('pad'), info)
  if (player.battery) header.append(chargeBadge(player.battery))
  return header
}

function testerPanel(panel) {
  const { name, switchLayout } = panel.tester
  const page = element('div', 'sheet padLab')
  page.dataset.seat = panel.index
  page.append(titleBar(panel.title))
  function cap(label, index) {
    const node = element('span', 'cap', label)
    node.dataset.button = index
    node.setAttribute('role', 'meter')
    node.setAttribute('aria-label', label)
    node.setAttribute('aria-valuemin', 0)
    node.setAttribute('aria-valuemax', 100)
    return node
  }
  function stick(left) {
    const area = element('div', 'stick')
    const label = left ? 'Left stick' : 'Right stick'
    area.setAttribute('role', 'img')
    area.dataset.axis = left ? 0 : 2
    area.dataset.label = label
    const puck = cap(left ? 'L3' : 'R3', left ? 10 : 11)
    area.append(puck, element('span', 'coordinates'))
    return area
  }
  function diamond(labels, indexes) {
    const cluster = element('div', 'diamond')
    labels.forEach((label, i) => cluster.append(cap(label, indexes[i])))
    return cluster
  }
  const head = element('div', 'shoulders')
  const labels = switchLayout ? ['ZL', 'L', '−', '+', 'R', 'ZR'] : ['LT', 'LB', 'View', 'Menu', 'RB', 'RT']
  const shoulderButtons = [6, 4, 8, 9, 5, 7]
  shoulderButtons.forEach((n, i) => head.append(cap(labels[i], n)))
  const area = element('div', 'padBody')
  const info = element('div', 'padIdentity')
  info.append(icon('pad'), element('strong', '', panel.detail), element('p', '', name))
  info.append(playerLights(panel.index))
  const left = element('div', 'grip')
  left.append(stick(true), diamond(['↓', '→', '←', '↑'], [13, 15, 14, 12]))
  const right = element('div', 'grip')
  right.append(diamond(switchLayout ? ['B', 'A', 'Y', 'X'] : ['A', 'B', 'X', 'Y'], [0, 1, 2, 3]), stick(false))
  area.append(left, info, right)
  const foot = element('div', 'testFooter')
  const live = element('p', 'testHelp')
  live.setAttribute('role', 'status')
  live.setAttribute('aria-live', 'polite')
  foot.append(live, button('back', 'Done', 'testDone'))
  page.append(head, area, foot)
  return page
}

// Only the visible tester subscribes to motion. Keep focus and the rest of
// Home stable even when a trigger or a stick moves on every report.
function padReport({ index, buttons, axes, holding }) {
  const page = document.querySelector('.padLab')
  if (!page || Number(page.dataset.seat) !== index) return
  for (const node of page.querySelectorAll('[data-button]')) {
    const value = buttons[node.dataset.button]
    const percent = Math.round(value * 100)
    node.setAttribute('aria-valuenow', percent)
    node.setAttribute('aria-valuetext', value > .5 ? 'Pressed, ' + percent + ' percent' :
      percent ? percent + ' percent' : 'Released')
    node.classList.toggle('down', value > .5)
    if (['6', '7'].includes(node.dataset.button)) node.style.setProperty('--level', percent + '%')
  }
  for (const node of page.querySelectorAll('[data-axis]')) {
    const i = Number(node.dataset.axis)
    const x = axes[i], y = axes[i + 1]
    const coords = x.toFixed(2) + ', ' + y.toFixed(2)
    node.querySelector('.cap').style.transform = 'translate(' + x * 63 + '%, ' + y * 63 + '%)'
    node.querySelector('.coordinates').textContent = coords
    node.setAttribute('aria-label', node.dataset.label + ' ' + coords +
      (buttons[i ? 11 : 10] > .5 ? ', pressed' : ', released'))
  }
  const help = page.querySelector('.testHelp')
  const text = holding ? 'Keep holding B to finish…' : 'Move the sticks and try each button. Hold B to finish.'
  if (help.textContent !== text) help.textContent = text
}
