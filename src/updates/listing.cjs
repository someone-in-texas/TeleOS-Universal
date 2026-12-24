'use strict'
const { packageVersion } = require('../packages/identity.cjs')
const { mediaPath } = require('../packages/listing.cjs')
const { manifestFor, limitFor, releaseInfo } = require('./manifest.cjs')
const { verifiedTag } = require('./releases.cjs')
const { identity, packageInfo } = require('./check.cjs')
const { validCommit } = require('./history.cjs')
const { publicSnapshot } = require('./github.cjs')

function check(ok) {
  if (!ok) throw new Error('The public package differs from this listing')
}

// Read one pinned declaration after the source review. Keep the selected
// repository separate from any upstream suggested by the package itself.
async function pinnedListing(item, { signal, previous, reader = publicSnapshot } = {}) {
  const { kind, commit, repository: source, subdirectory, expectedID, access } = item
  const { owner, repository } = item.identity ?? {}
  const name = manifestFor(kind)
  check(!access && validCommit(commit) && source && expectedID && owner && repository)
  const prefix = subdirectory === undefined ? '' : mediaPath(subdirectory) + '/'
  signal?.throwIfAborted()
  const snapshot = await reader({ source, kind, owner, repository, pin: commit, previous }, signal)
  const revision = snapshot.revision
  identity(revision)
  check(revision.source === source && revision.owner === owner && revision.repository === repository &&
    revision.commit === commit)
  const bytes = await snapshot.file(prefix + name, limitFor(kind))
  const info = releaseInfo(kind, bytes)
  check(info.id === expectedID)
  packageVersion(info.version)
  const tag = info.policy === 'release' ? await snapshot.published(info.version) : undefined
  if (info.policy === 'release') verifiedTag(tag, commit, info.version)
  const release = Object.freeze({ ...revision, ...info, subdirectory, tag })
  packageInfo(release)
  signal?.throwIfAborted()
  return { release, snapshot, bytes, prefix }
}

module.exports = { pinnedListing }
