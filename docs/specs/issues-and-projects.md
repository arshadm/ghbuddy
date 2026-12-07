# Issues & Projects: Sprints view and Sprint board

Status: **implemented** (all nine steps of §10, 2026-12-04). Written 2026-12-04
against the live `teenygrad` project (org project #2) and GitHub's GraphQL schema
as of that date. Real mouse drags on Linux/X11 still need a manual check.

This spec adds an **Issues** section to GHBuddy built on **GitHub Issues** and
**GitHub Projects (v2)**. It has two views:

1. **Sprints**: the planned sprints and the backlog, with issues shown as a
   tree of sub-issues, and drag and drop to plan.
2. **Board**: the current sprint as columns (Todo, In Progress, In Review,
   Done…), with drag and drop to move work along.

Everything is read from and written to GitHub: GHBuddy keeps no copy of
project data beyond the open window and a few per-project view preferences.

---

## 1. Decisions

These were settled before the spec was written. Each later section follows them.

| # | Question | Decision |
|---|----------|----------|
| D1 | What does dragging between a sprint and the backlog do to **Status**? | **Sync it.** Into a sprint: Status *Backlog* (or empty) becomes *Todo*; other statuses are kept. Back to the backlog: Sprint is cleared and Status set to *Backlog*. The board therefore never needs a Backlog column. |
| D2 | Dragging a **parent** issue | **Moves the parent and its open sub-issues** (the whole open subtree). Holding **Option/Alt** while dropping moves only the parent. See §6.3 for exactly which sub-issues move. |
| D3 | A sub-issue planned in a **different sprint** from its parent | Shown in its own sprint **under a faded, non-draggable copy of its parent** (and grandparents): a "ghost". The parent's real row stays where it is planned. |
| D4 | Version 1 scope | Sprints view, Board, **issue detail panel**, **creating issues**, **re-parenting by drag**, **filters and swimlanes** (by Epic). |
| D5 | Dropping into / out of **Done** on the board | **Closes the issue as completed / reopens it**, and sets Status. An issue closed on GitHub (e.g. by a merged PR) is shown as Done. |
| D6 | A sprint ends with unfinished issues | A **rollover prompt** on the finished sprint ("3 unfinished: move to Sprint 2 ▾"). Nothing moves until clicked. |
| D7 | Managing sprints (add, dates, length) | **GitHub only.** GHBuddy reads the Sprint iteration field and links to the project's settings to add or change sprints. |
| D8 | Which projects | **Picked in Settings** from the projects of the monitored owners. |
| D9 | GitHub refresh | **Manual**, like the rest of the app (Refresh button + "updated n min ago"). GHBuddy's own changes update the screen at once. |

---

## 2. The GitHub model, and how GHBuddy maps it

### 2.1 What teenygrad has (checked 2026-12-04)

- Project **teenygrad #2** (`https://github.com/orgs/teenygrad/projects/2`),
  node id `PVT_kwDOCF3UHc4BukNq`, 84 items, all **issues** from
  `teenygrad/teenygrad`.
- **Sprint**: an *iteration* field, 7-day sprints starting Mondays: Sprint 1
  (7 Dec 2026), Sprint 2 (14 Dec), Sprint 3 (21 Dec), Sprint 4 (28 Dec). No
  completed sprints yet. No item has a sprint yet.
- **Status**: single select: `Backlog`, `Todo`, `In Progress`, `In Review`,
  `Done`. Every item is currently `Backlog`.
- **Issue types** (repository level): `Task`, `Bug`, `Feature`, `Epic`.
  14 Bug, 6 Epic, 37 Feature, 19 Task, 8 without a type.
- **Sub-issues**: 54 items have a parent, 6 are parents (the Epics), and 4
  are three levels deep (Epic › Feature › Task).
- **Labels**: prefixed families: `area/*`, `backend/*`, `priority/*`
  (`high`, `medium`, `low`), `topic/*`. **Priority is a label**, not a field.
- **Project workflows**: *Auto-add sub-issues to project* is **on**. *Item
  closed* (sets Status Done), *Auto-close issue* (closes on Done), *Item added*,
  *PR linked*, *PR merged* are all **off**. So GHBuddy must set Status itself when
  it closes or reopens (D5), and an issue closed by a merged PR stays at its old
  Status on GitHub (§6.6).
- Views on GitHub: Backlog (table), Current sprint (board), Next sprint (table),
  All open (table), Roadmap. GHBuddy does not read or change GitHub's views.
- The `gh` token has the **`project`** and **`repo`** scopes, which is enough
  for every read and write below.

### 2.2 Concepts

| GHBuddy term | GitHub thing | Notes |
|---|---|---|
| Project | `ProjectV2` (org- or user-owned) | Identified by owner login + number. |
| Item | `ProjectV2Item` | An issue's membership in a project, holding its field values. Pull requests and draft issues in the project are **ignored** in v1 (counted in a footnote, §4.2). |
| Sprint | A value of the project's **iteration field** | Field chosen per project; defaults to the first `ITERATION` field (teenygrad: "Sprint"). |
| Backlog | Items with **no sprint**, open | Closed items with no sprint are hidden unless "Show closed" is on. |
| Status | The project's **single-select field named "Status"** | Field chosen per project; the default is the field named `Status`. |
| Status roles | Which Status options mean *backlog*, *todo* (where new sprint work starts) and *done* | Detected by name (§2.3) and changeable in Settings. |
| Parent / sub-issue | `Issue.parent`, `Issue.subIssues` | GitHub's native sub-issues (not task lists). Up to 8 levels, ordered by GitHub. |
| Type | `Issue.issueType` | Repository issue types; colour from GitHub. |
| Priority | A label with the project's priority prefix | Default prefix `priority/`; the label suffix is the priority (`high` › `medium` › `low`, else alphabetical). |
| Epic (for swimlanes) | The issue's **top-most ancestor whose type is `Epic`** | Configurable type name; issues with none go in "No epic". |

### 2.3 Status roles, detected by name

For the chosen Status field, looking at its options in order:

- **backlog** = the first option matching `/backlog/i`; none is allowed (then
  "back to backlog" only clears the sprint).
- **todo** = the first option matching `/^(to ?do|ready|planned)$/i`, else the
  first option that is not *backlog* or *done*.
- **done** = the first option matching `/^(done|complete(d)?|closed)$/i`, else
  the last option.

teenygrad: backlog = `Backlog`, todo = `Todo`, done = `Done`. Settings shows the
detected roles and lets them be changed (§4.7).

### 2.4 Which sprint is "current"

Using the **local** date (not UTC), an iteration with `startDate` *s* and
`duration` *d* days covers *s* ≤ today < *s + d*.

- **Current** = the iteration covering today.
- **Upcoming** = iterations starting after today, by date.
- **Past** = completed iterations (`completedIterations`) and any iteration
  that ended before today.
- If none covers today (a gap, or before the first sprint, as teenygrad is
  until 7 Dec), the board shows the **next upcoming** sprint, labelled
  "Starts Mon 7 Dec". If there is no upcoming one either, it shows the
  **most recent past** sprint.

---

## 3. Where it lives in the app

1. A new nav item **Issues** (`/issues`) between *Inbox* and *Actions*, icon
   `icon-[lucide--square-kanban]` (check the name exists in
   `@iconify-json/lucide`; fall back to `kanban`).
2. The page header (the existing `PageHeader`) carries:
   - a **project switcher** next to the title (a dropdown of the projects
     ticked in Settings, by title, "owner #n" added when titles clash). It
     opens on the **default project** at launch (picked in Settings →
     Projects, else the first ticked); a switch lasts until GHBuddy quits;
   - **tabs**: `Sprints` | `Board` (remembered per project);
   - the labelled **Refresh** button with "updated n min ago";
   - **Open on GitHub** (opens the project's URL).
3. Under the header: the **filter bar** (§4.6), shared by both tabs.
4. To the right, the **issue detail panel** (§4.3) when an issue is selected,
   resizable, its width remembered (like the PR page's side panel). ⌘⇧B hides
   and shows it, as on the PR page.
5. With no project ticked in Settings, the page shows an empty state: "Pick
   the projects to plan with in Settings → Projects" with a button to go there.

---

## 4. The views in detail

### 4.1 Sprints view

```
┌ Filters: [Search #/title…] [Type ▾] [Labels ▾] [Assignee ▾] [Priority ▾] [☐ Show closed] ┐
│                                                                                          │
│ ▾ Sprint 1   Current · 7–13 Dec          12 issues · 3 done  ▓▓▓░░░░░░  [+ New issue]    │
│   ▸ ◆ #4  Epic: KV cache                          ⋯ faded (ghost: planned in Backlog)    │
│       ● #41 Paged allocator           Feature  area/kvcache  ●high   @arshadm  In Prog.  │
│         ● #57 Free-list reuse         Task                           @arshadm  Todo      │
│   ● #63 Fix NaN in softmax            Bug      area/kernels  ●high             Todo      │
│                                                                                          │
│ ▸ Sprint 2   14–20 Dec                     8 issues           [+ New issue]              │
│ ▸ Sprint 3   21–27 Dec                     0 issues                                      │
│ ▸ Sprint 4   28 Dec–3 Jan                  0 issues                                      │
│   Only 3 sprints ahead · Add sprints on GitHub ↗                                         │
│                                                                                          │
│ ▾ Backlog                                  64 issues          [+ New issue]              │
│   ▾ ◆ #4  Epic: KV cache              Epic                                    2/9 ▓░░    │
│       ● #40 Eviction policy           Feature  …                                         │
│       …                                                                                  │
│                                                                                          │
│ ▸ Past sprints (0)                                                                       │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

**Sections, top to bottom**

1. The **current** sprint (or, before the first sprint, the next upcoming),
   expanded.
2. The **upcoming** sprints in date order. Expanded/collapsed state per sprint
   is remembered per project; by default the first two are open.
3. A hint when fewer than **2 upcoming sprints** remain: "Only N sprints ahead
   · Add sprints on GitHub ↗", linking to the project's settings
   (`<project url>/settings`) (D7).
4. **Backlog**, expanded.
5. **Past sprints**, collapsed, newest first; the three most recent are listed,
   with "Show older" for the rest. A past sprint with open issues shows the
   rollover prompt (§6.5).

**Section header**: chevron, sprint title, "Current" badge or the dates
("7–13 Dec"), count of issues *planned in it* (ghosts do not count), count
closed, a progress bar (closed / planned), and **+ New issue** (§4.4). The
whole header is a drop target (drop = add at the end, top level).

**Rows**

- Indented 16 px per level. A chevron when the row has sub-issues *shown in
  this section*; collapsing is remembered per project.
- Left to right: **type mark** (coloured dot or ◆ for Epic, GitHub's type
  colour), **#number**, **title** (truncates first), **labels** except
  priority (at most 3 chips, then "+2"), **priority** chip, **assignee**
  avatars, **Status** (a muted chip; shows only in sprint sections, since it
  is always Backlog in the backlog), **sub-issue progress** ("2/9" + mini bar)
  when the issue has sub-issues, and **linked PR** icons (open/merged state,
  clicking opens the PR in GHBuddy's PR page).
- **Closed** issues: title struck through and muted, a ✓ in place of the type
  mark. They are hidden, in sprints and the backlog, unless **Show closed
  issues** is on. Sprint headers still count them ("4 issues · 1 done"), and a
  section whose issues are all closed says so, with a **Show closed** link.
- **Ghost rows** (D3): an ancestor not planned in this section, drawn at 50%
  opacity with a small "in Backlog" / "in Sprint 3" note. Not draggable,
  not a drop target for "make sub-issue", but clicking it selects the real
  issue (opens the detail panel). Hovering shows "Planned in Backlog".
- Click a row: select it and open the detail panel. Double-click: open on
  GitHub. Right-click: context menu (§4.5).

**Order**

- **Top-level rows** in a section follow the project's own item order
  (`POSITION`, what GitHub's views use when unsorted).
- **Sub-issues** under a parent follow GitHub's sub-issue order for that parent.
- Ghost groups sit where their first real descendant would sit.

**Keyboard**: ↑/↓ move the selection through visible rows (ghosts included),
←/→ collapse/expand, Enter opens the detail panel, `m` opens "Move to…",
`n` new issue in the selected row's section, `s` new sub-issue under the selected
row. Arrow keys are ignored while typing in a text field.

### 4.2 Board view

```
┌ Sprint 1 ▾  Current · 7–13 Dec · ends in 4 days     Swimlanes: [None | Epic]  ┐
│ Todo (5)          In Progress (3)    In Review (2)      Done (3)              │
│ ┌──────────────┐  ┌──────────────┐  ┌──────────────┐   ┌──────────────┐       │
│ │● #63 Fix NaN │  │● #41 Paged   │  │● #52 Quant   │   │✓ #38 …       │       │
│ │  in softmax  │  │  allocator   │  │  int8 GEMM   │   │              │       │
│ │ Bug ●high    │  │ ◆ KV cache   │  │ ⤷ PR #210 ✓  │   │              │       │
│ │        @ars  │  │ 1/3    @ars  │  │        @ars  │   │              │       │
│ └──────────────┘  └──────────────┘  └──────────────┘   └──────────────┘       │
└───────────────────────────────────────────────────────────────────────────────┘
```

1. **Which sprint**: a dropdown in the board header listing past (recent 3),
   current and upcoming sprints; defaults per §2.4. Shows "Current · 7–13 Dec ·
   ends in 4 days" or "Starts Mon 7 Dec".
2. **Columns** = the Status options **in the field's order, without the
   backlog option** (D1). teenygrad: Todo, In Progress, In Review, Done. Column
   header: name and count.
3. Items in the sprint with **no Status**, or Status **Backlog** (possible when
   changed on GitHub), appear in the **todo** column with a small "No status" /
   "Backlog" chip, so nothing is hidden.
4. **Cards**: type mark, #number, title (up to 3 lines), priority chip, labels
   (up to 2), the issue's **Epic** (§2.2) as a small "◆ KV cache" line, a
   **parent** line "⤷ #41 Paged allocator" when the parent is not the Epic,
   sub-issue progress, linked PR icons, assignee avatars. Closed issues in Done
   show ✓.
5. **Hierarchy on the board** is flat: every issue planned in the sprint is a
   card, parents included; the Epic/parent lines give context.
6. **Order within a column** follows the project item order. Dragging within a
   column reorders (`updateProjectV2ItemPosition`).
7. **Swimlanes** (D4): `None` | `Epic`. With `Epic`, rows are lanes, one per
   Epic that has cards in the sprint (lane header: "◆ #4 KV cache · 2/5 done"),
   then "No epic". Lanes collapse; state is remembered per project.
   Dragging between lanes is **not** allowed (it would mean re-parenting): the
   drop indicator only appears in the card's own lane.
8. Footnote under the board when the sprint has pull requests or draft
   issues: "2 pull requests and 1 draft in this sprint aren't shown."

### 4.3 Issue detail panel

Opens on the right for the selected issue (from either view). Sections, top to
bottom:

1. **Header**: type selector (repository issue types; `updateIssueIssueType`),
   `#number` link (opens on GitHub), state badge (Open / Closed · completed /
   Closed · not planned) with **Close ▾ / Reopen** (close as completed or not
   planned; also sets Status per §6.4), and ✕.
2. **Title**: editable in place (Enter saves, Esc cancels; `updateIssue`).
3. **Planning**: **Sprint** dropdown (Backlog + sprints; same rules as a drag,
   §6.2) and **Status** dropdown (same rules as a board drag, §6.4).
4. **Labels**: chips with ✕, and "+" opening a filterable picker of the
   repository's labels grouped by prefix (`area/`, `backend/`, `priority/`,
   `topic/`, other). Picking a `priority/*` label removes the issue's other
   `priority/*` label (one priority at a time).
5. **Assignees**: avatars with ✕, "+" opening a picker of the repository's
   assignable users (`Repository.assignableUsers`), "Assign me" shortcut.
6. **Parent**: "⤷ #4 Epic: KV cache" (click selects it), with **Change…** (a
   search picker of open issues in the project) and **Remove** (makes it
   top level). Same operations as §6.7.
7. **Sub-issues**: GitHub's order, each with state, title, sprint and status;
   progress "2 of 9 done"; drag to reorder (`reprioritizeSubIssue`); **Add
   sub-issue** (quick create, §4.4) and **Add existing…** (picker).
8. **Linked pull requests** (`closedByPullRequestsReferences`): state icon,
   title, "Open in GHBuddy" (goes to `/pr?repo=…&number=…`).
9. **Description**: rendered Markdown (existing `markdown.ts`, so it is
   sanitised). **Edit** switches to a Markdown textarea with Save / Cancel
   (`updateIssue` body).
10. **Comments**: oldest first, rendered Markdown, author and time; a box to
    add a comment (`addComment`, ⌘Enter). Loading is lazy (only when the panel
    opens) and paged ("Show 20 earlier").

The panel loads the issue's full detail with one query when opened (§7.3) and
updates the row/card in the views as edits succeed.

### 4.4 Creating issues

**New issue dialog**: each open current/upcoming sprint and the backlog ends
with a **+ New issue…** row. Clicking it opens a dialog with title,
description (Markdown), repository (when the project has more than one),
type (default `Feature`), sprint (the clicked section; any current or
upcoming sprint or the backlog), priority (labels with the priority prefix,
one at most), other labels and assignees ("Assign me"). **⌘Enter** or
**Create issue** creates it (one `createIssue` with body, labels and
assignees), **⇧⌘Enter** also opens it in the detail panel, **Esc** cancels;
**Create more** keeps the dialog open, cleared, for the next. The dialog
closes at once; the issue then goes through the same steps as quick create
(spinner row, add to project, sprint, Status, place at the top).

**Quick create** (inline):

1. **+ New issue** in a sprint or backlog header adds an input row at the top
   of that section; **Add sub-issue** (row menu, `s`, or the detail panel)
   adds it indented under the parent.
2. The row has: title input (focused), **type** dropdown (default: `Task` for
   a sub-issue, `Feature` at top level; teenygrad's names, else the first
   type), and the **repository** shown as text when the project has more than
   one (default per §4.7).
3. **Enter** creates and leaves a fresh input row for the next issue; **Esc**
   cancels; **⌘Enter** creates and opens it in the detail panel to add a
   description, labels, etc.
4. The new row appears immediately with a spinner, and settles once GitHub
   answers (§8.1).

**What creating does** (in order, §7.4):

1. `createIssue` with `repositoryId`, `title`, `issueTypeId`, and
   `parentIssueId` for a sub-issue.
2. `addProjectV2ItemById` to put it in the project. It is **not**
   idempotent: when the *Auto-add sub-issues* workflow (or a repository
   auto-add) has already added the issue, GitHub answers "Content already
   exists in this project". Treat that error as success and find the item
   (checked 2026-12-04 on the sandbox project).
3. Set **Sprint** (when created in a sprint) and **Status**: *todo* in a
   sprint, *backlog* in the backlog.
4. Place it: top level, at the top of the section
   (`updateProjectV2ItemPosition` with `afterId` = the item above it, or
   none for the very top); sub-issues go last under their parent (GitHub's
   default).

### 4.5 Row and card context menu

Built at open time, like the file navigator's menu. Items:

- **Open details** · **Open on GitHub** · **Copy link**
- **Move to ▸** Current sprint / each upcoming sprint / Backlog: the
  keyboard- and mouse-friendly equivalent of a drag, same rules (§6.2,
  §6.3). For a parent: "Move with sub-issues" (default) and "Move only #4".
- **Status ▸** (each option): same rules as a board drag (§6.4).
- **Add sub-issue** · **Make top level** (when it has a parent).
- **Close as completed** / **Close as not planned** / **Reopen**.

### 4.6 Filters

The filter bar is shared by both tabs and remembered per project.

| Filter | Values | Matches |
|---|---|---|
| Search | text | `#123`, or words in the title (case-insensitive, all words) |
| Type | multi-select of issue types + "No type" | `issueType` |
| Labels | multi-select, grouped by prefix | issue has **all** the picked labels |
| Assignee | Anyone · Me · Unassigned · a person | `assignees` |
| Priority | multi-select of the `priority/*` suffixes + "None" | priority label |
| Show closed | toggle (Sprints view only) | closed issues in the backlog and in sprints |

- **In the Sprints view**, a row is shown when it matches; its non-matching
  **ancestors** are shown as ghosts for context (the same look as D3), and
  its non-matching descendants are hidden. Section counts show "4 of 12".
- **On the board**, only matching cards show; column counts show "2 of 5".
- An active filter shows a "Filtered · Clear" chip at the right of the bar,
  so a filtered view is never mistaken for an empty one.
- Dragging works in a filtered view; a subtree move (D2) still moves the
  *hidden* open sub-issues, and the toast says so (§6.3).

### 4.7 Settings → Projects

A new **Projects** accordion section in Settings (closed by default, like
"Monitored owners"):

1. Lists the open projects of every **monitored owner** (orgs and users),
   loaded on opening the section: "teenygrad #2 · teenygrad · 84 items".
   Each has a checkbox to show it in Issues. The list is fetched on demand,
   not on app start.
2. Each ticked project expands to its options:
   - **Sprint field**: dropdown of the project's iteration fields (default:
     the first).
   - **Status field**: dropdown of its single-select fields (default:
     `Status`).
   - **Status roles**: backlog / todo / done dropdowns of that field's
     options, pre-filled by §2.3.
   - **Epic type**: dropdown of issue types (default `Epic`), used for
     swimlanes and the card's Epic line.
   - **Priority label prefix**: text (default `priority/`).
   - **Default repository** for new issues: dropdown of the repositories its
     items come from (default: the most common).
