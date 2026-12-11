# Signing and publishing

`publish.yml` signs each new plugin version with the project's minisign key (the same key as the Tauri updater) using the Tauri CLI (`tauri signer sign`).

## Secrets to add (repository owner)

In GitHub: repository **Settings > Secrets and variables > Actions > New repository secret**:

| Name | Value |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | Contents of the private key (the file produced by `tauri signer generate`). |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | The key's password. |

Never paste the key or password into chat, issues, PRs or commits. The workflow fails with a clear error if either secret is missing and never prints them.

## What the workflow does

On push to `main` touching `plugins/**` (or manual dispatch): validate, test, build packages, and for each plugin version without a GitHub Release tagged `<id>-v<version>`, sign the package and create the release with `.vplugin` and `.sig` assets. It then regenerates `index.json` (signatures of already released versions are reused from the existing index) and commits it to `main` as `github-actions[bot]` with `GITHUB_TOKEN`.

If `main` is protected, that push can be rejected: allow the bot to bypass the rule, or switch the last step to a PR.

## Key rotation

The app trusts the public key in `OFFICIAL_PUBKEY` in `src-tauri/src/plugins/store/mod.rs` of the app repo. To rotate: generate a new key pair, ship an app release containing the new public key, then update the two secrets and re-sign (bump versions, since released versions are immutable). Older app versions only trust the old key, so keep signing with it until users have updated, or accept that they will reject new packages.
