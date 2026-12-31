'use strict'
const { isDeepStrictEqual } = require('node:util')
const { catalog } = require('../packages/catalog.cjs')
const { boundedLabel } = require('../packages/characters.cjs')
const { gameID } = require('../packages/cartridge.cjs')
const { seed } = require('../packages/gallery.cjs')
const { githubSource, packageVersion, updatePolicy, compareVersions, trimmed } = require('../packages/identity.cjs')
const { identity } = require('./check.cjs')
const { shopKey } = require('./approvals.cjs')
const { verifiedTag } = require('./releases.cjs')
const { offers } = require('./resolver.cjs')
const { shopSnapshot } = require('./github.cjs')
const { fetchMedia, readMedia, priorMediaDigest, manifest } = require('./shop-media.cjs')
const { reconcileShop, rememberListing, checkedSources } = require('./shop-history.cjs')
const { loadPreview } = require('./preview.cjs')

function check(ok) {
  if (!ok) throw new Error('Review this shop’s public identity, policy and published files again')
}

// An independent source may copy a name, logo or XML ID. Only the
// dedicated Game Gallery reader can represent the included repository.
function independent(source) {
  const parsed = githubSource(source)
  check(parsed.url === source && parsed.identity !== githubSource(seed.source).identity)
  return parsed
}

function revisionFor(transport, details, contents, tag) {
  const { source, owner, repository, branch, commit } = transport
  const { id, name, version, policy, manifest } = details
  independent(source)
  identity(transport)
  check(repository !== seed.repository && gameID(id) && id.includes('.') && boundedLabel(name, 80) && name === trimmed(name))
  packageVersion(version)
  check(updatePolicy(policy, version) && [manifest, contents].every(value =>
    typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)))
  const moves = typeof details.moves === 'object' ? details.moves?.digest : details.moves
  check(moves === undefined || typeof moves === 'string' && /^[a-f0-9]{64}$/.test(moves))
  if (policy === 'release') verifiedTag(tag, commit, version)
  else check(tag === undefined)
  return Object.freeze({ source, owner, repository, branch, commit, id, name, version, policy, manifest, contents,
    ...(moves && { moves }), ...(tag && { tag: Object.freeze({ name: tag.name, commit }) }) })
}

function checkedRevision(saved) {
  const value = revisionFor(saved, saved, saved.contents, saved.tag)
  check(isDeepStrictEqual(value, saved))
  return value
}

function restoreStorefront(previous, bytes) {
  const revision = checkedRevision(previous.revision)
  const { shop, xml } = readMedia(bytes, revision.contents)
  check(isDeepStrictEqual(revision, revisionFor(revision, shop, revision.contents, revision.tag)))
  const state = checkedSources(revision, previous.history, previous.sources)
  const { history, sources } = reconcileShop(shop, previous.history, true, state)
  return { revision, history, shop, xml, ...(sources && { sources }) }
}

async function readCandidate(access, tag, expected, signal) {
  const xml = await access.file(manifest, 256 * 1024)
  const details = catalog(xml)
  check(details.id === expected.id && details.policy === expected.policy)
  if (expected.commit && (expected.commit === access.revision.commit ||
      (details.policy !== 'commit' && compareVersions(expected.version, details.version) >= 0))) {
    check(details.manifest === expected.manifest)
  }
  if (tag || details.policy === 'release') {
    check(details.policy === 'release')
    verifiedTag(tag, access.revision.commit, details.version)
  }
  const media = await fetchMedia(access, xml, signal)
  const revision = revisionFor(access.revision, media.shop, media.cache.digest, tag)
  return { ...media, revision }
}

// A player may have already accepted every destination on an older
// reader. Rebuild that exact commit, including its original asset digest.
// No new listing, changed pin, permission or source decision can enter.
async function earlierSnapshot(previous, live, next, signal) {
  const { revision: current, history } = previous
  const prior = current.commit === next.revision.commit ? next :
    await readCandidate(live.accepted, current.tag, current, signal)
  const { contents, moves } = prior.revision
  check(moves && isDeepStrictEqual(prior.revision, { ...current, contents, moves }) &&
    next.revision.contents === contents && next.revision.moves === moves &&
    priorMediaDigest(prior.cache) === current.contents)
  const state = reconcileShop(prior.shop, history)
  check(!state.changed.length && !state.sources.retired.length && !state.sources.skipped.length &&
    isDeepStrictEqual(state.history, history))
  return { ...prior, history, sources: state.sources }
}

// A failed check leaves the accepted revision and all permissions alone.
// During install a new offer blocks activation until independently reviewed.
// Missing media can be repaired at the exact accepted commit, even after
// the publisher advances the branch without publishing a newer edition.
async function reviewStorefront(source, {
  previous, signal, reader = shopSnapshot, packages, permit = () => false, verify = false, recover = false
} = {}) {
  independent(source)
  const current = previous && checkedRevision(previous.revision)
  const sources = current && checkedSources(current, previous.history, previous.sources)
  check(!current || (current.source === source && Array.isArray(previous.history)))
  check((!verify && !recover) || (current && !(verify && recover)))
  signal?.throwIfAborted()
  const live = await reader({ source, current }, signal)
  identity(live.revision)
  check(live.revision.source === source && live.revision.repository !== seed.repository &&
    (!current || shopKey(current) === shopKey(live.revision)))
  const same = current && current.commit === live.revision.commit
  let next
  if (same) check(isDeepStrictEqual(current.tag, live.tag))
  if (!same || recover) {
    next = await readCandidate(live, live.tag, current ?? live.discovered, signal)
    const changed = !current || offers(current, next.revision)
    const earlier = !changed && !current.moves && next.revision.moves
    if (earlier) {
      check(isDeepStrictEqual(next.revision.tag, current.tag))
      next = await earlierSnapshot(previous, live, next, signal)
      if (verify) next = undefined
    } else if (!changed) {
      check(next.revision.contents === current.contents && isDeepStrictEqual(next.revision.tag, current.tag))
      if (recover && !same) next = await readCandidate(live.accepted, current.tag, current, signal)
      else if (!recover) next = undefined
      if (next) check(isDeepStrictEqual(next.revision, current))
    }
    if (next && !earlier) {
      check(!verify)
      const result = reconcileShop(next.shop, previous?.history, !changed, sources)
      if (result.sources) next.sources = result.sources
      const allowed = ({ item }) => !!(item.expectedID && item.identity && !item.access && permit(item) === true)
      check(result.changed.every(allowed))
      let history = result.history
      for (const change of result.changed) {
        check(allowed(change))
        const { release } = await loadPreview(change.item, { reader: packages, signal, previousCommit: change.previous })
        history = rememberListing(history, change.item, release)
      }
      next.history = history
    }
  }
  signal?.throwIfAborted()
  check(isDeepStrictEqual(await live.recheck(), live.revision))
  signal?.throwIfAborted()
  return next
}

module.exports = { independent, checkedRevision, restoreStorefront, reviewStorefront }
