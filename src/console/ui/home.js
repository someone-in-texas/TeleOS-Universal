'use strict'

const $ = selector => document.querySelector(selector)
const home = $('#home')
const layer = $('#layer')
const showPanel = panelRenderer(layer)
const playSound = menuAudio()
const press = key => window.consoleMenu.press(key)
let state

for (const [id, name, glyph, tint] of [
  ['controllers', 'Controllers', 'pad', '#61ecff'], ['gallery', 'Gallery', 'photos', '#b8a1ff'],
  ['stats', 'Play Stats', 'bars', '#64ebd0'], ['shop', 'Discover', 'compass', '#ffd16d'],
  ['settings', 'Settings', 'gear', '#c9d7ff'], ['full', 'Full Screen', 'expand', '#79bcff']
]) {
  const tool = button(id, '')
  const disk = element('span')
  disk.append(icon(glyph))
  disk.style.setProperty('--tint', tint)
  tool.append(disk, document.createTextNode(name))
  $('.tools').append(tool)
}

// Mirror the distribution over the top 72% of the reference wallpaper.
// Let the compositor animate opacity, without a JavaScript display timer.
for (let i = 0; i < 54; i++) {
  const star = element('i')
  star.style.left = (347 * i + 7) % 1013 / 1013 * 100 + '%'
  star.style.bottom = 28 + (573 * i * i + 31) % 1087 / 1087 * 72 + '%'
  star.style.width = (1 + i * 7 % 3) / 16 + 'vw'
  star.style.setProperty('--duration', 1.9 + .47 * (i % 11) + 's')
  star.style.setProperty('--phase', -(i % 17) + 's')
  star.style.setProperty('--peak', .5 + .08 * (i % 6))
  $('#stars').append(star)
}

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
function tick() {
  const now = new Date()
  $('#clock').textContent = clock.format(now)
  setTimeout(tick, 60000 - Date.now() % 60000 + 10)
}
tick()

function markSelection(container, key) {
  let selected
  for (const node of container.querySelectorAll('[data-id]')) {
    const current = node.dataset.id === key
    node.classList.toggle('current', current)
    node.tabIndex = current ? 0 : -1
    if (current) {
      node.setAttribute('aria-current', 'true')
      selected = node
    } else node.removeAttribute('aria-current')
  }
  return selected
}

function showArt(node, file) {
  node.hidden = !file
  if (!file && node.hasAttribute('src')) node.removeAttribute('src')
  if (file && node.getAttribute('src') !== file) node.src = file
}

function playerCount({ minPlayers, maxPlayers }) {
  const n = minPlayers === maxPlayers ? maxPlayers : minPlayers + '–' + maxPlayers
  return n + (n === 1 ? ' player' : ' players')
}

// Follow the Mac shelf's whole-cover count and center the selection
// between the two stops. Keep the same position while using shortcuts.
const shelfRow = $('.shelf')
function positionShelf() {
  if (!state || !shelfRow.clientWidth) return
  const style = getComputedStyle(shelfRow)
  const gap = parseFloat(style.columnGap)
  const step = parseFloat(getComputedStyle(shelfRow.firstElementChild).width) + gap
  const width = shelfRow.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  const visible = Math.max(1, Math.floor((width + gap) / step))
  const { card, cards } = state
  const index = card === 'add' ? cards.length : cards.findIndex(item => item.key === card)
  const start = Math.max(0, Math.min(index - Math.floor((visible - 1) / 2), cards.length + 1 - visible))
  shelfRow.style.setProperty('--start', String(start))
  Array.from(shelfRow.children).forEach((node, i) => node.classList.toggle('visible', i >= start && i < start + visible))
}
new ResizeObserver(positionShelf).observe(shelfRow)

function renderCovers(cards) {
  const nodes = Array.from(home.querySelectorAll('.game'))
  const add = $('.cover.add')
  for (const old of nodes.slice(cards.length)) old.remove()
  for (const [i, card] of cards.entries()) {
    const node = nodes[i] || nodes[0].cloneNode(true)
    if (!nodes[i]) {
      node.querySelector('img').removeAttribute('id')
      add.before(node)
    }
    node.dataset.id = card.key
    node.setAttribute('aria-label', [card.title, playerCount(card), card.suspended && 'Suspended',
      card.unplayed && 'New', card.unread && 'Updated'].filter(Boolean).join(', '))
    node.classList.toggle('new', card.unplayed)
    node.querySelector('.placeholder').textContent = card.title
    node.querySelector('.placeholder').hidden = !!card.cover
    node.querySelector('.unread').hidden = !card.unread
    node.querySelector('.suspended').hidden = !card.suspended
    showArt(node.querySelector('img'), card.cover)
  }
  $('.all b').textContent = cards.length
  positionShelf()
}

