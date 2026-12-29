'use strict'
const { setTimeout: wait } = require('node:timers/promises')

// Only a trusted, connection-specific backend may supply these functions.
// A profile name, input layout or vibration capability proves no power
// capability. The ordinary SDL service currently exposes neither output.
function request(operation) {
  try {
    // Outputs enqueue work. Only removal of the original device counts.
    Promise.resolve(operation()).catch(() => {})
  } catch { /* Keep the connection in the count for manual assistance. */ }
}

async function powerDown(devices, controls, now = () => performance.now(), sleep = wait) {
  if (!devices.size || !controls) return devices.size
  const started = now()
  const targets = [...devices].map(([token, device]) => {
    let output
    try { output = controls(token) } catch { /* Unsupported device. */ }
    return { token, device, output }
  })
  const connected = row => devices.get(row.token) === row.device
  const remaining = () => targets.filter(connected)
  await Promise.resolve()
  let requested = false
  for (const row of targets) {
    if (!connected(row)) continue
    const command = row.output?.sleep || row.output?.disconnect
    if (typeof command === 'function') {
      requested = true
      request(command)
    }
  }
  if (!requested) return remaining().length

  let fallback = false
  while (true) {
    const current = remaining()
    const elapsed = now() - started
    if (!current.length) return 0
    // A delayed wake can cross both deadlines. Still dispatch the fallback once.
    if (!fallback && elapsed >= 4000) {
      fallback = true
      for (const row of current) {
        if (connected(row) && row.output?.sleep && row.output?.disconnect) request(row.output.disconnect)
      }
      continue
    }
    if (elapsed >= 6000) return current.length
    await sleep(Math.min(75, (fallback ? 6000 : 4000) - elapsed))
  }
}

function completion(count, suspended) {
  if (count > 0) return { message: (count === 1 ? 'One controller' : count + ' controllers') +
    ' may need to be turned off manually.', duration: 2000 }
  return { message: suspended ? 'Closing the suspended game…' : 'Quitting TeleOS…', duration: 1800 }
}

module.exports = { powerDown, completion }
