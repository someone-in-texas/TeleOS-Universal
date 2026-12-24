'use strict'
const { isDeepStrictEqual } = require('node:util')
const { packageVersion, githubSource, updatePolicy, compareVersions, validNetwork } = require('../packages/identity.cjs')
const { mediaPath } = require('../packages/listing.cjs')
const { gameID } = require('../packages/cartridge.cjs')
const { controllerID } = require('../input/profiles.cjs')
const { validCommit, validBranch, consoleReminder } = require('./history.cjs')
const { Releases, verifiedTag } = require('./releases.cjs')
const { offers, reminder } = require('./resolver.cjs')

function check(ok, text) {
  if (!ok) throw new Error(text || 'Review the package identity and update source again')
}

function numericID(id) {
  return typeof id === 'string' && /^[1-9][0-9]{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n
}

function identity(value, shared = false) {
  const { source, owner, repository, branch, commit } = value
  check(githubSource(source).url === source)
  if (shared && [owner, repository, branch].every(v => v === undefined)) return
  check(numericID(owner) && numericID(repository) && validBranch(branch) && validCommit(commit))
}

function packageInfo(value, shared = false) {
  const { kind, id, version, digest, policy, minimum, network } = value
  check(['system', 'controller', 'game'].includes(kind))
  check(kind === 'controller' ? controllerID(id, false) : gameID(id))
  check(typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest))
  if (version !== undefined) check(typeof version === 'string' && version.length > 0 &&
    version.length <= (kind === 'system' ? 120 : 32) && !/[\p{Cc}\p{Cf}]/u.test(version))
  check(kind !== 'system' || (!shared && policy === undefined && !minimum))
  check(validNetwork(kind, network))
  updatePolicy(policy, version)
  if (minimum !== undefined) packageVersion(minimum)
}

function sameSource(a, b) {
  return githubSource(a.source).identity === githubSource(b.source).identity &&
    a.owner === b.owner && a.repository === b.repository && a.branch === b.branch
}

function pinInfo(pin) {
  check(pin && validCommit(pin.commit) && typeof pin.shopKey === 'string' &&
    /^[0-9a-f]{64}$/.test(pin.shopKey))
  if (pin.subdirectory !== undefined) mediaPath(pin.subdirectory)
}

function channel(current, pin) {
  const installed = current.pin
  if (installed === undefined && pin === undefined) return
  pinInfo(installed)
  pinInfo(pin)
  check(current.kind !== 'system' && current.commit === installed.commit && pin.commit !== installed.commit &&
    installed.shopKey === pin.shopKey && installed.subdirectory === pin.subdirectory,
    'Use the original shop and package path for updates')
  packageVersion(current.version)
  if (current.policy === 'release') verifiedTag(current.tag, current.commit, current.version)
}

function compatible(version, minimum) {
  if (minimum === undefined) return true
  try { return compareVersions(version, minimum) >= 0 } catch { return false }
}

function observationFor(item, observed) {
  if (!observed || observed.installedDigest !== item.digest ||
      observed.installedCommit !== item.commit || observed.id !== item.id || observed.kind !== item.kind ||
      observed.source !== item.source) return
  identity(observed)
  if (item.commit) check(sameSource(item, observed))
  return observed
}

