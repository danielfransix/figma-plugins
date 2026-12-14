/** A saved layer location. Node ids are unique within a file, not across files. */
export type NodeTarget = {
  nodeId: string;
  name?: string;
  fileKey?: string;
  figlinkFileId?: string;
  pageId?: string;
  editorType?: "figma" | "figjam";
};

export type CurrentNodeFile = { fileKey?: string | null; figlinkFileId?: string | null };
export type NodeNavigationPlan =
  | { kind: "select"; nodeId: string; pageId?: string; fileKey?: string; figlinkFileId?: string }
  | { kind: "external"; url: string }
  | { kind: "unavailable"; error: string };

const validFileKey = (key: unknown): key is string => typeof key === "string" && /^[a-zA-Z0-9]+$/.test(key);
const validNodeId = (id: unknown): id is string => typeof id === "string" && id.length > 0 && id.length <= 512 && !/[\s\u0000-\u001f\u007f]/.test(id);

/** Resolve saved identity before asking the plugin to select a layer. Never
 * assume a legacy node id belongs to whichever file happens to be open now. */
export function resolveNodeNavigation(target: NodeTarget, current: CurrentNodeFile): NodeNavigationPlan {
  if (!validNodeId(target.nodeId)) return { kind: "unavailable", error: "This attachment has no usable layer ID. Reattach the layer from Figma." };
  if (target.fileKey && !validFileKey(target.fileKey)) return { kind: "unavailable", error: "This attachment has an invalid saved Figma file key. Reattach the layer from its original file." };
  const targetKey = validFileKey(target.fileKey) ? target.fileKey : undefined;
  const currentKey = validFileKey(current.fileKey) ? current.fileKey : undefined;
  // Real file keys take precedence if saved and live identities disagree.
  const differentKeys = !!(targetKey && currentKey && targetKey !== currentKey);
  const sameFile = !differentKeys && !!(
    targetKey && currentKey && targetKey === currentKey ||
    target.figlinkFileId && current.figlinkFileId && target.figlinkFileId === current.figlinkFileId
  );
  if (sameFile) return {
    kind: "select", nodeId: target.nodeId,
    ...(target.pageId ? { pageId: target.pageId } : {}),
    ...(targetKey ? { fileKey: targetKey } : {}),
    ...(target.figlinkFileId ? { figlinkFileId: target.figlinkFileId } : {}),
  };
  if (targetKey) {
    const route = target.editorType === "figjam" ? "board" : "design";
    const url = new URL(`https://www.figma.com/${route}/${targetKey}/`);
    url.searchParams.set("node-id", target.nodeId.replaceAll(":", "-"));
    return { kind: "external", url: url.toString() };
  }
  return {
    kind: "unavailable",
    error: target.figlinkFileId
      ? "This layer belongs to another Figma file, but its saved reference has no link. Open the original file and try again."
      : "This older attachment has no saved file location. Reattach the layer from its original Figma file.",
  };
}
