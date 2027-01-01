use crate::infra::error::AppError;
use crate::services::library_service::AppState;
use crate::services::{
    asset_service, book_service, bookmark_service, directory_service, document_service,
    file_chain_service, keybinding_service, library_service, note_service, search_service,
    shelf_service, shortcut_service, stats_service,
};
use serde::Serialize;
use serde_json::{json, Map, Value};

// HTTP 接口响应
#[derive(Debug, Clone)]
pub struct ApiResponse {
    pub status: u16,
    pub content_type: &'static str,
    pub body: Vec<u8>,
}

impl ApiResponse {
    // 成功响应：{ "ok": true, "data": ... }
    pub fn ok<T: Serialize>(data: T) -> Self {
        let payload = json!({ "ok": true, "data": data });
        json_response(200, &payload)
    }

    // 空数据成功响应
    pub fn ok_null() -> Self {
        Self::ok(Value::Null)
    }

    // 错误响应：{ "ok": false, "error": { "code", "message" } }
    pub fn error(code: &str, message: impl Into<String>, status: u16) -> Self {
        let payload = json!({
            "ok": false,
            "error": { "code": code, "message": message.into() }
        });
        json_response(status, &payload)
    }

    // 由应用错误映射响应
    pub fn from_app_error(err: &AppError) -> Self {
        let status = match err.code() {
            "validation" | "invalid_id" => 400,
            "not_found" => 404,
            "conflict" | "unsupported_version" => 409,
            _ => 500,
        };
        Self::error(err.code(), err.message(), status)
    }

    // 构造 400 错误
    pub fn bad_request(message: impl Into<String>) -> Self {
        Self::error("bad_request", message, 400)
    }
}

// 序列化 JSON 响应
fn json_response(status: u16, payload: &Value) -> ApiResponse {
    let body = serde_json::to_vec(payload).unwrap_or_else(|_| {
        r#"{"ok":false,"error":{"code":"internal","message":"响应序列化失败"}}"#
            .as_bytes()
            .to_vec()
    });
    ApiResponse {
        status,
        content_type: "application/json; charset=utf-8",
        body,
    }
}

// 解析查询字符串为键值映射
fn parse_query(query: &str) -> std::collections::HashMap<String, String> {
    let mut map = std::collections::HashMap::new();
    for pair in query.split('&') {
        if pair.is_empty() {
            continue;
        }
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        let decoded_key = urlencoding::decode(key)
            .map(|item| item.into_owned())
            .unwrap_or_else(|_| key.to_string());
        let decoded_value = urlencoding::decode(value)
            .map(|item| item.into_owned())
            .unwrap_or_else(|_| value.to_string());
        map.insert(decoded_key, decoded_value);
    }
    map
}

// 解析请求体 JSON
fn parse_body(body: &[u8]) -> Result<Value, ApiResponse> {
    if body.is_empty() {
        return Ok(Value::Null);
    }
    serde_json::from_slice(body)
        .map_err(|err| ApiResponse::bad_request(format!("请求体不是合法 JSON：{err}")))
}

// 解析请求体 JSON 对象
fn body_object(body: &[u8]) -> Result<Map<String, Value>, ApiResponse> {
    match parse_body(body)? {
        Value::Object(map) => Ok(map),
        Value::Null => Ok(Map::new()),
        _ => Err(ApiResponse::bad_request("请求体必须是 JSON 对象")),
    }
}

// 读取必填字符串字段
fn required_str(map: &Map<String, Value>, key: &str) -> Result<String, ApiResponse> {
    match map.get(key) {
        Some(Value::String(value)) => Ok(value.clone()),
        _ => Err(ApiResponse::bad_request(format!("缺少字符串字段：{key}"))),
    }
}

// 读取可选字符串字段
fn optional_str(map: &Map<String, Value>, key: &str) -> Result<Option<String>, ApiResponse> {
    match map.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(value)) => Ok(Some(value.clone())),
        _ => Err(ApiResponse::bad_request(format!("字段 {key} 必须是字符串"))),
    }
}

