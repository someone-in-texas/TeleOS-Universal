'use strict'

// Match the reference shop palette. Lift toward white in 5% steps while
// preserving the curator's hue against the console scrim.
function shopColor(hex, minimum) {
  const value = parseInt(hex.slice(1), 16)
  const channels = [value >> 16, value >> 8 & 255, value & 255].map(n => n / 255)
  for (let step = 0; step <= 20; step++) {
    const rgb = channels.map(c => c + step / 20 * (1 - c))
    const [r, g, b] = rgb.map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
    if (.2126 * r + .7152 * g + .0722 * b >= minimum) return 'rgb(' + rgb.map(c => Math.round(c * 255)).join(',') + ')'
  }
}

// The highlights line up with the verified Gallery painting only. Keep
// their phases across changes of focus, using the compositor clock.
function galleryLights() {
  const scene = element('div', 'galleryLights')
  scene.setAttribute('aria-hidden', 'true')
  const elapsed = document.timeline.currentTime / 1000
  const light = (x, y, width, height, color, seconds, peak, angle = 0, drift = 0) => {
    const glow = element('i')
    const { style } = glow
    style.left = (x - width / 2) / 1672 * 100 + '%'
    style.top = (y - height / 2) / 941 * 100 + '%'
    style.width = width / 1672 * 100 + '%'
    style.height = height / 941 * 100 + '%'
    style.color = color
    style.rotate = -angle + 'rad'
    style.setProperty('--peak', peak)
    style.animationName = drift ? 'shopGlow, shopDrift' : 'shopGlow'
    style.animationDuration = seconds + 's, ' + seconds * 1.65 + 's'
    style.animationDelay = -(elapsed + x % 17) + 's, ' + -(elapsed + y % 13) + 's'
    if (drift) style.setProperty('--drift', drift / width * 100 + '%')
    scene.append(glow)
  }
  const gold = '#ffc991', sea = '#3bffe8'
  light(1195, 220, 88, 88, gold, 6.2, .21)
  light(1188, 378, 142, 18, gold, 4.7, .34, .20, 34)
  light(1430, 307, 136, 11, '#dbc9ff', 6.5, .23, .36, 42)
  light(990, 663, 310, 54, sea, 8.1, .17, .41, 30)
  light(1206, 594, 292, 38, sea, 6.9, .21, .27, 26)
  light(1421, 533, 300, 54, sea, 9.3, .25, .30, 35)
  light(1576, 502, 230, 28, sea, 5.9, .18, .20, 18)
  const stars = [[695, 73], [1649, 107], [318, 151], [822, 206], [240, 64], [932, 203], [765, 503],
    [613, 210], [1116, 33], [902, 120], [441, 182], [831, 75], [308, 462], [62, 51],
    [496, 590], [61, 261], [347, 296], [1010, 106], [450, 40], [804, 413]]
  stars.forEach(([x, y], i) => light(x, y, i % 3 === 1 ? 8 : 5, 5, 'white', 2.8 + i % 7 * .56, .65))
  return scene
}

function market(art, title, lights = false) {
  const page = element('div', 'shop')
  const high = matchMedia('(prefers-contrast: more)').matches
  page.style.setProperty('--ice', shopColor(art.accent || '#70F5DE', high ? .8 : .62))
  page.style.setProperty('--shopText', shopColor((!high && art.text) || '#F6FAFF', .82))
  if (art.background) page.append(picture(art.background, 'skyArt'))
  if (art.background && lights) page.append(galleryLights())
  const view = element('div', 'market')
  const bar = titleBar(title, false)
  view.append(bar)
  page.append(view)
  return { page, view, bar }
}

function musicControl(playing, direct = false) {
  const music = button(direct ? 'click-shopMute' : 'shopMute', '', 'pill', direct)
  music.append(icon(playing ? 'volume' : 'muted'))
  music.title = (playing ? 'Mute' : 'Unmute') + ' shop music  ·  M'
  music.setAttribute('aria-label', 'Shop music')
  music.setAttribute('aria-pressed', playing)
  return music
}

function selectorButton(key, label, symbol) {
  const control = button(key, '', 'selectorButton')
  control.append(icon(symbol), element('span', '', label))
  return control
}

function officialBadge() {
  const badge = element('span', 'shopBadge', 'Official')
  badge.prepend(icon('officialShop'))
  badge.setAttribute('role', 'img')
  badge.setAttribute('aria-label', 'Official TeleOS shop')
  return badge
}

function shopTile(item, index) {
  const tile = button('store-' + index, '', 'storeCard')
  if (item.background) tile.append(picture(item.background, 'tileBackdrop'))
  const logo = item.logo ? picture(item.logo) : icon('store')
  logo.classList.add('tileLogo')
  const body = element('div')
  const origin = item.official ? 'Official' : shopOrigin(item)
  const source = element('p', item.official ? 'verified' : '')
  if (item.official) source.append(icon('officialShop'))
  source.append(element('span', '', origin))
  if (item.unread) source.append(icon('arrival'))
  body.append(element('b', '', item.name), source)
  tile.append(logo, body)
  tile.setAttribute('aria-label', [item.name, item.official ? 'Official TeleOS shop' : origin,
    item.unread && 'Unread'].filter(Boolean).join(', '))
  return tile
}

