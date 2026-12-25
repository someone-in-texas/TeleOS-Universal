'use strict'
const { effects, check } = require('./format.cjs')
const { bloom } = require('./bloom.cjs')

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

const instant = require('./instant.cjs').createInstant(linear, luma, clamp)

// Compare both diagonals of a 2×2 footprint in each color channel. Keep
// values above 1 through the tint so the strongest edges turn white.
function edgePower(rgba, i, right, down, channel) {
  const a = premultiplied(rgba, i, channel) - premultiplied(rgba, right + down, channel)
  const b = premultiplied(rgba, right, channel) - premultiplied(rgba, i + down, channel)
  return a * a + b * b
}

function premultiplied(rgba, i, channel) {
  return light[rgba[i + channel]] * (rgba[i + 3] / 255)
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
      const a = 4 * (top + left), b = 4 * (top + right)
      const c = 4 * (bottom + left), d = 4 * (bottom + right)
      // The sampled area supplies both color and opacity. Interpolate
      // premultiplied samples so invisible color cannot tint a visible block.
      const aa = rgba[a + 3], ab = rgba[b + 3], ac = rgba[c + 3], ad = rgba[d + 3]
      const sum = aa + ab + ac + ad
      out[i + 3] = Math.round(sum / 4)
      for (let k = 0; k < 3; k++) {
        out[i + k] = out[i + 3] ? Math.round((rgba[a + k] * aa + rgba[b + k] * ab +
          rgba[c + k] * ac + rgba[d + k] * ad) / sum) : 0
      }
    }
  }
}

// The measured bloom passes about 99.86% of a bright line per axis.
// Apply the combined gain to premultiplied color and opacity together.
function glow(edge, halo) {
  return edge + 1.5 * Math.max(0, .9972 * halo - edge)
}

// The screen blend is bounded where both layers overlap. Keep the
// colors of the two non-overlapping regions until the final conversion.
function screen(base, a, layer, b) {
  const mixed = base * b + layer * a - base * layer
  return base * (1 - b) + layer * (1 - a) + Math.min(a * b, Math.max(0, mixed))
}

function neon({ width, height, rgba }, out, sigma) {
  const outline = (x, y, edge) => {
    const i = 4 * (x + y * width)
    const right = x === width - 1 ? i : i + 4
    const down = y === height - 1 ? 0 : 4 * width
    // Captures are usually opaque. Check all four corners once so that
    // a transparent neighbor still gets the premultiplied calculation.
    if ((rgba[i + 3] & rgba[right + 3] & rgba[i + down + 3] & rgba[right + down + 3]) === 255) {
      for (let c = 0; c < 3; c++) {
        const a = light[rgba[i + c]] - light[rgba[right + down + c]]
        const b = light[rgba[right + c]] - light[rgba[i + down + c]]
        edge[c] = a * a + b * b
      }
    } else {
      for (let c = 0; c < 3; c++) edge[c] = edgePower(rgba, i, right, down, c)
    }
    const value = luma(edge[0], edge[1], edge[2])
    for (let c = 0; c < 3; c++) edge[c] = 3.2 * (1.9 * edge[c] - .9 * value)
    edge[3] = rgba[i + 3] / 255
  }
  const blurred = bloom(width, height, sigma, outline)
  const edge = new Float64Array(4), halo = new Float64Array(4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      outline(x, y, edge)
      blurred(x, y, halo)
      const i = (x + y * width) * 4
      const a = edge[3]
      const level = luma(light[rgba[i]], light[rgba[i + 1]], light[rgba[i + 2]])
      // At full opacity both layers cover the pixel. The screen blend
      // reduces to a single expression and encode clamps it to sRGB.
      if (a === 1) {
        out[i + 3] = 255
        for (let c = 0; c < 3; c++) {
          const base = 1.55 * light[rgba[i + c]] - .55 * level - .13
          const layer = glow(edge[c], halo[c])
          out[i + c] = encode(base + layer - base * layer)
        }
        continue
      }
      const b = glow(a, halo[3])
      const alpha = a + b - a * b
      out[i + 3] = clamp(255 * alpha)
      for (let c = 0; c < 3; c++) {
        const base = a * (1.55 * light[rgba[i + c]] - .55 * level - .13)
        const value = screen(base, a, glow(edge[c], halo[c]), b)
        out[i + c] = out[i + 3] ? encode(value / alpha) : 0
      }
    }
  }
}

// Match names, colors and scale of PhotoStore. These portable sRGB effects
// approximate Core Image. Never modify a source image in place.
function render(image, effect) {
  check(effects.includes(effect))
  if (effect === 'Original') return image
  const { width, height, rgba } = image
  const scale = Math.max(.3, Math.max(width, height) / 1440)
  const out = Buffer.allocUnsafe(rgba.length)
  if (effect === 'Neon Glow') {
    neon(image, out, 10 * scale)
    return { width, height, rgba: out }
  }
  if (effect === 'Pixel') {
    pixelate(image, out, Math.max(3, Math.round(12 * scale)))
    return { width, height, rgba: out }
  }
  const frequency = 2 * Math.PI / Math.max(3, 7 * scale)
  const cos = frequency * Math.cos(.53), sin = frequency * Math.sin(.53)
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2]
    out[i + 3] = rgba[i + 3]
    if (rgba[i + 3] === 0) {
      out[i] = out[i + 1] = out[i + 2] = 0
      continue
    }
    switch (effect) {
      case 'Sepia': {
        const t = luma(light[r], light[g], light[b]) ** (1 / 2.4)
        out[i] = sepia(r, t, -.00617, 1.44578, -1.19047, 1.25825, -.51110)
        out[i + 1] = sepia(g, t, -.02914, .47260, .17041, .79608, -.42251)
        out[i + 2] = sepia(b, t, -.00821, .06636, -.19903, .57228, .49118)
        break
      }
      case 'B&W':
        out[i] = out[i + 1] = out[i + 2] = encode(1.12 * luma(light[r], light[g], light[b]) - .06)
        break
      case 'Wireframe': {
        const right = i / 4 % width === width - 1 ? i : i + 4
        const down = i + width * 4 >= rgba.length ? 0 : width * 4
        const edges = luma(edgePower(rgba, i, right, down, 0),
          edgePower(rgba, i, right, down, 1), edgePower(rgba, i, right, down, 2))
        teal(out, i, 5.5 * edges * 255 / rgba[i + 3])
        break
      }
      case 'Twilight':
        sunset(out, i, luma(light[r], light[g], light[b]))
        break
      case 'Halftone': {
        // Two perpendicular waves cross at the screen center (150, 150)
        // in lower-left coordinates. Fit the modulation and transition
        // width to flat gray patches at the Mac sharpness setting of .83.
        const u = i / 4 % width + .5 - 150
        const v = height - Math.floor(i / 4 / width) - .5 - 150
        const waves = Math.sin(u * cos + v * sin) + Math.sin(v * cos - u * sin)
        const threshold = .5 + .825 * waves / 4
        const brightness = luma(light[r], light[g], light[b]) * (rgba[i + 3] / 255)
        const tone = .5 + (brightness - threshold) / .17
        paper(out, i, Math.min(1, Math.max(0, tone)))
        break
      }
      case 'Instant':
        instant(r, g, b, out, i)
        break
    }
  }
  return { width, height, rgba: out }
}

module.exports = { render }
