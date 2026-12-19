import { invoke } from "@tauri-apps/api/core";

// 系统连通性响应
export interface PingResponse {
  appName: string;
  version: string;
}

// 探测桌面核心连通性
export function system_ping(): Promise<PingResponse> {
  return invoke<PingResponse>("system_ping");
}
