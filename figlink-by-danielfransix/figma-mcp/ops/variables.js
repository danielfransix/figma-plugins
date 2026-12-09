'use strict';
const { z } = require('zod');

// variables: operations of the figma_variables tool.
// Added by hand: the Figma 1.143 API ops at the bottom of the list.
module.exports = [
  {
    id: "get_local_variables",
    desc: "Get all local variable collections and their variables.",
    command: "get_local_variables",
    ro: true,
    shape: {

    },
  },
  {
    id: "get_all_available_variables",
    desc: "Get all variables available (local + imported from team libraries). Note: may trigger library variable imports.",
    command: "get_all_available_variables",
    ro: true,
    shape: {

    },
  },
  {
    id: "get_all_document_variables",
    desc: "Get all variables actually referenced by the current page (fills, strokes, effects, layout grids and node fields). Set allPages to scan every page.",
    command: "get_all_document_variables",
    ro: true,
    shape: {
      allPages: z.boolean().default(false).describe("Scan every page instead of only the current one"),
    },
  },
  {
    id: "resolve_variables",
    desc: "Resolve variable IDs to their names, types, and values.",
    command: "resolve_variables",
    ro: true,
    shape: {
      ids: z.array(z.string()).describe("Array of variable IDs to resolve"),
    },
  },
  {
    id: "import_variables_by_key",
    desc: "Pre-import library variables by key. Returns a key-to-localId map.",
    command: "import_variables_by_key",
    shape: {
      keys: z.array(z.string()).describe("Array of library variable keys to import"),
    },
  },
  {
    id: "apply_fill_variable",
    desc: "Bind variables to fill colors on one or more nodes. Each item can use variableId (local) or variableKey (team library).",
    idempotent: true,
    shape: {
      items: z.array(z.object({ nodeId: z.string(), variableId: z.string().describe("Local variable ID").optional(), variableKey: z.string().describe("Library variable key — use this instead of variableId for imported variables").optional(), fillIndex: z.number().default(0).describe("Which fill slot (default: 0)") })).describe("Array of { nodeId, variableId?, variableKey?, fillIndex? } objects"),
    },
  },
  {
    id: "set_variable_binding",
    desc: "Bind variables to node properties on one or more nodes. Each item can use variableId (local) or variableKey (team library).",
    idempotent: true,
    shape: {
      items: z.array(z.object({ nodeId: z.string(), field: z.string().describe("Property to bind (e.g. cornerRadius, strokeWeight, opacity)"), variableId: z.string().describe("Local variable ID").optional(), variableKey: z.string().describe("Library variable key — use this instead of variableId for imported variables").optional() })).describe("Array of { nodeId, field, variableId?, variableKey? } objects"),
    },
  },
  {
    id: "remove_variable_binding",
    desc: "Remove a variable binding from a node property.",
    command: "remove_variable_binding",
    idempotent: true,
    shape: {
      nodeId: z.string().describe("ID of the node"),
      field: z.string().describe("Property to unbind"),
    },
  },
  {
    id: "create_variable_collection",
    desc: "Create a new variable collection with optional additional modes.",
    command: "create_variable_collection",
    shape: {
      name: z.string().describe("Name for the new collection"),
      modes: z.array(z.string()).describe("Additional mode names (default mode \"Mode 1\" is created automatically)").optional(),
    },
  },
  {
    id: "create_variable",
    desc: "Create a new variable in a collection with optional mode-specific values.",
    command: "create_variable",
    shape: {
      collectionId: z.string().describe("ID of the variable collection"),
      name: z.string().describe("Variable name (e.g. \"primary/500\")"),
      resolvedType: z.enum(["COLOR","FLOAT","STRING","BOOLEAN"]).default("COLOR").describe("Variable type"),
      valuesByMode: z.record(z.any()).describe("Mode ID → value mapping. For colors use {r,g,b,a} objects.").optional(),
    },
  },
  {
    id: "update_variable",
    desc: "Update a variable's value per mode and/or rename it.",
    command: "update_variable",
    idempotent: true,
    shape: {
      variableId: z.string().describe("ID of the variable"),
      valuesByMode: z.record(z.any()).describe("Mode ID → new value mapping").optional(),
      name: z.string().describe("New name for the variable").optional(),
    },
  },
  {
    id: "rename_variable",
    desc: "Rename a variable.",
    command: "rename_variable",
    idempotent: true,
    shape: {
      variableId: z.string().describe("ID of the variable"),
      name: z.string().describe("New name for the variable"),
    },
  },
  {
    id: "delete_variable",
    desc: "Delete a variable from the file.",
    command: "delete_variable",
    destructive: true,
    shape: {
      variableId: z.string().describe("ID of the variable to delete"),
    },
  },
  {
    id: "delete_variable_collection",
    desc: "Delete an entire variable collection and all its variables.",
    command: "delete_variable_collection",
    destructive: true,
    shape: {
      collectionId: z.string().describe("ID of the collection to delete"),
    },
  },
  {
    id: "add_mode",
    desc: "Add a new mode to an existing variable collection.",
    command: "add_mode",
    shape: {
      collectionId: z.string().describe("ID of the variable collection"),
      modeName: z.string().describe("Name for the new mode (e.g. \"Dark\", \"Mobile\")"),
    },
  },
  {
    id: "rename_mode",
    desc: "Rename a mode within a variable collection.",
    command: "rename_mode",
    idempotent: true,
    shape: {
      collectionId: z.string().describe("ID of the variable collection"),
      oldName: z.string().describe("Current name of the mode"),
      newName: z.string().describe("New name for the mode"),
    },
  },
  {
    id: 'set_variable_meta',
    desc: 'Update a variable\'s scopes, code syntax (WEB / ANDROID / iOS; null removes one), description or publishing visibility.',
    command: 'set_variable_meta',
    idempotent: true,
    shape: {
      variableId: z.string().describe('ID of the variable'),
      scopes: z.array(z.string()).optional().describe('VariableScope values, e.g. ["TEXT_FILL","FRAME_FILL"] or ["ALL_SCOPES"]'),
      codeSyntax: z.record(z.string().nullable()).optional().describe('Platform -> syntax, e.g. { "WEB": "var(--brand)" }'),
      description: z.string().optional().describe('Variable description'),
      hiddenFromPublishing: z.boolean().optional().describe('Hide from library publishing'),
    },
  },
];
