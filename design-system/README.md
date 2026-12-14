# Figma plugin design system

Shared Figma UI3 visual language, first implemented in FigLink. Other plugins can adopt it later; this task changes only FigLink.

Read [Figlink UI principles](DESIGN_PRINCIPLES.md) for the portable design decisions, flow rules and reasoning. This guide owns implementation details and component rules; neither requires private workspace access.

## Run the workshop

Use Node 22 or newer. Install the consuming chat preview dependencies once with `npm ci --prefix ../figlink-by-danielfransix/figlink-codebase/chat-ui`. Then, from this folder:

```sh
npm ci
npm run storybook
npm run build-storybook
```

Storybook runs at `http://localhost:6006`. Its theme menu selects light, dark or FigJam light preview fallbacks. Routine interaction stays monochrome in every theme, including FigJam. Viewport presets cover 280px, 360px and 640px. Controls, keyboard inspection and the accessibility addon are available. Builds do not establish accessibility or installed-plugin correctness; review both.

## Composition and ownership

| Level | Purpose | Examples |
| --- | --- | --- |
| Foundations | Decisions beneath components | Theme tokens, type, spacing, icons |
| Atoms | Basic functional elements | Button, input, badge |
| Molecules | Small purposeful combinations | Label + input + hint/error |
| Organisms | Distinct interface regions | Connection panel, toolbar, composer |
| Templates | Layout structure and content constraints | Plugin shell with flexible content |
| Pages | Realistic content and states | FigLink setup, failure, empty conversation |

These levels describe composition, not a mandatory build order. Real pages should reveal smaller parts' needs. Keep product services and agent state in FigLink; shared core handles presentation and basic interactions. Product recipes and representative page data belong in the workshop or consuming plugin, outside the reusable core.

## Use in a plugin

Enable `themeColors: true` in `figma.showUI`. Bundle `tokens.css`, then `figlink.css`, into the plugin HTML. A plugin iframe cannot import sibling repository CSS at runtime. FigLink's build embeds these exact files in its HTML; its status controls use the shared `.ds-button` implementation and its chat theme maps to the same tokens.

```html
<section class="ds-surface ds-panel ds-stack">
  <h2 class="ds-title">Connection</h2>
  <button type="button" class="ds-button ds-button--primary">Connect</button>
  <button type="button" class="ds-button ds-button--ghost">Cancel</button>
</section>
```

`src/components.js` provides optional framework-independent DOM factories. Framework consumers can reuse these classes and semantic tokens without adapters or Web Component dependencies. Components use Plus Jakarta Sans from Google Fonts (400, 500, 600 and 700), 11px body text, 12px titles, compact controls, borderless controls and monochrome actions. The shared token stylesheet loads the font with `display=swap`; system fonts remain available while it loads or when offline.

All semantic `--ds-*` colors resolve live `--figma-color-*` variables first. Standalone fallbacks let Storybook work outside Figma. Never redefine host tokens just to simulate a palette. Figma updates injected values with the user's theme. Routine selections, active fields, focus, links and primary actions deliberately use the neutral host palette rather than brand-blue or brand-purple variables. Preserve semantic success, warning and danger colors.

## Borderless default

Tabs, fields, buttons, selection controls and session rows default to no perimeter strokes. Communicate hierarchy and interaction through semantic fills, spacing, text weight and color. Give selected tabs or sessions distinct surfaces and emphasis. Filled controls change surface subtly on hover. Transparent controls retain their surface on hover/press; change text or icon color for feedback. Keep hover text decoration stable. Disabled controls reduce emphasis while preserving a readable label. Primary actions use a neutral high-contrast fill.

Separate related sections with subtle dividers and consistent spacing. Use `ds-section` for transparent groups with shared insets. Place dividers between items or groups, with no bottom divider on the final or only item. This supersedes the filled-task-card experiment: the additional surfaces forced fields into unnatural dark fills. Fields, buttons and dropdowns retain normal Figma control colors. Compatibility API names such as `outline` and `destructive-outline` may remain in existing component code; they do not authorize perimeter borders on every control.

