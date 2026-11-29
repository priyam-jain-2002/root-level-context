# Standard ChatGPT and Claude Desktop

The automatic `continue` hooks run in Codex and Claude Code. Standard ChatGPT Chat and Claude Desktop Chat have different integration points. Use a deliberately saved named checkpoint when those chat surfaces need access to one task.

## Claude Desktop

The local MCP connection runs on the same computer. Have Node.js and the repository's pinned MCP dependency installed with `npm ci --ignore-scripts`. Add the following entry under `mcpServers` in Claude Desktop's Developer settings, preserving the other entries. Use a synthetic task for the first check.

```json
{
  "mcpServers": {
    "handoff-test": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/checkout/skills/root-level-context/scripts/mcp.mjs", "handoff-test"]
    }
  }
}
```

Save a harmless checkpoint for `handoff-test`, reload Claude Desktop when convenient, and ask the client to call `read_handoff`. An MCP tool result may reach Anthropic's model even with a local server. Keep sensitive notes scoped to clients approved to see them.

## Standard ChatGPT Chat

For a private MCP connection with no inbound public endpoint, OpenAI documents Secure MCP Tunnel. It requires authorized Platform runtime credentials, a workspace association, and permission to create the custom connection. Point the tunnel at the same single-task, read-only stdio server. Ask ChatGPT to call `read_handoff` on a synthetic checkpoint first. Do not expose the entire device store or archived native transcripts.

[Claude Desktop local MCP](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop) · [OpenAI Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)
