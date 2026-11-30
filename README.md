# Root-level context for Codex and Claude Code handoffs

Continue the latest work between Codex and Claude Code by opening the other client in the same checkout and saying **continue**. Native hooks record the submitted request before model inference, so context can survive a quota failure. Named checkpoints remain available for other clients.

[Skill guide](https://priyamjain.me/skills/root-level-context/) · [skills.sh listing](https://www.skills.sh/priyam-jain-2002/root-level-context/root-level-context)

## Install with skills.sh

```sh
npx skills add priyam-jain-2002/root-level-context --skill root-level-context -g -a codex claude-code
```

Once installed, ask the skill to **set up automatic continuation across my local Git checkouts**. The included installer provisions its pinned local runtime and registers both hooks. Codex reviews the user hook once. The same installer supports a single checkout and an optional local Ollama model for Claude Code. [Setup and verification](skills/root-level-context/references/automatic.md)

```sh
node "$HOME/.agents/skills/root-level-context/scripts/install-continuity.mjs" --all-checkouts
```

To switch, open the other client in the same checkout and say `continue`. It sees the task objective, latest request, recent conversation, current changed paths, and selected test evidence. If several tasks fit, type `continue task <title>`. Use the displayed ID if titles overlap. Type `handoff status` to check the current checkout and whether the hook can see tasks from the other client. Open a separate worktree when parallel tasks need independent working files.

The hook can continue an unambiguous task after 48 hours. Completed turns and previous transfers leave bounded local checkpoints so earlier decisions and test evidence can survive transcript loss and repeated switches. Re-run the installer once after upgrading an existing installation to register the completed-turn hook. See the [handoff state decision](decision.d/005-task-state-and-verification.md).

## Develop on macOS or Linux

Use Node.js 22 or newer. Clone into a directory you intend to keep. For an initial review checkout, use the branch attached to the pull request.

```sh
git clone https://github.com/priyam-jain-2002/root-level-context.git
cd root-level-context
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run install-skills -- codex claude
```

The last command links the skill into your personal Codex and Claude Code skills directories. It recognizes its own existing link and refuses to replace a different skill. Select just `codex` or `claude` to install for one client. Open a fresh session after installing. The shell commands below also work without installing either skill.

## Use a named checkpoint with other clients

1. In the source client, ask it to save a handoff for a task ID you choose, such as `release-check`. In Codex invoke `$root-level-context`. In Claude Code invoke `/root-level-context`. In a chat with no approved local write access, ask for a short Markdown checkpoint and save the reviewed text with the CLI.
2. In the receiving client, ask it to “Continue release-check.” With the skill installed, the task ID is enough. In a project where the task ID is already established, “Continue with this” is sufficient. Separate tasks use separate IDs.
3. At the next handoff, save an updated checkpoint under the same ID. The latest successful save wins. The checkpoint is a snapshot, so check files and source identifiers before relying on outdated state.

```sh
handoff="$PWD/skills/root-level-context/scripts/handoff.mjs"
node "$handoff" save release-check /path/to/reviewed-checkpoint.md
node "$handoff" read release-check
```

The data directory defaults to `${XDG_DATA_HOME:-$HOME/.local/share}/root-level-context`. Set `ROOT_LEVEL_CONTEXT_DIR` to an absolute path if clients need to share a different directory. Set the same path for every participant. Keep it outside any Git working tree and restrict it to the owner. Each task has one UTF-8 Markdown file of at most 4,096 bytes. A missing task returns exit status 3. Back up or transfer selected files privately when moving to another device. Each device still needs the skill or the CLI.

## Client support

| Client | Handoff route | Evidence |
| --- | --- | --- |
| Codex CLI | Installed skill or a local stdio MCP server | Signed-in CLI called the MCP tool and returned the correct synthetic marker. |
| ChatGPT desktop with local project access | Select an approved local project and read or save the named checkpoint via the CLI. In Codex mode, the app also documents local stdio MCP. | This desktop Codex task wrote the source checkpoint. Work mode and a separate desktop Codex MCP session have not been tested. [Local projects](https://learn.chatgpt.com/docs/projects) · [Codex MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) |
| ChatGPT Chat, including web | Share the reviewed checkpoint as a file or text. OpenAI also documents a Secure MCP Tunnel for eligible workspaces with Platform tunnel credentials. | Manual route documented. No tunnel or standard ChatGPT Chat handoff was tested. [Connect a plugin](https://developers.openai.com/plugins/deploy/connect-chatgpt) · [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) |
| Claude Code | Installed skill or project-local stdio MCP | Native CLI called the MCP tool using a local Ollama model. Anthropic account inference requires a signed-in Claude Code session. [Skills](https://code.claude.com/docs/en/skills) · [MCP](https://code.claude.com/docs/en/mcp) |
| Claude Desktop | Local stdio MCP via the Desktop configuration below | Documented route. The app's chat and account state were not tested. [Local desktop MCP](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop) |
| Claude web | Share one reviewed checkpoint as a file or text | Local Desktop MCP uses a different connection mechanism. [Anthropic web and local connector guidance](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) |
| Ollama | Pipe a prompt containing one checkpoint to an installed local model | The native Ollama CLI recovered the exact marker after the Claude Code step. |

### Optional MCP setup

The skill can use the CLI directly. For a GUI or an MCP-only flow, register one task-scoped stdio process. The server only reads its configured task. It has no search, write, or directory-listing tool. Choose a unique server name for each task you expose. Restrict its use to clients allowed to see that checkpoint. Cloud inference may receive tool results and keep them in provider conversation history.

```sh
node_bin="$(command -v node)"
server="$PWD/skills/root-level-context/scripts/mcp.mjs"

# Codex personal configuration. Use the skill alone if you prefer per-task access.
codex mcp add handoff-release-check -- "$node_bin" "$server" release-check

# Run from the project where Claude Code should see the tool.
claude mcp add --scope local --transport stdio handoff-release-check -- "$node_bin" "$server" release-check
```

For a custom store, pass `--env ROOT_LEVEL_CONTEXT_DIR=/absolute/path` to Codex or `-e ROOT_LEVEL_CONTEXT_DIR=/absolute/path` to Claude Code before `--`. For Claude Desktop, merge this entry into `mcpServers` in `claude_desktop_config.json` through Settings → Developer → Edit Config. Use the absolute executable and script paths, keep any other entries, and restart the client.

```json
{
  "mcpServers": {
    "handoff-release-check": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/checkout/skills/root-level-context/scripts/mcp.mjs", "release-check"]
    }
  }
}
```

Add an `env` object to the server entry when using a custom store. Verify that the client lists `read_handoff`, then ask it to read a synthetic checkpoint. Removing the server or the installed skill link leaves the store available to the CLI.

### Ollama

Run from the checkout. Replace the model tag with a locally installed model from `ollama list`.

```sh
checkpoint_prompt=$(node "$PWD/skills/root-level-context/scripts/handoff.mjs" \
  prompt release-check 'Continue the next action in this checkpoint.') &&
  printf '%s\n' "$checkpoint_prompt" |
  OLLAMA_HOST=127.0.0.1:11434 OLLAMA_NOHISTORY=1 ollama run qwen3.5:4b
```

## History recovery and design decisions

The automatic hook reuses sessionFlow's native transcript readers. For missing evidence in older sessions, use a local history tool to recover the relevant excerpt and review it before saving a named checkpoint. RelayHistory offers scoped search and token-budgeted export. See the [automatic continuity decision](decision.d/004-automatic-continuity.md), [upstream tools](decision.d/002-open-source-and-native-surfaces.md), and [named checkpoints](decision.d/001-task-checkpoints.md).

## Benchmark

`npm run benchmark:ollama -- qwen3.5:4b` compares one short synthetic checkpoint with a full synthetic transcript ending in that checkpoint. It calls the local Ollama chat API and reports input-token counts and exact-answer accuracy for both variants. The comparison excludes the cost of producing the checkpoint and the overhead of any cloud client. See [verification results](decision.d/003-verification.md).
