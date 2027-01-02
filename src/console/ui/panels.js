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

function arrowButton(key, title, className, disabled = false) {
  const backward = ['previous', 'left', 'sortBack'].includes(key)
  const node = button(key, backward ? '‹' : '›', className, true)
  node.title = title
  node.setAttribute('aria-label', title)
  node.disabled = disabled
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

function volumeControl(choice, value) {
  const group = element('div', 'volumeRow')
  const adjust = (key, label, symbol) => {
    const step = button('click-' + key, '', 'volumeStep', true)
    step.setAttribute('aria-label', label)
    step.title = label
    step.append(icon(symbol))
    return step
  }
  const level = element('span', 'value', value)
  // The focused button already announces this value. A second live
  // region repeats it whenever any other setting changes.
  level.setAttribute('aria-hidden', 'true')
  choice.setAttribute('aria-label', 'Home music, ' + value)
  group.append(choice, adjust('quieter', 'Quieter', 'minusCircle'), level, adjust('louder', 'Louder', 'plusCircle'))
  return group
}

function panelRows(panel) {
  const list = element('div', 'choices')
  const icons = new Map(Object.entries({
    power: 'power', confirmQuit: 'power', library: 'grid', controllers: 'pad', keys: 'keys', test: 'testButtons',
    types: 'layers', gallery: 'photos', stats: 'bars', gameStats: 'bars', shop: 'compass',
    settings: 'gear', add: 'plus', music: 'music', chimes: 'volume', full: 'expand', tvScale: 'television',
    fullAtLaunch: 'expand', reduced: 'motion', haptics: 'haptic', shops: 'shield', updates: 'update',
    help: 'question', website: 'link', consoleLog: 'book', log: 'book', updCheck: 'refresh', updHelp: 'information',
    teleosUpdates: 'update', noticeCheck: 'refresh', noticeAutomatic: 'calendar', noticeEnable: 'checkmark',
    noticeNews: 'book', noticeHelp: 'question', noticeGuide: 'link', noticeSource: 'link',
    updIssues: 'folder', updRecover: 'caution', about: 'information',
    play: 'startGame', go: 'goHome', mark: 'envelope', revealGame: 'folder', close: 'closeGame',
    confirmClose: 'closeGame', confirmSwitch: 'closeGame', getMac: 'link', continue: 'checkmark',
    manual: 'addFolder', chooseGame: 'folder', chooseGames: 'folder', reviewGames: 'layers', reviewAgain: 'refresh',
    chooseProfile: 'folder', installProfile: 'importFile', githubGame: 'link', githubProfile: 'link', githubShop: 'link',
    forgetGame: 'minusCircle', back: 'returnArrow', profileIssues: 'caution',
    updDecline: 'minusCircle', updSources: 'link', updDaily: 'calendar', updLogin: 'accessKey', updCopy: 'copy', updStop: 'stop', updInstall: 'update',
    updPrevious: 'folder', updOriginal: 'folder', updHide: 'visibility', updMute: 'bell',
    paired: 'pair', bluetooth: 'adjust', search: 'antenna', refreshPairs: 'refresh', order: 'swap',
    refreshTypes: 'refresh', openProfiles: 'folder', importProfile: 'importFile', lights: 'light',
    gameCalendar: 'calendar', refresh: 'cycle', catalogChecks: 'update', catalogDaily: 'calendar',
    catalogOnce: 'cycle', catalogPreview: 'cycle', catalogStop: 'stop', pkgUpdate: 'update', pkgInstall: 'plus'
  }))
  for (const row of panel.rows) {
    const choice = button(row.key, '', 'choice')
    choice.disabled = row.disabled
    if (row.busy) choice.setAttribute('aria-busy', 'true')
    if (row.github) {
      choice.classList.add('githubLink')
      choice.append(icon('link'))
      choice.title = 'Open on GitHub'
    } else if (typeof row.checked === 'boolean') {
      choice.setAttribute('role', 'checkbox')
      choice.setAttribute('aria-checked', String(row.checked))
      const box = element('span', 'sourceCheck', row.checked ? '✓' : '')
      box.setAttribute('aria-hidden', 'true')
      choice.append(box)
    } else if (row.packageKind) {
      choice.append(icon(row.offer ? 'availableUpdate' : row.packageKind === 'game' ? 'videoGame' : 'emptyPad'))
      choice.title = [row.label, row.detail, row.value].join(' — ')
      choice.classList.toggle('hasUpdate', !!row.notice)
    } else if (Number.isInteger(row.seat)) {
      choice.dataset.seat = row.seat
      choice.append(icon(row.lights || row.key.startsWith('pair-') ? 'pad' : 'emptyPad'))
    } else if (row.key.startsWith('pair-') || row.key.startsWith('profile-')) choice.append(icon(row.personal ? 'emptyPad' : 'pad'))
    else if (row.key === 'back' && (row.label === 'Done' || panel.key === 'order')) choice.append(icon('checkmark'))
    else if (row.key.startsWith('sleep-')) choice.append(icon('moon'))
    else if (row.key.startsWith('light-')) choice.append(icon('light'))
    else if (row.thumbnail) choice.append(picture(row.thumbnail, 'saveThumbnail'))
    else if (row.cover) choice.append(picture(row.cover))
    else if (row.key.startsWith('saves-')) choice.append(icon(({
      'saves-all':'grid','saves-import':'importFile','saves-gallery':'photos','saves-history':'calendar',
      'saves-storage':'folder','saves-removed':'layers','saves-export':'copy','saves-backup':'shield'
    })[row.key] || 'saveDisk'))
    else if (row.key.startsWith('progress-')) choice.append(icon(row.danger ? 'caution' : row.desktopOnly ? 'keys' :
      ({photos:'photos',history:'calendar',info:'information',storage:'layers',game:'videoGame'})[row.icon] || 'saveDisk'))
    else if (row.key.startsWith('libraryGame')) choice.append(icon('pad'))
    else if (row.key.startsWith('found-')) choice.append(icon('videoGame'))
    else if (row.key.startsWith('missing-')) choice.append(icon('caution'))
    else if (row.key.startsWith('installLocal-')) choice.append(icon('addFolder'))
    else if (row.key.startsWith('confirmForget-')) choice.append(icon('minusCircle'))
    else if (row.key.startsWith('startOffline-')) choice.append(icon('startGame'))
    else if (row.key.startsWith('connectOnce-')) choice.append(icon('link'))
    else if (row.key.startsWith('confirmPower-')) choice.append(icon('power'))
    else if (row.key.startsWith('updEnable-')) choice.append(icon('checkmark'))
    else if (row.key.startsWith('noticeLater-')) choice.append(icon('moon'))
    else if (icons.has(row.key)) choice.append(icon(icons.get(row.key)))
    else choice.append(element('i', 'bullet'))
    if (row.danger || row.key.startsWith('confirm') || ['removeLocalShop', 'removePublicShop', 'removeGallery'].includes(row.key)) {
      choice.classList.add('danger')
    }
    if (row.detail || (row.key.startsWith('pair-') && Number.isInteger(row.seat))) {
      choice.classList.toggle('twoLines', !!row.detail)
      choice.append(padTitle(row))
    } else if (row.unread) {
      const label = element('span', 'libraryLabel')
      label.append(element('span', 'name', row.label), element('span', 'unread'))
      choice.append(label)
      choice.setAttribute('aria-label', [row.label, 'Updated', row.value].filter(Boolean).join(', '))
    } else choice.append(element('span', 'name', row.label))
    if (row.key === 'music') {
      list.append(volumeControl(choice, row.value))
      continue
    }
    if (row.value) {
      const value = element('span', 'value', row.value)
      if (row.value === 'On' || row.value === 'Off') {
        choice.setAttribute('aria-pressed', row.value === 'On' ? 'true' : 'false')
      }
      if (row.key === 'updates' && row.value !== 'GitHub') choice.classList.add('hasUpdate')
      choice.append(value)
    } else if (row.desktopOnly) {
      const hint = icon('desktopWindow')
      hint.classList.add('desktopHint')
      choice.title = 'Use a mouse or keyboard in windowed mode'
      choice.setAttribute('aria-description', choice.title)
      choice.append(hint)
    } else if (!row.github && !row.readOnly && !row.disabled && row.checked === undefined) {
      const tail = element('span', 'arrow', '›')
      tail.setAttribute('aria-hidden', 'true')
      choice.append(tail)
    }
    list.append(choice)
  }
  return list
}

function shortcutPanel(panel) {
  const icons = { home: 'goHome', hide: 'hiddenEye', controllers: 'pad', shops: 'compass',
    settings: 'gear', fullScreen: 'expand' }
  const view = element('div', 'sheet shortcuts' + (panel.mac ? '' : ' wideKeys'))
  view.append(titleBar(panel.title))
  const help = element('div', 'keyHelp')
  const hint = element('p', panel.recording ? 'listening' : '', panel.detail)
  hint.setAttribute('role', 'status')
  const note = element('p', panel.error ? 'conflict' : '', panel.error || panel.help)
  if (panel.error) note.setAttribute('role', 'alert')
  help.append(hint, note)
  view.append(help)
  const choices = element('div', 'choices')
  let group
  for (const row of panel.rows) {
    const node = button(row.key, '', row.auxiliary ? 'auxiliary' : 'choice')
    node.disabled = row.disabled
    if (row.auxiliary) {
      const clear = row.key.startsWith('clear-')
      node.classList.add(clear ? 'clearKey' : 'restoreKey')
      node.append(icon(clear ? 'deleteKey' : 'refresh'))
      node.title = clear ? 'Clear ' + row.value + ' shortcut' : 'Restore ' + row.value
      node.setAttribute('aria-label', node.title)
    } else {
      group = element('div', 'binding')
      choices.append(group)
      const name = element('span', 'name', row.label)
      if (row.key === 'restoreShortcuts') {
        node.classList.add('restoreKey')
        node.append(icon('refresh'), name)
        if (row.value) node.append(element('span', 'value', row.value))
        else {
          const indicator = element('span', 'arrow', '›')
          indicator.setAttribute('aria-hidden', 'true')
          node.append(indicator)
        }
      } else {
        const action = row.key.slice('bind-'.length)
        const recording = action === panel.recording
        if (recording) node.classList.add('recording')
        node.append(icon(icons[action]), name, element('kbd', '', row.value))
        node.title = recording ? 'Cancel recording for ' + row.label : 'Change ' + row.label + ' shortcut'
        node.setAttribute('aria-label', recording ? node.title : node.title + ', ' + row.value)
      }
    }
    group.append(node)
  }
  view.append(choices)
  return view
}

function guidePanel(panel) {
  const view = element('div', 'sheet guide')
  view.append(titleBar(panel.title))
  const list = element('dl')
  for (const [name, instruction] of panel.guide) {
    list.append(element('dt', '', name), element('dd', '', instruction))
  }
  view.append(list, panelRows(panel))
  return view
}

// Keep the navigation buttons mounted on focus changes. Keyboard, pad and
// pointer selection update one live article, without fetching a web page.
function developerLog(panel) {
  const view = element('div', 'settingsScreen developerLog')
  const title = titleBar(panel.title, false)
  title.classList.add('settingsTitle')
  title.prepend(icon('book'))
  title.append(element('span', '', 'Help & About'))
  const list = element('nav', 'settingsRail releases')
  list.setAttribute('aria-label', 'TeleOS versions')
  panel.rows.forEach(({ key, label }, index) => {
    const { date, edition, build } = panel.releases[index]
    const item = button(key, '', 'releaseItem')
    item.setAttribute('aria-controls', 'releasePage')
    item.setAttribute('aria-label', [label, edition, 'Build ' + build, index ? date : 'Current build'].filter(Boolean).join(', '))
    const text = element('span', '', label)
    text.append(element('small', '', index ? date || 'Build ' + build : 'Current build'))
    const arrow = element('span', 'arrow', '›')
    arrow.setAttribute('aria-hidden', 'true')
    item.append(icon(index ? 'calendar' : 'update'), text, arrow)
    list.append(item)
  })
  const page = element('article', 'settingsPage releasePage')
  page.id = 'releasePage'
  page.setAttribute('aria-live', 'polite')
  page.setAttribute('aria-atomic', 'true')
  const hints = element('div', 'settingsHints releaseHints')
  const done = button('back', 'Done', 'releaseDone', true)
  done.prepend(icon('checkmark'))
  hints.append(element('span', '', panel.pad ? '↑ ↓   Choose a release    ·    L / R   Skip five' :
    '↑ ↓   Choose a release    ·    Click a version to read its notes'), done)
  view.append(title, list, page, hints)
  return view
}

function showRelease(layer, panel) {
  const index = panel.rows.findIndex(row => row.key === panel.focus)
  const page = layer.querySelector('.releasePage')
  if (index < 0 || page.dataset.key === panel.focus) return
  page.dataset.key = panel.focus
  const { edition, build, date, changes, detail } = panel.releases[index]
  const heading = element('header')
  heading.append(element('h3', '', panel.rows[index].label), element('span', '', 'Build ' + build))
  const bullets = element('ul')
  for (const change of changes) bullets.append(element('li', '', change))
  const footer = element('footer')
  footer.append(element('span', '', [edition, index ? date : 'Installed version'].filter(Boolean).join('  ·  ')),
    element('span', '', (index + 1) + ' of ' + panel.rows.length))
  page.replaceChildren(heading, bullets)
  if (detail) page.append(element('p', '', detail))
  page.append(footer)
  page.scrollTop = 0
}

function recordPanel(panel) {
  const { record } = panel
  const view = element('div', 'sheet record')
  const bar = titleBar(panel.title)
  bar.querySelector('h2').title = panel.title
  const summary = element('div', 'recordSummary')
  if (panel.cover) summary.append(picture(panel.cover))
  const totals = element('dl')
  for (const [value, label] of [[record.total, 'Total play time'], [record.days, 'Days played']]) {
    const metric = element('div')
    metric.append(element('dt', '', label), element('dd', '', value))
    totals.append(metric)
  }
  const dates = element('dl')
  for (const [label, value] of [['First played', record.first], ['Last played', record.last], ['Most played', record.peak]]) {
    dates.append(element('dt', '', label), element('dd', '', value))
  }
  summary.append(totals)
  view.append(bar, summary, dates)
  if (panel.controls) view.append(element('p', 'instructions', panel.controls))
  view.append(panelRows(panel))
  return view
}

function orderControl(label) {
  const order = element('div', 'orderControl')
  for (const [key, name, title] of [['previous', '‹', 'Previous order'], ['next', label, 'Sort by ' + label],
    ['next', '›', 'Next order']]) {
    const choice = button(key, name, '', true)
    choice.setAttribute('aria-label', title)
    order.append(choice)
  }
  return order
}

function repositoryPanel(panel) {
  const view = element('section', 'sheet repositoryEntry')
  const label = element('label', 'byline', panel.addressLabel)
  const input = element('input')
  input.type = 'text'
  input.id = label.htmlFor = 'repositoryURL'
  input.placeholder = 'https://github.com/owner/project'
  input.autocomplete = 'off'
  input.autocapitalize = 'none'
  input.spellcheck = false
  input.maxLength = 240
  input.dir = 'ltr'
  input.setAttribute('autocorrect', 'off')
  const hint = element('p', 'instructions', panel.text)
  hint.id = 'repositoryHint'
  input.setAttribute('aria-describedby', hint.id)
  if (panel.invalid) {
    input.setAttribute('aria-invalid', 'true')
    hint.setAttribute('role', 'alert')
  }
  const actions = element('div', 'repositoryActions')
  const cancel = button('back', 'Cancel', '', true)
  const review = element('button', 'reviewAddress', 'Review Address')
  const submit = () => window.consoleMenu.reviewAddress(panel.editor, input.value)
  review.addEventListener('click', event => {
    event.stopPropagation()
    submit()
  })
  input.addEventListener('keydown', event => {
    if (event.isComposing || event.repeat || event.altKey || event.metaKey || event.ctrlKey ||
        event.key !== 'Enter') return
    event.preventDefault()
    submit()
  })
  // Preserve keyboard access inside this editor while the shelf is inert.
  view.addEventListener('keydown', event => {
    if (event.key !== 'Tab' || event.altKey || event.metaKey || event.ctrlKey) return
    const nodes = [...view.querySelectorAll('button,input')]
    const index = nodes.indexOf(document.activeElement)
    event.preventDefault()
    nodes[(index + (event.shiftKey ? -1 : 1) + nodes.length) % nodes.length].focus()
  })
  actions.append(cancel, review)
  view.append(titleBar(panel.title), label, input, hint, actions)
  return view
}

function gameHeading(panel) {
  const game = panel.heading
  const block = element('div', 'gameInfo')
  const row = element('div', 'gameHeading')
  if (game.cover) row.append(picture(game.cover))
  const text = element('div', 'gameMetadata')
  if (game.unread) {
    const tag = element('span', 'gameUpdate')
    tag.append(element('span', 'unread'), 'Unread update')
    text.append(tag)
  }
  const byline = element('strong', '', game.byline)
  byline.title = game.byline
  text.append(byline)
  if (game.release) text.append(element('span', 'gameRelease', game.release))
  text.append(game.last ? element('span', 'gameLast', 'Last played ' + game.last)
    : element('span', 'gameNew', 'New  ·  Never played'))
  row.append(text)
  block.append(row)
  if (panel.text) block.append(element('p', '', panel.text))
  if (panel.controls) block.append(element('p', '', panel.controls))
  return block
}

function scrollCompatibility(direction) {
  const info = document.querySelector('[data-panel="compatibility"] .description')
  if (info) info.scrollTop += direction * info.clientHeight * .85
}

function checkResults(groups) {
  const grid = element('div', 'checkResults')
  for (const [heading, rows] of groups) {
    const section = element('section')
    const list = element('dl')
    for (const [name, value] of rows) {
      const pair = element('div')
      pair.append(element('dt', '', name), element('dd', value, value))
      list.append(pair)
    }
    section.append(element('h3', '', heading), list)
    grid.append(section)
  }
  return grid
}

function sourceSummary(model) {
  const section = element('section', 'sourceSummary')
  const owner = element('p', 'sourceOwner')
  owner.append(element('bdi', '', model.name), element('span', '', '  ·  ' + model.owner))
  section.append(owner)
  const grid = element('div', 'sourcePair')
  for (const point of model.points) {
    const card = element('section', 'sourceEndpoint')
    const address = element('b', '', point.address)
    const folder = element('span', '', point.folder)
    address.dir = folder.dir = 'ltr'
    card.append(element('h3', '', point.name), address, folder, element('small', '', point.version))
    grid.append(card)
  }
  section.append(grid)
  if (model.reason) {
    const message = element('p', 'sourceQuote')
    const reason = element('bdi', '', '“' + model.reason + '”')
    message.append(element('strong', '', 'From the publisher  '), reason)
    section.append(message)
  }
  if (model.steps > 1) section.append(element('p', 'instructions', model.steps + ' moves in the source history'))
  return section
}

function basicPanel(panel) {
  if (panel.editor) return repositoryPanel(panel)
  if (panel.releases) return developerLog(panel)
  if (panel.guide) return guidePanel(panel)
  if (panel.record) return recordPanel(panel)
  if (panel.key === 'keys') return shortcutPanel(panel)
  const view = element('div', 'sheet')
  const bar = titleBar(panel.title)
  if (panel.summary) view.classList.add('moveSummary')
  if (panel.sourceDetails) view.classList.add('moveDetails')
  view.append(bar)
  if (panel.player) view.append(playerHeader(panel.player))
  if (panel.heading) {
    bar.querySelector('h2').title = panel.title
    view.append(gameHeading(panel))
  } else if (panel.order) {
    const order = element('div', 'libraryOrder')
    order.append(element('span', '', panel.detail + '  ·  ← → Sort'), orderControl(panel.order))
    view.append(order)
    if (panel.issue) view.append(element('p', 'libraryIssue', panel.issue))
  } else if (panel.detail || panel.text || panel.controls || panel.cover) {
    const head = element('div', 'description')
    if (panel.key.startsWith('teleos') || panel.key === 'packageChecks') head.id = 'noticeInstructions'
    if (panel.key === 'compatibility') {
      head.id = 'checkInstructions'
      head.setAttribute('role', 'status')
      head.setAttribute('aria-atomic', 'true')
    }
    if (panel.cover) head.append(picture(panel.cover))
    const body = element('div')
    if (panel.detail) {
      const detail = element('p', 'byline', panel.detail)
      if (['paired', 'controllers', 'order', 'types', 'updates', 'teleosUpdates', 'teleosOffer'].includes(panel.key)) detail.setAttribute('role', 'status')
      body.append(detail)
    }
    if (panel.address) {
      const address = element('p', 'developerAddress', panel.address)
      address.dir = 'ltr'
      body.append(address)
    }
    if (panel.summary) body.append(sourceSummary(panel.summary))
    if (panel.text) body.append(element('p', '', panel.text))
    if (panel.controls) body.append(element('p', 'instructions', panel.controls))
    if (panel.results) body.append(checkResults(panel.results))
    if (panel.report) body.append(element('pre', 'localReport', panel.report))
    if (panel.sources || panel.fields) {
      if (panel.fields) body.append(element('p', 'instructions', 'Scroll or use Page Up and Page Down to review'))
      else body.append(element('p', 'instructions', panel.sources.length + (panel.sources.length === 1
        ? ' source' : ' sources  ·  Scroll or use Page Up and Page Down to review')))
      if (panel.key === 'packageChecks') {
        // Announce the question once, with the list available for separate
        // keyboard review even when hundreds of sources are installed.
        const instructions = element('div')
        instructions.id = head.id
        head.removeAttribute('id')
        instructions.append(...body.childNodes)
        body.append(instructions)
        head.dataset.id = 'checkSources'
        head.setAttribute('role', 'region')
        head.setAttribute('aria-label', 'Update sources')
        head.addEventListener('focus', () => {
          if (!head.classList.contains('current')) press('hover-checkSources')
        })
      }
      const sources = element('ul', 'updateSources')
      for (const item of panel.fields || panel.sources) {
        const source = element('li')
        source.dir = 'ltr'
        source.append(element('b', '', item.title), element('span', '', item.source))
        sources.append(source)
      }
      body.append(sources)
    }
    head.append(body)
    view.append(head)
  }
  view.append(panelRows(panel))
  return view
}

function monthGrid(calendar) {
  const calendarView = element('div', 'calendar')
  const month = element('div', 'month')
  for (const cmd of ['previous', 'next']) {
    const previous = cmd === 'previous'
    const arrow = button(cmd, '', '', true)
    arrow.append(icon('chevronLeft'))
    arrow.setAttribute('aria-label', previous ? 'Previous month' : 'Next month')
    month.append(arrow)
    if (previous) month.append(element('h3', '', calendar.month))
  }
  calendarView.append(month)
  const days = element('div', 'days')
  // Each date already names its weekday. Reading the seven short column
  // headings again joins them into a single word in some screen readers.
  for (const weekday of calendar.weekdays) {
    const heading = element('span', 'weekday', weekday)
    heading.setAttribute('aria-hidden', 'true')
    days.append(heading)
  }
  for (const [i, day] of calendar.data.entries()) {
    const tile = button('day-' + i, String(day.day), 'date', true)
    tile.dataset.date = day.key
    tile.disabled = day.disabled
    tile.setAttribute('aria-label', day.label)
    tile.setAttribute('aria-pressed', String(day.key === calendar.cursor))
    if (day.today) tile.setAttribute('aria-current', 'date')
    tile.classList.toggle('adjacent', !day.inMonth)
    tile.classList.toggle('today', day.today)
    tile.classList.toggle('current', day.key === calendar.cursor)
    if (day.key === calendar.cursor) tile.setAttribute('aria-describedby', 'statFilter statTotal')
    else tile.tabIndex = -1
    if (day.active) {
      tile.style.setProperty('--strength', day.strength)
      tile.append(element('span', '', day.time))
    }
    days.append(tile)
  }
  calendarView.append(days)
  return calendarView
}

function playTotals(calendar) {
  const info = element('div', 'totals')
  const periods = element('div', 'periods')
  for (const [i, period] of calendar.periods.entries()) {
    const option = button('period-' + i, period, '', true)
    option.setAttribute('aria-pressed', String(period === calendar.period))
    periods.append(option)
  }
  const summary = element('div', 'playTotal')
  const byGame = calendar.period === 'Day'
  const count = byGame ? calendar.ranking.length : calendar.activeDays
  const detail = count + (byGame ? ' game' : ' day') + (count === 1 ? '' : 's')
  // Orca can join adjacent inline text into a single number. Present one
  // sentence with full units and leave the compact layout unchanged.
  const spoken = element('span', 'statSpeech', calendar.period + ', ' + calendar.spoken + (count ? ', ' + detail : ''))
  spoken.id = 'statTotal'
  // The date takes focus on a new selection and describes the total.
  // A live region would announce the same total again after every move.
  const heading = element('h3', '', calendar.selected)
  // The calendar already announces this heading in the monthly view.
  if (calendar.selected === calendar.month) heading.setAttribute('aria-hidden', 'true')
  summary.append(heading, spoken, element('strong', '', calendar.total))
  if (count) summary.append(element('span', 'sub', detail))
  for (const item of summary.querySelectorAll('strong, .sub')) item.setAttribute('aria-hidden', 'true')
  const rankings = element('div', 'rankings')
  rankings.setAttribute('role', 'group')
  rankings.setAttribute('aria-label', 'Play time by game')
  const percent = new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 })
  if (!count) rankings.append(element('p', 'sub', calendar.empty))
  for (const entry of calendar.ranking) {
    const row = button('rank-' + entry.index, '', 'rank', true)
    row.setAttribute('aria-pressed', String(calendar.filtered))
    if (entry.focused) row.classList.add('padFocus')
    const share = entry.share < .001 ? 'less than ' + percent.format(.001) : percent.format(entry.share)
    row.setAttribute('aria-label', entry.title + ', ' + entry.spoken + ', ' + share)
    row.title = calendar.filtered ? 'Show all games' : 'Show only ' + entry.title
    const track = element('span', 'track')
    const bar = element('span')
    bar.dataset.color = entry.index % 5
    bar.style.width = entry.share * 100 + '%'
    track.append(bar)
    row.append(entry.cover ? picture(entry.cover) : icon('pad'), element('span', 'name', entry.title),
      element('span', 'time', entry.time), track)
    rankings.append(row)
  }
  info.append(periods, summary, rankings)
  return info
}

