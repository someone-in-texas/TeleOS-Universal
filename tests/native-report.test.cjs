'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { report } = require('../tools/native-report.cjs')
const { summary } = require('../tools/native-check.cjs')
const { electron, targets } = require('../targets.json')
const { expectedTour } = require('../src/checks/comet-tour.cjs')

function sample(target = 'linux-x64', official = false) {
  const id = official ? 'teleos.comet-run' : 'example.bench'
  const host = { target, official, execution: 'native', release: '6.12.9', revision: '4'.repeat(40),
    date: new Date('2026-12-01T23:00:00Z'), device: 'Private name' }
  const probe = { target, engine: '156.0.0.1', runtime: electron, replies: 2, persistent: false,
    nodeAbsent: true, popupDenied: true, geolocation: 'denied', webgl2: 'Pixel passed' }
  const offscreen = { samples: 30, medianMs: 16.7, p95Ms: 17, maxMs: 37.2,
    over34ms: 1, resized: true, emulated2x: true }
  const rendering = { backend: 'Vulkan', webgl2Shader: 'pixels verified', audioGesture: true,
    offscreen, video: { mp4: 'pixels verified', seeks: 3, resume: true } }
  const game = { target, id, offline: true, version: 1, frozen: true, isolated: true, reload: true, log: true,
    persistent: false, documentStart: true, lifecycle: true, syntheticPads: true, simulatedNetwork: true,
    syntheticRumble: true, startupError: true, polls: [false, false, true, 0.65, false, false, 2, false, true],
    idIsolation: true, mode: true, closeOrder: true, closeFallback: { milliseconds: 1501, closeWrite: false },
    cooperative: true, mediaClock: true, mediaInterruption: true, fileGuard: true, fileInputs: true, fileExports: true,
    sourceLog: true, readerLayout: true, readerCancellations: 2, editing: true,
    bridge: [...require('../src/checks/api.cjs').expectedBridge],
    scheduling: [...require('../src/checks/scheduling.cjs').expectedSchedules],
    rendering, location: 'teleos://example.bench/private' }
  const home = { target, id, temporaryRoot: true, isolated: true, home: true, layout: true, navigation: true,
    homeHeader: true, homeMotion: true, menuFocus: true, volumeControls: true, shortcutEditing: true,
    guide: true, updateReminders: true, updateCheck: true, updateStop: true, incompatibleUpdate: true,
    profiles: true, personalAxis: -0.75, interruptedLaunch: true, audioFocus: true, desktopMenus: true,
    keyboardNavigation: true, unreadOnResume: true,
    coverMenu: true, reader: true, toolbar: true, confirm: true, stats: true, photos: true, rankedStats: true, sortOrders: 8,
    shutdown: true, manualControllers: 0, displayRecovery: 'repositioned', tvScaling: true, syntheticPower: true,
    localReview: true, localResume: true, localSearch: true, localRemoval: true, personalGames: true,
    localShop: true, shopReopen: true, shopRemoval: true, independentCopy: true, localMapping: true,
    publicShop: true, publicRemoval: true, freshTrust: true, publicRefresh: true, publicPreview: true, sourceReview: true,
    identityPreview: true, developerLinks: 3, orbit: false, catalog: official, catalogRefresh: official,
    shopPreviews: official, shopTracks: Number(official),
    resume: true, accessibilityTree: true, longShelf: true, virtualControllers: false, nativePower: 'off', name: 'Private user' }
  const phases = ['write', 'read', 'reopen'].map(phase => ({
    target, id, phase, temporaryRoot: true, indexedDB: true, domStorage: true
  }))
  if (official) {
    Object.assign(home, { galleryTrust: true, featuredPreviews: 4, listingPreview: true, listingLogPages: 2 })
    game.mp3Decoded = true
    game.comet = { players: 4, pointer: true, resize: true, canvas: true, resourcesIntact: true,
      campaign: true, replay: true, courses: 14, stars: 42, upgrades: 12, ghosts: 14, ...expectedTour,
      pacing: { normal: { ...offscreen, samples: 120 }, reduced: { ...offscreen, samples: 120 },
        pressure: { moving: [1280, 720], paused: [1280, 720], output: [3840, 2160] } } }
    phases[0].pilots = { slots: 5 }
    phases[1].pilots = { slots: 6, protectedSlots: true }
    phases[2].pilots = { slots: 6, protectedSlots: true, quotaWarning: true }
  }
  return [host, { probe, game, phases, home }]
}

