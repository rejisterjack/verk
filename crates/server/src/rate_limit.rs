use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use verk_domain::{DomainError, now_ms};

struct Bucket {
    count: u32,
    reset_at_ms: i64,
}

fn buckets() -> &'static Mutex<HashMap<String, Bucket>> {
    static MAP: OnceLock<Mutex<HashMap<String, Bucket>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Sliding fixed-window rate limiter returning `DomainError::RateLimited` (`429` + `Retry-After`)
/// when `key` exceeds `max_requests` within `window_ms`.
pub fn check_rate_limit(key: &str, max_requests: u32, window_ms: i64) -> Result<(), DomainError> {
    let now = now_ms();
    let mut map = buckets().lock().expect("rate limit lock");
    if map.len() >= 4096 && !map.contains_key(key) {
        map.retain(|_, b| b.reset_at_ms > now);
        if map.len() >= 4096 {
            return Err(DomainError::RateLimited {
                message: "Rate limit exceeded".to_string(),
                retry_after_secs: 1,
            });
        }
    }
    let entry = map.entry(key.to_string()).or_insert(Bucket {
        count: 0,
        reset_at_ms: now + window_ms,
    });
    if now >= entry.reset_at_ms {
        entry.count = 0;
        entry.reset_at_ms = now + window_ms;
    }
    entry.count = entry.count.saturating_add(1);
    if entry.count > max_requests {
        let retry_secs = ((entry.reset_at_ms - now + 999) / 1000).max(1) as u64;
        return Err(DomainError::RateLimited {
            message: "Rate limit exceeded".to_string(),
            retry_after_secs: retry_secs,
        });
    }
    Ok(())
}
