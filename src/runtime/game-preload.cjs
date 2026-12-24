'use strict'
const { contextBridge, ipcRenderer } = require('electron')
/* INSERT EDITING OBSERVER */
/* INSERT OFFLINE POLICY */

// Electron serializes this function into the page world before page scripts.
// The build inserts the reviewed game API here. No Node objects cross worlds.
function installGame(config, post, playRumble) {
  /* INSERT PINNED GAME API */
}

// Chromium's host mute silences a session but leaves the playback clock
// running. Pause active media for Home and leave game-paused players alone.
function installMedia() {
  const media = HTMLMediaElement.prototype
  const play = media.play
  const pause = media.pause
  const active = new Set()
  const refs = new WeakMap()
  const paused = new Set()
  const contexts = new Set()
  const sleeping = new Set()
  function track(element) {
    if (!refs.has(element)) {
      const ref = new WeakRef(element)
      active.add(ref)
      refs.set(element, ref)
    }
    if (window.TeleOS.suspended && !element.paused) {
      paused.add(element)
      pause.call(element)
    }
  }
  media.play = function () {
    const start = play.call(this)
    track(this)
    return start
  }
  media.pause = function () {
    paused.delete(this)
    return pause.call(this)
  }
  document.addEventListener('play', event => {
    if (event.target instanceof HTMLMediaElement) track(event.target)
  }, true)

  const AudioEngine = window.AudioContext
  const suspend = AudioEngine?.prototype.suspend
  function quiet(context) {
    if (window.TeleOS.suspended && context.state === 'running') {
      sleeping.add(context)
      suspend.call(context).catch(() => {})
    }
  }
  if (AudioEngine) {
    AudioEngine.prototype.suspend = function () {
      sleeping.delete(this)
      return suspend.call(this)
    }
    window.AudioContext = new Proxy(AudioEngine, {
      construct(target, args, type) {
        const context = Reflect.construct(target, args, type)
        const ref = new WeakRef(context)
        contexts.add(ref)
        context.addEventListener('statechange', () => {
          if (context.state === 'closed') contexts.delete(ref)
          else quiet(context)
        })
        quiet(context)
        return context
      }
    })
  }
  window.addEventListener('teleos:suspend', () => {
    for (const ref of active) {
      const player = ref.deref()
      if (player) track(player)
      else active.delete(ref)
    }
    for (const ref of contexts) {
      const context = ref.deref()
      if (context) quiet(context)
      else contexts.delete(ref)
    }
  })
  window.addEventListener('teleos:resume', () => {
    for (const player of paused) {
      if (player.paused && !player.ended) player.play().catch(() => {})
    }
    paused.clear()
    for (const context of sleeping) {
      if (context.state !== 'closed') context.resume().catch(() => {})
    }
    sleeping.clear()
  })
}

const raw = process.argv.find(value => value.startsWith('--teleos-options='))
if (raw && process.sandboxed && process.contextIsolated && process.isMainFrame) {
  const config = JSON.parse(decodeURIComponent(raw.slice('--teleos-options='.length)))
  if (location.protocol === 'teleos:' && location.host === config.id && !location.username && !location.password) {
    contextBridge.executeInMainWorld({ func: offlineDocument })
    observeEditing(value => ipcRenderer.send('document:editing', value))
    function post(message) {
      if (typeof message === 'string' && /^(?:home|controllers|script-error|players:[1-4])$/.test(message)) {
        ipcRenderer.send('game:request', message)
      }
    }
    async function rumble(body) {
      if (typeof body !== 'string' || body.length > 1024) return 'preempted'
      try {
        return await ipcRenderer.invoke('game:rumble', body) === 'complete' ? 'complete' : 'preempted'
      } catch { return 'preempted' }
    }
    contextBridge.executeInMainWorld({ func: installGame, args: [config, post, rumble] })
    contextBridge.executeInMainWorld({ func: installMedia })
  }
}
