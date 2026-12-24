'use strict'
const { createHash } = require('node:crypto')
const { parse, check, structure, single, optional, minimumVersion } = require('../packages/xml.cjs')
const { boundedLabel } = require('../packages/characters.cjs')
const { packageVersion, updatePolicy, githubSource } = require('../packages/identity.cjs')
const { packageListing } = require('../packages/listing.cjs')
const { buttons, axes } = require('./reports.cjs')
const { Profiles } = require('./profiles.cjs')

const fields = new Map([
  ['button', ['name', 'byte', 'bit']],
  ['hat', ['byte', 'shift', 'first']],
  ['trigger', ['name', 'byte', 'min', 'max']],
  ['axis', ['name', 'byte', 'format', 'min', 'center', 'max', 'invert']]
])

function number(value) {
  // The Mac reader strips 0x before parsing the signed digits. Check
  // the entire token first so parseInt cannot accept trailing junk.
  check(typeof value === 'string' && /^(?:[+-]?\d+|0[xX][+-]?[a-fA-F0-9]+)$/.test(value),
    'Invalid controller number')
  const result = /^0x/i.test(value) ? Number.parseInt(value.slice(2), 16) : Number(value)
  check(Number.isSafeInteger(result), 'Invalid controller number')
  return result === 0 ? 0 : result
}

function attributes(node, allowed, children) {
  check(node, 'Missing controller field')
  structure(node, allowed, children)
  return Object.fromEntries(Object.entries(node.attrs).map(([key, raw]) => {
    const value = raw.trim()
    check(boundedLabel(value, 120), 'Invalid controller field')
    return [key, value]
  }))
}

function report(node) {
  const { id, bytes } = attributes(node, ['id', 'bytes'], [...fields.keys()])
  check(node.children.length <= 22)
  const items = node.children.map(child => {
    const values = attributes(child, fields.get(child.tag))
    const item = { kind: child.tag }
    for (const [key, value] of Object.entries(values)) {
      if (key === 'name' || key === 'format') item[key] = value
      else if (key === 'invert') {
        check(['true', 'false'].includes(value))
        item.invert = value === 'true'
      } else item[key] = number(value)
    }
    return item
  })
  return { id: number(id), bytes: number(bytes), fields: items }
}

function personalProfile(bytes) {
  const root = parse(bytes, 65536)
  check(root.tag === 'controller', 'Choose a controller package')
  const controls = root.attrs.driver?.trim() === 'gamecontroller' ? ['buttons', 'axes'] : ['device', 'report']
  const { schema, id, name, version, driver, layout, updatePolicy: policy } = attributes(root,
    ['schema', 'id', 'name', 'version', 'driver', 'layout', 'updatePolicy'],
    ['match', 'repository', 'minimumTeleOSVersion', 'shopListing', ...controls])
  check(schema === '1' && ['gamecontroller', 'hid'].includes(driver), 'Use a schema 1 personal input mapping')
  const minimum = minimumVersion(root)
  if (minimum) packageVersion(minimum)
  const repository = optional(root, 'repository', 240)
  const profile = {
    id, name, version, driver, layout, minimum, updatePolicy: updatePolicy(policy, version),
    repository: repository && githubSource(repository).url, listing: packageListing(root),
    manifest: createHash('sha256').update(bytes).digest('hex'), bundled: false,
    matches: root.children.filter(n => n.tag === 'match').map(n => attributes(n, ['vendor', 'category']))
  }
  if (driver === 'gamecontroller') {
    const buttonMap = single(root, 'buttons'), axisMap = single(root, 'axes')
    profile.buttons = buttonMap ? attributes(buttonMap, [...buttons, 'capture']) : {}
    profile.axes = axisMap ? attributes(axisMap, axes) : {}
  } else {
    const device = attributes(single(root, 'device'), ['vendorID', 'productID', 'product', 'transport', 'usage'])
    profile.device = { ...device, vendorID: number(device.vendorID), productID: number(device.productID) }
    profile.report = report(single(root, 'report'))
  }
  // Reject an invalid mapping independently of the installed catalog. None
  // of these values select code, a native driver, a file or a motor.
  new Profiles().addPersonal(profile)
  return profile
}

module.exports = { personalProfile }
