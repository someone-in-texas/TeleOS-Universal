'use strict'
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { verifyDependencies, host, select } = require('./targets.cjs')
const { guardRuntime, libraryProgress } = require('./runtime-guard.cjs')

const root = path.resolve(__dirname, '..')
const args = process.argv.slice(2)
const { appearance, build, takeProfile } = require('./build.cjs')
const selection = takeProfile(args)
const linked = args.includes('--linked')
if (linked) {
  if (!args.includes('--console')) throw new Error('Use --linked only with the checkout console')
  args.splice(args.indexOf('--linked'), 1)
}
if (selection && (!args.includes('--console') ||
    args.some(value => value.startsWith('--') && !['--console', '--smoke', '--theme', '--plain', '--screen-reader'].includes(value)))) {
  throw new Error('Use --profile only with the checkout console, optional --theme or --plain and no helpers')
}
const github = require('../src/host/github-cli.cjs').cliOptions(args)
const smoke = args.includes('--smoke')
const minimal = args.includes('--no-channels')
const snapshot = args.includes('--snapshot')
const play = args.includes('--play')
const storage = args.includes('--storage')
const consoleMode = args.includes('--console')
const parallel = args.includes('--parallel-console')
const split = args.includes('--split-console')
const screenReader = args.includes('--screen-reader')
const requestedTheme = appearance(args)
const theme = requestedTheme ?? !selection
const orbit = args.includes('--orbit')
const padFlag = smoke ? '--virtual-controllers' : '--controllers'
const switchInput = args.includes('--switch-input')
if (github && !args.includes('--channels')) throw new Error('GitHub CLI update checks require --channels BUILD_ID')
let powerBuild
if (consoleMode && args.includes('--power')) {
  const index = args.indexOf('--power')
  powerBuild = args[index + 1]
  require('../src/host/native-power.cjs').verifyPower(root, powerBuild)
  args.splice(index, 2)
}
let channelBuild
if (consoleMode && args.includes('--channels')) {
  const index = args.indexOf('--channels')
  channelBuild = args[index + 1]
  require('../src/host/channels.cjs').verifyChannels(root, channelBuild)
  args.splice(index, 2)
}
let controllerBuild
if (consoleMode && args.includes(padFlag)) {
  const index = args.indexOf(padFlag)
  controllerBuild = args[index + 1]
  require('./pads.cjs').verify(smoke ? 'virtual' : 'devices', controllerBuild)
  args.splice(index, 2)
}
let bluetoothBuild
if (controllerBuild && !smoke && args.includes('--bluetooth')) {
  const index = args.indexOf('--bluetooth')
  bluetoothBuild = args[index + 1]
  require('../src/host/bluetooth.cjs').verifyBluetooth(root, bluetoothBuild)
  args.splice(index, 2)
}
let usbProfile
if (controllerBuild && !smoke && args.includes('--usb-profile')) {
  const index = args.indexOf('--usb-profile')
  usbProfile = args[index + 1]
  if (!/^[a-f0-9]{64}$/.test(usbProfile)) throw new Error('Use the USB profile digest from controller:check')
  args.splice(index, 2)
}
const built = args.includes('--built') || play || storage || consoleMode
let bundle
if ((play || storage || consoleMode) && args.includes('--bundle')) {
  const index = args.indexOf('--bundle')
  bundle = args[index + 1]
  if (!bundle || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(bundle)) throw new Error('Invalid bundle label')
  args.splice(index, 2)
}
const targets = args.filter(s => !s.startsWith('--'))
const [requested] = targets
if (targets.length > 1 || new Set(args).size !== args.length ||
    args.some(a => a !== requested && !['--smoke', '--snapshot', '--built', '--play', '--storage', '--console',
      '--screen-reader', '--theme', '--plain', '--orbit', '--no-channels', '--switch-input', '--parallel-console', '--split-console'].includes(a)) ||
    (minimal && (!consoleMode || smoke || channelBuild)) ||
    (split && parallel) || ((parallel || split) && !(smoke && consoleMode && !snapshot && linked && theme && orbit && bundle === 'official' &&
      powerBuild && channelBuild && controllerBuild)) ||
    (switchInput && (!controllerBuild || smoke)) ||
    (screenReader && (!consoleMode || smoke || process.platform !== 'linux')) ||
    (snapshot && !smoke) || ((requestedTheme !== undefined || orbit) && !consoleMode) || (storage && (!smoke || snapshot)) ||
    [storage, play, consoleMode].filter(Boolean).length > 1) {
  throw new Error('Usage: node tools/run.cjs [--smoke] [--snapshot] [--built] [--play | --storage | --console' +
    (process.platform === 'linux' && !smoke ? ' [--screen-reader]' : '') + ' [--theme | --plain] [--orbit]' +
    (smoke ? '' : ' [--no-channels]') + ' [--channels BUILD_ID' +
    (smoke ? '' : ' [--github-cli EXECUTABLE CONFIG_DIRECTORY]') + '] [--power BUILD_ID] [' +
    padFlag + ' BUILD_ID' + (smoke ? '' : ' [--bluetooth BUILD_ID] [--usb-profile SHA256] [--switch-input]') +
    ']] [--bundle label] [target]. For --split-console or --parallel-console use --smoke --console --linked --bundle official' +
    ' --orbit with standard Home, all three helpers and no snapshot.')
}
verifyDependencies()
const target = requested ? select(requested) : host()
const machine = os.machine().toLowerCase()
const nativeArch = { amd64: 'x64', x86_64: 'x64', aarch64: 'arm64', arm64: 'arm64' }[machine]
if (target.id !== host().id || (smoke && nativeArch !== target.arch)) {
  throw new Error('Use native Node and a matching OS for this target. No emulated pass.')
}

