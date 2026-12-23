---
name: trellis-memory-model
description: Configure the Trellis memory extraction model and choose whether to save it for the current project or the Wiki root. Use when the user invokes the model configuration entry or explicitly asks to configure the extraction model.
---

Before executing Trellis commands, read .treills.conf.json in the current code checkout. Resolve storage/project (expanding ~) and use that project's real scripts and data paths. Keep command cwd in this checkout. The .trellis browse link is optional. If the locator changed since installation, resolve the current paths before using the examples below.


Configure the model for the current Trellis project and host. Use `trellis memory status` to read the effective model, the Wiki root path, and the project override path. In the Trellis source checkout use `node packages/cli/bin/trellis.js` in place of `trellis`; it uses the local build.

- In Pi, direct the user to the native `/trellis-memory-model` picker. It can use Pi's logged-in providers.
- In PI-Desktop, initialized projects automatically inherit a uniquely matching authorized Pi model preference if no Desktop profile exists. Open **Trellis Wiki: Memory / 记忆设置** to inspect project status or optionally save a model override. For an API model use the CLI flow below with host `pi-desktop`.
- In Claude Code, Codex, or OpenCode, use the host identifier `claude`, `codex`, or `opencode`. Collect the API protocol (`anthropic` or `openai-compatible`), the provider's base URL including `/v1` if applicable, and an exact API model ID. Reuse the current Trellis profile values when the user asks to keep them. The user can supply a credential environment variable name, such as `ANTHROPIC_API_KEY`. Never ask for or display the credential value. The API configuration uses that variable or a local endpoint's authentication behavior.
- Offer Wiki root first, then a current-project override. Show the target path and explain that a root setting can be inherited by other projects bound to the same Wiki. A project override takes precedence. Explain that eligible session evidence is distilled automatically and useful observations are published to the Wiki. Honor a request for manual review or on-demand distillation. For a remote endpoint, obtain explicit authorization for the selected endpoint and scope before saving.

Save through the CLI after the user has confirmed the settings. Use this argument pattern and pass each value literally as one argument:

```text
trellis memory configure --host HOST --provider PROTOCOL --endpoint BASE_URL --model MODEL
```

Add `--api-key-env NAME` if supplied, `--project` for the project override, `--no-auto` for on-demand distillation, `--no-auto-publish` for manual review, and `--allow-remote` for an explicitly authorized remote endpoint. Verify the outcome with `trellis memory status` and report the actual saved path and effective model for this host, including any project override. Configuration does not require running a model request.
