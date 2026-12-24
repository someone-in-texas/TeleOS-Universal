# Checking update decisions offline

These checks compare rules with the [pinned Mac implementation](https://github.com/someone-in-texas/TeleOS-for-Mac/tree/fc3e814f16f52e65c06a2c87944fab8f150630aa/Sources/CartridgeKit/Updates). They operate on in-memory examples. They provide no network client, scheduled checks, source approval or authority to update any installation.

```sh
node --test tests/update-history.test.cjs tests/releases.test.cjs tests/resolver.test.cjs tests/update.test.cjs tests/approvals.test.cjs
```

## Console reminders

[History](../src/updates/history.cjs) reads the final trailer block after a blank line. Exactly one case-sensitive `TeleOS-Update: quiet` line suppresses the reminder for that commit. Subjects, examples in ordinary text, duplicate directives, invalid keys and empty values remain visible. A generated comparison on Apple Silicon matched the pinned Swift parser on 28,000 messages, including line endings and combining marks.

For a verified console tip, follow first parents on at most four pages of 30 commits. Only the verified tip and returned parents can become request cursors. Never send a local-only commit to a service. A merge has its own message. A quiet chain that reaches the installed revision creates no reminder. A regular commit supplies the reminder revision, even when newer quiet commits follow it. The review target remains the actual tip. Stop on missing or inconsistent evidence. Inspect the reminder's package and source separately before using its version as a dismissal key.

## Package releases

The [release metadata reader](../src/updates/manifest.cjs) handles `cartridge.xml` and `Controller.xml` without running game code or fetching assets. It uses the same declaration parser as the local library. The manifest digest, ID, version, minimum host version, update policy and requested network mode are independent of the verified repository identity. A declared upstream cannot replace an installed source. A matching manifest by itself never permits a launch.

A local Apple Silicon comparison with the pinned Swift reader agreed on 3,835 of 3,837 declarations, including blank display versions, policy combinations, both fixtures, Comet Run and both Orbit packages. Universal rejected the remaining two cases with a literal `%` in the HTML filename. The portable file reader excludes such paths. Universal also checks more of the game structure during metadata review than the Mac release reader does.

[Release selection](../src/updates/releases.cjs) reads up to four pages of 30 releases, then tries at most six stable candidate names in descending numeric order. Skip drafts, prereleases and unpublished entries. Match tag and manifest with identical build suffixes even though suffixes do not affect precedence. Follow at most four tag annotations and require the final commit on the selected history. Check an existing approval for tag movement even when a newer tag is available. Check it again before activation. A curated pin can name an older published release on the same history.

A verified release name alone cannot establish repository, owner, branch, package identity, minimum host version or install consent. Keep this policy separate from the console build until those boundaries and native recovery are verified.

## Existing installations

The [resolver](../src/updates/resolver.cjs) uses the installed declaration throughout review. Commit policy compares revisions, using the manifest digest before a shared copy has a revision. Version and release policies require higher precedence and use the normalized version as a dismissal key. Older manifests without a declared policy keep their commit comparison, or natural ordering for shared display labels, or a digest comparison if a label is missing. A synthetic comparison against CartridgeKit matched 28,000 offer and dismissal cases. Arbitrary Unicode legacy labels need further comparison across hosts.

The [offline decision tests](../tests/update.test.cjs) supply a fake repository service to the [source checks](../src/updates/check.cjs). They verify owner and repository numbers, the selected branch, package kind and ID. A shop update also needs the same shop and subdirectory, a forward revision, and a higher package version. A matching shared digest can establish a baseline without accepting a new version. Incompatible offers retain their minimum requirement. A separate recheck compares the installation and offer again. Neither an observation nor an offer is install consent.

The tests supply the installed identity, manifest digest, markers and receipt evidence directly. They do not inspect an actual checkout, discover operating system file attributes, contact a repository, store a receipt or update software. A real service still needs independent verification of every input and of the staged package, including recovery after interruption.

## Individual controller approvals

The [offline policy](../src/updates/approvals.cjs) models a separate opt-in for one reviewed shop source. Its bounded preference rows contain only digests. Enabling starts empty. Forgetting clears approvals while retaining the opt-in. Removal clears both. A review resolves the listing from the accepted XML and binds the shop revision, catalog, package, exact repository identities, branch, subtree, version, policy, tag, network mode, manifest digest and staged payload digest. Controllers receive XML only.

The [tests](../tests/approvals.test.cjs) supply synthetic transport evidence. They simulate a fresh read and a final live controller check, including cancellation after approval is withdrawn. This path rejects updates, access gates and local projects. It is independent of trust for games. It is outside the shipped application until a verified transport, desktop review and activation procedure exist.
