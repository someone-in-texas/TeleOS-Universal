'use strict'

// In synthetic one-pixel stripes, the glow of a line depends on both
// where the line falls and which pixel we sample. The variation repeats
// every two or four pixels. Approximate it with odd and even terms in
// the distance from the line, mirrored across each sampling block.
function phase(period, source, dest, x) {
  const y = x * x
  if (period === 2) {
    const input = x * (-.009 + .006 * y)
    const output = x * (-.0125 + .009 * y)
    return (source & 1 ? -input : input) + (dest & 1 ? -output : output)
  }
  const angle = n => (n + .5) * Math.PI / 2
  return Math.sin(angle(source)) * x * (.018 - .0125 * y) +
    Math.cos(angle(source)) * (-.0015 + y * (.007 - .003 * y)) +
    Math.sin(angle(dest)) * x * (-.013 + .010 * y) +
    Math.cos(angle(dest)) * (-.0024 + y * (.011 - .003 * y))
}

// Estimate the weights once per photo. The reference rounds the spread
// and tapers the tail in steps. Its extended image sets the phase origin.
function aligned(sigma) {
  const units = sigma <= 4 ? 50 : 20
  // Recover the integer long side before rounding. Half steps round
  // down and an exact multiple of 48 pixels adds no extra padding.
  const extent = Math.round(144 * sigma)
  const q = Math.ceil(extent * units / 144 - .5) / units
  const narrow = q < 5.75
  const period = narrow ? 2 : 4
  const offset = Math.ceil(extent / 48)
  const ratio = q / period
  const variance = q * q + (narrow ? .087 : .065)
  const edge = narrow ? 3 + [3.04, 3.82, 4.35, 5.05].filter(limit => q >= limit).length
    : q < 7.15 ? 4 : 5
  const lift = (narrow ? .035 : .039) * (ratio - 1.15) + .015 * (3 * ratio - edge - .5)
  const radius = Math.ceil(3.9 * q)
  const base = Float64Array.from({ length: radius + 1 }, (_, i) => {
    const tail = i / period - edge
    const peak = tail - (narrow ? .59 : .1)
    const cut = Math.max(0, tail - (narrow ? .6 : 1.07 - .42 * ratio))
    return Math.exp(-.5 * i * i / variance - .43 * cut ** 2.5) *
      (1 + lift * Math.exp(-peak * peak * (narrow ? 2.45 : 3.85)))
  })
  return Array.from({ length: period }, (_, i) => {
    const dest = i + offset
    const taps = Float64Array.from({ length: 2 * radius + 1 }, (_, j) => {
      const d = radius - j
      const correction = phase(period, dest - d, dest, d / q) / ratio ** 3
      return base[Math.abs(d)] * Math.max(0, 1 + correction)
    })
    const sum = taps.reduce((t, v) => t + v, 0)
    return taps.map(v => v / sum)
  })
}

// A separate RGBA plane for every full-size intermediate would cost hundreds
// of MB at the capture limit. Keep the bright edge itself at full resolution
// and blur only its halo on a coarser grid. Each source pixel contributes
// to its four nearest samples, so thin lines survive at large scales.
function kernels(sigma, step) {
  if (sigma === 3) {
    // For images up to 432 px the reference uses a fixed radius. Fitting
    // synthetic stripes gave two mirrored responses on alternating pixels.
    // Normalize each pass to preserve a constant field, including opacity.
    const even = Float64Array.of(
      4, 14, 115, 353, 907, 1802, 3314, 5463, 8067, 10668, 12526, 13240,
      12534, 10595, 8058, 5480, 3371, 1891, 907, 394, 121, 33, 0)
    const sum = even.reduce((total, v) => total + v, 0)
    const weights = even.map(v => v / sum)
    return [weights, weights.slice().reverse()]
  }
  if (step === 1) return aligned(sigma)
  // The reduction and bilinear reconstruction also spread a point. Remove
  // the variance of those two triangular kernels from the target variance.
  const variance = (sigma ** 2 - (step ** 2 - 1) / 3) / step ** 2
  const radius = Math.ceil(3.3 * Math.sqrt(variance))
  const weights = new Float64Array(2 * radius + 1)
  let sum = 0
  for (let i = -radius; i <= radius; i++) {
    const weight = Math.exp(-.5 * i * i / variance)
    weights[i + radius] = weight
    sum += weight
  }
  const normalized = weights.map(w => w / sum)
  return [normalized, normalized]
}

function blur(grid, width, height, sigma, step) {
  const taps = kernels(sigma, step)
  const radius = (taps[0].length - 1) / 2
  // Adjacent pixels share all but one sample. Pad the two sets of
  // weights on opposite sides so one walk over the row serves both.
  const pair = taps.map((weights, i) => {
    const padded = new Float64Array(weights.length + 1)
    padded.set(weights, i & 1)
    return padded
  })
  const temp = new Float32Array(grid.length)
  pass(grid, temp, width, height, radius, pair)
  pass(temp, grid, height, width, radius, pair)
}

