'use strict'
const path = require('node:path')
const { createHash } = require('node:crypto')
const { check } = require('../packages/xml.cjs')
const { directory, info, readDirect } = require('../packages/files.cjs')
const { publish, discard } = require('../packages/install.cjs')
const { beginPublication, finishExchange, nodeKey, directoryKey, registrationKey } = require('../updates/exchange-journal.cjs')

// Reservation and the entry's identity share a single write. A crash at
// either side of link/unlink leaves a verifiable, inactive installation.
function publishNew(storage, stage, id, channel, verify, reserve, checkPublished) {
  let pending, undo, ledger
  const target = path.join(stage.target, stage.entryName)
  try {
    // Complete the settings write before the final source and staged
    // tree checks. A slow disk must not widen the last approval window.
    const folder = publish(stage, () => {
      check(verify() === true, 'Installation canceled')
      undo = reserve(owner => {
        check(owner.values === storage.values && owner.approvalScope === storage.approvalScope &&
          owner.checkCurrent === storage.checkCurrent)
        ledger = owner
        pending = beginPublication(ledger, stage, id, channel)
        stage.retained = true
      })
      check(pending)
      return true
    })
    checkPublished?.(folder)
    check(directoryKey(directory(folder)) === pending.candidate && nodeKey(info(target)) === pending.manifest &&
      !info(stage.staged) && registrationKey(storage, id) === pending.metadata &&
      createHash('sha256').update(readDirect(target, 8 * 1024 ** 2)).digest('hex') === pending.entry)
    finishExchange(ledger, pending)
    return folder
  } catch (error) {
    if (pending && !stage.published) {
      // A late error may still have created the link. Preserve both
      // names in that case. Roll back a conflict before reclaiming bytes.
      directory(stage.root, stage.folders.get(stage.root))
      directory(stage.target, stage.folders.get(stage.target))
      const linked = info(target)
      if (!linked || linked.isSymbolicLink() || nodeKey(linked) !== pending.manifest) {
        const saved = { ...storage.values }
        try {
          finishExchange(ledger, pending, undo)
        } catch (rollback) {
          Object.assign(storage.values, saved)
          throw rollback
        }
        stage.retained = false
        discard(stage)
      }
    }
    throw error
  }
}

module.exports = { publishNew }
