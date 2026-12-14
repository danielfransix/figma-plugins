# Figlink UI principles

Use these principles before changing Figlink UI, states or flows. They explain the product decisions behind the [shared component and token rules](README.md). Concrete component requirements are explicit; broader reasoning is a synthesis to guide new work, not approval of every future application. They apply to this repository; other products may choose different fonts, icons and interactions.

The goal is calm, legible UI whose structure makes the current task clear. Reduce visual work while preserving control, useful context and recovery.

## Attention and hierarchy

Identify the screen's immediate task and next action. Let control wording, position and current values explain what users can infer. Remove repeated headings, instructions, summaries and routine metadata; retain words needed for choices, consequences, errors, recovery and accessible names. Visible content should help the current decision. Do not replace prose clutter with crowded unexplained icons or expose technical system structure as screen hierarchy.

Put optional setup help, prompt guidance and file context behind a discoverable info control beside the relevant label, heading or short note. Keep the field/action row separate. Show help on hover and keyboard focus; keep validation errors and recovery actions visible. Interactive recovery belongs in a popover rather than a tooltip.

Keep model, permission and other changeable session choices near the composer during a chat, rather than requiring them before starting. Expose secondary choices on request, with the current value visible when closed. Agent and session selection are choices within a task, so use dropdowns; reserve persistent navigation for actual destinations. Do not use dropdowns where people need to compare visible alternatives.

## Space and surfaces

Use spacing to distinguish icon–label, label–field, related-field and separate-section relationships. Align related edges and shared columns; give expanded content room below its trigger. Use the shared spacing tokens rather than one-off margins. Available space should serve content without stretching compact groups or enlarging every element.

Use transparent sections, subtle dividers and normal Figma control colors. This replaces the filled-section-card experiment, which forced dropdowns into unnatural dark fills and color compensation. Filled surfaces still clarify actual collections, popups, the composer and logs. Removing cards does not justify transparent fields or indistinguishable options. Define popups through their own surface and elevation.

The [borderless defaults and exceptions](README.md#borderless-default) govern controls. Selected-context chips use transparent fills and muted visible outlines; they are a scoped exception, not permission to add borders to every control.

## State must describe current behavior

Keep open, hovered, selected, pressed, disabled and keyboard-focused states distinct. Persistent emphasis needs persistent meaning. A closed dropdown returns to its regular trigger appearance; pointer focus must not retain an open-state tint. Keep selected tabs visible and keyboard focus clear without stacked decorations.

Transparent controls stay transparent on hover and press; use text/icon color for pointer feedback and keep text decoration stable. Destructive text actions are red at rest with color-only hover changes. Filled destructive states, including destructive-outline, pair a soft danger tint with red text. Invalid field values use the danger text role in both themes. Different errors and destructive actions need not have identical visual weight.

Use one disclosure pattern across Settings, Recent folders, Details, Thinking and tool activity: a real chevron immediately beside the label, down when closed and up when open. This supersedes a far-right cue. Do not fall back to a tiny sideways native triangle. Indent revealed content by one spacing step and carry a subtle theme-aware leading line through the group, including nested tool-call details, to show its parent-child relationship.

## Layout follows available space

Resizing works across tabs, and content uses the resulting height. Avoid short fixed-height viewports inside a taller plugin, permanent clipping, or scrollbars used to hide layout errors. Scrollable collections use hidden scrollbars and soft fades only at edges with more content; preserve scrolling, keyboard access and recognisable continuation. A past request to enlarge a persistent session list does not govern the replacement session dropdown or other lists.

Keep compact text on one line: grow its container first, then truncate when constrained. Supporting explanations may wrap. Use consistent padding and comparable radii. Center labels and glyphs within compact controls; icon-size buttons contain glyphs alone. In component showcase rows, left-align names and vertically center them beside examples.

## Context, status and familiar controls

Keep supplied layers, images and quotes visible as inspectable, removable chips in the field. Support media paste and quoting selected prior chat text without losing their source. An attachment shortcut must avoid Figma conflicts. Pairing should support token reuse and invalid-token recovery rather than repeated setup. Make consequential readiness, such as Figma REST token presence, discoverable without assuming a particular screen placement.

In an Attach selection popup, place the info icon beside its title. Combine its instruction and current shortcut in one sentence, such as “Select a layer, then press Alt+A to attach it.” Use the configured shortcut rather than hard-coding the example.

Connection management belongs in Status; conversation controls belong with the conversation. Keep host-start instructions outside the normal Chat path. Show Connected at rest and reveal Disconnect in that same slot on hover or keyboard focus, without moving the control or row alignment. Keep the connected view compact; put the host version in Details for troubleshooting.

Use meaningful familiar icons. An empty-state icon tile must contain its intended icon; keep the empty chat's concise title without a secondary instructional explanation. Prefer text for unfamiliar actions and primary decisions. Familiar secondary icon actions, including shortcut Change and Reset, retain their action label as an accessible name and hover/keyboard-focus tooltip. Use the styled shared tooltip rather than relying on a native `title` alone. Related icon actions use equal square containers and matching optical glyph sizes, without one-off icon margins. Composer submit uses an arrow with the accessible name Send message. Do not replace a suitable official kit icon with another family; use the [documented icon stack](README.md#figui3-and-icons).

Comments and quotes use flat readable threads. Align avatars, authors and text consistently; align quote text with its own speaker. Cover replies, layer attachment and resolution without nested card surfaces.

## Reuse and verification

Fix recurring problems in the reusable component and guidance, then its consumers and Storybook examples. Keep the shared core independent of product services and agent state. Use Atomic Design levels to explain composition, while allowing deliberate task-specific choices.

Check whether a theme correction also applies to the other theme. Verify both when applicable; scope genuinely theme-specific changes. Show matching components, variants and states in Light and Dark, including open menus, popovers and tooltips. Overlays inherit their trigger's theme even in portals. When maintaining canvas showcases, use adjacent matching theme containers for each composition level and the production component APIs; reflect shared fixes in the canvas, code and Storybook.

Review applicable empty, loading, error, disabled, selected, open, focused, overflowing, narrow and resized states. Follow the current task's validation authorization. Source changes, stories and builds do not prove rendered or installed-plugin behavior; report what was actually checked and any unavailable check. Folder changes must show sessions for that folder, native sessions must remain visible in their IDE tools, and the plugin must resize: these are functional requirements, not aesthetic choices.

Detailed spacing, focus geometry, dividers, model-picker alignment, Markdown table borders and switch clearance remain in [README.md](README.md), the implementation reference.
