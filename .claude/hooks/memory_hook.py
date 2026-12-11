"""Run the checkout's shared memory hook with the locally built CLI."""

from pathlib import Path
from runpy import run_path

_ROOT = Path(__file__).resolve().parents[2]
_BRIDGE = run_path(str(_ROOT / "packages/cli/src/templates/shared-hooks/memory_hook.py"))
_CLI = _ROOT / "packages/cli/bin/trellis.js"


def recall(cwd: str) -> str:
    return _BRIDGE["recall"](cwd, _CLI)


if __name__ == "__main__":
    _BRIDGE["main"]("claude", _CLI)
