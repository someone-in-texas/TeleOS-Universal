'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { openStorage } = require('../src/console/storage.cjs')
const { GameLibrary } = require('../src/runtime/library.cjs')
const { ProfileCatalog } = require('../src/input/catalog.cjs')
const { scratch } = require('../tools/scratch.cjs')

const source = 'https://github.com/example/fly'
const padSource = 'https://github.com/example/input'
const gameID = 'example.fly'

function libraryFixture(t, gameSource = source) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'metadata-'))
  const storage = openStorage(base)
  t.after(() => {
    storage.close()
    fs.rmSync(base, { recursive: true, force: true })
  })
  const home = { game: { id: 'example.bench', repository: source }, profiles: [], media: new Map() }
  const library = new GameLibrary(path.join(base, 'app'), 'linux-arm64', storage, home)
  library.channels = { read: () => 'direct' }
  const catalog = new ProfileCatalog(storage, [])
  const folder = path.join(base, 'Fly')
  fs.mkdirSync(folder)
  const gameFile = path.join(folder, 'cartridge.xml')
  const xml = '<cartridge schema="1" id="' + gameID + '"><title>Fly</title><version>1.0</version>' +
    (gameSource ? '<repository>' + gameSource + '</repository>' : '') +
    '<updatePolicy>version</updatePolicy><runtime type="web"/></cartridge>'
  fs.writeFileSync(gameFile, xml)
  fs.writeFileSync(path.join(folder, 'index.html'), '<!doctype html><title>Fly</title>')
  library.local.approve(library.local.preview(folder), () => true)
  const padFile = path.join(storage.controllerFolder(), 'Test Pad', 'Controller.xml')
  fs.mkdirSync(path.dirname(padFile))
  const pad = fs.readFileSync(path.join(__dirname, '../vendor/contract/fixtures/Pad/Controller.xml'), 'utf8')
    .replace('</controller>', '<repository>' + padSource + '</repository></controller>')
  fs.writeFileSync(padFile, pad)
  home.profiles = catalog.refresh().profiles
  library.refresh()
  return { base, storage, library, catalog, home, folder, gameFile, padFile, xml, pad }
}

module.exports = { libraryFixture, source, gameID, padSource }
