'use strict'
const { installed } = require('./discovery.cjs')
const { localOffer, personalOffer, shopEntry, folderEntry, lookupEntry, rollingEntry, gallerySeed, shopRevision } = require('../runtime/shops.cjs')
const { seed } = require('../packages/gallery.cjs')
const { developerSite } = require('./developer-site.cjs')
const { versionChange } = require('./package-panels.cjs')
const { version } = require('../../package.json')
const { compatible } = require('../updates/check.cjs')

const row = (key, label, value = '', disabled = false) => ({ key, label, value, disabled })
const done = row('back', 'Done')
const onOff = value => value ? 'On' : 'Off'
const detail = parts => parts.filter(Boolean).join('  ·  ')

function catalogInfo(menu, shop) {
  if (!shop) return {}
  const { checked, stale = false } = menu.catalogChecks?.freshness(shop) ?? {}
  const official = shop === menu.shops.gallery && !stale
  const included = official && gallerySeed(shop)?.commit === seed.commit
  return { checked, stale: stale || (shop.channel === 'local' && !!shop.saved), official,
    savedCatalog: official && !included, lights: included }
}

function selector(menu) {
  const pages = menu.shops, store = pages.current
  const { data, stores } = pages
  const index = stores.indexOf(store)
  const wishlist = row('wishlist', 'Wishlist', String(data.wishlist.size))
  const manage = row('shops', 'Manage Shops')
  const selector = { pad: menu.pad, suspended: menu.suspended, readOnly: data.readOnly, total: stores.length }
  if (!store) return { title: 'Discover', detail: 'No shops yet',
    text: 'Add a GitHub shop or a local folder in a normal window.', selector,
    rows: [row('openManager', manage.label), wishlist, manage] }
  const count = Object.keys(store.items).length
  const start = Math.max(0, Math.min(index - 1, stores.length - 3))
  const reminders = data.arrivals(store).length
  const unread = !!reminders || data.state(store).reminder
  const visible = stores.slice(start, start + 3).map(s => ({ name: s.name, version: s.version,
    channel: s.channel, ...catalogInfo(menu, s), unread: s === store ? unread : data.unread(s),
    logo: s.art.logo, background: s.art.background }))
  return { title: store.name, detail: store.publisher, text: store.description, selector: {
    ...selector, start, index, count, unread, art: store.art, reminders, lights: visible[index - start].lights,
    stores: visible
  }, rows: [...stores.map((shop, i) => row('store-' + i, shop.name)), row('enterShop', 'Enter shop'),
    row('notifications', 'Get notified about updates', onOff(!data.state(store).quiet), data.readOnly),
    row('markShop', unread ? 'Mark as read' : 'Mark as unread', '', data.readOnly),
    ...(menu.shopTrack ? [row('shopMute', 'Shop music', onOff(!menu.shopMuted))] : []),
    wishlist, manage] }
}

function card(menu, store, item, index, arrivals) {
  const display = menu.shops.display(store, item)
  const { id, kind, label, description, cover, details } = display
  const saved = menu.shops.data.wishlist.contains(store, item)
  const local = installed(menu.home, item)
  const base = { key: 'item-' + index, id, kind, label, saved, installed: !!local, cover: cover || local?.cover }
  if (!arrivals) return base
  const offer = local && menu.shops.offer(store, item)
  const revision = offer?.direct && (!offer.version || offer.version === local.version)
  const update = revision ? offer.commit.slice(0, 7) : offer?.version
  const info = !offer || description ? description || (details ? kind === 'controller' ? 'Controller' : 'Game' :
    'Open for package details.') : revision ?
    'Installed revision ' + offer.installed.slice(0, 7) + '. Open the listing to review revision ' + update + '.' :
    (local.version ? 'Installed version ' + local.version + '. ' : '') + 'Open the listing to review version ' + update + '.'
  const minimum = details?.minimum
  const suspended = local && kind === 'game' && menu.suspendedID === id
  const state = item.sourcePending ? ['shield', 'Source change pending'] : !compatible(version, minimum) ? ['lock', local ? 'Installed · Needs ' + minimum : 'TeleOS ' + minimum + '+']
    : update ? ['update', 'Update to ' + update] : suspended ? ['pausedGame', 'Suspended']
      : local ? ['installedGame', 'Installed'] : item.access ? ['compass', 'Developer site']
        : arrivals.has(id) ? ['arrival', 'New'] : []
  return { ...base, description: info, facts: summary(display), symbol: state[0], status: state[1] }
}

