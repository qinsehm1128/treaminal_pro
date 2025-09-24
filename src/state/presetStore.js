import { Store } from "@tauri-apps/plugin-store";
import { create } from "zustand";

const STORE_FILE = "command-presets.json";

export const useCommandPresets = create((set, get) => ({
  presets: [],
  ready: false,
  store: null,
  async hydrate() {
    if (get().ready) {
      return;
    }
    const store = await Store.load(STORE_FILE);
    const existing = (await store.get("presets")) ?? [];
    set({
      store,
      presets: Array.isArray(existing) ? existing : [],
      ready: true,
    });
  },
  async savePreset(preset) {
    const target = { ...preset };
    if (!target.id) {
      target.id = crypto.randomUUID();
    }

    let { store } = get();
    if (!store) {
      store = await Store.load(STORE_FILE);
      set({ store });
    }

    const current = get().presets;
    const index = current.findIndex((item) => item.id === target.id);
    const next = [...current];
    if (index >= 0) {
      next[index] = target;
    } else {
      next.push(target);
    }

    set({ presets: next });
    await store.set("presets", next);
    await store.save();
    return target;
  },
  async deletePreset(id) {
    const { store, presets } = get();
    if (!store) {
      return;
    }
    const next = presets.filter((item) => item.id !== id);
    set({ presets: next });
    await store.set("presets", next);
    await store.save();
  },
}));
