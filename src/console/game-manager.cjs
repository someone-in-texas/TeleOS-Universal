'use strict'
const { isDeepStrictEqual } = require('node:util')
const { unused } = require('../runtime/library.cjs')
const { selectedFolder, locate } = require('../runtime/game-search.cjs')
const { projectFolder } = require('../packages/project.cjs')
const { check } = require('../packages/xml.cjs')
const { pickerOptions } = require('./profile-manager.cjs')

function folderOptions(platform) {
  const properties = ['openDirectory']
  if (platform === 'darwin') properties.push('noResolveAliases')
  if (platform === 'win32') properties.push('dontAddToRecent')
  return { title: 'Find Games in a Folder', properties, buttonLabel: 'Find Games',
    message: 'Look for cartridge.xml here or in the folders directly inside. Review one game at a time.' }
}

// Only a host picker can introduce a path. Home gets display metadata and
// a single-use action tied to the current layer, never the registration.
class GameManager {
  #pending
  #observed
  #sequence = 0

  constructor(host, choose, reveal) {
    this.host = host
    this.choose = choose
    this.reveal = reveal
  }

  available(layer) {
    const { profiles, sheetOpen, capture, gallery } = this.host
    return !sheetOpen && !profiles.busy && !capture.pending.size && !gallery.saving && profiles.available(layer)
  }

  canAdd(review, original) {
    const { menu, live, storage, library } = this.host
    // A reviewed update can coexist with its suspended predecessor. The
    // old document and revision persist until the player closes the game.
    if (live?.revision.id === review.id && !(live.revision.external && review.replacing)) return false
    if (review.personal && library.channels && library.channels.read(original) !== 'direct') return false
    return unused(storage, menu.home, review.id, true, original)
  }

  current(layer) {
    const request = this.#pending
    return request && layer === request.layer && this.available(layer) &&
      layer.action === request.action && layer.review === request.review &&
      (layer.key === 'localReview' || this.host.live?.revision.id !== request.review.id)
  }

  cancel() {
    this.#pending = undefined
    this.host.library.local.cancel()
  }

  sync() {
    const { menu } = this.host
    if (this.#observed !== menu.home.games) {
      menu.history.rememberRevisions(menu.home.games)
      this.#observed = menu.home.games
    }
    if (this.current(menu.layer)) return
    this.cancel()
    if (['localReview', 'forgetGame'].includes(menu.layer?.key)) menu.back()
    if (menu.layer?.key === 'foundGames' && !this.available(menu.layer)) menu.back()
  }

  review(path, expected, choice) {
    const { menu, library } = this.host
    const review = library.local.preview(path, choice)
    const original = review.personal ? projectFolder(path) : undefined
    check((!expected || review.id === expected) && this.canAdd(review, original))
    const action = 'installLocal-' + (++this.#sequence)
    menu.show('localReview', { review, action })
    this.#pending = { layer: menu.layer, review, action, original }
  }

  remove(id) {
    const { menu, library, live } = this.host
    check(id && id !== live?.revision.id && id !== menu.suspendedID)
    const game = menu.contextGame
    check(game?.id === id)
    const starter = menu.home.starter && id === menu.home.starterID && !game.external
    const record = starter ? require('../runtime/starter.cjs').removable(library) :
      library.local.records().find(item => item.id === id)
    check(record && (!starter || record.record.id === id))
    const review = Object.freeze(starter ? { id, title: game.title, starter } : { id, title: record.title })
    const action = 'confirmForget-' + (++this.#sequence)
    menu.show('forgetGame', { review, action })
    this.#pending = { layer: menu.layer, review, action, record: structuredClone(record) }
  }

  apply(layer) {
    const { menu, library, live } = this.host
    check(this.current(layer))
    const { review, record, original } = this.#pending
    if (layer.key === 'localReview') {
      library.local.approve(review, () => this.current(layer) && this.canAdd(review, original))
      this.cancel()
      library.refresh(live?.revision)
      menu.shelf(review.id)
      check(menu.home.game.id === review.id && !menu.home.missingGames.some(item => item.id === review.id))
      this.host.toast(live?.revision.id === review.id ? 'Close the game to use the new files' : 'Ready to play')
    } else {
      check(layer.key === 'forgetGame' && review.id !== menu.suspendedID)
      if (review.starter) {
        require('../runtime/starter.cjs').removeStarter(library, record)
      } else {
        check(isDeepStrictEqual(record, library.local.records().find(item => item.id === review.id)))
        library.local.forget(review.id)
      }
      this.cancel()
      library.refresh(live?.revision)
      menu.shelf()
      this.host.toast('Removed from the library. Files and saves are unchanged.')
    }
  }

  async action(effect) {
    const { menu, library } = this.host
    const layer = menu.layer
    if (this.busy || !layer || !this.available(layer)) return
    this.busy = true
    try {
      if (['chooseGame', 'chooseGames'].includes(effect) && layer.key === 'manual' && this.choose) {
        const collection = effect === 'chooseGames'
        const result = await this.choose(collection ? folderOptions(process.platform) : pickerOptions(process.platform, true))
        if (!this.available(layer) || !result || result.canceled || result.filePaths.length !== 1) return
        const path = result.filePaths[0]
        if (!collection) return this.review(path)
        const found = selectedFolder(path, library.local.library)
        if (!found.choices.length) {
          return menu.problem('No Games Found', 'Choose a folder with a cartridge.xml here or one level inside.')
        }
        if (found.direct) return this.review(locate(found.choices[0]), found.choices[0].id, found.choices[0])
        menu.show('foundGames', found)
      } else if (effect === 'selectFound' && layer.key === 'foundGames' && layer.focus.startsWith('found-')) {
        if (layer.personal) check(layer.choices === menu.home.pendingGames)
        const choice = layer.choices[Number(layer.focus.slice(6))]
        this.review(locate(choice), choice.id, choice)
      } else if (effect === 'revealGame' && layer.key === 'details' && this.reveal) {
        await this.reveal(library.manifest(menu.contextGame.id))
      } else if (layer.key === 'missingGame' && effect === 'reviewAgain') {
        this.review(library.local.folder(layer.id), layer.id)
      } else if (effect === 'forgetGame' && ['details', 'missingGame'].includes(layer.key)) {
        this.remove(layer.key === 'details' ? menu.contextGame.id : layer.id)
      } else if (effect === 'applyLocal' && this.current(layer)) {
        this.apply(layer)
      }
    } catch {
      this.cancel()
      if (this.available(menu.layer)) {
        if (['localReview', 'forgetGame'].includes(menu.layer?.key)) menu.back()
        const message = effect === 'revealGame' ? 'The game manifest is unavailable.' :
          effect === 'forgetGame' || layer.key === 'forgetGame' ? 'Couldn’t remove this game. Refresh All Games and try again.' :
            'Choose a game with a unique ID. Check its files for changes, links or missing resources.'
        menu.problem('Local Game', message)
      }
    } finally {
      this.busy = false
    }
  }
}

module.exports = { GameManager, folderOptions }
