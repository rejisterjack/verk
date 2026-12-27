use serde::{Deserialize, Serialize};

/// Structured search query parsed from user input (`status:in_progress priority:high "login bug"`),
/// preserving Verk's `lib/search.ts` filter syntax while targeting SQLite FTS5.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ParsedSearchQuery {
    pub terms: Vec<String>,
    pub phrases: Vec<String>,
    pub status: Vec<String>,
    pub priority: Vec<String>,
    pub assignee: Vec<String>,
    pub label: Vec<String>,
    pub project: Vec<String>,
    pub kind: Vec<String>,
    pub is_archived: Option<bool>,
}

pub fn parse_search_query(raw: &str) -> ParsedSearchQuery {
    let mut parsed = ParsedSearchQuery::default();
    let chars: Vec<char> = raw.trim().chars().collect();
    let mut i = 0;

    while i < chars.len() {
        while i < chars.len() && chars[i].is_whitespace() {
            i += 1;
        }
        if i >= chars.len() {
            break;
        }
        if chars[i] == '"' {
            i += 1;
            let start = i;
            while i < chars.len() && chars[i] != '"' {
                i += 1;
            }
            let phrase: String = chars[start..i].iter().collect();
            if !phrase.trim().is_empty() {
                parsed.phrases.push(phrase.trim().to_string());
            }
            if i < chars.len() && chars[i] == '"' {
                i += 1;
            }
            continue;
        }
        let start = i;
        let mut quoted = false;
        while i < chars.len() && (quoted || !chars[i].is_whitespace()) {
            if chars[i] == '"' {
                quoted = !quoted;
            }
            i += 1;
        }
        let token: String = chars[start..i].iter().collect();
        if let Some((key, val)) = token.split_once(':') {
            let val = val.trim_matches('"');
            if !val.is_empty() {
                match key.to_lowercase().as_str() {
                    "status" | "state" => parsed.status.push(val.to_uppercase()),
                    "priority" | "p" => parsed.priority.push(val.to_uppercase()),
                    "assignee" => parsed.assignee.push(val.to_string()),
                    "label" => parsed.label.push(val.to_string()),
                    "project" => parsed.project.push(val.to_string()),
                    "type" | "kind" => parsed.kind.push(val.to_lowercase()),
                    "is" if val.eq_ignore_ascii_case("archived") => parsed.is_archived = Some(true),
                    "is" if val.eq_ignore_ascii_case("active") => parsed.is_archived = Some(false),
                    _ => parsed.terms.push(token),
                }
                continue;
            }
        }
        parsed.terms.push(token);
    }

    parsed
}

/// Converts a parsed search query into a safe SQLite FTS5 `MATCH` expression.
pub fn to_fts5_match(parsed: &ParsedSearchQuery) -> Option<String> {
    let mut clauses = Vec::new();
    for phrase in &parsed.phrases {
        let escaped = phrase.replace('"', "\"\"");
        clauses.push(format!("\"{escaped}\""));
    }
    for term in &parsed.terms {
        let cleaned: String = term
            .chars()
            .filter(|c| c.is_alphanumeric() || matches!(c, '-' | '_' | '#'))
            .collect();
        if !cleaned.is_empty() {
            clauses.push(format!("\"{cleaned}\"*"));
        }
    }
    if clauses.is_empty() {
        None
    } else {
        Some(clauses.join(" AND "))
    }
}

/// One Unicode character insertion, removal, replacement or adjacent swap.
pub fn search_word_near(needle: &[char], word: &str) -> bool {
    let mut candidate = [char::default(); 33];
    let mut n = 0;
    for ch in word.chars().flat_map(char::to_lowercase) {
        if n == candidate.len() {
            return false;
        }
        candidate[n] = ch;
        n += 1;
    }
    let word = &candidate[..n];
    if word.len().abs_diff(needle.len()) > 1 {
        return false;
    }
    let offset = needle.iter().zip(word).take_while(|(a, b)| a == b).count();
    let (a, b) = (&needle[offset..], &word[offset..]);
    if a.is_empty() || b.is_empty() {
        return true;
    }
    match a.len().cmp(&b.len()) {
        std::cmp::Ordering::Less => a == &b[1..],
        std::cmp::Ordering::Greater => &a[1..] == b,
        std::cmp::Ordering::Equal => {
            a[1..] == b[1..] || (a.len() >= 2 && a[0] == b[1] && a[1] == b[0] && a[2..] == b[2..])
        }
    }
}
