# Development

Stack: Tauri 2 (Rust) + SvelteKit as a static SPA (Svelte 5, Tailwind 4), with bun. Same layout as xivly.

```sh
bun install
bun tauri dev        # run the app (Vite on :1430)
bun run check        # svelte-check / TypeScript
bun run test         # vitest (src/**/*.test.ts)
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml
bun tauri build      # bundles: .app/.dmg on macOS; .deb/.rpm/.AppImage on Linux
bun run icon         # regenerate icons from src-tauri/icons/icon.svg
```

Linux build deps (Debian/Ubuntu): `libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libxdo-dev libssl-dev patchelf`.

## Layout

| Path | What |
| --- | --- |
| `src-tauri/src/github.rs` | GitHub API (GraphQL and REST via reqwest). The token comes from `gh auth token`. |
| `src-tauri/src/claude.rs` | Runs `claude -p --output-format stream-json` and streams events to the UI. |
| `src-tauri/src/shell.rs` | Finds `gh` and `claude` from the login shell's PATH, since GUI apps get a bare one. |
| `src-tauri/src/projects.rs` | GitHub Projects v2: load a project's fields and items, apply planned changes as one batched GraphQL request (per-op results), issue detail and edits, create issues. |
| `src/lib/api.ts` | Typed wrappers over the Rust commands. |
| `src/lib/project/` | The Issues model, pure and tested: sprints and sections (`tree.ts`), board columns and lanes (`board.ts`), plans of ops with their undo (`plan.ts`), applying ops (`apply.ts`), filters, creating. `session.svelte.ts` applies a plan at once, sends it, and rolls back only what GitHub refused. |
| `src/lib/diff.ts` | Unified diff parser (tested). |
| `src/routes/` | `/` inbox, `/pr?repo=o/r&number=n`, `/actions?repo=o/r&branch=b`, `/issues`, `/settings` |

## Live tests (Issues)

The Projects code has ignored tests that talk to GitHub with your `gh` login. The write tests only ever touch a throwaway sandbox (user project "GHBuddy test", #1, on `arshadm/ghbuddy-sandbox`) and check its title first:

```sh
cd src-tauri
cargo test live_teenygrad -- --ignored --nocapture          # read teenygrad/teenygrad project #2
GHBUDDY_DUMP=/tmp/p.json cargo test live_teenygrad -- --ignored  # …and save it as JSON
cargo test live_sandbox_apply -- --ignored        # move, reorder, close/reopen, undo, partial failure
cargo test live_sandbox_subissues -- --ignored    # re-parent and reorder sub-issues, then restore
cargo test live_sandbox_issue_edits -- --ignored  # title, body, type, labels, assignees, comment
cargo test live_sandbox_create -- --ignored       # create an issue and a sub-issue (closes them after)
cargo test live_sandbox_sprint_add -- --ignored   # add the next sprint, check issues keep theirs (removes it after)
```

## Linux / X11 notes

- On Linux, the app sets `WEBKIT_DISABLE_DMABUF_RENDERER=1` unless you've set it already. This works around blank windows on X11 with NVIDIA drivers, VMs, or remote X.
- Ctrl+R refreshes and Ctrl+Q closes the window. On macOS the shortcuts are ⌘R and ⌘Q.

## Releasing

1. Bump the version in `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`.
2. Push a `vX.Y.Z` tag. `.github/workflows/release.yml` builds a draft release for macOS (universal) and Linux (x86_64 and arm64).
3. macOS signing and notarization run if the `APPLE_*` secrets are set. Without them the app is unsigned and Gatekeeper will warn.
