'use strict'
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { setTimeout: wait } = require('node:timers/promises')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { environment, PadService } = require('../src/input/service.cjs')
const { InputSources } = require('../src/input/sources.cjs')
const { ControllerHub } = require('../src/input/hub.cjs')
const { personalProfile } = require('../src/input/manifest.cjs')
const { Profiles } = require('../src/input/profiles.cjs')
const { usbProfile } = require('../src/input/usb.cjs')
const { ReportService } = require('../src/input/report-service.cjs')
const { sample } = require('../src/checks/switch.cjs')

// Exercise the native descriptor and packet filters only in the virtual
// binary selected and verified by check-pads. No hardware calls are linked.
function checkReports({ binary, version, mode }, profile) {
  assert.equal(mode, 'virtual')
  const run = (input, arg = '--virtual-reports') => spawnSync(binary, [arg], {
    cwd: profile, env: environment(profile), input, timeout: 3000, windowsHide: true, encoding: 'utf8'
  })
  const spec = 'f00d123405010004' + Buffer.from('Example Test Pad').toString('hex')
  const header = 'reports 1 virtual ' + version + '\n'
  const config = 'usb ' + spec + '\n'
  const descriptor = '05010905a1018501050919012908750195088102050109397504950181428103093075088102c0'
  const attach = '+a ' + spec + ' ' + descriptor + '\n'
  assert.equal(run(config, '--devices-reports').status, 2)
  assert.equal(run(config, '--devices').status, 2)
  assert.equal(run('switch-pro\n', '--devices-switch').status, 2)
  checkSwitch((text) => run(text, '--virtual-switch'), version)
  function deny(input) {
    const result = run(input)
    assert.equal(result.status, 3, 'Native reader accepted invalid input ' + input.slice(0, 75))
    assert.ok(!result.stdout.includes('input '))
  }
  for (const invalid of ['', 'begin\n', 'switch-pro\n', 'horipad\n', 'usb \n', 'usb ff\n', 'usb ' + spec + '\0\n',
    'usb ' + '00'.repeat(489) + '\n', config + config, config + 'rumble 1 1 0 0 0\n',
    config + '=a 01000880\n', config + '-a\n', config + attach + attach,
    config + attach + '=a 1g\n', config + attach + '=a ' + '00'.repeat(514) + '\n']) deny(invalid)
  for (const prefix of ['0000123405010004', 'f00d000005010004', 'f00d123406010004',
    'f00d123405010001', 'f00d123405000000', 'f00d123405000201']) {
    deny('usb ' + prefix + '4444\n')
  }
  for (const identity of [spec.replace('f00d', 'ffff'), spec.replace('1234', '1235'),
    spec.replace('0501', '0401'), spec + '20']) deny(config + attach.replace(spec, identity))
  for (const bad of [
    'ff', descriptor + '0', descriptor.slice(0, -2), descriptor + descriptor,
    descriptor.replace('0905', '0906'), descriptor.replace('0905', '0902'),
    descriptor.replace('0905', '0904'), descriptor.replace('0509', '0507'),
    descriptor.replace('0905', '09050906'), descriptor.replace('0509', '0501').replace('19012908', '19302990'),
    descriptor.replace('8501', ''), descriptor.replace('8501', '8502'), descriptor.replace('8501', '8500'),
    descriptor.replace('9508', '9507').replace('7508', '7501'), descriptor.replace('9508', '960020'),
    descriptor.replace('7508', '7509'), descriptor.replace('2908', ''), descriptor.replace('1901', ''),
    descriptor.replace('a101', 'a100'), descriptor.replace('a101', 'a101a101'),
    descriptor.replace('0905', 'b40905'), descriptor.replace('0905', 'a40905'),
    descriptor.replace('0905', 'fe0100000905'), descriptor.replace('0509', '050c')
  ]) deny(config + attach.replace(descriptor, bad))

  const withAxisGroup = descriptor.replace('0939', '0901a1000939') + 'c0'
  for (const valid of [descriptor, withAxisGroup, descriptor.replace('0509', 'a4b40509')]) {
    const result = run(config + attach.replace(descriptor, valid) + '=a 01000880\n=a 0100\n' +
      '=a 0100088000\n=a 02000880\n=a 010708ff\n-a\n' + attach + '-a\n')
    assert.equal(result.status, 0)
    assert.equal(result.stdout, header + 'open 1 1\ninput 1 01000880\ninput 1 010708ff\nclose 1\nopen 2 1\nclose 2\n')
  }
  // An unnumbered report keeps its first data byte. Exercise both size
  // extremes and verify a 513-byte transfer cannot match a 512-byte report.
  for (const size of [1, 512]) {
    const hex = size === 1 ? '0001' : '0200'
    const identity = 'f00d12340400' + hex + '41'
    const count = size === 1 ? '9501' : '960002'
    const payload = '4f'.repeat(size)
    const result = run('usb ' + identity + '\n+p ' + identity + ' 05010904a10109307508' + count +
      '8102c0\n=p ' + payload + '00\n=p ' + payload + '\n-p\n')
    assert.equal(result.status, 0)
    assert.equal(result.stdout, header + 'open 1 16\ninput 1 ' + payload + '\nclose 1\n')
  }
}