test('native observation format covers all development targets and never creates a parity pass', () => {
  for (const { id, arch, platform } of targets) {
    for (const official of [false, true]) {
      const data = report(...sample(id, official))
      assert.equal(data.target, id)
      assert.equal(data.arch, arch)
      assert.equal(data.os, { win32: 'Windows', darwin: 'macOS', linux: 'Linux' }[platform] + ' 6.12.9')
      assert.equal(data.date, '2026-12-01')
      assert.equal(data.execution, 'native')
      assert.equal(data.observations.length, official ? 68 : 64)
      assert.match(data.observations.find(item => item.id === 'LOG-01').observed, /kept the log open/)
      assert.equal(new Set(data.observations.map(item => item.id)).size, data.observations.length)
      assert.ok(data.observations.every(item => item.status === 'partial' && item.method.includes('--native ' + id)))
      assert.doesNotMatch(JSON.stringify(data), /private|teleos:\/\/|"device"|"location"/i)
    }
  }
})

for (const mode of ['virtualized', 'emulated']) {
  test(mode + ' desktop collects only guest observations for both selections', () => {
    const { collect, plan } = require('../tools/native-check.cjs')
    for (const { id } of targets) {
      for (const official of [false, true]) {
        const [host, inputs] = sample(id, official)
        const request = plan(['--' + mode, id, ...(official ? [] : ['--bundle', 'bench'])])
        const data = collect(request, step => inputs[step.key], () => host.revision, host.release)
        assert.equal(data.execution, mode)
        assert.equal(data.observations.length, official ? 68 : 64)
        assert.ok(data.observations.every(item => item.status === mode &&
          item.method.includes('--' + mode + ' ' + id)))
        assert.doesNotMatch(JSON.stringify(data), /private|--native|partial|teleos:\/\//i)
        for (const execution of [undefined, 'unknown', 'translated', 'partial']) {
          assert.throws(() => report({ ...host, execution }, inputs), /execution mode/)
        }
      }
    }
  })
}

test('keep each unavailable rendering check blocked in native and guest reports', () => {
  for (const execution of ['native', 'virtualized', 'emulated']) for (const missing of ['probe', 'shader', 'video']) {
    const [host, data] = sample()
    const status = execution === 'native' ? 'partial' : execution
    if (missing === 'probe') data.probe.webgl2 = 'Unavailable'
    if (missing === 'shader') Object.assign(data.game.rendering, { backend: 'unavailable', webgl2Shader: 'unavailable' })
    if (missing === 'video') data.game.rendering.video = { mp4: 'unavailable' }
    const result = report({ ...host, execution }, data)
    for (const item of result.observations) assert.equal(item.status, item.id === 'WEB-09' ? 'blocked' : status)
    assert.equal(summary(result), '64 observations (63 ' + status + ', 1 blocked)')
  }
})

test('a graphics process exit blocks rendering even when all pixel checks completed', () => {
  for (const execution of ['native', 'virtualized', 'emulated']) for (const step of ['probe', 'game', 'phases', 'home']) {
    const [host, data] = sample()
    const input = step === 'phases' ? data.phases[2] : data[step]
    input.graphicsInterrupted = true
    const result = report({ ...host, execution }, data)
    const status = execution === 'native' ? 'partial' : execution
    for (const item of result.observations) {
      assert.match(item.method, /Graphics process exited unexpectedly/)
      assert.equal(item.status, item.id === 'WEB-09' ? 'blocked' : status)
      if (item.id === 'WEB-09') assert.match(item.observed, /Repeat after investigating/)
    }
    delete input.graphicsInterrupted
    assert.ok(report({ ...host, execution }, data).observations.every(item =>
      item.status === status && !item.method.includes('Graphics process')))
  }
})

test('unavailable shaders and video remain visible, including a missing final write', () => {
  const [host, data] = sample()
  data.probe.webgl2 = 'Unavailable'
  Object.assign(data.game.rendering, { backend: 'unavailable', webgl2Shader: 'unavailable', video: { mp4: 'unavailable' } })
  const result = report(host, data)
  const observation = id => result.observations.find(item => item.id === id).observed
  assert.match(observation('WEB-09'), /Probe WebGL 2 unavailable.*shader unavailable.*MP4 unavailable/)
  assert.match(observation('WEB-05'), /absent/)
  assert.match(observation('WEB-03'), /one of five Web Audio contexts restarted/)
})

test('refuse untrusted details, inconsistent targets, missing phases, timing and replay errors', () => {
  for (const change of [
    host => { host.release = '6.0.1-Private' },
    host => { host.target = 'linux-arm64' },
    host => { host.revision = '0'.repeat(40) },
    (_, data) => { data.probe.engine = '156.0.0.1\nPrivate' },
    (_, data) => { data.probe.runtime = '45.0.0' },
    (_, data) => { data.game.rendering.backend = 'Private' },
    (_, data) => { data.game.rendering.offscreen.p95Ms = Infinity },
    (_, data) => { data.game.rendering.offscreen.maxMs = '25' },
    (_, data) => { data.game.rendering.video.seeks = 2 },
    (_, data) => { data.game.comet.pacing.normal.over34ms = -1 },
    (_, data) => { data.game.comet.pacing.pressure.moving[1] = 'Private' },
    (_, data) => { data.game.comet.tourDigest = '0'.repeat(64) },
    (_, data) => { data.game.closeFallback.milliseconds = 3 },
    (_, data) => { delete data.game.bridge },
    (_, data) => { data.game.bridge.reverse() },
    (_, data) => { data.game.bridge[1] = data.game.bridge[0] },
    (_, data) => { data.game.bridge[1] = '0'.repeat(64) },
    (_, data) => { data.game.bridge.push('extra') },
    (_, data) => { delete data.game.fileGuard },
    (_, data) => { data.game.fileExports = false },
    (_, data) => { data.game.fileInputs = 'true' },
    (_, data) => { delete data.game.sourceLog },
    (_, data) => { delete data.game.readerLayout },
    (_, data) => { data.game.readerCancellations = 1 },
    (_, data) => { delete data.game.readerCancellations },
    (_, data) => { data.game.editing = false },
    (_, data) => { delete data.game.scheduling },
    (_, data) => { data.game.scheduling.reverse() },
    (_, data) => { data.game.scheduling[1] = data.game.scheduling[0] },
    (_, data) => { data.game.scheduling.push('other') },
    (_, data) => { data.game.cooperative = false },
    (_, data) => { data.game.mediaClock = false },
    (_, data) => { delete data.game.mediaInterruption },
    (_, data) => { data.game.mediaInterruption = 'yes' },
    (_, data) => { data.phases.pop() },
    (_, data) => { data.phases.reverse() },
    (_, data) => { data.phases[1].id = 'example.bench' },
    (_, data) => { data.phases[2].pilots.quotaWarning = false },
    (_, data) => { data.home.resume = false },
    (_, data) => { delete data.home.accessibilityTree },
    (_, data) => { data.home.nativePower = 'available' }
  ]) {
    const args = sample('linux-x64', true)
    change(...args)
    assert.throws(() => report(...args))
  }
})

test('a desktop report requires the console observations it describes', () => {
  for (const field of ['layout', 'navigation', 'longShelf', 'coverMenu', 'reader', 'toolbar', 'confirm', 'stats',
    'homeHeader', 'homeMotion', 'menuFocus', 'volumeControls', 'guide', 'shortcutEditing', 'updateReminders',
    'photos', 'rankedStats', 'sortOrders', 'shutdown', 'manualControllers', 'displayRecovery', 'tvScaling',
    'syntheticPower', 'localReview', 'localResume', 'localSearch', 'localRemoval', 'personalGames',
    'profiles', 'personalAxis', 'interruptedLaunch', 'audioFocus', 'desktopMenus', 'keyboardNavigation',
    'unreadOnResume', 'updateCheck', 'updateStop', 'incompatibleUpdate',
    'localShop', 'shopReopen', 'shopRemoval', 'independentCopy', 'localMapping']) {
    const [host, data] = sample()
    delete data.home[field]
    assert.throws(() => report(host, data), /Incomplete/, field)
  }
  for (const fields of [{ photos: 'yes' }, { sortOrders: 7 }, { manualControllers: 1 }, { displayRecovery: 'private' }]) {
    const [host, data] = sample()
    Object.assign(data.home, fields)
    assert.throws(() => report(host, data), /Incomplete/)
  }
})

test('desktop checks require the recorded polls, profile mapping and launch outcomes', () => {
  for (const official of [false, true]) {
    const [host, data] = sample('macos-arm64', official)
    const results = new Map(report(host, data).observations.map(row => [row.id, row.observed]))
    for (const [id, text] of [
      ['MENU-03', 'Reload Developer Log'], ['MENU-04', 'Space'], ['MENU-08', 'muted'],
      ['HOST-04', 'until Resume'], ['PAD-01', 'duplicate'], ['PAD-03', '-0.75'],
      ['PAD-15', '0.65'], ['PAD-16', 'held button'], ['CART-07', 'Both Back and Home'],
      ['CART-08', 'score 19'], ['UPD-02', 'Stop canceled'], ['UPD-09', 'TeleOS 2.2']
    ]) assert.ok(results.get(id)?.includes(text), id)
    const polls = data.game.polls
    for (const change of [
      { startupError: 'yes' }, { syntheticRumble: false }, { polls: undefined },
      { polls: polls.slice(1) }, { polls: [...polls, true] },
      ...polls.map((value, i) => ({ polls: polls.with(i, typeof value === 'boolean' ? !value : 0) }))
    ]) {
      assert.throws(() => report(host, { ...data, game: { ...data.game, ...change } }), /Incomplete/)
    }
    for (const change of [{ personalAxis: 0.75 }, { personalAxis: '-0.75' }, { interruptedLaunch: 'yes' }]) {
      assert.throws(() => report(host, { ...data, home: { ...data.home, ...change } }), /Incomplete/)
    }
  }
})

test('reports describe only the sampled Home and Settings interactions on both selections', () => {
  for (const official of [false, true]) {
    const [host, data] = sample('windows-arm64', official)
    const results = new Map(report(host, data).observations.map(row => [row.id, row.observed]))
    for (const [id, text] of [
      ['HOME-03', 'one-update badge'], ['HOME-04', '54 twinkling stars'], ['HOME-08', 'Cancel'],
      ['MENU-01', 'speaker'], ['MENU-02', '20 historical rows'], ['MENU-05', 'comma'],
      ['MENU-06', 'duplicate'], ['MENU-07', 'boolean']
    ]) assert.ok(results.get(id)?.includes(text), id)
    for (const field of ['homeHeader', 'homeMotion', 'menuFocus', 'volumeControls', 'guide', 'shortcutEditing', 'updateReminders']) {
      const home = { ...data.home, [field]: 'yes' }
      assert.throws(() => report(host, { ...data, home }), /Incomplete/, field)
    }
  }
})

test('desktop observations distinguish the empty selector from the included Gallery', () => {
  for (const official of [false, true]) {
    const [host, data] = sample('linux-arm64', official)
    const rows = report(host, data).observations.filter(row => row.id.startsWith('SHOP-'))
    assert.equal(rows.length, official ? 11 : 9)
    const text = id => rows.find(row => row.id === id)?.observed
    assert.match(text('SHOP-05'), official ? /five cards/ : /empty selector/)
    assert.equal(!!text('SHOP-07'), official)
    assert.equal(!!text('SHOP-08'), official)
    if (official) assert.match(text('SHOP-08'), /released the audio source/)
    assert.match(text('SHOP-16'), official ? /four featured/ : /single listing/)
    for (const key of ['publicShop', 'publicRemoval', 'freshTrust', 'publicRefresh', 'publicPreview', 'sourceReview',
      'identityPreview', 'developerLinks', 'orbit', 'catalog', 'catalogRefresh', 'shopPreviews', 'shopTracks',
      'galleryTrust', 'featuredPreviews', 'listingPreview', 'listingLogPages']) {
      const home = { ...data.home }
      if (Object.hasOwn(home, key)) delete home[key]
      else home[key] = true
      assert.throws(() => report(host, { ...data, home }), /Incomplete/, key)
    }
    for (const fields of [{ developerLinks: 2 }, { catalog: !official }, { orbit: true },
      { featuredPreviews: 3 }, { listingLogPages: 1 }, { shopTracks: 2 }]) {
      assert.throws(() => report(host, { ...data, home: { ...data.home, ...fields } }), /Incomplete/)
    }
  }
})

test('desktop observations distinguish a simulated move from compositor placement', () => {
  const [host, data] = sample('linux-arm64')
  const selected = () => report(host, data).observations.find(item => item.id === 'HOST-03')
  assert.match(selected().observed, /moved into the simulated work area/)
  data.home.displayRecovery = 'compositor'
  assert.match(selected().observed, /stayed with the compositor/)
  assert.doesNotMatch(selected().observed, /moved into/)
})

test('candidate signals preserve renderer, unavailable media and incomplete storage results', () => {
  const { signals } = require('../tools/readiness-signals.cjs')
  for (const official of [false, true]) {
    const [host, input] = sample('windows-arm64', official)
    const { home, phases, game } = input
    Object.assign(home, { runtime: { arch: 'arm64', electron }, saveData: true, compatibility: true, signalBench: !official,
      softwareOutput: true, suspendedRevision: true, homeFocus: true, shopFocus: true, coreAccess: true,
      displaySequence: true })
    for (const phase of phases) {
      phase.benchCheckpoint = !official
      phase.relocated = !official
      phase.coldPreferences = true
      if (official) Object.assign(phase.pilots, { managed: true, sharedBoundary: true, referenceFlight: true })
    }
    report(host, input)
    const ok = signals(host, input)
    assert.throws(() => signals(host, { ...input, home: { ...home, softwareOutput: false } }))
    assert.throws(() => signals(host, { ...input, home: { ...home, suspendedRevision: false } }))
    assert.throws(() => signals(host, { ...input, home: { ...home, displaySequence: false } }))
    for (const name of ['homeFocus', 'shopFocus', 'coreAccess']) {
      assert.equal(ok[name], true)
      assert.throws(() => signals(host, { ...input, home: { ...home, [name]: false } }))
    }
    assert.equal(ok.gpuExit, false)
    assert.equal(ok.setup, true)
    assert.equal(ok.signal, !official)
    assert.equal(ok.compatibility, true)
    home.compatibility = false
    assert.throws(() => signals(host, input))
    home.compatibility = true
    assert.equal(ok.managed, official)
    phases[2].coldPreferences = false
    assert.throws(() => signals(host, input))
    phases[2].coldPreferences = true
    phases[1].relocated = official
    assert.throws(() => signals(host, input))
    phases[1].relocated = !official
    if (official) {
      phases[1].pilots.referenceFlight = false
      assert.throws(() => signals(host, input))
      phases[1].pilots.referenceFlight = true
    }
    phases[1].graphicsInterrupted = true
    game.rendering.webgl2Shader = game.rendering.video.mp4 = 'unavailable'
    const blocked = signals(host, input)
    assert.equal(blocked.gpuExit, true)
    assert.equal(blocked.webgl, false)
    assert.equal(blocked.media, false)
    home.runtime.arch = 'x64'
    assert.throws(() => signals(host, input))
    home.runtime.arch = 'arm64'
    if (official) phases[1].pilots.managed = false
    else phases[1].benchCheckpoint = false
    assert.throws(() => signals(host, input))
  }
})
