'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { spawnSync } = require('node:child_process')
const { scratch } = require('../tools/scratch.cjs')
const { validate } = require('../tools/validate.cjs')

const fixtures = path.resolve(__dirname, '../vendor/contract/fixtures')
const shop = '--validate-shop', pad = '--validate-controller'
const name = 'TeleOS-Shop.xml'
const run = (...args) => spawnSync(process.execPath, [path.resolve(__dirname, '../tools/validate.cjs'), ...args], {
  encoding: 'utf8', cwd: fixtures
})

function demo(t) {
  const folder = fs.mkdtempSync(path.join(scratch().temp, 'Demo Shop '))
  t.after(() => fs.rmSync(folder, { force: true, recursive: true }))
  fs.copyFileSync(path.join(fixtures, name), path.join(folder, name))
  for (const sub of ['Bench', 'Pad']) fs.cpSync(path.join(fixtures, sub), path.join(folder, sub), { recursive: true })
  return folder
}

test('SHOP-17 validate a local selection with spaces offline and return 64 for invalid selections', t => {
  const folder = demo(t)
  const manifest = path.join(folder, name)
  const output = validate(shop, [folder])
  assert.deepEqual(output, validate(shop, [manifest]))
  assert.match(output[1], /3 collections · 2 distinct sources/)
  assert.match(output.at(-1), /offline · 0 GitHub sources unchecked/)
  const ok = run(shop, folder)
  assert.equal(ok.status, 0)
  assert.equal(ok.stdout.trim(), output.join('\n'))
  const xml = fs.readFileSync(manifest, 'utf8')
  const script = path.join(folder, 'Bench/site/index.html')
  fs.writeFileSync(script, '<script>throw Error("never run")</script>')
  assert.deepEqual(validate(shop, [folder]), output)
  fs.unlinkSync(script)
  const missing = run(shop, folder)
  assert.equal(missing.status, 64)
  assert.equal(missing.stdout, '')
  assert.ok(!missing.stderr.includes(folder))
  fs.writeFileSync(manifest, xml.replace('format="1"', 'format="2"'))
  assert.equal(run(shop, folder).status, 64)
  for (const args of [[], [shop], [shop, '--unknown'], [shop, folder, folder], [pad, '--report']]) {
    assert.equal(run(...args).status, 64)
  }
  assert.deepEqual(fs.readdirSync(folder).sort(), ['Bench', 'Pad', name])
})

test('SHOP-17 mark remote sources unchecked in a read-only process without network or subprocesses', t => {
  const folder = demo(t)
  const manifest = path.join(folder, name)
  const pin = 'a'.repeat(40)
  const entry = '<cartridge id="sample.remote"><repository>https://github.com/example/remote.git</repository>' +
    '<commit>' + pin + '</commit><access type="purchase" url="https://shop.example.org/order"/></cartridge>'
  const controller = '<controller><repository>https://github.com/example/keys</repository></controller>'
  const xml = fs.readFileSync(manifest, 'utf8').replace('</shop>', '<collection name="Extra">' + entry + controller +
    '</collection><collection name="Again">' + entry + '</collection></shop>')
  fs.writeFileSync(manifest, xml)
  fs.writeFileSync(path.join(folder, 'index.js'), 'throw Error("shop code must stay inert")')
  fs.writeFileSync(path.join(folder, 'package.json'), '{"scripts":{"install":"node index.js"}}')
  const testArgs = [process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission',
    '--allow-fs-read=*', '--require', path.join(__dirname, 'offline-check.cjs')]
  const check = spawnSync(process.execPath, [...testArgs, path.resolve(__dirname, '../tools/validate.cjs'), shop, '.'],
    { cwd: folder, encoding: 'utf8', timeout: 5000, env: { NODE_DISABLE_COMPILE_CACHE: '1',
      ...(process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot } : {}) } })
  assert.equal(check.status, 0, check.stderr)
  assert.match(check.stdout, /5 collections · 4 distinct sources/)
  assert.ok(check.stdout.includes('Unchecked game · https://github.com/example/remote · ' + pin))
  assert.ok(check.stdout.includes('Unchecked controller · https://github.com/example/keys · unpinned'))
  assert.match(check.stdout, /offline · 2 GitHub sources unchecked/)
  assert.doesNotMatch(check.stdout, /purchase|shop\.example/)
  assert.equal((check.stdout.match(/Unchecked /g) || []).length, 2)
  assert.deepEqual(fs.readdirSync(folder).sort(), ['Bench', 'Pad', name, 'index.js', 'package.json'])
  assert.equal(fs.readFileSync(manifest, 'utf8'), xml)
})

test('SHOP-17 reject case aliases, links and hidden local resources without reading unrelated directories', t => {
  const folder = demo(t)
  const manifest = path.join(folder, name)
  const xml = fs.readFileSync(manifest, 'utf8')
  for (const bad of ['bench', 'Bench/.git', '../Bench', 'Bench//site', 'NUL']) {
    fs.writeFileSync(manifest, xml.replaceAll('>Bench<', '>' + bad + '<'))
    assert.throws(() => validate(shop, [folder]))
  }
  fs.writeFileSync(manifest, xml)
  const linked = path.join(folder, 'Pad/Controller.xml')
  fs.linkSync(linked, path.join(folder, 'Copy'))
  assert.throws(() => validate(shop, [folder]))
  fs.unlinkSync(path.join(folder, 'Copy'))
  fs.renameSync(path.join(folder, 'Pad'), path.join(folder, 'Source'))
  fs.symlinkSync(path.join(folder, 'Source'), path.join(folder, 'Pad'), 'junction')
  assert.throws(() => validate(shop, [folder]))
})

test('PAD-02 report validation reads only an XML mapping and synthetic hex bytes', () => {
  const folder = path.join(fixtures, 'Pad')
  const capture = validate(pad, [folder, '--report', ' 01 07 08 fF '])
  assert.deepEqual(validate(pad, [folder, '--report', '01\u008507\u00a008\r\nff']), capture)
  assert.deepEqual(validate(pad, [folder, '--report', '+1+7+8fF']), capture)
  for (const digit of '0123456789abcdefABCDEF') {
    const canonical = validate(pad, [folder, '--report', '010' + digit + '0000'])
    assert.deepEqual(validate(pad, [folder, '--report', '+1 +' + digit + ' -0 00']), canonical)
  }
  assert.match(capture[0], /example.test-pad · hid/)
  assert.match(capture[1], /^Buttons \[1,0/)
  assert.equal(capture[2], 'Axes [1,0,0,0]')
  assert.equal(capture[3], 'Home true · Capture true')
  assert.match(capture[4], /^USB profile SHA-256 [0-9a-f]{64}$/)
  assert.deepEqual(validate(pad, [path.join(folder, 'Controller.xml')]), [capture[0], capture[4]])
  assert.equal(validate(pad, [path.join(fixtures, 'Keys')]).length, 1)
  for (const bad of ['00 00 00 00', '01', '01 02 03', '01020304ff', '01 07 08 zx',
    '01 -1 01 00', '01 -f 00 00', '01++0800', '010+0800', '01 +x 01 00', '01\ufeff07 08 ff',
    '01\u2212008ff', '01\uff0b708ff', '+0+108ff', '01+108f', '01 0x 08 ff']) {
    assert.throws(() => validate(pad, [folder, '--report', bad]))
  }
  assert.equal(run(pad, 'Keys', '--report', '01020304').status, 64)
  assert.equal(run(pad, 'Pad', '--report', '01020304').status, 0)
})
