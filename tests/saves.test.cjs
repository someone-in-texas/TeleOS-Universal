'use strict'
// Keep API 1 compatibility in the default suite when new versions arrive.
require('../vendor/contract/saves/v1/conformance.cjs')
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { scratch } = require('../tools/scratch.cjs')
const { ConsoleMenu } = require('../src/console/menu.cjs')
const { declaration, saveContract } = require('../src/packages/cartridge.cjs')
const { SaveProfile, SaveStore, sha, reason } = require('../src/saves/store.cjs')
const { GameSaves } = require('../src/saves/session.cjs')
const saveBridge = require('../vendor/contract/saves/v1/SaveBridge.js')
const { SaveCenter } = require('../src/saves/center.cjs')
const { SaveBatch, publish } = require('../src/saves/transfer.cjs')
const { usage } = require('../src/saves/inventory.cjs')
const { PhotoStore } = require('../src/photos/store.cjs')
const { Photos } = require('../src/photos/worker.cjs')
const { Gallery } = require('../src/photos/gallery.cjs')
const { encode } = require('../src/photos/pixels.cjs')

const sample = require('../src/packages/comet.cjs').unpack(fs.readFileSync(path.resolve(__dirname,'../reference/CometRun.tar'))).files
const xml = sample.get('cartridge.xml')
const game = declaration(xml)
const contract = saveContract(game,sample.get('site/' + game.portable.path))
const cartridge = { metadata:game.metadata, saves:contract }
const { id } = game
const pkg = fs.readFileSync(path.join(__dirname,'../vendor/contract/saves/v1/fixtures/ivy-01.json'))
const pilot = JSON.parse(pkg).entries[0].payload

function guideExamples() {
  const guide = fs.readFileSync(path.join(__dirname,'../docs/game-saves.md'),'utf8')
  const blocks = type => [...guide.matchAll(new RegExp('```'+type+'\\n([^\x60]+?)\\n```','g'))].map(m=>m[1])
  const samples = blocks('xml'), rules = blocks('json')
  assert.equal(samples.length,2)
  assert.equal(rules.length,2)
  const games = samples.map((sample,i) => {
    const input = xml.toString().replace(/<portableSaves[^>]*\/>/,sample)
      .replace('teleos.comet-run','example.guide')
    const info = declaration(Buffer.from(input),{installed:true})
    return {metadata:info.metadata,saves:saveContract(info,Buffer.from(rules[i]))}
  })
  return {games,examples:blocks('js')}
}

test('authoring guide examples pass installed cartridge checks on API 1', () => {
  const {games} = guideExamples()
  for (const [i,model] of ['independent','shared'].entries()) {
    const c = games[i].saves
    assert.deepEqual([c.api,c.model,c.schema,c.slots],[1,model,1,1])
  }
})

test('AGENT-02/S03 the documented first score survives restart and rejects a stale update',async t => {
  const {root,defer} = sandbox(t)
  const {games:[game],examples} = guideExamples()
  assert.equal(examples.length,1)
  // Execute the checked-in example with the v1 bridge and a disposable catalog.
  const openScores = require('node:vm').runInNewContext(examples[0] + '\nopenScores')
  function launch() {
    const profile = new SaveProfile(root)
    defer(() => profile.close())
    const {store,c} = profile.launch(game,'bundle')
    const session = randomUUID()
    store.run({op:'begin',id:c.id,session,c})
    const post = async text => {
      try { return JSON.stringify(store.run({op:'message',session,text})) }
      catch (error) { return JSON.stringify({error:reason(error)}) }
    }
    const saves = {session,model:c.model,capacity:c.slots,schema:c.schema}
    const bridge = saveBridge({id:c.id,saves},post,() => false)
    return {...bridge,close() { store.run({op:'end',session}); profile.close() }}
  }
  const first = launch()
  const scores = await openScores(first.api)
  assert.equal(scores.score,0)
  assert.throws(() => scores.setScore(-1),/Invalid score/)
  const {token} = await first.api.read(1)
  const updates = [scores.setScore(40),scores.setScore(80)]
  assert.equal(JSON.parse(first.checkpoint()).request.payload.score,80)
  await Promise.all(updates)
  assert.equal(first.checkpoint(),null)
  await assert.rejects(first.api.write({slot:1,token,label:'Older',payload:{score:1}}),{code:'STALE'})
  first.close()
  const next = launch()
  const reloaded = await openScores(next.api)
  assert.equal(reloaded.score,80)
  await reloaded.setScore(95)
  assert.equal((await next.api.read(1)).entry.payload.score,95)
  next.close()
})

