'use strict'
const { encode } = require('../src/photos/pixels.cjs')

// Draw a small original cover from the same sun, beacon and water as
// the starter. The cartridge needs no font, media service or renderer.
function cover() {
  const size = 384
  const rgba = Buffer.alloc(size * size * 4)
  const colors = [[10, 22, 58], [32, 67, 114], [206, 110, 138], [255, 189, 111], [22, 83, 115], [7, 26, 58]]
  const mix = (a, b, t) => a.map((c, i) => Math.round(c + (b[i] - c) * t))
  const ink = [12, 31, 60], light = [255, 238, 186], coral = [236, 88, 74]
  const stars = [[16, 27], [39, 15], [72, 44], [95, 18], [162, 9], [178, 33], [54, 53], [115, 30]]
  function pixel(x, y, sky) {
    let result = sky
    if (y < 64 && stars.some(([cx, cy]) => Math.abs(x - cx) + Math.abs(y - cy) <= 1)) result = light
    if ((x - 48) ** 2 + (y - 94) ** 2 < 29 ** 2) result = [255, 222, 122]
    if (y < 138) {
      if (y > 115 + 13 * Math.sin(x / 23) - 6 * Math.cos(x / 14)) result = [81, 61, 107]
      if (y > 125 + 6 * Math.sin(x / 17) - 7 * Math.cos(x / 23)) result = [32, 43, 79]
    } else {
      const ripple = Math.abs(x - 48 - 7 * Math.sin(y))
      if (y % 4 === 1 && ripple < 30 - (y - 138) / 3) result = mix(coral, light, y % 3 / 3)
      else if ((x + 5 * y * y) % 63 < 15 && y % 7 === 1) result = [84, 152, 175]
    }
    if (x < 127 && Math.abs(y - 51) < 4 + (127 - x) * .15) result = mix(result, light, .54)
    const dx = Math.abs(x - 129)
    if (y >= 66 && y <= 140 && dx < 11 + (y - 66) * .16) {
      result = Math.floor((y - .4 * x + 21) / 17) % 2 ? coral : light
      if (x > 137) result = mix(result, ink, .25)
      if (dx < 6 && y > 119 - Math.sqrt(36 - dx * dx)) result = ink
    }
    if (dx < 16 && y >= 36 && y <= 66 || dx < 22 && y >= 61 && y <= 66) result = ink
    if (dx < 12 && (dx < 3 || dx > 5) && y >= 42 && y <= 57) result = light
    if (dx <= 1 && y > 14 && y < 32) result = ink
    if (y >= 23 && y <= 37 && dx <= (y - 23) * 1.52) result = coral
    if (y >= 136 && y <= 152 && dx < 26 + (y - 136) * 2.2) result = ink
    return result
  }
  for (let y = 0; y < size; y++) {
    const row = Math.floor(y / 2)
    const band = row >= 138 ? 4 + (row - 138) / 54 : row / 46
    const i = Math.floor(band)
    const sky = mix(colors[i], colors[i + 1], band - i)
    for (let x = 0; x < size; x++) {
      const offset = 4 * (y * size + x)
      rgba.set(pixel(Math.floor(x / 2), row, sky), offset)
      rgba[offset + 3] = 255
    }
  }
  return encode({ width: size, height: size, rgba })
}

module.exports = { cover }
