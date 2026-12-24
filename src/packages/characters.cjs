'use strict'

const characters = new Intl.Segmenter('en', { granularity: 'grapheme' })

// Swift counts extended grapheme clusters. Keep a separate byte budget
// before segmenting, since one cluster may have arbitrarily many marks.
function fits(value, limit) {
  if (typeof value !== 'string' || value.length > limit * 32 || !value.isWellFormed() ||
    Buffer.byteLength(value) > limit * 32) return false
  if (value.length <= limit) return true
  let count = 0
  for (const _ of characters.segment(value)) if (++count > limit) return false
  return true
}

function displayText(value, limit, multiline = false) {
  if (!fits(value, limit) || !value) return false
  const line = multiline ? value.replace(/[\t\r\n]/g, ' ') : value
  if (/[\p{Cc}\p{Zl}\p{Zp}]/u.test(line)) return false
  if (!/\p{Cf}/u.test(line)) return true
  // Allow joiners and tag characters only as part of a standard emoji.
  // Keep standalone formatting controls and direction overrides out.
  for (const { segment } of characters.segment(line)) {
    if (/\p{Cf}/u.test(segment) && !/^\p{RGI_Emoji}$/v.test(segment)) return false
  }
  return true
}

// Shop fields and controller aliases have a four-byte budget per
// permitted character. Preserve the original spelling and forbid
// formatting controls even inside emoji.
function boundedLabel(value, limit) {
  return typeof value === 'string' && value.length > 0 && value.length <= limit * 4 &&
    Buffer.byteLength(value) <= limit * 4 && fits(value, limit) && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)
}

module.exports = { fits, displayText, boundedLabel }
