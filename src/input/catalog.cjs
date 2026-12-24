'use strict'
const path = require('node:path')
const { info, local, directory, folders, readDirect, portable, installManifest } = require('../packages/files.cjs')
const { personalProfile } = require('./manifest.cjs')
const { installed } = require('../packages/installed.cjs')
const { Profiles } = require('./profiles.cjs')
const { pendingExchange, requireIdle } = require('../updates/exchange-journal.cjs')

const filename = 'Controller.xml'
const limit = 128
const alias = name => name.normalize().toLowerCase()

function selection(input) {
  if (typeof input !== 'string' || !path.isAbsolute(input)) throw new Error('Choose a controller package')
  const file = local(input)?.isDirectory() ? path.join(input, filename) : input
  if (path.basename(file) !== filename) throw new Error('Choose Controller.xml or its folder')
  directory(path.dirname(file))
  const bytes = readDirect(file, 65536)
  return { bytes, profile: personalProfile(bytes) }
}

class ProfileCatalog {
  #bundled
  #storage
  #pending

  constructor(storage, bundled) {
    this.#storage = storage
    this.#bundled = bundled.slice()
  }

  #scan(staged) {
    const profiles = this.#bundled.slice()
    const inputProfiles = new Profiles(profiles)
    const profileIssues = []
    const root = this.#storage.controllerFolder()
    const pending = pendingExchange(this.#storage)
    const names = folders(root, limit).filter(name => path.join(root, name) !== staged)
    let rules = inputProfiles.rules().length
    for (const name of names) {
      const folder = path.join(root, name)
      if (pending?.kind === 'controller' && alias(name) === alias(pending.folder)) {
        profileIssues.push('Check an interrupted controller update in Settings.')
        continue
      }
      try {
        directory(folder)
        const { profile } = selection(folder)
        if (rules + profile.matches.length > 256) throw new Error('Too many controller matches')
        inputProfiles.addPersonal(profile)
        profiles.push(installed(profile, folder, profile))
        rules += profile.matches.length
      } catch (error) {
        const label = portable(name) && name.length <= 64 ? name : 'Controller folder'
        // File errors include absolute paths. Only share fixed diagnostics.
        const reason = error.code || error instanceof TypeError ? 'Check Controller.xml' : error.message
        profileIssues.push(label + ' · ' + reason)
      }
    }
    return { root, names, rules, result: { profiles, inputProfiles, profileIssues } }
  }

  refresh() {
    this.cancel()
    try { return this.#scan().result } catch {
      return { profiles: this.#bundled.slice(), inputProfiles: new Profiles(this.#bundled),
        profileIssues: ['MyControllers is unavailable. Check the folder and its size.'] }
    }
  }

  #check(candidate, staged) {
    requireIdle(this.#storage)
    const { root, names, rules, result } = this.#scan(staged)
    const { name } = candidate
    if (!portable(name)) throw new Error('Choose a portable profile name')
    if (names.length >= limit || rules + candidate.matches.length > 256) {
      throw new Error('Controller profile limit reached')
    }
    const dest = path.join(root, name)
    if (names.some(n => alias(n) === alias(name)) || (staged ? staged !== dest : info(dest))) {
      throw new Error('The profile folder already exists')
    }
    result.inputProfiles.addPersonal(candidate)
    return root
  }

  checkExport(bytes, staged) {
    const profile = personalProfile(bytes)
    return { root: this.#check(profile, staged), profile }
  }

  checkReplacement(bytes, folder, installed) {
    const profile = personalProfile(bytes)
    const { root, names, rules, result } = this.#scan(folder)
    if (profile.id !== installed.id || !portable(profile.name) || path.join(root, installed.folder) !== folder ||
        names.some(name => alias(name) === alias(profile.name)) ||
        rules + profile.matches.length > 256) throw new Error('Check the installed controller profiles')
    result.inputProfiles.addPersonal(profile)
    return profile
  }

  preview(input, expected) {
    this.cancel()
    const { profile } = selection(input)
    if (expected !== undefined && profile.manifest !== expected) throw new Error('The selected profile changed')
    this.#check(profile)
    const { id, name, version, driver, layout, manifest } = profile
    const view = Object.freeze({ id, name, version, driver, layout })
    this.#pending = { input, manifest, view }
    return view
  }

  cancel() { this.#pending = null }

  install(view, allowed) {
    const pending = this.#pending
    this.cancel()
    if (!pending || view !== pending.view || !allowed()) throw new Error('Controller import canceled')
    const { bytes, profile } = selection(pending.input)
    if (profile.manifest !== pending.manifest) throw new Error('The selected profile changed')
    const root = this.#check(profile)
    const file = installManifest(root, profile.name, filename, bytes, () => {
      if (selection(pending.input).profile.manifest !== pending.manifest || this.#check(profile) !== root ||
          !allowed()) throw new Error('Review the controller again')
    })
    if (!readDirect(file, 65536).equals(bytes)) throw new Error('Check the new profile folder')
    const result = this.refresh()
    if (!result.profiles.some(p => p.id === profile.id && p.manifest === pending.manifest)) {
      throw new Error('The new profile could not be loaded')
    }
    return result
  }
}

module.exports = { ProfileCatalog }
