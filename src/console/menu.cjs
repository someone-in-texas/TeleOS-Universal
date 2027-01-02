'use strict'
const { History, dateKey, summary, orders, validDay, shift } = require('./history.cjs')
const { describe, periodNames, statControls } = require('./panels.cjs')
const { Shortcuts, chordFor } = require('./shortcuts.cjs')
const { SettingsNavigation, nearestEnabled } = require('./settings.cjs')
const { noticeAction, panels: noticePanels } = require('./teleos-updates.cjs')
const { ShopPages } = require('./shop-pages.cjs')
const { shopReading } = require('./shop-panels.cjs')
const { shopKey } = require('./wishlist.cjs')

const slot = (name, index) => index === 0 ? name : name + '-' + index
const homeLimit = 20
const tools = ['controllers', 'gallery', 'stats', 'shop', 'settings', 'full']
const toggles = ['chimes', 'haptics', 'lights', 'tvScale', 'fullAtLaunch', 'reduced']
const clamp = (n, maximum) => Math.min(maximum, Math.max(0, n))
const cycle = (n, step, length) => (n + step + length) % length

function preferences(data) {
  const values = { music: 2, previousVolume: 2, chimes: true, haptics: true, lights: true,
    tvScale: true, fullAtLaunch: false, reduced: false }
  for (const key of toggles) {
    if (typeof data?.[key] === 'boolean') values[key] = data[key]
  }
  for (const key of ['music', 'previousVolume']) {
    const min = key === 'music' ? 0 : 1
    if (Number.isInteger(data?.[key]) && data[key] >= min && data[key] <= 5) values[key] = data[key]
  }
  return values
}

class ConsoleMenu {
  #power = 0
  #rowPositions = new WeakMap()
  #lastCover

  constructor(home, storage, target) {
    this.home = home.shops ? home : { ...home, shops: [] }
    this.storage = storage
    this.history = new History(storage)
    this.target = target
    this.mac = target.startsWith('macos-')
    this.settingsNav = new SettingsNavigation()
    this.settings = preferences(storage.values.settings)
    this.shortcuts = new Shortcuts(this.mac, storage.values.keyboardShortcuts)
    this.mutedShops = new Set(Array.isArray(storage.values.mutedShops) ?
      storage.values.mutedShops.filter(id => typeof id === 'string') : [])
    this.shops = new ShopPages(this)
    this.startShelf()
    this.lastTool = tools[0]
    this.full = false
    this.changing = false
    this.suspended = false
    this.order = 0
    this.layers = []
    this.phase = 'home'
    this.players = Array(4).fill(null)
    this.controllerMode = null
    this.toast = ''
    this.pad = false
    if (this.mac && !['mac', 'universal'].includes(storage.values.edition)) this.show('welcome')
  }

  startShelf() {
    this.#lastCover = undefined
    this.home.game = this.games[0]
    this.card = this.focus = this.home.game ? 'game' : 'add'
  }

