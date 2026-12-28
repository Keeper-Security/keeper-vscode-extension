# Change Log

## Unreleased

- **NSF support in KSM mode**: Nested Share Folders (NSF, Keeper Drive) shared to a Secrets Manager application can now be chosen with **Choose Folder**, and **Save in Keeper Security** and **Generate Password** create records directly in them. **Get from Keeper Security** lists classic and NSF records together, tagged `(Classic)` or `(Nested)`. Requires `@keeper-security/secrets-manager-core` 18.0.0.
  - Listing NSF folders reads every record shared to the application and fails above the server limit of 30,000 records. When the server rejects it, the extension lists classic folders only, as before, and shows a warning with the server's reason. A timeout, network or sign-in error is reported instead, so NSF folders are not hidden by a temporary failure.
  - Above the limit, a previously selected NSF folder can still be saved into, and **Get from Keeper Security** loads records folder by folder (classic shared folders plus the selected NSF folder) instead of failing, with a warning that some NSF records may not be shown. An empty NSF folder is not listed.
  - **Choose Folder** notes that empty Nested Share Folders are not listed. When no folder is available, it says so instead of opening an empty list.
  - A selected NSF folder keeps working when only classic folders could be listed: the record is created in it directly. A classic subfolder whose shared folder is not available to the application now says so, instead of failing with a generic error.
  - **Save in Keeper Security** in KSM mode now accepts only single-line values, the same as CLI mode. Text with line breaks or tabs is rejected with a clear message before anything is asked.
  - The folder list is reused for 30 seconds, so a save or generate no longer downloads it again. If the selected folder is no longer shared to the application, Save and Generate Password say so, the saved selection is cleared, and you are asked to choose a folder on the next attempt.

## 2.4.0

- **Keeper SMK support** (In CLI mode): The extension now works with Keeper SMK as well as Keeper Commander, without a `keeper -> keeper-smk` symlink.
  - Detects `keeper-smk` on PATH and `~/.keeper-smk/<host>/bin/keeper-smk` (not on PATH by default), plus `keeper` on PATH, common install locations (`/usr/local/bin`, `/opt/homebrew/bin`, `~/.local/bin`, Python user dirs) and `python3 -m keepercommander`. Each candidate must answer `--version` with "Keeper Commander". Installs are deduplicated by symlink-resolved path.
  - Anything under `~/.keeper-smk/<host>/` is always run through that host's `bin/keeper-smk` wrapper, which selects the right server. A host without a wrapper is skipped.
  - With several CLIs and no choice made, Keeper Commander is used (a pip install first, then other Commanders in PATH order), so machines that already have Commander keep using it. Keeper SMK (first host alphabetically) is used only when no Commander is installed. A one-time notification explains how to switch.
  - A chosen CLI that is no longer installed is reported as an error listing what was found. The extension never falls back to another CLI, because each one talks to a different server and vault.
  - Detection runs once, and the verified CLI is reused across the automatic shell resets (10-minute timer, process exit, expired login) while its file still exists and your settings and saved pick are unchanged. The `--version` check is not repeated for a CLI that detection already verified.
  - The active CLI (flavor, SMK host, version, path) is logged, and login hints show that CLI's real command (the full wrapper path for SMK).
- **Choosing the Keeper CLI**:
  - **Switch to CLI** (from KSM mode) asks which Keeper CLI to use when more than one works on this machine. With a single CLI it behaves as before.
  - In CLI mode, **Switch to Keeper SMK** and **Switch to Keeper Commander** appear only when the other CLI is installed (no separate "Switch Keeper CLI" command, to avoid confusion with "Switch to CLI"). With several SMK hosts, **Switch to Keeper SMK** asks which host.
  - Switching remembers the choice for this machine, restarts the Keeper shell and clears the saved folder, since folders belong to the previous vault. Only the CLIs you can switch to are run to check them, and deciding which commands to show uses file checks only, so it adds no startup cost.
- **New settings**: `keeper-security.cli.flavor` (`auto`, `commander`, `smk`) and `keeper-security.cli.path` (explicit executable, overrides detection). Changing them restarts the Keeper shell on the next action.
- **Fix**: Switching mode (e.g. KSM to CLI) could revert to the previous mode after the reload, mostly over slow WSL/remote connections, because the saved mode was not written before the window reloaded.
- **Hardening**: A detected or configured Keeper CLI path is never passed to a shell. Relative `PATH` entries (for example `.`) are ignored, so a tool in the current or workspace folder is never run. On Windows only `.exe` files are detected and started directly; `cmd /c keeper` is used only as the fixed fallback, as before.
- **Remote development**: Declared `extensionKind: ["workspace"]` so the Keeper CLI is always detected and run on the workspace machine (Remote-SSH, WSL, dev containers).
- **Fix**: `record-add` / `nsf-record-add` are no longer re-run through the fallback executor when the persistent shell reports an error or times out. The first attempt may already have created the record, so the retry could create a duplicate.

