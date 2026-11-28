# Set up automatic continuation

Install this skill in Codex and Claude Code. Choose a single checkout by default. When the user authorizes context records across all their local Git checkouts, set up the device once. The receiving client only loads context when its user says “continue” or “continue with this.”

Use Node.js 22+, Python 3.10+, Git, and installed copies of the native clients. Keep the skill installation at a stable path. The installer creates a private Python environment and installs the checksum-pinned transcript adapters when needed.

```sh
node /absolute/installed/skill/scripts/install-continuity.mjs --all-checkouts
```

For one checkout, replace `--all-checkouts` with that checkout's absolute path. Device-wide setup adds a user-level hook to each client and derives the workspace from the native event. Each Git checkout or worktree has its own state. Open both clients in the same path. Device-wide setup uses the inference provider already configured for each client. Hosted environments have separate filesystems.

For a single checkout, add `--ollama MODEL` if the user wants that checkout's Claude Code sessions to use Ollama. Verify the locally installed tag with `ollama list`. The installer refuses to replace a conflicting project-local setting.

Start both clients in the checkout. In Codex, review the one new `UserPromptSubmit` hook under `/hooks` and trust it through Codex's normal approval UI. Claude Code must load the project's local settings. Run a fresh native session after changes.

To verify, tell the source client “When I say continue, reply with the marker violet-716.” Submit that prompt, open the other client in the same checkout, and type only `continue`. It should use the marker. The source hook runs before inference, so the switch remains possible if the source request fails with a quota error. A normal first prompt in the receiving client starts its own work.

The hook keeps task records by checkout, branch, and session. Bare `continue` follows a task already attached to the current chat or a unique task on the other client. If several recent tasks qualify, the hook pauses and lists their titles and IDs. In a fresh chat, use `continue task <id>`. Use `list handoff tasks` to see recent and older task IDs. Independent changes in the same working tree still share files, so use separate worktrees where file edits can overlap.

The handoff includes the original goal, recent turns, changed paths, and selected test failures within 4,096 UTF-8 bytes. The first transfer saves that bounded evidence locally for later recovery. Git and the current working tree remain the source of truth.

Source sessions become eligible after a prompt reaches their installed hook. Existing sessions that predate setup become eligible on their next prompt. Data is local and owner-only. The receiving model can see the excerpt on continuation, including when the model runs in the cloud.

To remove the integration, remove only the `continue-on-switch.py` handler and reload the clients. For a single checkout, the files are `.codex/hooks.json` and `.claude/settings.local.json`. For device-wide setup, the defaults are `~/.codex/hooks.json` and `~/.claude/settings.json`. If the installer created a comment-only project `.codex/config.toml`, you can remove it too. If you selected `--ollama`, also remove the introduced model and the three environment entries from the Claude local settings.