function sandbox(t) {
  const root = fs.mkdtempSync(path.join(scratch().temp,'save-check-'))
  // Node runs after hooks in registration order. On NTFS a premature
  // removal fails on the exclusive SQLite handle and strands the worker.
  const cleanup = [() => fs.rmSync(root,{recursive:true,force:true})]
  const defer = action => cleanup.push(action)
  t.after(async () => {
    const errors = []
    while (cleanup.length) {
      try { await cleanup.pop()() } catch (error) { errors.push(error) }
    }
    if (errors.length) throw new AggregateError(errors,'Save fixture cleanup failed')
  })
  const dir = name => {
    const file = path.join(root,name)
    fs.mkdirSync(file,{mode:0o700})
    return file
  }
  return {root,dir,defer}
}

test('save fixture closes workers and writers before removing files even after a teardown failure',async () => {
  let finish
  const {root,defer} = sandbox({after: fn => { finish = fn }})
  const closed = []
  defer(() => { assert.ok(fs.existsSync(root)); closed.push('database') })
  defer(async () => {
    await Promise.resolve()
    closed.push('worker')
    throw new Error('synthetic failure')
  })
  await assert.rejects(finish(),error => error.errors.length === 1 && error.errors[0].message === 'synthetic failure')
  assert.deepEqual(closed,['worker','database'])
  assert.equal(fs.existsSync(root),false)
})

function session(profile) {
  const {store,c} = profile.launch(cartridge,'bundle')
  const session = randomUUID()
  const run = (op,opts = {}) => store.run({op,session,...opts})
  const send = request => run('message',{text:JSON.stringify({session,request})}).value
  run('begin',{id,c})
  for (const method of ['inventory','adopt']) send({method,values:Array(6).fill(null)})
  return {run,send}
}

// Exercise the native IPC reply and the service's SQLite transaction in
// one disposable profile. Reading the catalog inside the callback would
// fail if the import were still in progress.
function migration({root,defer}, immersive, response = 1, selected = cartridge) {
  const profile = new SaveProfile(root)
  defer(() => profile.close())
  const setup = profile.launch(selected,'bundle')
  const {store} = setup
  const snapshot = () => store.run({op:'snapshot',id:setup.c.id})
  const notices = [], prompts = []
  const entry = 'teleos://example.test/index.html'
  let receive
  const contents = { isDestroyed:() => false, getURL:() => entry, ipc:{
    handle(name,handler) { assert.equal(name,'game:progress'); receive = handler }
  }}
  const callbacks = {
    confirmSave:async prompt => {
      prompts.push(prompt)
      return {response: typeof response === 'function' ? response(prompts.length) : response}
    },
    saveImported:count => notices.push({count, saved:snapshot().slots.filter(slot => slot.record).length})
  }
  const saves = new GameSaves({contents, access:{entry}, callbacks, immersive}, setup, () => true)
  saves.start()
  async function send(method,values) {
    return JSON.parse(await receive({}, JSON.stringify({session:saves.session,request:{method,values}})))
  }
  return {store,notices,prompts,send,snapshot,close() { saves.end(); profile.close() }}
}

test('S06 notify only after a clean first import commits, including full screen, without changing API 1',async t => {
  for (const count of [0,1,3]) {
    const testHome = sandbox(t)
    const files = Array.from({length:6},(_,i) => i < count ? JSON.stringify({...pilot,name:'Pilot '+i}) : null)
    const first = migration(testHome,count === 3)
    assert.deepEqual(await first.send('inventory',files),{value:true})
    assert.deepEqual(first.notices,[])
    assert.deepEqual(await first.send('adopt',files),{value:true})
    assert.deepEqual(first.prompts,[])
    assert.deepEqual(first.notices,count ? [{count,saved:count}] : [])
    const snapshot = first.snapshot()
    first.close()
    const next = migration(testHome,true)
    assert.deepEqual(await next.send('inventory',files),{value:true})
    assert.deepEqual(await next.send('adopt',files),{value:true})
    assert.deepEqual(next.snapshot(),snapshot)
    assert.deepEqual(next.notices,[])
    assert.deepEqual(next.prompts,[])
    next.close()
  }
})

