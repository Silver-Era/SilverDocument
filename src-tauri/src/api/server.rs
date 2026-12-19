use crate::api::router::{self, ApiResponse};
use crate::infra::error::AppError;
use crate::infra::id::new_id;
use crate::services::library_service::AppState;
use crate::storage::atomic::write_bytes_atomic;
use std::fs;
use std::path::{Path, PathBuf};
use std::thread;

// 本地控制服务默认端口
pub const DEFAULT_API_PORT: u16 = 17861;

// 应用标识（与 tauri.conf.json identifier 保持一致）
pub const APP_IDENTIFIER: &str = "com.silverera.silverdocument";

// Token 文件名
pub const TOKEN_FILE_NAME: &str = "api_token.txt";

// 本地控制服务启动信息
#[derive(Debug, Clone)]
pub struct ApiServerInfo {
    pub port: u16,
    pub token_file: PathBuf,
}

// 获取默认应用配置目录（GUI 与 --api 模式一致）
pub fn default_config_dir() -> PathBuf {
    // 允许环境变量覆盖，便于测试或多实例隔离
    if let Some(dir) = std::env::var_os("SILVER_DOCUMENT_CONFIG_DIR") {
        return PathBuf::from(dir);
    }
    dirs::config_dir()
        .map(|dir| dir.join(APP_IDENTIFIER))
        .unwrap_or_else(|| PathBuf::from(".").join(APP_IDENTIFIER))
}

// 解析本地控制服务端口（命令行 --api-port 优先于环境变量，再回落默认端口）
pub fn resolve_port() -> u16 {
    let args: Vec<String> = std::env::args().collect();
    for index in 0..args.len() {
        if args[index] == "--api-port" {
            if let Some(value) = args.get(index + 1) {
                if let Ok(port) = value.parse::<u16>() {
                    if port > 0 {
                        return port;
                    }
                }
            }
        }
    }
    if let Ok(value) = std::env::var("SILVER_DOCUMENT_API_PORT") {
        if let Ok(port) = value.parse::<u16>() {
            if port > 0 {
                return port;
            }
        }
    }
    DEFAULT_API_PORT
}

// 获取 Token 文件路径
pub fn token_file(config_dir: &Path) -> PathBuf {
    config_dir.join(TOKEN_FILE_NAME)
}

// 读取或生成持久化访问 Token
pub fn ensure_token(config_dir: &Path) -> Result<String, AppError> {
    fs::create_dir_all(config_dir).map_err(|err| AppError::io(config_dir, err))?;
    let path = token_file(config_dir);
    if path.exists() {
        let existing = fs::read_to_string(&path).map_err(|err| AppError::io(&path, err))?;
        let trimmed = existing.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    // 使用两段 UUID 随机值拼接生成 Token（合法十六进制）
    let token = format!(
        "{}{}",
        new_id().replace('-', ""),
        uuid::Uuid::new_v4().simple()
    );
    write_bytes_atomic(&path, token.as_bytes())?;
    Ok(token)
}

// 启动本地控制 HTTP 服务（默认端口）
pub fn start_api_server(state: AppState, config_dir: PathBuf) -> Result<ApiServerInfo, AppError> {
    start_api_server_on_port(state, config_dir, resolve_port())
}

// 在指定端口启动本地控制 HTTP 服务（仅绑定 127.0.0.1）
pub(crate) fn start_api_server_on_port(
    state: AppState,
    config_dir: PathBuf,
    port: u16,
) -> Result<ApiServerInfo, AppError> {
    let token = ensure_token(&config_dir)?;
    let address = format!("127.0.0.1:{port}");
    let server = tiny_http::Server::http(&address).map_err(|err| {
        AppError::database(format!("本地控制端口绑定失败（{address}）：{err}"))
    })?;
    let actual_port = server
        .server_addr()
        .to_ip()
        .map(|addr| addr.port())
        .unwrap_or(port);
    let token_for_thread = token.clone();
    let token_file_path = token_file(&config_dir);
    thread::Builder::new()
        .name("silverdocument-api".to_string())
        .spawn(move || {
            for request in server.incoming_requests() {
                handle_request(&state, &token_for_thread, request);
            }
        })
        .map_err(|err| AppError::database(format!("本地控制服务线程启动失败：{err}")))?;
    Ok(ApiServerInfo {
        port: actual_port,
        token_file: token_file_path,
    })
}

// 校验请求头 Token
fn is_authorized(headers: &[tiny_http::Header], token: &str) -> bool {
    for header in headers {
        let name: &str = header.field.as_str().as_ref();
        let value: &str = header.value.as_ref();
        // 支持 X-API-Token 与 Authorization: Bearer <token>
        if name.eq_ignore_ascii_case("x-api-token") && value.trim() == token {
            return true;
        }
        if name.eq_ignore_ascii_case("authorization") {
            let trimmed = value.trim();
            if trimmed == token {
                return true;
            }
            if let Some(rest) = trimmed
                .strip_prefix("Bearer ")
                .or_else(|| trimmed.strip_prefix("bearer "))
            {
                if rest.trim() == token {
                    return true;
                }
            }
        }
    }
    false
}

// 构造 tiny_http 响应
fn send_response(request: tiny_http::Request, response: ApiResponse) {
    let mut http_response = tiny_http::Response::from_data(response.body)
        .with_status_code(tiny_http::StatusCode(response.status));
    if let Ok(header) =
        tiny_http::Header::from_bytes("Content-Type", response.content_type.as_bytes())
    {
        http_response = http_response.with_header(header);
    }
    let _ = request.respond(http_response);
}

// 处理单个 HTTP 请求
fn handle_request(state: &AppState, token: &str, mut request: tiny_http::Request) {
    let method = request.method().as_str().to_ascii_uppercase();
    let url = request.url().to_string();
    let (path, query) = url.split_once('?').unwrap_or((url.as_str(), ""));
    // 鉴权检查
    if !is_authorized(request.headers(), token) {
        send_response(
            request,
            ApiResponse::error(
                "unauthorized",
                "缺少或无效的 Token（请使用 Authorization: Bearer <token> 或 X-API-Token: <token>）",
                401,
            ),
        );
        return;
    }
    let mut body = Vec::new();
    if let Err(err) = request.as_reader().read_to_end(&mut body) {
        send_response(
            request,
            ApiResponse::bad_request(format!("读取请求体失败：{err}")),
        );
        return;
    }
    let response = router::dispatch(state, &method, path, query, &body);
    send_response(request, response);
}
