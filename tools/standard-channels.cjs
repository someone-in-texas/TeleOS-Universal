'use strict'
const { execFileSync } = require('node:child_process')
const { isDeepStrictEqual } = require('node:util')
const { verifyChannels } = require('../src/host/channels.cjs')
const { prepareReader } = require('../src/host/source-channels.cjs')

// The normal checkout console builds only for the machine it is running on.
// Device, power and credential helpers still need their own explicit choices.
function standardLaunch(target, options) {
  return target.support === 'primary' && options.nativeArch === target.arch && options.consoleMode &&
    !options.smoke && !options.selection && !options.channelBuild && !options.minimal && !options.boot &&
    (!options.bundle || options.bundle === 'official') && !options.orbit
}

function prepare(root, target) {
  const [program, ...args] = target.platform === 'win32' ? ['py', '-3'] : ['python3']
  return JSON.parse(execFileSync(program, [...args, '-I', '-B', '-S', 'tools/standard_channels.py'], {
    cwd: root, timeout: 15000, maxBuffer: 65536, windowsHide: true, encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }))
}

function standardChannels(root, target, scratch, {
  build = prepare, verify = verifyChannels, reader = prepareReader, warn = console.warn
} = {}) {
  try {
    const plan = build(root, target)
    if (Object.hasOwn(plan, 'channel')) {
      const { channel } = plan
      if (!isDeepStrictEqual(plan, { target: target.id, channel })) throw new Error('Wrong channel build')
      verify(root, channel)
      return '--channels=' + channel
    }
    const id = reader(root, scratch, plan, target)
    warn('Using the read-only package checker. Managed installs need a native channel helper. See docs/updates.md.')
    return '--channel-reader=' + id
  } catch {
    // Do not search out/ for an alternative or accept an unchecked source.
    warn('Package checks are unavailable. Check the local Python and native helper setup in docs/updates.md.')
  }
}

module.exports = { standardLaunch, standardChannels }
