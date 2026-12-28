#!/usr/bin/env python3
"""
Get Session Context for AI Agent.

Usage:
    python3 get_context.py           Output context in text format
    python3 get_context.py --json    Output context in JSON format
"""

from __future__ import annotations

import os
import sys

if os.environ.get("TRELLIS_READ_ONLY") == "1":
    sys.dont_write_bytecode = True
    os.environ["GIT_OPTIONAL_LOCKS"] = "0"

from common.git_context import main


if __name__ == "__main__":
    main()
