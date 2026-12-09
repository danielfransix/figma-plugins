# Figma plugin design system

A shared Figma UI3 visual language, built first through FigLink. Other plugins can adopt these sources later. This task changes only FigLink.

## Run the workshop

Use Node 22 or newer. Install the consuming chat preview dependencies once with `npm ci --prefix ../figlink-by-danielfransix/figlink-codebase/chat-ui`. Then, from this folder:

```sh
npm ci
npm run storybook
npm run build-storybook
```

Storybook runs at `http://localhost:6006`. Its theme menu selects light, dark or FigJam light preview fallbacks. Routine interaction stays monochrome in every theme, including FigJam. Viewport presets cover 280px, 360px and 640px. Controls and keyboard inspection are available alongside the accessibility addon. A successful build does not establish accessibility or installed-plugin correctness; review both.

## Composition and ownership

| Level | Purpose | Examples |
| --- | --- | --- |
| Foundations | Decisions beneath components | Theme tokens, type, spacing, icons |
| Atoms | Basic functional elements | Button, input, badge |
| Molecules | Small purposeful combinations | Label + input + hint/error |
| Organisms | Distinct interface regions | Connection panel, toolbar, composer |
| Templates | Layout structure and content constraints | Plugin shell with flexible content |
| Pages | Realistic content and states | FigLink setup, failure, empty conversation |

These levels describe composition. They are not a mandatory linear build order. A real page should expose what the smaller parts need. Keep product services and agent state in FigLink. Shared core handles presentation and basic interactions. Product recipes and representative page data live in the workshop or consuming plugin, outside the reusable core.

## Use in a plugin

Enable `themeColors: true` in `figma.showUI`. Bundle `tokens.css`, then `figlink.css`, into the plugin HTML. A plugin iframe cannot import sibling repository CSS at runtime. FigLink's build embeds these exact files in its HTML; its status controls use the shared `.ds-button` implementation and its chat theme maps to the same tokens.

```html
<section class="ds-surface ds-panel ds-stack">
  <h2 class="ds-title">Connection</h2>
  <button type="button" class="ds-button ds-button--primary">Connect</button>
  <button type="button" class="ds-button ds-button--ghost">Cancel</button>
</section>
```

`src/components.js` provides optional framework-independent DOM factories. Framework consumers may reuse the same classes and semantic tokens without an adapter or Web Component dependency. Components use Plus Jakarta Sans from Google Fonts (400, 500, 600 and 700), 11px body text, 12px titles, compact controls, borderless controls and monochrome actions. The shared token stylesheet loads the font with `display=swap`; system fonts remain available while it loads or when offline.

All semantic `--ds-*` colors resolve live `--figma-color-*` variables first. Standalone fallbacks let Storybook work outside Figma. Never redefine host tokens just to simulate a palette. Figma changes injected values when the user changes theme. Routine selections, active fields, focus, links and primary actions deliberately use the neutral host palette rather than brand-blue or brand-purple variables. Preserve semantic success, warning and danger colors.

## Borderless default

Tabs, fields, buttons, selection controls and session rows have no perimeter strokes by default. Use semantic surface fills, spacing, text weight and color to communicate hierarchy and interaction. The selected tab or session receives a distinct surface and appropriate emphasis. On filled controls, hover changes the surface subtly. Transparent controls keep the same surface through hover and press. Use a text or icon color change for feedback. Keep text decoration stable on hover. Disabled controls reduce emphasis while preserving a readable label. Primary actions use a neutral high-contrast fill.

Separate related sections with subtle divider lines and consistent spacing. Use `ds-section` for a transparent group with a shared inset. Dividers go between items or groups. The final or only item has no bottom divider. This supersedes the filled-task-card experiment: the additional surfaces forced fields into unnatural dark fills. Fields, buttons and dropdowns retain normal Figma control colors. Compatibility API names such as `outline` and `destructive-outline` may remain in existing component code; they do not authorize perimeter borders on every control.

Canvas and sections use `--ds-bg`; controls use the host's secondary fill through `--ds-control-bg`, with the host hover color through `--ds-control-hover`. Portals use `--ds-overlay-bg` and elevation to establish their boundary. Do not invert field colors inside sections or darken the palette to compensate for extra card layers. Keep filled containers where the content itself needs one, such as the composer or log content. Pair foreground tokens with the meaning of the surface; status text/icons use text roles, not background roles. Keep disabled content readable instead of dimming the entire component. Review actual contrast in the host themes when Daniel authorises validation; token names alone do not establish a measured contrast ratio.

