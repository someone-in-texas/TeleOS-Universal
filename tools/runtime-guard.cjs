'use strict'

// A single Windows helper check runs the play and library sequence
// in one process. Require real progress through play before allowing the
// library to finish. Neither split sessions nor the stress run use this.
function libraryProgress(target, { controllerBuild, channelBuild, powerBuild, deadline, snapshot }) {
  if (!['windows-x64', 'windows-arm64'].includes(target) || deadline || snapshot ||
      [controllerBuild, channelBuild, powerBuild].filter(Boolean).length !== 1) return
  const milestones = ['Home', 'Resume game']
  if (controllerBuild) milestones.push('Virtual controllers')
  milestones.push('Local games')
  return {
    observe(line) {
      const stage = /^Console check \+\d{1,3}\.\ds  ([A-Za-z ]+)$/.exec(line)
      if (stage && stage[1] === milestones[0]) milestones.shift()
    },
    reached: () => milestones.length === 0
  }
}

// Node emits exit when the runtime stops, and close once all its pipes
// have closed. A helper can retain stdout after the runtime has exited.
// Allow buffered results to arrive, then fail the check and drop our end
// of that pipe. Never send a signal to an already retired runtime.
function guardRuntime(runtime, timeout, { drain = 2000, report = console.error, library } = {}) {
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
  const late = () => expire('Native smoke test timed out')
  const deadline = timeout && setTimeout(() => {
    if (!library?.reached()) return late()
    report('Windows helper entered the library within 90 s. Total limit is 120 s.')
  }, timeout)
  // Both clocks start at launch. No stream of progress can reset the cap.
  const cap = timeout && library && setTimeout(late, timeout + 30000)
  runtime.once('exit', () => {
    exited = true
    if (!expired) outputTimer = setTimeout(() => expire('Runtime output stayed open after exit'), drain)
  })
  runtime.once('close', () => {
    clearTimeout(deadline)
    clearTimeout(cap)
    clearTimeout(outputTimer)
  })
  return () => expired
}

module.exports = { guardRuntime, libraryProgress }
