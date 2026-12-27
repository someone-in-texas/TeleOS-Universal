'use strict'
const path = require('node:path')
const { check, explanation } = require('./store.cjs')
const { SaveBatch } = require('./transfer.cjs')
const { installed, GalleryFiles } = require('./inventory.cjs')
const { warning } = require('./session.cjs')
const { external } = require('../host/transfers.cjs')

// Native owner of the picker, confirmation and staged bytes. Only the
// active page's row keys cross the Home IPC boundary, never a handler.
class SaveCenter {
  constructor(desktop, {choose,confirm,temp,excluded,documents}) {
    this.desktop = desktop
    this.menu = desktop.menu
    this.choose = choose
    this.confirm = confirm
    this.temp = temp
    this.documents = documents
    this.excluded = [...excluded, path.dirname(desktop.progress.root)]
    this.gallery = new GalleryFiles(desktop)
    this.previews = new Set()
    this.serial = 0
  }

  sync() {
    if (this.layer && this.layer !== this.menu.layer && !this.menu.layers.includes(this.layer) &&
        !this.menu.settingsRoot?.caller.includes(this.layer)) this.close()
  }

  close() {
    this.clearPreviews()
    this.includeGallery = false
    this.gallery.photos = null
    this.layer = null
    this.page = null
    this.env = null
    this.source?.close()
    this.source = null
    this.incoming?.close()
    this.incoming = null
    if (this.store) this.store.member = this.store.emit = undefined
  }

  available(layer) {
    const d = this.desktop
    return layer && this.layer === layer && this.menu.layer === layer && this.menu.phase === 'home' &&
      d.active && !d.ending && !d.transitioning && !d.log && !d.sheetOpen
  }

  desktopOnly(layer) {
    const d = this.desktop
    return this.available(layer) && !this.menu.desktopBlocked && !d.window.isDestroyed() &&
      !d.window.isFullScreen() && !d.window.isMinimized() && (d.smoke || d.window.isFocused())
  }

  async inventory(layer) {
    const {library, live} = this.desktop
    const photos = this.includeGallery ? await this.gallery.inventory() : undefined
    check(this.available(layer),'CANCELLED')
    this.env = { games:installed(library,this.menu,live), photos }
  }

  clearPreviews() {
    for (const name of this.previews) this.desktop.gallery.media.delete(name)
    this.previews.clear()
  }

  // Decode only the visible page off the UI thread. The renderer gets
  // short-lived Home preview URLs, never filenames or photo IDs.
  async thumbnails(page, panel) {
    const { photos, gallery } = this.desktop
    const current = () => this.page === page && this.layer?.panel === panel
    let changed = false
    for (const [i,row] of page.rows.entries()) {
      if (!row.photo) continue
      try {
        const bytes = await photos.request('preview',{ id:row.photo,effect:'Original',limit:224 })
        if (!current()) return
        const name = gallery.registerPreview(bytes)
        this.previews.add(name)
        panel.rows[i].thumbnail = name
        changed = true
      } catch {
        if (!current()) return
        // Keep the photo icon and metadata available if decoding fails.
      }
    }
    if (changed && current() && this.menu.layer === this.layer) this.desktop.present()
  }

  show(page) {
    this.clearPreviews()
    if (page.exit) {
      this.menu.back()
      this.close()
      return
    }
    this.page = page
    const { title, detail, rows, focus } = page
    const keys = 'progress-' + (++this.serial) + '-'
    const panel = {title, detail, rows:rows.map((row,i) => ({
      key:keys + i, label:row.label, detail:row.detail, value:row.value, desktopOnly:!!row.desktop,
      danger:!!row.danger, disabled:false, icon:row.icon, readOnly:row.readOnly,
      cover:row.game && this.menu.games.find(game => game.id === row.game)?.cover
    }))}
    if (!panel.rows.length) panel.rows.push({key:'back',label:'Back'})
    this.layer.panel = panel
    this.layer.focus = panel.rows[focus || 0].key
    this.loadingPreviews = this.thumbnails(page,panel)
    if (this.source && page.depth < 2) {
      this.source.close()
      this.source = null
    }
  }

