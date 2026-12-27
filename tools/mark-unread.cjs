'use strict'
const { build, takeProfile } = require('./build.cjs')
const { host } = require('./targets.cjs')
const { scratch } = require('./scratch.cjs')
const { gameID } = require('../src/packages/cartridge.cjs')
const { markInstalled, report, failed } = require('../src/console/mark-command.cjs')

function selection([flag, id, ...args]) {
  if (flag !== '--mark-unread' || !gameID(id)) return
  let profile
  try { profile = takeProfile(args) } catch { return }
  if (!args.length) return { id, profile }
  if (!profile && args.length === 2 && args[0] === '--bundle' &&
    /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,95}$/.test(args[1])) return { id, bundle: args[1] }
}

async function main(args) {
  const input = selection(args)
  if (!input) {
    console.error('Usage: node tools/mark-unread.cjs --mark-unread ID [--bundle LABEL | --profile NAME [--root NAME=PATH]...]')
    return 64
  }
  const { id, bundle, profile } = input
  const target = host()
  const app = build(target, bundle, undefined, false, profile, true)
  return report(await markInstalled(app, target.id, scratch().local, id), id)
}

if (require.main === module) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code }, () => {
    process.exitCode = failed()
  })
}

module.exports = { markInstalled, selection }