test('S06 a failed import commit stays silent and can be retried with the originals',async t => {
  const testHome = sandbox(t)
  const files = [null,JSON.stringify(pilot),null,null,null,null]
  const first = migration(testHome,true)
  assert.deepEqual(await first.send('inventory',files),{value:true})
  const db = first.store.db
  const exec = db.exec.bind(db)
  db.exec = sql => {
    if (sql === 'COMMIT') throw new Error('Interrupted')
    return exec(sql)
  }
  assert.deepEqual(await first.send('adopt',files),{error:'IO'})
  assert.deepEqual(first.notices,[])
  first.close()
  const retry = migration(testHome,true)
  assert.equal(retry.snapshot(),null)
  assert.deepEqual(await retry.send('inventory',files),{value:true})
  assert.deepEqual(await retry.send('adopt',files),{value:true})
  assert.deepEqual(retry.notices,[{count:1,saved:1}])
  retry.close()
})

test('S06 mixed originals still need desktop review, cancellation keeps legacy play and approval stays silent',async t => {
  const testHome = sandbox(t)
  const files = [JSON.stringify(pilot),'{"name":',JSON.stringify({circuit:9}),null,null,null]
  const full = migration(testHome,true)
  assert.deepEqual(await full.send('inventory',files),{error:'DESKTOP'})
  assert.deepEqual(full.prompts,[])
  assert.deepEqual(full.notices,[])
  assert.equal(full.snapshot(),null)
  full.close()
  const cancel = migration(testHome,false,0)
  assert.deepEqual(await cancel.send('inventory',files),{error:'LEGACY'})
  assert.equal(cancel.prompts.length,1)
  assert.deepEqual(cancel.prompts[0].buttons,['Cancel','Continue'])
  assert.equal(cancel.prompts[0].defaultId,0)
  assert.equal(cancel.prompts[0].cancelId,0)
  assert.equal(cancel.snapshot(),null)
  assert.deepEqual(cancel.notices,[])
  cancel.close()
  const approve = migration(testHome,false)
  assert.deepEqual(await approve.send('inventory',files),{value:true})
  assert.equal(approve.prompts.length,1)
  assert.deepEqual(await approve.send('adopt',files),{value:true})
  assert.deepEqual(approve.snapshot().slots.slice(0,3).map(s => s.status),['ready','damaged','unsupported'])
  assert.deepEqual(approve.notices,[])
  approve.close()
})

test('S03 a rejected write rolls back even without the SQLite transaction status getter',t => {
  const {root,defer} = sandbox(t)
  const profile = new SaveProfile(root)
  defer(() => profile.close())
  const {send} = session(profile)
  const store = profile.open()
  const db = store.db
  store.db = {exec:db.exec.bind(db),close:db.close.bind(db)}
  const token = send({method:'list'})[1].token
  const put = {method:'write',slot:2,token,label:'Ivy',payload:pilot}
  const ack = send(put)
  assert.throws(() => send(put),{code:'STALE'})
  assert.equal(send({method:'read',slot:2}).entry.saveId,ack.saveId)
  send({...put,token:ack.token,payload:{...pilot,name:'Fern'}})
  assert.equal(send({method:'read',slot:2}).entry.payload.name,'Fern')
})

test('S03/S08/S09 native writer guard, rollback, restart, immutable scope and downgrade refusal',t => {
  const {root,defer} = sandbox(t)
  const profile = new SaveProfile(root)
  defer(() => profile.close())
  const store = profile.open()
  const {send,run} = session(profile)
  const token = send({method:'list'})[1].token
  const put = {method:'write',slot:2,token,label:'Ivy',payload:pilot}
  assert.throws(() => new SaveStore(profile.root))
  const original = store.db.exec.bind(store.db)
  store.db.exec = sql => {
    if (sql === 'COMMIT') throw new Error('interrupted before commit')
    return original(sql)
  }
  assert.throws(() => send(put))
  assert.throws(() => run('snapshot',{id}))
  store.close()
  const other = new SaveProfile(root)
  defer(() => other.close())
  const connection = other.open()
  const current = session(other)
  assert.equal(current.send({method:'list'})[1].token,token)
  const ack = current.send(put)
  assert.throws(() => current.send(put),{code:'STALE'})
  const exec = connection.db.exec.bind(connection.db)
  connection.db.exec = sql => {
    const result = exec(sql)
    if (sql === 'COMMIT') throw new Error('interrupted after commit')
    return result
  }
  assert.throws(() => current.send({...put,token:ack.token,payload:{...pilot,name:'Fern'}}))
  connection.close()
  const reopened = new SaveProfile(root)
  defer(() => reopened.close())
  const resume = session(reopened)
  const restored = resume.send({method:'read',slot:2})
  assert.equal(restored.entry.payload.name,'Fern')
  assert.equal(restored.entry.saveId,ack.saveId)
  resume.run('end')
  assert.throws(() => reopened.launch({metadata:game.metadata},'bundle'),{code:'DOWNGRADE'})
  assert.throws(() => reopened.open().run({op:'begin',id,session:randomUUID(),c:{...contract,schema:2}}),
    {code:'UNSUPPORTED'})
  assert.throws(() => reopened.open().run({op:'begin',id,session:randomUUID(),c:{...contract,api:2}}),
    {code:'UNSUPPORTED'})
  assert.throws(() => saveContract(game,Buffer.from('{"type":"object","$ref":"file:///rule"}')))
  assert.throws(() => declaration(Buffer.from(xml.toString().replace('api="1"','api="2"'))))
})

