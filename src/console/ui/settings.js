'use strict'

// Unlike a sheet, both columns have their own viewport. Remember their real
// offsets across nested sheets and avoid rebuilding the rail during a hover.
function settingsRenderer(layer) {
  const top = new Map()
  let screen, rail, page, hints, body, previous, legend

  function remember() {
    if (!screen?.isConnected) return
    top.set('rail', rail.scrollTop)
    top.set(page.dataset.category, page.scrollTop)
  }

  function build(panel) {
    screen = element('div', 'settingsScreen')
    const bar = element('div', 'settingsTitle')
    const title = element('h2', '', panel.title)
    title.id = 'panelTitle'
    const close = button('click-exitSettings', '×', 'dismiss', true)
    close.setAttribute('aria-label', 'Close Settings')
    bar.append(icon('gear'), title, close)
    rail = element('nav', 'settingsRail')
    rail.setAttribute('aria-label', 'Settings categories')
    for (const { key, label, icon: glyph, id } of panel.categories) {
      const choice = button(key, '', 'category')
      choice.setAttribute('aria-controls', 'settingsPage')
      choice.append(icon(glyph), element('span', '', label))
      if (id === 'updates' || id === 'system') choice.append(element('b', 'categoryBadge'))
      const chevron = element('span', 'arrow', '›')
      chevron.setAttribute('aria-hidden', 'true')
      choice.append(chevron)
      rail.append(choice)
    }
    page = element('section', 'settingsPage')
    page.id = 'settingsPage'
    page.setAttribute('aria-labelledby', 'settingsHeading')
    hints = element('div', 'settingsHints')
    hints.id = 'settingsHints'
    screen.append(bar, rail, page, hints)
    new ResizeObserver(() => {
      if (screen.isConnected) screen.querySelector('.current')?.scrollIntoView({ block: 'nearest' })
    }).observe(screen)
  }

  function showPage(panel) {
    const title = element('h3', '', panel.heading)
    title.id = 'settingsHeading'
    body = element('div', 'settingsBody')
    body.append(title)
    if (panel.info) {
      const list = element('dl', 'systemInfo')
      for (const [name, value] of panel.info) list.append(element('dt', '', name), element('dd', '', value))
      body.append(list)
    }
    const controls = panelRows(panel)
    if (panel.level !== undefined) {
      const meter = element('span', 'levelMeter')
      meter.setAttribute('aria-hidden', 'true')
      for (let i = 0; i < 5; i++) meter.append(element('i', i < panel.level ? 'filled' : ''))
      controls.querySelector('.volumeRow').insertBefore(meter, controls.querySelector('.volumeRow .value'))
    }
    body.append(controls)
    if (panel.note) {
      const note = element('p', 'settingsNote', panel.note)
      note.id = 'settingsNote'
      body.append(note)
      controls.querySelector('button')?.setAttribute('aria-describedby', note.id)
    }
    page.dataset.category = panel.category
    page.replaceChildren(body)
  }

  function showHints(panel, onRail) {
    const { pad, focus } = panel
    const adjust = focus === 'music'
    const key = [pad, onRail, adjust, focus, panel.category].join('.')
    if (legend === key) return
    legend = key
    const hint = (action, key, label) => {
      const control = button(action, '', 'settingsHint', true)
      control.append(element('kbd', '', key), element('span', '', label))
      return control
    }
    const selected = panel.rows.find(row => row.key === focus)
    const action = onRail ? 'Open' : adjust ? 'Cycle' : ['On', 'Off'].includes(selected?.value) ? 'Toggle' : 'Select'
    const categories = element('div', 'settingsPaging')
    const previous = hint('previous', pad ? 'L' : '[', '')
    const next = hint('next', pad ? 'R' : ']', '')
    previous.setAttribute('aria-label', 'Previous category')
    next.setAttribute('aria-label', 'Next category')
    categories.append(previous, next, element('span', '', 'Categories'))
    hints.classList.toggle('pad', pad)
    hints.replaceChildren(categories)
    if (adjust) hints.append(element('span', 'settingsAdjust', '← →  Volume'))
    hints.append(hint('select', pad ? 'A' : '↵', action), hint('back', pad ? 'B' : 'Esc', onRail ? 'Exit' : 'Back'))
  }

  return {
    remember,
    show(panel) {
      if (!screen) build(panel)
      const returning = !screen.isConnected
      if (returning) layer.replaceChildren(screen)
      const { focus, pad, ...content } = panel
      const signature = JSON.stringify(content)
      const changed = page.dataset.category !== panel.category
      if (previous !== signature) {
        if (!returning) remember()
        showPage(panel)
        previous = signature
      }
      layer.dataset.panel = 'settings'
      if (returning) rail.scrollTop = top.get('rail') || 0
      const active = 'category-' + panel.category
      for (const choice of rail.children) {
        setAttributeIfChanged(choice, 'aria-pressed', String(choice.dataset.id === active))
      }
      for (const [id, value] of [['updates', panel.badge], ['system', panel.consoleBadge]]) {
        const badge = rail.querySelector('[data-id=category-' + id + '] .categoryBadge')
        setText(badge, value || '')
        badge.hidden = !value
      }
      const onRail = focus === active
      showHints(panel, onRail)
      if (returning || changed) page.scrollTop = top.get(panel.category) || 0
      const selected = markSelection(screen, focus)
      if (returning || changed) rail.querySelector('[aria-pressed=true]').scrollIntoView({ block: 'nearest' })
      return selected
    }
  }
}
