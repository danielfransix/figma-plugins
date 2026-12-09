# Atomic Design audit

Generated from `atomic-map.json` (edit that file, then run `node scripts/gen-atomic.mjs`). Method: Brad Frost's Atomic Design. Levels describe composition, not build order. Product-specific components (chat, setup, prompts) are *recipes / smart components* in the ecosystem model and stay in FigLink; the shared core is `src/react/ui`.

## Atoms (21)

- Button
- Badge
- Input
- Textarea
- Label
- Checkbox
- RadioGroup
- Switch
- Separator
- Skeleton
- Spinner
- Avatar
- ScrollArea
- ChatDatePill
- ChatDeliveryIndicator
- ChatTypingIndicator
- ChatReactionChip
- ChatUnreadDivider
- ChatJumpToLatestButton
- QuoteChip
- CommentChip

## Molecules (25)

- Select
- SegmentedControl
- Tabs
- Toolbar
- Collapsible
- Empty
- Card
- Tooltip
- Popover
- Menu
- Dialog
- Composer
- ChatBubble
- ChatMessageBubble
- ChatReactionPicker
- ChatReplyPreview
- ChatStatusBar
- ChatEmptyState
- ToolActivityGroup
- Markdown
- QueuedMessages
- AgentPicker
- ShortcutControl
- SessionPicker
- ModelMenu

## Organisms (9)

- ChatMessage
- MessageItem
- MessageList
- Header
- ChatComposer
- ConnectionPanel
- ConnectionCard
- SetupPanel
- PromptStack

## Templates (1)

- ChatView

## Should be components but are not yet

| Candidate | Level | Why |
| --- | --- | --- |
| Notice | molecule | Status/alert line hand-written 20+ times as <p role=status|alert> in ChatView, ChatComposer, ModelMenu, QueuedMessages, SetupPanel, ConnectionPanel, CommentPicker. |
| Banner | molecule | Private to chat-view/Messages.tsx; the same notice/error block is needed in setup and prompts. |
| IconButton (remove / dismiss) | atom | RemoveButton in ChatComposer, an inline button in CommentPicker and QuoteChip, and the reply-preview close button are the same control. |
| StatusDot / ConnectionState | atom | ds-connection-dot/state in figlink.css, used from ConnectionPanel with no React component. |
| FormField (label + control + hint/error) | molecule | Field and Pick are private to setup/SetupPanel.tsx; the HTML system has ds-field. |
| MenuRow / NavRow / SubHeader | molecule | Hand-built in ModelMenu.tsx instead of using ui/menu items. |
| Expandable text | atom | Private to PromptStack.tsx; the same show-more pattern appears in Markdown code blocks and long queued messages. |
| OptionRow | molecule | Private to PromptStack.tsx; a labelled radio/checkbox row duplicated against Checkbox/Radio + Label. |
| SectionHeader + Divider (ds-section) | molecule | ds-section is a CSS class applied by hand in 13 places; every plugin repeats the same section title/divider. |
| Stepper / NumberField | molecule | Hand-built in 6+ plugin ui.html files (arrow-manager, mosaic, color-generator...). No shared component. |
| ColorField (swatch + hex) | molecule | Hand-built in color-generator and arrow-manager. |
| Slider | atom | Raw <input type=range> in several plugins. |
| Chip / ChipGroup | atom | Plugin filter chips are .chip HTML only. |
| ProgressBar and Steps | molecule | Relinker and linter draw their own. |
| LogPanel | organism | components.css .log-section/.log-entry is copy-pasted across plugins. |
| PluginShell (header, content, footer) | template | Only an HTML factory (pluginShell) in components.js; every plugin rewrites it. |
