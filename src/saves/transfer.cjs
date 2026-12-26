'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { info, local, portable, directory, readDirect } = require('../packages/files.cjs')
const { check, free, sha } = require('./store.cjs')
const MiB = 1024 ** 2
const same = (a,b) => a && b && a.dev === b.dev && a.ino === b.ino
const stamp = stat => [stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':')
const decode = data => {
  try {
    const text = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(data)
    check(!text.startsWith('\ufeff'), 'INVALID')
    return text
  } catch { check(false,'INVALID') }
}

function sync(folder) {
  if (process.platform === 'win32') return
  const fd = fs.openSync(folder, fs.constants.O_RDONLY | (fs.constants.O_DIRECTORY || 0) |
    (fs.constants.O_NOFOLLOW || 0))
  try { fs.fsyncSync(fd) }
  catch (error) { if (!['EINVAL','ENOTSUP'].includes(error.code)) throw error }
  finally { fs.closeSync(fd) }
}

// Verify through the owned handle. A link publishes the completed bytes
// without opening or replacing an existing destination, even in a race.
function publish(folder, name, bytes, origin = directory(folder)) {
  check(portable(name) && Buffer.isBuffer(bytes) && bytes.length)
  directory(folder,origin)
  const temp = path.join(folder,'.teleos-' + randomUUID())
  const file = path.join(folder,name)
  const fd = fs.openSync(temp,'wx+',0o600)
  const own = fs.fstatSync(fd,{bigint:true})
  let linked = false
  try {
    try {
      fs.writeFileSync(fd, bytes)
      fs.fsyncSync(fd)
      const buf = Buffer.alloc(Math.min(bytes.length,MiB))
      for (let i = 0; i < bytes.length;) {
        const n = fs.readSync(fd,buf,0,Math.min(buf.length,bytes.length-i),i)
        check(n > 0 && bytes.subarray(i,i+n).equals(buf.subarray(0,n)))
        i += n
      }
      const final = fs.fstatSync(fd,{bigint:true})
      directory(folder,origin)
      check(Number(final.size) === bytes.length && final.nlink === 1n && stamp(local(temp)) === stamp(final))
      try { fs.linkSync(temp,file) }
      catch (error) {
        if (['ENOTSUP','EOPNOTSUPP','ENOSYS','EPERM','EXDEV','EINVAL'].includes(error.code)) check(false,'LOCAL_COPY')
        throw error
      }
      linked = true
    } finally {
      fs.closeSync(fd)
      directory(folder,origin)
      if (same(own,info(temp))) fs.unlinkSync(temp)
    }
    const written = local(file)
    check(same(own,written) && written.nlink === 1n)
    sync(folder)
    return written
  } catch (error) {
    if (linked) throw Object.assign(new Error('Verify the exported file before retrying'),{code:'UNCERTAIN'})
    throw error
  }
}

function count(folder,limit) {
  const dir = fs.opendirSync(folder)
  let n = 0
  try { while (dir.readSync()) check(++n <= limit,'INVALID') } finally { dir.closeSync() }
  return n
}

// The picker grants one snapshot. Only generated, contiguous names are
// read alongside an index. Individual members live on disk between steps.
class SaveBatch {
  constructor(temp, photos = false) {
    directory(temp)
    this.folder = fs.mkdtempSync(path.join(temp,'teleos-'))
    this.origin = directory(this.folder)
    this.photos = photos
    this.limit = photos ? 220000000 : 16 * MiB
    this.maxCount = photos ? 4096 : 512
    this.maxSize = (photos ? 16 : 2) * 1024 * MiB
    this.made = []
    this.sources = new Map()
    this.size = 0
    this.indexText = null
  }

  name(i) { return String(i+1).padStart(6,'0') + (this.photos ? '.png' : '.teleos-save') }
  get length() { return this.made.length }

  append(i, data) {
    check(i === this.length && i < this.maxCount && data.length <= this.limit &&
      data.length + this.size <= this.maxSize, 'QUOTA')
    check(free(this.folder) >= data.length + MiB,'QUOTA')
    const stat = publish(this.folder,this.name(i),data,this.origin)
    this.made.push({ stat:stamp(stat), hash:sha(data) })
    this.size += data.length
    return true
  }

  data(i) {
    check(Number.isInteger(i) && i >= 0 && i < this.length, 'INVALID')
    directory(this.folder,this.origin)
    const file = path.join(this.folder,this.name(i))
    check(stamp(local(file)) === this.made[i].stat, 'STALE')
    const bytes = readDirect(file,this.limit)
    check(sha(bytes) === this.made[i].hash,'STALE')
    return bytes
  }

  member(i) { return decode(this.data(i)) }

  load(file, set) {
    check(!this.length && !this.source,'INVALID')
    this.source = path.dirname(file)
    this.identity = directory(this.source)
    const read = (name,limit) => {
      directory(this.source,this.identity)
      return readDirect(path.join(this.source,name),limit,false,(_,stat) => this.sources.set(name,stamp(stat)))
    }
    if (set) {
      check(path.basename(file) === 'index.json' &&
        path.extname(this.source) === (this.photos ? '.teleos-gallery' : '.teleos-backup'),'INVALID')
      const n = count(this.source,this.maxCount+1)-1
      check(n > 0, 'INVALID')
      this.indexText = decode(read('index.json',this.photos ? MiB : 256*1024))
      for (let i=0; i<n; i++) this.append(i,read(this.name(i),this.limit))
    } else {
      check(!this.photos && path.extname(file) === '.teleos-save','INVALID')
      this.append(0,read(path.basename(file),this.limit))
    }
    this.verifySource()
  }

  verifySource() {
    directory(this.source,this.identity)
    if (this.indexText !== null) check(count(this.source,this.maxCount+1) === this.sources.size,'STALE')
    for (const [name,value] of this.sources) {
      const stat = local(path.join(this.source,name))
      check(stat.isFile() && stat.nlink === 1n && stamp(stat) === value,'STALE')
    }
  }

  publish(folder,index) {
    const parent = directory(folder)
    check(this.length && (index || !this.photos && this.length === 1))
    check(free(folder) >= this.size + MiB,'QUOTA')
    const suffix = this.photos ? '.teleos-gallery' : index ? '.teleos-backup' : '.teleos-save'
    for (let tries=0; tries<5; tries++) {
      const time = new Date().toISOString().slice(0,19).replace(/[:-]/g,'').replace('T','-')
      const name = 'TeleOS-' + time + '-' + randomUUID().slice(0,8) + suffix
      const file = path.join(folder,name)
      directory(folder,parent)
      try {
        if (index) fs.mkdirSync(file,{mode:0o700})
        else publish(folder,name,this.data(0),parent)
      } catch (error) {
        if (error.code === 'EEXIST') continue
        throw error
      }
      if (index) {
        const identity = directory(file)
        for (let i=0; i<this.length; i++) publish(file,this.name(i),this.data(i),identity)
        publish(file,'index.json',Buffer.from(index),identity)
        sync(folder)
      }
      return name
    }
    check(false)
  }

  close() {
    try {
      directory(this.folder,this.origin)
      this.made.forEach(({stat},i) => {
        const file = path.join(this.folder,this.name(i))
        if (info(file) && stat === stamp(info(file))) fs.unlinkSync(file)
      })
      fs.rmdirSync(this.folder)
    } catch { /* Never remove an unrecognized entry. */ }
  }
}

module.exports = { SaveBatch, publish, stamp, sync }
