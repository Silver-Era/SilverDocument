use chrono::{SecondsFormat, Utc};

// 获取当前 UTC 时间的 ISO 8601 字符串
pub fn now_iso8601() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}