test('S08 an alias invalidates this profile until a fresh verified open',t => {
  const {root,defer} = sandbox(t)
  const a = new SaveProfile(root)
  defer(()=>a.close())
  const live = session(a)
  const before = live.send({method:'list'})
  const other = path.join(root,'aliased')
  fs.linkSync(a.open().file,other)
  assert.throws(()=>live.send({method:'list'}))
  fs.unlinkSync(other)
  assert.throws(()=>live.send({method:'list'}),{code:'REOPEN'})
  a.close()
  const b = new SaveProfile(root)
  defer(()=>b.close())
  assert.deepEqual(session(b).send({method:'list'}),before)
})

test('S07/S18 snapshot inputs, no replacement, contiguous members, links, tamper, BOM and output verification',t => {
  const {root,dir} = sandbox(t)
  const temp = dir('staging'), output = dir('output'), sources = dir('folder.teleos-backup')
  const sample = path.join(root,'input.teleos-save')
  fs.writeFileSync(sample,pkg)
  const batch = new SaveBatch(temp)
  batch.load(sample,false)
  assert.equal(batch.member(0),pkg.toString())
  fs.writeFileSync(sample,'different')
  assert.throws(() => batch.verifySource(),{code:'STALE'})
  assert.equal(batch.member(0),pkg.toString())
  const name = batch.publish(output,null)
  assert.match(name,/^TeleOS-\d{8}-\d{6}-[a-f0-9]{8}\.teleos-save$/)
  assert.throws(() => publish(output,name,Buffer.from('unrelated')),{code:'EEXIST'})
  assert.deepEqual(fs.readFileSync(path.join(output,name)),pkg)
  assert.equal(usage(output),pkg.length)
  fs.writeFileSync(path.join(batch.folder,batch.name(0)),'tamper')
  assert.throws(() => batch.member(0))
  batch.close()
  const index = path.join(sources,'index.json')
  const first = path.join(sources,'000001.teleos-save')
  fs.writeFileSync(index,'{}')
  fs.writeFileSync(first,pkg)
  const extra = path.join(sources,'photo.png')
  fs.writeFileSync(extra,pkg)
  function rejected() {
    const set = new SaveBatch(temp)
    try { assert.throws(() => set.load(index,true)) } finally { set.close() }
  }
  rejected()
  fs.unlinkSync(extra)
  fs.linkSync(first,path.join(root,'linked'))
  rejected()
  fs.unlinkSync(first)
  fs.writeFileSync(first,pkg)
  fs.writeFileSync(index,'\ufeff{}')
  rejected()
  fs.writeFileSync(index,Buffer.of(0xff))
  rejected()
  assert.throws(() => publish(output,'../destination',pkg))
  if (process.platform !== 'win32') {
    fs.symlinkSync(sources,path.join(output,'link'))
    assert.throws(() => usage(output))
    assert.throws(() => publish(path.join(output,'link'),'bad',pkg))
  }
})