// Use one tab stop for the entire calendar. Arrow keys and controller
// movements still belong to the host and change the selected date.
function statsKey(event) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.isComposing) return
  const view = event.currentTarget
  if (event.key === 'Tab') {
    event.preventDefault()
    const order = [...view.querySelectorAll('button:enabled:not([tabindex="-1"])')]
    const index = order.indexOf(document.activeElement)
    const step = event.shiftKey ? -1 : 1
    const next = index < 0 ? view.querySelector('.date.current') : order[(index + step + order.length) % order.length]
    next?.focus()
  } else if (event.key === 'PageDown' || event.key === 'PageUp') {
    event.preventDefault()
    const list = view.querySelector('.rankings')
    const direction = event.key === 'PageDown' ? 1 : -1
    const rows = [...list.querySelectorAll('.rank')]
    const index = rows.indexOf(document.activeElement)
    if (index < 0) list.scrollTop += direction * list.clientHeight * .85
    else if (rows.length > 1) {
      const stride = rows[1].offsetTop - rows[0].offsetTop
      const step = Math.max(1, Math.floor(list.clientHeight / stride) - 1)
      rows[Math.max(0, Math.min(rows.length - 1, index + direction * step))].focus()
    }
  }
}

function statPanel(panel) {
  const { calendar } = panel
  const view = element('div', 'stats')
  view.addEventListener('keydown', statsKey)
  const header = titleBar(panel.title, false)
  header.prepend(icon('bars'))
  const filter = button('filter', '', 'statFilter')
  filter.id = 'statFilter'
  filter.title = 'Cycle through games'
  filter.classList.toggle('filtered', calendar.filtered)
  filter.append(calendar.cover ? picture(calendar.cover) : icon(calendar.filtered ? 'pad' : 'grid'),
    element('span', '', panel.detail), icon('cycle'))
  const back = button('back', calendar.returnTo, 'statReturn', true)
  back.prepend(icon(calendar.returnTo === 'Home' ? 'goHome' : 'chevronLeft'))
  header.append(filter, button('today', 'Today'), back)
  const layout = element('div', 'statBody')
  layout.append(monthGrid(calendar), playTotals(calendar))
  const legend = element('div', 'statLegend')
  legend.setAttribute('aria-hidden', 'true')
  const pad = calendar.pad
  const browsing = calendar.totalsFocused
  const onGame = calendar.ranking.some(entry => entry.focused)
  view.classList.toggle('browsingTotals', browsing)
  if (browsing && !onGame) layout.querySelector('.periods [aria-pressed="true"]').classList.add('padFocus')
  const help = element('span', 'statSpeech', pad
    ? browsing
      ? 'Left and right change the period. ' + (calendar.ranking.length ? 'Up and down scroll games. A selects a game. ' : '') +
        'B returns to the calendar.'
      : 'Use the D-pad to move by day or week. L and R change months. X changes games. Y goes to today. A opens totals. B goes back.'
    : 'Arrow keys move by day or week. Brackets change months. T jumps to today. I changes games. ' +
      'Enter on a date changes the period. Tab reaches the period buttons and ranked games. Escape goes back.')
  help.id = 'statHelp'
  const hints = browsing
    ? [['← →', 'Period'], ...(calendar.ranking.length
      ? [['↑ ↓', 'Scroll games'], ['A', onGame ? calendar.filtered ? 'All Games' : 'Filter' : 'Games']] : []), ['B', 'Calendar']]
    : [['← ↑ ↓ →', 'Date'], [pad ? 'L / R' : '[  ]', 'Month'], [pad ? 'X' : 'I', 'Game'], [pad ? 'Y' : 'T', 'Today'],
      [pad ? 'A' : '↵', pad ? 'Totals' : 'Period'], [pad ? 'B' : 'Esc', 'Back']]
  for (const [keys, action] of hints) {
    const hint = element('span')
    hint.append(element('kbd', '', keys), ' ', action)
    legend.append(hint, ' ')
  }
  view.append(header, help, layout, legend)
  return view
}

