'use strict'
const assert = require('node:assert/strict')
const { electron } = require('../targets.json')
const { select } = require('./targets.cjs')

// Called only after the original native report has validated every smoke record.
// Preserve individual outcomes. A working Canvas cannot prove shader support.
function signals({ target, official }, { probe, game, home, phases }) {
  const arch = select(target).arch
  assert.deepEqual(home.runtime, { arch, electron })
  assert.equal(home.saveData, true)
  assert.equal(home.compatibility, true)
  assert.equal(home.suspendedRevision, true)
  assert.equal(home.homeFocus, true)
  assert.equal(home.coreAccess, true)
  assert.equal(home.shopFocus, true)
  assert.equal(home.displaySequence, true)
  assert.equal(home.signalBench, !official)
  assert.equal(typeof home.softwareOutput, 'boolean')
  if (!target.startsWith('macos-')) assert.equal(home.softwareOutput, true)
  assert.equal(phases.length, 3)
  for (const [i, part] of phases.entries()) {
    assert.equal(part.phase, ['write', 'read', 'reopen'][i])
    assert.equal(part.benchCheckpoint, !official)
    assert.equal(part.relocated, !official)
    assert.equal(part.coldPreferences, true)
    if (official) {
      assert.equal(part.pilots.managed, true)
      assert.equal(part.pilots.referenceFlight, true)
    }
  }
  if (official) assert.equal(phases[0].pilots.sharedBoundary, true)
  const gpuExit = [probe, game, ...phases, home].some(row => row.graphicsInterrupted === true)
  const webgl = probe.webgl2 === 'Pixel passed' && game.rendering.webgl2Shader === 'pixels verified'
  const media = game.rendering.video.mp4 === 'pixels verified'
  return { target, arch, electron, official, gpuExit, webgl, media,
    signal: !official, managed: official, saveData: home.saveData, compatibility: home.compatibility,
    homeFocus: home.homeFocus, shopFocus: home.shopFocus, coreAccess: home.coreAccess,
    bridge: game.documentStart, resume: home.resume, offline: game.offline,
    setup: probe.nodeAbsent && probe.popupDenied && probe.geolocation === 'denied' }
}

module.exports = { signals }
