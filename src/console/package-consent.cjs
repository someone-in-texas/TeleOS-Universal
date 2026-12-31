'use strict'
const { compatible } = require('../updates/check.cjs')
const { validNetwork } = require('../packages/identity.cjs')
const { version } = require('../../package.json')

// A display summary may veto a changed offer. It can never approve one.
// The host still resolves the authenticated listing and verifies the
// opaque grant (or the current trusted-game choice) before transfer.
function summary(item, plan, card) {
  const release = plan?.release
  const shown = release ? { title: release.title, version: release.version, digest: release.digest,
    network: release.network, minimum: release.minimum } :
    (card?.preview || card?.folder && card.details) && {
      title: card.label, version: card.details.version, digest: card.details.manifest,
      network: card.details.network, minimum: card.details.minimum }
  if (!shown?.title || !shown.version || !shown.digest || !validNetwork(item.kind, shown.network) ||
      !compatible(version, shown.minimum) || item.access || !item.packageID) return
  return Object.freeze(shown)
}

function matches(shown, release) {
  return !!shown && ['title', 'version', 'digest', 'network', 'minimum'].every(key => shown[key] === release[key])
}

function pages(item, revision, shown) {
  const rows = [shown.title + '  ·  v' + shown.version, item.packageID, item.repository,
    'Owner ID ' + item.identity.owner, 'Repository ID ' + item.identity.repository,
    'Version', item.commit, item.subdirectory, 'Shop', revision.source,
    'Branch  ·  ' + revision.branch, revision.commit]
  return sourcePages(rows)
}

function sourcePages(rows) {
  const lines = []
  for (const row of rows.filter(Boolean)) {
    const chars = [...row]
    while (chars.length) lines.push(chars.splice(0, 48).join(''))
  }
  const pages = []
  while (lines.length) pages.push(lines.splice(0, 6))
  return pages
}

function controllerPanel(layer, row) {
  if (layer.move) return require('./source-panels.cjs').movePanel(layer, row)
  const { name, player, shown, mapping, trusted, phase, token, pages, page, linkedChange } = layer
  const previous = layer.previous || linkedChange
  if (page !== null) return {
    token,
    title: layer.check ? 'Public sources' : 'Approved source',
    detail: 'Player ' + player + '  ·  Page ' + (page + 1) + ' of ' + pages.length,
    text: pages[page].join('\n'), controls: 'Use the arrows to read. Press Details to return.',
    rows: [row('back', 'Cancel')]
  }
  const busy = phase === 'checking', armed = phase === 'armed'
  if (layer.check) {
    const preview = layer.check === 'preview'
    return { token, title: preview ? 'Check this preview?' : 'Check this shop now?', detail: name,
      text: (preview ? 'GitHub receives the game repository name. Save the preview and check the version.' :
        'GitHub receives public repository names. Check the catalog, artwork and listed versions.') +
        '\nOne check only. No game will run or install.',
      controls: 'Player ' + player + '  ·  ' + (armed ?
        'Details for sources. Press Right, release, then confirm.' : 'Release all controls.'),
      rows: [row('back', 'Cancel'), row('padChoose', preview ? 'Check Preview' : 'Check Now', '', !armed)],
      padReady: phase === 'waiting' ? token : undefined }
  }
  const title = busy ? 'Verifying and installing…' :
    previous ? 'Update this game?' : mapping ? 'Import this controller?' : 'Install this game?'
  const risk = mapping ? 'Only Controller.xml will be copied. It can change your controls.' :
    shown.network === 'https' ? 'Runs code and can change saves. Asks for Internet access at launch.' :
      'This offline game runs code and can change its saved data.'
  const scope = trusted ? 'Trusted for games' : 'Approved version'
  const hint = busy ? 'Back or Home cancels.' : !armed ? 'Release all controls.' :
    'Press Right, release, then confirm.' + (trusted ? '' : ' Press Details to review the source.')
  const rows = [row('back', 'Cancel')]
  const label = previous ? 'Update Game' : mapping ? 'Import Controller' : 'Install Game'
  if (!busy) rows.push(row('padChoose', label, '', !armed))
  const version = linkedChange || (previous ? 'v' + previous + ' → ' : '') + 'v' + shown.version
  return { token, title, detail: shown.title + '  ·  ' + version,
    text: name + '  ·  ' + scope + '\n' + risk + (previous ? ' The previous files stay in recovery.' : '') +
      '\nConfirm to check GitHub and download this version.',
    controls: 'Player ' + player + '  ·  ' + hint, rows, padReady: phase === 'waiting' ? token : undefined }
}

module.exports = { summary, matches, pages, sourcePages, controllerPanel }
