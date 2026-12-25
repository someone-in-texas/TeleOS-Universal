'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { render } = require('../src/photos/filters.cjs')
const { effects } = require('../src/photos/format.cjs')
const { bloom } = require('../src/photos/bloom.cjs')

function image(width, height, color) {
  const rgba = Buffer.alloc(width * height * 4)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) rgba.set(color(x, y), (y * width + x) * 4)
  }
  return { rgba, width, height }
}

function pixel({ rgba, width }, x, y = 0) {
  const i = 4 * (y * width + x)
  return [...rgba.subarray(i, i + 3)]
}

// Synthetic sRGB strip through PhotoStore.copy at the Mac 2.1.0 pin.
// Compare 8-bit channels with room for one rounding step.
const strip = image(7, 1, x => [
  ...[[0, 0, 0], [255, 255, 255], [255, 0, 0], [0, 255, 0], [0, 0, 255],
    [128, 128, 128], [39, 75, 112]][x], 255
])

function compare(effect, expected, tolerance = 1) {
  const result = render(strip, effect)
  assert.equal(expected.length, strip.width)
  expected.forEach((color, x) => {
    const actual = pixel(result, x)
    assert.ok(color.every((c, i) => Math.abs(actual[i] - c) <= tolerance),
      effect + ' sample ' + x + ' expected ' + color + ' and got ' + actual)
  })
}

test('PHOTO-05 compare the raw pixels of each effect, including the unmodified input', () => {
  const { createHash } = require('node:crypto')
  const { measure } = require('./photo-samples.cjs')
  const source = image(9, 7, (x, y) => [12 * x, 34 * y, 172, (x + y) * 18])
  const original = Buffer.from(source.rgba)
  const result = measure(source)
  assert.deepEqual(source.rgba, original)
  assert.equal(result.width, 9)
  assert.equal(result.height, 7)
  assert.deepEqual(Object.keys(result.hashes), effects)
  const hash = bytes => createHash('sha256').update(bytes).digest('hex')
  assert.equal(result.hashes.Original, hash(original))
  assert.equal(result.hashes.Twilight, hash(render(source, 'Twilight').rgba))
  assert.notEqual(result.hashes.Original, result.hashes.Twilight)
})

test('PHOTO-05 Sepia retains a fraction of the original color at 92% intensity', () => {
  compare('Sepia', [[0, 0, 0], [255, 254, 247], [161, 114, 59], [219, 220, 178],
    [97, 65, 83], [148, 120, 71], [94, 66, 37]])
})

test('PHOTO-05 monochrome and two-color ramps use linear luminance', () => {
  compare('B&W', [0, 255, 117, 223, 40, 118, 32].map(y => [y, y, y]))
  compare('Twilight', [[14, 5, 51], [255, 166, 127], [128, 81, 76], [220, 142, 112],
    [78, 47, 61], [129, 81, 76], [75, 45, 60]])
})

test('PHOTO-05 Wireframe keeps high intensities and clamps at the last row and column', () => {
  compare('Wireframe', [[183, 255, 255], [164, 255, 255], [177, 255, 255], [164, 255, 255],
    [58, 251, 221], [28, 139, 122], [1, 3, 10]])
  const dot = image(4, 4, (x, y) => {
    const c = x === 2 && y === 2 ? 90 : 0
    return [c, c, c, 255]
  })
  const edges = render(dot, 'Wireframe')
  for (const [x, y] of [[1, 1], [1, 2], [2, 1], [2, 2]]) assert.deepEqual(pixel(edges, x, y), [9, 68, 61])
  assert.deepEqual(pixel(edges, 3, 3), [1, 3, 10])
})

test('PHOTO-05 Neon Glow spreads colored edges over a darkened background', () => {
  compare('Neon Glow', [[255, 255, 255], [255, 255, 255], [0, 255, 255], [255, 234, 255],
    [239, 255, 0], [167, 255, 255], [63, 255, 255]], 5)
  const band = image(128, 80, (x, y) => {
    const c = x >= 32 && x < 96 && y >= 8 && y < 72 ? 255 : 0
    return [c, c, c, 255]
  })
  const result = render(band, 'Neon Glow')
  const edge = [0, 72, 133, 181, 224, 255, 255, 255, 255, 255, 252, 248, 245, 243, 241, 240]
  edge.forEach((c, i) => assert.ok(pixel(result, 24 + i, 50).every(v => Math.abs(c - v) <= 2)))
})

