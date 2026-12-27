'use strict'
const { userDataParent, persistentParent } = require('../src/saves/location.cjs')

// Do not pass the caller's home, credentials or an inherited TeleOS override.
// Only an interactive source console needs the durable data directory.
function launchEnvironment(root, profile, interactive, source, home) {
  const env = { TELEOS_PROBE_HOME: profile }
  if (interactive) {
    env.TELEOS_PROGRESS_PARENT = persistentParent(userDataParent(process.platform, source, home), root, profile)
  }
  for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'COMSPEC', 'LANG', 'LC_ALL', 'DISPLAY', 'WAYLAND_DISPLAY',
    'XDG_RUNTIME_DIR', 'XAUTHORITY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_SESSION_TYPE', 'XDG_CURRENT_DESKTOP']) {
    if (source[key]) env[key] = source[key]
  }
  for (const key of ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TMPDIR', 'TEMP', 'TMP',
    'XDG_CONFIG_HOME', 'XDG_CACHE_HOME', 'XDG_DATA_HOME']) env[key] = profile
  return env
}

module.exports = { launchEnvironment }