const { local, temp, cache } = require('./scratch.cjs').scratch()
for (const key of Object.keys(process.env)) {
  if (/^(?:electron_override_dist_path|electron_install_(?:arch|platform)|(?:npm_config_)?electron_use_remote_checksums|npm_config_(?:arch|platform))$/i.test(key)) {
    throw new Error('Use the locked Electron runtime on the current native target without overrides')
  }
}
process.env.electron_config_cache = cache
process.env.TMPDIR = process.env.TEMP = process.env.TMP = temp
const appFolder = built ? build(target, bundle, requestedTheme, orbit, selection) : root
if (linked) require('./linked-build.cjs').linkedBuild(target, appFolder)
const expected = smoke && (selection || consoleMode) &&
  JSON.parse(fs.readFileSync(path.join(appFolder, 'catalog.json'), 'utf8'))
const electron = require('electron')
const profile = fs.mkdtempSync(path.join(temp, 'universal-'))
const options = [appFolder]
// Never restore an earlier window into a disposable macOS check.
if (smoke && process.platform === 'darwin') options.push('-ApplePersistenceEnabled', 'NO')
if (smoke) options.push('--smoke')
if (play) options.push('--play')
if (consoleMode) options.push('--console')
if (screenReader) options.push('--screen-reader')
if (channelBuild) options.push('--channels=' + channelBuild)
const { standardLaunch, standardChannels } = require('./standard-channels.cjs')
if (standardLaunch(target, { consoleMode, smoke, nativeArch, selection, channelBuild, minimal, bundle, orbit,
  boot: process.env.TELEOS_BOOT_SESSION === '1' })) {
  const option = standardChannels(root, target, profile)
  if (option) options.push(option)
}
if (powerBuild) options.push('--power=' + powerBuild)
if (controllerBuild) options.push(padFlag + '=' + controllerBuild)
if (bluetoothBuild) options.push('--bluetooth=' + bluetoothBuild)
if (usbProfile) options.push('--usb-profile=' + usbProfile)
if (switchInput) options.push('--switch-input')
if (snapshot) options.push('--snapshot')
if (storage) options.push('--storage')

