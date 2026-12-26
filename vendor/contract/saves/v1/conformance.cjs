'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { createHash, randomUUID } = require('node:crypto')
const root = fs.existsSync(path.join(__dirname, 'SaveCodec.js')) ? __dirname :
  path.resolve(__dirname, '../../Resources')
const source = name => require(path.join(root, name + '.js'))
const sha = s => createHash('sha256').update(s).digest('hex')
const codec = source('SaveCodec')(sha)
const validator = source('SaveValidator')(codec)
const plan = source('SavePlanner')(codec, validator)
const make = source('SaveCatalog')
const fixture = name => fs.readFileSync(path.join(__dirname,'fixtures',name+'.json'),'utf8')
const cases = JSON.parse(fixture('cases'))
const [single, campaign, adventure, shared, comet] = cases.models.map(({ fixture: name,...c }) =>
  ({ ...c, rules: fixture(name), api: 1, title: c.id, schema: 1, source: 'bundled', version: '4.0.1' }))
const samples = [1,2,3].map(n => fixture('ivy-0' + n))
const [r1,r2,r3] = samples.map(s => codec.open(s).entries[0])
const { canonical, parse, pack, open, stamp, fingerprint, validateEntry } = codec

function model(c = comet, init = true, converters = plan) {
  let data = new Map()
  const control = { writes: 0, remaining: Infinity, space: 2 ** 40, time: '2026-12-25T19:30:00.000Z' }
  const io = { uuid: randomUUID, sha, now: () => control.time, free: () => control.space,
    read: k => data.get(k) ?? null,
    write(k, v) {
      control.writes++
      if (--control.remaining < 0) throw Error('IO')
      if (v === null) data.delete(k)
      else data.set(k,v)
      return true
    } }
  let db = make(io, codec, validator, converters)
  const empty = c.id === comet.id ? Array(6).fill(null) : []
  const tx = (fn) => {
    const old = data
    data = new Map(old)
    try { return fn() } catch (e) { data = old; throw e }
  }
  if (init) tx(() => db.adopt(c, empty))
  const snapshot = () => db.snapshot(c.id)
  const game = req => tx(() => db.game(c, req))
  const list = () => game({ method: 'list' })
  const read = slot => game({ method: 'read', slot })
  const write = (slot, payload, label = payload.name || null, token = list()[slot-1].token) =>
    game({ method: 'write', slot, token, label, payload })
  const send = (...selection) => {
    const output = []
    tx(() => db.exportRecords(c.id, snapshot().generation, selection, t => output.push(t)))
    return output
  }
  const preview = (...input) => {
    const store = new Map()
    const review = db.preview(c, input.map(s => open(s)), item => store.set(item.revisionId, item))
    const apply = (choices, confirm = true) => {
      const result = tx(() => db.apply(c, review, choices, k => store.get(k), confirm))
      tx(() => db.prune(c.id, result.operation))
      return result
    }
    const first = review.rows[0]
    const choose = (action, slot, pin = false) => apply([{ key: first.key, action, slot, pin }])
    return { ...review, first, apply, choose, store }
  }
  const manage = (action, slot, key, pin) => {
    tx(() => db.manage(c, { action, slot, key, pin, generation: snapshot().generation }, true))
    tx(() => db.prune(c.id, snapshot().generation))
  }
  return { c, control, empty, tx, snapshot, list, read, write, send, manage, preview, game,
    reopen() { db = make(io, codec, validator, converters) }, get db() { return db },
    bytes() { return [...data].sort().map(([k,v]) => [k,sha(v)]) } }
}