// Each pass filters horizontal rows and transposes its output so the next
// pass also reads consecutive samples. Extend the image at its edges.
function pass(source, dest, width, height, radius, pair) {
  const row = new Float32Array(4 * (width + 2 * radius + 1))
  for (let y = 0; y < height; y++) {
    for (let j = 0; j < row.length; j += 4) {
      const x = Math.min(width - 1, Math.max(0, j / 4 - radius))
      const i = 4 * (y * width + x)
      row[j] = source[i]
      row[j + 1] = source[i + 1]
      row[j + 2] = source[i + 2]
      row[j + 3] = source[i + 3]
    }
    for (let x = 0; x < width; x += 2) {
      const even = pair[x & (pair.length - 1)]
      const odd = pair[(x + 1) & (pair.length - 1)]
      let r0 = 0, g0 = 0, b0 = 0, a0 = 0
      let r1 = 0, g1 = 0, b1 = 0, a1 = 0
      for (let j = 0; j < even.length; j++) {
        const i = 4 * (x + j)
        const r = row[i], g = row[i + 1], b = row[i + 2], a = row[i + 3]
        const u = even[j], v = odd[j]
        r0 += r * u
        g0 += g * u
        b0 += b * u
        a0 += a * u
        r1 += r * v
        g1 += g * v
        b1 += b * v
        a1 += a * v
      }
      const dst = 4 * (x * height + y)
      dest[dst] = r0
      dest[dst + 1] = g0
      dest[dst + 2] = b0
      dest[dst + 3] = a0
      if (x + 1 < width) {
        const next = dst + 4 * height
        dest[next] = r1
        dest[next + 1] = g1
        dest[next + 2] = b1
        dest[next + 3] = a1
      }
    }
  }
}

// At native resolution no pixels need to be distributed among samples.
// Avoid the extra row, column and interpolation at these sizes.
function fullSize(width, height, sigma, read) {
  const input = new Float64Array(4)
  const grid = new Float32Array(width * height * 4)
  let i = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      read(x, y, input)
      grid[i++] = input[0]
      grid[i++] = input[1]
      grid[i++] = input[2]
      grid[i++] = input[3]
    }
  }
  blur(grid, width, height, sigma, 1)
  return (x, y, out) => {
    const j = 4 * (y * width + x)
    for (let c = 0; c < 4; c++) out[c] = grid[j + c]
  }
}

function axis(size, step) {
  // Keep a sample of the extended boundary on each side. Fold the outer
  // half of the first and last triangles into the endpoints.
  const count = Math.ceil((size - 1) / step) + 3
  const last = (count - 1) * step
  const points = []
  for (let i = 0; i <= last; i++) {
    const low = Math.min(Math.floor(i / step), count - 2)
    const frac = (i - low * step) / step
    const weight = (i === 0 || i === last ? (step + 1) / 2 : 1) / step
    points.push({ pos: Math.min(size - 1, Math.max(0, i - step)),
      low, a: (1 - frac) * weight, b: frac * weight })
  }
  return { count, points }
}

function add(buffer, i, values, weight) {
  buffer[i] += values[0] * weight
  buffer[i + 1] += values[1] * weight
  buffer[i + 2] += values[2] * weight
  buffer[i + 3] += values[3] * weight
}

function bloom(width, height, sigma, read) {
  const step = Math.max(1, Math.floor(sigma / 4))
  if (step === 1) return fullSize(width, height, sigma, read)
  const { count: w, points: cols } = axis(width, step)
  const { count: h, points: rows } = axis(height, step)
  const rgba = new Float64Array(4)
  const grid = new Float32Array(4 * w * h)
  for (const y of rows) {
    for (const x of cols) {
      read(x.pos, y.pos, rgba)
      const i = 4 * (y.low * w + x.low)
      add(grid, i, rgba, x.a * y.a)
      if (x.b) add(grid, i + 4, rgba, x.b * y.a)
      if (y.b) {
        add(grid, i + 4 * w, rgba, x.a * y.b)
        if (x.b) add(grid, i + 4 * w + 4, rgba, x.b * y.b)
      }
    }
  }
  blur(grid, w, h, sigma, step)
  return (x, y, out) => {
    const left = Math.floor(x / step), top = Math.floor(y / step)
    const dx = x / step - left, dy = y / step - top
    const i = 4 * ((top + 1) * w + left + 1)
    for (let c = 0; c < 4; c++) {
      const j = i + c, k = j + 4 * w
      out[c] = (1 - dy) * (grid[j] * (1 - dx) + grid[j + 4] * dx) +
        dy * (grid[k] * (1 - dx) + grid[k + 4] * dx)
    }
  }
}

module.exports = { bloom }