Canvas and sections use `--ds-bg`; controls use the host's secondary fill through `--ds-control-bg`, with the host hover color through `--ds-control-hover`. Portals use `--ds-overlay-bg` and elevation to establish their boundary. Do not invert section field colors or darken the palette to compensate for extra card layers. Retain needed filled containers, such as the composer or log content. Pair foreground tokens with surface meaning; status text/icons use text roles, not background roles. Keep disabled content readable; do not dim the entire component. Review actual contrast in the host themes when validation is authorized; token names alone do not establish a measured contrast ratio.

Use filled containers to clarify collections or tasks: session popups, scrollable history, composers or related controls can share a quiet semantic surface, inset and radius. Retain useful grouping without perimeter strokes. Ordinary list rows share the container surface; hover adds subtle emphasis and selection uses a distinct fill. Add individual row fills only for a separate meaning.

Keep section headings and primary actions outside scrolling lists. Containers fit short lists and cap long lists at their maximum height. Edge fades belong to overflowing content, not headings or actions. Use shared `ScrollArea` fades driven by actual scroll position: no fade where no content remains. Do not add permanent gradients to fitting lists or fake scroll-state attributes in examples.

Session selection uses the actual `SessionPicker` dropdown. New session appears first, followed by prior sessions in their existing order. The closed control shows only the selected title; popup items carry agent and time metadata. Its existing Select popup owns keyboard interaction, a 384px maximum height and hidden scrollbars. Do not nest a permanent radiolist or another `ScrollArea` inside it. **Pages / FigLink production session picker** includes new/existing choices, a long history, dark themes and a narrow long-title example. Open the dropdown normally to inspect overflow; these examples are source work, not visual validation. Chat history continues to use its own shared scroll-area behavior.

Text-field focus uses a filled tint and visible caret. Invalid fields retain semantic danger fill and error text, including while focused. The composer is an explicit exception: retain its original fill and show a single 1px focus border on the outer frame, with no stacked inner ring. Its transparent resting border reserves the same geometry. Non-text controls may show one 2px outline only for keyboard focus, with 2px offset; hover or pointer selection does not add it.

## Spacing and information hierarchy

Use matching radii for comparable surfaces at the same level. With evenly inset rounded surfaces, outer radius equals inner radius plus inset. In the model picker, the tabs track, search field and selected row share a 6px radius. The popup adds its 12px inset, and the active tab removes its 2px inset from the track radius.

Use proximity: labels, controls and hints sit closer than separate fields; related fields sit closer than separate sections. Add space at task changes instead of another bordered card around every group.

| Space | Relationship | Use |
| --- | --- | --- |
| 4px · `--ds-space-1` | Detail within a component | Label to control; control to hint |
| 8px · `--ds-gap-related` | Closely related items | Icon and label; rows in one option list |
| 16px · `--ds-gap-group` | Separate items in a group | Two fields; a description and its controls |
| 24px · `--ds-gap-section` | Different sections | Connection settings to agent settings |
| 32px · `--ds-space-8` | Major task transition | Setup controls to activity history |

Use `--ds-inset` (16px) for normal content, aligning section titles, field labels and control edges. Nested content inherits its parent's inset; wrappers do not add another 16px. Toolbar and compact controls may use smaller padding under their shared component rules.

Vertical layout spacing uses one `--ds-vertical-space-scale` of 1.25. The base 4/8/12/16/24/32px rhythm becomes 5/10/15/20/30/40px vertically, through `--ds-vspace-*`, `--ds-vgap-*` and `--ds-inset-block`. Keep horizontal spacing, typography, icon dimensions and control geometry on their original scale. Scale content gaps and section block padding together to preserve hierarchy.

Balance enclosing section and popup padding on all four sides; do not stretch it by the vertical rhythm factor. This newer refinement keeps `--ds-inset-block` equal to `--ds-inset`; internal vertical gaps retain the 1.25 scale. Use the compact 12px inset for dense pickers; normal popovers use 16px. Do not reserve a leading marker column in unselected options. Routine state fills use nearby neutral gray steps; avoid near-white action fills in the dark palette. Text can retain the contrast it needs for readability.

Use `--ds-space-5` (20px) for intentional intermediate needs; the semantic gaps above remain the default. Choose consistent gaps for the relationships they communicate, not arbitrary alternation to balance individual rows.

