use crate::domain::model::{Bookshelf, Library};
use crate::infra::error::AppError;
use crate::infra::time::now_iso8601;
use crate::storage::atomic::{read_json, write_json_atomic};
use crate::storage::file_store::FileStore;
use crate::storage::index::IndexStore;
use serde::{Deserialize, Serialize};
use std::fs::{File, OpenOptions, TryLockError};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

// 最近文档库记录上限
const MAX_RECENT: usize = 10;

// 当前文档库信息
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct LibraryInfo {
    pub root: String,
    pub library: Library,
}

// 最近打开的文档库条目
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecentEntry {
    pub root: String,
    pub name: String,
    pub opened_at: String,
}

// 默认文档库（启动时自动打开的文档库）
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DefaultLibrary {
    pub root: String,
    pub name: String,
    pub updated_at: String,
}

// 已打开的文档库会话
pub struct LibrarySession {
    pub root: PathBuf,
    pub store: FileStore,
    pub index: IndexStore,
    pub library: Library,
    // 进程存活期间持有的文档库锁，防止多实例并发写入
    _lock: File,
}

impl LibrarySession {
    // 创建新文档库并初始化索引
    pub fn create(root: &Path, name: &str) -> Result<Self, AppError> {
        let store = FileStore::new(root);
        store.paths().ensure_layout()?;
        let lock = acquire_library_lock(&store.paths().lock_file())?;
        let library = store.create_library(name)?;
        let index = IndexStore::open(&store.paths().index_file())?;
        let mut session = Self {
            root: root.to_path_buf(),
            store,
            index,
            library,
            _lock: lock,
        };
        // 初始化书架模型（新库创建默认书架）
        ensure_shelves_ready(&mut session)?;
        // 初始化索引元数据，使索引与新建文档库匹配
        session.index.rebuild_from_files(&session.store)?;
        Ok(session)
    }

    // 打开已有文档库并在索引缺失或过期时重建
    pub fn open(root: &Path) -> Result<Self, AppError> {
        let store = FileStore::new(root);
        let library = store.open_library()?;
        let lock = acquire_library_lock(&store.paths().lock_file())?;
        let index = IndexStore::open(&store.paths().index_file())?;
        let mut session = Self {
            root: root.to_path_buf(),
            store,
            index,
            library,
            _lock: lock,
        };
        // 旧库首次以书架模型打开时迁移书籍
        ensure_shelves_ready(&mut session)?;
        // 索引与当前文档库不匹配时从文件真源重建
        if !session.index.is_current_for(&session.library.id)? {
            session.index.rebuild_from_files(&session.store)?;
        }
        // 打开文档库时自动回收未被引用的附件（移入隔离区，失败不阻断打开）
        let _ = crate::services::asset_service::gc_collect_unreferenced_assets(&mut session);
        Ok(session)
    }

    // 获取当前文档库信息
    pub fn info(&self) -> LibraryInfo {
        LibraryInfo {
            root: self.root.to_string_lossy().into_owned(),
            library: self.library.clone(),
        }
    }
}

// 应用运行状态：当前文档库会话与最近文档库记录（可克隆共享给 IPC 与本地 HTTP 服务）
#[derive(Clone)]
pub struct AppState {
    inner: Arc<AppStateInner>,
}

// 应用运行状态内部数据
struct AppStateInner {
    recent_file: PathBuf,
    session: Mutex<Option<LibrarySession>>,
}

impl AppState {
    // 创建应用状态
    pub fn new(recent_file: PathBuf) -> Self {
        Self {
            inner: Arc::new(AppStateInner {
                recent_file,
                session: Mutex::new(None),
            }),
        }
    }

    // 获取最近记录文件路径
    pub fn recent_file(&self) -> &Path {
        &self.inner.recent_file
    }

    // 获取应用级快捷词配置文件路径（与最近记录同目录）
    pub fn shortcut_words_file(&self) -> PathBuf {
        self.inner
            .recent_file
            .parent()
            .map(|parent| parent.join("shortcut_words.json"))
            .unwrap_or_else(|| PathBuf::from("shortcut_words.json"))
    }

    // 获取应用级快捷键配置文件路径（与最近记录同目录）
    pub fn keybindings_file(&self) -> PathBuf {
        self.inner
            .recent_file
            .parent()
            .map(|parent| parent.join("keybindings.json"))
            .unwrap_or_else(|| PathBuf::from("keybindings.json"))
    }