  send(command, desktop = false) {
    const page = this.store.run({op:'desk', ...command, env:this.env, desktop})
    if (page.cleanup) {
      try { this.store.run({op:'prune',id:page.cleanup}) }
      catch { this.desktop.toast('Review remaining versions in Save History.') }
      return this.store.run({op:'desk',action:'refresh',env:this.env,desktop:false})
    }
    return page
  }

  async action(request, pad) {
    if (this.working) return
    if (request.section) {
      this.close()
      this.includeGallery = ['storage','gallery'].includes(request.section)
      this.menu.show('saves', {panel:{title:'Save Data',detail:'Checking storage…',rows:[{key:'back',label:'Back'}]}})
      this.layer = this.menu.layer
      this.desktop.present('select')
    }
    const layer = this.layer
    if (!this.available(layer)) return
    this.working = true
    try {
      let page
      if (request.section) {
        this.store = this.desktop.progress.open()
        this.store.member = i => this.source.member(i)
        await this.inventory(layer)
        page = this.send({action:'open',section:request.section,id:request.id})
      } else if (request.back) {
        page = this.page ? this.send({action:'back'}) : {exit:true}
      } else {
        const index = layer.panel.rows.findIndex(row => row.key === request.key)
        check(index >= 0 && this.page, 'STALE')
        page = this.send({action:'choose',screen:this.page.screen,index}, !pad && this.desktopOnly(layer))
      }
      while (page.effect) {
        check(!pad && this.desktopOnly(layer),'CANCELLED')
        page = await this.effect(layer,page.effect)
      }
      if (this.available(layer)) this.show(page)
    } catch (error) {
      if (layer !== this.layer || !this.menu.layers.includes(layer)) return
      if (error.code === 'CANCELLED' && this.page) {
        try { this.show(this.send({action:'cancel'})); return } catch { /* Reopen for a fresh preview. */ }
      }
      this.page = null
      layer.panel = { title:'Check Save Data', detail:error.code === 'UNCERTAIN' ?
        'Storage disconnected after writing. Verify the destination and keep your originals.' : explanation(error),
      rows:[{key:'back',label:'Back'}] }
      layer.focus = 'back'
    } finally {
      this.incoming?.close()
      this.incoming = null
      this.working = false
      this.desktop.present(request.back ? 'back' : 'select')
    }
  }

  async picker(layer,folder,extension = 'json',localCopy = false) {
    const options = folder ?
      {title:'Choose a transfer folder',properties:['openDirectory','createDirectory']} :
      {title:extension === 'json' ? 'Select index.json inside the exported folder' : 'Choose a save package',
        properties:['openFile','dontAddToRecent'],filters:[{name:'TeleOS',extensions:[extension]}]}
    if (this.documents && (localCopy || folder)) {
      try { options.defaultPath = this.documents() } catch { /* Keep the native chooser's default folder. */ }
    }
    if (localCopy) options.title = 'Choose a local folder for the copy'
    const result = await this.choose?.(options)
    check(this.desktopOnly(layer) && result && !result.canceled && result.filePaths?.length === 1,'CANCELLED')
    const file = result.filePaths[0]
    external(folder ? path.join(file,'TeleOS') : file,this.excluded)
    return file
  }

  async publish(layer,batch,folder,index) {
    try { return {folder,name:batch.publish(folder,index)} }
    catch (error) {
      if (error.code !== 'LOCAL_COPY' || !this.desktopOnly(layer)) throw error
      const answer = await this.confirm?.(warning({title:'Export to a local folder instead?',
        reason:'This drive cannot publish a protected copy. Choose a local folder such as TeleOS Saves in Documents, then copy the completed export to the drive. Ignore any incomplete folder.',
        accept:'Choose Folder'}))
      check(answer?.response === 1 && this.desktopOnly(layer),'CANCELLED')
      const local = await this.picker(layer,true,'json',true)
      return {folder:local,name:batch.publish(local,index)}
    }
  }

