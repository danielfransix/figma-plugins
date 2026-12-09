'use strict';
// Per-operation behaviour that is not a plain "send this command with these params".
// Keyed by operation id (see ops/*.js). Anything not listed here is sent as
// run(op.command, params).

const { parseFigmaUrl } = require('../figlink-codebase/tools/lib/figma-url.js');

// Split items between the local-id form and the team-library (by key) form,
// run each batch with its own command, and return the merged per-item results.
function splitByKey(keyField, localCommand, keyCommand) {
  return async (params, ctx) => {
    const items = params.items || [];
    const hasKey = (i) => i[keyField] !== undefined && i[keyField] !== null;
    const local = items.filter((i) => !hasKey(i));
    const byKey = items.filter(hasKey);
    const results = [];
    if (local.length) {
      const r = await ctx.run(localCommand, { items: local });
      if (Array.isArray(r)) results.push(...r);
    }
    if (byKey.length) {
      const r = await ctx.run(keyCommand, { items: byKey });
      if (Array.isArray(r)) results.push(...r);
    }
    return results;
  };
}

// Comments go through the REST API. The file key comes from params or, failing that, from the
// connected plugin when it reports the real Figma key (idSource 'figma').
const comments = require('../figlink-codebase/lib/figma-comments.js');
async function commentsKey(params, ctx) {
  if (params.fileKey) return comments.toFileKey(params.fileKey);
  const info = await ctx.run('ping', {});
  if (info && info.idSource === 'figma' && info.fileKey) return info.fileKey;
  throw new Error('fileKey is required: this file does not expose its Figma key to the plugin. Pass the file key or a figma.com URL.');
}

module.exports = {
  list_comments: { handler: async (p, ctx) => comments.listComments(await commentsKey(p, ctx), { asMd: p.asMd }) },
  add_comment: { handler: async (p, ctx) => comments.addComment(await commentsKey(p, ctx), p) },
  reply_comment: { handler: async (p, ctx) => comments.addComment(await commentsKey(p, ctx), { message: p.message, parentId: p.commentId }) },
  delete_comment: { handler: async (p, ctx) => comments.deleteComment(await commentsKey(p, ctx), p.commentId) },

  list_connected_files: { command: 'list_connected_files', noFile: true },

  parse_link: {
    handler: async (params) => {
      const { fileKey, nodeId, kind } = parseFigmaUrl(params.url);
      if (!fileKey) return { error: 'Not a Figma file URL (expected figma.com/design/<key>/...)' };
      // Which kind of file the link points at; compare with editorType from ping / list_connected_files.
      return { fileKey, nodeId, kind, editorType: kind === 'board' ? 'figjam' : kind === 'slides' ? 'slides' : 'figma' };
    },
    local: true,
  },

  rename_node: { command: 'bulk_rename', map: (p) => ({ renames: p.items }) },
  set_characters: { command: 'bulk_set_characters' },
  set_property: { command: 'bulk_set_property' },
  duplicate_text_style: { command: 'bulk_duplicate_text_style' },
  set_style_property: { command: 'bulk_set_style_property' },
  set_style_variable_binding: { command: 'bulk_set_style_variable_binding' },
  delete_style: { command: 'bulk_delete_style' },

  apply_text_style: { handler: splitByKey('styleKey', 'bulk_apply_text_style', 'bulk_apply_text_style_by_key') },
  apply_fill_variable: { handler: splitByKey('variableKey', 'bulk_apply_fill_variable', 'bulk_apply_fill_variable_by_key') },
  set_variable_binding: { handler: splitByKey('variableKey', 'bulk_set_variable_binding', 'bulk_set_variable_binding_by_key') },

  screenshot_by_link: {
    handler: async (params, ctx) => {
      const { fileKey, nodeId } = parseFigmaUrl(params.url);
      if (!fileKey) throw new Error('Not a Figma file URL');
      if (!nodeId) throw new Error('No node-id found in URL. Add ?node-id=... to the link.');
      return ctx.run('screenshot_node', { nodeId, format: params.format, scale: params.scale }, { fileKey });
    },
  },

  execute: { command: 'figma_execute', timeoutMs: 5 * 60 * 1000 },
};
