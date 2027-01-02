'use strict'
const https = require('node:https')
const { signedReader } = require('../host/github-cli.cjs')
const { imagePath } = require('../packages/listing.cjs')
const { githubSource, updatePolicy } = require('../packages/identity.cjs')
const { catalog } = require('../packages/catalog.cjs')
const { manifestFor, releaseInfo, limitFor } = require('./manifest.cjs')
const { validBranch, validCommit } = require('./history.cjs')
const { identity, numericID } = require('./check.cjs')
const { Releases, verifiedTag } = require('./releases.cjs')
const { gitTree } = require('./git-tree.cjs')

class GitHubRateLimit extends Error {
  constructor() { super('GitHub’s request limit was reached. Try again later.') }
}

function check(ok) {
  if (!ok) throw new Error('Could not verify GitHub update metadata')
}

function decode(bytes) {
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  // Numeric GitHub IDs may exceed Number's precision. Parse the token
  // directly and keep the distinction between numbers and JSON strings.
  return JSON.parse(text, (key, value, context) => {
    if (key !== 'id' || typeof value !== 'number') return value
    check(/^[1-9][0-9]{0,18}$/.test(context.source))
    return BigInt(context.source)
  })
}

async function receive(send, path, raw, limit, signal, asset = false) {
  const timeout = AbortSignal.timeout(12000)
  const options = {
    protocol: 'https:', hostname: asset ? 'raw.githubusercontent.com' : 'api.github.com', port: 443, method: 'GET', path,
    agent: false, rejectUnauthorized: true, maxHeaderSize: 16384,
    signal: AbortSignal.any([signal, timeout]),
    headers: {
      'User-Agent': 'TeleOS-Universal', ...(!asset && { 'X-GitHub-Api-Version': '2026-03-10' }),
      'Accept-Encoding': 'identity',
      Accept: asset ? '*/*' : raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json'
    }
  }
  const response = await new Promise((resolve, reject) => {
    const request = send(options, resolve)
    request.once('error', reject)
    request.end()
  })
  try {
    // Do not follow Location, Link, download_url or repository-supplied URLs.
    const headers = response.headers
    if (response.statusCode === 429 || (response.statusCode === 403 &&
        (headers['x-ratelimit-remaining'] === '0' || headers['retry-after'] !== undefined))) {
      throw new GitHubRateLimit()
    }
    const size = headers['content-length']
    check(response.statusCode === 200 && headers.location === undefined && headers['content-range'] === undefined &&
      (headers['content-encoding'] ?? 'identity') === 'identity')
    if (size !== undefined) check(/^[0-9]{1,10}$/.test(size) && Number(size) <= limit)
    const chunks = []
    let count = 0
    for await (const chunk of response) {
      options.signal.throwIfAborted()
      count += chunk.length
      check(Buffer.isBuffer(chunk) && count <= limit)
      chunks.push(chunk)
    }
    options.signal.throwIfAborted()
    check(response.complete && count && (size === undefined || Number(size) === count))
    return Buffer.concat(chunks, count)
  } finally {
    response.destroy()
  }
}

const MiB = 1024 ** 2

