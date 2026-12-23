'use strict'
const { effects, check } = require('./format.cjs')

const clamp = v => Math.min(255, Math.max(0, Math.round(v)))
const luma = (r, g, b) => .2126 * r + .7152 * g + .0722 * b
const between = (n, length) => Math.max(0, Math.min(n, length - 1))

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
  const block = Math.max(3, Math.round(12 * scale))
  const dot = Math.max(3, 7 * scale)
  const cos = Math.cos(.53), sin = Math.sin(.53)
  const wire = effect === 'Wireframe', neon = effect === 'Neon Glow'
  const edge = wire || neon ? edges(image, wire ? 5.5 : 3.2) : null
  const radius = Math.round(10 * scale)
  const bloom = neon ? blur(blur(edge, height, width, radius, true), width, height, radius, false) : null
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2]
    const y = luma(r, g, b)
    const u = i / 4 % width - width / 2
    const v = Math.floor(i / 4 / width) - height / 2
    let red, green, blue
    switch (effect) {
      case 'Sepia':
        red = r * .08 + .92 * (.393 * r + .769 * g + .189 * b)
        green = g * .08 + .92 * (.349 * r + .686 * g + .168 * b)
        blue = b * .08 + .92 * (.272 * r + .534 * g + .131 * b)
        break
      case 'B&W':
        red = green = blue = 128 + 1.12 * (y - 128)
        break
      case 'Wireframe': {
        const luminance = edge[i / 4]
        red = 1 + .226 * luminance
        green = 2.55 + .99 * luminance
        blue = 10.2 + .84 * luminance
        break
      }
      case 'Neon Glow': {
        const light = edge[i / 4] * .78 + bloom[i / 4] * 1.5
        const channel = n => screen(y + (n - y) * 1.55 - 33, light * (.55 + (n - y) / 180 + n / 510))
        red = channel(r)
        green = channel(g)
        blue = channel(b)
        break
      }
      case 'Pixel': {
        const px = between(Math.floor(Math.round(u / block) * block + width / 2), width)
        const py = between(Math.floor(Math.round(v / block) * block + height / 2), height)
        const src = (py * width + px) * 4
        red = rgba[src]
        green = rgba[src + 1]
        blue = rgba[src + 2]
        break
      }
      case 'Twilight':
        red = 14.025 + .945 * y
        green = 4.59 + .632 * y
        blue = 51 + .3 * y
        break
      case 'Halftone': {
        const a = (u * cos - v * sin) / dot
        const b = (u * sin + v * cos) / dot
        const distance = Math.hypot(a - Math.round(a), b - Math.round(b))
        const ink = Math.min(1, Math.max(0, (Math.sqrt(y / 255) * .65 - distance) * 8 + .28))
        red = 5.1 + 249.9 * ink
        green = 6.12 + 220.83 * ink
        blue = 20.4 + 153 * ink
        break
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
    out[i + 3] = rgba[i + 3]
  }
  return { width, height, rgba: out }
}

module.exports = { render }
