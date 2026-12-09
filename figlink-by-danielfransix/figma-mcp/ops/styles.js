'use strict';
const { z } = require('zod');

// styles: operations of the figma_styles tool.
// Added by hand: the Figma 1.143 API ops at the bottom of the list.
module.exports = [
  {
    id: "get_local_styles",
    desc: "Get all local text and paint styles in the document.",
    command: "get_local_styles",
    ro: true,
    shape: {

    },
  },
  {
    id: "get_all_available_styles",
    desc: "Get all text styles available in the document (local + library styles in use).",
    command: "get_all_available_styles",
    ro: true,
    shape: {

    },
  },
  {
    id: "apply_text_style",
    desc: "Apply text styles to one or more nodes. Each item can use styleId (local) or styleKey (team library). Use styleKey for library styles that need importing.",
    idempotent: true,
    shape: {
      items: z.array(z.object({ nodeId: z.string(), styleId: z.string().describe("Local text style ID").optional(), styleKey: z.string().describe("Library style key (team library) — use this instead of styleId for imported styles").optional() })).describe("Array of { nodeId, styleId?, styleKey? } objects"),
    },
  },
  {
    id: "apply_fill_style",
    desc: "Apply a paint/fill style to a node.",
    command: "apply_fill_style",
    idempotent: true,
    shape: {
      nodeId: z.string().describe("ID of the node"),
      styleId: z.string().describe("ID of the paint style to apply"),
    },
  },
  {
    id: "duplicate_text_style",
    desc: "Duplicate one or more text styles with optional overrides.",
    shape: {
      items: z.array(z.object({ styleId: z.string().describe("ID of the source text style"), newName: z.string().describe("Name for the new style"), overrides: z.record(z.any()).default({}).describe("Property overrides for the new style") })).describe("Array of { styleId, newName, overrides? } objects"),
    },
  },
  {
    id: "set_style_property",
    desc: "Set properties on one or more paint or text styles.",
    idempotent: true,
    shape: {
      items: z.array(z.object({ styleId: z.string().describe("ID of the style"), field: z.string().describe("Property name"), value: z.any().describe("New value").optional() })).describe("Array of { styleId, field, value } objects"),
    },
  },
  {
    id: "set_style_variable_binding",
    desc: "Bind variables to style properties on one or more styles.",
    shape: {
      items: z.array(z.object({ styleId: z.string().describe("ID of the style"), field: z.string().describe("Property to bind"), variableId: z.string().describe("ID of the variable") })).describe("Array of { styleId, field, variableId } objects"),
    },
  },
  {
    id: "delete_style",
    desc: "Delete one or more paint or text styles.",
    destructive: true,
    shape: {
      styleIds: z.array(z.string()).describe("Array of style IDs to delete"),
    },
  },
  {
    id: 'create_style',
    desc: 'Create a local style. kind PAINT takes props { paints }, TEXT takes { fontName, fontSize, lineHeight, letterSpacing, ... }, EFFECT takes { effects } (including NOISE, TEXTURE, GLASS and progressive blur), GRID takes { layoutGrids }. A style that fails part-way is removed.',
    command: 'create_style',
    shape: {
      kind: z.enum(['PAINT', 'TEXT', 'EFFECT', 'GRID']).describe('Style kind'),
      name: z.string().describe('Style name (use "/" for folders)'),
      props: z.record(z.any()).default({}).describe('Style properties; paints accept native paints or { type:"SOLID", r,g,b } in 0-255'),
    },
  },
  {
    id: 'apply_style',
    desc: 'Apply a local style to a node: fill, stroke, effect, grid or text.',
    command: 'apply_style',
    idempotent: true,
    shape: {
      nodeId: z.string().describe('ID of the node'),
      kind: z.enum(['fill', 'stroke', 'effect', 'grid', 'text']).describe('Which style slot to set'),
      styleId: z.string().describe('ID of the style ("" clears the slot)'),
    },
  },
];
