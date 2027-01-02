'use strict'
const { app, BrowserWindow, ipcMain, Menu, protocol, session } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const smoke = process.argv.includes('--smoke')
const previewCheck = process.env.TELEOS_PREVIEW_CHECK === '1' &&
  (smoke || process.argv.includes('--mark-unread'))
let exiting = false
const started = performance.now()
function previewStage(label) {
  if (previewCheck) console.log('Console check +' + ((performance.now() - started) / 1000).toFixed(1) + 's  ' + label)
}
// Report unattended errors instead of waiting for a native dialog. Keep
// interactive launches on the normal Electron path.
if (smoke || previewCheck) process.on('uncaughtException', fail)
previewStage('Preview startup')
const isolation = require('./host/isolation.cjs')
const portable = require('./host/portable.cjs')
const { createServices } = require('./host/services.cjs')
const { host } = require('../tools/targets.cjs')
const { electron } = require('../targets.json')

app.enableSandbox()
const target = host()
const distribution = portable.verifyPreview(app.getAppPath(), target, process.execPath, process.argv)
const preview = distribution?.root
const badge = preview && require('./console/mark-command.cjs').previewRequest(app.getAppPath(), process.argv)
const play = process.argv.includes('--play')
const consoleMode = !badge && (!!preview || process.argv.includes('--console'))
// Offscreen console checks read CPU bitmaps, including every Gallery
// capture. Use Electron's software output device for this path. Interactive
// windows and the independent shader, video and game probes keep the normal
// graphics stack. Unexpected graphics exits are observed on every path.
if (badge || (smoke && consoleMode && process.platform !== 'darwin')) app.disableHardwareAcceleration()
const storage = smoke && process.argv.includes('--storage')
const scope = !preview && (consoleMode || storage || play)
  ? require('./runtime/cartridge.cjs').profileScope(app.getAppPath(), target.id) : undefined
if (scope) {
  assert.ok(consoleMode && !storage && !play && !process.argv.some(value =>
    /^--(?:snapshot|channels|channel-reader|power|controllers|virtual-controllers|bluetooth|usb-profile|switch-input)(?:=|$)/.test(value)),
  'Profile previews use the checkout console without native helpers')
}
if (consoleMode && !smoke && target.platform === 'linux' &&
    (process.argv.includes('--screen-reader') || require('./host/linux-desktop.cjs').screenReaderEnabled())) {
  app.commandLine.appendSwitch('force-renderer-accessibility')
}
if (preview && smoke && process.env.TELEOS_PREVIEW_CHECK !== '1') {
  throw new Error('Use the preview checker to run in a disposable home')
}
app.setName(preview ? 'TeleOS Universal Preview' :
  play || consoleMode ? 'TeleOS Universal Developer' : 'TeleOS Universal Diagnostic')
app.setAppUserModelId(preview ? 'org.teleos.universal.preview' : 'org.teleos.universal.diagnostic')
// Refusal needs neither a Chromium profile nor the player's library. In
// particular, do not create a Windows temp directory just to race the
// browser for its removal during process exit.
const refuseBadge = badge && (!badge.id || process.env.TELEOS_PREVIEW_CHECK === '1')
if (refuseBadge) {
  const { previewMark } = require('./console/mark-command.cjs')
  previewMark(app.getAppPath(), target.id, preview, null, badge).then(code => app.exit(code)).catch(fail)
  return
}
previewStage('Preview profile')

// Only the checkout launcher can supply a home. A relocated preview creates its own.
// macOS can ignore TMPDIR in app.getPath('temp'). Set every path explicitly.
const home = preview ? portable.scratch(require('node:os').tmpdir()) : process.env.TELEOS_PROBE_HOME
if (preview && smoke) process.env.TELEOS_PROBE_HOME = home
if (!home || fs.realpathSync(home) !== home || !/^universal-[a-zA-Z0-9]{6}$/.test(path.basename(home))) {
  throw new Error('Start this diagnostic with the supplied development launcher')
}
app.setPath('temp', home)
assert.equal(app.getPath('temp'), home)
const login = require('./host/github-cli.cjs').developerLogin(process.env,
  consoleMode && !smoke && !preview && process.argv.some(arg => arg.startsWith('--channels=')), home)