test('S01 exact frozen packages, canonical UTF-16 ordering, fractions and placement', () => {
  cases.examples.forEach((expected,i) => {
    const text = samples[i], pkg = open(text), entry = pkg.entries[0]
    assert.equal(Buffer.byteLength(text),expected.bytes)
    assert.equal(entry.slot, expected.slot)
    assert.equal(entry.revisionId,expected.revision)
    assert.equal(pkg.sha256, expected.checksum)
    assert.equal(fingerprint(pkg.cartridgeId,entry), expected.state)
    assert.equal(canonical(open(JSON.stringify(pkg,null,2))), text)
    assert.equal(pack(comet.id,comet.model,[entry]), text)
  })
  const moved = open(pack(comet.id,comet.model,[{ ...r1,slot:5 }]))
  assert.equal(moved.sha256,'503977898e33e82a41663372de37ada561693542978874a98a34f64d77b6e43e')
  assert.equal(moved.entries[0].revisionId,r1.revisionId)
  assert.equal(canonical({ '\ue000':0, '🌏':1, '2':2, '10':10, 'é':0, 'é':3 }),
    '{"10":10,"2":2,"é":3,"é":0,"🌏":1,"":0}')
  assert.equal(canonical([,-0,0.1,1e-7,5e-324]),'[null,0,0.1,1e-7,5e-324]')
  assert.equal(canonical(parse('{"__proto__":{"x":1},"constructor":0}')),'{"__proto__":{"x":1},"constructor":0}')
  assert.equal({}.x,undefined)
})

test('S07 strict parser, closed keys, labels, bad ancestry, edited metadata and prototype isolation', () => {
  for (const text of ['{"a":1,"\\u0061":2}', '[{"x":0,"x":1}]', '{"x":null,}', '[NaN]',
    '01', '-1e-9999','1e9999','9007199254740992','"\\ud800"','"\\udc00"','"\\uffff"',
    '"\\ufdd0"', '"\\udbff\\udfff"', '\ufeff{}', '[]true', '[.1]', '1.', '1e', 'true\\n',
    '['.repeat(33)+']'.repeat(33), '{"'+'a'.repeat(257)+'":1}', '"'+ 'a'.repeat(1048577) + '"']) {
    assert.throws(() => parse(text))
  }
  assert.equal(parse('['.repeat(32)+']'.repeat(32)).length,1)
  for (const n of [0,1,127,128,129,65536]) {
    for (const suffix of ['', '\\', '"', '\n', '\\\\"', 'Ω', '🌏', 'é']) {
      const value = 'a'.repeat(n) + suffix
      assert.equal(codec.bytes(value),Buffer.byteLength(value))
      assert.equal(parse(JSON.stringify(value)),value)
    }
    for (const end of ['\\','\\"','\\u00','\u0001"', '\ufdd0"']) {
      assert.throws(() => parse('"'+'x'.repeat(n)+end))
    }
  }
  assert.equal(parse('"\\u0061\\u0062"',32,2,2,2),'ab')
  assert.throws(()=>parse('"\\u0061\\u0062"',32,2,2,1))
  const bounded = validator.compile('{"type":"object","properties":{"s":{"type":"string","maxLength":2}},"additionalProperties":false}')
  assert.equal(bounded({s:'🌏🌏'}),true)
  assert.equal(bounded({s:'🌏🍒a'}),false)
  assert.throws(() => parse('[0,0]',10,2,2))
  assert.throws(() => open(samples[0].replace('Ivy','Eve')))
  const {sha256,...body} = open(samples[0])
  for (const changes of [{ extra: 1 }, {version: 1}, {version: 3}, {model:'shared'}, {cartridgeId:'a..b'}]) {
    assert.throws(() => open(codec.signed({...body,...changes})))
  }
  for (const change of [{ label:'a\u202ex' }, { label:'\t' }, { savedAt:'2026-02-29T00:00:00.000Z' },
    {extra:true}, {schema:0}, {slot:0}, {base:r1.revisionId}, {lineage:[sha('bad')]}, {saveId:randomUUID()}]) {
    assert.throws(() => open(codec.signed({ ...body,entries:[{ ...r1,...change }] })))
  }
  for (const invalid of ['{"type":"object","$ref":"file:x"}', '{"type":"object","properties":{}}',
    '{"type":"array","items":{}}','{"type":"object","properties":{"x":{"type":"string"}},"additionalProperties":false}']) {
    assert.throws(() => validator.compile(invalid))
  }
})

