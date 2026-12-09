'use strict';
const { z } = require('zod');

// edit: operations of the figma_edit tool.
// Added by hand: the Figma 1.143 API ops at the bottom of the list.
module.exports = [
  {
    id: "rename_node",
    desc: "Rename one or more nodes. Pass an items array with { nodeId, name } objects.",
    idempotent: true,
    shape: {
      items: z.array(z.object({ nodeId: z.string(), name: z.string() })).describe("Array of { nodeId, name } objects"),
    },
  },
  {
    id: "set_characters",
    desc: "Set text content on one or more text nodes. Pass an items array with { nodeId, text } objects.",
    idempotent: true,
    shape: {
      items: z.array(z.object({ nodeId: z.string(), text: z.string() })).describe("Array of { nodeId, text } objects"),
    },
  },
  {
    id: "set_property",
    desc: "Set properties on one or more nodes. Supported fields: name, visible, opacity, blendMode, clipsContent, layoutMode, padding*, itemSpacing, cornerRadius, cornerSmoothing, rotation, constraints, reactions, and more.",
    idempotent: true,
    shape: {
      items: z.array(z.object({ nodeId: z.string(), field: z.string().describe("Property name to set"), value: z.any().describe("New value for the property").optional() })).describe("Array of { nodeId, field, value } objects"),
    },
  },
  {
    id: "create_node",
    desc: "Create a single node (FRAME, COMPONENT, RECTANGLE, ELLIPSE, LINE, TEXT, VECTOR, SECTION, STAR, POLYGON) with properties. Paints accept native Figma paints ({ type, color:{r,g,b} in 0-1 }) or { type:'SOLID', r,g,b } in 0-255. The result lists any properties that could not be applied under `warnings`.",
    command: "create_node",
    shape: {
      type: z.enum(["FRAME","COMPONENT","RECTANGLE","ELLIPSE","LINE","TEXT","VECTOR","SECTION","STAR","POLYGON"]).describe("Type of node to create"),
      parentId: z.string().describe("ID of parent node (defaults to current page)").optional(),
      props: z.record(z.any()).default({}).describe("Properties to set on the new node"),
    },
  },
  {
    id: "create_node_tree",
    desc: "Create a tree of nodes from a JSON definition. Each node needs type + props; children go in a children array. Returns a name→id map.",
    command: "create_node_tree",
    shape: {
      tree: z.any().describe("Node tree definition — an object or array of objects with type, optional children array, and any props").optional(),
      parentId: z.string().describe("ID of parent node (defaults to current page)").optional(),
    },
  },
  {
    id: "set_node_raw",
    desc: "Update arbitrary properties on an existing node. Handles fills, strokes, reactions, resizing, etc.",
    command: "set_node_raw",
    destructive: true,
    shape: {
      nodeId: z.string().describe("ID of the node to update"),
      props: z.record(z.any()).describe("Properties to set"),
    },
  },
  {
    id: "delete_node",
    desc: "Delete a node from the document.",
    command: "delete_node",
    destructive: true,
    shape: {
      nodeId: z.string().describe("ID of the node to delete"),
    },
  },
  {
    id: "clone_node",
    desc: "Clone any node. Optionally place under a parent and offset its position.",
    command: "clone_node",
    shape: {
      nodeId: z.string().describe("ID of the node to clone"),
      parentId: z.string().describe("ID of the parent node to place the clone under").optional(),
      offsetX: z.number().describe("Horizontal offset from the original position").optional(),
      offsetY: z.number().describe("Vertical offset from the original position").optional(),
    },
  },
  {
    id: "move_node",
    desc: "Move a node to a new x/y position.",
    command: "move_node",
    idempotent: true,
    shape: {
      nodeId: z.string().describe("ID of the node to move"),
      x: z.number().describe("New x position"),
      y: z.number().describe("New y position"),
    },
  },
  {
    id: "resize_node",
    desc: "Resize a node to new width and/or height.",
    command: "resize_node",
    idempotent: true,
    shape: {
      nodeId: z.string().describe("ID of the node to resize"),
      width: z.number().describe("New width in pixels").optional(),
      height: z.number().describe("New height in pixels").optional(),
    },
  },
  {
    id: "flatten_node",
    desc: "Flatten a frame/group: move its children up to the parent and delete the container.",
    command: "flatten_node",
    destructive: true,
    shape: {
      nodeId: z.string().describe("ID of the node to flatten"),
    },
  },
  {
    id: "set_image_fill",
    desc: "Set an image fill on a node using base64-encoded image data.",
    command: "set_image_fill",
    idempotent: true,
    shape: {
      nodeId: z.string().describe("ID of the node to set image fill on"),
      imageData: z.string().describe("Base64-encoded image data or raw bytes"),
      format: z.enum(["FILL","FIT","CROP","TILE"]).default("FILL").describe("Image scale mode"),
      fillIndex: z.number().default(0).describe("Which fill index to replace (0 = first fill)"),
    },
  },
  {
    id: "set_annotations",
    desc: "Replace the annotations on a node. Each annotation takes label or labelMarkdown, optional pinned properties and an optional categoryId (see annotations.categories). The node type must support annotations.",
    command: "set_annotations",
    idempotent: true,
    shape: {
      nodeId: z.string().describe("Node ID to annotate"),
      annotations: z.array(z.object({ label: z.string().optional().describe("Plain-text annotation. `message` is accepted as an alias."), message: z.string().optional(), labelMarkdown: z.string().optional().describe("Markdown annotation (use instead of label)"), properties: z.array(z.object({ type: z.string() })).optional().describe("Properties to pin, e.g. [{ type: \"fills\" }]"), categoryId: z.string().optional().describe("Annotation category ID") })).describe("Array of annotation objects"),
    },
  },
  {
    id: 'group_nodes',
    desc: 'Group nodes. They stay in their current parent unless parentId is given.',
    command: 'group_nodes',
    shape: {
      nodeIds: z.array(z.string()).min(1).describe('IDs of the nodes to group'),
      parentId: z.string().optional().describe('Parent to create the group in'),
      name: z.string().optional().describe('Group name'),
    },
  },
  {
    id: 'ungroup_node',
    desc: 'Ungroup a GROUP (or dissolve a FRAME into its parent). Returns the IDs of the released children.',
    command: 'ungroup_node',
    destructive: true,
    shape: { nodeId: z.string().describe('ID of the group') },
  },
  {
    id: 'boolean_operation',
    desc: 'Combine shapes with a boolean operation.',
    command: 'boolean_operation',
    shape: {
      nodeIds: z.array(z.string()).min(1).describe('IDs of the shapes'),
      operation: z.enum(['UNION', 'SUBTRACT', 'INTERSECT', 'EXCLUDE']).describe('Boolean operation'),
      name: z.string().optional().describe('Name of the resulting node'),
      parentId: z.string().optional().describe('Parent for the result (default: the first node\'s parent)'),
    },
  },
  {
    id: 'flatten_to_vector',
    desc: 'Flatten shapes into a single vector node (Figma\'s Flatten command). Not the same as flatten_node, which dissolves a frame into its parent.',
    command: 'flatten_to_vector',
    destructive: true,
    shape: {
      nodeIds: z.array(z.string()).min(1).describe('IDs of the nodes to flatten'),
      name: z.string().optional().describe('Name of the resulting vector'),
    },
  },
  {
    id: 'outline_stroke',
    desc: 'Convert a node\'s stroke to a filled vector shape.',
    command: 'outline_stroke',
    shape: { nodeId: z.string().describe('ID of the node whose stroke should be outlined') },
  },
  {
    id: 'set_plugin_data',
    desc: 'Store a string on a node (or the document when nodeId is omitted). Use shared + namespace to make it readable by other plugins.',
    command: 'set_plugin_data',
    idempotent: true,
    shape: {
      nodeId: z.string().optional().describe('Node ID (default: the document)'),
      key: z.string().describe('Data key'),
      value: z.string().describe('Value to store'),
      shared: z.boolean().default(false).describe('Store as shared plugin data'),
      namespace: z.string().optional().describe('Namespace for shared plugin data'),
    },
  },
  {
    id: 'add_annotation_category',
    desc: 'Create an annotation category.',
    command: 'add_annotation_category',
    shape: {
      label: z.string().describe('Category label'),
      color: z.enum(['yellow', 'orange', 'red', 'pink', 'violet', 'blue', 'teal', 'green']).describe('Category colour'),
    },
  },
];
