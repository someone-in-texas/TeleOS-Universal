'use strict'
const { shopRevision, shopEntry, folderEntry, rollingEntry } = require('../runtime/shops.cjs')
const { policyLabel } = require('../updates/manifest.cjs')

const field = (title, source) => ({ title, source })
const identity = value => 'Owner ID ' + value.owner + '  ·  Repository ID ' + value.repository
const mappingName = profile => (profile.driver === 'hid' ? 'HID reports' : 'System gamepad') + '  ·  ' + profile.layout
const change = (from, to) => from === to ? to : from + ' → ' + to
const accessLabel = pkg => pkg.network === 'https' ? 'Asks at launch (HTTPS)' : 'Offline'
const gameRisk = pkg => pkg.network === 'https' ?
  'This game runs code and can change saves. It asks for Internet access at each launch.' :
  'This offline game runs the author’s code and can change its saved data.'

function versionChange(current, next) {
  const label = item => item.version ? 'v' + item.version : item.commit?.slice(0, 7) || 'Local copy'
  if (!current.commit) return label(current) + ' → ' + (current.version === next.version ?
    next.commit.slice(0, 7) : label(next))
  if (current.version !== next.version) return label(current) + ' → ' + label(next)
  return (next.version ? label(next) + '  ·  ' : '') + current.commit.slice(0, 7) + ' → ' + next.commit.slice(0, 7)
}

// Only text and action IDs go to Home. No preferences, transport records,
// file handles or paths are part of a rendered approval.
function sources(shop, item, installed) {
  const seed = shopRevision(shop)
  const rows = [field(shop.name, seed.source), field(identity(seed), seed.branch + '  ·  ' + seed.commit)]
  if (folderEntry(shop, item)) {
    rows.push(field(item.id, item.folder))
    return { title: 'Check this package?', detail: 'One shop folder',
      text: 'GitHub receives the public shop name. Universal checks the original shop, package declaration ' +
        'and file list. It will ask again before installing a personal copy.',
      fields: rows, button: 'Check Source' }
  }
  if (item) {
    const spec = shopEntry(shop, item) ?? rollingEntry(shop, item)
    rows.push(field(spec.expectedID, spec.repository), field(identity(spec.identity), spec.commit))
    if (spec.rolling) rows.push(field('Updates follow this repository', 'Branch  ·  ' + spec.review[0]))
    if (spec.subdirectory) rows.push(field('Package folder', spec.subdirectory))
  }
  if (installed) rows.push(field(installed.version ? 'Installed v' + installed.version : 'Installed', installed.commit))
  return { title: installed ? 'Check for an update?' : item ? 'Check this package?' :
    shop.channel === 'public' ? 'Check this shop?' : 'Check the Game Gallery?',
    detail: 'One source check', text: 'GitHub receives these public repository names. ' +
      'Universal checks the catalog' + (item ? ', package declaration and file list' : '') +
      ' without signing in or installing anything.',
    fields: rows, button: 'Check Source' }
}

function enable(shop) {
  const seed = shopRevision(shop)
  return { title: 'Allow controller installs?', detail: shop.name,
    text: 'Anyone with a controller could install versions you approve, including in full screen. ' +
      'Games run code. Mappings can change your controls.',
    controls: 'Review each version in a window first. This covers new installs only. Game trust is separate.',
    fields: [field(seed.source, identity(seed)), field('Branch  ·  ' + seed.branch, seed.commit)],
    button: 'Allow Controller Installs' }
}

