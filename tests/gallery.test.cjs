'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { setImmediate: turn } = require('node:timers/promises')
const { original, copy } = require('../src/photos/format.cjs')
const { Gallery } = require('../src/photos/gallery.cjs')
const { waitForPreviews } = require('../src/checks/filters.cjs')
const { waitForAlbum, waitForPhoto } = require('../src/checks/album.cjs')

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

test('PHOTO-05 cancel an eight-filter preview without creating a copy or changing the original', async () => {
  const { gallery, send, photos } = fixture(1)
  const before = structuredClone(photos)
  await gallery.open()
  await send('select', 'select', 'right')
  assert.equal(gallery.mode, 'filters')
  assert.equal(gallery.media.size, 9)
  assert.ok(gallery.canSave)
  await send('back')
  assert.equal(gallery.mode, 'viewer')
  assert.equal(gallery.selected.id, before[0].id)
  assert.deepEqual(photos, before)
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

test('PHOTO-04 a failed scan recovers missing tiles and a late failure cannot reopen Gallery', async () => {
  const tile = Promise.withResolvers(), first = Promise.withResolvers(), second = Promise.withResolvers()
  let busy = false
  const calls = []
  const { gallery, photos } = fixture(6, ({ id }) => {
    calls.push(id)
    return calls.length === 1 ? tile.promise : Buffer.from(id)
  })
  await gallery.open()
  const request = gallery.photos.request
  gallery.photos.request = async (kind, input) => {
    if (kind !== 'index') return request(kind, input)
    if (busy) return second.promise
    busy = true
    return first.promise
  }
  const scan = gallery.command('refresh')
  tile.resolve(Buffer.from('obsolete'))
  await turn()
  assert.deepEqual(calls, [photos[0].id])
  first.reject(new Error('Interrupted scan'))
  await scan
  await turn()
  assert.deepEqual(calls.slice(1), photos.map(p => p.id))
  assert.deepEqual(gallery.view().tiles.map(t => gallery.media.get(t.image).toString()), calls.slice(1))
  const late = gallery.command('refresh')
  gallery.close()
  second.reject(new Error('Folder unavailable'))
  await late
  assert.equal(gallery.active, false)
  assert.equal(gallery.message, '')
  assert.equal(gallery.media.size, 0)
  assert.equal(gallery.queue.length, 0)
})

test('PHOTO-04 moving around a grid preserves the failed scan warning until a refresh or a new view', async () => {
  const { gallery, send } = fixture(7)
  await gallery.open()
  const request = gallery.photos.request
  gallery.photos.request = (kind, input) => kind === 'index'
    ? Promise.reject(new Error('Folder unavailable'))
    : request(kind, input)
  await send('refresh')
  const warning = gallery.message
  assert.match(warning, /Refresh/)
  for (const key of ['hover-photo-0', 'hover-photo-1', 'right', 'down', 'next', 'down', 'previous', 'details']) {
    await send(key)
    assert.equal(gallery.message, warning, key)
  }
  assert.equal(gallery.cursor, 0)
  await send('click-photo-2')
  assert.equal(gallery.mode, 'viewer')
  assert.equal(gallery.cursor, 2)
  assert.equal(gallery.message, '')
  await send('back', 'refresh')
  assert.equal(gallery.message, warning)
  gallery.photos.request = request
  await send('refresh')
  assert.equal(gallery.message, '')
})

test('PHOTO-04 moving within one page or wrapping to the same photo does not reread a failed preview', async () => {
  const sizes = []
  const { gallery, send } = fixture(1, ({ limit }) => {
    sizes.push(limit)
    throw new Error('Unreadable photo')
  })
  await gallery.open()
  await send('hover-photo-0', 'down', 'hover-photo-0', 'click-photo-0')
  assert.equal(gallery.mode, 'viewer')
  await send('right', 'left', 'next', 'previous')
  assert.deepEqual(sizes, [768, 4096])
  assert.match(gallery.message, /Return to the grid/)
  await send('back', 'refresh')
  assert.deepEqual(sizes, [768, 4096, 768, 768])
  assert.match(gallery.message, /Refresh/)
})

test('PHOTO-05 clicking the current filter keeps a copy error and returns from Before when comparing', async () => {
  const { gallery, send } = fixture(1)
  await gallery.open()
  const request = gallery.photos.request
  gallery.photos.request = (kind, input) => kind === 'copy'
    ? Promise.reject(new Error('Full disk'))
    : request(kind, input)
  await send('select', 'select', 'select')
  assert.match(gallery.message, /save a copy/)
  await send('click-filter-0')
  assert.match(gallery.message, /save a copy/)
  await send('details')
  assert.ok(gallery.comparing)
  await send('click-filter-0')
  assert.ok(!gallery.comparing)
  assert.ok(gallery.canSave)
  assert.equal(gallery.message, '')
})

test('PHOTO-05 retry a pending filter if Refresh fails, whichever request finishes first', async () => {
  for (const refreshFirst of [false, true]) {
    const stale = Promise.withResolvers(), retry = Promise.withResolvers(), index = Promise.withResolvers()
    let renders = 0
    const { gallery, send, photos } = fixture(1, ({ effect, limit }) => {
      if (effect !== 'Sepia' || limit !== 4096) return Buffer.from('other')
      return ++renders === 1 ? stale.promise : retry.promise
    })
    await gallery.open()
    await send('select', 'select')
    const original = gallery.large
    const request = gallery.photos.request
    gallery.photos.request = (kind, input) => kind === 'index' ? index.promise : request(kind, input)
    const refreshing = gallery.command('refresh')
    if (!refreshFirst) {
      stale.resolve(Buffer.from('stale'))
      await turn()
      assert.equal(gallery.canSave, false)
    }
    index.reject(new Error('Folder unavailable'))
    await refreshing
    if (refreshFirst) stale.resolve(Buffer.from('stale'))
    await turn()
    assert.equal(renders, 2)
    assert.equal(gallery.large, original)
    assert.equal(gallery.canSave, false)
    await send('select')
    assert.equal(photos.length, 1)
    retry.resolve(Buffer.from('new'))
    await turn()
    assert.equal(gallery.media.get(gallery.large).toString(), 'new')
    assert.match(gallery.message, /Refresh/)
    assert.equal(gallery.rendering, false)
    assert.equal(gallery.canSave, true)
    await send('select')
    assert.equal(photos.length, 2)
    assert.equal(photos[1].parentID, photos[0].id)
  }
})

test('PHOTO-05 an immediate filter change skips the superseded full-size render', async () => {
  const strip = Promise.withResolvers()
  const requests = []
  const { gallery, send, photos } = fixture(1, ({ effect, limit }) => {
    if (effect === 'Original') return Buffer.from(effect)
    requests.push([effect, limit])
    if (requests.length === 1) return strip.promise
    return Buffer.from(effect)
  })
  await gallery.open()
  await send('select', 'select', 'right', 'right', 'right', 'select')
  assert.deepEqual(requests, [['Sepia', 240]])
  assert.equal(gallery.canSave, false)
  assert.equal(photos.length, 1)
  strip.resolve(Buffer.from('Sepia'))
  await turn()
  assert.deepEqual(requests.filter(([, size]) => size === 4096), [['Neon Glow', 4096]])
  assert.equal(requests.filter(([, size]) => size === 240).length, 8)
  assert.equal(gallery.view().filters.filter(row => row.image).length, 8)
  assert.equal(gallery.media.get(gallery.large).toString(), 'Neon Glow')
  assert.ok(gallery.canSave)
})

test('PHOTO-04 allow movement through a slow page, verify six distinct thumbnail sources in order', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const requests = []
  const { gallery } = fixture(6, ({ id }) => {
    const deferred = Promise.withResolvers()
    requests.push({ ...deferred, id })
    return deferred.promise
  })
  await gallery.open()
  const page = waitForAlbum(gallery, 6)
  for (let i = 0; i < 6; i++) {
    t.mock.timers.tick(1750)
    await turn()
    assert.equal(requests.length, i + 1)
    requests[i].resolve(Buffer.from(requests[i].id))
    await turn()
    t.mock.timers.tick(25)
    await turn()
  }
  const images = await page
  assert.equal(new Set(images).size, 6)
  assert.deepEqual(images.map(name => gallery.media.get(name).toString()), gallery.visible.map(item => item.id))
})

test('PHOTO-04 a stalled index or tile fails, even with an otherwise healthy console', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  for (const stage of ['index', 'thumbnails']) {
    const { gallery } = fixture(6, () => new Promise(() => {}))
    if (stage === 'index') {
      gallery.photos.request = () => new Promise(() => {})
      void gallery.open()
    } else await gallery.open()
    const blocked = assert.rejects(waitForAlbum(gallery, 6), { message: 'Gallery check failed (' + stage + ')' })
    t.mock.timers.tick(10000)
    await blocked
    gallery.close()
  }
})

