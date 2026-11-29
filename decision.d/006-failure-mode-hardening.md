# 006. Fail loudly and share less on an interrupted handoff

Accepted for review, 2026-11-29. This tightens 005 after a failure-mode review of the hook.

A handoff that silently degrades is worse than one that fails, because the receiver acts on a confident but wrong picture. Four cases were reproduced against the hook in disposable checkouts.

- **Unreadable working tree.** A `git status` timeout produced `"changes": []`, the same as a clean checkout, while a modified file was present. The handoff now reports `git status unavailable` in its place, and a `HEAD` timeout reports `unknown` rather than aborting.
- **Silent continuation.** With no recorded task, a source folder that no longer exists, or an error inside the handoff, the receiver got a bare `continue` and no context. A failed transcript read now falls back to the recorded request. A fresh chat, or one whose handoff failed, is told that no handoff loaded and must not assume earlier work. A chat already bound to a task still receives nothing on `continue`, since there the word may mean "keep going".
- **Credentials in conversation text.** Prompts and assistant messages were transferred unfiltered, so an `sk-` key and a password embedded in a URL reached the other provider verbatim. Credential values are now masked as `[redacted]` in transferred conversation text. The surrounding request stays, so "fix the password reset flow" survives. Line filtering for status, failure and title text also recognises AWS access keys, Slack tokens and URL credentials. Masking is pattern-based and cannot recognise every secret.
- **Unsafe retry.** An unfinished `git push --force` was reported only as `exec_command`. Real provider limit messages (`rate_limit_error`, "You exceeded your current quota", "Rate limit reached", `status: 429`) were not recognised, so a rate-limited call looked complete. Unfinished shell calls now name each program, plus the subcommand for tools that have one (for example `git push`, `cd; npm publish`). Other arguments stay excluded. The quota pattern covers those messages.

A second pass covered the cases where the receiver could act on a stale or partial picture without knowing it.

- **Stale task.** A 30-day-old task was loaded on a bare `continue` with no age. The handoff now states when the source last recorded activity, and asks the receiver to confirm the task if that doesn't match the user's recent work.
- **Checkpoint ID collision.** `continue task facade-cafe` matched the automatic task syntax and was blocked, so a saved checkpoint with a hex-like ID couldn't be resumed that way. A title or ID that matches no automatic task now reaches the model with a note that it may name a saved checkpoint. Ambiguous selections and attempts to switch a bound chat to another task are still blocked.
- **Partial change list.** The list kept 8 entries, dropped credential-like paths, and was trimmed to 720 bytes, all without saying so. It now reports `omitted` with the number of paths left out.
- **Unexplained gap.** When the transcript was missing, larger than 20 MiB, unreadable, or shared across branches, the receiver only learned that tool state was unknown. It is now told that recent turns are missing, and why.
- **Concurrent source.** Nothing warned that the source might still be working. A transcript written within two minutes now produces a warning that the source may still be running, and the receiver is told not to edit the same files until it has stopped. A source that has just failed on quota looks the same, which is why the wording says "may".
- **Cold Git start.** On macOS, the `/usr/bin/git` shim can take over two seconds on a cold start. The first call ran out of time before any notice could apply, and the hook returned nothing. That call now gets five seconds, which still fits the installer's eight-second hook timeout. A continuation whose Git call stalls is told so.

## Verification

- Each case has a deterministic test in `test/continuity.test.mjs` that fails before its change and passes after it. The full suite passed repeatedly with the pinned adapters required (`ROOT_LEVEL_CONTEXT_TEST_REQUIRE_VOYAGER=1`, Python 3.12).
- Live clients were not exercised. Whether Codex shows `additionalContext` notices exactly as Claude Code does has not been checked.
