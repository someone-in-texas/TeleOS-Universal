'use strict'
const { consoleSwitch } = require('./teleos-updates.cjs')
const { validNetwork } = require('../packages/identity.cjs')

function summary(menu, software) {
  if (software.message) return software.message
  if (software.offline) return 'This session is offline. Restart online to check for updates.'
  const checked = software.last == null ? 'Check GitHub for new versions.' : 'Last checked ' +
    new Date(software.last).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
      .replace(/\s/g, '\u00a0') + '.'
  const hint = menu.desktopBlocked ? 'Use a mouse or keyboard in a window to review sources.' :
    menu.suspended ? 'You can check now. Close the suspended game before installing.' :
      checked + ' Open an item to see when it alerts you.'
  return [software.badge, hint].filter(Boolean).join('  ·  ')
}

function packageRow(row, item, state, index) {
  const kind = item.kind === 'game' ? 'Game' : 'Controller'
  const installed = item.version || item.commit?.slice(0, 7) || 'No version'
  const reminder = state.muted ? 'Muted' : state.hidden ? 'Hidden on Home' :
    state.issue && !state.needsLogin ? 'Check availability' : ''
  const detail = [kind, installed, reminder].filter(Boolean).join('  ·  ')
  const status = state.needsLogin ? 'Login required' : state.status
  return { ...row('updItem-' + index, item.title, status), detail, packageKind: item.kind,
    notice: state.visible, offer: !!state.pending }
}

