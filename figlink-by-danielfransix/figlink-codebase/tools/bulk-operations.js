#!/usr/bin/env node
// tools/bulk-operations.js
// Consolidated generic Figma operations
// Replaces 50+ one-off custom scripts with foundational, reusable actions.

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const lib = require('./lib/client');

// ─── Link server helper ───────────────────────────────────────────────────────

let targetFileKey = null; // set by --file, or by an operation's own fileKey argument

// Operations that take a fileKey argument route their commands to that file.
function useFileKey(fileKeyArg) {
  if (fileKeyArg) targetFileKey = lib.toFileKey(fileKeyArg);
  return targetFileKey;
}

// The link server drops requests it has waited 45 minutes for, so the default stays just under that.
function send(command, params, timeoutMs = 2400000) {
  return lib.sendCommand(command, params, { fileKey: targetFileKey, timeoutMs });
}

const csv = (value) => (value ? String(value).split(',').map((v) => v.trim()).filter(Boolean) : []);

// ─── Core Runner ──────────────────────────────────────────────────────────────

async function runFigmaCode(code, timeoutMs = 2400000) {
  return await send('figma_execute', { code }, timeoutMs);
}

const iconAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

function readIconPack(packDir, style, version) {
  const iconDir = path.join(packDir, style);
  const groups = Object.fromEntries([...iconAlphabet].map(letter => [letter, []]));
  const filenames = fs.readdirSync(iconDir, { withFileTypes: true })
    .filter(entry => entry.isFile() && /\.svg$/i.test(entry.name))
    .map(entry => entry.name)
    .sort();
  if (!filenames.length) throw new Error('No SVGs found in ' + iconDir);

  const hash = createHash('sha256').update(JSON.stringify(version));
  for (const filename of filenames) {
    const name = filename.slice(0, -4);
    const letter = name[0]?.toUpperCase();
    if (!Object.hasOwn(groups, letter)) throw new Error('SVG name must start with A–Z: ' + filename);
    const svg = fs.readFileSync(path.join(iconDir, filename), 'utf8');
    const icon = [name, svg];
    hash.update(JSON.stringify(icon));
    groups[letter].push(icon);
  }
  return { groups, count: filenames.length, fingerprint: hash.digest('hex') };
}

function runIconBatch(fn, ...params) {
  return runFigmaCode('(' + fn.toString() + ')(...' + JSON.stringify(params) + ')', 120000);
}

// ─── Sentence-case page code builder ─────────────────────────────────────────
// Generates a self-contained Figma script that lints a single page by ID.
// Uses String.raw so regex patterns and \n inside the generated code are literal.

function makeSCPageCode(pageId) {
  return String.raw`
(async () => {
  const ACRONYMS = new Set([
    'HRIS','HR','HQ','API','IT','UI','UX','ID','CRM','ERP','SSO','OKR','KPI',
    'NDA','PTO','CTR','SLA','KYC','AML','PDF','CSV','PIN','OTP','SMS','FAQ',
    'TOS','VAT','TAX','URL','iOS','macOS','AM','PM','T&A','TA',
  ]);
  const BRAND_FIXES = [
    // Add project-specific brand casing overrides here, e.g. [/mybrand/gi, 'MyBrand'],
  ];
  function applyBrandFixes(text) {
    let t = text;
    for (const [re, fix] of BRAND_FIXES) t = t.replace(re, fix);
    return t;
  }
  function isAcronym(w) {
    const c = w.replace(/[^a-zA-Z]/g, '');
    if (ACRONYMS.has(c)) return true;
    if (ACRONYMS.has(c.toUpperCase())) return true;  // case-insensitive (am → AM)
    if (/^[A-Z]{2}/.test(w)) return true;            // two leading caps = likely acronym
    return false;
  }
  function toSC(text) {
    return text.split('\n').map(line => {
      if (!line) return line;
      const tokens = [];
      let cur = '';
      for (const ch of line) {
        if (/[a-zA-Z''']/.test(ch)) { cur += ch; }
        else { if (cur) { tokens.push({t:'w',v:cur}); cur=''; } tokens.push({t:'s',v:ch}); }
      }
      if (cur) tokens.push({t:'w',v:cur});
      let capNext = true, afterDot = false, digitBeforeWord = false;
      return tokens.map(tok => {
        if (tok.t === 's') {
          if (capNext && /\d/.test(tok.v)) digitBeforeWord = true;
          if (/[.!?]/.test(tok.v)) { afterDot = true; }
          else if (afterDot && /\s/.test(tok.v)) { capNext = true; afterDot = false; digitBeforeWord = false; }
          else if (!/\s/.test(tok.v)) { afterDot = false; }
          return tok.v;
        }
        const w = tok.v;
        if (w === 'I' || /^I[''']/.test(w)) { capNext = false; afterDot = false; digitBeforeWord = false; return w; }
        if (isAcronym(w)) { capNext = false; afterDot = false; digitBeforeWord = false; return w; }
        if (capNext) {
          const result = digitBeforeWord ? w.toLowerCase() : w[0].toUpperCase() + w.slice(1).toLowerCase();
          capNext = false; afterDot = false; digitBeforeWord = false;
          return result;
        }
        digitBeforeWord = false;
        return w.toLowerCase();
      }).join('');
    }).join('\n');
  }
  const isAddress = t => /^\d+\s+[A-Z]/.test(t);

  const page = figma.root.children.find(p => p.id === '` + pageId + String.raw`');
  if (!page) return { totalApplied: 0, totalFailed: 0, fontLoadErrors: [], samples: [] };

  const changes = [], fontSet = new Set();
  for (const n of page.findAll(nd => nd.type === 'TEXT')) {
    const orig = n.characters;
    if (!orig || !/[a-zA-Z]/.test(orig) || isAddress(orig)) continue;
    const proposed = applyBrandFixes(toSC(orig));
    if (proposed === orig) continue;
    changes.push({ n, orig, proposed });
    if (n.fontName !== figma.mixed) {
      fontSet.add(JSON.stringify(n.fontName));
    } else {
      try {
        for (let i = 0; i < orig.length; i++) {
          const fn = n.getRangeFontName(i, i + 1);
          if (fn !== figma.mixed) fontSet.add(JSON.stringify(fn));
        }
      } catch(_) {}
    }
  }

  const loadErrors = [];
  for (const fj of fontSet) {
    try { await figma.loadFontAsync(JSON.parse(fj)); }
    catch(e) { loadErrors.push(fj + ': ' + e.message); }
  }

  let applied = 0, failed = 0;
  const samples = [];
  for (const { n, orig, proposed } of changes) {
    try {
      n.characters = proposed;
      applied++;
      if (samples.length < 8)
        samples.push('"' + orig.substring(0,50) + '" → "' + proposed.substring(0,50) + '"');
    } catch(e) {
      failed++;
      samples.push('FAIL "' + orig.substring(0,50) + '": ' + e.message);
    }
  }
  return { totalApplied: applied, totalFailed: failed, fontLoadErrors: loadErrors, samples };
})()
`;
}

// ─── Foundational Operations ──────────────────────────────────────────────────

const foundationStyleFields = {
  Paint: ['paints'],
  Text: [
    'fontName', 'fontSize', 'letterSpacing', 'lineHeight', 'leadingTrim',
    'paragraphIndent', 'paragraphSpacing', 'textWrapStyle', 'listSpacing',
    'hangingPunctuation', 'hangingList', 'textCase', 'textDecoration',
    'textDecorationStyle', 'textDecorationColor', 'textDecorationOffset',
    'textDecorationThickness', 'textDecorationSkipInk',
  ],
  Effect: ['effects'],
  Grid: ['layoutGrids'],
};

async function readFoundations(styleFields) {
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  const variables = await figma.variables.getLocalVariablesAsync();
  const styles = [];
  for (const [kind, fields] of Object.entries(styleFields)) {
    for (const style of await figma['getLocal' + kind + 'StylesAsync']()) {
      styles.push({
        id: style.id, kind, name: style.name, description: style.description,
        documentationLinks: style.documentationLinks,
        properties: Object.fromEntries(fields.map(field => [field, style[field]])),
        textBindings: kind === 'Text' ? (style.boundVariables || {}) : undefined,
      });
    }
  }
  const animationStyles = figma.getLocalCustomAnimationStylesAsync
    ? await figma.getLocalCustomAnimationStylesAsync() : [];
  return {
    collections: collections.map(collection => ({
      id: collection.id, name: collection.name, modes: collection.modes,
      defaultModeId: collection.defaultModeId, isExtension: collection.isExtension,
      hiddenFromPublishing: collection.hiddenFromPublishing, variableIds: collection.variableIds,
    })),
    variables: variables.map(variable => ({
      id: variable.id, collectionId: variable.variableCollectionId, name: variable.name,
      type: variable.resolvedType, description: variable.description, scopes: variable.scopes,
      hiddenFromPublishing: variable.hiddenFromPublishing, codeSyntax: variable.codeSyntax,
      values: variable.valuesByMode,
    })),
    styles,
    animationCount: animationStyles.length,
  };
}

async function copyFoundationCollections(sources) {
  const existing = await figma.variables.getLocalVariableCollectionsAsync();
  return sources.map(source => {
    const collection = existing.find(item => item.name === source.name)
      || figma.variables.createVariableCollection(source.name);
    for (const [index, mode] of source.modes.entries()) {
      const current = collection.modes[index];
      if (!current) collection.addMode(mode.name);
      else if (current.name !== mode.name) collection.renameMode(current.modeId, mode.name);
    }
    collection.hiddenFromPublishing = source.hiddenFromPublishing;
    return { sourceId: source.id, id: collection.id, modes: collection.modes };
  });
}

async function copyFoundationVariables(rows) {
  const result = [];
  for (const row of rows) {
    const { source, id, collectionId, values } = row;
    const variable = id
      ? await figma.variables.getVariableByIdAsync(id)
      : figma.variables.createVariable(
        source.name, await figma.variables.getVariableCollectionByIdAsync(collectionId), source.type,
      );
    variable.description = source.description;
    variable.scopes = source.scopes;
    variable.hiddenFromPublishing = source.hiddenFromPublishing;
    for (const [platform, syntax] of Object.entries(source.codeSyntax)) {
      variable.setVariableCodeSyntax(platform, syntax);
    }
    for (const platform of Object.keys(variable.codeSyntax)) {
      if (!(platform in source.codeSyntax)) variable.removeVariableCodeSyntax(platform);
    }
    for (const [mode, value] of Object.entries(values)) variable.setValueForMode(mode, value);
    result.push(variable.id);
  }
  return result;
}

async function copyFoundationAliases(rows) {
  for (const { id, values } of rows) {
    const variable = await figma.variables.getVariableByIdAsync(id);
    for (const [mode, alias] of Object.entries(values)) variable.setValueForMode(mode, alias);
  }
  return rows.length;
}

async function copyFoundationStyles(rows) {
  const ids = [];
  for (const row of rows) {
    const { id, source } = row;
    const style = id ? await figma.getStyleByIdAsync(id) : figma['create' + source.kind + 'Style']();
    style.name = source.name;
    style.description = source.description;
    if (source.documentationLinks !== undefined) style.documentationLinks = source.documentationLinks;
    if (source.kind === 'Text') {
      for (const field of Object.keys(style.boundVariables || {})) style.setBoundVariable(field, null);
    }
    for (const [field, value] of Object.entries(source.properties)) {
      if (value !== null) style[field] = value;
    }
    for (const [field, alias] of Object.entries(source.textBindings || {})) {
      style.setBoundVariable(field, await figma.variables.getVariableByIdAsync(alias.id));
    }
    ids.push(style.id);
  }
  return ids;
}

