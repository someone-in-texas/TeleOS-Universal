'use strict'
const path = require('node:path')
const { once } = require('node:events')
const { isDeepStrictEqual } = require('node:util')
const { setTimeout: wait } = require('node:timers/promises')
const { completion } = require('../input/shutdown.cjs')
const { app, BaseWindow, WebContentsView, session, shell, dialog, powerMonitor } = require('electron')
const { preferences } = require('../host/isolation.cjs')
const { channels, channelService } = require('../host/channels.cjs')
const { nativePower, powerReader } = require('../host/native-power.cjs')
const { fileDialogs, parentFocused } = require('../host/file-dialogs.cjs')
const { openHome } = require('../runtime/cartridge.cjs')
const { GameLibrary } = require('../runtime/library.cjs')
const { LocalShops } = require('../runtime/local-shops.cjs')
const { galleryStore } = require('../runtime/shops.cjs')
const { GameSession, deadline } = require('../runtime/session.cjs')
const { SaveProfile, sha, explanation } = require('../saves/store.cjs')
const { SaveCenter } = require('../saves/center.cjs')
const { Compatibility } = require('./compatibility.cjs')
const { exclusions } = require('../host/portable.cjs')
const { createView, fitView, attachGame } = require('../runtime/view.cjs')
const { LogOverlay } = require('../runtime/log-overlay.cjs')
const protocol = require('./protocol.cjs')
const { routeKeys } = require('./keys.cjs')
const { ConsoleMenu } = require('./menu.cjs')
const { Photos } = require('../photos/worker.cjs')
const { Gallery } = require('../photos/gallery.cjs')
const { Capture, origin } = require('../photos/capture.cjs')
const { Notice, saveHint } = require('./notice.cjs')
const { Controllers } = require('./controllers.cjs')
const { waiting, Wireless } = require('./wireless.cjs')
const { bluetoothSettings, nativeBluetooth } = require('../host/bluetooth.cjs')
const { localX11 } = require('../host/linux-desktop.cjs')
const { ProfileManager } = require('./profile-manager.cjs')
const { GameManager } = require('./game-manager.cjs')
const { GameAccess } = require('./game-access.cjs')
const { ShopManager } = require('./shop-manager.cjs')
const { ShopManagement } = require('./shop-management.cjs')
const { UpdateManager } = require('./update-manager.cjs')
const { CatalogChecks } = require('./catalog-checks.cjs')
const { PublicManager } = require('./public-manager.cjs')
const { RepositoryManager } = require('./repository-manager.cjs')
const { updateRepository, publicSnapshot, repositorySnapshot, shopSnapshot } = require('../updates/github.cjs')
const { Power } = require('./power.cjs')
const { minimum, initialSize, layout, DisplayRequests, showDocuments, detachView } = require('./window.cjs')
const { watchDisplays, restoreX11, showConsole } = require('./displays.cjs')
const { Toolbar } = require('./toolbar.cjs')
const { Menus } = require('./menus.cjs')
const { enabled } = require('./commands.cjs')
const { version } = require('../../package.json')
const { desktopNotices } = require('../host/notice-source.cjs')
const { safeVisit, noticeInput, noticeURL, noticeDisplay, panels: noticePanels } = require('./teleos-updates.cjs')

const macEdition = 'https://github.com/someone-in-texas/TeleOS-for-Mac'

function homeView(home, smoke, previews) {
  const partition = session.fromPartition('teleos-universal-home', { cache: false })
  protocol.install(partition, home.media, previews)
  // Share the one-way receipt painter only within the isolated Home session.
  partition.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'notice-preload.cjs') })
  const prefs = preferences(partition, path.join(__dirname, 'preload.cjs'))
  const view = new WebContentsView({ webPreferences: { ...prefs, offscreen: smoke, backgroundThrottling: !smoke,
    autoplayPolicy: 'no-user-gesture-required' } })
  if (smoke && view.webContents.isOffscreen()) view.webContents.startPainting()
  view.setBackgroundColor('#060a25')
  return view
}

