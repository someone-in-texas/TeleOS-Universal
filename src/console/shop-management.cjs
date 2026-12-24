'use strict'
const { pickerOptions } = require('./profile-manager.cjs')
const { developerSite, sitePrompt } = require('./developer-site.cjs')
const { seed } = require('../packages/gallery.cjs')
const { shopKey } = require('./wishlist.cjs')

const actions = new Map([
  ['addLocalShop', 'add'], ['refreshLocalShop', 'refresh'], ['removeLocalShop', 'remove']
])

function options(platform) {
  return { title: 'Add Local Shop', properties: pickerOptions(platform).properties, buttonLabel: 'Review',
    message: 'Choose TeleOS-Shop.xml or its folder. The project stays in place.',
    filters: [{ name: 'TeleOS-Shop.xml', extensions: ['xml'] }] }
}

// Folder paths belong only to the native sheet, outside the renderer and
// any catalog artwork. Every new local subscription starts without trust.
function confirmation(review) {
  const { kind, name, folder, id, publisher, version, listings, policy, duplicate } = review
  const label = kind === 'add' ? 'Add Shop' : kind === 'refresh' ? 'Use Reviewed Files' : 'Remove Shop'
  const lines = [folder, '', name + '  ·  v' + version, id]
  if (kind === 'remove') {
    lines.push('', 'Installed games, controllers, saves, bookmarks and local project files will stay on this computer.')
  } else {
    lines.push(publisher, listings + (listings === 1 ? ' listing' : ' listings') + '  ·  ' + policy + ' policy')
    if (duplicate) lines.push('Another shop uses this ID. These subscriptions stay separate.')
    lines.push('', 'Only add projects you recognize. TeleOS will read the local files again when you reopen it. ' +
      'Repository listings stay offline. This grants no installation permissions.')
  }
  return { type: 'question', message: label + '?', detail: lines.join('\n'), buttons: ['Cancel', label],
    defaultId: 0, cancelId: 0, noLink: true }
}

class ShopManagement {
  #work

  constructor(host, library, choose, confirm, external) {
    this.host = host
    this.library = library
    this.choose = choose
    this.confirm = confirm
    this.external = external
  }

  current(job) {
    const { profiles, navigation, menu } = this.host
    return this.#work === job && profiles.available(job.layer) && !profiles.busy &&
      navigation === job.navigation && job.layer.focus === job.focus &&
      (job.gallery || !(job.remote ? menu.home.publicShops?.blocked : menu.home.localShops.blocked))
  }

