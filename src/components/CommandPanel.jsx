import { useEffect, useMemo, useState } from "react";
import { useCommandPresets } from "../state/presetStore";

const EMPTY_FORM = {
  id: undefined,
  name: "",
  shell: "cmd",
  command: "",
  cwd: "",
  pinned: false,
};

export default function CommandPanel({ shells, onRun, loading = false, error = null, onRefresh }) {
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [isRunning, setIsRunning] = useState(false);

  const presets = useCommandPresets((state) => state.presets);
  const hydrate = useCommandPresets((state) => state.hydrate);
  const savePreset = useCommandPresets((state) => state.savePreset);
  const deletePreset = useCommandPresets((state) => state.deletePreset);

  useEffect(() => {
    hydrate();
  }, [hydrate]);

  useEffect(() => {
    if (shells.length === 0) {
      return;
    }
    const current = shells.find((item) => item.kind === form.shell);
    if (current?.available) {
      return;
    }
    const fallback = shells.find((item) => item.available) ?? shells[0];
    if (fallback && fallback.kind !== form.shell) {
      setForm((prev) => ({ ...prev, shell: fallback.kind }));
    }
  }, [shells, form.shell]);

  const shellOptions = useMemo(
    () =>
      shells.map((item) => ({
        value: item.kind,
        label: item.label,
        available: item.available,
        path: item.path,
      })),
    [shells],
  );

  const selectedShell = shellOptions.find((item) => item.value === form.shell);
  const runDisabled =
    isRunning || !selectedShell || !selectedShell.available;

  const handleChange = (field) => (event) => {
    const value = field === "pinned" ? event.target.checked : event.target.value;
    setForm((prev) => ({ ...prev, [field]: value }));
  };

  const handleSelectPreset = (preset) => {
    setForm({ ...preset });
  };

  const handleDeletePreset = async (preset) => {
    if (!preset?.id) {
      return;
    }
    await deletePreset(preset.id);
    if (form.id === preset.id) {
      setForm({ ...EMPTY_FORM });
    }
  };

  const handleSavePreset = async () => {
    const trimmedName = form.name.trim();
    if (!trimmedName) {
      window.alert("请为预设提供一个名称。");
      return;
    }
    const updated = await savePreset({ ...form, name: trimmedName });
    setForm(updated);
  };

  const handleRun = async (event) => {
    event.preventDefault();
    if (runDisabled) {
      return;
    }

    setIsRunning(true);
    try {
      await onRun({ ...form });
    } finally {
      setIsRunning(false);
    }
  };

  const handleRunPreset = async (preset) => {
    const presetShell = shellOptions.find((item) => item.value === preset.shell);
    if (!presetShell?.available) {
      window.alert("该预设终端在此系统上不可用。");
      return;
    }

    setIsRunning(true);
    try {
      await onRun({ ...preset });
    } finally {
      setIsRunning(false);
    }
  };

  const handleReset = () => {
    setForm({ ...EMPTY_FORM });
  };

  return (
    <aside className="command-panel">
      <header className="command-panel__header">
        <h2>命令面板</h2>
        <p>选择一个终端，配置命令，然后启动会话。保存预设以便频繁重用。</p>
        {loading ? (
          <div className="command-panel__status">正在检测可用终端...</div>
        ) : error ? (
          <div className="command-panel__status command-panel__status--error">
            检测终端失败：{error}
            {onRefresh ? (
              <button type="button" onClick={onRefresh}>
                重试
              </button>
            ) : null}
          </div>
        ) : null}
      </header>
      <form className="command-panel__form" onSubmit={handleRun}>
        <label>
          <span>显示名称</span>
          <input
            type="text"
            value={form.name}
            onChange={handleChange("name")}
            placeholder="例如：启动前端开发服务器"
          />
        </label>
        <label>
          <span>终端</span>
          <select value={form.shell} onChange={handleChange("shell")} disabled={shellOptions.length === 0}>
            {shellOptions.length === 0 ? (
              <option value="" disabled>
                未检测到终端
              </option>
            ) : (
              shellOptions.map((item) => (
                <option
                  key={item.value}
                  value={item.value}
                  disabled={!item.available}
                  title={item.path ?? undefined}
                >
                  {`${item.label}${item.available ? "" : "（缺失）"}`}
                </option>
              ))
            )}
          </select>
        </label>
        <label>
          <span>命令</span>
          <textarea
            value={form.command}
            onChange={handleChange("command")}
            rows={6}
            placeholder="例如：npm run dev"
          />
        </label>
        <label>
          <span>工作目录（可选）</span>
          <input
            type="text"
            value={form.cwd}
            onChange={handleChange("cwd")}
            placeholder="例如：E:\\Projects\\Demo"
          />
        </label>
        <label className="command-panel__inline">
          <input
            type="checkbox"
            checked={form.pinned}
            onChange={handleChange("pinned")}
          />
          <span>在分屏布局中固定</span>
        </label>
        <div className="command-panel__actions">
          <button type="submit" disabled={runDisabled}>
            {isRunning ? "启动中..." : "运行"}
          </button>
          <button type="button" onClick={handleSavePreset}>
            保存预设
          </button>
          <button type="button" onClick={handleReset}>
            重置
          </button>
          {form.id ? (
            <button
              type="button"
              className="danger"
              onClick={() => handleDeletePreset(form)}
            >
              删除
            </button>
          ) : null}
        </div>
      </form>
      <section className="command-panel__presets">
        <header>
          <h3>预设列表</h3>
          <span>{presets.length} 已保存</span>
        </header>
        <ul>
          {presets.length === 0 ? (
            <li className="command-panel__empty">暂无预设。保存常用命令以便快速访问。</li>
          ) : (
            presets.map((preset) => {
              const presetShell = shellOptions.find((item) => item.value === preset.shell);
              const presetDisabled = !presetShell?.available;
              return (
                <li key={preset.id}>
                  <div>
                    <strong>{preset.name}</strong>
                    <span>{preset.shell}</span>
                  </div>
                  <div className="command-panel__preset-actions">
                    <button type="button" onClick={() => handleSelectPreset(preset)}>
                      编辑
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRunPreset(preset)}
                      disabled={presetDisabled}
                    >
                      运行
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeletePreset(preset)}
                      className="danger"
                    >
                      删除
                    </button>
                  </div>
                </li>
              );
            })
          )}
        </ul>
      </section>
    </aside>
  );
}




