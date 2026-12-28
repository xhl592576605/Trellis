---
name: trellis-start
description: "Initializes an AI development session by reading workflow guides, developer identity, git status, active tasks, and project guidelines from /Users/xuhuale/.trellis-wiki/Trellis Classifies incoming tasks and routes to brainstorm, direct edit, or task workflow. Use when beginning a new coding session, resuming work, starting a new task, or re-establishing project context."
---

Before executing Trellis commands, read .treills.conf.json in the current code checkout. Resolve storage/project (expanding ~) and use that project's real scripts and data paths. Keep command cwd in this checkout. The .trellis browse link is optional. If the locator changed since installation, resolve the current paths before using the examples below.


# Start Session

Use the current session context if it is available and current. Load missing or stale project state on demand. Resolve the active checkout and platform before loading step details. Resume only the verified task for this session. If no task is active, follow Request Triage.

Skipping the workflow reminder affects that reminder for this turn only. It does not change authorization, disable safety checks, grant write access or configure memory.

---

## Step 1: Current state
Identity, git status, current task, active tasks, journal location.

```bash
python3 /Users/xuhuale/.trellis-wiki/Trellis/scripts/get_context.py
```

If this output includes a line beginning `Trellis update available:`, copy the full line verbatim when summarizing session context. Do not shorten operational command hints.

## Step 2: Workflow overview
Compact Phase Index, request triage rules, planning artifact contract, and the step-detail command.

```bash
python3 /Users/xuhuale/.trellis-wiki/Trellis/scripts/get_context.py --mode phase
```

Full guide in `/Users/xuhuale/.trellis-wiki/Trellis/workflow.md` (read on demand).

## Step 3: Guideline indexes
Discover packages + spec layers, then read each relevant index file.

```bash
python3 /Users/xuhuale/.trellis-wiki/Trellis/scripts/get_context.py --mode packages
cat /Users/xuhuale/.trellis-wiki/Trellis/spec/guides/index.md
cat /Users/xuhuale/.trellis-wiki/Trellis/spec/<package>/<layer>/index.md   # for each relevant layer
```

Index files list the specific guideline docs to read when you actually start coding.

## Step 4: Decide next action
From Step 1 you know the current task and status. Check the task directory:

- **Active task status `planning` + no `prd.md`** → Phase 1.1. Load the `tl-brainstorm` skill.
- **Active task status `planning` + `prd.md` exists** → stay in Phase 1. Lightweight tasks can be PRD-only; complex tasks need `design.md` + `implement.md`. Load the relevant Phase 1 step detail before `task.py start`.
- **Active task status `in_progress`** → Phase 2 step 2.1. Load the step detail:
  ```bash
  python3 /Users/xuhuale/.trellis-wiki/Trellis/scripts/get_context.py --mode phase --step 2.1
  ```
- **Invalid, stale or unbound** → preserve state, diagnose, and do not mutate a task.
- **No active task** → answer and investigate directly. Handle explicitly requested low-risk local edits directly. Ask only for missing consent before creating managed work.

---

## Skill routing (quick reference)

| User intent | Skill |
|---|---|
| New feature / unclear requirements | `tl-brainstorm` |
| About to write code | `tl-before-dev` |
| Done coding / quality check | `tl-check` |
| Stuck / fixed same bug multiple times | `tl-break-loop` |
| Learned something worth capturing | `tl-update-spec` |

Full rules + anti-rationalization table in `/Users/xuhuale/.trellis-wiki/Trellis/workflow.md`.
