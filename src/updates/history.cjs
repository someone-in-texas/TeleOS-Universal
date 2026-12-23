'use strict'

const blank = line => /^[\t ]*$/.test(line)
const characters = new Intl.Segmenter('en', { granularity: 'grapheme' })
const validCommit = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value) && !/^0+$/.test(value)
const validBranch = value => typeof value === 'string' && /^[a-zA-Z0-9._/+\-]{1,220}$/.test(value) &&
  !value.startsWith('-') && !value.includes('..') && value !== 'HEAD' &&
  !/^[a-f0-9]{40}$/i.test(value) &&
  value.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.') && !part.endsWith('.lock'))

// Inspect the last contiguous trailer block. A malformed block or a
// second TeleOS directive must never silently suppress a notification.
function quiet(message) {
  if (typeof message !== 'string' || message.length > 1024 * 1024) return false
  const lines = message.replaceAll('\r\n', '\n').split('\n')
  let last = lines.length - 1
  while (last >= 0 && blank(lines[last])) last--
  let separator = last - 1
  while (separator >= 0 && !blank(lines[separator])) separator--
  if (separator <= 0 || !lines.slice(0, separator).some(line => !blank(line))) return false
  let found = false
  for (let i = separator + 1; i <= last; i++) {
    const line = lines[i]
    const colon = line.indexOf(':')
    const key = line.slice(0, colon)
    if (colon <= 0 || !/^[a-zA-Z0-9-]+$/.test(key) || blank(line.slice(colon + 1))) return false
    // The reference parser compares Swift Characters. A combining mark
    // attached to the colon makes it a different separator.
    if (line.charCodeAt(colon + 1) >= 128 &&
        characters.segment(line.slice(colon, colon + 3)).containing(0).segment !== ':') return false
    if (key.toLowerCase() === 'teleos-update') {
      if (found || line !== 'TeleOS-Update: quiet') return false
      found = true
    }
  }
  return found
}

function requireHistory(condition) {
  if (!condition) throw new Error('Cannot verify the console update history')
}

// The caller has already selected a verified console tip. Only that SHA
// and first parents from returned pages are cursors. A local revision is
// never a request argument. The install target always stays at the tip.
async function consoleReminder(installed, tip, page, signal) {
  signal?.throwIfAborted()
  requireHistory(validCommit(installed) && validCommit(tip))
  const result = reminder => Object.freeze({ tip, reminder })
  if (installed === tip) return result(null)
  let next = tip
  const visited = new Set()
  for (let i = 0; i < 4; i++) {
    const entries = await page(next, 30)
    signal?.throwIfAborted()
    requireHistory(Array.isArray(entries) && entries.length <= 30 && entries[0]?.sha === next)
    const batch = new Map()
    for (const entry of entries) {
      requireHistory(validCommit(entry?.sha) && !batch.has(entry.sha) &&
        typeof entry.commit?.message === 'string' && Array.isArray(entry.parents) &&
        entry.parents.every(parent => typeof parent?.sha === 'string'))
      batch.set(entry.sha, entry)
    }
    while (batch.has(next)) {
      signal?.throwIfAborted()
      requireHistory(!visited.has(next))
      visited.add(next)
      const entry = batch.get(next)
      if (!quiet(entry.commit.message)) return result(next)
      const parent = entry.parents[0]?.sha
      requireHistory(validCommit(parent) && !visited.has(parent))
      if (parent === installed) return result(null)
      next = parent
    }
  }
  throw new Error('Console commit history exceeded four pages')
}

module.exports = { validCommit, validBranch, quiet, consoleReminder }
