'use strict'
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { readers } = require('./mac-readers.cjs')
const { checkResults } = require('./recorded.cjs')
const { createHash } = require('node:crypto')
const { readGame } = require('../src/packages/cartridge.cjs')

// Both readers see identical manifest and page bytes. No game, script,
// library, external entity, repository or log is opened for execution.
const pages = new Map(['index.html', 'log.htm', 'site/title.HTM', 'site/guide.html', 'site/index.html',
  'build/site/index.html', '%20.html', '100%.html', 'A B.txt', 'A%20B.txt',
  'site 50%/start%20page.html', 'site 50%/log%.htm']
  .map(name => [name, Buffer.from('Page ' + name)]))
const manifest = '<cartridge schema="1" id="example.flight"><title>Flight</title><runtime type="web"/></cartridge>'
const field = text => manifest.replace('</cartridge>', text + '</cartridge>')
const web = text => manifest.replace('type="web"', 'type="web" ' + text)
const identify = text => manifest.replace('example.flight', text)
const selectors = value => field('<input controllerPanel="#' + value + '" windowedOnly="#&#xe9;"/>')
const limit = 'x'.repeat(8 * 1024 ** 2 - Buffer.byteLength(selectors('')))
const checks = []
function check(data, accepted) {
  checks.push({ bytes: Buffer.from(data), accepted })
}

