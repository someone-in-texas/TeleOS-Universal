'use strict'
const { select } = require('./targets.cjs')
const { electron } = require('../targets.json')
const { graphicsWarning } = require('../src/checks/progress.cjs')
const { expectedTour } = require('../src/checks/comet-tour.cjs')
const { revision: baseline } = require('../vendor/contract/home.json')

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

function shopChecks(home, add, official) {
  const required = ['localShop', 'shopReopen', 'shopRemoval', 'independentCopy', 'localMapping',
    'publicShop', 'publicRemoval', 'freshTrust', 'publicRefresh', 'publicPreview', 'identityPreview']
  check(required.every(key => home[key] === true) && home.developerLinks === 3)
  check(home.orbit === false && home.catalog === official && home.shopPreviews === official &&
    home.catalogRefresh === official && home.shopTracks === Number(official))
  if (official) check(home.galleryTrust === true && home.featuredPreviews === 4 && home.listingPreview === true &&
    home.listingLogPages === 2)
  else check(home.galleryTrust === undefined && home.featuredPreviews === undefined && home.listingPreview === undefined &&
    home.listingLogPages === undefined)

  add('SHOP-04', 'A simulated preview changed its branch. The console rejected it and kept the accepted shop and listing. A separate mapping preview retained the expected numeric repository ID. No live host was contacted.')
  add('SHOP-05', official
    ? 'The Gallery showed five cards below the selected title and description. The notification button kept its label and icon under simulated high contrast and forced colors. Wheel input changed shelves and restored the second card. Canceling the collection chooser kept it selected. The final collection scrolled into view and opened with a click.'
    : 'The empty selector focused Manage Shops. Return opened its controls. The active label and icon remained visible under simulated high contrast and forced colors.')
  add('SHOP-06', 'A simulated catalog refresh added one arrival. Looking up the identity of an existing source in another shop added none. Check alerts and manual reminders on a visible desktop.')
  if (official) {
    add('SHOP-07', 'About showed a repository for the fifth game. Previews wrapped to the fourth picture and back to the first. Leaving Wishlist restored the original shop.')
    add('SHOP-08', 'The Gallery player looped the selected track. Muting released the audio source and unmuting restored the selection. Management and Wishlist had no track selected. The original backdrop ran 33 animations. App and system reduced motion and high contrast each hid them. Check a real display and speakers separately.')
  }
  add('SHOP-09', 'A bookmark still identified its listing after a simulated preview resolved a package ID. Removing a local shop left a saved item without a current listing.')
  add('SHOP-10', 'A failed local refresh kept version 2 available on reopen. A later refresh accepted version 3. Removing the shop preserved the original manifest. All choices used disposable files.')
  add('SHOP-11', (official ? 'The included Gallery began trusted. A copy of its record did not. ' : '') +
    'A simulated independent shop began untrusted. Trust required confirmation and removal revoked it.')
  add('SHOP-14', 'Three developer pages displayed plain HTTPS addresses. A controller could not open the confirmation. Cancel was the default. Synthetic copy and open handlers kept all addresses local.')
  add('SHOP-15', 'A disposable local shop reopened and installed a controller with only its XML file. An installed game still ran after the shop was removed. Check interruption and stale approvals separately.')
  add('SHOP-16', official
    ? 'After returning Home, four featured listings each supplied a manifest and cover. A separate request loaded a screenshot and log. Two pages of saved text opened without another request. A failed refresh preserved the cached preview. All responses were simulated.'
    : 'After review, a single listing preview loaded a log from a simulated source without downloading game code. Check background refresh with the official selection.')
}

