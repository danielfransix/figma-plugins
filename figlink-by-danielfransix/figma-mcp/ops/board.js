'use strict';
const { z } = require('zod');

// board: operations of the figma_board tool.
// Stickies, shapes with text and connectors exist only in FigJam files; in a Design file
// those three actions fail with an error. Sections work in both.

const COLOR = z.string().optional().describe('YELLOW, ORANGE, RED, PINK, VIOLET, BLUE, TEAL, GREEN, GRAY, WHITE or a #RRGGBB hex');
const X = z.number().optional().describe('X position. Omit to centre on what the user is looking at');
const Y = z.number().optional().describe('Y position. Omit to centre on what the user is looking at');
const PARENT = z.string().optional().describe('ID of a section or frame to put it in. Default: the current page');

module.exports = [
  {
    id: 'create_sticky',
    desc: 'Create a sticky note. FigJam files only: fails in a Design file.',
    command: 'create_sticky',
    shape: {
      text: z.string().default('').describe('Sticky text'),
      color: COLOR,
      x: X,
      y: Y,
      wide: z.boolean().optional().describe('Make it a wide sticky'),
      name: z.string().optional().describe('Layer name'),
      parentId: PARENT,
    },
  },
  {
    id: 'create_shape_with_text',
    desc: 'Create a shape with a text label. FigJam files only: fails in a Design file.',
    command: 'create_shape_with_text',
    shape: {
      text: z.string().default('').describe('Label text'),
      shapeType: z.string().default('ROUNDED_RECTANGLE').describe('SQUARE, ROUNDED_RECTANGLE, ELLIPSE, DIAMOND, TRIANGLE_UP, HEXAGON, ENG_DATABASE, … (FigJam shape types)'),
      color: COLOR,
      x: X,
      y: Y,
      width: z.number().positive().optional().describe('Width (default 200, or 160 for SQUARE)'),
      height: z.number().positive().optional().describe('Height (default 120, or 160 for SQUARE)'),
      name: z.string().optional().describe('Layer name'),
      parentId: PARENT,
    },
  },
  {
    id: 'create_connector',
    desc: 'Connect two objects with an arrow. A live connector that follows the objects. FigJam files only: fails in a Design file.',
    command: 'create_connector',
    shape: {
      startId: z.string().describe('ID of the node the connector starts at'),
      endId: z.string().describe('ID of the node the connector ends at'),
      lineType: z.enum(['ELBOWED', 'STRAIGHT', 'CURVED']).default('ELBOWED').describe('Line shape'),
      startArrow: z.boolean().default(false).describe('Arrowhead at the start'),
      endArrow: z.boolean().default(true).describe('Arrowhead at the end'),
      label: z.string().optional().describe('Text on the connector'),
      color: COLOR,
      parentId: PARENT,
    },
  },
  {
    id: 'create_section',
    desc: 'Create a section. Pass nodeIds to wrap existing nodes (they stay where they are on the page); otherwise give a position and size.',
    command: 'create_section',
    shape: {
      name: z.string().optional().describe('Section name'),
      nodeIds: z.array(z.string()).optional().describe('Nodes to wrap. The section is sized around them'),
      padding: z.number().min(0).default(100).describe('Space between the section edge and the wrapped nodes'),
      x: X,
      y: Y,
      width: z.number().positive().optional().describe('Width when not wrapping nodes (default 800)'),
      height: z.number().positive().optional().describe('Height when not wrapping nodes (default 600)'),
    },
  },
  {
    id: 'fit_section_to_content',
    desc: 'Resize a section to hug its children with equal padding on all four sides. The content stays in place on the page. Sections do not resize themselves, so call this after adding, moving or removing children.',
    command: 'fit_section_to_content',
    idempotent: true,
    shape: {
      sectionId: z.string().describe('ID of the section'),
      padding: z.number().min(0).default(100).describe('Space between the section edge and its content'),
    },
  },
];
