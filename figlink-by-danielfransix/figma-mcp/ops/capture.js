'use strict';
const { z } = require('zod');

// capture: operations of the figma_capture tool.
// Added by hand: the Figma 1.143 API ops at the bottom of the list.
module.exports = [
  {
    id: "export_node",
    desc: "Export a node as a base64-encoded image (PNG, JPG, SVG or PDF), as SVG markup (SVG_STRING), or as REST-API-shaped JSON (JSON_REST_V1).",
    command: "export_node",
    ro: true,
    shape: {
      nodeId: z.string().describe("ID of the node to export"),
      format: z.enum(["PNG","JPG","SVG","PDF","SVG_STRING","JSON_REST_V1"]).default("PNG").describe("Export format"),
      scale: z.number().default(2).describe("Scale factor for raster formats (1-4)"),
    },
  },
  {
    id: "screenshot_selection",
    desc: "Screenshot everything currently selected in Figma. Handles multi-selection by exporting each node individually with deduplication. Paginated — call again with page=2 for more if hasMore is true.",
    command: "screenshot_selection",
    ro: true,
    shape: {
      format: z.enum(["PNG","JPG"]).default("PNG").describe("Image format"),
      scale: z.number().default(2).describe("Scale factor (1=1x, 2=2x retina, 4=4x)"),
      page: z.number().default(1).describe("Page number for paginated results"),
      pageSize: z.number().default(15).describe("Nodes per page (default 15)"),
    },
  },
  {
    id: "screenshot_node",
    desc: "Screenshot a specific node by its ID. Works on any node type: frames, components, vectors, text, etc.",
    command: "screenshot_node",
    ro: true,
    shape: {
      nodeId: z.string().describe("ID of the node to screenshot"),
      format: z.enum(["PNG","JPG"]).default("PNG").describe("Image format"),
      scale: z.number().default(2).describe("Scale factor (1=1x, 2=2x retina, 4=4x)"),
    },
  },
  {
    id: "screenshot_by_link",
    desc: "Take a Figma link and screenshot the node it points to. Parses the URL, finds the node, captures it — all in one call.",
    ro: true,
    shape: {
      url: z.string().describe("Full Figma URL with node-id parameter (e.g. https://www.figma.com/design/.../...?node-id=1-2)"),
      format: z.enum(["PNG","JPG"]).default("PNG").describe("Image format"),
      scale: z.number().default(2).describe("Scale factor"),
    },
  },
  {
    id: "screenshot_page_overview",
    desc: "Screenshot the entire current Figma page as a birds-eye view. Falls back to exporting top-level frames individually if full-page export fails.",
    command: "screenshot_page_overview",
    ro: true,
    shape: {
      format: z.enum(["PNG","JPG"]).default("JPG").describe("JPG recommended for large pages"),
      scale: z.number().default(1).describe("1x recommended for page overview"),
    },
  },
  {
    id: "find_and_screenshot",
    desc: "Search for nodes by name/type/text and screenshot all matches. The AI can visually inspect what it found. Paginated — call again with page=2 for more.",
    command: "find_and_screenshot",
    ro: true,
    shape: {
      query: z.string().describe("Search string — matches against node name and text content"),
      type: z.string().describe("Filter by node type: FRAME, COMPONENT, TEXT, RECTANGLE, etc.").optional(),
      rootNodeId: z.string().describe("Search within this node only (defaults to current page)").optional(),
      page: z.number().default(1).describe("Page number for paginated results"),
      pageSize: z.number().default(10).describe("Nodes per page"),
      scale: z.number().default(1).describe("1x recommended for search results"),
    },
  },
  {
    id: "screenshot_frame_thumbnails",
    desc: "Screenshot every top-level frame as thumbnails. Gives the AI a quick overview of everything on the page. Paginated — call again with page=2 for more.",
    command: "screenshot_frame_thumbnails",
    ro: true,
    shape: {
      scale: z.number().default(0.5).describe("Thumbnail scale (0.5 = half size)"),
      page: z.number().default(1).describe("Page number for paginated results"),
      pageSize: z.number().default(20).describe("Frames per page"),
    },
  },
  {
    id: "screenshot_node_with_context",
    desc: "Screenshot a node AND its parent frame for visual context. Shows the element in its layout surroundings.",
    command: "screenshot_node_with_context",
    ro: true,
    shape: {
      nodeId: z.string().describe("ID of the specific node to focus on"),
      format: z.enum(["PNG","JPG"]).default("PNG").describe("Image format"),
      scale: z.number().default(2).describe("Scale factor"),
    },
  },
  {
    id: "screenshot_viewport_region",
    desc: "Screenshot what the user currently sees on their Figma canvas. Captures all frames visible in the viewport.",
    command: "screenshot_viewport_region",
    ro: true,
    shape: {
      scale: z.number().default(1).describe("Scale factor"),
    },
  },
];