class Desktop {
  constructor(target, storage, smoke, fail, home, subscriptions, login, services, progress) {
    this.storage = storage
    this.smoke = smoke
    this.screenReader = target.platform === 'linux' && app.commandLine.hasSwitch('force-renderer-accessibility')
    this.fail = fail
    this.root = app.getAppPath()
    this.catalog = galleryStore(subscriptions, storage)
    this.menu = new ConsoleMenu(home, storage, target.id)
    this.menu.screenReader = this.screenReader
    const work = smoke ? { width: 1152, height: 648 } : initialSize(require('electron').screen.getPrimaryDisplay().workAreaSize)
    // Offscreen surfaces can include the parent frame (37 px on Weston).
    // Only the hidden check needs its outer and content sizes to match.
    this.window = new BaseWindow({ title: 'TeleOS Universal', backgroundColor: '#060a25',
      show: false, ...work, useContentSize: true, minWidth: minimum.width, minHeight: minimum.height,
      ...(smoke ? { frame: false } : this.menu.mac ? { titleBarStyle: 'hiddenInset' } : {}) })
    this.serial = 0
    this.navigation = 0
    const notify = (...args) => this.photoNotice(...args)
    this.photos = new Photos(storage)
    this.openPhotoFolder = smoke ? null : folder => shell.openPath(folder)
    this.gallery = new Gallery(this.photos, () => this.present(), notify)
    this.capture = new Capture(this.photos, version, () => this.captureTarget(), notify)
    this.screen = homeView(this.menu.home, smoke, this.gallery.media)
    this.window.contentView.addChildView(this.screen)
    this.contents = this.screen.webContents
    this.notice = new Notice(this)
    const choose = smoke ? null : options => this.withSheet(() => dialog.showOpenDialog(this.window, options))
    this.profiles = new ProfileManager(this, choose,
      smoke ? null : folder => shell.openPath(folder))
    this.library = new GameLibrary(this.root, target.id, storage, home)
    this.progress = new SaveProfile(progress, storage)
    const temp = app.getPath('temp')
    const helper = process.argv.find(value => value.startsWith('--channels='))
    const reader = process.argv.find(value => value.startsWith('--channel-reader='))
    const boot = process.env.TELEOS_BOOT_SESSION === '1'
    if (services?.channel) {
      this.library.channels = channelService(services.channel(temp), temp, { desktop: true })
    } else if (helper) {
      this.library.channels = channels(path.resolve(this.root, '../../..'),
        helper.slice('--channels='.length), temp, { desktop: true })
    } else if (reader && !services && !smoke && !boot && !home.profilePreview) {
      this.library.channels = require('../host/source-channels.cjs').sourceReader(
        path.resolve(this.root, '../../..'), temp, reader.slice('--channel-reader='.length))
    } else if (smoke) {
      // Only disposable fixtures, with the network reader disabled.
      this.library.channels = Object.freeze({ read: () => 'direct' })
    }
    // Also retire the child before scratch cleanup on an early app.exit().
    if (this.library.channels?.close) app.prependOnceListener('quit', () => {
      try { this.library.channels.close() } catch { console.error('Could not close the channel reader.') }
    })
    const confirm = smoke ? null : options => this.withSheet(() => dialog.showMessageBox(this.window, options))
    this.confirmSave = confirm
    this.saves = new SaveCenter(this,{choose,confirm,temp,
      documents:smoke ? undefined : () => app.getPath('documents'),
      excluded:exclusions(this.root,temp,app.getPath('sessionData'))})
    this.checkOptions = { choose, excluded: this.saves.excluded, ozone: app.commandLine.getSwitchValue('ozone-platform') }
    // Boot sets TELEOS_OFFLINE for starter setup even during a player-
    // requested shop visit. Its own launcher controls network availability.
    this.offlineChecks = !smoke && !boot && process.env.TELEOS_OFFLINE === '1'
    this.updates = new UpdateManager(this, smoke ? null : updateRepository,
      smoke ? null : url => require('electron').clipboard.writeText(url),
      smoke ? null : folder => shell.showItemInFolder(folder), login && { access: login, confirm })
    this.menu.startShelf()
    this.gamesManager = new GameManager(this, choose, smoke ? null : file => shell.showItemInFolder(file))
    this.gameAccess = new GameAccess(this)
    subscriptions.public.reader = smoke ? null : shopSnapshot
    this.menu.catalogChecks = new CatalogChecks(this, this.catalog, smoke ? null : publicSnapshot,
      Date.now, subscriptions.public)
    this.menu.packages = new PublicManager(this, this.menu.catalogChecks, smoke ? null : url => shell.openExternal(url))
    this.menu.repositories = new RepositoryManager(this, smoke ? null : repositorySnapshot, subscriptions.public, login)
    this.shopManager = new ShopManager(this)
    this.management = new ShopManagement(this, subscriptions, choose, confirm,
      smoke ? null : { open: url => shell.openExternal(url), copy: url => require('electron').clipboard.writeText(url) })
    this.controllers = new Controllers(this)
    const power = process.argv.find(value => value.startsWith('--power='))
    const sample = services?.power ? powerReader(services.power(temp), temp) :
      power && nativePower(path.resolve(this.root, '../../..'), power.slice('--power='.length), temp)
    this.power = new Power(this, sample)
    this.live = null
    this.log = null
    this.active = smoke
    this.ending = false
    this.ready = false
    this.transitioning = false
    this.displayRequests = new DisplayRequests(this)
    this.sheetOpen = false
    this.sheetRevision = 0
    this.held = new Map()
    this.toolbar = new Toolbar(this)
    this.menus = new Menus(this)
    this.bindWindow()
  }

  run(operation) {
    Promise.resolve().then(operation).catch(this.fail)
  }

  bindKeys(contents, area, current) {
    const { menu, held } = this
    const scope = () => this.active && !this.ending && !this.transitioning && !this.sheetOpen && current() ? area : null
    const record = input => {
      try {
        menu.record(input)
        this.present()
      } catch (error) { this.fail(error) }
    }
    const cancelPad = area === 'home' ? () => this.controllers.hub.consent?.cancel() : undefined
    routeKeys(contents, menu.mac, scope, (key, command) => this.run(() => {
      if (!scope()) return
      if (key === 'logFocus') return this.toolbar.switchFocus(contents)
      if (area === 'home' && key === 'select' && !command && menu.phase === 'home') {
        // The display may have a different focused button after a screen
        // reader command. Never fall back to a previously selected action.
        this.activateHome?.(this.lastView)
        return
      }
      return this.dispatch(key, false, command)
    }), { menu, held, record, cancelPad })
  }

