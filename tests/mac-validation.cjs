'use strict'
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const { spawnSync } = require('node:child_process')
const { readers } = require('./mac-readers.cjs')
const { readDirect } = require('../src/packages/files.cjs')

const shop = '--validate-shop'
const pad = '--validate-controller'
const fixtures = path.resolve(__dirname, '../vendor/contract/fixtures')
const bundled = process.argv[2] === '--bundled'
if (process.argv.length !== (bundled ? 3 : 2)) throw new Error('Use node tests/mac-validation.cjs [--bundled]')

function entry(home) {
  const source = fs.readFileSync(path.join(home, 'Sources/TeleOS/TeleOSApp.swift'), 'utf8')
  function method(name) {
    const start = source.indexOf('    private static func ' + name + '(')
    const end = source.indexOf('\n    }\n', start)
    assert.ok(start > 0 && end > start)
    return source.slice(start, end + 6)
  }
  // Use only the two offline entry points. The real application's main,
  // permissions and device diagnostics are never compiled.
  return [
    'import Foundation',
    'enum Resources { static var shops: URL { URL(fileURLWithPath: "Shops") } }',
    '@main enum OfflineValidation {',
    '  static func main() {',
    '    let args = Array(CommandLine.arguments.dropFirst(2))',
    '    switch CommandLine.arguments[1] {',
    '    case "--validate-shop": validateShop(args)',
    '    case "--validate-controller": validateProfile(args)',
    '    default: exit(64)',
    '    }',
    '  }',
    method('validateShop'), method('validateProfile'),
    '}'
  ].join('\n')
}

function controller(mac, universal) {
  if (universal.at(-1).startsWith('USB profile SHA-256 ')) {
    assert.match(universal.pop(), /^USB profile SHA-256 [a-f0-9]{64}$/)
  }
  assert.equal(mac.length, universal.length)
  for (let i = 0; i < mac.length; i++) {
    const prefix = /^(Buttons |Axes )/.exec(mac[i])?.[0]
    if (!prefix) {
      assert.equal(mac[i], universal[i])
      continue
    }
    assert.ok(universal[i].startsWith(prefix))
    const values = line => JSON.parse(line.slice(prefix.length))
    const expected = values(mac[i]), observed = values(universal[i])
    assert.equal(observed.length, expected.length)
    for (const [n, value] of observed.entries()) {
      assert.equal(value === 0, expected[n] === 0)
      assert.ok(Math.abs(value - expected[n]) < 1e-7)
    }
  }
}

