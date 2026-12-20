// 书架首页陈列方式
export type ShelfLayout = "grid" | "list" | "column";

// 书架陈列方式元数据
export const SHELF_LAYOUTS: { id: ShelfLayout; label: string; hint: string }[] = [
  { id: "grid", label: "九宫格", hint: "正面书封卡片网格陈列" },
  { id: "list", label: "列表式", hint: "纵向列表展示正面书封与介绍" },
  { id: "column", label: "侧列式", hint: "象证书架陈列，展示侧面书封（书脊），可左右滚动" },
];

// 布局偏好本地存储键
const STORAGE_KEY = "silverdocument:shelf-layout";

// 存储接口（便于测试注入）
export type LayoutStorage = Pick<Storage, "getItem" | "setItem">;

// 读取书架布局偏好（默认九宫格）
export function load_shelf_layout(storage?: LayoutStorage): ShelfLayout {
  try {
    const target = storage ?? window.localStorage;
    const raw = target.getItem(STORAGE_KEY);
    if (raw === "grid" || raw === "list" || raw === "column")
      return raw;
  } catch {
    // 本地存储不可用时使用默认布局
  }
  return "grid";
}

// 保存书架布局偏好
export function save_shelf_layout(layout: ShelfLayout, storage?: LayoutStorage): void {
  try {
    const target = storage ?? window.localStorage;
    target.setItem(STORAGE_KEY, layout);
  } catch {
    // 忽略存储失败
  }
}