// Keep the underlying nodes for ordinary movement. Replacing a hovered button
// during a click can discard its mouseup or reset the scroll position.
function panelRenderer(layer) {
  let previous
  const settings = settingsRenderer(layer)
  const offsets = []
  new ResizeObserver(() => fitShopText(layer)).observe(layer)
  return panel => {
    layer.toggleAttribute('hidden', !panel)
    if (panel?.key === 'compatibility') setAttributeIfChanged(layer, 'aria-describedby', 'checkInstructions')
    else if (panel?.key?.startsWith('teleos') || panel?.key === 'packageChecks') {
      setAttributeIfChanged(layer, 'aria-describedby', 'noticeInstructions')
    }
    else if (panel?.calendar) setAttributeIfChanged(layer, 'aria-describedby', 'statHelp')
    else layer.removeAttribute('aria-describedby')
    // The same kind of sheet can appear both under and inside Settings.
    // Remember each list by its depth, then discard it when leaving the stack.
    const depth = panel?.settingsDepth ?? 0
    if (depth > offsets.length) {
      offsets[depth - 1] = layer.querySelector('.choices')?.scrollTop
    }
    const restored = offsets[depth]
    offsets.length = depth
    if (panel?.key === 'settings') {
      previous = null
      return settings.show(panel)
    }
    settings.remember()
    if (!panel) {
      if (layer.firstChild) layer.replaceChildren()
      previous = null
      return
    }
    const { focus, ...body } = panel
    const signature = JSON.stringify(body, (key, value) => key === 'selected' && panel.shop ? undefined : value)
    if (previous !== signature) {
      const top = restored ?? (layer.dataset.panel === panel.key && layer.querySelector('.choices')?.scrollTop)
      // Keep the list in place when the period changes. Filtering to a
      // single game starts a new list with at most one result.
      const rankingTop = panel.calendar && !panel.calendar.filtered && layer.querySelector('.rankings')?.scrollTop
      const check = layer.querySelector('[role=checkbox]')?.dataset.id
      const position = check && layer.querySelector('.description')?.scrollTop
      const view = panel.tester ? testerPanel(panel) : panel.gallery ? photoPanel(panel) : panel.calendar ? statPanel(panel)
        : panel.manager ? shopManager(panel) : panel.selector ? shopSelector(panel) : panel.shop ? shopPanel(panel)
          : panel.listing ? shopListing(panel) : panel.frame || panel.page ? shopMedia(panel) : basicPanel(panel)
      layer.dataset.panel = panel.key
      layer.replaceChildren(view)
      if (panel.store || panel.shop || panel.selector || panel.manager) fitShopText(layer)
      if (panel.key === 'packagePad' && panel.summary) {
        const area = view.querySelector('.description')
        if (area.scrollHeight > area.clientHeight + 1) view.classList.add('compactMove')
      }
      if (top && layer.querySelector('.choices')) layer.querySelector('.choices').scrollTop = top
      if (rankingTop) view.querySelector('.rankings').scrollTop = rankingTop
      if (position && check === view.querySelector('[role=checkbox]')?.dataset.id) {
        view.querySelector('.description').scrollTop = position
      }
      if (panel.fields) {
        const area = view.querySelector('.description')
        const edges = () => {
          area.classList.toggle('above', area.scrollTop > 2)
          area.classList.toggle('below', area.scrollTop + area.clientHeight + 2 < area.scrollHeight)
        }
        area.addEventListener('scroll', edges)
        edges()
      }
      previous = signature
    }
    if (panel.editor) return layer.contains(document.activeElement) ? document.activeElement : layer.querySelector('input')
    if (panel.gallery) return layer.querySelector('.album .current') || layer.querySelector('.album button:enabled')
    if (panel.calendar) {
      if (panel.calendar.totalsFocused) {
        const focused = layer.querySelector('.padFocus')
        if (focused?.closest('.periods')) layer.querySelector('.rankings').scrollTop = 0
        return focused
      }
      const active = document.activeElement
      return layer.contains(active) && active.matches('button:enabled') ? active : layer.querySelector('.date.current')
    }
    if (panel.releases) showRelease(layer, panel)
    if (panel.selector) selectorHelp(layer, panel)
    if (panel.manager) managerHelp(layer, panel)
    if (panel.shop?.wishlist) {
      const count = layer.querySelector('.wishTitle .byline')
      if (count) setText(count, (panel.shop.selected + 1) + ' / ' + panel.shop.total)
    } else if (panel.shop) showFeatured(layer, panel.shop)
    const tool = panel.shop?.tool || panel.store?.tool
    if (tool) return focusShopTool(layer, tool)
    if (panel.listing) {
      const index = panel.rows.findIndex(row => row.key === focus)
      const hint = layer.querySelector('.shopHints [data-action=up]')
      if (hint) hint.hidden = index < 0 || panel.rows.slice(0, index - index % 2).some(row => !row.disabled)
    }
    return markSelection(layer, focus)
  }
}
