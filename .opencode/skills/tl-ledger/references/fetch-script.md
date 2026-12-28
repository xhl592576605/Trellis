Before executing Trellis commands, read .treills.conf.json in the current code checkout. Resolve storage/project (expanding ~) and use that project's real scripts and data paths. Keep command cwd in this checkout. The .trellis browse link is optional. If the locator changed since installation, resolve the current paths before using the examples below.

# Set Up a Ledger Fetch Script

Create or update the project's adapter for `trellis ledger fetch`. Complete setup through static checks. Preview candidates when the user asks to fetch.

## Locate the project and source

1. Read `.treills.conf.json` in the code checkout and resolve `storage` and `project` to find the project's `config.yaml`. For a legacy project, use `config.yaml` inside its `.trellis` directory. Keep the code checkout as the working directory.
2. Inspect `ledger.fetch`, nearby scripts, and any existing issue-tracker client or export format. Reuse the project's language and conventions. Ask for the source or an example record when it cannot be inferred. For an API, use the project's existing credential mechanism or read credentials from the environment. Keep credentials out of source, wiki configuration, and reported examples.
3. Put new adapters in `ledger/scripts/` under the resolved project wiki, for example `<project-wiki>/ledger/scripts/fetch-issues.mjs`. This keeps the project-owned adapter with its ledger configuration and outside Trellis-managed workflow scripts. When asked to update an existing adapter, use its configured path. Define arguments around the source's actual filters, map only the fields below, and use read-only access to the source.

## Configure the executable

Merge the `ledger.fetch` block into the project wiki's `config.yaml` while preserving other settings. For a wiki adapter, set `script` to its resolved absolute path. Replace `/absolute/path/to/project-wiki` in the example with the actual wiki path. Existing relative `script` paths resolve from the code checkout root. `args` is an optional array of strings. Trellis appends arguments after `--` and runs the executable with the checkout root as its working directory.

```yaml
ledger:
  fetch:
    script: "/absolute/path/to/project-wiki/ledger/scripts/fetch-issues.mjs"
```

On macOS and Linux, a directly invoked script needs a shebang and executable permissions. For a platform that needs an interpreter, configure the interpreter's executable path as `script` and pass the adapter's absolute path as the first element of `args`.

## Implement the output contract

- Exit successfully with one UTF-8 JSON array on stdout. Use `[]` for an empty result and stderr for diagnostics. For a source or processing error, exit nonzero and describe the failure on stderr.
- Each candidate has `kind` (`bug` or `requirement`) and a nonempty `title`. It can also have `description` and `notes` as strings. The optional `source` object requires a nonempty `name` and accepts `externalId` and `url` as strings.
- Emit only candidate fields. Use a stable source name and external ID for each external issue so Trellis can recognize it across pulls, including after a title change or archival. Trellis assigns ledger IDs, state, and timestamps when the user registers new candidates.

```json
[
  {
    "kind": "bug",
    "title": "Clearing a filter leaves stale results",
    "description": "Apply a filter, then clear it. The filtered results remain visible.",
    "source": { "name": "Issue tracker", "externalId": "WEB-123" }
  }
]
```

## Finish setup

Review the output mapping against the contract, check the script syntax without executing it, and confirm that the configured executable path and arguments match. Report the script and config paths, any required environment variable names, and the exact command the user can run later to preview candidates, such as `trellis ledger fetch --json -- --state open` if the script supports that flag. The setup ends with these static checks. Return to the ledger after setup.