readers(({ home, env, compile }) => {
  const exe = compile(entry(home))
  const validator = path.resolve(__dirname, '../tools/validate.cjs')
  const guard = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission' : '--experimental-permission'
  const options = [guard, '--allow-fs-read=*', '--require', path.join(__dirname, 'offline-check.cjs'), validator]
  const counts = { shops: 0, controllers: 0, invalid: 0 }
  function invoke(command, args, code) {
    const result = spawnSync(command, args, { cwd: home, env, timeout: 15000, maxBuffer: 1024 ** 2,
      stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' })
    if (result.error) throw result.error
    assert.equal(result.status, code, 'Unexpected validator status for ' + path.basename(command) + ' in case ' +
      (counts.shops + counts.controllers + counts.invalid + 1))
    if (code === 64) {
      assert.ok(result.stderr.trim())
      return []
    }
    return result.stdout.trimEnd().split('\n')
  }
  function compare(mode, args, code = 0, selection = args) {
    const mac = invoke(exe, [mode, ...args], code)
    const output = invoke(process.execPath, [...options, mode, ...selection], code)
    if (code === 64) counts.invalid++
    else if (mode === shop) {
      assert.deepEqual(output, mac)
      counts.shops++
    } else {
      controller(mac, output)
      counts.controllers++
    }
  }

  for (const [option, name] of [['--example', 'Orbit Arcade'], ['--gallery', 'Game Gallery']]) {
    const folder = path.join(home, 'Shops', name)
    compare(shop, [option], 0, [folder])
    compare(shop, [path.join(folder, 'TeleOS-Shop.xml')])
    if (bundled) compare(shop, [option], 0, [option === '--gallery' ? '--reference-gallery' : option])
  }

  const folder = path.join(home, 'Local Shop')
  const file = path.join(folder, 'TeleOS-Shop.xml')
  for (const name of ['TeleOS-Shop.xml', 'Bench/cartridge.xml', 'Bench/site/index.html', 'Bench/site/log.html',
    'Bench/site/bench.js', 'Bench/site/bench.css', 'Pad/Controller.xml', 'Keys/Controller.xml']) {
    const dest = path.join(folder, name)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.writeFileSync(dest, readDirect(path.join(fixtures, name), 262144), { flag: 'wx' })
  }
  const xml = fs.readFileSync(file, 'utf8')
  compare(shop, [folder])
  compare(shop, [file])
  for (const args of [[], [''], [file, file], ['missing'], [path.join(folder, 'Bench')]]) compare(shop, args, 64)
  const remote = '<cartridge id="example.remote"><repository>https://github.com/example/game.git</repository>' +
    '<commit>' + 'a'.repeat(40) + '</commit></cartridge>'
  const mapping = '<controller><repository>https://github.com/example/pad</repository></controller>'
  fs.writeFileSync(file, xml.replace(/<collection[\s\S]*<\/collection>/, ''))
  compare(shop, [folder])
  for (const body of ['', remote + mapping, '<controller><folder>Keys</folder></controller>']) {
    fs.writeFileSync(file, xml.replace('</shop>', '<collection name="New">' + body + '</collection></shop>'))
    compare(shop, [folder], body ? 0 : 64)
  }
  for (const invalid of [xml.replace('format="1"', 'format="2"'), xml.replace('example.signal-shop', 'nodot'),
    xml.replace('</shop>', '<extra/></shop>'), xml.replaceAll('>Bench<', '>Missing<'),
    xml.replace('<name>', '<name><![CDATA[Name]]>'), xml.replace('<shop ', '<!DOCTYPE shop><shop '),
    xml.replace('<publisher>', '<?selection ignored?><publisher>'), xml.replace('1.0.0', '1..0'),
    xml + ' '.repeat(262144)]) {
    fs.writeFileSync(file, invalid)
    compare(shop, [folder], 64)
  }
  fs.writeFileSync(file, xml)
  fs.unlinkSync(path.join(folder, 'Bench/site/index.html'))
  compare(shop, [folder], 64)

  const sample = path.join(folder, 'Pad')
  const keys = path.join(folder, 'Keys')
  compare(pad, [keys])
  const profile = path.join(keys, 'Controller.xml')
  const source = fs.readFileSync(profile, 'utf8')
  for (const [minimum, code] of [[' \t2.1.0&#xA;', 0], ['&#xA0;2', 64], ['2&#xFEFF;', 64]]) {
    fs.writeFileSync(profile, source.replace('</controller>',
      '<minimumTeleOSVersion>' + minimum + '</minimumTeleOSVersion></controller>'))
    compare(pad, [keys], code)
  }
  fs.writeFileSync(profile, source)
  compare(pad, [sample])
  compare(pad, [path.join(sample, 'Controller.xml')])
  for (const report of ['01 07 08 fF', '01\u008507\u00a008\r\nff', '01000000', '0107037F',
    '01020101', '01040480', '01ff07fe', '01a00590']) compare(pad, [sample, '--report', report])
  for (const report of ['0102', '01 02 03', '0100030405', '00ff00ff', '0100QQ00', '01\ufeff0708ff']) {
    compare(pad, [sample, '--report', report], 64)
  }
  for (const args of [[], [keys, '--report', '010708FF'], [sample, '--report'], ['missing'],
    ['Controllers/Nintendo Switch Pro Controller'], ['Controllers/Wireless HORIPAD']]) compare(pad, args, 64)
  // Swift converts each two-byte slice independently with UInt8(radix: 16).
  for (const report of ['01+108ff', '01-008ff', '+1+7+8fF', '01+F-0+0']) {
    compare(pad, [sample, '--report', report])
  }
  for (const digit of '0123456789abcdefABCDEF') {
    compare(pad, [sample, '--report', '+1 +' + digit + ' -0 00'])
  }
  for (const report of ['01-108ff', '01-f08ff', '01++0800', '010+0800', '01+x0100',
    '01\u2212008ff', '01\uff0b708ff', '+0+108ff', '01+108f', '010x08ff']) {
    compare(pad, [sample, '--report', report], 64)
  }
  console.log(JSON.stringify(counts))
})
