'use strict'
const assert = require('node:assert/strict')
const { read, until } = require('./renderer.cjs')
const { History, orders } = require('../console/history.cjs')

// Only the disposable console sees these sessions. Feed the same clock and
// storage as a running game, including one session across local midnight.
function sessions(history, games, bundled) {
  const demo = index => games.find(game => game.id === 'demo.orbit-' + index)
  const retired = { id: 'demo.deep-field', title: 'Deep Field' }
  let elapsed = 0
  let wall
  history.clock = { now: () => elapsed, wall: () => wall }
  for (const [game, day, minutes] of [
    [retired, 0, 3], [demo(1), 2, 18], [demo(5), 3, 55], [retired, 5, 61], [demo(4), 9, 42],
    [demo(3), 13, 37], [demo(2), 19, 25], [bundled, 25, 90], [{ ...demo(0), title: 'Old title' }, 28, 20]
  ]) {
    assert.ok(game)
    wall = (day === 28 ? new Date(2024, 1, day, 23, 50) : new Date(2024, 1, day, 12)).getTime()
    history.start(game)
    elapsed += minutes * 60000
    wall += minutes * 60000
    history.pause()
  }
  return retired
}

async function verifyStatistics(desktop, { keys, paint, pointer, changed }) {
  const { menu, contents, storage, library } = desktop
  assert.ok(desktop.smoke && !desktop.live && !menu.layer && !menu.history.playing)
  const original = menu.history
  const selected = menu.home.game.id
  const order = menu.order
  const send = action => desktop.dispatch(action)
  const click = selector => pointer(contents, function center(selector) {
    const node = document.querySelector(selector)
    if (!node?.matches(':enabled')) throw new Error('No active control at ' + selector)
    const box = node.getBoundingClientRect()
    return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) }
  }, selector)
  try {
    storage.values.records = {}
    menu.history = new History(storage)
    const removed = sessions(menu.history, menu.games, library.bundled)
    menu.history.markUnread(menu.games.find(game => game.id === 'demo.orbit-3'))
    assert.deepEqual(new History(storage).timeline('demo.orbit-0'), { '2024-02-28': 600000, '2024-02-29': 600000 })
    menu.shelf('demo.orbit-0')
    const shelf = menu.games.map(game => game.id)
    menu.order = 0
    await send('library')
    await until(contents, function libraryReady() {
      const order = document.querySelector('.libraryOrder .orderControl')
      const updated = document.querySelector('.choice[aria-label*="Updated"]')
      return document.activeElement.dataset.id === 'libraryGame' && order && updated?.querySelector('.unread') &&
        updated.scrollWidth <= updated.clientWidth && updated.querySelector('.name').textContent.length === 78
    })
    await click('.orderControl button:first-child')
    await changed(function reverse() { return menu.order === orders.length - 1 })
    await until(contents, function players() { return document.querySelector('.orderControl')?.textContent.includes('Players') })
    await click('.orderControl button:last-child')
    await changed(function homeOrder() { return !menu.order })
    for (const [i, order] of orders.entries()) {
      assert.equal(menu.view().panel.order, order)
      assert.equal(menu.layer.focus, 'libraryGame')
      assert.deepEqual(menu.games.map(game => game.id), shelf)
      await send('down')
      keys(contents, 'Right')
      await changed(function sorted() { return menu.order === (i + 1) % orders.length })
    }
    assert.equal(menu.home.game.id, 'demo.orbit-0')
    assert.equal(menu.home.game.title, 'New Sky Chart')
    const index = shelf.indexOf(menu.home.game.id)
    await send(index ? 'click-libraryGame-' + index : 'click-libraryGame')
    await send('click-gameStats')
    await until(contents, function peak() {
      return document.activeElement.dataset.id === 'gameCalendar' &&
        document.querySelector('.record h2')?.textContent === 'New Sky Chart' &&
        document.querySelector('.record dd')?.textContent === '20m'
    })
    await paint(contents, 'record')
    keys(contents, 'Return')
    await until(contents, function leapDay() {
      return document.activeElement.dataset.date === '2024-02-29' && document.querySelector('.rank .name')?.textContent === 'New Sky Chart'
    })
    assert.equal(menu.layer.filter, 'demo.orbit-0')
    assert.equal(menu.layer.period, 0)
    await click('.rank')
    await changed(function clearFilter() { return !menu.layer.filter })
    await click('[data-action="period-1"]')
    await until(contents, function ranked() {
      return document.querySelector('.playTotal strong')?.textContent === '5h 48m' &&
        document.querySelectorAll('.rank').length === 8 &&
        document.querySelectorAll('.date:not(.adjacent) span').length === 9
    })
    assert.deepEqual(await read(contents, function ranking() {
      const list = document.querySelector('.rankings')
      const panel = document.querySelector('.stats').getBoundingClientRect()
      const rows = [...list.querySelectorAll('.rank')]
      const first = rows[0].querySelector('.track')
      return [rows[0].querySelector('.name').textContent, rows[1].querySelector('.name').textContent,
        Math.round(100 * first.firstChild.getBoundingClientRect().width / first.getBoundingClientRect().width),
        list.scrollHeight > list.clientHeight, list.scrollWidth <= list.clientWidth,
        panel.top >= 0 && panel.left >= 0 && panel.right <= innerWidth && panel.bottom <= innerHeight]
    }), [library.bundled.title, removed.title, 26, true, true, true])
    await paint(contents, 'rankings')
    const offset = await read(contents, function scrollRankings() {
      const list = document.querySelector('.rankings')
      list.scrollTop = list.firstElementChild.offsetHeight / 2
      return list.scrollTop
    })
    assert.ok(offset > 0)
    for (const [index, ready] of [
      [2, function lifetime() { return document.querySelector('[data-action="period-2"][aria-pressed="true"]') != null }],
      [1, function month() { return document.querySelector('[data-action="period-1"][aria-pressed="true"]') != null }]
    ]) {
      await click('[data-action="period-' + index + '"]')
      await until(contents, ready)
      assert.equal(await read(contents, function scroll() { return document.querySelector('.rankings').scrollTop }), offset)
      assert.deepEqual(await read(contents, function periodHeadings() {
        const month = document.querySelector('.month h3')
        const total = document.querySelector('.playTotal h3')
        return [month.textContent === total.textContent, month.closest('[aria-hidden="true"]') === null,
          total.getAttribute('aria-hidden')]
      }), [index === 1, true, index === 1 ? 'true' : null])
    }
    await click('.rank:nth-child(2)')
    await until(contents, function retired() {
      return document.querySelector('.statFilter span')?.textContent === 'Deep Field' &&
        document.querySelector('.rankings').scrollTop === 0 &&
        document.querySelector('.playTotal strong')?.textContent === '1h 1m'
    })
    assert.equal(menu.layer.filter, removed.id)
    keys(contents, 'Return')
    await until(contents, function allTime() {
      return document.querySelector('.playTotal strong')?.textContent === '1h 4m'
    })
    keys(contents, 'I')
    await changed(function allGames() { return menu.layer.filter === null })
    await until(contents, function reset() {
      return document.querySelectorAll('.rank').length === 8 && document.querySelector('.rankings').scrollTop === 0
    })
    assert.deepEqual(await read(contents, function calendarFocus() {
      const cursor = document.activeElement
      return [getComputedStyle(document.querySelector('#home')).visibility,
        document.querySelectorAll('.date:not([tabindex="-1"])').length,
        cursor.getAttribute('aria-describedby'), getComputedStyle(document.querySelector('#layer')).backdropFilter]
    }), ['hidden', 1, 'statFilter statTotal', 'none'])
    assert.deepEqual(await read(contents, function calendarSpeech() {
      const grid = document.querySelector('.days')
      return [grid.querySelectorAll('.weekday[aria-hidden="true"]').length,
        grid.querySelectorAll('.date[aria-label]').length,
        document.querySelector('.statLegend').getAttribute('aria-hidden'),
        document.querySelector('#statTotal').closest('[aria-live]') === null,
        document.querySelector('#statHelp').textContent.includes('Tab reaches the period buttons and ranked games.')]
    }), [7, 42, 'true', true, true])
    keys(contents, 'Tab')
    keys(contents, 'Tab', ['shift'])
    await until(contents, function focusDate() { return document.activeElement.matches('.date.current') })
    for (let i = 0; i < 4; ++i) keys(contents, 'Tab')
    await until(contents, function firstRank() {
      return document.activeElement.matches('.rank:first-child') &&
        document.activeElement.getAttribute('aria-label').includes('1 hour 30 minutes') &&
        document.querySelector('#layer').getAttribute('aria-describedby') === 'statHelp'
    })
    for (let i = 0; i < 8; ++i) keys(contents, 'PageDown')
    await until(contents, function lastRank() {
      return document.activeElement.matches('.rank:last-child') && document.querySelector('.rankings').scrollTop > 0
    })
    keys(contents, 'Tab')
    await until(contents, function wrapped() { return document.activeElement.matches('.statFilter') })
    keys(contents, 'Tab', ['shift'])
    for (let i = 0; i < 8; ++i) keys(contents, 'PageUp')
    keys(contents, 'Tab')
    await until(contents, function focusRemoved() { return document.activeElement.matches('.rank:nth-child(2)') })
    desktop.present()
    keys(contents, 'Return')
    await changed(function activatedRank() { return menu.layer.filter === removed.id })
    await until(contents, function focusedDay() {
      return document.activeElement.dataset.date === '2024-02-29' &&
        document.querySelector('#statTotal')?.textContent === 'All time, 1 hour 4 minutes, 2 days'
    })
    keys(contents, 'I')
    await changed(function clearRank() { return !menu.layer.filter })
    await until(contents, function allTitles() { return document.querySelectorAll('.rank').length === 8 })
    const pad = action => desktop.dispatch(action, true)
    await pad('select')
    await until(contents, function totals() {
      return document.activeElement.matches('.periods .padFocus') && document.querySelector('.statLegend').textContent.includes('Scroll games')
    })
    await pad('left')
    for (let i = 0; i < 8; ++i) await pad('down')
    await until(contents, function lastControllerRow() {
      const list = document.querySelector('.rankings')
      const box = list.getBoundingClientRect()
      const row = list.lastElementChild.getBoundingClientRect()
      return list.scrollTop > 0 && list.lastElementChild === document.activeElement &&
        row.bottom <= box.bottom + 1 && row.top >= box.top - 1
    })
    assert.equal(menu.layer.cursor, '2024-02-29')
    assert.equal(menu.layer.period, 1)
    await pad('select')
    assert.ok(menu.layer.filter)
    await pad('select')
    assert.equal(menu.layer.filter, null)
    await pad('back')
    await until(contents, function anchored() { return document.activeElement.dataset.date === '2024-02-29' })
    await click('[data-date="2024-02-25"]')
    await until(contents, function oneGame() {
      return document.activeElement.dataset.date === '2024-02-25' &&
        document.querySelector('.playTotal .sub')?.textContent === '1 game' &&
        document.querySelector('.playTotal h3:not([aria-hidden])')?.textContent.length > 0
    })
    await click('.month [data-action="next"]')
    await until(contents, function emptyMonth() {
      return document.activeElement.dataset.date === '2024-03-25' &&
        document.querySelector('.rankings p')?.textContent === 'No play time recorded for this period.'
    })
    await click('[data-id="today"]')
    await until(contents, function today() { return document.activeElement.matches('.date.current.today') })
    await send('back')
    assert.equal(menu.layer.focus, 'gameCalendar')
    await until(contents, function behindRecord() {
      return document.querySelector('.record') && !document.querySelector('#layer').hasAttribute('aria-describedby')
    })
    await send('back')
    assert.equal(menu.layer.focus, 'gameStats')
    await send('back')
    assert.equal(menu.contextGame.id, 'demo.orbit-0')
    assert.deepEqual(menu.games.map(game => game.id), shelf)
    return { rankedStats: true, sortOrders: orders.length }
  } finally {
    menu.history = original
    storage.values.records = original.records
    storage.write()
    menu.order = order
    menu.shelf(selected)
    desktop.present()
  }
}

module.exports = { verifyStatistics }
