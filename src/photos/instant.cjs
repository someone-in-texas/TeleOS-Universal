'use strict'

// A least-squares approximation to Instant on synthetic RGB swatches.
// The matrices give a base tint plus two stages of smooth tone curves.
// Work in normalized units and clamp only when writing the final bytes.
// See docs/console.md for calibration and tests/mac-photos.cjs for comparison.

// Centered sRGB, brightness and offset for each base color.
const base = [
  [0.02906, -0.2495, 0.03311, 0.5491, 0.48259],
  [0.00643, -0.19017, 0.09451, 0.50449, 0.60678],
  [-0.00712, -0.00919, 0.36273, 0.01362, 0.52472]
]

// The same inputs plus the three centered linear-light components.
const tones = [
  [0.01851, -0.73069, -0.02634, -1.43184, -0.1954, -0.01655, 0.61056, 0.22977],
  [-0.51237, 3.3911, 0.56983, -1.86104, 0.1131, -0.19171, -0.39892, 0.03455],
  [0.1012, -1.12807, 1.20865, 1.51433, -0.13538, -0.27143, -1.97289, -1.34057],
  [0.48705, 0.4711, -0.45036, -8.20961, -2.88335, 1.15585, -1.664, 1.43329],
  [-0.09211, -2.01591, -1.91776, 1.17005, 0.40106, -0.02503, 2.15848, 1.63188],
  [-3.76419, -1.44989, -0.08428, 2.59215, 1.19001, 0.59234, 0.60876, 0.23369],
  [0.52817, 0.75126, 0.00202, -0.69954, -2.05597, -4.80145, -1.16171, -0.3981],
  [-0.02388, 2.34443, 0.2283, -0.19081, 0.25076, 0.04396, -1.00841, -0.24751]
]

// Tone weights, offset and red, green and blue adjustments.
const mixes = [
  [-0.21828, -0.80237, -0.51094, -1.5547, -0.77286, 2.26858, -2.43768, 4.04696, -6.9825, -0.13713, 0.12681, 0.42093],
  [-10.46911, -2.6398, -1.79246, -0.33492, -2.6108, -5.421, -3.33138, -5.17614, 6.172, -0.14501, -0.0223, 0.01062],
  [-2.66257, 1.67344, 0.81492, -2.25837, 0.93403, -3.04742, 2.11455, -7.68813, 3.77465, -0.19607, 0.15368, 0.80668],
  [-4.80866, 0.51809, -5.53067, -0.81802, -6.27058, -0.35093, -1.04376, -9.89732, 2.35997, -0.01273, 0.02387, 0.1934],
  [-1.89704, -0.02477, -0.48962, -0.29935, -0.71753, -1.51214, -0.79319, -1.83455, 1.22691, 0.36193, -0.18688, -0.13255],
  [3.25855, 2.72629, -1.07451, -1.37296, -0.14898, -2.70139, 3.11427, -4.2919, 2.16144, -0.16686, -0.09288, -0.0392],
  [-1.21884, -1.25455, 0.3886, -2.44354, -0.08456, 1.70575, -0.81851, 1.62924, -4.50626, 0.1048, 0.33782, 0.11737],
  [4.85394, -3.78938, -1.6596, 2.18223, -1.65357, 5.20703, -2.437, 11.36185, -5.56153, -0.06461, -0.00786, 0.32025],
  [-6.2799, -2.05383, -4.47119, -9.11223, -3.20632, 2.52436, 4.60588, -8.16062, -3.17772, 0.00727, 0.06037, 0.00845]
]

const curve = x => x / Math.sqrt(1 + x * x)

// Build the smooth response on a regular grid once, on first use. Only the
// eight neighboring samples matter for a pixel, even on a large capture.
const steps = 24
const row = 3 * (steps + 1)
const plane = row * (steps + 1)

function response(linear, luma) {
  const table = new Float32Array(plane * (steps + 1))
  const count = tones.length
  const values = new Float64Array(count)
  const inputs = Array.from({ length: steps + 1 }, (_, i) => ({ value: i / steps - .5, light: linear(i / steps) }))
  const tint = (weights, r, g, b, level) =>
    weights[0] * r + weights[1] * g + weights[2] * b + weights[3] * level + weights[4]
  let i = 0
  for (const blue of inputs) for (const green of inputs) for (const red of inputs) {
    const r = red.value, g = green.value, b = blue.value
    const R = red.light, G = green.light, B = blue.light
    const level = Math.sqrt(luma(R, G, B)) - .5
    for (let c = 0; c < 3; c++) table[i + c] = tint(base[c], r, g, b, level)
    for (let j = 0; j < count; j++) {
      const w = tones[j]
      values[j] = curve(tint(w, r, g, b, level) + w[5] * (R - .31) + w[6] * (G - .31) + w[7] * (B - .31))
    }
    for (const w of mixes) {
      let sum = w[count]
      for (let j = 0; j < count; j++) sum += w[j] * values[j]
      const strength = curve(sum)
      for (let c = 0; c < 3; c++) table[i + c] += strength * w[count + 1 + c]
    }
    i += 3
  }
  return table
}

function createInstant(linear, luma, clamp) {
  const cell = Uint8Array.from({ length: 256 }, (_, x) => Math.min(steps - 1, Math.floor(x * steps / 255)))
  const part = Float64Array.from(cell, (n, x) => x * steps / 255 - n)
  let table
  return function instant(r, g, b, out, i) {
    table ??= response(linear, luma)
    const x = part[r], y = part[g], z = part[b]
    const start = 3 * cell[r] + row * cell[g] + plane * cell[b]
    for (let c = 0; c < 3; c++) {
      const a = start + c, d = a + plane
      const lower = (1 - y) * ((1 - x) * table[a] + x * table[a + 3]) +
        y * ((1 - x) * table[a + row] + x * table[a + row + 3])
      const upper = (1 - y) * ((1 - x) * table[d] + x * table[d + 3]) +
        y * ((1 - x) * table[d + row] + x * table[d + row + 3])
      out[i + c] = clamp(255 * ((1 - z) * lower + z * upper))
    }
  }
}

module.exports = { createInstant }
