'use strict'
const { createHash } = require('node:crypto')
const { githubSource, compareVersions } = require('../packages/identity.cjs')
const { sourceKey } = require('../packages/subscription.cjs')
const { itemKey, shopKey } = require('./approvals.cjs')

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)

function check(ok) {
  if (!ok) throw new Error('Use the original, unedited game installed from this shop')
}

function address(row) {
  return githubSource(row.source).url.toLowerCase() + (row.subdirectory ? '/' + row.subdirectory : '')
}

function installedSource(row, revision) {
  check(row?.kind === 'game' && !row.xmlOnly && row.channel === undefined && !row.privateSource &&
    row.shopKey === shopKey(revision) && row.listing === itemKey('game/' + address(row), row.id))
  return sourceKey(address(row))
}

function checkOrigin(row, revision, change) {
  const { from, previous } = change
  check(installedSource(row, revision) === from.key && row.id === change.id &&
    row.owner === from.owner && row.repository === from.repository &&
    row.subdirectory === (from.subdirectory ?? null) && (!previous[7] || previous[7][0] === row.branch))
}

// The offline recovery note binds both receipt endpoints to the companion
// digest. It may only restore or reveal the old copy. A live replacement
// requires a separate, one-use player decision.
function movedReceipt(previous, record, declarations) {
  check(digest(declarations) && previous.kind === 'game' && previous.kind === record.kind &&
    previous.id === record.id && previous.folder === record.folder && previous.shopKey === record.shopKey &&
    [previous, record].every(row => row.channel === undefined && !row.privateSource && !row.xmlOnly &&
      itemKey('game/' + address(row), row.id) === row.listing) && previous.listing !== record.listing &&
    compareVersions(previous.version, record.version) < 0)
  if (previous.repository === record.repository) {
    check(previous.owner === record.owner && previous.branch === record.branch &&
      previous.source.toLowerCase() === record.source.toLowerCase() && previous.subdirectory !== record.subdirectory)
  } else check(previous.source.toLowerCase() !== record.source.toLowerCase())
  return createHash('sha256').update(JSON.stringify([declarations, previous.shopKey, previous.id,
    previous.listing, previous.commit, previous.catalog, record.listing, record.commit, record.catalog])).digest('hex')
}

function recoveryMatches(previous, record, proof) {
  return !!proof && Object.keys(proof).length === 2 && proof.binding === movedReceipt(previous, record, proof.declarations)
}

module.exports = { installedSource, checkOrigin, movedReceipt, recoveryMatches }
