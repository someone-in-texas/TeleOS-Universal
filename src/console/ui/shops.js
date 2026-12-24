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

function musicControl(playing, direct = false) {
  const music = button(direct ? 'click-shopMute' : 'shopMute', '', 'pill', direct)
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
    arrowButton('previous', 'Previous shop', 'pill'), arrowButton('next', 'Next shop', 'pill'))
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
  if (shop.wishlist) return wishPanel(panel)
  const { page, view, bar } = market(shop.art, panel.title)
  if (shop.art.logo) bar.prepend(picture(shop.art.logo))
  if (shop.music !== null) bar.append(musicControl(shop.music))
  bar.append(button('wishlist', '♡  Wishlist  ' + shop.wishCount, 'pill'))
  bar.append(button('back', 'Back', 'pill'))
  const shelves = element('div', 'shelves')
  for (const [i, label] of shop.shelves.entries()) {
    const shelf = button('shelf-' + i, label, '', true)
    if (shop.shelf === i) shelf.setAttribute('aria-current', 'true')
    shelves.append(shelf)
  }
  const navigation = element('div', 'shelfNavigation')
  navigation.append(shelves)
  if (shop.shelves.length > 5) {
    navigation.append(arrowButton('previous', 'Previous shelf', 'pill', shop.shelf === 0),
      arrowButton('next', 'Next shelf', 'pill', shop.shelf === shop.shelves.length - 1))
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
  if (!shop.cards.length) cards.append(element('h3', 'empty', 'No listings yet.'))
  const copy = element('div', 'shopCopy')
  copy.append(element('b', 'byline'), element('p'))
  copy.setAttribute('aria-live', 'polite')
  const tail = element('div', 'shopMeta')
  tail.append(element('span', 'source', 'Offline catalog  ·  ' + panel.detail + '  ·  v' + shop.version))
  if (shop.total > 5) tail.append(arrowButton('left', 'Previous listing', 'pill'),
    element('span', 'source', (shop.selected + 1) + ' / ' + shop.total), arrowButton('right', 'Next listing', 'pill'))
  if (shop.total) tail.append(button('details', '♡  Save or remove', 'pill', true))
  view.append(navigation, cards, copy, tail)
  return page
}

function fitShopText(layer) {
  const story = layer.querySelector('.shopStory')
  if (!story) return
  for (const node of story.querySelectorAll('.listingAction span')) fitLabel(node, 76)
  for (const node of story.querySelectorAll('.listingTitle h3')) fitLabel(node, 66, true)
  for (const node of story.querySelectorAll('.readerHead h3')) fitLabel(node, 62)
  for (const node of story.querySelectorAll('.shopText p')) fitLabel(node, 57)
  for (const node of story.querySelectorAll('.wishRow b')) fitLabel(node, 75, true)
  for (const node of story.querySelectorAll('.wishPublisher')) fitLabel(node, 80, true)
}

function shopHint(action, key, title) {
  const hint = button(action, '', '', true)
  hint.append(element('kbd', '', key), element('span', '', title))
  return hint
}

function shopBack(direct) {
  const back = button('back', '', 'pill', direct)
  back.append(icon('chevronLeft'), element('span', '', 'Back'))
  return back
}

function discoverLink() {
  const discover = button('click-discover', '', 'discover', true)
  discover.append(icon('compass'), element('span', '', 'Discover'))
  discover.title = 'View all shops'
  return discover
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
  const heading = bar.firstChild
  if (frame) {
    heading.textContent = panel.title
    bar.classList.add('hiddenTitle')
  } else {
    heading.removeAttribute('id')
    bar.prepend(discoverLink())
    if (store.art.logo) heading.prepend(picture(store.art.logo))
    if (store.official) bar.append(element('span', 'shopBadge', '✓  Official'))
    if (store.music !== null) bar.append(musicControl(store.music, true))
    if (listing) {
      const wish = button('click-wish', '', 'wish pill', true)
      wish.append(icon('heart'))
      wish.setAttribute('aria-label', listing.saved ? 'Remove from Wishlist' : 'Add to Wishlist')
      wish.setAttribute('aria-pressed', listing.saved)
      wish.disabled = listing.readOnly
      bar.append(wish)
    }
    bar.append(shopBack(!text))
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
    const save = shopHint('details', pad ? 'X' : 'I', listing.saved ? 'Remove from wishlist' : 'Save')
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
  const symbols = { play: 'startGame', pkgInstall: 'update', pkgUpdate: 'update', reviewShop: 'update', site: 'compass',
    shopAbout: 'information', shopPreview: 'photos', catalogPreview: 'cycle', catalogStop: 'stop', log: 'book',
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
