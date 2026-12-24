'use strict'
const https = require('node:https')
const { githubSource } = require('../packages/identity.cjs')
const { manifestFor, releaseInfo, limitFor } = require('./manifest.cjs')
const { validBranch, validCommit } = require('./history.cjs')
const { identity } = require('./check.cjs')

function check(ok) {
  if (!ok) throw new Error('Could not verify public update metadata')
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

async function receive(send, path, raw, limit, signal) {
  const timeout = AbortSignal.timeout(12000)
  const options = {
    protocol: 'https:', hostname: 'api.github.com', port: 443, method: 'GET', path,
    agent: false, rejectUnauthorized: true, maxHeaderSize: 16384,
    signal: AbortSignal.any([signal, timeout]),
    headers: {
      'User-Agent': 'TeleOS-Universal', 'X-GitHub-Api-Version': '2026-03-10',
      'Accept-Encoding': 'identity',
      Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json'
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
    const size = headers['content-length']
    check(response.statusCode === 200 && headers['content-range'] === undefined &&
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

// A short-lived reader for one explicitly reviewed public package. Only
// the selected tip and objects GitHub returns for published tags may be
// compared or inspected. Local commit IDs cannot become request cursors.
function publicRepository({ source, kind }, cancellation, send = https.request) {
  const target = githubSource(source)
  const file = manifestFor(kind)
  check(target.url === source)
  const timeout = AbortSignal.timeout(45000)
  const signal = cancellation ? AbortSignal.any([cancellation, timeout]) : timeout
  let selected, started = false, remaining = 12 * 1024 ** 2, calls = 0
  const tags = new Set(), annotations = new Set(), commits = new Set()
  async function read(path, raw = false) {
    const limit = Math.min(remaining, raw ? limitFor(kind) : 512 * 1024)
    try {
      signal.throwIfAborted()
      check(++calls <= 48 && limit > 0)
      const bytes = await receive(send, '/repos/' + target.slug + path, raw, limit, signal)
      signal.throwIfAborted()
      remaining -= bytes.length
      return raw ? bytes : decode(bytes)
    } catch {
      cancellation?.throwIfAborted()
      throw new Error('Could not read public GitHub metadata')
    }
  }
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
      const repo = await read('')
      check(typeof repo?.full_name === 'string' && repo.full_name.toLowerCase() === target.identity &&
        repo.private === false && repo.visibility === 'public' && repo.disabled === false &&
        typeof repo.id === 'bigint' && typeof repo.owner?.id === 'bigint')
      const branch = requested ?? repo.default_branch
      check(validBranch(branch))
      const name = branch.split('/').map(encodeURIComponent).join('/')
      const ref = await read('/git/ref/heads/' + name)
      check(ref?.ref === 'refs/heads/' + branch && ref.object?.type === 'commit')
      const commit = remember(ref.object).sha
      const result = { source, owner: String(repo.owner.id), repository: String(repo.id), branch, commit }
      identity(result)
      selected = Object.freeze(result)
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
      const row = await read('/compare/' + tip + '...' + candidate + '?per_page=1')
      return { status: row.status, baseCommit: { sha: row.base_commit?.sha },
        mergeBaseCommit: { sha: row.merge_base_commit?.sha }, aheadBy: row.ahead_by, behindBy: row.behind_by }
    },

    async inspect(sha, type, subdirectory) {
      check(selected && commits.has(sha) && type === kind && subdirectory === undefined)
      const bytes = await read('/contents/' + file + '?ref=' + sha, true)
      return { ...selected, commit: sha, ...releaseInfo(kind, bytes) }
    }
  })
}

module.exports = { publicRepository }
