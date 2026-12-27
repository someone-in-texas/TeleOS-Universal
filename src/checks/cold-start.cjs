'use strict'

// storage:smoke starts a new Electron process for each phase and removes the
// entire test profile after the last one. Never open a player's preferences.
const assert = require('node:assert/strict')
const { ConsoleMenu } = require('../console/menu.cjs')
const { GameSession } = require('../runtime/session.cjs')
const { createView } = require('../runtime/view.cjs')
const { SaveProfile, sha } = require('../saves/store.cjs')
const { canonical } = require('../../vendor/contract/saves/v1/SaveCodec.js')(sha)
const { read, retire, until } = require('./renderer.cjs')

// Only the starter smoke profile contains this tiny sibling project. Move it
// between processes, then change its title in a fresh copy with the same ID.
// The production project reader and browser partition must preserve its data.
async function checkRelocation(window, storage, root, phase) {
  const fs = require('node:fs')
  const path = require('node:path')
  const { project } = require('../packages/project.cjs')
  const { reviewedGame } = require('../runtime/package.cjs')
  const first = path.join(root, 'First location')
  const next = path.join(root, 'Moved location')
  const last = path.join(root, 'Renamed game')
  if (phase === 'read') {
    const original = project(first)
    assert.equal(original.game.id, 'checks.relocate')
    assert.equal(original.game.info.title, 'Test game')
    assert.equal(fs.existsSync(next), false)
    fs.renameSync(first, next)
  } else {
    const directory = phase === 'write' ? first : last
    const title = phase === 'write' ? 'Test game' : 'Renamed'
    fs.mkdirSync(directory, { mode: 0o700 })
    fs.mkdirSync(path.join(directory, 'site'), { mode: 0o700 })
    fs.writeFileSync(path.join(directory, 'cartridge.xml'), `<cartridge schema="1" id="checks.relocate">
      <title>${title}</title><runtime type="web" root="site" entry="index.html" network="offline"/>
    </cartridge>`, { flag: 'wx' })
    fs.writeFileSync(path.join(directory, 'site/index.html'), '<!doctype html><title>Moved</title>', { flag: 'wx' })
  }
  const snapshot = project(phase === 'write' ? first : phase === 'read' ? next : last)
  assert.equal(snapshot.game.id, 'checks.relocate')
  assert.equal(snapshot.game.info.title, phase === 'reopen' ? 'Renamed' : 'Test game')
  const cartridge = reviewedGame(snapshot.files)
  const view = createView(cartridge, { storage })
  window.contentView.addChildView(view)
  const contents = view.webContents
  const game = new GameSession(contents, cartridge)
  try {
    await game.load()
    assert.equal(await read(contents, function persisted(value) {
      const before = localStorage.getItem('saved')
      localStorage.setItem('saved', value)
      return before
    }, phase), phase === 'write' ? null : phase === 'read' ? 'write' : 'read')
  } finally { await retire(contents, () => game.close()) }
}

function checkPreferences(target, storage, phase) {
  const settings = { music: 5, previousVolume: 5, chimes: false, haptics: false, lights: false,
    tvScale: false, fullAtLaunch: true, reduced: true }
  const keyboardShortcuts = { controllers: null, settings: { key: '9', modifiers: 1 } }
  const seed = { edition: 'universal', keyboardShortcuts, mutedShops: ['fixture'], settings }
  if (phase === 'write') {
    assert.deepEqual(storage.values, { format: 1 })
    const fresh = new ConsoleMenu({ media: new Map(), profiles: [], shops: [], games: [] }, storage, target.id)
    assert.deepEqual(fresh.settings, { music: 2, previousVolume: 2, chimes: true, haptics: true, lights: true,
      tvScale: true, fullAtLaunch: false, reduced: false })
    // Opening Home initializes empty play history without overriding any
    // preference or choosing an edition on the user's behalf.
    assert.deepEqual(storage.values, { format: 1, records: {} })
    Object.assign(storage.values, structuredClone(seed))
    storage.write()
    return
  }
  if (phase === 'reopen') {
    Object.assign(settings, { music: 4, previousVolume: 4, lights: true, reduced: false })
  }
  assert.equal(storage.values.format, 1)
  for (const [key, value] of Object.entries(seed)) assert.deepEqual(storage.values[key], value)
  const menu = new ConsoleMenu({ media: new Map(), profiles: [], shops: [], games: [] }, storage, target.id)
  assert.deepEqual(menu.settings, settings)
  assert.deepEqual(menu.shortcuts.overrides(), keyboardShortcuts)
  if (phase === 'read') {
    for (const key of ['settings', 'click-category-sound', 'click-quieter', 'click-category-controllers',
      'click-lights', 'click-category-accessibility', 'click-reduced', 'click-exitSettings']) menu.action(key)
    assert.equal(menu.layer, undefined)
  }
}

