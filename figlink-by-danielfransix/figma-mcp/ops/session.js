'use strict';
const { z } = require('zod');

// session: operations of the figma_session tool.
// Added by hand: the Figma 1.143 API ops at the bottom of the list.
module.exports = [
  {
    id: "ping",
    desc: "Check if Figlink is connected and the Figma plugin is running. Returns file name and current page.",
    command: "ping",
    ro: true,
    shape: {

    },
  },
  {
    id: "list_connected_files",
    desc: "List all Figma files that currently have the Figlink plugin connected.",
    ro: true,
    shape: {

    },
  },
  {
    id: "parse_link",
    desc: "Parse a Figma URL into its fileKey and nodeId components.",
    ro: true,
    shape: {
      url: z.string().describe("Figma URL to parse"),
    },
  },
  {
    id: "get_pages",
    desc: "List all pages in the Figma document.",
    command: "get_pages",
    ro: true,
    shape: {

    },
  },
  {
    id: "set_current_page",
    desc: "Switch the active page in Figma.",
    command: "set_current_page",
    idempotent: true,
    shape: {
      pageId: z.string().describe("ID of the page to switch to"),
    },
  },
  {
    id: "get_page_frames",
    desc: "Get all top-level frames on the current page.",
    command: "get_page_frames",
    ro: true,
    shape: {

    },
  },
  {
    id: "get_selection",
    desc: "Get the currently selected nodes with their properties up to depth 3.",
    command: "get_selection",
    ro: true,
    shape: {

    },
  },
  {
    id: "get_viewport_info",
    desc: "Get the current viewport center, zoom level, and visible bounds. Lets the AI know what area of the canvas the user is looking at.",
    command: "get_viewport_info",
    ro: true,
    shape: {

    },
  },
  {
    id: "find_visible_nodes",
    desc: "List which top-level frames are currently visible in the Figma viewport (what the user sees on screen).",
    command: "find_visible_nodes",
    ro: true,
    shape: {

    },
  },
  {
    id: "scroll_to_node",
    desc: "Scroll the Figma canvas to center on a specific node. Creates shared visual context between AI and user.",
    command: "scroll_to_node",
    idempotent: true,
    shape: {
      nodeId: z.string().describe("ID of the node to scroll to"),
    },
  },
  {
    id: 'select_nodes',
    desc: 'Select nodes (switching to their page if needed) and scroll the viewport to them.',
    command: 'select_nodes',
    idempotent: true,
    shape: {
      nodeIds: z.array(z.string()).min(1).describe('IDs of the nodes to select'),
      scroll: z.boolean().default(true).describe('Scroll and zoom the viewport to the selection'),
    },
  },
  {
    id: 'set_viewport',
    desc: 'Move and/or zoom the viewport.',
    command: 'set_viewport',
    idempotent: true,
    shape: {
      center: z.object({ x: z.number(), y: z.number() }).optional().describe('Canvas point to centre on'),
      zoom: z.number().positive().optional().describe('Zoom level (1 = 100%)'),
    },
  },
  {
    id: 'create_page',
    desc: 'Create a new page in the document.',
    command: 'create_page',
    shape: { name: z.string().optional().describe('Page name') },
  },
  {
    id: 'delete_page',
    desc: 'Delete a page and everything on it. The last remaining page cannot be deleted.',
    command: 'delete_page',
    destructive: true,
    shape: { pageId: z.string().describe('ID of the page to delete') },
  },
  {
    id: 'save_version',
    desc: 'Save a named version to the file\'s version history.',
    command: 'save_version',
    shape: {
      title: z.string().describe('Version title'),
      description: z.string().optional().describe('Version description'),
    },
  },
];
