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

// On the coarser grid each input is already spread over its neighbors.
// Only the sampling position of the output still needs a correction.
function coarsePhase(dest, period, x, ratio) {
  const angle = (dest + .5) * 2 * Math.PI / period
  const y = x * x
  const odd = x * (-.01836 + y * (.01564 - .00097 * y))
  const even = -.00465 + y * (.02027 - .00536 * y)
  return (Math.sin(angle) * odd + Math.cos(angle) * even / ratio) / ratio ** 3
}

// The nominal radius is the long side divided by 144. The
// measured spread rounds down at half steps. Keep the padding integral
// so an exact multiple of 48 pixels does not shift the phase.
function layout(sigma) {
  const length = Math.round(144 * sigma)
  const units = sigma <= 4 ? 50 : sigma <= 8 ? 20 : sigma <= 16 ? 10 :
    sigma <= 32 ? 5 : sigma <= 64 ? 2 : 1
  const q = Math.ceil(length * units / 144 - .5) / units
  const period = 2 ** (1 + [5.75, 9.5, 19.6, 40, 76].filter(limit => q >= limit).length)
  // Use one or two cells per period. Keep at least 1.6 cells per
  // standard deviation to preserve narrow bright lines.
  const step = sigma < 8 ? 1 : q >= 1.6 * period ? period : period / 2
  return { q, period, step, offset: Math.ceil(length / 48) }
}

// Estimate the weights once per photo. Synthetic stripes show a small
// rise before the tail falls away in steps. At very large radii a
// smooth Gaussian works better.
function aligned({ q, period, step, offset }) {
  const narrow = period === 2
  // Quadratic B-spline sampling adds a quarter of a cell's squared width.
  const spread = step === 1 ? q : Math.sqrt(q * q - .25 * step * step)
  const ratio = spread / period
  const variance = spread * spread + (narrow ? .087 : .065)
  const edge = narrow ? 3 + [3.04, 3.82, 4.35, 5.05].filter(limit => q >= limit).length :
    3 + [1.386, 1.785, 2.01, 2.36].filter(limit => q / period >= limit).length
  const lift = (narrow ? .035 : .039) * (ratio - 1.15) + .015 * (3 * ratio - edge - .5)
  const radius = Math.ceil(3.9 * q / step)
  function weight(distance) {
    const gaussian = Math.exp(-.5 * distance * distance / variance)
    if (period >= 16) return gaussian
    const tail = Math.abs(distance) / period - edge
    const peak = tail - (narrow ? .59 : .1)
    const cut = Math.max(0, tail - (narrow ? .6 : 1.07 - .42 * ratio))
    return gaussian * Math.exp(-.43 * cut ** 2.5) *
      (1 + lift * Math.exp(-peak * peak * (narrow ? 2.45 : 3.85)))
  }
  return Array.from({ length: period }, (_, i) => {
    const dest = i + offset
    const shift = dest % step - (step - 1) / 2
    const taps = Float64Array.from({ length: 2 * radius + 1 }, (_, j) => {
      const d = (radius - j) * step + shift
      const correction = step === 1 ? phase(period, dest - d, dest, d / q) / ratio ** 3 :
        coarsePhase(dest, period, d / spread, ratio)
      return weight(d) * Math.max(0, 1 + correction)
    })
    const sum = taps.reduce((t, v) => t + v, 0)
    return taps.map(v => v / sum)
  })
}

function kernels(sigma, plan) {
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
  return aligned(plan)
}

// The first and last blocks include the extended edge of the image.
// A quadratic B-spline gives a one-pixel line the same spread whether
// it lands on a grid point or halfway between points.
function axis(size, { step, offset }) {
  const indices = new Int32Array(size)
  if (step === 1) {
    for (let i = 0; i < size; i++) indices[i] = i
    return { indices, count: size }
  }
  const origin = offset % step
  for (let i = 0; i < size; i++) indices[i] = Math.floor((i + origin) / step) + 2
  const count = indices[size - 1] + 3
  const points = []
  for (let low = 0; low < count - 2; low++) {
    for (let i = 0; i < step; i++) {
      const pos = Math.min(size - 1, Math.max(0, (low - 1) * step + i - origin))
      const x = (i + .5) / step - .5
      const a = .5 * (.5 - x) ** 2 / step
      const b = (.75 - x * x) / step
      const c = .5 * (.5 + x) ** 2 / step
      // Fold the missing outer blocks into the repeated end pixels.
      if (low === 0) points.push({ pos, low, a: 1 / step, b: b + c, c })
      else if (low === count - 3) points.push({ pos, low, a, b: a + b, c: 1 / step })
      else points.push({ pos, low, a, b, c })
    }
  }
  return { indices, count, points }
}

