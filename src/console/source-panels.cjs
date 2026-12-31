'use strict'
const field = (title, source) => ({ title, source })
const identity = row => 'Owner ID ' + row.owner + '  ·  Repository ID ' + row.repository
const access = release => release.network === 'https' ? 'Asks for HTTPS at launch' : 'Offline'
const version = release => 'v' + release.version + '  ·  ' + access(release)
const folder = point => point.subdirectory ?? 'Repository root'
const button = replacing => replacing ? 'Update & Change Source' : 'Accept New Source'
// Leave both ends of long locations visible. Full, unabridged values
// are always available with X. Count wide characters conservatively.
const units = c => /[ -~]/.test(c) ? 1 : 2
function shorten(value, width) {
  const chars = [...value]
  if (chars.reduce((n, c) => n + units(c), 0) <= width) return value
  const fit = (part, max) => {
    const out = []
    for (const c of part) {
      if ((max -= units(c)) < 0) break
      out.push(c)
    }
    return out
  }
  const start = fit(chars, width - 14)
  return start.join('') + '…' + fit(chars.reverse(), 12).reverse().join('')
}

function checkSources(offer) {
  const { shop, change, revision, replacing } = offer
  return { title: replacing ? 'Check this update source?' : 'Check the new source?',
    detail: shop.name + '  ·  ' + change.id,
    text: 'GitHub receives these public repository names. TeleOS will check their identities, versions and files. ' +
      'You can review the results before deciding.',
    fields: [field('Shop', revision.source), field('Previous repository', change.from.url),
      ...change.steps.map((step, i) => field(i + 1 === change.steps.length ? 'Proposed repository' :
        'Intermediate repository', step.to.url))], button: 'Check Sources' }
}

function packageFields(name, value) {
  return [field(name + '  ·  ' + version(value), value.source), field('Package folder', folder(value)),
    field(identity(value), 'Branch  ·  ' + value.branch), field('Commit', value.commit),
    field('Manifest SHA-256', value.digest), field('Update policy', value.policy ?? 'Default'),
    ...(value.tag ? [field('Release', value.tag.name ?? value.tag)] : []),
    ...(value.minimum ? [field('Minimum TeleOS', value.minimum)] : [])]
}

function details(review) {
  const { name, title, change, previous, destination, installed, revision, replacing, access: gate } = review
  const owner = change.sameOwner ? 'Verified same GitHub owner' : 'GitHub ownership changes'
  const fields = [field(title, change.id), field('Shop  ·  ' + name + '  ·  v' + review.shopVersion, revision.source),
    field(identity(revision), 'Branch  ·  ' + revision.branch), field('Shop commit', revision.commit),
    field('Catalog SHA-256', revision.manifest), field('Source history SHA-256', revision.moves)]
  if (revision.tag) fields.push(field('Shop release', revision.tag.name))
  fields.push(...packageFields('Previously reviewed', previous))
  for (const [i, step] of change.steps.entries()) {
    const middle = review.intermediate[i]
    if (middle) fields.push(field('Intermediate repository', step.to.url),
      field(identity(step.to), folder(step.to)), field('Branch  ·  ' + middle.branch, middle.commit))
    if (step.reason) fields.push(field('Publisher explanation  ·  ' + name, step.reason))
  }
  fields.push(...packageFields('Proposed', destination))
  if (gate) fields.push(field('Separate access requirement', gate.type + '  ·  ' + gate.url))
  if (installed) {
    fields.push(field('Installed  ·  ' + version(installed), installed.commit))
    if (replacing) fields.push(field('Download', review.count + ' files  ·  ' + review.size.toLocaleString('en-US') + ' bytes'))
  }
  const note = replacing ?
    'Replace the installed game and use the new source for future updates. The previous copy stays in recovery. ' +
      'The game controls save compatibility.' :
    'This changes the listing only. Your installed copy, its update source and permissions stay as they are.'
  const from = replacing ? installed : previous
  const summary = {
    owner, name, title, note,
    points: [from, destination].map((point, i) => ({ name: i ? 'Proposed' : replacing ? 'Installed' : 'Previous',
      address: point.source.replace('https://github.com/', ''), folder: folder(point), version: version(point) })),
    reason: change.steps.at(-1).reason ?? change.steps.find(step => step.reason)?.reason,
    steps: change.steps.length
  }
  return { fields, summary }
}

function desktopSource(review, token) {
  const { fields, summary } = details(review)
  const { replacing } = review
  const links = ['Previous repository', 'Proposed repository', 'Proposed commit'].map((label, i) =>
    ({ key: 'pkgVisit-' + token + '-' + i, label }))
  return { title: replacing ? 'Change the update source?' : 'Review New Source', detail: review.title,
    text: summary.note, fields, links, summary,
    check: replacing ? 'I agree to replace this game and switch its future update source' :
      'I reviewed the repositories and accept the new listing source', button: button(replacing) }
}

function controllerSource(review) {
  const { fields, summary } = details(review)
  const lines = []
  for (const text of [summary.owner, summary.note, ...fields.flatMap(row => [row.title, row.source])]) {
    let line = '', length = 0
    for (const c of text) {
      const count = units(c)
      if (length + count > 55) { lines.push(line); line = ''; length = 0 }
      line += c
      length += count
    }
    if (line) lines.push(line)
  }
  const pages = []
  while (lines.length) pages.push(lines.splice(0, 7))
  return { pages, summary: { ...summary, title: shorten(summary.title, 48), name: shorten(summary.name, 36),
    reason: summary.reason && shorten(summary.reason, 120),
    points: summary.points.map(row => ({ ...row, address: shorten(row.address, 38), folder: shorten(row.folder, 38) })) } }
}

function movePanel(layer, row) {
  const { player, phase, token, pages, page, summary, replacing } = layer
  const rows = [row('back', 'Cancel')]
  const seat = 'Player ' + player + '  ·  '
  if (!summary) return { token, title: 'Checking both sources…', text: 'Checking the shop and game on GitHub.',
    controls: seat + 'B to cancel', rows }
  if (page !== null) return { token, title: 'Source Details', detail: seat + 'Page ' + (page + 1) + ' of ' + pages.length,
    text: pages[page].join('\n'), controls: 'Arrows to read  ·  X to return  ·  B to cancel', sourceDetails: true, rows }
  const busy = phase === 'checking', armed = phase === 'armed'
  const title = busy ? replacing ? 'Verifying and installing…' : 'Rechecking the source…' :
    replacing ? 'Change the update source?' : 'Review New Source'
  if (!busy) rows.push(row('padChoose', button(replacing), '', !armed))
  const hint = busy ? 'B to cancel' : (armed ? 'Right, release, then confirm' : 'Release all controls') +
    '  ·  X for details  ·  B to cancel'
  return { token, title, detail: summary.title, text: summary.note, summary,
    controls: seat + hint, rows, padReady: phase === 'waiting' ? token : undefined }
}

module.exports = { checkSources, desktopSource, controllerSource, movePanel }