    // 获取默认文档库配置文件路径（与最近记录同目录）
    pub fn default_library_file(&self) -> PathBuf {
        self.inner
            .recent_file
            .parent()
            .map(|parent| parent.join("default_library.json"))
            .unwrap_or_else(|| PathBuf::from("default_library.json"))
    }

    // 在当前会话上执行操作，未打开文档库时返回冲突错误
    pub fn with_session<T>(
        &self,
        action: impl FnOnce(&mut LibrarySession) -> Result<T, AppError>,
    ) -> Result<T, AppError> {
        let mut guard = self
            .inner
            .session
            .lock()
            .map_err(|_| AppError::database("文档库会话锁异常"))?;
        let session = guard
            .as_mut()
            .ok_or_else(|| AppError::Conflict("尚未打开文档库".to_string()))?;
        action(session)
    }

    // 读取当前会话信息
    pub fn current_info(&self) -> Result<Option<LibraryInfo>, AppError> {
        let guard = self
            .inner
            .session
            .lock()
            .map_err(|_| AppError::database("文档库会话锁异常"))?;
        Ok(guard.as_ref().map(LibrarySession::info))
    }

    // 替换当前会话（打开或创建文档库后调用）
    fn replace_session(&self, session: LibrarySession) -> Result<LibraryInfo, AppError> {
        let info = session.info();
        let mut guard = self
            .inner
            .session
            .lock()
            .map_err(|_| AppError::database("文档库会话锁异常"))?;
        *guard = Some(session);
        Ok(info)
    }

    // 关闭当前会话
    fn close_session(&self) -> Result<(), AppError> {
        let mut guard = self
            .inner
            .session
            .lock()
            .map_err(|_| AppError::database("文档库会话锁异常"))?;
        *guard = None;
        Ok(())
    }
}

// 创建文档库并设为当前会话
pub fn create_library(state: &AppState, root: &str, name: &str) -> Result<LibraryInfo, AppError> {
    let root_path = normalize_root(root)?;
    let session = LibrarySession::create(&root_path, name)?;
    let info = session.info();
    remember_recent(state.recent_file(), &info)?;
    // 新建文档库自动成为默认文档库
    remember_default_library(state, &info)?;
    state.replace_session(session)
}

// 打开文档库并设为当前会话
pub fn open_library(state: &AppState, root: &str) -> Result<LibraryInfo, AppError> {
    let root_path = normalize_root(root)?;
    let session = LibrarySession::open(&root_path)?;
    let info = session.info();
    remember_recent(state.recent_file(), &info)?;
    // 最近打开的文档库自动成为默认文档库
    remember_default_library(state, &info)?;
    state.replace_session(session)
}

// 获取当前文档库信息
pub fn current_library(state: &AppState) -> Result<Option<LibraryInfo>, AppError> {
    state.current_info()
}

// 关闭当前文档库
pub fn close_library(state: &AppState) -> Result<(), AppError> {
    state.close_session()
}

// 获取最近打开的文档库列表
pub fn recent_libraries(state: &AppState) -> Result<Vec<RecentEntry>, AppError> {
    read_recent(state.recent_file())
}

// 移除最近打开的文档库记录（支持单条与批量）
pub fn remove_recent_libraries(
    state: &AppState,
    roots: Vec<String>,
) -> Result<Vec<RecentEntry>, AppError> {
    let path = state.recent_file();
    let mut entries = read_recent(path)?;
    // 过滤掉待移除的根目录记录
    entries.retain(|entry| !roots.iter().any(|root| root == &entry.root));
    write_json_atomic(path, &entries)?;
    // 被移除的最近记录若为默认文档库，则同步清除默认标记
    if let Some(default) = default_library(state)? {
        if roots.iter().any(|root| root == &default.root) {
            clear_default_library(state)?;
        }
    }
    Ok(entries)
}

// 读取默认文档库配置（配置文件缺失时回落最近打开列表首项，兼容旧版本数据）
pub fn default_library(state: &AppState) -> Result<Option<DefaultLibrary>, AppError> {
    let path = state.default_library_file();
    if path.exists() {
        // 文件内容为 null 表示用户显式取消了默认文档库
        let stored: Option<DefaultLibrary> = read_json(&path)?;
        return Ok(stored);
    }
    let recent = read_recent(state.recent_file())?;
    Ok(recent.into_iter().next().map(|entry| DefaultLibrary {
        root: entry.root,
        name: entry.name,
        updated_at: entry.opened_at,
    }))
}