  async effect(layer, effect) {
    const { type,nonce } = effect
    const next = (action,fields = {}) => {
      check(this.desktopOnly(layer),'CANCELLED')
      return this.send({action,nonce,...fields},true)
    }
    const result = (title,detail) => next('result',{title,detail})
    switch (type) {
      case 'ask': {
        const answer = await this.confirm?.(warning(effect))
        check(answer?.response === 1 && this.desktopOnly(layer),'CANCELLED')
        await this.inventory(layer)
        this.source?.verifySource()
        return next('confirm')
      }
      case 'pick': {
        const file = await this.picker(layer,false,effect.set ? 'json' : 'teleos-save')
        this.source?.close()
        this.source = new SaveBatch(this.temp)
        this.source.load(file,effect.set)
        await this.inventory(layer)
        return next('picked',{indexText:this.source.indexText,count:this.source.length})
      }
      case 'destination': {
        const folder = await this.picker(layer,true)
        await this.inventory(layer)
        const batch = new SaveBatch(this.temp)
        try {
          this.store.emit = (i,text) => batch.append(i,Buffer.from(text))
          const info = next('publish').effect
          check(info?.type === 'publish' && info.count === batch.length)
          const saved = await this.publish(layer,batch,folder,info.index)
          return next('result',{nonce:info.nonce,title:info.excluded ? 'Partial backup saved' : 'Export saved',
            detail:info.files + (info.files === 1 ? ' file · ' : ' files · ') +
              info.excluded + ' excluded · ' + path.basename(saved.folder) + ' / ' + saved.name})
        } finally {
          this.store.emit = undefined
          batch.close()
        }
      }
      case 'galleryExport': {
        const folder = await this.picker(layer,true)
        const batch = new SaveBatch(this.temp,true)
        try {
          const members = this.gallery.local(batch,effect.ids)
          const text = this.store.run({op:'gallery',action:'pack',members})
          const saved = await this.publish(layer,batch,folder,text)
          return result('Gallery exported',members.length + (members.length === 1 ? ' screenshot · ' : ' screenshots · ') +
            path.basename(saved.folder) + ' / ' + saved.name)
        } finally { batch.close() }
      }
      case 'galleryPick': {
        const file = await this.picker(layer,false)
        this.incoming = new SaveBatch(this.temp,true)
        this.incoming.load(file,true)
        await this.inventory(layer)
        const plan = this.gallery.plan(this.store,this.incoming)
        return next('galleryPicked',{...plan,count:plan.include.length})
      }
      case 'galleryCommit': {
        const plan = this.gallery.plan(this.store,this.incoming)
        check(plan.digest === effect.digest, 'STALE')
        const count = this.gallery.add(this.incoming,plan)
        await this.inventory(layer)
        if (count !== plan.include.length) return result('Partial gallery import',
          count + ' screenshots added. Check the gallery and retry the original. Existing screenshots are protected.')
        return result('Gallery imported',count + (count === 1 ? ' screenshot' : ' screenshots') +
          ' added. Existing photos stayed in place.')
      }
      case 'galleryDelete':
        this.gallery.remove(effect.id)
        await this.inventory(layer)
        return result('Screenshot deleted','Other screenshots are unchanged.')
      case 'galleryDeleteGroup': {
        check(typeof effect.gameID === 'string','STALE')
        const ids = this.gallery.selection(effect.ids,effect.gameID)
        let removed = 0
        try {
          for (const id of ids) {
            if (removed) await new Promise(resolve => setImmediate(resolve))
            check(this.desktopOnly(layer),'CANCELLED')
            this.gallery.remove(id)
            removed++
          }
        } catch {
          await this.inventory(layer)
          return result('Check your Gallery','Confirmed '+removed+' of '+ids.length+
            ' deletions. Check the remaining screenshots before retrying.')
        }
        await this.inventory(layer)
        return result('Screenshots deleted',removed+(removed===1?' screenshot':' screenshots')+
          ' removed. Other groups and saves are unchanged.')
      }
      default: check(false,'INVALID')
    }
  }
}

module.exports = { SaveCenter }
