'use strict'
const { effects, check } = require('./format.cjs')

const clamp = v => Math.min(255, Math.max(0, Math.round(v)))
const luma = (r, g, b) => .2125 * r + .7154 * g + .0721 * b
const between = (n, length) => Math.max(0, Math.min(n, length - 1))

// Evaluate color filters in linear light. Tabulate the sRGB transfer
// functions once per worker rather than raising each channel to a power.
const linear = x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4
const light = Float64Array.from({ length: 256 }, (_, n) => linear(n / 255))
const colors = Uint8Array.from({ length: 65536 }, (_, n) => {
  const x = n / 65535
  return clamp(255 * (x <= .0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - .055))
})
const encode = x => colors[Math.round(Math.min(1, Math.max(0, x)) * 65535)]

function ramp(from, to) {
  const low = from.map(linear)
  const step = to.map((c, i) => linear(c) - low[i])
  return (out, i, value) => {
    for (let c = 0; c < 3; c++) out[i + c] = encode(low[c] + value * step[c])
  }
}

const teal = ramp([.004, .01, .04], [.23, 1, .88])
const sunset = ramp([.055, .018, .2], [1, .65, .5])
const paper = ramp([.02, .024, .08], [1, .89, .68])

// Smooth fits to a synthetic gray ramp. Estimate the tint in linear light
// from the brightness, then keep 8% of the original channel as in PhotoStore.
function sepia(input, t, a, b, c, d, e) {
  const tone = t * (a + t * (b + t * (c + t * (d + t * e))))
  return encode(.08 * light[input] + .92 * tone)
}

// Compare both diagonals of a 2×2 footprint in each color channel. Keep
// values above 1 through the tint so the strongest edges turn white.
function edgePower(rgba, i, right, down) {
  const a = light[rgba[i]] - light[rgba[right + down]]
  const b = light[rgba[right]] - light[rgba[i + down]]
  return a * a + b * b
}

function centers(size, block, inverted) {
  const samples = new Uint32Array(2 * size)
  // Match the single-precision grid transform, including exact boundaries
  // on odd-sized images when 1 / block has a repeating binary expansion.
  const inverse = Math.fround(1 / block)
  for (let i = 0; i < size; i++) {
    // The grid has a boundary at the image center. In the Mac coordinate
    // system the positive Y axis runs from bottom to top.
    const x = (inverted ? size - i : i + 1) - .5 - size / 2
    const center = (Math.floor(Math.fround(x * inverse)) + .5) * block
    const sample = (inverted ? -center : center) + (size - 1) / 2
    samples[2 * i] = between(Math.floor(sample), size)
    samples[2 * i + 1] = between(Math.ceil(sample), size)
  }
  return samples
}

function pixelate({ width, height, rgba }, out, block) {
  const columns = centers(width, block, false)
  const rows = centers(height, block, true)
  for (let y = 0; y < height; y++) {
    const top = rows[2 * y] * width
    const bottom = rows[2 * y + 1] * width
    for (let x = 0; x < width; x++) {
      const i = 4 * (y * width + x)
      const left = columns[2 * x], right = columns[2 * x + 1]
      // Block centers land on pixels or halfway between. Average the
      // neighboring samples in the encoded image before color conversion.
      for (let c = 0; c < 3; c++) {
        out[i + c] = Math.round((rgba[4 * (top + left) + c] + rgba[4 * (top + right) + c] +
          rgba[4 * (bottom + left) + c] + rgba[4 * (bottom + right) + c]) / 4)
      }
      out[i + 3] = rgba[i + 3]
    }
  }
}

function edges({ width, height, rgba }, intensity) {
  const edge = Buffer.alloc(width * height)
  const pixel = (x, y) => {
    const i = (between(y, height) * width + between(x, width)) * 4
    return luma(rgba[i], rgba[i + 1], rgba[i + 2])
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = pixel(x + 1, y) - pixel(x - 1, y)
      const dy = pixel(x, y + 1) - pixel(x, y - 1)
      edge[y * width + x] = clamp(Math.sqrt(dx * dx + dy * dy) * intensity)
    }
  }
  return edge
}

