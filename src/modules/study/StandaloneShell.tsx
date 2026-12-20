import type { ReactNode } from "react";
import "./StandaloneShell.css";

interface StandaloneShellProps {
  title: string;
  subtitle?: string;
  on_back_to_study: () => void;
  children: ReactNode;
}

// 由书房进入功能的独立界面外壳：全屏无侧边栏，仅提供返回书房入口
export default function StandaloneShell({
  title,
  subtitle,
  on_back_to_study,
  children,
}: StandaloneShellProps) {
  return (
    <div className="standalone-shell" data-standalone-shell="true">
      <header className="standalone-header">
        <button
          type="button"
          className="standalone-back"
          onClick={on_back_to_study}
        >
          ← 返回书房
        </button>
        <div className="standalone-title">
          <h1>{title}</h1>
          {subtitle && <p>{subtitle}</p>}
        </div>
      </header>
      <main className="standalone-content">{children}</main>
    </div>
  );
}
