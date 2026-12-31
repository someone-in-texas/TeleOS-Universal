'use strict'
const { createHash } = require('node:crypto')
const { packageVersion, compareVersions } = require('../packages/identity.cjs')
const { mediaPath } = require('../packages/listing.cjs')
const { manifestFor, limitFor, releaseInfo } = require('./manifest.cjs')
const { verifiedTag } = require('./releases.cjs')
const { identity, packageInfo } = require('./check.cjs')
const { validCommit } = require('./history.cjs')
const { publicSnapshot } = require('./github.cjs')
const { checkReview } = require('./shop-history.cjs')

function check(ok) {
  if (!ok) throw new Error('The public package differs from this listing')
}

// Read one pinned declaration after the source review. Keep the selected
// repository separate from any upstream suggested by the package itself.
async function pinnedListing(item, { signal, previous, installed, requireRelease, reader = publicSnapshot } = {}) {
  const { kind, commit, repository: source, subdirectory, expectedID, access } = item
  const { owner, repository } = item.identity ?? {}
  const name = manifestFor(kind)
  check(!access && !item.rolling && validCommit(commit) && source && expectedID && owner && repository)
  const prefix = subdirectory === undefined ? '' : mediaPath(subdirectory) + '/'
  signal?.throwIfAborted()
  const request = { source, kind, owner, repository, pin: commit, previous }
  if (installed) {
    check(!previous || previous === installed.commit)
    request.branch = installed.branch
    request.previous = installed.commit
    if (installed.tag) request.approved = {
      name: installed.tag, commit: installed.commit, version: installed.version
    }
  }
  const snapshot = await reader(request, signal)
  const revision = snapshot.revision
  identity(revision)
  check(revision.source === source && revision.owner === owner && revision.repository === repository &&
    revision.commit === commit && (!installed || revision.branch === installed.branch))
  const bytes = await snapshot.file(prefix + name, limitFor(kind))
  const info = releaseInfo(kind, bytes)
  check(info.id === expectedID)
  packageVersion(info.version)
  if (installed) check(compareVersions(info.version, installed.version) > 0)
  const requireTag = requireRelease === true || info.policy === 'release' || installed?.policy === 'release'
  const tag = requireTag ? await snapshot.published(info.version) : undefined
  if (requireTag) verifiedTag(tag, commit, info.version)
  const release = Object.freeze({ ...revision, ...info, subdirectory, tag })
  packageInfo(release)
  checkReview(item.review, release)
  signal?.throwIfAborted()
  return { release, snapshot, bytes, prefix }
}

// The package is inside the reviewed shop repository. The host verifies
// the live catalog separately. Here even a README-only advance must still
// supply the exact original subtree, not files from the newer branch tip.
async function folderListing(item, { reader, signal, previous, installed }) {
  check(!previous && !installed && !item.access && !item.repository)
  const { revision, kind, folder, expectedID, digest, listing } = item
  identity(revision)
  const { source, owner, repository, branch, commit, manifest } = revision
  const name = manifestFor(kind)
  const prefix = mediaPath(folder) + '/'
  signal.throwIfAborted()
  const snapshot = await reader({ source, owner, repository, branch, kind, pin: commit }, signal)
  identity(snapshot.revision)
  check(['source', 'owner', 'repository', 'branch', 'commit'].every(key => snapshot.revision[key] === revision[key]))
  const catalog = await snapshot.file('TeleOS-Shop.xml', 256 * 1024)
  check(createHash('sha256').update(catalog).digest('hex') === manifest)
  const tree = await snapshot.index()
  tree.verify('TeleOS-Shop.xml', catalog)
  const bytes = await snapshot.file(prefix + name, limitFor(kind))
  const info = releaseInfo(kind, bytes)
  check(info.id === expectedID && info.digest === digest)
  const release = Object.freeze({ ...snapshot.revision, ...info, subdirectory: folder, catalog: manifest, listing })
  packageInfo(release)
  signal.throwIfAborted()
  return { release, snapshot, bytes, prefix }
}

module.exports = { pinnedListing, folderListing }