// 读取可选字符串数组字段
fn string_array(map: &Map<String, Value>, key: &str) -> Result<Vec<String>, ApiResponse> {
    match map.get(key) {
        Some(Value::Array(items)) => {
            let mut result = Vec::with_capacity(items.len());
            for item in items {
                match item {
                    Value::String(value) => result.push(value.clone()),
                    _ => {
                        return Err(ApiResponse::bad_request(format!(
                            "字段 {key} 的元素必须是字符串"
                        )))
                    }
                }
            }
            Ok(result)
        }
        _ => Err(ApiResponse::bad_request(format!(
            "缺少字符串数组字段：{key}"
        ))),
    }
}

// 读取可选字符串数组字段
fn optional_string_array(
    map: &Map<String, Value>,
    key: &str,
) -> Result<Option<Vec<String>>, ApiResponse> {
    match map.get(key) {
        None | Some(Value::Null) => Ok(None),
        Some(_) => string_array(map, key).map(Some),
    }
}

// 读取必填非负整数索引字段
fn required_index(map: &Map<String, Value>, key: &str) -> Result<usize, ApiResponse> {
    match map.get(key).and_then(Value::as_u64) {
        Some(value) => usize::try_from(value)
            .map_err(|_| ApiResponse::bad_request(format!("字段 {key} 超出范围"))),
        None => Err(ApiResponse::bad_request(format!("缺少非负整数字段：{key}"))),
    }
}

// 统一处理服务结果
fn service_result<T: Serialize>(result: Result<T, AppError>) -> ApiResponse {
    match result {
        Ok(data) => ApiResponse::ok(data),
        Err(err) => ApiResponse::from_app_error(&err),
    }
}

