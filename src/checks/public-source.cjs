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

module.exports = { publicTree }
