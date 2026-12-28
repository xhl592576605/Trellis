"""Bridge a trusted host lifecycle event to the local Trellis memory CLI."""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any, cast


_SESSION_ID = re.compile(r"[a-zA-Z0-9._-]{4,160}\Z")


def _cli(cli_file: Path | None) -> list[str] | None:
    if cli_file is not None:
        node = shutil.which("node")
        return [node, str(cli_file)] if node and cli_file.is_file() else None
    executable = shutil.which("trellis-wiki") or shutil.which("trellis")
    if executable is None:
        return None
    if os.name == "nt" and Path(executable).suffix.lower() in {".cmd", ".bat"}:
        node = shutil.which("node")
        entry = Path(executable).parent / "node_modules" / "trellis-wiki" / "bin" / "trellis.js"
        return [node, str(entry)] if node and entry.is_file() else None
    return [executable]


def _read_event() -> dict[str, Any]:
    payload = cast(Any, json.loads(sys.stdin.read(262_144)))
    return cast(dict[str, Any], payload) if isinstance(payload, dict) else {}


def recall(cwd: str, cli_file: Path | None = None) -> str:
    command = _cli(cli_file)
    if command is None:
        return ""
    try:
        result = subprocess.run(
            [*command, "memory", "context"], cwd=cwd, capture_output=True,
            timeout=0.65, check=False,
        )
        text = result.stdout.decode("utf-8").strip()
    except (OSError, ValueError, subprocess.SubprocessError):
        return ""
    if (
        result.returncode != 0 or len(text.encode("utf-8")) > 2048
        or not re.match(r'^<trellis-memory(?: path="[^"<>\r\n]+")?>\n', text)
        or not text.endswith("\n</trellis-memory>")
    ):
        return ""
    return text


def _checkpoint(command: list[str], platform: str, cwd: str, session: str, closed: bool) -> None:
    args = [*command, "memory", "hook", platform, session]
    if closed:
        args.append("--closed")
    subprocess.Popen(
        args, cwd=cwd, stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        start_new_session=os.name != "nt",
        creationflags=0x00000008 | 0x00000200 if os.name == "nt" else 0,
    )


def main(platform: str | None = None, cli_file: Path | None = None) -> None:
    if os.environ.get("TRELLIS_READ_ONLY") == "1" or os.environ.get("TRELLIS_HOOKS") == "0" or os.environ.get("TRELLIS_DISABLE_HOOKS") == "1":
        return
    platform = platform or Path(__file__).parent.parent.name.removeprefix(".")
    if platform not in {"claude", "codex"}:
        return
    try:
        data = _read_event()
        event = data.get("hook_event_name") or data.get("hookEventName")
        cwd = data.get("cwd")
        if not isinstance(cwd, str) or not Path(cwd).is_absolute():
            return
        if event == "SessionStart":
            text = recall(cwd, cli_file)
            if text:
                print(json.dumps({"hookSpecificOutput": {
                    "hookEventName": "SessionStart", "additionalContext": text,
                }}, ensure_ascii=True))
        elif event in {"Stop", "SessionEnd"} and not data.get("stop_hook_active"):
            session = data.get("session_id") or data.get("sessionId")
            command = _cli(cli_file)
            if command and isinstance(session, str) and _SESSION_ID.fullmatch(session):
                _checkpoint(command, platform, cwd, session, event == "SessionEnd")
    except (OSError, ValueError, subprocess.SubprocessError):
        return


if __name__ == "__main__":
    main()
