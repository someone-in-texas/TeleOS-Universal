'use strict'
const { compareVersions, packageVersion, updatePolicy } = require('../packages/identity.cjs')
const { verifiedTag } = require('./releases.cjs')

// Preserve labels used before numeric package versions. Compare case
// insensitively, treating each pair of digit runs as whole numbers.
function olderLabel(left, right) {
  const fold = value => value.normalize().toUpperCase().toLowerCase()
  let a = fold(left), b = fold(right)
  while (a.length && b.length) {
    const x = a.match(/^[0-9]+/)?.[0]
    const y = b.match(/^[0-9]+/)?.[0]
    if (x && y) {
      const m = BigInt(x), n = BigInt(y)
      if (m !== n) return m < n
      a = a.slice(x.length)
      b = b.slice(y.length)
    } else {
      const m = a.codePointAt(0), n = b.codePointAt(0)
      if (m !== n) return m < n
      const count = m > 0xffff ? 2 : 1
      a = a.slice(count)
      b = b.slice(count)
    }
  }
  return a.length < b.length
}

// Call only after checking package ID and channel. These rules decide
// whether to offer a review, never whether to install. The installed
// policy remains in force through the entire decision.
function offers(current, candidate) {
  const { version, commit, digest, tag } = candidate
  const policy = updatePolicy(current.policy, current.version)
  if (policy === 'release') verifiedTag(tag, commit, version)
  else if (tag != null) throw new Error('The installation follows a branch')
  if (policy === 'version' || policy === 'release') {
    return compareVersions(current.version, version) < 0 && (!commit || commit !== current.commit)
  }
  if (current.commit && commit) return current.commit !== commit
  if (!policy && current.version && version) return olderLabel(current.version, version)
  return current.digest !== digest
}

function reminder(current, candidate) {
  if (current.policy === 'release' || current.policy === 'version') {
    try { return packageVersion(candidate.version).normalized } catch { return candidate.commit }
  }
  if (!current.policy && candidate.version && candidate.version !== current.version) return candidate.version
  return candidate.commit
}

module.exports = { offers, reminder }
