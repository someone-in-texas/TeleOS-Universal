'use strict'

// DOM deltas have the opposite sign from AppKit scrolling deltas. Where
// Chromium omits phase information, allow one step per continuous burst.
function wheelNavigation() {
  let time = -Infinity, distance = 0, previous
  return function navigate(event, view) {
    if (view?.phase !== 'home' || !view.foreground || event.ctrlKey) return
    const area = !view.panel ? 'shelf' : view.panel.key === 'gallery' ? 'photos' : view.browsing ? 'shop' : null
    if (!area || event.target?.closest?.('.description, .developerAddress')) return
    event.preventDefault()
    const { deltaX, deltaY, timeStamp, phase } = event
    const horizontal = Math.abs(deltaX) > Math.abs(deltaY)
    const amount = horizontal ? deltaX : deltaY
    if (!amount || (event.momentumPhase && event.momentumPhase !== 'none')) return
    const next = amount > 0
    const direction = area === 'shelf' ? next ? 'wheelNext' : 'wheelPrevious'
      : area === 'shop' && !horizontal ? next ? 'down' : 'up'
        : next ? 'right' : 'left'
    if (direction !== previous || phase === 'began' || timeStamp - time > 150) distance = 0
    previous = direction
    time = timeStamp
    if (event.deltaMode || event.hasPreciseScrollingDeltas === false) {
      distance = 0
      return direction
    }
    if (distance >= 50) return
    distance += Math.abs(amount)
    if (distance < 50) return
    if (phase && phase !== 'none') distance = 0
    return direction
  }
}

function pointerNavigation(press) {
  const wheel = wheelNavigation()
  let state, hover, hovering
  let lastMotion = -Infinity
  function reset() {
    clearTimeout(hover)
    hovering = null
  }
  function update(view) {
    if (!view.foreground || view.phase !== 'home' || view.pad || view.full !== state?.full ||
        view.navigation !== state?.navigation || view.panel?.key !== state?.panel?.key ||
        view.focus !== state?.focus || view.panel?.focus !== state?.panel?.focus) reset()
    state = view
  }
  function move(event) {
    if (!state?.foreground || state.phase !== 'home' || event.pointerType !== 'mouse' ||
        (!event.movementX && !event.movementY)) return
    if (state.pad || (state.players.some(Boolean) && event.timeStamp - lastMotion > 60)) {
      lastMotion = event.timeStamp
      press('motion')
    }
    const node = event.target.closest('button[data-id]:enabled')
    if (hovering === node) return
    reset()
    if (!node || state.panel?.key.endsWith('Review') || node.classList.contains('current') || node.classList.contains('danger') ||
        node.dataset.id.startsWith('install')) return
    const id = node.dataset.id
    const label = node.getAttribute('aria-label')
    hovering = node
    hover = setTimeout(() => {
      if (hovering === node && !state.pad && node.matches(':enabled:hover') && !node.closest('[inert]') &&
          node.dataset.id === id && node.getAttribute('aria-label') === label) press('hover-' + id)
    }, 180)
  }
  document.addEventListener('pointermove', move)
  for (const name of ['pointerleave', 'pointercancel', 'pointerdown', 'keydown', 'click']) {
    document.addEventListener(name, reset)
  }
  window.addEventListener('resize', reset)
  window.addEventListener('blur', reset)
  document.addEventListener('wheel', event => {
    reset()
    const direction = wheel(event, state)
    if (direction) press(direction)
  }, { passive: false })
  return update
}
