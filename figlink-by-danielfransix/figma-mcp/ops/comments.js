'use strict';
const { z } = require('zod');

// comments: operations of the figma_comments tool. Handlers live in custom.js.
// Comments use the Figma REST API (personal access token), not the plugin.
// There is no edit action: REST cannot change comment text.
const FILE = z.string().optional().describe('File key or figma.com URL. Defaults to the connected file when the plugin reports its real key');

module.exports = [
  {
    id: 'list_comments',
    desc: 'List comment threads in a file with author, message, resolved state, pinned node id and replies. Needs a Figma token (FIGMA_TOKEN). To look at a commented node, pass its nodeId to select_nodes.',
    ro: true,
    shape: {
      fileKey: FILE,
      asMd: z.boolean().optional().describe('Return messages as markdown'),
    },
  },
  {
    id: 'add_comment',
    desc: 'Add a comment, optionally pinned to a node. Comments cannot be edited through the API: to change one, delete it and add a new one, or reply.',
    shape: {
      fileKey: FILE,
      message: z.string().describe('Comment text'),
      nodeId: z.string().optional().describe('Pin the comment to this node'),
      x: z.number().optional().describe('Pin offset x inside the node (default 0)'),
      y: z.number().optional().describe('Pin offset y inside the node (default 0)'),
    },
  },
  {
    id: 'reply_comment',
    desc: 'Reply to a comment thread.',
    shape: {
      fileKey: FILE,
      commentId: z.string().describe('ID of the thread root comment'),
      message: z.string().describe('Reply text'),
    },
  },
  {
    id: 'delete_comment',
    desc: 'Delete a comment. Figma only lets the token owner delete their own comments.',
    destructive: true,
    shape: {
      fileKey: FILE,
      commentId: z.string().describe('ID of the comment to delete'),
    },
  },
];
