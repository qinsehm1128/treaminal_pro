import { useMemo } from "react";
import { useSessions } from "../state/sessionStore";

export default function SessionTabs() {
  const sessions = useSessions((state) => state.sessions);
  const order = useSessions((state) => state.order);
  const currentId = useSessions((state) => state.currentId);
  const setActive = useSessions((state) => state.setActive);
  const close = useSessions((state) => state.close);
  const togglePin = useSessions((state) => state.togglePin);

  const items = useMemo(
    () => order.map((id) => sessions[id]).filter(Boolean),
    [order, sessions],
  );

  if (items.length === 0) {
    return (
      <div className="session-tabs session-tabs--empty">
        暂无终端会话。请从左侧面板启动一个。
      </div>
    );
  }

  return (
    <div className="session-tabs">
      {items.map((session) => {
        const isActive = session.id === currentId;
        return (
          <div
            key={session.id}
            className={`session-tabs__item${isActive ? " session-tabs__item--active" : ""}`}
          >
            <button type="button" onClick={() => setActive(session.id)}>
              <span className="session-tabs__title">{session.title}</span>
              <span className="session-tabs__meta">{session.shell}</span>
            </button>
            <div className="session-tabs__controls">
              <button type="button" onClick={() => togglePin(session.id)}>
                {session.pinned ? "取消固定" : "固定"}
              </button>
              <button type="button" onClick={() => close(session.id)}>
                关闭
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
