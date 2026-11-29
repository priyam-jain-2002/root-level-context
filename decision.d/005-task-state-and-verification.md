# 005. Keep checkout tasks distinct and transfer evidence

Accepted for review, 2026-11-29.

The latest session per client is an unreliable selector for parallel work. Keep a record per native session, partitioned by canonical checkout and branch. Fresh receiving sessions choose a unique eligible task. If several recent tasks qualify, the native hook blocks the ambiguous continuation and shows short IDs with titles. An existing receiving session stays bound to its task. Use a separate worktree when the work itself needs separate files.

Records from earlier versions that lack branch metadata are excluded from automatic selection. A new prompt in the original client establishes the branch. If one native session has activity on two branches, use the branch-specific goal, latest request, and any existing snapshot without re-reading the shared transcript.

Use 48 hours only to prefer recent candidates when there are several. An unambiguous old task remains available. Explicit `continue task <id>` selects a task in the current checkout. Snapshot the bounded evidence at transfer time so the task can outlive the native transcript. If the transcript is removed before the first transfer, the recorded objective and latest request remain available. Historical named checkpoints have their existing manual lifecycle.

The receiving hook samples the current Git HEAD and changed paths, reads eligible native turns with sessionFlow, and correlates supported test commands with recorded results. It carries selected failure excerpts, and excludes arbitrary command output, provider notifications, and common credential lines. The 4,096-byte cap stays in place. Selected excerpts can still contain sensitive content, so use the same device and provider judgment as for other local tools. The Git working tree and the actual test results are authoritative.

A quota failure can occur before inference, after a tool request has been issued, or inside a tool that calls a rate-limited service. A tool may finish independently, run in the background, or leave partial effects. The handoff flags recorded requests without a terminal result, background acknowledgements, and tool results containing an explicit quota error. It carries their tool name and a recognized test command when available. The receiver should reconcile the real process, files, or service before retrying. A request missing from the native log has no tool state to recover.

The setup script travels with the installed skill and provisions a private environment for the checksum-pinned adapter wheel. New device-wide setup is user-authorized once. Single-checkout setup remains available.

## Verification protocol

- CI runs on macOS and Linux using the pinned adapters and npm lockfile. The deterministic suite exercises blocked ambiguity, a real failing Node test encoded as a transcript fixture, branch/checkouts, aged state, preserved snapshots after transcript removal, and secret-pattern exclusion. CI requires the adapter-backed tests to run.
- For a live-task check, create a temporary Git repo with a utility that deduplicates flags and a test requiring case-insensitive deduplication while preserving first spelling. Have Claude Code apply a lowercase-first experiment and run `node --test flags.test.mjs`. Leave the failing implementation and unchanged tests in the checkout. Open Codex in that same checkout and supply only `continue`. Inspect the hook trace, resulting Git changes and final tests. Run only synthetic fixtures with cloud inference.
- Observed on macOS with Claude Code 2.1.92 backed by local Ollama `llama3.1:8b` and signed-in Codex CLI 0.150.1. Claude Code used Bash to apply the lowercase-first change and reported a red test through its tool. Codex inspected the dirty module, reproduced the failing test once, separated the case-insensitive key from the preserved value, and ran targeted and whole-suite checks. Both tests passed with the test file unchanged. A smaller model did not reliably execute the source tools, so this result applies to the clients and models tested.
- Standard ChatGPT Chat and Claude Desktop Chat use the explicitly scoped checkpoint/MCP route in [chat client setup](../skills/root-level-context/references/chat-clients.md). Hosted automatic cross-provider handoff has separate authentication, transport and transcript access requirements.
