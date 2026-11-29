# 005. Keep checkout tasks distinct and transfer evidence

Accepted for review, 2026-11-29.

The latest session per client is an unreliable selector for parallel work. Keep a record per native session, partitioned by canonical checkout and branch. Fresh receiving sessions choose a unique eligible task. If several recent tasks qualify, the native hook blocks the ambiguous continuation and shows short IDs with titles. An existing receiving session stays bound to its task. Use a separate worktree when the work itself needs separate files.

Records from earlier versions that lack branch metadata are excluded from automatic selection. A new prompt in the original client establishes the branch. If one native session has activity on two branches, use the branch-specific goal, latest request, and any existing snapshot without re-reading the shared transcript.

Use 48 hours only to prefer recent candidates when there are several. An unambiguous old task remains available. Explicit `continue task <id>` selects a task in the current checkout. Historical named checkpoints have their existing manual lifecycle.

### Checkpoint completed turns and combine task evidence

Each confirmed session now saves a structured checkpoint after a completed turn and at handoff. Source hooks also record the objective and latest request before inference. A receiving chat keeps its own checkpoint, and the handoff gathers earlier evidence only from sessions bound to the selected task and checkout branch. It reserves space for earlier decisions and the current request within the 4,096-byte response. Common credential lines and raw tool arguments are excluded. Git state is sampled from the current checkout when continuing.

The pinned sessionFlow adapters give the implementation native event parsing and provenance. sessionFlow WorkThreads combine sessions through an indexed database and explicit checkpoint writes. Retaining small records in the existing scoped store avoids requiring a full history index or an additional task workflow on each device.

Tool requests are correlated within their source session. A missing result remains unconfirmed across switches. While source transcripts remain available, the handoff refreshes the recent unfinished requests and removes only those with a recorded terminal result. If a provider gets interrupted before the corresponding transcript event is written, the receiver must rely on the available evidence and reconcile the actual process, file, or service.

Regression tests cover a three-switch round trip with the first two transcripts deleted, deletion before the first switch after a completed turn, and a terminal result arriving after the first switch. They assert preservation of the original decision, the latest failing check, scope isolation, and correlation of late results with the correct tool request.

The receiving hook samples the current Git HEAD and changed paths, reads eligible native turns with sessionFlow, and correlates supported test commands with recorded results. It carries selected failure excerpts, and excludes arbitrary command output, provider notifications, and common credential lines. The 4,096-byte cap stays in place. Selected excerpts can still contain sensitive content, so use the same device and provider judgment as for other local tools. The Git working tree and the actual test results are authoritative.

A quota failure can occur before inference, after a tool request has been issued, or inside a tool that calls a rate-limited service. A tool may finish independently, run in the background, or leave partial effects. The handoff flags recorded requests without a terminal result, background acknowledgements, and tool results containing an explicit quota error. It carries their tool name and a recognized test command when available. The receiver should reconcile the real process, files, or service before retrying. A request missing from the native log has no tool state to recover.

The setup script travels with the installed skill and provisions a private environment for the checksum-pinned adapter wheel. New device-wide setup is user-authorized once. Single-checkout setup remains available.

## Verification protocol

- CI runs on macOS and Linux using the pinned adapters and npm lockfile. The deterministic suite exercises blocked ambiguity, a real failing Node test encoded as a transcript fixture, branch/checkouts, aged state, preserved snapshots after transcript removal, and secret-pattern exclusion. CI requires the adapter-backed tests to run.
- For a live-task check, create a temporary Git repo with a utility that deduplicates flags and a test requiring case-insensitive deduplication while preserving first spelling. Have Claude Code apply a lowercase-first experiment and run `node --test flags.test.mjs`. Leave the failing implementation and unchanged tests in the checkout. Open Codex in that same checkout and supply only `continue`. Inspect the hook trace, resulting Git changes and final tests. Run only synthetic fixtures with cloud inference.
- Observed on macOS with Claude Code 2.1.92 backed by local Ollama `llama3.1:8b` and signed-in Codex CLI 0.150.1. Claude Code used Bash to apply the lowercase-first change and reported a red test through its tool. Codex inspected the dirty module, reproduced the failing test once, separated the case-insensitive key from the preserved value, and ran targeted and whole-suite checks. Both tests passed with the test file unchanged. A smaller model did not reliably execute the source tools, so this result applies to the clients and models tested.
- Standard ChatGPT Chat and Claude Desktop Chat use the explicitly scoped checkpoint/MCP route in [chat client setup](../skills/root-level-context/references/chat-clients.md). Hosted automatic cross-provider handoff has separate authentication, transport and transcript access requirements.
