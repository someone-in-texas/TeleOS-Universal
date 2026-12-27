'use strict'

// Home and its cues are fixed resources. Shop URLs are content
// digests and can change on every refresh. Keep only the current shop.
// Only the explicit audio step can request a tone. Use a short release
// envelope and the existing volume. Never touch system or menu preferences.
async function playCompatibilityTone() {
  if (!document.querySelector('[data-panel="compatibility"] [data-id="trialTone"]')) return false
  const context = new AudioContext()
  const timer = setTimeout(() => context.close().catch(() => {}), 1400)
  try {
    await context.resume()
    if (context.state !== 'running') return false
    const end = []
    for (const [index, hz] of [440, 660].entries()) {
      const source = context.createOscillator(), gain = context.createGain()
      const start = context.currentTime + index * .21
      source.frequency.value = hz
      gain.gain.setValueAtTime(0, start)
      gain.gain.linearRampToValueAtTime(.055, start + .025)
      gain.gain.linearRampToValueAtTime(0, start + .18)
      source.connect(gain).connect(context.destination)
      end.push(new Promise(resolve => { source.onended = resolve }))
      source.start(start)
      source.stop(start + .19)
    }
    await Promise.all(end)
    return context.state === 'running'
  } finally {
    clearTimeout(timer)
    if (context.state !== 'closed') await context.close()
  }
}

function menuAudio() {
  const home = 'Audio/NightWindow.m4a'
  const players = new Map()
  function player(file) {
    if (!players.has(file)) players.set(file, new Audio(file))
    return players.get(file)
  }
  let requested
  let current
  let music
  let level = 0
  let fade
  function ramp(to, ms, done, finish = ms) {
    clearInterval(fade)
    const start = performance.now()
    const from = music.volume
    fade = setInterval(() => {
      const elapsed = performance.now() - start
      const f = Math.min(1, elapsed / ms)
      music.volume = from + (to - from) * f
      if (elapsed < finish) return
      clearInterval(fade)
      fade = null
      done?.()
    }, 20)
  }
  function silence() {
    clearInterval(fade)
    if (music) {
      music.pause()
      music.volume = 0
      if (current !== home) {
        music.removeAttribute('src')
        music.load()
      }
    }
    fade = music = current = null
  }
  function apply() {
    if (current !== requested) {
      silence()
      current = requested
      if (!current) return
      music = current === home ? player(home) : new Audio(current)
      music.loop = true
    }
    if (!music) return
    if (music.paused) {
      music.volume = 0
      music.play().catch(() => {})
    }
    ramp(level, 750)
  }
  function choose(next, volume) {
    if (requested === next && volume === level && (!next || fade || !music?.paused)) return
    const switching = fade && current !== requested
    requested = next
    level = volume
    if (!music || current === requested || music.paused) apply()
    // The Mac player reaches zero at 180 ms and switches at 200 ms.
    // Only the final destination needs a decoder.
    else if (!switching) ramp(0, 180, apply, 200)
  }
  return function update(state, cue) {
    const { settings, theme, foreground, phase, shopMusic } = state
    if (!foreground || !settings.music || state.panel?.key === 'compatibility' || phase === 'playing' || phase === 'stopping') {
      requested = null
      level = 0
      silence()
    } else {
      const file = state.browsing ? shopMusic : theme && home
      const track = file && phase === 'home' ? file : null
      choose(track, track ? settings.music * .075 : 0)
    }
    if (!foreground || !settings.chimes || !theme ||
        !['move', 'select', 'back', 'home', 'capture'].includes(cue)) return
    const sound = player('Audio/' + cue + '.m4a')
    sound.volume = cue === 'move' ? .23 : .39
    sound.currentTime = 0
    sound.play().catch(() => {})
  }
}