Hierarchy comes from order, space, weight and tone together: a 12px semibold section heading introduces the group; 11px medium labels name controls; secondary text explains them. Put the primary action beside or immediately after the fields it submits. A subtle section divider may reinforce a meaningful information boundary, with enough space on each side. Controls and session rows use fills and emphasis rather than perimeter strokes. Keep compact text on one line where it must scan quickly, allowing the container to grow before truncating constrained labels. Supporting explanations may wrap naturally.

The **Foundations / Spacing** story renders this cadence as a settings screen with real inputs, options, an action and an activity region. Check it at narrow widths as well as in the full-page recipes.

**Pages / FigLink production connection** uses the actual connection panel and placement/agent segmented controls. Its local fixtures cover disconnected, connecting, authentication error and connected states, with explicit dark and 280px examples. Use these stories to check selected-label contrast and field/action balance; no agent host is started or contacted.

Align the model picker's tabs, search field, selected row and divider to one outer inset, with consistent inner padding for row text and search icons. Give Markdown tables a thin outer border in the header-fill color. Switch thumbs have even clearance above, below and at the nearest track end; FigLink uses a 2px inset in both on and off states. Preserve track dimensions when refining the thumb.

## Essential content

Put optional explanations and file context in discoverable hover/focus help or an adjacent info control. Interactive recovery belongs in a popover, not a tooltip. Navigation actions use a clear action row with an icon and trailing chevron, rather than looking like an editable field. Option selection markers belong at the far right so labels share the left inset without an empty gutter.

Keep labels, titles and messages needed for the current choice or safe action. Let control text and placement explain obvious relationships. Use one label per concept: the location segments need no repeated heading, the agent dropdown needs one Agent label, the folder field needs one Folder label, and the session dropdown needs one Session label.

Remove generic next-step instructions, repeated selected-item summaries, repeated folder paths and descriptions that merely restate a label. The New session option needs its title, without a second line saying it starts a fresh session. Start/Resume actions do not repeat the choice already visible above them. The empty chat has no instructional description, and the chat header does not repeat a folder/Ready row.

Keep necessary errors, recovery actions and consequence warnings at the action. Put routine connection details in Status or a secondary disclosure, outside setup decisions. Keep shortcut settings independent, Recent folders collapsed and labelled Recent folders, and optional metadata on demand. Workshop explanations belong in Storybook documentation, outside the product specimen.

Status groups Figma link and Built-in chat as compact rows inside one filled container, separated by a subtle divider. Each first row pairs its name with a dot and status text. A second row holds only useful detail, such as the file name or local host, with Disconnect at the host's trailing edge when connected. Use natural content height; do not stretch connection summaries to fill the window. Ellipsize long file names on one line and expose full names on demand. Dots supplement status text; color alone cannot name a state.

**Pages / FigLink production status connections** combines the native Figma-link structure with the real host status component. It includes connected, disconnected and long-file-name content, plus dark and narrow examples. Local pairing and disconnect actions do not contact a host. The fixture is ready for later review; it is not visual validation.

## Queued messages

Align queued messages in one quiet filled container: text left, consistent steer/delete/edit actions right. Use spacing and subtle row separation where useful, without per-item cards or repeated Queued badges. Long text truncates in the summary, while the edit control exposes the full draft. An attachments-only message still has a clear accessible attachment description.

Edits stay local until Save succeeds; rejected edits retain their drafts. Steer and delete affect the chosen message without reordering other rows. Icon actions need concise accessible names, and overflow actions use the shared menu behavior. These are source design requirements; interaction and rendering remain subject to the current verification limits.

**Pages / FigLink production queued messages** uses the actual queue component with local async edit, steer and delete callbacks. It covers stacked messages, attachments-only content, long text, rejected edits, disabled actions and an empty queue, with dark and narrow examples. No agent turn or host connection is started. The fixture's edit callback also rejects missing items or a mismatched expected text, preserving the component's acknowledged-edit contract.

## Markdown messages

Own sent messages and agent replies share Markdown presentation. Preserve original source for sending, storage and editing; formatting affects display only. Render headings, emphasis, nested lists, task lists, links, quotes, GFM tables and code without turning raw HTML into executable markup. Use semantic structure with the existing type scale rather than adding oversized headings to a compact plugin.

