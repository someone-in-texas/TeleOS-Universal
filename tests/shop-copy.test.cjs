'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { packageJob } = require('../src/runtime/shop-copy.cjs')
const { snapshot } = require('../src/runtime/shop-project.cjs')
const { project } = require('../src/packages/project.cjs')
const { directory } = require('../src/packages/files.cjs')
const { tree, recheck } = require('../src/packages/tree.cjs')
const { publish } = require('../src/packages/install.cjs')
const { scratch } = require('../tools/scratch.cjs')

function setup(t) {
  const base = fs.mkdtempSync(path.join(scratch().temp, 'copy-check-'))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const root = path.join(base, 'Library')
  fs.mkdirSync(root)
  const value = path.join(base, 'Shop')
  fs.cpSync(path.resolve(__dirname, '../vendor/contract/fixtures'), value, { recursive: true })
  const { shop } = snapshot({ library: root, value })
  function request(id) {
    const { folder, kind, details } = shop.items[id]
    return { id, kind, manifest: details.manifest, folder: path.join(value, folder) }
  }
  const game = request('example.bench'), pad = request('example.test-pad')
  const { dev, ino } = directory(root)
  const install = review => ({ ...game, root, origin: { dev, ino }, review })
  const untouched = () => assert.deepEqual(fs.readdirSync(root), [])
  return { game, pad, install, untouched, root }
}

test('SHOP-15 check a complete game and independently verify the staged runtime before activation', async t => {
  const { game, install, root, untouched } = setup(t)
  fs.writeFileSync(path.join(game.folder, 'NOTICE'), 'Keep attribution')
  fs.writeFileSync(path.join(game.folder, '.working'), 'Draft')
  const review = await packageJob(game)
  const { digest, size, count } = tree(game.folder)
  assert.deepEqual(review, { digest, size, count, runtime: project(game.folder).fingerprint })
  untouched()
  const { stage } = await packageJob(install(review))
  assert.equal(stage.published, false)
  assert.equal(stage.target, path.join(root, game.id))
  assert.ok(!fs.existsSync(path.join(stage.target, 'cartridge.xml')))
  assert.throws(() => project(stage.target))
  const installed = publish(stage, () => true)
  assert.equal(tree(installed).digest, digest)
  assert.equal(project(installed).fingerprint, review.runtime)
  assert.ok(!fs.existsSync(path.join(installed, '.working')))
  assert.equal(fs.readFileSync(path.join(installed, 'NOTICE'), 'utf8'), 'Keep attribution')
  await assert.rejects(packageJob(install(review)))
  assert.equal(tree(installed).digest, digest)
})

test('SHOP-15 reject changed contents, unapproved games and mismatches with no active or abandoned files', async t => {
  const { game, install, untouched } = setup(t)
  const review = await packageJob(game)
  const wrong = 'f'.repeat(64)
  for (const request of [
    { ...game, manifest: wrong }, { ...game, id: 'sample.other' }, { ...game, kind: 'system' },
    install({ ...review, runtime: wrong }), install({ ...review, digest: wrong }),
    { ...install(review), origin: { dev: 0n, ino: 0n } }
  ]) {
    await assert.rejects(packageJob(request), /Check the package/)
    untouched()
  }
  fs.writeFileSync(path.join(game.folder, 'NOTICE'), 'Changed package')
  await assert.rejects(packageJob(install(review)))
  untouched()
  const next = await packageJob(game)
  fs.appendFileSync(path.join(game.folder, 'site/index.html'), '<script>modified</script>')
  await assert.rejects(packageJob(install(next)))
  await assert.rejects(packageJob(game))
  untouched()
})

test('SHOP-15 verify controller companions without transferring them into the library', async t => {
  const { pad, untouched } = setup(t)
  const image = path.join(pad.folder, 'companion')
  fs.writeFileSync(image, 'review me')
  const review = await packageJob(pad)
  assert.equal(review.count, 2)
  assert.ok(!review.records && !review.runtime)
  const job = await packageJob({ ...pad, review })
  recheck(job.records)
  fs.writeFileSync(image, 'different')
  assert.throws(() => recheck(job.records))
  await assert.rejects(packageJob({ ...pad, review }))
  untouched()
})

test('SHOP-15 stop a pending worker cooperatively and join it before returning', async t => {
  const { game, install, untouched } = setup(t)
  const review = await packageJob(game)
  const abort = new AbortController()
  const job = packageJob(install(review), abort.signal)
  abort.abort()
  await assert.rejects(job)
  untouched()
  await assert.rejects(packageJob(install(review), abort.signal))
  untouched()
})
