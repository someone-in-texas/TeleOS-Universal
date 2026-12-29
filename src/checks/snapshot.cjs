'use strict'
const fs = require('node:fs')
const path = require('node:path')

async function snapshot(contents, name, rectangle) {
  if (!process.argv.includes('--snapshot') || !process.argv.includes('--smoke')) return
  // Node tests import the checks without launching a desktop. Requiring
  // Electron there can install the runtime before the verified launch.
  const { app } = require('electron')
  const home = process.env.TELEOS_PROBE_HOME
  const allowed = ['game', 'race', 'home', 'log', 'details', 'stats', 'shop', 'collections', 'paused', 'settings', 'album', 'filter',
    'captureNotice', 'emptyGallery', 'photo', 'filterPad', 'albumPad', 'selector', 'shopPreview', 'shopAbout', 'trust', 'orbit',
    'install', 'shelf', 'library', 'libraryActions', 'switchGame', 'relay', 'shopDetails', 'wishlist', 'emptyWishlist',
    'controllers', 'order', 'tester', 'battery', 'keysDefault', 'keys', 'reader', 'edge', 'types', 'import', 'localReview', 'longShelf',
    'settingsSound', 'settingsDisplay', 'settingsControllers', 'settingsKeyboard', 'settingsAccessibility',
    'settingsShops', 'settingsUpdates', 'settingsSystem', 'settingsHelp',
    'settingsSaveData', 'saveImport', 'saveStorage', 'saveGallery', 'saveAlbum', 'saveFiles', 'saveDetail', 'saveBackup',
    'compatibility', 'starTrail', 'compatibilityResults', 'compatibilityReport',
    'consoleLog', 'settingsEnd', 'settingsSmall', 'settingsTV', 'settingsScroll', 'help', 'localShop', 'manageShop', 'copy', 'power', 'shutdown', 'catalogReview', 'catalogChecks',
    'updates', 'updateItem', 'updateReview', 'updateBadge', 'rankings', 'record', 'usb', 'wireless', 'developer',
    'checkedListing', 'shopLog', 'packageSource', 'padAccess', 'packageReview', 'packageChecked', 'trustedGame',
    'padGame', 'padConfirm', 'padSource', 'padUpdate', 'mappingUpdate', 'gameUpdate', 'shopOffer', 'updateShelf',
    'previousCopy', 'requiredVersion', 'starter', 'beacon', 'search', 'paired', 'player',
    'repositoryEntry', 'repositoryReview', 'repositoryUpdate', 'shopSource', 'publicShop', 'shopAccess', 'galleryAccess',
    'folderPackage', 'personalGames', 'identityPreview', 'linkedReview', 'linkedUpdate', 'externalUpdate',
    'ownedGame', 'ownedMapping', 'restoreGame', 'restoreMapping', 'finishGame', 'finishMapping',
    'gameAccess', 'charging', 'allGames', 'smallHome', 'libraryTile', 'libraryTwentieth',
    'addGame', 'manualGame', 'hostAlert', 'padAlert', 'playerHint',
    'contrastHome', 'contrastSettings', 'contrastStats', 'contrastShop', 'contrastSelector',
    'contrastManager', 'forcedManager', 'homeReminder',
    'forcedHome', 'forcedSettings', 'forcedStats', 'forcedShop', 'forcedSelector']
  if (app.getPath('temp') !== home || !allowed.includes(name)) {
    throw new Error('Invalid diagnostic preview location')
  }
  const image = await contents.capturePage(rectangle)
  if (image.isEmpty()) throw new Error('No image to preview')
  fs.writeFileSync(path.join(home, name + '.png'), image.toPNG(), { flag: 'wx' })
}

module.exports = { snapshot }
