import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { create } from "zustand";

const WINDOW_RESIZE_DEBOUNCE = 120;
let listenersBound = false;
const resizeTimers = new Map();
const utf8Decoder = new TextDecoder("utf-8");

export const useSessions = create((set, get) => ({
  sessions: {},
  order: [],
  currentId: undefined,
  async ensureListeners() {
    if (listenersBound) {
      return;
    }
    listenersBound = true;

    await listen("terminal://session-output", ({ payload }) => {
      feedOutput(payload);
    });

    await listen("terminal://session-exit", ({ payload }) => {
      handleExit(payload);
    });
  },
  async createSession(config) {
    const response = await invoke("create_session", {
      args: {
        shell: config.shell,
        title: config.title,
        command: config.command,
        cwd: config.cwd,
        rows: config.rows,
        cols: config.cols,
      },
    });

    set((state) => {
      const id = response.id;
      const session = {
        id,
        title: response.title,
        shell: response.shell,
        pinned: Boolean(config.pinned),
        pending: [],
        terminal: undefined,
        fitAddon: undefined,
      };

      return {
        sessions: {
          ...state.sessions,
          [id]: session,
        },
        order: [...state.order, id],
        currentId: id,
      };
    });

    return response.id;
  },
  attachTerminal(id, terminal, fitAddon) {
    set((state) => {
      const session = state.sessions[id];
      if (!session) {
        return {};
      }

      if (session.pending.length > 0) {
        const buffered = [...session.pending];
        buffered.forEach((chunk) => terminal.write(chunk));
      }

      return {
        sessions: {
          ...state.sessions,
          [id]: {
            ...session,
            terminal,
            fitAddon,
            pending: [],
          },
        },
      };
    });
  },
  detachTerminal(id) {
    set((state) => {
      const session = state.sessions[id];
      if (!session) {
        return {};
      }

      session.terminal?.dispose();
      session.fitAddon?.dispose?.();

      return {
        sessions: {
          ...state.sessions,
          [id]: {
            ...session,
            terminal: undefined,
            fitAddon: undefined,
          },
        },
      };
    });
  },
  setActive(id) {
    if (!get().sessions[id]) {
      return;
    }
    set({ currentId: id });
  },
  togglePin(id) {
    set((state) => {
      const session = state.sessions[id];
      if (!session) {
        return {};
      }

      return {
        sessions: {
          ...state.sessions,
          [id]: {
            ...session,
            pinned: !session.pinned,
          },
        },
      };
    });
  },
  remove(id) {
    set((state) => {
      const target = state.sessions[id];
      if (!target) {
        return {};
      }

      target.terminal?.dispose();
      target.fitAddon?.dispose?.();

      const { [id]: _removed, ...rest } = state.sessions;
      const order = state.order.filter((sid) => sid !== id);
      let currentId = state.currentId;
      if (currentId === id) {
        currentId = order[order.length - 1];
      }

      return {
        sessions: rest,
        order,
        currentId,
      };
    });
  },
  async write(id, data) {
    await invoke("write_session", { id, data });
  },
  async resize(id, rows, cols) {
    await invoke("resize_session", { id, rows, cols });
  },
  async close(id) {
    await invoke("close_session", { id });
  },
  scheduleResize(id, handler) {
    const timer = resizeTimers.get(id);
    if (timer) {
      clearTimeout(timer);
    }
    const newTimer = setTimeout(handler, WINDOW_RESIZE_DEBOUNCE);
    resizeTimers.set(id, newTimer);
  },
}));

function feedOutput(payload) {
  const { id, data } = payload;
  useSessions.setState((state) => {
    const session = state.sessions[id];
    if (!session) {
      return {};
    }

    const decoded = base64ToString(data);

    if (session.terminal) {
      session.terminal.write(decoded);
      return {};
    }

    return {
      sessions: {
        ...state.sessions,
        [id]: {
          ...session,
          pending: [...session.pending, decoded],
        },
      },
    };
  });
}

function handleExit(payload) {
  const { id } = payload;
  useSessions.getState().remove(id);
}

function base64ToString(base64) {
  const binary = atob(base64);
  const length = binary.length;
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }

  return utf8Decoder.decode(bytes);
}


