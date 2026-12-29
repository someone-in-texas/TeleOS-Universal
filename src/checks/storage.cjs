'use strict'
const assert = require('node:assert/strict')
const { app, BaseWindow } = require('electron')
const { openCartridge } = require('../runtime/cartridge.cjs')
const { createView } = require('../runtime/view.cjs')
const { GameSession } = require('../runtime/session.cjs')
const { read, retire, until } = require('./renderer.cjs')
const { checkPreferences, checkFlight, checkRelocation } = require('./cold-start.cjs')

async function checkStorage(target, store, phase, progress) {
  checkPreferences(target, store, phase)
  const appDir = app.getAppPath()
  const cartridge = openCartridge(appDir, target.id)
  const window = new BaseWindow({ show: false, width: 960, height: 540 })
  const view = createView(cartridge, { storage: store })
  const contents = view.webContents
  window.contentView.addChildView(view)
  view.setBounds({ x: 0, y: 0, width: 960, height: 540 })
  assert.ok(contents.session.isPersistent())
  const game = new GameSession(contents, cartridge)
  let pilots
  try {
    pilots = await exercise(game, store, phase)
  } finally {
    await retire(contents, () => game.close())
  }
  if (pilots) {
    // Reopen the very same Chromium partition, this time with the native API.
    // The existing legacy exercise runs again in a new process at each phase.
    const open = mode => checkCutover(window, openCartridge(appDir,target.id), store, progress, mode)
    if (phase === 'write') await open('cancel')
    await open(phase)
    await open('verify-' + phase)
    pilots.managed = true
    await checkFlight(window, openCartridge(appDir, target.id), progress, phase)
    pilots.referenceFlight = true
    if (phase === 'write') {
      await checkCleanImport(window, () => openCartridge(appDir,target.id), progress)
      await checkDeclaredTransfer(window,store,progress)
      await checkSharedCapacity(window,store,progress)
      pilots.sharedBoundary = true
    }
  }
  const relocated = cartridge.metadata.id === 'example.bench'
  if (relocated) await checkRelocation(window, store, progress, phase)
  console.log('TELEOS_STORAGE ' + JSON.stringify({ phase, target: target.id, id: cartridge.metadata.id, relocated,
    temporaryRoot: true, indexedDB: true, domStorage: true, coldPreferences: true, pilots,
    benchCheckpoint: cartridge.metadata.id === 'example.bench' }))
  window.destroy()
}

// Use the disposable in-memory game partition and a fresh native vault.
// Exercise the real bridge without a desktop confirmation callback.
async function checkCleanImport(window, open, progress) {
  const { SaveProfile } = require('../saves/store.cjs')
  const root = require('node:path').join(progress,'clean-import')
  const imports = []
  for (const phase of ['legacy','import','reopen']) {
    const cartridge = open()
    const profile = phase === 'legacy' ? null : new SaveProfile(root)
    const view = createView(cartridge)
    const contents = view.webContents
    window.contentView.addChildView(view)
    view.setBounds({ x:0, y:0, width:960, height:540 })
    const game = new GameSession(contents,cartridge,{
      saves: profile?.launch(cartridge,'bundle'), saveImported: n => imports.push(n)
    })
    try {
      await game.load()
      await until(contents, function ready() {
        return document.body.dataset.page === 'title' && !document.body.ariaBusy
      })
      assert.equal(await read(contents, async function pilot(legacy) {
        const key = Circuit.slotKey(0)
        const original = JSON.stringify(Circuit.pilot('River'))
        if (legacy) {
          if (localStorage.getItem(key) !== null) return false
          localStorage.setItem(key,original)
          return true
        }
        const file = await TeleOS.saves.read(1)
        return file.entry.payload.name === 'River' && localStorage.getItem(key) === original
      },phase === 'legacy'),true)
      assert.deepEqual(imports, phase === 'legacy' ? [] : [1])
    } finally {
      await retire(contents, () => game.close())
      profile?.close()
    }
  }
}

