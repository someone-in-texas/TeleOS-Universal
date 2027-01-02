'use strict'
const { validCommit } = require('./history.cjs')
const { packageVersion, compareVersions } = require('../packages/identity.cjs')

// Public GitHub release metadata is advisory. It never supplies a download,
// an installer identity, an external URL or an executable instruction.
const origin = Object.freeze({
  source: 'https://github.com/someone-in-texas/TeleOS-Universal',
  owner: '225304264', repository: '1509102626', branch: 'main'
})
const targets = ['linux-arm64', 'linux-x64', 'windows-arm64', 'windows-x64']
const fields = ['id', 'tag', 'version', 'build', 'commit', 'library', 'minimumBuild', 'targets',
  'published', 'updated', 'kind', 'summary']
const positive = value => Number.isSafeInteger(value) && value > 0

function check(value) {
  if (!value) throw new Error('Cannot verify the Universal release on GitHub.')
}

function stableVersion(value) {
  try {
    const parsed = packageVersion(value)
    return !parsed.prerelease && parsed.normalized === value && value.length <= 16
  } catch { return false }
}

function supported({ target, version, build }) {
  return targets.includes(target) && stableVersion(version) && positive(build)
}

function plain(text) {
  return typeof text === 'string' && text.length > 0 && text.length <= 200 && text === text.trim() &&
    !/[\p{C}\p{Zl}\p{Zp}<>\x60]|:\/\/|www\.|\]\(/iu.test(text)
}

// Accept a short plain paragraph. Keep arbitrary Markdown, asset links and
// HTML out of the console, even when the repository itself is trusted.
function summaryOf(body) {
  const line = typeof body === 'string' && body.trim().split(/\r?\n/, 1)[0].trim()
  return plain(line) && !/^[#*!\[>-]/u.test(line) ? line :
    'See the release notes on GitHub for details. Back up your library before updating.'
}

function timestamp(value) {
  check(typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value))
  const time = Date.parse(value)
  check(positive(time) && new Date(time).toISOString() === value.replace('Z', '.000Z'))
  return time
}

function publishedRelease(row) {
  check(row?.draft === false && row.prerelease === false && typeof row.id === 'bigint' && row.id > 0n &&
    typeof row.tag_name === 'string' && /^v\d+\.\d+\.\d+(?:\+build\.[1-9]\d*)?$/.test(row.tag_name) &&
    stableVersion(row.tag_name.slice(1).split('+')[0]) &&
    (row.name === null || typeof row.name === 'string') && (row.body === null || typeof row.body === 'string'))
  const withdrawn = /^\[withdrawn\](?:\s|$)/i.test(row.name ?? '')
  const published = timestamp(row.published_at)
  // A published release need not have a separate edit timestamp.
  const updated = row.updated_at === undefined ? published : timestamp(row.updated_at)
  return { id: String(row.id), tag: row.tag_name, published, updated,
    kind: withdrawn ? 'withdrawn' : 'available', summary: withdrawn ? '' : summaryOf(row.body) }
}

// Only the package at the resolved tag can declare its build and audience.
// Require the project's normal JSON encoding to reject duplicate fields.
function fromPackage(release, commit, bytes) {
  const pkg = JSON.parse(bytes)
  check(bytes.equals(Buffer.from(JSON.stringify(pkg, null, 2) + '\n')) &&
    pkg.name === 'teleos-universal-probe' && pkg.main === 'src/main.cjs')
  const { library, minimumBuild, targets } = pkg.teleosUpdate
  return announcement({ ...release, version: pkg.version, build: pkg.teleosBuild, commit,
    library, minimumBuild, targets })
}

function announcement(data) {
  check(data && Object.keys(data).length === fields.length && fields.every(k => Object.hasOwn(data, k)))
  check(typeof data.id === 'string' && /^[1-9][0-9]{0,18}$/.test(data.id) && validCommit(data.commit) &&
    stableVersion(data.version) && positive(data.build) &&
    (data.tag === 'v' + data.version || data.tag === 'v' + data.version + '+build.' + data.build) &&
    data.library === 'console-v1' && positive(data.minimumBuild) && data.minimumBuild <= data.build &&
    Array.isArray(data.targets) && data.targets.length > 0 &&
    data.targets.every((id, i, list) => targets.includes(id) && (!i || list[i - 1] < id)) &&
    positive(data.published) && positive(data.updated) && data.updated <= 8640000000000000 &&
    data.published <= data.updated && (data.kind === 'available' ? plain(data.summary) :
      data.kind === 'withdrawn' && data.summary === ''))
  Object.freeze(data.targets)
  return Object.freeze(data)
}

// A release has no renewal deadline. Age a local observation out after a
// week without a successful check, even if the computer has been offline.
function current(checked, now) {
  return checked !== null && now >= checked && now - checked < 7 * 86400000
}

function reviewAnnouncement(next, previous, installed, now) {
  check(next.updated <= now && next.targets.includes(installed.target) && next.minimumBuild <= installed.build)
  const comparison = compareVersions(next.version, installed.version)
  check(comparison >= 0 && next.build >= installed.build &&
    (next.build === installed.build ? comparison === 0 && next.commit === installed.commit :
      next.commit !== installed.commit))
  if (previous) {
    check(next.build >= previous.build && compareVersions(next.version, previous.version) >= 0 &&
      next.published >= previous.published)
    if (next.build === previous.build) {
      check(next.id === previous.id && next.tag === previous.tag && next.commit === previous.commit &&
        next.version === previous.version && next.published === previous.published && next.updated >= previous.updated &&
        (previous.kind !== 'withdrawn' || next.kind === 'withdrawn'))
    } else {
      check(next.id !== previous.id && next.tag !== previous.tag && next.commit !== previous.commit)
    }
  }
}

module.exports = { origin, publishedRelease, fromPackage, announcement, reviewAnnouncement, current, supported }