// All callers select one exact slug. Keep arbitrary transport paths inside
// this module. Reserve response capacity before awaiting concurrent reads.
function connection(source, cancellation, send, files = false, visibility = 'public', notices = false) {
  const target = githubSource(source)
  check(target.url === source)
  if (visibility !== 'public') check(signedReader(send, source))
  const timeout = AbortSignal.timeout(files ? 90000 : 45000)
  const signal = cancellation ? AbortSignal.any([cancellation, timeout]) : timeout
  let remaining = (files ? 48 : 12) * MiB, calls = 0

  async function read(path, raw = false, maximum = 512 * 1024) {
    const limit = Math.min(remaining, maximum)
    try {
      signal.throwIfAborted()
      check(++calls <= 48 && limit > 0)
      remaining -= limit
      const bytes = await receive(send, '/repos/' + target.slug + path, raw, limit, signal)
      remaining += limit - bytes.length
      signal.throwIfAborted()
      return raw ? bytes : decode(bytes)
    } catch (error) {
      cancellation?.throwIfAborted()
      if ((files || notices) && visibility === 'public' && error instanceof GitHubRateLimit) throw error
      throw new Error(visibility === 'public' ? 'Could not read public GitHub metadata' : 'Could not read GitHub metadata')
    }
  }

  async function branch(requested, expected) {
    const repo = await read('')
    const privateSource = repo?.private === true && repo.visibility === 'private'
    const isPublic = repo?.private === false && repo.visibility === 'public'
    check(privateSource ? visibility !== 'public' : isPublic && visibility !== 'private')
    check(typeof repo?.full_name === 'string' && repo.full_name.toLowerCase() === target.identity &&
      repo.disabled === false && typeof repo.id === 'bigint' && typeof repo.owner?.id === 'bigint')
    const branch = requested ?? repo.default_branch
    const owner = String(repo.owner.id), repository = String(repo.id)
    check(validBranch(branch) && (!expected || (privateSource === !!expected.privateSource &&
      owner === expected.owner && repository === expected.repository &&
      (expected.branch === undefined || branch === expected.branch))))
    const name = branch.split('/').map(encodeURIComponent).join('/')
    const ref = await read('/git/ref/heads/' + name)
    check(ref?.ref === 'refs/heads/' + branch && ref.object?.type === 'commit')
    const result = { source, owner, repository, branch, commit: ref.object.sha }
    if (privateSource) result.privateSource = true
    identity(result)
    return Object.freeze(result)
  }

  async function compare(tip, candidate) {
    const row = await read('/compare/' + tip + '...' + candidate + '?per_page=1')
    return { status: row.status, baseCommit: { sha: row.base_commit?.sha },
      mergeBaseCommit: { sha: row.merge_base_commit?.sha }, aheadBy: row.ahead_by, behindBy: row.behind_by }
  }
  return { read, branch, compare, signal }
}

// A short-lived reader for one explicitly reviewed package. Only
// the selected tip and objects GitHub returns for published tags may be
// compared or inspected. Local commit IDs cannot become request cursors.
function updateRepository({ source, kind, approved, privateSource }, cancellation, send = https.request) {
  manifestFor(kind)
  check(privateSource === undefined || privateSource === true)
  const api = connection(source, cancellation, send, false, privateSource ? 'private' : 'public')
  if (approved) verifiedTag(approved, approved.commit, approved.version)
  return releasesFor(api, source, kind, undefined, approved)
}

function releasesFor(api, source, kind, selected, receiptTag) {
  const file = kind === 'shop' ? 'TeleOS-Shop.xml' : manifestFor(kind)
  const { read } = api
  let started = !!selected
  const tags = new Set(), annotations = new Set(), commits = new Set()
  // Only an installed pin can supply a tag outside the current release
  // pages. It is checked independently of the proposed version.
  if (receiptTag) tags.add(receiptTag.name)

  function remember(object) {
    check(validCommit(object?.sha))
    if (object.type === 'tag') annotations.add(object.sha)
    else {
      check(object.type === 'commit')
      commits.add(object.sha)
    }
    return { type: object.type, sha: object.sha }
  }

  return Object.freeze({
    async select(url, requested) {
      check(url === source && !started && (requested === undefined || validBranch(requested)))
      started = true
      selected = await api.branch(requested)
      commits.add(selected.commit)
      return selected
    },

    async list(page, count) {
      check(selected && Number.isInteger(page) && page >= 1 && page <= 4 && count === 30)
      const entries = await read('/releases?per_page=30&page=' + page)
      check(Array.isArray(entries) && entries.length <= count)
      return entries.map(({ draft, prerelease, tag_name: tagName, published_at: publishedAt }) => {
        if (draft === false && prerelease === false && typeof publishedAt === 'string' &&
            validBranch(tagName)) tags.add(tagName)
        return { draft, prerelease, tagName, publishedAt }
      })
    },

    async reference(name) {
      check(selected && tags.has(name))
      const ref = await read('/git/ref/tags/' + encodeURIComponent(name))
      check(ref?.ref === 'refs/tags/' + name)
      return { ref: ref.ref, object: remember(ref.object) }
    },

    async annotation(sha) {
      check(selected && annotations.has(sha))
      const tag = await read('/git/tags/' + sha)
      check(tag?.sha === sha)
      return { sha, tag: tag.tag, object: remember(tag.object) }
    },

    async compare(tip, candidate) {
      check(selected && tip === selected.commit && commits.has(candidate))
      return api.compare(tip, candidate)
    },

    async inspect(sha, type, subdirectory) {
      check(selected && commits.has(sha) && type === kind && subdirectory === undefined)
      const bytes = await read('/contents/' + file + '?ref=' + sha, true, limitFor(kind))
      return { ...selected, commit: sha, ...releaseInfo(kind, bytes) }
    }
  })
}