// A real, unrelated cartridge exercises the sandboxed preload and the
// native SQLite session. The original storage stays in its own partition.
async function checkDeclaredTransfer(window,storage,progress) {
  const { reviewedGame } = require('../runtime/package.cjs')
  const { SaveProfile } = require('../saves/store.cjs')
  const rows = Array.from({length:8},(_,i)=>({slot:i+1,keys:['run.'+i,'copy.'+i],
    maxBytes:256,versions:{version:1}}))
  const manifest = `<cartridge schema="1" id="checks.old-scores"><title>Stored scores</title>
    <runtime type="web" root="site" entry="index.html" network="offline"/>
    <portableSaves api="1" model="independent" slots="8" schema="1" validator="score.json"/>
    </cartridge>`
  const rules = {type:'object',properties:{score:{type:'integer',minimum:0}},required:['score'],additionalProperties:false}
  const page = `<!doctype html><title>Scores</title><script>
    if (localStorage.getItem('run.0') === null) {
      for (let i=0;i<8;i++) localStorage.setItem('copy.'+i,JSON.stringify({version:1,score:i+1}))
      localStorage.setItem('run.0','broken')
    }
    window.addEventListener('teleos:saves-legacy-v1',({detail})=>{
      const {slot,copies,states,propose} = detail
      if (!Object.isFrozen(copies) || copies[0] !== null || states[0] !== (slot===1?'damaged':'empty')) return
      const row = {index:1,label:'Run '+slot,payload:{score:JSON.parse(copies[1]).score}}
      propose(row)
      row.payload.score = 200
    })
    window.opening = 'waiting'
    TeleOS.saves.list().then(async rows=>{
      const {entry} = await TeleOS.saves.read(8)
      opening = rows.every(r=>r.status==='ready') && entry.payload.score===8 &&
        localStorage.getItem('run.0')==='broken' && JSON.parse(localStorage.getItem('copy.7')).score===8
        ? 'ready' : 'wrong copy'
    }).catch(error=>{ opening=error.code })
  </script>`
  for (const mode of ['close','cancel','replace','adopt','reopen']) {
    const cartridge = reviewedGame(new Map([['cartridge.xml',Buffer.from(manifest)],
      ['site/teleos-save-migration.json',Buffer.from(JSON.stringify({version:1,slots:rows}))],
      ['site/index.html',Buffer.from(page)],['site/score.json',Buffer.from(JSON.stringify(rules))]]))
    const profile = new SaveProfile(progress,storage)
    const saves = profile.launch(cartridge,'bundle')
    const snapshot = () => saves.store.run({op:'snapshot',id:cartridge.metadata.id})
    const view = createView(cartridge,{storage})
    window.contentView.addChildView(view)
    const contents = view.webContents
    const prompts = []
    let foreground = false
    const game = new GameSession(contents,cartridge,{
      saves, canBeginSaves:()=>foreground, currentSaveSource:()=>mode!=='replace',
      confirmSave:async prompt=>{
        prompts.push(prompt)
        return {response:mode==='cancel' && prompts.length===2 ? 0 : 1}
      }
    })
    try {
      await game.load()
      await game.suspend()
      assert.equal(await read(contents,()=>TeleOS.suspended && window.opening),'waiting')
      assert.deepEqual(prompts,[])
      if (mode!=='reopen') assert.equal(snapshot(),null)
      if (mode==='close') continue
      foreground = true
      await game.resume()
      await until(contents,function settled() { return window.opening !== 'waiting' })
      const expected = mode==='cancel' ? 'LEGACY' : mode==='replace' ? 'STALE' : 'ready'
      assert.equal(await read(contents,()=>window.opening),expected)
      assert.deepEqual(prompts.map(row=>row.buttons[1]),mode==='reopen'?[]:['Next','Continue'])
      for (const prompt of prompts) {
        assert.equal(prompt.defaultId,0)
        assert.equal(prompt.cancelId,0)
        assert.equal(prompt.buttons[0],'Cancel')
        assert.match(prompt.detail,/copy\./)
      }
      if (expected!=='ready') assert.equal(snapshot(),null)
    } finally {
      await retire(contents,()=>game.close())
      profile.close()
    }
  }
}

