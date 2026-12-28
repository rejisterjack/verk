use chrono::{DateTime, TimeZone, Utc};
use rand::Rng;
use sha2::{Digest, Sha256};
use uuid::Uuid;

/// Generates a compact, URL-safe, lexicographically sortable ID (CUID-like text format).
pub fn new_id() -> String {
    let ts = now_ms() as u64;
    let rand_part: u64 = rand::rng().random();
    format!("c{:011x}{:012x}", ts, rand_part & 0xffff_ffff_ffff)
}

/// Generates a standard UUIDv4 string (used for workflow history spans, tokens, worker IDs).
pub fn new_uuid() -> String {
    Uuid::new_v4().to_string()
}

/// Generates a cryptographically random hex token of `byte_len` random bytes.
pub fn random_token(byte_len: usize) -> String {
    let mut buf = vec![0u8; byte_len];
    rand::rng().fill(&mut buf[..]);
    hex::encode(buf)
}

/// SHA-256 hex digest (used for API key hashes, session token hashes, share link digests).
pub fn sha256_hex(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    hex::encode(hasher.finalize())
}

/// Current UTC epoch time in integer milliseconds (the canonical PostgreSQL timestamp representation).
pub fn now_ms() -> i64 {
    Utc::now().timestamp_millis()
}

/// Formats UTC epoch milliseconds as ISO-8601 (`2026-12-24T14:30:00.000Z`), matching JS `Date.toISOString()`.
pub fn ms_to_iso(ms: i64) -> String {
    Utc.timestamp_millis_opt(ms)
        .single()
        .unwrap_or_else(Utc::now)
        .to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

/// Parses an ISO-8601 date/datetime string (or YYYY-MM-DD) into UTC epoch milliseconds.
pub fn parse_iso_to_ms(input: &str) -> Option<i64> {
    if let Ok(dt) = DateTime::parse_from_rfc3339(input) {
        return Some(dt.timestamp_millis());
    }
    if let Ok(date) = chrono::NaiveDate::parse_from_str(input.trim(), "%Y-%m-%d") {
        return date
            .and_hms_opt(0, 0, 0)
            .map(|ndt| Utc.from_utc_datetime(&ndt).timestamp_millis());
    }
    None
}

/// Turns a display name into a clean URL slug (`Acme Engineering` -> `acme-engineering`).
pub fn slugify(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut last_dash = true;
    for ch in input.trim().chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            last_dash = false;
        } else if !last_dash {
            out.push('-');
            last_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "team".to_string()
    } else {
        trimmed
    }
}

/// Derives a default team key (`ENG`, `ACM`, etc.) from a team name or slug.
pub fn default_team_key(name: &str) -> String {
    let letters: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .map(|c| c.to_ascii_uppercase())
        .take(3)
        .collect();
    if letters.is_empty() {
        "VRK".to_string()
    } else {
        letters
    }
}

/// Formats a canonical issue identifier (`ENG-42`).
pub fn format_issue_key(team_key: &str, number: i64) -> String {
    format!("{}-{number}", team_key.to_uppercase())
}

/// Parses an issue identifier (`ENG-42` or `#42` or `42`) into optional team key + issue number.
pub fn parse_issue_identifier(input: &str) -> Option<(Option<String>, i64)> {
    let trimmed = input.trim();
    if let Some(num_str) = trimmed.strip_prefix('#') {
        return num_str.parse::<i64>().ok().map(|n| (None, n));
    }
    if let Ok(n) = trimmed.parse::<i64>() {
        return Some((None, n));
    }
    let (key, num_str) = trimmed.rsplit_once('-')?;
    if key.is_empty() || !key.chars().all(|c| c.is_ascii_alphanumeric()) {
        return None;
    }
    let n = num_str.parse::<i64>().ok()?;
    Some((Some(key.to_uppercase()), n))
}
