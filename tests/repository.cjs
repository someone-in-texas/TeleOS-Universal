'use strict'
const { releaseInfo } = require('../src/updates/manifest.cjs')
const { inspectRepository, receiveRepository } = require('../src/updates/public-package.cjs')
const { publicTree } = require('../src/checks/public-source.cjs')
const { game } = require('./public-gallery.cjs')
const { mapping } = require('./public-package.cjs')

const source = 'https://github.com/example/one'
const alternate = '<repository>https://github.com/example/elsewhere</repository>'
const commit = '1'.repeat(40), next = '2'.repeat(40)

function repository(options = {}) {
  const { installed, controller = installed?.kind === 'controller', manifest, tag } = options
  const kind = controller ? 'controller' : 'game'
  const item = { kind, source }
  const name = controller ? 'Controller.xml' : 'cartridge.xml'
  const bytes = manifest ?? (controller ?
    Buffer.from(mapping.toString().replace('</controller>', alternate + '</controller>')) :
    game('1.0', 'example.one', alternate))
  const files = new Map([[name, bytes], [controller ? 'setup.exe' : 'index.html', Buffer.from('<p>Demo</p>')],
    ['.github/actions.yml', Buffer.from('skip')], ['NOTICE', Buffer.from('notice')]])
  const revision = { source, owner: '123', repository: '456', branch: 'main',
    commit: installed ? next : commit, ...options.revision }
  const head = { ...revision, ...options.head }
  const requests = [], reads = [], transfers = []
  const stop = new AbortController()
  const reader = async (spec, signal) => {
    signal.throwIfAborted()
    requests.push(spec)
    const tree = publicTree(files)
    return {
      revision, head, tag, index: () => tree,
      discovered: spec.current ? undefined : releaseInfo(kind, options.discovered ?? files.get(name)),
      file(path, limit) { reads.push(path); return tree.verify(path, files.get(path), limit) },
      gameFile(path) { transfers.push(path); options.transfer?.(files, stop); return files.get(path) },
      recheck() { options.recheck?.(stop); return revision }
    }
  }
  const settings = { reader, signal: stop.signal, active: () => true, upgrade: installed && { installed },
    authenticated: options.authenticated }
  const inspect = () => inspectRepository(item, settings)
  const event = plan => ({ ...item, release: plan.release, hostVersion: '0.0.0' })
  async function request() {
    const plan = await inspect()
    return { plan, event: event(plan), download: await receiveRepository(item, plan, settings) }
  }
  return { item, stop, bytes, name, revision, files, transfers, requests, reads, settings, inspect, event, request }
}

module.exports = { repository, source, commit, next }
