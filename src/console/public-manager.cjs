'use strict'
const { GitHubRateLimit } = require('../updates/github.cjs')
const { shopRevision, shopEntry, folderEntry, rollingEntry, reviewedShop } = require('../runtime/shops.cjs')
const { GalleryPermissions, publicSlots } = require('../runtime/shop-permissions.cjs')
const { activateExport, activateFolder, destination, copyDestination } = require('../runtime/public-install.cjs')
const { verifiedCopy } = require('../runtime/verified-copy.cjs')
const { replaceExport } = require('../runtime/replace-export.cjs')
const { inspectPackage, receivePackage, inspectFolder, receiveFolder, inspectRepository, receiveRepository,
  PackageRequirement } = require('../updates/public-package.cjs')
const { linkedRepository, reviewLinked } = require('../updates/repository.cjs')
const { reviewPin, checkUpdateRoute } = require('../updates/approvals.cjs')
const { receipts } = require('../updates/receipts.cjs')
const { compatible } = require('../updates/check.cjs')
const { compareVersions } = require('../packages/identity.cjs')
const { version } = require('../../package.json')
const { sources, enable, packageDetails, working, versionChange } = require('./package-panels.cjs')
const pad = require('./package-consent.cjs')
const { sourceOffer, prepareSource, acceptSource } = require('../runtime/source-review.cjs')
const { checkSources, desktopSource, controllerSource } = require('./source-panels.cjs')

function check(ok) {
  if (!ok) throw new Error('Review the selected package again')
}

class PublicManager {
  #request
  #serial = 0
  #closed = false
  #work = new Set()
  #plans = new WeakMap()
  #limits = new WeakMap()
  #permissions = new WeakMap()

  constructor(host, checks, openLink) {
    this.openLink = openLink
    this.host = host
    this.checks = checks
  }

  get busy() { return this.#work.size > 0 }
  get shop() { return this.checks.store?.shop }

  #access(store) {
    if (!this.#permissions.has(store)) {
      const slot = store === this.checks.included ? undefined : publicSlots(store.revision).access
      this.#permissions.set(store, new GalleryPermissions(this.host.storage, () => shopRevision(store.shop), slot))
    }
    return this.#permissions.get(store)
  }

  // This is only a reason to offer a review. Activation requires the
  // original host view, directory and contents to pass fresh checks.
  update(item, shop = this.shop) {
    const { storage, library, menu } = this.host
    const link = rollingEntry(shop, item)
    if (!item || !(link || shopEntry(shop, item)) || !library.channels?.exchange) return
    try {
      const installed = receipts(storage).get(item.packageID)
      if (!installed) return
      if (link) {
        const card = menu.shops.display(shop, item)
        if (!card.preview) return
        linkedRepository(link, card.details, installed)
        return installed
      }
      checkUpdateRoute(shopEntry(shop, item), {
        installed, revision: shopRevision(shop), listing: item.entryID
      })
      return installed
    } catch { return }
  }

  status(item, shop = this.shop) {
    const { menu, library, photos } = this.host
    const { reader, busy } = this.checks
    const store = this.checks.forShop(shop)
    const folder = folderEntry(shop, item)
    const link = rollingEntry(shop, item)
    if (!store || (item && !folder && !link && !shopEntry(shop, item))) return { blocked: true, reason: 'Check the catalog' }
    const access = folder || link ? { enabled: false, saved: false } : this.#access(store).status(shopRevision(shop), item)
    const trusted = item?.kind === 'game' && menu.shops.trust.trusted(shop)
    const card = item && menu.shops.display(shop, item)
    const offer = link && card.preview ? { version: card.details.version, commit: link.commit } :
      item && menu.shops.offer(shop, item)
    const details = link ? card.details : offer || ((folder || card?.preview) && card.details)
    const limit = this.#limits.get(item) || (!compatible(version, details?.minimum ?? undefined) ?
      'Requires TeleOS ' + details.minimum : '')
    const reason = limit || (menu.storage.values.pendingExchange !== undefined ? 'Finish update recovery' :
      !folder && !library.channels?.mark ? 'Needs channel helper' :
      link && !card.preview ? 'Check preview first' :
      link && !menu.repositories?.reader ? 'Unavailable' :
      this.checks.unavailable(store) || menu.home.localShops?.blocked ? 'Check the catalog' :
        busy || this.busy || menu.software.busy ? 'Check in progress' :
          menu.suspended ? 'Close the game first' : photos.writes?.size ? 'Saving photo' :
            !reader || (store !== this.checks.included && !this.checks.subscriptions.reader) ? 'Unavailable' : '')
    const shown = item && (trusted || access.saved) &&
      pad.summary(item, this.#plans.get(item), card)
    return { ...access, trusted, reason, limit, shown, offer, independent: !!(folder || link), link }
  }

