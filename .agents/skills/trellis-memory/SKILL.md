---
name: trellis-memory
description: Search, read, or manage this project's Markdown memory when the user asks about past discoveries, fixes, or decisions.
---

In this source checkout run the built CLI as `node packages/cli/bin/trellis.js`. In Pi, `/trellis-memory <keywords>` queries published memory directly and `/trellis-memory show <id>` opens a result.

For an Agent query, run `node packages/cli/bin/trellis.js memory search -- "<keywords>"` from the checkout, then `node packages/cli/bin/trellis.js memory show <id>` for relevant matches. Use `MEMORY.md` in the wiki resolved by `.treills.conf.json` to browse. Follow source references with `trellis mem context` and use the current spec for implementation contracts.

Use the built CLI's `memory remember`, `review`, `edit`, or `forget` for the corresponding explicit user request. Keep pending candidates out of general answers unless the user asks to review them.
