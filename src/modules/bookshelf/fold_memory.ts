// 目录展开状态持久化映射（目录 ID → 是否展开）
export type ExpandedMap = Record<string, boolean>;

// 生成指定书籍的本地存储键
function storage_key(book_id: string): string {
  return `silverdocument:tree-expanded:${book_id}`;
}

// 读取书籍的目录展开记忆
export function load_expanded_map(storage: Pick<Storage, "getItem">, book_id: string): ExpandedMap {
  try {
    const raw = storage.getItem(storage_key(book_id));
    if (!raw)
      return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return {};
    const result: ExpandedMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (typeof value === "boolean")
        result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

// 保存书籍的目录展开记忆
export function save_expanded_map(
  storage: Pick<Storage, "setItem">,
  book_id: string,
  map: ExpandedMap,
): void {
  try {
    storage.setItem(storage_key(book_id), JSON.stringify(map));
  } catch {
    // 忽略本地存储不可用导致的持久化失败
  }
}

// 判断目录当前是否展开：无记忆时仅根级目录默认展开，子级默认折叠
export function is_directory_expanded(
  map: ExpandedMap,
  directory_id: string,
  depth: number,
): boolean {
  const remembered = map[directory_id];
  if (typeof remembered === "boolean")
    return remembered;
  return depth === 0;
}

// 生成更新单个目录展开状态后的新映射
export function set_directory_expanded(
  map: ExpandedMap,
  directory_id: string,
  expanded: boolean,
): ExpandedMap {
  if (map[directory_id] === expanded)
    return map;
  return { ...map, [directory_id]: expanded };
}

// 展开指定目录列表（用于搜索跳转自动展开祖先目录）
export function expand_directory_ids(map: ExpandedMap, directory_ids: string[]): ExpandedMap {
  let changed = false;
  const next: ExpandedMap = { ...map };
  for (const id of directory_ids) {
    if (next[id] !== true) {
      next[id] = true;
      changed = true;
    }
  }
  return changed ? next : map;
}
