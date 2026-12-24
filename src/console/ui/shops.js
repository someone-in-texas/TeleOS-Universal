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

function market(art, title) {
  const page = element('div', 'shop')
  const high = matchMedia('(prefers-contrast: more)').matches
  page.style.setProperty('--ice', shopColor(art.accent || '#70F5DE', high ? .8 : .62))
  page.style.setProperty('--shopText', shopColor((!high && art.text) || '#F6FAFF', .82))
  if (art.background) page.append(picture(art.background, 'skyArt'))
  const view = element('div', 'market')
  const bar = titleBar(title, false)
  view.append(bar)
  page.append(view)
  return { page, view, bar }
}

function musicControl(playing) {
  const music = button('shopMute', '', 'pill')
  music.append(icon(playing ? 'volume' : 'muted'))
  music.title = (playing ? 'Mute' : 'Unmute') + ' shop music  ·  M'
  music.setAttribute('aria-label', 'Shop music')
  music.setAttribute('aria-pressed', playing)
  return music
}

function shopSelector(panel) {
  const { selector } = panel
  const { art, index, count, stores, unread, readOnly } = selector
  const { page, view, bar } = market(art, 'Discover')
  page.classList.add('storefront')
  const row = key => panel.rows.find(item => item.key === key)
  bar.prepend(icon('compass'))
  if (row('shopMute')) bar.append(musicControl(row('shopMute').value === 'On'))
  bar.append(button('wishlist', '♡  Wishlist  ' + row('wishlist').value, 'pill'),
    button('shops', 'Manage Shops', 'pill'), button('back', 'Back', 'pill'))

  const intro = element('div', 'introduction')
  intro.setAttribute('aria-live', 'polite')
  const label = element('div', 'publisher')
  if (art.logo) label.append(picture(art.logo))
  label.append(element('span', '', panel.detail))
  if (unread) label.append(element('b', 'byline', selector.reminders ? '✦  New arrivals' : '✦  Unread'))
  intro.append(label, element('h3', '', panel.title), element('p', '', panel.text))
  const controls = element('div', 'storeControls')
  const notify = row('notifications')
  const alerts = button('notifications', notify.label + '  ·  ' + notify.value, 'pill')
  alerts.setAttribute('aria-pressed', notify.value === 'On')
  const mark = button('markShop', row('markShop').label, 'pill')
  alerts.disabled = mark.disabled = readOnly
  controls.append(button('enterShop', 'Enter shop  →', 'pill'),
    element('span', 'count', count + (count === 1 ? ' listing' : ' listings')), alerts, mark)
  const group = element('div', 'storeHeader')
  group.append(element('h3', '', 'My shops'))
  if (readOnly) group.append(element('span', '', 'Saved shop preferences unavailable'))
  if (stores.length > 3) group.append(element('span', '', (index + 1) + ' / ' + stores.length),
    button('previous', '‹', 'pill', true), button('next', '›', 'pill', true))
  const list = element('div', 'storeList')
  const start = Math.max(0, Math.min(index - 1, stores.length - 3))
  for (let i = start; i < Math.min(stores.length, start + 3); i++) {
    const item = stores[i]
    const tile = button('store-' + i, '', 'storeCard')
    if (item.background) tile.append(picture(item.background, 'tileBackdrop'))
    if (item.logo) tile.append(picture(item.logo, 'tileLogo'))
    const body = element('div')
    const origin = item.verified ? 'Verified Gallery' : item.channel === 'example' ? 'Local example' :
      item.channel === 'public' ? 'Public GitHub shop' :
        item.channel === 'local' ? item.saved ? 'Saved catalog' : 'Local project' : 'Included catalog'
    body.append(element('b', '', item.name), element('p', '', origin + '  ·  v' + item.version))
    tile.append(body)
    if (item.unread) {
      const badge = element('span', 'byline', '✦')
      badge.setAttribute('aria-label', 'Unread')
      tile.append(badge)
    }
    list.append(tile)
  }
  view.append(intro, controls, group, list)
  return page
}