test('S02/S03/S04/S05 Ivy returns without consuming another file or changing a neighbor', () => {
  const a = model(), b = model()
  for (const [d,index] of [[a,2],[b,5]]) {
    for (let slot=1; slot<=6; slot++) if (slot !== index) d.write(slot,{...r1.payload,name:'Other '+slot})
    d.preview(samples[0]).choose('add',index)
  }
  const before = a.list()
  const plan = a.preview(samples[1],samples[1])
  assert.equal(plan.rows.length,1)
  assert.equal(plan.first.count,2)
  assert.deepEqual(plan.first.suggested,{action:'advance',slot:2})
  assert.throws(() => plan.choose('advance',1))
  plan.choose('advance',2)
  assert.deepEqual(a.list().filter(x=>x.slot!==2),before.filter(x=>x.slot!==2))
  assert.equal(a.read(2).entry.payload.live.pilots[0].score,12900)
  assert.equal(a.snapshot().history[0].record.revisionId,r1.revisionId)
  b.preview(samples[1]).choose('advance',5)
  b.preview(samples[2]).choose('advance',5)
  assert.equal(b.read(5).entry.payload.credits,113)
  assert.equal(b.preview(samples[2]).first.kind,'Already here')
  assert.throws(() => b.preview(pack('wrong.id',comet.model,[r1])))
  const other = model()
  assert.throws(() => other.db.ready({...comet,source:'other'}))
  assert.throws(() => other.db.ready({...comet,slots:1}))
  assert.throws(() => other.db.ready(comet,b.snapshot().generation))
})

test('S08/S09 stale generation, empty reuse, interrupted commit, no implicit confirmation', () => {
  const d = model()
  const first = d.list()[1]
  const plan = d.preview(samples[0])
  const frozen = d.bytes()
  const changes = [{key:r1.revisionId,slot:2,action:'add'}]
  assert.throws(()=>plan.apply(changes,false))
  assert.deepEqual(d.bytes(),frozen)
  d.control.space=1
  assert.throws(()=>plan.apply(changes), /QUOTA/)
  d.control.space=2**40
  d.control.remaining=1
  assert.throws(()=>plan.apply(changes))
  d.reopen()
  assert.deepEqual(d.bytes(),frozen)
  d.control.remaining=Infinity
  const written = d.write(2,r1.payload)
  assert.throws(()=>d.game({method:'erase',slot:2,token:written.token}),/CANCELLED/)
  d.manage('erase',2)
  assert.throws(()=>plan.apply(changes),/STALE/)
  assert.throws(()=>d.write(2,r1.payload,'Ivy',first.token),/STALE/)
  assert.equal(d.read(2).entry,null)
  assert.equal(d.snapshot().history.length,1)
})

