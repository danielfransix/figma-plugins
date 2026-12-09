'use strict';
const { z } = require('zod');

// components: operations of the figma_components tool.
// Added by hand: the Figma 1.143 API ops at the bottom of the list.
module.exports = [
  {
    id: "search_components",
    desc: "Search for local components and component sets by name in the current file.",
    command: "search_components",
    ro: true,
    shape: {
      query: z.string().describe("Search string to match against component names (case-insensitive)"),
      includeLibrary: z.boolean().default(false).describe("Adds a note explaining that team-library components cannot be enumerated from the plugin API"),
      limit: z.number().int().positive().optional().describe("Maximum results (default 500)"),
    },
  },
  {
    id: "get_component_details",
    desc: "Get detailed information about a component or component set: properties, variants, variant groups.",
    command: "get_component_details",
    ro: true,
    shape: {
      nodeId: z.string().describe("ID of the COMPONENT or COMPONENT_SET node"),
    },
  },
  {
    id: "get_library_components",
    desc: "Get information about accessing team library components (requires Figma REST API for full enumeration).",
    command: "get_library_components",
    ro: true,
    shape: {
      query: z.string().describe("Optional search query").optional(),
    },
  },
  {
    id: "instantiate_component",
    desc: "Create an instance of a component and place it on the page or under a parent.",
    command: "instantiate_component",
    shape: {
      componentId: z.string().describe("ID of the COMPONENT or COMPONENT_SET to instantiate"),
      parentId: z.string().describe("ID of a parent node to place the instance under").optional(),
      x: z.number().describe("X position for the new instance").optional(),
      y: z.number().describe("Y position for the new instance").optional(),
    },
  },
  {
    id: "add_component_property",
    desc: "Add a component property (text, boolean, instance swap, etc.) to a component or component set.",
    command: "add_component_property",
    shape: {
      nodeId: z.string().describe("ID of the COMPONENT or COMPONENT_SET"),
      property: z.object({ name: z.string().describe("Property name"), type: z.enum(["TEXT","BOOLEAN","INSTANCE_SWAP"]).describe("Property type"), defaultValue: z.any().describe("Default value for the property"), options: z.array(z.any()).describe("For INSTANCE_SWAP: preferred component IDs").optional() }).describe("Property definition"),
    },
  },
  {
    id: "edit_component_property",
    desc: "Edit an existing component property (rename, change default value, etc.).",
    command: "edit_component_property",
    shape: {
      nodeId: z.string().describe("ID of the COMPONENT or COMPONENT_SET"),
      propertyName: z.string().describe("Name of the property to edit"),
      updates: z.record(z.any()).describe("Object with properties to update (name, defaultValue, preferredValues)"),
    },
  },
  {
    id: "delete_component_property",
    desc: "Delete a component property from a component or component set.",
    command: "delete_component_property",
    shape: {
      nodeId: z.string().describe("ID of the COMPONENT or COMPONENT_SET"),
      propertyName: z.string().describe("Name of the property to delete"),
    },
  },
  {
    id: "set_description",
    desc: "Set the description text on any node (visible in the right panel in Figma).",
    command: "set_description",
    idempotent: true,
    shape: {
      nodeId: z.string().describe("ID of the node"),
      description: z.string().describe("Description text to set"),
    },
  },
  {
    id: "analyze_component_set",
    desc: "Deep analysis of a component set: variant properties, per-variant overrides, and cross-variant diffs.",
    command: "analyze_component_set",
    ro: true,
    shape: {
      nodeId: z.string().describe("ID of the COMPONENT_SET to analyze"),
    },
  },
  {
    id: "group_as_component_set",
    desc: "Combine multiple components into a component set (variants).",
    command: "group_as_component_set",
    shape: {
      nodeIds: z.array(z.string()).describe("Array of COMPONENT node IDs to combine"),
      name: z.string().describe("Name for the new component set"),
      parentId: z.string().describe("ID of parent frame").optional(),
    },
  },
  {
    id: "clone_component_set",
    desc: "Clone a component set, optionally filtering variants and setting height. Variants that do not match optionsToKeep are renamed DELETE_ME and hidden (Figma can destabilise a set when variants are deleted at once); their IDs come back as hiddenVariantIds so you can remove them.",
    command: "clone_component_set",
    shape: {
      nodeId: z.string().describe("ID of the COMPONENT_SET to clone"),
      newName: z.string().describe("Name for the cloned component set"),
      optionsToKeep: z.record(z.any()).describe("Variant properties to filter (e.g. {\"Size\": \"Large\"})").optional(),
      height: z.number().describe("Fixed height for kept variants").optional(),
      parentFrameId: z.string().describe("ID of parent frame to place the clone in").optional(),
    },
  },
  {
    id: "swap_instances",
    desc: "Find all instances whose name matches a pattern in a container and swap them to a new component set, preserving text.",
    command: "swap_instances",
    destructive: true,
    shape: {
      containerId: z.string().describe("ID of the container to search for instances"),
      newComponentSetId: z.string().describe("ID or key of the new component set to swap to"),
      searchPattern: z.string().default("button").describe("Substring to match in instance names (case-insensitive). Default: \"button\". Use empty string \"\" to match ALL instances."),
    },
  },
  {
    id: "reset_instance_spacing",
    desc: "Reset spacing overrides on all auto-layout instances in a subtree to match their master components.",
    command: "reset_instance_spacing",
    shape: {
      nodeId: z.string().describe("ID of the root node to scan (defaults to current page)").optional(),
    },
  },
  {
    id: "reset_instance_text_styles",
    desc: "Reset text style overrides on text nodes inside instances to match their master components.",
    command: "reset_instance_text_styles",
    shape: {
      nodeId: z.string().describe("ID of the root node to scan (defaults to current page)").optional(),
    },
  },
  {
    id: "unclip_text_parent_frames",
    desc: "Turn off clip content on frames that have direct text children, so text is not cut off.",
    command: "unclip_text_parent_frames",
    shape: {
      nodeId: z.string().describe("ID of the root node to scan (defaults to current page)").optional(),
    },
  },
  {
    id: 'create_component_from_node',
    desc: 'Convert an existing node into a component (keeps its content and position).',
    command: 'create_component_from_node',
    shape: { nodeId: z.string().describe('ID of the node to convert') },
  },
  {
    id: 'detach_instance',
    desc: 'Detach an instance from its main component, turning it into a frame.',
    command: 'detach_instance',
    destructive: true,
    shape: { nodeId: z.string().describe('ID of the INSTANCE') },
  },
  {
    id: 'reset_instance_overrides',
    desc: 'Reset every override on an instance back to its main component.',
    command: 'reset_instance_overrides',
    destructive: true,
    shape: { nodeId: z.string().describe('ID of the INSTANCE') },
  },
  {
    id: 'set_instance_properties',
    desc: 'Set component properties on an instance (variants, text, boolean and instance-swap properties). Keys come from get_nodes / get_component_details, e.g. { "Size": "Large", "Label#12:0": "Buy", "Show icon#12:1": false }.',
    command: 'set_instance_properties',
    idempotent: true,
    shape: {
      nodeId: z.string().describe('ID of the INSTANCE'),
      properties: z.record(z.union([z.string(), z.boolean()])).describe('Property name -> value'),
    },
  },
];