function shopSelector(panel) {
  const { selector } = panel
  const { art, index, count, stores, unread, readOnly, start, total, pad } = selector
  const { page, view, bar } = market(art || {}, 'Discover', selector.lights)
  page.classList.add('shopStory', 'storefront')
  const row = key => panel.rows.find(item => item.key === key)
  bar.firstChild.prepend(icon('compass'))
  if (row('shopMute')) bar.append(musicControl(row('shopMute').value === 'On'))
  const wishlist = selectorButton('wishlist', 'Wishlist', 'heart')
  if (row('wishlist').value !== '0') wishlist.append(element('small', '', row('wishlist').value))
  bar.append(wishlist, selectorButton('shops', 'Manage Shops', 'adjust'))

  const hints = element('div', 'shopHints')
  hints.classList.toggle('pad', pad)
  const help = element('span', 'shopMessage')
  help.setAttribute('role', 'status')
  hints.append(help)
  if (total) hints.append(shopHint('up', '↑', 'Shop options'))
  if (row('shopMute')) hints.append(shopHint('close', pad ? 'Y' : 'M', 'Music'))
  hints.append(shopHint('details', pad ? 'X' : 'I', 'Wishlist'),
    shopHint('back', pad ? 'B' : 'Esc', 'Home'), shopHint('select', pad ? 'A' : '↵', 'Open'))
  view.append(hints)
  if (!total) {
    const empty = element('div', 'emptyShelves')
    empty.append(icon('store'), element('h3', '', panel.detail), element('p', '', panel.text),
      selectorButton('openManager', 'Manage Shops', 'adjust'))
    view.append(empty)
    return page
  }

  const current = stores[index - start]
  page.classList.toggle('customArt', !current.official && current.channel !== 'example')
  const body = element('div', 'shopDirectory')
  const intro = element('div', 'introduction')
  intro.setAttribute('aria-live', 'polite')
  const label = element('div', 'publisher')
  label.append(art.logo ? picture(art.logo) : icon('store'))
  if (current.official) label.append(officialBadge())
  label.append(element('span', '', current.official ? 'Free to play' : panel.detail))
  intro.append(label, element('h3', '', panel.title), element('p', '', panel.text))
  const controls = element('div', 'storeControls')
  const enter = selectorButton('enterShop', 'Enter shop', 'goRight')
  const notify = row('notifications')
  const on = notify.value === 'On'
  const alerts = selectorButton('notifications', notify.label, on ? 'bell' : 'quiet')
  alerts.setAttribute('aria-label', notify.label)
  alerts.setAttribute('aria-description', 'Show new arrivals from this shop on Home.')
  alerts.setAttribute('aria-pressed', on)
  alerts.append(element('small', '', notify.value))
  const mark = selectorButton('markShop', row('markShop').label, unread ? 'readMail' : 'envelope')
  alerts.disabled = mark.disabled = readOnly
  controls.append(enter, element('span', 'count', count + (count === 1 ? ' listing' : ' listings')))
  if (unread) {
    const reminder = element('b', 'shopReminder', selector.reminders ? 'New arrivals' : 'Unread')
    reminder.prepend(icon('arrival'))
    controls.append(reminder)
  }
  controls.append(alerts, mark)
  const group = element('div', 'storeHeader')
  group.append(element('h3', '', 'My shops'))
  if (total > 3) group.append(shopCount(index, total), arrowButton('previous', 'Previous shop', 'circle', index === 0),
    arrowButton('next', 'Next shop', 'circle', index === total - 1))
  const list = element('div', 'storeList')
  for (const [i, item] of stores.entries()) list.append(shopTile(item, start + i))
  body.append(intro, controls, group, list)
  view.append(body)
  return page
}

function selectorHelp(layer, { focus, selector, rows }) {
  const { readOnly, suspended, unread, reminders, total } = selector
  const on = rows.find(row => row.key === 'notifications')?.value === 'On'
  const hint = layer.querySelector('.shopHints')
  const options = hint.querySelector('[data-action=up]')
  if (options) options.hidden = !focus.startsWith('store-') && focus !== 'enterShop'
  const choices = {
    notifications: on ? 'Turn off' : 'Turn on', markShop: 'Select', shopMute: 'Toggle music',
    wishlist: 'Open', shops: 'Manage', openManager: 'Manage'
  }
  const message = readOnly ? 'Saved shop preferences unavailable' :
    focus === 'notifications' ? 'Show new arrivals from this shop on Home.' :
      focus === 'markShop' ? reminders ? 'Mark this shop’s new arrivals as seen.' :
        unread ? 'Clear this shop’s reminder.' : 'Remind me on Home until I visit.' :
        suspended ? 'Game suspended' : 'TeleOS'
  setText(hint.querySelector('.shopMessage'), message)
  setText(hint.querySelector('[data-action=select] span'), choices[focus] || (total ? 'Open' : 'Manage'))
}

