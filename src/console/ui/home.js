'use strict'

const $ = selector => document.querySelector(selector)
const home = $('#home')
const layer = $('#layer')
const showPanel = panelRenderer(layer)
const playSound = menuAudio()
const press = key => window.consoleMenu.press(key)
const updatePointer = pointerNavigation(press)
let state

for (const [id, name, glyph, tint] of [
  ['controllers', 'Controllers', 'pad', 'var(--ice)'], ['gallery', 'Gallery', 'photos', '#f5c9ff'],
  ['stats', 'Play Stats', 'bars', '#ffcf78'], ['shop', 'Discover', 'compass', '#7dffde'],
  ['settings', 'Settings', 'gear', '#bfd4ff'], ['full', 'Full Screen', 'expand', '#adffd9']
]) {
  const tool = button(id, '')
  const disk = element('span')
  disk.append(icon(glyph))
  if (id === 'shop') disk.append($('#shopArrival').content.cloneNode(true))
  disk.style.setProperty('--tint', tint)
  tool.title = id === 'gallery' ? 'View screenshots and try filters (V)' : name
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

let clockTimer
function tick() {
  clearTimeout(clockTimer)
  const now = new Date()
  setText($('#clock'), new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(now))
  const message = layer.querySelector('.shopMessage[data-checked]')
  if (message) setText(message, refreshLabel(Number(message.dataset.checked), now.getTime()))
  clockTimer = setTimeout(tick, 60000 - now.getTime() % 60000 + 10)
}
document.addEventListener('visibilitychange', tick)
window.addEventListener('focus', tick)
tick()

// A power or controller update can arrive while focus stays on the same
// cover. Avoid repeating its name and selection in the accessibility tree.
function setAttributeIfChanged(node, name, value) {
  if (node.getAttribute(name) !== value) node.setAttribute(name, value)
}

function markSelection(container, key) {
  let selected
  for (const node of container.querySelectorAll('[data-id]')) {
    const current = node.dataset.id === key
    node.classList.toggle('current', current)
    setAttributeIfChanged(node, 'tabindex', current || node.dataset.id === 'checkSources' ? '0' : '-1')
    if (current) {
      setAttributeIfChanged(node, 'aria-current', 'true')
      selected = node
    } else node.removeAttribute('aria-current')
  }
  return selected
}

function showArt(node, file) {
  node.toggleAttribute('hidden', !file)
  if (!file && node.hasAttribute('src')) node.removeAttribute('src')
  if (file && node.getAttribute('src') !== file) node.src = file
}

function playerCount({ minPlayers, maxPlayers }) {
  const n = minPlayers === maxPlayers ? maxPlayers : minPlayers + '–' + maxPlayers
  return n + (n === 1 ? ' player' : ' players')
}

// Follow the Mac shelf's whole-cover count and center the selection
// between the two stops. Keep the same position while using shortcuts.
const shelfRow = $('.shelfRow')
function positionShelf(view) {
  if (!view || !shelfRow.clientWidth) return
  const style = getComputedStyle(shelfRow)
  const gap = parseFloat(style.columnGap)
  const step = parseFloat(style.gridAutoColumns) + gap
  const width = shelfRow.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  const visible = Math.max(1, Math.floor((width + gap) / step))
  const covers = Array.from(shelfRow.children)
  const index = covers.findIndex(node => node.dataset.id === view.card)
  const start = Math.max(0, Math.min(index - Math.floor((visible - 1) / 2), covers.length - visible))
  // The grid rounds each track and gap. Measuring the distance between
  // centers avoids cumulative drift on long shelves, even during a slide
  // or a change in the focused cover's size.
  function center(i) {
    const box = shelfRow.children[i].getBoundingClientRect()
    return (box.left + box.right) / 2
  }
  shelfRow.style.translate = start ? `${center(0) - center(start)}px 0` : 'none'
  covers.forEach((node, i) => node.classList.toggle('visible', i >= start && i < start + visible))
}
new ResizeObserver(() => positionShelf(state)).observe(shelfRow)

// Power, controller and clock updates should not repeat an unchanged
// live title, toast or description in assistive software.
function setText(node, value) {
  if (node.textContent === value) return false
  node.textContent = value
  return true
}

// Reserve room for genre and player count. Scale the complete name as
// the Mac shelf does, leaving ellipsis to CSS at the minimum size.
function fitTitle() {
  fitLabel($('#title'), 59)
}

function fitLabel(title, minimum, multiline = false) {
  title.style.removeProperty('--fit')
  // scrollWidth rounds to whole pixels. The browser can still ellipsize
  // a single line that exceeds a flex cell by a fraction of a pixel.
  const line = !multiline && document.createRange()
  if (line) line.selectNodeContents(title)
  const overflows = () => title.scrollWidth > title.clientWidth ||
    (multiline ? title.scrollHeight > title.clientHeight + 1 :
      line.getBoundingClientRect().width > title.getBoundingClientRect().width)
  if (!title.clientWidth || !overflows()) return
  // Hinted fonts can use the same glyph widths at several adjacent sizes.
  // Find the largest whole percentage that fits, down to the Mac minimum.
  let low = minimum
  let high = 99
  while (low < high) {
    const size = Math.ceil((low + high) / 2)
    title.style.setProperty('--fit', String(size / 100))
    if (overflows()) high = size - 1
    else low = size
  }
  title.style.setProperty('--fit', String(low / 100))
}
new ResizeObserver(fitTitle).observe(home)
const homeMessage = $('.homeMessage span')
new ResizeObserver(() => {
  if (homeMessage.textContent) fitLabel(homeMessage, 70)
}).observe(homeMessage.parentElement)

const gameTemplate = home.querySelector('.game').cloneNode(true)
const moreGames = $('.cover.moreGames')
moreGames.remove()

function renderCovers(view) {
  const { cards } = view
  const nodes = Array.from(home.querySelectorAll('.game'))
  const add = $('.cover.add')
  if (view.gameCount > cards.length) {
    if (!moreGames.isConnected) add.before(moreGames)
  } else moreGames.remove()
  const firstShortcut = moreGames.isConnected ? moreGames : add
  for (const old of nodes.slice(cards.length)) old.remove()
  for (const [i, card] of cards.entries()) {
    const node = nodes[i] || gameTemplate.cloneNode(true)
    if (!nodes[i]) {
      if (i) node.querySelector('img').removeAttribute('id')
      firstShortcut.before(node)
    }
    setAttributeIfChanged(node, 'data-id', card.key)
    setAttributeIfChanged(node, 'title', card.title)
    const name = [card.title, playerCount(card), card.suspended && 'Suspended',
      card.unplayed && 'New, never played', card.unread && 'Updated'].filter(Boolean).join(', ')
    setAttributeIfChanged(node, 'aria-label', name)
    // The focused cover announces the game. A second live heading can
    // repeat the title and interrupt the next button when a panel closes.
    if (card.key === view.card && view.game?.genre) setAttributeIfChanged(node, 'aria-describedby', 'genre')
    else node.removeAttribute('aria-describedby')
    node.classList.toggle('new', card.unplayed)
    const placeholder = node.querySelector('.placeholder')
    setText(placeholder, card.title)
    placeholder.toggleAttribute('hidden', !!card.cover)
    node.querySelector('.unread').toggleAttribute('hidden', !card.unread)
    node.querySelector('.suspended').toggleAttribute('hidden', !card.suspended)
    showArt(node.querySelector('img'), card.cover)
  }
  setText($('.all b'), String(view.gameCount))
  positionShelf(view)
}

function renderShelf(view) {
  const { game, suspended, cards, card, focus, settings, full, pad } = view
  indicators(view.players)
  const battery = $('.charge')
  battery.toggleAttribute('hidden', !view.power)
  const { source, percent, severity, fill } = view.power || {}
  const status = source === 'battery' ? (severity === 'red' ? 'Battery low' : 'On battery') :
    source === 'charging' ? 'Charging' : source === 'external' ? 'Connected to power' : ''
  setAttributeIfChanged(battery, 'data-level', severity || '')
  setAttributeIfChanged(battery, 'data-source', source || '')
  setAttributeIfChanged(battery.querySelector('use'), 'href', source === 'charging' ? '#bolt' : '#plug')
  battery.querySelector('b').style.width = (fill || 0) + '%'
  setText(battery.querySelector('span'), percent == null ? '' : percent + '%')
  setAttributeIfChanged(battery, 'title', status)
  setAttributeIfChanged(battery, 'aria-label', status + (percent == null ? '' : ', ' + percent + '%'))
  const shortcut = card === 'add' || card === 'allGames'
  const title = card === 'allGames' ? 'All Games' : card === 'add' ? 'Add Game' : game.title
  const meta = $('.meta')
  const renamed = setText($('#title'), title)
  const category = $('#genre')
  const genre = setText(category, game?.genre || '')
  if (genre) category.title = category.textContent
  const players = setText($('#count'), game ? playerCount(game) : '')
  if (meta.hidden !== shortcut || renamed || genre || players) {
    meta.hidden = shortcut
    fitTitle()
  }
  renderCovers(view)
  showArt($('#mark'), view.theme && 'Mark.png')
  const music = $('#volumeButton')
  setAttributeIfChanged(music.querySelector('use'), 'href', settings.music ? '#volume' : '#muted')
  setAttributeIfChanged(music, 'title', (settings.music ? 'Mute' : 'Play') + ' Home music')
  setAttributeIfChanged(music, 'aria-label', music.title)
  const power = $('.power')
  power.toggleAttribute('disabled', !!view.changing)
  setAttributeIfChanged(power, 'title', 'Power Off TeleOS  ·  P')
  $('#powerHint').toggleAttribute('hidden', !pad || focus !== card)
  const display = $('[data-id=full]')
  setText(display.lastChild, full ? 'Windowed' : 'Full Screen')
  setAttributeIfChanged(display.querySelector('use'), 'href', full ? '#shrink' : '#expand')
  display.toggleAttribute('disabled', !!pad)
  const shop = home.querySelector('[data-id=shop]')
  shop.classList.toggle('hasNotice', !!view.shopNotice)
  setAttributeIfChanged(shop, 'aria-label', view.shopNotice ? 'Discover, ' + view.shopNotice : 'Discover')
  const gear = home.querySelector('[data-id=settings]')
  const system = $('#consoleBadge')
  const consoleNotice = view.foreground && view.consoleNotice ? 'TeleOS ' + view.consoleNotice : ''
  system.toggleAttribute('hidden', !consoleNotice)
  setText(system.querySelector('span'), consoleNotice)
  setAttributeIfChanged(system, 'aria-label', consoleNotice + ' available. Open TeleOS updates.')
  const notices = [consoleNotice, view.updateNotice].filter(Boolean).join(', ')
  const badge = $('#updateBadge')
  badge.toggleAttribute('hidden', !view.updateNotice)
  setText(badge.querySelector('span'), view.updateNotice || '')
  if (view.updateNotice) setAttributeIfChanged(badge, 'aria-label', view.updateNotice + ' available. Open Updates.')
  const message = !view.panel && view.phase === 'home' && view.toast
  if (setText(homeMessage, message || '') && message) fitLabel(homeMessage, 70)
  setAttributeIfChanged(gear, 'aria-label', notices ? 'Settings, ' + notices : 'Settings')
  for (const [id, name] of [['full', 'fullScreen'], ['controllers', 'controllers'], ['shop', 'shops'],
    ['settings', 'settings']]) {
    const node = home.querySelector('[data-id=' + id + ']')
    const shortcut = view.shortcuts[name]
    const notice = node === shop ? view.shopNotice : node === gear ? notices : ''
    setAttributeIfChanged(node, 'title', [node.textContent, shortcut, notice].filter(Boolean).join('  ·  '))
  }
  setAttributeIfChanged($('.players'), 'title', $('[data-id=controllers]').title)
  $('footer').classList.toggle('pad', pad)
  $('[data-action=details]').toggleAttribute('hidden', shortcut)
  setText($('[data-action=details] kbd'), pad ? 'X' : 'I')
  $('[data-action=close]').toggleAttribute('hidden', !suspended)
  setText($('[data-action=close] kbd'), pad ? 'Y' : '⌫')
  setText($('[data-action=select] kbd'), pad ? 'A' : '↵')
  const selected = cards.find(item => item.key === focus)
  const addLabel = pad ? 'Discover' : 'Add'
  setAttributeIfChanged($('.cover.add'), 'aria-label', pad ? 'Add Game, open Discover' : 'Add Game')
  setText($('#primary'), focus === 'power' ? 'Power Off' : selected ? selected.suspended ? 'Resume' : 'Play' : focus === 'add' ? addLabel : 'Select')
  return markSelection(home, focus)
}

function render(view, cue) {
  const continueShelf = !state?.panel && view.panel?.key === 'library' && view.card === 'allGames' &&
    view.panel.focus === 'libraryGame-' + (view.cards.length - 1)
  state = view
  updatePointer(view)
  const busy = ['loading', 'stopping'].includes(view.phase)
  document.body.classList.toggle('themed', view.theme)
  document.body.classList.toggle('reduced', view.settings.reduced)
  document.body.classList.toggle('paused', !view.foreground || !!view.panel || view.phase !== 'home')
  document.body.classList.toggle('inactive', !view.foreground)
  const shutdown = view.phase === 'shutdown'
  home.toggleAttribute('hidden', shutdown)
  $('#shutdown').toggleAttribute('hidden', !shutdown)
  if (shutdown) setText($('#shutdown p'), view.shutdown)
  home.toggleAttribute('inert', !!view.panel || view.phase !== 'home')
  $('#loading').toggleAttribute('hidden', !busy)
  $('#loading button').toggleAttribute('hidden', view.phase !== 'loading')
  setText($('#loading h2'), busy && view.game ? (view.phase === 'loading' ? 'Starting ' : 'Closing ') +
    view.game.title + '…' : '')
  const shelf = renderShelf(view)
  const modal = showPanel(view.phase === 'home' && view.panel)
  const banner = $('#message')
  const footer = layer.querySelector('.shopStory .shopHints')
  const onShelf = !view.panel && view.phase === 'home'
  banner.toggleAttribute('hidden', !!footer || onShelf)
  setText(banner, banner.hidden ? '' : view.toast || '')
  if (footer) {
    let notice = footer.querySelector('.shopToast')
    if (!notice) {
      notice = element('span', 'shopToast')
      notice.setAttribute('role', 'status')
      footer.prepend(notice)
    }
    setText(notice, view.toast || '')
  }
  const selected = busy ? $('#loading button') : modal || shelf
  if (view.foreground && selected && document.activeElement !== selected) {
    selected.focus({ preventScroll: true })
    if (modal) selected.scrollIntoView({ block: continueShelf ? 'start' : 'nearest', inline: 'nearest' })
  }
  playSound(view, cue)
}

document.addEventListener('keydown', event => {
  if (event.altKey || event.metaKey || event.ctrlKey || !['PageUp', 'PageDown'].includes(event.code)) return
  const description = layer.querySelector('.description, .gameInfo, .developerAddress')
  if (!description || description.scrollHeight <= description.clientHeight) return
  event.preventDefault()
  description.scrollTop += (event.code === 'PageDown' ? 1 : -1) * description.clientHeight * 0.85
})

document.addEventListener('click', event => {
  if (event.target === layer) return press('back')
  const node = event.target.closest('button:enabled')
  if (node && !node.closest('[inert]')) press(node.dataset.action || 'click-' + node.dataset.id)
})
document.addEventListener('contextmenu', event => {
  event.preventDefault()
  const target = event.target.closest('.game')
  if (target && !home.inert) press(target.dataset.id.replace('game', 'gameMenu'))
})

document.fonts.ready.then(() => window.consoleMenu.start(render, padReport))
