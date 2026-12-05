//! GitHub Projects (v2): listing an owner's projects and loading one project's
//! fields and issue items for the Issues section (docs/specs/issues-and-projects.md §7).
//!
//! The raw GraphQL is parsed into small typed structs and normalised into
//! `ProjectData`, the shape the frontend works with. Parsing is separate from
//! fetching so it can be tested on recorded responses.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::State;

use crate::error::{Error, Result};
use crate::github::GitHub;

/// Projects bigger than this aren't loaded (trees need every item; spec §7.2).
pub const MAX_ITEMS: u64 = 3000;

/// A GitHub login: letters, digits and single hyphens (also used in GraphQL variables only,
/// but rejecting junk early gives a clearer error).
fn login(s: &str) -> Result<&str> {
    let ok = !s.is_empty() && s.len() <= 39 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if ok { Ok(s) } else { Err(Error(format!("Not a GitHub owner: {s:?}"))) }
}

// ---------------------------------------------------------------- output types

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    pub owner: String,
    pub number: u64,
    pub id: String,
    pub title: String,
    pub url: String,
    pub items: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectData {
    pub id: String,
    pub owner: String,
    pub number: u64,
    pub title: String,
    pub url: String,
    /// The iteration and single-select fields (the only kinds the Issues views use).
    pub fields: Vec<Field>,
    /// Issue items in the project's own order (POSITION).
    pub items: Vec<Item>,
    /// Items that aren't issues: not shown in v1, only counted.
    pub pull_requests: u64,
    pub drafts: u64,
    /// Items whose content can't be read (deleted, or no access).
    pub hidden: u64,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Field {
    #[serde(rename_all = "camelCase")]
    Iteration { id: String, name: String, duration: u32, start_day: u32, iterations: Vec<Iteration> },
    #[serde(rename_all = "camelCase")]
    SingleSelect { id: String, name: String, options: Vec<SelectOption> },
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Iteration {
    pub id: String,
    pub title: String,
    pub start_date: String,
    pub duration: u32,
    #[serde(default)]
    pub completed: bool,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct SelectOption {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub color: String,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Item {
    /// The project item's id (what field updates and positions take).
    pub id: String,
    /// Field id → value: the iteration id or the single-select option id.
    pub values: BTreeMap<String, String>,
    pub issue: Issue,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Issue {
    pub id: String,
    pub number: u64,
    pub title: String,
    pub url: String,
    /// "OPEN" or "CLOSED".
    pub state: String,
    /// "COMPLETED", "NOT_PLANNED", "DUPLICATE", "REOPENED" or none.
    pub state_reason: Option<String>,
    pub updated_at: String,
    /// "owner/name".
    pub repo: String,
    pub repo_id: String,
    pub issue_type: Option<IssueType>,
    pub labels: Vec<Label>,
    pub assignees: Vec<User>,
    pub parent: Option<ParentRef>,
    /// Sub-issue ids in GitHub's order (including ones outside the project).
    pub sub_issues: Vec<String>,
    pub sub_total: u64,
    pub sub_completed: u64,
    pub pull_requests: Vec<PrRef>,
}

#[derive(Debug, Serialize, Deserialize, PartialEq, Clone)]
pub struct IssueType {
    pub id: Option<String>,
    pub name: String,
    #[serde(default)]
    pub color: String,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
pub struct Label {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub color: String,
}

#[derive(Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct User {
    pub login: String,
    pub avatar_url: String,
}

/// An issue's parent, which may not be in the project (spec §7.2).
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ParentRef {
    pub id: String,
    pub number: u64,
    pub title: String,
    pub url: String,
    pub state: String,
    pub repo: String,
    pub issue_type: Option<IssueType>,
}

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PrRef {
    pub number: u64,
    pub url: String,
    /// "OPEN", "CLOSED" or "MERGED".
    pub state: String,
    pub is_draft: bool,
    pub repo: String,
}

// ---------------------------------------------------------------- raw GraphQL shapes

#[derive(Deserialize)]
struct Nodes<T> {
    nodes: Vec<Option<T>>,
}

impl<T> Nodes<T> {
    fn into_vec(self) -> Vec<T> {
        self.nodes.into_iter().flatten().collect()
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Repo {
    #[serde(default)]
    id: String,
    name_with_owner: String,
}

#[derive(Deserialize)]
struct Count {
    #[serde(rename = "totalCount")]
    total_count: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSummary {
    id: String,
    number: u64,
    title: String,
    url: String,
    closed: bool,
    items: Count,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawProject {
    id: String,
    number: u64,
    title: String,
    url: String,
    fields: Nodes<Value>,
    items: Count,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawIterationConfig {
    duration: u32,
    start_day: u32,
    iterations: Vec<Iteration>,
    completed_iterations: Vec<Iteration>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageInfo {
    has_next_page: bool,
    end_cursor: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawItemsPage {
    page_info: PageInfo,
    nodes: Vec<Option<RawItem>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawItem {
    id: String,
    #[serde(rename = "type")]
    kind: String,
    field_values: Nodes<RawFieldValue>,
    content: Option<RawIssue>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawFieldValue {
    iteration_id: Option<String>,
    option_id: Option<String>,
    field: Option<FieldId>,
}

#[derive(Deserialize)]
struct FieldId {
    id: Option<String>,
}

/// An issue (the item query asks only issues for these fields; for other
/// content types they're absent).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawIssue {
    id: Option<String>,
    number: Option<u64>,
    title: Option<String>,
    url: Option<String>,
    state: Option<String>,
    state_reason: Option<String>,
    updated_at: Option<String>,
    repository: Option<Repo>,
    issue_type: Option<IssueType>,
    labels: Option<Nodes<Label>>,
    assignees: Option<Nodes<User>>,
    parent: Option<RawParent>,
    sub_issues: Option<Nodes<IdOnly>>,
    sub_issues_summary: Option<SubSummary>,
    closed_by_pull_requests_references: Option<Nodes<RawPr>>,
}

#[derive(Deserialize)]
struct IdOnly {
    id: String,
}

#[derive(Deserialize)]
struct SubSummary {
    total: u64,
    completed: u64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawParent {
    id: String,
    number: u64,
    title: String,
    url: String,
    state: String,
    repository: Repo,
    issue_type: Option<IssueType>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawPr {
    number: u64,
    url: String,
    state: String,
    is_draft: bool,
    repository: Repo,
}

// ---------------------------------------------------------------- parsing

/// The open projects in a `projectsV2` answer for one owner.
fn parse_summaries(owner: &str, nodes: Value) -> Result<Vec<ProjectSummary>> {
    let raw: Nodes<RawSummary> = serde_json::from_value(nodes)?;
    Ok(raw
        .into_vec()
        .into_iter()
        .filter(|p| !p.closed)
        .map(|p| ProjectSummary { owner: owner.to_string(), number: p.number, id: p.id, title: p.title, url: p.url, items: p.items.total_count })
        .collect())
}

/// The iteration and single-select fields; others are dropped.
fn parse_fields(nodes: Vec<Value>) -> Result<Vec<Field>> {
    let mut out = Vec::new();
    for f in nodes {
        let id = f["id"].as_str().unwrap_or_default().to_string();
        let name = f["name"].as_str().unwrap_or_default().to_string();
        match f["__typename"].as_str() {
            Some("ProjectV2IterationField") => {
                let c: RawIterationConfig = serde_json::from_value(f["configuration"].clone())?;
                let mut iterations: Vec<Iteration> = c.completed_iterations.into_iter().map(|i| Iteration { completed: true, ..i }).collect();
                iterations.extend(c.iterations);
                iterations.sort_by(|a, b| a.start_date.cmp(&b.start_date));
                out.push(Field::Iteration { id, name, duration: c.duration, start_day: c.start_day, iterations });
            }
            Some("ProjectV2SingleSelectField") => {
                let options: Vec<SelectOption> = serde_json::from_value(f["options"].clone())?;
                out.push(Field::SingleSelect { id, name, options });
            }
            _ => {}
        }
    }
    Ok(out)
}

#[derive(Default)]
struct Counts {
    pull_requests: u64,
    drafts: u64,
    hidden: u64,
}

/// One page of items: the issues, plus counts of everything else.
fn parse_items(page: RawItemsPage, out: &mut Vec<Item>, counts: &mut Counts) {
    for raw in page.nodes.into_iter().flatten() {
        match raw.kind.as_str() {
            "PULL_REQUEST" => counts.pull_requests += 1,
            "DRAFT_ISSUE" => counts.drafts += 1,
            "ISSUE" => match raw.content.and_then(issue) {
                Some(issue) => {
                    let values = raw
                        .field_values
                        .into_vec()
                        .into_iter()
                        .filter_map(|v| Some((v.field?.id?, v.iteration_id.or(v.option_id)?)))
                        .collect();
                    out.push(Item { id: raw.id, values, issue });
                }
                None => counts.hidden += 1,
            },
            _ => counts.hidden += 1,
        }
    }
}

/// An issue's content, or None when it can't be read (redacted).
fn issue(r: RawIssue) -> Option<Issue> {
    let repo = r.repository?;
    Some(Issue {
        id: r.id?,
        number: r.number?,
        title: r.title?,
        url: r.url?,
        state: r.state?,
        state_reason: r.state_reason,
        updated_at: r.updated_at.unwrap_or_default(),
        repo: repo.name_with_owner,
        repo_id: repo.id,
        issue_type: r.issue_type,
        labels: r.labels.map(Nodes::into_vec).unwrap_or_default(),
        assignees: r.assignees.map(Nodes::into_vec).unwrap_or_default(),
        parent: r.parent.map(|p| ParentRef {
            id: p.id,
            number: p.number,
            title: p.title,
            url: p.url,
            state: p.state,
            repo: p.repository.name_with_owner,
            issue_type: p.issue_type,
        }),
        sub_issues: r.sub_issues.map(|s| s.into_vec().into_iter().map(|i| i.id).collect()).unwrap_or_default(),
        sub_total: r.sub_issues_summary.as_ref().map_or(0, |s| s.total),
        sub_completed: r.sub_issues_summary.as_ref().map_or(0, |s| s.completed),
        pull_requests: r
            .closed_by_pull_requests_references
            .map(Nodes::into_vec)
            .unwrap_or_default()
            .into_iter()
            .map(|p| PrRef { number: p.number, url: p.url, state: p.state, is_draft: p.is_draft, repo: p.repository.name_with_owner })
            .collect(),
    })
}

// ---------------------------------------------------------------- queries

const PROJECTS_QUERY: &str = r#"query($login: String!) {
  repositoryOwner(login: $login) {
    ... on ProjectV2Owner {
      projectsV2(first: 50, orderBy: {field: UPDATED_AT, direction: DESC}) {
        nodes { id number title url closed items { totalCount } }
      }
    }
  }
}"#;

const PROJECT_QUERY: &str = r#"query($login: String!, $number: Int!) {
  repositoryOwner(login: $login) {
    ... on ProjectV2Owner {
      projectV2(number: $number) {
        id number title url
        items { totalCount }
        fields(first: 50) { nodes {
          __typename
          ... on ProjectV2FieldCommon { id name }
          ... on ProjectV2SingleSelectField { options { id name color } }
          ... on ProjectV2IterationField { configuration {
            duration startDay
            iterations { id title startDate duration }
            completedIterations { id title startDate duration } } }
        } }
      }
    }
  }
}"#;

/// The fields read for each project item (shared by the page and single-item queries).
macro_rules! item_fields {
    () => {
        r#"        id type
        fieldValues(first: 20) { nodes {
          ... on ProjectV2ItemFieldIterationValue { iterationId field { ... on ProjectV2FieldCommon { id } } }
          ... on ProjectV2ItemFieldSingleSelectValue { optionId field { ... on ProjectV2FieldCommon { id } } }
        } }
        content {
          ... on Issue {
            id number title url state stateReason updatedAt
            repository { id nameWithOwner }
            issueType { id name color }
            labels(first: 20) { nodes { id name color } }
            assignees(first: 10) { nodes { login avatarUrl } }
            parent { id number title url state repository { nameWithOwner } issueType { id name color } }
            subIssues(first: 100) { nodes { id } }
            subIssuesSummary { total completed }
            closedByPullRequestsReferences(first: 5, includeClosedPrs: true) {
              nodes { number url state isDraft repository { nameWithOwner } }
            }
          }
        }"#
    };
}

pub(crate) const ITEMS_QUERY: &str = concat!(
    r#"query($id: ID!, $after: String) {
  node(id: $id) { ... on ProjectV2 {
    items(first: 100, after: $after, orderBy: {field: POSITION, direction: ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
"#,
    item_fields!(),
    r#"
      }
    }
  } }
}"#
);

const ITEM_QUERY: &str = concat!("query($id: ID!) { node(id: $id) { ... on ProjectV2Item {\n", item_fields!(), "\n} } }");

// ---------------------------------------------------------------- fetching

/// The open projects of each owner (orgs or users); unknown owners are skipped.
pub async fn list(gh: &GitHub, owners: &[String]) -> Result<Vec<ProjectSummary>> {
    let mut out = Vec::new();
    for owner in owners {
        let data = gh.graphql(PROJECTS_QUERY, json!({ "login": login(owner)? })).await?;
        let nodes = &data["repositoryOwner"]["projectsV2"];
        if nodes.is_object() {
            let canonical = data["repositoryOwner"]["login"].as_str().unwrap_or(owner);
            out.extend(parse_summaries(canonical, nodes.clone())?);
        }
    }
    Ok(out)
}

/// One project: its fields and every issue item, in order.
pub async fn load(gh: &GitHub, owner: &str, number: u64) -> Result<ProjectData> {
    let data = gh.graphql(PROJECT_QUERY, json!({ "login": login(owner)?, "number": number })).await?;
    let p = &data["repositoryOwner"]["projectV2"];
    if !p.is_object() {
        return Err(Error(format!("Project {owner} #{number} not found, or you can't see it.")));
    }
    let raw: RawProject = serde_json::from_value(p.clone())?;
    if raw.items.total_count > MAX_ITEMS {
        return Err(Error(format!(
            "{owner} #{number} has {} items; GHBuddy loads projects of up to {MAX_ITEMS}.",
            raw.items.total_count
        )));
    }
    let fields = parse_fields(raw.fields.into_vec())?;

    let mut items = Vec::new();
    let mut counts = Counts::default();
    let mut after: Option<String> = None;
    loop {
        let data = gh.graphql(ITEMS_QUERY, json!({ "id": raw.id, "after": after })).await?;
        let page: RawItemsPage = serde_json::from_value(data["node"]["items"].clone())
            .map_err(|e| Error(format!("Unexpected answer loading project items: {e}")))?;
        let next = page.page_info.has_next_page.then(|| page.page_info.end_cursor.clone()).flatten();
        parse_items(page, &mut items, &mut counts);
        match next {
            Some(c) => after = Some(c),
            None => break,
        }
    }

    Ok(ProjectData {
        id: raw.id,
        owner: owner.to_string(),
        number: raw.number,
        title: raw.title,
        url: raw.url,
        fields,
        items,
        pull_requests: counts.pull_requests,
        drafts: counts.drafts,
        hidden: counts.hidden,
    })
}

// ---------------------------------------------------------------- writes

/// One change to GitHub (spec §6.1). A user action is a list of these, sent as one
/// request of aliased mutations, run by GitHub in order.
#[derive(Debug, Deserialize, Clone, PartialEq)]
#[serde(tag = "op", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Op {
    SetSprint { item_id: String, field_id: String, iteration_id: String },
    SetStatus { item_id: String, field_id: String, option_id: String },
    ClearField { item_id: String, field_id: String },
    Position { item_id: String, after_id: Option<String> },
    Close { issue_id: String, reason: String },
    Reopen { issue_id: String },
    SetParent { parent_id: String, child_id: String },
    RemoveParent { parent_id: String, child_id: String },
    ReorderSub { parent_id: String, child_id: String, after_id: Option<String>, before_id: Option<String> },
}

#[derive(Debug, Serialize, PartialEq)]
pub struct OpResult {
    pub ok: bool,
    pub error: Option<String>,
}

/// Ops per request: GitHub limits mutations per request and per minute.
const BATCH: usize = 50;

/// A GitHub node id (letters, digits, `_`, `-`, `=`).
fn node_id(s: &str) -> Result<&str> {
    let ok = !s.is_empty() && s.len() <= 100 && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '='));
    if ok { Ok(s) } else { Err(Error(format!("Not a GitHub id: {s:?}"))) }
}

/// The mutation field, its input type and input for one op.
fn mutation(project_id: &str, op: &Op) -> Result<(&'static str, &'static str, Value)> {
    let p = node_id(project_id)?;
    Ok(match op {
        Op::SetSprint { item_id, field_id, iteration_id } => (
            "updateProjectV2ItemFieldValue",
            "UpdateProjectV2ItemFieldValueInput",
            json!({ "projectId": p, "itemId": node_id(item_id)?, "fieldId": node_id(field_id)?, "value": { "iterationId": node_id(iteration_id)? } }),
        ),
        Op::SetStatus { item_id, field_id, option_id } => (
            "updateProjectV2ItemFieldValue",
            "UpdateProjectV2ItemFieldValueInput",
            json!({ "projectId": p, "itemId": node_id(item_id)?, "fieldId": node_id(field_id)?, "value": { "singleSelectOptionId": node_id(option_id)? } }),
        ),
        Op::ClearField { item_id, field_id } => (
            "clearProjectV2ItemFieldValue",
            "ClearProjectV2ItemFieldValueInput",
            json!({ "projectId": p, "itemId": node_id(item_id)?, "fieldId": node_id(field_id)? }),
        ),
        Op::Position { item_id, after_id } => (
            "updateProjectV2ItemPosition",
            "UpdateProjectV2ItemPositionInput",
            json!({ "projectId": p, "itemId": node_id(item_id)?, "afterId": after_id.as_deref().map(node_id).transpose()? }),
        ),
        Op::Close { issue_id, reason } => {
            if !matches!(reason.as_str(), "COMPLETED" | "NOT_PLANNED" | "DUPLICATE") {
                return Err(Error(format!("Not a close reason: {reason:?}")));
            }
            ("closeIssue", "CloseIssueInput", json!({ "issueId": node_id(issue_id)?, "stateReason": reason }))
        }
        Op::Reopen { issue_id } => ("reopenIssue", "ReopenIssueInput", json!({ "issueId": node_id(issue_id)? })),
        Op::SetParent { parent_id, child_id } => (
            "addSubIssue",
            "AddSubIssueInput",
            json!({ "issueId": node_id(parent_id)?, "subIssueId": node_id(child_id)?, "replaceParent": true }),
        ),
        Op::RemoveParent { parent_id, child_id } => {
            ("removeSubIssue", "RemoveSubIssueInput", json!({ "issueId": node_id(parent_id)?, "subIssueId": node_id(child_id)? }))
        }
        Op::ReorderSub { parent_id, child_id, after_id, before_id } => {
            let mut input = json!({ "issueId": node_id(parent_id)?, "subIssueId": node_id(child_id)? });
            if let Some(a) = after_id {
                input["afterId"] = json!(node_id(a)?);
            } else if let Some(b) = before_id {
                input["beforeId"] = json!(node_id(b)?);
            } else {
                return Err(Error("Reordering a sub-issue needs afterId or beforeId".into()));
            }
            ("reprioritizeSubIssue", "ReprioritizeSubIssueInput", input)
        }
    })
}

/// One request's document and variables: `m0: field(input: $i0) { clientMutationId } …`.
fn batch_document(project_id: &str, ops: &[Op]) -> Result<(String, Value)> {
    let mut params = Vec::new();
    let mut fields = Vec::new();
    let mut vars = serde_json::Map::new();
    for (n, op) in ops.iter().enumerate() {
        let (field, input_type, input) = mutation(project_id, op)?;
        params.push(format!("$i{n}: {input_type}!"));
        fields.push(format!("m{n}: {field}(input: $i{n}) {{ clientMutationId }}"));
        vars.insert(format!("i{n}"), input);
    }
    Ok((format!("mutation({}) {{\n  {}\n}}", params.join(", "), fields.join("\n  ")), Value::Object(vars)))
}

/// Per-op results from one answer: an op failed if an error's path starts with its alias.
fn batch_results(n: usize, answer: &Value) -> Vec<OpResult> {
    let errors = answer["errors"].as_array().cloned().unwrap_or_default();
    (0..n)
        .map(|i| {
            let alias = format!("m{i}");
            let msgs: Vec<String> = errors
                .iter()
                .filter(|e| e["path"].get(0).and_then(Value::as_str) == Some(alias.as_str()))
                .filter_map(|e| e["message"].as_str().map(str::to_string))
                .collect();
            let ran = !answer["data"][&alias].is_null();
            if msgs.is_empty() && ran {
                OpResult { ok: true, error: None }
            } else {
                // No per-alias error but no data: the whole request failed (e.g. a query error).
                let general: Vec<String> = errors
                    .iter()
                    .filter(|e| e["path"].is_null())
                    .filter_map(|e| e["message"].as_str().map(str::to_string))
                    .collect();
                let m = if msgs.is_empty() { general } else { msgs };
                OpResult { ok: false, error: Some(if m.is_empty() { "GitHub didn't apply this change".into() } else { m.join("; ") }) }
            }
        })
        .collect()
}

/// Apply ops in order, BATCH per request; a request that fails as a whole stops
/// the rest (later ops are reported as not sent). GitHub runs every op of a
/// request even when an earlier one fails, so results are per op.
pub async fn apply(gh: &GitHub, project_id: &str, ops: &[Op]) -> Result<Vec<OpResult>> {
    // Validate everything before sending anything.
    for op in ops {
        mutation(project_id, op)?;
    }
    let mut out = Vec::with_capacity(ops.len());
    for chunk in ops.chunks(BATCH) {
        let (doc, vars) = batch_document(project_id, chunk)?;
        match gh.graphql_full(&doc, vars).await {
            Ok(answer) => out.extend(batch_results(chunk.len(), &answer)),
            Err(e) => {
                let n = ops.len() - out.len();
                out.extend((0..n).map(|i| OpResult { ok: false, error: Some(if i < chunk.len() { e.0.clone() } else { "Not sent".into() }) }));
                break;
            }
        }
    }
    Ok(out)
}

// ---------------------------------------------------------------- issue detail (spec §4.3, §7.3)

const ISSUE_QUERY: &str = r#"query($id: ID!, $before: String) {
  node(id: $id) { ... on Issue {
    id number title url state stateReason body createdAt
    author { login avatarUrl }
    repository { id nameWithOwner }
    issueType { id name color }
    labels(first: 50) { nodes { id name color } }
    assignees(first: 20) { nodes { id login avatarUrl } }
    parent { id number title url state }
    subIssues(first: 100) { nodes { id number title url state issueType { id name color } repository { nameWithOwner } } }
    closedByPullRequestsReferences(first: 10, includeClosedPrs: true) {
      nodes { number title url state isDraft repository { nameWithOwner } }
    }
    comments(last: 20, before: $before) {
      totalCount
      pageInfo { hasPreviousPage startCursor }
      nodes { id body createdAt url author { login avatarUrl } viewerCanUpdate }
    }
  } }
}"#;

/// An issue's full detail for the panel; `before` pages back through comments.
async fn issue_detail_with(gh: &GitHub, id: String, before: Option<String>) -> Result<Value> {
    let data = gh.graphql(ISSUE_QUERY, json!({ "id": node_id(&id)?, "before": before })).await?;
    let node = data["node"].clone();
    if node.is_null() {
        return Err(Error("This issue no longer exists, or you can't see it.".into()));
    }
    Ok(node)
}

#[tauri::command]
pub async fn issue_detail(gh: State<'_, GitHub>, id: String, before: Option<String>) -> Result<Value> {
    issue_detail_with(&gh, id, before).await
}

const REPO_META_QUERY: &str = r#"query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    id nameWithOwner
    labels(first: 100, orderBy: {field: NAME, direction: ASC}) { nodes { id name color description } }
    issueTypes(first: 25) { nodes { id name color description } }
    assignableUsers(first: 100) { nodes { id login name avatarUrl } }
  }
}"#;

/// A repository's labels, issue types and assignable users (for the panel's pickers).
async fn repo_meta_with(gh: &GitHub, owner: String, name: String) -> Result<Value> {
    crate::github::check_slug(&owner, &name)?;
    let data = gh.graphql(REPO_META_QUERY, json!({ "owner": owner, "name": name })).await?;
    if data["repository"].is_null() {
        return Err(Error(format!("Repository {owner}/{name} not found.")));
    }
    Ok(data["repository"].clone())
}

#[tauri::command]
pub async fn repo_meta(gh: State<'_, GitHub>, owner: String, name: String) -> Result<Value> {
    repo_meta_with(&gh, owner, name).await
}

/// Edit an issue's title and/or body.
async fn issue_update_with(gh: &GitHub, id: String, title: Option<String>, body: Option<String>) -> Result<()> {
    let mut input = json!({ "id": node_id(&id)? });
    if let Some(t) = title {
        if t.trim().is_empty() {
            return Err(Error("The title can't be empty.".into()));
        }
        input["title"] = json!(t);
    }
    if let Some(b) = body {
        input["body"] = json!(b);
    }
    gh.mutate("mutation($i: UpdateIssueInput!) { updateIssue(input: $i) { clientMutationId } }", json!({ "i": input })).await?;
    Ok(())
}

#[tauri::command]
pub async fn issue_update(gh: State<'_, GitHub>, id: String, title: Option<String>, body: Option<String>) -> Result<()> {
    issue_update_with(&gh, id, title, body).await
}

/// Set (or clear, with no type) an issue's type.
async fn issue_set_type_with(gh: &GitHub, id: String, type_id: Option<String>) -> Result<()> {
    let t = type_id.as_deref().map(node_id).transpose()?;
    gh.mutate(
        "mutation($i: UpdateIssueIssueTypeInput!) { updateIssueIssueType(input: $i) { clientMutationId } }",
        json!({ "i": { "issueId": node_id(&id)?, "issueTypeId": t } }),
    )
    .await?;
    Ok(())
}

#[tauri::command]
pub async fn issue_set_type(gh: State<'_, GitHub>, id: String, type_id: Option<String>) -> Result<()> {
    issue_set_type_with(&gh, id, type_id).await
}

fn ids(list: &[String]) -> Result<Vec<&str>> {
    list.iter().map(|s| node_id(s)).collect()
}

/// Add and remove labels.
async fn issue_labels_with(gh: &GitHub, id: String, add: Vec<String>, remove: Vec<String>) -> Result<()> {
    let id = node_id(&id)?;
    if !add.is_empty() {
        gh.mutate(
            "mutation($i: AddLabelsToLabelableInput!) { addLabelsToLabelable(input: $i) { clientMutationId } }",
            json!({ "i": { "labelableId": id, "labelIds": ids(&add)? } }),
        )
        .await?;
    }
    if !remove.is_empty() {
        gh.mutate(
            "mutation($i: RemoveLabelsFromLabelableInput!) { removeLabelsFromLabelable(input: $i) { clientMutationId } }",
            json!({ "i": { "labelableId": id, "labelIds": ids(&remove)? } }),
        )
        .await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn issue_labels(gh: State<'_, GitHub>, id: String, add: Vec<String>, remove: Vec<String>) -> Result<()> {
    issue_labels_with(&gh, id, add, remove).await
}

/// Add and remove assignees (user node ids).
async fn issue_assignees_with(gh: &GitHub, id: String, add: Vec<String>, remove: Vec<String>) -> Result<()> {
    let id = node_id(&id)?;
    if !add.is_empty() {
        gh.mutate(
            "mutation($i: AddAssigneesToAssignableInput!) { addAssigneesToAssignable(input: $i) { clientMutationId } }",
            json!({ "i": { "assignableId": id, "assigneeIds": ids(&add)? } }),
        )
        .await?;
    }
    if !remove.is_empty() {
        gh.mutate(
            "mutation($i: RemoveAssigneesFromAssignableInput!) { removeAssigneesFromAssignable(input: $i) { clientMutationId } }",
            json!({ "i": { "assignableId": id, "assigneeIds": ids(&remove)? } }),
        )
        .await?;
    }
    Ok(())
}

#[tauri::command]
pub async fn issue_assignees(gh: State<'_, GitHub>, id: String, add: Vec<String>, remove: Vec<String>) -> Result<()> {
    issue_assignees_with(&gh, id, add, remove).await
}

/// Comment on an issue; returns the new comment.
async fn issue_comment_with(gh: &GitHub, id: String, body: String) -> Result<Value> {
    if body.trim().is_empty() {
        return Err(Error("The comment is empty.".into()));
    }
    let data = gh
        .mutate(
            "mutation($i: AddCommentInput!) { addComment(input: $i) { commentEdge { node { id body createdAt url author { login avatarUrl } viewerCanUpdate } } } }",
            json!({ "i": { "subjectId": node_id(&id)?, "body": body } }),
        )
        .await?;
    Ok(data["addComment"]["commentEdge"]["node"].clone())
}

#[tauri::command]
pub async fn issue_comment(gh: State<'_, GitHub>, id: String, body: String) -> Result<Value> {
    issue_comment_with(&gh, id, body).await
}

// ---------------------------------------------------------------- creating (spec §4.4)

/// A project item read on its own (after creating its issue).
async fn item(gh: &GitHub, item_id: &str) -> Result<Item> {
    let data = gh.graphql(ITEM_QUERY, json!({ "id": node_id(item_id)? })).await?;
    let page: RawItemsPage = serde_json::from_value(json!({ "pageInfo": { "hasNextPage": false, "endCursor": null }, "nodes": [data["node"]] }))?;
    let mut out = Vec::new();
    parse_items(page, &mut out, &mut Counts::default());
    out.pop().ok_or_else(|| Error("The new issue's project item couldn't be read.".into()))
}

/// The issue's item in this project, if it has one.
async fn find_item(gh: &GitHub, project_id: &str, issue_id: &str) -> Result<Option<String>> {
    let data = gh
        .graphql(
            "query($id: ID!) { node(id: $id) { ... on Issue { projectItems(first: 50, includeArchived: true) { nodes { id project { id } } } } } }",
            json!({ "id": issue_id }),
        )
        .await?;
    Ok(data["node"]["projectItems"]["nodes"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|n| n["project"]["id"] == project_id)
        .and_then(|n| n["id"].as_str().map(String::from)))
}

/// Add an issue to the project. `addProjectV2ItemById` isn't idempotent: when an
/// auto-add workflow got there first it answers "Content already exists", so look it up.
async fn add_item(gh: &GitHub, project_id: &str, issue_id: &str) -> Result<String> {
    let added = gh
        .mutate(
            "mutation($p: ID!, $c: ID!) { addProjectV2ItemById(input: {projectId: $p, contentId: $c}) { item { id } } }",
            json!({ "p": project_id, "c": issue_id }),
        )
        .await;
    match added {
        Ok(d) => d["addProjectV2ItemById"]["item"]["id"].as_str().map(String::from).ok_or_else(|| Error("GitHub didn't return the project item.".into())),
        Err(e) if e.0.contains("already exists") => find_item(gh, project_id, issue_id).await?.ok_or(e),
        Err(e) => Err(e),
    }
}

/// What else a new issue starts with (the create dialog); all optional.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct NewIssueExtra {
    pub body: Option<String>,
    pub label_ids: Vec<String>,
    pub assignee_ids: Vec<String>,
}

/// Create an issue (optionally as a sub-issue) and put it in the project; returns its item.
async fn issue_create_with(gh: &GitHub, project_id: String, repo_id: String, title: String, type_id: Option<String>, parent_id: Option<String>, extra: NewIssueExtra) -> Result<Item> {
    let title = title.trim();
    if title.is_empty() {
        return Err(Error("The title can't be empty.".into()));
    }
    let mut input = json!({ "repositoryId": node_id(&repo_id)?, "title": title });
    if let Some(t) = &type_id {
        input["issueTypeId"] = json!(node_id(t)?);
    }
    if let Some(p) = &parent_id {
        input["parentIssueId"] = json!(node_id(p)?);
    }
    if let Some(b) = extra.body.as_deref().map(str::trim).filter(|b| !b.is_empty()) {
        input["body"] = json!(b);
    }
    if !extra.label_ids.is_empty() {
        input["labelIds"] = json!(extra.label_ids.iter().map(|i| node_id(i)).collect::<Result<Vec<_>>>()?);
    }
    if !extra.assignee_ids.is_empty() {
        input["assigneeIds"] = json!(extra.assignee_ids.iter().map(|i| node_id(i)).collect::<Result<Vec<_>>>()?);
    }
    let created = gh.mutate("mutation($i: CreateIssueInput!) { createIssue(input: $i) { issue { id } } }", json!({ "i": input })).await?;
    let issue_id = created["createIssue"]["issue"]["id"].as_str().ok_or_else(|| Error("GitHub didn't return the new issue.".into()))?.to_string();
    let item_id = add_item(gh, node_id(&project_id)?, &issue_id).await?;
    item(gh, &item_id).await
}

#[tauri::command]
pub async fn issue_create(gh: State<'_, GitHub>, project_id: String, repo_id: String, title: String, type_id: Option<String>, parent_id: Option<String>, extra: Option<NewIssueExtra>) -> Result<Item> {
    issue_create_with(&gh, project_id, repo_id, title, type_id, parent_id, extra.unwrap_or_default()).await
}

// ---------------------------------------------------------------- sprints

const SPRINT_FIELD_QUERY: &str = r#"query($id: ID!) { node(id: $id) { __typename ... on ProjectV2IterationField { id name configuration {
  duration startDay
  iterations { id title startDate duration }
  completedIterations { id title startDate duration } } } } }"#;

const SPRINT_FIELD_UPDATE: &str = r#"mutation($i: UpdateProjectV2FieldInput!) { updateProjectV2Field(input: $i) { projectV2Field {
  __typename ... on ProjectV2IterationField { id name configuration {
    duration startDay
    iterations { id title startDate duration }
    completedIterations { id title startDate duration } } } } } }"#;

