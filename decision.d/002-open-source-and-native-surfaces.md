# 002. Reuse open-source session tooling for history and native clients for inference

Accepted for the first implementation, 2026-11-29.

| Project | Fit | Decision |
| --- | --- | --- |
| [sessionFlow (Voyager)](https://github.com/HarryHeYu/sessionFlow) | MIT, local SQLite index, named WorkThreads, checkpoint and handoff support, startup hooks for Codex and Claude Code. Version 1.6.1 installed and passed its local demo. | Best candidate for adding automatic coding-harness continuity. Pilot on an approved project before enabling hooks. The hook can put derived history in a provider prompt, so the default handoff keeps explicit saves. |
| [RelayHistory](https://github.com/AgentWorkforce/relayhistory) | MIT, local multi-harness history, `ai-hist pack` with source and project filters and a token budget, and a history MCP server. Version 0.64.0 retrieved assistant evidence from a synthetic Claude session. | Use as an optional local source for missing history. Its broader MCP interface and source plugins stay out of the handoff server. |
| [CASS](https://github.com/Dicklesworthstone/coding_agent_session_search) | Local search and structured retrieval across many coding harnesses. | A good fit for search-first workflows. Evaluate it if provider coverage becomes the limiting factor. |
| [Agent Sessions](https://github.com/jazzyalex/agent-sessions) | Native macOS session browser with search and native resume. | A good fit for interactive history browsing. Each native resume still returns to the originating harness. |

### Recover a checkpoint from RelayHistory

If you already have a populated local RelayHistory index, select the source and checkout explicitly. On a fresh database, RelayHistory can bootstrap local history automatically, so first decide which data you want indexed. Keep the index outside Git.

```sh
ai-hist pack 'release verification' --local --source claude \
  --project /absolute/checkout --limit 3 --tokens 800
ai-hist search 'release marker' --local --source claude \
  --project /absolute/checkout --role assistant --limit 3
```

Review the output locally. Extract the decision, evidence and next action into a short Markdown note. Save only that reviewed note with the handoff CLI. The upstream pack budget is approximate, and the handoff store enforces its own byte cap. [RelayHistory usage](https://github.com/AgentWorkforce/relayhistory/blob/main/docs/getting-started.md)

### Evaluate sessionFlow without opening your history

Install the [v1.6.1 release](https://github.com/HarryHeYu/sessionFlow/releases/tag/v1.6.1) in an isolated Python 3.10+ environment using the upstream instructions. Run `voyager --db /absolute/scratch/voyager-demo.db demo` and follow the printed search and timeline commands. The built-in demo does not prove native resume. Use the [upstream verification matrix](https://github.com/HarryHeYu/sessionFlow#observability-commands) to evaluate the target providers before adopting startup hooks. The default setup in this repository does not install hooks or index provider histories.

### Native boundaries

Codex and Claude Code can launch stdio MCP directly. Claude Desktop has a local MCP path. ChatGPT's local desktop Work and Codex experiences can use approved local files. Standard ChatGPT Chat has a documented private server route through OpenAI's Secure MCP Tunnel, which requires workspace association, Platform permissions and a runtime key. Plain local stdio is not automatically available to hosted chat. Ollama can receive a bounded prompt through its native CLI. [OpenAI MCP](https://learn.chatgpt.com/docs/extend/mcp?surface=cli) · [OpenAI tunnel requirements](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) · [Claude Desktop](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop) · [Ollama](https://docs.ollama.com/api/chat)

The initial implementation leaves native chat history, tools, and model selection with each client. It shares the subset of state the user decides to checkpoint. A future automatic integration should first demonstrate task disambiguation, bounded context, and a reversible setup on an isolated project.
