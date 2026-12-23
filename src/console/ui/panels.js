'use strict'

function element(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

function picture(src, className) {
  const img = element('img', className)
  img.src = src
  img.alt = ''
  img.draggable = false
  return img
}

function button(key, label, className, direct = false) {
  const node = element('button', className, label)
  node.dataset[direct ? 'action' : 'id'] = key
  return node
}

function icon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('aria-hidden', 'true')
  const use = document.createElementNS(svg.namespaceURI, 'use')
  use.setAttribute('href', '#' + id)
  svg.append(use)
  return svg
}

function titleBar(title, withClose = true) {
  const row = element('div', 'titleBar')
  const heading = element('h2', '', title)
  heading.id = 'panelTitle'
  row.append(heading)
  if (withClose) {
    const close = button('back', '×', 'dismiss', true)
    close.setAttribute('aria-label', 'Close')
    row.append(close)
  }
  return row
}

function panelRows(panel, game) {
  const list = element('div', 'choices')
  const icons = new Map(Object.entries({
    power: 'power', confirmQuit: 'power', library: 'grid', controllers: 'pad', keys: 'gear', test: 'pad',
    types: 'pad', gallery: 'photos', stats: 'bars', gameStats: 'bars', shop: 'compass',
    settings: 'gear', add: 'plus', music: 'volume', chimes: 'volume', full: 'expand', tvScale: 'expand'
  }))
  for (const row of panel.rows) {
    const choice = button(row.key, '', 'choice')
    choice.disabled = row.disabled
    if (Number.isInteger(row.seat)) {
      choice.dataset.seat = row.seat
      choice.append(icon('pad'))
    } else if (row.key === 'libraryGame' && game.cover) choice.append(picture(game.cover))
    else if (icons.has(row.key)) choice.append(icon(icons.get(row.key)))
    else choice.append(element('i', 'bullet'))
    if (row.key.startsWith('confirm')) choice.classList.add('danger')
    choice.append(element('span', 'name', row.label))
    if (row.value) {
      const value = element('span', 'value', row.value)
      if (row.value === 'On' || row.value === 'Off') {
        choice.setAttribute('aria-pressed', row.value === 'On' ? 'true' : 'false')
      }
      if (['music', 'sort'].includes(row.key)) value.classList.add('adjust')
      choice.append(value)
    } else if (!row.disabled) {
      const tail = element('span', 'arrow', '›')
      tail.setAttribute('aria-hidden', 'true')
      choice.append(tail)
    }
    list.append(choice)
  }
  return list
}

function shortcutPanel(panel) {
  const view = element('div', 'sheet shortcuts')
  view.append(titleBar(panel.title))
  const hint = element('p', panel.error ? 'conflict' : 'byline', panel.error || panel.detail)
  hint.setAttribute('role', panel.error ? 'alert' : 'status')
  view.append(hint)
  const choices = element('div', 'choices')
  let group
  for (const row of panel.rows) {
    const node = button(row.key, '', 'choice')
    node.disabled = row.disabled
    if (row.auxiliary) {
      node.classList.add('auxiliary')
      node.textContent = row.label
      node.title = row.label + ' ' + row.value
      node.setAttribute('aria-label', node.title)
    } else {
      group = element('div', 'binding')
      choices.append(group)
      node.append(element('span', 'name', row.label))
      if (row.key === 'restoreShortcuts') {
        if (row.value) node.append(element('span', 'value', row.value))
      } else {
        node.append(element('kbd', '', row.value))
        if (panel.recording && !node.disabled) node.classList.add('recording')
      }
    }
    group.append(node)
  }
  view.append(choices)
  return view
}

function basicPanel(panel, game) {
  if (panel.key === 'keys') return shortcutPanel(panel)
  const view = element('div', 'sheet')
  view.append(titleBar(panel.title))
  if (panel.detail || panel.text || panel.controls || panel.cover) {
    const head = element('div', 'description')
    if (panel.cover) head.append(picture(panel.cover))
    const body = element('div')
    if (panel.detail) body.append(element('p', 'byline', panel.detail))
    if (panel.text) body.append(element('p', '', panel.text))
    if (panel.controls) body.append(element('p', 'instructions', panel.controls))
    head.append(body)
    view.append(head)
  }
  view.append(panelRows(panel, game))
  return view
}