  bindWindow() {
    const { window, contents, menu, smoke } = this
    this.bindKeys(contents, 'home', () => menu.phase !== 'playing' && !this.log)
    contents.on('before-mouse-event', (event, mouse) => {
      if (menu.layer?.key !== 'packagePad') return
      // Cancel on press, including in empty space, before a click can
      // reach the listing underneath. A move alone keeps the pad active.
      event.preventDefault()
      if (mouse.type === 'mouseDown' || mouse.type === 'mouseWheel') this.controllers.hub.consent?.cancel()
    })
    for (const name of ['preload-error', 'render-process-gone']) contents.on(name, () => {
      if (!this.ending) this.fail(new Error('Home renderer unavailable'))
    })
    window.on('resize', () => this.resize())
    for (const event of ['enter-full-screen', 'leave-full-screen']) {
      window.on(event, () => this.run(() => this.display(window.isFullScreen())))
    }
    if (!smoke) {
      this.displays = watchDisplays(this, require('electron').screen, powerMonitor)
      if (localX11()) window.on('restore', () => this.run(() => restoreX11(this)))
      window.on('blur', () => {
        if (!this.sheetOpen) this.run(() => this.background())
      })
      window.on('minimize', () => this.run(() => this.background()))
      window.on('focus', () => {
        this.active = true
        this.checkLibrary()
        this.present()
      })
      const sleep = () => this.run(() => this.background())
      const wake = () => {
        if (!this.ending) {
          this.active = window.isFocused() && !window.isMinimized()
          this.checkLibrary()
          this.present()
        }
      }
      for (const name of ['suspend', 'lock-screen']) powerMonitor.on(name, sleep)
      for (const name of ['resume', 'unlock-screen']) powerMonitor.on(name, wake)
      window.once('closed', () => {
        this.displays.close()
        for (const name of ['suspend', 'lock-screen']) powerMonitor.off(name, sleep)
        for (const name of ['resume', 'unlock-screen']) powerMonitor.off(name, wake)
      })
    }
    const request = event => {
      if (window.isDestroyed()) return
      event.preventDefault()
      this.run(() => this.requestQuit())
    }
    window.on('close', request)
    app.on('before-quit', request)
    window.once('closed', () => {
      app.off('before-quit', request)
      clearTimeout(this.toastTimer)
      this.displayRequests.finish()
      clearTimeout(this.menuTimer)
      clearInterval(this.checkpoint)
      if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false })
    })
  }

  async open(prepareControllers) {
    const { contents, menu } = this
    this.resize()
    const current = view => view === this.lastView && this.active && !this.log && !this.sheetOpen &&
      !this.transitioning && !this.ending && menu.phase === 'home' && !menu.changing && !menu.recording &&
      menu.layer?.key !== 'repository'
    const focus = (view, id) => this.run(() => {
      // This operation may move a highlight, never invoke a button. In
      // particular, avoid the dialog commands that consume any input.
      if (!current(view) || menu.layer?.key === 'gallery' || menu.layer?.key === 'packagePad') return
      if (id !== (menu.layer?.focus ?? menu.focus) && menu.point(id)) this.present()
    })
    const ready = new Promise(resolve => {
      this.activateHome = protocol.listen(contents, (key, view) => {
        if (key === 'ready') {
          this.ready = true
          this.present()
          resolve()
        } else if (key.startsWith('padReady-')) {
          menu.packages?.presented(key.slice('padReady-'.length))
        } else if (key.startsWith('padCancel-')) {
          // A wheel event can arrive after a new prompt has replaced it.
          if (menu.layer?.key === 'packagePad' && menu.layer.token === key.slice('padCancel-'.length)) {
            this.controllers.hub.consent?.cancel()
          }
        } else if (menu.phase !== 'playing' && !this.log) this.run(() => {
          if (view !== undefined && !current(view)) return
          return this.dispatch(key)
        })
      }, (id, source) => this.run(() => menu.repositories.submit(id, source)), focus, this.displays?.workArea)
    })
    const start = [contents.loadURL(protocol.entry), this.toolbar.open(), ready]
    if (this.smoke) await require('../checks/progress.cjs').checkHomeStart(start)
    else await deadline(Promise.all(start), 15000, 'Home did not start')
    await Promise.all([this.controllers.open(prepareControllers), this.power.start()])
    const bluetooth = process.argv.find(value => value.startsWith('--bluetooth='))
    if (bluetooth && (this.smoke || !process.argv.some(value => value.startsWith('--controllers=')))) {
      throw new Error('Bluetooth needs interactive controller mode')
    }
    const input = this.controllers.mode === 'devices'
    menu.wireless = new Wireless(this, this.smoke ? {} : {
      settings: bluetoothSettings(process.platform, url => shell.openExternal(url)),
      ...(input ? { search: waiting } : {}),
      ...(input && bluetooth ? nativeBluetooth(path.resolve(this.root, '../../..'),
        bluetooth.slice('--bluetooth='.length), app.getPath('temp')) : {})
    })
    this.checkpoint = setInterval(() => this.run(() => {
      menu.history.checkpoint()
      const safe = safeVisit(this)
      menu.notices?.tick(safe && !menu.layer && performance.now() >= (this.noticeIdleAt ?? 0))
      if (safe && this.shownNotice !== noticeDisplay(menu)) this.present()
      return this.updates.daily()
    }), 20000)
    this.marks = this.storage.onMark(id => {
      if (this.ending) return { status: 74 }
      // A suspended game can outlive its files. Keep it reachable for
      // Resume without treating its old session as an installed title.
      const games = this.library.retained
        ? menu.home.games.filter(game => game !== this.live?.revision)
        : menu.home.games
      const result = require('./unread.cjs').mark(menu.history, games, id)
      if (!result.status && menu.phase === 'home') this.present()
      return result
    })
    if (!this.smoke) {
      showConsole(this)
      if (menu.settings.fullAtLaunch) await this.toggleFull()
      this.updates.launch()
      this.run(() => this.updates.daily())
    }
    this.present()
  }

  bounds(viewportWidth = this.live?.game.metadata.viewportWidth) {
    const { menu, window, toolbar } = this
    return layout(window.getContentSize(), menu.mac, menu.full, menu.settings.tvScale,
      viewportWidth, toolbar.hint)
  }

  resize() {
    if (this.ending || this.window.isDestroyed()) return
    this.serial++
    const [width, height] = this.window.getContentSize()
    const bounds = { x: 0, y: 0, width, height }
    this.screen.setBounds(bounds)
    this.compatibility?.game?.resize()
    const live = this.live
    if (live && !live.game.closing) {
      const { game, zoom } = this.bounds()
      fitView(live.view, game)
      if (Math.abs(live.game.contents.getZoomFactor() - zoom) >= .001) live.game.contents.setZoomFactor(zoom)
    }
    this.log?.resize()
    this.toolbar.resize()
  }

  present(cue) {
    const { menu, contents, live, active } = this
    if (!this.ready || this.ending) return
    this.serial++
    noticeInput(this)
    if (noticePanels.has(menu.layer?.key)) menu.restoreFocus()
    this.shownNotice = noticeDisplay(menu)
    this.profiles.sync()
    this.gamesManager.sync()
    this.saves.sync()
    this.gameAccess.sync()
    this.shopManager.sync()
    this.management.sync()
    this.updates.sync()
    menu.catalogChecks?.sync()
    menu.packages?.sync()
    menu.repositories.sync()
    menu.shops.sync()
    this.controllers.sync()
    menu.wireless?.syncDesktop()
    const currentCheck = this.compatibility
    if (currentCheck && !currentCheck.active) this.run(() => currentCheck.close())
    const protectedScreen = !!this.compatibility || !!menu.browsing || ['packageChecks', 'updateReview', 'updateItem',
      'importReview', 'localReview',
      'foundGames', 'forgetGame', 'gameAccess', 'paired', 'repository', 'repositoryReview', 'saves'].includes(menu.layer?.key)
    const leavingProtectedScreen = this.capture.blocked && !protectedScreen
    this.capture.protect(protectedScreen)
    if (leavingProtectedScreen) {
      clearTimeout(this.menuTimer)
      this.menuTimer = setTimeout(() => this.run(() => this.menus.sync()), 320)
    }
    const gallery = menu.phase === 'home' && menu.layer?.key === 'gallery' && !this.log
    if (gallery && !this.gallery.active) this.gallery.open().catch(this.fail)
    const returningToGallery = menu.settingsRoot?.caller.at(-1)?.key === 'gallery'
    if (!gallery && !returningToGallery && this.gallery.active) this.gallery.close()
    const playing = menu.phase === 'playing'
    const foreground = active && !this.log && !this.sheetOpen && !this.transitioning && menu.phase !== 'shutdown'
    const trial = this.compatibility?.playing
    contents.setAudioMuted(!foreground || playing || !!trial)
    this.toolbar.sound(foreground, cue)
    const view = menu.view()
    if (menu.phase === 'shutdown') view.shutdown = this.shutdownMessage
    view.power = this.power.update()
    if (gallery) Object.assign(view.panel, {
      gallery: this.gallery.view(), mac: menu.mac, pad: menu.pad, showPhotos: this.canShowPhotos
    })
    this.lastView = this.serial
    contents.send('console:view', { ...view, foreground, navigation: this.navigation }, cue, this.lastView)
    if (menu.layer?.key === 'test' && foreground) this.controllers.test()
    showDocuments(this)
    this.presentImport()
    this.compatibility?.game?.show(!!trial && foreground)
    this.toolbar.sync()
    this.menus.sync()
    const title = playing ? live.revision.title : 'TeleOS Universal'
    if (this.window.getTitle() !== title) this.window.setTitle(title)
    if (foreground && !trial) {
      const target = playing ? live.game.contents : contents
      if (!target.isFocused()) target.focus()
    }
  }

  captureTarget() {
    if (!this.active || this.ending || this.transitioning || this.sheetOpen ||
        this.window.isDestroyed() || this.window.isMinimized()) return
    const { menu, log, live } = this
    const source = origin(menu, version, log, live?.revision)
    const contents = menu.phase === 'playing' ? live?.game.contents : log ? log.reader?.contents : this.contents
    if (!source || !contents || contents.isDestroyed() || contents.isLoadingMainFrame()) return
    const rect = view => ({ ...view.getBounds(), x: 0, y: 0 })
    const result = { origin: source, contents, serial: this.serial }
    if (contents === this.contents) {
      const view = this.lastView
      result.painted = () => {
        if (this.screenReader) contents.send('notice:capturing', true)
        return protocol.painted(contents, view, { hideReceipts: this.screenReader })
      }
      if (this.screenReader) result.restoreNotices = () => {
        if (!contents.isDestroyed()) contents.send('notice:capturing', false)
      }
    }
    if (menu.phase === 'playing') result.rect = rect(live.view)
    if (log) {
      const bar = this.toolbar
      if (!bar.visible || bar.guest !== log.reader || bar.mode !== 'reader') return
      result.rect = rect(log.view)
      result.header = {
        contents: bar.contents, rect: rect(bar.view), generation: bar.generation,
        // Read the scale from our toolbar. The log has its own page zoom.
        readScale: () => deadline(bar.contents.executeJavaScriptInIsolatedWorld(1001,
          [{ code: 'window.devicePixelRatio' }]), 500, 'Toolbar scale unavailable')
      }
    }
    return result
  }

  photoNotice(text, success, record, preview) {
    if (this.ending || this.menu.phase === 'shutdown') return
    if (record) this.gallery.include(record)
    if (!this.active || this.sheetOpen) return
    const sound = !!record && this.menu.settings.chimes && this.menu.home.media.has('Audio/capture.m4a')
    this.receipt({ text, success, sound, preview })
  }

  presentImport() {
    const { live, notice } = this
    if (this.menu.phase !== 'playing' || !this.active || this.ending || this.sheetOpen || this.log) {
      if (notice.currentKind === 'save') notice.hide()
      return
    }
    // A game can adopt before its first frame or while switching to full
    // screen. Keep the count with this launch until it is in the foreground.
    if (!live?.imported || this.transitioning) return
    const hint = saveHint(live.imported)
    delete live.imported
    this.receipt(hint)
  }

  receipt(info) {
    this.notice.show(info).catch(() => {
      if (this.smoke) this.fail(new Error('Receipt unavailable'))
      else if (!this.ending) {
        this.toast(info.detail ? info.text + '  ·  ' + info.detail : info.text)
        this.present()
      }
    })
  }

  toast(text) {
    clearTimeout(this.toastTimer)
    this.menu.toast = text
    if (text) this.toastTimer = setTimeout(() => this.expireToast(text), 2700)
  }

  expireToast(text) {
    // Opening a panel clears the message. An old timer must not repaint
    // that panel and invalidate a screenshot already in flight.
    if (this.ending || this.menu.toast !== text) return
    this.menu.toast = ''
    this.present()
  }

  async withSheet(show) {
    const { window, menu } = this
    const allowed = () => this.active && !this.ending && !this.transitioning && !menu.full &&
      !window.isDestroyed() && !window.isFullScreen() && !window.isMinimized()
    if (this.sheetOpen || !allowed()) return
    const revision = ++this.sheetRevision
    this.sheetOpen = true
    try {
      this.held.clear()
      this.notice.hide()
      menu.history.sheet(true)
      this.present()
      const result = await show()
      if (revision !== this.sheetRevision || !allowed()) return
      if (!this.smoke && !await parentFocused(window)) return
      if (revision === this.sheetRevision && allowed()) return result
    } finally {
      this.sheetOpen = false
      this.displays?.settle()
      if (!this.smoke && !this.ending && !window.isDestroyed() && !window.isFocused()) {
        await this.background()
      }
      menu.history.sheet(false)
      this.present()
    }
  }

  async background() {
    if (this.ending) return
    this.sheetRevision++
    this.notice.hide()
    this.menu.cancelRecording()
    this.held.clear()
    this.active = false
    if (this.compatibility?.playing) await this.compatibility.pause()
    if (this.menu.phase === 'playing') await this.home()
    else this.present()
  }

  toggleFull() {
    return this.displayRequests.toggle()
  }

  async display(full, changing = false) {
    if (this.ending) return
    this.sheetRevision++
    this.navigation++
    this.transitioning = changing
    // Keep consuming releases, but do not repeat a previous navigation action.
    for (const [code, { passRelease }] of this.held) this.held.set(code, { passRelease })
    this.menu.displayMode(full, changing)
    if (!changing && this.displayRequests.finish(full)) {
      this.toast(full ? 'Couldn’t leave full screen.' : 'Couldn’t enter full screen.')
    }
    if (!changing) this.displays?.settle()
    if (!changing) this.compatibility?.display(full)
    this.resize()
    this.present()
    await this.live?.game.displayMode(full || changing)
  }

  async switchGame() {
    const { menu, live } = this
    const request = menu.layer
    if (!live || request?.key !== 'confirmSwitch' || live.revision.id !== request.from ||
        menu.suspendedID !== request.from || request.from === request.gameID) return
    // Fail before retiring the old document if the target has disappeared.
    // Capture a verified, immutable package. No renderer is created yet.
    let cartridge
    try { cartridge = this.library.open(request.gameID) } catch {
      menu.back()
      menu.problem('Game unavailable', 'Check the game files and refresh All Games. Your current game is still suspended.')
      return this.present('back')
    }
    if (cartridge.network === 'https') return this.gameAccess.ask(cartridge, request.fragment)
    await this.stop()
    if (!this.live && !menu.layer) return this.play(request.fragment, request.gameID, cartridge)
  }

  async play(fragment, id = this.menu.contextGame?.id, prepared, decision) {
    const { menu } = this
    if (!this.active || this.ending || this.transitioning || menu.phase !== 'home' || this.log ||
        !menu.games.some(game => game.id === id)) return
    if (this.live && this.live.revision.id !== id) {
      if (!menu.suspended || this.live.game.closing) return
      menu.show('confirmSwitch', { from: this.live.revision.id, gameID: id, fragment })
      return this.present('select')
    }
    menu.shelf(id)
    this.toast('')
    if (this.live) return this.begin(this.live)
    let live
    try {
      const cartridge = prepared || this.library.open(id)
      if (cartridge.metadata.id !== id) throw new Error('Game changed during launch')
      if (cartridge.network === 'https' && decision?.cartridge !== cartridge) {
        return this.gameAccess.ask(cartridge, fragment)
      }
      const source = game => this.library.includesGame(id) || game.reviewedStarter ? 'bundle' :
        sha(path.dirname(this.library.manifest(id)))
      const saves = this.progress.launch(cartridge, source(cartridge))
      menu.phase = 'loading'
      this.present('launch')
      const view = createView(cartridge, { storage: this.storage, permission: decision?.permission,
        zoomFactor: this.bounds(cartridge.metadata.viewportWidth).zoom })
      const game = new GameSession(view.webContents, cartridge, {
        saves,
        canBeginSaves:() => this.live === live && menu.phase === 'playing' && this.active && !this.ending,
        currentSaveSource:() => {
          try {
            const fresh = this.library.open(id)
            return fresh.metadata.id === id && source(fresh) === saves.c.source &&
              isDeepStrictEqual(fresh.saves,cartridge.saves)
          } catch { return false }
        },
        confirmSave:options => this.live === live && ['loading','playing'].includes(menu.phase) &&
          !this.log && !this.profiles.busy && this.window.isFocused() ? this.confirmSave?.(options) : undefined,
        saveImported: count => {
          if (this.live !== live) return
          live.imported = count
          this.presentImport()
        },
        saveWarning:() => this.toast('Save not confirmed. Check Save Data before continuing.'),
        files: this.smoke ? null : fileDialogs(this.window, cartridge.metadata.title, () =>
          this.live === live && menu.phase === 'playing' && !menu.full && !this.log && this.active &&
          !this.transitioning && !this.ending && !this.profiles.busy, show => this.withSheet(show)),
        home: controllers => this.run(() => this.live === live && !this.sheetOpen &&
          this.home(controllers ? 'controllers' : null)),
        players: () => { if (this.live === live) this.controllers.sync() },
        rumble: request => this.live === live && this.controllers.hub.rumble(request),
        stopRumble: first => {
          if (this.live === live && this.controllers.hub.playing) this.controllers.hub.stop(first)
        },
        failure: error => this.run(() => this.live === live && this.gameProblem(error)),
        closeTimeout: () => this.toast('The game did not respond to Close.')
      })
      this.live = live = { view, game, cartridge, revision: menu.home.game }
      if (this.controllers.mode) this.controllers.hub.publish()
      game.contents.setAudioMuted(true)
      attachGame(this.window, view, this.bounds().game)
      game.contents.on('did-navigate', () => {
        if (this.live === live && !game.closing) this.resize()
      })
      this.toolbar.watchGame(live)
      this.bindKeys(view.webContents, 'game', () =>
        this.live === live && menu.phase === 'playing' && !game.editing && !game.closing)
      this.resize()
      await game.displayMode(menu.full || this.transitioning)
      if (this.live !== live || game.closing) return
      await game.load(fragment)
    } catch (error) {
      if (this.live === live || (!this.live && !live)) await this.gameProblem(error)
      return
    }
    if (this.live !== live || menu.phase !== 'loading' || this.ending || live.game.failure) return
    if (this.active) return this.begin(live)
    // A launch can finish while the window is minimized or the screen is
    // locked. Keep the document for Resume without consuming first play.
    await live.game.suspend()
    if (this.live !== live || menu.phase !== 'loading') return
    menu.shelf(live.revision.id)
    menu.suspended = true
    this.present()
  }

  async begin(live) {
    const { menu } = this
    if (live.game.closing || live.game.failure) return
    const resuming = live.game.suspended
    menu.suspended = false
    menu.history.start(live.revision)
    menu.shelf(live.revision.id)
    menu.phase = 'playing'
    this.present(resuming ? 'resume' : undefined)
    live.game.contents.setAudioMuted(false)
    if (resuming) await live.game.resume()
    else await live.game.beginSaves()
  }

  checkLibrary() {
    const { menu, live } = this
    if (!this.ready || !this.active || this.ending || this.transitioning || this.sheetOpen || this.log ||
        menu.phase !== 'home' || menu.layer || this.gamesManager.busy || this.profiles.busy) return
    const keep = menu.home.game?.id
    if (!this.library.checkForChanges(live?.revision)) return
    menu.realign(keep)
    if (menu.home.gameIssues.length) this.toast('Library changed. Refresh All Games for details.')
  }

  async home(panel) {
    const { menu, live } = this
    if (this.ending || !live) return
    if (menu.phase === 'loading') return this.stop()
    if (menu.phase !== 'playing') return
    menu.history.pause()
    menu.shelf(live.revision.id)
    menu.suspended = true
    const paused = live.game.suspend()
    this.checkLibrary()
    if (panel) menu.show(panel)
    this.present('home')
    await paused
  }

  async gameProblem(error) {
    if (this.ending || ['stopping', 'shutdown'].includes(this.menu.phase)) return
    if (this.smoke) return this.fail(error)
    await this.stop()
    this.menu.problem('Couldn’t open ' + this.menu.home.game.title,
      error?.code && ['DOWNGRADE','UNSUPPORTED','IO','BUSY'].includes(error.code) ? explanation(error) :
        'Check the game files, save declaration and storage access. Keep any existing progress.')
    this.present('back')
  }

  stop() {
    if (this.closing) return this.closing
    this.log?.close()
    this.log = null
    const { live, menu } = this
    menu.history.pause()
    menu.shelf(live?.revision.id)
    menu.phase = 'stopping'
    menu.suspended = false
    this.present()
    this.closing = (async () => {
      if (live) {
        const contents = live.game.contents
        const destroyed = contents.isDestroyed() ? Promise.resolve() : once(contents, 'destroyed')
        detachView(this.window, live.view)
        await live.game.close()
        await deadline(destroyed, 3000, 'Game renderer did not retire')
        if (this.live === live) this.live = null
        if (this.library.retained) {
          this.library.refresh()
          menu.shelf()
        }
      }
    })().finally(() => {
      this.closing = null
      if (menu.phase !== 'shutdown') menu.phase = 'home'
      this.present()
    })
    return this.closing
  }

  async openLog() {
    const { menu } = this
    const game = menu.contextGame
    if (this.log || !game?.hasLog || menu.phase !== 'home') return
    menu.prepareLog()
    let overlay = null
    const restored = () => {
      if (this.log !== overlay) return
      this.log = null
      this.present()
    }
    const failed = () => {
      if (this.ending || this.log !== overlay) return
      overlay?.close()
      menu.show('logError', { gameID: game.id })
      restored()
    }
    try {
      const cartridge = this.live?.revision.id === game.id ? this.live.cartridge : this.library.open(game.id)
      if (!cartridge.access.log) return failed()
      overlay = new LogOverlay(this.window, cartridge, {
        top: () => this.bounds().reader.height,
        bindKeys: reader => {
          this.bindKeys(reader.contents, 'reader', () => this.log?.reader === reader && !reader.closed && !reader.editing)
          this.toolbar.watchReader(reader)
          this.toolbar.sync()
        },
        play: fragment => {
          restored()
          return this.play(fragment, game.id)
        },
        dismiss: restored,
        failure: failed
      })
      this.log = overlay
      this.present()
      await overlay.open()
      if (this.log === overlay) this.menus.sync()
    } catch { failed() }
  }

  get canShowPhotos() {
    return !!this.openPhotoFolder && !this.openingPhotos && this.gallery.active && this.gallery.mode === 'grid' &&
      !this.gallery.saving && !this.menu.desktopBlocked && !this.sheetOpen && this.menu.layer?.key === 'gallery' &&
      this.profiles.available(this.menu.layer)
  }

  async showPhotos() {
    if (!this.canShowPhotos) return
    this.openingPhotos = true
    try {
      // The host selects a direct, managed directory. The sender supplies no path.
      if (await this.openPhotoFolder(this.storage.photoFolder())) throw new Error('Folder unavailable')
    } catch {
      if (this.gallery.active) this.photoNotice('Can’t open MyPhotos', false)
    } finally {
      this.openingPhotos = false
      this.present()
    }
  }

  async dispatch(key, pad = false, command = false, player) {
    const { menu } = this
    if (!this.active || this.ending || this.transitioning || this.sheetOpen || menu.phase === 'shutdown') return
    if (command && !enabled(this, key)) return
    if (!noticeInput(this, pad && player)) return this.present()
    this.noticeIdleAt = performance.now() + 5000
    if (key === 'openPhotos') {
      if (!pad && !command && !menu.recording) return this.showPhotos()
      return
    }
    const hover = key.startsWith('hover-')
    const motion = key === 'motion' || hover
    if ((hover && menu.pad) || (motion && menu.layer?.key === 'packagePad')) return
    if (!motion) this.navigation++
    // A controller can still take a photo of the shortcut panel.
    // Keyboard input belongs to the recorder until it finishes.
    if (menu.recording && !(pad && key === 'capture')) {
      menu.action(key, pad)
      return this.present()
    }
    if (!pad) {
      this.controllers.hub.desktop(motion)
      const wasPad = menu.pad
      menu.pad = false
      if (menu.layer?.key === 'stats' && wasPad) {
        menu.layer.totals = false
        delete menu.layer.rank
      }
      if (key === 'motion') {
        if (wasPad) this.present()
        return
      }
    }
    if (key === 'quit') return this.requestQuit()
    if (this.compatibility?.active) return this.compatibility.dispatch(key, pad)
    if (key.startsWith('gameMenu')) {
      if (!pad && !command) {
        this.present()
        this.menus.openCover(key.replace('gameMenu', 'game'))
      }
      return
    }
    if (key === 'capture') return this.capture.take()
    if (['hide', 'minimize'].includes(key) && !pad && !this.smoke) {
      if (key === 'hide' && menu.mac) return app.hide()
      return this.window.minimize()
    }
    if (key === 'full' && !pad && ['home', 'playing'].includes(menu.phase)) return this.toggleFull()
    if (this.log) {
      if (key === 'log') key = 'home'
      if (!command || key === 'home') return this.log.reader?.handle(key)
      if (key === 'refresh') return this.log.reader?.handle('details')
      this.log.close()
      this.log = null
    }
    if (command && menu.layer?.key === 'logError') {
      if (key === 'log') key = 'home'
      if (key === 'refresh') key = 'details'
    }
    if (command && key === 'log' && menu.phase === 'home') return this.openLog()
    if (command && ['controllers', 'gallery', 'stats', 'shop', 'add', 'about', 'close'].includes(key)
        && menu.layer) menu.dismissPanels()
    const settingsCommand = command && ['settings', 'help'].includes(key)
    if (this.gallery.active && menu.layer?.key === 'gallery' && key !== 'home' && !settingsCommand) {
      menu.pad = pad
      if (await this.gallery.command(key) === 'exit') menu.back()
      this.present(key === 'back' ? 'back' : key === 'select' ? 'select' : undefined)
      return
    }
    if (menu.phase === 'playing') {
      if (!['home', 'log', 'close', 'controllers', 'gallery', 'stats', 'shop', 'settings', 'add', 'help', 'about'].includes(key)) return
      await this.home()
      if (key === 'home') return
    }
    const before = menu.layer?.focus || menu.focus
    const previous = menu.layer
    if (['settings', 'help', 'about'].includes(key) && command) {
      if (key === 'help') menu.openSetting('help', 'help')
      else menu.show(key)
      return this.present('select')
    }
    const previousToast = menu.toast
    const effect = command && key === 'refresh' ? 'refresh' : menu.action(key, pad, command)
    if (pad && player) noticeInput(this, player)
    if (effect === 'compatibility') {
      this.compatibility = new Compatibility(this, this.checkOptions)
      return this.present('select')
    }
    if (effect?.type === 'saves') return this.saves.action(effect,pad)
    if (menu.toast && previousToast !== menu.toast) this.toast(menu.toast)
    if (effect?.type === 'reorder') this.controllers.reorder(effect.from, effect.to)
    if (effect?.type === 'wireless') menu.wireless.action(effect.key)
    if (effect?.type === 'control') this.controllers.hub.control(effect.index, effect.key)
    if (effect?.type === 'update') this.updates.action(effect.key)
    if (effect?.type === 'catalog') menu.catalogChecks?.action(effect.key)
    if (effect?.type === 'repository') menu.repositories.action(effect.key)
    if (effect?.type === 'package') menu.packages?.action(effect.key, pad && player)
    if (effect?.type === 'gameAccess') return this.gameAccess.choose(effect.key)
    if (pad && ['up', 'down'].includes(key) && !previous) this.controllers.hub.release(0, { keepHint: true })
    if (pad && previous?.key === 'order' && menu.layer !== previous) this.controllers.hub.release()
    switch (effect) {
      case 'refocus': return this.present()
      case 'play': return this.play()
      case 'resume': return this.play(undefined, menu.suspendedID)
      case 'switch': return this.switchGame()
      case 'cancel':
      case 'close': return this.stop()
      case 'quit': return this.shutDown()
      case 'powerOff': return this.powerOff(previous)
      case 'full': return this.toggleFull()
      case 'log': return this.openLog()
      case 'chooseGame':
      case 'chooseGames':
      case 'selectFound':
      case 'revealGame':
      case 'reviewAgain':
      case 'forgetGame':
      case 'applyLocal':
        await this.gamesManager.action(effect)
        break
      case 'reviewShop':
      case 'gameTrust':
      case 'confirmTrust':
      case 'installShop':
        await this.shopManager.action(effect)
        break
      case 'addLocalShop':
      case 'refreshLocalShop':
      case 'removeLocalShop':
      case 'removePublicShop':
      case 'removeGallery':
      case 'site':
        await this.management.action(effect)
        break
      case 'importProfile':
      case 'installProfile':
      case 'openProfiles':
      case 'refreshTypes':
        await this.profiles.action(effect)
        break
      case 'refresh':
        if (menu.layer?.key === 'paired') {
          menu.wireless.action('refreshPairs')
          break
        }
        if (menu.layer?.key === 'types') {
          await this.profiles.action('refreshTypes')
          break
        }
        try {
          if (menu.browsing) {
            if (menu.shops.localSelection) await this.management.check(menu.shops.localSelection)
            else {
              const bundled = openHome(this.root, menu.target)
              this.toast(bundled.shops.length ? 'Included catalogs checked' : 'No included catalogs')
            }
          } else {
            this.library.verifyBundled()
            const showLibrary = command || menu.layer?.key === 'library'
            const keep = menu.home.game?.id
            this.library.refresh(this.live?.revision)
            menu.shelf(keep)
            if (showLibrary) menu.show('library')
            const issues = menu.home.gameIssues
            if (issues.length) menu.problem('Library', issues.slice(0, 4).join('\n'))
            else this.toast('Library checked')
          }
        } catch {
          menu.problem(menu.browsing ? 'Discover' : 'Library', 'The reviewed files have changed. Rebuild before playing.')
        }
        break
      case 'settings': this.resize(); break
      case 'mutedHome': this.toast('Raise Home music in Settings to hear this shop.'); break
      case 'shopMusicOn': this.toast('Music on for this shop'); break
      case 'shopMusicOff': this.toast('Music off for this shop'); break
      case 'marked': this.toast('Marked as unread'); break
      case 'noticeGuide':
      case 'noticeSource': {
        const url = noticeURL(menu, effect)
        if (url && !pad && !this.smoke && !this.window.isDestroyed() && !this.window.isFullScreen() &&
            this.active && !this.log && !this.transitioning && !this.sheetOpen && !this.ending) {
          await shell.openExternal(url).catch(() => this.toast('Couldn’t open the page. Visit teleos.games/update-help.'))
        }
        break
      }
      case 'website':
        if (!pad && !this.smoke && !menu.desktopBlocked && !this.transitioning && !this.sheetOpen &&
            menu.phase === 'home' && this.active && !this.window.isDestroyed() && !this.window.isFullScreen()) {
          await shell.openExternal('https://www.teleos.games/').catch(() => this.toast('Couldn’t open the TeleOS website.'))
        }
        break
      case 'mac':
        if (menu.mac && !pad && !this.smoke && !menu.full) {
          await shell.openExternal(macEdition).catch(() => this.toast('Couldn’t open the Mac edition page.'))
        }
        break
    }
    const moving = hover || ['up', 'down', 'left', 'right', 'previous', 'next', 'wheelNext', 'wheelPrevious'].includes(key)
    const changed = previous !== menu.layer || before !== (menu.layer?.focus || menu.focus)
    const cue = moving ? changed ? 'move' : undefined : key === 'back' || key === 'click-back' ? 'back' : 'select'
    this.present(cue)
  }

  powerOff(layer) {
    const { menu } = this
    if (!this.ready || !this.active || this.transitioning || this.sheetOpen || this.log ||
        menu.phase !== 'home' || menu.layer !== layer || menu.changing || this.window.isDestroyed()) return
    if (layer ? layer.key !== 'power' || !layer.action || layer.focus !== layer.action : menu.pad || this.live) return
    return this.shutDown()
  }

  async shutDown() {
    const { menu, controllers } = this
    if (this.ending || this.sheetOpen || menu.phase === 'shutdown') return
    this.log?.close()
    this.log = null
    this.navigation++
    this.held.clear()
    this.notice.hide()
    this.toast('')
    menu.history.pause()
    menu.shelf()
    menu.phase = 'shutdown'
    this.shutdownMessage = 'Checking controllers…'
    const pending = controllers.hub.powerDown()
    this.present()
    const result = completion(await pending, !!this.live)
    if (this.ending) return
    this.shutdownMessage = result.message
    this.present()
    await wait(result.duration)
    // Ordinary teardown delivers the game close and page-hide events
    // while the session and its private save directory still exist.
    return this.quit()
  }

  async requestQuit() {
    if (this.ending || this.sheetOpen || this.menu.phase === 'shutdown') return
    if (this.compatibility) await this.compatibility.close()
    if (!this.smoke) {
      if (this.window.isMinimized()) this.window.restore()
      this.window.show()
    }
    if (!this.live || this.live.game.closing || this.menu.phase === 'loading') return this.shutDown()
    if (this.menu.layer?.key === 'power') return
    this.log?.close()
    this.log = null
    if (this.menu.phase === 'playing') this.home().catch(this.fail)
    if (this.menu.layer?.key !== 'quit') this.menu.show('quit')
    this.present()
  }

  async quit() {
    if (this.ending) return
    this.ending = true
    if (this.compatibility) await this.compatibility.close()
    this.marks?.close()
    this.menus.closeCover()
    this.displays?.save()
    this.displays?.close()
    this.menu.notices?.close()
    this.updates.close()
    this.menu.catalogChecks?.close()
    const packages = this.menu.packages?.close()
    const imports = this.menu.repositories.close()
    this.management.close()
    const copy = this.shopManager.close()
    this.toolbar.close()
    this.menu.wireless?.close()
    this.power.close()
    const controllersClosed = await this.controllers.close()
    await Promise.all([copy, packages, imports])
    this.notice.close()
    this.gallery.close()
    await this.capture.drain()
    await this.photos.close()
    await this.stop()
    this.saves.close()
    this.progress.close()
    try { this.library.channels?.close?.() } finally { this.window.destroy() }
    if (controllersClosed === false) throw new Error('Controller service did not shut down cleanly')
  }
}

