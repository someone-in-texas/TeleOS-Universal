'use strict'

// Platform details stay at the host boundary. There is no game-facing OS API.
function createServices(target, versions) {
  const description = Object.freeze({
    protocol: 1,
    target: target.id,
    runtime: versions.electron,
    engine: versions.chrome
  })
  return Object.freeze({
    describeProbe: () => description
  })
}

module.exports = { createServices }
