'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { directory, local, readDirect, info } = require('../packages/files.cjs')
const { label, timestamp, maxFile } = require('../photos/format.cjs')
const { inspect } = require('../photos/png.cjs')
const { publish, stamp, sync } = require('./transfer.cjs')
const { check, sha, free } = require('./store.cjs')

// Count logical package bytes only. A link or partial result must not look
// like a smaller installation. Never follow a link outside the package.
function usage(root) {
  let bytes = 0, count = 0
  function visit(folder,depth) {
    check(depth <= 128)
    const origin = directory(folder)
    const stream = fs.opendirSync(folder)
    try {
      for (let item; (item=stream.readSync());) {
        check(++count <= 200000 && !item.isSymbolicLink())
        if (item.name === '.git' || item.name === '.DS_Store') continue
        const file = path.join(folder,item.name)
        const stat = info(file)
        if (stat.isDirectory()) visit(file,depth+1)
        else {
          check(stat.isFile() && stat.nlink === 1n)
          bytes += Number(stat.size)
          check(Number.isSafeInteger(bytes))
        }
      }
    } finally { stream.closeSync() }
    directory(folder,origin)
  }
  visit(root,0)
  return bytes
}

function installed(library,menu,live) {
  return menu.games.map(game => {
    const { id, title, version } = game
    const bundled = library.includesGame(id)
    const item = { id, title, version:version || null, origin:bundled ? 'Bundled game' :
      game.external ? 'Local game' : 'Installed game', size:null, busy:live?.revision.id === id,
      lastPlayed:menu.history.entry(game).lastPlayed || 0 }
    if (item.lastPlayed) item.playedOn = new Date(item.lastPlayed).toLocaleDateString(undefined, {
      year:'numeric', month:'short', day:'numeric'
    })
    try {
      const root = path.dirname(library.manifest(id))
      const cartridge = library.open(id)
      check(cartridge.metadata.id === id)
      if (cartridge.saves) item.c = { ...cartridge.saves, source:bundled || cartridge.reviewedStarter ? 'bundle' : sha(root) }
      try { item.size = usage(root) } catch { /* Show an explicit unavailable size. */ }
    } catch { item.unavailable = true }
    return item
  })
}

// Run the gallery scan on the existing photo worker. Only metadata is
// returned to the main process. Paths and digests stay out of the UI.
function scan(store) {
  const { skipped } = store.index()
  const entries = []
  for (const { name, meta, digest } of store.known.values()) {
    const file = local(path.join(store.dir,name))
    check(file.isFile() && file.nlink === 1n)
    const id = meta.id.toLowerCase()
    entries.push({ id, name, digest, stamp:stamp(file), item:{
      id, title:label(meta.origin), bytes:Number(file.size), revision:sha(stamp(file) + digest),
      gameID:meta.origin.gameID || '', captured:Math.round(meta.capturedAt), saved:Math.round(meta.savedAt),
      date:timestamp(meta).slice(0,19).replace('T',' '),
      detail:[meta.width + ' × ' + meta.height,meta.origin.screen,meta.effect].join(' · ')
    } })
  }
  return { entries, skipped }
}

class GalleryFiles {
  constructor(desktop) { this.desktop = desktop }

  async inventory() {
    this.photos = null
    try {
      this.folder = this.desktop.storage.photoFolder()
      this.origin = directory(this.folder)
      const { entries, skipped } = await this.desktop.photos.request('usage')
      directory(this.folder,this.origin)
      this.photos = new Map(entries.map(item => [item.id,item]))
      return { items:entries.map(item => item.item), skipped }
    } catch { return { failed:true } }
  }

  ready() {
    const { photos,capture,gallery,storage } = this.desktop
    check(this.photos && !photos.writes.size && !capture.pending.size && !gallery.saving,'BUSY')
    check(storage.photoFolder() === this.folder,'STALE')
    return directory(this.folder,this.origin)
  }

  read(id) {
    const item = this.photos.get(id)
    check(item,'STALE')
    const file = path.join(this.folder,item.name)
    check(stamp(local(file)) === item.stamp,'STALE')
    const data = readDirect(file,maxFile)
    check(sha(data) === item.digest,'STALE')
    return data
  }

  selection(ids, gameID) {
    this.ready()
    check(Array.isArray(ids) && ids.length && new Set(ids).size === ids.length, 'STALE')
    if (gameID !== undefined) {
      check(typeof gameID === 'string' &&
        [...this.photos.values()].filter(entry => entry.item.gameID === gameID).length === ids.length,'STALE')
    }
    // Check the entire selection before publishing or removing even one file.
    for (const id of ids) {
      const entry = this.photos.get(id)
      check(entry && (gameID === undefined || entry.item.gameID === gameID),'STALE')
      check(stamp(local(path.join(this.folder,entry.name))) === entry.stamp,'STALE')
    }
    return [...ids].sort()
  }

  local(batch, ids) {
    this.ready()
    const keys = batch ? this.selection(ids) : [...this.photos.keys()].sort()
    return keys.map((id,i) => {
      const item = this.photos.get(id)
      if (batch) batch.append(i,this.read(id))
      return {id,bytes:item.item.bytes,sha256:item.digest}
    })
  }

  plan(store,batch) {
    batch.verifySource()
    const text = batch.indexText
    const index = store.run({ op:'gallery',action:'open',text })
    check(index.members.length === batch.length, 'INVALID')
    const members = index.members.map((_,i) => {
      const data = batch.data(i)
      const id = inspect(data).metadata.id.toLowerCase()
      return { id, bytes:data.length, sha256:sha(data) }
    })
    return store.run({op:'gallery',action:'plan',text,members,local:this.local()})
  }

  add(batch, plan) {
    this.ready()
    check(free(this.folder) >= plan.bytes + 1024 ** 2,'QUOTA')
    let count = 0
    for (const i of plan.include) {
      try {
        publish(this.folder,'TeleOS-' + randomUUID() + '.png',batch.data(i),this.origin)
        count++
      } catch { break }
    }
    return count
  }

  remove(id) {
    this.ready()
    this.read(id)
    const record = this.photos.get(id)
    const file = path.join(this.folder,record.name)
    const before = local(file)
    check(stamp(before) === record.stamp && before.nlink === 1n,'STALE')
    // Isolate the entry before unlinking. If its identity changed during
    // the move, preserve that entry and never overwrite a replacement.
    const holding = fs.mkdtempSync(path.join(this.folder,'.teleos-'))
    const origin = directory(holding)
    const moved = path.join(holding,'screen.png')
    try {
      directory(this.folder,this.origin)
      fs.renameSync(file,moved)
      directory(holding,origin)
      const after = local(moved)
      check(after.dev === before.dev && after.ino === before.ino && after.nlink === 1n &&
        sha(readDirect(moved,maxFile)) === record.digest,'STALE')
      fs.unlinkSync(moved)
    } catch (error) {
      directory(holding,origin)
      directory(this.folder,this.origin)
      if (info(moved)?.isFile()) {
        fs.linkSync(moved,file)
        fs.unlinkSync(moved)
      }
      throw error
    } finally {
      directory(holding,origin)
      if (!info(moved)) fs.rmdirSync(holding)
    }
    sync(this.folder)
  }
}

module.exports = { usage, installed, scan, GalleryFiles }
