use crate::api::router::{dispatch, ApiResponse};
use crate::api::server::{ensure_token, start_api_server_on_port, token_file};
use crate::services::library_service::AppState;
use serde_json::{json, Value};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::time::Duration;
use tempfile::tempdir;

// 创建临时 AppState
fn temp_state() -> (tempfile::TempDir, AppState) {
    let dir = tempdir().expect("创建临时目录失败");
    let recent_file = dir.path().join("config").join("recent_libraries.json");
    (dir, AppState::new(recent_file))
}

// 解析响应 JSON
fn response_json(response: &ApiResponse) -> Value {
    serde_json::from_slice(&response.body).expect("响应不是合法 JSON")
}

// 断言成功响应并返回 data
fn assert_ok(response: ApiResponse) -> Value {
    assert_eq!(response.status, 200, "响应失败：{}", String::from_utf8_lossy(&response.body));
    let value = response_json(&response);
    assert_eq!(value["ok"], json!(true));
    value["data"].clone()
}

#[test]
fn dispatch_full_document_lifecycle_via_rest() {
    let (dir, state) = temp_state();
    let root = dir.path().join("library");
    let root_text = root.to_string_lossy().into_owned();

    // 创建文档库
    let created_library = assert_ok(dispatch(
        &state,
        "POST",
        "/api/v1/library/create",
        "",
        json!({ "root": root_text, "name": "协议测试库" })
            .to_string()
            .as_bytes(),
    ));
    assert_eq!(created_library["library"]["name"], "协议测试库");
    assert_eq!(
        assert_ok(dispatch(&state, "GET", "/api/v1/library/current", "", b"")),
        created_library
    );

    // 创建并修改书籍
    let book = assert_ok(dispatch(
        &state,
        "POST",
        "/api/v1/books",
        "",
        r#"{"name":"初始书"}"#.as_bytes(),
    ));
    let book_id = book["id"].as_str().expect("缺少书籍 ID").to_string();
    let updated_book = assert_ok(dispatch(
        &state,
        "PATCH",
        &format!("/api/v1/books/{book_id}"),
        "",
        r#"{"name":"改名书","description":"简介"}"#.as_bytes(),
    ));
    assert_eq!(updated_book["name"], "改名书");
    assert_eq!(updated_book["description"], "简介");

    // 创建目录（带介绍）
    let directory = assert_ok(dispatch(
        &state,
        "POST",
        "/api/v1/directories",
        "",
        json!({
            "book_id": book_id,
            "name": "第一卷",
            "description": "第一卷介绍"
        })
        .to_string()
        .as_bytes(),
    ));
    let directory_id = directory["id"].as_str().expect("缺少目录 ID").to_string();

    // 创建文档并保存正文
    let document = assert_ok(dispatch(
        &state,
        "POST",
        "/api/v1/documents",
        "",
        json!({
            "book_id": book_id,
            "directory_id": directory_id,
            "title": "初稿"
        })
        .to_string()
        .as_bytes(),
    ));
    let document_id = document["id"].as_str().expect("缺少文档 ID").to_string();
    assert_eq!(document["directory_id"], json!(directory_id));
    let saved = assert_ok(dispatch(
        &state,
        "PUT",
        &format!("/api/v1/documents/{document_id}"),
        "",
        json!({
            "title": "定稿",
            "content": {
                "type": "doc",
                "content": [{
                    "type": "paragraph",
                    "content": [{ "type": "text", "text": "你好白银纪事" }]
                }]
            }
        })
        .to_string()
        .as_bytes(),
    ));
    assert_eq!(saved["title"], "定稿");

    // 读取文档与列表
    let loaded = assert_ok(dispatch(
        &state,
        "GET",
        &format!("/api/v1/documents/{document_id}"),
        "",
        b"",
    ));
    assert_eq!(loaded["content"]["content"][0]["content"][0]["text"], "你好白银纪事");
    let documents = assert_ok(dispatch(
        &state,
        "GET",
        &format!("/api/v1/books/{book_id}/documents"),
        "",
        b"",
    ));
    assert_eq!(documents.as_array().expect("应返回数组").len(), 1);
    let directories = assert_ok(dispatch(
        &state,
        "GET",
        &format!("/api/v1/books/{book_id}/directories"),
        "",
        b"",
    ));
    assert_eq!(directories[0]["description"], "第一卷介绍");

    // 检索 GET 查询参数（中文编码）
    let encoded = urlencoding::encode("白银纪事");
    let hits = assert_ok(dispatch(
        &state,
        "GET",
        "/api/v1/search",
        &format!("keyword={encoded}"),
        b"",
    ));
    assert_eq!(hits.as_array().expect("应返回数组").len(), 1);
    assert_eq!(hits[0]["kind"], "document");

    // 小记创建与保存
    let note = assert_ok(dispatch(
        &state,
        "POST",
        "/api/v1/notes",
        "",
        r#"{"title":"灵感"}"#.as_bytes(),
    ));
    let note_id = note["id"].as_str().expect("缺少小记 ID").to_string();
    let saved_note = assert_ok(dispatch(
        &state,
        "PUT",
        &format!("/api/v1/notes/{note_id}"),
        "",
        json!({ "title": "新灵感", "content": { "type": "doc", "content": [] } })
            .to_string()
            .as_bytes(),
    ));
    assert_eq!(saved_note["title"], "新灵感");

    // 关闭文档库
    assert_ok(dispatch(&state, "POST", "/api/v1/library/close", "", b""));
    let current = dispatch(&state, "GET", "/api/v1/library/current", "", b"");
    let current_value = response_json(&current);
    assert_eq!(current_value["data"], Value::Null);
}

