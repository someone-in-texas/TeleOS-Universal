'use strict'
const fs = require('node:fs')
const path = require('node:path')

function directory (parent, name) {
  const folder = path.join(parent, name)
  try {
    fs.mkdirSync(folder, { mode: 0o700 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
  }
  const stat = fs.lstatSync(folder)
  if (!stat.isDirectory() || stat.isSymbolicLink() ||
    fs.realpathSync(folder) !== folder || fs.lstatSync(path.join(folder, '.git'), { throwIfNoEntry: false })) {
    throw new Error('Expected a direct local scratch directory outside nested repositories')
  }
  return folder
}

function scratch (root = path.resolve(__dirname, '..')) {
  const local = directory(root, '.local')
  const temp = directory(local, 'tmp')
  const cache = directory(directory(local, 'cache'), 'electron')
  return { local, temp, cache }
}
module.exports = { scratch }
