use serde::Serialize;

// 应用中文名称
const APP_NAME: &str = "白银纪事";

// 系统连通性响应
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PingResponse {
    pub app_name: String,
    pub version: String,
}

// 连通性探测
#[tauri::command]
pub fn system_ping() -> PingResponse {
    PingResponse {
        app_name: APP_NAME.to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    // 连通性探测应返回应用名称与版本
    #[test]
    fn system_ping_returns_app_name_and_version() {
        let response = system_ping();
        assert_eq!(response.app_name, APP_NAME);
        assert_eq!(response.version, env!("CARGO_PKG_VERSION"));
        assert!(!response.version.is_empty());
    }

    // 连通性响应序列化应使用驼峰字段名
    #[test]
    fn system_ping_serializes_with_camel_case_fields() {
        let response = system_ping();
        let value = serde_json::to_value(&response).expect("序列化响应失败");
        assert_eq!(value, json!({ "appName": APP_NAME, "version": env!("CARGO_PKG_VERSION") }));
    }
}
