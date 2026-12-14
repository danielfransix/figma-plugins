'use strict';
// Builds the MCP tool list from the operation registry (ops/*.js + custom.js).
//
// Two presentations of the same operations:
//   grouped  (default)  one tool per area: figma_session, figma_inspect, figma_edit, ...
//                       call it with { action, params, fileKey }; action "help" documents an action.
//   granular            one tool per operation, named figma_<id> (the original v1 tool names).
//
// Select with FIGLINK_MCP_TOOLS=granular|grouped.

const { z } = require('zod');
const custom = require('./custom.js');

const GROUPS = [
  { name: 'session', title: 'Figlink: session and navigation', blurb: 'Connection status, pages, selection, viewport and file-level actions.' },
  { name: 'inspect', title: 'Figlink: inspect and find', blurb: 'Read node trees, search the file, read CSS, annotations, plugin data and fonts.' },
  { name: 'edit', title: 'Figlink: create and edit nodes', blurb: 'Create, change, group, combine and delete nodes; text; images; annotations.' },
  { name: 'board', title: 'Figlink: board objects', blurb: 'Stickies, shapes with text and connectors (FigJam files only) and sections (any file).' },
  { name: 'capture', title: 'Figlink: screenshots and export', blurb: 'Screenshot nodes, selections, links and pages; export as PNG, JPG, SVG, PDF or JSON.' },
  { name: 'styles', title: 'Figlink: styles', blurb: 'Read, create, apply, edit and delete paint, text, effect and grid styles.' },
  { name: 'variables', title: 'Figlink: variables', blurb: 'Variables and collections: read, create, edit, bind, import from libraries.' },
  { name: 'components', title: 'Figlink: components and instances', blurb: 'Search and inspect components; edit properties; swap, detach and reset instances.' },
  { name: 'comments', title: 'Figlink: comments', blurb: 'Read, add, reply to and delete file comments through the Figma REST API (needs FIGMA_TOKEN). Comments cannot be edited.' },
  { name: 'execute', title: 'Figlink: run Plugin API code', blurb: 'Escape hatch: run JavaScript with the full Figma Plugin API.' },
];

// ─── Registry ────────────────────────────────────────────────────────────────

function loadOps() {
  const ops = [];
  const seen = new Set();
  for (const group of GROUPS) {
    for (const base of require(`./ops/${group.name}.js`)) {
      if (seen.has(base.id)) throw new Error(`Duplicate operation id: ${base.id}`);
      seen.add(base.id);
      const op = { ...base, ...(custom[base.id] || {}), group: group.name };
      if (!op.command && !op.handler) throw new Error(`Operation ${op.id} has no command or handler`);
      ops.push(op);
    }
  }
  return ops;
}

// ─── Schema description (for the "help" action and tool descriptions) ────────

function describeType(t) {
  const def = t._def;
  switch (def.typeName) {
    case 'ZodOptional': case 'ZodNullable': case 'ZodDefault': return describeType(def.innerType);
    case 'ZodString': return 'string';
    case 'ZodNumber': return 'number';
    case 'ZodBoolean': return 'boolean';
    case 'ZodEnum': return def.values.map((v) => JSON.stringify(v)).join('|');
    case 'ZodArray': return `${describeType(def.type)}[]`;
    case 'ZodRecord': return 'object';
    case 'ZodUnion': return def.options.map(describeType).join('|');
    case 'ZodObject': {
      const inner = Object.entries(def.shape()).map(([k, v]) => `${k}${isOptional(v) ? '?' : ''}: ${describeType(v)}`);
      return `{ ${inner.join(', ')} }`;
    }
    default: return 'any';
  }
}

function isOptional(t) {
  return t.isOptional();
}

function describeParams(shape) {
  return Object.entries(shape).map(([key, t]) => ({
    key,
    type: describeType(t),
    required: !isOptional(t),
    description: t.description || '',
    default: t._def.typeName === 'ZodDefault' ? t._def.defaultValue() : undefined,
  }));
}

function signature(op) {
  const parts = describeParams(op.shape).map((p) => `${p.key}${p.required ? '' : '?'}`);
  return `${op.id}(${parts.join(', ')})`;
}

function firstSentence(text) {
  const m = /^.*?[.!?](?=\s|$)/.exec(text);
  return (m ? m[0] : text).trim();
}

function helpFor(op) {
  return {
    action: op.id,
    description: op.desc,
    readOnly: !!op.ro,
    destructive: !!op.destructive,
    params: describeParams(op.shape).map((p) => ({
      name: p.key, type: p.type, required: p.required,
      ...(p.default !== undefined ? { default: p.default } : {}),
      ...(p.description ? { description: p.description } : {}),
    })),
  };
}

// ─── Execution ───────────────────────────────────────────────────────────────

const MAX_RESULT_CHARS = parseInt(process.env.FIGLINK_MCP_MAX_RESULT_CHARS || '400000', 10);

