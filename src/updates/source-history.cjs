'use strict'

// A catalog reports the current source for a game. Only this independent
// record tells the console which source the player has actually accepted.
// Rows use the existing public shop history layout, even for the Gallery.
const { readMoves, preserves, SourceMoveError } = require('../packages/source-moves.cjs')
const { validCommit } = require('./history.cjs')
const { sourceKey } = require('../packages/subscription.cjs')

function check(value) {
  if (!value) throw new SourceMoveError('history')
}

function endpoints(steps) { return [...steps.map(step => step.from), steps.at(-1).to] }

function matches(point, row, id) {
  return point && row?.[0] === point.key && row[1] === 'game' && row[2] === id &&
    row[3] && row[4] === row[3] && row[5] === point.owner && row[6] === point.repository &&
    (!row[7] || row[7][1] === row[3])
}

function immutable(document, accepted, retired, skipped, observed = []) {
  return Object.freeze({ document, accepted: Object.freeze([...accepted].map(pair => Object.freeze(pair))),
    retired: Object.freeze([...retired]), skipped: Object.freeze([...skipped]),
    observed: Object.freeze(observed.map(row => Object.freeze(row))) })
}

// Validate saved state independently of the evictable shop cache. Only a
// record retained by this subscription may provide a previous endpoint.
function evidence(state, id, digest, records, index) {
  if (state === undefined) {
    check(digest === undefined)
    return {}
  }
  check(state && Object.keys(state).length === 5 && Array.isArray(state.observed) &&
    state.observed.length <= 256 && typeof state.document === 'string' &&
    state.document.length <= 87384 && Array.isArray(state.accepted) && state.accepted.length <= 128 &&
    Array.isArray(state.retired) && Array.isArray(state.skipped) && state.retired.length + state.skipped.length <= 128)
  const moves = readMoves(Buffer.from(state.document, 'base64'), id)
  check(moves.document === state.document && moves.digest === digest)
  const accepted = new Map(), seen = new Set()
  for (const pair of state.accepted) {
    check(Array.isArray(pair) && pair.length === 2 && moves.paths.has(pair[0]) && !accepted.has(pair[0]))
    accepted.set(...pair)
  }
  const positions = new Map()
  for (const [game, steps] of moves.paths) {
    const chain = endpoints(steps)
    const known = chain.filter(point => records.prior.has(point.key))
    if (!known.length) {
      check(!accepted.has(game) && !records.ids.has(game))
      continue
    }
    check(known.length === 1 && matches(known[0], records.prior.get(known[0].key), game))
    const current = chain.indexOf(known[0]), chosen = chain.findIndex(point => point.key === accepted.get(game))
    check(chosen >= 0 && chosen <= current)
    positions.set(game, { chain, current, chosen })
  }
  function retain(row, approved) {
    const { prior } = index([row])
    const [key, , game] = row
    const position = positions.get(game)
    check(position && !seen.has(key))
    const { chain, current, chosen } = position
    const i = chain.findIndex(point => point.key === key)
    check(i >= 0 && i < current && matches(chain[i], row, game) && (!approved || i <= chosen))
    seen.add(key)
    return prior.get(key)
  }
  const retired = state.retired.map(row => retain(row, true))
  const skipped = state.skipped.map(row => retain(row, false))
  for (const [game, { current, chosen }] of positions) {
    if (current !== chosen) check(retired.some(row => row[0] === accepted.get(game)))
  }
  const pins = new Set()
  const observed = state.observed.map(pair => {
    check(Array.isArray(pair) && pair.length === 2)
    const [key, pin] = pair
    const row = records.prior.get(key) ?? skipped.find(old => old[0] === key)
    check(row && accepted.has(row[2]) && key !== accepted.get(row[2]) && validCommit(pin) &&
      pin !== row[3] && !pins.has(key + pin))
    pins.add(key + pin)
    return [key, pin]
  })
  return { state: immutable(moves.document, accepted, retired, skipped, observed), moves }
}