for (const value of [
  manifest, '\ufeff' + manifest, identify('a'), identify('a.b-c.d7'),
  identify('a'.repeat(63) + '.' + 'b'.repeat(56)),
  manifest.replace('Flight', ' Sky &amp; Water &#x2605; '),
  manifest.replace('Flight', '舞'.repeat(80)), manifest.replace('Flight', '🐈'.repeat(80)),
  ...['a\u0301', '👩‍👧', '🇨🇦', '🏌🏽‍♀️', '👨‍👩‍👧‍👦'].map(s => manifest.replace('Flight', s.repeat(80))),
  field('<developer>' + 'a\u0301'.repeat(100) + '</developer><genre>' + '👩‍👧'.repeat(40) + '</genre>'),
  field('<description>' + 'e\u0301'.repeat(480) + '</description><controls>' +
    '🎮️'.repeat(360) + '</controls>'),
  field('<players max="4"/><input gamepads="standard"/>'),
  field('<players min="3" max="4"/><input gamepads="horipad-native" controllerPanel="#test" windowedOnly=".file"/>'),
  field('<version> 1.2.0 </version><developer>Sender</developer><genre>Sky</genre>' +
    '<description>Fly high.</description><controls>Go</controls><updated>2024-02-29</updated>'),
  field('<version> </version><developer/><genre> </genre><description/><controls/><updated/>'),
  field('<minimumTeleOSVersion> 99.1.0-alpha.1+test </minimumTeleOSVersion>'),
  field('<version>2.0</version><updatePolicy>release</updatePolicy>'),
  field('<version>legacy</version><updatePolicy>commit</updatePolicy>'),
  field('<repository> https://github.com/example/flight.git </repository>'),
  field('<developerLog src="log.htm"/>'), web('root="." entry="index.html" network="offline"'),
  web('root="site" entry="title.HTM" suspension="cooperative" network="https"')
    .replace('</cartridge>', '<developerLog src="guide.html"/></cartridge>'),
  web('root="build/site"'), field('<developerLog src="log.htm"><source html=" source/index.html " ' +
    'assets=" art "><import path=" styles " bundle=" app-*.css "/></source></developerLog>'),
  web('viewportWidth="640"'), web('viewportWidth="3840"'), web('viewportWidth="+1024"'),
  web('entry="%20.html" network="offline"'), web('entry="%20.html" network="https"'),
  web('root="site 50%" entry="start%20page.html"').replace('</cartridge>',
    '<developerLog src="log%.htm"/></cartridge>'),
  field('<developerLog src="100%.html"/>'),
  field('<players min=" 2 " max="4 "/>'), web('root=" site " entry=" title.HTM "'),
  web('viewportWidth=" 1280 " suspension=" managed " network=" https "'),
  identify(' example.flight '), manifest.replace('schema="1"', 'schema=" 1 "').replace('"web"', '" web "'),
  field('<input gamepads=" standard " controllerPanel=" #test " windowedOnly=" .file "/>'),
  field('<developerLog src=" log.htm "/>'), manifest.replace('Flight', '&#x85;Flight&#x85;'),
  field('<repository>&#xFEFF;https://github.com/example/flight</repository>'),
  field('<developer>&#x200B;Studio&#x85;</developer>'),
  field('<version>2.0</version><updatePolicy>&#x85;version&#x200B;</updatePolicy>'),
  field('<custom/>'), manifest.replace('Flight', '<![CDATA[Flight]]>'),
  manifest.replace('Flight', '<b>Flight</b>'), field('<input controllerPanel="' + 'a'.repeat(1025) + '"/>'),
  field('<input windowedOnly="' + 'é'.repeat(2048) + '"/>'),
  field('<input controllerPanel="' + 'a'.repeat(4097) + '"/>'),
  field('<input controllerPanel="#' + 'x'.repeat(4096) + '" windowedOnly="#' + 'é'.repeat(2048) + '"/>'),
  selectors(limit),
  manifest.replace('Flight', '<![CDATA[A &amp; <B>]]>'),
  manifest.replace('Flight', '<![CDATA[A &]]> <b>B <em>C</em> D</b> E'),
  field('<developer>A <i>Studio</i></developer><genre>2<sup>D</sup></genre>'),
  field('<description>First\r\nSecond<![CDATA[\r\n<fly> &amp;]]></description>'),
  field('<controls>Up&#x9;Down\n<b>A</b> &amp; B</controls>'),
  field('<controls>Move<br/>Sideways</controls>'), manifest.replace('Flight', 'A<![CDATA[]]>B'),
  field('<custom name="ignored"/>'), field('<custom><![CDATA[ignored]]></custom>'),
  field('<custom><runtime type="web" network="https"/><repository>https://github.com/o/r</repository></custom>'),
  manifest.replace('Flight', '<span lang="en">Flight</span>'),
  manifest.replace('Flight', '<runtime type="web"/>Flight'),
  manifest.replace('Flight', 'F<runtime type="web" network="https">light</runtime>'),
  manifest.replace('<title>', '<title lang="en">'),
  manifest.replace('Flight', 'Fl<!--ig-->ht'),
  field('<description> A <sup data-source="path">B <!--C--> D</sup> E</description>'),
  field('<controls>A<!-- &amp; -->B</controls><description>a<!--\r\nB \r-->C</description>'),
  field('<version><![CDATA[1.0]]></version>'), field('<version>👩‍👧</version>'),
  field('<version><![CDATA[1.0]]></version><updatePolicy><![CDATA[release]]></updatePolicy>'),
  field('<version><![CDATA[1.0]]></version><updatePolicy>version</updatePolicy>'),
  field('<version>1.<!--2.-->3</version><updatePolicy>commit</updatePolicy>'),
  field('<version lang="en">1</version><updatePolicy>commit</updatePolicy>'),
  field('<version><b>1.0</b></version>'), field('<updated><![CDATA[2024-02-29]]></updated>'),
  field('<updated>2024-<b>02-29</b></updated>'),
  field('<repository><![CDATA[https://github.com/example/game]]></repository>'),
  field('<minimumTeleOSVersion>1<![CDATA[.0]]></minimumTeleOSVersion>'),
  manifest.padEnd(8 * 1024 ** 2)
]) check(value, true)

