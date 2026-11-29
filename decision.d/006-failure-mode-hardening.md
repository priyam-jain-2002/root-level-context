# 006. Fail loudly and share less on an interrupted handoff

Accepted for review, 2026-11-29. This tightens 005 after a failure-mode review of the hook.

A handoff that silently degrades is worse than one that fails, because the receiver acts on a confident but wrong picture. Four cases were reproduced against the hook in disposable checkouts.

- **Unreadable working tree.** A `git status` timeout produced `"changes": []`, the same as a clean checkout, while a modified file was present. The handoff now reports `git status unavailable` in its place, and a `HEAD` timeout reports `unknown` rather than aborting.
- **Silent continuation.** With no recorded task, a source folder that no longer exists, or an error inside the handoff, the receiver got a bare `continue` and no context. A failed transcript read now falls back to the recorded request. A fresh chat, or one whose handoff failed, is told that no handoff loaded and must not assume earlier work. A chat already bound to a task still receives nothing on `continue`, since there the word may mean "keep going".
- **Credentials in conversation text.** Prompts and assistant messages were transferred unfiltered, so an `sk-` key and a password embedded in a URL reached the other provider verbatim. Credential values are now masked as `[redacted]` in transferred conversation text. The surrounding request stays, so "fix the password reset flow" survives. Line filtering for status, failure and title text also recognises AWS access keys, Slack tokens and URL credentials. Masking is pattern-based and cannot recognise every secret.
- **Unsafe retry.** An unfinished `git push --force` was reported only as `exec_command`. Real provider limit messages (`rate_limit_error`, "You exceeded your current quota", "Rate limit reached", `status: 429`) were not recognised, so a rate-limited call looked complete. Unfinished shell calls now name each program, plus the subcommand for tools that have one (for example `git push`, `cd; npm publish`). Other arguments stay excluded. The quota pattern covers those messages.

## Verification

- Each case has a deterministic test in `test/continuity.test.mjs` that fails before its change and passes after it. The full suite passed repeatedly with the pinned adapters required (`ROOT_LEVEL_CONTEXT_TEST_REQUIRE_VOYAGER=1`, Python 3.12).
- Live clients were not exercised. Whether Codex shows `additionalContext` notices exactly as Claude Code does has not been checked.
