'use strict'

// Validators are declarative. Compile a bounded tree of predicates, never
// paths, regular expressions or JavaScript supplied by an installed game.
function saveValidator(codec) {
  const { check, keys, bytes, integer, object, owns, canonical, parse, display, id } = codec
  const types = ['array','object','integer','number','string','boolean','null']
  const cache = new Map()
  function compile(text) {
    if (cache.has(text)) return cache.get(text)
    const schema = parse(text, 128 * 1024)
    let nodes = 0
    function build(s) {
      check(++nodes <= 4096 && object(s) && owns(s, 'type'))
      const nullable = Array.isArray(s.type)
      if (nullable) check(s.type.length === 2 && s.type.includes('null') && s.type[0] !== s.type[1])
      const type = nullable ? s.type.find(v => v !== 'null') : s.type
      check(types.includes(type))
      const allowed = ['type','const','enum']
      let accepts
      switch (type) {
        case 'object': {
          allowed.push('additionalProperties','properties','required')
          check(object(s.properties) && s.additionalProperties === false)
          const fields = new Map(Object.keys(s.properties).map(k => [k, build(s.properties[k])]))
          const required = s.required === undefined ? [] : s.required
          check(Array.isArray(required) && new Set(required).size === required.length &&
            required.every(k => fields.has(k)))
          accepts = x => object(x) && required.every(k => owns(x, k)) &&
            Object.keys(x).every(k => fields.has(k) && fields.get(k)(x[k]))
          break
        }
        case 'array': {
          allowed.push('items','minItems','maxItems')
          const item = build(s.items)
          const min = s.minItems === undefined ? 0 : s.minItems
          check(integer(min, 0) && integer(s.maxItems, min))
          accepts = x => Array.isArray(x) && integer(x.length, min, s.maxItems) && x.every(item)
          break
        }
        case 'string': {
          allowed.push('minLength','maxLength')
          const min = s.minLength === undefined ? 0 : s.minLength
          check(integer(min, 0) && integer(s.maxLength, min))
          // The codec already checks Unicode. Count scalar values only
          // when supplementary characters can occupy two code units.
          accepts = x => typeof x === 'string' && integer(
            /[\ud800-\udbff]/.test(x) ? [...x].length : x.length, min, s.maxLength)
          break
        }
        case 'number':
        case 'integer': {
          allowed.push('minimum','maximum')
          const min = s.minimum === undefined ? -Number.MAX_VALUE : s.minimum
          const max = s.maximum === undefined ? Number.MAX_VALUE : s.maximum
          check(Number.isFinite(min) && Number.isFinite(max) && min <= max)
          accepts = x => Number.isFinite(x) && x >= min && x <= max && (type === 'number' || Number.isSafeInteger(x))
          break
        }
        default: accepts = x => type === 'null' ? x === null : typeof x === 'boolean'
      }
      check(Object.keys(s).every(k => allowed.includes(k)))
      let choices = null
      if (owns(s, 'enum')) {
        check(Array.isArray(s.enum) && s.enum.length)
        choices = new Set(s.enum.map(v => canonical(v)))
        check(choices.size === s.enum.length)
      }
      const constant = owns(s, 'const') ? canonical(s.const) : undefined
      return x => ((nullable && x === null) || accepts(x)) &&
        (!choices || choices.has(canonical(x))) && (constant === undefined || canonical(x) === constant)
    }
    check(schema.type === 'object')
    const accepts = build(schema)
    if (cache.size >= 32) cache.delete(cache.keys().next().value)
    cache.set(text, accepts)
    return accepts
  }
  function contract(c) {
    check(object(c) && id(c.id) && c.api === 1 && ['independent','shared'].includes(c.model) &&
      integer(c.slots, 1, c.model === 'shared' ? 1 : 32) && integer(c.schema), 'UNSUPPORTED')
    compile(c.rules)
    return c
  }

  const comet = 'teleos.comet-run'
  const courses = [[90,0],[105,0],[100,5],[110,1],[120,1],[130,6],[125,2],
    [135,2],[140,3],[150,3],[155,4],[165,4],[210,0],[240,0]]
  const oldOrder = [0,1,3,4,6,7,8,9,10,11,12,13]
  function validDay(n) {
    const d = String(n)
    const value = d.slice(0,4) + '-' + d.slice(4,6) + '-' + d.slice(6,8)
    return d.length === 8 && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value)
  }
  function pilot(p) {
    check(display(p.name, 14) && p.name.length <= 14 && p.circuit === 2)
    check(!p.daily || validDay(p.daily.day))
    function replay(g) {
      if (g) check(g.lanes.length === g.scores.length && g.lanes.length <= 1201)
    }
    p.ghosts.forEach(replay)
    const r = p.live
    if (r) {
      const [duration, world] = courses[r.level]
      check(r.seconds === duration && r.t < duration && !r.finished && r.kind === 'tour' &&
        r.pilots.length === 1 && r.maxHP === r.specs.hull + 5 && r.pilots[0].hp <= r.maxHP &&
        r.startWorld === world && r.world === (world + r.sector) % 7 && validDay(r.date))
      check(!r.layout || r.layout === 2)
      check(r.rows.every(row => owns(row, 'gap') === owns(row, 'half')))
      replay(r.trace)
    }
    const stars = p.wins.reduce((n, v) => n + (v & 1) + ((v >> 1) & 1) + ((v >> 2) & 1), 0)
    return stars + '/42 stars · ' + p.credits + ' credits' +
      (r ? ' · Course ' + (r.level + 1) + ' at ' + Math.floor(r.t) + 's' : '')
  }

  function migratePilot(text) {
    const p = parse(text, 8 * codec.MiB)
    check(object(p))
    if (owns(p, 'circuit')) check(p.circuit === 2, 'UNSUPPORTED')
    p.ghosts ??= []
    p.showGhost ??= true
    if (!owns(p, 'circuit')) {
      check(Array.isArray(p.wins))
      p.openThrough = oldOrder[Math.min(oldOrder.length - 1, p.wins.filter(mask => mask & 1).length)]
      for (const key of ['wins', 'best', 'ghosts']) {
        const old = p[key]
        check(Array.isArray(old) && old.length <= oldOrder.length)
        p[key] = []
        oldOrder.forEach((at, i) => { if (old[i] != null) p[key][at] = old[i] })
      }
      if (p.live) {
        check(integer(p.live.level, 0, 11))
        p.live.level = oldOrder[p.live.level]
        p.openThrough = Math.max(p.live.level, p.openThrough)
      }
      p.circuit = 2
    }
    return parse(canonical(p))
  }

  // ID-specific semantic checks live in the trusted host. Fixtures prove
  // whole-book validation without teaching the host to guess a game's format.
  function validate(c, payload) {
    check(compile(c.rules)(payload))
    if (c.id === comet && c.schema === 1) return pilot(payload)
    if (c.id === 'example.scorebook' && c.schema === 1) {
      const players = new Set(payload.players.map(p => p.id))
      check(players.size === payload.players.length && payload.rooms.every(room =>
        room.version === 1 && room.players.every(player => players.has(player))))
      check(payload.records.every(record => players.has(record.player)))
    }
    if (c.model === 'shared' && Array.isArray(payload.players)) {
      const unlocks = Array.isArray(payload.unlocks) ? ' · ' + payload.unlocks.length + ' unlocks' : ''
      return payload.players.length + ' players' + unlocks
    }
    return 'Schema ' + c.schema + ' · ' + bytes(canonical(payload)) + ' bytes'
  }

  function inventory(c, values) {
    check(Array.isArray(values))
    const count = c.id === comet ? 6 : 0
    check(values.length === count)
    return values.map((raw, i) => {
      check(raw === null || typeof raw === 'string')
      const key = 'comet.pilot.1.' + (i + 1)
      if (raw === null) return { key, digest: null, status: 'empty' }
      const digest = codec.rawDigest(raw)
      try {
        const payload = migratePilot(raw)
        validate(c, payload)
        return { key, digest, status: 'ready', payload, label: payload.name }
      } catch (error) {
        return { key, digest, status: error.code === 'UNSUPPORTED' ? 'unsupported' : 'damaged' }
      }
    })
  }
  return Object.freeze({ compile, contract, validate, inventory, migratePilot })
}
if (typeof module !== 'undefined') module.exports = saveValidator