async function runConsole(target, storage, smoke, fail, login, scope, distribution, progress) {
  const home = openHome(app.getAppPath(), target.id)
  if (scope !== home.profilePreview) throw new Error('The profile changed before launch')
  const notices = desktopNotices({ appDir: app.getAppPath(), target: target.id, home, storage, distribution,
    smoke, online: () => require('electron').net.isOnline() })
  if (notices) {
    app.once('will-quit', () => notices.close())
    void notices.start().catch(fail)
  }
  if (home.starter) {
    try {
      await require('../runtime/starter.cjs').setupStarter(app.getAppPath(), storage, home, {
        online: !smoke && process.env.TELEOS_OFFLINE !== '1'
      })
    } catch {
      home.starterIssue = 'Check MyCartridges and its installation records. Existing games were kept.'
    }
  }
  const subscriptions = new LocalShops(home, storage)
  await subscriptions.open()
  const desktop = new Desktop(target, storage, smoke, fail, home, subscriptions, login, distribution?.services, progress)
  if (notices) {
    desktop.menu.notices = notices
    notices.changed = () => {
      if (safeVisit(desktop)) desktop.present()
    }
  }
  if (!smoke) return desktop.open(distribution?.prepareControllers)
  const { checkAndClose } = require('../checks/progress.cjs')
  return checkAndClose(async () => {
    await desktop.open(distribution?.prepareControllers)
    if (scope) {
      const result = await require('../checks/profile-preview.cjs').verifyProfile(desktop)
      console.log('TELEOS_PROFILE ' + JSON.stringify({ ...result, target: target.id }))
      return
    }
    await checkConsole(desktop, target)
  }, () => desktop.quit())
}

