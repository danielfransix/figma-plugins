'use strict';
const { z } = require('zod');

// execute: operations of the figma_execute tool.
// Added by hand: the Figma 1.143 API ops at the bottom of the list.
module.exports = [
  {
    id: "execute",
    desc: "Execute arbitrary JavaScript in the Figma plugin context. Powerful escape hatch — has full access to the Figma Plugin API. Returns the result of the expression. Use for operations not covered by other tools.",
    destructive: true,
    shape: {
      code: z.string().describe("JavaScript expression or async IIFE to execute in the Figma plugin context. Has access to figma global."),
    },
  },
];
