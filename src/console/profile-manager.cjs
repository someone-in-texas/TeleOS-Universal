'use strict'
const { ProfileCatalog } = require('../input/catalog.cjs')
const { unused } = require('../runtime/library.cjs')

function pickerOptions(platform, game = false) {
  const properties = ['openFile']
  if (platform === 'darwin') properties.push('openDirectory', 'noResolveAliases')
  if (platform === 'win32') properties.push('dontAddToRecent')
  if (game) return { title: 'Add Game', properties, buttonLabel: 'Review',
    message: 'Choose a trusted cartridge.xml or its folder. The game stays in place.',
    filters: [{ name: 'cartridge.xml', extensions: ['xml'] }] }
  return { title: 'Import Controller', properties, buttonLabel: 'Review',
    message: 'Choose Controller.xml or its folder. Only the mapping will be copied.',
    filters: [{ name: 'Controller.xml', extensions: ['xml'] }] }
}

class ProfileManager {
  constructor(host, choose, reveal) {
    this.host = host
    this.choose = choose
    this.reveal = reveal
    this.catalog = new ProfileCatalog(host.storage, host.menu.home.profiles)
    this.refresh()
    this.startedWith = this.fingerprint()
  }

  fingerprint() {
    return this.host.menu.home.profiles.map(item => item.manifest).join(',')
  }

  refresh(result = this.catalog.refresh()) {
    Object.assign(this.host.menu.home, result)
    this.host.menu.profilesChanged = this.startedWith !== undefined && this.fingerprint() !== this.startedWith
  }

  available(layer) {
    const { menu, window, ready, active, ending, transitioning, log } = this.host
    return ready && active && !ending && !transitioning && !log && !window.isDestroyed() &&
      !window.isMinimized() && !window.isFullScreen() && menu.phase === 'home' &&
      !menu.desktopBlocked && menu.layer === layer &&
      (layer?.key !== 'settings' || menu.settingsPane === 'controllers')
  }

  sync() {
    const { menu } = this.host
    const layer = menu.layer
    if (layer?.key !== 'importReview') this.catalog.cancel()
    else if (!this.available(layer)) {
      this.catalog.cancel()
      menu.back()
    }
  }

  async action(effect) {
    const { menu, storage } = this.host
    const layer = menu.layer
    if (this.busy) return
    if (effect === 'refreshTypes' && layer?.key === 'types') {
      this.refresh()
      menu.point('refreshTypes')
      this.host.toast('Controller types refreshed')
      return
    }
    if (!this.available(layer)) return
    this.busy = true
    try {
      if (effect === 'installProfile' && layer?.key === 'importReview') {
        const result = this.catalog.install(layer.profile, () =>
          this.available(layer) && unused(storage, menu.home, layer.profile.id))
        this.refresh(result)
        menu.back()
        menu.show('types')
        menu.point('profile-' + result.profiles.findIndex(item => item.id === layer.profile.id))
        this.host.toast('Controller imported')
      } else if (layer?.key === 'types' && effect === 'openProfiles' && this.reveal) {
        const error = await this.reveal(storage.controllerFolder())
        if (error && this.available(layer)) throw new Error('Folder unavailable')
      } else if ((layer?.key === 'types' || menu.settingsPane === 'controllers') &&
          effect === 'importProfile' && this.choose) {
        const result = await this.choose(pickerOptions(process.platform))
        if (!this.available(layer) || !result || result.canceled || result.filePaths.length !== 1) return
        const profile = this.catalog.preview(result.filePaths[0])
        if (!unused(storage, menu.home, profile.id)) throw new Error('The package ID is in use')
        menu.show('importReview', { profile })
      }
    } catch {
      if (this.available(layer)) {
        if (layer.key === 'importReview') menu.back()
        this.refresh()
        menu.problem('Controller Types', effect === 'openProfiles' ? 'Couldn’t open MyControllers.' :
          'Check the profile, its name and any existing mappings. Choose a local Controller.xml up to 64 KiB.')
      }
    } finally {
      this.busy = false
    }
  }
}

module.exports = { ProfileManager, pickerOptions }