3. A note under the section: "Turning on GitHub's *Item closed* workflow for
   this project keeps Status in step when PRs close issues. Open project
   workflows ↗" (links to `<project url>/workflows`).

---

## 5. State kept by GHBuddy

Saved with the existing settings store (`settings.json`, `saveSetting`):

```ts
/** Projects shown in Issues, in switcher order. Key: "owner/number", e.g. "teenygrad/2". */
projects: string[];
/** The project Issues opens on at launch (else the first in `projects`). */
defaultProject: string | null;
/** Project titles by key, for the switcher. */
projectTitles: Record<string, string>;
/** Per-project options and view state. */
projectPrefs: Record<string, ProjectPrefs>;
/** Issue detail panel width (px). */
issuePanelWidth: number; // default 420

type ProjectPrefs = {
	sprintFieldId?: string;      // node ids; unset = auto (§2.2)
	statusFieldId?: string;
	roles?: { backlog?: string | null; todo?: string; done?: string }; // option ids
	epicType?: string;           // type name, default "Epic"
	priorityPrefix?: string;     // default "priority/"
	defaultRepo?: string;        // "owner/name"
	tab?: 'sprints' | 'board';
	boardSprint?: string | null; // iteration id; null = automatic (§2.4)
	swimlanes?: 'none' | 'epic';
	collapsed?: string[];        // "sprint:<iterationId>", "backlog", "past", "row:<itemId>@<section>", "lane:<issueId>"
	filters?: Filters;
};
```