// All decisions below take data from a separately supplied, read-only
// repository service. Checks cannot run Git, change receipts or activate
// software. A local revision never becomes a remote history cursor.
async function checkUpdate(installed, service, { pin: nextPin, observed, origin, hostVersion, signal } = {}) {
  const current = structuredClone(installed)
  const pin = structuredClone(nextPin)
  const shared = current.commit === undefined
  identity(current, shared)
  packageInfo(current, shared)
  check(current.privateSource === undefined ||
    (current.privateSource === true && !shared && !current.pin && !current.expectsPin && !pin))
  check(!current.expectsPin || current.pin !== undefined, 'Missing shop receipt')
  check(!current.xmlOnly || (!shared && current.kind === 'controller' && current.installedDigest === current.digest),
    'Controller mapping has local edits')
  if (current.pin) check(current.installedDigest === current.digest &&
    !!current.xmlOnly === (current.kind === 'controller'), 'Pinned package changed')
  channel(current, pin)
  const previous = observationFor(current, structuredClone(observed))
  const releases = new Releases(service, signal)
  const read = (...args) => releases.read(...args)
  const branch = structuredClone(await read('select', current.source, current.branch))
  identity(branch)
  check(branch.privateSource === current.privateSource)
  check((shared && githubSource(branch.source).identity === githubSource(current.source).identity) ||
    sameSource(branch, current))
  if (previous) check(sameSource(branch, previous))
  if (origin) check(branch.repository === origin.repository && branch.owner === origin.owner &&
    branch.branch === origin.branch, 'The public update source changed')
  if (current.tag) {
    verifiedTag(current.tag, current.commit, current.version)
    await releases.recheck(current.tag)
  }

  let tag, commit = branch.commit
  if (pin) {
    check(await releases.contains(commit, pin.commit), 'The shop pin is outside the selected history')
    check(await releases.contains(pin.commit, current.commit), 'The shop pin does not advance its original history')
    commit = pin.commit
  } else if (current.policy === 'release') {
    tag = await releases.latest(commit)
    commit = tag.commit
  }

  async function inspect(sha) {
    const found = structuredClone(await read('inspect', sha, current.kind, pin?.subdirectory))
    identity(found)
    packageInfo(found)
    check(sameSource(branch, found) && found.privateSource === current.privateSource &&
      found.id === current.id && found.kind === current.kind &&
      found.commit === sha && found.tag === undefined && found.pin === undefined &&
      found.subdirectory === pin?.subdirectory)
    return found
  }
  const release = await inspect(commit)
  if (pin) {
    packageVersion(release.version)
    if (current.policy === 'release' || release.policy === 'release') {
      tag = await releases.pinned(commit, release.version)
    }
  }
  if (tag) {
    verifiedTag(tag, commit, release.version)
    if (previous?.tag?.name === tag.name) check(previous.tag.commit === commit, 'An observed tag moved')
  }

  const rules = pin ? { ...current, policy: 'version' } : { ...current }
  if (shared && rules.policy === 'commit' && previous) rules.commit = previous.commit
  const available = offers(rules, { ...release, tag: pin ? undefined : tag })
  if (pin) check(available, 'A shop update requires a higher numeric version')
  let regular = available ? release : null
  if (current.kind === 'system' && available) {
    const result = await consoleReminder(current.commit, commit, (cursor, count) =>
      read('history', cursor, count), signal)
    if (result.reminder !== commit) regular = result.reminder ? await inspect(result.reminder) : null
  }

  const baseline = shared && rules.policy === 'commit' && !previous && current.digest === release.digest
  const observation = baseline || tag ? {
    kind: current.kind, id: current.id, source: current.source, installedDigest: current.digest,
    installedCommit: current.commit, branch: branch.branch, owner: branch.owner, repository: branch.repository,
    commit, tag
  } : previous
  signal?.throwIfAborted()
  return { installed: current, available, release: { ...release, tag, pin }, observation,
    requires: compatible(hostVersion, release.minimum) ? undefined : release.minimum,
    reminder: regular ? reminder(rules, regular) : null,
    policyChange: current.policy !== release.policy, networkChange: current.network !== release.network }
}

// A previous offer is never installation evidence. Repeat the check,
// including branch, owner, tags, compatibility and the exact pin.
async function recheckUpdate(current, expected, service, options) {
  check(expected.available && !expected.requires && isDeepStrictEqual(current, expected.installed),
    'The original installation changed')
  const result = await checkUpdate(current, service, options)
  check(result.available && !result.requires && isDeepStrictEqual(result.release, expected.release),
    'The reviewed update changed')
  return result
}

module.exports = { checkUpdate, recheckUpdate, compatible, identity, packageInfo, numericID }
