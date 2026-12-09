import { useSyncExternalStore } from "react";
import { getChatStore } from "./store.ts";
import type { ChatState, ChatStore } from "./store.ts";

/** Select a slice of chat state. Keep selectors returning stable references (pick fields, do not build new objects). */
export function useStore<T>(selector: (s: ChatState) => T, store: ChatStore = getChatStore()): T {
  return useSyncExternalStore(store.subscribe, () => selector(store.getState()), () => selector(store.getState()));
}

export const chatActions = () => getChatStore().actions;