test('PHOTO-05 Neon Glow keeps alternating halo samples on both axes at the minimum radius', () => {
  // The same opaque grid and translucent lines as the PhotoStore comparison.
  const grid = image(256, 256, (x, y) => [17 * (x % 16), y & 240, 17 * ((x >> 4) ^ (y % 16)), 255])
  const glow = render(grid, 'Neon Glow')
  for (const [x, y, red] of [[245, 224, 33], [244, 224, 148], [246, 224, 0], [245, 223, 162], [245, 225, 53]]) {
    assert.ok(Math.abs(pixel(glow, x, y)[0] - red) <= 2)
  }

  const lines = image(243, 255, (x, y) => x % 31 === 0 || y % 17 === 0 ? [255, 255, 25, 235] : [80, 30, 220, 0])
  const neon = render(lines, 'Neon Glow')
  const blue = [43, 103, 115, 106, 63, 0]
  blue.forEach((value, i) => assert.ok(Math.abs(pixel(neon, 31, i + 6)[2] - value) <= 4))
})

test('PHOTO-05 Neon Glow follows thin stripes as the radius grows above its minimum', () => {
  // Green samples from synthetic images processed by the pinned PhotoStore.
  // Test both orientations and changes in phase and grid spacing.
  const stripes = (x, y) => {
    const bright = x % 79 === 12 || x % 53 === 32
    const red = x % 83 < 39 ? 242 : 102
    return [y % 31 === 14 ? 180 : red, bright ? 252 : 92, bright ? 197 : 86, 255]
  }
  for (const [length, samples] of [
    [433, [[76, 0], [305, 35]]],
    [624, [[42, 4], [338, 30]]],
    [702, [[498, 26], [548, 2]]],
    [823, [[261, 6], [228, 8]]],
    [834, [[578, 25], [228, 23]]],
    [1021, [[600, 28], [999, 14]]],
    [1151, [[208, 11], [741, 42]]],
    [1152, [[1074, 7], [223, 1]]],
    [1368, [[380, 0], [1061, 24]]],
    [1440, [[379, 11], [120, 27]]],
    [1920, [[1171, 20], [1013, 17]]]
  ]) {
    const across = render(image(length, 47, stripes), 'Neon Glow')
    const down = render(image(47, length, (x, y) => stripes(y, x)), 'Neon Glow')
    for (const [x, expected] of samples) {
      assert.ok(Math.abs(pixel(across, x, 23)[1] - expected) <= 4, `column ${x} of ${length}`)
      assert.ok(Math.abs(pixel(down, 23, x)[1] - expected) <= 4, `row ${x} of ${length}`)
    }
  }
})

test('PHOTO-05 translucent stripes keep their glow across row boundaries and the last partial band', () => {
  const stripes = image(35, 1441, (_, y) => {
    if (y % 91 === 0) return [255, 238, 26, 255]
    if (y % 37 === 15) return [161, 29, 43, 173]
    return [0, 43, 143, (y % 131) * 2 % 256]
  })
  const glow = render(stripes, 'Neon Glow')
  for (const [row, red, green, blue, alpha] of [
    [254, 44, 13, 141, 255], [255, 64, 46, 141, 255], [256, 80, 64, 142, 255],
    [1023, 28, 0, 134, 248], [1024, 0, 0, 135, 248], [1440, 31, 0, 94, 147]
  ]) {
    const i = 4 * (row * glow.width + 17)
    const channels = [red, green, blue]
    assert.ok(channels.every((v, j) => Math.abs(glow.rgba[i + j] - v) <= 3), `color at row ${row}`)
    assert.ok(Math.abs(glow.rgba[i + 3] - alpha) <= 1, `opacity at row ${row}`)
  }
})

