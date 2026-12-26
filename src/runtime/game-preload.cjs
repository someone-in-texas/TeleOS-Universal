'use strict'
const { contextBridge, ipcRenderer } = require('electron')
/* INSERT EDITING OBSERVER */
/* INSERT OFFLINE POLICY */

// Electron serializes this function into the page world before page scripts.
// The build inserts the reviewed game API here. No Node objects cross worlds.
function installGame(config, post, playRumble, progress) {
  /* INSERT PINNED GAME API */
}

// Chromium's host mute silences a session but leaves the playback clock
// running. Pause active media for Home and leave game-paused players alone.
function installMedia() {
  const media = HTMLMediaElement.prototype
  const play = media.play
  const pause = media.pause
  const load = media.load
  const active = new Set()
  const refs = new WeakMap()
  const paused = new Set()
  // A focus handler can replace src and return before 'emptied' fires.
  // Watch only the players that Home would otherwise restart.
  function replaced(records) {
    for (const { target } of records) paused.delete(target)
  }
  const sources = new MutationObserver(replaced)
  const contexts = new Set()
  const interrupted = new Map()
  function track(element) {
    if (!refs.has(element)) {
      const ref = new WeakRef(element)
      active.add(ref)
      refs.set(element, ref)
      // A source selection starts a new resource, even if its URL is the same.
      element.addEventListener('emptied', () => paused.delete(element))
    }
    if (window.TeleOS.suspended && !element.paused) {
      paused.add(element)
      sources.observe(element, { attributes: true, attributeFilter: ['src'] })
      pause.call(element)
    }
  }
  media.play = function () {
    if (window.TeleOS.suspended && this instanceof HTMLMediaElement) {
      return Promise.reject(new DOMException('Playback is suspended on Home.', 'NotAllowedError'))
    }
    const start = play.call(this)
    track(this)
    return start
  }
  media.load = function () {
    paused.delete(this)
    return load.call(this)
  }
  document.addEventListener('play', event => {
    if (event.target instanceof HTMLMediaElement) track(event.target)
  }, true)

  const AudioEngine = window.AudioContext
  const suspend = AudioEngine?.prototype.suspend
  const resume = AudioEngine?.prototype.resume
  function quiet(context) {
    const previous = interrupted.get(context)
    if (!previous && context.state !== 'running' && context.state !== 'suspended') return
    const entry = { restart: previous?.restart ?? (context.state === 'running') }
    interrupted.set(context, entry)
    if (entry.restart) suspend.call(context).catch(() => {
      if (interrupted.get(context) === entry) interrupted.delete(context)
    })
  }
  if (AudioEngine) {
    // A host interruption and a game's own pause mean different things.
    // Some games automatically resume a 'suspended' context on statechange.
    const state = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'state')
    Object.defineProperty(AudioEngine.prototype, 'state', {
      ...state,
      get() {
        const current = state.get.call(this)
        return current === 'suspended' && interrupted.has(this) ? 'interrupted' : current
      }
    })
    AudioEngine.prototype.suspend = function () {
      const entry = interrupted.get(this)
      if (entry && window.TeleOS.suspended) entry.restart = false
      else interrupted.delete(this)
      return suspend.call(this)
    }
    AudioEngine.prototype.resume = function () {
      interrupted.delete(this)
      return resume.call(this)
    }
    window.AudioContext = new Proxy(AudioEngine, {
      construct(target, args, type) {
        const context = Reflect.construct(target, args, type)
        const ref = new WeakRef(context)
        contexts.add(ref)
        context.addEventListener('statechange', () => {
          if (context.state === 'closed') {
            contexts.delete(ref)
            interrupted.delete(context)
          }
        })
        return context
      }
    })
  }
  window.addEventListener('teleos:suspend', () => {
    // WebKit suspends playback after the game's synchronous Home handlers.
    // A track the game paused for itself must stay stopped on return.
    queueMicrotask(() => {
      if (!window.TeleOS.suspended) return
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
  })
  // Restore playback at the bridge's synthetic focus event, before game
  // listeners run. Ordinary window focus must never wake a game on Home.
  window.addEventListener('focus', event => {
    if (event.target !== window || event.isTrusted || window.TeleOS.suspended) return
    replaced(sources.takeRecords())
    sources.disconnect()
    for (const player of paused) {
      if (player.paused && !player.ended) player.play().catch(() => {})
    }
    paused.clear()
    for (const [context, entry] of interrupted) {
      if (!entry.restart || context.state === 'closed') {
        interrupted.delete(context)
        continue
      }
      // WebKit can still report an interruption during focus. Do not
      // report a game pause while waiting for the audio device to restart.
      const done = () => {
        if (interrupted.get(context) === entry) interrupted.delete(context)
      }
      resume.call(context).then(done, done)
    }
  }, true)
}

if (process.sandboxed && process.contextIsolated && process.isMainFrame &&
    location.protocol === 'teleos:' && !location.username && !location.password) {
  // The first inline script needs the current seats and display mode.
  // A static launch argument would replay stale state after a reload.
  const initial = ipcRenderer.sendSync('game:initial')
  if (!initial || location.host !== initial.config.id) throw new Error('Missing initial game state')
  const { config } = initial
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
  async function saveMessage(text) {
    if (typeof text !== 'string' || text.length > 64 * 1024 ** 2) return '{"error":"INVALID"}'
    return ipcRenderer.invoke('game:progress',text)
  }
  contextBridge.executeInMainWorld({ func: installGame, args: [config, post, rumble, saveMessage] })
  contextBridge.executeInMainWorld({ func: installMedia })
  if (initial.suspended) contextBridge.executeInMainWorld({ func: () => window.__teleos.suspend() })
}
