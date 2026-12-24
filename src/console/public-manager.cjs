'use strict'
const { gallerySeed, galleryEntry, reviewedGallery } = require('../runtime/shops.cjs')
const { GalleryPermissions } = require('../runtime/shop-permissions.cjs')
const { activateExport, destination } = require('../runtime/public-install.cjs')
const { inspectPackage, receivePackage } = require('../updates/public-package.cjs')
const { reviewPin } = require('../updates/approvals.cjs')
const { version } = require('../../package.json')
const { sources, enable, packageDetails, working } = require('./package-panels.cjs')
const pad = require('./package-consent.cjs')

function check(ok) {
  if (!ok) throw new Error('Review the selected package again')
}

class PublicManager {
  #request
  #serial = 0
  #closed = false
  #work = new Set()
  #plans = new WeakMap()

  constructor(host, checks) {
    this.host = host
    this.checks = checks
    this.permissions = new GalleryPermissions(host.storage, () => gallerySeed(checks.store.shop))
  }

  get busy() { return this.#work.size > 0 }
  get shop() { return this.checks.store.shop }

  status(item) {
    const { menu, library, photos } = this.host
    const { reader, blocked, busy } = this.checks
    const access = this.permissions.status(gallerySeed(this.shop), item)
    const trusted = item?.kind === 'game' && menu.shops.trust.trusted(this.shop)
    const reason = !library.channels?.mark ? 'Needs channel helper' :
      blocked || menu.home.localShops?.blocked ? 'Check the catalog' :
        busy || this.busy || menu.software.busy ? 'Check in progress' :
          menu.suspended ? 'Close the game first' : photos.writes?.size ? 'Saving photo' :
            !reader ? 'Unavailable' : ''
    const shown = item && (trusted || access.saved) &&
      pad.summary(item, this.#plans.get(item), menu.shops.display(this.shop, item))
    return { ...access, trusted, reason, shown }
  }

  #desktop(layer) {
    const { menu, profiles, updates } = this.host
    return !this.#closed && !menu.desktopBlocked && profiles.available(layer) && updates.allowed()
  }

  #live(request) {
    if (!request || this.#request !== request || this.#closed) return false
    const { menu, photos } = this.host
    const { shop, item, reader, layer, kind } = request
    if (this.shop !== shop || menu.shops.gallery !== shop || menu.layer !== layer ||
        menu.suspended || photos.writes?.size || this.checks.reader !== reader || this.checks.blocked ||
        this.checks.busy || menu.software.busy || menu.home.localShops?.blocked) return false
    if (request.player) {
      const { hub } = this.host.controllers
      const { index, token } = request.player
      if (!this.host.updates.allowed() || !menu.pad || !hub.usingPad || !hub.active ||
          menu.full !== request.full || menu.changing || hub.players[index]?.token !== token ||
          (request.prompt && hub.consent !== request.prompt && request.prompt.phase !== 'consumed')) return false
    } else if (!this.#desktop(layer)) return false
    const state = this.status(item)
    if (kind === 'enable') return !state.blocked && !state.enabled
    if (!item || menu.shops.current !== shop || menu.shops.selected !== item ||
        menu.shops.detail !== request.listing || request.trusted !== state.trusted) return false
    if (kind === 'approve') return !state.trusted && state.enabled && !state.saved
    if (request.player && !state.trusted && !state.saved) return false
    return kind === 'install'
  }

  #show(request, model, step) {
    const { menu } = this.host
    const token = ++this.#serial
    menu.show('packageReview', {
      model, action: 'pkgAccept-' + token, toggle: 'pkgTrust-' + token, checked: false
    })
    request.layer = menu.layer
    request.step = step
  }

  #dismiss(request, message) {
    if (!request || this.#request !== request) return
    const { menu } = this.host
    this.#request = null
    request.prompt?.cancel()
    request.stop?.abort()
    if (request.layer === menu.layer) menu.back()
    else {
      const index = menu.layers.indexOf(request.layer)
      if (index >= 0) menu.layers.splice(index, 1)
    }
    if (message && !this.#closed) this.host.toast(message)
  }

  sync() {
    const pending = this.#request
    if (pending && !this.#live(pending)) this.#dismiss(pending)
    const { menu } = this.host
    const layer = menu.layer
    if (['listing', 'shops'].includes(layer?.key) && !menu.items.some(item => item.key === layer.focus)) {
      layer.focus = menu.items[0]?.key
    }
  }

  async close() {
    this.#closed = true
    this.#dismiss(this.#request)
    await Promise.allSettled(this.#work)
  }

  // Called synchronously from the hub's isolated confirm dispatch. A
  // logical click or a keyboard event can never supply the connection.
  #beginPlayer(player) {
    const { menu, controllers: { hub }, storage } = this.host
    const shop = this.shop, revision = gallerySeed(shop)
    const item = menu.shops.selected
    if (this.busy || this.#request || !menu.pad || menu.layer?.key !== 'listing' ||
        menu.shops.current !== shop || !galleryEntry(shop, item)) return
    const { trusted, shown, reason } = this.status(item)
    if (reason || !shown || this.checks.store.working) return
    const pages = trusted ? [] : pad.pages(item, revision, shown)
    const request = this.#request = { shop, item, revision, kind: 'install', reader: this.checks.reader,
      listing: menu.shops.detail, trusted, player, full: menu.full, shown }
    try {
      storage.checkCurrent()
      menu.show('packagePad', { token: String(++this.#serial), shown, player: player.index + 1, name: shop.name,
        mapping: item.kind === 'controller', trusted, pages, page: null, phase: 'waiting' })
      request.layer = menu.layer
      request.prompt = hub.beginConsent(player.index, player.token, () => this.#live(request), pages.length)
    } catch {
      this.#dismiss(request, 'Review this version in a window.')
    }
  }

  presented(id) {
    const request = this.#request
    if (request?.prompt && request.layer.token === id && this.#live(request)) request.prompt.presented()
  }

  tick() {
    const request = this.#request
    if (!request?.prompt) return
    const { layer, prompt, player } = request
    if (!this.#live(request)) {
      this.#dismiss(request)
      return this.host.present('back')
    }
    const focus = prompt.install && prompt.phase === 'armed' ? 'padChoose' : 'back'
    const moved = layer.focus !== focus && prompt.phase === 'armed'
    if (!moved && layer.phase === prompt.phase && layer.page === prompt.detail) return
    Object.assign(layer, { focus, phase: prompt.phase, page: prompt.detail })
    if (prompt.phase === 'checking') this.#start(request, false)
    if (moved) this.host.controllers.hub.pulse(player.index, player.token, 'tick')
    this.host.present(moved ? 'move' : undefined)
  }

  action(key, player) {
    const { menu } = this.host
    const layer = menu.layer
    if (!layer || key !== layer.focus || !menu.items.some(row => row.key === key)) return
    if (player && key === 'pkgInstall') return this.#beginPlayer(player)
    if (!this.#desktop(layer)) return
    if (layer.key === 'packageReview') return this.#choose(key)
    if (this.#request || this.busy) return
    const shop = this.shop, revision = gallerySeed(shop)
    const item = layer.key === 'listing' && menu.shops.selected
    if (menu.shops.gallery !== shop || (item && !galleryEntry(shop, item))) return
    const status = this.status(item)
    // Revoke from the accepted listing, even when a preview or the
    // network is unavailable. No other action can reuse these keys.
    try {
      if (layer.key === 'shops' && key === 'pkgDisable' && status.enabled) {
        this.permissions.disable(revision)
        return this.host.toast('Individual controller approvals removed.')
      }
      if (item && key === 'pkgRevoke' && status.saved) {
        this.permissions.revoke(revision, item)
        return this.host.toast('Controller approval removed.')
      }
    } catch { return this.host.toast('Couldn’t save the controller permissions.') }
    if (status.reason || this.checks.store.working) return
    const kind = key === 'pkgEnable' && layer.key === 'shops' && !status.blocked && !status.enabled ? 'enable' :
      item && key === 'pkgApprove' && !status.trusted && status.enabled && !status.saved ? 'approve' :
        item && key === 'pkgInstall' ? 'install' : null
    if (!kind) return
    const request = this.#request = { shop, item, revision, kind, reader: this.checks.reader,
      listing: menu.shops.detail, trusted: status.trusted }
    this.#show(request, sources(shop, item), 'source')
  }

  #choose(key) {
    const request = this.#request
    if (!this.#live(request) || this.busy) return
    const { layer, step } = request
    if (step === 'review' && key === layer.toggle && layer.model.check) {
      layer.checked = !layer.checked
      return
    }
    if (key !== layer.action || !layer.model.button || (layer.model.check && !layer.checked)) return
    this.#start(request, step === 'source')
  }

  #start(request, checking) {
    const { item, kind, reader } = request
    const installing = !checking && kind === 'install'
    if (!request.player) {
      this.#show(request, working(installing ? 'Verifying and installing…' : 'Checking the source…', item), 'working')
    }
    request.stop = new AbortController()
    const signal = AbortSignal.any([request.stop.signal, AbortSignal.timeout(120000)])
    const active = () => this.#live(request) && !signal.aborted
    const options = { active, signal, reader }
    const work = this.#run(request, options, checking).catch(() => {
      this.#dismiss(request, signal.aborted ? 'The check stopped.' : installing ?
        'Couldn’t install. Check the source, permissions and library.' :
        'Couldn’t verify this source. Check the listing and try again.')
    }).finally(() => {
      this.#work.delete(work)
      if (!this.#closed) this.host.present()
    })
    this.#work.add(work)
    this.finished = work
  }

  async #run(request, options, checking) {
    const { host, checks, permissions } = this
    const { menu, library, profiles } = host
    const { shop, revision, item, kind, trusted } = request
    const verify = async () => {
      await checks.store.verify(shop, options)
      return options.active()
    }
    check(await verify())
    if (kind === 'enable') {
      if (checking) return this.#show(request, enable(shop), 'review')
      permissions.enable(revision)
      return this.#dismiss(request, 'Choose a listing and approve a version first.')
    }
    const spec = galleryEntry(shop, item)
    if (checking || request.player) {
      const plan = await inspectPackage(spec, options)
      const event = { ...reviewedGallery(shop, item), release: plan.release, hostVersion: version }
      const review = reviewPin(event)
      destination(library, plan.release)
      check(options.active())
      Object.assign(request, { plan, event, review })
      if (request.player) {
        check(pad.matches(request.shown, plan.release) && (trusted ||
          permissions.allows(revision, review, event, false)))
      }
      this.#plans.set(item, plan)
      if (checking) return this.#show(request, packageDetails(shop, plan, kind === 'approve', trusted), 'review')
    }
    const { plan, review, event } = request
    destination(library, plan.release)
    if (kind === 'approve') {
      const current = await inspectPackage(spec, options)
      const next = reviewPin({ ...reviewedGallery(shop, item), release: current.release, hostVersion: version })
      check(next.fingerprint === review.fingerprint && options.active())
      destination(library, current.release)
      permissions.approve(revision, next)
      return this.#dismiss(request, 'Approved for a controller. Choose Install to add this version.')
    }
    const result = await receivePackage(spec, plan, options)
    const confirm = fresh => {
      if (fresh.fingerprint !== review.fingerprint || !options.active()) return false
      if (!request.player) return true
      if (!trusted && !permissions.allows(revision, review, event, false)) return false
      return request.prompt.consume()
    }
    const receipt = await activateExport(result, event, { library, catalog: profiles.catalog, ...options, verify, confirm })
    if (receipt.xmlOnly) profiles.refresh()
    else {
      const keep = menu.home.game.id
      library.refresh()
      menu.realign(keep)
    }
    this.#dismiss(request, receipt.xmlOnly ? 'Controller imported.' : 'Game installed.')
  }
}

module.exports = { PublicManager }
