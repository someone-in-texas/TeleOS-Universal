'use strict'
const assert = require('node:assert/strict')
const { app } = require('electron')
const { read, until } = require('./renderer.cjs')
const { fitView } = require('../runtime/view.cjs')
const { timing } = require('./timing.cjs')

function shader() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 32
  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false })
  if (!gl) return { backend: 'unavailable' }
  // Classify inside the disposable document. Device names, driver
  // versions and raw renderer strings never enter the report.
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  const label = info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)
  const families = [
    [/swiftshader|llvmpipe|softpipe|software rasterizer|microsoft basic render|\bWARP\b/i, 'software'],
    [/metal/i, 'Metal'], [/Direct3D12|D3D12/i, 'D3D12'], [/Direct3D11|D3D11/i, 'D3D11'],
    [/vulkan/i, 'Vulkan'], [/openGL/i, 'OpenGL']
  ]
  const backend = families.find(([pattern]) => pattern.test(label))?.[1] || 'unknown'
  const program = gl.createProgram()
  const compile = (kind, source) => {
    const value = gl.createShader(kind)
    gl.shaderSource(value, '#version 300 es\n' + source)
    gl.compileShader(value)
    if (!gl.getShaderParameter(value, gl.COMPILE_STATUS)) throw Error('Shader failed to compile')
    gl.attachShader(program, value)
    gl.deleteShader(value)
  }
  compile(gl.VERTEX_SHADER,
    'void main(){ vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));' +
    'gl_Position=vec4(2.*p-1.,0.,1.); }')
  compile(gl.FRAGMENT_SHADER, 'precision highp float; out vec4 color;' +
    'void main(){ color=gl_FragCoord.x<16.?vec4(0.,1.,0.,1.):vec4(1.,0.,1.,1.); }')
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error('Shader failed to link')
  gl.useProgram(program)
  gl.drawArrays(gl.TRIANGLES, 0, 3)
  const pixels = new Uint8Array(8)
  gl.readPixels(15, 16, 2, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
  if (gl.getError() !== gl.NO_ERROR) throw Error('Shader read failed')
  gl.deleteProgram(program)
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return { backend, pixels: [...pixels] }
}

// Resume Web Audio from a real renderer click. Sample a nonzero waveform
// upstream of a zero gain node. The entire smoke process is also muted.
async function sound(contents) {
  await read(contents, async function prepareSound() {
    const button = document.createElement('button')
    button.style.cssText = 'position:fixed;left:0;top:0;width:100px;height:100px;z-index:99'
    document.body.append(button)
    const context = new AudioContext()
    await context.suspend()
    window.audioStatus = { context }
    const tone = context.createOscillator()
    const analyser = context.createAnalyser()
    const mute = context.createGain()
    mute.gain.value = 0
    tone.connect(analyser).connect(mute).connect(context.destination)
    tone.start()
    button.addEventListener('click', async event => {
      if (!event.isTrusted || !navigator.userActivation.isActive) return
      await context.resume()
      audioStatus.analyser = analyser
    }, { once: true })
  })
  for (const type of ['mouseDown', 'mouseUp']) {
    contents.sendInputEvent({ type, x: 30, y: 30, button: 'left', clickCount: 1 })
  }
  await until(contents, function audibleSignalBeforeMute() {
    const { context, analyser } = audioStatus
    if (!analyser || context.state !== 'running' || context.currentTime < 0.04) return false
    const samples = new Float32Array(analyser.fftSize)
    analyser.getFloatTimeDomainData(samples)
    return samples.some(v => v > .5) && samples.some(v => v < -.5)
  })
  await read(contents, async function stopSound() { await audioStatus.context.close() })
}

async function rendering({ contents, view }) {
  const { backend, pixels } = await read(contents, shader)
  if (backend !== 'unavailable') assert.deepEqual(pixels, [0, 255, 0, 255, 255, 0, 255, 255])
  const intervals = await timing(contents, 30)
  await sound(contents)
  fitView(view, { x: 0, y: 0, width: 720, height: 405 })
  await until(contents, function firstSize() { return innerWidth === 720 && innerHeight === 405 })
  fitView(view, { x: 0, y: 0, width: 960, height: 540 })
  await until(contents, function nextSize() { return innerWidth === 960 && innerHeight === 540 })
  const scale = await read(contents, function deviceScale() { return devicePixelRatio })
  assert.ok(Number.isFinite(scale) && scale > 0)
  const size = { width: 960, height: 540 }
  contents.enableDeviceEmulation({ screenPosition: 'desktop', screenSize: size, viewSize: size,
    viewPosition: { x: 0, y: 0 }, deviceScaleFactor: 2, scale: 1 })
  await until(contents, function simulatedScale() {
    return devicePixelRatio === 2 && matchMedia('(resolution: 2dppx)').matches &&
      innerWidth === 960 && innerHeight === 540
  })
  contents.disableDeviceEmulation()
  fitView(view, { x: 0, y: 0, width: 800, height: 450 })
  await until(contents, function reverted() { return innerWidth === 800 && innerHeight === 450 })
  assert.equal(await read(contents, function restoredScale() { return devicePixelRatio }), scale)
  const gpu = app.getGPUFeatureStatus()
  return {
    backend, webgl2Shader: backend === 'unavailable' ? backend : 'pixels verified', audioGesture: true,
    offscreen: { ...intervals, scale, resized: true, emulated2x: true },
    features: { webgl: gpu.webgl, video: gpu.video_decode, compositor: gpu.gpu_compositing }
  }
}

module.exports = { rendering }