test('S12/S14 full devices with clock skew, 200 handoffs, sealed ancestry, retention and replay', () => {
  // These are synthetic catalogs, never hardware evidence.
  for (const orders of [[2,5], [2,5,4]]) {
    const devices = orders.map((slot,i) => {
      const d = model()
      d.control.time = ['2027-08-12','2010-06-09','2025-07-22'][i] + 'T00:00:00.000Z'
      d.preview(samples[0]).choose('add', slot)
      for (let j=1;j<=6;j++) if (j !== slot) d.write(j,{ ...r1.payload, name: 'Other ' + j })
      const others = () => d.snapshot().slots.filter(s => s.slot !== slot)
      d.manage('snapshot',slot,null,true)
      return { d, slot, others, before: others() }
    })
    for (let i=0;i<100;i++) {
      const { d: from, slot } = devices[i % orders.length]
      const { d: to, slot: dest } = devices[(i+1) % orders.length]
      const displaced = to.read(dest).entry, history = from.snapshot().history.length
      let token = from.list()[slot-1].token
      for (let j=0;j<12;j++) {
        token = from.write(slot, { ...r1.payload, credits: i*12+j+1 }, 'Ivy', token).token
      }
      assert.equal(from.snapshot().history.length, history)
      const [transfer] = from.send(slot)
      const review = to.preview(transfer,transfer)
      assert.equal(review.rows.length,1)
      assert.deepEqual(review.first.suggested,{ action: 'advance', slot: dest })
      review.choose('advance',dest)
      to.reopen()
      const snapshot = to.snapshot()
      assert.equal(snapshot.slots.filter(s => s.record.saveId === r1.saveId).length,1)
      assert.equal(snapshot.slots[dest-1].record.saveId,r1.saveId)
      assert.equal(snapshot.history[0].record.revisionId,displaced.revisionId)
      assert(snapshot.history.filter(h => !h.pinned).length <= 10)
      assert(snapshot.history.some(h => h.pinned && h.record.revisionId === r1.revisionId))
      const writes = to.control.writes
      assert.equal(to.preview(transfer).first.kind,'Already here')
      assert.equal(to.control.writes,writes)
      assert.equal(to.read(dest).entry.lineage.length,Math.min(64,i+1))
    }
    for (const { d, slot, others, before } of devices) {
      assert.deepEqual(others(), before)
      const active = d.read(slot).entry
      const past = d.snapshot().history.at(-1).record
      const [file] = d.send(past.revisionId)
      assert.equal(open(file).entries[0].revisionId, past.revisionId)
      d.control.space = 0
      const prior = d.bytes()
      assert.throws(() => d.manage('restore',slot,past.revisionId),{ code: 'QUOTA' })
      assert.deepEqual(d.bytes(),prior)
      d.control.space = 2 ** 40
      d.manage('restore',slot,past.revisionId)
      const restored = d.read(slot).entry
      assert.equal(fingerprint(comet.id,restored),past.state)
      assert.equal(restored.lineage.at(-1),fingerprint(comet.id,active))
      d.manage('restore',slot,active.revisionId)
      assert.equal(fingerprint(comet.id,d.read(slot).entry),fingerprint(comet.id,active))
      assert.equal(d.preview(samples[0]).first.suggested,null)
    }
  }
})

test('S06/S11 approved read-only inventory, Fern, failure, changed source and erase never resurrect', () => {
  const fern = { ...r1.payload, name:'Fern', credits:123, wins:Array(12).fill(7),
    best:Array.from({length:12},(_,i)=>1000+i),
    ghosts:Array.from({length:12},(_,i)=>({ lanes:[20+i],scores:[100+i] })),
    live:{ ...r2.payload.live, level:10, seconds:210, t:42, sector:1, world:1 } }
  delete fern.circuit
  delete fern.live.layout
  const values = [null,canonical(fern),'{"bad":true}',canonical({circuit:9}),null,null]
  const raw = JSON.stringify(values), d = model(comet,false)
  const review = () => d.db.review(comet,values)
  const accept = consent => d.tx(() => d.db.adopt(comet,values,consent))
  assert.equal(review().blocked,2)
  assert.throws(()=>accept(),{code:'CANCELLED'})
  assert.deepEqual(d.bytes(),[])
  assert.throws(()=>d.db.review(comet,[]))
  d.control.remaining=2
  assert.throws(()=>accept(review().digest))
  assert.deepEqual(d.bytes(),[])
  d.reopen()
  d.control.remaining=Infinity
  accept(review().digest)
  const p = d.read(2).entry.payload
  assert.equal(p.best[13],1011)
  assert.equal(p.live.level,12)
  assert.equal(p.live.layout,undefined)
  assert.equal(p.wins[2],null)
  assert.equal(p.wins[5],null)
  assert.equal(p.wins.filter(n=>n===7).length,12)
  assert.equal(p.openThrough,13)
  assert.equal(canonical(validator.migratePilot(canonical(p))),canonical(p))
  assert.equal(d.list()[2].status,'damaged')
  assert.equal(d.list()[3].status,'unsupported')
  assert.throws(()=>d.write(3,r1.payload))
  d.manage('erase',2)
  d.reopen()
  const before = d.bytes()
  accept()
  assert.deepEqual(d.bytes(),before)
  assert.equal(d.read(2).entry,null)
  assert.equal(JSON.stringify(values),raw)
  values[1]=canonical(r1.payload)
  const stale=review()
  values[1]=canonical(r3.payload)
  assert.throws(()=>accept(stale.digest))
  accept(review().digest)
  assert(d.snapshot().history[0].pinned)
  assert.equal(d.read(2).entry,null)
  assert.throws(()=>d.db.review({...comet,schema:2},values),{code:'UNSUPPORTED'})
  const moved = {...comet,source:'another signed installation'}
  assert(d.db.review(moved,values).sourceChanged)
  assert.throws(()=>d.db.ready(moved))
})

