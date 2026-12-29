'use strict'
const { randomUUID } = require('node:crypto')
const { reason } = require('./store.cjs')

function warning(prompt) {
  return { type:'warning', message:prompt.title, detail:prompt.reason,
    buttons:['Cancel', prompt.accept], defaultId:0, cancelId:0, noLink:true }
}

// One authority per live main document. No package, history, profile or
// filesystem operations are reachable from the renderer's request channel.
class GameSaves {
  constructor(game, saves, owned, deadline) {
    this.game = game
    this.store = saves.store
    this.c = saves.c
    this.owned = owned
    this.deadline = deadline
    game.contents.ipc.handle('game:progress', (event, ...args) => this.receive(event, args))
  }

  start() {
    this.end()
    const session = randomUUID()
    this.store.run({op:'begin', id:this.c.id, c:this.c, session})
    this.session = session
    this.frozen = false
    this.draining = null
  }

  get options() {
    const { model, slots, schema } = this.c
    return { session:this.session, model, capacity:slots, schema }
  }

  end(crash = false) {
    if (!this.session) return
    const session = this.session
    this.session = null
    try { this.store.run({ op:'end', session, crash }) }
    catch { this.game.callbacks.saveWarning?.() }
  }

  entry() {
    const { contents, access } = this.game
    return !contents.isDestroyed() && contents.getURL().split(/[?#]/)[0] === access.entry.split(/[?#]/)[0]
  }

  async receive(event, args) {
    const { game, session, store } = this
    const valid = () => session && this.session === session && !game.closing && !game.failure &&
      !game.suspended && !this.frozen && !game.initialPending && this.entry() &&
      this.owned(game.contents, game.access, event)
    try {
      if (!valid() || this.prompting) return '{"error":"BUSY"}'
      const [text] = args
      if (args.length !== 1 || typeof text !== 'string' || text.length > 64 * 1024 ** 2) return '{"error":"INVALID"}'
      const command = { op:'message', session, text }
      let result = store.run(command, game.callbacks.currentSaveSource)
      if (result.ask) {
        if (game.immersive) return '{"error":"DESKTOP"}'
        let answer
        this.prompting = true
        try {
          for (const page of result.pages ?? [result]) {
            if (!valid() || game.immersive) return '{"error":"STALE"}'
            answer = await game.callbacks.confirmSave?.(warning(page))
            if (answer?.response !== 1) break
          }
        } finally { this.prompting = false }
        if (!valid() || game.immersive) return '{"error":"STALE"}'
        if (answer === undefined) return '{"error":"DESKTOP"}'
        result = answer?.response === 1 ? store.run({ ...command, confirmed:true }) :
          store.run({ op:'cancel', session, legacy:result.ask === 'adopt' && answer?.response === 0 })
      }
      if (result.cleanup) {
        try { store.run({ op:'prune', id:result.cleanup }) } catch { game.callbacks.saveWarning?.() }
      }
      // Only the host sees the count, after COMMIT and the store's read-back.
      // A presentation failure must not turn a durable import into a failed save.
      if (Object.hasOwn(result, 'imported')) {
        const { imported, ...reply } = result
        if (reply.value === true && Number.isSafeInteger(imported) && imported > 0 && imported <= this.c.slots) {
          try { game.callbacks.saveImported?.(imported) } catch { /* Already committed. */ }
        }
        return JSON.stringify(reply)
      }
      return JSON.stringify(result)
    } catch (error) { return JSON.stringify({ error:reason(error) }) }
  }

  drain() {
    if (!this.session || this.frozen) return this.draining
    this.frozen = true
    return this.draining = this.checkpoint(this.session)
  }

  async checkpoint(session) {
    const { game, store } = this
    try {
      const active = store.run({ op:'freeze', session })
      let text = null
      if (active) {
        if (!this.entry()) throw new Error('Document changed')
        // Do both in the same rendering turn. No flight frame can advance
        // between the final snapshot and Home stopping the animation clock.
        const script = game.suspended ?
          '(() => { try { return window.__teleos.saveCheckpoint() } finally { window.__teleos.suspend() } })()' :
          'window.__teleos.saveCheckpoint()'
        text = await this.deadline(game.contents.executeJavaScript(script),
          1200, 'Checkpoint timed out')
        if (this.session !== session) return
        if (text !== null && typeof text !== 'string' || !this.entry()) throw new Error('Invalid checkpoint')
      }
      store.run({ op:'checkpoint', session, text })
    } catch (error) {
      if (this.session !== session) return
      this.lastFailure = reason(error)
      try { store.run({ op:'failure', session }) } catch { /* Preserve last committed version. */ }
      game.callbacks.saveWarning?.()
    }
  }

  resume() {
    if (this.session && this.frozen) {
      this.store.run({ op:'resume', session:this.session })
      this.frozen = false
      this.draining = null
    }
  }
}

module.exports = { GameSaves, warning }