test('PHOTO-04 partial progress cannot extend the total page limit', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const { gallery } = fixture(6, ({ id }) => new Promise(resolve => {
    setTimeout(() => resolve(Buffer.from(id)), 5000)
  }))
  await gallery.open()
  const blocked = assert.rejects(waitForAlbum(gallery, 6), /failed \(thumbnails\)/)
  for (let n = 0; n < 4; n++) {
    t.mock.timers.tick(5000)
    await turn()
  }
  await blocked
  assert.equal(gallery.media.size, 4)
  gallery.close()
})

test('PHOTO-04 never accept a missing capture, skipped file, read failure or changed selection', async () => {
  const { gallery, send } = fixture(6)
  await gallery.open()
  await turn()
  await assert.rejects(waitForAlbum(gallery, 7), /failed \(count\)/)
  gallery.skipped = 1
  await assert.rejects(waitForAlbum(gallery, 6), /failed \(count\)/)
  gallery.skipped = 0
  await send('select')
  await assert.rejects(waitForAlbum(gallery, 6), /failed \(selection\)/)
  await assert.rejects(waitForPhoto(gallery, 'different'), /failed \(selection\)/)
  assert.equal(await waitForPhoto(gallery, gallery.selected.id), gallery.large)
  const broken = fixture(6, async () => { throw new Error('Private path') }).gallery
  await broken.open()
  await turn()
  await assert.rejects(waitForAlbum(broken, 6), { message: 'Gallery check failed (worker)' })
})