test('PHOTO-05 odd and even halo samples agree after transposing either end of a stripe', () => {
  // Give each channel its own stripe so a shifted color or the last
  // unpaired output at an odd width cannot disappear into a flat field.
  const sample = (x, values) => {
    values[0] = x === 0 ? 1 : 0
    values[1] = x === 5 ? 1 : 0
    values[2] = x === 6 ? 1 : 0
    values[3] = x === 12 ? 1 : 0
  }
  for (const length of [1, 434, 1152, 1441]) {
    const sigma = Math.max(3, length / 144)
    const horizontal = bloom(13, length, sigma, (x, y, values) => sample(x, values))
    const vertical = bloom(length, 13, sigma, (x, y, values) => sample(y, values))
    const across = new Float64Array(4), down = new Float64Array(4)
    for (const y of [0, length - 1]) {
      for (let x = 0; x < 13; x++) {
        horizontal(x, y, across)
        vertical(y, x, down)
        assert.ok(across.every((v, i) => Math.abs(v - down[i]) < .00001))
        if (x === 0) assert.ok(across[0] > .5)
        if (x === 12) assert.ok(across[3] > .5)
      }
    }
  }
})

test('PHOTO-05 bloom preserves flat fields at every boundary, including thin photos', () => {
  const source = [1.3, -3.9, 10.2, .27]
  const rgba = new Float64Array(4)
  for (const [width, height] of [[1, 1], [1440, 1], [3, 4096], [16384, 13]]) {
    const blur = bloom(width, height, Math.max(3, width / 144, height / 144), (x, y, values) => {
      assert.ok(x >= 0 && x < width && y >= 0 && y < height)
      values.set(source)
    })
    for (const x of [0, width >> 1, width - 1]) {
      for (const y of [0, height >> 1, height - 1]) {
        blur(x, y, rgba)
        assert.ok(rgba.every((v, i) => Math.abs(v - source[i]) < .0001))
      }
    }
  }
})

test('PHOTO-05 Pixel centers the grid, inverts Y and averages half-pixel samples', () => {
  function grid(n, step, columns, rows) {
    const img = render(image(n, n, (x, y) => [step * x, step * y, 0, 255]), 'Pixel')
    assert.deepEqual(columns.map((_, x) => pixel(img, x)[0]), columns)
    assert.deepEqual(rows.map((_, y) => pixel(img, 0, y)[1]), rows)
  }
  grid(6, 50, [25, 25, 25, 225, 225, 225], [25, 25, 25, 225, 225, 225])
  grid(7, 40, [40, 40, 40, 200, 200, 200, 200], [40, 40, 40, 40, 200, 200, 200])
  const odd = render(image(780, 127, (_, y) => [y, y, y, 255]), 'Pixel')
  for (const [y, c] of [[84, 88], [85, 88], [105, 109], [112, 116], [119, 116]]) {
    assert.ok(Math.abs(pixel(odd, 0, y)[0] - c) <= 1)
  }
})

test('PHOTO-05 Halftone uses rotated dots at pixel centers and the Mac paper colors', () => {
  const field = image(8, 5, () => [188, 188, 188, 255])
  const dots = render(field, 'Halftone')
  const first = [5, 208, 5, 195, 255, 255, 5, 5]
  const last = [187, 5, 213, 255, 252, 5, 5, 255]
  for (let x = 0; x < 8; x++) {
    assert.ok(Math.abs(pixel(dots, x)[0] - first[x]) <= 2)
    assert.ok(Math.abs(pixel(dots, x, 4)[0] - last[x]) <= 2)
  }
  assert.deepEqual(pixel(dots, 0), [5, 6, 20])
  assert.deepEqual(pixel(dots, 6, 3), [255, 227, 173])
})

test('PHOTO-05 Instant lifts black, warms midtones and keeps saturated primaries distinct', () => {
  compare('Instant', [[31, 24, 48], [243, 252, 255], [209, 95, 102], [188, 223, 161],
    [76, 74, 188], [190, 165, 160], [81, 103, 146]], 3)
})

