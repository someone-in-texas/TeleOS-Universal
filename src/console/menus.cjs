'use strict'
const { app, Menu } = require('electron')
const { templates, controlsAvailable, enabled, recent } = require('./commands.cjs')

class Menus {
  constructor(desktop) {
    this.host = desktop
  }

  sync() {
    const { menu, smoke, window, ending } = this.host
    if (ending) return
    const spec = templates(this.host)
    const signature = JSON.stringify(spec)
    if (signature === this.signature) return
    this.signature = signature
    const wire = items => items.map(item => {
      if (item.submenu) return { ...item, submenu: wire(item.submenu) }
      if (!item.id) return { ...item }
      return { ...item, click: () => this.host.run(() => this.perform(item.id)) }
    })
    this.main = Menu.buildFromTemplate(wire(spec.main))
    this.launcher = menu.mac ? Menu.buildFromTemplate(wire(spec.launch)) : this.main
    if (smoke) return
    if (menu.mac) {
      Menu.setApplicationMenu(this.main)
      app.dock.setMenu(this.launcher)
    } else window.setMenu(this.main)
  }

  async perform(key) {
    const host = this.host
    const { menu, window } = host
    if (key === 'showHome' || key === 'resume' || key.startsWith('play-')) {
      if (!controlsAvailable(host)) return
      if (key === 'resume' && !menu.suspended) return
      if (key.startsWith('play-') && !recent(menu).some(game => key === 'play-' + game.id)) return
      if (!host.smoke) {
        if (window.isMinimized()) window.restore()
        window.show()
        window.focus()
        host.active = window.isFocused()
      }
      if (!host.active) return
      if (host.log) {
        host.log.close()
        host.log = null
      }
      if (key === 'showHome') {
        if (menu.phase === 'playing') return host.home()
        menu.shelf()
        return host.present()
      }
      const id = key === 'resume' ? menu.suspendedID : key.slice('play-'.length)
      if (menu.phase === 'playing') {
        if (host.live?.revision.id === id) return
        await host.home()
      }
      if (controlsAvailable(host)) return host.play(undefined, id)
    }
    if (!enabled(host, key)) return
    return host.dispatch(key === 'closeWindow' ? 'quit' : key, false, true)
  }
}

module.exports = { Menus }
