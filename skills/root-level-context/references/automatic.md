# Set up automatic continuation

Install this skill in Codex and Claude Code. Run the setup once per Git checkout where the user wants to share local session context. The receiving client only loads context when its user says “continue” or “continue with this.”

Use Node.js 22+, Python 3.10+, Git, and installed copies of the native clients. Keep the skill installation and Python environment at stable paths.

```sh
continuity_venv="${XDG_DATA_HOME:-$HOME/.local/share}/root-level-context/voyager-venv"
python3 -m venv "$continuity_venv"
"$continuity_venv/bin/python" -m pip install --no-deps \
  'https://github.com/HarryHeYu/sessionFlow/releases/download/v1.6.1/voyager-1.6.1-py3-none-any.whl#sha256=31b644e2a5d18823e17f4114983e8f534e6aef4bd2c6259e52d1355f20b8b4f4'
node /absolute/installed/skill/scripts/install-continuity.mjs \
  /absolute/git/checkout "$continuity_venv/bin/python"
```

If the user explicitly wants Claude Code to use Ollama in this checkout, add `--ollama MODEL` to the installer command. Verify with `ollama list` that the tag names an installed local model. The setup applies this setting only to the selected checkout and refuses to replace a conflicting project-local setting.

Start both clients in the checkout. In Codex, review the one new `UserPromptSubmit` hook under `/hooks` and trust it through Codex's normal approval UI. Claude Code must load the project's local settings. Run a fresh native session after changes.

To verify, tell the source client “When I say continue, reply with the marker violet-716.” Submit that prompt, open the other client in the same checkout, and type only `continue`. It should use the marker. The source hook runs before inference, so the switch remains possible if the source request fails with a quota error. A normal first prompt in the receiving client starts its own work.

The hook records recent activity for the same checkout and uses at most 4,096 UTF-8 bytes from the other provider. The latest active session for each client represents that checkout. Use separate worktrees for unrelated concurrent tasks. Once a client sends a newer turn, typing “continue” again keeps working in that native chat until the other client has newer activity.

Source sessions become eligible after a prompt reaches their installed hook. Existing sessions that predate setup become eligible on their next prompt. Data is local and owner-only. The receiving model can see the excerpt on continuation, including when the model runs in the cloud.

To remove the integration, remove only the `continue-on-switch.py` handler from `.codex/hooks.json` and `.claude/settings.local.json` and reload the clients. If the installer created a comment-only `.codex/config.toml`, you can remove it too. If you selected `--ollama`, also remove the introduced model and the three environment entries from the Claude local settings.
