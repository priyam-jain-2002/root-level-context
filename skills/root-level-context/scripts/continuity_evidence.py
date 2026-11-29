"""Select repository and test evidence for one explicitly selected handoff."""

from __future__ import annotations

import json
import re
import shlex
import subprocess
from pathlib import Path
from typing import Any, Literal, TypedDict

FAILURE = re.compile(
    r"\b(?:fail(?:ed|ure)?|error|assertion|expected|actual|received)\b|^(?:not ok\b|✖\s)",
    re.I,
)
PRIVATE = re.compile(
    r"password|authorization|bearer|(?:api.?key|access.?token|secret)\s*[:=]|"
    r"\b(?:sk-|gh[pousr]_|AKIA[0-9A-Z]{16}|xox[abposr]-)|://[^/\s:@]+:[^/\s@]+@",
    re.I,
)
SECRET_VALUE = re.compile(
    r"\b(?:sk-[\w-]{8,}|gh[pousr]_\w{8,}|AKIA[0-9A-Z]{16}|xox[abposr]-[\w-]{8,}|AIza[\w-]{30,})"
    r"|(?<=://)[^/\s:@]+:[^/\s@]+(?=@)"
)
SECRET_ASSIGNMENT = re.compile(
    r"(?P<prefix>\b(?:password|passwd|api[_ -]?key|access[_ -]?token|secret|token|authorization)\b"
    r"""["']?\s*[:=]\s*)(?P<value>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|"""
    r"""(?:(?:bearer|basic)\s+)?[^\s"',;}]+)""",
    re.I,
)
AUTH_VALUE = re.compile(r"\b(?:Bearer|Basic)\s+[a-z0-9._~+/-]{8,}={0,2}", re.I)
TEST_ARGUMENT = re.compile(r"[\w./:=+@-]{1,120}")
TOOL_LABEL = re.compile(r"[\w.-]{1,100}")
SUBCOMMAND = re.compile(r"[a-z][a-z0-9-]{0,30}")
# Only these programs take a subcommand; any other second word may be a private argument.
SUBCOMMAND_TOOLS = frozenset({
    "git", "gh", "npm", "pnpm", "yarn", "npx", "docker", "kubectl", "helm", "terraform",
    "cargo", "go", "pip", "uv", "brew", "aws", "gcloud", "az", "vercel", "fly", "heroku",
})
BACKGROUND = re.compile(
    r"\b(?:running in background|process running with session id|background task (?:started|running))\b",
    re.I,
)
QUOTA_ERROR = re.compile(
    r"\b(?:HTTP\s+(?:status\s+)?429|429\s+too many requests|insufficient_quota|"
    r"quota\s+(?:exhausted|exceeded)|exceeded\s+your\s+(?:current\s+)?quota|"
    r"rate[-_ ]limit(?:ed|[-_\s]+(?:exceeded|reached|error))|(?:status|error|code)\W{0,3}429)\b",
    re.I,
)
DURABLE_REQUEST = re.compile(
    r"\b(?:always|never|must|preserve|keep|avoid|require(?:ment)?|decision|blocked|"
    r"next (?:step|action)|do not|don't|only)\b", re.I,
)


class RepositoryState(TypedDict, total=False):
    head: str
    changes: list[str]
    omitted: int


class TestOutcome(TypedDict, total=False):
    test: str
    exit: int | None
    failure: list[str]


class OpenToolCall(TypedDict, total=False):
    tool: str
    test: str
    command: str
    status: Literal["unconfirmed", "quota error"]


class Message(TypedDict):
    role: Literal["user", "assistant"]
    text: str


class Checkpoint(TypedDict):
    messages: list[Message]
    outcomes: list[TestOutcome]
    open_calls: dict[str, OpenToolCall]


def short(text: str, limit: int) -> str:
    return text.encode("utf-8")[:limit].decode("utf-8", errors="ignore")


def safe_text(text: str) -> str:
    return redact(text).strip()


def unique_messages(messages: list[Message]) -> list[Message]:
    return list({
        (m["role"], m["text"]): m for m in messages if m["text"]
    }.values())


def durable_messages(messages: list[Message]) -> list[Message]:
    return [m for m in messages if DURABLE_REQUEST.search(m["text"])]


def render_messages(messages: list[Message], budget: int, limit: int) -> str:
    lines: list[str] = []
    for message in reversed(messages):
        if budget < 80:
            break
        entry = {**message, "text": short(message["text"], min(limit, budget - 40))}
        line = json.dumps(entry, ensure_ascii=False) + "\n"
        size = len(line.encode("utf-8"))
        if size <= budget:
            lines.append(line)
            budget -= size
    return "".join(reversed(lines))


def git(project: Path, *args: str, timeout: float = 2) -> str:
    result = subprocess.run(
        ["git", "--no-optional-locks", "-c", "core.fsmonitor=false", "-C", str(project), *args],
        check=True, capture_output=True, text=True, timeout=timeout,
    )
    return result.stdout.rstrip("\n")