function browse(menu, layer, choosing = false) {
  const { current, data, shelves, wishCursor } = menu.shops
  const wishlist = layer.key === 'shopWishes'
  const shelf = layer.shelf ?? 0
  const selected = wishlist ? wishCursor : layer.selection ?? 0
  const matches = wishlist ? menu.shops.matches : null
  const arrivals = !wishlist && new Set(data.arrivals(current).map(item => item.id))
  const ids = shelves[shelf]?.ids ?? []
  const total = wishlist ? matches.length : ids.length
  const refresh = !wishlist && menu.shops.refreshPage
  const start = Math.max(0, Math.min(total - 5, selected - 2))
  const cards = []
  for (let i = start; i < Math.min(total, start + 5); i++) {
    if (wishlist) {
      const { shop, listing, item } = matches[i]
      cards.push(listing ? { ...card(menu, shop, listing, i), source: shop.name } :
        { key: 'item-' + i, label: item.title, kind: item.kind, saved: true, missing: true })
    } else cards.push(card(menu, current, current.items[ids[i]], i, arrivals))
  }
  return { title: wishlist ? 'Wishlist' : current.name, detail: wishlist ? 'Saved in this library' : current.publisher,
    shop: { cards, total, selected, start, shelf, pad: menu.pad, readOnly: data.readOnly, wishlist, choosing,
      ...(!wishlist && { ...shopHeader(menu), shelves: shelves.map(item => item.name),
        version: current.version, refresh }) },
    rows: choosing ? shelves.map(({ name }, i) => row('collection-' + i, name)) :
      [...Array.from({ length: total }, (_, i) => row('item-' + i, 'Listing ' + (i + 1))),
        ...(!total && refresh ? [row('checkShop', 'Refresh…')] : []), row('back', 'Back')] }
}

function summary(item) {
  const info = item.details
  const players = info?.maxPlayers && (info.maxPlayers === 1 ? '1 player' :
    (info.minPlayers === info.maxPlayers ? info.maxPlayers : info.minPlayers + '–' + info.maxPlayers) + ' players')
  return detail([item.genre, players, item.kind === 'controller' && 'Controller profile',
    info?.age !== undefined && 'Ages ' + info.age + '+'])
}

function permissions(menu) {
  if (!menu.packages) return []
  const { blocked, enabled, reason } = menu.packages.status()
  const hint = menu.desktopBlocked ? 'Windowed desktop only' : blocked ? 'Check preferences' : enabled ? '' : reason
  return [row(enabled ? 'pkgDisable' : 'pkgEnable', enabled ? 'Revoke pad' : 'Pad installs',
    hint || (enabled ? 'Individual approvals' : 'Off'), !!hint)]
}

function installs(menu, item, local, status) {
  if (!status) return []
  const installed = local && menu.packages.update(item)
  if (local && !installed) return []
  const { trusted, enabled, saved, shown, reason, limit } = status
  if (installed) {
    const blocked = menu.pad ? !trusted ? 'Desktop review only' : !shown ? 'Check preview first' : '' :
      menu.desktopBlocked ? 'Windowed desktop only' : ''
    const hint = reason || blocked
    const label = status.offer ? versionChange(installed, status.offer) : 'Installed v' + installed.version
    const note = limit ? 'Unavailable' : hint || label
    return [row('pkgUpdate', menu.pad ? 'Update…' : 'Review Update…', note, !!hint)]
  }
  if (menu.pad) {
    const hint = limit ? 'Unavailable' : reason || (shown ? '' : status.independent ? 'Windowed desktop only' :
      trusted || saved ? 'Check preview first' : 'Needs desktop approval')
    return [row('pkgInstall', 'Install…', hint || (trusted ? 'Trusted game' : 'Approved for pad'), !!hint)]
  }
  const windowed = menu.desktopBlocked ? menu.boot && trusted ? 'Use a gamepad or switch to windowed mode' :
    'Windowed desktop only' : ''
  const hint = limit ? 'Unavailable' : windowed || reason
  const rows = [row('pkgInstall', 'Review Installation…', hint || (trusted ? 'Trusted game' : ''), !!hint)]
  if (saved) rows.push(row('pkgRevoke', 'Revoke Approval', windowed || 'Approved for pad', !!windowed))
  else if (!trusted && enabled && !limit) rows.push(row('pkgApprove', 'Approve for Pad…', hint, !!hint))
  return rows
}