// The selected public shop or listing supplies its published pin. Never
// accept a Git path, API endpoint or unreviewed checkout revision as a URL.
async function publicSnapshot(spec, cancellation, send = https.request) {
  const { source, owner, repository, branch, kind, pin, previous } = spec
  const shop = kind === 'shop'
  check(shop || kind === 'game' || kind === 'controller')
  const bound = owner !== undefined || repository !== undefined
  check(!bound || (numericID(owner) && numericID(repository)))
  check(branch === undefined || (bound && validBranch(branch)))
  check(previous === undefined || (bound && (branch || pin) && validCommit(previous)))
  check(pin === undefined || (!shop && validCommit(pin)))
  let receiptTag
  if (spec.approved !== undefined) {
    check(branch && pin && previous && previous !== pin)
    const { name, commit, version } = spec.approved
    verifiedTag({ name, commit }, previous, version)
    receiptTag = Object.freeze({ name, commit })
  }
  check(!signedReader(send, source))
  const api = connection(source, cancellation, send, true)
  const expected = bound ? { owner, repository, branch } : undefined
  const head = await api.branch(undefined, expected)
  const history = new Releases(api, api.signal)
  const commit = pin ?? head.commit
  check(await history.contains(head.commit, commit))
  if (previous) check(await history.contains(commit, previous))
  const approved = receiptTag &&
    new Releases(releasesFor(api, source, kind, head, receiptTag), api.signal)
  if (approved) await approved.recheck(receiptTag)
  const access = treeAccess(api, send, kind, head, commit, pin && bound, !!pin)
  let releases, tag
  const accepted = shop && spec.recover && previous && previous !== commit
    ? treeAccess(api, send, kind, head, previous, false) : undefined
  return Object.freeze({ ...access, ...(accepted && { accepted }),
    async published(version) {
      check(!shop && !releases && pin === commit)
      releases = new Releases(releasesFor(api, source, kind, head), api.signal)
      tag = await releases.pinned(commit, version)
      return tag
    },

    async recheck() {
      if (approved) await approved.recheck(receiptTag)
      if (releases) await releases.recheck(tag)
      const fresh = await api.branch(undefined, head)
      check(head.commit === fresh.commit)
      return access.revision
    }
  })
}

// A direct installation starts at the selected default branch. Subsequent
// checks stay on the installed branch even when the default has changed.
// Nothing in the downloaded declaration chooses a transport or checkout.
async function repositorySnapshot({ source, kind, current, authenticated }, cancellation, send = https.request) {
  const file = manifestFor(kind)
  const previous = current?.commit
  if (authenticated !== undefined) check(authenticated === true && signedReader(send, source))
  if (current) {
    check(!current.pin && current.source === source && current.kind === kind)
    check(current.privateSource === undefined || (current.privateSource === true && previous && authenticated))
    identity(current, !previous)
    if (current.tag) verifiedTag(current.tag, previous, current.version)
  }
  // Only the initial, explicitly authenticated direct review may discover
  // a private source. Updates must preserve the installed visibility.
  const visibility = current?.privateSource ? 'private' : !current && authenticated ? 'discover' : 'public'
  const api = connection(source, cancellation, send, true, visibility)
  const head = await api.branch(current?.branch, previous ? current : undefined)
  const releases = new Releases(releasesFor(api, source, kind, head, current?.tag), api.signal)
  let access, discovered
  if (!current) {
    access = treeAccess(api, send, kind, head, head.commit, true)
    discovered = releaseInfo(kind, await access.file(file, limitFor(kind)))
  }
  const published = (current || discovered).policy === 'release'
  const tag = published ? await releases.latest(head.commit, current?.tag) : undefined
  if (!published && current?.tag) await releases.recheck(current.tag)
  const commit = tag?.commit ?? head.commit
  if (previous) check(previous !== commit && await new Releases(api, api.signal).contains(commit, previous))
  if (!access || access.revision.commit !== commit) access = treeAccess(api, send, kind, head, commit, true)
  return reviewedSelection({ api, access, discovered, current, releases, tag, branch: current?.branch })
}