function remapFoundationAliases(value, ids) {
  if (Array.isArray(value)) return value.map(item => remapFoundationAliases(item, ids));
  if (!value || typeof value !== 'object') return value;
  if (value.type === 'VARIABLE_ALIAS') {
    if (!ids.has(value.id)) throw new Error('Unmapped variable alias ' + value.id);
    return { ...value, id: ids.get(value.id) };
  }
  if (value.imageHash) throw new Error('Image-backed styles require moving image assets.');
  return Object.fromEntries(Object.entries(value)
    .map(([key, item]) => [key, remapFoundationAliases(item, ids)]));
}

function compareFoundations(actual, expected, label) {
  const sort = value => {
    if (Array.isArray(value)) return value.map(sort);
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, sort(value[key])]));
  };
  if (JSON.stringify(sort(actual)) !== JSON.stringify(sort(expected))) {
    throw new Error('Readback mismatch for ' + label + '\nExpected '
      + JSON.stringify(expected) + '\nActual ' + JSON.stringify(actual));
  }
}

async function copyFoundations(sourceKey, batchSizeArg = '25', delayArg = '3000') {
  const targetKey = targetFileKey;
  sourceKey = sourceKey && lib.toFileKey(sourceKey);
  const batchSize = Number(batchSizeArg);
  const delay = Number(delayArg);
  if (!sourceKey || !targetKey || sourceKey === targetKey) {
    throw new Error('Specify distinct source and destination file keys.');
  }
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 50
    || !Number.isSafeInteger(delay) || delay < 2000) {
    throw new Error('Specify a batch size from 1 to 50 and a delay of at least 2000 ms.');
  }

  const files = await lib.sendCommand('list_connected_files', {}, { timeoutMs: 10000 });
  for (const key of [sourceKey, targetKey]) {
    if (!files.some(file => file.fileKey === key && file.editorType === 'figma')) {
      throw new Error('Open the Figlink plugin in Design file ' + key);
    }
  }

  const execute = (key, fn, ...params) => lib.sendCommand('figma_execute', {
    code: '(' + fn.toString() + ')(...' + JSON.stringify(params) + ')',
  }, { fileKey: key, timeoutMs: 120000 });
  const read = key => execute(key, readFoundations, foundationStyleFields);
  const source = await read(sourceKey);
  const target = await read(targetKey);
  if (source.animationCount || source.collections.some(collection => collection.isExtension)) {
    throw new Error('The source includes extended collections or animation styles.');
  }

  const sourceVars = new Map(source.variables.map(variable => [variable.id, variable]));
  const sourceVarsInOrder = source.collections.flatMap(collection =>
    collection.variableIds.map(id => sourceVars.get(id)));
  const identity = new Map(source.variables.map(variable => [variable.id, variable.id]));
  const pair = (left, right) => JSON.stringify([left, right]);
  const unique = (items, key) => {
    const map = new Map();
    for (const item of items) {
      const name = key(item);
      if (map.has(name)) throw new Error('Ambiguous foundation name ' + name);
      map.set(name, item);
    }
    return map;
  };
  const collectionKey = collection => collection.name;
  const variableKey = variable => pair(variable.collectionId, variable.name);
  const styleKey = style => pair(style.kind, style.name);
  const targetCollections = unique(target.collections, collectionKey);
  const targetVars = unique(target.variables, variableKey);
  const targetStyles = unique(target.styles, styleKey);
  unique(source.collections, collectionKey);
  unique(source.variables, variableKey);
  unique(source.styles, styleKey);
  for (const collection of source.collections) {
    if (collection.defaultModeId !== collection.modes[0].modeId) {
      throw new Error('Unexpected default mode in ' + collection.name);
    }
    const existing = targetCollections.get(collection.name);
    if (existing && (existing.isExtension || existing.modes.length > collection.modes.length
      || existing.modes.some((mode, index) => mode.name !== collection.modes[index].name
        && !(index === 0 && existing.modes.length === 1 && mode.name === 'Mode 1')))) {
      throw new Error('Existing collection has conflicting modes: ' + collection.name);
    }
    for (const id of collection.variableIds) {
      const variable = sourceVars.get(id);
      const match = existing && targetVars.get(pair(existing.id, variable.name));
      if (match && match.type !== variable.type) throw new Error('Existing variable type differs: ' + variable.name);
      remapFoundationAliases(variable.values, identity);
    }
  }
  for (const style of source.styles) {
    remapFoundationAliases(style.properties, identity);
    remapFoundationAliases(style.textBindings, identity);
  }
  const fonts = [...new Map(source.styles.filter(style => style.kind === 'Text')
    .map(style => [JSON.stringify(style.properties.fontName), style.properties.fontName])).values()];
  await execute(targetKey, async fonts => {
    await Promise.all(fonts.map(font => figma.loadFontAsync(font)));
    return fonts.length;
  }, fonts);

  const report = (label, done, total) => console.log(label + ': ' + done + '/' + total);
  let wrote = false;
  async function batches(label, fn, rows, record) {
    for (let offset = 0; offset < rows.length; offset += batchSize) {
      if (wrote) await new Promise(resolve => setTimeout(resolve, delay));
      const batch = rows.slice(offset, offset + batchSize);
      const result = await execute(targetKey, fn, batch);
      if (record) record(batch, result);
      wrote = true;
      report(label, offset + batch.length, rows.length);
    }
  }

  console.log('Found ' + source.collections.length + ' collections, ' + source.variables.length
    + ' variables and ' + source.styles.length + ' styles. Batch size ' + batchSize
    + ', delay ' + delay + ' ms.');
  const collections = new Map();
  await batches('Collections', copyFoundationCollections, source.collections, (_, result) => {
    for (const collection of result) collections.set(collection.sourceId, collection);
  });
  const mapModes = (variable, select) => {
    const newModes = collections.get(variable.collectionId).modes;
    const oldModes = source.collections.find(collection => collection.id === variable.collectionId).modes;
    return Object.fromEntries(oldModes.flatMap((mode, index) => {
      const value = variable.values[mode.modeId];
      return select(value) ? [[newModes[index].modeId, value]] : [];
    }));
  };
  const isAlias = value => value?.type === 'VARIABLE_ALIAS';
  const variableIds = new Map();
  await batches('Variables', copyFoundationVariables, sourceVarsInOrder.map(variable => {
    const collectionId = collections.get(variable.collectionId).id;
    return {
      source: { ...variable, values: undefined }, collectionId,
      id: targetVars.get(pair(collectionId, variable.name))?.id,
      values: mapModes(variable, value => value !== undefined && !isAlias(value)),
    };
  }), (rows, ids) => rows.forEach(({ source }, index) => variableIds.set(source.id, ids[index])));
  await batches('Aliases', copyFoundationAliases, sourceVarsInOrder.flatMap(variable => {
    const values = remapFoundationAliases(mapModes(variable, isAlias), variableIds);
    return Object.keys(values).length ? [{ id: variableIds.get(variable.id), values }] : [];
  }));

  const styles = source.styles.map(style => ({
    id: targetStyles.get(styleKey(style))?.id,
    source: {
      ...style,
      properties: remapFoundationAliases(style.properties, variableIds),
      textBindings: remapFoundationAliases(style.textBindings, variableIds),
    },
  }));
  await batches('Styles', copyFoundationStyles, styles, (rows, ids) => {
    rows.forEach((row, index) => { row.id = ids[index]; });
  });

  if (wrote) await new Promise(resolve => setTimeout(resolve, delay));
  const result = await read(targetKey);
  const resultCollections = new Map(result.collections.map(collection => [collection.id, collection]));
  const resultVars = new Map(result.variables.map(variable => [variable.id, variable]));
  const resultStyles = new Map(result.styles.map(style => [style.id, style]));
  for (const collection of source.collections) {
    const mapped = collections.get(collection.id);
    const actual = resultCollections.get(mapped.id);
    const expected = {
      ...collection, id: mapped.id, modes: mapped.modes, defaultModeId: mapped.modes[0].modeId,
      variableIds: collection.variableIds.map(id => variableIds.get(id)),
    };
    const ids = new Set(expected.variableIds);
    compareFoundations({ ...actual, variableIds: actual.variableIds.filter(id => ids.has(id)) },
      expected, collection.name);
  }
  for (const variable of source.variables) {
    const id = variableIds.get(variable.id);
    compareFoundations(resultVars.get(id), {
      ...variable, id, collectionId: collections.get(variable.collectionId).id,
      values: remapFoundationAliases(mapModes(variable, value => value !== undefined), variableIds),
    }, variable.name);
  }
  for (const row of styles) {
    compareFoundations(resultStyles.get(row.id), { ...row.source, id: row.id }, row.source.name);
  }
  console.log('Verified ' + source.collections.length + ' collections, ' + source.variables.length
    + ' variables and ' + source.styles.length + ' styles against the source.');
}


