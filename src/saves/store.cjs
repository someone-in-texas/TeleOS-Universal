'use strict'
const fs = require('node:fs')
const path = require('node:path')
const { createHash, randomUUID } = require('node:crypto')
const { directory, info, local } = require('../packages/files.cjs')
const { catalogDirectory } = require('./location.cjs')
const service = require('../../vendor/contract/saves/v1/SaveService.js')
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function check(condition, code = 'IO') {
  if (!condition) throw Object.assign(new Error('Save Data is unavailable'), { code })
}

function reason(error) {
  if (error?.errcode === 5 || error?.errcode === 6) return 'BUSY'
  if (error?.errcode === 13 || error?.code === 'ENOSPC') return 'QUOTA'
  return ['STALE','INVALID','CANCELLED','UNSUPPORTED','DOWNGRADE','BUSY','QUOTA','CONFLICT',
    'FULL','DAMAGED','EMPTY','MISSING','RESERVED','REOPEN','LOCAL_COPY','IO'].includes(error?.code) ? error.code : 'IO'
}

function explanation(error) {
  return ({
    STALE: 'The selection or installation changed. Review it again.',
    REOPEN: 'The save location changed or a write could not be verified. Check the original folder and reopen TeleOS.',
    LOCAL_COPY: 'This drive cannot publish a protected copy. Export to a local folder first.',
    BUSY: 'Close the game or other console window and try again.',
    QUOTA: 'Insufficient space. Free some space and try again.',
    INVALID: 'Check the file format and integrity. Use an intact copy.',
    UNSUPPORTED: 'This save needs a compatible game and save format. Keep the original.',
    DOWNGRADE: 'This version no longer supports managed saves. Reinstall a compatible version to protect your progress.'
  })[reason(error)] || 'Check storage and access. Keep the originals and verify the last successful save before retrying.'
}

function privateEntry(stat) {
  return process.platform === 'win32' ||
    stat.uid === BigInt(process.geteuid()) && !(stat.mode & 0o077n)
}

function folder(root) {
  if (!info(root)) {
    if (!info(path.dirname(root))) folder(path.dirname(root))
    directory(path.dirname(root))
    fs.mkdirSync(root, { mode: 0o700 })
  }
  return directory(root)
}

function free(root) {
  const { bavail, bsize } = fs.statfsSync(root, { bigint:true })
  return Number(bavail * bsize)
}

// The profile owns an exclusive SQLite connection, separate from browser
// storage and from exported packages. A broken catalog never becomes empty.
class SaveStore {
  constructor(root, current = () => {}) {
    this.root = root
    this.current = current
    current()
    this.origin = folder(root)
    check(privateEntry(this.origin))
    this.file = path.join(root, 'progress.sqlite')
    if (!info(this.file)) {
      check(!['-journal','-wal','-shm'].some(suffix => info(this.file + suffix)))
      fs.closeSync(fs.openSync(this.file, 'wx', 0o600))
    }
    this.identity = local(this.file)
    this.verify()
    const { DatabaseSync } = require('node:sqlite')
    const db = this.db = new DatabaseSync(this.file, { allowExtension:false, enableDoubleQuotedStringLiterals:false })
    try {
      this.verify()
      db.exec('PRAGMA trusted_schema=OFF; PRAGMA locking_mode=EXCLUSIVE; PRAGMA journal_mode=DELETE;' +
        ' PRAGMA synchronous=FULL; PRAGMA fullfsync=ON; BEGIN EXCLUSIVE;')
      check(db.prepare('PRAGMA quick_check').get().quick_check === 'ok')
      const version = db.prepare('PRAGMA user_version').get().user_version
      if (!version) {
        check(!db.prepare('SELECT 1 FROM sqlite_schema').get())
        db.exec('CREATE TABLE vault (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID; PRAGMA user_version=1;')
      } else check(version === 1, 'UNSUPPORTED')
      const schema = db.prepare('SELECT name,sql FROM sqlite_schema').all()
      check(schema.length === 1 && schema[0].name === 'vault' &&
        schema[0].sql === 'CREATE TABLE vault (k TEXT PRIMARY KEY, v TEXT NOT NULL) WITHOUT ROWID')
      db.exec('COMMIT')
      const select = db.prepare('SELECT v,length(CAST(v AS BLOB)) AS n FROM vault WHERE k=?')
      const remove = db.prepare('DELETE FROM vault WHERE k=?')
      const put = db.prepare('INSERT INTO vault VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v')
      const digest = value => value === null ? null : sha(value)
      const read = key => {
        const row = select.get(key)
        if (!row) return null
        check(typeof row.v === 'string' && row.n <= 64 * 1024 ** 2 && row.n === Buffer.byteLength(row.v))
        return row.v
      }
      this.engine = service({ sha, uuid:randomUUID, now:() => new Date().toISOString(), free:() => free(root), read,
        write:(key, value) => {
          if (value === null) remove.run(key)
          else put.run(key, value)
          this.touched.set(key, digest(value))
          return true
        },
        currentSource:() => !this.currentSource || this.currentSource(),
        member:index => this.member(index),
        emit:(index, body) => this.emit(index, body)
      })
      this.readDigest = key => digest(read(key))
    } catch (error) {
      db.close()
      throw error
    }
  }