function statPanel(panel) {
  const { calendar } = panel
  const view = element('div', 'sheet stats')
  view.append(titleBar(panel.title))
  const layout = element('div', 'statBody')
  const calendarView = element('div', 'calendar')
  const month = element('div', 'month')
  for (const cmd of ['previous', 'next']) {
    const previous = cmd === 'previous'
    const arrow = button(cmd, previous ? '‹' : '›', '', true)
    arrow.setAttribute('aria-label', previous ? 'Previous month' : 'Next month')
    month.append(arrow)
    if (previous) month.append(element('h3', '', calendar.month))
  }
  calendarView.append(month)
  const days = element('div', 'days')
  for (const weekday of calendar.weekdays) days.append(element('span', 'weekday', weekday))
  for (const [i, day] of calendar.data.entries()) {
    const tile = button('day-' + i, String(day.day), 'date', true)
    tile.dataset.date = day.key
    tile.setAttribute('aria-label', day.key + ', ' + day.time)
    tile.classList.toggle('adjacent', !day.inMonth)
    tile.classList.toggle('today', day.today)
    if (day.active) tile.append(element('span', '', day.time))
    if (day.key === calendar.cursor) {
      tile.classList.add('current')
      tile.setAttribute('aria-current', 'date')
    }
    days.append(tile)
  }
  calendarView.append(days)
  const info = element('div', 'totals')
  info.setAttribute('aria-live', 'polite')
  info.append(element('p', 'byline', panel.detail), element('h3', '', calendar.selected),
    element('strong', '', calendar.total), element('p', 'sub',
      calendar.activeDays === 1 ? '1 active day' : calendar.activeDays + ' active days'))
  for (const row of panel.rows) info.append(button(row.key, row.label, 'statControl'))
  layout.append(calendarView, info)
  view.append(layout)
  return view
}

function shopPanel(panel) {
  const { shop } = panel
  const page = element('div', 'shop')
  if (shop.art.background) page.append(picture(shop.art.background, 'skyArt'))
  const view = element('div', 'market')
  const bar = titleBar(panel.title, false)
  if (shop.art.logo) bar.prepend(picture(shop.art.logo))
  if (shop.music !== null) {
    const music = button('shopMute', '', 'pill')
    music.append(icon(shop.music ? 'volume' : 'muted'))
    music.title = (shop.music ? 'Mute' : 'Unmute') + ' shop music  ·  M'
    music.setAttribute('aria-label', 'Shop music')
    music.setAttribute('aria-pressed', shop.music)
    bar.append(music)
  }
  bar.append(button('wishlist', shop.wishlist ? 'All shelves' : '♡  Wishlist  ' + shop.wishCount, 'pill'),
    button('back', 'Back', 'pill'))
  view.append(bar)
  const shelves = element('div', 'shelves')
  for (const [i, label] of shop.shelves.entries()) {
    const shelf = button('shelf-' + i, label, '', true)
    if (!shop.wishlist && shop.shelf === i) shelf.setAttribute('aria-current', 'true')
    shelves.append(shelf)
  }
  if (shop.wishlist) shelves.append(element('h3', '', 'Wishlist'))
  view.append(shelves)
  const cards = element('div', 'shopRow')
  for (const [i, item] of shop.cards.entries()) {
    const card = button('item-' + i, '', 'shopCard')
    if (item.cover) card.append(picture(item.cover))
    if (item.saved) card.append(element('span', 'heart', '♥'))
    card.append(element('b', '', item.label || item.id))
    if (item.installed) card.append(element('span', 'installed', 'In your library'))
    cards.append(card)
  }
  if (!shop.cards.length) cards.append(element('h3', 'empty', 'Your wishlist is empty.'))
  view.append(cards)
  const copy = element('div', 'shopCopy')
  const label = shop.wishlist ? 'Wishlist' : shop.shelves[shop.shelf]
  copy.append(element('b', 'byline', label), element('p'))
  copy.setAttribute('aria-live', 'polite')
  view.append(copy, element('p', 'source', 'Offline catalog  ·  ' + panel.detail + '  ·  v' + shop.version))
  page.append(view)
  return page
}

// Keep the underlying nodes for ordinary movement. Replacing a hovered button
// during a click can discard its mouseup or reset the scroll position.
function panelRenderer(layer) {
  let previous
  return (panel, game) => {
    layer.hidden = !panel
    if (!panel) {
      layer.replaceChildren()
      previous = null
      return
    }
    const { focus, ...body } = panel
    const signature = JSON.stringify(body)
    if (previous !== signature) {
      const top = layer.dataset.panel === panel.key && layer.querySelector('.choices')?.scrollTop
      const view = panel.tester ? testerPanel(panel) : panel.gallery ? photoPanel(panel) : panel.calendar ? statPanel(panel)
        : panel.shop ? shopPanel(panel) : basicPanel(panel, game)
      layer.dataset.panel = panel.key
      layer.replaceChildren(view)
      if (top) layer.querySelector('.choices').scrollTop = top
      previous = signature
    }
    if (panel.gallery) return layer.querySelector('.album .current') || layer.querySelector('.album button:enabled')
    if (panel.calendar) return layer.querySelector('.date.current')
    if (panel.shop) {
      const item = panel.shop.cards.find((_, i) => focus === 'item-' + i)
      layer.querySelector('.shopCopy p').textContent = item?.description || ''
      layer.querySelector('.shopCopy b').textContent = item?.genre || (panel.shop.wishlist
        ? 'Wishlist' : panel.shop.shelves[panel.shop.shelf])
    }
    return markSelection(layer, focus)
  }
}