  sync() {
    if (this.#work && !this.current(this.#work)) this.cancel()
  }

  cancel() {
    this.#work?.controller?.abort()
    this.#work = undefined
    this.library.cancel()
  }

  close() {
    this.cancel()
    this.checking?.abort()
    this.library.close()
  }

  async check(shop) {
    const { host } = this
    const { navigation } = host
    const current = () => !host.ending && host.active && !host.transitioning &&
      navigation === host.navigation && shop === host.menu.shops.localSelection
    if (this.checking || !current()) return
    const controller = this.checking = new AbortController()
    try {
      await this.library.check(shop, controller.signal)
      if (current()) host.toast('Local catalog checked')
    } catch {
      if (current()) host.toast('Check the project in Manage Shops.')
    } finally {
      this.checking = null
    }
  }

  async visit() {
    const { host, external } = this
    const { menu, navigation, profiles } = host
    const { layer, shops } = menu
    if (this.#work || !this.confirm || !external || host.sheetOpen || layer?.key !== 'listing' ||
        layer.focus !== 'site' || !profiles.available(layer) || !menu.items.some(row => row.key === 'site')) return
    const { current: shop, selected: item } = shops
    const site = developerSite(item)
    if (!site || !['local', 'included', 'example', 'public'].includes(shop?.channel)) return
    const job = this.#work = { layer, focus: 'site', navigation, controller: new AbortController(),
      remote: shop.channel === 'public' }
    const active = () => this.current(job) && !host.sheetOpen && shops.current === shop &&
      shops.selected === item && shops.detail === layer && site.url === item.access?.url &&
      site.type === item.access?.type && menu.items.some(row => row.key === 'site')
    const verify = async () => {
      if (shop.channel === 'local') await this.library.check(shop, job.controller.signal)
      else if (job.remote) this.library.public.store(shop.key).check(shop)
    }
    try {
      if (!active()) return
      await verify()
      if (!active()) return
      const choice = (await this.confirm(sitePrompt(site)))?.response
      if (!active() || (choice !== 1 && !(choice === 2 && site.browser))) return
      await verify()
      if (!active()) return
      // A renderer action can only request the native confirmation.
      // Consume it before handing off the exact host-selected address.
      this.#work = undefined
      try {
        if (choice === 1) {
          external.copy(site.url)
          host.toast('Developer address copied')
        } else await external.open(site.browser)
      } catch { host.toast('Developer site unavailable. Check the address in About.') }
    } catch {
      if (active()) menu.problem('Check the developer site', 'Refresh the shop and review the listing again.')
    } finally {
      if (this.#work === job) this.cancel()
    }
  }

  async removePublic(effect) {
    const { host, library } = this
    const { menu, navigation, profiles } = host
    const { layer } = menu
    const gallery = effect === 'removeGallery'
    if (this.#work || !this.confirm || host.sheetOpen || layer?.key !== 'shops' ||
        layer.kind !== (gallery ? 'gallery' : 'public') ||
        layer.focus !== effect || !profiles.available(layer) || !menu.items.some(row => row.key === effect)) return
    const store = gallery ? menu.catalogChecks?.gallery : library.public.store(layer.source)
    if (!(gallery ? store?.registered : store?.revision) || store.working) return
    const { shop, revision } = store
    const key = gallery ? shopKey(seed) : store.key
    const details = gallery ? { name: 'Game Gallery', ...seed } : revision
    const job = this.#work = { layer, navigation, focus: layer.focus, gallery, remote: true }
    const active = () => this.current(job) && !host.sheetOpen && !store.working && store.revision === revision &&
      store.shop === shop && (!gallery || (store.registered && menu.shops.gallery === shop)) &&
      !menu.catalogChecks?.busy && !menu.packages?.busy && !menu.repositories?.busy && !menu.software?.busy
    try {
      if (!active()) return
      const answer = await this.confirm({ type: 'question', message: 'Remove this shop?',
        detail: [details.name, details.source, details.id, '',
          'Trust, pad approvals and automatic checks will be cleared. Installed games and controllers stay in ' +
          'your library with their saves. Updates from this shop pause.'].join('\n'),
        buttons: ['Cancel', 'Remove Shop'], defaultId: 0, cancelId: 0, noLink: true })
      if (!active() || answer?.response !== 1) return
      if (gallery) store.remove(shop)
      else library.public.remove(store)
      menu.catalogChecks?.previews.clear()
      this.#work = undefined
      if (menu.shops.changed('remove', key)) host.toast('Shop removed. Installed packages are unchanged.')
    } catch {
      if (active()) menu.problem('Couldn’t remove the shop', 'Check the saved subscriptions and try again.')
    } finally {
      if (this.#work === job) this.cancel()
    }
  }

  async action(effect) {
    if (effect === 'site') return this.visit()
    if (effect === 'removePublicShop' || effect === 'removeGallery') return this.removePublic(effect)
    const kind = actions.get(effect)
    const { host } = this
    const { menu, navigation, profiles } = host
    const { layer } = menu
    const manager = layer?.key === 'shops' && (kind === 'add' || layer.kind === 'local')
    const shelf = layer?.key === 'localShop' && layer.fromShelf && kind === 'refresh'
    if (this.#work || !kind || !this.confirm || host.sheetOpen || !profiles.available(layer) ||
        !(manager || shelf) || layer.focus !== effect ||
        !menu.items.some(row => row.key === effect)) return
    const job = this.#work = { layer, navigation, focus: layer.focus }
    const active = () => this.current(job) && !host.sheetOpen
    try {
      if (!active()) return
      let value = layer.source
      if (kind === 'add') {
        const result = await this.choose?.(options(process.platform))
        if (!active() || !result || result.canceled || result.filePaths?.length !== 1) return
        value = result.filePaths[0]
      }
      host.toast('Checking local shop…')
      host.present()
      const review = await this.library.prepare(kind, value)
      if (!active()) return
      host.toast('')
      const answer = await this.confirm(confirmation(review))
      if (!active() || answer?.response !== 1) return
      await this.library.approve(review, active)
      this.#work = undefined
      if (!menu.shops.changed(kind, review.key)) {
        host.toast('Shop saved. Check the notification preferences.')
        return
      }
      host.toast(kind === 'remove' ? 'Shop removed. Installed packages are unchanged.' :
        kind === 'refresh' ? 'Local shop refreshed' : 'Local shop added')
    } catch {
      if (!active()) return
      menu.problem('Shop unavailable', kind === 'remove' ? 'Check your saved subscriptions and try again.' :
        'Check the project, catalog version, files and saved subscriptions. Each folder can be added only once.')
    } finally {
      if (this.#work === job) this.cancel()
    }
  }
}

module.exports = { ShopManagement, options, confirmation }
