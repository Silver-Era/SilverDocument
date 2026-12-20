import { useState } from "react";
import {
  STARTUP_INTERFACE_OPTIONS,
  load_startup_interface,
  save_startup_interface,
  type StartupInterface,
} from "./startup_preferences";
import "./StartupInterfacePanel.css";

// 设置页进入界面面板：选择进入应用时加载经典界面或书房界面
export default function StartupInterfacePanel() {
  const [startup_interface, set_startup_interface] = useState<StartupInterface>(() =>
    load_startup_interface(),
  );

  // 选择并持久化进入界面
  function handle_select(next_interface: StartupInterface) {
    const saved = save_startup_interface(next_interface);
    set_startup_interface(saved);
  }

  return (
    <div className="panel-card startup-interface-panel" data-startup-interface-panel="true">
      <h2>进入界面</h2>
      <p className="muted-text startup-interface-desc">
        选择每次进入应用时默认加载的界面；经典界面带侧边栏，书房界面为独立整屏场景。设置会保存到本地，在下次进入时生效。
      </p>
      <div className="startup-interface-options" role="radiogroup" aria-label="进入应用时加载的界面">
        {STARTUP_INTERFACE_OPTIONS.map((option) => (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={startup_interface === option.id}
            className={`startup-interface-option${startup_interface === option.id ? " startup-interface-option-active" : ""}`}
            data-startup-option={option.id}
            onClick={() => handle_select(option.id)}
          >
            <span className="startup-interface-radio" aria-hidden="true" />
            <span className="startup-interface-copy">
              <strong>{option.label}</strong>
              <span>{option.hint}</span>
            </span>
          </button>
        ))}
      </div>
      <p className="startup-interface-current">
        当前设置：下次进入加载「
        {startup_interface === "study" ? "书房界面" : "经典界面"}
        」
      </p>
    </div>
  );
}