function shelfCard(item) {
  const card = button(item.key, '', 'shopCard')
  if (item.cover) card.append(picture(item.cover, 'shopCover'))
  else {
    const placeholder = element('span', 'shopCover placeholder')
    placeholder.append(icon(item.kind === 'controller' ? 'pad' : 'television'), element('span', '', item.label))
    card.append(placeholder)
  }
  const line = element('span', 'shopCaption')
  if (item.saved) {
    const heart = icon('heart')
    heart.classList.add('saved')
    line.append(heart)
  }
  if (item.status) line.append(icon(item.symbol))
  line.classList.toggle('upgrade', ['update', 'lock'].includes(item.symbol))
  line.append(element('b', '', item.label))
  card.append(line)
  card.setAttribute('aria-label', [item.label, item.status, item.saved && 'In Wishlist'].filter(Boolean).join(', '))
  card.title = card.getAttribute('aria-label')
  return card
}

function collectionList({ shelves, shelf }) {
  const shade = element('div', 'collectionShade')
  const cancel = button('back', '', 'cancelCollection', true)
  cancel.setAttribute('aria-label', 'Cancel')
  cancel.tabIndex = -1
  const dialog = element('div', 'collectionDialog')
  const label = element('h2', '', 'Choose a collection')
  label.id = 'panelTitle'
  const list = element('div', 'collectionList')
  for (const [i, name] of shelves.entries()) {
    const choice = button('collection-' + i, '', 'collection')
    choice.setAttribute('aria-pressed', i === shelf)
    choice.append(element('span', '', i === shelf ? '✓' : ''), element('b', '', name))
    list.append(choice)
  }
  dialog.append(label, list)
  shade.append(cancel, dialog)
  return shade
}

function shopOrigin(shop) {
  if (shop.stale) return 'Saved catalog'
  if (shop.official) return 'Official Gallery'
  if (shop.channel === 'example') return 'Offline example'
  if (shop.channel === 'public') return 'Public GitHub shop'
  if (shop.channel === 'local') return 'Local project'
  return 'Included catalog'
}

function refreshLabel(checked, now = Date.now()) {
  const minutes = (checked - now) / 60000
  const [unit, size] = [['year', 525600], ['month', 43200], ['week', 10080], ['day', 1440],
    ['hour', 60], ['minute', 1], ['second', 0]].find(([, size]) => Math.abs(minutes) >= size)
  const relative = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  return 'Refreshed ' + relative.format(size ? Math.trunc(minutes / size) : 0, unit)
}

function catalogMessage(node, shop, hint) {
  const stale = !hint && shop.stale
  node.classList.toggle('stale', !!stale)
  if (shop.checked && !hint && !stale) {
    node.dataset.checked = String(shop.checked)
    setText(node, refreshLabel(shop.checked))
  } else {
    delete node.dataset.checked
    const origin = shop.savedCatalog ? 'Saved catalog' : shop.official ? 'Included catalog' : shopOrigin(shop)
    setText(node, hint || (stale ? 'Showing saved catalog' : origin))
  }
}

