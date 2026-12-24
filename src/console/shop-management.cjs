'use strict'
const { pickerOptions } = require('./profile-manager.cjs')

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

  constructor(host, library, choose, confirm) {
    this.host = host
    this.library = library
    this.choose = choose
    this.confirm = confirm
  }

  current(job) {
    const { profiles, navigation, menu } = this.host
    return this.#work === job && profiles.available(job.layer) && !profiles.busy &&
      navigation === job.navigation && job.layer.focus === job.focus && !menu.home.localShops.blocked
  }

  sync() {
    if (this.#work && !this.current(this.#work)) this.cancel()
  }

  cancel() {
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

  async action(effect) {
    const kind = actions.get(effect)
    const { host } = this
    const { menu, navigation, profiles } = host
    const { layer } = menu
    if (this.#work || !kind || !this.confirm || host.sheetOpen || !profiles.available(layer) ||
        layer?.key !== (kind === 'add' ? 'shops' : 'localShop') || layer.focus !== effect ||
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