test('PHOTO-05 Instant follows the neutral ramp and independent changes in each channel', () => {
  // An independent 8×4 synthetic strip saved by the pinned Mac PhotoStore.
  const gradients = image(8, 4, (x, y) => {
    const v = x * 32 + 13
    return [...[[v, v, v], [v, 41, 83], [65, v, 173], [205, 109, v]][y], 255]
  })
  const expected = [
    [39, 31, 58], [46, 47, 87], [108, 104, 121], [168, 150, 150],
    [201, 177, 170], [214, 196, 192], [228, 218, 215], [238, 239, 240],
    [49, 49, 119], [50, 49, 121], [84, 56, 123], [128, 68, 126],
    [163, 80, 128], [184, 92, 132], [199, 102, 134], [211, 108, 136],
    [94, 69, 170], [91, 75, 169], [108, 107, 170], [138, 145, 175],
    [159, 168, 174], [175, 187, 181], [189, 208, 195], [196, 223, 203],
    [212, 141, 82], [214, 146, 103], [215, 146, 124], [217, 151, 150],
    [217, 154, 164], [220, 162, 179], [217, 156, 184], [216, 154, 194]
  ]
  const result = render(gradients, 'Instant')
  const errors = expected.flatMap((color, index) => {
    const actual = pixel(result, index % 8, Math.floor(index / 8))
    return actual.map((value, i) => Math.abs(value - color[i]))
  })
  assert.ok(Math.max(...errors) <= 6)
  assert.ok(errors.reduce((total, n) => total + n, 0) / errors.length <= 1.5)
})

test('PHOTO-05 Pixel samples coverage with color at each block center', () => {
  const source = image(8, 8, x => x === 1 ? [255, 0, 0, 255] : [0, 255, 255, 0])
  const output = render(source, 'Pixel')
  for (let i = 0; i < output.rgba.length; i += 4) {
    const expected = (i / 4) % 8 < 4 ? [255, 0, 0, 128] : [0, 0, 0, 0]
    assert.deepEqual([...output.rgba.subarray(i, i + 4)], expected)
  }
})

// Samples from the translucent Mac comparison. The last channel specifies
// coverage, so rounding straight RGB near zero alpha carries little weight.
function visible(result, x, y, [r, g, b, a]) {
  assert.ok(Math.abs(result.rgba[(y * result.width + x) * 4 + 3] - a) <= 1)
  const expected = [r, g, b]
  pixel(result, x, y).forEach((value, i) => assert.ok(Math.abs(value - expected[i]) * a / 255 < 2))
}

test('PHOTO-05 Neon Glow blends coverage and brightens transparent edges', () => {
  const result = render(image(256, 1, x => [255, 63, 143, x]), 'Neon Glow')
  visible(result, 0, 0, [0, 0, 0, 2])
  visible(result, 32, 0, [213, 0, 81, 60])
  visible(result, 127, 0, [226, 0, 88, 191])
  visible(result, 190, 0, [238, 0, 96, 238])
  visible(result, 255, 0, [255, 0, 107, 255])
})

test('PHOTO-05 Wireframe and Halftone measure light after applying opacity', () => {
  const steps = image(256, 176, (x, y) => [x, y, 240, [0, 32, 64, 127, 128, 192, 254, 255][x >> 5]])
  const edges = render(steps, 'Wireframe')
  visible(edges, 95, 32, [20, 112, 96, 64])
  visible(edges, 191, 32, [15, 90, 80, 192])
  const dots = render(image(256, 192, x => [255, 63, 143, x]), 'Halftone')
  visible(dots, 132, 32, [6, 6, 21, 132])
  visible(dots, 168, 32, [5, 6, 20, 168])
})

test('PHOTO-05 no filtered copy exposes hidden RGB, even at an opaque boundary', () => {
  const ramp = hidden => image(32, 5, x => x % 3 ? [220, 90, 110, 180] : hidden)
  for (const name of effects.slice(1)) {
    assert.deepEqual(render(ramp([0, 0, 0, 0]), name), render(ramp([240, 255, 20, 0]), name), name)
  }
})

test('PHOTO-05 thin and translucent images retain their source and coverage outside Pixel and Neon Glow', () => {
  for (const [w, h] of [[1, 1], [7, 1], [1, 9], [9, 9]]) {
    const input = image(w, h, (x, y) => [16, 80, 240, x * 21 + y * 9])
    const seed = Buffer.from(input.rgba)
    for (const name of effects) {
      const output = render(input, name)
      assert.equal(output.rgba.length, seed.length)
      if (name !== 'Pixel' && name !== 'Neon Glow') {
        for (let i = 3; i < seed.length; i += 4) assert.equal(output.rgba[i], seed[i])
      }
      assert.deepEqual(input.rgba, seed)
    }
  }
})
