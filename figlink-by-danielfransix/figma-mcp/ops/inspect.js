'use strict';
const { z } = require('zod');

// inspect: operations of the figma_inspect tool.
// Added by hand: the Figma 1.143 API ops at the bottom of the list.
module.exports = [
  {
    id: "get_nodes",
    desc: "Get a node tree by ID. Returns the node and its children up to the specified depth.",
    command: "get_nodes",
    ro: true,
    shape: {
      nodeId: z.string().describe("ID of the root node to read"),
      depth: z.number().default(3).describe("How many levels deep to recurse (default: 3)"),
    },
  },
  {
    id: "get_nodes_flat",
    desc: "Get a flat list of all nodes in a subtree (useful for scanning large structures).",
    command: "get_nodes_flat",
    ro: true,
    shape: {
      nodeId: z.string().describe("ID of the root node to scan"),
      skipVectors: z.boolean().default(true).describe("Skip vector/image/boolean nodes"),
      skipInstanceChildren: z.boolean().default(true).describe("Skip children inside instances"),
      limit: z.number().int().positive().optional().describe("Stop after this many nodes. The result then becomes { nodes, truncated, limit }."),
    },
  },
  {
    id: "find_image_nodes",
    desc: "Find all nodes with image fills in a subtree. Deduplicates by image hash.",
    command: "find_image_nodes",
    ro: true,
    shape: {
      nodeId: z.string().describe("ID of the root node to scan (defaults to current page)").optional(),
    },
  },
  {
    id: "get_annotations",
    desc: "Read annotations from a node, optionally traversing all children.",
    command: "get_annotations",
    ro: true,
    shape: {
      nodeId: z.string().describe("Node ID to read annotations from (defaults to current page)").optional(),
      traverse: z.boolean().default(false).describe("If true, collect annotations from all descendant nodes"),
    },
  },
  {
    id: 'find_nodes',
    desc: 'Find nodes under a root (default: the current page) by type, name and/or text content. Pure type searches use Figma\'s indexed lookup and are the cheapest way to enumerate components, text or frames.',
    command: 'find_nodes',
    ro: true,
    shape: {
      rootId: z.string().optional().describe('Search under this node (default: current page)'),
      types: z.array(z.string()).optional().describe('Node types to match, e.g. ["TEXT","FRAME","INSTANCE"]'),
      name: z.string().optional().describe('Case-insensitive name substring'),
      exact: z.boolean().default(false).describe('Require the name to match exactly'),
      text: z.string().optional().describe('Case-insensitive substring of TEXT node content'),
      limit: z.number().int().positive().default(200).describe('Maximum nodes returned'),
    },
  },
  {
    id: 'get_css',
    desc: 'Get the CSS Figma generates for a node (Dev Mode style export).',
    command: 'get_css',
    ro: true,
    shape: { nodeId: z.string().describe('ID of the node') },
  },
  {
    id: 'get_annotation_categories',
    desc: 'List annotation categories (id, label, colour) available in the file.',
    command: 'get_annotation_categories',
    ro: true,
    shape: {},
  },
  {
    id: 'get_plugin_data',
    desc: 'Read plugin data stored on a node (or the document when nodeId is omitted). Omit key to list the keys. Use shared + namespace for shared plugin data.',
    command: 'get_plugin_data',
    ro: true,
    shape: {
      nodeId: z.string().optional().describe('Node ID (default: the document)'),
      key: z.string().optional().describe('Data key; omit to list keys'),
      shared: z.boolean().default(false).describe('Read shared plugin data'),
      namespace: z.string().optional().describe('Namespace for shared plugin data'),
    },
  },
  {
    id: 'list_fonts',
    desc: 'List fonts available in this Figma session, grouped by family with their styles.',
    command: 'list_fonts',
    ro: true,
    shape: {
      query: z.string().optional().describe('Case-insensitive family filter'),
      limit: z.number().int().positive().default(200).describe('Maximum families returned'),
    },
  },
];
