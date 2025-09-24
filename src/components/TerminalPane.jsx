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

    let isDestroyed = false;
    let terminal = null;
    let fitAddon = null;
    let observer = null;
    let syncSize = null; // 声明 syncSize 变量
    const disposables = [];

    try {
      terminal = new Terminal({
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

      fitAddon = new FitAddon();
      terminal.loadAddon(fitAddon);
      terminal.open(containerRef.current);
      
      // 延迟执行 fit 操作，确保 DOM 完全渲染
      setTimeout(() => {
        if (!isDestroyed && fitAddon && terminal) {
          try {
            fitAddon.fit();
            attachTerminal(session.id, terminal, fitAddon);
            terminal.focus();
          } catch (error) {
            console.warn("Terminal fit error:", error);
          }
        }
      }, 0);

      disposables.push(
        terminal.onData((data) => {
          if (!isDestroyed) {
            write(session.id, data);
          }
        }),
        terminal.onResize(({ rows, cols }) => {
          if (!isDestroyed) {
            resizeBackend(session.id, rows, cols);
          }
        })
      );

      // 定义 syncSize 函数
      syncSize = () => {
        if (isDestroyed || !fitAddon || !terminal) return;
        
        try {
          fitAddon.fit();
          scheduleResize(session.id, () => {
            if (!isDestroyed && terminal) {
              resizeBackend(session.id, terminal.rows, terminal.cols);
            }
          });
        } catch (error) {
          console.warn("Terminal resize error:", error);
        }
      };

      observer = new ResizeObserver(syncSize);
      observer.observe(containerRef.current);
      window.addEventListener("resize", syncSize);

      // 延迟执行初始 syncSize
      setTimeout(() => {
        if (syncSize && !isDestroyed) {
          syncSize();
        }
      }, 100);

    } catch (error) {
      console.error("Terminal initialization error:", error);
    }

    return () => {
      isDestroyed = true;
      
      try {
        // 安全地移除事件监听器
        if (syncSize) {
          window.removeEventListener("resize", syncSize);
        }
        if (observer) {
          observer.disconnect();
        }
        disposables.forEach((entry) => {
          try {
            entry.dispose();
          } catch (error) {
            console.warn("Dispose error:", error);
          }
        });
        if (terminal) {
          detachTerminal(session.id);
          terminal.dispose();
        }
      } catch (error) {
        console.warn("Terminal cleanup error:", error);
      }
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
            {session.pinned ? "取消固定" : "固定"}
          </button>
          <button type="button" onClick={() => close(session.id)}>
            关闭
          </button>
        </div>
      </header>
      <div className="terminal-pane__body" ref={containerRef} />
    </div>
  );
}
