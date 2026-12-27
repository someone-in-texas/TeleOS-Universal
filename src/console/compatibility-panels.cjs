'use strict'
const environments = { unsure: 'Not sure', physical: 'Physical computer', virtualized: 'Virtual machine' }
const labels = {
  sandbox: 'Game sandbox', canvas: 'Drawing', save: 'Temporary save', resume: 'Home and resume',
  play: 'Play', fullscreen: 'Full screen', audio: 'Audio', controller: 'Controller', reconnect: 'Reconnect'
}

function panel(menu, check, row) {
  const { step, report, note, waiting } = check
  const skip = row('trialSkip', 'Skip this step')
  const cancel = row('trialCancel', 'Cancel check')
  const finish = row('trialCancel', 'Finish')
  const observations = [row('trialYes', 'Yes, it worked'), row('trialNo', 'No, it didn’t work'), skip]
  const view = (detail, text, rows, extra) => ({ title: 'Compatibility Check', detail, text, rows, ...extra })
  if (waiting) return view('Checking…', 'Your regular games and saves are untouched.', [cancel])
  switch (step) {
    case 'intro':
      return view('About five minutes  ·  Build ' + report.build,
        'Play Star Trail with a temporary save, then try optional display, sound and controller checks. ' +
        'Nothing is sent. You can review the results and save a local report.',
        [row('trialStart', 'Start Star Trail'), row('trialEnvironment', 'Computer type', environments[report.environment]), cancel])
    case 'playing':
      return view('Star Trail', 'A temporary game is open.', [cancel])
    case 'paused':
      return view('Home  ·  Star Trail is paused', check.stars === 2 ?
        'Two stars are saved. Resume and light the third star to check your progress.' :
        'Resume the same game to keep playing. Go Home after lighting two stars.',
        [row('trialResume', 'Resume Star Trail'), row('trialAbandon', 'Skip game'), cancel])
    case 'play':
      return view('Star Trail  ·  Play and save', 'Did your two stars stay lit after returning from Home?', observations)
    case 'failed':
      return view('Star Trail stopped', note, [row('trialContinue', 'Continue to optional checks'), row('trialSummary', 'View results'), cancel])
    case 'display':
      return view('Optional  ·  Full screen', menu.full ? 'Check the current full-screen view. Can you read this panel clearly?' :
        'Try full screen, then return to this window. This keeps your launch preference.' +
        (menu.pad ? ' Use a mouse or keyboard to switch modes.' : ''),
        menu.full ? observations : [row('trialDisplay', 'Try full screen', '', menu.pad || menu.changing), skip, cancel])
    case 'fullscreen':
      return view('Optional  ·  Full screen', 'Did the panel fill the screen and stay readable?', observations)
    case 'audio':
      return view('Optional  ·  Audio', (note ? note + ' ' : '') + 'Play a short, soft chime at your current system volume. You can skip this step.',
        [row('trialTone', 'Play test chime'), skip, cancel])
    case 'heard':
      return view('Optional  ·  Audio', 'Did you hear two clear notes?', [...observations, row('trialTone', 'Play again')])
    case 'controller':
    case 'reconnect': {
      const again = step === 'reconnect'
      const text = again ? 'Disconnect and reconnect the controller if you want to test it. Then press A.' :
        'Press A on a connected controller. Pairing, lights and rumble are outside this test.'
      const prompt = again && !check.lost ? 'Waiting for disconnect' :
        again && !check.joined ? 'Waiting for reconnect' : 'Press A here'
      return view('Optional  ·  ' + labels[step], (note ? note + ' ' : '') + text,
        [row('trialPad', prompt, menu.players.some(Boolean) ? 'Connected' : 'No input yet'),
          skip, row('trialNo', 'Report a problem'), cancel])
    }
    case 'received':
    case 'rejoined':
      return view('Optional  ·  Controller', step === 'received' ? 'A button received. Did the control work as expected?' :
        'Input resumed. Was this the controller you disconnected?', observations)
    case 'summary': {
      const list = group => Object.entries(group).map(([name, value]) => [labels[name], value])
      return view('Your results', '', [row('trialReview', 'Preview local report'), finish], {
        results: [['Automatic', list(report.automatic)], ['Your observations', list(report.observed)]]
      })
    }
    case 'preview':
      return view('Local report  ·  Nothing sent', note || 'Scroll with ← →, L / R or Page Up and Page Down.',
        [row('trialResults', 'Back to results'),
          { ...row('trialExport', 'Save report…', '', menu.desktopBlocked), desktopOnly: true },
          ...(menu.full ? [row('trialWindow', 'Switch to windowed mode', '', menu.pad || menu.changing)] : []), finish],
        { report: check.text, controls: menu.desktopBlocked ? 'Saving needs a keyboard or mouse in a window.' : '' })
    case 'confirm':
      return view('Save a local copy?', 'Choose a folder for TeleOS-Compatibility.json. The file contains only the preview you reviewed. ' +
        'No existing file will be replaced. You decide whether to share it.',
        [row('trialReview', 'Go back'), { ...row('trialWrite', 'Choose folder…', '', menu.desktopBlocked), desktopOnly: true }])
    case 'saved':
      return view('Report saved', 'TeleOS-Compatibility.json was saved locally. Nothing was sent.', [finish, row('trialResults', 'Back to results')])
    case 'restore':
      return view('Display mode', 'The previous window mode could not be restored. Try again or close this check.',
        [row('trialRestore', 'Restore previous mode', '', menu.pad), row('trialCancel', 'Close check')])
    default:
      throw new Error('Unknown check step')
  }
}

module.exports = { panel, environments }