  verify() {
    // A replacement or alias invalidates the open connection. Restoring
    // the old path alone cannot restore the guarantees of a fresh open.
    const previous = this.uncertain
    this.uncertain = true
    this.current()
    directory(this.root, this.origin)
    for (const suffix of ['', '-journal', '-wal', '-shm']) {
      const name = this.file + suffix
      if (suffix && !info(name)) continue
      const file = local(name)
      check(file.isFile() && file.nlink === 1n && privateEntry(file))
      if (!suffix) check(this.identity.dev === file.dev && this.identity.ino === file.ino)
    }
    this.uncertain = previous
  }

  run(command, currentSource) {
    check(!this.uncertain, 'REOPEN')
    check(this.db && !this.touched)
    this.verify()
    this.db.exec('BEGIN IMMEDIATE')
    this.touched = new Map()
    this.currentSource = currentSource
    let committing = false
    try {
      const result = this.engine(command)
      this.verify()
      committing = true
      this.db.exec('COMMIT')
      this.verify()
      for (const [key, digest] of this.touched) check(this.readDigest(key) === digest)
      return result
    } catch (error) {
      if (committing) this.uncertain = true
      // Older SQLite bindings lack isTransaction. We began above, so try
      // to roll back unless SQLite confirms the transaction already ended.
      try { if (this.db.isTransaction !== false) this.db.exec('ROLLBACK') } catch { this.uncertain = true }
      throw error
    } finally {
      this.currentSource = undefined
      this.touched = null
    }
  }

  close() {
    this.db?.close()
    this.db = null
  }
}

class SaveProfile {
  constructor(parent, storage) {
    check(path.isAbsolute(parent) && (!storage || /^[0-9a-f]{64}$/.test(storage.approvalScope)))
    this.root = path.join(catalogDirectory(parent), storage?.approvalScope || 'diagnostic')
    this.current = () => storage?.checkCurrent()
  }

  open() {
    return this.store ||= new SaveStore(this.root, this.current)
  }

  launch(cartridge, source) {
    const { id } = cartridge.metadata
    if (!cartridge.saves) {
      if (this.store || info(this.root)) check(!this.open().run({ op:'snapshot', id }), 'DOWNGRADE')
      return null
    }
    const c = { ...cartridge.saves, source }
    check(c.id === id && (source === 'bundle' || /^[0-9a-f]{64}$/.test(source)))
    return { store:this.open(), c }
  }

  close() { this.store?.close() }
}

module.exports = { SaveProfile, SaveStore, sha, reason, explanation, check, free }