Nothing about issues themselves is stored. A refresh always re-reads GitHub.

---

## 6. Behaviour rules

All moves are expressed as a small list of **operations** planned by pure
functions (§9.2), applied optimistically, then sent to GitHub (§8).

### 6.1 Operations

| Op | GitHub mutation |
|---|---|
| `setSprint(item, iterationId)` | `updateProjectV2ItemFieldValue` `{ iterationId }` |
| `clearSprint(item)` | `clearProjectV2ItemFieldValue` (Sprint field) |
| `setStatus(item, optionId)` | `updateProjectV2ItemFieldValue` `{ singleSelectOptionId }` |
| `clearStatus(item)` | `clearProjectV2ItemFieldValue` (Status field) (only for undo) |
| `position(item, afterItem \| null)` | `updateProjectV2ItemPosition` |
| `close(issue, reason)` | `closeIssue` `{ stateReason: COMPLETED \| NOT_PLANNED }` |
| `reopen(issue)` | `reopenIssue` |
| `setParent(child, parent)` | `addSubIssue` `{ issueId: parent, subIssueId: child, replaceParent: true }` |
| `removeParent(child, parent)` | `removeSubIssue` `{ issueId: parent, subIssueId: child }` |
| `reorderSub(parent, child, after \| before)` | `reprioritizeSubIssue` |