test('S04/S13 competing progress, unrelated ancestors, a fork, retirement and prior receipts', () => {
  const a = model(), b = model()
  for (const d of [a,b]) d.preview(samples[0]).choose('add',2)
  a.write(2,{ ...r1.payload,credits:45 })
  const incoming=a.preview(samples[1])
  assert.equal(incoming.first.kind,'Different progress')
  assert.equal(incoming.first.suggested,null)
  const [branch] = a.send(2)
  const divergent = b.preview(samples[1],branch)
  assert(divergent.rows.every(r=>r.suggested === null))
  assert.throws(()=>divergent.apply(divergent.rows.map(r=>({key:r.key,action:'advance',slot:2}))))
  a.preview(samples[1]).choose('copy',3)
  const copy = a.read(3).entry
  assert.notEqual(copy.saveId,r1.saveId)
  assert.deepEqual(copy.lineage,[])
  assert.equal(a.preview(samples[1]).first.kind,'Already here')
  a.write(3,{ ...r1.payload, credits:17 })
  assert.equal(a.preview(samples[1]).first.kind,'Previously imported')
  const root = stamp(comet.id,comet.model,{ ...r3,payload:{ ...r1.payload,credits:99 } })
  const unrelated=a.preview(pack(comet.id,comet.model,[root]))
  assert.equal(unrelated.first.kind,'Cannot verify continuation')
  assert(!unrelated.first.actions.includes('incoming'))
  b.manage('erase',2)
  assert.equal(b.preview(samples[1]).first.kind,'Retired save')
  b.manage('restore',1,r1.revisionId)
  assert.notEqual(b.read(1).entry.saveId,r1.saveId)
  assert.equal(b.preview(samples[0]).first.kind,'Previously imported')
})

test('S05/S06/S16 detached schema chain, one file, campaigns and adventures', () => {
  const source = model(single)
  source.write(1,{score:1})
  const [file] = source.send(1)
  const v2={...single,schema:2}
  const step={ id:single.id,from:1,to:2,before:single.rules,after:single.rules,
    convert(p){p.score++;return p} }
  assert.match(model(v2).preview(file).first.kind,/Unsupported/)
  const bad = savePlannerWith({...step,convert:()=>({score:-1})})
  assert.match(model(v2,true,bad).preview(file).first.kind,/Invalid/)
  function savePlannerWith(s){return sourceModule()(codec,validator,[s])}
  function sourceModule(){return require(path.join(root,'SavePlanner.js'))}
  const d=model(v2,true,savePlannerWith(step))
  d.preview(file).choose('add',1)
  assert.equal(d.read(1).entry.payload.score,2)
  assert.equal(source.read(1).entry.payload.score,1)
  assert.equal(d.preview(file).first.kind,'Already here')
  assert.match(source.preview(d.send(1)[0]).first.kind,/Unsupported/)
  const other=model(single)
  other.write(1,{score:4})
  assert.equal(source.preview(other.send(1)[0]).first.kind,'No empty files')
  for (const c of [campaign,adventure]) {
    const game=model(c), receiver=model(c)
    for(let i=1;i<=6;i++) {
      const name='Cafe\u0301 '+i
      game.write(i,c===campaign?{name,xp:i,party:['A','B'],route:[1],room:3}:
        {name,home:'Tower',checkpoint:i,inventory:['key'],journal:[1],rewarded:true})
    }
    const [text]=game.send(1,2,3,4,5,6)
    const preview=receiver.preview(text)
    preview.apply(preview.rows.map(r=>({key:r.key,...r.suggested})))
    const backup=receiver.bytes()
    const changed=open(text).entries.map(e=>({...e,savedAt:null}))
    assert(receiver.preview(pack(c.id,c.model,changed)).rows.every(r=>r.kind==='Already here'))
    assert.deepEqual(receiver.bytes(),backup)
    assert.equal(canonical(game.read(6).entry),canonical(receiver.read(6).entry))
  }
})

