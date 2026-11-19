# GHBuddy

A desktop app for day-to-day GitHub work, for macOS and Linux (X11):

- **Inbox**: PRs waiting on your review, open PRs you've already reviewed, and your own open PRs, across all repos.
- **Pull requests**: the conversation, the files changed with a diff viewer, and checks. Submit a review (approve, request changes or comment), with line comments added from the diff.
- **Claude review**: Claude Code (`claude`) reviews the PR's description and diff with your own login, and you can paste its review into yours.
- **Actions**: workflow runs per repo and branch, their jobs and logs, with re-run (all jobs or failed jobs only) and cancel.

GHBuddy signs in through the GitHub CLI: run `gh auth login` once. The token stays in the Rust backend and never reaches the webview.

## Install

- **macOS**: download the `.dmg` from [Releases](https://github.com/arshadm/ghbuddy/releases).
- **Linux** (x86_64 or arm64; .deb, .rpm, or AppImage as a fallback):
  ```sh
  curl -fsSL https://raw.githubusercontent.com/arshadm/ghbuddy/main/install.sh | sh
  ```

Requires [`gh`](https://cli.github.com). Claude review also needs [Claude Code](https://claude.com/claude-code).

## Development

See [DEVELOPMENT.md](DEVELOPMENT.md).
