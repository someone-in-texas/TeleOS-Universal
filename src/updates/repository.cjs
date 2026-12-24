'use strict'
const { createHash } = require('node:crypto')
const { githubSource, validNetwork } = require('../packages/identity.cjs')
const { manifestFor, limitFor, releaseInfo } = require('./manifest.cjs')
const { identity, packageInfo, compatible } = require('./check.cjs')
const { validCommit } = require('./history.cjs')
const { verifiedTag } = require('./releases.cjs')
const { offers } = require('./resolver.cjs')

const selections = new WeakSet()

function check(ok) {
  if (!ok) throw new Error('Review the selected repository and its package again')
}

function fromReceipt(row) {
  check(row.channel === 'repository' && row.shopKey === undefined && row.subdirectory === undefined)
  check(!Object.hasOwn(row, 'privateSource') || row.privateSource === true)
  const { id, kind, source, branch, owner, repository, commit, version, digest, policy, network, minimum } = row
  const current = { id, kind, source, branch, owner, repository, commit, digest, network,
    ...(row.privateSource && { privateSource: true }),
    version: version ?? undefined, policy: policy ?? undefined, minimum: minimum ?? undefined,
    tag: row.tag ? Object.freeze({ name: row.tag, commit }) : undefined }
  identity(current)
  packageInfo(current)
  if (current.tag) verifiedTag(current.tag, commit, version)
  return Object.freeze(current)
}

// A reviewed shared project can have an upstream without a Git checkout
// or installation receipt. Its first import must follow the original
// declaration and the exact source and offer observed in Settings.
function sharedSelection(item, { origin, observed }, pending) {
  const { id, source, kind, digest, version, policy, minimum, network, binding } = item
  check(!item.pin && !item.direct && !item.expectsPin && !item.commit && !item.xmlOnly &&
    ['game', 'controller'].includes(kind) && item.upstream === source && origin &&
    typeof binding === 'string' && /^[0-9a-f]{64}$/.test(binding) &&
    validNetwork(kind, pending?.network) && validCommit(pending.commit))
  const { owner, repository, branch } = origin
  identity({ source, owner, repository, branch, commit: pending.commit })
  if (observed) {
    identity(observed)
    check(observed.source === source && observed.owner === owner && observed.repository === repository &&
      observed.branch === branch && observed.kind === kind && observed.id === id &&
      observed.installedCommit === undefined && observed.installedDigest === digest)
    if (observed.tag) check(observed.commit === pending.commit && observed.tag.commit === pending.commit)
  }
  const current = Object.freeze({ id, source, kind, digest, version, policy, minimum, network,
    owner, repository, branch, commit: policy === 'commit' ? observed?.commit : undefined })
  packageInfo(current)
  const tag = observed?.tag?.name
  if (policy === 'release') verifiedTag(observed?.tag, pending.commit, pending.version)
  else check(!tag)
  const expected = Object.freeze({ commit: pending.commit, version: pending.version ?? undefined,
    minimum: pending.minimum ?? undefined, policy: pending.policy ?? undefined, network: pending.network, tag })
  const result = Object.freeze({ current, expected, binding })
  selections.add(result)
  return result
}

function prior(installed, shared) {
  if (shared === undefined) return installed && fromReceipt(installed)
  check(installed === undefined && selections.has(shared))
  return shared.current
}

function verifyRelease(source, kind, release, current, shared) {
  identity(release)
  packageInfo(release)
  const { id, branch, owner, repository, commit, head, version, tag, policy } = release
  check(release.channel === 'repository' && release.kind === kind && release.source === source &&
    !release.pin && release.subdirectory === undefined && validCommit(head) &&
    (!Object.hasOwn(release, 'privateSource') || release.privateSource === true))
  if (current) {
    check(current.privateSource === release.privateSource &&
      current.id === id && current.kind === kind && current.source === source && current.branch === branch &&
      current.owner === owner && current.repository === repository && offers(current, release))
  }
  if ((current ? current.policy : policy) === 'release') verifiedTag(tag, commit, version)
  else check(!tag && commit === head)
  if (shared) {
    const { expected } = shared
    check(['commit', 'version', 'minimum', 'policy', 'network'].every(key => release[key] === expected[key]) &&
      tag?.name === expected.tag)
  }
}