test('S15/S16 one intact 12-player scorebook with linked rooms and reversible switching', () => {
  const a=model(shared), b=model(shared)
  const players=Array.from({length:12},(_,i)=>({id:'p'+i,name:'Player '+i,score:i}))
  const book={ players,rooms:[{version:1,players:players.map(p=>p.id)}],records:[{player:'p5',points:5}],unlocks:['stage 2'] }
  a.write(1,book)
  b.write(1,{...book,notes:['x'.repeat(codec.MiB),'more']})
  assert.throws(()=>b.write(1,{...book,records:[{player:'missing',points:1}]}))
  assert.throws(()=>b.write(1,players[0]))
  const [text]=b.send(1)
  assert(text.length>codec.MiB)
  const review=a.preview(text)
  assert.deepEqual(review.first.actions,['archive','switch'])
  assert.equal(review.first.suggested,null)
  review.choose('switch',1)
  assert.equal(a.list().length,1)
  assert.equal(a.snapshot().slots[0].record.players.length,12)
  a.manage('switch',1,a.snapshot().history[0].record.revisionId)
  assert.equal(canonical(a.read(1).entry.payload),canonical(book))
  assert.equal(a.preview(text).first.kind,'Previously imported')
})
test('S07/S16/S18 boundary sizes, bounded validators and closed backup index', () => {
  const n=codec.MiB
  for(const bad of [{type:'object'}, {type:'array'}, {type:'object',properties:{x:{type:'string'}},additionalProperties:false},
    {type:'object',properties:{},additionalProperties:false,$ref:'file:///'}, {type:'object',properties:{a:{type:'number',pattern:'a'}},additionalProperties:false}]) {
    assert.throws(()=>validator.compile(JSON.stringify(bad)))
  }
  const payload={x:Array(8).fill('x'.repeat(n))}
  const total=8*n
  payload.x[0]=payload.x[0].slice(canonical(payload).length-total)
  assert.equal(canonical(payload,total).length,total)
  payload.x[0]+='x'
  assert.throws(()=>canonical(payload,total))
  const full=samples[0].padEnd(16*n)
  assert.equal(open(full).entries.length,1)
  assert.throws(()=>open(full+' '))
  const members=samples.map(text=>({cartridgeId:comet.id,bytes:text.length,sha256:sha(text)}))
  const excluded=[{cartridgeId:single.id,reason:'game-managed'}]
  const index=codec.backup(members,excluded)
  assert.equal(codec.index(index).members.length,3)
  assert.throws(()=>codec.index(index.replace('644','645')))
  assert.throws(()=>codec.backup([],[]))
  assert.throws(()=>codec.backup([...members,{...members[0],file:'../x'}],[]))
  assert.throws(()=>codec.backup(Array(513).fill(members[0]),[]))
})