function consoleFixture(t) {
  const {root,dir,defer} = sandbox(t)
  const folder = dir('photos'), temp = dir('staging'), external = dir('transfer')
  const installed = dir('installed')
  fs.writeFileSync(path.join(installed, 'cartridge.xml'), xml)
  const storage = { photoFolder:()=>folder, checkCurrent() {}, values:{edition:'universal'},
    approvalScope:sha(root), write() {} }
  const menu = new ConsoleMenu({game:game.metadata, media:new Map(), shops:[], profiles:[]},storage,'linux-arm64')
  menu.startShelf()
  const progress = new SaveProfile(root,storage)
  const photos = new Photos(storage)
  defer(() => progress.close())
  defer(() => photos.close())
  const controller = { root,menu,progress,storage,photos,active:true,smoke:true,
    window:{isDestroyed:()=>false,isFullScreen:()=>false,isMinimized:()=>false},
    gallery:new Gallery(photos,()=>{},()=>{}), capture:{pending:new Set()}, present() {},
    library:{includesGame:()=>true, open:()=>cartridge, manifest:()=>path.join(installed,'cartridge.xml')} }
  const state = {path:external,accept:false,dialogs:0,pickers:0}
  const center = new SaveCenter(controller,{temp,excluded:[],choose:async () => {
    state.pickers++
    return {filePaths:[state.path],canceled:false}
  },confirm:async options => {
    assert.equal(options.buttons[0],'Cancel')
    assert.equal(options.defaultId,0)
    assert.equal(options.cancelId,0)
    assert.ok(options.detail)
    state.lastWarning = options
    state.onReview?.()
    state.dialogs++
    return {response:state.accept ? 1 : 0}
  }})
  defer(() => center.close())
  const action = async (command,pad = false) => {
    menu.pad = pad
    await center.action(command,pad)
    return center.page
  }
  const open = section => action({section,id:section === 'game' ? id : undefined})
  const choose = (label,pad) => {
    const row = menu.rows.find(item => item.label.startsWith(label))
    assert.ok(row, 'Missing ' + label + ' on ' + menu.view().panel.title)
    return action({key:row.key},pad)
  }
  const back = () => action({back:true},true)
  const file = ext => path.join(external,fs.readdirSync(external).find(item => item.endsWith(ext)))
  return {center,progress,folder,temp,state,external,open,choose,back,file,menu,defer}
}

test('S09 publication on a volume without hard links offers a fresh local copy with cancellation',async t => {
  const a = consoleFixture(t)
  await a.open('game')
  const batch = new SaveBatch(a.temp)
  a.defer(()=>batch.close())
  batch.append(0,pkg)
  const media = path.join(a.external,'removable')
  fs.mkdirSync(media)
  const link = fs.linkSync
  t.mock.method(fs,'linkSync',(from,to)=>{
    if (path.dirname(to) === media) throw Object.assign(new Error('Unsupported'),{code:'ENOTSUP'})
    return link(from,to)
  })
  const attempt = () => a.center.publish(a.menu.layer,batch,media,null)
  await assert.rejects(attempt(),{code:'CANCELLED'})
  assert.equal(a.state.pickers,0)
  a.state.accept = true
  const result = await attempt()
  assert.equal(result.folder,a.external)
  assert.equal(a.state.pickers,1)
  assert.deepEqual(fs.readFileSync(path.join(result.folder,result.name)),pkg)
  assert.deepEqual(fs.readdirSync(media),[])
})

