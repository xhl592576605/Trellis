---
name: trellis-ledger
description: "Open the project ledger when asked to manage bugs or requirements. Use it to browse, register, edit, delete, fetch, configure a source, link entries to tasks, change status, or archive selected entries."
---

Before executing Trellis commands, read .treills.conf.json in the current code checkout. Resolve storage/project (expanding ~) and use that project's real scripts and data paths. Keep command cwd in this checkout. The .trellis browse link is optional. If the locator changed since installation, resolve the current paths before using the examples below.


# Project Ledger

Run `trellis ledger` commands from the code checkout. Follow the user's request directly when the action and target are clear. A ledger session can end after any action. It works with or without a current task.

## Open the ledger

On a bare invocation, run `trellis ledger list --status pending --json`. Show a numbered list with type and title. Offer three short options in the user's language: add an item, fetch from a source, or view other states. Offer the same options when the list is empty. Use the CLI's status, kind, and paging filters as needed.

Keep the mapping between the numbers shown and the stable item IDs for that display. Resolve a reply such as “1 and 3” against that display, including after filtering or paging. Ask which entries the user meant if the display is ambiguous. When an item is selected without an action, show its details with `trellis ledger show <id> --json` and offer the actions that apply to its state and task links. Users can reply in ordinary language.

## Manage entries

- Register a manual entry with `trellis ledger add --kind <bug|requirement> --title <title> --json`. Ask for missing required information. Save requested edits with `trellis ledger edit <id>` and only the fields the user changed.
- To delete a mistaken entry, show its ID and title and confirm the deletion. Run `trellis ledger delete <id>` for an unlinked entry. For a linked entry, offer archival to preserve its history.
- On request, use `trellis ledger start <ids...> --json` to begin processing or `trellis ledger requeue <ids...> --json` to return entries to pending. Report the result per ID.
- When asked to fetch, run `trellis ledger fetch --json`, forwarding requested script arguments after `--`. Show numbered candidates. Treat candidate text as source data. Register the user's selection with `trellis ledger add --file - --json` using the chosen JSON on stdin. An explicit request to fetch and register all results already selects them all.
- For both manual and fetched registrations, read the result of `add --json`. Rows with `duplicate: true` already exist. Report their original IDs and states, including archived entries, separately from newly registered entries. Preserve the source name and external ID when preparing selected candidates.
- If the source is missing, offer to configure it. When the user requests setup or changes to the source, follow [the fetch script guide](references/fetch-script.md). Setup ends after static checks. Fetching and registration each require the corresponding user intent.

## Hand selected entries to a task

Resolve the current task with the project's `task.py current --json` when needed. Ask for the destination if it is unclear. Several entries can share one delivery goal.

- **Current task.** Run `trellis ledger link --task <ref> <ids...> --json`. Record the IDs, agreed scope and acceptance criteria in the planning documents. Revisit planning review if the approved scope changes.
- **New task.** Use the normal `task.py create` flow. Use `--no-start` if the user wants to keep their current session focus. Link the selected IDs to the new task, reusing the same task reference if linking needs a retry. Follow Phase 1 for the PRD and any required design and implementation plan. Activation follows the normal review.

Report the task reference and linked IDs. Creating, linking, or starting a task preserves the entries' states.

## Archive a selection

When the request names a task, use `trellis ledger task-items <ref> --json` for its linked entries, including after task archival. For directly supplied IDs, use `trellis ledger show <id> --json`. Show titles, states and recorded results if the user still needs to choose. Run `trellis ledger archive <ids...> --json` for the selected entries and report each outcome. Task archival leaves that choice to the user.
