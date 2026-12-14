import { decodeString } from "micromark-util-decode-string";

type Position = { start: { offset?: number }; end: { offset?: number } };
type MarkdownNode = {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  position?: Position;
  data?: Record<string, unknown>;
};

const phrasingParents = new Set(["paragraph", "heading", "emphasis", "strong", "delete", "tableCell"]);
const structuralParents = new Set(["list", "listItem", "table", "tableRow"]);

function attachment(index: number): MarkdownNode {
  return { type: "figlinkAttachment", data: { hName: "span", hProperties: { "data-figlink-attachment": index } } };
}

function decoded(source: string): string {
  return decodeString(source).replace(/\r\n?/g, "\n");
}

function textBoundary(source: string, start: number, end: number, offset: number): number {
  const raw = source.slice(start, end);
  // A source offset can fall inside one displayed character. Keep escapes,
  // character references, CRLF and surrogate pairs intact when placing a chip.
  const characters = /\\[!-/:-@\[-`{-~]|&(?:#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]+);|\r\n|[\uD800-\uDBFF][\uDC00-\uDFFF]/g;
  for (const match of raw.matchAll(characters)) {
    const first = start + match.index;
    const last = first + match[0].length;
    if (first < offset && offset < last) return last;
  }
  return offset;
}

/** Parse the original Markdown once, then place trusted React slots by source
 * position. Chips inside links or code move after that semantic node, keeping
 * clickable buttons outside anchors and preserving code's literal contents. */
export function remarkAttachmentSlots({ offsets }: { offsets: readonly number[] }) {
  return (tree: MarkdownNode, file: { value: unknown }): void => {
    const source = String(file.value);
    const slots = offsets.map((offset, index) => ({
      index,
      offset: Number.isFinite(offset) ? Math.max(0, Math.min(source.length, Math.floor(offset))) : source.length,
    })).sort((a, b) => b.offset - a.offset || b.index - a.index);

    function insert(parent: MarkdownNode, offset: number, index: number): void {
      const children = parent.children ?? (parent.children = []);
      const childIndex = children.findIndex(child => {
        const start = child.position?.start.offset;
        const end = child.position?.end.offset;
        return start !== undefined && end !== undefined && start <= offset && offset <= end;
      });
      if (childIndex >= 0) {
        const child = children[childIndex];
        const start = child.position!.start.offset!;
        const end = child.position!.end.offset!;
        if (child.type === "text" && phrasingParents.has(parent.type)) {
          const split = textBoundary(source, start, end, offset);
          children.splice(childIndex, 1,
            { type: "text", value: decoded(source.slice(start, split)), position: { start: { offset: start }, end: { offset: split } } },
            attachment(index),
            { type: "text", value: decoded(source.slice(split, end)) },
          );
          return;
        }
        if (child.children && child.type !== "link" && child.type !== "linkReference") {
          insert(child, offset, index);
          return;
        }
        const slot = attachment(index);
        children.splice(childIndex + 1, 0, phrasingParents.has(parent.type) ? slot : { type: "paragraph", children: [slot] });
        return;
      }

      // Delimiters between list/table rows are source syntax rather than visible
      // text. Place their slot in the nearest cell/item instead of invalid HTML.
      if (structuralParents.has(parent.type) && children.length) {
        const after = children.find(child => (child.position?.start.offset ?? Infinity) > offset);
        const nearest = after ?? children[children.length - 1];
        if (nearest.children) {
          insert(nearest, after ? nearest.position?.start.offset ?? offset : nearest.position?.end.offset ?? offset, index);
          return;
        }
      }
      const before = children.findIndex(child => (child.position?.start.offset ?? Infinity) > offset && child.type !== "figlinkAttachment");
      const slot = attachment(index);
      children.splice(before < 0 ? children.length : before, 0, phrasingParents.has(parent.type) ? slot : { type: "paragraph", children: [slot] });
    }

    for (const slot of slots) insert(tree, slot.offset, slot.index);
  };
}
