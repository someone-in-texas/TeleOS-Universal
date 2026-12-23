'use strict'

// All sources are in the Home session's fixed, reviewed resource map.
function menuAudio() {
  const players = new Map()
  function player(file) {
    if (!players.has(file)) players.set(file, new Audio(file))
    return players.get(file)
  }
  let requested
  let music
  let level = 0
  let fade
  function ramp(to, ms, done) {
    clearInterval(fade)
    const start = performance.now()
    const from = music.volume
    fade = setInterval(() => {
      const f = Math.min(1, (performance.now() - start) / ms)
      music.volume = from + (to - from) * f
      if (f < 1) return
      clearInterval(fade)
      fade = null
      done?.()
    }, 20)
  }
  function silence() {
    clearInterval(fade)
    music?.pause()
    if (music) music.volume = 0
    fade = music = null
  }
  function apply() {
    if (music !== requested) {
      silence()
      music = requested
      if (!music) return
      music.volume = 0
      music.loop = true
    }
    if (!music) return
    if (music.paused) music.play().catch(() => {})
    ramp(level, 750)
  }
  function choose(next, volume) {
    if (requested === next && volume === level && (!next || fade || !music?.paused)) return
    const switching = fade && music !== requested
    requested = next
    level = volume
    if (!music || music === requested || music.paused) apply()
    else if (!switching) ramp(0, 180, apply)
  }
  return function update(state, cue) {
    const { settings, theme, foreground, phase, shopMusic } = state
    if (!foreground || !settings.music || phase === 'playing' || phase === 'stopping') {
      requested = null
      level = 0
      silence()
    } else {
      const file = state.browsing ? shopMusic : theme && 'Audio/NightWindow.m4a'
      const track = file && phase === 'home' ? player(file) : null
      choose(track, track ? settings.music * .075 : 0)
    }
    if (!foreground || !settings.chimes || !theme ||
        !['move', 'select', 'back', 'home', 'launch', 'capture'].includes(cue)) return
    const sound = player('Audio/' + cue + '.m4a')
    sound.volume = cue === 'move' ? .23 : .39
    sound.currentTime = 0
    sound.play().catch(() => {})
  }
}