function accepted(line, phase) {
  const tag = selection ? 'TELEOS_PROFILE ' : storage ? 'TELEOS_STORAGE ' :
    consoleMode ? 'TELEOS_CONSOLE ' : play ? 'TELEOS_GAME ' : 'TELEOS_SMOKE '
  if (!line.startsWith(tag)) return false
  let result
  try { result = JSON.parse(line.slice(tag.length)) } catch { return false }
  if (result?.target !== target.id) return false
  if (selection) return result.bundle === expected.bundle && result.games === expected.games.length &&
    result.profiles === expected.profiles.length && result.shops === expected.shops.length &&
    result.temporaryRoot && result.isolated && result.navigation && result.theme === theme &&
    (selection.name !== 'minimal' || result.firstGame)
  if (storage) return result.phase === phase && result.temporaryRoot && result.indexedDB && result.domStorage &&
    result.coldPreferences === true && result.relocated === (result.id === 'example.bench') &&
    (result.id !== 'teleos.comet-run' ||
      (result.pilots?.managed && result.pilots.referenceFlight === true && result.pilots.slots === (phase === 'write' ? 5 : 6) &&
      (phase === 'write' ? result.pilots.sharedBoundary : result.pilots.protectedSlots) &&
      (phase !== 'reopen' || result.pilots.quotaWarning)))
  if (consoleMode) return result.temporaryRoot && result.isolated && result.home && result.navigation &&
    result.interruptedLaunch && result.audioFocus && result.desktopMenus && result.keyboardNavigation &&
    result.personalAxis === -0.75 && result.unreadOnResume && result.incompatibleUpdate &&
    result.homeHeader && result.homeMotion && result.menuFocus && result.volumeControls && result.shortcutEditing &&
    result.resume && result.confirm && result.reader && result.stats && result.theme === theme && result.layout && result.photos &&
    result.syntheticPower && result.toolbar && result.profiles && result.simulatedPairing &&
    result.virtualControllers === !!controllerBuild &&
    (powerBuild ? ['available', 'hidden'].includes(result.nativePower) : result.nativePower === 'off') &&
    ['repositioned', 'compositor'].includes(result.displayRecovery) && result.tvScaling &&
    result.usbReports === !!controllerBuild && typeof result.switchProfiles === 'boolean' &&
    result.id === expected.games[0].id && result.switchProfiles === (result.switchReaders === 2) &&
    result.switchReaders === (controllerBuild
      ? expected.profiles.filter(profile => ['switch-pro', 'horipad'].includes(profile.driver)).length : 0) &&
    result.starterRounds === 3 && result.starterReconnect && result.localReview && result.localResume && result.localRemoval &&
    result.localSearch && result.personalGames && result.networkReview && result.longShelf && result.guide &&
    result.localShop && result.shopReopen && result.shopRemoval && result.independentCopy && result.localMapping &&
    result.developerLinks === 3 && result.compatibility === true &&
    result.updateCheck && result.updateStop && result.updateReminders && result.channelMarkers === !!channelBuild &&
    result.repositoryGame === !!channelBuild && result.repositoryController === !!channelBuild &&
    result.repositoryUpdate === !!channelBuild && result.externalUpdate === !!channelBuild &&
    result.ownedUpdates === !!channelBuild &&
    result.galleryMembership && result.publicShop && result.publicRemoval && result.freshTrust && result.publicRefresh && result.publicPreview &&
    result.sourceReview && result.publicInstall === !!channelBuild && result.publicUpdate === !!channelBuild &&
    result.identityPreview && result.linkedUpdate === !!channelBuild &&
    result.folderGame && result.folderMapping && result.folderPad === !!controllerBuild &&
    result.rankedStats && result.sortOrders === 8 &&
    result.shutdown && result.manualControllers === (controllerBuild ? 5 : 0) &&
    result.orbit === orbit && result.shopTracks === expected.shops.length + Number(orbit) &&
    (!result.catalog || result.shopPreviews) &&
    (!orbit || (result.localInstall && result.xmlOnly && result.gameSwitch && result.relayTurns === 6)) &&
    (!theme || result.music) && (result.id === 'example.bench' ||
      (result.id === 'teleos.comet-run' && result.liveFlight && result.galleryTrust && result.catalogRefresh &&
        result.featuredPreviews === 4 && result.listingPreview && result.listingLogPages === 2 &&
        result.pinnedGame === !!channelBuild &&
        result.pinnedController === !!channelBuild && !!result.pinnedUpdates === !!channelBuild &&
        !!result.shopOffers === !!channelBuild &&
        !!result.padInstalls === !!(channelBuild && controllerBuild)))
  if (result.persistent !== false) return false
  if (!play) return result.replies === 2
  const { rendering } = result
  if (!rendering?.offscreen?.resized || rendering.offscreen.samples !== 30 || !rendering.offscreen.emulated2x ||
      !['Metal', 'D3D11', 'D3D12', 'OpenGL', 'Vulkan', 'software', 'unknown', 'unavailable'].includes(rendering.backend) ||
      !rendering.audioGesture || !['pixels verified', 'unavailable'].includes(rendering.webgl2Shader) ||
      !['pixels verified', 'unavailable'].includes(rendering.video?.mp4)) return false
  return result.version === 1 && result.isolated && result.lifecycle && result.log &&
    result.readerCancellations === 2 && result.mediaClock && result.mediaInterruption === true &&
    require('../src/checks/api.cjs').verifiedBridge(result.bridge) &&
    require('../src/checks/pads.cjs').verifiedPolls(result.polls) && result.startupError &&
    require('../src/checks/scheduling.cjs').verifiedSchedules(result.scheduling) &&
    result.offline && result.mode && result.syntheticPads && result.syntheticRumble && result.documentStart && result.reload && result.editing &&
    result.cooperative && result.sourceLog && result.readerLayout && result.simulatedNetwork &&
    result.fileGuard && result.fileInputs && result.fileExports &&
    result.idIsolation && result.closeOrder && result.closeFallback?.milliseconds >= 1450 &&
    result.closeFallback.milliseconds <= 3000 && typeof result.closeFallback.closeWrite === 'boolean' &&
    (result.id === 'example.bench' ||
    (result.id === 'teleos.comet-run' && result.comet?.campaign && result.comet.replay &&
      result.comet.players === 4 && result.comet.canvas && result.comet.resize &&
      result.comet.pointer && result.comet.pacing?.normal?.samples === 120 && result.comet.pacing?.reduced?.samples === 120 &&
      result.comet.pacing.pressure?.intervals?.samples === 120 &&
      result.comet.pacing.pressure.output?.[0] === 3840 && result.comet.pacing.pressure.output[1] === 2160 &&
      [result.comet.pacing.pressure.moving, result.comet.pacing.pressure.paused]
        .every(dim => dim?.[0] === 1280 && dim[1] === 720) &&
      result.comet.courses === 14 && result.comet.stars === 42 && result.comet.upgrades === 12 && result.comet.ghosts === 14 &&
      result.comet.samples > 0 && /^[0-9a-f]{64}$/.test(result.comet.tourDigest) &&
      result.comet.resourcesIntact && result.mp3Decoded))
}

