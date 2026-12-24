'use strict'

// Compare digit runs as strings. A valid version may exceed both safe
// integer precision in JavaScript and machine integer width on other hosts.
const digits = value => /^[0-9]+$/.test(value)
const order = (a, b) => a === b ? 0 : a < b ? -1 : 1

function comparePart(a, b) {
  const left = digits(a), right = digits(b)
  if (left !== right) return left ? -1 : 1
  if (left && a.length !== b.length) return order(a.length, b.length)
  return order(a, b)
}

function packageVersion(text) {
  const invalid = () => { throw new Error('Expected a numeric package version up to 32 ASCII characters') }
  if (typeof text !== 'string' || !text.length || text.length > 32) invalid()
  const [version, build, extra] = text.split('+')
  if (extra !== undefined) invalid()
  function identifiers(list, metadata = false) {
    const parts = list.split('.')
    if (parts.some(p => !/^[A-Za-z0-9-]+$/.test(p) || (!metadata && /^0[0-9]+$/.test(p)))) invalid()
    return parts
  }
  if (build !== undefined) identifiers(build, true)
  const dash = version.indexOf('-')
  const pre = dash === -1 ? [] : identifiers(version.slice(dash + 1))
  const core = identifiers(dash === -1 ? version : version.slice(0, dash))
  if (core.length > 3 || !core.every(digits)) invalid()
  while (core.length < 3) core.push('0')
  const normalized = core.join('.') + (pre.length ? '-' + pre.join('.') : '')
  return Object.freeze({ text, normalized, prerelease: !!pre.length,
    core: Object.freeze(core), pre: Object.freeze(pre) })
}

function compareVersions(a, b) {
  const left = packageVersion(a), right = packageVersion(b)
  for (let i = 0; i < left.core.length; i++) {
    const value = comparePart(left.core[i], right.core[i])
    if (value) return value
  }
  if (left.prerelease !== right.prerelease) return left.prerelease ? -1 : 1
  for (let i = 0; i < Math.min(left.pre.length, right.pre.length); i++) {
    const value = comparePart(left.pre[i], right.pre[i])
    if (value) return value
  }
  return order(left.pre.length, right.pre.length)
}

function updatePolicy(value, version) {
  // Omitting the policy preserves the installed channel's legacy behavior.
  if (value === undefined || value === 'commit') return value
  if (value !== 'version' && value !== 'release') throw new Error('Unknown update policy')
  packageVersion(version)
  return value
}

// The pinned Mac reader uses Foundation's whitespacesAndNewlines.
// Match its extra zero-width space without treating a trailing BOM as
// whitespace. Two linear scans keep long runs of padding inexpensive.
function trimmed(value) {
  const space = /[\p{White_Space}\u200b]/u
  let start = 0, end = value.length
  while (start < end && space.test(value[start])) start++
  while (end > start && space.test(value[end - 1])) end--
  return value.slice(start, end)
}

// Parse declarations into data. A repository name grants no permission to
// contact it. Only a separately identified existing Git clone may use SSH.
function githubSource(input, existingClone = false) {
  const invalid = () => { throw new Error('Use a direct GitHub repository address') }
  if (typeof input !== 'string') invalid()
  const text = trimmed(input)
  if (!/^[!-~]{1,240}$/.test(text)) invalid()
  const prefixes = ['https://github.com/']
  if (existingClone) prefixes.push('git@github.com:', 'ssh://git@github.com/')
  const prefix = prefixes.find(p => text.toLowerCase().startsWith(p))
  if (!prefix) invalid()
  const slug = text.slice(prefix.length).replace(/\/$/, '').replace(/\.git$/i, '')
  const [owner, name, extra] = slug.split('/')
  if (extra !== undefined || !/^[A-Za-z0-9-]{1,39}$/.test(owner) || /^-|--|-$/.test(owner) ||
      !name || !/^[A-Za-z0-9._-]{1,100}$/.test(name) || /^\.|\.$|\.git$/i.test(name)) invalid()
  return Object.freeze({ slug, identity: slug.toLowerCase(), url: 'https://github.com/' + slug })
}

// A network declaration is part of package identity, never permission
// for a renderer. Controllers and the system cannot opt into game access.
function validNetwork(kind, network) {
  return network === 'offline' || (kind === 'game' && network === 'https')
}

module.exports = { packageVersion, compareVersions, updatePolicy, githubSource, validNetwork, trimmed }
