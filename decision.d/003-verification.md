# 003. Verification and input-token baseline

Measured on macOS on 2026-11-29 using Node.js 24.4.1, Codex CLI 0.150.1, Claude Code 2.1.92 and the installed Ollama 0.32.15 CLI. The runs used fictional checkpoint and session data.

## Handoff

1. This desktop Codex task created a checkpoint in a scratch store outside the Git checkout. A separate signed-in Codex CLI session, in an empty directory, called `read_handoff` and returned its random release marker exactly. The prompt supplied the task ID and never included the marker.
2. The test driver checked the output and saved a successor checkpoint with a new marker derived from the prior answer. Claude Code called the same stdio server with the successor task scope and returned the new marker exactly. It ran against the local `qwen3.5:4b` model via Ollama's Anthropic-compatible endpoint. The local Claude Code CLI had no active Anthropic login. [Ollama's compatibility API](https://docs.ollama.com/api/anthropic-compatibility)
3. The driver saved a third checkpoint derived from Claude Code's verified answer. The native Ollama CLI received one bounded prompt through stdin and returned the third marker exactly.
4. `npm test` exercised scope isolation, size and UTF-8 handling, unsafe paths and permissions, concurrent updates, and a real stdio MCP client. The bundled skill validator accepted the skill.
5. Both CLIs discovered the installed skill. In Claude Code's normal mode, invoking `/root-level-context` also called the registered MCP tool and returned the correct synthetic marker.

This run exercised two native CLI harnesses, directly invoked Ollama, and used a local desktop Codex task as the author. Provider-hosted Claude inference, Claude Desktop MCP, and standard ChatGPT Chat switching remain unverified. Claude Desktop was signed in and running existing work. Testing its proposed MCP entry requires a relaunch. OpenAI's Secure MCP Tunnel needs an eligible workspace association and Platform runtime credentials. Native access for each surface is listed in the README.

## Upstream tools

- **sessionFlow 1.6.1** installed from its published wheel in an isolated Python 3.12 environment. The built-in demo created one synthetic WorkThread with Codex and Claude entries, and its search and timeline commands returned the expected data. Upstream's live hook tests are separate from this synthetic run. [Release](https://github.com/HarryHeYu/sessionFlow/releases/tag/v1.6.1)
- **RelayHistory 0.64.0** discovered and hydrated one synthetic Claude session and returned the assistant's marker through a source- and project-scoped search. The token-budgeted pack returned a matching user prompt and a native resume pointer. Pack did not recover the assistant-only answer from that fixture, so use scoped search when decisions reside in assistant messages. [RelayHistory](https://github.com/AgentWorkforce/relayhistory)

## Ollama benchmark

The 180-byte checkpoint and 14,247-byte synthetic transcript ended with identical release facts. Each variant got the same exact-answer request. Ollama recorded `prompt_eval_count` using the same model, temperature 0, seed 42, an 8,192-token context window, and a 32-token answer cap. [Ollama chat API](https://docs.ollama.com/api/chat)

| Model | Checkpoint input tokens | Transcript input tokens | Input tokens saved | Exact answer |
| --- | ---: | ---: | ---: | --- |
| `qwen3.5:4b` | 72 | 3,754 | 3,682 (98.1%) | Both passed. |
| `qwen2.5:3b` | 85 | 3,486 | 3,401 (97.6%) | The checkpoint passed. The transcript answer contained the right marker plus extra prose. |

This is one deliberately noisy synthetic case and measures model input tokens for the receiving request. Writing or summarizing the checkpoint can also cost tokens. Provider, MCP and skill overhead depend on the client configuration. Measure those costs separately before making claims about total usage.