function shopPanel(panel) {
  const { shop } = panel
  const { page, view, bar } = market(shop.art, panel.title)
  if (shop.art.logo) bar.prepend(picture(shop.art.logo))
  if (shop.music !== null) bar.append(musicControl(shop.music))
  if (!shop.wishlist) bar.append(button('wishlist', '♡  Wishlist  ' + shop.wishCount, 'pill'))
  bar.append(button('back', 'Back', 'pill'))
  const shelves = element('div', 'shelves')
  for (const [i, label] of shop.shelves.entries()) {
    const shelf = button('shelf-' + i, label, '', true)
    if (shop.shelf === i) shelf.setAttribute('aria-current', 'true')
    shelves.append(shelf)
  }
  if (shop.wishlist) shelves.append(element('h3', '', 'Saved in this library'))
  const navigation = element('div', 'shelfNavigation')
  navigation.append(shelves)
  if (shop.shelves.length > 5) {
    const prev = button('previous', '‹', 'pill', true), next = button('next', '›', 'pill', true)
    prev.setAttribute('aria-label', 'Previous shelf')
    next.setAttribute('aria-label', 'Next shelf')
    prev.disabled = shop.shelf === 0
    next.disabled = shop.shelf === shop.shelves.length - 1
    navigation.append(prev, next)
    shelves.classList.add('paged')
  }
  const cards = element('div', 'shopRow')
  for (const item of shop.cards) {
    const card = button(item.key, '', 'shopCard')
    if (item.cover) card.append(picture(item.cover))
    else card.append(element('span', 'missingCover', item.label))
    if (item.saved) card.append(element('span', 'heart', '♥'))
    card.append(element('b', '', item.label || item.id))
    if (item.installed) card.append(item.update ? element('span', 'installed available', 'Update to ' + item.update) :
      element('span', 'installed', 'In your library'))
    cards.append(card)
  }
  if (!shop.cards.length) cards.append(element('h3', 'empty', shop.wishlist ? 'Your wishlist is empty.' : 'No listings yet.'))
  const copy = element('div', 'shopCopy')
  copy.append(element('b', 'byline'), element('p'))
  copy.setAttribute('aria-live', 'polite')
  const tail = element('div', 'shopMeta')
  tail.append(element('span', 'source', shop.wishlist ? 'Offline wishlist' :
    'Offline catalog  ·  ' + panel.detail + '  ·  v' + shop.version))
  if (shop.total > 5) tail.append(button('left', '‹', 'pill', true),
    element('span', 'source', (shop.selected + 1) + ' / ' + shop.total), button('right', '›', 'pill', true))
  if (shop.total) tail.append(button('details', shop.wishlist ? 'Remove from Wishlist' : '♡  Save or remove', 'pill', true))
  view.append(navigation, cards, copy, tail)
  return page
}

function shopMedia(panel) {
  const entry = panel.frame || panel.page
  const page = element('div', 'sheet shopMedia')
  page.append(titleBar(panel.title))
  if (panel.frame) {
    const img = picture(entry.src)
    img.alt = entry.caption
    page.append(img, element('p', 'caption', entry.caption))
  } else {
    page.append(element('p', 'shopText', entry.lines.join('\n')))
  }
  const bar = element('div', 'shopMeta')
  const counter = element('span', 'byline', (entry.index + 1) + ' / ' + entry.total)
  counter.setAttribute('aria-live', 'polite')
  bar.append(counter)
  if (entry.total > 1) {
    const prev = button('previous', '‹  Previous', 'pill', true), next = button('next', 'Next  ›', 'pill', true)
    prev.disabled = !!panel.page && !entry.index
    next.disabled = !!panel.page && entry.index === entry.total - 1
    bar.append(prev, next)
  }
  bar.append(button('back', 'Done', 'pill'))
  page.append(bar)
  return page
}