def repository_state(project: Path) -> RepositoryState:
    try:
        head = git(project, "rev-parse", "--short=12", "HEAD")
    except subprocess.CalledProcessError:
        head = "unborn"
    except subprocess.SubprocessError:
        head = "unknown"
    try:
        changes = git(project, "status", "--porcelain=v1", "--untracked-files=normal").splitlines()
    except subprocess.SubprocessError:
        # Never report an unreadable working tree as clean.
        changes = ["?? git status unavailable; inspect the working tree before editing"]
    shown = [line[:160] for line in changes[:8] if not PRIVATE.search(line)]
    state: RepositoryState = {"head": head, "changes": shown}
    if len(changes) > len(shown):
        # Say the list is partial, so absent paths are not read as unchanged.
        state["omitted"] = len(changes) - len(shown)
    return state


def redact(text: str) -> str:
    """Mask credential values in conversation text while keeping the surrounding request."""
    def mask(match: re.Match[str]) -> str:
        quote = match["value"][0] if match["value"][0] in "\"'" else ""
        return f'{match["prefix"]}{quote}[redacted]{quote}'

    text = SECRET_ASSIGNMENT.sub(mask, text)
    return AUTH_VALUE.sub("[redacted]", SECRET_VALUE.sub("[redacted]", text))


def test_command(value: Any) -> str | None:
    if not isinstance(value, str) or not value or len(value) > 300:
        return None
    try:
        argv = shlex.split(value)
    except ValueError:
        return None
    if not argv or not all(TEST_ARGUMENT.fullmatch(arg) for arg in argv) or PRIVATE.search(value):
        return None
    if (
        argv[:2] in (["node", "--test"], ["npm", "test"], ["pnpm", "test"], ["make", "test"])
        or argv[:3] in (["npm", "run", "test"], ["python", "-m", "pytest"], ["python3", "-m", "pytest"])
        or argv[0] in ("pytest", "go") and (argv[0] == "pytest" or argv[:2] == ["go", "test"])
    ):
        return " ".join(argv)
    return None


def command_label(value: Any) -> str | None:
    """Name each program and subcommand, without arguments, so the receiver knows what to verify."""
    if not isinstance(value, str) or len(value) > 2_000:
        return None
    try:
        lexer = shlex.shlex(value, posix=True, punctuation_chars=True)
        lexer.whitespace_split = True
        tokens = list(lexer) + [";"]
    except ValueError:
        return None
    labels: list[str] = []
    segment: list[str] = []
    for token in tokens:
        if not set(token) <= set("&|;()"):
            segment.append(token)
            continue
        words = [word for word in segment if "=" not in word]
        if words and TOOL_LABEL.fullmatch(program := Path(words[0]).name):
            sub = words[1] if (
                program in SUBCOMMAND_TOOLS and len(words) > 1 and SUBCOMMAND.fullmatch(words[1])
            ) else ""
            labels.append(f"{program} {sub}".strip())
        segment = []
    label = "; ".join(dict.fromkeys(labels[:4]))
    return label if label and not PRIVATE.search(label) else None


def recorded_output(event: dict[str, Any]) -> str:
    return "\n".join(
        output for key in ("tool_output", "stderr", "stdout")
        if isinstance(output := event.get(key), str)
    )


def test_evidence(events: list[dict[str, Any]]) -> list[TestOutcome]:
    commands: dict[str, str] = {}
    outcomes: list[TestOutcome] = []
    for event in events:
        call_id = event.get("tool_call_id")
        if not isinstance(call_id, str):
            continue
        if event.get("kind") == "tool_call":
            command = test_command(event.get("command"))
            if command:
                commands[call_id] = command
        if event.get("kind") != "tool_result" or call_id not in commands:
            continue
        raw = event.get("raw_event")
        source = raw if isinstance(raw, dict) else {}
        result = source.get("toolUseResult")
        result = result if isinstance(result, dict) else {}
        content = recorded_output(event)
        exit_code = event.get("exit_code")
        if type(exit_code) is not int:
            exit_code = result.get("return_code")
        if type(exit_code) is not int:
            match = re.search(r"\b(?:exit code|exited with code)\s*[:=]?\s*(\d+)\b", content, re.I)
            exit_code = int(match[1]) if match else None
        failure_lines = [
            text[:160] for line in content.splitlines()
            if (text := line.strip()) and FAILURE.search(text) and not PRIVATE.search(text)
        ]
        if exit_code is not None or failure_lines:
            outcome: TestOutcome = {"test": commands[call_id], "exit": exit_code}
            if exit_code != 0 and failure_lines:
                outcome["failure"] = list(dict.fromkeys(failure_lines))[:3]
            outcomes.append(outcome)
    return outcomes[-3:]


def open_tool_calls(
    events: list[dict[str, Any]], previous: dict[str, OpenToolCall],
) -> dict[str, OpenToolCall]:
    pending = previous.copy()
    for event in events:
        call_id = event.get("tool_call_id")
        if not isinstance(call_id, str) or not TOOL_LABEL.fullmatch(call_id):
            continue
        if event.get("kind") == "tool_call":
            name = event.get("tool_name")
            entry: OpenToolCall = {
                "tool": name if isinstance(name, str) and TOOL_LABEL.fullmatch(name) else "tool",
                "status": "unconfirmed",
            }
            command = test_command(event.get("command"))
            if command:
                entry["test"] = command
            elif label := command_label(event.get("command")):
                entry["command"] = label
            pending[call_id] = entry
        elif event.get("kind") == "tool_result" and call_id in pending:
            result = recorded_output(event)
            if QUOTA_ERROR.search(result):
                pending[call_id] = {**pending[call_id], "status": "quota error"}
            elif not BACKGROUND.search(result):
                pending.pop(call_id, None)
    return pending