### 6.2 Moving one issue between sections (Sprints view, menu, detail panel)

Let *from* and *to* be Backlog or a sprint.

| From → To | Operations |
|---|---|
| Backlog → Sprint X | `setSprint(X)`; if Status is *backlog* or empty → `setStatus(todo)` |
| Sprint X → Sprint Y | `setSprint(Y)` (Status kept) |
| Sprint X → Backlog | `clearSprint`; `setStatus(backlog)` (skipped if the project has no backlog role) |
| Same section | position only (§6.2.1) |

Rules:

- **Closed issues** may move between sprints (no state change) but **cannot be
  dropped on Backlog**. The drop indicator shows "not allowed" with the
  tooltip "Reopen it to put it back in the backlog".
- Dropping onto a **past** sprint is allowed (for tidying up) and does nothing
  else special.

#### 6.2.1 Position

- Dropped **between two top-level rows**: `position(item, rowAbove)`, where
  *rowAbove* is the nearest **real top-level row** above the drop point in
  that section (ghost groups are skipped), or `null` for the top of the
  section, in which case GHBuddy uses the last top-level item of the
  *previous* section if the global order needs an anchor (see note).
- Note: GitHub has **one item order per project**. GHBuddy uses it for the
  order within each section, so moving an item also changes where it appears
  in GitHub's position-sorted views. That's expected, and it means the order
  you set in GHBuddy is the order teammates see on GitHub.