Use a filled container when it makes a collection or task easier to recognize. A session dropdown's popup, scrollable history, composer or related control group can sit on a quiet semantic surface with a shared inset and radius. Keep the container when it provides that grouping; remove its perimeter stroke. Within a list, ordinary rows share the container's surface, hover adds subtle emphasis, and the selected row uses a distinct fill. Avoid adding another filled box around every row unless it communicates a separate meaning.

Keep the section heading and primary action outside a list's scrollable content. The container should fit a short list naturally and stop growing at its maximum height for a long list. A scroll edge fade belongs to the overflowing content, not to the heading or action. Use the shared `ScrollArea` fade behavior so the top and bottom respond to the real scroll position: no fade where no more content exists. Do not add a permanent gradient over a fitting list or fake scroll-state attributes in examples.

Session selection uses the actual `SessionPicker` dropdown. New session appears first, followed by prior sessions in their existing order. The closed control shows only the selected title; popup items carry agent and time metadata. Its existing Select popup owns keyboard interaction, a 384px maximum height and hidden scrollbars. Do not nest a permanent radiolist or another `ScrollArea` inside it. **Pages / FigLink production session picker** includes new/existing choices, a long history, dark themes and a narrow long-title example. Open the dropdown normally to inspect overflow; these examples are source work, not visual validation. Chat history continues to use its own shared scroll-area behavior.

Text-field focus uses a filled tint and a visible caret. Invalid fields retain danger feedback through the semantic fill and error text, including while focused. The composer is an explicit exception: retain its original fill and show a single 1px focus border on the outer frame, with no stacked inner ring. Its transparent resting border reserves the same geometry. Non-text controls may show one 2px outline only for keyboard focus, with 2px offset; hover or pointer selection does not add it.

## Spacing and information hierarchy

Use the same radius for comparable surfaces at the same level. When rounded surfaces nest with an even inset, set the outer radius to the inner radius plus that inset. In the model picker, the tabs track, search field and selected row share a 6px radius. The popup adds its 12px inset, and the active tab removes its 2px inset from the track radius.

Use proximity to explain relationships. A label, its control and its hint belong closer together than two separate fields. Related fields belong closer together than different sections. Add space when the task changes, rather than putting every group inside another bordered card.

| Space | Relationship | Use |
| --- | --- | --- |
| 4px · `--ds-space-1` | Detail within a component | Label to control; control to hint |
| 8px · `--ds-gap-related` | Closely related items | Icon and label; rows in one option list |
| 16px · `--ds-gap-group` | Separate items in a group | Two fields; a description and its controls |
| 24px · `--ds-gap-section` | Different sections | Connection settings to agent settings |
| 32px · `--ds-space-8` | Major task transition | Setup controls to activity history |

Use `--ds-inset` (16px) for the normal content inset. Align section titles, field labels and control edges to that same inset. Nested content uses its existing parent's inset; do not add another 16px merely because a wrapper exists. Toolbar and compact control padding can be smaller when they follow the shared component's own rules.

Vertical layout spacing uses one `--ds-vertical-space-scale` of 1.25. The base 4/8/12/16/24/32px rhythm becomes 5/10/15/20/30/40px vertically, through `--ds-vspace-*`, `--ds-vgap-*` and `--ds-inset-block`. Keep horizontal spacing, typography, icon dimensions and control geometry on their original scale. Scale gaps between content and the block padding of sections together so their relative hierarchy remains unchanged.

Enclosing section and popup padding is balanced on all four sides, rather than stretched by the vertical rhythm factor. This newer refinement keeps `--ds-inset-block` equal to `--ds-inset`; internal vertical gaps retain the 1.25 scale. Use the compact 12px inset for dense pickers; normal popovers use 16px. Do not reserve a leading marker column in unselected options. Routine state fills use nearby neutral gray steps; avoid near-white action fills in the dark palette. Text can retain the contrast it needs for readability.

`--ds-space-5` (20px) is available for an intentional intermediate need, but the semantic gaps above are the default cadence. Choose a gap for the relationship it communicates, then use it consistently across the screen. Do not alternate arbitrary gaps to make individual rows look balanced.