  sourceStatus(item, shop = this.shop) {
    const { menu, library, photos } = this.host
    const store = this.checks.forShop(shop)
    if (!store || !item) return
    const offer = sourceOffer(shop, item, library)
    if (!offer && !item.sourcePending) return
    const limit = this.#limits.get(item)
    const reason = limit || (!offer ? 'Check the saved shop and game' :
      menu.storage.values.pendingExchange !== undefined ? 'Finish update recovery' :
      this.checks.unavailable(store) || menu.home.localShops?.blocked ? 'Check the catalog' :
      this.checks.busy || this.busy || menu.software.busy || store.working ? 'Check in progress' :
      menu.suspended ? 'Close the game first' : photos.writes?.size ? 'Saving photo' :
      !this.checks.reader || (store !== this.checks.included && !store.reader) ? 'Unavailable' :
      menu.pad ? offer.allowsPad ? '' : 'Windowed desktop only' :
      menu.desktopBlocked ? 'Windowed desktop only' : '')
    return { offer, reason, limit }
  }

  #desktop(layer) {
    const { menu, profiles, updates } = this.host
    return !this.#closed && !menu.desktopBlocked && profiles.available(layer) && updates.allowed()
  }

  #live(request) {
    if (!request || this.#request !== request || this.#closed) return false
    const { menu, photos } = this.host
    const { shop, item, reader, layer, kind } = request
    if (this.shop !== shop || this.checks.forShop(shop) !== request.store || !menu.home.shops.includes(shop) ||
        menu.layer !== layer ||
        menu.suspended || photos.writes?.size || this.checks.reader !== reader || this.checks.blocked ||
        this.checks.busy || menu.software.busy || menu.home.localShops?.blocked) return false
    if (request.link && (rollingEntry(shop, item) !== request.link ||
        menu.repositories?.reader !== request.repositories || menu.repositories.busy)) return false
    if (request.player) {
      const { hub } = this.host.controllers
      const { index, token } = request.player
      if (!this.host.updates.allowed() || !menu.pad || !hub.usingPad || !hub.active ||
          menu.full !== request.full || menu.changing || hub.players[index]?.token !== token ||
          (request.prompt && hub.consent !== request.prompt && request.prompt.phase !== 'consumed')) return false
    } else if (!this.#desktop(layer)) return false
    if (kind === 'move') {
      if (menu.shops.current !== shop || menu.shops.selected !== item || menu.shops.detail !== request.listing ||
          request.store.reader !== request.catalogReader || !this.host.updates.allowed()) return false
      const { trust } = menu.shops
      return !trust.blocked(shop) && trust.trusted(shop) === request.trusted &&
        (!request.player || request.trusted)
    }
    if (kind === 'check') return request.check.current()
    const state = this.status(item)
    if (kind === 'enable') return menu.shops.managed === shop && !state.blocked && !state.enabled
    if (!item || menu.shops.current !== shop || menu.shops.selected !== item ||
        menu.shops.detail !== request.listing || request.trusted !== state.trusted) return false
    if (kind === 'approve') return !state.trusted && state.enabled && !state.saved
    if (kind === 'update') return !!request.installed && (!request.player || state.trusted)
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
  #beginPlayer(player, updating) {
    const { menu } = this.host
    const shop = this.shop, revision = shopRevision(shop)
    const item = menu.shops.selected
    if (this.busy || this.#request || !menu.pad || menu.layer?.key !== 'listing' ||
        menu.shops.current !== shop) return
    const { trusted, shown, reason, link, offer } = this.status(item)
    if (reason || !shown || this.checks.store.working) return
    const installed = updating ? this.update(item) : undefined
    if (updating && (!trusted || !installed || (!link && compareVersions(shown.version, installed.version) <= 0))) return
    const pages = trusted ? [] : pad.pages(item, revision, shown)
    const request = { shop, item, revision, kind: updating ? 'update' : 'install', installed,
      reader: this.checks.reader, store: this.checks.store,
      link, repositories: menu.repositories?.reader,
      listing: menu.shops.detail, trusted, player, full: menu.full, shown }
    this.#prompt(request, pages, { shown, name: shop.name, mapping: item.kind === 'controller', trusted,
      previous: installed?.version, linkedChange: link && installed && versionChange(installed, offer) })
  }

  // A reading decision uses the same live controller and arming rules, but
  // its one-use grant is consumed before reading. It cannot stage a game.
  reviewCheck(player, check) {
    if (this.#request || this.busy || !check.current()) return
    const { menu } = this.host
    this.#prompt({ shop: this.shop, store: this.checks.store, kind: 'check', check,
      player, full: menu.full, reader: this.checks.reader }, pad.sourcePages(check.sources),
      { name: check.name, check: check.type })
  }

  #prompt(request, pages, fields) {
    const { menu, controllers: { hub }, storage } = this.host
    const { player } = request
    this.#request = request
    try {
      storage.checkCurrent()
      menu.show('packagePad', { ...fields, token: String(++this.#serial), player: player.index + 1,
        pages, page: null, phase: 'waiting' })
      request.layer = menu.layer
      request.prompt = hub.beginConsent(player.index, player.token, () => this.#live(request), pages.length)
    } catch {
      this.#dismiss(request, 'Review this version in a window.')
    }
  }

  #beginMove(player) {
    const { menu, storage } = this.host
    const shop = this.shop, item = menu.shops.selected, store = this.checks.store
    if (this.busy || this.#request || !store || menu.layer?.key !== 'listing' || menu.shops.current !== shop ||
        (player ? !menu.pad : !this.#desktop(menu.layer))) return
    const status = this.sourceStatus(item)
    if (!status?.offer || status.reason) return
    const { offer } = status
    const request = this.#request = { shop, item, store, kind: 'move', reader: this.checks.reader,
      catalogReader: store.reader, trusted: offer.trusted, replacing: offer.replacing,
      listing: menu.shops.detail, player, full: menu.full, installed: offer.replacing && offer.installed }
    try {
      storage.checkCurrent()
      if (!player) return this.#show(request, checkSources(offer), 'source')
      check(offer.allowsPad)
      menu.show('packagePad', { token: String(++this.#serial), move: true, player: player.index + 1,
        pages: [], page: null, phase: 'waiting', replacing: offer.replacing })
      request.layer = menu.layer
      request.prompt = this.host.controllers.hub.beginConsent(player.index, player.token, () => this.#live(request))
      this.#start(request, true)
    } catch { this.#dismiss(request, 'Check the source in a window.') }
  }

  presented(id) {
    const request = this.#request
    if (request?.prompt && request.layer.token === id && this.#live(request) &&
        (request.kind !== 'move' || request.review)) request.prompt.presented()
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
    if (prompt.phase === 'checking' && request.kind === 'check') {
      const accepted = prompt.consume()
      this.#dismiss(request)
      if (accepted) request.check.start()
      return this.host.present()
    }
    if (prompt.phase === 'checking') this.#start(request, false)
    if (moved) this.host.controllers.hub.pulse(player.index, player.token, 'tick')
    this.host.present(moved ? 'move' : undefined)
  }

  action(key, player) {
    const { menu } = this.host
    const layer = menu.layer
    if (!layer || key !== layer.focus || !menu.items.some(row => row.key === key)) return
    if (key === 'pkgSource') return this.#beginMove(player)
    if (player && ['pkgInstall', 'pkgUpdate'].includes(key)) return this.#beginPlayer(player, key === 'pkgUpdate')
    if (!this.#desktop(layer)) return
    if (layer.key === 'packageReview') return this.#choose(key)
    if (this.#request || this.busy) return
    const shop = this.shop, revision = shopRevision(shop)
    const item = layer.key === 'listing' && menu.shops.selected
    const managing = layer.key === 'shops' && menu.shops.managed === shop
    const store = this.checks.forShop(shop)
    if (!store || (!managing && !item)) return
    const status = this.status(item)
    // Revoke from the accepted listing, even when a preview or the
    // network is unavailable. No other action can reuse these keys.
    try {
      if (managing && key === 'pkgDisable' && status.enabled) {
        this.#access(store).disable(revision)
        return this.host.toast('Individual controller approvals removed.')
      }
      if (item && key === 'pkgRevoke' && status.saved) {
        this.#access(store).revoke(revision, item)
        return this.host.toast('Controller approval removed.')
      }
    } catch { return this.host.toast('Couldn’t save the controller permissions.') }
    if (status.reason || this.checks.store.working) return
    const installed = key === 'pkgUpdate' ? this.update(item) : undefined
    const kind = installed ? 'update' :
      key === 'pkgEnable' && managing && !status.blocked && !status.enabled ? 'enable' :
      item && key === 'pkgApprove' && !status.trusted && status.enabled && !status.saved ? 'approve' :
        item && key === 'pkgInstall' ? 'install' : null
    if (!kind) return
    const request = this.#request = { shop, store, item, revision, kind, installed, reader: this.checks.reader,
      listing: menu.shops.detail, trusted: status.trusted, link: status.link, repositories: menu.repositories?.reader }
    this.#show(request, sources(shop, item, installed), 'source')
  }

  #choose(key) {
    const request = this.#request
    if (!this.#live(request) || this.busy) return
    const { layer, step } = request
    if (request.kind === 'move' && step === 'review' && layer.model.links) {
      const index = layer.model.links.findIndex(link => link.key === key)
      if (index >= 0) {
        if (!this.openLink) return
        layer.checked = false
        const address = request.review.links[index]
        // Only the reviewed, host-constructed GitHub address may leave
        // the app. Opening a browser can invalidate focus and the review.
        try {
          Promise.resolve(this.openLink(address)).catch(() => this.host.toast('Couldn’t open GitHub.'))
        } catch { this.host.toast('Couldn’t open GitHub.') }
        return
      }
    }
    if (step === 'review' && key === layer.toggle && layer.model.check) {
      layer.checked = !layer.checked
      return
    }
    if (key !== layer.action || !layer.model.button || (layer.model.check && !layer.checked)) return
    request.acknowledged = layer.checked === true
    this.#start(request, step === 'source')
  }

  #start(request, checking) {
    const { item, kind, reader } = request
    const installing = !checking && (kind === 'install' || kind === 'update' || request.replacing)
    if (!request.player) {
      this.#show(request, working(installing ? 'Verifying and installing…' : 'Checking the source…',
        item || { label: request.shop.name }), 'working')
    }
    request.stop = new AbortController()
    const signal = AbortSignal.any([request.stop.signal, AbortSignal.timeout(120000)])
    const active = () => this.#live(request) && !signal.aborted
    const options = { active, signal, reader, reviewNetwork: true }
    const work = this.#run(request, options, checking).catch(error => {
      if (options.active() && error instanceof PackageRequirement) {
        this.#limits.set(item, error.hint)
        request.listing.previewMessage = ''
        return this.#dismiss(request, kind === 'move' ? error.hint : undefined)
      }
      if (installing && this.host.storage.values.pendingExchange?.format === 2) {
        return this.#dismiss(request, 'Keep the installation files. Review the interrupted installation in Settings → Updates.')
      }
      if (options.active() && error instanceof GitHubRateLimit && this.host.storage.values.pendingExchange === undefined) {
        return this.#dismiss(request, error.message)
      }
      if ((kind === 'update' || request.replacing) && !signal.aborted) {
        if (this.host.storage.values.pendingExchange !== undefined) {
          return this.#dismiss(request, 'Keep both copies. Review the interrupted update in Settings → Updates.')
        }
        return this.#dismiss(request, 'Couldn’t update. Check the version, original files and recovery folder.')
      }
      if (kind === 'move') {
        return this.#dismiss(request, signal.aborted ? 'Source review stopped.' :
          'Couldn’t verify the old and new sources. Keep your game and refresh the shop to retry.')
      }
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

  async #move(request, options, checking) {
    const { menu, library } = this.host
    const { shop, item, player, store } = request
    const services = { ...options, store, library, controller: !!player }
    if (checking) {
      const review = await prepareSource(shop, item, services)
      check(options.active())
      request.review = review
      if (player) {
        const model = controllerSource(review)
        request.prompt.setPages(model.pages.length)
        Object.assign(request.layer, model)
      } else this.#show(request, desktopSource(review, this.#serial + 1), 'review')
      return
    }
    const confirm = () => options.active() && (!player || request.prompt.consume())
    const result = await acceptSource(request.review, { ...services, confirm, acknowledged: request.acknowledged })
    if (request.replacing) return this.#complete(request, result)
    menu.shops.replaceCatalog(shop, result)
    this.checks.previews.clear()
    const listing = result.items[item.id]
    const update = sourceOffer(result, listing, library)?.replacing
    this.#dismiss(request, update ? 'Source accepted. Choose Change Update Source to update your copy.' :
      'Source accepted. Installed games are unchanged.')
  }

  async #run(request, options, checking) {
    if (request.kind === 'move') return this.#move(request, options, checking)
    const { host } = this
    const permissions = this.#access(request.store)
    const { menu, library, profiles } = host
    const { shop, revision, item, kind, trusted, installed, link } = request
    const verify = async () => {
      await request.store.verify(shop, options)
      return options.active()
    }
    if (installed) {
      if (checking || request.player) request.target = await verifiedCopy(library, installed, options.signal)
      else request.target.current()
      check(options.active())
      options.upgrade = link ? { installed } : { installed, revision, listing: item.entryID }
    }
    check(await verify())
    if (kind === 'enable') {
      if (checking) return this.#show(request, enable(shop), 'review')
      permissions.enable(revision)
      return this.#dismiss(request, 'Choose a listing and approve a version first.')
    }
    const folder = folderEntry(shop, item)
    if (folder) return this.#folder(request, folder, options, checking, verify)
    if (link) check(kind !== 'approve' && (!request.player || trusted))
    const spec = link ? linkedRepository(link, menu.shops.card.details, installed) : shopEntry(shop, item)
    const transfer = link ? { ...options, reader: request.repositories } : options
    if (checking || request.player) {
      const plan = link ? await inspectRepository(spec, transfer) : await inspectPackage(spec, transfer)
      const event = { ...(link ? spec : reviewedShop(shop, item)), release: plan.release, hostVersion: version }
      const review = link ? reviewLinked(link, event, installed) : reviewPin(event, installed)
      if (installed) request.target.current()
      else destination(library, plan.release)
      check(options.active())
      Object.assign(request, { plan, event, review })
      if (request.player) {
        check(pad.matches(request.shown, plan.release) && (trusted ||
          permissions.allows(revision, review, event, false)))
      }
      this.#plans.set(item, plan)
      if (checking) {
        const model = packageDetails(shop, plan, kind === 'approve', trusted, installed, request.target?.view)
        return this.#show(request, model, 'review')
      }
    }
    const { plan, review, event } = request
    if (installed) request.target.current()
    else destination(library, plan.release)
    if (kind === 'approve') {
      const current = await inspectPackage(spec, options)
      const next = reviewPin({ ...reviewedShop(shop, item), release: current.release, hostVersion: version })
      check(next.fingerprint === review.fingerprint && options.active())
      destination(library, current.release)
      permissions.approve(revision, next)
      return this.#dismiss(request, 'Approved for a controller. Choose Install to add this version.')
    }
    const result = link ? await receiveRepository(spec, plan, transfer) : await receivePackage(spec, plan, transfer)
    const confirm = fresh => {
      if (fresh.fingerprint !== review.fingerprint || !options.active()) return false
      if (!request.player) return true
      if (!trusted && !permissions.allows(revision, review, event, false)) return false
      return request.prompt.consume()
    }
    const services = { library, catalog: profiles.catalog, ...options, verify, confirm }
    const receipt = installed ? await replaceExport(result, event, installed, request.target, services) :
      await activateExport(result, event, services)
    this.#complete(request, receipt)
  }

  async #folder(request, spec, options, checking, verify) {
    const { library, profiles } = this.host
    const { shop, item, player, trusted, shown } = request
    check(request.kind === 'install' && !request.installed && (!player || trusted))
    if (checking || player) {
      const plan = await inspectFolder(spec, options)
      copyDestination(library, plan.release)
      check(options.active())
      request.plan = plan
      if (checking) return this.#show(request, packageDetails(shop, plan, false, trusted), 'review')
      check(pad.matches(shown, plan.release))
    }
    const { plan } = request
    copyDestination(library, plan.release)
    const data = await receiveFolder(spec, plan, options)
    const confirm = fresh => fresh === plan && options.active() && (!player || request.prompt.consume())
    const receipt = await activateFolder(data, shop, item, { library, catalog: profiles.catalog,
      ...options, verify, confirm })
    this.#complete(request, receipt)
  }

  #complete(request, receipt) {
    const { menu, library, profiles } = this.host
    if (receipt.xmlOnly) profiles.refresh()
    else {
      const keep = menu.home.game?.id
      library.refresh()
      menu.realign(keep)
    }
    this.#dismiss(request, request.installed ? 'Updated. The previous copy is in recovery.' :
      receipt.xmlOnly ? 'Controller imported.' : 'Game installed.')
  }
}

module.exports = { PublicManager }