test('PHOTO-05 the full preview and last thumbnail have independent deadlines', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const full = Promise.withResolvers(), last = Promise.withResolvers()
  const { gallery, send } = fixture(1, ({ effect, limit }) => {
    if (effect === 'Neon Glow' && limit === 4096) return full.promise
    if (effect === 'Instant' && limit === 240) return last.promise
    return Buffer.from(effect)
  })
  await gallery.open()
  await send('select')
  // Step through three effects without waiting for the full preview.
  for (const key of ['select', 'right', 'right', 'right']) await gallery.command(key)
  await turn()
  const ready = waitForPreviews({ gallery, menu: { pad: true } }, gallery.selected.id, 'Neon Glow', true)
  t.mock.timers.tick(5500)
  await turn()
  assert.equal(gallery.canSave, false)
  full.resolve(Buffer.from('Neon Glow'))
  await turn()
  t.mock.timers.tick(20)
  await turn()
  assert.ok(gallery.canSave)
  assert.equal(gallery.view().filters.filter(row => row.image).length, 7)
  t.mock.timers.tick(5500)
  last.resolve(Buffer.from('Instant'))
  await turn()
  t.mock.timers.tick(20)
  const { main, strip } = await ready
  assert.equal(main, gallery.large)
  assert.equal(new Set(strip).size, 8)
  assert.equal(gallery.media.get(strip[7]).toString(), 'Instant')
})

test('PHOTO-05 a stalled worker fails in the blocked phase even if the other images are ready', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  for (const stage of ['preview', 'strip']) {
    const { gallery, send } = fixture(1, ({ effect, limit }) => {
      if (stage === 'preview' && effect === 'Sepia' && limit === 4096 ||
          stage === 'strip' && effect === 'Instant' && limit === 240) return new Promise(() => {})
      return Buffer.from(effect)
    })
    await gallery.open()
    await send('select', 'select')
    const check = waitForPreviews({ gallery, menu: { pad: false } }, gallery.selected.id, 'Sepia', false)
    const failed = assert.rejects(check, { message: 'Filter check failed (' + stage + ')' })
    t.mock.timers.tick(10000)
    await failed
    gallery.close()
  }
})