for (const value of [
  '', Buffer.from([0xff]), manifest.replace('Flight', 'A\0B'), '<!DOCTYPE cartridge>' + manifest,
  manifest.replace('schema="1"', 'schema="2"'), manifest.replace('id=', 'identity='),
  ...['', 'Example', '.a', 'a.', 'a..b', 'a.b-', '0', 'a.1', 'a._', 'a/b', 'a'.repeat(64),
    'a'.repeat(63) + '.' + 'b'.repeat(57)].map(identify),
  manifest.replace('Flight', ' '), manifest.replace('Flight', 'a'.repeat(81)), field('<title>Again</title>'),
  ...['a\u0301', '👩‍👧', '🇨🇦', '🏌🏽‍♀️', '👨‍👩‍👧‍👦'].map(s => manifest.replace('Flight', s.repeat(81))),
  field('<genre>' + 'a\u0301'.repeat(41) + '</genre>'),
  field('<description>' + 'a\u0301'.repeat(481) + '</description>'),
  manifest.replace('Flight', '<i></i>'), manifest.replace('Flight', 'a<![CDATA[' + 'b'.repeat(80) + ']]>'),
  manifest.replace('Flight', 'A<b>' + 'x'.repeat(80) + '</b>'),
  field('<description>' + 'x'.repeat(480) + '\nA</description>'),
  field('<controls><![CDATA[' + 'x'.repeat(361) + ']]></controls>'),
  manifest.replace('<runtime type="web"/>', ''), manifest.replace('web', 'native'), field('<runtime type="web"/>'),
  field('<developerLog src="index.html"/>'), field('<developerLog src="gone.html"/>'),
  field('<developerLog src="log.htm"><source html="../index.html"/></developerLog>'),
  field('<developerLog src="log.htm"><source html="log.html"><import path="old" bundle="*.exe"/></source></developerLog>'),
  field('<players min="2"/>'), field('<players min="2" max="1"/>'), field('<players max="5"/>'),
  field('<players min="0"/>'), field('<input gamepads="invalid"/>'), field('<updated>2025-02-29</updated>'),
  field('<minimumTeleOSVersion>1.02</minimumTeleOSVersion>'),
  field('<minimumTeleOSVersion>&#xA0;2.1.0</minimumTeleOSVersion>'),
  field('<minimumTeleOSVersion>2.1.0&#xFEFF;</minimumTeleOSVersion>'),
  field('<minimumTeleOSVersion>2</minimumTeleOSVersion><minimumTeleOSVersion>3</minimumTeleOSVersion>'),
  field('<minimumTeleOSVersion><x>1</x></minimumTeleOSVersion>'),
  field('<custom><minimumTeleOSVersion>1</minimumTeleOSVersion></custom>'),
  field('<custom minimumTeleOSVersion="2"/>'),
  field('<description><b minimumTeleOSVersion="1">Text</b></description>'),
  manifest.replace('Flight', 'Flight<em><minimumTeleOSVersion>2</minimumTeleOSVersion></em>'),
  field('<minimumTeleOSVersion>1<!--2--></minimumTeleOSVersion>'),
  field('<minimumTeleOSVersion><![CDATA[1.02]]></minimumTeleOSVersion>'),
  field('<repository>https://git<!--hub-->.com/example/game</repository>'),
  field('<updatePolicy>re<!--l-->ease</updatePolicy>'),
  field('<version><b>1</b></version><updatePolicy>version</updatePolicy>'),
  field('<version lang="en">1.2.3</version><updatePolicy>release</updatePolicy>'),
  field('<version>1.<!--2.-->3</version><updatePolicy>version</updatePolicy>'),
  field('<version><![CDATA[v1]]></version><updatePolicy><![CDATA[release]]></updatePolicy>'),
  field('<updatePolicy>version</updatePolicy>'), field('<updatePolicy>unknown</updatePolicy>'),
  field('<repository>https://example.com/example/flight</repository>'),
  field('<repository>https://github.com/example/flight&#xFEFF;</repository>'),
  ...['root=".."', 'root="/site"', 'root="site//"', 'root="missing"', 'entry="gone.html"',
    'entry="index.js"', 'entry="site/../index.html"', 'entry=".Git/index.html"', 'entry="/index.html"',
    'entry="site\\index.html"', 'network="http"', 'suspension="manual"', 'viewportWidth="639"',
    'viewportWidth="3841"', 'viewportWidth="1.5"'].map(web), manifest.padEnd(8 * 1024 ** 2 + 1),
  selectors(limit + 'x')
]) check(value, false)

