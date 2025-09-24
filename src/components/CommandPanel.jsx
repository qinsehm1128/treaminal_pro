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
      window.alert("Please provide a name for the preset.");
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
      window.alert("The preset shell is not available on this system.");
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
        <h2>Command Panel</h2>
        <p>Select a shell, configure the command, then launch a session. Save presets to reuse frequently.</p>
        {loading ? (
          <div className="command-panel__status">Detecting available shells...</div>
        ) : error ? (
          <div className="command-panel__status command-panel__status--error">
            Failed to detect shells: {error}
            {onRefresh ? (
              <button type="button" onClick={onRefresh}>
                Retry
              </button>
            ) : null}
          </div>
        ) : null}
      </header>
      <form className="command-panel__form" onSubmit={handleRun}>
        <label>
          <span>Display Name</span>
          <input
            type="text"
            value={form.name}
            onChange={handleChange("name")}
            placeholder="e.g. Start frontend dev server"
          />
        </label>
        <label>
          <span>Shell</span>
          <select value={form.shell} onChange={handleChange("shell")} disabled={shellOptions.length === 0}>
            {shellOptions.length === 0 ? (
              <option value="" disabled>
                No shells detected
              </option>
            ) : (
              shellOptions.map((item) => (
                <option
                  key={item.value}
                  value={item.value}
                  disabled={!item.available}
                  title={item.path ?? undefined}
                >
                  {`${item.label}${item.available ? "" : " (missing)"}`}
                </option>
              ))
            )}
          </select>
        </label>
        <label>
          <span>Command</span>
          <textarea
            value={form.command}
            onChange={handleChange("command")}
            rows={6}
            placeholder="e.g. npm run dev"
          />
        </label>
        <label>
          <span>Working Directory (optional)</span>
          <input
            type="text"
            value={form.cwd}
            onChange={handleChange("cwd")}
            placeholder="e.g. E:\\Projects\\Demo"
          />
        </label>
        <label className="command-panel__inline">
          <input
            type="checkbox"
            checked={form.pinned}
            onChange={handleChange("pinned")}
          />
          <span>Pin in split layout</span>
        </label>
        <div className="command-panel__actions">
          <button type="submit" disabled={runDisabled}>
            {isRunning ? "Launching..." : "Run"}
          </button>
          <button type="button" onClick={handleSavePreset}>
            Save Preset
          </button>
          <button type="button" onClick={handleReset}>
            Reset
          </button>
          {form.id ? (
            <button
              type="button"
              className="danger"
              onClick={() => handleDeletePreset(form)}
            >
              Delete
            </button>
          ) : null}
        </div>
      </form>
      <section className="command-panel__presets">
        <header>
          <h3>Preset List</h3>
          <span>{presets.length} saved</span>
        </header>
        <ul>
          {presets.length === 0 ? (
            <li className="command-panel__empty">No presets yet. Save frequent commands for quick access.</li>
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
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRunPreset(preset)}
                      disabled={presetDisabled}
                    >
                      Run
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeletePreset(preset)}
                      className="danger"
                    >
                      Delete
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




