'use strict'
const { githubSource, validNetwork } = require('../packages/identity.cjs')
const { seed } = require('../packages/gallery.cjs')
const { inspectRepository, receiveRepository, PackageRequirement } = require('../updates/public-package.cjs')
const { reviewRepository } = require('../updates/repository.cjs')
const { receipts, receiptKey } = require('../updates/receipts.cjs')
const { activateExport, destination } = require('../runtime/public-install.cjs')
const { verifiedCopy, ownedCopy } = require('../runtime/verified-copy.cjs')
const { externalProject } = require('../runtime/shared-project.cjs')
const { replaceExport } = require('../runtime/replace-export.cjs')
const { repositorySource, repositoryDetails, shopSource, shopDetails, working } = require('./package-panels.cjs')
const { version } = require('../../package.json')

function check(value) {
  if (!value) throw new Error('Review this repository again')
}

// No game, catalog or renderer supplies an ID, branch, commit or path.
// Home can submit one address while editing. The two subsequent reviews
// use only host-owned records and fresh, single-purpose action IDs.
class RepositoryManager {
  #request
  #login
  #serial = 0
  #closed = false
  #work = new Set()

  constructor(host, reader, subscriptions, login) {
    this.host = host
    this.reader = reader
    this.subscriptions = subscriptions
    this.#login = login
  }

