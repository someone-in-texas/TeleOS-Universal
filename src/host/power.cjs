'use strict'

function severity(reading) {
  if (reading.kind !== 'battery' || !Number.isInteger(reading.percent) || reading.percent < 0) return 'normal'
  return reading.percent < 15 ? 'red' : reading.percent === 15 ? 'amber' : 'normal'
}

// An AC supply can be known without a readable pack. Only a battery
// gets a meter. The reference rounds its fill to the nearest quarter
// while preserving the exact percentage in the text.
function indicator(reading) {
  const { kind, percent, charging } = reading
  const level = Number.isInteger(percent) && percent >= 0 && percent <= 100 ? percent : null
  if (kind === 'battery' && level !== null) {
    return { source: 'battery', severity: severity(reading), percent: level, fill: Math.round(level / 25) * 25 }
  }
  if (kind === 'external' || kind === 'desktop') {
    return { source: kind === 'external' && charging === true ? 'charging' : 'external',
      severity: 'normal', percent: kind === 'desktop' ? null : level, fill: null }
  }
  return null
}

// The active supply and the internal battery are independent. A UPS
// contributes no host percentage. Keep the first internal pack in the
// provider's order, even when its capacity is currently unreadable.
function hostPower(external, sources) {
  const unknown = { kind: 'unknown' }
  if (typeof external !== 'boolean') return unknown
  for (const source of sources) {
    if (source.type !== 'internal') continue
    const { current, maximum, charging } = source
    const valid = Number.isSafeInteger(current) && Number.isSafeInteger(maximum) &&
      maximum > 0 && current >= 0 && current <= maximum
    const percent = valid ? Math.round(current * 100 / maximum) : null
    if (external) return { kind: 'external', percent, charging: charging === true }
    return valid && charging === false ? { kind: 'battery', percent } : unknown
  }
  if (!external) return unknown
  return sources.some(item => item.type === 'unavailable') ?
    { kind: 'external', percent: null, charging: false } : { kind: 'desktop' }
}

// Chromium can report the same values for an absent and a fully charged
// battery. Wait for evidence of a battery before showing 100% on AC.
class PowerReadings {
  observed = false

  sample(info, onBattery) {
    if (typeof onBattery !== 'boolean') return { kind: 'unknown' }
    const external = onBattery === false
    const unknown = external ? { kind: 'external', percent: null, charging: false } : { kind: 'unknown' }
    if (!info || !Number.isFinite(info.level) || info.level < 0 || info.level > 1 ||
        typeof info.charging !== 'boolean') return unknown
    if (onBattery === true && info.charging) return { kind: 'unknown' }
    if (info.level < 1 || !info.charging) this.observed = true
    if (!this.observed) return { kind: 'desktop' }
    const percent = Math.round(100 * (info.level + Number.EPSILON))
    if (external || info.charging) return { kind: 'external', percent, charging: info.charging && percent < 100 }
    return { kind: 'battery', percent }
  }
}

// A wake or supply change invalidates the sample that was already in
// progress. Coalesce concurrent events, then read once more after it ends.
function watchPower(monitor, read, receive, fail) {
  const events = ['on-ac', 'on-battery', 'resume', 'unlock-screen']
  let revision = 0, stopped = false, pending
  async function refresh() {
    const request = ++revision
    if (pending) await pending
    if (stopped || request !== revision) return
    pending = Promise.resolve().then(() => stopped || request !== revision ? undefined : read())
      .catch(() => ({ kind: 'unknown' }))
    const result = await pending
    pending = undefined
    if (!stopped && request === revision) receive(result)
  }
  const update = () => refresh().catch(fail)
  for (const event of events) monitor.on(event, update)
  const timer = setInterval(update, 10000)
  function close() {
    stopped = true
    clearInterval(timer)
    for (const event of events) monitor.off(event, update)
  }
  return { initial: refresh(), close }
}

function lowPad(power) {
  if (power?.status !== 1) return false
  if (Number.isInteger(power.bars)) return power.bars >= 0 && power.bars <= 1
  return Number.isInteger(power.percent) && power.percent >= 0 && power.percent <= 10
}

class Warnings {
  lowest = Infinity
  warned = new Set()
  current = null

  // Check again at display time. Never store a stale warning behind a
  // visible one. The seat can change without starting a new discharge.
  update(active, host, players, now) {
    if (host.kind === 'desktop' || host.kind === 'external') this.lowest = Infinity
    const tokens = new Set(players.map(p => p?.token))
    for (const token of this.warned) if (!tokens.has(token)) this.warned.delete(token)
    for (const player of players) {
      const power = player?.power
      if (!power?.status || (power.status === 1 && power.percent < 0 && power.bars === undefined)) continue
      if (!lowPad(power)) this.warned.delete(player.token)
    }
    if (!active) {
      this.current = null
      return null
    }
    const red = severity(host) === 'red'
    const last = this.current
    if (last?.until !== undefined && now < last.until) {
      if (last.kind === 'host' && red) return last
      const player = players[last.index]
      if (last.kind === 'pad' && player?.token === last.token && lowPad(player.power)) return last
    }

    // A window can still be loading. Keep the same request while its
    // reading is current, but let a more urgent or changed one replace it.
    const pending = last && last.until === undefined
    const index = players.findIndex(player => player && lowPad(player.power) && !this.warned.has(player.token))
    if (index >= 0) {
      const { token } = players[index]
      if (pending && last.kind === 'pad' && last.index === index && last.token === token) return last
      this.current = { kind: 'pad', token, index }
    } else if (red && host.percent < this.lowest) {
      if (pending && last.kind === 'host' && last.percent === host.percent) return last
      this.current = { kind: 'host', percent: host.percent }
    } else this.current = null
    return this.current
  }

  // Start the four seconds and suppress repeats only after presentation.
  shown(warning, now) {
    if (!warning || warning !== this.current || warning.until !== undefined) return false
    if (warning.kind === 'pad') this.warned.add(warning.token)
    else this.lowest = warning.percent
    warning.until = now + 4000
    return true
  }
}

module.exports = { PowerReadings, Warnings, severity, indicator, lowPad, hostPower, watchPower }