Hierarchy comes from order, space, weight and tone together: a 12px semibold section heading introduces the group; 11px medium labels name controls; secondary text explains them. Put the primary action beside or immediately after the fields it submits. A subtle section divider may reinforce a meaningful information boundary, with enough space on each side. Controls and session rows use fills and emphasis rather than perimeter strokes. Keep compact text on one line where it must scan quickly, allowing the container to grow before truncating constrained labels. Supporting explanations may wrap naturally.

The **Foundations / Spacing** story renders this cadence as a settings screen with real inputs, options, an action and an activity region. Check it at narrow widths as well as in the full-page recipes.

**Pages / FigLink production connection** uses the actual connection panel and placement/agent segmented controls. Its local fixtures cover disconnected, connecting, authentication error and connected states, with explicit dark and 280px examples. Use these stories to check selected-label contrast and field/action balance; no agent host is started or contacted.

## Essential content

Move optional explanations and contextual file information behind discoverable hover/focus help or an info control beside the thing they explain. Keep interactive recovery in a popover rather than inside a tooltip. Navigation actions use a clear action row with an icon and trailing chevron, rather than looking like an editable field. Option selection markers belong at the far right so labels share the left inset without an empty gutter.

Keep only the labels, titles and messages needed to understand the current choice or act safely. Let the control's text and placement explain obvious relationships. Use one label for each concept: the location segments need no repeated heading, the agent dropdown needs one Agent label, the folder field needs one Folder label, and the session dropdown needs one Session label.

Remove generic next-step instructions, repeated selected-item summaries, repeated folder paths and descriptions that merely restate a label. The New session option needs its title, without a second line saying it starts a fresh session. Start/Resume actions do not repeat the choice already visible above them. The empty chat has no instructional description, and the chat header does not repeat a folder/Ready row.

Keep necessary errors, recovery actions and consequence warnings where the action occurs. Put routine connection details in Status or a secondary disclosure, away from the setup decision path. Keep shortcut settings independent. Recent folders are a collapsed convenience, labelled Recent folders. Put optional metadata on demand. Workshop explanations belong in Storybook documentation, outside the product specimen.

Status groups Figma link and Built-in chat as compact rows inside one filled container, separated by a subtle divider. Each first row pairs its name with a dot and status text. A second row holds only useful detail, such as the file name or local host, with Disconnect at the host's trailing edge when connected. Use normal content height instead of stretching either connection summary to fill the window. Keep long file names on one line with ellipsis and the full name available on demand. A dot supplements the status text; color alone does not name the state.

**Pages / FigLink production status connections** combines the native Figma-link structure with the real host status component. It includes connected, disconnected and long-file-name content, plus dark and narrow examples. Local pairing and disconnect actions do not contact a host. The fixture is ready for later review; it is not visual validation.

## Queued messages

Present queued messages as aligned rows inside one quiet filled container. Keep message text on the left and consistent steer/delete/edit actions on the right. Use spacing and subtle row separation where useful; avoid a separate card or repeated Queued badge around every item. Long text truncates in the summary, while the edit control exposes the full draft. An attachments-only message still has a clear accessible attachment description.

Editing stays local until Save succeeds. Keep the draft available when an edit is rejected. Steer and delete operate on the chosen message without changing the visual order of other queued rows. Icon actions need concise accessible names, and overflow actions use the shared menu behavior. These are source design requirements; interaction and rendering remain subject to the current verification limits.

**Pages / FigLink production queued messages** uses the actual queue component with local async edit, steer and delete callbacks. It covers stacked messages, attachments-only content, long text, rejected edits, disabled actions and an empty queue, with dark and narrow examples. No agent turn or host connection is started. The fixture's edit callback also rejects missing items or a mismatched expected text, preserving the component's acknowledged-edit contract.

## Markdown messages

Own sent messages and agent replies use the same Markdown presentation. Keep the original message source unchanged for sending, storage and editing; formatting is a display concern. Render headings, emphasis, nested lists, task lists, links, quotes, GFM tables and code without turning raw HTML into executable markup. Use semantic structure with the existing type scale rather than adding oversized headings to a compact plugin.

User bubbles retain their right alignment and filled surface. Agent replies remain readable prose on the conversation surface. Long values must not push either message beyond the available width. Tables and code can use their own bounded overflow where needed. Keep code-copy actions attached to code blocks and preserve the original code text.