function renderShelf(view) {
  const { game, suspended, cards, card, focus, settings, full, pad } = view
  indicators(view.players)
  const battery = $('.charge')
  battery.hidden = !view.power
  if (view.power) {
    const { kind, charging, severity, percent } = view.power
    const status = kind === 'battery' ? 'On battery' : charging ? 'Charging' : 'Connected to power'
    battery.dataset.level = severity
    battery.dataset.source = charging ? 'charging' : kind
    battery.querySelector('b').style.width = percent + '%'
    battery.querySelector('span').textContent = percent + '%'
    battery.title = status
    battery.setAttribute('aria-label', status + ', ' + percent + '%')
  }
  const adding = card === 'add'
  const title = adding ? 'Add Game' : game.title
  if ($('#title').textContent !== title) $('#title').textContent = title
  $('.meta').hidden = adding
  $('#genre').textContent = game.genre
  $('#count').textContent = playerCount(game)
  renderCovers(cards)
  showArt($('#mark'), view.theme && 'Mark.png')
  $('#volumeButton use').setAttribute('href', settings.music ? '#volume' : '#muted')
  $('#volumeButton').setAttribute('aria-label', (settings.music ? 'Mute' : 'Unmute') + ' Home music')
  $('.power').hidden = full
  $('[data-id=full]').lastChild.textContent = full ? 'Windowed' : 'Full Screen'
  $('[data-id=full] use').setAttribute('href', full ? '#shrink' : '#expand')
  $('[data-id=full]').disabled = pad
  const shop = home.querySelector('[data-id=shop]')
  shop.classList.toggle('hasNotice', !!view.shopNotice)
  shop.setAttribute('aria-label', view.shopNotice ? 'Discover, ' + view.shopNotice : 'Discover')
  for (const [id, name] of [['full', 'fullScreen'], ['controllers', 'controllers'], ['shop', 'shops'],
    ['settings', 'settings']]) {
    const node = home.querySelector('[data-id=' + id + ']')
    const shortcut = view.shortcuts[name]
    node.title = node.textContent + (shortcut ? '  ·  ' + shortcut : '')
    if (node === shop && view.shopNotice) node.title += '  ·  ' + view.shopNotice
  }
  $('[data-action=details]').hidden = adding
  $('[data-action=details] kbd').textContent = pad ? 'X' : 'I'
  $('[data-action=close]').hidden = !suspended
  $('[data-action=close] kbd').textContent = pad ? 'Y' : '⌫'
  $('[data-action=select] kbd').textContent = pad ? 'A' : '↵'
  const selected = cards.find(item => item.key === focus)
  $('#primary').textContent = selected ? selected.suspended ? 'Resume' : 'Play' : focus === 'add' ? 'Add' : 'Select'
  return markSelection(home, focus)
}

function render(view, cue) {
  state = view
  const busy = ['loading', 'stopping'].includes(view.phase)
  document.body.classList.toggle('themed', view.theme)
  document.body.classList.toggle('reduced', view.settings.reduced)
  document.body.classList.toggle('paused', !view.foreground || !!view.panel || view.phase !== 'home')
  home.hidden = false
  home.inert = !!view.panel || view.phase !== 'home'
  $('#loading').hidden = !busy
  $('#loading button').hidden = view.phase !== 'loading'
  $('#loading h2').textContent = (view.phase === 'loading' ? 'Starting ' : 'Closing ') + view.game.title + '…'
  $('#message').hidden = !view.toast
  $('#message').textContent = view.toast
  const shelf = renderShelf(view)
  const modal = showPanel(view.phase === 'home' && view.panel)
  const selected = busy ? $('#loading button') : modal || shelf
  if (view.foreground && selected && document.activeElement !== selected) {
    selected.focus({ preventScroll: true })
    if (modal) selected.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
  playSound(view, cue)
}

let hover
let hovering
let lastMotion = -Infinity
function resetHover() {
  clearTimeout(hover)
  hovering = null
}
document.addEventListener('pointermove', event => {
  if (event.pointerType !== 'mouse' || (!event.movementX && !event.movementY)) return
  if (state?.players.some(Boolean) && event.timeStamp - lastMotion > 60) {
    lastMotion = event.timeStamp
    press('motion')
  }
  const node = event.target.closest('button[data-id]:enabled')
  if (hovering === node) return
  resetHover()
  if (!node || node.classList.contains('current') || node.classList.contains('danger') ||
      node.dataset.id.startsWith('install')) return
  hovering = node
  hover = setTimeout(() => {
    if (hovering === node && node.matches(':hover') && !node.closest('[inert]')) press('hover-' + node.dataset.id)
  }, 180)
})
document.addEventListener('pointerleave', resetHover)
document.addEventListener('keydown', resetHover)
document.addEventListener('click', event => {
  resetHover()
  if (event.target === layer) return press('back')
  const node = event.target.closest('button:enabled')
  if (node && !node.closest('[inert]')) press(node.dataset.action || 'click-' + node.dataset.id)
})
document.addEventListener('contextmenu', event => {
  event.preventDefault()
  const target = event.target.closest('.game')
  if (target && !home.inert) press(target.dataset.id.replace('game', 'gameDetails'))
})
let wheelTime = 0
let wheelSum = 0
let wheelKey
document.addEventListener('wheel', event => {
  if (state?.phase !== 'home' || state.panel || event.ctrlKey) return
  event.preventDefault()
  const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY)
  const value = horizontal ? event.deltaX : event.deltaY
  const key = horizontal ? value > 0 ? 'right' : 'left' : value > 0 ? 'down' : 'up'
  if (key !== wheelKey || event.timeStamp - wheelTime > 150) wheelSum = 0
  wheelTime = event.timeStamp
  wheelKey = key
  // Some desktops have no inertial phase flag. Limit a continuous pixel
  // gesture to one step so the tail cannot keep moving the cursor.
  if (!value || event.momentumPhase || wheelSum >= 50) return
  wheelSum += event.deltaMode === 0 ? Math.abs(value) : 50
  if (wheelSum >= 50) press(key)
}, { passive: false })

document.fonts.ready.then(() => window.consoleMenu.start(render, padReport))