### 6.3 Moving a parent (D2)

When the dragged issue has sub-issues:

1. **Default (no modifier)**: move the issue and every descendant that is
   **open** and **currently in the same section the parent is being dragged
   from**. Descendants already planned elsewhere (another sprint, or the
   backlog when dragging from a sprint) **stay where they are**, as do closed
   ones. Each moved descendant gets the §6.2 operations for its own
   *from → to*.
2. **Option/Alt held at drop**: move only the parent.
3. Descendants hidden by filters or collapsed rows **are included** in (1).
4. While dragging, the drag preview says "#4 + 5 sub-issues" (or "#4 only"
   with Alt). After the drop, the toast says e.g. "Moved #4 and 5 sub-issues
   to Sprint 2 · 2 already in Sprint 1 stayed · Undo".
5. **Rollover and the menu** use the same rule: "Move to ▸" has both choices.

### 6.4 Board moves and Done (D5)

Dropping a card from column *A* to column *B* (both in the same sprint):

| Case | Operations |
|---|---|
| *B* is not *done*, *A* is not *done* | `setStatus(B)` |
| *B* is *done* (issue open) | `setStatus(done)`, `close(COMPLETED)` |
| *A* is *done*, *B* is not (issue closed) | `reopen`, `setStatus(B)` |
| *B* is *done*, issue already closed | `setStatus(done)` |

Order on the board: within a column, `position(item, cardAbove)`, where
*cardAbove* is the card above the drop point in that column. Cards are
ordered by the global item order, so this places it right after that card.

**Status from the detail panel or menu** uses the same table. **Closing or
reopening** from the panel or menu: closing always sets Status *done*;
reopening sets Status *todo* if the item is in a sprint, *backlog* if not.

### 6.5 Rollover (D6)

1. **Close sprint**: the **current** sprint, and a **past** sprint with open
   issues, show in their header: "3 open (or unfinished) · **Close sprint →
   Sprint 2 ▾**". The default target is the current sprint, else the next
   upcoming one, never the sprint being closed (so closing the current sprint
   early targets the next); the ▾ lists the other sprints and Backlog.
   Closing changes nothing on GitHub's sprint dates: sprints still start and
   end by date, so a closed current sprint stays current (and empty) until
   its end date.
2. Clicking it moves the sprint's **open** issues (including open
   sub-issues, under the §6.3 rule applied to each top-level open issue) to the
   target: `setSprint(target)` and Status kept, or §6.2's Backlog rule.
   Closed issues stay as the sprint's record.
