'use strict'
const { announcement, current, reviewAnnouncement, supported } = require('./announcement.cjs')
const { validCommit } = require('./history.cjs')
const { GitHubRateLimit } = require('./github.cjs')

const day = 24 * 60 * 60 * 1000
const firstRetry = 5 * 60 * 1000
const maxRetry = 60 * 60 * 1000
const empty = { format: 2, automatic: true, attempted: null, succeeded: null, retry: 0,
  failures: 0, dismissed: 0, release: null }

function preferences(text) {
  if (text === null) return { ...empty }
  const value = JSON.parse(text)
  const legacy = value?.format === 1
  const time = ms => Number.isSafeInteger(ms) && ms >= 0 && ms <= 8640000000000000
  const record = legacy ? value.signed : value?.release
  if (!value || (!legacy && value.format !== 2) || Object.keys(value).length !== Object.keys(empty).length ||
      !Object.keys(empty).every(name => Object.hasOwn(value, legacy && name === 'release' ? 'signed' : name)) ||
      JSON.stringify(value) + '\n' !== text ||
      typeof value.automatic !== 'boolean' || !time(value.retry) ||
      !Number.isSafeInteger(value.dismissed) || value.dismissed < 0 ||
      !Number.isInteger(value.failures) || value.failures < 0 || value.failures > 5 ||
      (value.attempted !== null && !time(value.attempted)) ||
      (value.attempted === null && (value.succeeded !== null || value.retry !== 0)) ||
      (value.failures > 0 && !value.retry) ||
      (value.dismissed > 0 && value.succeeded === null) ||
      (value.succeeded !== null && !time(value.succeeded)) ||
      (value.succeeded === null ? record !== null : legacy ? typeof record !== 'string' : !record)) {
    throw new Error('Check the TeleOS notice settings.')
  }
  // Preserve an explicit preference across formats, without carrying an
  // unverified notice over to the GitHub source.
  if (legacy) return { ...empty, automatic: value.automatic }
  if (record && (announcement(record).updated > value.succeeded || value.dismissed > record.build)) {
    throw new Error('Invalid release history.')
  }
  return value
}

// The only durable data lives in the feature's own bounded document. No
// package approvals, login, library conversion or game reminder is involved.
class ConsoleNotices {
  #prefs = { ...empty }
  #record
  #job
  #closed = false
  #powerOn = false
  #storage
  #eligible
  #identify
  #read
  #online
  #now
  #interval
  #installed
  #reason
  #ready = false
  #started = false
  #compatible = false
  #lifetime = new AbortController()