function reviewedSelection({ api, access, discovered, current, releases, tag, branch, accepted }) {
  const { head } = access
  const approved = current?.tag && { name: current.tag.name, commit: current.tag.commit }
  return Object.freeze({ ...access, discovered, tag, accepted,
    async recheck() {
      if (approved) await releases.recheck(approved)
      if (tag) {
        const latest = await releases.latest(head.commit)
        check(latest.name === tag.name && latest.commit === tag.commit)
      }
      const fresh = await api.branch(branch, head)
      check(head.commit === fresh.commit)
      return access.revision
    }
  })
}

// Independent shops follow the public default branch. A new subscription
// discovers the policy from its tip, then reads the release's own tree.
// Reopening a subscription always starts from its saved policy and IDs.
async function shopSnapshot({ source, current }, cancellation, send = https.request) {
  check(!signedReader(send, source))
  if (current) {
    identity(current)
    check(current.source === source && updatePolicy(current.policy, current.version))
    if (current.policy === 'release') verifiedTag(current.tag, current.commit, current.version)
    else check(current.tag === undefined)
  }
  const api = connection(source, cancellation, send, true)
  const head = await api.branch(undefined, current)
  const releases = new Releases(releasesFor(api, source, 'shop', head, current?.tag), api.signal)
  const read = commit => treeAccess(api, send, 'shop', head, commit, false)
  let access, discovered
  if (!current) {
    access = read(head.commit)
    const { policy, id } = catalog(await access.file('TeleOS-Shop.xml', 256 * 1024))
    discovered = Object.freeze({ policy, id })
  }
  const published = (current ?? discovered).policy === 'release'
  const tag = published ? await releases.latest(head.commit, current?.tag) : undefined
  const commit = tag?.commit ?? head.commit
  if (current) check(await new Releases(api, api.signal).contains(commit, current.commit))
  if (access?.revision.commit !== commit) access = read(commit)
  // Only a verified ancestor can supply a missing cache. A README-only
  // advance cannot substitute new bytes for the approved catalog.
  const accepted = current && (current.commit === commit ? access : read(current.commit))
  return reviewedSelection({ api, access, discovered, current, releases, tag, accepted })
}

function treeAccess(api, send, kind, head, commit, exportable, allowArtwork = false) {
  const { source } = head
  const shop = kind === 'shop'
  const revision = Object.freeze({ ...head, commit })
  const blobs = new Map()
  let loading, artwork
  let remaining = 48 * MiB, files = 0

  async function load(commit) {
    const detail = await api.read('/git/commits/' + commit)
    const sha = detail?.tree?.sha
    check(detail?.sha === commit && validCommit(sha))
    const tree = await api.read('/git/trees/' + sha + '?recursive=1', false, 8 * MiB)
    return gitTree(sha, tree, shop)
  }

  async function index() {
    api.signal.throwIfAborted()
    const tree = await (loading ??= load(commit))
    api.signal.throwIfAborted()
    return tree
  }

  async function blob(tree, name, maximum, cached) {
    api.signal.throwIfAborted()
    const { sha, size } = tree.file(name, maximum)
    if (Buffer.isBuffer(cached) && cached.length === size) {
      try { return Buffer.from(tree.verify(name, cached, maximum)) } catch { /* a changed image */ }
    }
    if (!blobs.has(sha)) blobs.set(sha, api.read('/git/blobs/' + sha, true, size))
    const data = await blobs.get(sha)
    api.signal.throwIfAborted()
    // Expose a private copy. A decoder cannot mutate the shared response.
    return Buffer.from(tree.verify(name, data, maximum))
  }

  return Object.freeze({ revision, head, index,
    async file(name, maximum, cached) {
      return blob(await index(), name, maximum, cached)
    },

    // Only the installer reads game assets. Build the address from the
    // checked slug, immutable pin and exact path in the selected Git tree.
    // Each file must also match the blob ID, independent of its origin.
    async gameFile(name) {
      check(kind === 'game' && exportable)
      const tree = await index()
      const { size, sha } = tree.file(name)
      check(++files <= 256 && size <= remaining)
      remaining -= size
      // Authenticated imports read by object ID. Keep the token and
      // repository name on the API origin throughout the transfer.
      const signed = signedReader(send, source)
      const { slug } = githubSource(source)
      const path = signed ? '/repos/' + slug + '/git/blobs/' + sha :
        '/' + slug + '/' + commit + '/' + name.split('/').map(encodeURIComponent).join('/')
      const data = await receive(send, path, true, size, api.signal, !signed)
      return tree.verify(name, data)
    },

    // The optional rolling cover shares the pin's transfer budget. Never
    // substitute this tree for the package tree or supply an entry page.
    async coverFile(name, cached) {
      check(allowArtwork && !shop && commit !== head.commit && typeof name === 'string')
      const xml = name.split('/').at(-1) === manifestFor(kind)
      if (!xml) imagePath(name)
      const tree = await (artwork ??= load(head.commit))
      return blob(tree, name, xml ? limitFor(kind) : 4 * MiB, cached)
    }
  })
}