function shopPanel(panel) {
  const { shop } = panel
  if (shop.wishlist) return wishPanel(panel)
  const { total, shelves, shelf, pad, readOnly } = shop
  const { page, view, bar } = market(shop.art, panel.title, shop.lights)
  page.classList.add('shopStory', 'browsePage')
  page.classList.toggle('customArt', !shop.official && shop.channel !== 'example')
  const heading = bar.firstChild
  bar.prepend(discoverLink())
  if (shop.art.logo) heading.prepend(picture(shop.art.logo))
  if (shop.official) bar.append(officialBadge())
  if (shop.music !== null) bar.append(musicControl(shop.music, true))
  const hints = element('div', 'shopHints')
  hints.classList.toggle('pad', pad)
  const message = element('span', 'shopMessage')
  message.title = [shopOrigin(shop), shop.version && 'v' + shop.version,
    shop.checked && new Date(shop.checked).toLocaleString()].filter(Boolean).join('  ·  ')
  catalogMessage(message, shop, readOnly && 'Saved shop preferences unavailable')
  if (shop.version) hints.append(element('span', 'shopVersion', 'v' + shop.version))
  hints.append(message)
  if (total) {
    const wish = button('details', '', 'wish pill', true)
    wish.append(icon('heart'))
    wish.disabled = readOnly
    bar.append(wish)
    const copy = element('div', 'shopCopy')
    copy.setAttribute('aria-live', 'polite')
    copy.setAttribute('aria-atomic', 'true')
    const metadata = element('div', 'shelfFacts')
    metadata.append(element('b'), element('span'))
    copy.append(metadata, element('h3'), element('p'))

    const navigation = element('div', 'shelfNavigation')
    navigation.append(element('h3', '', shelves[shelf]))
    if (total > 1) navigation.append(shopCount(shop.selected, total))
    navigation.append(element('span', 'shelfSpace'))
    if (total > 5) navigation.append(arrowButton('left', 'Previous listing', 'circle'),
      arrowButton('right', 'Next listing', 'circle'))
    if (shelves.length > 1) {
      const chooser = button('click-collections', 'Collection ' + (shelf + 1) + ' of ' + shelves.length, 'pill', true)
      chooser.setAttribute('aria-haspopup', 'dialog')
      chooser.setAttribute('aria-expanded', shop.choosing)
      chooser.append(icon('chevronLeft'))
      navigation.append(chooser, verticalArrow('up', 'Previous collection', shelf === 0),
        verticalArrow('down', 'Next collection', shelf + 1 === shelves.length))
    }
    const cards = element('div', 'shopRow')
    for (const item of shop.cards) cards.append(shelfCard(item))
    const body = element('div', 'browseShelf')
    body.append(copy, navigation, cards)
    view.append(body)
    if (!shop.tool) {
      if (!shelf) hints.append(shopHint('up', '↑', 'Shop options'))
      const save = shopHint('details', pad ? 'X' : 'I', 'Wishlist')
      save.disabled = readOnly
      hints.append(save)
      if (shop.refresh) hints.append(shopHint('close', pad ? 'Y' : '⌫', 'Refresh'))
      if (shelves.length > 1) hints.append(shopHint('down', shelf ? '↑↓' : '↓', 'Collection'))
      if (total > 1) hints.append(shopHint('right', '←→', 'Listing'))
    }
  } else {
    const empty = element('div', 'emptyShelves')
    const actions = element('div')
    if (shop.refresh) actions.append(button('checkShop', 'Refresh…', 'pill'))
    actions.append(button('back', 'Switch shop', 'pill'))
    empty.append(icon('store'), element('h3', '', 'Nothing on the shelves yet'),
      element('p', '', 'Check back for new arrivals or try another shop.'), actions)
    view.append(empty)
  }
  if (shop.refresh) {
    const refresh = button('click-checkShop', '', 'pill', true)
    const label = shop.refresh === 'localShop' ? 'Review local shop files' : 'Check for catalog updates'
    refresh.append(icon('refresh'))
    refresh.title = label + '  ·  ' + (pad ? 'Y' : '⌫')
    refresh.setAttribute('aria-label', label)
    bar.append(refresh)
  }
  const back = shopBack(true, shop.tool)
  back.lastChild.textContent = 'Switch shop'
  bar.append(back)
  if (shop.tool) toolbarHints(hints, shop, shop.cards[shop.selected - shop.start]?.saved, true)
  else {
    hints.append(shopHint('back', pad ? 'B' : 'Esc', 'Back'))
    if (total) hints.append(shopHint('select', pad ? 'A' : '↵', 'Details'))
  }
  view.append(hints)
  if (shop.choosing) {
    view.inert = true
    heading.removeAttribute('id')
    view.querySelectorAll('.shopCard')[shop.selected - shop.start]?.classList.add('featured')
    page.append(collectionList(shop))
  }
  return page
}

// Pointer movement across a row changes the featured copy without
// replacing the cards under the pointer or resetting keyboard focus.
function showFeatured(layer, shop) {
  const item = shop.cards[shop.selected - shop.start]
  if (!item) return
  const title = layer.querySelector('.shopCopy h3')
  const facts = layer.querySelector('.shelfFacts span')
  const status = layer.querySelector('.shelfFacts b')
  const state = item.status || ''
  const changed = status.textContent !== state
  if (changed) {
    status.replaceChildren()
    if (state) status.append(icon(item.symbol), state)
    status.classList.toggle('upgrade', ['update', 'lock'].includes(item.symbol))
  }
  if (setText(facts, item.facts) || changed) fitLabel(facts, 75)
  if (setText(title, item.label)) fitLabel(title, 60)
  setText(layer.querySelector('.shopCopy p'), item.description)
  const counter = layer.querySelector('.shelfNavigation .byline')
  if (counter) setText(counter, (shop.selected + 1) + ' / ' + shop.total)
  const wish = layer.querySelector('.titleBar .wish')
  wish.setAttribute('aria-label', item.saved ? 'Remove from Wishlist' : 'Add to Wishlist')
  wish.setAttribute('aria-pressed', item.saved)
  const save = layer.querySelector('.shopHints [data-action=details]')
  if (save) save.setAttribute('aria-label', wish.getAttribute('aria-label'))
  if (shop.total > 5) {
    layer.querySelector('.shelfNavigation [data-action=left]').disabled = !shop.selected
    layer.querySelector('.shelfNavigation [data-action=right]').disabled = shop.selected + 1 === shop.total
  }
}