/// Days since 1970-01-01 for a "YYYY-MM-DD" date (proleptic Gregorian).
fn days_from_date(d: &str) -> Option<i64> {
    let mut it = d.splitn(3, '-').map(|x| x.parse::<i64>().ok());
    let (y, m, day) = (it.next()??, it.next()??, it.next()??);
    if !(1..=12).contains(&m) || !(1..=31).contains(&day) {
        return None;
    }
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * ((m + 9) % 12) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    Some(era * 146097 + doe - 719468)
}

fn date_from_days(z: i64) -> String {
    let z = z + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

/// The sprint after the last one (title, start date, duration): the same length,
/// starting the day after it ends, its number counted on ("Sprint 4" → "Sprint 5");
/// with no sprints yet, "Sprint 1" from `today`.
fn next_sprint(all: &[Iteration], default_duration: u32, today: &str) -> Result<(String, String, u32)> {
    let Some(last) = all.iter().max_by(|a, b| a.start_date.cmp(&b.start_date)) else {
        return Ok(("Sprint 1".into(), today.to_string(), default_duration.max(1)));
    };
    let start = days_from_date(&last.start_date).ok_or_else(|| Error(format!("Unreadable sprint date {:?}", last.start_date)))?;
    let date = date_from_days(start + i64::from(last.duration));
    let digits = last.title.len() - last.title.trim_end_matches(|c: char| c.is_ascii_digit()).len();
    let title = match last.title[last.title.len() - digits..].parse::<u64>() {
        Ok(n) if digits > 0 => format!("{}{}", &last.title[..last.title.len() - digits], n + 1),
        _ => format!("Sprint {}", all.len() + 1),
    };
    Ok((title, date, last.duration))
}

/// Add the next sprint to a project's iteration field, keeping every existing sprint
/// (by id, so issues stay in theirs). Reads the field fresh first, so a sprint someone
/// else just added isn't dropped. Returns the field's sprints after the change.
async fn sprint_add_with(gh: &GitHub, field_id: String, today: String) -> Result<Vec<Iteration>> {
    let read = |v: Value| -> Result<Option<(u32, Vec<Iteration>)>> {
        if v["__typename"] != "ProjectV2IterationField" {
            return Ok(None);
        }
        match parse_fields(vec![v])?.pop() {
            Some(Field::Iteration { duration, iterations, .. }) => Ok(Some((duration, iterations))),
            _ => Ok(None),
        }
    };
    let now = gh.mutate(SPRINT_FIELD_QUERY, json!({ "id": node_id(&field_id)? })).await?;
    let (duration, all) = read(now["node"].clone())?.ok_or_else(|| Error("That isn't a sprint (iteration) field.".into()))?;
    let (title, start, len) = next_sprint(&all, duration, &today)?;
    let mut iterations: Vec<Value> = all.iter().map(|i| json!({ "id": i.id, "title": i.title, "startDate": i.start_date, "duration": i.duration })).collect();
    iterations.push(json!({ "title": title, "startDate": start, "duration": len }));
    let first = all.first().map_or(start.clone(), |i| i.start_date.clone());
    let input = json!({ "fieldId": field_id, "iterationConfiguration": { "startDate": first, "duration": duration.max(1), "iterations": iterations } });
    let done = gh.mutate(SPRINT_FIELD_UPDATE, json!({ "i": input })).await?;
    let (_, after) = read(done["updateProjectV2Field"]["projectV2Field"].clone())?.ok_or_else(|| Error("GitHub didn't return the sprints.".into()))?;
    // Never lose a sprint: every one sent back must still be there, with its id.
    if let Some(gone) = all.iter().find(|i| !after.iter().any(|a| a.id == i.id)) {
        return Err(Error(format!("GitHub dropped {} while adding a sprint; check the project's Sprint field.", gone.title)));
    }
    Ok(after)
}

#[tauri::command]
pub async fn sprint_add(gh: State<'_, GitHub>, field_id: String, today: String) -> Result<Vec<Iteration>> {
    sprint_add_with(&gh, field_id, today).await
}

// ---------------------------------------------------------------- commands

#[tauri::command]
pub async fn project_apply(gh: State<'_, GitHub>, project_id: String, ops: Vec<Op>) -> Result<Vec<OpResult>> {
    apply(&gh, &project_id, &ops).await
}

#[tauri::command]
pub async fn projects_list(gh: State<'_, GitHub>, owners: Vec<String>) -> Result<Vec<ProjectSummary>> {
    list(&gh, &owners).await
}

#[tauri::command]
pub async fn project_load(gh: State<'_, GitHub>, owner: String, number: u64) -> Result<ProjectData> {
    load(&gh, &owner, number).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> Value {
        let path = format!("{}/tests/fixtures/{name}", env!("CARGO_MANIFEST_DIR"));
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    #[test]
    fn next_sprint_follows_the_last() {
        let it = |id: &str, title: &str, start: &str, duration: u32| Iteration { id: id.into(), title: title.into(), start_date: start.into(), duration, completed: false };
        let all = [it("a", "Sprint 3", "2026-12-07", 7), it("b", "Sprint 4", "2026-12-28", 7), it("c", "Sprint 2", "2026-11-30", 7)];
        assert_eq!(next_sprint(&all, 7, "2026-12-05").unwrap(), ("Sprint 5".into(), "2027-01-04".into(), 7));
        assert_eq!(next_sprint(&[it("a", "Iteration 9", "2028-02-20", 14)], 7, "x").unwrap(), ("Iteration 10".into(), "2028-03-05".into(), 14));
        assert_eq!(next_sprint(&[it("a", "Kickoff", "2026-01-01", 7)], 7, "x").unwrap().0, "Sprint 2");
        assert_eq!(next_sprint(&[], 14, "2026-12-05").unwrap(), ("Sprint 1".into(), "2026-12-05".into(), 14));
        for d in ["1970-01-01", "2024-02-29", "2026-12-31", "2000-03-01"] {
            assert_eq!(date_from_days(days_from_date(d).unwrap()), d);
        }
    }

    #[test]
    fn ops_parse_from_the_frontend_shape() {
        let ops: Vec<Op> = serde_json::from_value(json!([
            { "op": "setSprint", "itemId": "PVTI_1", "fieldId": "F", "iterationId": "abc1" },
            { "op": "position", "itemId": "PVTI_1", "afterId": null },
            { "op": "close", "issueId": "I_1", "reason": "COMPLETED" },
            { "op": "reorderSub", "parentId": "I_p", "childId": "I_c", "afterId": "I_a", "beforeId": null }
        ]))
        .unwrap();
        assert_eq!(ops[1], Op::Position { item_id: "PVTI_1".into(), after_id: None });
        assert_eq!(ops.len(), 4);
    }

    #[test]
    fn batch_document_uses_variables() {
        let ops = vec![
            Op::SetSprint { item_id: "PVTI_1".into(), field_id: "F".into(), iteration_id: "it1".into() },
            Op::ClearField { item_id: "PVTI_1".into(), field_id: "S".into() },
            Op::Position { item_id: "PVTI_1".into(), after_id: Some("PVTI_0".into()) },
        ];
        let (doc, vars) = batch_document("PVT_x", &ops).unwrap();
        assert!(doc.starts_with("mutation($i0: UpdateProjectV2ItemFieldValueInput!, $i1: ClearProjectV2ItemFieldValueInput!, $i2: UpdateProjectV2ItemPositionInput!)"));
        assert!(doc.contains("m2: updateProjectV2ItemPosition(input: $i2) { clientMutationId }"));
        assert_eq!(vars["i0"]["value"]["iterationId"], "it1");
        assert_eq!(vars["i2"]["afterId"], "PVTI_0");
        // Ids are never put in the document itself.
        assert!(!doc.contains("PVTI_1"));
    }

    #[test]
    fn rejects_bad_ids_and_reasons() {
        let bad = Op::SetStatus { item_id: "x\") { evil }".into(), field_id: "F".into(), option_id: "o".into() };
        assert!(mutation("PVT_x", &bad).is_err());
        assert!(mutation("PVT_x", &Op::Close { issue_id: "I".into(), reason: "WONTFIX".into() }).is_err());
        assert!(mutation("PVT x", &Op::Reopen { issue_id: "I".into() }).is_err());
        assert!(mutation("P", &Op::ReorderSub { parent_id: "a".into(), child_id: "b".into(), after_id: None, before_id: None }).is_err());
    }

    #[test]
    fn per_op_results() {
        let answer = json!({
            "data": { "m0": { "clientMutationId": null }, "m1": null, "m2": { "clientMutationId": null } },
            "errors": [{ "path": ["m1"], "message": "Could not resolve to a node with the global id of 'PVTI_gone'" }]
        });
        let r = batch_results(3, &answer);
        assert_eq!(r[0], OpResult { ok: true, error: None });
        assert!(!r[1].ok && r[1].error.as_deref().unwrap().contains("PVTI_gone"));
        assert!(r[2].ok, "GitHub runs later ops after a failure");
        // A request-level error (no data) fails every op with its message.
        let all = batch_results(2, &json!({ "data": null, "errors": [{ "message": "Something went wrong" }] }));
        assert!(all.iter().all(|r| !r.ok && r.error.as_deref() == Some("Something went wrong")));
    }

    #[test]
    fn logins() {
        assert!(login("teenygrad").is_ok());
        assert!(login("a-b1").is_ok());
        assert!(login("").is_err());
        assert!(login("a/b").is_err());
        assert!(login("a b").is_err());
        assert!(login(&"x".repeat(40)).is_err());
    }

    #[test]
    fn summaries_skip_closed() {
        let nodes = json!({ "nodes": [
            { "id": "P1", "number": 2, "title": "teenygrad", "url": "u", "closed": false, "items": { "totalCount": 84 } },
            { "id": "P2", "number": 1, "title": "old", "url": "u", "closed": true, "items": { "totalCount": 3 } },
            null
        ] });
        let out = parse_summaries("teenygrad", nodes).unwrap();
        assert_eq!(out.len(), 1);
        assert_eq!(out[0], ProjectSummary { owner: "teenygrad".into(), number: 2, id: "P1".into(), title: "teenygrad".into(), url: "u".into(), items: 84 });
    }

    #[test]
    fn teenygrad_fields() {
        let p = fixture("teenygrad-project.json");
        let raw: RawProject = serde_json::from_value(p["data"]["repositoryOwner"]["projectV2"].clone()).unwrap();
        assert_eq!(raw.number, 2);
        let fields = parse_fields(raw.fields.into_vec()).unwrap();
        let sprint = fields.iter().find_map(|f| match f {
            Field::Iteration { name, iterations, duration, .. } if name == "Sprint" => Some((iterations, *duration)),
            _ => None,
        });
        let (iterations, duration) = sprint.expect("Sprint iteration field");
        assert_eq!(duration, 7);
        assert_eq!(iterations.iter().map(|i| i.title.as_str()).collect::<Vec<_>>(), ["Sprint 1", "Sprint 2", "Sprint 3", "Sprint 4"]);
        assert!(iterations.windows(2).all(|w| w[0].start_date < w[1].start_date), "sorted by date");
        let status = fields.iter().find_map(|f| match f {
            Field::SingleSelect { name, options, .. } if name == "Status" => Some(options.iter().map(|o| o.name.as_str()).collect::<Vec<_>>()),
            _ => None,
        });
        assert_eq!(status.unwrap(), ["Backlog", "Todo", "In Progress", "In Review", "Done"]);
        // Only iteration and single-select fields are kept.
        assert!(fields.len() >= 2);
    }

    #[test]
    fn completed_iterations_are_marked_and_ordered() {
        let f = json!({ "__typename": "ProjectV2IterationField", "id": "F", "name": "Sprint", "configuration": {
            "duration": 14, "startDay": 1,
            "iterations": [{ "id": "c", "title": "S3", "startDate": "2026-02-01", "duration": 14 }],
            "completedIterations": [{ "id": "b", "title": "S2", "startDate": "2026-01-15", "duration": 14 }, { "id": "a", "title": "S1", "startDate": "2026-01-01", "duration": 14 }]
        } });
        let out = parse_fields(vec![f, json!({ "__typename": "ProjectV2Field", "id": "T", "name": "Title" })]).unwrap();
        assert_eq!(out.len(), 1);
        let Field::Iteration { iterations, .. } = &out[0] else { panic!() };
        assert_eq!(iterations.iter().map(|i| (i.id.as_str(), i.completed)).collect::<Vec<_>>(), [("a", true), ("b", true), ("c", false)]);
    }

    #[test]
    fn teenygrad_items() {
        let page: RawItemsPage = serde_json::from_value(fixture("teenygrad-items.json")["data"]["node"]["items"].clone()).unwrap();
        let mut items = Vec::new();
        let mut counts = Counts::default();
        parse_items(page, &mut items, &mut counts);
        assert_eq!(items.len(), 84);
        assert_eq!((counts.pull_requests, counts.drafts, counts.hidden), (0, 0, 0));
        // Every item has a Status value; hierarchy matches what the spec recorded.
        assert!(items.iter().all(|i| !i.values.is_empty()));
        assert_eq!(items.iter().filter(|i| i.issue.parent.is_some()).count(), 54);
        assert_eq!(items.iter().filter(|i| !i.issue.sub_issues.is_empty()).count(), 6);
        assert!(items.iter().all(|i| i.issue.sub_issues.len() as u64 == i.issue.sub_total.min(100)));
        assert!(items.iter().all(|i| i.issue.repo == "teenygrad/teenygrad" && !i.issue.repo_id.is_empty()));
        // Parents in the project resolve to items.
        let ids: std::collections::HashSet<&str> = items.iter().map(|i| i.issue.id.as_str()).collect();
        assert!(items.iter().filter_map(|i| i.issue.parent.as_ref()).all(|p| ids.contains(p.id.as_str())));
    }

    #[test]
    fn other_item_kinds_are_counted() {
        let page: RawItemsPage = serde_json::from_value(json!({
            "pageInfo": { "hasNextPage": false, "endCursor": null },
            "nodes": [
                { "id": "I1", "type": "PULL_REQUEST", "fieldValues": { "nodes": [] }, "content": {} },
                { "id": "I2", "type": "DRAFT_ISSUE", "fieldValues": { "nodes": [] }, "content": {} },
                { "id": "I3", "type": "REDACTED", "fieldValues": { "nodes": [] }, "content": null },
                { "id": "I4", "type": "ISSUE", "fieldValues": { "nodes": [{}, { "optionId": "o1", "field": { "id": "F1" } }, { "iterationId": "it", "field": { "id": "F2" } }] },
                  "content": { "id": "X", "number": 7, "title": "t", "url": "u", "state": "OPEN", "stateReason": null, "updatedAt": "d",
                    "repository": { "id": "R", "nameWithOwner": "o/r" }, "issueType": null,
                    "labels": { "nodes": [] }, "assignees": { "nodes": [] }, "parent": null,
                    "subIssues": { "nodes": [] }, "subIssuesSummary": { "total": 0, "completed": 0 },
                    "closedByPullRequestsReferences": { "nodes": [{ "number": 9, "url": "p", "state": "MERGED", "isDraft": false, "repository": { "nameWithOwner": "o/r" } }] } } },
                null
            ]
        })).unwrap();
        let mut items = Vec::new();
        let mut counts = Counts::default();
        parse_items(page, &mut items, &mut counts);
        assert_eq!((counts.pull_requests, counts.drafts, counts.hidden), (1, 1, 1));
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].values, BTreeMap::from([("F1".to_string(), "o1".to_string()), ("F2".to_string(), "it".to_string())]));
        assert_eq!(items[0].issue.pull_requests[0].state, "MERGED");
    }

    /// Live check against GitHub (needs `gh auth`): `cargo test live_teenygrad -- --ignored --nocapture`
    /// (with `GHBUDDY_DUMP=<file>` to save the loaded ProjectData as JSON).
    #[tokio::test]
    #[ignore]
    async fn live_teenygrad() {
        let gh = GitHub::default();
        let list = list(&gh, &["teenygrad".to_string()]).await.unwrap();
        println!("projects: {:?}", list.iter().map(|p| format!("#{} {} ({} items)", p.number, p.title, p.items)).collect::<Vec<_>>());
        let p = load(&gh, "teenygrad", 2).await.unwrap();
        let sprint = p.fields.iter().find_map(|f| match f { Field::Iteration { id, iterations, .. } => Some((id, iterations)), _ => None }).unwrap();
        let status = p.fields.iter().find_map(|f| match f { Field::SingleSelect { id, name, options } if name == "Status" => Some((id, options)), _ => None }).unwrap();
        let name_of = |opt: Option<&String>| opt.and_then(|o| status.1.iter().find(|s| &s.id == o)).map_or("-", |s| s.name.as_str());
        let sprint_of = |it: Option<&String>| it.and_then(|i| sprint.1.iter().find(|s| &s.id == i)).map_or("-", |s| s.title.as_str());
        // GHBUDDY_DUMP=<file>: also save the ProjectData the frontend gets (for UI checks).
        if let Ok(path) = std::env::var("GHBUDDY_DUMP") {
            std::fs::write(path, serde_json::to_string(&p).unwrap()).unwrap();
        }
        println!("{} #{}: {} issue items (PRs {}, drafts {}, hidden {})", p.title, p.number, p.items.len(), p.pull_requests, p.drafts, p.hidden);
        for i in p.items.iter().take(12) {
            println!(
                "  #{:<4} {:<8} sprint={:<9} status={:<11} parent={:<6} subs={} {}",
                i.issue.number,
                i.issue.issue_type.as_ref().map_or("-", |t| t.name.as_str()),
                sprint_of(i.values.get(sprint.0)),
                name_of(i.values.get(status.0)),
                i.issue.parent.as_ref().map_or("-".to_string(), |p| format!("#{}", p.number)),
                i.issue.sub_issues.len(),
                i.issue.title.chars().take(50).collect::<String>()
            );
        }
        // Every item loads (the project grows, so no fixed count).
        assert!(p.items.len() >= 84, "{}", p.items.len());
        assert_eq!(p.hidden, 0);
    }

    /// Live writes against the throwaway sandbox project (arshadm's "GHBuddy test", #1):
    /// `cargo test live_sandbox_apply -- --ignored --nocapture`. Moves an issue into the
    /// current sprint with Todo and to the top, checks by reloading, then undoes it.
    #[tokio::test]
    #[ignore]
    async fn live_sandbox_apply() {
        let gh = GitHub::default();
        let p = load(&gh, "arshadm", 1).await.unwrap();
        assert_eq!(p.title, "GHBuddy test", "only ever write to the sandbox");
        let (sprint_id, its) = p.fields.iter().find_map(|f| match f { Field::Iteration { id, iterations, .. } => Some((id.clone(), iterations.clone())), _ => None }).unwrap();
        let (status_id, opts) = p.fields.iter().find_map(|f| match f { Field::SingleSelect { id, name, options } if name == "Status" => Some((id.clone(), options)), _ => None }).unwrap();
        let todo = opts.iter().find(|o| o.name == "Todo").unwrap().id.clone();
        let current = its.iter().find(|i| i.title == "Sprint 2").unwrap().id.clone();
        // The last top-level issue (a bug), so moving it to the top is a real change.
        let item = p.items.iter().find(|i| i.issue.title == "Bug: off-by-one in range scan").unwrap();
        let before_sprint = item.values.get(&sprint_id).cloned();
        let before_status = item.values.get(&status_id).cloned();
        let idx = p.items.iter().position(|i| i.id == item.id).unwrap();
        let before_after = (idx > 0).then(|| p.items[idx - 1].id.clone());
        println!("moving #{} {:?} (sprint {:?}, status {:?})", item.issue.number, item.issue.title, before_sprint, before_status);

        let ops = vec![
            Op::SetSprint { item_id: item.id.clone(), field_id: sprint_id.clone(), iteration_id: current.clone() },
            Op::SetStatus { item_id: item.id.clone(), field_id: status_id.clone(), option_id: todo.clone() },
            Op::Position { item_id: item.id.clone(), after_id: None },
        ];
        let r = apply(&gh, &p.id, &ops).await.unwrap();
        assert!(r.iter().all(|x| x.ok), "{r:?}");
        let q = load(&gh, "arshadm", 1).await.unwrap();
        assert_eq!(q.items[0].id, item.id, "moved to the top");
        assert_eq!(q.items[0].values.get(&sprint_id), Some(&current));
        assert_eq!(q.items[0].values.get(&status_id), Some(&todo));

        // Undo, as the frontend's inverse plan would.
        let restore = |field: &str, old: &Option<String>, sprint: bool| match old {
            Some(v) if sprint => Op::SetSprint { item_id: item.id.clone(), field_id: field.into(), iteration_id: v.clone() },
            Some(v) => Op::SetStatus { item_id: item.id.clone(), field_id: field.into(), option_id: v.clone() },
            None => Op::ClearField { item_id: item.id.clone(), field_id: field.into() },
        };
        let undo = vec![
            Op::Position { item_id: item.id.clone(), after_id: before_after.clone() },
            restore(&status_id, &before_status, false),
            restore(&sprint_id, &before_sprint, true),
        ];
        let r = apply(&gh, &p.id, &undo).await.unwrap();
        assert!(r.iter().all(|x| x.ok), "{r:?}");
        let z = load(&gh, "arshadm", 1).await.unwrap();
        let back = z.items.iter().position(|i| i.id == item.id).unwrap();
        assert_eq!(back, idx, "position restored");
        assert_eq!(z.items[back].values.get(&sprint_id), before_sprint.as_ref());
        assert_eq!(z.items[back].values.get(&status_id), before_status.as_ref());

        // A bad id in the middle: the others still apply, and only it fails.
        let r = apply(&gh, &p.id, &[
            Op::SetStatus { item_id: item.id.clone(), field_id: status_id.clone(), option_id: todo.clone() },
            Op::SetStatus { item_id: "PVTI_doesnotexist".into(), field_id: status_id.clone(), option_id: todo.clone() },
            restore(&status_id, &before_status, false),
        ]).await.unwrap();
        assert_eq!(r.iter().map(|x| x.ok).collect::<Vec<_>>(), [true, false, true]);

        // Close as completed (the board's Done), check, then reopen.
        let issue_id = item.issue.id.clone();
        let r = apply(&gh, &p.id, &[Op::Close { issue_id: issue_id.clone(), reason: "COMPLETED".into() }]).await.unwrap();
        assert!(r[0].ok, "{r:?}");
        let c = load(&gh, "arshadm", 1).await.unwrap();
        let closed = c.items.iter().find(|i| i.issue.id == issue_id).unwrap();
        assert_eq!((closed.issue.state.as_str(), closed.issue.state_reason.as_deref()), ("CLOSED", Some("COMPLETED")));
        let r = apply(&gh, &p.id, &[Op::Reopen { issue_id: issue_id.clone() }]).await.unwrap();
        assert!(r[0].ok, "{r:?}");
        let o = load(&gh, "arshadm", 1).await.unwrap();
        assert_eq!(o.items.iter().find(|i| i.issue.id == issue_id).unwrap().issue.state, "OPEN");
        println!("ok: moved, verified, undone; partial failure reported per op; closed and reopened");
    }

    /// Live sub-issue writes on the sandbox: re-parent, place, reorder, then put it all back.
    /// `cargo test live_sandbox_subissues -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn live_sandbox_subissues() {
        let gh = GitHub::default();
        let p = load(&gh, "arshadm", 1).await.unwrap();
        assert_eq!(p.title, "GHBuddy test", "only ever write to the sandbox");
        let by_title = |p: &ProjectData, t: &str| p.items.iter().find(|i| i.issue.title == t).unwrap().issue.id.clone();
        let subs = |p: &ProjectData, id: &str| p.items.iter().find(|i| i.issue.id == id).unwrap().issue.sub_issues.clone();
        let parent = |p: &ProjectData, id: &str| p.items.iter().find(|i| i.issue.id == id).unwrap().issue.parent.as_ref().map(|x| x.id.clone());
        let compaction = by_title(&p, "Feature A2: compaction");
        let policy = by_title(&p, "Task: size-tiered policy");
        let bug = by_title(&p, "Bug: panic on empty input");
        let wal = by_title(&p, "Feature A1: write-ahead log");
        let wal_subs = subs(&p, &wal);
        let compaction_subs = subs(&p, &compaction);
        assert_eq!(wal_subs.len(), 3);
        assert_eq!(parent(&p, &bug), None);

        // The bug becomes a sub-issue of "compaction", placed before its task.
        let r = apply(&gh, &p.id, &[
            Op::SetParent { parent_id: compaction.clone(), child_id: bug.clone() },
            Op::ReorderSub { parent_id: compaction.clone(), child_id: bug.clone(), after_id: None, before_id: Some(policy.clone()) },
            // And within "write-ahead log": move the last task after the first.
            Op::ReorderSub { parent_id: wal.clone(), child_id: wal_subs[2].clone(), after_id: Some(wal_subs[0].clone()), before_id: None },
        ]).await.unwrap();
        assert!(r.iter().all(|x| x.ok), "{r:?}");
        let q = load(&gh, "arshadm", 1).await.unwrap();
        assert_eq!(parent(&q, &bug), Some(compaction.clone()));
        // Other sub-issues may exist (e.g. from live_sandbox_create): check the order around ours.
        let cs = subs(&q, &compaction);
        let at = |id: &str| cs.iter().position(|x| x == id).unwrap();
        assert_eq!(at(&bug) + 1, at(&policy), "{cs:?}");
        assert_eq!(subs(&q, &wal), [wal_subs[0].clone(), wal_subs[2].clone(), wal_subs[1].clone()]);

        // Undo: top level again; the task back last.
        let r = apply(&gh, &p.id, &[
            Op::RemoveParent { parent_id: compaction.clone(), child_id: bug.clone() },
            Op::ReorderSub { parent_id: wal.clone(), child_id: wal_subs[2].clone(), after_id: Some(wal_subs[1].clone()), before_id: None },
        ]).await.unwrap();
        assert!(r.iter().all(|x| x.ok), "{r:?}");
        let z = load(&gh, "arshadm", 1).await.unwrap();
        assert_eq!(parent(&z, &bug), None);
        assert_eq!(subs(&z, &compaction), compaction_subs);
        assert_eq!(subs(&z, &wal), wal_subs);
        println!("ok: re-parented, placed, reordered, and restored");
    }

    /// Live issue edits on the sandbox (spec §7.4): title, type, labels, assignees, comment
    /// and description, each checked through `issue_detail` and put back.
    /// `cargo test live_sandbox_issue_edits -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn live_sandbox_issue_edits() {
        let gh = GitHub::default();
        let p = load(&gh, "arshadm", 1).await.unwrap();
        assert_eq!(p.title, "GHBuddy test", "only ever write to the sandbox");
        let item = p.items.iter().find(|i| i.issue.title == "Task: size-tiered policy").unwrap();
        let id = item.issue.id.clone();
        let before = issue_detail_with(&gh, id.clone(), None).await.unwrap();
        let meta = repo_meta_with(&gh, "arshadm".into(), "ghbuddy-sandbox".into()).await.unwrap();
        let find = |list: &str, key: &str, val: &str| -> String {
            meta[list]["nodes"].as_array().unwrap().iter().find(|n| n[key] == val).unwrap_or_else(|| panic!("{list} {val}"))["id"].as_str().unwrap().to_string()
        };
        let bug = find("issueTypes", "name", "Bug");
        let task = find("issueTypes", "name", "Task");
        let label = meta["labels"]["nodes"][0]["id"].as_str().unwrap().to_string();
        let me = find("assignableUsers", "login", "arshadm");

        let title = before["title"].as_str().unwrap().to_string();
        let body = before["body"].as_str().unwrap_or("").to_string();
        issue_update_with(&gh, id.clone(), Some(format!("{title} (edited)")), Some("Edited **body**".into())).await.unwrap();
        issue_set_type_with(&gh, id.clone(), Some(bug)).await.unwrap();
        issue_labels_with(&gh, id.clone(), vec![label.clone()], vec![]).await.unwrap();
        issue_assignees_with(&gh, id.clone(), vec![me.clone()], vec![]).await.unwrap();
        let c = issue_comment_with(&gh, id.clone(), "GHBuddy live test comment".into()).await.unwrap();
        assert!(c["id"].is_string(), "{c}");

        let d = issue_detail_with(&gh, id.clone(), None).await.unwrap();
        assert_eq!(d["title"], format!("{title} (edited)"));
        assert_eq!(d["body"], "Edited **body**");
        assert_eq!(d["issueType"]["name"], "Bug");
        assert!(d["labels"]["nodes"].as_array().unwrap().iter().any(|l| l["id"] == label.as_str()));
        assert!(d["assignees"]["nodes"].as_array().unwrap().iter().any(|a| a["login"] == "arshadm"));
        assert!(d["comments"]["nodes"].as_array().unwrap().iter().any(|x| x["id"] == c["id"]));
        assert!(issue_update_with(&gh, id.clone(), Some("  ".into()), None).await.is_err(), "empty title refused");

        // Put it back (the comment stays: there's no delete in the app).
        issue_update_with(&gh, id.clone(), Some(title.clone()), Some(body.clone())).await.unwrap();
        issue_set_type_with(&gh, id.clone(), Some(task)).await.unwrap();
        issue_labels_with(&gh, id.clone(), vec![], vec![label]).await.unwrap();
        issue_assignees_with(&gh, id.clone(), vec![], vec![me]).await.unwrap();
        let z = issue_detail_with(&gh, id, None).await.unwrap();
        assert_eq!((z["title"].as_str(), z["issueType"]["name"].as_str()), (Some(title.as_str()), Some("Task")));
        assert_eq!(z["labels"]["nodes"].as_array().unwrap().len(), before["labels"]["nodes"].as_array().unwrap().len());
        assert_eq!(z["assignees"]["nodes"].as_array().unwrap().len(), before["assignees"]["nodes"].as_array().unwrap().len());
        println!("ok: title, body, type, label, assignee and comment written, read back and restored");
    }

    /// Live create on the sandbox (spec §4.4): a top-level issue and a sub-issue (which the
    /// project's auto-add workflow may add first), each in the project exactly once; then
    /// both are closed as not planned to keep the sandbox tidy.
    /// `cargo test live_sandbox_create -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn live_sandbox_create() {
        let gh = GitHub::default();
        let p = load(&gh, "arshadm", 1).await.unwrap();
        assert_eq!(p.title, "GHBuddy test", "only ever write to the sandbox");
        let parent = p.items.iter().find(|i| i.issue.title == "Feature A2: compaction").unwrap();
        let repo_id = parent.issue.repo_id.clone();
        let meta = repo_meta_with(&gh, "arshadm".into(), "ghbuddy-sandbox".into()).await.unwrap();
        let task = meta["issueTypes"]["nodes"].as_array().unwrap().iter().find(|t| t["name"] == "Task").unwrap()["id"].as_str().unwrap().to_string();

        let label = meta["labels"]["nodes"][0]["id"].as_str().unwrap().to_string();
        let me = meta["assignableUsers"]["nodes"].as_array().unwrap().iter().find(|u| u["login"] == "arshadm").unwrap()["id"].as_str().unwrap().to_string();
        let extra = NewIssueExtra { body: Some("Made by the live create test.".into()), label_ids: vec![label.clone()], assignee_ids: vec![me] };
        let top = issue_create_with(&gh, p.id.clone(), repo_id.clone(), "GHBuddy live create (top)".into(), Some(task.clone()), None, extra).await.unwrap();
        assert_eq!(top.issue.issue_type.as_ref().map(|t| t.name.as_str()), Some("Task"));
        assert!(top.issue.labels.iter().any(|l| l.id == label), "label set at creation");
        assert!(top.issue.assignees.iter().any(|a| a.login == "arshadm"), "assignee set at creation");
        let d = issue_detail_with(&gh, top.issue.id.clone(), None).await.unwrap();
        assert_eq!(d["body"], "Made by the live create test.");
        assert!(top.issue.parent.is_none());
        let sub = issue_create_with(&gh, p.id.clone(), repo_id, "GHBuddy live create (sub)".into(), Some(task), Some(parent.issue.id.clone()), NewIssueExtra::default()).await.unwrap();
        assert_eq!(sub.issue.parent.as_ref().map(|x| x.id.as_str()), Some(parent.issue.id.as_str()));

        // GitHub's item listing can lag a few seconds behind a new item: wait for it,
        // and never see it twice.
        for attempt in 0.. {
            let q = load(&gh, "arshadm", 1).await.unwrap();
            let counts = [&top, &sub].map(|it| q.items.iter().filter(|i| i.issue.id == it.issue.id).count());
            assert!(counts.iter().all(|&n| n <= 1), "duplicated in the project: {counts:?}");
            if counts == [1, 1] {
                break;
            }
            assert!(attempt < 15, "not listed in the project after 15s: {counts:?}");
            std::thread::sleep(std::time::Duration::from_secs(1));
        }
        let r = apply(&gh, &p.id, &[Op::Close { issue_id: top.issue.id.clone(), reason: "NOT_PLANNED".into() }, Op::Close { issue_id: sub.issue.id.clone(), reason: "NOT_PLANNED".into() }]).await.unwrap();
        assert!(r.iter().all(|x| x.ok), "{r:?}");
        println!("ok: created #{} and sub-issue #{} once each in the project; closed both", top.issue.number, sub.issue.number);
    }

    /// Live "New sprint" on the sandbox: the next sprint is added after the last, every
    /// existing sprint keeps its id and its issues; then the new one is removed again.
    /// `cargo test live_sandbox_sprint_add -- --ignored --nocapture`.
    #[tokio::test]
    #[ignore]
    async fn live_sandbox_sprint_add() {
        let gh = GitHub::default();
        let p = load(&gh, "arshadm", 1).await.unwrap();
        assert_eq!(p.title, "GHBuddy test", "only ever write to the sandbox");
        let (field_id, before, duration) = p.fields.iter().find_map(|f| match f { Field::Iteration { id, iterations, duration, .. } => Some((id.clone(), iterations.clone(), *duration)), _ => None }).unwrap();
        let item = p.items.iter().find(|i| i.issue.state == "OPEN").unwrap();
        let keep = before.iter().find(|i| !i.completed).unwrap();
        let r = apply(&gh, &p.id, &[Op::SetSprint { item_id: item.id.clone(), field_id: field_id.clone(), iteration_id: keep.id.clone() }]).await.unwrap();
        assert!(r[0].ok, "{r:?}");

        let after = sprint_add_with(&gh, field_id.clone(), "2026-12-05".into()).await.unwrap();
        assert_eq!(after.len(), before.len() + 1);
        let new = after.iter().find(|a| !before.iter().any(|b| b.id == a.id)).unwrap();
        let (title, start, _) = next_sprint(&before, duration, "x").unwrap();
        assert_eq!((&new.title, &new.start_date), (&title, &start));
        let q = load(&gh, "arshadm", 1).await.unwrap();
        let v = q.items.iter().find(|i| i.id == item.id).unwrap().values.get(&field_id).cloned();
        assert_eq!(v.as_deref(), Some(keep.id.as_str()), "the issue kept its sprint");

        // Put it back: the old sprints only, and the issue out of its sprint.
        let iterations: Vec<Value> = before.iter().map(|i| json!({ "id": i.id, "title": i.title, "startDate": i.start_date, "duration": i.duration })).collect();
        let input = json!({ "fieldId": field_id, "iterationConfiguration": { "startDate": before[0].start_date, "duration": duration, "iterations": iterations } });
        gh.mutate(SPRINT_FIELD_UPDATE, json!({ "i": input })).await.unwrap();
        apply(&gh, &p.id, &[Op::ClearField { item_id: item.id.clone(), field_id: field_id.clone() }]).await.unwrap();
        let z = load(&gh, "arshadm", 1).await.unwrap();
        let ids = |p: &ProjectData| p.fields.iter().find_map(|f| match f { Field::Iteration { iterations, .. } => Some(iterations.iter().map(|i| i.id.clone()).collect::<Vec<_>>()), _ => None }).unwrap();
        assert_eq!(ids(&z), before.iter().map(|i| i.id.clone()).collect::<Vec<_>>());
        println!("ok: added {} ({}), #{} stayed in {}; removed it again", new.title, new.start_date, item.issue.number, keep.title);
    }

}
