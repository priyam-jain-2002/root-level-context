# 007. Describe the skill by its coding handoff task

Accepted, 2026-11-30.

The public skills.sh listing and `npx skills@1.9.1 find root-level-context` both exposed the existing `root-level-context` identifier. The skill was absent from the CLI results for `agent handoff`, `coding agent memory`, and `session continuity`. The last query included results with one or two reported installs, so this sample cannot explain the absence by installation volume alone.

Keep the existing identifier and install commands. Lead with the supported task in the README and skill description. The automatic flow hands off work in the same Git checkout between Codex and Claude Code. Named local checkpoints remain the explicit handoff path. Link the portfolio guide and directory so users can confirm setup before installing.

Changing the identifier could break documented commands and existing links. A compatibility alias would introduce an extra installation target without evidence that it would solve discovery. Check the same queries after publication and treat catalog retrieval, package installation, and client selection as independent observations.