function project(cols, rows, read) {
  const stride = 4 * cols.count
  const grid = new Float32Array(stride * rows.count)
  const input = new Float64Array(4)
  if (!cols.points) {
    let i = 0
    for (let y = 0; y < rows.count; y++) {
      for (let x = 0; x < cols.count; x++) {
        read(x, y, input)
        grid[i++] = input[0]
        grid[i++] = input[1]
        grid[i++] = input[2]
        grid[i++] = input[3]
      }
    }
    return grid
  }
  const row = new Float64Array(stride)
  let previous = -1
  for (const y of rows.points) {
    if (previous !== y.pos) {
      row.fill(0)
      for (const x of cols.points) {
        read(x.pos, y.pos, input)
        for (let k = 0; k < 4; k++) {
          const j = 4 * x.low + k
          row[j] += x.a * input[k]
          row[j + 4] += x.b * input[k]
          row[j + 8] += x.c * input[k]
        }
      }
      previous = y.pos
    }
    const start = stride * y.low
    for (let i = 0; i < stride; i++) {
      const j = start + i
      grid[j] += y.a * row[i]
      grid[j + stride] += y.b * row[i]
      grid[j + 2 * stride] += y.c * row[i]
    }
  }
  return grid
}

// Adjacent outputs read either the same grid points or windows one
// point apart. Align the weights so one pass over the row serves both.
function pairs(taps, { offset, step }) {
  return taps.map((weights, i) => {
    const padded = new Float64Array(weights.length + 1)
    padded.set(weights, (i & 1) && (i + offset) % step === 0 ? 1 : 0)
    return padded
  })
}

// Filter a span along either axis, extending the first and last pixels.
function pass(axis, pair, src, dest, stride) {
  const radius = pair[0].length / 2 - 1
  const row = new Float32Array(4 * (axis.count + pair[0].length))
  return (start, dst, first = 0, end = axis.indices.length) => {
    const base = axis.indices[first]
    const size = axis.indices[end - 1] - base + 2 * radius + 2
    for (let j = 0; j < size; j++) {
      const x = Math.min(axis.count - 1, Math.max(0, base + j - radius))
      const i = start + x * stride
      row[4 * j] = src[i]
      row[4 * j + 1] = src[i + 1]
      row[4 * j + 2] = src[i + 2]
      row[4 * j + 3] = src[i + 3]
    }
    for (let x = first; x < end; x += 2) {
      const even = pair[x & (pair.length - 1)]
      const odd = pair[(x + 1) & (pair.length - 1)]
      let r0 = 0, g0 = 0, b0 = 0, a0 = 0
      let r1 = 0, g1 = 0, b1 = 0, a1 = 0
      let i = 4 * (axis.indices[x] - base)
      for (let j = 0; j < even.length; j++) {
        const r = row[i++], g = row[i++], b = row[i++], a = row[i++]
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
      dest[dst] = r0
      dest[dst + 1] = g0
      dest[dst + 2] = b0
      dest[dst + 3] = a0
      dst += stride
      if (x + 1 < end) {
        dest[dst] = r1
        dest[dst + 1] = g1
        dest[dst + 2] = b1
        dest[dst + 3] = a1
        dst += stride
      }
    }
  }
}

// Only the halo is reduced. Keep the bright edge at full resolution.
// Expand a band of rows at a time so the temporary planes stay small
// even at the 48 megapixel capture limit.
function bloom(width, height, sigma, read) {
  const plan = layout(sigma)
  const cols = axis(width, plan), rows = axis(height, plan)
  const grid = project(cols, rows, read)
  const pair = pairs(kernels(sigma, plan), plan)
  const stride = 4 * cols.count
  const size = Math.min(256, height)
  const band = new Float32Array(stride * size)
  const output = new Float32Array(4 * width)
  const vertical = pass(rows, pair, grid, band, stride)
  const horizontal = pass(cols, pair, band, output, 4)
  let top = -size, current = -1
  return (x, y, out) => {
    if (y !== current) {
      if (y < top || y >= top + size) {
        top = Math.floor(y / size) * size
        const end = Math.min(height, top + size)
        for (let i = 0; i < stride; i += 4) vertical(i, i, top, end)
      }
      horizontal((y - top) * stride, 0)
      current = y
    }
    const i = 4 * x
    for (let k = 0; k < 4; k++) out[k] = output[i + k]
  }
}

module.exports = { bloom }