const readMac = () => readers(({ home, env, compile }) => {
  const exe = compile(`import Foundation
@main enum Compare {
    static func main() throws {
        let base = URL(fileURLWithPath: "site-data", isDirectory: true).standardizedFileURL
        let xml = base.appendingPathComponent("cartridge.xml")
        var results: [Any] = []
        for i in 0..<Int(CommandLine.arguments[1])! {
            let file = URL(fileURLWithPath: "input-" + String(i))
            try FileManager.default.moveItem(at: file, to: xml)
            defer { try? FileManager.default.removeItem(at: xml) }
            guard let g = try? Cartridge(at: xml) else {
                results.append(NSNull())
                continue
            }
            let parts = g.site.pathComponents.dropFirst(base.pathComponents.count)
            let prefix = parts.isEmpty ? "" : parts.joined(separator: "/") + "/"
            let fields: [String: Any?] = [
                "id": g.id, "title": g.title, "version": g.version, "developer": g.developer,
                "description": g.summary, "genre": g.genre, "controls": g.controls, "updated": g.updated,
                "minPlayers": g.players.lowerBound, "maxPlayers": g.players.upperBound,
                "repository": g.repository?.url, "minimum": g.minimumTeleOSVersion, "policy": g.updatePolicy?.rawValue,
                "prefix": prefix, "entry": g.entry, "log": g.developerLog, "entryHash": g.entryDigest,
                "source": g.logSource?.html, "assets": g.logSource?.assets,
                "managed": g.managed, "network": g.allowHTTPS ? "https" : "offline",
                "rawHoripad": g.rawHoripad, "viewportWidth": g.viewportWidth,
                "panel": g.controllerPanel, "windowedOnly": g.windowedOnly
            ]
            results.append(fields.compactMapValues { $0 })
        }
        FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: results))
    }
}`)
  for (const [name, bytes] of pages) {
    const file = path.join(home, 'site-data', name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, bytes, { flag: 'wx' })
  }
  for (const [i, item] of checks.entries()) {
    fs.writeFileSync(path.join(home, 'input-' + i), item.bytes, { flag: 'wx' })
  }
  // One accepted selector fills the entire remaining manifest budget.
  const result = spawnSync(exe, [String(checks.length)], { env, cwd: home, timeout: 30000, maxBuffer: 9 * 1024 ** 2,
    killSignal: 'SIGKILL', encoding: 'utf8' })
  if (result.error) throw result.error
  assert.equal(result.status, 0, 'Mac cartridge checks did not finish')
  return JSON.parse(result.stdout)
})

function inspect(bytes) {
  let game
  try { game = readGame(new Map([...pages, ['cartridge.xml', bytes]])) } catch { return null }
  const { info, metadata, entry, prefix, network, log, minimum, repository, policy } = game
  const { hasLog, entryHash, ...details } = info
  assert.equal(hasLog, Boolean(log))
  return Object.fromEntries(Object.entries({ ...details, ...metadata, entry, prefix, network, log, minimum,
    source: game.source?.html, assets: game.source?.assets,
    repository, policy, entryHash: Buffer.from(entryHash, 'hex').toString('base64') }).filter(([, v]) => v != null))
}

function run(mac) {
  const counts = { accepted: 0, rejected: 0 }
  const games = checks.map((item, i) => {
    const observed = inspect(item.bytes)
    if (mac) assert.equal(Boolean(mac[i]), item.accepted, 'Mac case ' + (i + 1))
    assert.equal(Boolean(observed), item.accepted, 'Universal case ' + (i + 1))
    counts[item.accepted ? 'accepted' : 'rejected']++
    return observed
  })
  const hash = bytes => createHash('sha256').update(bytes).digest('hex')
  const cases = { pages: Array.from(pages, ([name, bytes]) => [name, hash(bytes)]),
    manifests: checks.map(item => hash(item.bytes)) }
  checkResults('cartridges', cases, { games }, mac && { games: mac })
  return counts
}

if (require.main === module) console.log(JSON.stringify(run(readMac())))
module.exports = () => run()
