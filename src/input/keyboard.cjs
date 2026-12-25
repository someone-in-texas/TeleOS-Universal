'use strict'

const punctuation = {
  Comma: ',<', Period: '.>', Slash: '/?', Semicolon: ';:', Quote: "'\"", BracketLeft: '[{',
  BracketRight: ']}', Backquote: '`~', Backslash: '\\|', Minus: '-_', Equal: '=+'
}
// Home uses the typed character. A shortcut records Shift separately and
// uses the base key for a known shifted pair. Keep the code as a fallback
// when the desktop supplies a control character or no text.
function keyCharacter(input, { unshift = false } = {}) {
  const { code, key } = input
  if (code === 'Enter' || code === 'NumpadEnter') return '\r'
  const digit = /^Digit[0-9]$/.test(code) ? code.at(-1) : null
  const pair = digit ? digit + ')!@#$%^&*('[digit] : Object.hasOwn(punctuation, code) ? punctuation[code] : null
  if (unshift && input.shift && pair && pair[1] === key) return pair[0]
  if (key && !/^[\x00-\x1f]$/.test(key)) return key.toLowerCase()
  return pair?.[0] || (/^Key[A-Z]$/.test(code) ? code.at(-1).toLowerCase() : '')
}

module.exports = { keyCharacter }
