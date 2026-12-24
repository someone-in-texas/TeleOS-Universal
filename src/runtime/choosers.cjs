'use strict'

// Electron's permission handlers do not mediate HTML file inputs.
// Set interception on a blank renderer before the first untrusted byte.
// The session is in-process only. Opening a network debugging port or
// accepting commands or object identifiers from the page is unnecessary.
class FileChoosers {
  constructor(guest) {
    this.guest = guest
    this.revision = 0
    const { contents } = guest
    contents.on('did-start-navigation', details => {
      if (details.isMainFrame) this.invalidate()
    })
    contents.once('destroyed', () => this.invalidate())
  }

  invalidate() { this.revision++ }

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