function shopHeader(menu) {
  const { current } = menu.shops
  const { name, art } = current
  return { name, art, channel: current.channel, ...catalogInfo(menu, current), pad: menu.pad,
    tool: menu.layer?.tool, music: menu.shopTrack ? !menu.shopMuted : null }
}

function listing(menu, layer) {
  const { current, selected, card: item, data } = menu.shops
  const saved = data.wishlist.contains(current, selected)
  const local = installed(menu.home, item)
  const game = local && item.kind !== 'controller'
  const offer = personalOffer(current, selected)
  const available = !local && (offer || localOffer(current, item))
  const reason = offer?.reason || (menu.suspended ? 'Close the game first' : menu.desktopBlocked ? 'Windowed desktop only' : '')
  const count = item.screenshots?.length || 0
  const checks = menu.catalogChecks
  const online = shopEntry(current, selected) && checks
  const lookup = checks && lookupEntry(current, selected)
  const savedVersion = item.details?.version && 'v' + item.details.version
  const move = menu.packages?.sourceStatus?.(selected, current)
  const state = item.sourcePending ? 'Source Change Pending' : local ? 'In your library' : item.preview ? detail([savedVersion, 'Saved preview'])
    : item.repository ? 'Unchecked repository' : current.channel === 'public' ? 'Shop folder' : 'Local package'
  const status = (online || rollingEntry(current, selected) || folderEntry(current, selected)) &&
    menu.packages?.status(selected)
  const limit = status?.limit && local ? 'The update ' + status.limit.replace(/^Requires /, 'requires ') +
    (local.version ? '. Version ' + local.version + ' is installed.' : '.') : move?.limit || status?.limit
  const site = !local && !item.sourcePending && developerSite(item)
  const info = item.details
  const network = item.kind === 'game' && !item.access && menu.shops.trust.trusted(current) && info?.network
  const source = network ? network === 'offline' ? 'Plays offline' : 'Requests HTTPS access' :
    item.repository?.replace(/^https:\/\/github\.com\//, '') || (item.folder && 'Local folder')
  const buttons = move ? [] : installs(menu, selected, local, status)
  const byPad = menu.boot && (online || lookup) && checks.padCheck(selected)
  const previewFirst = !move && byPad && !status?.shown && !status?.limit
  const preview = online || lookup ? [checks.busy ? row('catalogStop', 'Stop Checking') :
    row('catalogPreview', item.preview?.details ? 'Refresh Preview…' : 'Check Preview…',
      byPad ? 'Trusted game' : menu.desktopBlocked ? 'Windowed desktop only' : '',
      checks.blocked || !checks.reader || (lookup && !lookup.commit && !menu.repositories?.reader) ||
      checks.previews.blocked || checks.previews.working || menu.home.localShops?.blocked ||
      menu.software.busy || (menu.desktopBlocked && !byPad))] : []
  const update = status?.offer && local && menu.packages.update(selected)
  const text = item.sourcePending ? 'This shop now lists the game at a new location. ' +
    (game ? 'You can still play your copy. Accepting the listing won’t change where your updates come from.' :
      'Compare both sources before you decide. Other games in this shop are still available.') :
    move?.offer?.replacing ? 'Your copy still uses its previous source. Review a separate update to switch it.' : item.description
  return { title: item.label, detail: detail([summary(item), state]), text, cover: item.cover,
    address: site?.url, store: shopHeader(menu),
    listing: { saved, readOnly: data.readOnly, developer: info?.developer, facts: summary(item),
      state: update ? 'Installed ' + versionChange(update, status.offer) : state,
      update: !!update, source, network: !!network, requirement: info?.requirements?.[0],
      limit, hostVersion: version, controls: info?.controls, version: info?.version, access: site?.title,
      frames: item.screenshots || [], index: layer.photo },
    controls: limit || layer.previewMessage || (item.note && item.description !== item.note ? item.note : undefined),
    rows: [
      ...(game ? [row('play', local.id === menu.suspendedID ? 'Resume' : 'Play')] : []),
      ...(move ? [row('pkgSource', item.sourcePending ? 'Review New Source…' : 'Change Update Source…',
        move.reason || (item.sourcePending ? 'Check the old and new sources' : 'Review a separate update'), !!move.reason)] : []),
      ...(previewFirst ? preview : buttons.filter(button => ['pkgUpdate', 'pkgInstall'].includes(button.key))),
      ...(available ? [row('reviewShop', layer.working ? 'Checking files…' : 'Review Installation…',
        reason, !!reason || !!layer.working)] : []),
      ...(!local && !item.sourcePending && item.access ? [row('site', site ? site.title + '…' : 'Developer site',
        !site ? 'Check address' : menu.desktopBlocked ? 'Windowed desktop only' : '', !site || menu.desktopBlocked)] : []),
      row('shopAbout', 'About'), ...(count ? [row('shopPreview', 'Previews', (layer.photo + 1) + ' / ' + count)] : []),
      ...(item.preview?.log ? [row('shopLog', 'Dev log')] : game && local.hasLog ? [row('log', 'Dev log')] : []),
      ...(previewFirst ? [] : preview),
      ...buttons.filter(button => ['pkgApprove', 'pkgRevoke'].includes(button.key))] }
}

// Use the installed update inventory. A catalog can list the same ID from
// another publisher, and an unrelated shop must not change the route.
function installation(menu, item, local) {
  const current = menu.software?.items?.find(entry => entry.kind === item.kind && entry.id === local.id)
  if (!item.repository || !current || !(current.pin || current.direct)) {
    return [detail(['Installed', local.version, 'Managed separately'])]
  }
  const lines = []
  const different = item.identity && current.owner && current.repository ?
    item.identity.owner !== current.owner || item.identity.repository !== current.repository :
    item.repository.toLowerCase() !== current.source.toLowerCase()
  if (different) lines.push('Installed from a different source. Updates follow your copy.')
  const source = current.privateSource ? 'Private repository' : current.source.replace(/^https:\/\/github\.com\//, '')
  lines.push(detail(['Installed', current.version || current.commit?.slice(0, 7), source]),
    current.pin ? 'Updates follow your original shop’s reviewed versions.' : 'Updates follow your developer channel.')
  return lines
}

// Count the same visible characters as the Mac reader. Break at spaces
// when possible and never split a combining mark or a joined emoji.
const characters = new Intl.Segmenter('en', { granularity: 'grapheme' })

function readingPages(lines) {
  const wrapped = []
  for (const text of lines.filter(Boolean)) {
    for (const line of text.split(/\r\n|[\n-\r\u0085\u2028\u2029]/u)) {
      const chars = Array.from(characters.segment(line), part => part.segment)
      if (!chars.length) wrapped.push('')
      for (let start = 0; start < chars.length;) {
        let end = Math.min(start + 75, chars.length)
        if (end < chars.length) {
          const last = chars.slice(start, end).lastIndexOf(' ')
          if (last > 0) end = start + last
        }
        wrapped.push(chars.slice(start, end).join(''))
        start = end
        while (chars[start] === ' ') start++
      }
    }
  }
  const pages = []
  for (let i = 0; i < wrapped.length; i += 11) pages.push(wrapped.slice(i, i + 11))
  return pages
}

function shopReading(menu, action) {
  const item = menu.shops.card, info = item.details
  if (action === 'shopLog') return readingPages([item.preview?.log])
  const local = installed(menu.home, item)
  const lines = [info?.developer && 'By ' + info.developer, item.description,
    item.note !== item.description && item.note, summary(item)]
  if (info) {
    if (info.version) lines.push('Version ' + info.version)
    if (info.minimum) {
      lines.push('Requires TeleOS ' + info.minimum + ' or later. Installed TeleOS Universal ' + version + '.')
      if (!compatible(version, info.minimum)) lines.push('Check Settings → Updates before installing.')
    }
    lines.push(info.controls)
    for (const value of info.requirements ?? []) lines.push('Requires  ·  ' + value)
    for (const field of info.fields ?? []) lines.push(detail([field.name, field.value]))
    if (item.kind === 'game') lines.push(info.network === 'offline' ? 'Plays offline' : 'Requests HTTPS access')
    if (info.driver) lines.push('Input mapping  ·  ' + info.driver)
  }
  if (item.access) lines.push(detail([developerSite(item)?.title || 'Developer site', item.access.url]))
  if (item.packageID) lines.push('Package  ·  ' + item.packageID)
  if (item.repository) {
    lines.push(item.repository)
    if (item.subdirectory) lines.push('Package folder  ·  ' + item.subdirectory)
    if (item.commit) lines.push('Commit  ·  ' + item.commit)
    const rolling = rollingEntry(menu.shops.current, menu.shops.selected)
    if (rolling) {
      const [branch, commit, , tag] = rolling.review
      lines.push(tag ? 'Release  ·  ' + tag : 'Branch  ·  ' + branch, 'Last checked  ·  ' + commit)
    }
    if (item.preview) {
      lines.push('Saved public preview. Check the package again before installing.')
    } else if (item.sourcePending) {
      lines.push('Source change pending. Review the new repository before installing. Your current game stays playable.')
    } else lines.push('Repository unchecked. Review the source before installing.')
  } else lines.push('Shop folder  ·  ' + item.folder, 'Installs an independent local copy.')
  if (local) lines.push(...installation(menu, item, local))
  else if (shopEntry(menu.shops.current, menu.shops.selected)) lines.push('Updates follow this shop’s reviewed pins.')
  else if (rollingEntry(menu.shops.current, menu.shops.selected)) lines.push('Updates follow the developer’s channel.')
  return readingPages(lines)
}

function management(menu, layer) {
  const pages = menu.shops
  const list = pages.sources
  const index = list.findIndex(s => s.kind === layer.kind && s.entry.key === layer.source)
  const start = Math.max(0, Math.min(index - 2, list.length - 4))
  const { kind, entry, shop } = list[index] || {}
  const { localShops: local, publicShops: remote } = menu.home
  const blocked = local?.blocked || remote?.blocked
  const capacity = local && (local.count + ' / ' + local.limit)
  const window = menu.desktopBlocked ? 'Windowed desktop only' : ''
  const hint = blocked ? 'Check saved shops' : window || (local?.canAdd ? '' : 'Limit reached')
  const github = hint || menu.repositories?.shopReason
  const rows = []
  if (remote && menu.repositories) rows.push(row('githubShop', 'Add Shop', github || capacity, !!github))
  if (local) rows.push(row('addLocalShop', 'Local folder', hint || capacity, !!hint))
  const selected = shop && pages.managed === shop
  const revision = shopRevision(shop)
  const trusted = selected && pages.trust.trusted(shop)
  const gallery = kind === 'gallery'
  const address = revision?.source || (kind === 'public' && entry.source) || (gallery && seed.source)
  let warning
  let approved
  if (kind === 'local') {
    rows.push(row('refreshLocalShop', 'Review files', window, !!window),
      row('removeLocalShop', 'Remove', window, !!window))
    if (!shop) warning = 'Check the project folder and review it again.'
    else if (entry.saved) warning = 'Last approved catalog. Review the project to accept changes.'
  } else if (gallery || kind === 'public') {
    if (menu.catalogChecks && (gallery ? menu.catalogChecks.included : entry.repairable)) {
      rows.push(row('catalogChecks', 'Refresh', 'Daily checks ' + menu.catalogChecks.status.toLowerCase()))
    }
    if (selected) {
      const pending = Object.values(shop.items).filter(item => item.sourcePending).length
      if (pending) rows.push(row('sourceChanges', 'Sources (' + pending + ')', 'Review pending game sources'))
      const reason = pages.trust.blocked(shop) ? 'Check preferences' : window ||
        (!trusted && menu.suspended ? 'Close the game first' : '')
      rows.push({ ...row('gameTrust', trusted ? 'Untrust' : 'Trust shop',
        reason || (trusted ? 'Trusted' : 'Review each game'), !!reason), checked: trusted })
      const buttons = permissions(menu)
      approved = buttons[0]?.key === 'pkgDisable'
      rows.push(...buttons)
      if (pending) warning = pending === 1 ? 'One game has a source change pending.' :
        pending + ' games have source changes pending.'
    } else if (gallery) warning = menu.catalogChecks?.gallery?.repairable ?
      'Use Refresh to restore the saved Gallery from its original source.' :
      'Check the saved Gallery files. Keep the subscription and restore a verified library backup.'
    else warning = entry.repairable ? 'The saved catalog is unavailable. Check the source to recover it.' :
      'Check the saved listing history. Automatic checks and installs are paused.'
    if (!gallery || menu.catalogChecks?.gallery?.registered) {
      rows.push(row(gallery ? 'removeGallery' : 'removePublicShop', 'Remove', window, !!window))
    }
  } else if (shop) rows.push(row('refresh', 'Check files'))
  if (shop) rows.push(row('openStore-' + pages.stores.indexOf(shop), 'Browse'))
  const instructions = blocked ? 'Check the saved subscriptions. Unreadable records are unchanged.' :
    window ? 'Use a keyboard or mouse in a normal window to change sources.' :
      selected ? 'Trust applies to eligible games. You’ll still confirm each download.' :
        'Review a GitHub repository or choose a local shop folder.'
  const project = kind === 'local'
  const sample = kind === 'example'
  return { title: 'Manage Shops', detail: entry?.name, text: instructions, rows: [...rows, done],
    manager: { start, index, total: list.length, pad: menu.pad, capacity, warning,
      ...catalogInfo(menu, shop), channel: shop?.channel,
      sources: list.slice(start, start + 4).map(s => ({
        key: s.button, name: s.entry.name, logo: s.shop?.art?.logo, missing: !s.shop
      })),
      origin: address || (project ? 'Local project' : sample ? 'Offline example' : 'Included catalog'),
      identity: entry?.id && detail([entry.id, entry.version && 'v' + entry.version]),
      revision: revision && detail([revision.branch, revision.commit?.slice(0, 7), shop.policy && shop.policy + ' policy']),
      trust: selected ? trusted ? 'Trusted for game installs and updates' : 'Review each game’s source' : undefined,
      approved, note: sample ? 'Explore a sample game and controller without an internet connection.' :
        project ? 'Removing this shop keeps your games, saves, controller profiles and project files.' :
          selected || warning ? 'Removing this shop keeps your games, saves and controllers. Shop updates pause.' :
            'Browse the catalog that comes with this edition.' } }
}

function shopPanel(menu, layer) {
  const pages = menu.shops
  switch (layer.key) {
    case 'shop': return selector(menu)
    case 'shopCollections': return browse(menu, menu.layers.at(-2), true)
    case 'shopWishes':
    case 'browseShop': return browse(menu, layer)
    case 'listing': return listing(menu, layer)
    case 'shopReview': {
      const { label, version, id, shop, publisher, cover, mapping, files, bytes } = layer.review
      const size = files && files + (files === 1 ? ' file' : ' files') + '  ·  ' +
        Math.ceil(bytes / 1024).toLocaleString() + ' KiB reviewed'
      const install = mapping ? 'Install Controller' : 'Install Game'
      return { title: 'Install ' + label + '?', detail: detail([shop, publisher, version && 'v' + version]), cover,
        text: mapping ? 'Copy only Controller.xml into MyControllers. This profile changes how matching controllers are read.' :
          layer.review.network === 'https' ?
            'Copy the game and its notices into MyCartridges. It will ask for Internet access each time you start it.' :
            'Copy the offline game and its notices into MyCartridges. It will stay playable without the shop.',
        controls: size ? id + '\n' + size : id, rows: [row('back', 'Cancel'),
          row(layer.review.key, layer.working ? 'Installing…' : install,
            '', !!layer.working || menu.desktopBlocked || menu.suspended)] }
    }
    case 'shopPreview': {
      const { photo } = pages.detail
      const item = pages.card
      return { title: item.label, store: shopHeader(menu),
        frame: { ...item.screenshots[photo], index: photo, total: item.screenshots.length },
        rows: [done] }
    }
    case 'shopAbout': return { title: layer.heading || pages.card.label, store: shopHeader(menu), page: {
      index: layer.page, total: layer.count, lines: layer.pages[layer.page] }, rows: [done] }
    case 'trustReview': return { title: 'Trust this shop for games?', detail: layer.name,
      text: 'Anyone with a controller could install games and updates from this shop, including future listings, ' +
        'without a separate source review. Games run code and may use the internet.',
      controls: layer.origin + '\nCatalog checks are separate. You can turn trust off in Manage Shops.',
      rows: [row('back', 'Cancel'), row(layer.action, 'Trust Shop', '', menu.desktopBlocked)] }
    case 'catalogChecks': {
      const checks = menu.catalogChecks
      const { store, busy, status, schedule } = checks
      if (!store) return { title: 'Shop unavailable', rows: [done] }
      const remote = store !== checks.included
      const repair = !!store.repairable && store.blocked && !schedule.damaged
      const blocked = (checks.blocked && !repair) || menu.home.localShops?.blocked
      const disabled = blocked || (menu.desktopBlocked && !(menu.boot && checks.padCheck())) || !checks.reader ||
        menu.software.busy || store.working
      const checked = store.checked ? 'Last checked ' + new Date(store.checked).toLocaleString(undefined,
        { dateStyle: 'medium', timeStyle: 'short' }) : 'No checks yet'
      return { title: remote ? 'Shop Checks' : 'Gallery Checks', detail: blocked ? 'Check the saved shop files.' : checks.message || checked,
        text: blocked ? 'Check your library before trying again. The original files are unchanged.' :
          repair ? 'Recheck the original public source to restore the saved catalog. Your package history stays in place.' :
          status === 'Sources changed' ? 'Daily checks are paused. Turn them off, then review the new sources.' :
          remote ? 'Check ' + store.revision.source + ' for a newer catalog. Game updates are separate.' :
            'Browse offline or check the public Game Gallery for a newer catalog. Game updates are separate.',
        rows: [busy ? row('catalogStop', 'Stop Checking') : row('catalogOnce', repair ? 'Restore Catalog…' : 'Check Now…', '', disabled),
          row('catalogDaily', 'Daily checks on Home', status, menu.desktopBlocked || (!schedule.enabled && (busy || disabled || repair))),
          done] }
    }
    case 'catalogReview': return { title: layer.preview ? 'Check this preview?' :
      layer.remote ? layer.daily ? 'Check this shop daily?' : 'Check this shop now?' :
      layer.daily ? 'Check the Gallery daily?' : 'Check the Gallery now?',
      detail: layer.daily ? 'Now, daily on Home and after a TeleOS upgrade' : 'One check only',
      text: layer.rolling ? 'GitHub receives this repository name. Check its default branch or published release and save the ' +
        'package identity, details, stills and a log excerpt. No game will run or install.' :
        layer.preview ? 'GitHub receives this public repository name. Save details, stills and a log excerpt from ' +
        'the listed version. Only the cover can come from a newer revision. No game will run or install.' :
        'GitHub receives public repository names. Universal checks the catalog, artwork and listed versions ' +
        'without signing in or installing software.', sources: layer.sources,
      rows: [row('back', 'Cancel'), row(layer.action, layer.daily ? 'Enable Daily Checks' : 'Check Now', '',
        menu.desktopBlocked)] }
    case 'shops': return management(menu, layer)
    case 'localShop': {
      const entry = menu.home.localShops.descriptors.find(item => item.key === layer.source)
      if (!entry) return { title: 'Shop unavailable', rows: [done] }
      const disabled = menu.desktopBlocked
      return { title: entry.name, detail: 'Local project  ·  v' + entry.version,
        text: disabled ? 'Use a windowed desktop to review changes to this project.' :
          entry.saved ? 'Showing the last approved catalog. Review the project to accept changes.' :
            'This catalog uses a local folder. Repository listings are offline.',
        controls: entry.id, rows: [row('refreshLocalShop', 'Review Local Files…', '', disabled), done] }
    }
    default: throw new Error('Unknown shop page')
  }
}

module.exports = { shopPanel, shopReading }
