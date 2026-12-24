'use strict'
// Preload only in a disposable validator subprocess. Some supported
// versions of Node still allow networking in read-only permission mode.
function unexpected() {
  process.stderr.write('Offline validator attempted a side effect\n')
  process.exit(78)
}

globalThis.fetch = unexpected
require('node:net').Socket.prototype.connect = unexpected
require('node:tls').connect = unexpected
for (const api of [require('node:http'), require('node:https')]) {
  api.request = api.get = unexpected
}
for (const api of [require('node:dns'), require('node:dns/promises')]) {
  for (const key of Object.keys(api)) if (/^(?:lookup|resolve|reverse)/.test(key)) api[key] = unexpected
}
for (const [name, pattern] of [
  ['node:child_process', /^(?:exec|spawn|fork)/],
  ['node:fs', /^(?:writeFile|appendFile|copyFile|rename|link|mkdir|unlink)/],
  ['node:fs/promises', /^(?:writeFile|appendFile|copyFile|rename|link|mkdir|unlink)/]
]) {
  const api = require(name)
  for (const key of Object.keys(api)) if (pattern.test(key)) api[key] = unexpected
}
require('node:module').syncBuiltinESMExports()
