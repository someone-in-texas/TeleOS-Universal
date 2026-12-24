'use strict'

function photoAction(key, text, hint, disabled = false) {
  const node = button(key, text, 'photoAction', true)
  node.disabled = disabled
  if (hint) node.prepend(element('kbd', '', hint))
  return node
}

function thumbnail(data, className) {
  const frame = element('span', className)
  if (data.image) frame.append(picture(data.image))
  else frame.append(element('span', 'waiting', '…'))
  return frame
}

function gridPanel(page, gallery, mac, pad, showPhotos) {
  const heading = titleBar('Gallery', false)
  heading.prepend(icon('photos'))
  heading.append(element('b', 'photoCount', String(gallery.total)))
  if (showPhotos) {
    const folder = photoAction('openPhotos', '')
    folder.title = mac ? 'Show MyPhotos in Finder' : 'Show MyPhotos in file manager'
    folder.setAttribute('aria-label', folder.title)
    folder.append(icon('folder'))
    heading.append(folder)
  }
  heading.append(photoAction('refresh', 'Refresh', '', gallery.indexing))
  if (gallery.total > 1) {
    const order = element('div', 'photoSort')
    order.append(arrowButton('sortBack', 'Previous sort order', 'photoAction'), element('span', '', gallery.order),
      arrowButton('details', 'Next sort order', 'photoAction'))
    heading.append(order)
  }
  const grid = element('div', 'photoGrid')
  for (const [index, tile] of gallery.tiles.entries()) {
    const node = button('photo-' + index, '', 'photoTile')
    if (index === gallery.selected % 6) {
      node.classList.add('current')
      node.setAttribute('aria-current', 'true')
    }
    const frame = thumbnail(tile, 'preview')
    if (tile.effect !== 'Original') frame.append(element('b', 'filterName', tile.effect))
    const copy = element('span', 'caption')
    copy.append(element('b', '', tile.label), element('span', '', tile.date))
    node.append(frame, copy)
    grid.append(node)
  }
  if (!gallery.tiles.length) {
    const empty = element('div', 'noPhotos')
    empty.append(icon('photos'), element('h3', '', gallery.indexing ? 'Opening Gallery…' : 'Your screenshots will appear here'))
    if (!gallery.indexing) {
      const shortcut = mac ? '⇧⌘S' : 'Ctrl+Shift+S'
      empty.append(element('p', '', 'Press ' + shortcut + ' on Home or in a game to take a screenshot.'))
    }
    grid.append(empty)
  }
  const bottom = element('div', 'albumActions')
  if (gallery.pages > 1) {
    bottom.append(arrowButton('previous', 'Previous page', 'photoAction', gallery.page === 0),
      element('b', '', (gallery.page + 1) + ' / ' + gallery.pages),
      arrowButton('next', 'Next page', 'photoAction', gallery.page === gallery.pages - 1))
  }
  const n = gallery.skipped
  const problem = gallery.message || (n ? n + (n === 1 ? ' file skipped' : ' files skipped') : '')
  bottom.append(element('span', 'photoMessage', problem))
  if (gallery.total > 1) bottom.append(photoAction('details', 'Sort', pad ? 'X' : 'I'))
  bottom.append(photoAction('back', 'Back', pad ? 'B' : 'Esc'))
  if (gallery.total) bottom.append(photoAction('select', 'View', pad ? 'A' : '↵'))
  page.append(heading, grid, bottom)
}

function photoViewer(page, gallery, pad) {
  const { large, filters, comparing, current, clean } = gallery
  const filtering = gallery.mode === 'filters'
  const heading = titleBar(large.label, false)
  const title = heading.querySelector('h2')
  title.append(element('span', '', large.date + '  ·  ' + large.dimensions))
  const name = filtering ? comparing ? 'Original' : filters[current].effect : large.effect
  if (filtering || name !== 'Original') heading.append(element('strong', 'effectName', name))
  heading.append(arrowButton('previous', 'Previous photo', 'photoAction'),
    element('b', '', (gallery.selected + 1) + ' / ' + gallery.total), arrowButton('next', 'Next photo', 'photoAction'))
  const image = button('hideControls', '', 'mainPhoto', true)
  image.setAttribute('aria-label', clean ? 'Show controls' : 'Hide controls')
  if (large.image) image.append(picture(large.image))
  else image.append(element('span', 'waiting', gallery.message || 'Opening photo…'))
  if (!filtering) image.classList.add('current')
  if (clean) {
    page.classList.add('clean')
    const hiddenTitle = element('h2', '', large.label)
    hiddenTitle.id = 'panelTitle'
    hiddenTitle.hidden = true
    page.append(hiddenTitle, image)
    return
  }
  page.append(heading, image)
  if (filtering) {
    const strip = element('div', 'filterStrip')
    for (const [index, option] of filters.entries()) {
      const control = button('filter-' + index, '', 'filter')
      control.disabled = gallery.saving
      control.append(thumbnail(option, 'filterThumb'), element('span', '', option.effect))
      if (index === current) {
        control.classList.add('current')
        control.setAttribute('aria-current', 'true')
      }
      strip.append(control)
    }
    page.append(strip)
  }
  const bottom = element('div', 'albumActions')
  const hint = filtering ? 'Copies keep the original intact.' : 'TeleOS  ' + large.version
  bottom.append(element('span', gallery.message ? 'photoMessage' : 'photoHint', gallery.message || hint))
  bottom.append(photoAction('hideControls', 'Hide controls', pad ? 'Y' : 'H', !large.image))
  if (filtering) bottom.append(photoAction('details', comparing ? 'Show filter' : 'Compare', pad ? 'X' : 'I'))
  bottom.append(photoAction('back', 'Back', pad ? 'B' : 'Esc', gallery.saving))
  const primary = filtering ? gallery.saving ? 'Saving…' : 'Save a Copy' : 'Filters'
  bottom.append(photoAction('select', primary, pad ? 'A' : '↵', filtering ? !gallery.canSave : !large.image))
  page.append(bottom)
}

function photoPanel({ gallery, mac, pad, showPhotos }) {
  const album = element('div', 'album')
  const page = element('div', 'albumPage ' + gallery.mode)
  if (gallery.mode === 'grid' || !gallery.large) gridPanel(page, gallery, mac, pad, showPhotos)
  else photoViewer(page, gallery, pad)
  album.append(page)
  return album
}