#[test]
fn dispatch_shelves_and_book_shelving_flow() {
    let (dir, state) = temp_state();
    let root = dir.path().join("library");
    let root_text = root.to_string_lossy().into_owned();
    assert_ok(dispatch(
        &state,
        "POST",
        "/api/v1/library/create",
        "",
        json!({ "root": root_text, "name": "书架协议库" })
            .to_string()
            .as_bytes(),
    ));

    // 新库自带默认书架
    let initial = assert_ok(dispatch(&state, "GET", "/api/v1/shelves", "", b""));
    assert_eq!(initial.as_array().expect("应返回数组").len(), 1);
    assert_eq!(initial[0]["name"], "默认书架");

    // 创建书架并重命名
    let shelf = assert_ok(dispatch(
        &state,
        "POST",
        "/api/v1/shelves",
        "",
        r#"{"name":"技术书"}"#.as_bytes(),
    ));
    let shelf_id = shelf["id"].as_str().expect("缺少书架 ID").to_string();
    let renamed = assert_ok(dispatch(
        &state,
        "PATCH",
        &format!("/api/v1/shelves/{shelf_id}"),
        "",
        r#"{"name":"技术书架"}"#.as_bytes(),
    ));
    assert_eq!(renamed["name"], "技术书架");

    // 新书默认未上架
    let book = assert_ok(dispatch(
        &state,
        "POST",
        "/api/v1/books",
        "",
        r#"{"name":"未上架书"}"#.as_bytes(),
    ));
    let book_id = book["id"].as_str().expect("缺少书籍 ID").to_string();
    assert_eq!(book["shelf_id"], Value::Null);

    // 上架到指定书架
    let shelved = assert_ok(dispatch(
        &state,
        "POST",
        "/api/v1/books/shelve",
        "",
        json!({ "id": book_id, "shelf_id": shelf_id }).to_string().as_bytes(),
    ));
    assert_eq!(shelved["shelf_id"], json!(shelf_id));

    // 书架排序
    let reordered = assert_ok(dispatch(
        &state,
        "POST",
        "/api/v1/shelves/move",
        "",
        json!({ "id": shelf_id, "index": 0 }).to_string().as_bytes(),
    ));
    assert_eq!(reordered[0]["id"], json!(shelf_id));

    // 下架回到未上架组
    let unshelved = assert_ok(dispatch(
        &state,
        "POST",
        "/api/v1/books/shelve",
        "",
        json!({ "id": book_id }).to_string().as_bytes(),
    ));
    assert_eq!(unshelved["shelf_id"], Value::Null);

    // 删除书架
    assert_ok(dispatch(
        &state,
        "DELETE",
        &format!("/api/v1/shelves/{shelf_id}"),
        "",
        b"",
    ));
    let remaining = assert_ok(dispatch(&state, "GET", "/api/v1/shelves", "", b""));
    assert_eq!(remaining.as_array().expect("应返回数组").len(), 1);
}

