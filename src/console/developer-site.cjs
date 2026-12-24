'use strict'
const { accessPage } = require('../packages/catalog.cjs')

const titles = new Map([
  ['account', 'Visit developer site'],
  ['purchase', 'Purchase on developer site'],
  ['age-check', 'Check age on developer site']
])

// Parse a second time at the boundary. Only a canonical public HTTPS
// address with a simple path is eligible for the OS browser handoff.
// A permitted catalog address can still be copy-only.
function developerSite(item) {
  if (!item?.access || !item.repository || item.folder) return
  try {
    const { type, url } = accessPage(item.access.type, item.access.url)
    const parsed = new URL(url)
    const host = url.slice(8).split('/')[0].toLowerCase()
    const path = url.slice(8 + host.length) || '/'
    if (parsed.protocol !== 'https:' || parsed.host !== host || parsed.href !== 'https://' + host + path ||
        parsed.username || parsed.password || parsed.search || parsed.hash) return
    const simple = /^\/[a-z0-9._~/-]*$/i.test(path) && !path.includes('//') &&
      !host.split('.').some(label => label.startsWith('xn--'))
    return Object.freeze({ title: titles.get(type), type, url, host, browser: simple ? parsed.href : null })
  } catch { return undefined }
}

function sitePrompt(site) {
  const detail = [site.host, site.url, '',
    'This site is run by the developer. Check the address before continuing.',
    'TeleOS does not collect payment details, verify age, sign you in or send account information.',
    'Your browser may use its own cookies. Visiting a site grants no installation or GitHub access.']
  if (!site.browser) detail.push('', 'Copy the address to inspect it in your browser.')
  return { type: 'question', message: site.title + '?', detail: detail.join('\n'), noLink: true,
    buttons: ['Cancel', 'Copy Address', ...(site.browser ? ['Open in Browser'] : [])], defaultId: 0, cancelId: 0 }
}

module.exports = { developerSite, sitePrompt }