async function checkConsole(desktop, target) {
  const checks = require('../checks/console.cjs')
  // Emit fixed stage names before starting work so even a killed runtime
  // leaves a useful last step. Reserve TELEOS_CONSOLE for a complete run.
  const stage = require('../checks/progress.cjs').progress('home')
  const check = (name, run) => {
    stage(name)
    return run(desktop, stage)
  }
  const part = process.argv.includes('--check-library') ? 'library' :
    process.argv.includes('--check-play') ? 'play' : undefined
  const result = {}
  if (part === 'library') await check('home', checks.libraryStart)
  else Object.assign(result, await checkPlay(desktop, checks, check, stage))
  if (part !== 'play') await checkLibrary(result, checks, check, part === 'library' || result.orbit,
    part === 'library' || result.signalBench)
  const access = require('../checks/accessibility.cjs').coreAccess(desktop.contents, result, part)
  if (part) {
    console.log('TELEOS_SESSION ' + JSON.stringify({ part, target: target.id, access,
      arch: process.arch, electron: process.versions.electron, softwareOutput: !app.isHardwareAccelerationEnabled(),
      nativePower: desktop.power.nativeStatus, result }))
    return
  }
  console.log('TELEOS_CONSOLE ' + JSON.stringify({ ...result, coreAccess: access, target: target.id }))
}