  get busy() { return !!this.#work.size }

  #blocked(kind) {
    const { library, menu, live, photos, capture, gallery } = this.host
    const shop = kind === 'shop'
    if (!shop && !this.#request && menu.storage.values.pendingExchange !== undefined) return 'Finish update recovery'
    if (!shop && !library.channels?.mark) return 'Needs channel helper'
    if (this.#closed || !(shop ? this.subscriptions?.reader : this.reader)) return 'Unavailable'
    if (shop && !menu.home.publicShops?.canAdd) return 'Check saved shops'
    if (menu.desktopBlocked) return 'Windowed desktop only'
    if (live || menu.suspended) return 'Close the game first'
    if (photos.writes?.size || capture.pending.size || gallery.saving) return 'Saving photo'
    if (menu.software?.busy || menu.catalogChecks?.busy || menu.packages?.busy) return 'Check in progress'
    if (!shop && !menu.software?.data) return 'Check update records'
    return ''
  }

  get reason() { return this.busy ? 'Finishing request' : this.#blocked() }
  get shopReason() { return this.busy ? 'Finishing request' : this.#blocked('shop') }

  #allowed(layer, kind) {
    const { profiles, updates, gamesManager, sheetOpen, menu } = this.host
    return !this.#blocked(kind) && !sheetOpen && !profiles.busy && !gamesManager.busy &&
      menu.layer === layer && profiles.available(layer) && updates.allowed()
  }

  #live(request) {
    if (request?.gallery && (this.host.menu.catalogChecks?.gallery !== request.gallery ||
        this.host.menu.catalogChecks.reader !== request.galleryReader)) return false
    return !!request && request === this.#request && this.#allowed(request.layer, request.kind) &&
      (request.kind === 'shop' ? this.subscriptions.reader === request.reader :
        this.reader === request.reader && this.host.library.channels === request.channels &&
        this.#login?.approval === request.approval)
  }

  #dismiss(request, message) {
    if (!request || request !== this.#request) return
    const { menu } = this.host
    this.#request = undefined
    request.stop?.abort()
    if (request.kind === 'shop') (request.gallery ?? this.subscriptions).cancel()
    if (menu.layer === request.layer) {
      menu.back()
      if (message && !this.#closed) menu.problem('GitHub Repository', message)
    } else {
      const index = menu.layers.indexOf(request.layer)
      if (index >= 0) menu.layers.splice(index, 1)
    }
  }

  sync() {
    const request = this.#request
    if (request && !this.#live(request)) this.#dismiss(request)
    const { menu } = this.host
    if (['profileSource', 'manual', 'shops'].includes(menu.layer?.key) &&
        !menu.items.some(row => row.key === menu.layer.focus)) menu.layer.focus = menu.items[0]?.key
  }

  async close() {
    this.#closed = true
    this.#dismiss(this.#request)
    await Promise.allSettled(this.#work)
  }

  #model(request, model, step) {
    const { menu } = this.host
    const token = ++this.#serial
    menu.show('repositoryReview', {
      model, action: 'repoAccept-' + token, toggle: 'repoCheck-' + token, checked: false
    })
    request.layer = menu.layer
    request.step = step
  }

  #begin(kind) {
    const { menu, library } = this.host
    if (this.busy || this.#request || !this.#allowed(menu.layer, kind)) return
    const editor = ++this.#serial
    menu.show('repository', { kind, editor })
    const reader = kind === 'shop' ? this.subscriptions.reader : this.reader
    const approval = kind === 'shop' ? undefined : this.#login?.approval
    this.#request = { kind, editor, layer: menu.layer, step: 'editing', reader, channels: library.channels, approval }
  }

  submit(editor, source) {
    const request = this.#request
    if (!this.#live(request) || request.step !== 'editing' || editor !== request.editor) return
    const { menu } = this.host
    try {
      const address = githubSource(source)
      check(address.url === source)
      if (request.kind === 'shop' && address.identity === githubSource(seed.source).identity) {
        check(menu.catalogChecks?.gallery)
        source = seed.source
        request.gallery = menu.catalogChecks.gallery
        request.galleryReader = menu.catalogChecks.reader
      }
    } catch {
      request.layer.invalid = true
      request.layer.editor = request.editor = ++this.#serial
      return this.host.present()
    }
    request.item = Object.freeze({ source, kind: request.kind })
    menu.back()
    this.#model(request, request.kind === 'shop' ? shopSource(source) :
      repositorySource(request.item, undefined, undefined, !!request.approval), 'source')
    this.host.present()
  }

  #registered(request) {
    const { software } = this.host.menu
    const { original, pending, installed, shared } = request
    if (!original) return
    check(software.detail(original)?.pending === pending && software.scan.current(original))
    if (shared) {
      check((software.scan.project(original) || software.scan.owned(original)) && original.binding === shared.binding &&
        !receipts(this.host.storage).has(original.id))
    } else check(receiptKey(installed) === original.direct)
  }

  update(original) {
    const { menu, library, storage } = this.host
    if (this.busy || this.#request || !this.#allowed(menu.layer) || menu.layer?.key !== 'updateItem' ||
        !original || menu.layer.item !== original || original.pin ||
        !(original.direct ? library.channels?.exchange : menu.software.scan.project(original) ||
          menu.software.scan.owned(original) && library.channels?.adopt && library.channels?.undoAdoption)) return
    try {
      const { pending, requires } = menu.software.detail(original)
      check(!requires && validNetwork(original.kind, pending?.network) && pending.commit !== original.commit)
      const installed = receipts(storage).get(original.id)
      const shared = original.direct ? undefined : menu.software.shared(original)
      check(original.direct ? installed?.channel === 'repository' : shared && !installed)
      const item = Object.freeze({ source: original.source, kind: original.kind })
      const approval = this.#login?.approval
      check(!original.privateSource || approval)
      const request = { original, pending, installed, shared, item, reader: this.reader, channels: library.channels, approval }
      this.#registered(request)
      this.#request = request
      this.#model(request, repositorySource(item, installed, shared, !!approval), 'source')
    } catch {
      menu.problem('Updates', 'Check the installed files and refresh the available updates.')
    }
  }

  action(key) {
    const { menu } = this.host
    const { layer } = menu
    if (this.busy || !layer || layer.focus !== key || !menu.items.some(row => row.key === key)) return
    if (layer.key === 'manual' && key === 'githubGame') return this.#begin('game')
    if (layer.key === 'profileSource' && key === 'githubProfile') return this.#begin('controller')
    if (layer.key === 'shops' && key === 'githubShop') return this.#begin('shop')
    const request = this.#request
    if (!this.#live(request) || layer.key !== 'repositoryReview') return
    if (request.step === 'review' && layer.model.check && key === layer.toggle) {
      layer.checked = !layer.checked
      layer.action = 'repoAccept-' + ++this.#serial
      return
    }
    const shop = request.kind === 'shop'
    if (key !== layer.action || !(request.step === 'source' || (request.step === 'review' && (shop || layer.checked)))) return
    const checking = request.step === 'source'
    this.#model(request, working(checking ? 'Checking the source…' : shop ? 'Verifying the catalog…' : 'Verifying and installing…',
      { label: request.item.source }), 'working')
    request.stop = new AbortController()
    const signals = [request.stop.signal, AbortSignal.timeout(120000)]
    if (request.approval) signals.push(request.approval)
    const signal = AbortSignal.any(signals)
    const active = () => !signal.aborted && this.#live(request)
    // A review and a transfer have distinct lifetimes. Reacquire access
    // only after the user confirms the exact source or package again.
    let requirement
    const start = async send => {
      check(active())
      const reader = send ? (entry, stop) => request.reader(entry, stop, send) : request.reader
      try {
        await this.#run(request, { reader, signal, active, reviewNetwork: true, authenticated: !!send }, checking)
      } catch (error) {
        if (error instanceof PackageRequirement) requirement = error.hint
        throw error
      }
    }
    const operation = request.approval ?
      this.#login.withRepository(request.item.source, request.approval, signal, start) : start()
    const work = operation.catch(() => {
      if (!this.#live(request)) return this.#dismiss(request)
      this.#dismiss(request, menu.storage.values.pendingExchange?.format === 2 ?
        'Keep the installation files. Review the interrupted installation in Settings → Updates.' :
        menu.storage.values.pendingExchange !== undefined ?
        'Keep both copies. Review the interrupted update in Settings → Updates.' :
        requirement ? requirement :
        signal.aborted ? 'The check timed out. Try again later.' : shop ?
          'Check the public shop URL, TeleOS-Shop.xml and saved subscriptions. Each repository can be added only once.' :
          request.approval ? 'Check your GitHub CLI login, repository visibility and any previously installed files.' :
          request.shared ? 'Couldn’t update. Check for local edits, extra files or a change to the repository.' :
          request.installed ?
          'Couldn’t update. Check the version, installed files and recovery folder.' :
          'Check the public URL, root declaration and library for an existing copy.')
    }).finally(() => {
      this.#work.delete(work)
      if (!this.#closed) this.host.present()
    })
    this.#work.add(work)
    this.finished = work
  }

  async #run(request, options, checking) {
    const { library, profiles, menu } = this.host
    const { installed, pending, item, shared } = request
    if (request.kind === 'shop') {
      const shops = request.gallery ?? this.subscriptions
      if (request.gallery) options.reader = request.galleryReader
      if (checking) {
        request.review = await shops.prepare(item.source, options)
        check(options.active())
        return this.#model(request, shopDetails(request.review, menu.home.shops), 'review')
      }
      const store = await shops.approve(request.review, options)
      this.#dismiss(request)
      if (menu.shops.changed('add', store.key)) this.host.toast('Shop added. Review each game before installing.')
      return
    }
    this.#registered(request)
    if (shared) {
      if (checking) {
        const { scan } = menu.software
        if (scan.owned(request.original)) {
          request.target = await ownedCopy(library, scan, request.original, shared, options.signal)
        } else request.project = await externalProject(library, scan, request.original, shared, options.signal)
      } else (request.target ?? request.project).current()
      options.shared = shared
    } else if (installed) {
      if (checking) request.target = await verifiedCopy(library, installed, options.signal)
      else request.target.current()
      options.upgrade = { installed }
    }
    if (checking) {
      const plan = await inspectRepository(item, options)
      const { release } = plan
      if (request.target) {
        request.target.current()
        check(pending.commit === release.commit && pending.version === (release.version ?? null) &&
          pending.policy === (release.policy ?? null) && pending.minimum === (release.minimum ?? null) &&
          pending.network === release.network)
      } else destination(library, release, undefined, request.project)
      const event = Object.freeze({ ...item, release, hostVersion: version, ...(shared && { shared }) })
      const review = reviewRepository(event, installed)
      check(options.active())
      Object.assign(request, { plan, event, review })
      return this.#model(request, repositoryDetails(plan, installed, request.target?.view, !!request.approval), 'review')
    }
    const { plan, event, review, target } = request
    if (!target) destination(library, plan.release, undefined, request.project)
    const result = await receiveRepository(item, plan, options)
    const services = { ...options, library, catalog: profiles.catalog, project: request.project,
      verify: () => { this.#registered(request); return options.active() },
      confirm: fresh => fresh.fingerprint === review.fingerprint && options.active() }
    const saved = target ? await replaceExport(result, event, installed, target, services) :
      await activateExport(result, event, services)
    request.stop = undefined
    this.#dismiss(request)
    if (shared && menu.layer?.key === 'updateItem') menu.layer.replacement = receiptKey(saved)
    if (saved.xmlOnly) {
      profiles.refresh()
      if (!target) {
        if (menu.layer?.key === 'profileSource') menu.back()
        menu.show('types')
        menu.point('profile-' + menu.home.profiles.findIndex(p => p.id === saved.id))
      }
    } else {
      const keep = menu.home.game?.id
      library.refresh()
      if (installed || shared) menu.realign(keep)
      else menu.shelf(saved.id)
    }
    this.host.toast(request.project ? 'Updated in MyCartridges. Your original project is unchanged.' :
      target ? 'Updated. The previous copy is in recovery.' :
      saved.xmlOnly ? 'Controller imported.' : 'Game installed.')
  }
}

module.exports = { RepositoryManager }