function fitShopText(layer) {
  const story = layer.querySelector('.shopStory')
  if (!story) return
  for (const node of story.querySelectorAll('.introduction h3')) fitLabel(node, 58, true)
  for (const node of story.querySelectorAll('.introduction p')) fitLabel(node, 83, true)
  for (const node of story.querySelectorAll('.storeCard b')) fitLabel(node, 72, true)
  for (const node of story.querySelectorAll('.selectorButton span')) fitLabel(node, 80)
  for (const node of story.querySelectorAll('.shelfFacts span')) fitLabel(node, 75)
  for (const node of story.querySelectorAll('.shopCopy h3, .shelfNavigation h3')) fitLabel(node, 60)
  for (const node of story.querySelectorAll('.shopCaption b')) fitLabel(node, 78)
  for (const node of story.querySelectorAll('.listingAction span')) fitLabel(node, 76)
  for (const node of story.querySelectorAll('.listingTitle h3')) fitLabel(node, 66, true)
  for (const node of story.querySelectorAll('.readerHead h3')) fitLabel(node, 62)
  for (const node of story.querySelectorAll('.shopText p')) {
    node.style.removeProperty('--line-scale')
    fitLabel(node, 57)
    // Some fallback glyphs stop shrinking before the font does. Keep the
    // reader's page breaks and scale just the remaining overlong lines.
    const width = node.clientWidth
    if (width && node.scrollWidth > width) {
      node.style.setProperty('--line-scale', String((width - 1) / (node.scrollWidth + 1)))
    }
  }
  for (const node of story.querySelectorAll('.wishRow b')) fitLabel(node, 75, true)
  for (const node of story.querySelectorAll('.wishPublisher')) fitLabel(node, 80, true)
  for (const node of story.querySelectorAll('.managedSource b, .sourceIdentity h3, .sourceOrigin')) fitLabel(node, 70, true)
  for (const node of story.querySelectorAll('.sourceStatus')) fitLabel(node, 80)
}

function shopHint(action, key, title) {
  const hint = button(action, '', '', true)
  hint.append(element('kbd', '', key), element('span', '', title))
  return hint
}

function toolbarHints(hints, { pad, tool, music }, saved, shelf) {
  const label = { music: music ? 'Mute music' : 'Play music', wish: saved ? 'Remove from wishlist' : 'Add to wishlist',
    refresh: 'Refresh', back: shelf ? 'Switch shop' : 'Back' }
  hints.append(shopHint('right', '←→', 'Shop options'), shopHint('down', '↓', shelf ? 'Shelves' : 'Listing'),
    shopHint('back', pad ? 'B' : 'Esc', 'Back'), shopHint('select', pad ? 'A' : '↵', label[tool]))
}

function focusShopTool(layer, tool) {
  const controls = { music: '[data-action=click-shopMute]', wish: '.wish',
    refresh: '[data-action=click-checkShop]', back: '[data-action=click-shopBack]' }
  const button = layer.querySelector('.titleBar ' + controls[tool])
  if (!button || button.disabled) return
  markSelection(layer)
  button.classList.add('current')
  button.setAttribute('aria-current', 'true')
  return button
}

function shopBack(direct, tool) {
  const back = button(tool ? 'click-shopBack' : 'back', '', 'pill', direct)
  back.append(icon('chevronLeft'), element('span', '', 'Back'))
  return back
}

function discoverLink() {
  const discover = button('click-discover', '', 'discover', true)
  discover.append(icon('compass'), element('span', '', 'Discover'))
  discover.title = 'View all shops'
  return discover
}

