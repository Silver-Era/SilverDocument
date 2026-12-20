// 进入应用时默认加载的界面偏好

// 可选的进入界面
export type StartupInterface = "classic" | "study";

// 默认进入经典界面
export const DEFAULT_STARTUP_INTERFACE: StartupInterface = "classic";
// 本地存储键
export const STARTUP_INTERFACE_STORAGE_KEY = "silverdocument:startup-interface";
// 偏好变更事件
export const STARTUP_INTERFACE_EVENT = "silverdocument:startup-interface-changed";

// 进入界面选项元数据
export const STARTUP_INTERFACE_OPTIONS: {
  id: StartupInterface;
  label: string;
  hint: string;
}[] = [
  {
    id: "classic",
    label: "经典界面",
    hint: "带侧边栏的书架、小记、搜索与设置界面，进入后停留在书架",
  },
  {
    id: "study",
    label: "书房界面",
    hint: "全屏独立书房场景，点击场景物件进入独立功能界面",
  },
];

// 存储接口（便于测试注入）
export type StartupStorage = Pick<Storage, "getItem" | "setItem">;

// 将任意值规范为合法的进入界面
export function normalize_startup_interface(value: unknown): StartupInterface {
  return value === "study" ? "study" : DEFAULT_STARTUP_INTERFACE;
}

// 读取进入界面偏好（缺失或非法时回落经典界面）
export function load_startup_interface(storage?: StartupStorage): StartupInterface {
  try {
    const target = storage ?? window.localStorage;
    return normalize_startup_interface(target.getItem(STARTUP_INTERFACE_STORAGE_KEY));
  } catch {
    return DEFAULT_STARTUP_INTERFACE;
  }
}

// 保存进入界面偏好并广播事件
export function save_startup_interface(
  value: StartupInterface,
  storage?: StartupStorage,
): StartupInterface {
  const normalized = normalize_startup_interface(value);
  try {
    const target = storage ?? window.localStorage;
    target.setItem(STARTUP_INTERFACE_STORAGE_KEY, normalized);
  } catch {
    // 忽略存储失败
  }
  try {
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function")
      window.dispatchEvent(new CustomEvent(STARTUP_INTERFACE_EVENT, { detail: normalized }));
  } catch {
    // 忽略事件广播失败
  }
  return normalized;
}