const folder = fs.mkdtempSync(path.join(home, 'profile-'))
const appData = preview && !smoke ? app.getPath('appData') : null
// The source launcher has already redirected Chromium's home. Only the
// preview can resolve the user's real data directory from this process.
const progress = require('./saves/location.cjs').consoleParent({
  env: process.env, checkout: path.resolve(app.getAppPath(), '../../..'), preview, scratch: home,
  home: preview && !smoke ? app.getPath('home') : undefined, appData, disposable: smoke || !consoleMode
})
function scratch(label) {
  const dir = path.join(folder, label)
  fs.mkdirSync(dir)
  return dir
}
for (const key of ['appData', 'userData', 'sessionData', 'crashDumps']) app.setPath(key, scratch(key))
let store
if (storage || consoleMode) {
  const { storageBase, previewBase, openStorage } = require('./console/storage.cjs')
  const base = preview ? (smoke ? home : previewBase(appData, preview)) :
    storageBase(app.getAppPath(), home, smoke, scope)
  store = openStorage(base)
  const sessions = store.sessionRoot()
  app.setPath('sessionData', sessions)
  assert.equal(app.getPath('sessionData'), sessions)
}
app.setAppLogsPath(scratch('logs'))
// Decline identity requests across all partitions. In particular,
// Electron can select a client certificate by default.
for (const name of ['select-client-certificate', 'login']) {
  app.on(name, (event, _contents, _target, _info, callback) => {
    event.preventDefault()
    callback()
  })
}
app.commandLine.appendSwitch('disable-background-networking')
if (smoke) {
  require('./checks/progress.cjs').watchGraphics(app)
  app.commandLine.appendSwitch('mute-audio')
  app.commandLine.appendSwitch('host-resolver-rules', 'MAP * ~NOTFOUND')
}
if (process.platform === 'darwin') app.commandLine.appendSwitch('use-mock-keychain')
const schemes = [
  { scheme: isolation.scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
]
if (play || storage || consoleMode) schemes.push({
  scheme: 'teleos', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true }
})
protocol.registerSchemesAsPrivileged(schemes)

let win
let replies = 0
const services = createServices(target, process.versions)
ipcMain.handle('probe:status', (event, ...args) => {
  isolation.authorize(win?.webContents, event, args)
  replies++
  return services.describeProbe()
})

function fail(error) {
  if (exiting) return
  exiting = true
  if (previewCheck) console.error('Packaged console check failed.')
  else if (smoke) console.error('Desktop check failed:', error.message)
  else console.error(consoleMode ? 'Console failed:' : play ? 'Game failed:' : 'Probe failed:', error.message)
  if (smoke) {
    // Keep the caller when a shared guard fails, without printing paths
    // outside this build, argument values or a renderer-provided stack.
    const frames = []
    const prefix = __dirname + path.sep
    for (const line of (typeof error?.stack === 'string' ? error.stack.split('\n').slice(1) : [])) {
      const start = line.lastIndexOf(prefix)
      if (start < 0) continue
      const frame = line.slice(start + prefix.length).replaceAll(path.sep, '/').replace(/\)$/, '')
      if (/^(?:[a-z0-9-]+\/)*[a-z0-9-]+\.cjs:\d+:\d+$/.test(frame)) frames.push('src/' + frame)
      if (frames.length === 6) break
    }
    if (frames.length) console.error('Check location:', frames.join(' ← '))
  }
  app.exit(1)
}

assert.equal(process.versions.electron, electron)
if (badge) {
  // Finish before ready, including a bounded wait for an open console.
  // On Linux Chromium can otherwise recreate userData after cleanup.
  const { previewMark } = require('./console/mark-command.cjs')
  if (process.platform === 'darwin') app.whenReady().then(() => app.dock.hide())
  previewMark(app.getAppPath(), target.id, preview, appData, badge).then(code => {
    // Early exit can skip the quit event.
    try {
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
    } catch {
      console.error('Could not remove the temporary command profile.')
    }
    app.exit(code)
  }).catch(fail)
} else app.whenReady().then(async () => {
  previewStage('Preview window')
  if (smoke && app.runningUnderARM64Translation) throw new Error('Translated binary, native test unavailable')
  if (smoke && process.platform === 'darwin') app.dock.hide()
  Menu.setApplicationMenu(null)
  if (consoleMode) return require('./console/desktop.cjs').runConsole(target, store, smoke, fail, login, scope, distribution, progress)
  if (storage) {
    const phase = process.argv.includes('--reopen') ? 'reopen' : process.argv.includes('--read') ? 'read' : 'write'
    return require('./checks/storage.cjs').checkStorage(target, store, phase, progress)
  }
  if (play) return require('./runtime/desktop.cjs').play(target, smoke, fail)
  const temporary = session.fromPartition('teleos-universal-probe', { cache: false })
  isolation.installProtocol(temporary)
  win = new BrowserWindow({
    width: 920, height: 590, minWidth: 480, minHeight: 450,
    show: false, backgroundColor: '#101924',
    webPreferences: isolation.preferences(temporary, path.join(__dirname, 'preload.cjs'))
  })
  const contents = win.webContents
  isolation.limitNavigation(contents)
  contents.on('render-process-gone', (_event, details) => fail(new Error(details.reason)))
  await win.loadURL(isolation.entry)
  if (!smoke) {
    win.show()
    return
  }
  const { verify } = require('./host/smoke.cjs')
  const result = await verify(contents, services.describeProbe(), () => replies)
  if (process.argv.includes('--snapshot')) {
    const image = await contents.capturePage()
    fs.writeFileSync(path.join(home, 'probe.png'), image.toPNG(), { flag: 'wx' })
  }
  console.log('TELEOS_SMOKE ' + JSON.stringify(result))
  win.close()
}).catch(fail)

app.on('window-all-closed', () => app.quit())
app.on('quit', () => {
  store?.close()
  // Chromium can flush session files after this event. The preview checker
  // owns its disposable parent until the entire process has exited.
  if (preview && smoke) return
  try { fs.rmSync(preview ? home : folder, { recursive: true, force: true }) } catch { /* temporary session */ }
})