User bubbles retain their right alignment and filled surface. Agent replies remain readable prose on the conversation surface. Keep long values within message width, with bounded table/code overflow where needed. Attach copy actions to code blocks and preserve original code text.

**Pages / FigLink production Markdown** uses the actual `MessageItem` user/assistant presentations and their shared renderer. It includes full user-bubble and agent-prose examples, nested/task lists, tables, code, long content, and dark/narrow cases. Fixture source strings go unchanged into presentation; no message is sent. This is source coverage, not confirmation of the rendering, link, clipboard or overflow behavior.

## UI state audit and catalog

This audit records a source-only checkpoint, not the current release's complete validation. **No tests, typechecks, lint commands, builds, browser checks or runtime checks were run for this audit**, as instructed. Adding a story, changing a focus class or reading a component source does not verify the resulting pixels or interaction. Earlier build results do not validate these later edits. Use [chat verification](../figlink-by-danielfransix/figlink-codebase/docs/chat-verification.md) for later checks.

**Pages / FigLink UI state catalog** imports real production primitives into local fixtures. **Atoms / Native state catalog** uses the shared native implementations. The existing conversation stories cover the actual composer, message list and header; connection stories cover the actual connection presentation and setup choices. They do not mount the app or connect an agent host. The connection fixture follows the current location-first presentation: external placement needs no pairing; built-in placement shows pairing, then agent choice after connection.

| UI piece | Relevant states to inspect | Source catalog |
| --- | --- | --- |
| Input and native-input path | Default, placeholder, hover, keyboard focus, invalid + focus, disabled | Fields; native catalog |
| Textarea | Default, multiline, keyboard focus, invalid + focus, disabled | Fields |
| Select, trigger and items | Placeholder/value, closed/open, focused/highlighted item, selected, invalid trigger, disabled trigger/item | Fields; open the select normally |
| Button | Primary/secondary/ghost/link/danger, hover, pressed, keyboard focus, disabled, loading | Actions; native catalog |
| Icon-only button | Default, hover, keyboard focus, accessible name | Actions |
| Toggle | Unpressed/pressed, hover, keyboard focus, disabled | Actions |
| Segmented control and indicator | Selected/unselected, keyboard focus, activation, light/dark label contrast | Selection; connection |
| Tabs and indicator/panel | Active/inactive, keyboard focus, disabled, panel change | Selection; native catalog |
| Checkbox | Checked/unchecked/mixed, keyboard focus, disabled, invalid + focus | Selection |
| Radio group | Checked/unchecked, arrow-key navigation, keyboard focus, disabled, invalid + focus | Selection |
| Switch | On/off, keyboard focus, disabled | Selection |
| Toolbar buttons | Normal, keyboard focus, arrow navigation, disabled | Actions |
| Popover | Closed/open, trigger focus, field focus inside popup, Escape and focus return | Overlays; open normally |
| Dialog and close button | Closed/open, focus containment, close focus, Escape and focus return | Overlays; open normally |
| Menu and items | Closed/open, pointer/keyboard highlight, disabled/destructive item, Escape | Overlays; open normally |
| Tooltip | Hidden/visible on pointer or keyboard, dismissal | Overlays; hover or focus normally |
| Collapsible | Closed/open, trigger focus, panel visibility | Overlays |
| Badge | Semantic variants; interactive hover/focus/disabled only when rendered as button/link | Display; Actions |
| Avatar | Fallback; image loading/error when an image is used | Display shows fallback only |
| Card | Borderless surface, inset, long content | Display |
| Empty state | Title, explanation and surrounding hierarchy | Display; empty conversation |
| Separator | Contrast and spacing; no invented interactive states | Display |
| Skeleton and spinner | Loading visibility, reduced motion and accessible loading name | Display |
| Scroll area and scrollbar | Fitting/overflowing content, top/middle/bottom edge fades, thumb, pointer/keyboard scrolling | Display; production chat stories |
| Label and hint/error text | Control association, hierarchy, error description | Fields; native catalog |
| Kit icons and Phosphor fallbacks | CurrentColor, dimensions, decorative hiding, icon-button naming | Foundations / Icons; Actions |
| Composer, editable surface and actions | Empty/typed, pointer and keyboard focus, disabled/send/busy/stop, error, attachment and popup contexts | Production chat stories; actual product paths still need inspection |
| Message list and header | Empty/populated/streaming/error, long title/content, expanded tool results | Production chat stories |
| Connection panel | Disconnected/connecting/authentication error/connected, token field, connect/disconnect | Production connection stories |
| Session dropdown and popup items | New/existing choice, closed/open, rich item metadata, selected/highlighted/disabled, keyboard focus, long history and title | Production session-picker stories |