  get layer() { return this.layers.at(-1) }
  get settingsRoot() { return this.layers[0]?.key === 'settings' ? this.layers[0] : undefined }
  get settingsPane() {
    if (this.layer?.key === 'settings') return this.settingsNav.onRail(this.layer) ? 'rail' : this.settingsNav.category.id
  }
  get inputContext() { return this.settingsPane ? 'settings-' + this.settingsPane : this.layer?.key }
  get games() { return this.history.shelf(this.home.games || (this.home.game ? [this.home.game] : [])) }
  covers(games) {
    const covers = games.slice(0, homeLimit)
    // Preserve Go To and Resume for games beyond the usual first twenty.
    if (this.#lastCover) {
      const index = games.findIndex(game => game.id === this.#lastCover)
      if (index >= homeLimit) covers[homeLimit - 1] = games[index]
    }
    return covers
  }
  get cards() {
    const count = this.games.length
    const keys = Array.from({ length: Math.min(count, homeLimit) }, (_, i) => slot('game', i))
    if (count > homeLimit) keys.push('allGames')
    return [...keys, 'add']
  }
  get onCover() { return this.card !== 'add' && this.card !== 'allGames' }
  get libraryGames() { return this.history.ordered(this.games, this.order) }
  get libraryRows() { return this.libraryGames.map((game, i) => ({ game, key: slot('libraryGame', i) })) }
  get suspended() { return !!this.suspendedID }
  set suspended(value) { this.suspendedID = value && this.home.game ? this.home.game.id : null }
  get pausedGame() { return this.games.find(game => game.id === this.suspendedID) }
  get contextGame() {
    const layer = this.layer
    if (layer?.key === 'library') {
      return this.libraryRows.find(row => layer.focus === row.key)?.game
    }
    if (layer?.gameID) return this.games.find(game => game.id === layer.gameID)
    if (this.browsing) {
      if (layer?.key === 'listing' && this.shops.selected?.kind === 'game') {
        return this.games.find(game => game.id === this.shops.selected.id)
      }
      return
    }
    if (this.onCover && !['add', 'manual', 'repository', 'repositoryReview', 'missingGame', 'foundGames',
      'localReview', 'forgetGame'].includes(layer?.key)) {
      return this.home.game
    }
  }
  get onTool() { return tools.includes(this.focus) }
  get desktopBlocked() { return this.pad || this.full || this.changing }
  get browsing() { return this.shops.active }
  get shop() { return this.shops.current }
  get shopTrack() { return this.shops.track }
  get shopMuted() {
    return this.mutedShops.has(shopKey(this.shop)) ||
      (!['local', 'public'].includes(this.shop.channel) && this.mutedShops.has(this.shop.id))
  }
  get recording() { return this.layer?.key === 'keys' && this.layer.recording }
  get rows() {
    if (this.layer?.key === 'stats') return statControls(this.layer)
    if (!this.layer) return []
    const rows = describe(this, this.layer).rows
    // The scrollable list can receive focus without becoming a fourth answer.
    return this.layer.key === 'packageChecks' && this.layer.request ? [{ key: 'checkSources' }, ...rows] : rows
  }

  get items() { return this.rows.filter(row => !row.disabled) }

  get noticeBadge() { return this.notices?.state.badge }

  view() {
    if (this.focus === 'consoleBadge' && !this.noticeBadge) this.focus = this.card
    const { entryHash, ...selected } = this.home.game || {}
    const game = this.home.game ? selected : null
    const games = this.games
    const cards = this.covers(games).map((title, i) => ({
      key: slot('game', i), title: title.title, cover: title.cover, suspended: this.suspendedID === title.id,
      minPlayers: title.minPlayers, maxPlayers: title.maxPlayers, ...this.history.status(title)
    }))
    const layer = this.layer
    const panel = layer ? { key: layer.key, ...describe(this, layer), focus: layer.focus } : null
    if (panel && this.settingsRoot) {
      const index = panel.rows?.findIndex(row => row.key === layer.focus)
      if (index >= 0) this.#rowPositions.set(layer, index)
      panel.settingsDepth = this.layers.length
    }
    const shopMusic = this.shopTrack && !this.shopMuted && this.shopTrack
    const shortcuts = Object.fromEntries(Object.keys(this.shortcuts.values).map(name =>
      [name, this.shortcuts.values[name] ? this.shortcuts.hint(name) : null]))
    return { phase: this.phase, card: this.card, cards, gameCount: games.length,
      focus: this.focus, game, suspended: this.suspended, full: this.full,
      browsing: this.browsing, shopMusic: shopMusic || null, shopNotice: this.shops.data.notice, shortcuts,
      consoleNotice: !layer && this.phase === 'home' && !this.changing ? this.noticeBadge : null,
      updateNotice: this.software?.badge || null, changing: this.changing,
      status: game && this.history.status(this.home.game), settings: this.settings, theme: this.home.media.has('Mark.png'),
      mac: this.mac, toast: this.toast, panel, pad: this.pad, players: this.players }
  }

  save() {
    this.storage.values.settings = this.settings
    this.storage.write()
  }

  show(key, fields = {}) {
    this.cancelRecording()
    this.toast = ''
    // Only a shop keeps its place under the close confirmation.
    // Cancel elsewhere returns to the existing Home selection.
    if ((key === 'confirmClose' || key === 'confirmSwitch') && !this.browsing) this.dismissPanels()
    // Keep the invoking screen out of the active stack. In particular a
    // background shop must not own the shoulders, audio or input here.
    if (key === 'settings') {
      const caller = this.settingsRoot?.caller ?? this.layers
      const shop = this.settingsRoot ? this.settingsRoot.shop : this.shops.bookmark()
      this.layers = [{ key, caller, shop, focus: this.settingsNav.key }]
      return
    }
    const parent = this.layers.findIndex(layer => layer.key === key)
    if (parent >= 0) this.layers.length = parent
    const layer = { key, ...fields }
    if (key === 'shops' && !layer.kind) Object.assign(layer, this.shops.managerSelection())
    if (key === 'stats') {
      const cursor = fields.cursor || dateKey(new Date())
      const filter = fields.filter || null
      Object.assign(layer, { cursor, filter, period: this.history.timeline(filter)[cursor] ? 0 : 1 })
    }
    this.layers.push(layer)
    layer.focus = key === 'welcome' ? 'continue' : this.items[0]?.key
    this.shops.start(layer)
  }

  openSetting(category, key) {
    this.show('settings')
    if (this.point('category-' + category) && this.point(key)) return this.activate(key)
  }

  problem(title, text) {
    this.phase = 'home'
    this.show('problem', { title, text })
  }

  displayMode(full, changing) {
    this.full = full
    this.changing = changing
    this.cancelRecording()
    if (changing && this.layer?.key === 'power') this.back()
    this.restoreFocus()
  }

  fallback(rows, index) {
    if (!this.settingsRoot) return rows.find(row => !row.disabled)?.key
    return nearestEnabled(rows, index >= 0 ? index : this.#rowPositions.get(this.layer) ?? 0)?.key
  }

  restoreFocus() {
    if (!this.layer || this.settingsNav.onRail(this.layer)) return
    // The current display switch is only disabled for the transition.
    // A second press must not land on the launch preference beside it.
    if (this.changing && this.layer.key === 'settings') return
    const rows = this.rows
    const at = rows.findIndex(row => row.key === this.layer.focus)
    if (at >= 0 && !rows[at].disabled) return
    this.layer.focus = this.fallback(rows, at)
  }

  selectCover(id) {
    const games = this.games
    const index = Math.max(0, games.findIndex(game => game.id === id))
    this.home.game = games[index]
    this.#lastCover = index >= homeLimit ? id : undefined
    this.card = games.length ? slot('game', Math.min(index, homeLimit - 1)) : 'add'
  }

  realign(id) {
    if (!this.onCover && this.cards.includes(this.card)) return
    this.selectCover(id)
    if (this.focus !== 'library' && !this.onTool) this.focus = this.card
  }

  prepareLog() {
    const key = this.layer?.key
    if (!key) return
    // The library action menu returns to Developer Log even when the
    // command came from the app menu with another row highlighted.
    if (key === 'libraryGame') this.point('log')
    else if (!['library', 'gameStats', 'listing'].includes(key)) this.dismissPanels()
  }

  dismissPanels() {
    this.shops.close()
    this.layers = []
  }

  homeShelf() {
    // The next Select should resume the suspended game even if a
    // different cover was selected before this panel opened.
    this.shelf(this.suspendedID || this.games[0]?.id)
  }

  shelf(id = this.home.game?.id) {
    this.dismissPanels()
    this.selectCover(id)
    this.focus = this.card
    this.phase = 'home'
  }

  back() {
    if (this.recording) return this.cancelRecording()
    if (this.layer?.key === 'order' && Number.isInteger(this.layer.source)) {
      return this.showOrder(this.layer.source)
    }
    if (this.layer?.key === 'welcome') this.chooseEdition('universal')
    if (this.layer?.key === 'settings' && !this.settingsNav.onRail(this.layer)) {
      this.layer.focus = this.settingsNav.key
      return
    }
    const first = ['player', 'paired'].includes(this.layer?.key) && !this.settingsRoot
    this.shops.leaving(this.layer)
    const child = this.layers.pop()
    if (child?.key === 'settings') {
      this.layers = child.caller
      if (child.shop) this.shops.restore(child.shop)
    }
    this.shops.sync()
    if (child?.key !== 'settings' && ['shopWishes', 'shop'].includes(this.layer?.key)) this.shops.start(this.layer)
    if (this.layer && first) this.layer.focus = this.items[0]?.key
    else this.restoreFocus()
  }

  showOrder(index, feedback) {
    this.show('order', { feedback })
    if (this.players[index]) this.point('seat-' + index)
  }

  controllersChanged(players, mode, lost) {
    // A waiting controller can take a vacated seat immediately. A drop
    // still changes the intended player even when all four seats stay full.
    const changed = lost >= 0 ? lost : players.findIndex((player, i) => !!player !== !!this.players[i])
    this.players = players
    this.controllerMode = mode
    if (!players.some(Boolean)) this.pad = false
    const layer = this.layer
    if (!layer) return
    if (layer.key === 'test' && (lost === layer.index || !players[layer.index])) this.back()
    if (layer.key === 'order' && changed >= 0) {
      const status = players[changed] ? ' connected.' : ' disconnected.'
      this.showOrder(undefined, 'Player ' + (changed + 1) + status)
    }
    this.restoreFocus()
  }

  chooseEdition(edition) {
    this.storage.values.edition = edition
    this.save()
  }

  point(key) {
    if (this.layer?.key === 'settings') return this.settingsNav.focus(this, key)
    if (this.layer) {
      if (!this.items.some(item => item.key === key)) return false
      this.layer.focus = key
      this.shops.point(this.layer, key)
    } else {
      const cards = this.cards
      if (cards.includes(key)) {
        this.card = key
        if (this.onCover) this.home.game = this.covers(this.games)[cards.indexOf(key)]
      } else if (key === 'library') {
        // Remember the row we left. A pointer can skip the shortcut
        // row entirely, even if it visited a tool earlier.
        if (this.focus !== key) this.lastTool = this.onTool ? this.focus : tools[0]
      } else if (key === 'consoleBadge') {
        if (!this.noticeBadge) return false
      } else if (!tools.includes(key) && key !== 'power') return false
      this.focus = key
    }
    return true
  }

  move(action) {
    if (this.layer) return this.movePanel(action)
    const available = this.pad ? tools.slice(0, -1) : tools
    const onCard = this.cards.includes(this.focus)
    const library = this.focus === 'library'
    if (this.focus === 'consoleBadge') {
      if (action === 'down' || !this.noticeBadge) this.point(this.card)
      else if (action === 'right' && this.pad) this.point('power')
      return
    }
    if (this.focus === 'power') {
      if (action === 'left' && this.noticeBadge) this.point('consoleBadge')
      if (action === 'down') this.point(this.card)
      return
    }
    if (!this.pad && onCard && action === 'up' && this.noticeBadge) {
      this.point('consoleBadge')
      return
    }
    if (this.pad && onCard && action === 'up') {
      this.point('power')
      return
    }
    const choices = onCard ? this.cards : available
    if (action === 'up') {
      this.point(library ? available.includes(this.lastTool) ? this.lastTool : available[0] : this.card)
    } else if (action === 'down') {
      this.point(onCard ? available[0] : 'library')
    } else if (!library) {
      this.point(choices[clamp(choices.indexOf(this.focus) + (action === 'left' ? -1 : 1), choices.length - 1)])
    }
  }

  // A new input method can disable the row under the pointer. A vertical
  // step starts there. Select must wait for a second press on a new row.
  recoverFocus(command) {
    if (this.settingsNav.onRail(this.layer)) return false
    const { layer, rows } = this
    const at = rows.findIndex(row => row.key === layer.focus)
    if (at >= 0 && !rows[at].disabled) return false
    const enabled = row => !row.disabled
    if (at >= 0 && (command === 'up' || command === 'down')) {
      const above = rows.slice(0, at).findLast(enabled)
      const below = rows.slice(at + 1).find(enabled)
      layer.focus = (command === 'up' ? above || below : below || above)?.key
      return true
    }
    layer.focus = this.fallback(rows, at)
    if (command === 'select') {
      // If the game disappeared, the log error has only a Back button.
      return !(layer.key === 'logError' && layer.focus === 'back')
    }
    return command === 'left' || command === 'right'
  }

  movePanel(action) {
    const layer = this.layer
    const delta = ['left', 'up'].includes(action) ? -1 : 1
    const horizontal = ['left', 'right'].includes(action)
    if (layer.key === 'keys') {
      const rows = this.items.filter(row => !row.auxiliary)
      const active = this.items.find(row => row.key === layer.focus)
      const key = active?.auxiliary || layer.focus
      const choices = horizontal ? this.items.filter(row => row.key === key || row.auxiliary === key) : rows
      const index = choices.findIndex(row => row.key === (horizontal ? layer.focus : key))
      layer.focus = choices[clamp(index + delta, choices.length - 1)].key
      return
    }
    if (layer.key === 'stats') {
      this.selectDate(shift(layer.cursor, delta * (horizontal ? 1 : 7)))
      return
    }
    if (this.browsing && this.shops.move(action)) return
    if (horizontal) {
      if (layer.key === 'library') return this.sort(delta)
      if (layer.focus === 'music') this.volume(clamp(this.settings.music + delta, 5))
      // Vertical lists reserve Left and Right for adjustable rows. In
      // particular, a side press must leave a confirmation on Cancel.
      return
    }
    const keys = this.items.map(item => item.key)
    layer.focus = keys[clamp(keys.indexOf(layer.focus) + delta, keys.length - 1)]
  }

  // The calendar owns the date. The right pane has a period strip and a
  // ranked list whose stable game IDs survive filtering and reordering.
  browseStats(command) {
    const layer = this.layer
    if (!layer.totals) {
      if (command !== 'select') return false
      layer.totals = true
    } else if (command === 'back') {
      layer.totals = false
      delete layer.rank
    } else if (command === 'left' || command === 'right') {
      layer.period = cycle(layer.period, command === 'right' ? 1 : -1, periodNames.length)
      delete layer.rank
    } else if (['up', 'down', 'select'].includes(command)) {
      const games = this.history.ranking(this.games, [layer.cursor, layer.cursor.slice(0, 7), ''][layer.period], layer.filter)
      const index = games.findIndex(game => game.id === layer.rank)
      if (command === 'select' && index >= 0) {
        layer.filter = layer.filter === layer.rank ? null : layer.rank
      } else if (command === 'up') {
        layer.rank = games[index - 1]?.id
      } else if (index + 1 < games.length) layer.rank = games[index + 1].id
    } else {
      if (['close', 'today'].includes(command)) layer.totals = false
      if (['previous', 'next', 'details', 'today', 'close'].includes(command)) delete layer.rank
      return false
    }
    return true
  }

  selectDate(cursor, period = 0) {
    if (this.layer?.key === 'stats' && validDay(cursor)) Object.assign(this.layer, { cursor, period })
  }

  sort(delta) {
    this.order = cycle(this.order, delta, orders.length)
    this.layer.focus = this.items[0]?.key
  }

  volume(value) {
    if (value) this.settings.previousVolume = value
    this.settings.music = value
    this.save()
  }

  toggleShopMusic() {
    if (!this.shopTrack) return
    if (!this.settings.music) return 'mutedHome'
    const muted = this.shopMuted
    if (!['local', 'public'].includes(this.shop.channel)) this.mutedShops.delete(this.shop.id)
    if (muted) this.mutedShops.delete(shopKey(this.shop))
    else this.mutedShops.add(shopKey(this.shop))
    this.storage.values.mutedShops = [...this.mutedShops].sort()
    this.storage.write()
    return muted ? 'shopMusicOn' : 'shopMusicOff'
  }

  cancelRecording() {
    if (this.layer?.key !== 'keys') return
    delete this.layer.recording
    delete this.layer.error
  }

  updateShortcut(action, error) {
    this.layer.focus = 'bind-' + action
    if (error) {
      this.layer.recording = action
      this.layer.error = error
      return
    }
    this.cancelRecording()
    const overrides = this.shortcuts.overrides()
    if (Object.keys(overrides).length) this.storage.values.keyboardShortcuts = overrides
    else delete this.storage.values.keyboardShortcuts
    this.storage.write()
  }

  record(input) {
    const action = this.recording
    if (!action || input.isAutoRepeat || /^(Meta|Control|Alt|Shift)(Left|Right)$/.test(input.code)) return
    if (input.code === 'Escape') return this.cancelRecording()
    const clear = ['Backspace', 'Delete'].includes(input.code) &&
      !input.meta && !input.control && !input.alt && !input.shift
    this.updateShortcut(action, this.shortcuts.assign(action, clear ? null : chordFor(input, this.mac)))
  }

  activate(key) {
    const layer = this.layer
    if (this.settingsNav.onRail(layer) && key === layer.focus) {
      this.settingsNav.move(this, 'select')
      return
    }
    if (layer && !this.items.some(item => item.key === key)) return
    if (!layer && key === 'consoleBadge') {
      if (this.noticeBadge) this.show('teleosOffer')
      return
    }
    if (layer?.key === 'packageChecks' && key === 'checkSources') return
    if (layer?.key === 'updates' && this.notices && key === 'noticeAutomatic') return noticeAction(this, key)
    if (noticePanels.has(layer?.key) && key.startsWith('notice')) return noticeAction(this, key)
    if (layer?.key === 'about' && key === 'compatibility') return 'compatibility'
    if (layer?.key === 'compatibility') return { type: 'compatibility', key }
    if (layer?.key === 'saves' && key !== 'back') return { type:'saves', key }
    if (layer && key.startsWith('saves-')) {
      const section = key.slice(6)
      return { type:'saves', section, id:section === 'game' ? this.contextGame.id : undefined }
    }
    if ((layer?.key === 'manual' && key === 'githubGame') ||
        (layer?.key === 'shops' && key === 'githubShop') ||
        (layer?.key === 'profileSource' && key === 'githubProfile') ||
        (layer?.key === 'repositoryReview' && key.startsWith('repo'))) return { type: 'repository', key }
    if (['shops', 'packageReview', 'listing'].includes(layer?.key) && key.startsWith('pkg')) {
      return { type: 'package', key }
    }
    if (['updates', 'updateItem', 'updateReview', 'packageChecks'].includes(layer?.key) && key.startsWith('upd')) {
      return { type: 'update', key }
    }
    if (['catalogChecks', 'catalogReview', 'listing'].includes(layer?.key) && key.startsWith('catalog')) {
      return { type: 'catalog', key }
    }
    if (layer?.key === 'keys') {
      if (key === 'restoreShortcuts') {
        this.shortcuts.resetAll()
        return this.updateShortcut('home')
      }
      const [op, name] = key.split('-')
      if (op === 'bind') {
        this.cancelRecording()
        layer.recording = name
        return
      }
      if (op === 'clear') return this.updateShortcut(name, this.shortcuts.assign(name, null))
      if (op === 'reset') return this.updateShortcut(name, this.shortcuts.restore(name))
    }
    if (toggles.includes(key)) {
      this.settings[key] = !this.settings[key]
      this.save()
      return 'settings'
    }
    if (layer?.key === 'consoleLog' && key.startsWith('release-')) return
    if (key.startsWith('profile-')) return this.show('profile', { index: Number(key.slice(8)) })
    if (key.startsWith('player-')) {
      const index = Number(key.slice(7))
      return this.players[index] ? this.show('player', { index }) : { type: 'wireless', key: 'join' }
    }
    if (key === 'paired') {
      this.show('paired')
      return { type: 'wireless', key: 'refreshPairs' }
    }
    if (['search', 'refreshPairs', 'bluetooth'].includes(key) || key.startsWith('pair-')) {
      return { type: 'wireless', key }
    }
    if (layer?.key === 'player' && (key.startsWith('light-') || key.startsWith('sleep-'))) {
      return { type: 'control', index: layer.index, key }
    }
    if (key.startsWith('seat-')) {
      const index = Number(key.slice(5))
      if (Number.isInteger(layer.source)) return { type: 'reorder', from: layer.source, to: index }
      this.show('order', { source: index })
      this.point('seat-' + (index === 0 ? 1 : 0))
      return
    }
    if (layer?.key === 'shopCollections' && key.startsWith('collection-')) {
      this.back()
      return this.shops.shelf(Number(key.slice(11)))
    }
    if (key.startsWith('item-')) return this.shops.open(Number(key.slice(5)))
    if (key.startsWith('store-')) return this.shops.browse(Number(key.slice(6)))
    if (key.startsWith('openStore-')) return this.shops.browse(Number(key.slice(10)))
    if (layer?.key === 'shopReview' && key === layer.review.key) return 'installShop'
    if (layer?.key === 'power' && key === layer.action) return 'powerOff'
    if (layer?.key === 'gameAccess' && [layer.action, layer.offline].includes(key)) {
      return { type: 'gameAccess', key }
    }
    if (layer?.key === 'trustReview' && key === layer.action) return 'confirmTrust'
    if (['localReview', 'forgetGame'].includes(layer?.key) && key === layer.action) return 'applyLocal'
    if (layer?.key === 'foundGames' && key.startsWith('found-')) return 'selectFound'
    if (layer?.key === 'manual' && key.startsWith('missing-')) {
      const item = this.home.missingGames[Number(key.slice(8))]
      if (item) return this.show('missingGame', item)
      return
    }
    if (layer?.key === 'logError' && (key === 'log' || key === 'play')) {
      const selected = this.contextGame
      this.back()
      if (selected?.hasLog && this.contextGame === selected) return key
      return
    }
    if (layer?.key === 'library' && key.startsWith('libraryGame') && this.contextGame) {
      return this.show('libraryGame', { gameID: this.contextGame.id })
    }
    if (!layer && key === 'allGames') {
      if (this.games.length > homeLimit) {
        this.show('library')
        this.point(slot('libraryGame', homeLimit - 1))
      }
      return
    }
    if (!layer && key === 'power') {
      if (!this.pad && !this.suspended) return 'powerOff'
      return this.show('power', { controller: this.pad, action: 'confirmPower-' + (++this.#power),
        selectAfter: performance.now() + 300 })
    }
    if (!layer && this.cards.includes(key) && key !== 'add') return 'play'
    if (key === 'shop' || (this.pad && key === 'add')) {
      this.dismissPanels()
      this.point('shop')
      return this.show('shop')
    }
    switch (key) {
      case 'website':
        if (!this.desktopBlocked && (layer?.key === 'about' ||
            (layer?.key === 'settings' && this.settingsPane === 'help'))) return 'website'
        return
      case 'getMac':
        if (!this.mac) return
        if (layer.key === 'welcome') {
          this.chooseEdition('mac')
          this.layers.pop()
        }
        return 'mac'
      case 'continue': return this.back()
      case 'test': return this.show('test', { index: layer.index })
      case 'play': return 'play'
      case 'close': return this.show('confirmClose')
      case 'confirmClose': return 'close'
      case 'confirmSwitch': return 'switch'
      case 'confirmQuit': return 'quit'
      case 'home': return this.shelf()
      case 'go': return this.shelf(this.contextGame?.id)
      case 'gameStats': return this.show('gameStats', { gameID: this.contextGame.id })
      case 'log': return 'log'
      case 'back': return this.back()
      case 'reviewGames':
        if (this.desktopBlocked || !this.home.pendingGames?.length) return
        return this.show('foundGames', { choices: this.home.pendingGames, personal: true })
      case 'refresh': return 'refresh'
      case 'refreshTypes':
      case 'chooseGame':
      case 'chooseGames':
      case 'revealGame':
      case 'reviewAgain':
      case 'forgetGame':
      case 'reviewShop':
      case 'site':
      case 'addLocalShop':
      case 'refreshLocalShop':
      case 'removeLocalShop':
      case 'removePublicShop':
      case 'removeGallery':
      case 'gameTrust':
      case 'installProfile':
      case 'openProfiles': return key
      case 'importProfile': return this.show('profileSource')
      case 'chooseProfile':
        if (layer?.key !== 'profileSource') return
        this.back()
        return 'importProfile'
      case 'profileIssues': return this.show('profileIssues')
      case 'full': return this.pad ? undefined : 'full'
      case 'mark':
        this.history.markUnread(this.home.game)
        this.back()
        return 'marked'
      case 'music': return this.volume((this.settings.music + 1) % 6)
      case 'shopMute': return this.toggleShopMusic()
      case 'gameCalendar':
        return this.show('stats', { filter: this.contextGame.id,
          cursor: summary(this.history.entry(this.contextGame)).peak })
      case 'period':
        layer.period = cycle(layer.period, 1, periodNames.length)
        return
      case 'filter': {
        const keys = [null, ...this.history.filters(this.games).map(item => item.id)]
        layer.filter = keys[cycle(keys.indexOf(layer.filter), 1, keys.length)]
        return
      }
      case 'today': return this.selectDate(dateKey(new Date()))
      case 'shops': return this.show('shops')
      case 'enterShop': return this.shops.browse(this.shops.index)
      case 'openManager': return this.show('shops')
      case 'sourceChanges': return this.shops.changes()
      case 'checkShop': return this.shops.refresh()
      case 'notifications':
        this.shops.save(() => this.shops.data.notifications(this.shop))
        return
      case 'markShop':
        this.shops.save(() => this.shops.data.mark(this.shop))
        return
      case 'wishlist': return this.shops.wishes()
      case 'shopAbout':
      case 'shopLog': {
        const pages = shopReading(this, key)
        if (!pages.length) return
        const heading = key === 'shopLog' ? 'Developer log' : undefined
        return this.show('shopAbout', { heading, page: 0, count: pages.length, pages })
      }
      default: return this.show(key)
    }
  }

  action(command, pad = false, fromMenu = false) {
    if (this.changing) return
    if (this.recording && !(pad && command === 'home')) {
      if (['back', 'home', 'click-bind-' + this.recording].includes(command)) return this.cancelRecording()
      // Explicit clicks on the recorder controls still work. Never let
      // hover, key repeats or controller navigation change the target.
      if (!pad && command.startsWith('click-')) {
        const key = command.slice(6)
        if (this.point(key)) return this.activate(key)
      }
      return
    }
    this.pad = pad
    if (this.layer?.key === 'packagePad') return this.back()
    if (pad && ['importReview', 'shopReview', 'trustReview', 'catalogReview', 'packageReview', 'updateReview',
      'foundGames', 'localReview', 'forgetGame', 'repository', 'repositoryReview', 'profileSource'].includes(this.layer?.key)) {
      return this.back()
    }
    if (this.phase !== 'home') {
      if (this.phase === 'loading' && ['home', 'back'].includes(command)) return 'cancel'
      return
    }
    const layer = this.layer
    // The hub suppresses held inputs on entry. Ignore rapid follow-up
    // presses too, including a second press on the default Cancel button.
    if (pad && command === 'select' && layer?.key === 'power' && layer.controller &&
        performance.now() < layer.selectAfter) {
      layer.selectAfter = performance.now() + 300
      return
    }
    if (layer?.key === 'saves') {
      if (command === 'back' || command === 'left') return {type:'saves',back:true}
      if (command === 'right' && !this.items.find(row => row.key === layer.focus)?.desktopOnly) {
        return this.activate(layer.focus)
      }
      if (command === 'next' || command === 'previous') {
        const index = this.items.findIndex(row => row.key === layer.focus)
        const step = command === 'next' ? 5 : -5
        layer.focus = this.items[clamp(index+step,this.items.length-1)].key
        return
      }
    }
    if (layer?.key === 'logError') {
      if (command === 'home') return this.back()
      if (command === 'log' || command === 'details') return this.activate('log')
    }
    if (!layer && !pad && ['wheelNext', 'wheelPrevious'].includes(command)) {
      const cards = this.cards
      const index = cards.indexOf(this.card) + (command === 'wheelNext' ? 1 : -1)
      this.point(cards[clamp(index, cards.length - 1)])
      return
    }
    const tool = layer && this.shops.toolbar(command)
    if (tool) return tool === true ? undefined : tool
    if (layer && this.recoverFocus(command)) return command === 'select' ? 'refocus' : undefined
    if (layer?.key === 'stats') {
      if (!pad) {
        layer.totals = false
        delete layer.rank
      } else if (this.browseStats(command)) return
    }
    if (layer?.key === 'stats' && /^day-\d{1,2}$/.test(command)) {
      const dates = describe(this, layer).calendar.data
      this.selectDate(dates[Number(command.slice(4))]?.key)
      return
    }
    if (layer?.key === 'stats' && /^period-[012]$/.test(command)) {
      layer.period = Number(command.at(-1))
      return
    }
    if (layer?.key === 'stats' && /^rank-\d{1,6}$/.test(command)) {
      const index = Number(command.slice(5))
      if (describe(this, layer).calendar.ranking.some(entry => entry.index === index)) {
        const item = this.history.filters(this.games)[index]
        layer.filter = layer.filter === item.id ? null : item.id
      }
      return
    }
    if (layer?.key === 'browseShop' && /^shelf-\d{1,3}$/.test(command)) {
      const index = Number(command.slice(6))
      const shelves = this.shops.shelves
      if (shelves[index]) this.shops.shelf(index, shelves)
      return
    }
    if (command.startsWith('hover-')) {
      // Moving a pointer across an answer must not change what Enter approves.
      if (layer?.key === 'packageChecks' && command !== 'hover-checkSources') return
      this.point(command.slice(6))
      return
    }
    if (command.startsWith('click-')) {
      const key = command.slice(6)
      if (!pad && layer?.key === 'settings' && key === 'exitSettings') {
        layer.focus = this.settingsNav.key
        return this.back()
      }
      if (!pad && layer?.key === 'settings' && (key === 'quieter' || key === 'louder')) {
        if (this.point('music')) this.movePanel(key === 'quieter' ? 'left' : 'right')
        return
      }
      if (key === 'consoleBadge' && !layer && !pad && this.noticeBadge) return this.show('teleosOffer')
      if (key === 'updateBadge' && !layer && !pad && this.software?.badge) {
        return this.openSetting('updates', 'updates')
      }
      if (key === 'shopMute' && !pad && ['browseShop', 'listing', 'shopPreview', 'shopAbout'].includes(layer?.key)) {
        return this.toggleShopMusic()
      }
      if (!pad && this.shops.shopClick(key)) return
      if (this.point(key)) return this.activate(key)
      return
    }
    // A controller cannot focus the display button. Move off it before
    // opening Details or Close so Back restores an enabled shortcut.
    if (pad && !layer && this.focus === 'full' && command !== 'home') {
      this.point('settings')
      if (['select', 'left', 'right', 'previous', 'next'].includes(command)) return
    }
    if (layer?.key === 'consoleLog' && command !== 'home') {
      if (command === 'select' || command === 'back') return this.back()
      const steps = new Map([['left', -1], ['up', -1], ['right', 1], ['down', 1], ['previous', -5], ['next', 5]])
      if (steps.has(command)) {
        const rows = this.items
        const index = rows.findIndex(row => row.key === layer.focus)
        layer.focus = rows[clamp(index + steps.get(command), rows.length - 1)].key
      }
      return
    }
    if (layer?.key === 'settings' && ['up', 'down', 'left', 'right', 'previous', 'next', 'select'].includes(command)
        && this.settingsNav.move(this, command)) return
    if (['up', 'down', 'left', 'right'].includes(command)) return this.move(command)
    if (command === 'select') {
      if (layer?.key === 'stats') return this.activate('period')
      return this.activate(layer?.focus || this.focus)
    }
    if (command === 'back') {
      if (layer) return this.back()
      if (this.focus === 'library') return this.move('up')
      if (!this.cards.includes(this.focus)) { this.point(this.card); return }
      if (this.suspended) return this.contextGame?.id === this.suspendedID ? 'play' : 'resume'
      this.point('game')
      return
    }
    if (layer?.key === 'welcome') return
    if (command === 'shopMute' || (command === 'close' && ['shop', 'listing'].includes(layer?.key))) {
      return this.toggleShopMusic()
    }
    if (command === 'home') {
      if (!layer && this.suspended) return this.contextGame?.id === this.suspendedID ? 'play' : 'resume'
      return this.homeShelf()
    }
    if (layer?.key === 'stats') {
      if (command === 'today' || command === 'close') return this.activate('today')
      if (command === 'details') return this.activate('filter')
      if (['previous', 'next'].includes(command)) {
        this.selectDate(shift(layer.cursor, 0, command === 'next' ? 1 : -1), 1)
      }
      return
    }
    if (this.browsing && this.shops.shortcut(command)) return
    if (layer?.key === 'library' && ['next', 'previous'].includes(command)) {
      return this.movePanel(command === 'next' ? 'right' : 'left')
    }
    if (command === 'log' && layer?.key !== 'gameAccess' && this.contextGame?.hasLog) return 'log'
    if (layer) return
    if (command === 'close' && this.suspended) return this.show('confirmClose')
    if (command === 'mute') return this.volume(this.settings.music ? 0 : this.settings.previousVolume)
    if (command === 'power') return this.activate(command)
    if (/^gameDetails(?:-[1-9]\d{0,2})?$/.test(command)) {
      if (this.point(command.replace('gameDetails', 'game'))) return this.show('details')
      return
    }
    if (command === 'details' && this.onCover) return this.show('details')
    if (['refresh', 'full'].includes(command) && !pad) return command
    if (['controllers', 'stats', 'settings', 'gallery', 'shop', 'library', 'add'].includes(command)) {
      // C, S and V select a Home shortcut. G and application menu
      // commands instead open a panel over the current selection.
      if (!fromMenu && ['controllers', 'stats', 'gallery'].includes(command)) this.point(command)
      return this.activate(command)
    }
    if (['next', 'previous'].includes(command)) this.move(command === 'next' ? 'right' : 'left')
  }
}

module.exports = { ConsoleMenu, tools, preferences }