// Only the official desktop repository can trigger a console notice. Do not
// send an installed SHA, target, game list, Git credentials or a local version.
// Resolve GitHub's published tag, never target_commitish, release links or assets.
async function readAnnouncement(signal, send = https.request) {
  const { origin, publishedRelease, fromPackage } = require('./announcement.cjs')
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(15000)])
  const api = connection(origin.source, timeout, send, false, 'public', true)
  const entry = publishedRelease(await api.read('/releases/latest', false, 128 * 1024))
  const main = await api.branch(undefined, origin)
  const tags = new Releases({
    reference: name => api.read('/git/ref/tags/' + encodeURIComponent(name)),
    annotation: sha => api.read('/git/tags/' + sha),
    compare: api.compare
  }, timeout)
  const { commit } = await tags.resolve(entry.tag)
  check(await tags.contains(main.commit, commit))
  const bytes = await api.read('/contents/package.json?ref=' + commit, true, 65536)
  return fromPackage(entry, commit, bytes)
}

// The optional starter uses the same anonymous metadata reader as public
// previews. Its index can select a version, never a repository or a URL.
async function cometStarter(version, send = https.request) {
  const { origin, newest, unpack } = require('../packages/comet.cjs')
  const limit = AbortSignal.timeout(7000)
  const api = connection(origin.source, limit, send)
  const head = await api.branch(undefined, origin)
  const slug = githubSource(origin.source).slug
  const data = await receive(send, '/' + slug + '/' + head.commit + '/installer.json', true, 65536, limit, true)
  const release = newest(data, version)
  if (!release) return
  const deadline = AbortSignal.timeout(30000)
  const name = '/' + slug + '/releases/download/v' + release.version + '/CometRun.tar'
  async function download(hostname, path) {
    const response = await new Promise((resolve, reject) => {
      const request = send({ protocol: 'https:', method: 'GET', hostname, port: 443, path,
        agent: false, signal: deadline, rejectUnauthorized: true, maxHeaderSize: 16384,
        headers: { 'User-Agent': 'TeleOS-Universal', 'Accept-Encoding': 'identity' } }, resolve)
      request.once('error', reject)
      request.end()
    })
    try {
      const { headers, statusCode } = response
      if (statusCode === 302 && hostname === 'github.com') {
        const url = new URL(headers.location)
        check(url.origin === 'https://release-assets.githubusercontent.com' && !url.username && !url.password)
        return download(url.hostname, url.pathname + url.search)
      }
      check(statusCode === 200 && headers['content-range'] === undefined &&
        [undefined, 'identity'].includes(headers['content-encoding']) &&
        [undefined, String(release.bytes)].includes(headers['content-length']))
      let count = 0
      const body = Buffer.alloc(release.bytes)
      for await (const chunk of response) {
        deadline.throwIfAborted()
        check(Buffer.isBuffer(chunk) && chunk.length <= release.bytes - count)
        count += chunk.copy(body, count)
      }
      check(response.complete && count === body.length)
      return body
    } finally {
      response.destroy()
    }
  }
  return unpack(await download('github.com', name), release)
}

module.exports = { GitHubRateLimit, readAnnouncement, updateRepository, publicSnapshot, repositorySnapshot, shopSnapshot, cometStarter }