// A typed URL chooses a root package, never a shop path or a branch.
// Use the installed channel through the entire review, including a
// candidate that proposes to change the policy on the next check.
async function repositoryListing(item, { reader, signal, installed, shared, authenticated }) {
  const { source, kind } = item
  const name = manifestFor(kind)
  check(Object.keys(item).length === 2 && githubSource(source).url === source)
  const current = prior(installed, shared)
  if (current) check(current.source === source && current.kind === kind)
  if (current?.privateSource) check(authenticated === true)
  signal.throwIfAborted()
  // Shared copies track the public default branch. No local digest or
  // path and no unverified commit can become an upstream request.
  const selection = shared ? { source, kind, policy: current.policy } : current
  const snapshot = await reader({ source, kind, current: selection, ...(authenticated && { authenticated: true }) }, signal)
  const { revision, head, tag, discovered } = snapshot
  identity(head)
  check(head.privateSource === revision.privateSource &&
    (head.privateSource === undefined || (head.privateSource === true && authenticated === true && !shared)))
  check(head.source === source && head.owner === revision.owner && head.repository === revision.repository &&
    head.branch === revision.branch)
  const bytes = await snapshot.file(name, limitFor(kind))
  const info = releaseInfo(kind, bytes)
  if (!current) {
    check(discovered?.id === info.id && discovered.kind === kind &&
      (discovered.policy === 'release') === (info.policy === 'release'))
    if (head.commit === revision.commit) check(discovered.digest === info.digest)
  }
  const release = Object.freeze({ channel: 'repository', source, owner: revision.owner,
    ...(revision.privateSource && { privateSource: true }),
    repository: revision.repository, branch: revision.branch, commit: revision.commit, head: head.commit,
    ...info, tag })
  check(revision.source === source)
  verifyRelease(source, kind, release, current, shared)
  signal.throwIfAborted()
  return { release, snapshot, bytes, prefix: '' }
}

// This review has no shop identity or trust grant. Confirmation is for
// this source, installed copy and exact set of bytes only.
function reviewRepository(event, installed) {
  const { source, kind, release, hostVersion, shared } = event
  const fields = ['source', 'kind', 'release', 'hostVersion', ...(shared ? ['shared'] : [])]
  check(Object.keys(event).length === fields.length && fields.every(key => Object.hasOwn(event, key)) &&
    (kind === 'game' || kind === 'controller'))
  const current = prior(installed, shared)
  verifyRelease(source, kind, release, current, shared)
  const { id, owner, repository, branch, commit, head, tag, policy, minimum, version, network, digest, payload } = release
  check(compatible(hostVersion, minimum) && typeof payload === 'string' &&
    /^[0-9a-f]{64}$/.test(payload))
  const fingerprint = createHash('sha256').update(JSON.stringify([
    'repository', source, kind, id, owner, repository, branch, commit, head, tag?.name,
    policy, minimum, version, network, digest, payload, current, installed?.content, ...(shared ? [shared.binding] : []),
    ...(release.privateSource ? ['private'] : [])
  ])).digest('hex')
  return Object.freeze({ channel: 'repository', source, kind, id, version, fingerprint, xmlOnly: kind === 'controller' })
}

// An unpinned shop entry points to a direct repository. Use the same
// selection and update rules as a typed address. The saved preview can
// narrow that choice to one exact revision, never expand its authority.
function linkedRepository(spec, details, installed) {
  const { kind, repository: source, expectedID, commit, review } = spec
  check(spec.rolling === true && !spec.access && !spec.folder && spec.subdirectory === undefined &&
    expectedID && ['game', 'controller'].includes(kind) && review?.length === 4 &&
    review[1] === commit && review[2] === details.manifest)
  const [branch, , digest, tag] = review
  const { owner, repository } = spec.identity
  identity({ source, owner, repository, branch, commit })
  if (installed) {
    const current = fromReceipt(installed)
    check(!current.privateSource)
    const candidate = { commit, digest, version: details.version, tag: tag ? { name: tag, commit } : undefined }
    check(current.id === expectedID && current.kind === kind && current.source === source &&
      current.owner === owner && current.repository === repository && current.branch === branch &&
      offers(current, candidate))
  }
  return Object.freeze({ kind, source })
}

function reviewLinked(spec, event, installed) {
  const { release } = event
  check(!release.privateSource)
  const { source, kind } = linkedRepository(spec, { version: release.version, manifest: release.digest }, installed)
  check(event.kind === kind && event.source === source && release.id === spec.expectedID &&
    release.owner === spec.identity.owner && release.repository === spec.identity.repository &&
    release.branch === spec.review[0] && release.commit === spec.commit &&
    (release.tag?.name ?? null) === spec.review[3])
  return reviewRepository(event, installed)
}

module.exports = { fromReceipt, repositoryListing, reviewRepository, linkedRepository, reviewLinked, sharedSelection }