async function checkPlay(desktop, checks, check, stage) {
  const result = await check('home', value => checks.verifyConsole(value, stage))
  result.softwareOutput = !app.isHardwareAccelerationEnabled()
  result.virtualControllers = false
  result.usbReports = false
  result.switchReaders = 0
  result.switchProfiles = false
  if (desktop.controllers.mode === 'virtual') {
    const pads = require('../checks/controllers.cjs')
    result.switchReaders = await check('input', pads.verifyUSB)
    result.usbReports = true
    result.switchProfiles = await check('wireless', pads.verifyWireless)
    await check('pads', pads.verifyControllers)
    result.virtualControllers = true
  }
  return result
}

async function checkLibrary(result, checks, check, orbit, windowExit) {
  if (orbit) Object.assign(result, await check('installs', checks.verifyInstall))
  Object.assign(result, await check('local', checks.verifyLocalGames))
  Object.assign(result, await check('stats', checks.verifyStatistics))
  Object.assign(result, await check('shops', checks.verifyManagement))
  Object.assign(result, await check('updates', checks.verifyUpdates))
  Object.assign(result, await check('catalog', checks.verifyCatalog))
  Object.assign(result, await check('repositories', checks.verifyRepository))
  Object.assign(result, await check('public', checks.verifyPublicShop))
  Object.assign(result, await check('exit', (desktop, stage) =>
    checks.verifyShutdown(desktop, stage, windowExit)))
}

module.exports = { runConsole }
