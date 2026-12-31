'use strict'
const { createHash } = require('node:crypto')
const { gitTree } = require('../updates/git-tree.cjs')

// Model GitHub's recursive tree for disposable packages. The regular
// reader must still reject changes to any file between index and fetch.
function publicTree(files) {
  const tree = []
  const object = (kind, bytes) => createHash('sha1').update(kind + ' ' + bytes.length + '\0').update(bytes).digest('hex')
  function build(prefix) {
    const children = new Set()
    for (const name of files.keys()) {
      if (name.startsWith(prefix)) children.add(name.slice(prefix.length).match(/^[^/]+\/?/)[0])
    }
    const data = []
    for (const key of [...children].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)))) {
      const dir = key.endsWith('/')
      const name = dir ? key.slice(0, -1) : key
      const path = prefix + name
      const mode = dir ? '040000' : '100644'
      const sha = dir ? build(prefix + key) : object('blob', files.get(path))
      tree.push({ path, type: dir ? 'tree' : 'blob', mode, sha, size: files.get(path)?.length })
      data.push(Buffer.from((dir ? '40000' : mode) + ' ' + name + '\0'), Buffer.from(sha, 'hex'))
    }
    return object('tree', Buffer.concat(data))
  }
  const sha = build('')
  return gitTree(sha, { sha, tree, truncated: false })
}

// Keep the reviewed history when a synthetic Gallery retires its games.
// A shop check reads the companion from the same immutable Git tree.
function catalogFiles(desktop, revision, xml) {
  const { bundledShop } = require('../runtime/cartridge.cjs')
  const { filename, limit } = require('../packages/source-moves.cjs')
  const shipped = bundledShop(desktop.root, desktop.menu.target, revision.id)
  const files = new Map([['TeleOS-Shop.xml', xml ?? shipped.get('TeleOS-Shop.xml', 256 * 1024)]])
  if (shipped?.has(filename)) files.set(filename, shipped.get(filename, limit))
  const tree = publicTree(files)
  return { revision, index: () => tree, file(name, limit) {
    if (!files.has(name) && !xml) return shipped.get(name, limit)
    return tree.verify(name, files.get(name), limit)
  } }
}

module.exports = { publicTree, catalogFiles }
