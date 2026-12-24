'use strict'
const { installed } = require('./discovery.cjs')
const { localOffer, personalOffer, shopEntry, folderEntry, lookupEntry, rollingEntry, gallerySeed } = require('../runtime/shops.cjs')
const { seed } = require('../packages/gallery.cjs')
const { developerSite } = require('./developer-site.cjs')
const { versionChange } = require('./package-panels.cjs')
const { version } = require('../../package.json')
const { compatible } = require('../updates/check.cjs')

const row = (key, label, value = '', disabled = false) => ({ key, label, value, disabled })
const done = row('back', 'Done')
const onOff = value => value ? 'On' : 'Off'
const detail = parts => parts.filter(Boolean).join('  ·  ')

function selector(menu) {
  const pages = menu.shops, store = pages.current
  const { data, index, stores } = pages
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
  return { title: store.name, detail: store.publisher, text: store.description, selector: {
    ...selector, start, index, count, unread, art: store.art, reminders, lights: gallerySeed(store)?.commit === seed.commit,
    stores: stores.slice(start, start + 3).map(s => ({ name: s.name, version: s.version,
      channel: s.channel, saved: s.saved, official: s === pages.gallery, unread: s === store ? unread : data.unread(s),
      logo: s.art.logo, background: s.art.background }))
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
  const state = !compatible(version, minimum) ? ['lock', local ? 'Installed · Needs ' + minimum : 'TeleOS ' + minimum + '+']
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
        version: current.version, channel: current.channel, saved: current.saved, refresh,
        lights: gallerySeed(current)?.commit === seed.commit }) },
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
  return [row(enabled ? 'pkgDisable' : 'pkgEnable', enabled ? 'Turn Off Pad Installs' : 'Allow Pad Installs…',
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
  const windowed = menu.desktopBlocked ? 'Windowed desktop only' : ''
  const hint = limit ? 'Unavailable' : windowed || reason
  const rows = [row('pkgInstall', 'Review Installation…', hint || (trusted ? 'Trusted game' : ''), !!hint)]
  if (saved) rows.push(row('pkgRevoke', 'Revoke Approval', windowed || 'Approved for pad', !!windowed))
  else if (!trusted && enabled && !limit) rows.push(row('pkgApprove', 'Approve for Pad…', hint, !!hint))
  return rows
}

function shopHeader(menu) {
  const { current, gallery } = menu.shops
  const { name, art } = current
  return { name, art, official: current === gallery, pad: menu.pad,
    music: menu.shopTrack ? !menu.shopMuted : null }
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
  const state = local ? 'In your library' : item.preview ? detail([savedVersion, 'Saved preview'])
    : item.repository ? 'Unchecked repository' : current.channel === 'public' ? 'Shop folder' : 'Local package'
  const status = (online || rollingEntry(current, selected) || folderEntry(current, selected)) &&
    menu.packages?.status(selected)
  const limit = status?.limit && local ? 'The update ' + status.limit.replace(/^Requires /, 'requires ') +
    (local.version ? '. Version ' + local.version + ' is installed.' : '.') : status?.limit
  const site = !local && developerSite(item)
  const info = item.details
  const network = item.kind === 'game' && !item.access && menu.shops.trust.trusted(current) && info?.network
  const source = network ? network === 'offline' ? 'Plays offline' : 'Requests HTTPS access' :
    item.repository?.replace(/^https:\/\/github\.com\//, '') || (item.folder && 'Local folder')
  const buttons = installs(menu, selected, local, status)
  const update = status?.offer && local && menu.packages.update(selected)
  return { title: item.label, detail: detail([summary(item), state]), text: item.description, cover: item.cover,
    address: site?.url, store: shopHeader(menu),
    listing: { saved, readOnly: data.readOnly, developer: info?.developer, facts: summary(item),
      state: update ? 'Installed ' + versionChange(update, status.offer) : state,
      update: !!update, source, network: !!network, requirement: info?.requirements?.[0],
      limit, hostVersion: version, controls: info?.controls, version: info?.version, access: site?.title,
      frames: item.screenshots || [], index: layer.photo },
    controls: limit || layer.previewMessage || (item.note && item.description !== item.note ? item.note : undefined),
    rows: [
      ...(game ? [row('play', local.id === menu.suspendedID ? 'Resume' : 'Play')] : []),
      ...buttons.filter(button => ['pkgUpdate', 'pkgInstall'].includes(button.key)),
      ...(available ? [row('reviewShop', layer.working ? 'Checking files…' : 'Review Installation…',
        reason, !!reason || !!layer.working)] : []),
      ...(!local && item.access ? [row('site', site ? site.title + '…' : 'Developer site',
        !site ? 'Check address' : menu.desktopBlocked ? 'Windowed desktop only' : '', !site || menu.desktopBlocked)] : []),
      row('shopAbout', 'About'), ...(count ? [row('shopPreview', 'Previews', (layer.photo + 1) + ' / ' + count)] : []),
      ...(online || lookup ? [checks.busy ? row('catalogStop', 'Stop Checking') :
        row('catalogPreview', item.preview?.details ? 'Refresh Preview…' : 'Check Preview…',
          menu.desktopBlocked ? 'Windowed desktop only' : '', checks.blocked || !checks.reader ||
          (lookup && !lookup.commit && !menu.repositories?.reader) ||
          checks.previews.blocked || checks.previews.working || menu.home.localShops?.blocked ||
          menu.software.busy || menu.desktopBlocked)] : []),
      ...(game && local.hasLog ? [row('log', 'Developer Log')] : []),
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
    for (const line of text.split(/\r\n?|\n/)) {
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

function about(menu) {
  const item = menu.shops.card, info = item.details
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
      if (item.preview.log) lines.push('Developer Log', item.preview.log)
    } else lines.push('Repository unchecked. Review the source before installing.')
  } else lines.push('Shop folder  ·  ' + item.folder, 'Installs an independent local copy.')
  if (local) lines.push(...installation(menu, item, local))
  else if (shopEntry(menu.shops.current, menu.shops.selected)) lines.push('Updates follow this shop’s reviewed pins.')
  else if (rollingEntry(menu.shops.current, menu.shops.selected)) lines.push('Updates follow the developer’s channel.')
  return readingPages(lines)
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
    case 'shopAbout': return { title: pages.card.label, store: shopHeader(menu), page: {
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
      const repair = remote && !!store.repairable && store.blocked && !schedule.damaged
      const blocked = (checks.blocked && !repair) || menu.home.localShops?.blocked
      const disabled = blocked || menu.desktopBlocked || !checks.reader || menu.software.busy || store.working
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
      detail: layer.daily ? 'Now and daily on Home' : 'One check only',
      text: layer.rolling ? 'GitHub receives this repository name. Check its default branch or published release and save the ' +
        'package identity, details, stills and a log excerpt. No game will run or install.' :
        layer.preview ? 'GitHub receives this public repository name. Save details, stills and a log excerpt from ' +
        'the listed version. Only the cover can come from a newer revision. No game will run or install.' :
        'GitHub receives public repository names. Universal checks the catalog, artwork and listed versions ' +
        'without signing in or installing software.', sources: layer.sources,
      rows: [row('back', 'Cancel'), row(layer.action, layer.daily ? 'Enable Daily Checks' : 'Check Now', '',
        menu.desktopBlocked)] }
    case 'publicShop': {
      const entry = menu.home.publicShops.descriptors.find(item => item.key === layer.source)
      if (!entry) return { title: 'Shop unavailable', rows: [done] }
      const index = pages.stores.findIndex(shop => shop.key === entry.key)
      const shop = pages.stores[index]
      const { trust } = pages
      const trusted = trust.trusted(shop)
      const reason = menu.desktopBlocked ? 'Windowed desktop only' : trust.blocked(shop) ? 'Check preferences' :
        !trusted && menu.suspended ? 'Close the game first' : ''
      const status = entry.available ? entry.id + '  ·  ' + entry.branch + '  ·  ' + entry.policy + ' policy' :
        entry.repairable ? 'The saved catalog is unavailable. Check the source to recover it.' :
          'Check the saved listing history. Automatic checks and installs are paused.'
      return { title: entry.name, detail: 'Public GitHub shop  ·  v' + entry.version, text: entry.source,
        controls: status, rows: [
          ...(shop ? [row('openStore-' + index, 'Browse Shop'),
            { ...row('gameTrust', trusted ? 'Turn Off Game Trust' : 'Trust for Games…',
              reason || (trusted ? 'Trusted' : 'Review each game'), !!reason), checked: trusted }] : []),
          ...(menu.catalogChecks && entry.repairable ? [row('catalogChecks', 'Shop Checks…', menu.catalogChecks.status)] : []),
          ...(shop ? permissions(menu) : []),
          row('removePublicShop', 'Remove Shop…', '', menu.desktopBlocked), done] }
    }
    case 'localShop': {
      const entry = menu.home.localShops.descriptors.find(item => item.key === layer.source)
      if (!entry) return { title: 'Shop unavailable', rows: [done] }
      const index = pages.stores.findIndex(shop => shop.key === entry.key)
      const disabled = menu.desktopBlocked
      const status = !entry.available ? 'Check the project folder and review it again.' :
        entry.saved ? 'Showing the last approved catalog. Review the project to accept changes.' :
          'This catalog uses a local folder. Repository listings are offline.'
      const refresh = row('refreshLocalShop', 'Review Local Files…', '', disabled)
      if (layer.fromShelf) return { title: entry.name, detail: 'Local project  ·  v' + entry.version,
        text: disabled ? 'Use a windowed desktop to review changes to this project.' : status,
        controls: entry.id, rows: [refresh, done] }
      return { title: entry.name, detail: 'Local project  ·  v' + entry.version,
        text: status, controls: entry.id, rows: [
          ...(index >= 0 ? [row('openStore-' + index, 'Browse Shop')] : []),
          refresh, row('removeLocalShop', 'Remove Shop…', '', disabled), done] }
    }
    case 'shops': {
      const { gallery, trust } = pages
      const trusted = trust.trusted(gallery)
      const local = menu.home.localShops
      const capacity = local && (local.count + ' / ' + local.limit)
      const remote = menu.home.publicShops
      const hint = local?.blocked || remote?.blocked ? 'Check saved shops' : menu.desktopBlocked ? 'Windowed desktop only' :
        local?.canAdd ? '' : 'Limit reached'
      const github = hint || menu.repositories?.shopReason
      const registration = menu.catalogChecks?.gallery?.registered
      const reason = trust.blocked(gallery) ? 'Check preferences' : menu.desktopBlocked ? 'Windowed desktop only' :
        !trusted && menu.suspended ? 'Close the game first' : ''
      return { title: 'Manage Shops', detail: 'Catalogs and permissions',
      text: local?.blocked || remote?.blocked ? 'Check the saved subscriptions. Unreadable records are unchanged.' :
        'Browse saved catalogs or add a shop from GitHub or a local folder.',
      rows: [...(local ? [row('addLocalShop', 'Add Local Shop…', hint || capacity, !!hint)] : []),
        ...(remote && menu.repositories ? [row('githubShop', 'Add Shop from GitHub…', github || capacity, !!github)] : []),
        ...(local?.descriptors || []).map((item, i) => row('manageLocal-' + i, item.name,
          !item.available ? 'Check files' : item.saved ? 'Saved catalog' : 'Local  ·  v' + item.version)),
        ...(remote?.descriptors || []).map((item, i) => row('managePublic-' + i, item.name,
          !item.available ? 'Check files' : 'Public  ·  v' + item.version)),
        ...pages.stores.flatMap((shop, i) => ['local', 'public'].includes(shop.channel) ? [] :
          [row('openStore-' + i, shop.name, 'v' + shop.version)]),
        ...(gallery ? [{ ...row('gameTrust', trusted ? 'Turn Off Gallery Trust' : 'Trust Gallery for Games…',
          reason || (trusted ? 'Trusted' : 'Review each game'), !!reason), checked: trusted }] : []),
        ...(menu.catalogChecks?.included ? [row('catalogChecks', 'Gallery Checks…', menu.catalogChecks.status)] : []),
        ...(gallery ? permissions(menu) : []),
        ...(registration ? [row('removeGallery', 'Remove Game Gallery…',
          menu.desktopBlocked ? 'Windowed desktop only' : gallery ? '' : 'Saved files unavailable', menu.desktopBlocked)] : []),
        row('refresh', 'Check Included Files', '', !pages.stores.some(shop =>
          !['local', 'public'].includes(shop.channel))), done] }
    }
    default: throw new Error('Unknown shop page')
  }
}

module.exports = { shopPanel, about }
