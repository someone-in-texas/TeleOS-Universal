'use strict'
const assert = require('node:assert/strict')
const { entry } = require('./isolation.cjs')

// Only fixed diagnostic expressions run here. No renderer-provided code.
async function verify(contents, expected, replies) {
  assert.equal(contents.getURL(), entry)
  const result = await contents.executeJavaScript(`(async () => {
    const wait = async () => {
      for (let i = 0; i < 120 && document.body.dataset.state !== 'ready'; ++i) {
        await new Promise(resolve => setTimeout(resolve, 25))
      }
      if (document.body.dataset.state !== 'ready') throw new Error('Page did not signal ready')
    }
    await wait()
    document.getElementById('check').click()
    await wait()
    const permission = await navigator.permissions.query({name:'geolocation'})
    return {
      status: document.getElementById('status').textContent,
      target: document.getElementById('target').textContent,
      runtime: document.getElementById('runtime').textContent,
      engine: document.getElementById('engine').textContent,
      webgl2: document.getElementById('gpu').textContent,
      nodeAbsent: ['process', 'require', 'module', 'Buffer', 'ipcRenderer'].every(k => !(k in window)),
      methods: Object.keys(window.hostProbe),
      popupDenied: window.open(location.href, '_blank') === null,
      geolocation: permission.state
    }
  })()`)
  assert.equal(replies(), 2)
  assert.equal(result.status, 'Host connected')
  assert.equal(result.target, expected.target)
  assert.equal(result.runtime, expected.runtime)
  assert.equal(result.engine, expected.engine)
  assert.deepEqual(result.methods, ['status'])
  assert.equal(result.nodeAbsent, true)
  assert.equal(result.popupDenied, true)
  assert.equal(result.geolocation, 'denied')
  assert.ok(['Pixel passed', 'Unavailable'].includes(result.webgl2))
  return { ...result, replies: replies(), persistent: contents.session.isPersistent() }
}

module.exports = { verify }
