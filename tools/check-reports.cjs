'use strict'
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { environment } = require('../src/input/service.cjs')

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
  function deny(input) {
    const result = run(input)
    assert.equal(result.status, 3, 'Native reader accepted invalid input ' + input.slice(0, 75))
    assert.ok(!result.stdout.includes('input '))
  }
  for (const invalid of ['', 'begin\n', 'usb \n', 'usb ff\n', 'usb ' + spec + '\0\n',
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

module.exports = { checkReports }
