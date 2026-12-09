import { createContext, useContext } from "react";

/** Where popups portal to. Unset in plugins (document.body); the workshop and canvas set it to a theme scope so popups inherit its tokens. */
export const PortalContainerContext = createContext<HTMLElement | null>(null);

export function usePortalProps<T extends { container?: unknown }>(props?: T): T & { container?: unknown } {
  const container = useContext(PortalContainerContext);
  return { ...(container ? { container } : {}), ...props } as T & { container?: unknown };
}
