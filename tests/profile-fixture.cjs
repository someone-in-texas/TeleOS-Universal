'use strict'
const { createHash } = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const { encode } = require('../src/photos/pixels.cjs')

const digest = bytes => createHash('sha256').update(bytes).digest('hex')

// Two private input roots with identical basenames and different contents.
// Their source order deliberately differs from catalog order.
function pair(root) {
  const profile = { ...require('../vendor/contract/profiles/minimal.json'), id: 'pair', resources: [] }
  for (const [name, pixel] of [['violet', 125], ['cobalt', 35]]) {
    const folder = path.join(root, name + ' export', 'Sample')
    fs.mkdirSync(folder, { recursive: true })
    const id = 'example.' + name
    const version = name === 'violet' ? '<version>1.2</version>' : ''
    const raw = {
      'cartridge.xml': '<cartridge schema="1" id="' + id + '"><title>' + name + '</title>' + version +
        '<icon src="icon.png"/><runtime type="web"/></cartridge>',
      'index.html': '<!doctype html><title>' + name + '</title><body>' + name + '</body>',
      'icon.png': encode({ width: 8, height: 8, rgba: Buffer.alloc(8 * 8 * 4, pixel) })
    }
    const files = {}
    for (const [file, value] of Object.entries(raw)) {
      fs.writeFileSync(path.join(folder, file), value, { flag: 'wx' })
      files[file] = digest(value)
    }
    profile.resources.push({ id, kind: 'cartridge', version: version ? '1.2' : 'unversioned', root: name,
      source: 'Sample', destination: 'Cartridges/' + name, notices: ['license', 'notice'], files })
  }
  fs.writeFileSync(path.join(root, 'pair.local.json'), JSON.stringify(profile), { flag: 'wx' })
  return profile
}

module.exports = { pair }