// 设置默认文档库（校验文档库存在并读取名称）
pub fn set_default_library(state: &AppState, root: &str) -> Result<DefaultLibrary, AppError> {
    let root_path = normalize_root(root)?;
    let store = FileStore::new(&root_path);
    let library = store.open_library()?;
    let entry = DefaultLibrary {
        root: root_path.to_string_lossy().into_owned(),
        name: library.name,
        updated_at: now_iso8601(),
    };
    write_json_atomic(&state.default_library_file(), &entry)?;
    Ok(entry)
}

// 清除默认文档库配置（写入 null 以持久记住用户显式禁用，避免回落最近记录）
pub fn clear_default_library(state: &AppState) -> Result<(), AppError> {
    let path = state.default_library_file();
    let disabled: Option<DefaultLibrary> = None;
    write_json_atomic(&path, &disabled)
}

// 自动打开默认文档库（无默认配置返回 None；已有会话直接返回当前会话）
pub fn default_open_library(state: &AppState) -> Result<Option<LibraryInfo>, AppError> {
    if let Some(info) = state.current_info()? {
        return Ok(Some(info));
    }
    let Some(default) = default_library(state)? else {
        return Ok(None);
    };
    open_library(state, &default.root).map(Some)
}

// 记录默认文档库（由最近打开/创建操作自动调用）
fn remember_default_library(state: &AppState, info: &LibraryInfo) -> Result<(), AppError> {
    let entry = DefaultLibrary {
        root: info.root.clone(),
        name: info.library.name.clone(),
        updated_at: now_iso8601(),
    };
    write_json_atomic(&state.default_library_file(), &entry)
}

// 获取文档库独占锁（进程退出或会话关闭时自动释放）
fn acquire_library_lock(path: &Path) -> Result<File, AppError> {
    let file = OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .open(path)
        .map_err(|err| AppError::io(path, err))?;
    match file.try_lock() {
        Ok(()) => Ok(file),
        Err(TryLockError::WouldBlock) => Err(AppError::Conflict(format!(
            "文档库正被另一个实例使用：{}",
            path.display()
        ))),
        Err(TryLockError::Error(err)) => Err(AppError::io(path, err)),
    }
}

// 规范化文档库根目录字符串
fn normalize_root(root: &str) -> Result<PathBuf, AppError> {
    let trimmed = root.trim();
    // 根目录不能为空
    if trimmed.is_empty() {
        return Err(AppError::Validation("文档库目录不能为空".to_string()));
    }
    Ok(PathBuf::from(trimmed))
}

// 默认书架名称
const DEFAULT_SHELF_NAME: &str = "默认书架";

// 确保书架模型就绪：尚无书架时创建默认书架并把原有书籍按顺序迁入
fn ensure_shelves_ready(session: &mut LibrarySession) -> Result<(), AppError> {
    // 已完成迁移时直接返回
    if session.library.shelves_ready {
        return Ok(());
    }
    let shelves = session.store.list_shelves()?;
    if shelves.is_empty() {
        let shelf = Bookshelf::new(DEFAULT_SHELF_NAME, 0)?;
        session.store.save_shelf(&shelf)?;
        session.index.upsert_shelf(&shelf)?;
        // 旧书籍按原有排序迁入默认书架
        let mut books = session.store.list_books()?;
        books.sort_by(|a, b| a.sort_order.cmp(&b.sort_order).then(a.id.cmp(&b.id)));
        let now = now_iso8601();
        for (order, book) in books.iter_mut().enumerate() {
            book.shelf_id = Some(shelf.id.clone());
            book.sort_order = order as i64;
            book.updated_at = now.clone();
            session.store.save_book(book)?;
            session.index.upsert_book(book)?;
        }
    }
    session.library.shelves_ready = true;
    session.library.updated_at = now_iso8601();
    session.store.save_library(&session.library)?;
    Ok(())
}

// 读取最近文档库列表
fn read_recent(path: &Path) -> Result<Vec<RecentEntry>, AppError> {
    // 文件尚不存在视为空列表
    if !path.exists() {
        return Ok(Vec::new());
    }
    read_json(path)
}

// 记录最近打开的文档库
fn remember_recent(path: &Path, info: &LibraryInfo) -> Result<(), AppError> {
    let mut entries = read_recent(path)?;
    // 相同目录去重并置顶
    entries.retain(|entry| entry.root != info.root);
    entries.insert(
        0,
        RecentEntry {
            root: info.root.clone(),
            name: info.library.name.clone(),
            opened_at: now_iso8601(),
        },
    );
    entries.truncate(MAX_RECENT);
    write_json_atomic(path, &entries)
}
