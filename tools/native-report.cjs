'use strict'
const { select } = require('./targets.cjs')
const { electron } = require('../targets.json')
const { expectedTour } = require('../src/checks/comet-tour.cjs')
const { revision: baseline } = require('../reference/mac/home.json')

function check(value, reason = 'Incomplete or inconsistent desktop check') {
  if (!value) throw new Error(reason)
}

const version = /^\d{1,6}(?:\.\d{1,6}){1,3}$/
const sha = /^[0-9a-f]{40}$/

function identity(targetID, revision, release, date, execution) {
  check(['native', 'virtualized', 'emulated'].includes(execution), 'Specify the desktop execution mode')
  const { id, arch, platform } = select(targetID)
  check(typeof revision === 'string' && sha.test(revision) && !/^0+$/.test(revision), 'Missing tested revision')
  check(sha.test(baseline))
  check(typeof release === 'string' && version.test(release), 'Expected a numeric OS version')
  const family = { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[platform]
  return { format: 1, baseline, target: id, revision, os: family + ' ' + release, arch,
    execution, date: date.toISOString().slice(0, 10) }
}

function intervals(data, count) {
  check(data?.samples === count && [data.medianMs, data.p95Ms, data.maxMs].every(value =>
    Number.isFinite(value) && value >= 0 && value < 60000 && value === Math.round(value * 100) / 100))
  check(data.maxMs > 0 && data.medianMs <= data.p95Ms && data.p95Ms <= data.maxMs)
  check(Number.isInteger(data.over34ms) && data.over34ms >= 0 && data.over34ms <= count)
  return 'median ' + data.medianMs + ' ms, p95 ' + data.p95Ms + ' ms, maximum ' + data.maxMs +
    ' ms, ' + data.over34ms + ' of ' + count + ' intervals over 34 ms'
}

function rendering(probe, data) {
  check(['Pixel passed', 'Unavailable'].includes(probe.webgl2))
  check(['pixels verified', 'unavailable'].includes(data?.webgl2Shader) &&
    ['Metal', 'OpenGL', 'Vulkan', 'D3D11', 'D3D12', 'software', 'unknown', 'unavailable'].includes(data.backend))
  check((data.webgl2Shader === 'unavailable') === (data.backend === 'unavailable'))
  check(data.offscreen?.resized === true && data.offscreen.emulated2x === true && data.audioGesture === true)
  const video = data.video
  check(video?.mp4 === 'unavailable' ||
    (video?.mp4 === 'pixels verified' && video.seeks === 3 && video.resume === true))
  return 'Probe WebGL 2 ' + probe.webgl2.toLowerCase() + '. Game shader ' + data.webgl2Shader +
    '. Reported backend ' + data.backend + '. MP4 ' +
    (video.mp4 === 'unavailable' ? 'unavailable' : 'pixels verified after three seeks') +
    '. The audio gesture, resize and emulated 2x checks ran. Offscreen ' + intervals(data.offscreen, 30) +
    '. Visible pacing, hardware acceleration and audible output require separate checks.'
}

function race(game, phases) {
  const comet = game.comet
  check(game.mp3Decoded === true && comet?.players === 4 && comet.pointer === true &&
    comet.resize === true && comet.canvas === true && comet.resourcesIntact === true)
  check(comet.campaign === true && comet.replay === true && comet.courses === 14 && comet.stars === 42 &&
    comet.upgrades === 12 && comet.ghosts === 14 &&
    comet.samples === expectedTour.samples && comet.tourDigest === expectedTour.tourDigest)
  check(phases.every(({ pilots }, i) => pilots?.slots === (i ? 6 : 5) && (!i || pilots.protectedSlots === true)))
  check(phases[2].pilots.quotaWarning === true)
  const { normal, reduced, pressure } = comet.pacing
  check(pressure?.paused?.[0] === 3840 && pressure.paused[1] === 2160 && pressure.moving?.length === 2)
  const [w, h] = pressure.moving
  check(Number.isInteger(w) && Number.isInteger(h) && w >= 2304 && w < 3840 && h >= 1296 && h < 2160)
  return 'Comet Run 4.0.1 used a pointer and synthetic players. Normal motion ' + intervals(normal, 120) +
    '. Reduced motion ' + intervals(reduced, 120) + '. Under simulated frame pressure the ' +
    w + ' x ' + h + ' image returned to 3840 x 2160 on pause. Physical display and controllers remain open.'
}

// Never spread child records into the result. They can contain paths,
// arbitrary text, device labels, URLs and renderer-provided values.
function report({ target, revision, release, date, official, execution }, { probe, game, phases, home }) {
  const header = identity(target, revision, release, date, execution)
  const id = official ? 'teleos.comet-run' : 'example.bench'
  check(typeof official === 'boolean' && probe?.target === target && probe.runtime === electron &&
    typeof probe.engine === 'string' && version.test(probe.engine) && probe.replies === 2 &&
    probe.persistent === false && probe.nodeAbsent === true && probe.popupDenied === true && probe.geolocation === 'denied')
  check(game?.target === target && game.id === id && game.version === 1 && game.persistent === false &&
    game.frozen === true && game.isolated === true && game.documentStart === true && game.reload === true &&
    game.lifecycle === true && game.mode === true && game.closeOrder === true && game.log === true &&
    game.syntheticPads === true && game.idIsolation === true && game.simulatedNetwork === true && game.offline === true)
  check(game.cooperative === true && game.mediaClock === true &&
    require('../src/checks/scheduling.cjs').verifiedSchedules(game.scheduling))
  check(require('../src/checks/api.cjs').verifiedBridge(game.bridge) &&
    game.fileGuard === true && game.fileInputs === true && game.fileExports === true &&
    game.editing === true && game.sourceLog === true)
  const { milliseconds, closeWrite } = game.closeFallback
  check(Number.isInteger(milliseconds) && milliseconds >= 1450 && milliseconds <= 3000 && typeof closeWrite === 'boolean')
  check(Array.isArray(phases) && phases.length === 3 && phases.every((item, index) =>
    item.target === target && item.id === id && item.phase === ['write', 'read', 'reopen'][index] &&
    item.temporaryRoot === true && item.indexedDB === true && item.domStorage === true))
  check(home?.target === target && home.id === id && home.temporaryRoot === true && home.isolated === true &&
    home.home === true && home.layout === true && home.navigation === true && home.resume === true &&
    home.accessibilityTree === true &&
    home.longShelf === true && home.virtualControllers === false && home.nativePower === 'off')
  const status = execution === 'native' ? 'partial' : execution
  const method = 'node tools/native-check.cjs --' + execution + ' ' + target + (official ? ' --bundle official' : '') +
    '. Electron ' + electron + ', Chromium ' + probe.engine + ', hidden views and synthetic data.'
  const observations = []
  const add = (id, observed, state = status) => observations.push({ id, status: state, method, observed })
  add('HOME-01', 'The test navigated Home and a long shelf, checked layout and resumed a game. Compare visible layout and artwork with the reference host.')
  add('HOME-05', 'The Chromium accessibility tree identified new, suspended and updated games. Sampled panels kept a named focused action and excluded the shelf. Assistive software and the reference app were not used.')
  add('PAD-13', 'Synthetic sparse inputs, connection edges and frozen snapshots reached the game API. No physical device was used.')
  add('CART-06', 'The disposable probe denied popups and location requests and exposed no Node globals. The game used an isolated view and simulated network requests. No live endpoint was tested.')
  add('WEB-01', 'The first script observed the version 1 page API. Launch and reload saw the current display and gated seat state. Compare with the reference host.')
  add('WEB-02', 'A replaced controller panel still had one management button. It requested Controllers and left a calibration button intact. A malformed selector left the original controls alone. Check native input separately.')
  add('WEB-03', 'Managed timers and frames waited for resume. Lifecycle events ran in order once. The media clock paused. Compare actual system activation and audible playback separately.')
  add('WEB-04', 'The cooperative test received callbacks while suspended. In both modes two dedicated workers replied, a promise resolved and canceled timers and frames stayed silent. These checks used hidden Chromium views.')
  add('WEB-05', 'The close and pagehide sequence ran. A separate paused listener triggered one fallback after ' +
    milliseconds + ' ms. Its final test write was ' + (closeWrite ? 'observed' : 'absent') + ' on reopen. Power loss remains open.')
  add('WEB-06', 'Two bridge traces verified full-screen events, restricted controls, download links and restoration of disabled state. Hidden window checks used simulated display transitions.')
  add('WEB-07', 'Disposable file choices and cancellation reached a game input. Blob and local saves preserved the selected bytes. A refused replacement left the original file intact. Native sheets still need manual checks.')
  add('WEB-08', 'Different IDs were isolated. Three new processes shared a temporary test store. IndexedDB updates and a local storage close marker survived restarts. No existing library was involved.')
  const rendered = rendering(probe, game.rendering)
  const unavailable = probe.webgl2 === 'Unavailable' || game.rendering.webgl2Shader === 'unavailable' ||
    game.rendering.video.mp4 === 'unavailable'
  add('WEB-09', rendered, unavailable ? 'blocked' : status)
  add('LOG-01', 'The game resumed after testing its separate developer log, navigation and storage isolation. Compare the visible reader and controls separately.')
  add('LOG-02', 'The reader loaded source HTML and a mounted asset on first open and reload. A second matching bundle selected the compiled log. The game received 404 responses for reader-only files. Check visible link handling separately.')
  if (official) {
    add('BUILD-05', race(game, phases))
    add('BUILD-06', 'The accelerated pilot earned 42 stars on 14 courses, bought 12 upgrades and matched 9875 ghost samples. A sixth flight resumed beside damaged and earlier records. The quota warning appeared and existing stored strings survived. No installed host comparison ran.')
  }
  return { ...header, observations }
}

module.exports = { report }