States that do not apply to a component are intentionally absent: a static separator has no loading or selected state. The catalog does not simulate verified focus or hover. Use actual pointer and keyboard interaction after runtime review is authorized.

At this audit checkpoint, the source contract was borderless: text fields and the composer used a focus fill and caret, without outlines, perimeter borders or rings on any nested editable layer. Invalid fields preserved danger feedback in their fill and error text. Non-text controls could use one 2px keyboard-only focus outline with 2px offset. This superseded the earlier border-plus-shadow field-focus proposal. Computed styles, contrast, popup behavior and rendering were unverified by that audit. The current composer focus exception is documented under [Borderless default](#borderless-default).

## FigUI3 and icons

The pinned MIT `@rogieking/figui3` core is installed and evaluated in an isolated Storybook story with its CSS and registration JS bundled locally. This upstream reference may show its original borders; those are not the current system's borderless defaults. Its `fig-*` elements require that registration; Figma does not automatically provide them. The existing native HTML controls remain supported. Avoid importing the entire kit solely for one button or icon. Promote kit components after checking keyboard behavior, theming and rendering inside a normally installed plugin. Extended editor components have a separate license and are not included.

Use kit icons when an asset matches the purpose. `src/icons.js` exports `KIT_ICONS`, bundled SVG data URLs extracted from the pinned FigUI3 kit. Use them as currentColor CSS masks with `.ds-kit-icon`; upstream raw fills are intended for masking. These are **FigUI3 kit assets**, not a claim that Figma authored them. For a purpose absent from the kit, use locally bundled Phosphor regular SVGs. Keep both copyright notices when distributing assets. Run `node scripts/sync-icons.mjs` after an intentional upstream upgrade. Add an accessible name to icon-only buttons and hide decorative icons from assistive technology.

## Contribution and release

React sections use `DisclosureSummary` from `ui/disclosure` inside native `details` to enforce the adjacent kit chevron and remove the native triangle.

Expandable section rows place the label followed immediately by a kit chevron. Use the shared `DisclosureSummary` in React details; it accepts normal summary props and adds the adjacent decorative kit icon. Native HTML uses `.ds-disclosure-trigger` and `.ds-disclosure-icon`. The chevron points down when closed and up when open; hide the browser's default triangle. Keep the entire row clickable with native keyboard and expanded-state behavior; the icon must not repeat the label to assistive technology.

1. Reuse an existing part. Fix it in the shared source if the need is shared.
2. Keep a FigLink-only composition local until another product needs it.
3. Add stories for relevant disabled, loading, error, empty and long-content states.
4. Check the component and its real page in both themes, at narrow widths and with keyboard input. Inspect labels, focus, contrast and recovery actions.
5. Build Storybook and the consuming plugin; run the plugin's functional checks.
6. Describe changes and migration notes before other plugins adopt them. Breaking token or class changes require a version change and migration guidance.

The local package is private, unpublished and versioned `0.1.0`. Shared changes require repository review; design experiments are not automatically released capabilities. `components.css` and the older guide remain a compatibility reference for unmigrated plugins. New shared work belongs in the sources above.

## Sources

- [Figma CSS variables and theming](https://developers.figma.com/docs/plugins/css-variables/)
- [FigUI3 source and MIT license](https://github.com/rogie/figui3)
- [Atomic Design](https://atomicdesign.bradfrost.com/chapter-2/)
- [Storybook HTML/Vite](https://storybook.js.org/docs/get-started/frameworks/html-vite)
- [Phosphor icons](https://github.com/phosphor-icons/core)


Place info icons immediately beside their visible label or explanatory text. The field or action keeps its own space.