function harness(initial = {}) {
  const state={data:new Map(),members:[],free:2**40,...initial}
  const host={uuid:randomUUID,sha,now:()=> '2026-12-25T19:30:00.000Z',free:()=>state.free,
    member:i=>state.members[i],emit(i,text){state.members[i]=text;return true},
    read:k=>state.data.get(k)??null,write(k,v){if(v===null)state.data.delete(k);else state.data.set(k,v);return true}}
  const service=source('SaveService')(host)
  const run=command=>{
    const before=new Map(state.data)
    try { return service(command) }
    catch (error) { state.data=before;throw error }
  }
  const start=(c,values=[])=>{
    const session=randomUUID()
    const call=(op,extra={})=>run({op,session,...extra})
    run({op:'begin',id:c.id,session,c})
    const send=(request,confirmed=false)=>call('message',{text:JSON.stringify({session,request}),confirmed})
    send({method:'inventory',values},true)
    send({method:'adopt',values})
    return {session,send,call}
  }
  const env={games:[single,shared,comet].map(c=>({id:c.id,title:c.title,c,size:20000,version:c.version})),
    photos:{items:[{id:randomUUID(),title:'First flight',detail:'1280 × 720',bytes:82041}],skipped:0}}
  env.games.push({id:'example.old',title:'Old',size:1})
  let view
  function act(action,extra={}) {
    view=run({op:'desk',action,env,screen:view?.screen,nonce:view?.effect?.nonce,desktop:true,...extra})
    return view
  }
  const screen=(section,id)=>act('open',{section,id})
  const choose=(label,desktop=true)=>{
    const index=view.rows.findIndex(r=>r.label.startsWith(label))
    assert(index>=0, 'Missing '+label+' on '+view.title+' among '+view.rows.map(r=>r.label).join(', '))
    return act('choose',{index,desktop})
  }
  return {run,start,act,screen,choose,env,state,get view(){return view}}
}