function transition(shop, records, previous, restoring, index) {
  const { prior, ids } = records
  const { moves, entries } = shop
  if (!moves && !previous) return
  // The storage reader verifies the previous digest against its own revision.
  const old = previous && readMoves(Buffer.from(previous.document, 'base64'), shop.id)
  const { state } = evidence(previous, shop.id, old?.digest, records, index)
  check(moves && preserves(old, moves) && (!restoring || state?.document === moves.document))
  const accepted = new Map(state?.accepted), retired = [...(state?.retired ?? [])], skipped = [...(state?.skipped ?? [])]
  const observed = [...(state?.observed ?? [])]
  for (const [id, steps] of moves.paths) {
    const chain = endpoints(steps)
    const listing = entries.find(item => (item.packageID ?? item.expectedID) === id)
    for (const point of chain) check(!prior.has(point.key) || prior.get(point.key)[2] === id)
    const key = ids.get(id)
    if (!key) {
      if (listing) {
        check(!restoring)
        accepted.set(id, sourceKey(listing.sourceKey))
      }
      continue
    }
    const row = prior.get(key)
    if (!matches(chain.find(point => point.key === key), row, id)) {
      throw new SourceMoveError('evidence')
    }
    if (!accepted.has(id)) accepted.set(id, key)
    if (!listing) continue
    if (sourceKey(listing.sourceKey) === key) {
      // Until the player requests review, even a previously observed pin
      // cannot grant permission to contact the proposed repository.
      if (accepted.get(id) !== key && row[3] !== listing.commit) {
        check(!restoring && observed.length < 256 &&
          !observed.some(pair => pair[0] === key && pair[1] === listing.commit))
        observed.push([key, row[3]])
      }
      continue
    }
    check(!restoring && key !== chain.at(-1).key && !prior.has(chain.at(-1).key))
    if (accepted.get(id) === key) retired.push(row)
    else skipped.push(row)
    prior.delete(key)
    ids.delete(id)
  }
  return immutable(moves.document, accepted, retired, skipped, observed)
}

// Only the current selection or an earlier explicitly accepted source can
// start a review. A skipped intermediate still constrains commit ancestry.
function sourceChange(moves, state, listing, installedKey) {
  const id = listing.packageID ?? listing.expectedID
  const steps = moves?.paths.get(id)
  if (!steps || !state || listing.kind !== 'game') return
  const current = new Map(state.accepted).get(id)
  const to = steps.at(-1).to
  const key = installedKey ?? current
  if (!key || key === to.key || (installedKey && current !== to.key)) return
  const first = steps.findIndex(step => step.from.key === key)
  const previous = state.retired.find(row => row[0] === key)
  if (!previous && installedKey) return
  check(first >= 0 && matches(steps[first].from, previous, id) && to.key === sourceKey(listing.sourceKey))
  const route = steps.slice(first)
  const earlier = [...state.retired, ...state.skipped]
  // Keep observations in catalog order, separately for each repository.
  // Two commits on different sides of a merge can both be ancestors of
  // the same tip. Each observed pin must descend from the preceding one.
  const history = {}, observed = []
  for (const { to } of route) history[to.repository] = { pins: [], anchors: [] }
  for (const point of endpoints(steps)) {
    const group = history[point.repository]
    if (!group) continue
    for (const pair of state.observed) if (pair[0] === point.key) {
      observed.push(pair)
      group.pins.push(pair[1])
    }
    const row = earlier.find(row => row[0] === point.key)
    if (row) {
      group.anchors.push(row)
      group.pins.push(row[3])
    }
  }
  for (const group of Object.values(history)) {
    Object.freeze(group.pins)
    Object.freeze(group.anchors)
    Object.freeze(group)
  }
  return Object.freeze({ id, previous, from: route[0].from, to, steps: Object.freeze(route),
    sameOwner: route.every(({ from, to }) => from.owner === to.owner),
    history: Object.freeze(history), observed: Object.freeze(observed),
    pin: listing.commit })
}

function accepting(state, change) {
  const accepted = new Map(state.accepted)
  check(accepted.get(change.id) === change.from.key)
  accepted.set(change.id, change.to.key)
  return immutable(state.document, accepted, state.retired, state.skipped,
    // The view and marked storage each independently decode these rows.
    state.observed.filter(([key, pin]) => !change.observed.some(pair => pair[0] === key && pair[1] === pin)))
}

module.exports = { transition, evidence, sourceChange, accepting }