// 路由分发：pure request-response，不依赖 GUI
pub fn dispatch(
    state: &AppState,
    method: &str,
    path: &str,
    query: &str,
    body: &[u8],
) -> ApiResponse {
    let segments: Vec<&str> = path
        .trim_matches('/')
        .split('/')
        .filter(|item| !item.is_empty())
        .collect();
    if segments.len() < 3 || segments[0] != "api" || segments[1] != "v1" {
        return ApiResponse::error("not_found", "未知接口", 404);
    }
    let route = &segments[2..];
    let method = method.to_ascii_uppercase();
    let query_map = parse_query(query);

    match (method.as_str(), route) {
        // 系统信息
        ("GET", ["health"]) => ApiResponse::ok(json!({
            "app_name": "白银纪事",
            "version": env!("CARGO_PKG_VERSION"),
            "api_version": "v1"
        })),

        // 文档库
        ("POST", ["library", "create"]) => match body_object(body) {
            Ok(map) => match (required_str(&map, "root"), required_str(&map, "name")) {
                (Ok(root), Ok(name)) => {
                    service_result(library_service::create_library(state, &root, &name))
                }
                (Err(err), _) | (_, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("POST", ["library", "open"]) => match body_object(body) {
            Ok(map) => match required_str(&map, "root") {
                Ok(root) => service_result(library_service::open_library(state, &root)),
                Err(err) => err,
            },
            Err(err) => err,
        },
        ("GET", ["library", "current"]) => {
            service_result(library_service::current_library(state))
        }
        ("POST", ["library", "close"]) => {
            service_result(library_service::close_library(state).map(|_| Value::Null))
        }
        ("GET", ["library", "recent"]) => {
            service_result(library_service::recent_libraries(state))
        }
        ("GET", ["library", "default"]) => {
            service_result(library_service::default_library(state))
        }
        ("POST", ["library", "default"]) => match body_object(body) {
            Ok(map) => match required_str(&map, "root") {
                Ok(root) => service_result(library_service::set_default_library(state, &root)),
                Err(err) => err,
            },
            Err(err) => err,
        },
        ("DELETE", ["library", "default"]) => service_result(
            library_service::clear_default_library(state).map(|_| Value::Null),
        ),
        ("POST", ["library", "default", "open"]) => {
            service_result(library_service::default_open_library(state))
        }
        ("POST", ["library", "recent", "remove"]) => match body_object(body) {
            Ok(map) => match string_array(&map, "roots") {
                Ok(roots) => {
                    service_result(library_service::remove_recent_libraries(state, roots))
                }
                Err(err) => err,
            },
            Err(err) => err,
        },

        // 书架
        ("GET", ["shelves"]) => {
            service_result(state.with_session(shelf_service::list_shelves))
        }
        ("POST", ["shelves"]) => match body_object(body) {
            Ok(map) => match required_str(&map, "name") {
                Ok(name) => service_result(
                    state.with_session(|session| shelf_service::create_shelf(session, &name)),
                ),
                Err(err) => err,
            },
            Err(err) => err,
        },
        ("POST", ["shelves", "move"]) => match body_object(body) {
            Ok(map) => match (required_str(&map, "id"), required_index(&map, "index")) {
                (Ok(id), Ok(index)) => service_result(
                    state.with_session(|session| shelf_service::move_shelf(session, &id, index)),
                ),
                (Err(err), _) | (_, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("PATCH" | "PUT", ["shelves", id]) => match body_object(body) {
            Ok(map) => match optional_str(&map, "name") {
                Ok(name) => service_result(
                    state.with_session(|session| shelf_service::update_shelf(session, id, name)),
                ),
                Err(err) => err,
            },
            Err(err) => err,
        },
        ("DELETE", ["shelves", id]) => service_result(
            state
                .with_session(|session| shelf_service::delete_shelf(session, id))
                .map(|_| Value::Null),
        ),

        // 书籍
        ("GET", ["books"]) => {
            service_result(state.with_session(book_service::list_books))
        }
        ("POST", ["books"]) => match body_object(body) {
            Ok(map) => match (required_str(&map, "name"), optional_str(&map, "shelf_id")) {
                (Ok(name), Ok(shelf_id)) => service_result(state.with_session(|session| {
                    book_service::create_book_in_shelf(session, &name, shelf_id)
                })),
                (Err(err), _) | (_, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("POST", ["books", "move"]) => match body_object(body) {
            Ok(map) => match (required_str(&map, "id"), required_index(&map, "index")) {
                (Ok(id), Ok(index)) => service_result(
                    state.with_session(|session| book_service::move_book(session, &id, index)),
                ),
                (Err(err), _) | (_, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("POST", ["books", "shelve"]) => match body_object(body) {
            Ok(map) => match (required_str(&map, "id"), optional_str(&map, "shelf_id")) {
                (Ok(id), Ok(shelf_id)) => service_result(state.with_session(|session| {
                    book_service::shelve_book(session, &id, shelf_id)
                })),
                (Err(err), _) | (_, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("PATCH" | "PUT", ["books", id]) => match body_object(body) {
            Ok(map) => match (
                optional_str(&map, "name"),
                optional_str(&map, "description"),
            ) {
                (Ok(name), Ok(description)) => service_result(state.with_session(|session| {
                    book_service::update_book(session, id, name, description)
                })),
                (Err(err), _) | (_, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("PUT" | "POST", ["books", id, "cover"]) => match body_object(body) {
            Ok(map) => match (required_str(&map, "side"), optional_str(&map, "hash")) {
                (Ok(side), Ok(hash)) => service_result(state.with_session(|session| {
                    book_service::set_book_cover(session, id, &side, hash)
                })),
                (Err(err), _) | (_, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("DELETE", ["books", id]) => service_result(
            state.with_session(|session| book_service::delete_book(session, id))
                .map(|_| Value::Null),
        ),

        // 字数统计
        ("GET", ["library", "stats"]) => {
            service_result(state.with_session(stats_service::library_stats))
        }
        ("GET", ["shelves", shelf_id, "stats"]) => service_result(
            state.with_session(|session| stats_service::shelf_stats(session, shelf_id)),
        ),
        ("GET", ["books", book_id, "stats"]) => service_result(
            state.with_session(|session| stats_service::book_stats(session, book_id)),
        ),
        ("GET", ["documents", id, "stats"]) => service_result(
            state.with_session(|session| stats_service::document_stats(session, id)),
        ),

        // 书籍级书签
        ("GET", ["books", book_id, "bookmarks"]) => service_result(
            state.with_session(|session| bookmark_service::list_bookmarks(session, book_id)),
        ),
        ("POST", ["bookmarks"]) => match body_object(body) {
            Ok(map) => {
                let response: Result<ApiResponse, ApiResponse> = (|| {
                    let book_id = required_str(&map, "book_id")?;
                    let name = required_str(&map, "name")?;
                    let tags = optional_string_array(&map, "tags")?.unwrap_or_default();
                    let color = optional_str(&map, "color")?;
                    let kind = optional_str(&map, "kind")?;
                    let description = optional_str(&map, "description")?;
                    let start_at = optional_str(&map, "start_at")?;
                    let end_at = optional_str(&map, "end_at")?;
                    let deadline_at = optional_str(&map, "deadline_at")?;
                    Ok(service_result(state.with_session(|session| {
                        bookmark_service::create_bookmark(
                            session,
                            &book_id,
                            &name,
                            tags,
                            color,
                            kind,
                            description,
                            start_at,
                            end_at,
                            deadline_at,
                        )
                    })))
                })();
                response.unwrap_or_else(|err| err)
            }
            Err(err) => err,
        },
        ("PATCH" | "PUT", ["bookmarks", id]) => match body_object(body) {
            Ok(map) => {
                let response: Result<ApiResponse, ApiResponse> = (|| {
                    let patch = bookmark_service::BookmarkPatch {
                        name: optional_str(&map, "name")?,
                        tags: optional_string_array(&map, "tags")?,
                        color: optional_str(&map, "color")?,
                        kind: optional_str(&map, "kind")?,
                        description: optional_str(&map, "description")?,
                        start_at: optional_str(&map, "start_at")?,
                        end_at: optional_str(&map, "end_at")?,
                        deadline_at: optional_str(&map, "deadline_at")?,
                    };
                    Ok(service_result(state.with_session(|session| {
                        bookmark_service::update_bookmark(session, id, patch)
                    })))
                })();
                response.unwrap_or_else(|err| err)
            }
            Err(err) => err,
        },
        ("DELETE", ["bookmarks", id]) => service_result(
            state
                .with_session(|session| bookmark_service::delete_bookmark(session, id))
                .map(|_| Value::Null),
        ),
        ("PUT", ["bookmarks", id, "documents"]) => match body_object(body) {
            Ok(map) => match string_array(&map, "document_ids") {
                Ok(document_ids) => service_result(state.with_session(|session| {
                    bookmark_service::set_bookmark_documents(session, id, document_ids)
                })),
                Err(err) => err,
            },
            Err(err) => err,
        },

        // 书籍级文件链
        ("GET", ["books", book_id, "file-chain"]) => service_result(
            state.with_session(|session| file_chain_service::get_file_chain(session, book_id)),
        ),
        ("GET", ["books", book_id, "file-chain", "candidates"]) => service_result(
            state.with_session(|session| {
                file_chain_service::list_hypertext_documents(session, book_id)
            }),
        ),
        ("POST", ["books", book_id, "file-chain", "documents"]) => match body_object(body) {
            Ok(map) => match (required_str(&map, "document_id"), optional_str(&map, "anchor")) {
                (Ok(document_id), Ok(anchor)) => service_result(state.with_session(|session| {
                    file_chain_service::add_document_item(session, book_id, &document_id, anchor)
                })),
                (Err(err), _) | (_, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("POST", ["books", book_id, "file-chain", "attachments"]) => match body_object(body) {
            Ok(map) => match (
                required_str(&map, "asset_hash"),
                optional_str(&map, "title"),
            ) {
                (Ok(asset_hash), Ok(title)) => service_result(state.with_session(|session| {
                    file_chain_service::add_attachment_item(session, book_id, &asset_hash, title)
                })),
                (Err(err), _) | (_, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("POST", ["books", book_id, "file-chain", "scan"]) => {
            let mode_result = if body.is_empty() || body.iter().all(|byte| byte.is_ascii_whitespace()) {
                Ok(None)
            } else {
                match body_object(body) {
                    Ok(map) => optional_str(&map, "mode"),
                    Err(err) => Err(err),
                }
            };
            match mode_result {
                Ok(mode) => service_result(state.with_session(|session| {
                    file_chain_service::scan_book_documents(session, book_id, mode.as_deref())
                })),
                Err(err) => err,
            }
        }
        ("DELETE", ["books", book_id, "file-chain", "items", item_id]) => service_result(
            state.with_session(|session| {
                file_chain_service::remove_item(session, book_id, item_id)
            }),
        ),
        ("POST", ["books", book_id, "file-chain", "move"]) => match body_object(body) {
            Ok(map) => match (required_str(&map, "item_id"), required_index(&map, "index")) {
                (Ok(item_id), Ok(index)) => service_result(state.with_session(|session| {
                    file_chain_service::move_item(session, book_id, &item_id, index)
                })),
                (Err(err), _) | (_, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("GET", ["books", book_id, "assets"]) => service_result(
            state.with_session(|session| asset_service::list_book_assets(session, book_id)),
        ),

        // 目录
        ("GET", ["books", book_id, "directories"]) => service_result(
            state.with_session(|session| directory_service::list_directories(session, book_id)),
        ),
        ("POST", ["directories"]) => match body_object(body) {
            Ok(map) => {
                let required = (
                    required_str(&map, "book_id"),
                    required_str(&map, "name"),
                );
                match (required.0, required.1, optional_str(&map, "parent_id"), optional_str(&map, "description")) {
                    (Ok(book_id), Ok(name), Ok(parent_id), Ok(description)) => {
                        service_result(state.with_session(|session| {
                            directory_service::create_directory(
                                session,
                                &book_id,
                                parent_id,
                                &name,
                                description,
                            )
                        }))
                    }
                    (Err(err), _, _, _) | (_, Err(err), _, _) | (_, _, Err(err), _) | (_, _, _, Err(err)) => err,
                }
            }
            Err(err) => err,
        },
        ("PATCH" | "PUT", ["directories", id]) => match body_object(body) {
            Ok(map) => match (
                optional_str(&map, "name"),
                optional_str(&map, "description"),
            ) {
                (Ok(name), Ok(description)) => service_result(state.with_session(|session| {
                    directory_service::update_directory(session, id, name, description)
                })),
                (Err(err), _) | (_, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("POST", ["directories", "move"]) => match body_object(body) {
            Ok(map) => match (
                required_str(&map, "id"),
                required_index(&map, "index"),
                optional_str(&map, "parent_id"),
            ) {
                (Ok(id), Ok(index), Ok(parent_id)) => service_result(
                    state
                        .with_session(|session| {
                            directory_service::move_directory(session, &id, parent_id, index)
                        })
                        .map(|_| Value::Null),
                ),
                (Err(err), _, _) | (_, Err(err), _) | (_, _, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("DELETE", ["directories", id]) => service_result(
            state
                .with_session(|session| directory_service::delete_directory(session, id))
                .map(|_| Value::Null),
        ),

        // 文档
        ("GET", ["books", book_id, "documents"]) => service_result(
            state.with_session(|session| document_service::list_documents(session, book_id)),
        ),
        ("POST", ["documents"]) => match body_object(body) {
            Ok(map) => match (
                required_str(&map, "book_id"),
                optional_str(&map, "directory_id"),
                optional_str(&map, "title"),
            ) {
                (Ok(book_id), Ok(directory_id), Ok(title)) => {
                    service_result(state.with_session(|session| {
                        document_service::create_document(
                            session,
                            &book_id,
                            directory_id,
                            title.as_deref().unwrap_or(""),
                        )
                    }))
                }
                (Err(err), _, _) | (_, Err(err), _) | (_, _, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("POST", ["documents", "move"]) => match body_object(body) {
            Ok(map) => match (
                required_str(&map, "id"),
                required_str(&map, "book_id"),
                optional_str(&map, "directory_id"),
                required_index(&map, "index"),
            ) {
                (Ok(id), Ok(book_id), Ok(directory_id), Ok(index)) => {
                    service_result(state.with_session(|session| {
                        document_service::move_document(
                            session,
                            &id,
                            &book_id,
                            directory_id,
                            index,
                        )
                    }))
                }
                (Err(err), _, _, _) | (_, Err(err), _, _) | (_, _, Err(err), _) | (_, _, _, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("GET", ["documents", id]) => service_result(
            state.with_session(|session| document_service::load_document(session, id)),
        ),
        ("PUT" | "PATCH", ["documents", id]) => match body_object(body) {
            Ok(map) => match (optional_str(&map, "title"), map.get("content")) {
                (Ok(title), Some(content)) => {
                    // 可选位图布局字段：缺省或 null 表示不修改
                    let bitmap_layout = map
                        .get("bitmap_layout")
                        .filter(|value| !value.is_null())
                        .cloned();
                    service_result(state.with_session(|session| {
                        document_service::save_document_with_layout(
                            session,
                            id,
                            title,
                            content.clone(),
                            bitmap_layout,
                        )
                    }))
                }
                (Err(err), _) => err,
                (_, None) => ApiResponse::bad_request("缺少字段：content"),
            },
            Err(err) => err,
        },
        ("DELETE", ["documents", id]) => service_result(
            state
                .with_session(|session| document_service::delete_document(session, id))
                .map(|_| Value::Null),
        ),

        // 应用级快捷键配置
        ("GET", ["keybindings"]) => {
            service_result(keybinding_service::list_keybindings(state))
        }
        ("PUT" | "POST", ["keybindings"]) => match body_object(body) {
            Ok(map) => {
                let entries_result: Result<Vec<crate::domain::model::Keybinding>, ApiResponse> =
                    (|| {
                        let Some(value) = map.get("entries") else {
                            return Err(ApiResponse::bad_request("缺少 entries 字段"));
                        };
                        let Some(array) = value.as_array() else {
                            return Err(ApiResponse::bad_request("entries 必须是数组"));
                        };
                        let mut entries = Vec::new();
                        for item in array {
                            let action = item
                                .get("action")
                                .and_then(Value::as_str)
                                .ok_or_else(|| ApiResponse::bad_request("entries 项缺少 action"))?;
                            let keys = item
                                .get("keys")
                                .and_then(Value::as_str)
                                .ok_or_else(|| ApiResponse::bad_request("entries 项缺少 keys"))?;
                            entries.push(crate::domain::model::Keybinding {
                                action: action.to_string(),
                                keys: keys.to_string(),
                            });
                        }
                        Ok(entries)
                    })();
                match entries_result {
                    Ok(entries) => service_result(keybinding_service::update_keybindings(
                        state, entries,
                    )),
                    Err(err) => err,
                }
            }
            Err(err) => err,
        },
        ("POST", ["keybindings", "reset"]) => match body_object(body) {
            Ok(map) => match optional_string_array(&map, "actions") {
                Ok(Some(actions)) if !actions.is_empty() => service_result(
                    keybinding_service::reset_keybindings_for_actions(state, actions),
                ),
                Ok(_) => service_result(keybinding_service::reset_keybindings(state)),
                Err(err) => err,
            },
            Err(err) => err,
        },

        // 应用级快捷词
        ("GET", ["shortcut-words"]) => service_result(
            shortcut_service::list_shortcut_words(state),
        ),
        ("POST", ["shortcut-words"]) => match body_object(body) {
            Ok(map) => {
                let response: Result<ApiResponse, ApiResponse> = (|| {
                    let trigger = required_str(&map, "trigger")?;
                    let content = optional_str(&map, "content")?.unwrap_or_default();
                    let description = optional_str(&map, "description")?;
                    let kind = optional_str(&map, "kind")?;
                    let tool_action = optional_str(&map, "tool_action")?;
                    Ok(service_result(shortcut_service::create_shortcut_word(
                        state,
                        &trigger,
                        &content,
                        description.as_deref(),
                        kind.as_deref(),
                        tool_action.as_deref(),
                    )))
                })();
                response.unwrap_or_else(|err| err)
            }
            Err(err) => err,
        },
        ("PATCH" | "PUT", ["shortcut-words", id]) => match body_object(body) {
            Ok(map) => {
                let response: Result<ApiResponse, ApiResponse> = (|| {
                    let trigger = optional_str(&map, "trigger")?;
                    let content = optional_str(&map, "content")?;
                    let description = optional_str(&map, "description")?;
                    let kind = optional_str(&map, "kind")?;
                    let tool_action = optional_str(&map, "tool_action")?;
                    Ok(service_result(shortcut_service::update_shortcut_word(
                        state,
                        id,
                        trigger.as_deref(),
                        content.as_deref(),
                        description.as_deref(),
                        kind.as_deref(),
                        tool_action.as_deref(),
                    )))
                })();
                response.unwrap_or_else(|err| err)
            }
            Err(err) => err,
        },
        ("DELETE", ["shortcut-words", id]) => service_result(
            shortcut_service::delete_shortcut_word(state, id).map(|_| Value::Null),
        ),

        // 小记
        ("GET", ["notes"]) => {
            service_result(state.with_session(note_service::list_notes))
        }
        ("POST", ["notes"]) => match body_object(body) {
            Ok(map) => match optional_str(&map, "title") {
                Ok(title) => service_result(state.with_session(|session| {
                    note_service::create_note(session, title.as_deref().unwrap_or(""))
                })),
                Err(err) => err,
            },
            Err(err) => err,
        },
        ("GET", ["notes", id]) => service_result(
            state.with_session(|session| note_service::load_note(session, id)),
        ),
        ("PUT" | "PATCH", ["notes", id]) => match body_object(body) {
            Ok(map) => match (optional_str(&map, "title"), map.get("content")) {
                (Ok(title), Some(content)) => service_result(state.with_session(|session| {
                    note_service::save_note(session, id, title, content.clone())
                })),
                (Err(err), _) => err,
                (_, None) => ApiResponse::bad_request("缺少字段：content"),
            },
            Err(err) => err,
        },
        ("DELETE", ["notes", id]) => service_result(
            state
                .with_session(|session| note_service::delete_note(session, id))
                .map(|_| Value::Null),
        ),
        ("POST", ["notes", id, "transfer"]) => match body_object(body) {
            Ok(map) => {
                let response: Result<ApiResponse, ApiResponse> = (|| {
                    let book_id = required_str(&map, "book_id")?;
                    let directory_id = optional_str(&map, "directory_id")?;
                    // keep_note 缺省为 true（保留原小记）
                    let keep_note = match map.get("keep_note") {
                        None | Some(Value::Null) => true,
                        Some(Value::Bool(value)) => *value,
                        Some(_) => {
                            return Err(ApiResponse::bad_request("字段 keep_note 必须是布尔值"))
                        }
                    };
                    Ok(service_result(state.with_session(|session| {
                        note_service::transfer_note_to_book(
                            session,
                            id,
                            &book_id,
                            directory_id,
                            keep_note,
                        )
                    })))
                })();
                response.unwrap_or_else(|err| err)
            }
            Err(err) => err,
        },

        // 附件
        ("POST", ["assets", "import"]) => match body_object(body) {
            Ok(map) => match string_array(&map, "paths") {
                Ok(paths) => service_result(state.with_session(|session| {
                    asset_service::import_assets(session, paths)
                })),
                Err(err) => err,
            },
            Err(err) => err,
        },
        ("POST", ["assets", "import-data"]) => match body_object(body) {
            Ok(map) => match (
                required_str(&map, "data_base64"),
                required_str(&map, "original_name"),
                optional_str(&map, "mime"),
                optional_str(&map, "ext"),
            ) {
                (Ok(data_base64), Ok(original_name), Ok(mime), Ok(ext)) => {
                    let resolved_mime = mime.unwrap_or_else(|| "application/octet-stream".to_string());
                    let resolved_ext = ext.unwrap_or_default();
                    service_result(state.with_session(|session| {
                        asset_service::import_asset_data(
                            session,
                            &data_base64,
                            &original_name,
                            &resolved_mime,
                            &resolved_ext,
                        )
                    }))
                }
                (Err(err), _, _, _) | (_, Err(err), _, _) | (_, _, Err(err), _) | (_, _, _, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("POST", ["assets", "rename"]) => match body_object(body) {
            Ok(map) => match (required_str(&map, "hash"), required_str(&map, "new_name")) {
                (Ok(hash), Ok(new_name)) => service_result(state.with_session(|session| {
                    asset_service::rename_asset(session, &hash, &new_name)
                })),
                (Err(err), _) | (_, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("POST", ["assets", "gc"]) => service_result(
            state.with_session(asset_service::gc_collect_unreferenced_assets),
        ),
        ("GET", ["assets", "trash"]) => service_result(
            state.with_session(|session| asset_service::list_trashed_assets(session)),
        ),
        ("POST", ["assets", "trash", "restore"]) => match body_object(body) {
            Ok(map) => match (
                required_str(&map, "batch_id"),
                required_str(&map, "hash"),
            ) {
                (Ok(batch_id), Ok(hash)) => service_result(state.with_session(|session| {
                    asset_service::restore_trashed_asset(session, &batch_id, &hash)
                })),
                (Err(err), _) | (_, Err(err)) => err,
            },
            Err(err) => err,
        },
        ("DELETE", ["assets", "trash"]) => service_result(
            state
                .with_session(|session| asset_service::clear_trash(session))
                .map(|count| json!({ "removed": count })),
        ),
        ("GET", ["assets", hash]) => service_result(
            state.with_session(|session| asset_service::asset_info(session, hash)),
        ),
        ("GET", ["assets", hash, "path"]) => service_result(
            state.with_session(|session| asset_service::asset_blob_path(session, hash))
                .map(|path| json!({ "path": path })),
        ),

        // 检索
        ("GET", ["search"]) => match query_map.get("keyword") {
            Some(keyword) => {
                let scope = query_map.get("scope").map(String::as_str);
                service_result(state.with_session(|session| {
                    search_service::search_query(session, keyword, scope)
                }))
            }
            None => ApiResponse::bad_request("缺少查询参数：keyword"),
        },
        ("POST", ["search"]) => match body_object(body) {
            Ok(map) => match (
                required_str(&map, "keyword"),
                optional_str(&map, "scope"),
            ) {
                (Ok(keyword), Ok(scope)) => service_result(state.with_session(|session| {
                    search_service::search_query(session, &keyword, scope.as_deref())
                })),
                (Err(err), _) | (_, Err(err)) => err,
            },
            Err(err) => err,
        },

        _ => ApiResponse::error("not_found", "未知接口或方法不匹配", 404),
    }
}