function shopManager({ manager, title, detail, text, rows }) {
  // Keep subscription controls independent from a shop’s artwork and colors.
  const { page, view, bar } = market({}, title)
  const { total, index, start, pad, sources, origin, identity, revision, warning, trust, approved } = manager
  const actions = rows.filter(item => item.key !== 'back')
  const actionable = actions.some(item => !item.disabled)
  page.classList.add('shopStory', 'managePage')
  bar.prepend(discoverLink())
  bar.append(shopBack(actionable))
  const body = element('div', 'shopManager')
  const columns = element('div', 'sourceColumns')
  if (total) {
    const list = element('div', 'sourceList')
    list.setAttribute('role', 'group')
    list.setAttribute('aria-label', 'Saved shops')
    for (const [i, item] of sources.entries()) {
      const source = button('click-' + item.key, '', 'managedSource', true)
      source.setAttribute('aria-pressed', i + start === index)
      source.append(item.logo ? picture(item.logo) : icon('store'), element('b', '', item.name))
      if (i + start === index) source.append(icon('installedGame'))
      if (item.missing) source.setAttribute('aria-description', 'Catalog unavailable')
      list.append(source)
    }
    if (total > 4) {
      const controls = element('div', 'sourceControls')
      controls.append(verticalArrow('up', 'Previous shop', index <= 0), shopCount(index, total),
        verticalArrow('down', 'Next shop', index + 1 === total))
      list.append(controls)
    }
    const copy = element('div', 'sourceIdentity')
    copy.setAttribute('aria-live', 'polite')
    copy.append(element('h3', '', detail || 'Shop unavailable'))
    const address = element('p', 'sourceOrigin', origin)
    address.dir = 'ltr'
    address.title = origin
    copy.append(address)
    if (identity) copy.append(element('p', 'sourceRecord', identity))
    if (revision) copy.append(element('p', 'sourceRecord', revision))
    if (warning) copy.append(element('p', 'sourceWarning', warning))
    if (trust) {
      const label = element('div', 'sourceStatus')
      label.append(icon(rows.find(item => item.key === 'gameTrust').checked ? 'installedGame' : 'shield'),
        element('span', '', trust))
      copy.append(label)
    }
    if (approved) {
      const label = element('div', 'sourceStatus')
      label.append(icon('pad'), element('span', '', 'Individual controller approvals enabled'))
      copy.append(label)
    }
    copy.append(element('p', 'sourceNote', manager.note))
    columns.append(list, copy)
  } else {
    columns.classList.add('emptySources')
    columns.append(icon('store'), element('h3', '', 'No shops yet'),
      element('p', '', 'Add a shop to find games and controller profiles in Discover.'))
  }
  const controls = element('div', 'sourceActions')
  const symbols = { githubShop: 'plus', addLocalShop: 'folder', refreshLocalShop: 'refresh', refresh: 'refresh',
    catalogChecks: 'refresh', sourceChanges: 'update', gameTrust: 'shield', pkgEnable: 'pad', pkgDisable: 'pad',
    removeGallery: 'minusCircle', removePublicShop: 'minusCircle', removeLocalShop: 'minusCircle' }
  for (const item of actions) {
    const control = button(item.key, '', 'listingAction')
    control.disabled = item.disabled
    control.title = item.value || item.label
    if (item.value) control.setAttribute('aria-description', item.value)
    if (item.checked !== undefined) {
      control.setAttribute('role', 'checkbox')
      control.setAttribute('aria-label', 'Trust shop for games')
      control.setAttribute('aria-checked', item.checked)
    }
    control.append(icon(item.disabled ? 'lock' : symbols[item.key] || 'compass'), element('span', '', item.label))
    controls.append(control)
  }
  body.append(columns, element('p', 'sourceInstructions', text), controls)
  const hints = element('div', 'shopHints')
  hints.classList.toggle('pad', pad)
  hints.append(element('span', 'shopMessage'))
  if (total > 1) hints.append(shopHint('down', '↑↓', 'Shop'))
  hints.append(shopHint('back', pad ? 'B' : 'Esc', 'Back'))
  if (actionable) hints.append(shopHint('select', pad ? 'A' : '↵', 'Select'))
  view.append(body, hints)
  return page
}

function managerHelp(layer, { manager, rows, focus }) {
  const item = rows.find(row => row.key === focus)
  const adding = ['githubShop', 'addLocalShop'].includes(focus)
  const hint = adding && manager.capacity && item.value === manager.capacity ? manager.capacity + ' shops' :
    item?.value || (focus === 'removePublicShop' || focus === 'removeGallery' ?
      'Removes trust, pad approvals and automatic checks.' : '')
  const source = manager.sources[manager.index - manager.start]
  const message = layer.querySelector('.shopMessage')
  if (source && !source.missing) catalogMessage(message, manager, hint)
  else setText(message, hint)
}

function wishPanel({ shop, title, detail }) {
  const { page, view, bar } = market({}, title)
  const { total, pad, readOnly } = shop
  page.classList.add('shopStory', 'wishPage')
  bar.firstChild.prepend(icon('heart'))
  bar.prepend(discoverLink())
  bar.append(shopBack(!!total))
  const list = element('div', 'wishList')
  const hints = element('div', 'shopHints')
  hints.classList.toggle('pad', pad)
  hints.append(element('span', 'shopMessage', readOnly ? 'Saved shop preferences unavailable' : 'Private  ·  Available offline'))
  if (!total) {
    list.classList.add('emptyWishes')
    list.append(icon('heart'), element('h3', '', 'Save something for later'),
      element('p', '', 'Use ' + (pad ? 'X' : 'I') + ' or the heart on a listing to keep it here.'))
  } else {
    const heading = element('div', 'wishTitle')
    heading.append(element('h3', '', detail), shopCount(shop.selected, total))
    if (total > 5) heading.append(verticalArrow('up', 'Previous item'), verticalArrow('down', 'Next item'))
    list.append(heading)
    for (const [i, card] of shop.cards.entries()) {
      const row = element('div', 'wishRow')
      const visit = button(card.key, '', 'visitWish')
      visit.append(card.cover ? picture(card.cover) : icon(card.kind === 'controller' ? 'pad' : 'television'),
        element('b', '', card.label))
      if (card.missing) {
        visit.append(element('span', 'wishPublisher unavailable', 'Unavailable'),
          element('span', '', 'Check the original shop'))
      } else {
        const kind = card.kind === 'controller' ? 'Controller' : 'Game'
        visit.append(element('span', 'wishPublisher', card.source),
          element('span', card.installed ? 'wishInstalled' : '', card.installed ? '✓  Installed' : kind), icon('chevronLeft'))
      }
      const remove = button('click-unwish-' + (shop.start + i), '', 'circle wish', true)
      remove.append(icon('heart'))
      remove.setAttribute('aria-label', 'Remove ' + card.label + ' from Wishlist')
      remove.disabled = readOnly
      row.append(visit, remove)
      list.append(row)
    }
    const remove = shopHint('details', pad ? 'X' : 'I', 'Remove')
    remove.disabled = readOnly
    hints.append(shopHint('down', '↑↓', 'Item'), remove)
  }
  hints.append(shopHint('back', pad ? 'B' : 'Esc', 'Back'))
  if (total) hints.append(shopHint('select', pad ? 'A' : '↵', 'Details'))
  view.append(list, hints)
  return page
}

