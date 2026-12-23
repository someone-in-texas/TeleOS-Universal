'use strict'
const { compareVersions, packageVersion } = require('../packages/identity.cjs')
const { validBranch, validCommit } = require('./history.cjs')

function check(ok) {
  if (!ok) throw new Error('Cannot verify the selected release')
}

function tagVersion(name) {
  check(validBranch(name))
  const version = packageVersion(name.startsWith('v') ? name.slice(1) : name)
  check(!version.prerelease)
  return version.text
}

function tagMatches(name, version) {
  const text = tagVersion(name)
  return compareVersions(text, version) === 0 && text.split('+')[1] === version.split('+')[1]
}

function verifiedTag(tag, commit, version) {
  check(validCommit(commit) && tag?.commit === commit && tagMatches(tag.name, version))
}

// The supplied reader is bound to one previously identified repository.
// Its inputs are ordinals, validated tag names and object IDs. Links,
// assets and target branch hints inside returned records are never used.
class Releases {
  constructor(reader, signal) {
    this.reader = reader
    this.signal = signal
  }

  async read(method, ...args) {
    this.signal?.throwIfAborted()
    const value = await this.reader[method](...args)
    this.signal?.throwIfAborted()
    return value
  }

  async candidates(requested) {
    if (requested !== undefined) packageVersion(requested)
    const entries = new Map()
    for (let i = 1; i <= 4; i++) {
      const batch = await this.read('list', i, 30)
      check(Array.isArray(batch) && batch.length <= 30)
      for (const item of batch) {
        check(typeof item?.draft === 'boolean' && typeof item.prerelease === 'boolean' &&
          typeof item.tagName === 'string')
        if (item.draft || item.prerelease || item.publishedAt == null || entries.has(item.tagName)) continue
        check(typeof item.publishedAt === 'string' && Number.isFinite(Date.parse(item.publishedAt)))
        try {
          const version = tagVersion(item.tagName)
          if (requested === undefined || tagMatches(item.tagName, requested)) entries.set(item.tagName, version)
        } catch {
          // A published repository can also have non-package releases.
        }
      }
      if (batch.length < 30) break
    }
    return [...entries.keys()].sort((a, b) => compareVersions(entries.get(b), entries.get(a))).slice(0, 6)
  }

  async resolve(name) {
    tagVersion(name)
    const ref = await this.read('reference', name)
    check(ref?.ref === 'refs/tags/' + name)
    let object = ref.object
    const visited = new Set()
    while (object?.type === 'tag') {
      const id = object.sha
      check(validCommit(id) && visited.size < 4 && !visited.has(id))
      visited.add(id)
      const annotation = await this.read('annotation', id)
      check(annotation?.sha === id && typeof annotation.tag === 'string' &&
        (visited.size > 1 || annotation.tag === name))
      object = annotation.object
    }
    check(object?.type === 'commit' && validCommit(object.sha))
    return Object.freeze({ name, commit: object.sha })
  }

  async recheck(tag) {
    check(validCommit(tag?.commit))
    const resolved = await this.resolve(tag.name)
    if (resolved.commit !== tag.commit) throw new Error('The approved tag moved')
    return resolved
  }

  async contains(tip, candidate) {
    check(validCommit(tip) && validCommit(candidate))
    if (tip === candidate) return true
    const result = await this.read('compare', tip, candidate)
    check(result?.baseCommit?.sha === tip && validCommit(result.mergeBaseCommit?.sha) &&
      Number.isSafeInteger(result.aheadBy) && Number.isSafeInteger(result.behindBy))
    if (['ahead', 'diverged'].includes(result.status)) return false
    check(result.status === 'behind' && result.behindBy > 0 && result.aheadBy === 0 &&
      result.mergeBaseCommit.sha === candidate)
    return true
  }

  async latest(tip, approved) {
    check(validCommit(tip))
    const previous = approved && await this.recheck(approved)
    for (const name of await this.candidates()) {
      const tag = name === previous?.name ? previous : await this.resolve(name)
      if (await this.contains(tip, tag.commit)) return tag
    }
    throw new Error('No verified stable release on the selected history')
  }

  async pinned(commit, version) {
    check(validCommit(commit))
    packageVersion(version)
    for (const name of await this.candidates(version)) {
      const tag = await this.resolve(name)
      if (tag.commit === commit) return tag
    }
    throw new Error('No published tag for this pin and version')
  }
}

module.exports = { Releases, tagMatches, verifiedTag }
