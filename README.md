# GHBuddy

A desktop app for day-to-day GitHub work, for macOS and Linux (X11):

- **Inbox**: PRs waiting on your review, open PRs you've already reviewed, and your own open PRs, across all repos. Each section is broken down by repository, and stacked PRs (based on another open PR's branch) show as a collapsible tree, bottom of the stack (the next to merge) first.
- **Pull requests**: the conversation, the files changed with a diff viewer (⌘F finds text in the file shown), and checks. Submit a review (approve, request changes or comment), with line comments added from the diff.
- **Claude review**: Claude Code (`claude`) reviews the PR's description and diff with your own login, and you can paste its review into yours.
- **Issues**: plan sprints from a GitHub Project. The **Sprints** view lists the current and upcoming sprints and the backlog as sub-issue trees; drag issues between them, under another issue, or into order. The **Board** shows a sprint by Status (moving a card to Done closes the issue), optionally in Epic swimlanes. Open any issue in a side panel to edit it, create issues from a dialog (the **+ New issue…** row at the end of each sprint and the backlog) or inline, add sub-issues in place, filter both views, and close a sprint (the current one, or a finished one) to move its open issues on in one click.
- **Actions**: workflow runs per repo and branch, their jobs and logs, with re-run (all jobs or failed jobs only) and cancel.

GHBuddy signs in through the GitHub CLI: run `gh auth login` once. The token stays in the Rust backend and never reaches the webview.

## Issues and sprints

1. In **Settings → Projects**, tick the GitHub Projects to plan with (from your monitored owners) and pick the one Issues opens on; switch between them with the menu next to the Issues title. A project needs an iteration field for sprints (e.g. "Sprint") and a single-select Status field; GHBuddy works out which Status options mean backlog, to do and done, and you can change them there.
2. Sprints are the project's iteration field on GitHub. **New sprint** (under the upcoming sprints) adds the next one after the last, the same length; editing or removing sprints is done on GitHub.
3. Moving an issue into a sprint sets its Status to Todo; back to the backlog sets Backlog. A parent moves with its open sub-issues (hold ⌥/Alt to move only the parent). Every change has Undo.
4. Changes are written to GitHub straight away; **Refresh** (⌘R / Ctrl+R) picks up changes made elsewhere.
5. Turn on the project's *Item closed* workflow on GitHub so issues closed elsewhere also get Status Done. GHBuddy offers to fix any that don't.

The design is in [docs/specs/issues-and-projects.md](docs/specs/issues-and-projects.md).

## Install

- **macOS**: download the `.dmg` from [Releases](https://github.com/arshadm/ghbuddy/releases).
- **Linux** (x86_64 or arm64; .deb, .rpm, or AppImage as a fallback):
  ```sh
  curl -fsSL https://raw.githubusercontent.com/arshadm/ghbuddy/main/install.sh | sh
  ```

Requires [`gh`](https://cli.github.com). Claude review also needs [Claude Code](https://claude.com/claude-code).

## Development

See [DEVELOPMENT.md](DEVELOPMENT.md).