function updatePanel(menu, layer, row) {
  const software = menu.software
  const done = row('back', 'Done')
  if (!software) return { title: 'Updates', text: 'The update service is unavailable.', rows: [done] }
  const { items, issues, busy, automatic, needsReview } = software
  const blocked = menu.desktopBlocked
  const check = busy ? row('updStop', 'Stop Checking') :
    row('updCheck', 'Check Now', '', blocked || software.offline || !!menu.checkingLogin || !software.canCheck(layer.item ? [layer.item] : items))
  if (layer.key === 'updates') {
    const recovery = menu.storage.values.pendingExchange?.format === 2 ?
      'Review Interrupted Installation' : 'Review Interrupted Update'
    const login = software.loginEnabled
    const rows = [
      ...(menu.recoveryReason === undefined ? [] :
        [row('updRecover', recovery, menu.recoveryReason, blocked || !!menu.recoveryReason)]),
      { ...check, detail: busy ? 'Stop this check and keep your previous reminders.' :
        'Checks games and controllers that have a GitHub source.' },
      ...(menu.notices ? [consoleSwitch(menu, row)] : []),
      { ...row('updDaily', 'Game and controller checks', automatic || needsReview ? 'On' : 'Off',
        blocked || busy || !!menu.checkingLogin || !software.data),
        detail: needsReview ? 'Review sources before daily checks can start.' :
          'Check approved game and controller sources daily on Home.' },
      ...(needsReview ? [{ ...row('updSources', 'Review sources', '', blocked || busy ||
        !!menu.checkingLogin || !software.canCheck(items)), detail: software.canCheck(items) ?
        'Choose which GitHub sources to check.' : 'No eligible sources yet. Check your installed packages.' }] : []),
      { ...row('updLogin', menu.checkingLogin ? 'Cancel login check' : 'GitHub CLI access',
        login === undefined ? 'Unavailable' : menu.checkingLogin ? 'Checking…' : login ? 'On' : 'Off',
        blocked || login === undefined || (busy && !login)),
        detail: login === undefined ? 'Start with the GitHub CLI option for private sources.' :
          login ? 'Direct checks use your login. Shop checks stay anonymous.' :
            'Use your existing login for private repositories.' }
    ]
    items.forEach((item, index) => rows.push(packageRow(row, item, software.detail(item), index)))
    if (issues.length) rows.push(row('updIssues', 'Managed Locally', String(issues.length)))
    if (!items.length && !busy) rows.push(row('updHelp', 'Where are my updates?'))
    rows.push(row('about', 'About TeleOS Universal'))
    const detail = menu.recoveryReason !== undefined ? 'Finish recovery before installing another game or controller.' :
      summary(menu, software)
    const text = software.changedSources && !busy ?
      'Sources changed. Turn game and controller checks off and on to review them again.' :
      software.library?.channels?.readOnly ? 'Checks only. Installing from GitHub requires the native channel helper.' :
      software.library && !software.library.channels ? 'Can’t verify game and controller sources. Check your setup.' : ''
    return { title: 'Updates', detail, text, rows }
  }

  if (layer.key === 'updateReview' && layer.recovery) {
    const { kind, title, source, moved, version, candidateVersion, revision, candidateRevision } = layer.recovery
    if (layer.recovery.publication) {
      const release = version ? '  ·  v' + version : revision ? '  ·  ' + revision : ''
      const note = kind === 'controller' ? 'Restart Universal to reload controller mappings.' :
        layer.recovery.network === 'https' ? 'Internet access still needs your permission at launch.' :
          'Your saves stay where they are.'
      return { title: 'Finish installing this copy?',
        detail: (kind === 'game' ? 'Game' : 'Controller') + '  ·  ' + title + release,
        text: 'TeleOS stopped before the installation finished. Use the files you already approved. ' + note,
        sources: source ? [{ title: 'Installation source', source }] : [],
        rows: [row('back', 'Cancel'), row(layer.action, 'Finish Installation', '', blocked || menu.recoveryReason !== '')] }
    }
    const distinct = version && candidateVersion && version !== candidateVersion
    const previous = distinct ? 'v' + version : revision ? 'revision ' + revision : 'your local copy'
    const candidate = distinct ? 'v' + candidateVersion : 'revision ' + candidateRevision
    return { title: moved ? 'Restore the previous version?' : 'Keep the current version?',
      detail: (kind === 'game' ? 'Game' : 'Controller') + '  ·  ' + title,
      text: 'TeleOS couldn’t finish installing ' + candidate + '. ' +
        (moved ? 'Restore ' : 'Keep ') + previous + ' and leave the update in the recovery folder. ' +
        (kind === 'game' ? 'Your saves stay where they are.' : 'Restart Universal to reload controller mappings.'),
      sources: [{ title: 'Update source', source }],
      rows: [row('back', 'Cancel'), row(layer.action, moved ? 'Restore Previous Version' : 'Keep Current Version', '',
        blocked || menu.recoveryReason !== '')] }
  }

  if (layer.key === 'updateReview' || layer.key === 'packageChecks') {
    const { request } = layer
    const sources = []
    const catalogs = new Set()
    for (const item of request?.items ?? []) {
      if (item.pin && !catalogs.has(item.pin.source)) {
        catalogs.add(item.pin.source)
        sources.push({ title: 'Shop catalog', source: item.pin.source })
      }
      sources.push({ title: (item.privateSource ? 'Private  ·  ' : '') + item.title, source: item.source })
    }
    if (layer.key === 'packageChecks') {
      const detail = 'Would you like TeleOS to check for game and controller updates daily on Home?'
      const privacy = request?.authenticated ? 'Your enabled GitHub CLI login applies to direct checks.' :
        request?.omitted ? 'Private sources are skipped.' : 'No sign-in is required.'
      const text = request ? 'GitHub receives the repository names below. ' + privacy :
        software.library && !software.library.channels ? 'The channel helper is unavailable. Checks will wait until Universal can verify your sources.' :
        !items.length ? 'No eligible sources yet. Review sources in Settings when you have games or controllers to check.' :
        'Review eligible sources in a window before checks can start.'
      return { title: 'Game and controller updates', detail, text: text + ' Nothing installs automatically.',
        ...(request && { sources }),
        rows: [
          { ...row(layer.action, 'Yes', '', !!request && blocked),
            detail: request ? (software.offline ? 'Check these sources daily when online.' : 'Check these sources now and daily.') :
              'Turn on daily checks. Review sources later.' },
          { ...row('back', 'Not now'), detail: 'Ask again after the next TeleOS upgrade.' },
          { ...row('updDecline', 'No'), detail: 'Keep checks off and don’t ask again.' }
        ] }
    }
    const count = sources.length
    const title = request.automatic ? 'Check daily on Home?' : 'Check GitHub now?'
    const timing = request.automatic ? (software.offline ? 'Daily when online' : 'Now and daily on Home') : 'One check only'
    const visibility = request.items.some(item => item.privateSource) ? '' : ' public'
    return { title, detail: timing + '  ·  ' + count + visibility + (count === 1 ? ' source' : ' sources'),
      text: request.authenticated ?
        'GitHub receives repository names. Direct checks use your GitHub CLI login. Shop checks stay anonymous. Nothing is installed.' :
        request.omitted ? 'GitHub receives public repository names. Private sources are skipped while GitHub CLI access is off.' :
        'GitHub will receive the repository names. Universal reads version details without signing in or installing software.',
      sources,
      rows: [row('back', 'Cancel'), row(layer.action, request.automatic ? 'Enable Daily Checks' : 'Check Now', '',
        busy || blocked)] }
  }

  const { item } = layer
  const state = software.detail(item)
  if (!state) return { title: 'Updates', text: 'This installation changed. Check the library again.', rows: [done] }
  const { pending, hidden, muted, origin, requires, policy, status, issue } = state
  const kind = item.kind === 'game' ? 'Game' : 'Controller'
  const version = item.version ? 'Installed ' + item.version : 'No version'
  const channel = item.direct ? (item.privateSource ? 'Private GitHub' : 'GitHub') + '  ·  ' + policy :
    !item.pin && item.policy ? 'Shared copy  ·  ' + policy : policy
  const text = [issue || (requires ? 'Version ' + status + ' or later.' :
    status === 'Installed' ? item.commit ? 'Revision ' + item.commit.slice(0, 7) : '' : status)]
  if (pending) {
    if ((pending.policy ?? undefined) !== item.policy) text.push('The update changes the reminder policy.')
    if (pending.network !== item.network) text.push(pending.network === 'https' ?
      'This version asks for Internet access at launch.' : 'This version plays offline.')
  }
  const rows = []
  if (pending) {
    const shop = item.pin && menu.shops.source(item.pin.shopKey)
    const card = shop?.items[item.id]
    const reason = requires ? 'Unavailable' : state.needsLogin ? 'Login required' : blocked ? 'Windowed desktop only' :
      !validNetwork(item.kind, pending.network) ? 'Unsupported network request' :
        item.direct || software.scan?.project(item) || software.scan?.owned(item) ? menu.repositories?.reason ?? 'Unavailable' :
          !card || card.commit !== pending.commit || !menu.packages ? 'Unavailable' : menu.packages.status(card, shop).reason
    rows.push(row('updInstall', requires ? 'Requires TeleOS ' + requires : 'Review & Install', reason, !!reason),
      row('updHide', hidden ? 'Show This Version on Home' : 'Hide This Version on Home', '', busy))
  }
  rows.push(row('updMute', muted ? 'Allow Update Reminders' : 'Mute All Updates for This Item', '', busy),
    check, row('updCopy', 'Copy Repository URL', '', blocked))
  if (item.previous !== undefined) {
    const location = menu.mac ? ' in Finder' : menu.target.startsWith('windows-') ? ' in Explorer' : ''
    rows.push(row('updPrevious', 'Show Previous Copy' + location, item.previous ? 'v' + item.previous : 'Unversioned', blocked || busy))
  }
  if (software.scan?.original(item)) {
    rows.push(row('updOriginal', 'Show Original Game Folder', '', blocked || busy))
  }
  rows.push(row('back', 'Back'))
  const branch = item.branch || origin?.branch
  const mode = (branch ? 'Branch ' + branch + '  ·  ' : '') + (state.automatic ? 'Daily' : 'Manual')
  return { title: item.title, detail: [kind, version, channel].join('  ·  '),
    text: text.join(' '), controls: mode + '\n' + item.source, rows }
}

module.exports = { updatePanel }
