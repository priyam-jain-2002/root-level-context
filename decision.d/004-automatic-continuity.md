# 004. Recover work when the active provider stops responding

Accepted 2026-11-29. This extends the initial named-checkpoint design for local Codex and Claude Code.

A handoff requiring a final save from the source model can fail at precisely the moment it is needed. We use the native `UserPromptSubmit` hook to record activity before a provider request. The target hook supplies context for an explicit “continue” in the same Git checkout. Neither hook calls a model, requests credentials, nor waits for a successful answer from the source.

We evaluated sessionFlow's stock startup integration. It needs a WorkThread and can index other workspaces during a compile. These hooks reuse the open-source sessionFlow 1.6.1 transcript adapters on individual files recorded by the two clients. They keep two private records per checkout. Each holds the native session ID, transcript location, timestamp, and at most 1,100 UTF-8 bytes of the pending or inherited user request. The hooks do not copy whole transcripts into a new index. The supported install uses the [Agent Skills specification](https://agentskills.io/specification) and the [skills.sh CLI](https://skills.sh/docs/cli).

The receiver gets up to 4,096 UTF-8 bytes of user and assistant text from the other provider's most recent activity in the same checkout, within 48 hours. The transcript budget is 20 MiB per read. Beyond that size, the hook can still transfer the last recorded user request. Tool results, hidden reasoning, and native session state are outside the excerpt. A provider may receive and retain the selected excerpt when using cloud inference. Project-local opt-in keeps unrelated checkouts outside the lookup. Use distinct worktrees for parallel tasks.

The user may also opt into a single device-wide setup. The user-level hook resolves the canonical Git checkout for each native event and uses that checkout's existing state namespace. This gives every local checkout, including linked worktrees, its own history without adding config files to each repository. Concurrent project and user hooks serialize the state update so they emit a single continuation excerpt. Hosted tasks use separate filesystems and do not share this state.

## Verification

- The automated tests cover a missing transcript, checkout isolation, deduplication, both directions, and a real sessionFlow adapter extracting an assistant response without carrying tool output.
- In an isolated Git checkout, a local fixture returned HTTP 429 to Codex before it completed the first user turn. The source prompt had already passed the native hook. Claude Code, configured for local Ollama in that checkout, received only the interactive equivalent of `continue` and replied with the exact fictional marker. No task ID, transcript paste, source checkpoint, or source model response was needed.
- In the reverse direction, Claude Code submitted a new fictional task using local Ollama. Signed-in Codex recovered the exact marker on a bare `continue`. A separate Ollama-backed Codex run transferred context but the model did not use it reliably.
- The skills.sh CLI installed the skill for both clients in a disposable checkout and included the native hook installer and its setup reference.
- Codex's local project layer and hook approval are required. The smoke test used Codex's one-run hook-trust bypass only in the isolated fixture to exercise the reviewed handler. The installed workflow uses Codex's normal `/hooks` review.
- The same installed user-level hooks were verified in two fresh Git checkouts with no project hook files. Codex received an HTTP 429 in each checkout. Claude Code on local Ollama recovered the corresponding marker with `continue`, and each result excluded the other checkout's marker.
