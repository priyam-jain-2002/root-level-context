"""Select repository and test evidence for one explicitly selected handoff."""

from __future__ import annotations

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
    r"\b(?:sk-|gh[pousr]_)",
    re.I,
)
TEST_ARGUMENT = re.compile(r"[\w./:=+@-]{1,120}")
TOOL_LABEL = re.compile(r"[\w.-]{1,100}")
BACKGROUND = re.compile(
    r"\b(?:running in background|process running with session id|background task (?:started|running))\b",
    re.I,
)
QUOTA_ERROR = re.compile(
    r"\b(?:HTTP\s+(?:status\s+)?429|429\s+too many requests|insufficient_quota|"
    r"quota\s+(?:exhausted|exceeded)|rate[- ]limit(?:ed|\s+exceeded))\b",
    re.I,
)


class RepositoryState(TypedDict):
    head: str
    changes: list[str]


class TestOutcome(TypedDict, total=False):
    test: str
    exit: int | None
    failure: list[str]


class OpenToolCall(TypedDict, total=False):
    tool: str
    test: str
    status: Literal["unconfirmed", "quota error"]


def git(project: Path, *args: str) -> str:
    result = subprocess.run(
        ["git", "--no-optional-locks", "-c", "core.fsmonitor=false", "-C", str(project), *args],
        check=True, capture_output=True, text=True, timeout=2,
    )
    return result.stdout.rstrip("\n")


def repository_state(project: Path) -> RepositoryState:
    try:
        head = git(project, "rev-parse", "--short=12", "HEAD")
    except subprocess.CalledProcessError:
        head = "unborn"
    try:
        changes = git(project, "status", "--porcelain=v1", "--untracked-files=normal").splitlines()
    except subprocess.SubprocessError:
        changes = []
    return {
        "head": head,
        "changes": [line[:160] for line in changes[:8] if not PRIVATE.search(line)],
    }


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


def open_tool_calls(events: list[dict[str, Any]]) -> list[OpenToolCall]:
    pending: dict[str, OpenToolCall] = {}
    for event in events:
        call_id = event.get("tool_call_id")
        if not isinstance(call_id, str):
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
            pending[call_id] = entry
        elif event.get("kind") == "tool_result" and call_id in pending:
            result = recorded_output(event)
            if QUOTA_ERROR.search(result):
                pending[call_id]["status"] = "quota error"
            elif not BACKGROUND.search(result):
                pending.pop(call_id, None)
    return list(pending.values())[-3:]