function verticalArrow(action, title, disabled = false) {
  const arrow = button(action, '', 'circle vertical', true)
  arrow.setAttribute('aria-label', title)
  arrow.title = title
  arrow.disabled = disabled
  arrow.append(icon('chevronLeft'))
  return arrow
}

function shopStory(panel) {
  const { store, listing, frame, page: text } = panel
  const { page, view, bar } = market(store.art, store.name)
  page.classList.add('shopStory')
  page.classList.toggle('customArt', !store.official && store.channel !== 'example')
  const heading = bar.firstChild
  if (frame) {
    heading.textContent = panel.title
    bar.classList.add('hiddenTitle')
  } else {
    heading.removeAttribute('id')
    bar.prepend(discoverLink())
    if (store.art.logo) heading.prepend(picture(store.art.logo))
    if (store.official) bar.append(officialBadge())
    if (store.music !== null) bar.append(musicControl(store.music, true))
    if (listing) {
      const wish = button('click-wish', '', 'wish pill', true)
      wish.append(icon('heart'))
      wish.setAttribute('aria-label', listing.saved ? 'Remove from Wishlist' : 'Add to Wishlist')
      wish.setAttribute('aria-pressed', listing.saved)
      wish.disabled = listing.readOnly
      bar.append(wish)
    }
    bar.append(shopBack(!text, store.tool))
  }
  const footer = element('div', 'shopHints')
  const status = element('span', 'shopMessage')
  status.setAttribute('role', 'status')
  footer.append(status)
  const { pad } = store
  footer.classList.toggle('pad', pad)
  if (listing) {
    const issue = panel.rows.find(row => row.disabled && row.value)
    const approval = panel.rows.find(row => row.value === 'Approved for pad')
    status.textContent = listing.limit ? 'Installed TeleOS Universal ' + listing.hostVersion :
      panel.controls || issue?.value || approval?.value ||
      (listing.version ? 'Version ' + listing.version : '')
    if (store.tool) {
      toolbarHints(footer, store, listing.saved, false)
      view.append(footer)
      return { page, view }
    }
    footer.append(shopHint('up', '↑', 'Shop options'))
    const save = shopHint('details', pad ? 'X' : 'I', 'Wishlist')
    save.setAttribute('aria-label', listing.saved ? 'Remove from Wishlist' : 'Add to Wishlist')
    save.disabled = listing.readOnly
    footer.append(save)
  }
  if (listing?.frames.length > 1 || frame?.total > 1) footer.append(shopHint('next', pad ? 'L R' : '[ ]', 'Preview'))
  if (text?.total > 1) footer.append(shopHint('next', '←→', 'Page'))
  footer.append(shopHint('back', pad ? 'B' : 'Esc', 'Back'),
    shopHint('select', pad ? 'A' : '↵', frame ? 'Close preview' : text ? 'Done' : 'Select'))
  view.append(footer)
  return { page, view }
}

function shopCount(index, count) {
  const label = element('span', 'byline', (index + 1) + ' / ' + count)
  label.setAttribute('aria-live', 'polite')
  return label
}

