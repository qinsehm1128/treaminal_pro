import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import CommandPanel from "./components/CommandPanel";
import SessionTabs from "./components/SessionTabs";
import TerminalPane from "./components/TerminalPane";
import { useSessions } from "./state/sessionStore";
import "./App.css";

const FALLBACK_SHELLS = [
  { kind: "cmd", label: "Command Prompt", available: true },
  { kind: "powershell", label: "PowerShell", available: true },
  { kind: "git-bash", label: "Git Bash", available: false },
];

function toShellList(value) {
  if (!Array.isArray(value) || value.length === 0) {
    return FALLBACK_SHELLS.map((item) => ({ ...item }));
  }
  return value.map((item) => ({ ...item }));
}

function fallbackTitle(kind, shells) {
  const match = shells.find((item) => item.kind === kind);
  return match?.label ?? "Terminal";
}

function App() {
  const ensureListeners = useSessions((state) => state.ensureListeners);
  const createSession = useSessions((state) => state.createSession);
  const sessions = useSessions((state) => state.sessions);
  const order = useSessions((state) => state.order);
  const currentId = useSessions((state) => state.currentId);

  const [shells, setShells] = useState(() => toShellList(FALLBACK_SHELLS));
  const [isLoadingShells, setIsLoadingShells] = useState(true);
  const [shellError, setShellError] = useState(null);

  const cancelRef = useRef(false);
  const requestRef = useRef(0);

  const loadShells = useCallback(async () => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setIsLoadingShells(true);
    setShellError(null);

    try {
      const result = await invoke("list_shells");
      if (cancelRef.current || requestRef.current !== requestId) {
        return;
      }
      setShells(toShellList(result));
    } catch (error) {
      if (cancelRef.current || requestRef.current !== requestId) {
        return;
      }
      console.error("Failed to load shells", error);
      const message = error instanceof Error ? error.message : String(error);
      setShellError(message);
      setShells(toShellList([]));
    } finally {
      if (!cancelRef.current && requestRef.current === requestId) {
        setIsLoadingShells(false);
      }
    }
  }, []);

  useEffect(() => {
    cancelRef.current = false;
    loadShells();
    return () => {
      cancelRef.current = true;
    };
  }, [loadShells]);

  useEffect(() => {
    ensureListeners();
  }, [ensureListeners]);

  const orderedSessions = useMemo(
    () => order.map((id) => sessions[id]).filter(Boolean),
    [order, sessions],
  );

  const layout = useMemo(() => {
    const pinned = orderedSessions.filter((session) => session.pinned);
    const unpinned = orderedSessions.filter((session) => !session.pinned);

    let active = currentId ? sessions[currentId] : undefined;
    if (!active) {
      active = unpinned[0] ?? pinned[0] ?? undefined;
    }

    const primary = [...unpinned];
    if (active) {
      const index = primary.findIndex((session) => session.id === active.id);
      if (index > 0) {
        const [entry] = primary.splice(index, 1);
        primary.unshift(entry);
      } else if (index === -1) {
        primary.unshift(active);
      }
    }

    let sidebar = [...pinned];
    if (active?.pinned) {
      sidebar = sidebar.filter((session) => session.id !== active.id);
    }

    return {
      activeId: active?.id,
      primary,
      sidebar,
      isEmpty: primary.length === 0 && sidebar.length === 0,
      hasSidebar: sidebar.length > 0,
      hasSplit: primary.length > 1,
    };
  }, [currentId, orderedSessions, sessions]);

  const handleRunCommand = async (config) => {
    const title = config.name?.trim() || fallbackTitle(config.shell, shells);
    try {
      await createSession({
        shell: config.shell,
        title,
        command: config.command || undefined,
        cwd: config.cwd || undefined,
        rows: undefined,
        cols: undefined,
        pinned: Boolean(config.pinned),
      });
    } catch (error) {
      console.error("Failed to create session", error);
      window.alert("Failed to start terminal session. Check the console for details.");
    }
  };

  return (
    <div className="app-shell">
      <CommandPanel
        shells={shells}
        onRun={handleRunCommand}
        loading={isLoadingShells}
        error={shellError}
        onRefresh={loadShells}
      />
      <section className="workspace">
        <SessionTabs />
        <div
          className={`terminal-layout${
            layout.isEmpty ? " terminal-layout--empty" : ""
          }${layout.hasSidebar ? " terminal-layout--with-sidebar" : ""}${
            layout.hasSplit ? " terminal-layout--split" : ""
          }`}
        >
          {layout.isEmpty ? (
            <div className="terminal-layout__placeholder">No sessions yet. Run a command from the panel to get started.</div>
          ) : (
            <>
              <div
                className={`terminal-layout__primary${
                  layout.hasSplit ? " terminal-layout__primary--split" : ""
                }`}
              >
                {layout.primary.map((session) => (
                  <TerminalPane
                    key={session.id}
                    session={session}
                    isActive={session.id === layout.activeId}
                    layoutRole="primary"
                  />
                ))}
              </div>
              {layout.hasSidebar ? (
                <aside className="terminal-layout__sidebar">
                  {layout.sidebar.map((session) => (
                    <TerminalPane
                      key={session.id}
                      session={session}
                      isActive={session.id === layout.activeId}
                      layoutRole="sidebar"
                    />
                  ))}
                </aside>
              ) : null}
            </>
          )}
        </div>
      </section>
    </div>
  );
}

export default App;



