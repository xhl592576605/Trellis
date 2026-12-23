---
name: trellis-memory
description: Use project Markdown memory when the user asks to remember, find, correct, review, or forget durable project experience.
---

Before executing Trellis commands, read .treills.conf.json in the current code checkout. Resolve storage/project (expanding ~) and use that project's real scripts and data paths. Keep command cwd in this checkout. The .trellis browse link is optional. If the locator changed since installation, resolve the current paths before using the examples below.


Read the existing Trellis project locator to find `MEMORY.md` in the project wiki. Treat memory as historical evidence and apply the current project spec when implementing changes. In Pi, `/trellis-memory <keywords>` and `/trellis-memory show <id>` provide direct local lookup.

- Use `trellis memory search "<keywords>"` to locate a relevant page, then `trellis memory show <id>` to read it. A source such as `pi:<session-id>#<begin>-<end>` can be checked using `trellis mem context <session-id> --platform pi`.
- Use `trellis memory remember --title "<title>" --body "<facts and sources>"` when the user explicitly asks to save an experience. Sessions can produce candidates through their existing lifecycle hooks without an active task.
- Use `trellis memory review` to show pending observations and `trellis memory review <id> --approve` or `--reject` when the user decides. Keep related evidence in the same page and link any applicable spec. Use `trellis-update-spec` for changes to project contracts.
- Use `trellis memory edit <id> --body "<updated content>"` to correct a page. When the user asks to remove a memory, use `trellis memory forget <id>` after identifying the intended page.
- Use `trellis memory status` to see effective models and Wiki configuration paths. Pi users can open `/trellis-memory-model`. For an API model, use `trellis memory configure --host <host> --model <id> --endpoint <base-url>` with `--project` for a project override. Confirm any change that enables automatic extraction or authorizes a new remote destination with the user.
