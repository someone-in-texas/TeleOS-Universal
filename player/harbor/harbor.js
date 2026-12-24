'use strict'

const byID = id => document.getElementById(id)
const turns = {
  3: 'M50 0V18Q50 50 82 50H100',
  6: 'M100 50H82Q50 50 50 82V100',
  12: 'M50 100V82Q50 50 18 50H0',
  9: 'M0 50H18Q50 50 50 18V0',
  5: 'M50 0V100',
  10: 'M0 50H100'
}
const directions = { 1: 'up', 2: 'right', 4: 'down', 8: 'left' }
const cells = []
let board, round, count, selected, paused, won
let suspended = false, lastPad, held, usingPad = false

for (let i = 0; i < 15; i++) {
  const cell = document.createElement('button')
  cell.type = 'button'
  cell.className = 'tile'
  cell.addEventListener('click', () => {
    if (suspended || paused || won) return
    selected = i
    command('turn')
  })
  cells.push(cell)
  byID('board').append(cell)
}

function start(index) {
  round = index
  const fresh = Circuit.puzzle(index)
  board = fresh.tiles
  selected = fresh.start
  count = 0
  paused = won = false
  draw()
}

function choose() {
  cells.forEach((cell, i) => {
    cell.classList.toggle('chosen', i === selected)
    cell.tabIndex = i === selected ? 0 : -1
  })
  cells[selected].focus({ preventScroll: true })
}

function draw() {
  const flow = Circuit.trace(board)
  won = flow.won
  const final = round + 1 === Circuit.levels
  document.body.dataset.state = won ? 'won' : paused ? 'paused' : 'playing'
  cells.forEach((cell, i) => {
    const path = turns[board[i]]
    const ports = [1, 2, 4, 8].filter(bit => bit & board[i]).map(bit => directions[bit])
    const lit = flow.lit.has(i)
    const row = Math.floor(i / 5) + 1
    cell.innerHTML = '<svg viewBox="0 0 100 100" aria-hidden="true">' +
      '<path class="base" d="' + path + '"/><path d="' + path + '"/></svg>'
    cell.classList.toggle('lit', lit)
    cell.disabled = won || paused
    cell.setAttribute('aria-label', 'Row ' + row + ', column ' + (i % 5 + 1) + ', ' +
      ports.join(' and ') + (lit ? ', lit' : ', unlit'))
  })
  byID('level').textContent = 'Round ' + (round + 1) + ' / ' + Circuit.levels
  byID('turns').textContent = count + (count === 1 ? ' turn' : ' turns')
  byID('pause').textContent = paused ? 'Resume' : 'Pause'
  byID('pause').disabled = won
  byID('message').hidden = !won && !paused
  if (won || paused) {
    const title = paused ? 'Paused' : final ? 'All beacons lit!' : 'Lighthouse lit!'
    byID('result').textContent = title
    byID('next').textContent = paused ? 'Resume' : final ? 'Play again' : 'Next round'
    byID('next').focus({ preventScroll: true })
    byID('live').textContent = title
  } else {
    byID('live').textContent = flow.lit.size + ' tiles lit'
    choose()
  }
}

function command(action) {
  if (suspended) return
  if (action === 'retry') return start(round)
  if (action === 'pause' && !won) {
    paused = !paused
    return draw()
  }
  if (paused || won) {
    if (action !== 'turn') return
    if (won) return start((round + 1) % Circuit.levels)
    return command('pause')
  }
  if (action === 'turn' || action === 'reverse') {
    board[selected] = Circuit.turn(board[selected], action === 'turn' ? 1 : 3)
    count++
    draw()
  } else {
    selected = Circuit.neighbor(selected, action) ?? selected
    choose()
  }
}

byID('next').onclick = () => command('turn')
byID('retry').onclick = () => command('retry')
byID('pause').onclick = () => command('pause')
const keys = new Map(Object.entries({
  ArrowUp: 1, ArrowRight: 2, ArrowDown: 4, ArrowLeft: 8, Enter: 'turn', ' ': 'turn',
  Escape: 'pause', p: 'pause', P: 'pause', r: 'retry', R: 'retry', z: 'reverse', Z: 'reverse'
}))
addEventListener('keydown', event => {
  if (event.altKey || event.metaKey || event.ctrlKey || !keys.has(event.key)) return
  const action = keys.get(event.key)
  const button = [byID('pause'), byID('retry')].includes(document.activeElement)
  if (button && action === 'turn' && !event.repeat && !suspended) return
  event.preventDefault()
  if (!event.repeat) command(action)
})
addEventListener('teleos:suspend', () => { suspended = true })
addEventListener('teleos:resume', () => {
  suspended = false
  held = undefined
})
addEventListener('teleos:close', () => { suspended = true })

const keyboardHelp = byID('help').textContent
function poll() {
  requestAnimationFrame(poll)
  if (suspended) return
  let pad
  try { pad = navigator.getGamepads?.()[0] } catch { /* Browser policy may restrict polling. */ }
  if ((pad?.id || null) !== lastPad) {
    if (usingPad && !paused && !won) command('pause')
    usingPad = false
    held = undefined
    lastPad = pad?.id || null
    byID('help').textContent = pad ? 'D-pad moves · Bottom turns · Top resets · Start pauses' : keyboardHelp
  }
  if (!pad) return
  const press = i => pad.buttons[i]?.pressed
  const action = press(9) ? 'pause' : press(3) ? 'retry' : press(0) ? 'turn' : press(1) ? 'reverse' :
    press(12) || pad.axes[1] < -.55 ? 1 : press(13) || pad.axes[1] > .55 ? 4 :
    press(14) || pad.axes[0] < -.55 ? 8 : press(15) || pad.axes[0] > .55 ? 2 : null
  if (action && held === null) {
    usingPad = true
    command(action)
  }
  held = action
}

start(0)
poll()