async function checkSharedCapacity(window,storage,progress) {
  const { reviewedGame } = require('../runtime/package.cjs')
  const { SaveProfile } = require('../saves/store.cjs')
  const profile = new SaveProfile(progress,storage)
  const xml = `
    <cartridge schema="1" id="checks.one-book"><title>Whole book</title>
      <runtime type="web" root="site" entry="index.html" network="offline"/>
      <portableSaves api="1" model="shared" slots="1" schema="1" validator="book.json"/>
    </cartridge>
  `.trim()
  const rules = '{"type":"object","properties":{"parts":{"type":"array","minItems":8,"maxItems":8,"items":{"type":"string","maxLength":1048576}}},"required":["parts"],"additionalProperties":false}'
  const cartridge = reviewedGame(new Map([
    ['cartridge.xml',Buffer.from(xml)],
    ['site/index.html',Buffer.from('<!doctype html><title>Book probe</title>')],
    ['site/book.json',Buffer.from(rules)]
  ]))
  const view = createView(cartridge,{storage})
  window.contentView.addChildView(view)
  const contents = view.webContents
  const game = new GameSession(contents,cartridge,{saves:profile.launch(cartridge,'bundle')})
  try {
    await game.load()
    assert.equal(await read(contents,async function book() {
      const api = TeleOS.saves
      const [row] = await api.list()
      if (api.model !== 'shared' || api.capacity !== 1 || row.status !== 'empty') return false
      const MiB = 1024 * 1024
      const parts = Array(8).fill('')
      const tail = MiB - JSON.stringify({parts}).length
      for (let i=0; i<7; i++) parts[i] = String(i).repeat(MiB)
      parts[7] = '7'.repeat(tail)
      const request = {slot:1,token:row.token,label:'One book',payload:{parts}}
      const ack = await api.write(request)
      request.token = ack.token
      parts[7] += 'x'
      try { await api.write(request); return false } catch (e) {
        if (!['INVALID','QUOTA'].includes(e.code)) return false
      }
      const {token,entry} = await api.read(1)
      return token === ack.token && entry.saveId === ack.saveId &&
        entry.payload.parts.every((v,i)=>v === parts[i].slice(0,i === 7 ? tail : MiB))
    }),true,'8 MiB single book or oversized write guard')
  } finally {
    await retire(contents,()=>game.close())
    profile.close()
  }
}

async function checkCutover(window, cartridge, storage, progress, mode) {
  const { SaveProfile } = require('../saves/store.cjs')
  const { fingerprints } = require('./comet-files.cjs')
  const profile = new SaveProfile(progress,storage)
  const saves = profile.launch(cartridge,'bundle')
  const snapshot = () => saves.store.run({op:'snapshot',id:cartridge.metadata.id})
  const before = snapshot()
  const view = createView(cartridge,{storage})
  const contents = view.webContents
  window.contentView.addChildView(view)
  view.setBounds({x:0,y:0,width:960,height:540})
  const prompts = [], imports = []
  const game = new GameSession(contents,cartridge,{saves,saveImported:n => imports.push(n),confirmSave: async prompt => {
    assert.equal(prompt.defaultId,0)
    assert.equal(prompt.cancelId,0)
    assert.equal(prompt.buttons[0],'Cancel')
    prompts.push(prompt.buttons[1])
    return {response:mode === 'cancel' ? 0 : 1}
  }})
  try {
    await game.load()
    await until(contents,function pilotMenu() {
      return document.body.dataset.page === 'title' && !document.body.ariaBusy
    })
    const original = await fingerprints(contents)
    const expected = storage.values.pilotCheck.files
    assert.deepEqual(original.slice(0,5),expected.slice(0,5))
    if (mode === 'cancel') {
      assert.deepEqual(prompts,['Continue'])
      assert.equal(snapshot(),null)
      assert.equal(await read(contents, function cancelled() {
        document.getElementById('campaign').click()
        return document.getElementById('file0').textContent.includes('Test flight')
      }),true)
    } else {
      const rows = await read(contents,async function managed() {
        return (await TeleOS.saves.list()).map(s=>s.status)
      })
      const erased = mode === 'verify-reopen'
      assert.deepEqual(rows,[erased?'empty':'ready','ready','damaged','unsupported','ready','empty'])
      if (mode === 'reopen') {
        assert.equal(await read(contents,async function removeTestPilot() {
          const [file] = await TeleOS.saves.list()
          return (await TeleOS.saves.erase({slot:1,token:file.token})).status
        }),'empty')
      }
      const after = snapshot()
      if (mode.startsWith('verify-')) {
        assert.deepEqual(prompts,[])
        assert.equal(after.generation,before.generation)
      } else {
        assert.deepEqual(prompts,mode === 'reopen' ? ['Continue','Remove'] : ['Continue'])
      }
      const changed = after.history.filter(h=>h.pinned)
      assert.equal(changed.length,mode.endsWith('write') ? 0 : mode.endsWith('read') ? 1 : 2)
      if (changed.length) assert.ok(changed.every(h=>h.record.label === 'Six'))
      if (!erased && mode !== 'reopen') {
        assert.equal(after.slots[0].record.label,'Test flight')
        if (before) assert.equal(before.slots[0].record.saveId,after.slots[0].record.saveId)
      }
    }
    assert.deepEqual(imports,[],'No automatic receipt for a reviewed or unchanged migration')
    assert.deepEqual(await fingerprints(contents),original)
  } finally {
    await retire(contents,()=>game.close())
    profile.close()
  }
}