const children = new Set()
let interrupted = false
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {
  interrupted = true
  for (const child of children) child.kill(signal)
})

function launch({ env, args }, phase, deadline, receive) {
  return new Promise(resolve => {
    const argv = phase ? [...args, '--' + phase] : args
    const child = spawn(electron, argv, { cwd: root, env, stdio: ['ignore', 'pipe', 'inherit'] })
    children.add(child)
    let passed = false
    // Writing the full set of review images adds about 30 s on a local SSD.
    // Split sessions and the parallel stress check have their own fixed deadlines.
    const consoleLimit = deadline ? Math.max(1, Math.floor(deadline - performance.now())) : snapshot ? 120000 : 90000
    const library = smoke && consoleMode ? libraryProgress(target.id,
      { controllerBuild, channelBuild, powerBuild, deadline, snapshot }) : undefined
    const expired = guardRuntime(child, smoke && (consoleMode ? consoleLimit : play ? 60000 : 30000), { library })
    const lines = require('node:readline').createInterface({ input: child.stdout })
    lines.on('line', line => {
      if (library) library.observe(line)
      if (receive?.(line)) return
      console.log(line)
      if (smoke && !receive && accepted(line, phase)) passed = true
    })
    child.on('error', error => console.error('Could not start the runtime:', error.code))
    child.on('close', (code, signal) => {
      children.delete(child)
      if (signal) console.error('Runtime stopped by', signal)
      else if (code !== 0) console.error('Runtime exited with status', code)
      else if (smoke && !receive && !passed) console.error('Missing or incomplete smoke result')
      resolve(!interrupted && !expired() && code === 0 && !signal && (!smoke || !!receive || passed))
    })
  })
}