function checkSwitch(run, version) {
  for (const pro of [false, true]) {
    const { profile, device, descriptor } = sample(pro)
    const fields = (pro ? '057e2009' : '0f0d00f6') + '05300031'
    const id = 'bt:' + fields + Buffer.from(device.product).toString('hex')
    const layout = descriptor.toString('hex')
    const config = profile.driver + '\n'
    const attach = '+a ' + id + ' ' + layout + '\n'
    for (const invalid of ['usb ' + id.slice(3) + '\n', 'other\n', config + config,
      config + attach.replace('bt:', ''), config + attach.replace(fields, 'ffff' + fields.slice(4)),
      config + attach.replace(fields, fields.slice(0, 4) + 'ffff' + fields.slice(8)),
      config + attach.replace(fields, fields.replace('0530', '0430')), config + attach.replace(id, id + '20'),
      sample(!pro).profile.driver + '\n' + attach, config + attach.replace(layout, layout.slice(2)),
      config + attach.replace(layout, layout + '00'), config + attach.replace(layout, layout.slice(0, -2) + 'c1'),
      config + attach + 'write 1 01000000\n', config + attach + 'rumble 1 1 0 0 0\n']) {
      const result = run(invalid)
      assert.equal(result.status, 3, 'Unexpected wireless command ' + invalid.slice(0, 48))
      assert.ok(!result.stdout.includes('input '))
    }
    const short = '3f' + '12'.repeat(11)
    const full = '30' + 'ab'.repeat(48)
    const frames = [short, short.slice(0, -2), short + '00', full.slice(0, -2), full + '00', full,
      '21' + 'ab'.repeat(48), '31' + 'ab'.repeat(48), '3f' + 'ab'.repeat(48), '30' + 'ab'.repeat(11)]
    const result = run(config + attach + frames.map(frame => '=a ' + frame + '\n').join('') + '-a\n' + attach + '-a\n')
    assert.equal(result.status, 0)
    assert.deepEqual(result.stdout.trimEnd().split('\n'), [profile.driver + ' 1 virtual ' + version,
      'open 1 1 ' + layout, 'input 1 ' + short, 'input 1 3000' + 'ab'.repeat(10) + '00'.repeat(37),
      'close 1', 'open 2 1 ' + layout, 'close 2'])
  }
}

async function checkHandoff(config) {
  assert.equal(config.mode, 'virtual')
  const example = readFileSync(join(__dirname, '../vendor/contract/fixtures/Pad/Controller.xml'))
  const pad = personalProfile(example)
  const profiles = new Profiles([pad])
  const mapping = usbProfile({ inputProfiles: profiles, profiles: [pad] }, pad.manifest)
  // Only the simulated OS service needs a vendor alias for its test joystick.
  const system = new Profiles([{ ...pad, matches: [{ vendor: 'TeleOS Test Controller' }] }])
  let failed = false
  const fail = () => { failed = true }
  const events = []
  const hub = new ControllerHub({ changed: kind => events.push(kind), output: () => assert.fail() })
  const inputs = new InputSources(profiles, event => hub.event(event))
  const os = new PadService({ ...config, profiles: system }, event => inputs.system(event), fail)
  const reports = new ReportService(config, mapping, inputs, fail)
  hub.context({ active: true, playing: true, count: 1, panel: 'playing' })
  async function until(check) {
    for (let i = 0; i < 500 && !failed; i++) {
      inputs.tick()
      if (check(hub.players[0])) return
      await wait(5)
    }
    assert.fail('Controller handoff failed')
  }
  try {
    assert.ok(await reports.started && await os.started)
    os.simulate('attach', 1)
    await until(p => p?.id === 'TeleOS Test Controller')
    const first = hub.players[0]
    assert.ok(first.motor)
    assert.equal(inputs.outputToken(first.token), 1)
    reports.simulate('open', 1, Buffer.from('05010905a1018501050919012908750195088102050109397504950181428103093075088102c0', 'hex'))
    reports.simulate('input', 1, Buffer.from([0, 1, 4, 255]))
    reports.simulate('input', 1, Buffer.from([1, 0, 8, 128]))
    await until(p => p?.id === 'f00d-1234-Test Pad')
    assert.equal(inputs.outputToken(first.token), undefined)
    assert.ok(!hub.players[0].motor && hub.devices.size === 1)
    reports.simulate('input', 1, Buffer.from([1, 1, 7, 255]))
    await until(p => p?.gate.state.buttons[0] === 1)
    assert.deepEqual(hub.frames()[0].buttons.slice(12), [1, 0, 1, 0])
    // Close the USB process with its endpoint still active.
    assert.equal(await reports.close(), true)
    await until(p => p?.id === first.id)
    assert.notEqual(first.token, hub.players[0].token)
    assert.equal(hub.devices.size, 1)
    os.simulate('detach', 1)
    await until(p => p === null)
    assert.deepEqual(events.filter(k => k !== 'power'), ['add', 'drop', 'add', 'drop', 'add', 'drop'])
    assert.equal(failed, false)
  } finally {
    await Promise.all([reports.close(), os.close()])
    inputs.close()
    hub.clear()
  }
}

module.exports = { checkReports, checkHandoff }
