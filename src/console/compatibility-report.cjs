'use strict'
const spec = require('../../vendor/contract/readiness/v1/compatibility.json')
const { version, teleosBuild: build } = require('../../package.json')

// Device names, game IDs, paths, dates and local build digests are deliberately
// not inputs to the report. Never serialize an object supplied by a renderer.
function createReport({ platform = process.platform, cpu = process.arch, env = process.env, ozone = '' } = {}) {
  const os = { win32: 'windows', linux: 'linux', darwin: 'macos' }[platform]
  let backend = os
  if (os === 'linux') {
    backend = ['wayland', 'x11'].includes(ozone) ? ozone :
      env.WAYLAND_DISPLAY && !env.DISPLAY ? 'wayland' : !env.WAYLAND_DISPLAY && env.DISPLAY ? 'x11' : 'unknown'
  }
  const skipped = names => Object.fromEntries(names.map(name => [name, 'skipped']))
  return { format: spec.format, type: spec.type, version, build, os, cpu, backend, environment: 'unsure',
    controller: 'unknown', automatic: skipped(spec.automatic), observed: skipped(spec.observed),
    limitations: spec.limitations.slice() }
}

function valid(condition) {
  if (!condition) throw new Error('Invalid compatibility summary')
}

function fields(data, names) {
  valid(data && Object.getPrototypeOf(data) === Object.prototype && Object.keys(data).length === names.length)
  for (const name of names) valid(Object.hasOwn(data, name))
}

// Use the same immutable bytes for the preview and the exclusive export.
function preview(data) {
  const { format, type, os, backend, controller, limitations, observed } = data
  const names = ['format', 'type', 'version', 'build', ...Object.keys(spec.fields), 'automatic', 'observed', 'limitations']
  fields(data, names)
  valid(format === spec.format && type === spec.type && data.version === version && data.build === build)
  valid(/^[0-9]{1,6}(?:\.[0-9]{1,6}){2}$/.test(version) && Number.isSafeInteger(build) && build > 0 && build < 1e8)
  const report = { format, type, version, build }
  for (const [key, allowed] of Object.entries(spec.fields)) {
    const value = data[key]
    valid(allowed.includes(value))
    report[key] = value
  }
  valid(backend === os || backend === 'unknown' || os === 'linux' && ['x11', 'wayland'].includes(backend))
  for (const group of ['automatic', 'observed']) {
    fields(data[group], spec[group])
    report[group] = {}
    for (const name of spec[group]) {
      const value = data[group][name]
      valid(spec[group + 'Values'].includes(value))
      report[group][name] = value
    }
  }
  valid(observed.reconnect !== 'confirmed' || observed.controller === 'confirmed')
  valid(controller !== 'none' || observed.controller !== 'confirmed')
  valid(Array.isArray(limitations) && limitations.length === spec.limitations.length &&
    spec.limitations.every((term, i) => term === limitations[i]))
  report.limitations = spec.limitations.slice()
  const text = JSON.stringify(report, null, 2) + '\n'
  valid(Buffer.byteLength(text) <= spec.limit)
  return text
}

module.exports = { createReport, preview }