function packageDetails(shop, plan, approving, trusted, installed, view) {
  const pkg = plan.release
  const game = pkg.kind === 'game'
  const direct = pkg.channel === 'repository'
  const seed = shopRevision(shop)
  const files = plan.count.toLocaleString('en-US') + (plan.count === 1 ? ' file' : ' files') +
    '  ·  ' + plan.size.toLocaleString('en-US') + ' bytes'
  const version = pkg.title + (pkg.version ? '  ·  v' + pkg.version : '')
  if (game && trusted && !installed) {
    return { title: 'Install this game?', detail: version,
      text: gameRisk(pkg),
      controls: shop.name + '  ·  Trusted for games\n' + files +
        (direct ? '\nUpdates follow the selected repository.' : ''), button: 'Install Game' }
  }
  const rows = [
    field(pkg.source, identity(pkg)), field('Branch  ·  ' + pkg.branch, pkg.commit),
    field('Package ID', pkg.id), field('Package folder', pkg.subdirectory ?? 'Repository root'),
    field('Download', files), field('Update source', pkg.catalog ? 'Independent copy' :
      direct ? 'Selected repository' : 'Reviewed shop versions')
  ]
  if (direct && pkg.upstream && pkg.source.toLowerCase() !== pkg.upstream.toLowerCase()) {
    rows.push(field('Different upstream in XML', pkg.upstream + '  ·  Updates stay with the selected repository.'))
  }
  if (pkg.catalog && pkg.upstream) rows.push(field('Declared upstream for separate checks', pkg.upstream))
  if (!installed && !pkg.catalog) rows.push(field('Package policy', policyLabel(pkg)))
  if (!installed && plan.mapping) rows.splice(3, 0, field('Mapping', mappingName(plan.mapping)))
  if (pkg.minimum) rows.push(field('Requires TeleOS', pkg.minimum))
  if (pkg.tag) rows.push(field('Published release', pkg.tag.name))
  if (!pkg.catalog) rows.push(field('Shop  ·  ' + shop.name, seed.source), field(identity(seed), seed.branch + '  ·  ' + seed.commit))
  const risk = game ? gameRisk(pkg) + ' ' +
    'Universal copies it to MyCartridges.' : 'A bad mapping can interfere with input. Universal copies only ' +
    'Controller.xml into MyControllers. It grants no device permissions.'
  if (installed) {
    const before = policyLabel({ ...installed, policy: installed.policy ?? undefined })
    const access = game ? change(accessLabel(installed), accessLabel(pkg)) : change(mappingName(view), mappingName(plan.mapping))
    rows.splice(1, 0, field('Access', access), field('Package policy', change(before, policyLabel(pkg))),
      field(installed.version ? 'Installed v' + installed.version : 'Installed', installed.commit))
    if (installed.tag) rows.push(field('Installed release', installed.tag))
    return { title: game ? 'Update this game?' : 'Update this mapping?',
      detail: pkg.title + '  ·  ' + versionChange(installed, pkg),
      text: risk + ' The previous files stay in a recovery folder.',
      fields: rows, check: trusted && game ? undefined : 'I reviewed and trust this GitHub repository URL',
      button: game ? 'Update Game' : 'Update Controller' }
  }
  return { title: approving ? 'Approve this version for a controller?' :
    game ? 'Add this game?' : 'Import this controller?', detail: version,
    text: (approving ? 'Save approval now so anyone with a controller can install this exact version later. ' : '') + risk,
    fields: rows, check: 'I reviewed and trust this GitHub repository URL',
    button: approving ? 'Approve for Controller' : game ? 'Install Game' : 'Import Controller' }
}

function shopSource(source) {
  return { title: 'Check this shop?', detail: 'One source check',
    text: 'GitHub receives this repository name. Universal checks TeleOS-Shop.xml, the file list, ' +
      'artwork, music and any package descriptions in this shop. Linked repositories stay offline.',
    fields: [field('Public GitHub repository', source)], button: 'Check Source' }
}

function shopDetails({ revision, publisher, listings }, shops) {
  const { source, name, id, version, policy, branch, commit, tag } = revision
  const duplicate = shops.some(shop => shop.id === id)
  const fields = [field(publisher, source), field(identity(revision), branch + '  ·  ' + commit),
    field(id, listings + (listings === 1 ? ' listing' : ' listings') + '  ·  ' + policy + ' policy' +
      (tag ? '  ·  ' + tag.name : ''))]
  return { title: 'Add this shop?', detail: name + '  ·  v' + version,
    text: (duplicate ? 'Another shop uses this ID. The sources stay separate. ' : '') +
      'Save this catalog for offline browsing. Automatic checks, game trust and controller installs start off.',
    fields, button: 'Add Shop' }
}

