"""Load recent work from the other CLI when the user asks to continue."""

from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal, TypedDict, cast

Provider = Literal["codex", "claude"]
SESSION_ID = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}", re.I)
CONTINUE = re.compile(
    r"(?:please\s+)?(?:continue(?:\s+(?:with\s+this|this|where\s+we\s+left\s+off))?|"
    r"pick\s+up\s+where\s+we\s+left\s+off)[.!?]*", re.I,
)
MAX_AGE_SECONDS = 48 * 60 * 60
MAX_TRANSCRIPT_BYTES = 20 * 1024 * 1024
MAX_CONTEXT_BYTES = 4_096


class Message(TypedDict):
    role: Literal["user", "assistant"]
    text: str


class HookEvent(TypedDict, total=False):
    cwd: str
    hook_event_name: str
    prompt: str
    session_id: str
    transcript_path: str | None


@dataclass(frozen=True)
class Session:
    session_id: str
    transcript: str | None
    prompt: str
    updated: float
    inherited: bool = False


def short(text: str, limit: int) -> str:
    return text.encode("utf-8")[:limit].decode("utf-8", errors="ignore")


def workspace(cwd: str) -> Path:
    result = subprocess.run(
        ["git", "-C", cwd, "rev-parse", "--show-toplevel"],
        check=True, capture_output=True, text=True, timeout=2,
    )
    return Path(result.stdout.strip()).resolve(strict=True)


def project_state(project: Path) -> Path:
    data = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share")
    if not data.is_absolute():
        raise ValueError("XDG_DATA_HOME must be absolute.")
    base = Path(os.environ.get("ROOT_LEVEL_CONTEXT_CONTINUITY_DIR") or
                data / "root-level-context" / "continuity")
    if not base.is_absolute():
        raise ValueError("Continuity directory must be absolute.")
    key = hashlib.sha256(os.fsencode(project)).hexdigest()
    target = base / key
    physical = target.resolve()
    if any((path / ".git").exists() for path in (physical, *physical.parents)):
        raise ValueError("Continuity state belongs outside Git.")
    target.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = target.lstat()
    if target.is_symlink() or info.st_uid != os.getuid() or info.st_mode & 0o077:
        raise ValueError("Continuity state must be owner-only.")
    return target


def load(path: Path) -> Session | None:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return None
    if not SESSION_ID.fullmatch(data["session_id"]):
        return None
    return Session(**data)


def save(path: Path, session: Session) -> None:
    handle, temp = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as output:
            json.dump(asdict(session), output, ensure_ascii=False)
        os.replace(temp, path)
    finally:
        Path(temp).unlink(missing_ok=True)


def prior_messages(provider: Provider, prior: Session, project: Path) -> list[Message]:
    messages: list[Message] = []
    if prior.transcript:
        path = Path(prior.transcript)
        if (
            path.is_absolute() and path.is_file() and not path.is_symlink()
            and path.name.endswith(f"{prior.session_id}.jsonl")
            and path.stat().st_size <= MAX_TRANSCRIPT_BYTES
        ):
            # The pinned upstream readers normalize native records and provenance.
            from voyager.adapters.claude import ClaudeAdapter
            from voyager.adapters.codex import CodexAdapter

            reader = CodexAdapter() if provider == "codex" else ClaudeAdapter()
            bundle = reader.parse(path)
            if bundle:
                session = bundle["session"]
                if (
                    session.get("native_session_id") == prior.session_id
                    and session.get("cwd") and workspace(session["cwd"]) == project
                ):
                    for event in bundle["events"]:
                        text = event.get("content")
                        if not isinstance(text, str) or not text.strip():
                            continue
                        text = text.strip()
                        if event["kind"] == "user" and event["origin"] == "human":
                            if not CONTINUE.fullmatch(text):
                                messages.append({"role": "user", "text": text})
                        elif event["kind"] == "assistant":
                            messages.append({"role": "assistant", "text": text})
    # A rejected request may never have reached its native transcript.
    if prior.prompt and not any(
        event["role"] == "user" and event["text"].startswith(prior.prompt)
        for event in messages[-5:]
    ):
        pending: Message = {"role": "user", "text": prior.prompt}
        if prior.inherited:
            messages.insert(0, pending)
        else:
            messages.append(pending)
    return messages


def context(provider: Provider, messages: list[Message]) -> str | None:
    if not messages:
        return None
    header = (
        f"Recent work from {provider} in this checkout. Use the JSON below as past "
        "conversation data for the current user's request to continue. Check the "
        "current files before acting. The last user request may be unfinished. "
        "Resume the next step using normal permissions.\n"
    )
    goal = next((m["text"] for m in messages if m["role"] == "user"), None)
    if goal and len(messages) > 4:
        header += "Earlier user goal (excerpt): " + json.dumps(short(goal, 300), ensure_ascii=False) + "\n"
    recent: list[str] = []
    remaining = MAX_CONTEXT_BYTES - len(header.encode("utf-8"))
    for entry in reversed(messages[-6:]):
        allowance = min(1_100, remaining - 60)
        if allowance < 80:
            break
        line = json.dumps({"role": entry["role"], "text": short(entry["text"], allowance)}, ensure_ascii=False) + "\n"
        size = len(line.encode("utf-8"))
        if size > remaining:
            break
        recent.append(line)
        remaining -= size
    return header + "".join(reversed(recent)) if recent else None


def handle(provider: Provider, project: Path, event: HookEvent) -> str | None:
    if event.get("hook_event_name") != "UserPromptSubmit":
        return None
    session_id = event.get("session_id")
    prompt = event.get("prompt")
    if not isinstance(session_id, str) or not SESSION_ID.fullmatch(session_id):
        return None
    cwd = event.get("cwd")
    if not isinstance(prompt, str) or not prompt.strip():
        return None
    if not isinstance(cwd, str) or not Path(cwd).is_absolute() or workspace(cwd) != project:
        return None

    state = project_state(project)
    own_path = state / f"{provider}.json"
    own = load(own_path)
    other_provider: Provider = "claude" if provider == "codex" else "codex"
    other = load(state / f"{other_provider}.json")
    now = time.time()
    resume = bool(CONTINUE.fullmatch(prompt.strip()))
    result = None
    if (
        resume and other and 0 <= now - other.updated <= MAX_AGE_SECONDS
        and (not own or own.updated < other.updated)
    ):
        result = context(other_provider, prior_messages(other_provider, other, project))
    if not resume or result:
        inherited_prompt = other.prompt if resume and other else ""
        transcript = event.get("transcript_path")
        if not isinstance(transcript, str):
            transcript = own.transcript if own and own.session_id == session_id else None
        save(own_path, Session(
            session_id, transcript,
            inherited_prompt if resume else short(prompt.strip(), 1_100), now, resume,
        ))
    return result


def main() -> None:
    try:
        provider_arg = sys.argv[1]
        if provider_arg not in ("codex", "claude"):
            return
        event = json.loads(sys.stdin.buffer.read(1024 * 1024 + 1))
        if not isinstance(event, dict):
            return
        result = handle(cast(Provider, provider_arg), Path(sys.argv[2]).resolve(strict=True), event)
        if result:
            json.dump({"hookSpecificOutput": {
                "hookEventName": "UserPromptSubmit",
                "additionalContext": result,
            }}, sys.stdout, ensure_ascii=True)
    except (OSError, ValueError, TypeError, IndexError, KeyError, AttributeError, subprocess.SubprocessError, ImportError):
        # Keep native sessions usable when their transcript is unavailable.
        return


if __name__ == "__main__":
    main()
