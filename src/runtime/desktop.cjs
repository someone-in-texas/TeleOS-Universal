'use strict'
const { app, BaseWindow, dialog } = require('electron')
const { SaveProfile } = require('../saves/store.cjs')
const { openCartridge } = require('./cartridge.cjs')
const { GameSession } = require('./session.cjs')
const { createView } = require('./view.cjs')
const { logKey } = require('./reader.cjs')
const { LogOverlay } = require('./log-overlay.cjs')
const { fileDialogs, parentFocused } = require('../host/file-dialogs.cjs')

async function play(target, smoke, fail) {
  const cartridge = openCartridge(app.getAppPath(), target.id)
  const window = new BaseWindow({ title: cartridge.metadata.title + ' · TeleOS Universal',
    show: false, width: 1152, height: 680, minWidth: 850, minHeight: 510, backgroundColor: '#101924' })
  const view = createView(cartridge)
  const contents = view.webContents
  window.contentView.addChildView(view)
  const players = []
  let sheetOpen = false
  async function present(show) {
    sheetOpen = true
    try {
      const result = await show()
      if (await parentFocused(window)) return result
    } finally {
      sheetOpen = false
      if (!window.isDestroyed() && !window.isFocused()) await game.suspend()
    }
  }
  const profile = new SaveProfile(app.getPath('temp'))
  const game = new GameSession(contents, cartridge, {
    saves:profile.launch(cartridge,'bundle'),
    confirmSave:options => !smoke && !sheetOpen && window.isFocused() && !window.isFullScreen()
      ? present(() => dialog.showMessageBox(window, options)) : undefined,
    files: smoke ? null : fileDialogs(window, cartridge.metadata.title, () => !quitting && !log.reader, present),
    players: smoke ? count => players.push(count) : undefined,
    home: () => { if (!sheetOpen) window.minimize() },
    failure: fail
  })
  const restore = async () => {
    if (game.closing) return
    contents.focus()
    if (smoke || window.isFocused()) await game.resume()
  }
  const log = new LogOverlay(window, cartridge, { play: restore, dismiss: restore, failure: fail })
  const openLog = async () => {
    if (!cartridge.access.log || game.closing || log.reader) return
    await game.suspend()
    if (!game.closing) await log.open()
  }
  contents.on('before-input-event', (event, input) => {
    if (sheetOpen || game.editing || input.isComposing || logKey(input) !== 'toggle') return
    event.preventDefault()
    if (input.type === 'keyDown' && !input.isAutoRepeat) openLog().catch(fail)
  })
  const resize = () => {
    const [width, height] = window.getContentSize()
    view.setBounds({ x: 0, y: 0, width, height })
    log.resize()
  }
  resize()
  window.on('resize', resize)
  let quitting = false
  window.on('close', event => {
    event.preventDefault()
    if (quitting) return
    quitting = true
    log.close()
    game.close().then(() => window.destroy()).catch(fail)
  })
  window.once('closed', () => {
    log.close()
    game.close().finally(() => profile.close())
  })
  window.on('enter-full-screen', () => game.displayMode(true).catch(fail))
  window.on('leave-full-screen', () => game.displayMode(false).catch(fail))
  if (!smoke) {
    window.on('blur', () => { if (!sheetOpen) game.suspend().catch(fail) })
    window.on('focus', () => {
      if (!log.reader && !sheetOpen) game.resume().catch(fail)
    })
  }
  if (!smoke) {
    await game.load()
    if (quitting || game.closing || window.isDestroyed()) return
    window.show()
    contents.focus()
    return
  }
  const persistent = contents.session.isPersistent()
  const { retire } = require('../checks/renderer.cjs')
  const stage = require('../checks/progress.cjs').progress('game')
  let result
  try {
    stage('load')
    await game.load()
    result = await require('./verify.cjs').verify(game, players, {
      window, view, cartridge, log, openLog, stage, appDir: app.getAppPath(), target: target.id
    })
    stage('exit')
  } finally {
    quitting = true
    try {
      if (log.reader) await retire(log.reader.contents, () => log.close())
    } finally {
      await retire(contents, () => game.close())
    }
  }
  console.log('TELEOS_GAME ' + JSON.stringify({ ...result, target: target.id, persistent }))
  window.destroy()
}

module.exports = { play }