test('S10/S17/S18 controller inspection, native cancellation, backup, approved import, recovery and replay',async t => {
  const a = consoleFixture(t)
  const launch = session(a.progress)
  const token = launch.send({method:'list'})[1].token
  const ack = launch.send({method:'write',slot:2,token,label:'Ivy',payload:pilot})
  assert.match((await a.open('game')).detail,/Close game first/)
  launch.run('end')
  const snapshot = () => a.progress.open().run({op:'snapshot',id})
  assert.equal((await a.open('storage')).rows.find(r => r.game === id).value.endsWith('B'),true)
  assert.match((await a.choose('Comet Run',true)).detail,/Managed/)
  assert.match((await a.choose('File 02',true)).detail,/bytes/)
  for(const label of ['Export save','Delete save','Pin a snapshot']) {
    assert.equal((await a.choose(label,true)).title,'Mouse or keyboard required')
    await a.back()
  }
  a.menu.full = true
  assert.equal((await a.choose('Delete save')).title,'Mouse or keyboard required')
  await a.back()
  a.menu.full = false
  assert.equal(a.state.dialogs + a.state.pickers,0)
  const prior = snapshot()
  await a.choose('Delete save')
  assert.deepEqual(snapshot(),prior)
  assert.equal(a.state.dialogs,1)
  a.state.accept = true
  await a.open('backup')
  const backedUp = await a.choose('Create backup')
  assert.equal(backedUp?.title,'Export saved')
  const folder = a.file('teleos-backup')
  assert.deepEqual(fs.readdirSync(folder).sort(),['000001.teleos-save','index.json'])
  const incoming = JSON.parse(fs.readFileSync(path.join(folder,'000001.teleos-save')))
  assert.equal(incoming.entries[0].saveId,ack.saveId)
  assert.deepEqual(incoming.entries[0].payload,pilot)
  const b = consoleFixture(t)
  session(b.progress).run('end')
  b.state.path = path.join(folder,'index.json')
  const preview = async () => {
    await b.open('import')
    assert.equal((await b.choose('Open backup',true)).title,'Mouse or keyboard required')
    assert.equal(b.state.pickers,b.state.opened || 0)
    await b.back()
    assert.equal((await b.choose('Open backup')).title,'Review games')
    b.state.opened = b.state.pickers
    return b.choose('Comet Run',true)
  }
  await preview()
  await b.choose('Ivy',true)
  await b.choose('Add save · File 05')
  const review = await b.choose('Review changes',true)
  assert.equal(review.rows[review.focus].label,'Cancel')
  const result = () => b.progress.open().run({op:'snapshot',id})
  const empty = result()
  await b.choose('Import 1')
  assert.deepEqual(result(),empty)
  b.state.accept = true
  await b.choose('Import 1')
  assert.equal(result().slots[4].record.saveId,ack.saveId)
  const after = result()
  assert.match((await preview()).rows[0].detail,/Already here/)
  assert.deepEqual(result(),after)
  await a.open('game')
  await a.choose('File 02')
  await a.choose('Delete save')
  assert.equal(snapshot().slots[1].status,'empty')
  await a.choose('Save History')
  await a.choose('Ivy')
  await a.choose('Restore to File 02')
  assert.notEqual(snapshot().slots[1].record.saveId,ack.saveId)
  assert.equal(snapshot().slots[1].record.state,prior.slots[1].record.state)
  assert.deepEqual(fs.readdirSync(a.temp),[])
})

test('Gallery storage, keyboard confirmations, exact bytes, append-only import, duplicate and conflict protection',async t => {
  const a = consoleFixture(t)
  const store = new PhotoStore(a.folder)
  const input = {width:32,height:24,rgba:Buffer.alloc(32*24*4,99)}
  const meta = store.capture(encode(input),{source:'Game',title:'Comet Run',gameID:id,screen:'Flight'},'1')
  const name = store.known.get(meta.id).name
  const original = fs.readFileSync(path.join(a.folder,name))
  const page = await a.open('gallery')
  assert.match(page.detail,/1 screenshot · [\d.]+ [KM]?B/)
  await a.choose('Export gallery',true)
  await a.back()
  assert.equal(a.state.dialogs+a.state.pickers,0)
  a.state.accept = true
  assert.equal((await a.choose('Export gallery')).title,'Gallery exported')
  const dir = a.file('teleos-gallery')
  assert.deepEqual(fs.readFileSync(path.join(dir,'000001.png')),original)
  await a.back()
  await a.choose('Comet Run')
  await a.choose(a.center.page.rows[0].label,true)
  assert.match(a.center.page.detail,/bytes/)
  a.state.accept = false
  await a.choose('Delete screenshot')
  assert.deepEqual(fs.readFileSync(path.join(a.folder,name)),original)
  a.state.accept = true
  await a.choose('Delete screenshot')
  assert.equal(store.index().photos.length,0)
  await a.back()
  a.state.path = path.join(dir,'index.json')
  assert.equal((await a.choose('Import gallery')).title,'Gallery imported')
  assert.equal(store.index().photos[0].id,meta.id)
  assert.deepEqual(fs.readFileSync(path.join(a.folder,store.known.get(meta.id).name)),original)
  await a.back()
  assert.equal((await a.choose('Import gallery')).title,'No new screenshots')
  await a.back()
  const photo = path.join(a.folder,store.known.get(meta.id).name)
  fs.writeFileSync(photo,require('../src/photos/png.cjs').annotate(encode({...input,rgba:Buffer.alloc(32*24*4,0)}),meta))
  const changed = fs.readFileSync(photo)
  assert.match((await a.choose('Import gallery')).detail,/1 conflict skipped/)
  assert.deepEqual(fs.readFileSync(photo),changed)
  assert.deepEqual(fs.readdirSync(a.temp),[])
})

