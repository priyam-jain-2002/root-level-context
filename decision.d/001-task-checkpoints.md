# 001. Save explicit task checkpoints

Accepted for the first implementation, 2026-11-29.

A conversation can contain unrelated projects, credentials, attachments, and untrusted material from tools. Automatically sharing that history with whichever model a user opens next carries avoidable exposure and can select the wrong task. A search index also does not tell us which work the user intended to resume.

The handoff store keeps one current Markdown checkpoint per explicit task ID. A successful update replaces the prior file atomically. The 4,096-byte cap bounds payload size across clients. The MCP tool uses the upstream TypeScript SDK and local stdio. Its process configuration fixes the task ID, and the tool has no write or discovery capability. The CLI works without the MCP dependency. [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)

The store is outside worktrees, directory permissions are owner-only, and checkpoint reads reject symlinks, hard links and non-regular files. These controls assume a trusted OS user and parent directory. They do not protect against processes with access to the same OS account, provider retention, or backups. The file is plaintext under normal host protections. Data paths, desktop access, and cloud disclosure are separate permissions.

Saving is an explicit step and there is no revision history. Concurrent saves resolve to the last successful rename, so a user doing parallel work should use distinct task IDs. A crash before the rename can leave a private temporary file. If the scope is ambiguous, ask for it. If a checkpoint is stale, verify its references or save a fresh one. Cross-device setup installs the same skill and scripts. Automatic synchronization is deferred until ownership, encryption, and conflicts are specified.
