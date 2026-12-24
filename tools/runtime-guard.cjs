'use strict'

// Node emits exit when the runtime stops, and close once all its pipes
// have closed. A helper can retain stdout after the runtime has exited.
// Allow buffered results to arrive, then fail the check and drop our end
// of that pipe. Never send a signal to an already retired runtime.
function guardRuntime(runtime, timeout, { drain = 2000, report = console.error } = {}) {
  let exited = false
  let expired = false
  let outputTimer
  const expire = message => {
    if (expired) return
    expired = true
    report(message)
    runtime.stdout.destroy()
    if (!exited) runtime.kill('SIGKILL')
  }
  const deadline = timeout && setTimeout(() => expire('Native smoke test timed out'), timeout)
  runtime.once('exit', () => {
    exited = true
    if (!expired) outputTimer = setTimeout(() => expire('Runtime output stayed open after exit'), drain)
  })
  runtime.once('close', () => {
    clearTimeout(deadline)
    clearTimeout(outputTimer)
  })
  return () => expired
}

module.exports = { guardRuntime }
