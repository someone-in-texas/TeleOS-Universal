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

function photoIcon(key, name, label, disabled) {
  const node = photoAction(key, '', '', disabled)
  node.classList.add('photoIcon')
  node.title = label
  node.setAttribute('aria-label', label)
  node.append(icon(name))
  return node
}

function gridPanel(page, gallery, mac, pad, showPhotos) {
  const heading = titleBar('Gallery', false)
  heading.prepend(icon('photos'))
  if (gallery.total) heading.append(element('b', 'photoCount', String(gallery.total)))
  heading.append(element('span', 'photoSpace'))
  if (gallery.total > 1) {
    const order = element('div', 'photoSort')
    order.append(arrowButton('sortBack', 'Previous sort order', 'photoAction'), element('span', '', gallery.order),
      arrowButton('details', 'Next sort order', 'photoAction'))
    heading.append(element('span', 'sortCaption', 'Sort by'), order)
  }
  if (showPhotos) heading.append(photoIcon('openPhotos', 'folder', mac ? 'Show MyPhotos in Finder' : 'Show MyPhotos in file manager'))
  heading.append(photoIcon('refresh', 'refresh', 'Refresh Gallery', gallery.indexing),
    photoAction('back', 'Home', pad ? 'B' : 'Esc'))
  const grid = element('div', 'photoGrid')
  for (const [index, tile] of gallery.tiles.entries()) {
    const node = button('photo-' + index, '', 'photoTile')
    node.setAttribute('aria-label', [tile.label, tile.date, tile.effect].join(', '))
    if (index === gallery.selected % 6) {
      node.classList.add('current')
      node.setAttribute('aria-current', 'true')
    }
    const frame = thumbnail(tile, 'preview')
    if (tile.effect !== 'Original') frame.append(element('b', 'filterName', tile.effect))
    const copy = element('span', 'photoCaption')
    copy.append(element('b', '', tile.label), element('span', '', tile.date))
    node.append(frame, copy)
    grid.append(node)
  }
  if (!gallery.tiles.length) {
    const empty = element('div', 'noPhotos')
    const art = element('span', 'photoEmptyIcon')
    art.append(icon('camera'))
    empty.append(art, element('h3', '', gallery.indexing ? 'Opening Gallery…' : 'Your screenshots will appear here'))
    if (!gallery.indexing) {
      const shortcut = mac ? '⇧⌘S' : 'Ctrl+Shift+S'
      empty.append(element('p', '', 'Press Capture on your controller or ' + shortcut + ' on your keyboard.\n' +
        'Take a photo in a game or on the TeleOS Home screen.'))
    }
    grid.append(empty)
  }
  const bottom = element('div', 'albumActions')
  const n = gallery.skipped
  const problem = gallery.message || (n ? n + (n === 1 ? ' unrecognized or duplicate file skipped' :
    ' unrecognized or duplicate files skipped') : '')
  if (problem) bottom.append(element('span', 'photoMessage', problem))
  else if (gallery.total) {
    const prompt = pad ? 'Press Capture for a screenshot' : (mac ? '⇧⌘S' : 'Ctrl+Shift+S') + '  Screenshot'
    bottom.append(icon('camera'), element('span', 'photoHint', prompt))
  }
  bottom.append(element('span', 'photoSpace'))
  if (gallery.pages > 1) {
    bottom.append(arrowButton('previous', 'Previous page', 'photoAction photoIcon', gallery.page === 0),
      element('b', '', (gallery.page + 1) + ' / ' + gallery.pages),
      arrowButton('next', 'Next page', 'photoAction photoIcon', gallery.page === gallery.pages - 1),
      element('span', 'photoSpace'))
  }
  if (gallery.total > 1) bottom.append(photoAction('details', 'Sort', pad ? 'X' : 'I'))
  if (gallery.total) bottom.append(photoAction('select', 'View', pad ? 'A' : '↵'))
  page.append(heading, element('hr'), grid, bottom)
}

function photoViewer(page, gallery, pad) {
  const { large, filters, comparing, current, clean, rendering, saving } = gallery
  const filtering = gallery.mode === 'filters'
  const image = button('hideControls', '', 'mainPhoto', true)
  image.setAttribute('aria-label', clean ? 'Show controls' : 'Hide controls')
  image.setAttribute('aria-busy', String(rendering || saving))
  if (large.image) image.append(picture(large.image))
  else if (!rendering) image.append(element('span', 'waiting', gallery.message || 'Photo unavailable'))
  if (rendering || saving) {
    const progress = element('span', 'photoBusy')
    progress.setAttribute('role', 'status')
    progress.setAttribute('aria-label', saving ? 'Saving copy' : 'Rendering preview')
    image.append(progress)
  }
  if (!filtering || clean) image.classList.add('current')
  if (clean) {
    page.classList.add('clean')
    const hiddenTitle = element('h2', '', large.label)
    hiddenTitle.id = 'panelTitle'
    hiddenTitle.hidden = true
    page.append(hiddenTitle, image)
    return
  }

  const heading = titleBar('', false)
  const title = heading.querySelector('h2')
  const line = element('span', 'viewerTitle')
  line.append(element('span', '', large.label))
  if (large.effect !== 'Original') line.append(element('b', '', large.effect + ' copy'))
  const version = large.originVersion && 'v' + large.originVersion
  const detail = [version, large.date, large.dimensions].filter(Boolean).join('   ·   ')
  title.append(line, element('span', 'viewerDetail', detail))
  if (filtering) {
    const label = element('strong', 'effectName', comparing ? 'Before' : filters[current].effect)
    label.prepend(icon('filters'))
    heading.append(label)
  } else heading.append(element('b', 'photoPosition', (gallery.selected + 1) + ' / ' + gallery.total))
  heading.append(photoAction('back', filtering ? 'Cancel' : 'Gallery', pad ? 'B' : 'Esc'))
  const frame = element('div', 'photoFrame')
  frame.append(image)
  if (filtering || gallery.total > 1) {
    const title = filtering ? 'filter' : 'photo'
    frame.append(arrowButton('left', 'Previous ' + title, 'photoAction photoIcon'),
      arrowButton('right', 'Next ' + title, 'photoAction photoIcon'))
  }
  page.append(heading, frame)
  if (filtering) {
    const strip = element('div', 'filterStrip')
    for (const [index, option] of filters.entries()) {
      const control = button('filter-' + index, '', 'filter')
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
  const hint = filtering ? 'Copies keep the original intact.' : large.game ? 'TeleOS  ' + large.version : ''
  bottom.append(element('span', gallery.message ? 'photoMessage' : 'photoHint', gallery.message || hint))
  bottom.append(element('span', 'photoSpace'))
  bottom.append(photoAction('hideControls', 'Hide controls', pad ? 'Y' : 'H', !large.image))
  if (filtering) bottom.append(photoAction('details', comparing ? 'After' : 'Before', pad ? 'X' : 'I'))
  const primary = filtering ? saving ? 'Saving…' : 'Save a Copy' : 'Filters'
  bottom.append(photoAction('select', primary, pad ? 'A' : '↵', filtering ? !gallery.canSave : !large.image))
  page.append(bottom)
  if (saving) {
    for (const node of page.querySelectorAll('button')) node.disabled = true
  }
}

function photoPanel({ gallery, mac, pad, showPhotos }) {
  const album = element('div', pad ? 'album usingPad' : 'album')
  const page = element('div', 'albumPage ' + gallery.mode)
  if (gallery.mode === 'grid' || !gallery.large) gridPanel(page, gallery, mac, pad, showPhotos)
  else photoViewer(page, gallery, pad)
  album.append(page)
  return album
}
