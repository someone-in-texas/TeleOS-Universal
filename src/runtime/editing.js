// Inlined in each sandboxed preload. This code runs only in the isolated
// world. Never inspect a field's value or forward text, events or selectors.
function observeEditing(send) {
  // A file dropped on an input can bypass the native chooser. Keep
  // desktop files and paths out of the page, including during immersion.
  for (const name of ['dragenter', 'dragover', 'drop', 'paste']) {
    window.addEventListener(name, event => {
      const data = event.dataTransfer || event.clipboardData
      if (!data?.types.includes('Files')) return
      event.preventDefault()
      event.stopImmediatePropagation()
    }, true)
  }
  const editable = node => node?.isContentEditable ||
    node?.matches?.('textarea:read-write, [role="textbox"]') ||
    (node instanceof HTMLInputElement && !node.matches(':disabled') && !node.readOnly &&
      ['text', 'search', 'tel', 'url', 'email', 'password', 'number'].includes(node.type))
  let last = false
  const observer = new MutationObserver(update)
  const watching = new WeakSet()
  function watch(root) {
    if (watching.has(root)) return
    watching.add(root)
    root.addEventListener('focusin', update, true)
    root.addEventListener('focusout', () => queueMicrotask(update), true)
  }
  function update() {
    observer.disconnect()
    let field = document.activeElement
    const roots = [document]
    while (field?.shadowRoot?.activeElement) {
      roots.push(field.shadowRoot)
      field = field.shadowRoot.activeElement
    }
    if (field && field !== document.body && field !== document.documentElement) {
      // Removal need not fire focusout. Watch the field and its ancestors,
      // including open shadow trees, only while a control has focus.
      for (const root of roots) {
        watch(root)
        observer.observe(root, { childList: true, subtree: true, attributes: true,
          attributeFilter: ['type', 'role', 'readonly', 'disabled', 'contenteditable', 'inert'] })
      }
    }
    const current = Boolean(editable(field))
    if (current !== last) send(last = current)
  }
  watch(document)
  window.addEventListener('pageshow', update)
}
