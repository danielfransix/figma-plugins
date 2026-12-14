# ExampleApp — Quick Task Library

> **Note: Example Prompts**
> These internal ExampleApp / Example DS prompts illustrate task and standardization structure. Their private IDs, variables and links will not work for you; adapt the patterns to your design systems.

Tasks executed against the ExampleApp Figma file via Figlink.

---

**Task 1 — Radius + clip content on wide frames**
> On the screenshot’s pages in this file, find all frames wider than 380. Bind rounding to the 12px variable and enable clip content. Skip component instances; check master components against the same rule. Use high timeouts and small batches for this large file.

---

**Task 2 — Bind under-weight strokes to 1.4px variable**
> Across all pages, bind border/stroke widths below 1.4 to the 1.4 width variable. Exclude components and component instances.

---

**Task 4 — Create mobile-app/ text styles in Example DS**
> Create new text styles in Example DS — same setup as the existing `web/` bucket, but name the bucket `mobile-app/`. For font family, bind to the `sans` variable from the `mobile-app` variable bucket instead of the web one.

---

**Task 5 — Remap exampleapp text from web/ → mobile-app/ styles**
> Across all exampleapp pages, remap all body text and titles from `web/` to `mobile-app/` text styles. Work page by page to avoid overwhelming the system.

---

**Task 6 — Fix Example DS master components to use mobile-app/ styles**
> Fix the text styles in the components page in Example DS — link all text to the mobile-app/ styles. Then publish so exampleapp instances auto-update.

---

**Task 7 — Upgrade all 14px text to 16px equivalent weight**
> Find any text that is 14px of any weight in the exampleapp file, and change it to the 16px equivalent weight text style (`mobile-app/text-base/*`). Skip text that is inside a component instance (fix it on the master instead). Skip text styled as `text-title/*`. If any text-title nodes were already changed, reset them back to their correct style.

---

**Task 8 — Audit components pages for wrongly-changed text-title nodes**
> Check both components pages (exampleapp and Example DS) to confirm no text that should be text-title was accidentally changed to a 16px normal style.

---

**Task 9 — Fix CaretDown icon stroke to slate/900 in all field-component instances**
> Find all instances of the `field-component` (variant: type=big-field, status=filled, text-entry-disabled=false) across all exampleapp pages. Inside each, find the phosphor library icon and reset its stroke color variable binding back to `slate/900`.

---

**Task 10 — Reset text style overrides on component instances (all pages)**
> Several component instances have manual text-style overrides. Work page by page through exampleapp, check Example DS masters, and reset those overrides to restore inherited text styles. Preserve all other intentional overrides (component props, fills, visibility); make targeted edits spaced with timeouts.
>
> Result: 1,666 text nodes reset across 15 pages via `reset_instance_text_styles` (path-traversal, textStyleId sync).

---

**Task 3 — UX copy + frame renames across all flows**
> Act as a senior UX writer. Write copy for every text element in the designs. Read the Notion source of truth first (ExampleApp flow doc + all subpages), then work through the Figma files starting with the component pages. Write copy screen by screen, mapping every text layer to its purpose. Rename frames appropriately as you go. Flag any UX gaps vs the flow doc.

---

**Task 11 — Align Figma modal copy with Notion specifications**
> Read the provided Notion notification templates (titles and bodies). Check every modal in the specified Figma file/node for an exact copy match. Programmatically update out-of-sync text nodes with Figlink.
