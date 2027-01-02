'use strict'
const { ConsoleNotices } = require('../src/updates/console-notices.cjs')
const { origin } = require('../src/updates/announcement.cjs')

const issued = Date.UTC(2026, 10, 1)
const day = 86400000
const installed = { version: '3.0.3', build: 100, commit: '1'.repeat(40) }
const data = {
  id: '11111', tag: 'v3.0.4', published: issued, updated: issued, kind: 'available',
  summary: 'Check for TeleOS updates in Settings. Find instructions for your copy and back up your library before updating.',
  version: '3.0.4', build: 102, commit: '2'.repeat(40), library: 'console-v1', minimumBuild: 90,
  targets: ['linux-arm64', 'linux-x64', 'windows-arm64', 'windows-x64']
}

function release(changes = {}) {
  const item = { ...data, ...changes }
  item.tag = changes.tag ?? 'v' + item.version
  item.id = changes.id ?? String(11009 + item.build)
  return item
}

function fixture(initial = {}) {
  const state = {
    time: issued + 3600000, online: true, calls: 0, text: null, writes: 0, id: installed.commit,
    response: release(), async read(signal) {
      state.calls++
      state.signal = signal
      return state.response
    }, ...initial
  }
  const store = {
    current: () => state.text,
    write: text => { state.text = text; state.writes++ }
  }
  state.open = async (options = {}) => {
    state.service?.close()
    state.service = new ConsoleNotices({ storage: () => store, eligible: true,
      target: 'linux-x64', version: installed.version, build: installed.build,
      identify: async () => state.id, now: () => state.time, online: () => state.online,
      read: state.read, ...options })
    await state.service.start()
    return state.service
  }
  return state
}

module.exports = { day, issued, installed, data, origin, release, fixture }
