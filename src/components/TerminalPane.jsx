import { useEffect, useRef } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { useSessions } from "../state/sessionStore";

export default function TerminalPane({ session, isActive, layoutRole = "primary" }) {
  const containerRef = useRef(null);
  const attachTerminal = useSessions((state) => state.attachTerminal);
  const detachTerminal = useSessions((state) => state.detachTerminal);
  const write = useSessions((state) => state.write);
  const resizeBackend = useSessions((state) => state.resize);
  const close = useSessions((state) => state.close);
  const togglePin = useSessions((state) => state.togglePin);
  const scheduleResize = useSessions((state) => state.scheduleResize);

  useEffect(() => {
    if (!containerRef.current) {
      return () => {};
    }

    const terminal = new Terminal({
      allowProposedApi: true,
      convertEol: true,
      cursorBlink: true,
      cursorStyle: "block",
      disableStdin: false,
      fontFamily: "Fira Code, Consolas, monospace",
      fontSize: 14,
      theme: {
        background: "#111417",
        foreground: "#f5f5f5",
        cursor: "#f5f5f5",
      },
    });

    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    terminal.open(containerRef.current);
    fitAddon.fit();
    attachTerminal(session.id, terminal, fitAddon);
    terminal.focus();

    const disposables = [
      terminal.onData((data) => {
        write(session.id, data);
      }),
      terminal.onResize(({ rows, cols }) => {
        resizeBackend(session.id, rows, cols);
      }),
    ];

    const syncSize = () => {
      fitAddon.fit();
      scheduleResize(session.id, () => {
        resizeBackend(session.id, terminal.rows, terminal.cols);
      });
    };

    const observer = new ResizeObserver(syncSize);
    observer.observe(containerRef.current);
    window.addEventListener("resize", syncSize);

    syncSize();

    return () => {
      window.removeEventListener("resize", syncSize);
      observer.disconnect();
      disposables.forEach((entry) => entry.dispose());
      detachTerminal(session.id);
      terminal.dispose();
    };
  }, [attachTerminal, detachTerminal, resizeBackend, scheduleResize, session.id, write]);

  useEffect(() => {
    if (isActive) {
      const current = useSessions.getState().sessions[session.id];
      current?.terminal?.focus();
    }
  }, [isActive, session.id]);

  const classes = ["terminal-pane"];
  if (session.pinned) {
    classes.push("terminal-pane--pinned");
  }
  if (isActive) {
    classes.push("terminal-pane--active");
  }

  return (
    <div className={classes.join(" ")} data-layout-role={layoutRole}>
      <header className="terminal-pane__header">
        <div className="terminal-pane__titles">
          <span className="terminal-pane__title">{session.title}</span>
          <span className="terminal-pane__meta">{session.shell}</span>
        </div>
        <div className="terminal-pane__actions">
          <button type="button" onClick={() => togglePin(session.id)}>
            {session.pinned ? "Unpin" : "Pin"}
          </button>
          <button type="button" onClick={() => close(session.id)}>
            Close
          </button>
        </div>
      </header>
      <div className="terminal-pane__body" ref={containerRef} />
    </div>
  );
}