const operations = {
  /**
   * Expand all live vector strokes in an Outline catalog in paced batches.
   * Usage: --file <fileKey> expand_outline_catalog_strokes <sectionId>
   */
  expand_outline_catalog_strokes: async (sectionId) => {
    if (!targetFileKey || !sectionId) throw new Error('Provide --file and an Outline section ID.');
    const limit = 24;
    const delayMs = 2000;
    const catalog = await runIconBatch(async (sectionId, alphabet) => {
      const section = await figma.getNodeByIdAsync(sectionId);
      if (section?.type !== 'SECTION' || section.getPluginData('filled-icon-catalog') ||
          section.children.filter(node => /^[A-Z]$/.test(node.name)).map(node => node.name).join('') !== alphabet ||
          section.children.some(node => node.type !== 'FRAME' || node.getPluginData('filled-icon-catalog'))) {
        throw new Error('Expected the Outline catalog section and its A–Z frames.');
      }
      const components = section.children.flatMap(frame => frame.children);
      if (components.some(node => node.type !== 'COMPONENT' || node.width !== 24 || node.height !== 24)) {
        throw new Error('Expected 24 × 24 icon components.');
      }
      return {
        total: components.length,
        icons: components.filter(node => node.findOne(layer => Array.isArray(layer.strokes) && layer.strokes.length))
          .map(node => [node.id, node.name])
      };
    }, sectionId, iconAlphabet);

    let expanded = 0;
    for (let offset = 0; offset < catalog.icons.length; offset += limit) {
      if (offset > 0) await new Promise(resolve => setTimeout(resolve, delayMs));
      const items = catalog.icons.slice(offset, offset + limit);
      const result = await runIconBatch(async (sectionId, items) => {
        const stroke = node => Array.isArray(node.strokes) && node.strokes.length > 0;
        const result = { icons: 0, strokes: 0 };
        for (const [id, name] of items) {
          const icon = await figma.getNodeByIdAsync(id);
          if (icon?.type !== 'COMPONENT' || icon.name !== name || icon.parent?.parent?.id !== sectionId) {
            throw new Error('Unexpected icon: ' + name);
          }
          const paths = icon.findAll(stroke);
          if (!paths.length) continue;

          const groups = [...new Set(paths.map(layer => layer.parent).filter(parent => parent.id !== icon.id))];
          if (paths.some(layer => layer.type !== 'VECTOR' || layer.isMask || layer.fills.length ||
              layer.effects.length || !layer.visible || layer.opacity !== 1) ||
              groups.some(group => group.type !== 'GROUP' || group.parent.id !== icon.id ||
                !group.visible || group.opacity !== 1 || group.isMask || group.effects.length ||
                group.children.some(layer => !paths.includes(layer)))) {
            throw new Error('Unrecognized stroke structure: ' + name);
          }

          const box = icon.absoluteBoundingBox;
          const staged = [];
          try {
            for (const original of paths) {
              const helper = original.clone();
              try {
                const [[a, b, x], [c, d, y]] = original.absoluteTransform;
                figma.currentPage.appendChild(helper);
                helper.relativeTransform = [[a, b, x - box.x], [c, d, y - box.y]];
                const expected = helper.absoluteRenderBounds;
                const outline = helper.outlineStroke();
                if (outline) staged.push({ original, outline, transform: outline.absoluteTransform });
                const actual = outline?.absoluteRenderBounds;
                if (!outline || outline.type !== 'VECTOR' || stroke(outline) || !outline.fills.length ||
                    !expected || !actual ||
                    ['x', 'y', 'width', 'height'].some(key => Math.abs(actual[key] - expected[key]) > 0.12)) {
                  throw new Error('Outline geometry differs: ' + name + ' / ' + original.id);
                }
              } finally {
                if (!helper.removed) helper.remove();
              }
            }
            for (const { original, outline, transform } of staged) {
              const sibling = original.parent.id === icon.id ? original : original.parent;
              icon.insertChild(icon.children.indexOf(sibling), outline);
              outline.relativeTransform = transform;
              outline.name = original.name;
              if (original.parent.id === icon.id) outline.constraints = original.constraints;
            }
          } catch (error) {
            for (const { outline } of staged) if (!outline.removed) outline.remove();
            throw error;
          }
          for (const layer of paths) if (!layer.removed) layer.remove();
          for (const group of groups) if (!group.removed && !group.children.length) group.remove();
          if (icon.findOne(stroke) || icon.width !== 24 || icon.height !== 24) {
            throw new Error('Stroke expansion verification failed: ' + name);
          }
          result.icons++;
          result.strokes += paths.length;
        }
        return result;
      }, sectionId, items);
      expanded += result.strokes;
      console.log(Math.min(offset + limit, catalog.icons.length) + '/' + catalog.icons.length +
        ' icons checked. Expanded ' + result.strokes + ' strokes in ' + result.icons + ' icons.');
    }
    console.log(JSON.stringify({ components: catalog.total, changed: catalog.icons.length, expanded }));
  },
  // Usage: --file <destination> copy_foundations <source> [batchSize] [delayMs]
  copy_foundations: copyFoundations,

  /**
   * Import a pack's outline SVGs as editable artwork in A–Z wrapping frames.
   * Usage: node tools/bulk-operations.js --file <fileKey> import_outline_icons <packDir> <pageId> [maxWidth=1000]
   */
  import_outline_icons: async (packDir, pageId, widthArg = '1000') => {
    const width = Number(widthArg);
    if (!targetFileKey || !packDir || !pageId || !Number.isInteger(width) || width < 1) {
      throw new Error('Usage: --file <fileKey> import_outline_icons <packDir> <pageId> [maxWidth=1000]');
    }

    const { groups, count, fingerprint: catalog } = readIconPack(packDir, 'outline', [1, width]);
    const marker = 'outline-icon-catalog';

    const existing = await runIconBatch(async (pageId, marker, catalog) => {
      const page = await figma.getNodeByIdAsync(pageId);
      if (page?.type !== 'PAGE') throw new Error('Page not found: ' + pageId);
      await page.loadAsync();
      const frames = page.children.filter(node => node.getPluginData(marker));
      if (frames.some(frame => frame.getPluginData(marker) !== catalog)) {
        throw new Error('This page already has a catalog from a different source or width.');
      }
      return frames.map(frame => frame.name);
    }, pageId, marker, catalog);

    const frames = [];
    for (const letter of iconAlphabet) {
      const icons = groups[letter];
      // Completed letters can be checked without sending the SVG markup again.
      const artwork = existing.includes(letter) ? null : icons;
      const result = await runIconBatch(async (pageId, marker, catalog, width, letter, names, artwork, previousId) => {
        const page = await figma.getNodeByIdAsync(pageId);
        await page.loadAsync();
        const previous = previousId ? await figma.getNodeByIdAsync(previousId) : null;
        const matches = page.children.filter(node => node.name === letter && node.getPluginData(marker) === catalog);
        if (matches.length > 1) throw new Error('Duplicate catalog frames for ' + letter);

        function check(frame, imported) {
          if (frame.type !== 'FRAME' || frame.layoutMode !== 'HORIZONTAL' || frame.layoutWrap !== 'WRAP' ||
              frame.width > width || frame.maxWidth !== width || frame.layoutSizingVertical !== 'HUG' ||
              frame.children.length !== names.length) {
            throw new Error('Unexpected frame layout or icon count for ' + letter + ': ' +
              JSON.stringify({ type: frame.type, layout: frame.layoutMode, wrap: frame.layoutWrap,
                width: frame.width, maxWidth: frame.maxWidth, heightSizing: frame.layoutSizingVertical,
                count: frame.children.length, expectedCount: names.length }));
          }
          const rows = new Set();
          for (const [index, icon] of frame.children.entries()) {
            if (icon.name !== names[index] || icon.type !== 'FRAME' || !icon.children.length ||
                icon.x < 0 || icon.x + icon.width > frame.width + 0.01) {
              throw new Error('Unexpected icon name, artwork or placement for ' + names[index] + ': ' +
                JSON.stringify({ name: icon.name, type: icon.type, children: icon.children?.length,
                  x: icon.x, width: icon.width, frameWidth: frame.width }));
            }
            rows.add(icon.y);
          }
          return { id: frame.id, letter, count: names.length, rows: rows.size, imported };
        }

        if (matches[0]) return check(matches[0], false);
        if (!artwork) throw new Error('Frame ' + letter + ' was removed during import. Run the command again.');
        const x = previous ? previous.x : Math.max(0, ...page.children.map(node => node.x + node.width + 120));
        const y = previous ? previous.y + previous.height + 64 : 0;
        const frame = figma.createFrame();
        try {
          page.appendChild(frame);
          frame.name = letter;
          frame.x = x;
          frame.y = y;
          frame.fills = [];
          frame.clipsContent = false;
          for (const [name, svg] of artwork) {
            try {
              const icon = figma.createNodeFromSvg(svg);
              frame.appendChild(icon);
              icon.name = name;
            } catch (error) {
              throw new Error(name + '.svg: ' + error.message);
            }
          }
          frame.layoutMode = 'HORIZONTAL';
          frame.paddingTop = frame.paddingBottom = 16;
          frame.paddingLeft = frame.paddingRight = 16;
          frame.itemSpacing = 12;
          frame.layoutWrap = 'WRAP';
          frame.counterAxisSpacing = 12;
          frame.layoutSizingHorizontal = 'FIXED';
          frame.resizeWithoutConstraints(width, frame.height);
          frame.maxWidth = width;
          frame.layoutSizingVertical = 'HUG';
          const result = check(frame, true);
          frame.setPluginData(marker, catalog);
          return result;
        } catch (error) {
          frame.remove();
          throw error;
        }
      }, pageId, marker, catalog, width, letter, icons.map(([name]) => name), artwork, frames.at(-1)?.id);
      frames.push(result);
      console.log(letter + ': ' + result.count + ' icons, ' + result.rows + ' rows (' +
        (result.imported ? 'imported' : 'already on canvas') + ')');
    }
    console.log(JSON.stringify({ pageId, width, icons: count, frames }));
  },

  /**
   * Add a Filled component catalog beside its Outline reference section.
   * Usage: node tools/bulk-operations.js --file <fileKey> import_filled_icons <packDir> <outlineSectionId>
   */
  import_filled_icons: async (packDir, outlineSectionId) => {
    if (!targetFileKey || !packDir || !outlineSectionId) {
      throw new Error('Usage: --file <fileKey> import_filled_icons <packDir> <outlineSectionId>');
    }
    const { groups, count, fingerprint } = readIconPack(packDir, 'filled', [1, outlineSectionId]);
    const marker = 'filled-icon-catalog';
    const target = await runIconBatch(async (outlineId, alphabet, marker, fingerprint) => {
      const outline = await figma.getNodeByIdAsync(outlineId);
      if (outline?.type !== 'SECTION' || outline.parent?.type !== 'PAGE') {
        throw new Error('Expected a top-level Outline section: ' + outlineId);
      }
      const page = outline.parent;
      await page.loadAsync();
      const reference = outline.children;
      if (reference.map(node => node.name).join('') !== alphabet ||
          reference.some(node => node.type !== 'FRAME' || node.layoutMode !== 'HORIZONTAL' || node.layoutWrap !== 'WRAP')) {
        throw new Error('Expected the Outline section to contain A–Z horizontal wrapping frames.');
      }

      const matches = page.children.filter(node => node.name === 'Filled' || node.getPluginData(marker));
      let section = matches[0];
      if (matches.length > 1 || (section && (section.type !== 'SECTION' || section.getPluginData(marker) !== fingerprint))) {
        throw new Error('This page already has a Filled catalog from a different source or an unrelated Filled section.');
      }
      if (!section) {
        const x = Math.max(...page.children.map(node => node.x + node.width)) + 128;
        section = figma.createSection();
        try {
          page.appendChild(section);
          section.name = 'Filled';
          section.fills = outline.fills;
          section.resizeWithoutConstraints(outline.width, outline.height);
          section.x = x;
          section.y = outline.y;
          section.setPluginData(marker, fingerprint);
        } catch (error) {
          section.remove();
          throw error;
        }
      }
      const existing = section.children.map(node => node.name);
      if (existing.join('') !== alphabet.slice(0, existing.length) ||
          section.children.some(node => node.getPluginData(marker) !== fingerprint)) {
        throw new Error('Filled section contains unexpected frames.');
      }
      return {
        id: section.id,
        existing,
        width: outline.width,
        bottom: outline.height - reference.at(-1).y - reference.at(-1).height,
        letters: reference.map((node, index) => ({
          id: node.id,
          gap: index ? node.y - reference[index - 1].y - reference[index - 1].height : node.y,
        })),
      };
    }, outlineSectionId, iconAlphabet, marker, fingerprint);

    const frames = [];
    for (const [index, letter] of [...iconAlphabet].entries()) {
      const icons = groups[letter];
      const names = icons.map(([name]) => name);
      const artwork = target.existing.includes(letter) ? null : icons;
      const reference = target.letters[index];
      const result = await runIconBatch(async (sectionId, referenceId, marker, fingerprint, letter, names, artwork, gap, previousId) => {
        const section = await figma.getNodeByIdAsync(sectionId);
        const reference = await figma.getNodeByIdAsync(referenceId);
        const previous = previousId ? await figma.getNodeByIdAsync(previousId) : null;
        const matching = section.children.filter(node => node.name === letter);
        if (matching.length > 1 || matching.some(node => node.getPluginData(marker) !== fingerprint)) {
          throw new Error('Conflicting Filled frame: ' + letter);
        }
        const y = previous ? previous.y + previous.height + gap : gap;

        function verify(frame, imported) {
          if (frame.layoutMode !== 'HORIZONTAL' || frame.layoutWrap !== 'WRAP' ||
              Math.abs(frame.width - reference.width) > 0.01 || frame.maxWidth !== reference.maxWidth ||
              Math.abs(frame.x - reference.x) > 0.01 || Math.abs(frame.y - y) > 0.01 ||
              frame.children.length !== names.length ||
              JSON.stringify(frame.fills) !== JSON.stringify(reference.fills)) {
            throw new Error('Unexpected layout, background, position or icon count for ' + letter);
          }
          const rows = new Set();
          for (const [i, icon] of frame.children.entries()) {
            if (icon.type !== 'COMPONENT' || icon.name !== names[i] || !icon.children.length ||
                icon.width !== 24 || icon.height !== 24 || icon.x < 0 || icon.x + icon.width > frame.width + 0.01 ||
                icon.y < 0 || icon.y + icon.height > frame.height + 0.01) {
              throw new Error('Unexpected component artwork or geometry: ' + names[i]);
            }
            rows.add(icon.y);
          }
          return { id: frame.id, letter, count: names.length, rows: rows.size, imported };
        }

        if (matching.length) return verify(matching[0], false);
        if (!artwork) throw new Error('Frame ' + letter + ' was removed during import. Run the command again.');
        const frame = figma.createFrame();
        try {
          section.appendChild(frame);
          frame.name = letter;
          frame.x = reference.x;
          frame.y = y;
          frame.fills = reference.fills;
          frame.clipsContent = reference.clipsContent;
          for (const [name, svg] of artwork) {
            try {
              const icon = figma.createNodeFromSvg(svg);
              frame.appendChild(icon);
              const component = figma.createComponentFromNode(icon);
              component.name = name;
            } catch (error) {
              throw new Error(name + '.svg: ' + error.message);
            }
          }
          frame.layoutMode = 'HORIZONTAL';
          frame.paddingTop = reference.paddingTop;
          frame.paddingBottom = reference.paddingBottom;
          frame.paddingLeft = reference.paddingLeft;
          frame.paddingRight = reference.paddingRight;
          frame.itemSpacing = reference.itemSpacing;
          frame.layoutWrap = 'WRAP';
          frame.counterAxisSpacing = reference.counterAxisSpacing;
          frame.primaryAxisAlignItems = reference.primaryAxisAlignItems;
          frame.counterAxisAlignItems = reference.counterAxisAlignItems;
          frame.counterAxisAlignContent = reference.counterAxisAlignContent;
          frame.layoutSizingHorizontal = 'FIXED';
          frame.resizeWithoutConstraints(reference.width, frame.height);
          frame.maxWidth = reference.maxWidth;
          frame.layoutSizingVertical = 'HUG';
          const verified = verify(frame, true);
          frame.setPluginData(marker, fingerprint);
          return verified;
        } catch (error) {
          frame.remove();
          throw error;
        }
      }, target.id, reference.id, marker, fingerprint, letter, names, artwork, reference.gap, frames.at(-1)?.id);
      frames.push(result);
      console.log(letter + ': ' + result.count + ' components, ' + result.rows + ' rows (' +
        (result.imported ? 'imported' : 'already on canvas') + ')');
    }

    const verification = await runIconBatch(async (id, alphabet, width, bottom, marker, fingerprint, count) => {
      const section = await figma.getNodeByIdAsync(id);
      if (section.children.map(frame => frame.name).join('') !== alphabet ||
          section.children.reduce((total, frame) => total + frame.children.length, 0) !== count ||
          section.children.some(frame => frame.getPluginData(marker) !== fingerprint)) {
        throw new Error('Unexpected final Filled catalog inventory.');
      }
      const last = section.children.at(-1);
      const height = last.y + last.height + bottom;
      if (section.width !== width || section.height !== height) section.resizeWithoutConstraints(width, height);
      return { pageId: section.parent.id, sectionId: section.id, width: section.width, height: section.height };
    }, target.id, iconAlphabet, target.width, target.bottom, marker, fingerprint, count);
    console.log(JSON.stringify({ ...verification, icons: count, frames }));
  },

  /**
   * Audit heavy strokes and replace artwork using supplied, corrected 24 px SVGs.
   * Usage: node tools/bulk-operations.js --file <fileKey> repair_outline_catalog <sectionId> [replacements.json] [--dry-run] [--letter A] [--only-replacements]
   */
  repair_outline_catalog: async (sectionId, ...args) => {
    const letter = lib.takeFlag(args, '--letter');
    const dryRun = args.includes('--dry-run');
    const onlyReplacements = args.includes('--only-replacements');
    const paths = args.filter(arg => arg !== '--dry-run' && arg !== '--only-replacements');
    if (!targetFileKey || !sectionId || paths.length > 1 || paths.some(arg => arg.startsWith('--')) ||
        (letter && !/^[A-Z]$/.test(letter)) || ((!dryRun || onlyReplacements) && paths.length !== 1)) {
      throw new Error('Usage: repair_outline_catalog <sectionId> [replacements.json] [--dry-run] [--letter A] [--only-replacements]');
    }

    const replacements = paths.length ? JSON.parse(fs.readFileSync(paths[0], 'utf8')) : {};
    if (replacements === null || typeof replacements !== 'object' || Array.isArray(replacements)) {
      throw new Error('Expected a JSON object of icon names mapped to SVG strings.');
    }
    const entries = Object.entries(replacements).map(([name, svg]) => {
      if (typeof svg !== 'string' || !/^\s*<svg[\s>]/i.test(svg)) throw new Error('Expected SVG artwork for ' + name);
      return { name, svg, hash: createHash('sha256').update(svg).digest('hex') };
    });

    const catalog = await runIconBatch(async (id, alphabet, names) => {
      const section = await figma.getNodeByIdAsync(id);
      if (section?.type !== 'SECTION' || section.parent?.type !== 'PAGE' || section.getPluginData('filled-icon-catalog')) {
        throw new Error('Expected a top-level Outline section.');
      }
      const frames = section.children;
      if (frames.map(frame => frame.name).join('') !== alphabet ||
          frames.some(frame => frame.type !== 'FRAME' || frame.layoutMode !== 'HORIZONTAL' ||
            frame.layoutWrap !== 'WRAP' || frame.getPluginData('filled-icon-catalog'))) {
        throw new Error('Expected A–Z horizontal wrapping frames in the Outline section.');
      }
      const icons = new Map();
      for (const frame of frames) for (const icon of frame.children) {
        if (icon.type !== 'COMPONENT' || icon.width !== 24 || icon.height !== 24) {
          throw new Error('Expected a 24 × 24 main component: ' + icon.name);
        }
        if (icons.has(icon.name)) throw new Error('Duplicate catalog name: ' + icon.name);
        icons.set(icon.name, frame.name);
      }
      for (const name of names) if (!icons.has(name)) throw new Error('Replacement has no matching component: ' + name);
      return { frames: frames.map(frame => ({ id: frame.id, name: frame.name })),
        homes: names.map(name => [name, icons.get(name)]), count: icons.size };
    }, sectionId, iconAlphabet, entries.map(entry => entry.name));

    const homes = new Map(catalog.homes);
    const stats = [];
    for (const frame of catalog.frames.filter(item => !letter || item.name === letter)) {
      const changes = entries.filter(entry => homes.get(entry.name) === frame.name);
      const result = await runIconBatch(async (id, sectionId, changes, dryRun, onlyReplacements) => {
        const frame = await figma.getNodeByIdAsync(id);
        if (frame?.type !== 'FRAME' || frame.parent?.id !== sectionId) throw new Error('Outline frame moved: ' + id);
        const originalIds = frame.children.map(icon => icon.id).join(',');
        const wanted = new Map(changes.map(entry => [entry.name, entry]));
        const redrawMarker = 'outline-artwork-sha256';
        const visibleStroke = node => Array.isArray(node.strokes) && node.strokes.some(paint =>
          paint.visible !== false && paint.opacity !== 0);
        const heavy = node => node.type === 'VECTOR' && node.visible && node.opacity > 0 &&
          visibleStroke(node) && node.strokeWeight >= 1.98 && node.strokeWeight <= 2.02;

        function redraw(icon, entry) {
          const oldArtwork = [...icon.children];
          const source = figma.createNodeFromSvg(entry.svg);
          source.x = 0;
          source.y = 0;
          source.clipsContent = false;
          const staged = [];
          try {
            if (source.width !== 24 || source.height !== 24) throw new Error('Replacement SVG must be 24 × 24.');
            const layers = source.findAll(node => node.type === 'VECTOR');
            if (layers.some(layer => layer.isMask || layer.effects.length) ||
                source.findOne(node => node.type === 'GROUP' && node.opacity !== 1)) {
              throw new Error('Replacement contains masks, effects, or group opacity.');
            }
            for (const layer of layers) {
              if (!layer.visible || layer.opacity === 0) continue;
              const transform = layer.absoluteTransform;
              if (Array.isArray(layer.fills) && layer.fills.some(paint => paint.visible !== false && paint.opacity !== 0)) {
                const fill = layer.clone();
                staged.push(fill);
                figma.currentPage.appendChild(fill);
                fill.relativeTransform = transform;
                fill.strokes = [];
              }
              if (visibleStroke(layer)) {
                const helper = layer.clone();
                try {
                  // The plugin API positions the result correctly when the working
                  // vector already lives on the page in absolute coordinates.
                  figma.currentPage.appendChild(helper);
                  helper.relativeTransform = transform;
                  helper.fills = [];
                  const expected = helper.absoluteRenderBounds;
                  const outline = helper.outlineStroke();
                  if (outline) staged.push(outline);
                  const actual = outline?.absoluteRenderBounds;
                  if (!outline || outline.type !== 'VECTOR' || !outline.fills.length ||
                      visibleStroke(outline) || !expected || !actual ||
                      ['x', 'y', 'width', 'height'].some(key => Math.abs(actual[key] - expected[key]) > 0.08)) {
                    throw new Error('Expanded stroke did not match its source: ' + layer.name);
                  }
                } finally {
                  if (!helper.removed) helper.remove();
                }
              }
            }
            if (!staged.length) throw new Error('Replacement has no visible vector artwork.');
            for (const layer of staged) {
              const transform = layer.absoluteTransform;
              icon.appendChild(layer);
              layer.relativeTransform = transform;
              layer.constraints = { horizontal: 'SCALE', vertical: 'SCALE' };
            }
            icon.setPluginData(redrawMarker, entry.hash);
          } catch (error) {
            for (const layer of staged) if (!layer.removed) layer.remove();
            throw error;
          } finally {
            source.remove();
          }
          for (const layer of oldArtwork) layer.remove();
        }

        const report = { letter: frame.name, icons: frame.children.length, normalized: [], redrawn: [], alreadyRedrawn: [] };
        for (const icon of frame.children) {
          const before = [icon.id, icon.name, icon.x, icon.y, icon.width, icon.height].join(',');
          const entry = wanted.get(icon.name);
          try {
            if (entry && icon.getPluginData(redrawMarker) !== entry.hash) {
              const layers = icon.findAll(heavy).length;
              if (!dryRun) redraw(icon, entry);
              report.redrawn.push({ name: icon.name, id: icon.id, replacedHeavyLayers: layers });
            } else {
              if (entry) report.alreadyRedrawn.push(icon.name);
              const targets = onlyReplacements ? [] : icon.findAll(heavy);
              if (targets.length) {
                if (!dryRun) throw new Error('Supply a corrected SVG for this component.');
                report.normalized.push({ name: icon.name, id: icon.id, layers: targets.length });
              }
            }
          } catch (error) {
            throw new Error(icon.name + ': ' + error.message);
          }
          if ([icon.id, icon.name, icon.x, icon.y, icon.width, icon.height].join(',') !== before) {
            throw new Error('Component geometry changed: ' + icon.name);
          }
        }
        if (frame.children.map(icon => icon.id).join(',') !== originalIds) throw new Error('Component order changed: ' + frame.name);
        report.remaining = frame.findAll(heavy).length;
        if (!dryRun && !onlyReplacements && report.remaining) throw new Error('Heavy strokes remain: ' + frame.name);
        return report;
      }, frame.id, sectionId, changes, dryRun, onlyReplacements);
      stats.push(result);
      if (result.normalized.length || result.redrawn.length || result.alreadyRedrawn.length) {
        console.log(frame.name + ': ' + result.normalized.length + ' weight adjustments, ' +
          result.redrawn.length + ' artwork replacements, ' + result.alreadyRedrawn.length + ' previously replaced');
      }
    }
    console.log(JSON.stringify({ sectionId, dryRun, icons: catalog.count,
      normalized: stats.flatMap(row => row.normalized), redrawn: stats.flatMap(row => row.redrawn),
      alreadyRedrawn: stats.flatMap(row => row.alreadyRedrawn), remaining: stats.reduce((total, row) => total + row.remaining, 0) }));
  },

  /**
   * Export several nodes to image files on disk, one file per node, named after the node id.
   * Useful for: Pulling images out of Figma to attach elsewhere (docs, Notion).
   * Usage: node bulk-operations.js export_nodes <nodeIdsCsv> <outputDir> [format=PNG] [scale=2]
   * Example: node bulk-operations.js export_nodes 18:2,18:5 temp/images PNG 2
   */
  export_nodes: async (nodeIdsCsv, outputDir, format = 'PNG', scale = '2') => {
    const ids = csv(nodeIdsCsv);
    if (!ids.length || !outputDir) {
      console.error('Usage: export_nodes <nodeIdsCsv> <outputDir> [format=PNG] [scale=2]');
      process.exit(1);
    }
    fs.mkdirSync(outputDir, { recursive: true });
    const ext = format.toLowerCase() === 'jpg' ? 'jpg' : format.toLowerCase();
    let ok = 0;
    for (const id of ids) {
      try {
        const res = await send('export_node', { nodeId: id, format, scale: Number(scale) }, 120000);
        fs.writeFileSync(`${outputDir}/${id.replace(/:/g, '-')}.${ext}`, Buffer.from(res.base64, 'base64'));
        ok++;
      } catch (err) {
        console.log(`  ${id}: ${err.message}`);
      }
    }
    console.log(`Exported ${ok}/${ids.length} to ${outputDir}`);
  },

  /**
   * Bulk bind a specific property on matching nodes to a variable.
   * Useful for: Binding radius/strokes to variables globally.
   * Usage: node bulk-operations.js bind_variable <property> <variableId> [nodeTypeFilter]
   */
  bind_variable: async (property, variableId, nodeTypeFilter = 'ALL') => {
    console.log(`Binding property '${property}' to variable '${variableId}' (Filter: ${nodeTypeFilter})...`);
    const code = `
      (async () => {
        await figma.loadAllPagesAsync();
        let count = 0;
        const filter = ${JSON.stringify(nodeTypeFilter)};
        const prop = ${JSON.stringify(property)};
        const varId = ${JSON.stringify(variableId)};
        
        for (const page of figma.root.children) {
          const nodes = page.findAll(n => (filter === 'ALL' || n.type === filter) && prop in n);
          for (const n of nodes) {
            try {
              n.setBoundVariable(prop, varId);
              count++;
            } catch (e) {}
          }
        }
        return { modified: count };
      })()
    `;
    const res = await runFigmaCode(code);
    console.log('Result:', res);
  },

  /**
   * Extract unique solid fill colors from a node subtree and create COLOR variables.
   * Useful for: Building a variable palette from existing design elements.
   * Usage: node bulk-operations.js extract_fills_to_variables <nodeId> <collectionName> <variablePrefix>
   * Example: node bulk-operations.js extract_fills_to_variables 1885:1282 my-ds "color/palette/"
   */
  extract_fills_to_variables: async (nodeId, collectionName, variablePrefix) => {
    if (!nodeId || !collectionName || !variablePrefix) {
      console.error('Usage: extract_fills_to_variables <nodeId> <collectionName> <variablePrefix>');
      return;
    }
    const prefix = variablePrefix.endsWith('/') ? variablePrefix : variablePrefix + '/';
    console.log(`Extracting fill colors from node ${nodeId} → "${collectionName}" with prefix "${prefix}"...`);
    const code = `
      (async () => {
        function rgbToHex(r, g, b) {
          const toHex = v => Math.round(v * 255).toString(16).padStart(2, '0');
          return toHex(r) + toHex(g) + toHex(b);
        }
        const rootNode = figma.getNodeById(${JSON.stringify(nodeId)});
        if (!rootNode) return { error: 'Node not found' };
        const colorSet = new Set();
        function collectColors(n) {
          if (n.fills && Array.isArray(n.fills)) {
            for (const fill of n.fills) {
              if (fill.type === 'SOLID' && fill.color && fill.visible !== false)
                colorSet.add(rgbToHex(fill.color.r, fill.color.g, fill.color.b));
            }
          }
          if (n.children) for (const c of n.children) collectColors(c);
        }
        collectColors(rootNode);
        const collections = await figma.variables.getLocalVariableCollectionsAsync();
        const collection = collections.find(c => c.name === ${JSON.stringify(collectionName)});
        if (!collection) return { error: 'Collection not found' };
        const modeId = collection.modes[0]?.modeId;
        if (!modeId) return { error: 'Collection has no modes' };
        const existing = await figma.variables.getLocalVariablesAsync('COLOR');
        const existingNames = new Set(
          existing.filter(v => v.variableCollectionId === collection.id).map(v => v.name)
        );
        const prefix = ${JSON.stringify(prefix)};
        let created = 0, skipped = 0;
        const errors = [];
        for (const hex of [...colorSet].sort()) {
          const name = prefix + hex;
          if (existingNames.has(name)) { skipped++; continue; }
          try {
            const v = figma.variables.createVariable(name, collection, 'COLOR');
            v.setValueForMode(modeId, {
              r: parseInt(hex.slice(0,2), 16) / 255,
              g: parseInt(hex.slice(2,4), 16) / 255,
              b: parseInt(hex.slice(4,6), 16) / 255,
              a: 1,
            });
            created++;
          } catch(e) { errors.push(name + ': ' + e.message); }
        }
        return { totalColors: colorSet.size, created, skipped, errors: errors.slice(0, 10) };
      })()
    `;
    const res = await runFigmaCode(code);
    console.log('Result:', res);
  },

  /**
   * Bind solid fill colors on nodes to matching COLOR variables looked up by hex value.
   * Variable names must follow the pattern: <variablePrefix><hex> (e.g. "color/palette/e8b89a").
   * Useful for: Connecting hand-placed fills to their variable counterparts.
   * Usage: node bulk-operations.js bind_fills_to_variables <nodeId> <variablePrefix> [nodeTypeFilter]
   * Example: node bulk-operations.js bind_fills_to_variables 1885:1282 "color/palette/" RECTANGLE
   */
  bind_fills_to_variables: async (nodeId, variablePrefix, nodeTypeFilter = 'ALL') => {
    if (!nodeId || !variablePrefix) {
      console.error('Usage: bind_fills_to_variables <nodeId> <variablePrefix> [nodeTypeFilter]');
      return;
    }
    const prefix = variablePrefix.endsWith('/') ? variablePrefix : variablePrefix + '/';
    console.log(`Binding fills in node ${nodeId} to variables with prefix "${prefix}" (type: ${nodeTypeFilter})...`);
    const code = `
      (async () => {
        function rgbToHex(r, g, b) {
          const toHex = v => Math.round(v * 255).toString(16).padStart(2, '0');
          return toHex(r) + toHex(g) + toHex(b);
        }
        const rootNode = figma.getNodeById(${JSON.stringify(nodeId)});
        if (!rootNode) return { error: 'Node not found' };
        const prefix = ${JSON.stringify(prefix)};
        const filter = ${JSON.stringify(nodeTypeFilter)};
        const targets = [];
        function collect(n) {
          if ((filter === 'ALL' || n.type === filter) && n.fills && Array.isArray(n.fills)) {
            if (n.fills.some(f => f.type === 'SOLID' && f.visible !== false)) targets.push(n);
          }
          if (n.children) for (const c of n.children) collect(c);
        }
        collect(rootNode);
        const variables = await figma.variables.getLocalVariablesAsync('COLOR');
        const hexToVar = {};
        for (const v of variables) {
          if (v.name.startsWith(prefix)) hexToVar[v.name.slice(prefix.length)] = v;
        }
        let bound = 0, skipped = 0;
        const missing = [];
        for (const node of targets) {
          const fillIdx = node.fills.findIndex(f => f.type === 'SOLID' && f.visible !== false);
          if (fillIdx === -1) continue;
          const hex = rgbToHex(node.fills[fillIdx].color.r, node.fills[fillIdx].color.g, node.fills[fillIdx].color.b);
          const v = hexToVar[hex];
          if (!v) { missing.push({ id: node.id, name: node.name, hex }); skipped++; continue; }
          try {
            node.fills = node.fills.map((f, i) =>
              i === fillIdx ? figma.variables.setBoundVariableForPaint(f, 'color', v) : f
            );
            bound++;
          } catch(e) { missing.push({ id: node.id, name: node.name, hex, error: e.message }); skipped++; }
        }
        return { total: targets.length, bound, skipped, missingVars: missing.slice(0, 20) };
      })()
    `;
    const res = await runFigmaCode(code);
    console.log('Result:', res);
  },

  /**
   * Bulk find and replace text across all pages based on a JSON map.
   * Useful for: Updating copy, fixing lorem ipsum.
   * Usage: node bulk-operations.js replace_text <json_map_path>
   */
  replace_text: async (jsonMapPath) => {
    if (!fs.existsSync(jsonMapPath)) throw new Error('File not found: ' + jsonMapPath);
    const map = JSON.parse(fs.readFileSync(jsonMapPath, 'utf8'));
    console.log(`Replacing text for ${Object.keys(map).length} nodes...`);
    
    const code = `
      (async () => {
        await figma.loadAllPagesAsync();
        const map = ${JSON.stringify(map)};
        let count = 0;
        let notFound = [];
        
        for (const [id, newText] of Object.entries(map)) {
          const n = figma.getNodeById(id);
          if (n && n.type === 'TEXT') {
            await Promise.all(n.getRangeAllFontNames(0, n.characters.length).map(figma.loadFontAsync));
            n.characters = newText;
            count++;
          } else {
            notFound.push(id);
          }
        }
        return { modified: count, notFound: notFound.length };
      })()
    `;
    const res = await runFigmaCode(code, 300000);
    console.log('Result:', res);
  },

  /**
   * Bulk reset instances across all pages.
   * Useful for: Reverting rogue text style overrides or stray sizing.
   * Usage: node bulk-operations.js reset_instances [preserveText:true|false]
   */
  reset_instances: async (preserveTextStr = 'true') => {
    const preserveText = preserveTextStr === 'true';
    console.log(`Resetting instances (Preserve Text: ${preserveText})...`);
    
    const code = `
      (async () => {
        await figma.loadAllPagesAsync();
        let count = 0;
        const preserve = ${preserveText};
        
        for (const page of figma.root.children) {
          const instances = page.findAll(n => n.type === 'INSTANCE');
          for (const inst of instances) {
            let texts = [];
            if (preserve) {
              const textNodes = inst.findAll(n => n.type === 'TEXT');
              texts = textNodes.map(t => ({ id: t.id, chars: t.characters }));
            }
            try {
              inst.resetOverrides();
              count++;
              if (preserve) {
                // Restore text
                for (const t of texts) {
                  const node = figma.getNodeById(t.id);
                  if (node && node.type === 'TEXT') {
                    await Promise.all(node.getRangeAllFontNames(0, node.characters.length).map(figma.loadFontAsync));
                    node.characters = t.chars;
                  }
                }
              }
            } catch(e) {}
          }
        }
        return { reset: count };
      })()
    `;
    const res = await runFigmaCode(code, 600000);
    console.log('Result:', res);
  },

  /**
   * Scan texts across all pages matching a regex.
   * Useful for: Finding bad texts, lorem ipsum, long texts.
   * Usage: node bulk-operations.js scan_text <regex>
   */
  scan_text: async (regexStr) => {
    console.log(`Scanning texts matching /${regexStr}/i...`);
    const code = `
      (async () => {
        await figma.loadAllPagesAsync();
        const regex = new RegExp(${JSON.stringify(regexStr)}, 'i');
        const matches = [];
        
        for (const page of figma.root.children) {
          const texts = page.findAll(n => n.type === 'TEXT' && regex.test(n.characters));
          for (const t of texts) {
            matches.push({ id: t.id, text: t.characters, page: page.name });
          }
        }
        return { count: matches.length, matches: matches.slice(0, 100) }; // limit output
      })()
    `;
    const res = await runFigmaCode(code, 300000);
    console.log(`Found ${res.count} matches. Showing up to 100:`);
    console.log(res.matches);
  },

  /**
   * Bulk modify a specific boolean/number property (e.g. clipContent = false)
   * Useful for: Setting clipContent globally or tweaking simple layout fields.
   * Usage: node bulk-operations.js set_property <property> <value> [nodeTypeFilter]
   */
  set_property: async (property, valueStr, nodeTypeFilter = 'ALL') => {
    console.log(`Setting property '${property}' to '${valueStr}' (Filter: ${nodeTypeFilter})...`);
    let value = valueStr;
    if (valueStr === 'true') value = true;
    if (valueStr === 'false') value = false;
    if (!isNaN(Number(valueStr))) value = Number(valueStr);
    
    const code = `
      (async () => {
        await figma.loadAllPagesAsync();
        let count = 0;
        const filter = ${JSON.stringify(nodeTypeFilter)};
        const prop = ${JSON.stringify(property)};
        const val = ${JSON.stringify(value)};
        
        for (const page of figma.root.children) {
          const nodes = page.findAll(n => (filter === 'ALL' || n.type === filter) && prop in n);
          for (const n of nodes) {
            try {
              n[prop] = val;
              count++;
            } catch (e) {}
          }
        }
        return { modified: count };
      })()
    `;
    const res = await runFigmaCode(code, 300000);
    console.log('Result:', res);
  },

  /**
   * Bulk exclude components from publishing by prefixing them with a dot.
   * Useful for: Hiding icon sets or private components.
   * Usage: node bulk-operations.js exclude_components <nodeId>
   */
  exclude_components: async (nodeId) => {
    console.log(`Excluding components inside node '${nodeId}'...`);
    const code = `
      (async () => {
        const targetNode = await figma.getNodeByIdAsync(${JSON.stringify(nodeId)});
        if (!targetNode) throw new Error("Node not found.");
        
        let count = 0;
        
        const processNode = (n) => {
          if (!n.name.startsWith(".") && !n.name.startsWith("_")) {
            n.name = "." + n.name;
            count++;
          }
        };

        if (targetNode.type === "COMPONENT" || targetNode.type === "COMPONENT_SET") {
          processNode(targetNode);
        }
        
        if (targetNode.findAll) {
          const components = targetNode.findAll(n => n.type === "COMPONENT" || n.type === "COMPONENT_SET");
          for (const comp of components) {
            processNode(comp);
          }
        }
        
        return { excluded: count };
      })()
    `;
    const res = await runFigmaCode(code, 300000);
    console.log('Result:', res);
  },

  /**
   * Bind font sizes in text styles to corresponding FLOAT variables.
   * Useful for: Connecting hardcoded text styles to typography variables.
   * Usage: node bulk-operations.js bind_text_style_font_sizes
   */
  bind_text_style_font_sizes: async () => {
    console.log('Binding text style font sizes to variables...');
    const code = `
      (async () => {
        const textStyles = await figma.getLocalTextStylesAsync();
        const variables = await figma.variables.getLocalVariablesAsync('FLOAT');
        
        let count = 0;
        const missing = new Set();
        const sizeToVar = {};
        const errors = [];

        // Map FLOAT variables by their value
        for (const v of variables) {
          const modes = Object.keys(v.valuesByMode);
          if (modes.length === 0) continue;
          
          const val = v.valuesByMode[modes[0]];
          if (typeof val === 'number') {
            if (!sizeToVar[val]) {
              sizeToVar[val] = v;
            } else {
              // Prefer variables with "size" or "font" in their name if there's a conflict
              const existing = sizeToVar[val];
              const vName = v.name.toLowerCase();
              const existingName = existing.name.toLowerCase();
              const isVSize = vName.includes('size') || vName.includes('font');
              const isExistingSize = existingName.includes('size') || existingName.includes('font');
              
              if (isVSize && !isExistingSize) {
                sizeToVar[val] = v;
              }
            }
          }
        }

        for (const style of textStyles) {
          const size = style.fontSize;
          const v = sizeToVar[size];
          if (v) {
            try {
              style.setBoundVariable('fontSize', figma.variables.createVariableAlias(v));
              count++;
            } catch(e) {
              errors.push(e.message + " - size: " + size + " style: " + style.name);
            }
          } else {
            missing.add(size);
          }
        }
        
        return { 
          totalTextStyles: textStyles.length,
          totalFloatVars: variables.length,
          boundStylesCount: count,
          unboundSizes: Array.from(missing),
          errors: errors.slice(0, 5)
        };
      })()
    `;
    const res = await runFigmaCode(code, 300000);
    console.log('Result:', res);
  },

  /**
   * Bind 1px strokes on every page (skipping pages with "ignore" in the name) to a stroke-width variable.
   * Usage: node bulk-operations.js update_all_strokes <fileKey> [pageNames] [variableKey]
   *   pageNames    comma-separated page names to process (default: every page)
   *   variableKey  library variable key (default: FIGLINK_STROKE_VARIABLE_KEY or the "border-width/1-4" key below)
   */
  update_all_strokes: async (fileKeyArg, pageNamesArg, variableKeyArg) => {
    const fileKey = useFileKey(fileKeyArg);
    if (!fileKey) { console.error('Missing fileKey (use --file <fileKey> or pass as arg)'); return; }
    
  
  
  
  const variableKey = 'd1d6299a98d89fe0be1dcd5f4b0bdd242a7177a3'; // border-width/1-4 from mina ds

  console.log(`\n--- Starting processing for file: ${fileKey} ---`);

  // Get pages to process
  const getPagesCode = `
    (async () => {
      await figma.loadAllPagesAsync();
      const pages = [];
      for (const p of figma.root.children) {
        if (!p.name.toLowerCase().includes('ignore')) {
          pages.push({ id: p.id, name: p.name });
        }
      }
      return pages;
    })()
  `;

  let pages;
  try {
    pages = await send('figma_execute', { code: getPagesCode }, 60000);
  } catch (err) {
    console.error("Failed to fetch pages: " + err.message);
    return;
  }

  if (pages.error || !Array.isArray(pages)) {
    console.error("Error from Figma fetching pages:", pages.error || pages);
    return;
  }

  console.log(`Found ${pages.length} valid pages to process.`);

  let totalModifiedInFile = 0;

  for (const page of pages) {
    if (onlyPages.length && !onlyPages.includes(page.name.trim().toLowerCase())) {
      console.log(`Skipping page (not in the page list): ${page.name}`);
      continue;
    }

    console.log(`\nProcessing page: ${page.name}`);

    // Get nodes on the page
    const getNodesCode = `
      (async () => {
        // Import the variable
        let variable;
        try {
          variable = await figma.variables.importVariableByKeyAsync('${variableKey}');
          if (!variable) return { error: "Could not import variable" };
        } catch (e) {
          return { error: "Failed to import variable: " + e.message };
        }

        const pageId = ${JSON.stringify(page.id)};
        const pageNode = figma.getNodeById(pageId);
        if (!pageNode) return { error: "Page not found" };

        const targetNodes = [];

        // Iterative node collection to prevent stack overflow and heavy blocking
        async function collectNodes(rootNode) {
          const STROKE_TYPES = new Set(['FRAME', 'GROUP', 'SECTION', 'RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'VECTOR', 'LINE']);
          const stack = [rootNode];
          let count = 0;

          while (stack.length > 0) {
            const n = stack.pop();
            if (!n) continue;

            count++;
            // Yield to the event loop occasionally so the Figma API doesn't freeze.
            // 2000 nodes is a good balance between speed and preventing UI lock.
            if (count % 500 === 0) await new Promise(r => setTimeout(r, 40));

            // Stop traversing down this branch if it's an instance or master component
            if (n.type === 'INSTANCE' || n.type === 'COMPONENT' || n.type === 'COMPONENT_SET') {
              continue; 
            }

            if (STROKE_TYPES.has(n.type) && ('strokeWeight' in n)) {
              if (n.strokeWeight === 1 || n.strokeWeight === figma.mixed) {
                targetNodes.push(n.id);
              }
            }

            if ('children' in n && n.children) {
              for (let i = n.children.length - 1; i >= 0; i--) {
                stack.push(n.children[i]);
              }
            }
          }
        }

        await collectNodes(pageNode);

        return { nodes: targetNodes, variableId: variable.id };
      })()
    `;

    let setupRes;
    try {
      setupRes = await send('figma_execute', { code: getNodesCode }, 300000); // Increase timeout for huge pages
    } catch (err) {
      console.error(`  Failed to fetch nodes for page ${page.name}: ${err.message}`);
      continue;
    }

    if (setupRes.error) {
      console.error(`  Error from Figma on page ${page.name}:`, setupRes.error);
      continue;
    }

    const nodeIds = setupRes.nodes;
    const variableId = setupRes.variableId;

    console.log(`  Found ${nodeIds.length} candidate nodes. Starting batch processing...`);

    let totalModifiedOnPage = 0;
    const BATCH_SIZE = 20;

    for (let i = 0; i < nodeIds.length; i += BATCH_SIZE) {
      const chunk = nodeIds.slice(i, i + BATCH_SIZE);
      console.log(`    Processing batch ${Math.floor(i / BATCH_SIZE) + 1} of ${Math.ceil(nodeIds.length / BATCH_SIZE)} (${chunk.length} nodes)...`);
      
      const batchCode = `
        (async () => {
          const varId = ${JSON.stringify(variableId)};
          const chunkIds = ${JSON.stringify(chunk)};
          
          let variable;
          try {
            variable = await figma.variables.getVariableByIdAsync(varId);
            if (!variable) return { error: "Variable not found" };
          } catch (e) {
            return { error: "Failed to get variable: " + e.message };
          }
          
          let count = 0;

          function processNode(n) {
            if (!n) return;

            let changed = false;
            
            if ('strokeWeight' in n) {
              const currentBindings = n.boundVariables || {};
              const vAlias = figma.variables.createVariableAlias(variable);

              if (n.strokeWeight !== figma.mixed && n.strokeWeight === 1) {
                // Uniform stroke weight of 1 on all sides
                if (!currentBindings['strokeWeight'] || currentBindings['strokeWeight'].id !== variable.id) {
                  try {
                    n.setBoundVariable('strokeWeight', vAlias);
                    changed = true;
                  } catch(e) {}
                }
              } else if (n.strokeWeight === figma.mixed) {
                // Per-side strokes, check individually
                const sides = ['strokeTopWeight', 'strokeBottomWeight', 'strokeLeftWeight', 'strokeRightWeight'];
                for (const side of sides) {
                  if (side in n && n[side] === 1) {
                    if (!currentBindings[side] || currentBindings[side].id !== variable.id) {
                      try {
                        n.setBoundVariable(side, vAlias);
                        changed = true;
                      } catch(e) {}
                    }
                  }
                }
              }
            }

            if (changed) count++;
          }

          for (const id of chunkIds) {
            const node = figma.getNodeById(id);
            if (node) {
              processNode(node);
            }
          }
          
          return { modified: count };
        })()
      `;

      try {
        const res = await send('figma_execute', { code: batchCode }, 120000);
        if (res && res.error) {
          console.error(`      Error: ${res.error}`);
        } else if (res) {
          console.log(`      Modified ${res.modified} nodes in this batch.`);
          totalModifiedOnPage += res.modified;
        }
      } catch (err) {
        console.error(`      Failed to process batch: ${err.message}`);
      }

      // Pause between batches
      await new Promise(r => setTimeout(r, 2000));
    }
    
    console.log(`  Finished page. Modified ${totalModifiedOnPage} nodes.`);
    totalModifiedInFile += totalModifiedOnPage;

    // Pause between pages
    await new Promise(r => setTimeout(r, 5000));
  }

  console.log(`\nFinished file ${fileKey}! Total modified nodes: ${totalModifiedInFile}`);
  },

  /**
   * Bind 1px strokes on the master components inside a frame to the stroke-width variable.
   * Usage: node bulk-operations.js [--file <fileKey>] update_frame_strokes <targetFrameId> [fileKey]
   */
  update_frame_strokes: async (targetFrameId, fileKeyArg) => {
    const fileKey = useFileKey(fileKeyArg);
    if (!fileKey || !targetFrameId) { console.error('Missing args (Usage: update_frame_strokes <targetFrameId> [--file <fileKey>])'); return; }
    
  
  const variableKey = process.env.FIGLINK_STROKE_VARIABLE_KEY || 'd1d6299a98d89fe0be1dcd5f4b0bdd242a7177a3'; // border-width/1-4 from mina ds

  console.log('Fetching master components in frame...');
  
  const getComponentsCode = `
    (async () => {
      // Import the variable first
      let variable;
      try {
        variable = await figma.variables.importVariableByKeyAsync('${variableKey}');
        if (!variable) return { error: "Could not import variable" };
      } catch (e) {
        return { error: "Failed to import variable: " + e.message };
      }

      const frame = await figma.getNodeByIdAsync('${targetFrameId}');
      if (!frame) return { error: "Target frame not found" };

      const components = [];
      const masterComponents = frame.findAll(n => n.type === 'COMPONENT' || n.type === 'COMPONENT_SET');
      
      for (const comp of masterComponents) {
        // Check if this component is somehow inside an instance
        let isInsideInstance = false;
        let parent = comp.parent;
        while (parent && parent.type !== 'PAGE') {
          if (parent.type === 'INSTANCE') {
            isInsideInstance = true;
            break;
          }
          parent = parent.parent;
        }
        if (!isInsideInstance) {
          components.push(comp.id);
        }
      }
      
      return { components, variableId: variable.id };
    })()
  `;

  let setupRes;
  try {
    setupRes = await send('figma_execute', { code: getComponentsCode }, 120000);
  } catch (err) {
    console.error("Failed to fetch components: " + err.message);
    return;
  }

  if (setupRes.error) {
    console.error("Error from Figma:", setupRes.error);
    return;
  }

  const componentIds = setupRes.components;
  const variableId = setupRes.variableId;

  console.log(`Found ${componentIds.length} master components. Starting batch processing...`);

  let totalModified = 0;
  const BATCH_SIZE = 10;

  for (let i = 0; i < componentIds.length; i += BATCH_SIZE) {
    const chunk = componentIds.slice(i, i + BATCH_SIZE);
    console.log(`\nProcessing batch ${Math.floor(i / BATCH_SIZE) + 1} of ${Math.ceil(componentIds.length / BATCH_SIZE)} (${chunk.length} components)...`);
    
    const batchCode = `
      (async () => {
        const varId = ${JSON.stringify(variableId)};
        const chunkIds = ${JSON.stringify(chunk)};
        
        let variable;
        try {
          variable = await figma.variables.getVariableByIdAsync(varId);
          if (!variable) return { error: "Variable not found" };
        } catch (e) {
          return { error: "Failed to get variable: " + e.message };
        }
        
        let count = 0;
        const processedNodes = new Set();
        let visitedCount = 0;

        function processNode(n) {
          if (!n || processedNodes.has(n.id)) return;
          processedNodes.add(n.id);

          visitedCount++;

          // If it's an instance, do not process it or its children
          if (n.type === 'INSTANCE') return;
          
          // Only process nodes that can actually have a stroke weight
          const STROKE_TYPES = ['FRAME', 'GROUP', 'COMPONENT', 'COMPONENT_SET', 'SECTION', 'RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'VECTOR', 'LINE'];
          if (STROKE_TYPES.includes(n.type)) {
            let changed = false;
            
            if ('strokeWeight' in n) {
              const currentBindings = n.boundVariables || {};
              const vAlias = figma.variables.createVariableAlias(variable);

              if (n.strokeWeight !== figma.mixed && n.strokeWeight === 1) {
                // Uniform stroke weight of 1 on all sides
                if (!currentBindings['strokeWeight'] || currentBindings['strokeWeight'].id !== variable.id) {
                  try {
                    n.setBoundVariable('strokeWeight', vAlias);
                    changed = true;
                  } catch(e) {}
                }
              } else if (n.strokeWeight === figma.mixed) {
                // Per-side strokes, check individually
                const sides = ['strokeTopWeight', 'strokeBottomWeight', 'strokeLeftWeight', 'strokeRightWeight'];
                for (const side of sides) {
                  if (side in n && n[side] === 1) {
                    if (!currentBindings[side] || currentBindings[side].id !== variable.id) {
                      try {
                        n.setBoundVariable(side, vAlias);
                        changed = true;
                      } catch(e) {}
                    }
                  }
                }
              }
            }

            if (changed) count++;
          }
          
          // Skip text nodes since they don't have children in the same way and are deep
          if (n.type === 'TEXT') return;

          if ('children' in n) {
            for (const child of n.children) {
              processNode(child);
            }
          }
        }

        for (const id of chunkIds) {
          const comp = figma.getNodeById(id);
          if (comp) {
            processNode(comp);
          }
        }
        
        return { modified: count };
      })()
    `;

    try {
      const res = await send('figma_execute', { code: batchCode }, 120000);
      if (res && res.error) {
        console.error(`  Error: ${res.error}`);
      } else if (res) {
        console.log(`  Modified ${res.modified} nodes in this batch.`);
        totalModified += res.modified;
      }
    } catch (err) {
      console.error(`  Failed to process batch: ${err.message}`);
    }

    // Pause between batches to let the server and Figma breathe
    await new Promise(r => setTimeout(r, 2000));
  }

  console.log(`\nFinished! Total modified nodes: ${totalModified}`);
  },

  /**
   * Swap instances to library components, matched by the name of their current main component.
   * Usage: node bulk-operations.js relink_instances <mappingJsonPath>
   * Mapping file: { "sets": { "<component set name>": "<component set key>" },
   *                 "singles": { "<component name>": "<component key>" } }
   * Variants keep their variant name when the target set has a matching one, otherwise the default variant is used.
   * Pages with "ignore" in the name (and "---") are skipped.
   */
  relink_instances: async (mappingPath) => {
    if (!mappingPath || !fs.existsSync(mappingPath)) {
      console.error('Usage: relink_instances <mappingJsonPath>   (see the comment above this operation for the file format)');
      return;
    }
    const mapping = JSON.parse(fs.readFileSync(mappingPath, 'utf8'));
    const dsSets = mapping.sets || {};
    const dsSingles = mapping.singles || {};
    console.log(`Relinking with ${Object.keys(dsSets).length} component sets and ${Object.keys(dsSingles).length} single components...`);

    const pages = await send('get_pages', {}, 60000);

    for (const page of pages) {
      if (page.name.toLowerCase().includes('ignore') || page.name === '---') {
        console.log(`Skipping page: ${page.name}`);
        continue;
      }
      console.log(`\nProcessing page: ${page.name} (${page.id})`);

      // Step 1: list the instances on the page, yielding now and then so Figma stays responsive
      const identifyCode = `
      (async () => {
        const page = figma.getNodeById(${JSON.stringify(page.id)});
        if (!page) return { error: "Page not found" };
        const instances = [];
        const queue = [page];
        for (let i = 0; i < queue.length; i++) {
          if (i % 200 === 0) await new Promise(r => setTimeout(r, 10));
          const node = queue[i];
          if (node.type === 'INSTANCE') instances.push(node.id);
          if (node.children) for (const child of node.children) queue.push(child);
        }
        return { instances };
      })()`;

      let identifyRes;
      try {
        identifyRes = await runFigmaCode(identifyCode);
      } catch (err) {
        console.error(`  Error: ${err.message}`);
        continue;
      }
      if (!identifyRes || identifyRes.error) {
        console.error(`  Error identifying instances: ${(identifyRes && identifyRes.error) || 'Unknown error'}`);
        continue;
      }

      const allInstanceIds = identifyRes.instances || [];
      console.log(`  Found ${allInstanceIds.length} instances. Reading their main components...`);

      // Step 2: read the main component of each instance, keep those that exist in the mapping
      const needsSwap = [];
      const BATCH_SIZE = 100;
      for (let i = 0; i < allInstanceIds.length; i += BATCH_SIZE) {
        const batch = allInstanceIds.slice(i, i + BATCH_SIZE);
        const evalCode = `
        (async () => {
          const results = [];
          const ids = ${JSON.stringify(batch)};
          for (let i = 0; i < ids.length; i++) {
            if (i % 20 === 0) await new Promise(r => setTimeout(r, 10));
            try {
              const inst = figma.getNodeById(ids[i]);
              if (!inst || inst.type !== 'INSTANCE') continue;
              const master = inst.mainComponent;
              if (!master) continue;
              const parent = master.parent;
              const isSet = !!parent && parent.type === 'COMPONENT_SET';
              results.push({ id: inst.id, masterName: master.name, setName: isSet ? parent.name : null, isSet });
            } catch (err) {}
          }
          return { results };
        })()`;
        try {
          const evalRes = await runFigmaCode(evalCode);
          for (const r of (evalRes && evalRes.results) || []) {
            const targetKey = r.isSet ? dsSets[r.setName] : dsSingles[r.masterName];
            if (targetKey) needsSwap.push({ id: r.id, targetKey, isVariant: r.isSet, oldProps: r.masterName });
          }
        } catch (e) {
          console.log(`  Failed eval batch: ${e.message}`);
        }
      }

      console.log(`  ${needsSwap.length} of ${allInstanceIds.length} instances match the mapping.`);
      if (needsSwap.length === 0) continue;

      // Step 3: swap one at a time, giving Figma room to breathe between imports
      let totalSwapped = 0;
      const allErrors = [];
      await new Promise(r => setTimeout(r, 2000));

      for (let i = 0; i < needsSwap.length; i++) {
        const item = needsSwap[i];
        if (i % 20 === 0) console.log(`  Processing ${i + 1} of ${needsSwap.length}...`);

        const chunkCode = `
        (async () => {
          const item = ${JSON.stringify(item)};
          let swappedCount = 0;
          const errors = [];
          try {
            const inst = figma.getNodeById(item.id);
            if (inst && inst.type === 'INSTANCE') {
              if (item.isVariant) {
                const importedSet = await figma.importComponentSetByKeyAsync(item.targetKey);
                const match = importedSet.children.find(c => c.name === item.oldProps);
                const target = match || importedSet.defaultVariant;
                if (inst.mainComponent && inst.mainComponent.key !== target.key) { inst.swapComponent(target); swappedCount++; }
              } else {
                const importedComp = await figma.importComponentByKeyAsync(item.targetKey);
                if (inst.mainComponent && inst.mainComponent.key !== importedComp.key) { inst.swapComponent(importedComp); swappedCount++; }
              }
            }
          } catch (err) {
            errors.push(item.id + ': ' + err.message);
          }
          await new Promise(r => setTimeout(r, 200));
          return { swappedCount, errors };
        })()`;

        try {
          const chunkRes = await runFigmaCode(chunkCode);
          totalSwapped += chunkRes.swappedCount || 0;
          if (chunkRes.errors && chunkRes.errors.length > 0) allErrors.push(...chunkRes.errors);
        } catch (e) {
          allErrors.push(`${item.id}: ${e.message}`);
        }
        await new Promise(r => setTimeout(r, 300));
      }

      console.log(`  Total swapped: ${totalSwapped}`);
      if (allErrors.length > 0) console.log('  Errors:', [...new Set(allErrors)]);
    }
    console.log('\nRelinking complete!');
  },

  /**
   * Bulk cleanup spacing on the named pages.
   * WARNING: this rewrites every spacing value of exactly 16 to 12 (unbinding variables on those fields),
   * then binds spacing fields to the nearest "spacing/..." FLOAT variable within 4px.
   * Usage: node bulk-operations.js bulk_cleanup <pageName> [<pageName> ...]
   */
  bulk_cleanup: async (...pagesToProcess) => {
    if (pagesToProcess.length === 0) {
      console.error('Usage: bulk_cleanup <pageName> [<pageName> ...]   (page names are matched exactly, ignoring surrounding spaces)');
      return;
    }
    console.log('Running bulk cleanup...');

    console.log("Fetching float variables...");
    const varsCode = `
      (async () => {
        const floatVars = await figma.variables.getLocalVariablesAsync('FLOAT');
        return floatVars.map(v => {
          const modes = Object.keys(v.valuesByMode);
          const val = modes.length > 0 ? v.valuesByMode[modes[0]] : null;
          return { id: v.id, name: v.name, val };
        }).filter(v => v.val !== null);
      })()
    `;
    const floatVars = await runFigmaCode(varsCode);
    
    for (const pageName of pagesToProcess) {
      console.log(`\nProcessing page: ${pageName}`);
      
      const initPageCode = `
        (async () => {
          const pageName = ${JSON.stringify(pageName)};
          await figma.loadAllPagesAsync();
          const page = figma.root.children.find(p => p.name.trim() === pageName.trim());
          if (!page) return { error: "Page not found" };
          
          await figma.setCurrentPageAsync(page);
          
          const nodes = page.findAll(n => n.type === 'FRAME' || n.type === 'GROUP' || n.type === 'COMPONENT' || n.type === 'COMPONENT_SET');
          return { nodeIds: nodes.map(n => n.id) };
        })()
      `;
      
      let res;
      try {
        res = await runFigmaCode(initPageCode);
      } catch (e) {
        console.log(`  Error loading page: ${e.message}`);
        continue;
      }
      
      if (res.error) {
        console.log(`  Skipped: ${res.error}`);
        continue;
      }
      
      const nodeIds = res.nodeIds;
      console.log(`  Found ${nodeIds.length} frames/groups to process.`);
      
      const chunkSize = 100;
      let modifiedTotal = 0;
      
      for (let i = 0; i < nodeIds.length; i += chunkSize) {
        const chunk = nodeIds.slice(i, i + chunkSize);
        console.log(`  Processing chunk ${Math.floor(i/chunkSize) + 1}/${Math.ceil(nodeIds.length/chunkSize)}...`);
        
        const processChunkCode = `
          (async () => {
            const chunkIds = ${JSON.stringify(chunk)};
            const floatVars = ${JSON.stringify(floatVars)};
            const spacingFields = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'itemSpacing', 'counterAxisSpacing'];
            
            let modifiedCount = 0;
            
            for (const id of chunkIds) {
              const n = figma.getNodeById(id);
              if (!n) continue;
              
              let changed = false;
              
              // 1. Change 16 to 12
              for (const field of spacingFields) {
                if (field in n && n[field] === 16) {
                  try {
                    // If it's bound, unbind it first so we can change the value
                    if (n.boundVariables && n.boundVariables[field]) {
                      n.setBoundVariable(field, null);
                    }
                    n[field] = 12;
                    changed = true;
                  } catch(e) {}
                }
              }
              
              // 2. Bind to nearest variable
              const bindField = (field, type) => {
                if (field in n && n[field] != null) {
                  if (n.boundVariables && n.boundVariables[field]) return; // already bound
                  
                  const val = n[field];
                  const candidates = floatVars.filter(v => v.name.startsWith(type + '/'));
                  let closest = null;
                  let minDiff = Infinity;
                  for (const c of candidates) {
                    const diff = Math.abs(c.val - val);
                    if (diff < minDiff) { minDiff = diff; closest = c; }
                  }
                  if (val === 0 && closest && closest.val !== 0) closest = null;
                  
                  if (closest && minDiff <= 4) {
                    try {
                      n.setBoundVariable(field, closest.id);
                      changed = true;
                    } catch(e) {}
                  }
                }
              };
              
              for (const field of spacingFields) bindField(field, 'spacing');
              
              if (changed) modifiedCount++;
            }
            return { modified: modifiedCount };
          })()
        `;
        
        try {
          const chunkRes = await runFigmaCode(processChunkCode);
          modifiedTotal += chunkRes.modified;
        } catch (e) {
          console.log(`  Error in chunk: ${e.message}`);
        }
        
        if (i + chunkSize < nodeIds.length) {
          console.log(`  Waiting 10 seconds before next chunk...`);
          await new Promise(r => setTimeout(r, 10000));
        }
      }
      
      console.log(`  Modified ${modifiedTotal} nodes in total for this page.`);
      
      console.log("Waiting 20 seconds before next page...");
      await new Promise(r => setTimeout(r, 20000));
    }
    console.log("All pages processed.");
  },

  /**
   * Reset stroke width properties of all instances to match their main component.
   * Usage: node bulk-operations.js reset_instance_strokes <fileKey> [skipPageNames]
   *   skipPageNames  comma-separated page names to leave out (pages with "ignore" in the name are always skipped)
   */
  reset_instance_strokes: async (fileKeyArg, skipPagesArg) => {
    const fileKey = useFileKey(fileKeyArg);
    if (!fileKey) { console.error('Missing fileKey (use --file <fileKey>)'); return; }
    console.log(`\n--- Starting reset_instance_strokes for file: ${fileKey} ---`);

    const getPagesCode = `
      (async () => {
        await figma.loadAllPagesAsync();
        
        const alreadyDone = ${JSON.stringify(csv(skipPagesArg))};
        
        return figma.root.children
          .filter(p => !p.name.toLowerCase().includes('ignore') && p.name !== '---' && !alreadyDone.includes(p.name.trim()))
          .map(p => ({ id: p.id, name: p.name }));
      })()
    `;
    let pages;
    try { pages = await send('figma_execute', { code: getPagesCode }, 120000); } 
    catch(e) { return console.error(e.message); }
    
    if (!Array.isArray(pages)) return console.error(pages);

    let totalModified = 0;
    for (const page of pages) {
      console.log(`\nProcessing page: ${page.name}`);

      const getNodesCode = `
        (async () => {
          const page = figma.getNodeById(${JSON.stringify(page.id)});
          if (!page) return { error: "Page not found" };

          const targetNodes = [];
          const stack = [page];
          let count = 0;
          while(stack.length > 0) {
            const n = stack.pop();
            if (!n) continue;
            count++;
            if (count % 500 === 0) await new Promise(r => setTimeout(r, 40));

            if (n.type === 'INSTANCE') {
              targetNodes.push(n.id);
            }

            if ('children' in n && n.children) {
              for (let i = n.children.length - 1; i >= 0; i--) {
                stack.push(n.children[i]);
              }
            }
          }
          return { nodes: targetNodes };
        })()
      `;

      let setupRes;
      try { setupRes = await send('figma_execute', { code: getNodesCode }, 2400000); } // BUMPED TO 40 MINUTES 
      catch (e) { console.error(`  Error: ${e.message}`); continue; }

      if (setupRes.error) { console.error(`  Skipped: ${setupRes.error}`); continue; }

      const nodeIds = setupRes.nodes;
      console.log(`  Found ${nodeIds.length} instances. Processing...`);

      const BATCH_SIZE = 50;
      let pageModified = 0;

      for (let i = 0; i < nodeIds.length; i += BATCH_SIZE) {
        const chunk = nodeIds.slice(i, i + BATCH_SIZE);
        console.log(`    Batch ${Math.floor(i/BATCH_SIZE)+1} of ${Math.ceil(nodeIds.length/BATCH_SIZE)}...`);
        
        const batchCode = `
          (async () => {
            const chunkIds = ${JSON.stringify(chunk)};
            let count = 0;

            for (const id of chunkIds) {
              const n = figma.getNodeById(id);
              if (!n || n.type !== 'INSTANCE') continue;

              let master;
              try { master = n.mainComponent; } catch(e) {}
              if (!master) continue;

              let changed = false;
              const fieldsToReset = [];
              if (master.strokeWeight === figma.mixed) {
                  fieldsToReset.push('strokeTopWeight', 'strokeBottomWeight', 'strokeLeftWeight', 'strokeRightWeight');
              } else if (master.strokeWeight !== undefined) {
                  fieldsToReset.push('strokeWeight');
              }

              for (const field of fieldsToReset) {
                  if (field in n && field in master) {
                      try {
                          const masterBinding = master.boundVariables && master.boundVariables[field];
                          const instBinding = n.boundVariables && n.boundVariables[field];

                          if (masterBinding) {
                              if (!instBinding || instBinding.id !== masterBinding.id) {
                                  n.setBoundVariable(field, masterBinding);
                                  changed = true;
                              }
                          } else {
                              if (instBinding) {
                                  n.setBoundVariable(field, null);
                                  changed = true;
                              }
                              if (n[field] !== master[field]) {
                                  n[field] = master[field];
                                  changed = true;
                              }
                          }
                      } catch(e) {}
                  }
              }
              if (changed) count++;
            }
            return { modified: count };
          })()
        `;

        try {
          const res = await send('figma_execute', { code: batchCode }, 2400000); // BUMPED TO 40 MINUTES
          if (res && res.modified) pageModified += res.modified;
        } catch(e) {
          console.error(`  Batch error: ${e.message}`);
        }
        await new Promise(r => setTimeout(r, 1000));
      }

      console.log(`  Reset strokes on ${pageModified} instances.`);
      totalModified += pageModified;
      await new Promise(r => setTimeout(r, 5000));
    }
    console.log(`\nFinished! Total instances reset: ${totalModified}`);
  },

  /**
   * Apply sentence case to all text nodes, page by page (skips pages with "ignore" in name).
   * Preserves acronyms, configured brand names (BRAND_FIXES), and words starting with two capitals.
   * Usage: node bulk-operations.js --file "Design System" lint_sentence_case
   */
  lint_sentence_case: async () => {
    let pages;
    try {
      pages = await send('figma_execute', {
        code: `figma.root.children.map(p => ({ id: p.id, name: p.name }))`,
      }, 60000);
    } catch (err) {
      console.error('Failed to get pages:', err.message);
      return;
    }

    const toProcess = pages.filter(p => !/\bignore\b/i.test(p.name));
    const skipped   = pages.filter(p => /\bignore\b/i.test(p.name));
    console.log(`Pages: ${toProcess.length} to process, ${skipped.length} skipped`);
    if (skipped.length) console.log(`  Skipped: ${skipped.map(p => p.name).join(', ')}`);
    console.log('');

    let grandApplied = 0, grandFailed = 0;
    for (const page of toProcess) {
      process.stdout.write(`[${page.name}] running... `);
      try {
        const r = await send('figma_execute', { code: makeSCPageCode(page.id) }, 3600000);
        grandApplied += r.totalApplied;
        grandFailed  += r.totalFailed;
        const suffix = r.totalFailed ? `, ${r.totalFailed} failed` : '';
        console.log(`${r.totalApplied} applied${suffix}`);
        if (r.fontLoadErrors && r.fontLoadErrors.length)
          r.fontLoadErrors.forEach(e => console.log('  font error: ' + e));
        r.samples.forEach(s => console.log('  ' + s));
      } catch (err) {
        console.log(`ERROR: ${err.message}`);
      }
    }

    console.log(`\nTotal applied : ${grandApplied}`);
    console.log(`Total failed  : ${grandFailed}`);
  },
};

// ─── CLI Entry ────────────────────────────────────────────────────────────────

const args = process.argv.slice(2);
try {
  useFileKey(lib.takeFlag(args, '--file'));
} catch (e) {
  console.error(e.message);
  process.exit(1);
}

const command = args[0];

if (!command || !operations[command]) {
  console.error('Usage: node bulk-operations.js [--file <fileKey|figmaUrl>] <command> [args]');
  console.error('Available commands:');
  Object.keys(operations).forEach(cmd => console.error(`  - ${cmd}`));
  process.exit(1);
}

// 1. Ping
const ready = send('ping', {}, 5000);
ready.then(() => {
  operations[command](...args.slice(1)).catch(e => {
    console.error('Error:', e.message);
    process.exit(1);
  });
}).catch(error => {
  console.error('Figlink ping failed:', error.message);
  process.exit(1);
});
