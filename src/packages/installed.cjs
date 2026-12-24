'use strict'

// Only a successful library read can associate an item with a personal
// folder. A copy of its display data has no file or update authority.
const sources = new WeakMap()

function installed(view, folder, declaration) {
  const { manifest, repository } = declaration
  sources.set(view, Object.freeze({ folder, manifest, repository }))
  return view
}

function location(view) { return sources.get(view) }

module.exports = { installed, location }
