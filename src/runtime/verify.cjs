'use strict'
const assert = require('node:assert/strict')

async function verify(game, players, desktop) {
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
  desktop.stage('first')
  const checks = require('../checks/renderer.cjs')
  await checks.read(game.contents, async function settled() {
    await document.fonts.ready
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
  })
  await require('../checks/snapshot.cjs').snapshot(game.contents, 'game')
  await checks.boundaries(game.contents)
  await checks.display(game)
  desktop.stage('home')
  await checks.lifecycle(game)
  const media = await require('../checks/media.cjs').media(game)
  desktop.stage('log')
  const log = await require('../checks/reader.cjs').verifyReader(game, desktop)
  const documents = await require('../checks/documents.cjs').documents(desktop)
  const comet = info.id === 'teleos.comet-run'
    ? await require('../checks/comet.cjs').verifyComet(game, desktop)
    : null
  return { ...info, players, ...log, comet, ...documents, ...media, offline: true, lifecycle: true, mode: true }
}
module.exports = { verify }
