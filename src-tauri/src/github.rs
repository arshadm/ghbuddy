//! GitHub API access with the user's `gh` login: the token comes from
//! `gh auth token` (asked once, asked again after a 401), and every call goes
//! straight to api.github.com (GraphQL for reads that span repos, REST for
//! diffs, reviews and Actions). The token never reaches the webview.

use std::process::Command;
use std::sync::Mutex;

use reqwest::{Method, RequestBuilder, Response, StatusCode};
use serde::Deserialize;
use serde_json::{Value, json};
use tauri::State;

use crate::error::{Error, Result};
use crate::shell;

const API: &str = "https://api.github.com";

pub struct GitHub {
    http: reqwest::Client,
    token: Mutex<Option<String>>,
    /// `gh` path from Settings (empty: find it).
    gh_path: Mutex<Option<String>>,
}

impl Default for GitHub {
    fn default() -> Self {
        let http = reqwest::Client::builder()
            .user_agent(concat!("ghbuddy/", env!("CARGO_PKG_VERSION")))
            .build()
            .expect("HTTP client");
        Self { http, token: Mutex::new(None), gh_path: Mutex::new(None) }
    }
}

impl GitHub {
    async fn token(&self) -> Result<String> {
        if let Some(t) = self.token.lock().unwrap_or_else(|e| e.into_inner()).clone() {
            return Ok(t);
        }
        let given = self.gh_path.lock().unwrap_or_else(|e| e.into_inner()).clone();
        let token = tauri::async_runtime::spawn_blocking(move || gh_token(given.as_deref()))
            .await
            .map_err(|e| Error(e.to_string()))??;
        *self.token.lock().unwrap_or_else(|e| e.into_inner()) = Some(token.clone());
        Ok(token)
    }

    fn forget_token(&self) {
        *self.token.lock().unwrap_or_else(|e| e.into_inner()) = None;
    }

    /// Send a request with auth; on 401 the token is fetched again once
    /// (the user may have re-run `gh auth login`).
    async fn send(&self, make: impl Fn(&reqwest::Client) -> RequestBuilder) -> Result<Response> {
        for attempt in 0..2 {
            let token = self.token().await?;
            let res = make(&self.http)
                .bearer_auth(&token)
                .header("X-GitHub-Api-Version", "2022-11-28")
                .send()
                .await?;
            if res.status() == StatusCode::UNAUTHORIZED && attempt == 0 {
                self.forget_token();
                continue;
            }
            return check(res).await;
        }
        unreachable!()
    }

    async fn rest(&self, method: Method, path: &str, body: Option<Value>) -> Result<Value> {
        let url = format!("{API}{path}");
        let res = self
            .send(|c| {
                let r = c.request(method.clone(), &url).header("Accept", "application/vnd.github+json");
                match &body {
                    Some(b) => r.json(b),
                    None => r,
                }
            })
            .await?;
        if res.status() == StatusCode::NO_CONTENT {
            return Ok(Value::Null);
        }
        let text = res.text().await?;
        if text.trim().is_empty() { Ok(Value::Null) } else { Ok(serde_json::from_str(&text)?) }
    }

    async fn rest_text(&self, path: &str, accept: &str) -> Result<String> {
        let url = format!("{API}{path}");
        // Logs redirect to signed storage URLs; reqwest drops the Authorization
        // header on cross-host redirects.
        let res = self.send(|c| c.get(&url).header("Accept", accept)).await?;
        Ok(res.text().await?)
    }

    async fn graphql(&self, query: &str, variables: Value) -> Result<Value> {
        let body = json!({ "query": query, "variables": variables });
        let res = self.send(|c| c.post(format!("{API}/graphql")).json(&body)).await?;
        let mut v: Value = res.json().await?;
        if let Some(errors) = v.get("errors").and_then(Value::as_array).filter(|e| !e.is_empty()) {
            let msg: Vec<&str> = errors.iter().filter_map(|e| e.get("message").and_then(Value::as_str)).collect();
            if v.get("data").is_none_or(Value::is_null) {
                return Err(Error(format!("GitHub: {}", msg.join("; "))));
            }
        }
        Ok(v["data"].take())
    }
}

/// A non-2xx response as an error with GitHub's message.
async fn check(res: Response) -> Result<Response> {
    let status = res.status();
    if status.is_success() {
        return Ok(res);
    }
    let text = res.text().await.unwrap_or_default();
    let msg = serde_json::from_str::<Value>(&text)
        .ok()
        .and_then(|v| v.get("message").and_then(Value::as_str).map(str::to_string))
        .unwrap_or(text);
    Err(Error(match status {
        StatusCode::UNAUTHORIZED => "GitHub rejected the token: run `gh auth login` and try again".into(),
        _ => format!("GitHub {}: {}", status.as_u16(), msg.trim()),
    }))
}