// Two sliding passes keep bloom cost independent of the display scale.
function blur(buffer, lines, size, radius, across) {
  const stride = across ? 1 : lines
  const value = Buffer.allocUnsafe(buffer.length)
  for (let line = 0; line < lines; line++) {
    const base = across ? line * size : line
    const sample = i => buffer[base + between(i, size) * stride]
    let sum = 0
    for (let i = -radius; i <= radius; i++) sum += sample(i)
    for (let i = 0; i < size; i++) {
      value[base + i * stride] = Math.round(sum / (2 * radius + 1))
      sum += sample(i + radius + 1) - sample(i - radius)
    }
  }
  return value
}

function screen(color, light) {
  return 255 - (255 - clamp(color)) * (255 - clamp(light)) / 255
}

// Match names, colors and scale of PhotoStore. These portable sRGB effects
// approximate Core Image. Never modify a source image in place.
function render(image, effect) {
  check(effects.includes(effect))
  if (effect === 'Original') return image
  const { width, height, rgba } = image
  const scale = Math.max(.3, Math.max(width, height) / 1440)
  const out = Buffer.allocUnsafe(rgba.length)
  if (effect === 'Pixel') {
    pixelate(image, out, Math.max(3, Math.round(12 * scale)))
    return { width, height, rgba: out }
  }
  const frequency = 2 * Math.PI / Math.max(3, 7 * scale)
  const cos = frequency * Math.cos(.53), sin = frequency * Math.sin(.53)
  const neon = effect === 'Neon Glow'
  const edge = neon ? edges(image, 3.2) : null
  const radius = Math.round(10 * scale)
  const bloom = neon ? blur(blur(edge, height, width, radius, true), width, height, radius, false) : null
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2]
    const y = luma(r, g, b)
    out[i + 3] = rgba[i + 3]
    let red, green, blue
    switch (effect) {
      case 'Sepia': {
        const t = luma(light[r], light[g], light[b]) ** (1 / 2.4)
        red = sepia(r, t, -.00617, 1.44578, -1.19047, 1.25825, -.51110)
        green = sepia(g, t, -.02914, .47260, .17041, .79608, -.42251)
        blue = sepia(b, t, -.00821, .06636, -.19903, .57228, .49118)
        break
      }
      case 'B&W':
        red = green = blue = encode(1.12 * luma(light[r], light[g], light[b]) - .06)
        break
      case 'Wireframe': {
        const right = i / 4 % width === width - 1 ? i : i + 4
        const down = i + width * 4 >= rgba.length ? 0 : width * 4
        teal(out, i, 5.5 * luma(edgePower(rgba, i, right, down),
          edgePower(rgba, i + 1, right + 1, down), edgePower(rgba, i + 2, right + 2, down)))
        continue
      }
      case 'Neon Glow': {
        const light = edge[i / 4] * .78 + bloom[i / 4] * 1.5
        const channel = n => screen(y + (n - y) * 1.55 - 33, light * (.55 + (n - y) / 180 + n / 510))
        red = channel(r)
        green = channel(g)
        blue = channel(b)
        break
      }
      case 'Twilight':
        sunset(out, i, luma(light[r], light[g], light[b]))
        continue
      case 'Halftone': {
        // Two perpendicular waves cross at the screen center (150, 150)
        // in lower-left coordinates. Fit the modulation and transition
        // width to flat gray patches at the Mac sharpness setting of .83.
        const u = i / 4 % width + .5 - 150
        const v = height - Math.floor(i / 4 / width) - .5 - 150
        const waves = Math.sin(u * cos + v * sin) + Math.sin(v * cos - u * sin)
        const threshold = .5 + .825 * waves / 4
        const tone = .5 + (luma(light[r], light[g], light[b]) - threshold) / .17
        paper(out, i, Math.min(1, Math.max(0, tone)))
        continue
      }
      case 'Instant':
        red = .82 * r + .12 * y + 20
        green = .8 * g + .11 * y + 14
        blue = .69 * b + .07 * y + 28
        break
    }
    out[i] = clamp(red)
    out[i + 1] = clamp(green)
    out[i + 2] = clamp(blue)
  }
  return { width, height, rgba: out }
}

module.exports = { render }
