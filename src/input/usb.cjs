'use strict'
const { compatible } = require('../updates/check.cjs')
const { version } = require('../../package.json')

function valid(value) {
  if (!value) throw new Error('Invalid USB controller selection or report')
}

function supportsUSB(profile) {
  return profile.driver === 'hid' && profile.device?.transport === 'USB' && profile.device.vendorID > 0 &&
    profile.device.productID > 0 && compatible(version, profile.minimum)
}

// The command line names one exact manifest, not a file or a device path.
// Match only a profile admitted at startup. Updating it needs a new choice.
function usbProfile(home, digest) {
  valid(typeof digest === 'string' && /^[a-f0-9]{64}$/.test(digest))
  const matches = home.profiles.filter(item => item.manifest === digest)
  valid(matches.length === 1 && supportsUSB(matches[0]))
  const mapping = home.inputProfiles.direct(matches[0].device)
  valid(mapping?.reader && mapping.id === matches[0].id)
  return mapping
}

module.exports = { supportsUSB, usbProfile }