// Run inside the unchanged game. The v1 reference trace uses a 30 Hz clock.
// Check the complete payload, including all inputs, before and after the next
// process loads it. Keep all six migration test files in their separate vault.
async function fly(phase) {
  const api = TeleOS.saves
  const rows = await api.list()
  if (!rows.every(row => row.status === (row.slot === 5 && phase !== 'write' ? 'ready' : 'empty'))) return null
  const previous = phase === 'write' ? null : (await api.read(5)).entry.payload
  if (phase === 'reopen') return { previous }
  const pilot = previous ? Circuit.readPilot(JSON.stringify(previous)) : Circuit.pilot('Ivy')
  const race = previous ? pilot.live : Circuit.create('tour', pilot, { date: 20261225 })
  const ship = race.pilots[0]
  const end = previous ? race.seconds : 40
  let axis = 0
  for (let i = 0; i <= race.seconds * 30 && !race.finished && race.t < end; i++) {
    const next = race.rows.find(row => row.z < 1.024 && !(row.collected & 1))
    if (next) {
      const target = next.objects[0]
      const delta = target.lane - ship.lane
      axis = Circuit.clamp(delta * 7, -1, 1)
      if (next.z > 0.7 && (target.type === 'rock' || Math.abs(delta) > 0.44)) Circuit.boost(race, ship)
    }
    Circuit.tick(race, 1 / 30, [axis])
  }
  if (previous) Circuit.finish(race, pilot)
  else pilot.live = race
  const ack = await api.write({ slot: 5, token: rows[4].token, label: pilot.name,
    payload: JSON.parse(JSON.stringify(pilot)) })
  const { entry, token } = await api.read(5)
  if (ack.token !== token || ack.saveId !== entry.saveId) return null
  return { previous, saved: entry.payload, stars: Circuit.stars(pilot) }
}

async function checkFlight(window, cartridge, progress, phase) {
  const profile = new SaveProfile(progress)
  const view = createView(cartridge)
  window.contentView.addChildView(view)
  view.setBounds({ x: 0, y: 0, width: 960, height: 540 })
  const contents = view.webContents
  const game = new GameSession(contents, cartridge, { saves: profile.launch(cartridge, 'bundle') })
  try {
    await game.load()
    await until(contents, function ready() {
      return document.body.dataset.page === 'title' && !document.body.ariaBusy
    })
    const result = await read(contents, fly, phase)
    assert.ok(result)
    const { previous, saved, stars } = result
    if (phase !== 'reopen') {
      const live = previous || saved
      assert.equal(live.live.pilots[0].score, 12900)
      assert.equal(Math.floor(live.live.t), 40)
      assert.equal(sha(canonical(live)), checkpoint)
    }
    if (phase !== 'write') {
      const complete = saved || previous
      assert.equal(complete.best[0], 33460)
      assert.equal(complete.credits, 113)
      assert.equal(complete.ghosts[0].lanes.length, 450)
      assert.equal(complete.live, null)
      if (saved) assert.equal(stars, 3)
      assert.equal(sha(canonical(complete)), finish)
    }
  } finally {
    await retire(contents, () => game.close())
    profile.close()
  }
}

const checkpoint = '983ac3b1a18eecfe229e8f03de8275d408ae16a01059bd44eabd7d2cdcd57099'
const finish = 'a13a3f3dcfa4bd64cd48be6ed945ad53b7220ce071908970721e342c5a38eba1'

module.exports = { checkPreferences, checkFlight, checkRelocation, checkpoint, finish }