test('S08/S11 main frame service binds authority, checkpoints advance a single accepted chain and late calls fail',async()=>{
  const d=harness()
  const session=randomUUID(),options={id:single.id,saves:{session,capacity:1,schema:1,model:'independent'}}
  const run=(op,extra={})=>d.run({session,op,...extra})
  run('begin',{id:single.id,c:single})
  assert.throws(()=>run('begin',{id:single.id,c:single,session:randomUUID()}),{code:'BUSY'})
  const bridge=source('SaveBridge')(options,async text=>JSON.stringify(run('message',{text})),()=>false)
  const {api}=bridge
  assert(Object.isFrozen(api))
  assert.deepEqual(Object.keys(api).sort(),
    ['capacity','erase','list','model','read','schema','setCheckpointProvider','version','write'])
  assert.deepEqual([api.version,api.model,api.capacity,api.schema],[1,'independent',1,1])
  const rows=await api.list()
  assert.deepEqual(Object.keys(rows[0]).sort(),['label','savedAt','slot','status','token'])
  const req={slot:1,token:rows[0].token,label:'Test',payload:{score:9}}
  for (const extra of [Infinity, NaN, undefined, 1n, () => null, Symbol('unserializable')]) {
    await assert.rejects(api.write({...req,payload:{score:9,extra}}),{code:'INVALID'})
  }
  assert.deepEqual(await api.list(),rows)
  const job=api.write(req)
  api.setCheckpointProvider(()=>({...req,payload:{score:10}}))
  assert(run('freeze'))
  run('checkpoint',{text:bridge.checkpoint()})
  const ack=await job
  assert.deepEqual(Object.keys(ack).sort(),['saveId','savedAt','token'])
  assert.throws(()=>run('checkpoint',{text:bridge.checkpoint()}))
  await assert.rejects(api.list())
  run('resume')
  assert.equal((await api.read(1)).entry.payload.score,10)
  await assert.rejects(api.write({...req,saveId:randomUUID()}))
  assert.throws(()=>run('message',{text:JSON.stringify({session:randomUUID(),request:{method:'list'}})}))
  run('freeze')
  assert.throws(()=>run('checkpoint',{text:bridge.checkpoint()}),{code:'STALE'})
  run('failure')
  run('end')
  assert(d.run({op:'snapshot',id:single.id}).warning)
  assert.throws(()=>run('message',{text:bridge.checkpoint()}),{code:'STALE'})
  assert.throws(()=>run('begin',{id:single.id}),{code:'DOWNGRADE'})
})
test('S10/S17 both entry points, space, gallery, history, uninstalled, active game and controller restrictions',()=>{
  const d=harness()
  const session=d.start(comet,[null,canonical(r1.payload),null,null,null,null])
  d.screen('all')
  assert(d.choose(comet.id,false).detail.includes('Close game'))
  session.call('end')
  const game=d.env.games.find(g=>g.id===comet.id)
  game.size=13691010
  const first=d.screen('game',comet.id).rows[0]
  assert.equal(first.detail,'Not played yet · v'+game.version)
  assert.equal(first.value,'13.1 MB')
  game.playedOn='Dec 26, 2026'
  const played=d.screen('game',comet.id).rows[0]
  assert.equal(played.detail,'Last played Dec 26, 2026 · v'+game.version)
  assert.equal(played.value,first.value)
  const details=d.choose('File 02',false)
  assert.match(details.detail,/bytes/)
  assert.equal(d.choose('Delete save',false).title,'Mouse or keyboard required')
  d.act('back')
  const request=d.choose('Pin a snapshot')
  assert.equal(request.effect.type,'ask')
  assert.throws(()=>d.act('confirm',{desktop:false}),{code:'CANCELLED'})
  d.act('cancel')
  d.choose('Pin a snapshot')
  d.act('confirm')
  d.choose('Save History',false)
  assert.match(d.view.rows[0].label,/Pinned/)
  d.screen('storage')
  d.choose('Gallery',false)
  assert.match(d.choose('First flight',false).detail,/82,041 bytes/)
  assert(!d.choose('Delete screenshot',false).effect)
  d.env.games=d.env.games.filter(g=>g.id!==comet.id)
  d.screen('removed')
  d.choose(comet.id)
  d.choose('File 02')
  assert(d.view.rows.some(r=>r.label==='Export save'))
  assert(!d.view.rows.some(r=>r.label==='Delete save'))
  d.screen('import')
  assert(!d.choose('Choose save',false).effect)
})
test('S18 library backup verifies every member before preview, independent confirmation, replay and tamper',()=>{
  const d=harness()
  d.start(comet,[null,canonical(r1.payload),null,null,null,null]).call('end')
  const v=d.start(single)
  const token=v.send({method:'list'}).value[0].token
  v.send({method:'write',slot:1,token,label:null,payload:{score:1}})
  v.call('end')
  const backup=d.screen('backup')
  assert.match(backup.title,/Partial/)
  assert.equal(d.choose('Create backup').effect.type,'ask')
  assert.equal(d.act('confirm').effect.type,'destination')
  const out=d.act('publish').effect
  assert.equal(out.files,2)
  assert.equal(codec.index(out.index).excluded.length,2)
  const r=harness({members:d.state.members.slice()})
  r.start(comet,Array(6).fill(null)).call('end')
  r.start(single).call('end')
  const incoming=()=>{
    r.screen('import')
    r.choose('Open backup')
    r.act('picked',{indexText:out.index,count:2})
  }
  r.state.members[1]+=' '
  assert.throws(incoming)
  r.state.members=d.state.members.slice()
  incoming()
  r.choose(comet.id)
  r.choose('Ivy')
  r.choose('Add save · File 05')
  const changes=r.choose('Review changes')
  assert.equal(changes.rows[changes.focus].label,'Cancel')
  r.choose('Import 1')
  r.act('confirm')
  assert.equal(r.run({op:'snapshot',id:comet.id}).slots[4].record.label,'Ivy')
  assert.equal(r.run({op:'snapshot',id:single.id}).slots[0].status,'empty')
  incoming()
  r.choose(comet.id)
  assert.match(r.view.rows[0].detail,/Already here/)
})
test('gallery index supports idempotent merges and refuses foreign paths or changed bytes',()=>{
  const {run}=harness()
  const item={id:randomUUID(),bytes:12,sha256:sha('hello')}
  const request={op:'gallery',members:[item]}
  const text=run({...request,action:'pack'})
  assert.equal(run({...request,text,action:'plan',local:[item]}).duplicates,1)
  assert.equal(run({...request,text,action:'plan',local:[{...item,sha256:sha('other')}]}).conflicts,1)
  assert.deepEqual(run({...request,text,action:'plan',local:[]}).include,[0])
  assert.throws(()=>run({...request,text:text.replace('12','11'),action:'open'}))
  assert.throws(()=>run({...request,action:'pack',members:[{...item,path:'../photo.png'}]}))
})
