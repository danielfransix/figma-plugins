# Figlink capability findings

This guide records what worked through Figlink, where attempts failed, and how to repeat the useful parts. Each finding describes the setup tested. Figlink and the Figma Plugin API change, so check the current API and use a small, reversible test when trying a new approach.

## Maintain this guide

- At the start and close of a Figlink session, review the relevant chats and tool results available to you. Look for reusable methods, errors and changes to earlier findings.
- Search this guide and the existing Figlink docs first. Add new evidence to the matching entry. Leave it alone if it already covers the finding. Use an existing document when it already owns the topic, and link to it here when helpful.
- Record the date, editor, command or API, node type, and version when known. Include the steps that worked or the error observed, and how the result was checked. Use a shareable source or describe the test in a sentence. Omit private file names, IDs, library keys, credentials and raw transcripts.

## Figma Design

These findings come from Figlink `figma_execute` runs on 10 December 2026. The exact Figma desktop build was unavailable.

### Replaceable screenshots in component slots

To convert a frame inside a main component into a slot, add a `SLOT` component property with an empty string as the default. Bind the frame through `componentPropertyReferences.slotContentId` using the returned property key. The `slot` and `content` reference keys were rejected in the probe. For a new slot, Figma also documents `component.createSlot()`. [Figma component property guide](https://developers.figma.com/docs/plugins/working-with-component-properties/#add-slot-properties)

For a screenshot that scales with the card, set the slot to vertical auto layout, fill the parent width and hug the height. Give the default placeholder its own height. In an instance, replace that placeholder with a separate screenshot layer. Set the layer's width to Fill container, size it to the image's original proportions, and call `lockAspectRatio()` after sizing it. Figma documents how the lock affects later layout resizing. [Figma aspect ratio API](https://developers.figma.com/docs/plugins/api/properties/nodes-targetaspectratio/)

In a fresh test instance, an 800 × 500 screenshot filled a 380 px slot and rendered at 380 × 237.5 px. A 254 px minimum on the slot kept extra space below the image. Moving that height to the placeholder let the slot hug the screenshot.

### Optional content in an instance

Add a `BOOLEAN` property with `false` as the default. In the main component, bind the enclosing layer's `componentPropertyReferences.visible` to the returned property key. This puts the visibility control in the instance properties. In the test, the main component and nine instances reported `false`, and the exported views showed the content collapsed. [Figma component property guide](https://developers.figma.com/docs/plugins/working-with-component-properties/)

### Auto layout setup order

- Set both sizing axes explicitly when creating a frame that should hug its children. The script left the counter axis fixed when it relied on `layoutMode` alone. Apply the intended axis sizing after `resize()`, which can leave an axis fixed.
- Append a child to its auto-layout parent before setting its `layoutSizingHorizontal` to `FILL` or its `layoutPositioning` to `ABSOLUTE`. Setting those properties before the child had an auto-layout parent failed in the build.

### Translucent paint and focus rings

- A variable-bound solid paint rendered opaque when the script set `opacity` on that paint. A plain solid paint with explicit opacity produced the intended translucency in that build.
- An inner shadow applied to a button frame obscured parts of the focus ring inside it. Moving the fill, stroke and shadow to a sibling surface rectangle preserved the ring. Capture a parent with enough padding to see any ring drawn outside the button's bounds.

### Import components by library key

The Figlink lookup returned no remote matches by name. A library search that returned published keys let the script import the component set through `figma.importComponentSetByKeyAsync(key)`. Use `figma.importComponentByKeyAsync(key)` for a single component. Check access to the library when an import fails.

## FigJam

These findings come from Figlink `figma_execute` runs on 10 December 2026. The exact Figma desktop build was unavailable.

- **Shape labels** are centered by FigJam. Setting `textAlignVertical` on a shape or its label failed with `object is not extensible`.
- **Native Spec cards** appeared as `SPEC_BLOCK`. Reading `node.resize` threw, including a `typeof node.resize` check. Inspect the node's type before probing its methods.