test('Gallery limits previews to a page and protects other games, console screens, duplicates and saves',async t => {
  const a = consoleFixture(t)
  const store = new PhotoStore(a.folder)
  const png = encode({width:40,height:22,rgba:Buffer.alloc(40*22*4,72)})
  const time = Date.UTC(2026,10,5)
  const take = (title,key,i) => store.capture(png,key ? {source:'Game',title,gameID:key,screen:'Game'} :
    {source:'TeleOS',title:'TeleOS',screen:'Home'},'1',time+i*1000,0)
  const group = Array.from({length:13},(_,i)=>take(i?'Harbor':'Old Harbor',id,i))
  const other = take('Harbor','example.unrelated',17)
  const system = take('TeleOS',null,18)
  const file = meta => path.join(a.folder,store.known.get(meta.id).name)
  const original = new Map([...group,other,system].map(meta=>[meta.id.toLowerCase(),fs.readFileSync(file(meta))]))
  const skipped = path.join(a.folder,'unreadable.png')
  fs.writeFileSync(skipped,'leave this file')
  const gallery=a.center.desktop.gallery
  await a.open('all')
  assert.equal(a.center.desktop.photos.worker,undefined)
  const total = await a.open('gallery')
  assert.match(total.detail,/15 screenshots · 1 unreadable/)
  assert.equal(total.rows.filter(r=>r.label==='Harbor').length,2)
  assert.equal(gallery.media.size,0)
  assert.equal(total.rows.find(r=>r.game===id).detail,'13 screenshots · '+id)
  const album = await a.choose('Harbor',true)
  assert.match(album.detail,/13 screenshots · .*Page 1 of 2/)
  assert.equal(album.rows[0].photo,group[12].id.toLowerCase())
  await a.center.loadingPreviews
  assert.equal(gallery.media.size,12)
  assert.ok(a.menu.rows.filter(r=>r.thumbnail).every(r=>/^preview-\d+\.png$/.test(r.thumbnail)))
  assert(!JSON.stringify(a.menu.view().panel).includes(group[12].id.toLowerCase()))
  const last = await a.choose('Next page',true)
  await a.center.loadingPreviews
  assert.equal(gallery.media.size,1)
  assert.equal(last.rows[last.focus].photo,group[0].id.toLowerCase())
  assert.equal((await a.choose('Delete all',true)).title,'Mouse or keyboard required')
  await a.back()
  assert.equal((await a.choose('Export screenshots',true)).title,'Mouse or keyboard required')
  await a.back()
  assert.equal(a.state.dialogs+a.state.pickers,0)
  a.state.accept=true
  assert.equal((await a.choose('Export screenshots')).title,'Gallery exported')
  const dir=a.file('teleos-gallery')
  const index=JSON.parse(fs.readFileSync(path.join(dir,'index.json'),'utf8'))
  assert.deepEqual(new Set(index.members.map(item=>item.id)),new Set(group.map(meta=>meta.id.toLowerCase())))
  index.members.forEach(({id},i)=>assert.deepEqual(fs.readFileSync(path.join(dir,String(i+1).padStart(6,'0')+'.png')),original.get(id)))
  await a.back()
  a.state.accept=false
  await a.choose('Delete all')
  assert.match(a.state.lastWarning.message,/Delete 13 screenshots/)
  assert.ok(a.state.lastWarning.detail.includes(id))
  assert.equal(store.index().photos.length,15)
  a.state.accept=true
  assert.equal((await a.choose('Delete all')).title,'Screenshots deleted')
  assert.deepEqual(new Set(store.index().photos.map(item=>item.id)),new Set([other.id,system.id]))
  for (const meta of [other,system]) assert.deepEqual(fs.readFileSync(file(meta)),original.get(meta.id.toLowerCase()))
  assert.equal(fs.readFileSync(skipped,'utf8'),'leave this file')
  assert.equal((await a.back()).title,'Gallery')
  a.state.path=path.join(dir,'index.json')
  assert.equal((await a.choose('Import gallery')).title,'Gallery imported')
  assert.equal(store.index().photos.length,15)
  assert.deepEqual(fs.readdirSync(a.temp),[])
  await a.back()
  await a.choose('Harbor',true)
  await a.back()
  await a.center.loadingPreviews
  assert.equal(gallery.media.size,0)
})

