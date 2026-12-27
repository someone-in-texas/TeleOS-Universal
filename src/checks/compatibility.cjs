'use strict'
const assert = require('node:assert/strict')
const { read, until } = require('./renderer.cjs')

async function verifyCompatibility(desktop, tools) {
  const { contents, window } = desktop
  assert.ok(desktop.smoke && contents.isOffscreen() && !window.isVisible())
  const size = window.getContentSize(), minimum = window.getMinimumSize()
  try {
    window.setMinimumSize(850, 480)
    window.setContentSize(850, 480)
    desktop.resize()
    await walkthrough(desktop, tools)
  } finally {
    window.setMinimumSize(...minimum)
    window.setContentSize(...size)
    desktop.resize()
  }
}

async function walkthrough(desktop, { changed, keys, paint }) {
  const { menu, contents } = desktop
  assert.ok(desktop.smoke && contents.isOffscreen())
  const before = structuredClone(menu.storage.values)
  const click = key => desktop.dispatch('click-' + key)
  const focused = async id => assert.equal(await read(contents, async function focus(expected) {
    const end = performance.now() + 4000
    while (document.activeElement.dataset.id !== expected && performance.now() < end) {
      await new Promise(requestAnimationFrame)
    }
    return document.activeElement.dataset.id
  }, id), id)
  await click('category-system')
  await click('about')
  await focused('compatibility')
  keys(contents, 'Return')
  await focused('trialStart')
  await desktop.dispatch('back', true)
  await focused('compatibility')
  assert.ok(!desktop.compatibility)
  await desktop.dispatch('select', true)
  await focused('trialStart')
  await paint(contents, 'compatibility')
  await desktop.dispatch('select')
  const check = desktop.compatibility
  assert.equal(check.step, 'playing')
  const trial = check.game.game.contents
  assert.equal(trial.session.isPersistent(), false)
  assert.notEqual(trial.session, contents.session)
  assert.ok(!desktop.capture.permitted())
  keys(trial, 'Return')
  await until(trial, function first() { return state.stars === 1 })
  await desktop.dispatch('select', true)
  await until(trial, function second() { return state.stars === 2 })
  if (process.argv.includes('--snapshot')) await paint(trial, 'starTrail')
  await read(trial, function goHome() { document.querySelector('#star').click() })
  await focused('trialResume')
  assert.equal(check.step, 'paused')
  assert.equal(check.stars, 2)
  await desktop.dispatch('select')
  await until(trial, function resumed() { return state.resumed && !document.querySelector('#star').disabled })
  keys(trial, 'Return')
  await until(trial, function third() { return state.stars === 3 })
  await read(trial, function finish() { document.querySelector('#star').click() })
  await changed(function gameFinished() { return check.step === 'play' })
  assert.deepEqual(check.report.automatic, { sandbox: 'passed', canvas: 'passed', save: 'passed', resume: 'passed' })
  for (const step of ['play', 'display', 'audio', 'controller']) {
    assert.equal(check.step, step)
    await click('trialSkip')
  }
  assert.equal(check.step, 'summary')
  await focused('trialReview')
  assert.ok(await read(contents, function allResults() {
    const list = document.querySelector('#checkInstructions')
    return list.querySelectorAll('dd').length === 9 && list.scrollHeight <= list.clientHeight + 1 &&
      [...list.querySelectorAll('dl > div')].every(row => row.scrollWidth <= row.clientWidth + 1)
  }))
  await paint(contents, 'compatibilityResults')
  await desktop.dispatch('select', true)
  await focused('trialResults')
  const [text, locked] = await read(contents, function review() {
    return [document.querySelector('.localReport').textContent, document.querySelector('[data-id="trialExport"]').disabled]
  })
  assert.ok(locked && text === check.text && Buffer.byteLength(text) <= 4096)
  assert.ok(await read(contents, function readable() {
    const box = document.activeElement.getBoundingClientRect()
    return box.height > 0 && box.top >= 0 && box.bottom <= innerHeight + 1 &&
      [...document.querySelectorAll('#layer .description, #layer .choices, #layer .choice')].every(
        node => node.scrollWidth <= node.clientWidth + 1)
  }))
  await paint(contents, 'compatibilityReport')
  assert.ok(Object.values(JSON.parse(text).observed).every(item => item === 'skipped'))
  await desktop.dispatch('right', true)
  await until(contents, function scrolled() { return document.querySelector('#checkInstructions').scrollTop > 0 })
  keys(contents, 'Return')
  await focused('trialReview')
  keys(contents, 'Return')
  await focused('trialResults')
  assert.equal(await read(contents, function sameReport() {
    return document.querySelector('.localReport').textContent
  }), text)
  await click('trialExport')
  await focused('trialReview')
  assert.equal(check.step, 'confirm')
  await desktop.dispatch('back')
  await click('trialCancel')
  await focused('compatibility')
  await desktop.dispatch('back')
  await focused('about')
  await desktop.dispatch('hover-category-sound')
  await focused('category-sound')
  assert.equal(desktop.compatibility, null)
  assert.deepEqual(menu.storage.values, before)
}

module.exports = { verifyCompatibility }
