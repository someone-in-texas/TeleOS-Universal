'use strict'
const { encode } = require('../src/photos/pixels.cjs')
const { seed, reconcile } = require('../src/packages/gallery.cjs')
const { catalog } = require('../src/packages/catalog.cjs')

const pin = '1'.repeat(40)
const commit = 'a'.repeat(40)
const revised = 'b'.repeat(40)
const source = 'https://github.com/example/one'
const manifest = 'TeleOS-Shop.xml'
const previous = { revision: { ...require('../reference/mac/gallery.json'), policy: 'version' }, history: [] }
function xml(version = '1.3.0', target = pin, fields = '') {
  return Buffer.from('<shop format="1"><id>' + seed.id + '</id><name>Test Gallery</name><publisher>TeleOS</publisher>' +
    '<version>' + version + '</version><description>Test</description><theme><logo>art.png</logo></theme>' +
    '<collection name="First"><cartridge id="example.one"><repository>' + source + '</repository>' +
    '<identity owner="123" repository="456"/><subdirectory>Test Game</subdirectory><commit>' + target + '</commit>' +
    '<cover src="art.png"/><screenshots source="shop"><screenshot src="shot.png" caption="Play"/></screenshots>' +
    fields + '</cartridge></collection></shop>')
}

function game(version = '1.0.0', id = 'example.one', extra = '') {
  return Buffer.from('<cartridge schema="1" id="' + id + '"><title>Example</title>' +
    '<version>' + version + '</version><runtime type="web"/>' + extra + '</cartridge>')
}
const image = color => encode({ width: 1, height: 1, rgba: Buffer.from([color, 16, 40, 255]) })

function publicFiles(options = {}) {
  const requests = [], reads = [], checked = []
  const files = new Map([[manifest, options.xml ?? xml()], ['art.png', image(34)],
    ['shot.png', options.image ?? image(56)], ['Test Game/cartridge.xml', options.game ?? game()]])
  async function reader(spec, signal) {
    requests.push(spec)
    signal?.throwIfAborted()
    const { owner, repository, branch = 'main', kind, source } = spec
    const revision = { owner, repository, branch, source,
      commit: kind === 'shop' ? options.commit ?? commit : spec.pin,
      ...(kind === 'shop' ? options.origin : options.package) }
    return {
      revision, head: revision,
      index() {
        return { entries: () => [...files.keys()].map(path => ({ path })), file(name) {
          if (kind === 'shop' && files.has(name)) return
          if (name !== 'Test Game/index.html' || options.missingPage) throw new Error('Unavailable')
        } }
      },
      async file(name, max) {
        reads.push(name)
        options.observe?.(name)
        const value = files.get(name)
        if (!value || value.length > max) throw new Error('Unexpected file')
        return Buffer.from(value)
      },
      async published() { return options.published },
      async recheck() {
        checked.push(kind)
        if (options.fail === kind) throw new Error('Unavailable')
        return revision
      }
    }
  }
  return { reader, requests, reads, checked, files }
}

function baseline() {
  return { ...previous, history: reconcile(catalog(xml())).history }
}

module.exports = { baseline, previous, manifest, source, pin, commit, revised, xml, game, image, publicFiles }