function preview() {
  const dest = fs.mkdtempSync(path.join(local, 'preview-'))
  const files = consoleMode ? ['home.png', 'details.png', 'libraryActions.png', 'stats.png', 'shop.png', 'paused.png', 'settings.png',
    'compatibility.png', 'starTrail.png', 'compatibilityResults.png', 'compatibilityReport.png',
    'captureNotice.png', 'emptyGallery.png', 'album.png', 'photo.png', 'filter.png', 'filterPad.png', 'albumPad.png',
    'battery.png', 'keysDefault.png', 'keys.png', 'edge.png', 'reader.png', 'types.png', 'import.png',
    'selector.png', 'collections.png', 'shopTools.png', 'shopShortcuts.png', 'shopPreview.png', 'shopDetails.png', 'shopAbout.png', 'trust.png', 'localReview.png', 'gameAccess.png',
    'longShelf.png', 'libraryTile.png', 'libraryTwentieth.png', 'starter.png', 'beacon.png', 'charging.png',
    'allGames.png', 'smallHome.png',
    'addGame.png', 'manualGame.png', 'hostAlert.png',
    'contrastHome.png', 'contrastSettings.png', 'contrastStats.png', 'forcedHome.png', 'forcedSettings.png', 'forcedStats.png',
    'contrastManager.png', 'forcedManager.png', 'homeReminder.png',
    'contrastSelector.png', 'forcedSelector.png', 'contrastShop.png', 'forcedShop.png', 'wishlist.png', 'emptyWishlist.png',
    'settingsSound.png', 'settingsDisplay.png', 'settingsControllers.png', 'settingsKeyboard.png', 'settingsAccessibility.png',
    'settingsShops.png', 'settingsUpdates.png', 'settingsSystem.png', 'settingsHelp.png',
    'settingsSaveData.png', 'saveImport.png', 'saveStorage.png', 'saveGallery.png', 'saveAlbum.png', 'saveFiles.png', 'saveDetail.png', 'saveBackup.png',
    'consoleLog.png', 'settingsEnd.png', 'settingsSmall.png', 'settingsTV.png', 'settingsScroll.png', 'help.png', 'localShop.png', 'manageShop.png', 'copy.png', 'developer.png', 'power.png', 'shutdown.png',
    'updates.png', 'updateItem.png', 'updateReview.png', 'updateBadge.png', 'rankings.png', 'record.png',
    'catalogReview.png', 'catalogChecks.png', 'checkedListing.png', 'shopLog.png', 'search.png', 'paired.png',
    'packageSource.png', 'padAccess.png', 'packageReview.png', 'packageChecked.png', 'trustedGame.png',
    'finishMapping.png', 'finishGame.png',
    'padGame.png', 'padConfirm.png', 'padSource.png', 'padUpdate.png',
    'mappingUpdate.png', 'gameUpdate.png', 'shopOffer.png', 'updateShelf.png', 'previousCopy.png', 'requiredVersion.png',
    ...(channelBuild ? ['repositoryEntry.png', 'repositoryReview.png', 'repositoryUpdate.png'] : []),
    'sourcePending.png', 'sourceDesktop.png', ...(channelBuild ? ['sourceUpdate.png'] : []),
    ...(controllerBuild ? ['sourcePad.png', 'sourceDetail.png'] : []),
    'shopSource.png', 'publicShop.png', 'shopAccess.png', 'galleryAccess.png', 'folderPackage.png', 'personalGames.png',
    'identityPreview.png', ...(channelBuild ? ['linkedReview.png', 'linkedUpdate.png', 'externalUpdate.png',
      'ownedGame.png', 'ownedMapping.png', 'restoreGame.png', 'restoreMapping.png'] : []),
    ...(orbit ? ['orbit.png', 'install.png', 'shelf.png', 'library.png', 'switchGame.png', 'relay.png'] : []),
    ...(controllerBuild ? ['controllers.png', 'order.png', 'tester.png', 'usb.png', 'wireless.png', 'player.png',
      'playerHint.png', 'padAlert.png'] : [])]
    : play ? ['game.png', 'log.png', 'race.png'] : ['probe.png']
  for (const file of files) {
    const source = path.join(profile, file)
    if (['race.png', 'saveImport.png', 'saveDetail.png', 'selector.png', 'collections.png', 'shopTools.png', 'shopShortcuts.png', 'shopPreview.png', 'shopDetails.png', 'shopAbout.png', 'trust.png',
      'contrastShop.png', 'forcedShop.png', 'wishlist.png', 'emptyWishlist.png', 'wireless.png', 'player.png',
      'homeReminder.png', 'padAlert.png',
      'packageSource.png', 'padAccess.png', 'packageReview.png', 'packageChecked.png', 'trustedGame.png',
      'finishMapping.png', 'finishGame.png',
      'padGame.png', 'padConfirm.png', 'padSource.png', 'padUpdate.png',
      'mappingUpdate.png', 'gameUpdate.png', 'shopOffer.png', 'updateShelf.png', 'previousCopy.png', 'requiredVersion.png',
      'catalogReview.png', 'catalogChecks.png', 'checkedListing.png', 'shopLog.png'].includes(file) &&
        !fs.existsSync(source)) continue
    const stat = fs.lstatSync(source)
    if (fs.realpathSync(source) !== source || !stat.isFile() || stat.nlink !== 1) {
      throw new Error('Invalid diagnostic preview file')
    }
    fs.copyFileSync(source, path.join(dest, file), fs.constants.COPYFILE_EXCL)
    console.log('Preview:', path.relative(root, dest) + '/' + file)
  }
}

