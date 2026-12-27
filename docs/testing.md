# Check your computer in five minutes

**Settings → Help & About → About TeleOS Universal → Compatibility Check** opens a short local test. You can also open About from **Settings → System**. No GitHub account, controller, download or online service is needed to run the check.

1. **Start.** If you know, select **Computer type** to cycle through physical computer, virtual machine and not sure. Use **Not sure** for translation or emulation and mention it separately when reporting. Choose **Start Star Trail**. Use arrows and Enter, click with a mouse or use the controller and A. Escape or B goes back or cancels.
2. **Play.** Light the first two stars. Choose **Go Home**. The game uses its own sandbox and a temporary Universal Save held in memory. Your library and play history stay unchanged.
3. **Resume.** Choose **Resume Star Trail**. Check that two stars remain lit, light the third, then finish. Report what you saw. The check discards its temporary game and save.
4. **Try optional steps.** Check full screen with a keyboard or mouse. Listen for two short notes only if you choose to play the chime. With a controller you already use, press A, then optionally disconnect it, reconnect it and press A again. Keep a keyboard available. You can skip any step. No pairing, motor, sleep or display settings are required.
5. **Review.** Automatic results cover sandbox availability, drawing, the temporary save and Home/resume. Your observations cover play, full screen, sound, controller input and reconnection. Skipped checks remain separate. Review the exact JSON with Left and Right, the shoulder buttons or Page Up and Page Down. Choose **Finish** to leave without a file.

## Keep a local copy

From **Preview local report**, use a keyboard or mouse in windowed mode. Choose **Save report…**, confirm, then choose a local folder. TeleOS creates `TeleOS-Compatibility.json` without replacing any existing file. Try another folder if a protected copy cannot be created. You can delete your copy when you no longer need it.

The [file format](../vendor/contract/readiness/v1/compatibility.json) is limited to 4 KiB. It includes the Universal version and development build number, OS family, CPU type, display backend, environment and controller category, check results and limitations. Unknown details remain unknown. It excludes machine identifiers, the local build digest, paths, accounts, network information, screenshots, logs and saves. Nothing is submitted automatically.

## Tell a maintainer

You can keep the report on your computer. If the console cannot open, write down the last step you reached. You can describe a problem without attaching a file.

For a normal bug, [search Universal issues](https://github.com/someone-in-texas/TeleOS-Universal/issues) first. Add steps to reproduce it to an existing match or [open the compatibility form](https://github.com/someone-in-texas/TeleOS-Universal/issues/new?template=compatibility.yml). GitHub requires sign-in. You can [read the questions](../.github/ISSUE_TEMPLATE/compatibility.yml) without signing in.

Include the version, development build, commit if available (`git rev-parse HEAD` in a source checkout), OS family, CPU, physical or virtual machine, expected behavior and what happened. Review every word before attaching anything. Upload only the reviewed compatibility file if you choose to. Do not post the same report to Platform, the Mac edition and game repositories. Follow [private reporting](../SECURITY.md) for sensitive concerns.

Maintainers validate any attachment offline in a separate trusted Platform checkout with `python3 teleos.py results FILE`. Never run an attachment. Reproduce the problem and review the individual observations, revision, execution mode and limitations before accepting any claim. A volunteer check cannot approve a release.
