'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { setImmediate: turn } = require('node:timers/promises')
const { original, copy } = require('../src/photos/format.cjs')
const { Gallery } = require('../src/photos/gallery.cjs')

function photo(i) {
  return original({ title: 'TeleOS', source: 'TeleOS', screen: 'Home' }, '0.0.0', 320, 180, 10000 - i, 0)
}

function fixture(count, preview = async ({ id }) => Buffer.from(id)) {
  const photos = Array.from({ length: count }, (_, i) => photo(i))
  const feedback = []
  const gallery = new Gallery({
    async request(kind, input) {
      if (kind === 'index') return { photos: [...photos], skipped: 0 }
      if (kind === 'preview') return preview(input)
      if (kind === 'copy') {
        const meta = copy(photos.find(item => item.id === input.id), input.effect, 10001)
        photos.push(meta)
        return meta
      }
      throw new Error('unknown request')
    }
  }, () => {}, (...args) => feedback.push(args))
  const send = async (...commands) => {
    for (const command of commands) {
      await gallery.command(command)
      await turn()
    }
  }
  return { gallery, send, photos, feedback }
}

test('PHOTO-04 grid pages, wrap, sticky UUID, sorting and clean viewer', async () => {
  const { gallery, send, photos } = fixture(10)
  await gallery.open()
  await turn()
  assert.equal(gallery.media.size, 6)
  await send('right', 'next')
  assert.equal(gallery.cursor, 7)
  assert.equal(gallery.media.size, 4)
  await send('down')
  assert.equal(gallery.cursor, 9)
  await send('select', 'next')
  assert.equal(gallery.mode, 'viewer')
  assert.equal(gallery.cursor, 0)
  assert.equal(gallery.media.size, 1)
  await send('previous', 'hideControls')
  assert.equal(gallery.cursor, 9)
  assert.ok(gallery.clean)
  await send('back')
  assert.equal(gallery.clean, false)
  assert.equal(gallery.mode, 'viewer')
  const id = gallery.selected.id
  photos.unshift(photo(-1))
  await gallery.refresh()
  assert.equal(gallery.selected.id, id)
  assert.equal(gallery.cursor, 10)
  await send('back', 'details')
  assert.equal(gallery.view().order, 'Oldest first')
  assert.equal(gallery.cursor, 0)
  assert.equal(gallery.selected.id, id)
  await send('sortBack', 'click-photo-5')
  assert.equal(gallery.cursor, 5)
  assert.equal(gallery.mode, 'viewer')
  await send('back')
  assert.equal(await gallery.command('back'), 'exit')
  gallery.close()
  assert.equal(gallery.media.size, 0)
})

test('PHOTO-05 compare disables save, filter strip wraps and copies chain to immediate parent', async () => {
  const { gallery, send, photos, feedback } = fixture(1)
  const id = photos[0].id
  await gallery.open()
  await send('select', 'select', 'left')
  assert.equal(gallery.applied, 'Instant')
  assert.equal(gallery.media.size, 9)
  assert.ok(gallery.canSave)
  await send('details')
  assert.equal(gallery.applied, 'Original')
  assert.equal(gallery.canSave, false)
  await send('select')
  assert.equal(photos.length, 1)
  await send('click-filter-3', 'select')
  assert.equal(gallery.mode, 'viewer')
  assert.equal(gallery.selected.effect, 'Neon Glow')
  assert.equal(gallery.selected.parentID, id)
  const parentID = gallery.selected.id
  await send('select', 'right', 'select')
  assert.equal(gallery.selected.parentID, parentID)
  assert.equal(gallery.selected.originalID, id)
  assert.deepEqual(feedback, [['Copy saved', true], ['Copy saved', true]])
})

test('a late thumbnail never replaces the selected photo or survives closing Gallery', async () => {
  let finish
  const { gallery, send, photos } = fixture(8, ({ id }) => new Promise(resolve => {
    finish = () => resolve(Buffer.from(id))
  }))
  await gallery.open()
  await send('next', 'select')
  finish()
  await turn()
  assert.equal(gallery.media.size, 0)
  assert.equal(gallery.canSave, false)
  finish()
  await turn()
  assert.equal(gallery.media.get(gallery.large).toString(), photos[6].id)
  await send('select', 'right', 'select')
  assert.equal(gallery.canSave, false)
  assert.equal(photos.length, 8)
  gallery.close()
  finish()
  await turn()
  assert.equal(gallery.media.size, 0)
  assert.equal(gallery.running, false)
})

test('empty, unreadable or removed photos leave navigable states', async () => {
  const { gallery, photos, send } = fixture(0, () => { throw new Error('test') })
  await gallery.open()
  await send('select', 'next')
  assert.equal(gallery.mode, 'grid')
  gallery.include(photo(0))
  photos.push(gallery.selected)
  await send('select', 'select')
  assert.equal(gallery.mode, 'viewer')
  assert.ok(gallery.message.length)
  assert.equal(gallery.canSave, false)
  photos.length = 0
  await gallery.refresh()
  assert.equal(gallery.mode, 'grid')
  assert.equal(gallery.selected, undefined)
})