## 2.3.0

- **Accounts without Nested Share Folders** (In CLI mode): The extension now detects when nested share folders are not enabled for the logged-in account and skips `nsf-*` commands instead of failing.
  - **Get from Keeper Security** in `My Vault` no longer fails with `CLI returned non-JSON output`; it shows classic records only.
  - **Generate Password** and **Save Value to Vault** in `My Vault` skip the permission model prompt and create records with the classic permission model.
  - Support is detected from the first `nsf-*` command and re-checked whenever the CLI service resets (every 10 minutes or on re-authentication), so enabling nested share folders or switching accounts is picked up without reloading the window.
  - If nested share folder records cannot be parsed, classic records are still shown instead of the whole command failing.

## 2.2.0

- **Security fixes**:
  - **Save in Keeper Security** and **Generate Password** now escape backslashes and double quotes in record titles, field values, and folder UIDs before building `record-add` / `nsf-record-add` arguments. Repository-controlled secret text (e.g. from a malicious `.env` or source file) can no longer break out of quoted Commander arguments and inject additional CLI flags such as `--title=` when the extension writes to the persistent Commander shell.
  - Reject control characters in record-add field data before the command is sent to Keeper Commander.

## 2.1.0

- **Nested Share Folder Support** (In CLI mode): Added support for Keeper's new nested share folders alongside classic folders.
  - Folder picker now distinguishes between `(Nested Share Folder)` and `(Classic Folder)` folders.
- **Permission Model Selection in My Vault** (In CLI mode): When the current storage is `My Vault` (root), `Generate Password` and `Save Value to Vault` now prompt the user to choose between:
  - `Use classic permission model` — creates the record with classic permission model.
  - `Use new permission model` — creates the record with new permission model.
- **Combined Record Listing for My Vault** (In CLI mode): **Get from Keeper Security** fetches both classic and nested share folder records and shows them together in a single list when current storage is `My Vault`.
- **Security fixes**:
  - Reject Keeper references containing line breaks or other control characters in `.env` files used by the `Run Securely` command.
  - Validate Keeper record UIDs and arguments passed to Keeper Commander, rejecting values that contain control characters or unsafe characters.
  - Hardened `createKeeperReference` and `validateKeeperReference` to reject record UIDs that are not URL-safe base64 tokens.
  - The legacy Keeper Commander executor now spawns the CLI directly via `execFile` with a tokenized argv instead of `exec` with a concatenated command string. No shell is involved, so shell metacharacters in arguments cannot be interpreted as syntax even if they bypass upstream validation. The persistent-process path already used this model; the legacy path now matches it.
  - Declared `capabilities.untrustedWorkspaces.supported = false` so the extension is disabled by default in VS Code Restricted Mode. The Run Securely command parses workspace `.env` files and invokes a local CLI; running in untrusted workspaces is not safe.
- **Performance**:
  - Faster authentication check: replaced the `this-device` probe with `login-status`, which is significantly quicker for vaults with large amounts of data. Auth-check timeout extended to 5 minutes for slow networks/setups.
  - `sync-down` is now invoked with `--force` so that the latest records are always fetched when retrieving folders or records.
- **Dependencies**:
  - Bumped `webpack` to `^5.105.2`.
  - Added overrides for `diff` and `serialize-javascript` to address transitive vulnerabilities.

## 2.0.1

- **Security**: Updated dependencies to address known vulnerabilities:
  - Fixed high-severity issues in `@isaacs/brace-expansion`, `glob`, `jws`, `qs`, and `tar-fs`
  - Fixed moderate-severity issues in `js-yaml`, `lodash`, and `undici`

## 2.0.0

- **Dual Mode Support**: Added support for two modes of operation:
  - **CLI Mode**: Uses Keeper Commander CLI (original mode)
  - **KSM Mode**: Uses Keeper Secrets Manager (new mode)
- **Mode Switching**: Added commands to switch between CLI and KSM modes for the current workspace:
  - `Switch to CLI` command (available in KSM mode)
  - `Switch to KSM` command (available in CLI mode)
- **KSM Authentication**: Added `Authenticate` command for KSM mode with support for multiple authentication methods:
  - One-Time Access Token
  - Base64 encoded configuration string
  - JSON configuration file
- **KSM Mode Feature Parity**: KSM mode supports all the same functionality as CLI mode, including:
  - Save, retrieve, and generate secrets
  - Secret detection with codelense feature
  - Secure execution with injected secrets
  - Choose folder for organizing secrets
  - Comprehensive logging and debugging

## 1.0.1

- Enabled browsing of environment files and added functionality to remember the last executed command in the Run Securely feature.
- Bug fixes

## 1.0.0

- Initial release of Keeper Security VS Code Extension
- Secret management: save, retrieve, and generate secrets
- Secret detection with codelense feature
- Secure execution with injected secrets
- Comprehensive logging and debugging