  constructor({ storage, eligible, identify, read, online, target, version, build,
    now = Date.now, interval = day, changed = () => {} }) {
    this.#identify = identify
    this.#read = read
    // Unknown connectivity must not start a request or interrupt a game.
    this.#online = () => {
      try { return online() === true } catch { return false }
    }
    this.#now = now
    if (!Number.isSafeInteger(interval) || interval < 60000 || interval > 31 * day) throw new Error('Invalid notice interval.')
    this.#interval = interval
    this.changed = changed
    this.#installed = { target, version, build }
    this.#eligible = eligible === true && supported(this.#installed)
    try {
      this.#storage = storage()
      this.#prefs = preferences(this.#storage.current())
      this.#record = this.#prefs.release
    } catch {
      this.#prefs = { ...empty }
      this.#unavailable()
    }
  }

  #unavailable() {
    this.#storage = undefined
    this.#ready = false
    this.#reason = 'Couldn’t verify local update settings. Keep this copy and use manual help.'
  }

  #save(changes) {
    const next = { ...this.#prefs, ...changes }
    try {
      this.#storage.write(JSON.stringify(next) + '\n')
      this.#prefs = next
      return true
    } catch {
      this.#unavailable()
      return false
    }
  }

  // Called at power-on before the first await in the normal launcher.
  // Local source inspection never holds up the window or game launch.
  async start() {
    if (this.#started || this.#closed || !this.#storage || !this.#eligible) return
    this.#started = true
    this.#reason = 'Checking the local source…'
    try {
      const commit = await this.#identify(this.#lifetime.signal)
      if (this.#closed) return
      if (!validCommit(commit)) throw new Error()
      this.#installed.commit = commit
      // An upgrade can make the previous result inapplicable. Retain the
      // last checked build to reject a moved tag or a downgrade.
      if (this.#record) {
        try {
          reviewAnnouncement(this.#record, null, this.#installed, this.#prefs.succeeded)
          this.#compatible = true
        } catch {}
      }
      this.#ready = true
      this.#reason = undefined
      this.#powerOn = this.#prefs.automatic
    } catch {
      this.#reason = 'This copy needs a manual check. Review its source and branch.'
    }
    if (!this.#closed) this.changed()
    return this.tick(false)
  }

  get state() {
    const { version, build, commit } = this.#installed
    const { automatic, failures, dismissed } = this.#prefs
    const record = this.#record
    const succeeded = record ? this.#prefs.succeeded : null
    const now = this.#now()
    const busy = !!this.#job
    const usable = this.#ready && this.#compatible && (!failures || this.#job?.previouslyVerified) && current(succeeded, now)
    const offer = usable && record.kind === 'available' && record.build > build &&
      record.commit !== commit ? record : undefined
    const available = offer && (offer.version === version ? 'Build ' + offer.build : offer.version)
    const offline = this.#ready && !this.#online()
    let message = this.#reason
    if (!message) {
      if (!this.#ready) message = 'GitHub checks aren’t available for this copy. Use manual help.'
      else if (busy) message = 'Checking for TeleOS updates…'
      else if (offline) message = 'Offline. Reconnect and try again.'
      else if (failures) message = 'Couldn’t verify the latest update. Try again.'
      else if (record && !usable) message = 'The previous check is no longer valid. Check again.'
      else if (usable && record.kind === 'withdrawn') message = 'The publisher withdrew this notice.'
      else if (usable && record.build === build && record.version === version && record.commit === commit) {
        message = 'This copy was up to date at the last check.'
      }
    }
    return { version, build, ready: this.#ready, writable: !!this.#storage, busy, automatic: this.#ready && automatic,
      succeeded, message, offer, available, badge: offer && offer.build !== dismissed ? available : null }
  }

  automatic(enable) {
    if (this.#closed || !this.#storage || typeof enable !== 'boolean' || enable === this.#prefs.automatic ||
        (enable && !this.#ready)) return
    this.#powerOn = false
    if (!enable && this.#job?.background) this.#job.controller.abort()
    if (this.#save({ automatic: enable })) this.#powerOn = enable
    this.changed()
    if (enable) return this.tick(false)
  }

  dismiss(build) {
    if (this.#closed || !this.#storage || this.state.offer?.build !== build) return
    this.#save({ dismissed: build })
    this.changed()
  }

  // The launch request can wait for connectivity even while playing. Once
  // consumed, only an idle Home visit can start another automatic check.
  tick(idleHome) {
    if (this.#closed || !this.#ready || !this.#prefs.automatic || this.#job ||
        !(this.#powerOn || idleHome)) return
    const now = this.#now()
    const { succeeded, retry, failures } = this.#prefs
    // Only a clock correction sets a retry without a failed attempt.
    // A failed manual check cannot bring the normal interval forward.
    const correctingClock = retry > 0 && failures === 0
    if (!correctingClock && succeeded !== null && now >= succeeded && now - succeeded < this.#interval) {
      this.#powerOn = false
      return
    }
    // Rebase a future timestamp once after a clock rollback. Keep the
    // true attempt and success times visible. Don't reset on every boot.
    if (retry > now + maxRetry || (!retry && succeeded !== null && succeeded > now)) {
      this.#save({ retry: now + firstRetry })
      return
    }
    if (retry > now || !this.#online()) return
    this.#powerOn = false
    return this.#request(true)
  }

  checkNow() {
    if (this.#closed || !this.#ready) return
    if (this.#job) return this.#job.promise
    if (!this.#online()) return this.changed()
    this.#powerOn = false
    return this.#request(false)
  }

  async #sameSource(signal) {
    let actual
    try { actual = await this.#identify(signal) } catch {}
    if (signal.aborted || this.#closed) return false
    if (actual === this.#installed.commit) return true
    this.#ready = false
    this.#reason = 'The local source changed. Restart or use manual help.'
    return false
  }

  #request(background) {
    const controller = new AbortController()
    const job = this.#job = { background, controller, previouslyVerified: !this.#prefs.failures }
    job.promise = Promise.resolve().then(async () => {
      const { signal } = controller
      if (signal.aborted || this.#closed) return
      if (!await this.#sameSource(signal) || signal.aborted) return
      if (!this.#online()) {
        this.#powerOn = background
        return
      }
      const attempted = this.#now()
      const failures = Math.min(this.#prefs.failures + 1, 5)
      const retry = attempted + Math.min(firstRetry * 2 ** (failures - 1), maxRetry)
      // Persist before any network I/O. A crash or power loss is a failed
      // attempt, never a verified success and never a day-long suppression.
      if (!this.#save({ attempted, failures, retry })) return
      try {
        const next = announcement(await this.#read(signal))
        if (signal.aborted || this.#closed || !await this.#sameSource(signal) || signal.aborted) return
        const succeeded = this.#now()
        reviewAnnouncement(next, this.#record, this.#installed, succeeded)
        if (this.#save({ release: next, succeeded, failures: 0, retry: 0 })) {
          this.#record = next
          this.#compatible = true
        }
      } catch (error) {
        // Do not keep polling GitHub or display a stale offer after a
        // failed recheck. Leave the last success and build history intact.
        if (error instanceof GitHubRateLimit && !signal.aborted && !this.#closed) {
          this.#save({ retry: this.#now() + maxRetry })
        }
      }
    }).finally(() => {
      if (this.#job === job) this.#job = undefined
      if (!this.#closed) this.changed()
    })
    this.changed()
    return job.promise
  }

  close() {
    this.#closed = true
    this.#lifetime.abort()
    this.#powerOn = false
    this.#job?.controller.abort()
  }
}

module.exports = { ConsoleNotices }
