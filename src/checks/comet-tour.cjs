'use strict'
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { read } = require('./renderer.cjs')

// Matched in WebKit and Chromium for Comet Run 4.0.1. Review both
// traces again if either the pinned cartridge or the pilot changes.
const expectedTour = Object.freeze({
  samples: 9875, tourDigest: '657ef45126cccde1dbb3d78ef2c15457f8b2c0296be824b8ef968723e17a3110'
})

// Run inside the isolated cartridge. Steer with the exposed simulation
// inputs and buy upgrades with earned credits. The game still owns the
// clock, collisions, score, unlocks, recordings and every award.
async function flyTour() {
  const pilot = Circuit.pilot('Starlight')
  const scores = []
  let upgrades = 0
  for (const [level, stage] of Circuit.tour.entries()) {
    if (!Circuit.unlocked(pilot, level)) break
    const race = Circuit.create('tour', pilot, { level })
    const ship = race.pilots[0]
    const target = stage.goals.find(([key]) => key === 'smashes')?.[1] || 0
    for (let frame = 0; !race.finished && frame < stage.seconds * 60 + 2; frame++) {
      // Aim for the next gate or pickup. On smash challenges deliberately
      // boost through an obstacle when the shield will be ready in time.
      const row = race.rows.find(next => next.z <= 1.034 && !(next.collected & 1))
      let steer = 0
      if (row) {
        const rock = row.objects.find(o => o.type === 'rock' && !o.touched)
        let pickup = row.objects.find(o => o.type !== 'rock')
        if (rock && row.gap === undefined && (!pickup ||
          (ship.smashes < target && pickup.type === 'crystal' && (ship.reload === 0 || ship.star > 0.6)))) {
          pickup = rock
          if (row.z >= 0.92) Circuit.boost(race, ship)
        }
        const lane = row.gap ?? pickup?.lane ?? ship.lane
        steer = Circuit.clamp((lane - ship.lane) * 8, -1, 1)
      }
      Circuit.tick(race, 1 / 60, [steer])
    }
    if (!race.finished || race.t !== stage.seconds) break
    const award = Circuit.finish(race, pilot)
    if (!award.won || !award.newBest || award.mask !== 7 || pilot.best[level] !== ship.score ||
        pilot.flights !== level + 1 || Circuit.stars(pilot) !== (level + 1) * 3) break
    scores.push(ship.score)
    for (const id of ['jets', 'field', 'drive', 'hull']) {
      if (Circuit.buy(pilot, id)) upgrades++
    }
  }
  if (TeleOS.saves) {
    const { token } = await TeleOS.saves.read(2)
    await TeleOS.saves.write({ slot:2, token, label:pilot.name, payload:pilot })
  } else localStorage.setItem(Circuit.slotKey(1), JSON.stringify(pilot))
  return { scores, stars: Circuit.stars(pilot), upgrades, cleared: Circuit.cleared(pilot),
    tracks: pilot.ghosts.map(ghost => [ghost.lanes, ghost.scores]) }
}

async function completeTour(contents) {
  return verifyTour(await read(contents, flyTour))
}

function verifyTour(result) {
  assert.equal(result.cleared, 14)
  assert.equal(result.stars, 42)
  assert.equal(result.upgrades, 12)
  assert.equal(result.scores.length, 14)
  assert.ok(result.scores.every(value => Number.isSafeInteger(value) && value > 0))
  assert.equal(result.tracks.length, 14)
  let samples = 0
  for (const [lanes, scores] of result.tracks) {
    assert.ok(lanes.length > 1 && lanes.length === scores.length)
    assert.ok(lanes.every(value => Number.isInteger(value) && Math.abs(value) <= 1000))
    assert.ok(scores.every(value => Number.isSafeInteger(value) && value >= 0))
    samples += lanes.length
  }
  const tourDigest = createHash('sha256').update(JSON.stringify([result.scores, result.tracks])).digest('hex')
  assert.equal(samples, expectedTour.samples)
  assert.equal(tourDigest, expectedTour.tourDigest)
  return { scores: result.scores, samples, tourDigest }
}

async function checkTour(contents, scores) {
  const result = await read(contents, async function bests() {
    const pilot = TeleOS.saves ? (await TeleOS.saves.read(2)).entry.payload :
      Circuit.readPilot(localStorage.getItem(Circuit.slotKey(1)))
    const ghosts = Circuit.tour.map((stage, level) => {
      const best = pilot.ghosts[level]
      const race = Circuit.create('tour', pilot, { level })
      const first = Circuit.ghost(race, pilot)
      Circuit.tick(race, 1.5, [0])
      const second = Circuit.ghost(race, pilot)
      if (!first || !second || !Number.isFinite(second.lane) || !Number.isFinite(second.delta) ||
          best.lanes.length !== best.scores.length || best.lanes.length < stage.seconds * 5 - 1) return false
      // A poor replay must preserve the better recording and its score.
      Circuit.tick(race, race.seconds, [0])
      const award = Circuit.finish(race, pilot)
      return !award.newBest && pilot.ghosts[level] === best && best.scores.at(-1) <= pilot.best[level]
    })
    return { scores: pilot.best, ghosts, name: pilot.name, stars: Circuit.stars(pilot),
      levels: Circuit.parts.map(part => pilot.parts[part.id]) }
  })
  assert.deepEqual(result, { scores, name: 'Starlight', stars: 42,
    ghosts: Array(14).fill(true), levels: [3, 3, 3, 3] })
}

module.exports = { completeTour, checkTour, flyTour, verifyTour, expectedTour }