function repositorySource(item, installed, shared, authenticated = false) {
  const name = item.kind === 'game' ? 'cartridge.xml' : 'Controller.xml'
  const sourceLabel = installed?.privateSource ? 'Private GitHub repository' :
    authenticated && !installed && !shared ? 'GitHub repository' : 'Public GitHub repository'
  const fields = [field(sourceLabel, item.source)]
  if (installed) {
    fields.push(field(identity(installed), installed.branch + '  ·  ' + installed.commit))
  }
  if (shared) {
    fields.push(field(identity(shared.current), shared.current.branch + '  ·  ' + shared.expected.commit))
  }
  const original = installed ?? shared?.current
  return { title: 'Check this repository?', detail: original ? 'Update  ·  ' + original.id : 'One source check',
    text: authenticated ?
      'Use your GitHub CLI login to read the file list and ' + name + ' at this address. Nothing is installed.' :
      'GitHub receives this repository name. Universal checks the file list and reads ' + name +
        ' at the root without signing in or installing anything.', fields, button: 'Check Source' }
}

function repositoryDetails(plan, installed, view, authenticated = false) {
  const pkg = plan.release
  const game = pkg.kind === 'game'
  const current = installed ?? plan.shared?.current
  const version = current ? versionChange(current, pkg) : pkg.version ? 'v' + pkg.version : pkg.commit.slice(0, 7)
  const detail = pkg.title + '  ·  ' + version
  const before = current && policyLabel({ ...current, policy: current.policy ?? undefined })
  const policy = policyLabel(pkg)
  const files = plan.count.toLocaleString('en-US') + (plan.count === 1 ? ' file' : ' files') +
    '  ·  ' + plan.size.toLocaleString('en-US') + ' bytes'
  const rows = [field(pkg.privateSource ? 'Private GitHub repository' : 'Source', pkg.source),
    field(identity(pkg), 'Branch  ·  ' + pkg.branch),
    field('Package ID', pkg.id), field('Revision', pkg.commit)]
  if (authenticated) rows.splice(1, 0, field('GitHub CLI', 'Download with your active github.com login'))
  if (game && current) rows.splice(1, 0, field('Access', change(accessLabel(current), accessLabel(pkg))))
  if (plan.mapping) rows.push(field('Mapping', view ? change(mappingName(view), mappingName(plan.mapping)) :
    mappingName(plan.mapping)))
  if (installed) rows.push(field('Installed revision', installed.commit))
  rows.push(field('Update policy', current ? change(before, policy) : policy), field('Download', files))
  if (pkg.tag) rows.push(field('Published release', pkg.tag.name))
  if (pkg.minimum) rows.push(field('Requires TeleOS', pkg.minimum))
  if (pkg.upstream && pkg.upstream.toLowerCase() !== pkg.source.toLowerCase()) {
    rows.push(field('Different upstream in XML', pkg.upstream + '  ·  Updates stay with the selected repository.'))
  }
  const risk = game ? gameRisk(pkg) :
    'Only Controller.xml will be copied. A mapping can change your controls. Device access stays off.'
  const copy = plan.shared && !view ? ' Install a new copy in MyCartridges. Your progress stays with the game. ' +
    'The original folder stays in place.' : plan.shared ? ' Replace the copy in ' +
    (game ? 'MyCartridges' : 'MyControllers') + ' and keep the original folder for recovery.' :
    installed ? ' The previous files stay in a recovery folder.' : ''
  return { title: current ? game ? 'Update this game?' : 'Update this mapping?' :
    game ? 'Add this game?' : 'Import this controller?', detail,
    text: (pkg.privateSource ? 'Keep the downloaded files and their source details private. ' : '') + risk + copy,
    fields: rows,
    check: 'I reviewed and trust this GitHub repository URL',
    button: current ? game ? 'Update Game' : 'Update Controller' : game ? 'Install Game' : 'Import Controller' }
}

function working(title, item) {
  return { title, detail: item?.label ?? 'Game Gallery', text: 'You can cancel before activation.' }
}

function packagePanel(menu, layer, row) {
  const { model, action, toggle, checked } = layer
  const { title, detail, text, controls, check, fields, button } = model
  const rows = [row('back', 'Cancel')]
  for (const link of model.links ?? []) rows.push({ ...row(link.key, link.label, '', menu.desktopBlocked), github: true })
  if (check) rows.push({ ...row(toggle, check, '', menu.desktopBlocked), checked })
  if (button) rows.push(row(action, button, '', menu.desktopBlocked || (!!check && !checked)))
  return { title, detail, text, controls, fields, rows, ...(model.summary && { summary: model.summary }) }
}

module.exports = { sources, enable, packageDetails, working, packagePanel, repositorySource, repositoryDetails,
  shopSource, shopDetails, versionChange }
