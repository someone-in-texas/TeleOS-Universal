'use strict'
const { selection } = require('../host/transfers.cjs')
const { handleDownloads } = require('../host/isolation.cjs')
const { download } = require('./downloads.cjs')

// Executed against the specific input in a clean, isolated world. The
// only values supplied by the host are booleans and the selected snapshots.
function assign(multiple, files) {
  if (!(this instanceof HTMLInputElement) || this.type !== 'file' || this.ownerDocument !== document ||
      !this.isConnected || this.webkitdirectory || this.disabled || this.matches(':disabled') ||
      this.closest('[inert]') || this.multiple !== multiple) return false
  if (files === null) return true
  if (!files.length) {
    this.dispatchEvent(new Event('cancel', { bubbles: true }))
    return true
  }
  const transfer = new DataTransfer()
  for (const { name, type, data } of files) {
    const bytes = Uint8Array.fromBase64(data)
    transfer.items.add(new File([bytes], name, { type }))
  }
  this.files = transfer.files
  this.dispatchEvent(new Event('input', { bubbles: true, composed: true }))
  this.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}

// Electron's permission handlers do not mediate HTML file inputs.
// Set interception on a blank renderer before the first untrusted byte.
// The session is in-process only. Opening a network debugging port or
// accepting commands or object identifiers from the page is unnecessary.
class FileChoosers {
  constructor(guest, dialogs) {
    this.guest = guest
    this.dialogs = dialogs
    this.revision = 0
    const { contents } = guest
    if (dialogs) handleDownloads(contents, (item, frame) => download(this, item, frame))
    contents.on('did-start-navigation', details => {
      if (details.isMainFrame) this.invalidate()
    })
    contents.once('destroyed', () => this.invalidate())
  }

  invalidate() { this.revision++ }

  available() {
    const { contents, access, closing, failure, suspended, immersive, ready } = this.guest
    return !!this.dialogs && ready && !closing && !failure && !suspended && !immersive &&
      !contents.isDestroyed() && contents.debugger.isAttached() && !contents.isLoadingMainFrame() &&
      access.document(contents.getURL()) && this.dialogs.available() === true
  }

  begin() {
    if (this.busy || !this.available()) return
    const { contents } = this.guest
    const frame = contents.mainFrame
    const url = contents.getURL()
    if (frame.detached || frame.url !== url) return
    const revision = this.revision
    this.busy = true
    return () => this.revision === revision && this.available() && !frame.detached &&
      contents.mainFrame === frame && contents.getURL() === url && frame.url === url
  }

  async choose({ mode, frameId, backendNodeId }) {
    if (!['selectSingle', 'selectMultiple'].includes(mode) || typeof frameId !== 'string' ||
        !Number.isSafeInteger(backendNodeId) || backendNodeId <= 0) return
    const current = this.begin()
    if (!current) return
    const { contents, access } = this.guest
    const request = (method, data) => contents.debugger.sendCommand(method, data)
    const objectGroup = 'file-input'
    try {
      const { frameTree: { frame } } = await request('Page.getFrameTree')
      if (!current() || frame.id !== frameId || frame.securityOrigin + '/' !== access.origin) return
      const { executionContextId } = await request('Page.createIsolatedWorld', { frameId, worldName: 'Game files' })
      if (!current()) return
      const { object } = await request('DOM.resolveNode', { backendNodeId, executionContextId, objectGroup })
      if (!current() || !object.objectId || object.className !== 'HTMLInputElement') return
      const multiple = mode === 'selectMultiple'
      const apply = files => request('Runtime.callFunctionOn', {
        objectId: object.objectId, functionDeclaration: assign.toString(), returnByValue: true,
        arguments: [{ value: multiple }, { value: files }]
      })
      if ((await apply(null)).result?.value !== true || !current()) return
      const paths = await this.dialogs.open(multiple)
      if (!current()) return
      const files = paths ? selection(paths, multiple, this.dialogs.excluded) : []
      if (current()) await apply(files)
    } catch {
      if (current()) await this.dialogs.failed()
    } finally {
      if (!contents.isDestroyed() && contents.debugger.isAttached()) {
        await request('Runtime.releaseObjectGroup', { objectGroup }).catch(() => {})
      }
      this.busy = false
    }
  }

  async ensure() {
    this.pending ??= this.attach()
    await this.pending
    const { contents } = this.guest
    if (contents.isDestroyed() || !contents.debugger.isAttached()) throw new Error('File input guard unavailable')
  }

  async attach() {
    const { contents } = this.guest
    const client = contents.debugger
    client.attach()
    client.on('message', (_, method, params, session) => {
      if (!session && method === 'Page.fileChooserOpened') this.choose(params).catch(() => {})
    })
    client.once('detach', () => {
      this.invalidate()
      if (contents.isDestroyed() || this.guest.closed || this.guest.closing) return
      this.guest.failed(new Error('File input guard disconnected'))
      if (!contents.isDestroyed()) contents.close({ waitForBeforeUnload: false })
    })
    // Commands sent before the first navigation can wait indefinitely.
    await Promise.all([
      client.sendCommand('Page.enable'),
      client.sendCommand('Page.setInterceptFileChooserDialog', { enabled: true }),
      contents.loadURL('about:blank')
    ])
    contents.once('did-navigate', () => contents.navigationHistory.clear())
  }
}

module.exports = { FileChoosers }