function textContent(value) {
  let text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  if (text === undefined) text = 'null';
  if (text.length > MAX_RESULT_CHARS) {
    text = `${text.slice(0, MAX_RESULT_CHARS)}\n\n[truncated: result was ${text.length} characters. Narrow the request (smaller depth/limit/rootId) or raise FIGLINK_MCP_MAX_RESULT_CHARS.]`;
  }
  return { type: 'text', text };
}

function toContent(result) {
  if (result && result.__figlink_result_type === 'image') {
    return [
      { type: 'image', data: result.data, mimeType: result.mimeType },
      textContent(result.metadata),
    ];
  }
  if (result && result.__figlink_result_type === 'mixed') {
    return result.items.map((item) => (item.type === 'image'
      ? { type: 'image', data: item.data, mimeType: item.mimeType }
      : textContent(typeof item.content === 'string' ? item.content : item.content)));
  }
  return [textContent(result)];
}

async function runOp(op, rawParams, fileKey, send) {
  const parsed = z.object(op.shape).safeParse(rawParams || {});
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || '(params)'}: ${i.message}`).join('; ');
    return { isError: true, content: [textContent(`Invalid params for ${op.id}: ${issues}\nSignature: ${signature(op)}. Use action "help" for details.`)] };
  }
  const params = parsed.data;
  const ctx = {
    run: (command, p, extra) => send(command, p, { fileKey, ...(extra || {}) }),
  };
  try {
    let result;
    if (op.handler) {
      result = await op.handler(params, ctx);
    } else {
      const cmdParams = op.map ? op.map(params) : params;
      result = await send(op.command, cmdParams, { fileKey: op.noFile ? null : fileKey, timeoutMs: op.timeoutMs });
    }
    return { content: toContent(result) };
  } catch (err) {
    return { isError: true, content: [textContent(err.message || String(err))],
      ...(err.outcomeUnknown === true || err.code === 'EXECUTION_OUTCOME_UNKNOWN'
        ? { _meta: { code: 'EXECUTION_OUTCOME_UNKNOWN', outcomeUnknown: true } } : {}),
    };
  }
}

// ─── Registration ────────────────────────────────────────────────────────────

const FILE_KEY = z.string().optional().describe('Target a specific Figma file by its key when several are connected');

function groupAnnotations(ops) {
  return {
    readOnlyHint: ops.every((o) => o.ro),
    destructiveHint: ops.some((o) => o.destructive),
    idempotentHint: false,
    openWorldHint: false,
  };
}

function registerGrouped(server, ops, send) {
  for (const group of GROUPS) {
    const groupOps = ops.filter((o) => o.group === group.name);
    if (!groupOps.length) continue;
    const byId = new Map(groupOps.map((o) => [o.id, o]));
    const ids = groupOps.map((o) => o.id);
    const list = groupOps.map((o) => `- ${signature(o)}: ${firstSentence(o.desc)}`).join('\n');
    const description = `${group.blurb} Call with { action, params, fileKey? }. action "help" (with params.action) returns full parameter docs.\nActions:\n${list}`;

    server.registerTool(`figma_${group.name}`, {
      title: group.title,
      description,
      inputSchema: {
        action: z.enum([...ids, 'help']).describe('Operation to run'),
        params: z.record(z.any()).optional().describe('Parameters for the action (see the signature in the tool description)'),
        fileKey: FILE_KEY,
      },
      annotations: { ...groupAnnotations(groupOps), openWorldHint: group.name === 'execute' },
    }, async ({ action, params, fileKey }) => {
      if (action === 'help') {
        const wanted = params && params.action;
        if (wanted && byId.has(wanted)) return { content: [textContent(helpFor(byId.get(wanted)))] };
        return { content: [textContent({ tool: `figma_${group.name}`, actions: groupOps.map(helpFor) })] };
      }
      return runOp(byId.get(action), params, fileKey, send);
    });
  }
}

function registerGranular(server, ops, send) {
  for (const op of ops) {
    server.registerTool(`figma_${op.id}`, {
      title: op.id.replace(/_/g, ' '),
      description: op.desc,
      inputSchema: { ...op.shape, fileKey: FILE_KEY },
      annotations: {
        readOnlyHint: !!op.ro,
        destructiveHint: !!op.destructive,
        idempotentHint: !!op.idempotent,
        openWorldHint: op.id === 'execute',
      },
    }, async (args) => {
      const { fileKey, ...params } = args;
      return runOp(op, params, fileKey, send);
    });
  }
}

function toolMode() {
  return String(process.env.FIGLINK_MCP_TOOLS || 'grouped').toLowerCase() === 'granular' ? 'granular' : 'grouped';
}

function registerTools(server, send, mode = toolMode()) {
  const ops = loadOps();
  if (mode === 'granular') registerGranular(server, ops, send);
  else registerGrouped(server, ops, send);
  return ops;
}

module.exports = { registerTools, loadOps, toolMode, describeParams, signature, GROUPS };