#[test]
fn dispatch_errors_map_status_and_codes() {
    let (_dir, state) = temp_state();

    // 未打开文档库时业务接口返回冲突
    let no_session = dispatch(&state, "GET", "/api/v1/books", "", b"");
    assert_eq!(no_session.status, 409);
    assert_eq!(response_json(&no_session)["error"]["code"], "conflict");

    // 未知接口返回 404
    let unknown = dispatch(&state, "GET", "/api/v1/unknown", "", b"");
    assert_eq!(unknown.status, 404);
    assert_eq!(response_json(&unknown)["error"]["code"], "not_found");

    // 非法 JSON 返回 400
    let bad_json = dispatch(&state, "POST", "/api/v1/books", "", b"{");
    assert_eq!(bad_json.status, 400);
    assert_eq!(response_json(&bad_json)["error"]["code"], "bad_request");

    // 缺少字段返回 400
    let missing = dispatch(&state, "POST", "/api/v1/books", "", b"{}");
    assert_eq!(missing.status, 400);
    assert!(response_json(&missing)["error"]["message"]
        .as_str()
        .expect("缺少错误消息")
        .contains("name"));
}

#[test]
fn ensure_token_creates_and_reuses_token_file() {
    let dir = tempdir().expect("创建临时目录失败");
    let config_dir = dir.path().join("config");
    let token = ensure_token(&config_dir).expect("生成 Token 失败");
    assert!(token.len() >= 32);
    let path = token_file(&config_dir);
    assert!(path.exists());
    assert_eq!(
        fs::read_to_string(&path).expect("读取 Token 文件失败").trim(),
        token
    );
    let second = ensure_token(&config_dir).expect("复用 Token 失败");
    assert_eq!(second, token);
}

// 发送原生 HTTP 请求并读取状态码与响应体
fn raw_http_request(port: u16, request_text: &str) -> (u16, String) {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("连接本地服务失败");
    stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .expect("设置超时失败");
    stream
        .write_all(request_text.as_bytes())
        .expect("发送请求失败");
    let mut response = String::new();
    stream.read_to_string(&mut response).expect("读取响应失败");
    let status = response
        .lines()
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|code| code.parse::<u16>().ok())
        .expect("响应缺少状态码");
    (status, response)
}

#[test]
fn http_server_requires_token_and_serves_health() {
    let dir = tempdir().expect("创建临时目录失败");
    let config_dir = dir.path().join("config");
    let recent_file = config_dir.join("recent_libraries.json");
    let state = AppState::new(recent_file);
    let info =
        start_api_server_on_port(state, config_dir.clone(), 0).expect("启动本地控制服务失败");
    let token = ensure_token(&config_dir).expect("读取 Token 失败");

    let unauthorized = raw_http_request(
        info.port,
        "GET /api/v1/health HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n",
    );
    assert_eq!(unauthorized.0, 401);
    assert!(unauthorized.1.contains("unauthorized"));

    let authorized = raw_http_request(
        info.port,
        &format!(
            "GET /api/v1/health HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {token}\r\nConnection: close\r\n\r\n"
        ),
    );
    assert_eq!(authorized.0, 200);
    assert!(authorized.1.contains("\"ok\":true"));
    assert!(authorized.1.contains("白银纪事"));
}
