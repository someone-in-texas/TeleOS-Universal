'use strict'
const assert = require('node:assert/strict')

async function verify(game, players) {
  const info = await game.contents.executeJavaScript(`({
    id: window.TeleOS?.id,
    version: window.TeleOS?.version,
    frozen: Object.isFrozen(window.TeleOS),
    startup: document.getElementById('result')?.textContent,
    location: location.href,
    isolated: !['process', 'require', 'module', 'Buffer', 'ipcRenderer', 'webkit', 'hostProbe'].some(k => k in window)
  })`)
  assert.equal(info.id, game.metadata.id)
  assert.equal(info.version, 1)
  assert.equal(info.isolated, true)
  assert.equal(info.frozen, true)
  assert.equal(info.location, game.access.entry)
  if (info.id === 'example.bench') {
    assert.equal(info.startup, 'Bridge checks passed')
    assert.deepEqual(players.slice(-2), [2, 4])
  }
  return { ...info, players }
}
module.exports = { verify }