fn gh_token(given: Option<&str>) -> Result<String> {
    let gh = shell::which("gh", given)
        .ok_or("The GitHub CLI (gh) wasn't found: install it (https://cli.github.com), or set its path in Settings")?;
    let mut cmd = Command::new(&gh);
    cmd.args(["auth", "token", "--hostname", "github.com"]);
    if let Some(p) = shell::child_path() {
        cmd.env("PATH", p);
    }
    let out = cmd.output()?;
    let token = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if !out.status.success() || token.is_empty() {
        let err = String::from_utf8_lossy(&out.stderr);
        return Err(Error(format!("Not logged in to GitHub: run `gh auth login` in a terminal. ({})", err.trim())));
    }
    Ok(token)
}

/// Owner and repo names go into URL paths: only GitHub's own name characters.
fn slug(owner: &str, repo: &str) -> Result<String> {
    let ok = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.')) && s != "." && s != "..";
    if ok(owner) && ok(repo) { Ok(format!("{owner}/{repo}")) } else { Err(Error(format!("Invalid repository: {owner}/{repo}"))) }
}

// ── Commands ────────────────────────────────────────────────────────────────

/// Check the login (and remember the `gh` path from Settings); returns the viewer.
#[tauri::command]
pub async fn auth_status(gh: State<'_, GitHub>, gh_path: Option<String>) -> Result<Value> {
    {
        let mut p = gh.gh_path.lock().unwrap_or_else(|e| e.into_inner());
        if *p != gh_path {
            *p = gh_path;
            gh.forget_token();
        }
    }
    let data = gh.graphql("query { viewer { login name avatarUrl } }", json!({})).await?;
    Ok(data["viewer"].clone())
}

const PR_FIELDS: &str = r#"
fragment pr on PullRequest {
  number title url isDraft createdAt updatedAt additions deletions reviewDecision
  author { login avatarUrl }
  repository { nameWithOwner }
  commits(last: 1) { nodes { commit { statusCheckRollup { state } } } }
}"#;

/// Open PRs awaiting the viewer's review, and the viewer's own open PRs.
#[tauri::command]
pub async fn inbox(gh: State<'_, GitHub>) -> Result<Value> {
    let query = format!(
        r#"query {{
          review: search(query: "is:pr is:open archived:false review-requested:@me", type: ISSUE, first: 50) {{ nodes {{ ...pr }} }}
          reviewed: search(query: "is:pr is:open archived:false reviewed-by:@me -author:@me", type: ISSUE, first: 30) {{ nodes {{ ...pr }} }}
          mine: search(query: "is:pr is:open archived:false author:@me", type: ISSUE, first: 50) {{ nodes {{ ...pr }} }}
        }}
        {PR_FIELDS}"#
    );
    gh.graphql(&query, json!({})).await
}

/// Repositories the viewer pushed to most recently (the Actions page's picker).
#[tauri::command]
pub async fn recent_repos(gh: State<'_, GitHub>) -> Result<Value> {
    let data = gh
        .graphql(
            "query { viewer { repositories(first: 40, orderBy: {field: PUSHED_AT, direction: DESC}, affiliations: [OWNER, COLLABORATOR, ORGANIZATION_MEMBER]) { nodes { nameWithOwner } } } }",
            json!({}),
        )
        .await?;
    Ok(data["viewer"]["repositories"]["nodes"].clone())
}

#[tauri::command]
pub async fn pr_detail(gh: State<'_, GitHub>, owner: String, repo: String, number: u32) -> Result<Value> {
    slug(&owner, &repo)?;
    let query = r#"query($owner: String!, $repo: String!, $number: Int!) {
      repository(owner: $owner, name: $repo) {
        pullRequest(number: $number) {
          id number title body url state isDraft mergeable createdAt updatedAt
          additions deletions changedFiles baseRefName headRefName headRefOid reviewDecision
          author { login avatarUrl }
          reviewRequests(first: 20) { nodes { requestedReviewer { ... on User { login } ... on Team { name } } } }
          reviews(last: 30) { nodes { author { login avatarUrl } state body submittedAt } }
          comments(last: 30) { nodes { author { login avatarUrl } body createdAt } }
          files(first: 100) { nodes { path additions deletions changeType } }
          commits(last: 1) { nodes { commit { oid statusCheckRollup { state contexts(first: 50) { nodes {
            __typename
            ... on CheckRun { name conclusion status detailsUrl }
            ... on StatusContext { context state targetUrl }
          } } } } } }
        }
      }
    }"#;
    let mut data = gh.graphql(query, json!({ "owner": owner, "repo": repo, "number": number })).await?;
    let pr = data["repository"]["pullRequest"].take();
    if pr.is_null() {
        return Err(Error(format!("No pull request {owner}/{repo}#{number}")));
    }
    Ok(pr)
}