test('PHOTO-05 a missing pad hint, changed selection or failed image cannot pass as a slow filter', async () => {
  const { gallery, send } = fixture(1)
  await gallery.open()
  await send('select', 'select')
  const host = { gallery, menu: { pad: true } }
  const id = gallery.selected.id
  await assert.rejects(waitForPreviews(host, id, 'Sepia', false), /failed \(input\)/)
  await assert.rejects(waitForPreviews(host, id, 'Twilight', true), /failed \(selection\)/)
  await assert.rejects(waitForPreviews(host, 'another', 'Sepia', true), /failed \(selection\)/)
  gallery.message = 'Private details'
  await assert.rejects(waitForPreviews(host, id, 'Sepia', true), { message: 'Filter check failed (worker)' })
})

test('keep only the last displayed frame while a newer filter renders and never save it', async () => {
  const pending = new Map()
  const { gallery, send, photos } = fixture(2, ({ effect, limit }) => {
    if (limit !== 4096 || effect === 'Original') return Buffer.from(effect + '-' + limit)
    return new Promise(resolve => pending.set(effect, () => resolve(Buffer.from(effect))))
  })
  await gallery.open()
  await send('select')
  const shown = gallery.view().large.image
  await send('select', 'right', 'select')
  assert.equal(gallery.view().large.image, shown)
  assert.ok(gallery.rendering)
  assert.equal(gallery.canSave, false)
  assert.equal(photos.length, 2)
  pending.get('Sepia')()
  await turn()
  assert.equal(gallery.large, shown)
  assert.equal(gallery.rendering, true)
  pending.get('B&W')()
  await turn()
  assert.ok(gallery.canSave)
  assert.equal(gallery.media.has(shown), false)
  assert.equal(gallery.media.get(gallery.large).toString(), 'B&W')
  assert.equal(gallery.media.size, 9)
  await send('right', 'left')
  assert.ok(gallery.canSave)
  pending.get('Wireframe')()
  await turn()
  assert.equal(gallery.media.get(gallery.large).toString(), 'B&W')
  await send('back', 'next')
  assert.equal(gallery.selected.id, photos[1].id)
  assert.equal(gallery.media.size, 1)
})

test('a failed preview discards the old image, leaves clean view and can recover on a different effect', async () => {
  const { gallery, send } = fixture(1, async ({ effect, limit }) => {
    if (effect === 'Sepia' && limit === 4096) throw new Error('test')
    return Buffer.from(effect)
  })
  await gallery.open()
  await send('select', 'select')
  assert.equal(gallery.rendering, false)
  assert.equal(gallery.large, undefined)
  assert.ok(gallery.message)
  assert.equal(gallery.canSave, false)
  assert.equal(gallery.media.size, 8)
  await send('hideControls', 'right')
  assert.equal(gallery.message, '')
  assert.equal(gallery.clean, false)
  assert.ok(gallery.canSave)
})

test('viewer uses the snapshot version, recorded local clock and separate grid and strip sizes', async () => {
  const dimensions = new Set()
  const { gallery, photos, send } = fixture(1, async ({ limit }) => {
    dimensions.add(limit)
    return Buffer.from([1])
  })
  photos[0] = original({ source: 'Game', title: 'Quest', gameID: 'example.quest', version: '2.4.1',
    screen: 'Game' }, '0.0.0', 2560, 1440, Date.UTC(2024, 2, 1, 0, 1, 2), -6 * 3600)
  await gallery.open()
  await send('select', 'select')
  const { large, tiles } = gallery.view()
  assert.equal(large.originVersion, '2.4.1')
  assert.equal(large.version, '0.0.0')
  assert.equal(large.game, true)
  const date = new Date(Date.UTC(2024, 1, 29, 18, 1, 2))
  const label = style => new Intl.DateTimeFormat(undefined,
    { dateStyle: 'medium', timeStyle: style, timeZone: 'UTC' }).format(date)
  assert.equal(tiles[0].date, label('short'))
  assert.equal(large.date, label('medium'))
  assert.deepEqual([...dimensions], [768, 4096, 240])
})
