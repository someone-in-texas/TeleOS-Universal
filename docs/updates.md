# Checking update decisions offline

These checks compare rules with the [pinned Mac implementation](https://github.com/someone-in-texas/TeleOS-for-Mac/tree/fc3e814f16f52e65c06a2c87944fab8f150630aa/Sources/CartridgeKit/Updates). They operate on in-memory examples. They provide no network client, scheduled checks, source approval or authority to update any installation.

```sh
node --test tests/update-history.test.cjs tests/releases.test.cjs
```

## Console reminders

[History](../src/updates/history.cjs) reads the final trailer block after a blank line. Exactly one case-sensitive `TeleOS-Update: quiet` line suppresses the reminder for that commit. Subjects, examples in ordinary text, duplicate directives, invalid keys and empty values remain visible. A generated comparison on Apple Silicon matched the pinned Swift parser on 28,000 messages, including line endings and combining marks.

For a verified console tip, follow first parents on at most four pages of 30 commits. Only the verified tip and returned parents can become request cursors. Never send a local-only commit to a service. A merge has its own message. A quiet chain that reaches the installed revision creates no reminder. A regular commit supplies the reminder revision, even when newer quiet commits follow it. The review target remains the actual tip. Stop on missing or inconsistent evidence. Inspect the reminder's package and source separately before using its version as a dismissal key.

## Package releases

[Release selection](../src/updates/releases.cjs) reads up to four pages of 30 releases, then tries at most six stable candidate names in descending numeric order. Skip drafts, prereleases and unpublished entries. Match tag and manifest with identical build suffixes even though suffixes do not affect precedence. Follow at most four tag annotations and require the final commit on the selected history. Check an existing approval for tag movement even when a newer tag is available. Check it again before activation. A curated pin can name an older published release on the same history.

A verified release name alone cannot establish repository, owner, branch, package identity, minimum host version or install consent. Keep this policy separate from the console build until those boundaries and native recovery are verified.
