"""Run the checkout's shared memory hook with the locally built CLI."""

from pathlib import Path
from runpy import run_path


if __name__ == "__main__":
    root = Path(__file__).resolve().parents[2]
    bridge = run_path(str(root / "packages/cli/src/templates/shared-hooks/memory_hook.py"))
    bridge["main"]("codex", root / "packages/cli/bin/trellis.js")