**Pages / FigLink production Markdown** uses the actual `MessageItem` user/assistant presentations and their shared renderer. It includes full user-bubble and agent-prose examples, nested/task lists, tables, code, long content, and dark/narrow cases. Fixture source strings go unchanged into presentation; no message is sent. This is source coverage, not confirmation of the rendering, link, clipboard or overflow behavior.

## UI state audit and catalog

The current audit is source work only. **No tests, typechecks, lint commands, builds, browser checks or runtime checks were run for this audit**, as instructed. Adding a story, changing a focus class or reading a component source does not verify the resulting pixels or interaction. Earlier build results do not validate these later edits.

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

States that do not apply to a component are intentionally absent: a static separator has no loading or selected state. The catalog does not pretend that focus or hover occurred. Reach those states using actual pointer and keyboard interaction after runtime review is authorized.

The current source contract is borderless: text fields and the composer use a focus fill and caret, without outlines, perimeter borders or rings on any nested editable layer. Invalid fields preserve danger feedback in their fill and error text. Non-text controls may use one 2px keyboard-only focus outline with 2px offset. This supersedes the earlier border-plus-shadow field-focus proposal. Computed styles, contrast, popup behavior and rendering remain unverified until checks are authorized and performed.

## FigUI3 and icons

The pinned MIT `@rogieking/figui3` core is installed and evaluated in an isolated Storybook story with its CSS and registration JS bundled locally. This upstream reference may show its original borders; those are not the current system's borderless defaults. Its `fig-*` elements require that registration; Figma does not automatically provide them. The existing native HTML controls remain supported. Avoid importing the entire kit into a plugin solely for one button or icon. Promote kit components after checking keyboard behavior, theming and rendering inside a normally installed plugin. Extended editor components have a separate license and are not included.

Use kit icons when an asset matches the purpose. `src/icons.js` exports `KIT_ICONS`, bundled SVG data URLs extracted from the pinned FigUI3 kit. Use them as currentColor CSS masks with `.ds-kit-icon`; upstream raw fills are intended for masking. These are **FigUI3 kit assets**, not a claim that Figma authored them. For a purpose absent from the kit, use locally bundled Phosphor regular SVGs. Keep both copyright notices when distributing assets. Run `node scripts/sync-icons.mjs` after an intentional upstream upgrade. Add an accessible name to icon-only buttons and hide decorative icons from assistive technology.

## Contribution and release

React sections use `DisclosureSummary` from `ui/disclosure` inside native `details`. It supplies the adjacent kit chevron and removes the native triangle, so new sections cannot silently revert to a different disclosure style.

Expandable section rows place the label followed immediately by a kit chevron. Use the shared `DisclosureSummary` in React details; it accepts normal summary props and adds the adjacent decorative kit icon. Native HTML uses `.ds-disclosure-trigger` and `.ds-disclosure-icon`. The chevron points down when closed and up when open; hide the browser's default triangle. Keep the entire row clickable and preserve native keyboard and expanded-state behavior. The icon does not repeat the label to assistive technology.

1. Reuse an existing part. Fix it in the shared source if the need is shared.
2. Keep a FigLink-only composition local until another product needs it.
3. Add stories for relevant disabled, loading, error, empty and long-content states.
4. Check the component and its real page in both themes, at narrow widths and with keyboard input. Inspect labels, focus, contrast and recovery actions.
5. Build Storybook and the consuming plugin; run the plugin's functional checks.
6. Describe changes and migration notes before other plugins adopt them. Breaking token or class changes require a version change and migration guidance.

The local package is versioned `0.1.0` and private. It is not published. Review shared changes through repository review; design experiments do not become released capabilities automatically. `components.css` and the older guide remain a compatibility reference for unmigrated plugins. New shared work belongs in the sources above.

## Sources

- [Figma CSS variables and theming](https://developers.figma.com/docs/plugins/css-variables/)
- [FigUI3 source and MIT license](https://github.com/rogie/figui3)
- [Brad Frost methodology supplied by Daniel](https://app.notion.com/p/Brad-Frost-s-design-system-methodology-explained-970018feba6b4a0ab515f5a02384f8a6)
- [Atomic Design](https://atomicdesign.bradfrost.com/chapter-2/)
- [Storybook HTML/Vite](https://storybook.js.org/docs/get-started/frameworks/html-vite)
- [Phosphor icons](https://github.com/phosphor-icons/core)


Place info icons immediately beside their visible label or explanatory text. The field or action keeps its own space.
