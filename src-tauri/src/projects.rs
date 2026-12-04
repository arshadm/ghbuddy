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

pub(crate) const ITEMS_QUERY: &str = r#"query($id: ID!, $after: String) {
  node(id: $id) { ... on ProjectV2 {
    items(first: 100, after: $after, orderBy: {field: POSITION, direction: ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id type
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
        }
      }
    }
  } }
}"#;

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

// ---------------------------------------------------------------- commands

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
        assert_eq!(p.items.len(), 84);
    }
}
