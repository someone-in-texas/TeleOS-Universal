'use strict'
const { item, prefix } = require('./preview-source.cjs')
const { game } = require('./public-gallery.cjs')
const { publicTree } = require('../src/checks/public-source.cjs')

const mapping = Buffer.from('<controller schema="1" id="example.pad" name="Field Pad" version="1.2" ' +
  'driver="gamecontroller" layout="standard"><match vendor="Field 1"/><buttons south="east" east="south"/></controller>')

function source(options = {}) {
  const profile = !!options.controller
  const spec = profile ? { ...item, kind: 'controller', expectedID: 'example.pad' } : item
  const name = profile ? 'Controller.xml' : 'cartridge.xml'
  const bytes = options.manifest ?? (profile ? mapping : game())
  const files = new Map([[prefix + name, bytes], [prefix + 'index.html', Buffer.from('<p>Demo</p>')],
    [prefix + 'View/style.css', Buffer.from('p{}')], [prefix + 'NOTICE', Buffer.from('Notice')],
    [prefix + '.hidden', Buffer.from('Skip')], ['other.sh', Buffer.from('Outside')]])
  const reads = [], transfers = [], requests = []
  const controller = new AbortController()
  const reader = async (request, signal) => {
    signal.throwIfAborted()
    requests.push(request)
    const index = publicTree(files)
    const revision = { source: spec.repository, commit: spec.commit, ...spec.identity, branch: 'main', ...options.revision }
    return {
      revision,
      file(name, max) {
        reads.push(name)
        return index.verify(name, files.get(name), max)
      },
      gameFile(name) {
        transfers.push(name)
        options.transfer?.({ name, files, controller })
        return files.get(name)
      },
      index: () => index,
      recheck() { options.recheck?.({ files, controller }) },
      published() { return options.tag }
    }
  }
  return { spec, bytes, files, reads, transfers, requests, signal: controller.signal, reader, active: () => true }
}

module.exports = { source, mapping }