/// The PR's unified diff.
#[tauri::command]
pub async fn pr_diff(gh: State<'_, GitHub>, owner: String, repo: String, number: u32) -> Result<String> {
    let s = slug(&owner, &repo)?;
    gh.rest_text(&format!("/repos/{s}/pulls/{number}"), "application/vnd.github.diff").await
}

#[derive(Debug, Deserialize, serde::Serialize)]
pub struct ReviewComment {
    path: String,
    line: u32,
    /// "LEFT" (deleted lines) or "RIGHT" (added and context lines).
    side: String,
    body: String,
}

/// Submit a review: `event` is APPROVE, REQUEST_CHANGES or COMMENT, with
/// optional line comments.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewInput {
    owner: String,
    repo: String,
    number: u32,
    event: String,
    body: String,
    commit_id: Option<String>,
    comments: Vec<ReviewComment>,
}

#[tauri::command]
pub async fn pr_review(gh: State<'_, GitHub>, review: ReviewInput) -> Result<Value> {
    let ReviewInput { owner, repo, number, event, body, commit_id, comments } = review;
    let s = slug(&owner, &repo)?;
    if !matches!(event.as_str(), "APPROVE" | "REQUEST_CHANGES" | "COMMENT") {
        return Err(Error(format!("Unknown review event {event}")));
    }
    let mut payload = json!({ "event": event, "body": body, "comments": comments });
    if let Some(c) = commit_id {
        payload["commit_id"] = json!(c);
    }
    gh.rest(Method::POST, &format!("/repos/{s}/pulls/{number}/reviews"), Some(payload)).await
}

/// Recent workflow runs, optionally for one branch.
#[tauri::command]
pub async fn runs(gh: State<'_, GitHub>, owner: String, repo: String, branch: Option<String>) -> Result<Value> {
    let s = slug(&owner, &repo)?;
    let mut path = format!("/repos/{s}/actions/runs?per_page=40");
    if let Some(b) = branch.filter(|b| !b.is_empty()) {
        path.push_str("&branch=");
        path.push_str(&urlencode(&b));
    }
    let mut v = gh.rest(Method::GET, &path, None).await?;
    Ok(v["workflow_runs"].take())
}

#[tauri::command]
pub async fn run_jobs(gh: State<'_, GitHub>, owner: String, repo: String, run_id: u64) -> Result<Value> {
    let s = slug(&owner, &repo)?;
    let mut v = gh.rest(Method::GET, &format!("/repos/{s}/actions/runs/{run_id}/jobs?per_page=100"), None).await?;
    Ok(v["jobs"].take())
}

#[tauri::command]
pub async fn job_log(gh: State<'_, GitHub>, owner: String, repo: String, job_id: u64) -> Result<String> {
    let s = slug(&owner, &repo)?;
    gh.rest_text(&format!("/repos/{s}/actions/jobs/{job_id}/logs"), "application/vnd.github+json").await
}

/// `action`: "rerun", "rerun-failed" or "cancel".
#[tauri::command]
pub async fn run_action(gh: State<'_, GitHub>, owner: String, repo: String, run_id: u64, action: String) -> Result<()> {
    let s = slug(&owner, &repo)?;
    let tail = match action.as_str() {
        "rerun" => "rerun",
        "rerun-failed" => "rerun-failed-jobs",
        "cancel" => "cancel",
        _ => return Err(Error(format!("Unknown run action {action}"))),
    };
    gh.rest(Method::POST, &format!("/repos/{s}/actions/runs/{run_id}/{tail}"), None).await?;
    Ok(())
}

fn urlencode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn slug_rejects_path_tricks() {
        assert!(slug("arshadm", "ghbuddy").is_ok());
        assert!(slug("a.b-c_d", "x.y").is_ok());
        assert!(slug("..", "x").is_err());
        assert!(slug("a/b", "x").is_err());
        assert!(slug("a", "x?y").is_err());
        assert!(slug("", "x").is_err());
    }

    #[test]
    fn urlencode_branch() {
        assert_eq!(urlencode("feat/x y&z"), "feat/x%20y%26z");
    }
}
