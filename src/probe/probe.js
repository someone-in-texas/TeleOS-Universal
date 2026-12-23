'use strict'
const byId = id => document.getElementById(id)

function pixelCheck() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 2
  const gl = canvas.getContext('webgl2')
  if (!gl) return 'Unavailable'
  gl.clearColor(0, 1, 0, 1)
  gl.clear(gl.COLOR_BUFFER_BIT)
  const pixel = new Uint8Array(4)
  gl.readPixels(1, 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return pixel.join() === '0,255,0,255' ? 'Pixel passed' : 'Pixel failed'
}

async function checkHost() {
  byId('check').disabled = true
  document.body.dataset.state = 'checking'
  try {
    const response = await window.hostProbe.status()
    if (response.protocol !== 1 || typeof process !== 'undefined' || typeof require !== 'undefined') {
      throw new Error('Unexpected environment')
    }
    for (const key of ['target', 'runtime', 'engine']) byId(key).textContent = response[key]
    byId('gpu').textContent = pixelCheck()
    byId('status').textContent = 'Host connected'
    byId('detail').textContent = 'The sandboxed page received a local reply.'
    document.body.dataset.state = 'ready'
  } catch {
    byId('status').textContent = 'Check failed'
    byId('detail').textContent = 'The local bridge or renderer check failed.'
    document.body.dataset.state = 'error'
  } finally {
    byId('check').disabled = false
  }
}

byId('check').addEventListener('click', checkHost)
checkHost()