async function exercise(game, store, phase) {
  const { contents } = game
  await game.load()
  if (game.metadata.id === 'example.bench') {
    // The demo's counter is per document. A disposable checkpoint verifies
    // storage across three independent Electron processes without editing it.
    const event = () => read(contents, function probe() {
      document.getElementById('pulse').click()
      return document.getElementById('event').value
    })
    const value = await read(contents, function saved() { return localStorage.getItem('bench-trial') })
    if (phase === 'write') {
      assert.equal(value, null)
      assert.equal(await event(), 'Pulse 1')
      assert.equal(await event(), 'Pulse 2')
      await game.suspend()
      assert.ok(game.suspended)
      await game.resume()
      assert.equal(await event(), 'Pulse 3')
      await read(contents, function record() {
        localStorage.setItem('bench-trial', document.getElementById('event').value)
      })
    } else {
      assert.equal(value, 'Pulse 3')
      assert.equal(await event(), 'Pulse 1')
    }
  }
  if (phase === 'write') {
    assert.equal(store.values.trial, undefined)
    store.values.trial = 'saved'
    store.write()
    const blank = await read(contents, async function first() {
      const old = localStorage.getItem('close-trial')
      addEventListener('teleos:close', () => localStorage.setItem('close-trial', 'closed'))
      await new Promise((resolve, reject) => {
        const request = indexedDB.open('session-check', 1)
        request.onupgradeneeded = () => request.result.createObjectStore('test')
        request.onerror = reject
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('test', 'readwrite')
          tx.objectStore('test').add('written', 'checkpoint')
          tx.onabort = reject
          tx.oncomplete = () => { db.close(); resolve() }
        }
      })
      return old === null
    })
    assert.ok(blank)
  } else {
    assert.ok(['read', 'reopen'].includes(phase))
    assert.equal(store.values.trial, 'saved')
    const values = await read(contents, async function second(update) {
      const result = await new Promise((resolve, reject) => {
        const request = indexedDB.open('session-check', 1)
        request.onerror = reject
        request.onupgradeneeded = () => request.transaction.abort()
        request.onsuccess = () => {
          const db = request.result
          const tx = db.transaction('test', update ? 'readwrite' : 'readonly')
          const get = tx.objectStore('test').get('checkpoint')
          if (update) tx.objectStore('test').put('resumed', 'checkpoint')
          tx.onabort = reject
          tx.oncomplete = () => { db.close(); resolve(get.result) }
        }
      })
      return [result, localStorage.getItem('close-trial'), TeleOS.suspended]
    }, phase === 'read')
    assert.deepEqual(values, [phase === 'read' ? 'written' : 'resumed', 'closed', false])
  }
  if (game.metadata.id === 'teleos.comet-run') return require('./comet-files.cjs').checkFiles(game, store, phase)
}

module.exports = { checkStorage }
