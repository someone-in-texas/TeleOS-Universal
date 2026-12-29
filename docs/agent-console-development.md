# Help someone contribute to TeleOS

Use this guide when a person explicitly wants to test, change or contribute to a console or to Platform. For everyday use, go to [player setup](agent-install-instructions.md) or [making a game](authoring.md). Universal comes with Comet Run and the Game Gallery. Leave test games out of player setup.

## Choose a task together

- **Try a computer or controller.** Offer the [five-minute Compatibility Check](testing.md) first. A useful observation requires no source changes or GitHub account. Keep the report private until the tester reviews and chooses to share it.
- **Work on Universal.** Follow this checkout’s [contributor confirmation](../AGENTS.md#protect-this-checkout) before source edits. Use the [development guide](development.md) and a clean, separate development folder. Check the OS, CPU, Git root, origin, branch, existing work and the user's intended change. Use the matching native tools. Preserve installed apps and libraries.
- **Work on the Mac edition.** Start in a separate [TeleOS for Mac](https://github.com/someone-in-texas/TeleOS-for-Mac) source checkout. Read its [agent rules](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/main/AGENTS.md) before editing. Respect the checkout's contributor setting and confirmation process. For a test-only task, use the [Mac checks](https://github.com/someone-in-texas/TeleOS-for-Mac/blob/main/docs/TESTING.md) with a disposable library. Do not install over the player's app.
- **Work on shared behavior.** Use the [Platform contributor guide](https://github.com/someone-in-texas/TeleOS-Platform/blob/main/docs/agent-console-development.md) for contracts, compatibility and cross-edition checks. Only add another checkout if the chosen task needs it.

## Offer a test game

For input, focus, Home or resume work, offer to run **Signal Bench**. It displays button presses and a counter, so a reload is easy to spot. Explain what the test does and let the contributor choose. There is no extra game download. In a disposable Universal development checkout with dependencies ready, choose one command.

| Goal | Command |
| --- | --- |
| Automated check with temporary data | `npm run console:smoke -- --bundle bench` |
| Try it by hand with the console UI | `npm run console -- --bundle bench` |
| Test only the game in temporary storage | `npm run play -- --bundle bench` |
| Return to Comet Run | `npm run console` |

The interactive console uses the development checkout's own library for both selections. To keep Comet Run on the shelf too, offer **Add Game → Add Manually → Choose Local** in a window and select [Bench/cartridge.xml](../vendor/contract/fixtures/Bench/cartridge.xml). Review the folder and confirm with the contributor first. Do not edit the fixture, register a duplicate ID or touch a personal library. Switching the command back changes the bundled game, while a separately added local game stays registered.

Open Signal Bench. Press Enter twice to reach Pulse 2, press Ctrl+Enter (⌘Return on Mac), resume from Home and press Enter once. Expect Pulse 3. Close the test and repeat in the default build with a synthetic Comet Run pilot. Check that the flight resumes and a closed pilot survives relaunch. Use [the verification guide](verification.md) before proposing a change.

Offer extra tools only when they help the chosen task. Examples include virtual controller checks, a synthetic save transfer or a disposable shop. Explain tool downloads and hardware access first. Keep real controller actions, settings changes, external reports and publication separate from the source edit.

## Check a Windows report by hand

Use a disposable profile and ask which step failed. Keep the [five-minute Compatibility Check](testing.md) separate from these optional follow-ups.

- **Home and power.** Start a Comet Run flight. Press **Ctrl+Enter** to return Home, check that play has paused and resume. Save any progress you want to keep. On full screen Home, press Up from a game cover and hold A. Try a quick double press and check the Power warning stays on Cancel. Use B to leave it. Close the window or choose Quit and check that shutdown runs after any unsaved progress warning. Confirm only when ready to end the session. The computer stays on. If the power screen stays open, note the last visible prompt and which controller was connected. A successful check with a virtual pad cannot establish that a physical device reconnected.
- **Developer Log.** On Home, highlight a game with a log and press **L**. Verify text and navigation, close the reader and open it again. Record whether the game was suspended and could resume.
- **Gallery.** Capture a test screenshot with **Ctrl+Shift+S**. Press **V** on Home and use the [Gallery controls](console.md#gallery) to move quickly from Sepia to Neon Glow. Check the full image, all eight thumbnails and the active input hint. Press **I** twice to compare Before and After. Save a copy with **Enter** once the selected preview finishes. In [Save Data](save-data.md#what-is-taking-up-space), check the original and copy under the same game. Keep real screenshots out of reports.

Include the edition, build, CPU, OS, desktop session, input type and whether the machine was virtual or physical. Describe the first failed step and any data at risk. Request a private review before sharing anything.

## Keep game rules in cartridges

Design shared capabilities for both hosts. Keep game-specific keys, decoding and behavior in the cartridge. Check ownership and validate data in TeleOS. The installer can name the games it bundles. Keep compatibility for older packages isolated and covered by tests. See the [Platform guidance](https://github.com/someone-in-texas/TeleOS-Platform/blob/main/docs/agent-console-development.md#keep-game-rules-in-cartridges).

For an author's own game, offer the [optional playtest guide](agent-game-testing.md). A quick change usually needs just the affected path and the way back.