function shopFrames(panel) {
  const { frames, index, controls } = panel.listing
  const count = frames.length
  const gallery = element('div', 'listingGallery')
  if (!count) {
    gallery.classList.add('noFrames')
    gallery.append(panel.cover ? picture(panel.cover) : icon('pad'))
    if (controls) gallery.append(element('p', '', controls))
    return gallery
  }
  const frame = frames[index]
  const enlarge = button('click-enlarge', '', 'enlarge', true)
  enlarge.setAttribute('aria-label', 'Enlarge preview ' + (index + 1) + ' of ' + count)
  const image = element('span')
  image.append(picture(frame.src), icon('expand'))
  enlarge.append(image)
  const strip = element('div', 'thumbnails')
  if (count > 1) strip.append(arrowButton('previous', 'Previous preview', 'circle'))
  const start = Math.max(0, Math.min(index - 1, count - 4))
  for (let i = start; i < Math.min(count, start + 4); i++) {
    const thumb = button('click-thumbnail-' + i, '', 'thumbnail', true)
    thumb.setAttribute('aria-label', 'Preview ' + (i + 1) + ' of ' + count + '. ' + frames[i].caption)
    thumb.setAttribute('aria-pressed', i === index)
    thumb.append(picture(frames[i].src))
    strip.append(thumb)
  }
  strip.append(shopCount(index, count))
  if (count > 1) strip.append(arrowButton('next', 'Next preview', 'circle'))
  gallery.append(enlarge, element('p', 'frameCaption', frame.caption), strip)
  return gallery
}

function shopListing(panel) {
  const { listing } = panel
  const { page, view } = shopStory(panel)
  const body = element('div', 'listingBody')
  const copy = element('div', 'listingCopy')
  copy.classList.toggle('compact', panel.rows.length > 4)
  const title = element('div', 'listingTitle')
  title.append(panel.cover ? picture(panel.cover) : icon('pad'))
  const by = element('div')
  const name = element('h3', '', panel.title)
  name.id = 'panelTitle'
  by.append(name)
  if (listing.developer) by.append(element('p', '', 'By ' + listing.developer))
  title.append(by)
  const facts = element('div', 'listingFacts')
  facts.append(element('b', listing.update ? 'upgrade' : '', listing.state))
  if (listing.facts) facts.append(element('span', '', listing.facts))
  copy.append(title, facts)
  if (panel.text) copy.append(element('p', 'excerpt', panel.text))
  if (listing.limit || listing.requirement) {
    const line = element('div', 'requirement')
    line.classList.toggle('upgrade', !!listing.limit)
    line.append(icon(listing.limit ? 'lock' : 'pad'), element('span', '', listing.limit || listing.requirement))
    copy.append(line)
  }
  const source = element('div', 'listingSource')
  if (panel.address) {
    source.append(element('b', 'upgrade', listing.access))
    const address = element('p', 'developerAddress', panel.address)
    address.dir = 'ltr'
    source.append(address)
  } else if (listing.source) {
    source.append(icon(listing.network ? 'pad' : listing.source === 'Local folder' ? 'folder' : 'link'),
      element('span', '', listing.source))
  }
  const actions = element('div', 'listingActions')
  const symbols = { play: 'startGame', pkgSource: 'shield', pkgInstall: 'update', pkgUpdate: 'update', reviewShop: 'update', site: 'compass',
    shopAbout: 'information', shopPreview: 'photos', shopLog: 'book', log: 'book',
    catalogPreview: 'cycle', catalogStop: 'stop',
    pkgRevoke: 'minusCircle', pkgApprove: 'pad' }
  for (const row of panel.rows) {
    const control = button(row.key, '', 'listingAction')
    control.disabled = row.disabled
    control.title = row.value || row.label
    if (row.value) control.setAttribute('aria-description', row.value)
    const label = row.key === 'site' && panel.address ? 'Developer site…' : row.label
    control.append(icon(row.disabled ? 'lock' : symbols[row.key]), element('span', '', label))
    actions.append(control)
  }
  copy.append(source, actions)
  body.append(copy, shopFrames(panel))
  view.append(body)
  return page
}

function shopMedia(panel) {
  const { page, view } = shopStory(panel)
  const { frame, page: text } = panel
  const media = element('div', 'shopMedia')
  if (frame) {
    const image = button('back', '', 'shopPicture')
    image.setAttribute('aria-label', 'Return to details')
    const img = picture(frame.src)
    img.alt = frame.caption
    image.append(img)
    const controls = element('div', 'viewerControls')
    if (frame.total > 1) controls.append(arrowButton('previous', 'Previous preview', 'circle'))
    controls.append(element('p', 'frameCaption', frame.caption))
    if (frame.total > 1) controls.append(shopCount(frame.index, frame.total), arrowButton('next', 'Next preview', 'circle'))
    const close = button('back', '×', 'circle', true)
    close.setAttribute('aria-label', 'Close preview')
    controls.append(close)
    media.append(image, controls)
  } else {
    media.classList.add('shopReader')
    const head = element('div', 'readerHead')
    const heading = element('h3', '', panel.title)
    heading.id = 'panelTitle'
    head.append(heading)
    if (text.total > 1) head.append(arrowButton('previous', 'Previous page', 'circle', !text.index),
      shopCount(text.index, text.total), arrowButton('next', 'Next page', 'circle', text.index === text.total - 1))
    const lines = element('div', 'shopText')
    for (const line of text.lines) lines.append(element('p', '', line))
    media.append(head, lines)
  }
  view.append(media)
  return page
}