3. One toast for the batch ("Closed Sprint 1: moved 3 open issues to
   Sprint 2") with **Undo**.
4. The **board** shows the same button in its header for the current or a
   past sprint.
5. Nothing happens automatically, ever.

### 6.6 Issues closed or reopened outside GHBuddy

Because the *Item closed* workflow is off in teenygrad, an issue closed by a
merged PR keeps Status *In Review* on GitHub.

- **Display**: a closed issue is always shown as **Done**: in the board's done
  column, with a small "Status on GitHub: In Review" note on the card. An open
  issue whose Status is *done* shows in Done with an "Open" chip.
- **Fixing GitHub's data**: when the loaded project has such mismatches, a
  thin banner above the view says "3 closed issues still have an old Status
  on GitHub · **Set to Done**". It sets Status *done* on those items only on
  click. The banner links to the workflows page (§4.7 note) to fix it at
  the source.

### 6.7 Re-parenting by drag (D4)

Each row has three drop zones, decided by the pointer's vertical position on
the row:

```
 ┌────────────────────────────────────┐  top 25%    → insert BEFORE this row (sibling)
 │ ● #41 Paged allocator              │  middle 50% → make SUB-ISSUE of this row
 └────────────────────────────────────┘  bottom 25% → insert AFTER this row (sibling)
```

1. **Onto** a row (middle): the dragged issue becomes a **sub-issue** of that
   row: `setParent(child, target)`, added last. The row gets an accent
   outline and the label "Make sub-issue of #41". If the target is in another
   section, the §6.2 section move also applies (the child joins the target's
   section). **Ghost rows** are not "onto" targets (the parent is planned
   elsewhere; use the detail panel to pick it).
2. **Before / after** a row: the dragged issue becomes a **sibling** of that
   row, so it takes **the row's parent**:
   - same parent as before → only reorder (`reorderSub` for sub-issues,
     `position` for top-level);
   - different parent → `setParent(child, rowParent)` + `reorderSub`, or,
     when the row is top level, `removeParent(child, oldParent)` + `position`.
   The insertion line is drawn **indented to that level**, with a label when
   the parent would change: "Sub-issue of #4 · Sprint 1" or "Top level ·
   Backlog".
3. **Section header**: top level, at the end of the section. Dropping an
   issue that has a parent there **keeps its parent** (it's a section move,
   not a re-parent); to make it top level, use **Make top level** or drop it
   between top-level rows.
4. **Not allowed**: onto itself or any of its descendants (no cycles); onto a
   closed issue as parent (GitHub allows it, but it's almost always a
   mistake: shown as not allowed with a tooltip). The board never re-parents.
5. Re-parenting a parent moves its whole subtree under the new parent; the
   section rule (§6.3) applies to the section move, if any.

### 6.8 Undo

Every drag, menu move, rollover, Status change and re-parent shows a toast
(bottom right, 8 s) with **Undo**. Undo applies the **inverse operations** in
reverse order, computed when the action was planned from the state before it
(e.g. `setSprint(Y)` ⟵ `setSprint(X)` or `clearSprint`; `close` ⟵ `reopen`;
`setParent(new)` ⟵ `setParent(old)` or `removeParent`). Only the most recent
action can be undone. Creating issues and editing text are not undoable here.

---

### 6.8 New sprint

1. Under the upcoming sprints, a **New sprint** row (with "Only N sprints
   ahead" when fewer than two are left). Clicking it asks "Add **Sprint 5** ·
   4–10 Jan to the project on GitHub?" with **Add sprint** / **Cancel**.
2. The new sprint follows the **last** sprint: it starts the day after that
   one ends, has the same length, and its title counts on from the last
   title's number ("Sprint 4" → "Sprint 5"; else "Sprint N+1"). With no
   sprints yet: "Sprint 1" from today, at the field's default length.
3. `sprint_add` reads the iteration field fresh, then `updateProjectV2Field`
   with the whole `iterationConfiguration`: every existing sprint (completed
   ones too) sent back **with its id**, so issues keep their sprint, plus the
   new one. It fails if GitHub's answer is missing any sprint that was sent.
   Verified on the sandbox (`live_sandbox_sprint_add`).
4. A toast "Added Sprint 5 (4–10 Jan)". Not undoable from GHBuddy (remove a
   sprint in the project's settings on GitHub).

## 7. GitHub API

All calls go through the existing `GitHub` state in `src-tauri/src/github.rs`
(`graphql` for reads, `mutate` for writes, token refresh on 401). A new Rust
module `src-tauri/src/projects.rs` holds the queries and commands.

### 7.1 Listing projects (Settings)

For each monitored owner (try `organization`, fall back to `user`):

```graphql
query($login: String!) {
  organization(login: $login) {
    projectsV2(first: 50, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes { id number title url closed items { totalCount } }
    }
  }
}
```

Closed projects are hidden.

### 7.2 Loading a project

Two queries, the second paged.

**(a) Project and fields** (once per load):

```graphql
query($login: String!, $number: Int!) {
  organization(login: $login) {          # or user(login:)
    projectV2(number: $number) {
      id title url
      fields(first: 50) { nodes {
        __typename
        ... on ProjectV2FieldCommon { id name dataType }
        ... on ProjectV2SingleSelectField { options { id name color } }
        ... on ProjectV2IterationField { configuration {
          duration startDay
          iterations { id title startDate duration }
          completedIterations { id title startDate duration } } }
      } }
    }
  }
}
```

**(b) Items** (100 per page, `after` cursor, until `hasNextPage` is false;
archived items are excluded by default):

```graphql
query($id: ID!, $after: String) {
  node(id: $id) { ... on ProjectV2 {
    items(first: 100, after: $after, orderBy: {field: POSITION, direction: ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id type
        fieldValues(first: 20) { nodes {
          __typename
          ... on ProjectV2ItemFieldIterationValue { iterationId field { ... on ProjectV2FieldCommon { id } } }
          ... on ProjectV2ItemFieldSingleSelectValue { optionId field { ... on ProjectV2FieldCommon { id } } }
        } }
        content {
          __typename
          ... on Issue {
            id number title url state stateReason updatedAt
            repository { id nameWithOwner }
            issueType { id name color }
            labels(first: 20) { nodes { id name color } }
            assignees(first: 10) { nodes { login avatarUrl } }
            parent { id number title url state issueType { name color } repository { nameWithOwner } }
            subIssues(first: 100) { nodes { id } }
            subIssuesSummary { total completed }
            closedByPullRequestsReferences(first: 5, includeClosedPrs: true) {
              nodes { number url state isDraft repository { nameWithOwner } }
            }
          }
        }
      }
    }
  } }
}
```

- `subIssues { id }` gives each parent's **child order** (for §4.1 ordering
  and §6.7). Children that are not in the project are ignored in trees but
  still counted by `subIssuesSummary`.
- `parent` is fetched inline so a parent that is **not in the project** can
  still be drawn as a ghost (marked "not in this project", not selectable as
  a project item; clicking opens it on GitHub). Grandparents outside the
  project are not fetched; the chain stops there.
- teenygrad (84 items) is one page. A 1,000-item project is 10 pages; GHBuddy
  shows a "Loading 300 of 1,000…" progress line and renders once all pages
  arrive (trees need every item). Above **3,000** items, the load stops and
  says so (v1 limit).
- The repository's **labels**, **issue types** and **assignable users** are
  loaded lazily the first time a picker or quick-create needs them, per
  repository, and cached for the page's lifetime.

### 7.3 Issue detail (panel)

```graphql
query($id: ID!, $comments: Int = 20) {
  node(id: $id) { ... on Issue {
    id number title url state stateReason body createdAt author { login avatarUrl }
    issueType { id name color }
    labels(first: 50) { nodes { id name color } }
    assignees(first: 20) { nodes { id login avatarUrl } }
    parent { id number title url }
    subIssues(first: 100) { nodes { id number title url state issueType { name color }
      projectItems(first: 10) { nodes { id project { id } } } } }
    closedByPullRequestsReferences(first: 10, includeClosedPrs: true) { nodes { number title url state isDraft repository { nameWithOwner } } }
    comments(last: $comments) { totalCount pageInfo { hasPreviousPage startCursor }
      nodes { id body createdAt author { login avatarUrl } } }
  } }
}
```

### 7.4 Writes

| Command (Rust) | Mutation(s) |
|---|---|
| `project_apply(project_id, ops)` | The §6.1 ops for one user action, sent as **one GraphQL request with aliased mutations** (`m0: …, m1: …`), at most 50 per request, in order. Returns per-op success/failure. |
| `issue_create(repo_id, title, type_id, parent_id?)` | `createIssue` |
| `project_add_item(project_id, content_id)` | `addProjectV2ItemById` (returns the item id; "Content already exists" means it was auto-added: look the item up) |
| `issue_update(id, title?, body?)` | `updateIssue` |
| `issue_set_type(id, type_id)` | `updateIssueIssueType` |
| `issue_labels(id, add[], remove[])` | `addLabelsToLabelable` / `removeLabelsFromLabelable` |
| `issue_assignees(id, add[], remove[])` | `addAssigneesToAssignable` / `removeAssigneesFromAssignable` |
| `issue_comment(id, body)` | `addComment` |

- GraphQL runs aliased mutations in the order given, which `project_apply`
  relies on (e.g. `reopen` before `setStatus`).
- GitHub **keeps running later aliases after one fails** (checked
  2026-12-04: `m0` ok, `m1` bad id, `m2` still applied). So `project_apply`
  returns a result **per op**, and the UI rolls back exactly the ops that
  failed (§8.2).
- GitHub's secondary rate limit for content-changing requests is roughly 80
  per minute; a 50-op batch counts as one request. Rollover of very large
  sprints splits into several requests.
- All ids passed to GraphQL are validated as GitHub node ids
  (`^[A-Za-z0-9_=-]+$`), like `sha()` today.

---

## 8. Updating the screen

### 8.1 Optimistic updates

1. A user action is planned into ops (§9.2) along with their inverses.
2. The ops are applied to the in-memory project model **at once**, so the row
   or card moves immediately and shows a subtle "saving" dot.
3. `project_apply` sends them. On success the dot goes away and the Undo toast
   appears. On partial failure, see §8.2.
4. Quick-created issues show a temporary row (spinner, negative id) replaced by
   the real one when `createIssue` and `addProjectV2ItemById` return.
5. **No full reload** after GitHub's own changes are applied: GHBuddy trusts
   its model until the next **Refresh** (D9). Refresh keeps the selection,
   scroll position and collapsed state.

### 8.2 Errors

- If any op in a batch fails, **exactly the failed ops** are rolled back
  locally (their inverses applied to the model, in reverse order), since
  GitHub applied the others (§7.4). A toast shows the GitHub error and how
  many changes were made: "Couldn't finish: Resource not accessible (1 of 2
  changes were made)". It offers **Undo those** for the ops that succeeded.
- If the request fails as a whole (network, auth), every op is rolled back.
- A write rejected because the item was deleted or archived on GitHub shows
  "This item changed on GitHub. Refresh to see it" with a Refresh button.
- GitHub has no conditional writes, so two people moving the same issue is
  last-write-wins, which is what GitHub's own UI does too.

---

## 9. Frontend structure

### 9.1 Files

```
src/lib/project/
  types.ts           Project, Field, Iteration, Item, IssueRef, Filters, Op …
  sprints.ts         classify iterations (past/current/upcoming), board default (§2.4)
  roles.ts           detect status roles (§2.3), priority from labels, epic of an issue
  tree.ts            build each section's forest: real rows, ghosts, order (§4.1)
  filter.ts          match items; keep ancestors as ghosts (§4.6)
  plan.ts            plan ops + inverses for: section move (§6.2/6.3), board move (§6.4),
                     rollover (§6.5), re-parent drop (§6.7), close/reopen; validity checks
  apply.ts           apply ops to the model (used for optimistic updates and rollback)
  session.svelte.ts  ProjectSession: load/refresh, run(action) = plan → apply → send → undo
  *.test.ts          unit tests for every module above
src/lib/components/issues/
  SprintsView.svelte   SprintSection.svelte   IssueRow.svelte   QuickCreate.svelte
  BoardView.svelte     BoardColumn.svelte     BoardCard.svelte
  IssuePanel.svelte    LabelPicker.svelte     AssigneePicker.svelte  IssuePicker.svelte
  FilterBar.svelte     UndoToast.svelte
src/routes/issues/+page.svelte
src-tauri/src/projects.rs
```

### 9.2 Pure functions (the heart of it, all unit-tested)

```ts
classifySprints(field, today): { current?, upcoming[], past[] }
boardSprint(field, today, saved): Iteration | undefined
detectRoles(statusField): { backlog?: string; todo: string; done: string }

buildSections(model, filters): Section[]
  // Section = { key, kind: 'sprint'|'backlog', iteration?, rows: Row[], counts }
  // Row = { item | ghost, depth, hasChildren, collapsedKey }

planSectionMove(model, itemId, to: SectionKey, opts: { onlyParent: boolean, after?: itemId|null }): Plan
planBoardMove(model, itemId, toOptionId, afterItemId|null): Plan
planRollover(model, fromIterationId, to: SectionKey): Plan
planDrop(model, dragId, target: { rowId, zone: 'before'|'onto'|'after' } | { section }, alt): Plan | { invalid: string }
planClose(model, itemId, reason) / planReopen(model, itemId): Plan
  // Plan = { ops: Op[], inverse: Op[], summary: string }   (summary → toast text)
```

Tests must cover at least: every row of the §6.2 and §6.4 tables; §6.3 with
descendants in the same, other, and closed states and hidden by a filter;
ghosts for 1-, 2- and 3-level chains split across sections; parents outside
the project; ordering of top-level rows and sub-issues; cycle rejection;
filters keeping ancestors; §2.4 on sprint boundaries, gaps and before the
first sprint (with a fixed "today" and a non-UTC time zone); inverse plans
restoring the original model exactly (apply plan then inverse = identity).

### 9.3 Drag and drop

- Same mechanism as the inbox (HTML5 drag events with a shared
  `drag.svelte.ts`-style state for what is being dragged and from where), so
  it behaves the same on macOS and Linux/X11.
- A single drop-indicator element per view, positioned from the hovered row's
  rectangle and the zone (§6.7), avoiding per-row indicator markup (the same
  lesson as the diff view's single "+" button).
- `planDrop` is called on every `dragover` (it is cheap) to decide between
  valid / invalid and the indicator label; the real work happens on `drop`.
- **Alt/Option** is read from the drop event (`e.altKey`).
- Auto-scroll when dragging near the top/bottom edge of the scrolling area;
  hovering a collapsed section header for 600 ms expands it.

### 9.4 Performance

The views stay small (hundreds of rows), but the tree build and filters run
on every model change, so they are pure, `$derived`, and O(n). The project
model is held as `$state.raw` and replaced (not deeply mutated) by `apply`,
as on the PR page.

---

## 10. Implementation plan

Each step ends with `bun run check`, `bun run test`, and `cargo clippy
--all-targets -- -D warnings` / `cargo test` passing, and its manual check
done.

**Testing writes**: steps 3 onward change GitHub data. They are tried first on a
**throwaway project** (e.g. a "GHBuddy test" project under `arshadm` with a test
repository, a Sprint iteration field and the same Status options), never
first on teenygrad. Creating it needs the user's OK.

### Step 1: Read path in Rust

1. Add `src-tauri/src/projects.rs` with `projects_list(owners)` and
   `project_load(owner, number)` returning a typed `ProjectData` (fields,
   iterations, items as in §7.2). Handle org-or-user owners, paging and the
   3,000-item limit.
2. Unit tests parsing a recorded teenygrad response (saved as a fixture in
   `src-tauri/tests/fixtures/`, with no tokens in it).
3. **Check**: a temporary debug command prints teenygrad's 84 items with sprint
   and status.

### Step 2: Settings → Projects, and read-only views

1. `settings`: add `projects`, `defaultProject`, `projectTitles`, `projectPrefs`, `issuePanelWidth`.
2. Settings → Projects accordion (§4.7) with auto-detected fields and roles.
3. `src/lib/project/{types,sprints,roles,tree}.ts` with tests.
4. `/issues` route, nav item, project switcher, tabs, Refresh.
5. Sprints view: sections, rows, ghosts, collapse, selection, keyboard
   navigation. No dragging yet.
6. Board view: sprint picker, columns, cards, closed-issue display (§6.6
   display rule). No dragging yet.
7. **Check** on teenygrad: 84 issues in Backlog as trees (6 Epics, 4 three-level
   chains), Sprint 1–4 empty, "Starts Mon 7 Dec" on the board.

### Step 3: Writes and planning in the Sprints view

1. `project_apply` in Rust: aliased batch mutations with per-op results;
   node-id validation.
2. `plan.ts` / `apply.ts` for §6.2, §6.3 with full tests; `session.svelte.ts`
   with optimistic apply, rollback (§8.2) and Undo (§6.8).
3. Drag and drop between and within sections (no re-parenting yet: the
   middle zone acts as "after" for now), the "Move to ▸" menu, the
   drag preview text, Alt to move only the parent.
4. **Check** (test project): Backlog → Sprint sets Todo; Sprint → Backlog sets
   Backlog and clears the sprint; parent moves with its same-section open
   children only; Alt moves only the parent; order within a section persists
   after Refresh and matches GitHub's position-sorted table; Undo restores
   everything; a forced failure (e.g. revoke `project` scope) rolls back.

### Step 4: Board moves

1. `planBoardMove` (§6.4) with close/reopen; column reordering.
2. Board drag and drop, Status menu, the mismatch banner (§6.6).
3. Swimlanes by Epic (§4.2.7).
4. **Check**: into Done closes as completed and sets Done; out of Done reopens;
   an issue closed on GitHub shows in Done with the note; the banner fixes
   Status; swimlanes group by top-most Epic.

### Step 5: Re-parenting by drag

1. `planDrop` with three zones, cycle and closed-parent checks (§6.7), tests.
2. Indented drop indicator with labels; "Make top level" in the menu.
3. **Check**: onto makes a sub-issue (visible on GitHub); between rows under a
   different parent re-parents and orders; top-level placement removes the
   parent; dropping on own descendant is refused; Undo restores the old
   parent and order.

### Step 6: Issue detail panel

1. `issue_detail` query (§7.3) and the write commands (§7.4).
2. Panel sections (§4.3) in order: header + state, title, planning, labels
   (with single-priority rule), assignees, parent, sub-issues (reorder, add),
   linked PRs (opening GHBuddy's PR page), description (view/edit), comments.
3. **Check**: every edit appears on GitHub and in the row/card without a
   refresh; Markdown is sanitised.

### Step 7: Creating issues

1. `issue_create` + `project_add_item` + planned field ops (§4.4).
2. Quick-create rows in section headers and as sub-issues; ⌘Enter to open the
   panel; default type and repository.
3. **Check**: created in a sprint → Todo in that sprint; in the backlog →
   Backlog; as a sub-issue → linked to the parent and in the project once
   (not duplicated by the auto-add workflow).

### Step 8: Filters

1. `filter.ts` with tests; FilterBar; per-project persistence; counts "4 of
   12"; "Filtered · Clear" chip.
2. **Check**: filters in both views; ancestors stay as ghosts; a subtree move
   in a filtered view moves hidden sub-issues and says so.

### Step 9: Rollover and finish

1. Rollover prompt in past sprints and on the board (§6.5).
2. "Only N sprints ahead" hint and links to GitHub's settings/workflows.
3. README and DEVELOPMENT.md sections; screenshots.
4. **Check**: with a test sprint in the past, rollover moves only open issues,
   keeps their Status, and undoes in one step.

---

## 11. Not in version 1 (later)

- Creating or editing **sprints** (D7), and sprint goals.
- **Estimates / capacity** (needs a number field such as "Points"; the
  section header would show planned vs capacity).
- **Pull requests and draft issues** as project items.
- Burndown chart, velocity per sprint.
- Board swimlanes by **assignee** or **priority**; grouping the Sprints view by
  Epic.
- Multiple selection and bulk moves (shift/⌘-click then drag).
- **Notes** on issues (reusing the PR notes editor and storage).
- Claude assistance: "split this issue into sub-issues", "draft acceptance
  criteria", "summarise the sprint".
- Background refresh / notifications (D9 keeps it manual).
- GitHub Enterprise hosts.

---

## 12. Risks and open points

- **Global item order** (§6.2.1): reordering in GHBuddy changes GitHub's
  position order for everyone. That's intended, but worth knowing before
  others use the project.
- **`subIssues(first: 100)`** per item makes the items query heavier; if
  GitHub's query cost becomes a problem for large projects, fetch child order
  only for items with `subIssuesSummary.total > 0` in a second query.
- **Auto-add sub-issues** is on in teenygrad, so re-parenting an issue from
  outside the project adds it to the project, which is consistent with
  GitHub's own behaviour; GHBuddy should treat the new item as in the backlog
  until it reloads.
- **Status names** differ between projects; §2.3 detection plus the Settings
  override covers it, but a project without a Status field shows the board
  with a single "No status" column and a hint to pick a field.
- **Linux/X11 drag and drop**: the inbox's mechanism works there today; the
  three-zone drop and auto-scroll need checking on Linux in step 3.