function consoleChecks(home, add, official) {
  const required = ['layout', 'navigation', 'longShelf', 'accessibilityTree', 'resume', 'reader', 'toolbar',
    'homeHeader', 'homeMotion', 'menuFocus', 'volumeControls', 'shortcutEditing', 'guide', 'updateReminders',
    'confirm', 'coverMenu', 'stats', 'rankedStats', 'photos', 'shutdown', 'tvScaling', 'syntheticPower',
    'localReview', 'localSearch', 'personalGames', 'localResume', 'localRemoval', 'unreadOnResume',
    'profiles', 'interruptedLaunch', 'audioFocus', 'desktopMenus', 'keyboardNavigation',
    'updateCheck', 'updateStop', 'incompatibleUpdate']
  check(required.every(key => home[key] === true) && home.sortOrders === 8 && home.manualControllers === 0)
  check(home.personalAxis === -0.75)
  check(['repositioned', 'compositor'].includes(home.displayRecovery))
  add('HOME-01', 'The test navigated Home and a long shelf, checked layout and resumed a game. Compare visible layout and artwork with the reference host.')
  add('HOME-02', 'The test reached Add Game at the end of a long shelf, moved down to Controllers and returned to the first cover. Check physical pad navigation separately.')
  add('HOME-03', 'The header showed seats one and four and a minute clock alongside a simulated charge, update count and long message. Clicking the one-update badge opened Updates without starting a new check. The Add legend followed the input device.')
  add('HOME-04', 'Chromium counted 54 twinkling stars, an arrival pulse and a Discover shimmer. Simulated system motion reduction stopped them and kept the notice visible. The app setting stopped decorative animation separately. Compare on a physical display.')
  add('HOME-05', 'The Chromium accessibility tree identified new, suspended and updated games. Sampled panels kept a named focused action and excluded the shelf. Assistive software and the reference app were not used.')
  add('HOME-06', 'Synthetic wheel input on two dominant axes moved focus between the last game and Add Game. Check dwell and momentum with real devices.')
  add('HOME-08', 'Pad navigation stopped at Settings before the desktop display control. Side presses kept Quit and Close Game on Cancel. Returning from Updates and the console log restored the correct Settings row. Check held buttons with hardware.')
  add('HOME-09', 'The library visited all eight sort orders and retained Home order. The controls wrapped to Players and back. More locale and tie cases remain open.')
  add('HOME-10', 'The library action sheet focused Play and showed the last play date and Go To hint. The log opened from the sheet. Check refresh with real folder changes separately.')
  add('HOME-11', 'A long details page scrolled both ways. Removing an external reference preserved the file. Adding it back restored the test score with the updated content. File manager responses were simulated.')
  add('HOME-12', 'Quit and Close Game focused Cancel first. Cancel kept the suspended session. Confirming close destroyed the renderer. Check replacement with a second game separately.')
  add('HOME-13', 'Add Manually led to a simulated file choice and a separate folder selection. Review opened on Cancel and a changed project required another decision. Real desktop pickers remain open.')
  add('MENU-01', 'Settings opened with Home music at two and the expected switch defaults. Two pointer buttons and a key changed the level. Clicking the speaker twice muted and restored the last audible setting. Check sound output separately.')
  add('MENU-02', 'Settings identified the active build. The console log showed 20 historical rows. Returning scrolled the last setting into view and a pointer reopened the log. Help returned to its row while the game stayed suspended.')
  add('MENU-05', 'The primary modifier with comma opened Settings, with Shift and S captured Home, and with Return suspended a running game. Check system shortcuts and other keyboard layouts on a visible desktop.')
  add('MENU-06', 'The recorder rejected a bare key, a duplicate and Quit. Escape canceled, Backspace cleared Home and the freed shortcut opened Controllers. Separate and full resets restored the displayed defaults.')
  add('MENU-07', 'The game editing probe observed only boolean changes during password field, read-only, shadow tree and removal checks. During shortcut recording Quit was disabled. Check composition and hardware repeat separately.')
  add('HOST-01', 'The interactive view fixture reported 640 by 360 CSS pixels at 1.5x on its first script. TV scaling changed without replacing a game. Test physical displays and native frames separately.')
  add('HOST-02', 'Simulated full-screen changes dismissed Power and prevented capture. The suspended game received the transition, full-screen and windowed states. Native window manager behavior remains open.')
  add('HOST-03', 'A simulated display change interrupted a file choice. The same document and its viewport were checked. ' +
    (home.displayRecovery === 'compositor' ? 'Placement stayed with the compositor.' : 'The hidden window moved into the simulated work area.') +
    ' Physical hot unplug, sound routing and latency remain open.')
  add('HOST-05', 'Power ignored an open panel and file sheet. A pointer opened the prompt with Cancel selected. A keyboard confirmation sent game close before pagehide. No system shutdown or hardware command ran.')
  add('HOST-07', 'Simulated charge readings showed amber at 15 percent, a red warning at 14 and a reset on external power. The system battery reader was off.')
  add('CART-01', 'Two personal projects were offered for review. A selection launched and its files remained after removal. A separate folder choice opened a list of candidates. Check source precedence and links separately.')
  add('STAT-01', 'A launch that lost focus stayed unplayed. A sheet interrupted the foreground counter without adding time and the game later resumed. Check long sessions and sleep separately.')
  add('STAT-02', 'The synthetic timeline split twenty minutes evenly across two local dates ending on leap day. Rankings retained a removed title. Time zone changes remain open.')
  add('STAT-03', 'The calendar showed 42 dates. A game record opened on leap day. The test selected a removed title, changed periods, reached an empty month and returned to Today. Check more locales.')
  add('PHOTO-01', 'Home, Play Stats, a game and the Developer Log produced distinct capture records. The suspended view belonged to TeleOS and the reader capture included the toolbar. Check desktop overlays separately.')
  add('PHOTO-02', 'An interrupted Home capture left the album empty. A saved image produced a bounded thumbnail and an accessible receipt that cleared on dismissal. File sheets and display transitions blocked capture. Check physical pointer input and audio separately.')
  add('PHOTO-04', 'Six images filled the grid. The viewer showed dimensions and hid controls. A saved copy created a second page. Test a larger library and sorting separately.')
  add('PHOTO-05', 'The gallery displayed eight filter previews. The test compared the original and saved a Twilight copy with its original ID. Compare colors with the reference host.')
  add('MENU-03', 'The launcher offered Play and later Resume. Close Game became available for a suspended game. Refresh changed to Reload Developer Log. An open sheet disabled Home and Capture. Check visible native menus separately.')
  add('MENU-04', 'Synthetic arrows reached the library. Escape returned to the shelf, I opened details and Space confirmed Close Game. Check the full shortcut set and layout on physical keyboards.')
  add('MENU-08', 'Home audio muted on focus loss, returned on foreground Home and muted again during play. The suspended game was muted. Check cue timing, music fades and audible output separately.')
  add('HOST-04', 'The console lost focus while loading. Returning to Home left the game suspended and unplayed until Resume. A separate quit confirmation started on Cancel. Real sleep and lock remain open.')
  add('PAD-01', 'Hidden and nested controller folders stayed out of the list. One invalid profile produced a visible issue. A duplicate import failed and the selected profile installed only Controller.xml.')
  add('PAD-03', 'A personal profile mapped a synthetic left X value from 0.75 to -0.75. The other three axes, Home and Capture stayed unchanged. Direct USB input remained off after a separate import.')
  add('CART-07', 'A startup script error rejected the game load. Both Back and Home destroyed the loading view without recording a play. A separate background launch recorded its first play only on Resume.')
  add('CART-08', 'After an entry edit and review, Resume used the old document and kept the unread update. Removing the reference kept the file. A fresh launch showed the edited text, restored score 19 and cleared the indicator.')
  add('UPD-02', 'Daily checks started off. Stop canceled the first simulated check without recording a completion. With a suspended game a later check found two updates. Hiding one left a single Settings badge.')
  add('UPD-09', 'The simulated game offer remained visible with a TeleOS 2.2 requirement and a disabled Install action. The installed version 1 resumed and the library still opened it.')
  shopChecks(home, add, official)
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
  check(game.cooperative === true && game.mediaClock === true && game.mediaInterruption === true &&
    require('../src/checks/scheduling.cjs').verifiedSchedules(game.scheduling))
  check(game.startupError === true && game.syntheticRumble === true &&
    require('../src/checks/pads.cjs').verifiedPolls(game.polls))
  check(require('../src/checks/api.cjs').verifiedBridge(game.bridge) &&
    game.fileGuard === true && game.fileInputs === true && game.fileExports === true &&
    game.editing === true && game.sourceLog === true && game.readerLayout === true && game.readerCancellations === 2)
  const { milliseconds, closeWrite } = game.closeFallback
  check(Number.isInteger(milliseconds) && milliseconds >= 1450 && milliseconds <= 3000 && typeof closeWrite === 'boolean')
  check(Array.isArray(phases) && phases.length === 3 && phases.every((item, index) =>
    item.target === target && item.id === id && item.phase === ['write', 'read', 'reopen'][index] &&
    item.temporaryRoot === true && item.indexedDB === true && item.domStorage === true))
  check(home?.target === target && home.id === id && home.temporaryRoot === true && home.isolated === true &&
    home.home === true && home.virtualControllers === false && home.nativePower === 'off')
  const interrupted = [probe, game, home, ...phases].some(item => item.graphicsInterrupted === true)
  const status = execution === 'native' ? 'partial' : execution
  const method = 'node tools/native-check.cjs --' + execution + ' ' + target + (official ? ' --bundle official' : ' --bundle bench') +
    '. Electron ' + electron + ', Chromium ' + probe.engine + ', hidden views and synthetic data.' +
    (interrupted ? ' ' + graphicsWarning : '')
  const observations = []
  const add = (id, observed, state = status) => observations.push({ id, status: state, method, observed })
  consoleChecks(home, add, official)
  add('PAD-13', 'Synthetic sparse inputs, connection edges and frozen snapshots reached the game API. No physical device was used.')
  add('PAD-15', 'Before the first poll a tap was ignored. A later synthetic tap reached one TeleOS poll with the live stick at 0.65. Navigator polling stayed instantaneous. A tap expired after a 100 ms wait.')
  add('PAD-16', 'Two identical valid requests reduced the count to two. Four invalid requests failed. Expansion gated a held button until release. Exclusion stopped a simulated vibration. Reload restored the manifest count of four.')
  add('CART-06', 'The disposable probe denied popups and location requests and exposed no Node globals. The game used an isolated view and simulated network requests. No live endpoint was tested.')
  add('WEB-01', 'The first script observed the version 1 page API. Launch and reload saw the current display and gated seat state. Compare with the reference host.')
  add('WEB-02', 'A replaced controller panel still had one management button. It requested Controllers and left a calibration button intact. A malformed selector left the original controls alone. Check native input separately.')
  add('WEB-03', 'Managed timers and frames waited for resume. Lifecycle events ran in order once. The media clock stopped. Reassigning the same URL kept that track stopped. Only one of five Web Audio contexts restarted. Check system activation and audible playback on hardware.')
  add('WEB-04', 'The cooperative test received callbacks while suspended. In both modes two dedicated workers replied, a promise resolved and canceled timers and frames stayed silent. These checks used hidden Chromium views.')
  add('WEB-05', 'The close and pagehide sequence ran. A separate paused listener triggered one fallback after ' +
    milliseconds + ' ms. Its final test write was ' + (closeWrite ? 'observed' : 'absent') + ' on reopen. Power loss remains open.')
  add('WEB-06', 'Two bridge traces verified full-screen events, restricted controls, download links and restoration of disabled state. Hidden window checks used simulated display transitions.')
  add('WEB-07', 'Disposable file choices and cancellation reached a game input. Blob and local saves preserved the selected bytes. A refused replacement left the original file intact. Native sheets still need manual checks.')
  add('WEB-08', 'Different IDs were isolated. Three new processes shared a temporary test store. IndexedDB updates and a local storage close marker survived restarts. No existing library was involved.')
  const rendered = rendering(probe, game.rendering)
  const unavailable = probe.webgl2 === 'Unavailable' || game.rendering.webgl2Shader === 'unavailable' ||
    game.rendering.video.mp4 === 'unavailable'
  const repeat = interrupted ? ' Repeat after investigating the graphics process exit.' : ''
  add('WEB-09', rendered + repeat, unavailable || interrupted ? 'blocked' : status)
  add('LOG-01', 'The separate log used 1x, 1.5x, 2x and 3x zoom for simulated widths and scrolled by 55 percent of its viewport. Canceling a pointer click and a selection kept the log open. Ordinary links resumed the game. Check a visible window separately.')
  add('LOG-02', 'The reader loaded source HTML and a mounted asset on first open and reload. A second matching bundle selected the compiled log. The game received 404 responses for reader-only files. Check visible link handling separately.')
  if (official) {
    add('BUILD-05', race(game, phases))
    add('BUILD-06', 'The accelerated pilot earned 42 stars on 14 courses, bought 12 upgrades and matched 9875 ghost samples. A sixth flight resumed beside damaged and earlier records. The quota warning appeared and existing stored strings survived. No installed host comparison ran.')
  }
  return { ...header, observations }
}

module.exports = { report }