function prepare(home) {
  const env = require('./launch-environment.cjs').launchEnvironment(root, home,
    consoleMode && !smoke, process.env, os.homedir())
  if (github) env.TELEOS_GITHUB_CLI = github
  if (consoleMode && !smoke && process.env.TELEOS_OFFLINE === '1') env.TELEOS_OFFLINE = '1'
  if (consoleMode && smoke) {
    const workspace = path.join(home, 'Author', 'MyCartridges')
    fs.mkdirSync(workspace, { recursive: true, mode: 0o700 })
    const game = path.join(workspace, 'Harbor Lights')
    require('./create.cjs').create('game', game)
    env.TELEOS_STARTER_CHECK = require('../src/packages/project.cjs').project(game).fingerprint
  }
  return { env, args: ['--user-data-dir=' + path.join(home, 'chromium'), ...options] }
}

async function run() {
  try {
    const first = prepare(profile)
    if (parallel || split) {
      const other = fs.mkdtempSync(path.join(temp, 'universal-'))
      try {
        const homes = { play: first, library: prepare(other) }
        const { combinedConsole } = require('./combined-console.cjs')
        const start = async (part, deadline, receive) => {
          const begin = performance.now()
          const passed = await launch(homes[part], 'check-' + part, deadline, receive)
          const seconds = Math.floor((performance.now() - begin) / 1000)
          console.log('Console session', part, passed ? 'exited' : 'failed', seconds + 's')
          return passed
        }
        console.log(await combinedConsole(target.id, start, accepted, undefined, split ? 'split' : 'parallel'))
        return
      } finally {
        fs.rmSync(other, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
      }
    }
    for (const phase of storage ? ['write', 'read', 'reopen'] : [null]) {
      if (!await launch(first, phase)) {
        process.exitCode = 1
        return
      }
    }
    if (snapshot) preview()
  } finally {
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
}

run().catch(error => {
  console.error('Launch failed:', error.message)
  process.exitCode = 1
})