test('Gallery rechecks membership after native consent and blocks fullscreen bulk deletion',async t => {
  const a=consoleFixture(t)
  const store=new PhotoStore(a.folder)
  const png=encode({width:24,height:24,rgba:Buffer.alloc(24*24*4,167)})
  const take=()=>store.capture(png,{source:'Game',title:'Harbor',gameID:id,screen:'Game'},'1')
  const first=take()
  take()
  await a.open('gallery')
  await a.choose('Harbor')
  a.state.accept=true
  a.menu.full=true
  await a.choose('Delete all')
  assert.equal(a.state.dialogs,0)
  a.menu.full=false
  await a.back()
  a.state.onReview=take
  await a.choose('Delete all')
  assert.equal(a.state.dialogs,1)
  assert.equal(a.menu.layer.panel.title,'Check Save Data')
  assert.equal(store.index().photos.length,3)
  assert(store.known.has(first.id))
})

test('local and shop admission validate cartridge migration before launch', () => {
  const input = xml.toString().replace('teleos.comet-run','example.stars')
  const row = {slot:2,keys:['sky','sky.bak'],maxBytes:512,versions:{v:2},receipt:'sky.marker'}
  const text = JSON.stringify({version:1,slots:[row]})
  const { readGame } = require('../src/packages/cartridge.cjs')
  const { reviewedGame } = require('../src/runtime/package.cjs')
  const files = new Map(sample)
  files.set('cartridge.xml',Buffer.from(input))
  const name = 'site/teleos-save-migration.json'
  assert.equal(reviewedGame(files).saves.migration,undefined)
  files.set(name,Buffer.from(text))
  const approved = reviewedGame(files).saves
  const entry = game.prefix + game.entry
  files.set(entry,Buffer.concat([files.get(entry),Buffer.from('<!-- rebuilt -->')]))
  assert.notEqual(reviewedGame(files).saves.entryHash,approved.entryHash)
  files.set(name,Buffer.from(text.replace('512','513')))
  assert.notEqual(reviewedGame(files).saves.migration,approved.migration)
  for (const shop of [false,true]) {
    files.set(name,Buffer.from(text))
    assert.equal(readGame(files,{shop}).saves.migration,text)
    files.set('cartridge.xml',Buffer.from(input.replace(/<portableSaves[^>]*\/>/,'')))
    assert.throws(()=>readGame(files,{shop}))
    files.set('cartridge.xml',Buffer.from(input))
    for (const bad of [text+text,'',Buffer.from([255]),' '.repeat(32769),
      text.replace('sky.bak','sky'),text.replace('sky.marker','../sky'),text.replace('512','0'),
      text.replace('"slot":2','"slot":7')]) {
      files.set(name,Buffer.from(bad))
      assert.throws(()=>readGame(files,{shop}))
    }
  }
})

test('S06 multi-page transfer defaults to Cancel on every page and waits for final approval',async t=>{
  const scratch = sandbox(t)
  const {games:[sample]} = guideExamples()
  const slots = Array.from({length:12},(_,i)=>({slot:i+1,keys:['old.'+i],maxBytes:128,versions:{version:1}}))
  const selected = {...sample,saves:{...sample.saves,slots:slots.length,migration:JSON.stringify({version:1,slots})}}
  const rows = slots.map(({slot})=>[JSON.stringify({version:1,score:slot})])
  const values = slots.map(({slot})=>({index:0,label:'File '+slot,payload:{score:slot}}))
  const first = migration(scratch,false,page=>page===2?0:1,selected)
  await first.send('probe',rows)
  assert.deepEqual(await first.send('inventory',values),{error:'LEGACY'})
  assert.equal(first.prompts.length,2)
  assert.equal(first.snapshot(),null)
  first.close()
  const second = migration(scratch,false,1,selected)
  await second.send('probe',rows)
  assert.deepEqual(await second.send('inventory',values),{value:true})
  assert.equal(second.snapshot(),null)
  assert.ok(second.prompts.length >= 3)
  for (const [i,prompt] of second.prompts.entries()) {
    assert.deepEqual(prompt.buttons,['Cancel',i===second.prompts.length-1?'Continue':'Next'])
    assert.equal(prompt.defaultId,0)
    assert.equal(prompt.cancelId,0)
    assert.match(prompt.detail,/old\./)
  }
  await second.send('probe',rows)
  assert.deepEqual(await second.send('adopt',values),{value:true})
  assert.equal(second.snapshot().slots.filter(row=>row.status==='ready').length,12)
  second.close()
})
