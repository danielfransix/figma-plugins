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
    [/PaidHR/gi,   'PaidHR'],
    [/PaidLife/gi, 'PaidLife'],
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

async function readOutlineWeights(sectionId) {
  const section = await figma.getNodeByIdAsync(sectionId);
  if (section?.type !== 'SECTION' || section.getPluginData('filled-icon-catalog') ||
      section.children.filter(node => /^[A-Z]$/.test(node.name)).map(node => node.name).join('') !== 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
    throw new Error('Expected the Outline A–Z section.');
  }
  const page = section.parent;
  if (figma.currentPage.id !== page.id) throw new Error('Open the Outline catalog page.');
  const key = 'outline-weight-source';
  const library = page.children.find(node => node.getPluginData(key) === sectionId);
  const entries = [];
  const regularIds = [];
  let completed = 0;
  let staged = 0;
  let bottom = 0;
  let layoutValid = true;
  const frames = new Map(library?.children.map(frame => [frame.getPluginData(key), frame]) ?? []);
  for (const frame of section.children) {
    if (frame.type !== 'FRAME') throw new Error('Unexpected Outline catalog child: ' + frame.name);
    if (frame.y < bottom || frame.width !== 1000 || frame.layoutWrap !== 'WRAP') layoutValid = false;
    bottom = frame.y + frame.height;
    const masters = frames.get(frame.id);
    for (const [index, node] of frame.children.entries()) {
      if (node.type === 'COMPONENT') {
        if (node.width !== 24 || node.height !== 24) throw new Error('Expected a 24 px icon: ' + node.name);
        entries.push([node.id, frame.id, index, node.name]);
        regularIds.push(node.id);
        continue;
      }
      if (node.type !== 'INSTANCE' && node.type !== 'COMPONENT_SET') {
        throw new Error('Unexpected Outline icon type: ' + node.type);
      }
      const set = node.type === 'INSTANCE' ? (await node.getMainComponentAsync())?.parent : node;
      if (set?.type !== 'COMPONENT_SET') throw new Error('Missing Weight pair: ' + node.name);
      const master = set.defaultVariant;
      const bold = set.children.find(child => child.name === 'Weight=Bold');
      if (set.parent.id !== (node.type === 'INSTANCE' ? masters?.id : frame.id) ||
          set.getPluginData(key) !== master.id || set.name !== node.name || master.name !== 'Weight=Regular' ||
          master.width !== 24 || master.height !== 24 ||
          set.children.length !== 2 || bold?.type !== 'COMPONENT' ||
          bold.width !== 24 || bold.height !== 24 ||
          bold.findOne(layer => Array.isArray(layer.strokes) && layer.strokes.length) ||
          master.findOne(layer => Array.isArray(layer.strokes) && layer.strokes.length)) {
        throw new Error('Invalid Weight pair: ' + node.name);
      }
      regularIds.push(master.id);
      if (node.type === 'INSTANCE') {
        entries.push([node.id, frame.id, index, node.name, set.id]);
        staged++;
      } else {
        completed++;
      }
    }
  }
  const masterCount = library?.children.reduce((count, frame) => count + frame.children.length, 0) ?? 0;
  if (masterCount !== staged) throw new Error('Unexpected unlinked or duplicate variant sets in staging.');
  return { libraryId: library?.id, completed, staged, entries, regularIds, layoutValid: layoutValid && bottom <= section.height };
}

async function createOutlineWeightBatch(sectionId, items, strokeWidth, preview) {
  const key = 'outline-weight-source';
  const stroke = layer => Array.isArray(layer.strokes) && layer.strokes.length > 0;
  const translate = (transform, dx, dy) => [
    [transform[0][0], transform[0][1], transform[0][2] + dx],
    [transform[1][0], transform[1][1], transform[1][2] + dy],
  ];
  const errors = [];
  const samples = [];
  let created = 0;

  function expandVector(source, target, stage, box) {
    const transform = translate(source.absoluteTransform, -box.x, -box.y);
    const helper = source.clone();
    let outline;
    try {
      figma.currentPage.appendChild(helper);
      helper.relativeTransform = transform;
      helper.opacity = 1;
      helper.strokes = source.fills;
      helper.strokeAlign = 'CENTER';
      helper.strokeWeight = strokeWidth;
      helper.strokeJoin = 'ROUND';
      outline = helper.outlineStroke();
      if (!outline || stroke(outline) || !outline.fills.length) throw new Error('Contour expansion failed');

      const contourTransform = outline.absoluteTransform;
      stage.appendChild(helper);
      helper.relativeTransform = transform;
      helper.strokes = [];
      stage.appendChild(outline);
      outline.relativeTransform = contourTransform;
      const united = figma.union([helper, outline], stage);
      const vector = figma.flatten([united], stage);
      const vectorTransform = vector.relativeTransform;
      if (!vector.fills.length || stroke(vector) || vector.width <= 0 || vector.height <= 0) {
        throw new Error('Expected expanded fill geometry');
      }
      target.appendChild(vector);
      vector.relativeTransform = vectorTransform;
      vector.name = source.name;
      vector.fills = source.fills;
      vector.opacity = source.opacity;
      vector.blendMode = source.blendMode;
      vector.visible = source.visible;
      if (source.parent.type === 'COMPONENT') vector.constraints = source.constraints;
      return vector;
    } finally {
      if (!helper.removed && helper.parent?.id === figma.currentPage.id) helper.remove();
      if (outline && !outline.removed && outline.parent?.id === figma.currentPage.id) outline.remove();
    }
  }

  const stage = figma.createFrame();
  stage.name = 'Outline weight geometry staging';
  stage.x = 0;
  stage.y = 0;
  stage.fills = [];
  stage.clipsContent = false;
  try {
    for (const [id, frameId, index, name, stagedSetId] of items) {
      const source = await figma.getNodeByIdAsync(id);
      const sourceFrame = await figma.getNodeByIdAsync(frameId);
      if (sourceFrame?.children[index]?.id !== id || source?.name !== name) {
        errors.push({ id, name, error: 'Catalog slot changed' });
        continue;
      }
      if (stagedSetId) {
        const set = await figma.getNodeByIdAsync(stagedSetId);
        if (source.type !== 'INSTANCE' || set?.type !== 'COMPONENT_SET' || set.name !== name ||
            set.parent.getPluginData(key) !== frameId) {
          errors.push({ id, name, error: 'Staged pair changed' });
          continue;
        }
        const stagingFrame = set.parent;
        sourceFrame.insertChild(index, set);
        set.layoutPositioning = 'AUTO';
        if (sourceFrame.children[index]?.id !== set.id) {
          stagingFrame.appendChild(set);
          errors.push({ id, name, error: 'Could not restore the original catalog slot' });
          continue;
        }
        source.remove();
        created++;
        continue;
      }
      const regular = source;
      let bold, set, instance;
      try {
        const source = regular.findAll(layer => layer.type === 'VECTOR');
        if (!source.length || regular.findOne(layer => stroke(layer) ||
            (layer.type !== 'VECTOR' && layer.type !== 'GROUP') ||
            (layer.type === 'GROUP' && (!layer.visible || layer.opacity !== 1 || layer.effects.length)) ||
            (layer.isMask && (layer.type !== 'GROUP' || layer.maskType !== 'VECTOR'))) ||
            source.some(layer => layer.fills.length !== 1 || layer.fills[0].type !== 'SOLID' || layer.effects.length)) {
          throw new Error('Unsupported icon geometry');
        }
        bold = regular.clone();
        figma.currentPage.appendChild(bold);
        bold.x = 0;
        bold.y = 0;
        bold.clipsContent = false;
        for (const child of [...bold.children]) child.remove();
        const box = regular.absoluteBoundingBox;
        const artwork = new Map();
        function expandArtwork(layer) {
          if (layer.isMask) return;
          if (layer.type === 'VECTOR') {
            artwork.set(layer.id, expandVector(layer, bold, stage, box));
            return;
          }
          layer.children.forEach(expandArtwork);
        }
        regular.children.forEach(expandArtwork);
        const boxes = [...artwork.values()].filter(layer => layer.visible).map(layer => layer.absoluteRenderBounds);
        if (!boxes.length || boxes.some(bounds => !bounds || bounds.width <= 0 || bounds.height <= 0)) {
          throw new Error('Empty Bold render');
        }
        const radius = Math.max(...boxes.map(bounds =>
          Math.max(12 - bounds.x, 12 - bounds.y, bounds.x + bounds.width - 12, bounds.y + bounds.height - 12)));
        if (radius > 12.001) {
          const scale = 12 / radius;
          for (const child of artwork.values()) {
            const { x, y } = child;
            child.rescale(scale);
            child.x = 12 + (x - 12) * scale;
            child.y = 12 + (y - 12) * scale;
          }
        }
        function restoreGrouping(layer) {
          if (layer.isMask) {
            const mask = layer.clone();
            bold.appendChild(mask);
            mask.relativeTransform = translate(layer.absoluteTransform, -box.x, -box.y);
            return mask;
          }
          if (layer.type === 'VECTOR') return artwork.get(layer.id);
          const children = layer.children.map(restoreGrouping);
          const group = figma.group(children, bold);
          for (const [childIndex, child] of children.entries()) group.insertChild(childIndex, child);
          group.name = layer.name;
          group.blendMode = layer.blendMode;
          return group;
        }
        for (const [childIndex, child] of regular.children.map(restoreGrouping).entries()) bold.insertChild(childIndex, child);
        bold.clipsContent = regular.clipsContent;
        bold.name = 'Weight=Bold';
        regular.name = 'Weight=Regular';
        set = figma.combineAsVariants([regular, bold], sourceFrame, index);
        set.name = name;
        set.description = regular.description;
        set.fills = [];
        set.strokes = [];
        set.resizeWithoutConstraints(64, 32);
        regular.x = 4;
        regular.y = 4;
        bold.x = 36;
        bold.y = 4;
        set.layoutPositioning = 'AUTO';
        set.setPluginData(key, id);
        if (sourceFrame.children[index].id !== set.id || set.defaultVariant.id !== id || bold.findOne(stroke)) {
          throw new Error('Variant placement or geometry verification failed');
        }
        if (preview) {
          instance = regular.createInstance();
          stage.appendChild(instance);
          const images = [];
          for (const weight of ['Regular', 'Bold']) {
            instance.setProperties({ Weight: weight });
            const expected = weight === 'Regular' ? id : bold.id;
            if ((await instance.getMainComponentAsync())?.id !== expected) throw new Error('Weight switch failed');
            for (const size of [16, 24, 96]) {
              images.push(figma.base64Encode(await instance.exportAsync({
                format: 'PNG', constraint: { type: 'WIDTH', value: size },
              })));
            }
          }
          samples.push({ name, setId: set.id, images });
        }
        created++;
      } catch (error) {
        if (instance && !instance.removed) instance.remove();
        if (regular && !regular.removed && regular.parent?.id !== frameId) {
          sourceFrame.insertChild(index, regular);
          regular.layoutPositioning = 'AUTO';
          regular.layoutSizingHorizontal = 'FIXED';
          regular.layoutSizingVertical = 'FIXED';
        }
        if (regular && !regular.removed) regular.name = name;
        if (set && !set.removed) set.remove();
        if (bold && !bold.removed) bold.remove();
        errors.push({ id, name, error: error.message });
      } finally {
        for (const node of [...stage.children]) node.remove();
      }
    }
    const section = await figma.getNodeByIdAsync(sectionId);
    let y = 64;
    for (const frame of section.children) {
      frame.y = y;
      y += frame.height + 64;
    }
    section.resizeWithoutConstraints(section.width, y);
    return { created, samples, errors };
  } finally {
    stage.remove();
  }
}

async function addOutlineWeightVariants(sectionId, mode = 'all') {
  if (!targetFileKey || !sectionId || !['pilot', 'all', 'verify'].includes(mode)) {
    throw new Error('Usage: --file <fileKey> add_outline_weight_variants <sectionId> [pilot|all|verify]');
  }
  const catalog = await runIconBatch(readOutlineWeights, sectionId);
  console.log(JSON.stringify({ complete: catalog.completed, staged: catalog.staged, remaining: catalog.entries.length }));
  if (mode === 'verify') {
    if (!catalog.layoutValid) throw new Error('Invalid catalog layout.');
    return;
  }
  const pilotNames = new Set(['add2', 'alert-circle2', 'currency-ngn', 'currency-chf']);
  const entries = mode === 'pilot' ? catalog.entries.filter(entry => pilotNames.has(entry[3])) : catalog.entries;
  const batchSize = 24;
  const errors = [];
  let created = catalog.completed;
  for (let offset = 0; offset < entries.length; offset += batchSize) {
    if (offset > 0) await new Promise(resolve => setTimeout(resolve, 2000));
    const result = await runIconBatch(
      createOutlineWeightBatch, sectionId, entries.slice(offset, offset + batchSize), 0.45, mode === 'pilot',
    );
    created += result.created;
    errors.push(...result.errors);
    console.log(created + '/' + (catalog.completed + catalog.entries.length) + ' Weight pairs complete.');
    if (result.samples.length) {
      fs.writeFileSync(path.join(__dirname, '..', 'temp', 'reicon-bold-pilot.json'), JSON.stringify(result.samples));
    }
    for (const error of result.errors) console.error(JSON.stringify(error));
    if (result.errors.length && !result.created) break;
  }
  if (errors.length) throw new Error(errors.length + ' icons require follow-up.');
  const final = await runIconBatch(readOutlineWeights, sectionId);
  if (final.regularIds.join(',') !== catalog.regularIds.join(',')) {
    throw new Error('Regular component IDs or order changed unexpectedly.');
  }
  if (!final.layoutValid) throw new Error('Catalog layout changed unexpectedly.');
  console.log(JSON.stringify({ complete: final.completed, staged: final.staged, remaining: final.entries.length }));
  if (mode === 'pilot') return;
  if (final.entries.length) throw new Error('Catalog is incomplete.');
  if (final.libraryId) {
    await runIconBatch(async (libraryId, sectionId) => {
      const library = await figma.getNodeByIdAsync(libraryId);
      if (library?.type !== 'SECTION' || library.getPluginData('outline-weight-source') !== sectionId ||
          library.children.some(frame => frame.type !== 'FRAME' || frame.children.length)) {
        throw new Error('The temporary variant section must be empty before removal.');
      }
      library.remove();
    }, final.libraryId, sectionId);
  }
}

async function scaleVariantArtworkBatch(frameId, rows, mode) {
  const frame = await figma.getNodeByIdAsync(frameId);
  if (frame?.type !== 'FRAME') throw new Error('Expected a frame of variant sets.');
  const artBox = component => {
    const box = component.absoluteBoundingBox;
    const layers = component.children.map(layer => layer.absoluteRenderBounds);
    return [
      Math.min(...layers.map(layer => layer.x)) - box.x,
      Math.min(...layers.map(layer => layer.y)) - box.y,
      Math.max(...layers.map(layer => layer.x + layer.width)) - box.x,
      Math.max(...layers.map(layer => layer.y + layer.height)) - box.y,
    ];
  };
  const pairs = rows.map(({ id, name, scale, variants }) => {
    const set = frame.children.find(node => node.id === id);
    if (set?.type !== 'COMPONENT_SET' || set.name !== name || set.children.length !== variants.length) {
      throw new Error('Variant set changed: ' + name);
    }
    const components = variants.map(({ id, bounds, art }) => {
      const component = set.children.find(node => node.id === id);
      if (component?.width !== 24 || component.height !== 24 || component.children.length !== art.length ||
          component.children.some((layer, index) =>
            layer.id !== art[index][0] || layer.type !== 'VECTOR' || layer.strokes.length || layer.isMask)) {
        throw new Error('Expected existing 24 px filled artwork: ' + name);
      }
      const expected = bounds.map(edge => 12 + (edge - 12) * scale);
      const matches = (actual, reference) => actual.every((edge, index) => Math.abs(edge - reference[index]) < 0.025);
      const current = artBox(component);
      if (expected.some(edge => edge < 0.7 || edge > 23.3) ||
          (!matches(current, bounds) && !matches(current, expected))) {
        throw new Error('Unexpected geometry or inadequate edge clearance: ' + name);
      }
      return { component, expected, alreadyScaled: matches(current, expected) };
    });
    return { name, scale, components };
  });

  const result = [];
  for (const { name, scale, components } of pairs) {
    const variants = [];
    for (const { component, expected, alreadyScaled } of components) {
      const preview = mode === 'preview' ? figma.createFrame() : null;
      const target = preview ?? component;
      try {
        if (preview) {
          preview.resizeWithoutConstraints(24, 24);
          preview.fills = [];
          preview.clipsContent = component.clipsContent;
          for (const original of component.children) {
            const clone = original.clone();
            preview.appendChild(clone);
            clone.relativeTransform = original.relativeTransform;
          }
        }
        if (!alreadyScaled) {
          for (const layer of target.children) {
            const { x, y } = layer;
            layer.rescale(scale);
            layer.x = 12 + (x - 12) * scale;
            layer.y = 12 + (y - 12) * scale;
          }
        }
        const bounds = artBox(target);
        if (bounds.some((edge, index) => Math.abs(edge - expected[index]) >= 0.025)) {
          throw new Error('Scaled bounds differed: ' + name + ' / ' + component.name);
        }
        const png = [];
        for (const size of [16, 24, 96]) {
          png.push(figma.base64Encode(await target.exportAsync({ format: 'PNG', constraint: { type: 'WIDTH', value: size } })));
        }
        variants.push({ id: component.id, name: component.name, bounds, png });
      } finally {
        if (preview) preview.remove();
      }
    }
    result.push({ name, scale, variants });
  }
  return result;
}

async function scaleVariantArtwork(frameId, planPath, mode, outputPath) {
  if (!targetFileKey || !frameId || !planPath || !['preview', 'apply'].includes(mode) || !outputPath) {
    throw new Error('Usage: --file <fileKey> scale_variant_artwork <frameId> <plan.json> <preview|apply> <output.json>');
  }
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  if (!Array.isArray(plan) || !plan.length || plan.some(row => !Number.isFinite(row.scale) || row.scale <= 1)) {
    throw new Error('Provide scaling factors greater than one.');
  }
  const results = [];
  for (let offset = 0; offset < plan.length; offset += 9) {
    if (offset) await new Promise(resolve => setTimeout(resolve, 2000));
    results.push(...await runIconBatch(scaleVariantArtworkBatch, frameId, plan.slice(offset, offset + 9), mode));
  }
  fs.writeFileSync(outputPath, JSON.stringify(results));
  console.log(mode + ': ' + results.length + ' variant sets checked.');
}


async function buildCopyRoute(input) {
  const [route, nav, footer, action, inkSource, bodySource, motifSource] = await Promise.all(
    [input.id, input.nav, input.footer, input.action, input.ink, input.body, input.motif]
      .map(id => figma.getNodeByIdAsync(id))
  );
  const name = input.title + ' · Desktop · 1440';
  const previous = route.findOne(n => n.type === 'FRAME' && n.name === name);
  if (previous) return { id: previous.id, existing: true };
  const regular = { family: 'Atyp Display', style: 'Regular' };
  const medium = { family: 'Atyp Display', style: 'Medium' };
  await Promise.all([figma.loadFontAsync(regular), figma.loadFontAsync(medium)]);
  const rgb = h => ({ r: parseInt(h.slice(0, 2), 16) / 255, g: parseInt(h.slice(2, 4), 16) / 255, b: parseInt(h.slice(4, 6), 16) / 255 });
  const solid = h => ({ type: 'SOLID', color: rgb(h) });
  const white = [solid('FFFFFF')];
  const paper = [solid('F3F7FF')];
  const ink = inkSource.fills;
  const body = bodySource.fills;
  const rule = [solid('DCE6F6')];
  function stack(parent, title, width, gap, padding = 0, fills = []) {
    const f = figma.createFrame();
    parent.appendChild(f);
    f.name = title;
    f.layoutMode = 'VERTICAL';
    f.counterAxisSizingMode = 'FIXED';
    f.resize(width, 1);
    f.primaryAxisSizingMode = 'AUTO';
    f.itemSpacing = gap;
    f.paddingLeft = f.paddingRight = f.paddingTop = f.paddingBottom = padding;
    f.fills = fills;
    return f;
  }
  function text(parent, value, width, size, opts = {}) {
    const t = figma.createText();
    parent.appendChild(t);
    t.name = value.slice(0, 72);
    t.fontName = opts.strong ? medium : regular;
    t.fontSize = size;
    t.lineHeight = { unit: 'PIXELS', value: Math.ceil(size * (size < 24 ? 1.62 : 1.30) / 4) * 4 };
    if (size > 24) t.letterSpacing = { unit: 'PERCENT', value: -2.5 };
    t.fills = opts.link ? [solid('164DBA')] : opts.strong ? ink : body;
    t.characters = value;
    t.textAlignHorizontal = opts.center ? 'CENTER' : 'LEFT';
    t.resize(width, 1);
    t.textAutoResize = 'HEIGHT';
    if (opts.link) t.hyperlink = { type: 'URL', value: opts.link };
    for (const range of opts.ranges || []) {
      if (range.start < range.end) {
        t.setRangeHyperlink(range.start, range.end, { type: 'URL', value: range.url });
        t.setRangeFills(range.start, range.end, [solid('164DBA')]);
      }
    }
    return t;
  }
  function horizontal(parent, title, width, gap) {
    const f = stack(parent, title, width, gap);
    f.layoutMode = 'HORIZONTAL';
    f.primaryAxisSizingMode = 'FIXED';
    f.counterAxisSizingMode = 'AUTO';
    return f;
  }
  const jumpLinks = [];
  async function button(parent, block) {
    const b = action.clone();
    parent.appendChild(b);
    b.name = block.text;
    const key = Object.keys(b.componentProperties).find(k => k.startsWith('Label#'));
    if (key) b.setProperties({ [key]: block.text });
    await b.setReactionsAsync(block.url ? [{ trigger: { type: 'ON_CLICK' }, actions: [{ type: 'URL', url: block.url, openInNewTab: false }] }] : []);
    if (block.target?.startsWith('#')) jumpLinks.push([b, block.target.slice(1)]);
    return b;
  }
  function table(parent, block, width) {
    const f = stack(parent, 'Table', width, 0, 0, white);
    f.cornerRadius = 12; f.strokes = rule; f.strokeAlign = 'INSIDE';
    const columns = block.rows[0].length;
    const cell = Math.floor((width - 32) / columns);
    block.rows.forEach((values, index) => {
      const row = horizontal(f, index ? 'Table row' : 'Column headings', width, 0);
      row.paddingLeft = row.paddingRight = 16; row.paddingTop = row.paddingBottom = 12;
      if (index === 0 || index % 2 === 0) row.fills = paper;
      values.forEach(v => text(row, v || ' ', cell - 12, 14, { strong: !index }));
    });
  }
  function separator(parent, width) {
    const line = figma.createRectangle();
    parent.appendChild(line);
    line.name = 'Divider';
    line.resize(width, 1);
    line.fills = rule;
  }
  async function blocks(parent, items, width, opts = {}) {
    for (const item of items) {
      if (item.kind === 'table') table(parent, item, width);
      else if (item.kind === 'button' || item.kind === 'anchor') await button(parent, item);
      else if (item.kind === 'field') {
        const field = stack(parent, item.text + ' field', width, 6);
        text(field, item.text, width, 14, { strong: true });
        const well = stack(field, 'Input', width, 0, 12, white);
        well.cornerRadius = 8; well.strokeAlign = 'INSIDE'; well.strokes = rule;
        well.minHeight = /^(Message|Notes)$/i.test(item.text) ? 112 : 48;
        text(well, item.helper || ' ', width - 24, 14);
      } else text(parent, item.text, width,
        item.kind === 'sub' ? 24 : opts.hero ? 18 : 16,
        { strong: item.kind === 'sub', center: opts.center, ranges: item.ranges });
    }
  }
  const existingChildren = route.children.map(c => ({ x: c.x, y: c.y, w: c.width, h: c.height }));
  const x = 100;
  const y = Math.max(1340, ...existingChildren.flatMap(c => c.x < x + 1440 && c.x + c.w > x && c.y > 1200 ? [c.y + c.h + 100] : []));
  const page = stack(route, name, 1440, 0, 0, white);
  const centered = ['confirmation', 'listing'].includes(input.type);
  const policy = ['policy', 'article'].includes(input.type);
  try {
    const hero = stack(page, 'Page introduction', 1440, 0, 0, paper);
    hero.paddingTop = centered ? 210 : 184;
    hero.paddingBottom = centered ? 112 : 80;
    hero.paddingLeft = hero.paddingRight = 80;
    hero.clipsContent = true;
    if (motifSource) {
      const pattern = motifSource.clone();
      hero.appendChild(pattern);
      pattern.layoutPositioning = 'ABSOLUTE';
      pattern.x = centered ? 810 : 590;
      pattern.y = 44;
      pattern.opacity = 0.62;
    }
    const hasArt = Boolean(input.cover && !centered && !policy);
    const comp = hasArt ? horizontal(hero, 'Hero copy and product visual', 1280, 64) : hero;
    if (hasArt) comp.counterAxisAlignItems = 'CENTER';
    const intro = stack(comp, 'Introduction copy', hasArt ? 664 : centered ? 944 : 1016, 20);
    if (centered) hero.counterAxisAlignItems = 'CENTER';
    text(intro, input.title, intro.width, policy ? 60 : hasArt ? 60 : 72, { strong: true, center: centered });
    await blocks(intro, input.intro, intro.width, { hero: true, center: centered });
    if (hasArt) {
      const source = await figma.getNodeByIdAsync(input.cover);
      if (!source || !source.width) throw Error('Missing hero visual ' + input.cover);
      const art = source.clone();
      const panel = stack(comp, 'Hero visual', 552, 0, 14, white);
      panel.cornerRadius = 24; panel.strokes = rule; panel.strokeAlign = 'INSIDE'; panel.clipsContent = true;
      panel.counterAxisAlignItems = 'CENTER';
      panel.appendChild(art);
      if (art.layoutPositioning === 'ABSOLUTE') art.layoutPositioning = 'AUTO';
      art.rescale(Math.min(524 / art.width, 420 / art.height));
    }
    if (input.articleCover) {
      const source = await figma.getNodeByIdAsync(input.articleCover);
      const visual = source.clone();
      const surface = stack(page, 'Article cover', 1440, 0, 0, paper);
      surface.counterAxisAlignItems = 'CENTER';
      surface.paddingBottom = 48;
      surface.appendChild(visual);
      visual.rescale(Math.min(840 / visual.width, 440 / visual.height));
      visual.cornerRadius = 18;
      visual.clipsContent = true;
    }
    if (input.workspace) {
      const w = input.workspace;
      const tool = stack(page, w.title, 1440, 24, 80, white);
      text(tool, w.title, 1280, 48, { strong: true });
      const stages = horizontal(tool, 'Steps', 1280, 0);
      stages.cornerRadius = 12; stages.clipsContent = true;
      w.stages.forEach((stage, i) => {
        const item = stack(stages, stage, 320, 4, 16, i === 0 ? [solid('DCEAFE')] : paper);
        text(item, stage, 288, 16, { strong: i === 0 });
      });
      const spread = horizontal(tool, 'Editor and document preview', 1280, 24);
      const edit = stack(spread, 'Payslip editor', 712, 20, 28, paper);
      const preview = stack(spread, 'Payslip preview', 544, 20, 24, paper);
      edit.cornerRadius = preview.cornerRadius = 16;
      for (const group of w.fields) {
        text(edit, group.title, 656, 24, { strong: true });
        const entries = group.items;
        for (let i = 0; i < entries.length; i += 2) {
          const row = horizontal(edit, 'Field row', 656, 16);
          for (const item of entries.slice(i, i+2)) {
            const cell = stack(row, item.text, 320, 0);
            await blocks(cell, [{kind:'field', ...item}], 320);
          }
        }
      }
      await button(edit, {text: 'Preview payslip', target: '#payslip-review'});
      text(preview, 'Preview payslip', 496, 24, { strong: true });
      const document = stack(preview, 'Payslip document', 496, 12, 24, white);
      document.cornerRadius = 10; document.strokes = rule; document.strokeAlign = 'INSIDE';
      text(document, 'Payslip', 448, 32, { strong: true });
      text(document, 'Company · Employee · Pay period', 448, 14);
      separator(document, 448);
      table(document, {rows:[['Summary','Amount'],['Gross pay','—'],['Deductions','—'],['Net pay','—']]}, 448);
      text(preview, 'Review employee information, dates, currency, earnings and deductions before export.', 496, 14);
      await button(preview, {text: 'Download PDF'});
      for (const [trigger, hash] of jumpLinks) {
        const dest = hash === 'payslip-review' ? document : hash === 'payslip-editor' ? tool : null;
        if (dest) await trigger.setReactionsAsync([{trigger:{type:'ON_CLICK'},actions:[{type:'NODE',destinationId:dest.id,navigation:'SCROLL_TO',transition:null,preserveScrollPosition:false}]}]);
      }
    }
    const region = stack(page, 'Page sections', 1440, 0);
    if (policy && input.sections.length) {
      const layout = horizontal(region, 'Document layout', 1440, 64);
      layout.paddingTop = 80; layout.paddingBottom = 80;
      layout.paddingLeft = layout.paddingRight = 80;
      const toc = stack(layout, 'On this page', 250, 12, 20, paper);
      toc.cornerRadius = 16; text(toc, 'On this page', 210, 18, { strong: true });
      const document = stack(layout, 'Document', 926, 48);
      for (const section of input.sections) {
        const target = stack(document, section.title || 'Page content', 926, 16);
        if (section.title) {
          text(target, section.title, target.width, 36, { strong: true });
          const item = text(toc, section.title, 210, 14);
          await item.setReactionsAsync([{ trigger: { type: 'ON_CLICK' }, actions: [{ type: 'NODE', destinationId: target.id, navigation: 'SCROLL_TO', transition: null, preserveScrollPosition: false }] }]);
        }
        await blocks(target, section.blocks, target.width);
      }
    } else {
      for (const [index, section] of input.sections.entries()) {
        if (section.cards?.length) {
          const grid = stack(region, section.title || 'Articles', 1440, 28, 80, white);
          if (section.title) text(grid, section.title, 1120, 48, { strong: true });
          for (let offset = 0; offset < section.cards.length; offset += 3) {
            const row = horizontal(grid, 'Article row', 1280, 42);
            for (const id of section.cards.slice(offset, offset + 3)) {
              const source = await figma.getNodeByIdAsync(id);
              if (!source) throw Error('An article card could not be resolved');
              row.appendChild(source.clone());
            }
          }
          await blocks(grid, section.blocks || [], 920);
          continue;
        }
        const tint = index % 3 === 2 || section.blocks.some(b => b.kind === 'field');
        const slab = stack(region, section.title || 'Page content', 1440, 24, 80, tint ? paper : white);
        const items = section.blocks;
        const names = items.filter(b => b.kind === 'sub').length;
        const hasFields = items.some(b => b.kind === 'field');
        if (section.title) text(slab, section.title, 1040, 48, { strong: true });
        if (names >= 2 && names <= 8 && !hasFields) {
          const cards = [];
          const top = [];
          for (const item of items) {
            if (item.kind === 'sub') cards.push({ title: item.text, blocks: [] });
            else (cards.length ? cards[cards.length - 1].blocks : top).push(item);
          }
          await blocks(slab, top, 880);
          const columns = names === 2 || names === 4 ? 2 : 3;
          const width = Math.floor((1280 - (columns - 1) * 20) / columns);
          for (let offset = 0; offset < cards.length; offset += columns) {
            const row = horizontal(slab, 'Feature row', 1280, 20);
            for (const c of cards.slice(offset, offset + columns)) {
              const panel = stack(row, c.title, width, 12, 24, tint ? white : paper);
              panel.cornerRadius = 16; panel.strokes = rule; panel.strokeAlign = 'INSIDE';
              text(panel, c.title, width - 48, 24, { strong: true });
              await blocks(panel, c.blocks, width - 48);
            }
          }
        } else {
          const width = hasFields ? 760 : 960;
          const content = hasFields ? stack(slab, 'Form panel', 824, 18, 32, white) : slab;
          if (hasFields) { content.cornerRadius = 16; content.strokes = rule; content.strokeAlign = 'INSIDE'; }
          await blocks(content, items, width);
          if (!tint && index === 0 && input.sections.length > 1) separator(slab, 1280);
        }
      }
    }
    if (input.related?.cards?.length) {
      const related = stack(page, input.related.title, 1440, 24, 80, paper);
      text(related, input.related.title, 1280, 48, { strong: true });
      const row = horizontal(related, 'Related articles', 1280, 42);
      for (const id of input.related.cards) {
        const source = await figma.getNodeByIdAsync(id);
        if (source) row.appendChild(source.clone());
      }
    }
    for (const [button, hash] of jumpLinks) {
      const words = hash.toLowerCase().replace(/-/g, ' ');
      const target = region.findOne(n => n.type === 'FRAME' && n.name.toLowerCase().includes(words));
      if (target) await button.setReactionsAsync([{ trigger: { type: 'ON_CLICK' }, actions: [{ type: 'NODE', destinationId: target.id, navigation: 'SCROLL_TO', transition: null, preserveScrollPosition: false }] }]);
    }
    page.appendChild(footer.clone());
    const header = nav.clone();
    page.appendChild(header);
    header.layoutPositioning = 'ABSOLUTE'; header.x = 0; header.y = 0;
    page.x = x; page.y = y;
    if (route.height < y + page.height + 100) route.resizeWithoutConstraints(route.width, y + page.height + 100);
    page.x = x; page.y = y;
    figma.commitUndo();
    return { id: page.id, width: page.width, height: page.height, sectionCount: input.sections.length, textCount: page.findAll(n => n.type === 'TEXT').length };
  } catch (e) {
    page.remove();
    throw e;
  }
}

async function buildCopyRouteFromPlan(planPath) {
  const plan = JSON.parse(fs.readFileSync(planPath, 'utf8').replace(/^\uFEFF/, ''));
  const code = '(' + buildCopyRoute.toString() + ')(' + JSON.stringify(plan) + ')';
  const result = await runFigmaCode(code, 85000);
  console.log(JSON.stringify(result));
}



function readReferenceSource(filename) {
  const raw = fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, '');
  const line = raw.split(/\r?\n/).find(value => value.startsWith('['));
  if (!line) throw new Error('Missing Browse data in ' + filename);
  return JSON.parse(line);
}

function makeReferenceBlocks(route, extra) {
  const titles = {
    '/agents': 'Artificial colleagues. Natural collaboration.',
    '/asks': 'Turn workplace requests into actionable issues',
    '/mobile': 'The portable companion to the Linear system',
    '/security': 'Safe, secure, and private',
    '/download': 'Download Linear',
    '/brand': 'Linear Brand Guidelines',
  };
  const cleanTitle = (route.title || '').replace(/\s+[–—-]\s+Linear.*$/, '').trim();
  const title = titles[route.path] || route.h1 || extra?.headings.find(([level]) => level === 1)?.[1] || cleanTitle;
  if (!title || route.status !== 200) throw new Error('Unverified source route ' + route.path);
  const lead = (route.supporting || route.content.find(item => item.kind === 'body' && item.text.length > 45)?.text || '').trim();
  const actions = route.actions.slice(0,3);
  if (route.path === '/signals') actions.push({text:'Join the waitlist',href:null});
  if (route.path === '/contact/sales') actions.push({text:'Contact support',href:'/contact/support'});
  if (route.path === '/releases/figma') actions.push(
    {text:'See demo',href:'https://www.youtube.com/watch?v=zSGA1lJvz6A'},
    {text:'Get plugin',href:'https://www.figma.com/community/plugin/1221187540287746170/Linear'});
  const blocks = [{kind:'hero',title,lead,path:route.path,url:route.url,actions}];
  if (route.path === '/releases/figma') blocks.push({kind:'section',title:'Linear × Figma file',
    items:[{kind:'body',text:'Embedded Figma file in the source page.'}]});
  if (route.path === '/') blocks.push({kind:'cards',title:'Product workflow',items:[
    ['Intake','Capture customer input'],['Plan','Prioritize work'],['Build','Coordinate execution'],['Review','Check what changed'],
  ]});
  if (route.path === '/agents') blocks.push({kind:'cards',title:'Delegation workflow',items:[
    ['Assign','Choose an agent for the issue'],['Follow','Track progress in context'],['Review','Check the result before closing the loop'],
  ]});
  if (route.path === '/pricing') blocks.push({kind: 'cards', title: 'Plans', items: [
    ['Free', '$0'], ['Basic', '$10 per user / month, billed yearly'],
    ['Business', '$16 per user / month, billed yearly'], ['Enterprise', 'Custom'],
  ]});
  const formRoute = /^(\/contact\/|\/startups$|\/security\/vulnerability$)/.test(route.path);
  const forms = formRoute ? (extra?.forms?.length ? extra.forms.slice() : route.fields.map(label => ({label,type:'input'}))) : [];
  if (route.path === '/contact/sales') forms.splice(0,forms.length,
    {label:'Full name',hint:'Kevin Flynn'},{label:'Work email',hint:'kevin@encom.com'},
    {label:'Company size',hint:'Select size…'},{label:'Tell us about your requirements',hint:'I’m interested in Linear for my team…',type:'textarea'});
  if (route.path === '/contact/demo') {
    forms.splice(0, forms.length, {label:'Full name',hint:'Kevin Flynn'}, {label:'Work email',hint:'kevin@encom.com'},
      {label:'Company name',hint:'Encom'}, {label:'Company size',hint:'Select size…'},
      {label:'What are you looking to solve?',hint:'I’m interested in Linear for my team…',type:'textarea'});
  }
  if (forms.length) blocks.push({kind:'fields',title:route.path === '/contact/demo' ? 'Book a demo' : route.path === '/contact/sales' ? 'Tell us how we can help' : 'Form',items:forms});
  const entries = extra?.links?.filter(([, url]) => {
    if (route.path === '/integrations') return /^\/integrations\/[^/?#]+$/.test(url);
    if (route.path === '/integrations/agents') return /^\/integrations\/[^/?#]+$/.test(url) && url !== '/integrations/agents';
    if (route.path === '/careers') return /^\/careers\/[^/?#]+$/.test(url);
    if (route.path === '/customers') return /^\/customers\/[^/?#]+$/.test(url);
    if (route.path === '/method') return /^\/method\/[^/?#]+$/.test(url);
    return false;
  }) || [];
  if (entries.length) {
    const count = route.path === '/integrations/agents' ? 6 : 9;
    const featured = entries.slice(0, count).map(([label, url]) => [label, '', 'https://linear.app' + url]);
    blocks.push({kind:'cards', title:route.path === '/method' ? 'Chapters' : 'Featured',items:featured});
    if (entries.length > count) blocks.push({kind:'list',title:'Directory', items:entries.slice(count, count + 44).map(([label,url]) => [label,'https://linear.app'+url])});
  }

  const rows = route.content.filter(item => item.kind === 'row');
  let entriesInSection = [];
  let heading = '';
  function flush() {
    if (heading || entriesInSection.length) blocks.push({kind: /^(Home|Product|Campaigns and releases)$/.test(route.group) && heading && entriesInSection.length ? 'split' : 'section', title: heading || 'Overview', items: entriesInSection});
    entriesInSection = [];
  }
  const content = route.content.length ? route.content : [
    ...(extra?.headings || []).map(([level,text]) => ({kind:'heading',level,text})),
    ...(extra?.body || []).map(text => ({kind:'body',text})),
  ];
  const seen = new Set([route.h1,title,lead].filter(Boolean));
  const isEditorial = /^(\/now\/|\/changelog\/|\/privacy$|\/method\/|\/careers\/)/.test(route.path);
  const hasH2 = content.some(item => item.kind === 'heading' && item.level === 2);
  let bodyCount = 0;
  for (const item of content) {
    if (item.kind === 'row' || item.level === 1 || seen.has(item.text) || item.text === 'Trip summary build this') continue;
    seen.add(item.text);
    if (item.kind === 'heading') {
      if (item.level <= (hasH2 ? 2 : 3)) {
        flush();
        heading = item.text;
      } else entriesInSection.push(item);
    } else if (item.kind === 'item' || bodyCount < (isEditorial ? 12 : 24)) {
      if (entriesInSection.length < 10) entriesInSection.push(item);
      bodyCount += item.kind === 'body' ? 1 : 0;
    }
  }
  flush();
  if (rows.length) {
    const chosen = route.path === '/pricing' ? rows : rows.slice(0, 20);
    for (let start = 0; start < chosen.length; start += 12) {
      blocks.push({kind:'table',title:start === 0 ? (route.path === '/pricing' ? 'Feature comparison' : 'Data table') : '',
        items:chosen.slice(start,start+12).map(item => item.text.split(' | '))});
    }
  }
  return blocks;
}

async function applyReferenceChunk(pageId, request) {
  const page = await figma.getNodeByIdAsync(pageId);
  if (!page || page.type !== 'PAGE' || figma.currentPage.id !== pageId) throw new Error('The target page is not active');
  const width = 1000;
  const column = 1096;
  const pad = 56;
  const ink = {r:.114,g:.114,b:.102};
  const muted = {r:.32,g:.31,b:.27};
  const accent = {r:.17,g:.24,b:.56};
  const paper = {r:.985,g:.978,b:.952};
  const tint = {r:.905,g:.907,b:.975};
  const rule = {r:.865,g:.85,b:.80};
  const solid = color => [{type:'SOLID', color}];
  const font = {family:'Inter',style:'Regular'};
  const bold = {family:'Inter',style:'Bold'};
  await Promise.all([figma.loadFontAsync(font),figma.loadFontAsync(bold)]);

  let group = page.children.find(node => node.getPluginData('referenceGroup') === request.group);
  if (!group) {
    const owned = page.children.filter(node => node.getPluginData('referenceGroup'));
    const baseline = owned.reduce((bottom,node) => Math.max(bottom,node.y + node.height), request.originY);
    group = figma.createSection();
    group.name = 'Linear · ' + request.group;
    group.setPluginData('referenceGroup',request.group);
    group.x = request.originX;
    group.y = baseline + (owned.length ? 144 : 0);
    group.resizeWithoutConstraints(request.count * column + 16,220);
  }
  let route = group.children.find(node => node.getPluginData('referenceRoute') === request.path);
  if (route && route.getPluginData('referenceRevision') !== request.revision) {
    if (!request.replace) throw new Error('Select the route explicitly to update an earlier reference revision: ' + request.path);
    route.remove();
    route = null;
  }
  if (!route) {
    route = figma.createFrame();
    group.appendChild(route);
    route.name = request.path + ' · ' + request.title;
    route.setPluginData('referenceRoute',request.path);
    route.setPluginData('sourceUrl',request.url);
    route.setPluginData('referenceRevision',request.revision);
    route.resize(width,120);
    route.x = pad + request.index * column;
    route.y = 72;
    route.fills = solid(paper);
    route.layoutMode = 'VERTICAL';
    route.primaryAxisSizingMode = 'AUTO';
    route.counterAxisSizingMode = 'FIXED';
    route.paddingBottom = 32;
  }

  function frame(parent, name, frameWidth, options = {}) {
    const node = figma.createFrame();
    parent.appendChild(node);
    node.name = name;
    node.resize(frameWidth, 1);
    node.fills = options.color ? solid(options.color) : [];
    node.layoutMode = options.horizontal ? 'HORIZONTAL' : 'VERTICAL';
    node.primaryAxisSizingMode = options.horizontal ? 'FIXED' : 'AUTO';
    node.counterAxisSizingMode = options.horizontal ? 'AUTO' : 'FIXED';
    node.itemSpacing = options.gap || 0;
    node.paddingTop = node.paddingBottom = options.y || 0;
    node.paddingLeft = node.paddingRight = options.x || 0;
    node.clipsContent = false;
    return node;
  }

  function text(parent, value, options = {}) {
    if (!value) return;
    const node = figma.createText();
    parent.appendChild(node);
    node.name = options.name || value.slice(0,55);
    node.fontName = options.bold ? bold : font;
    node.fontSize = options.size || 16;
    node.fills = solid(options.color || ink);
    node.lineHeight = {unit:'PERCENT',value:options.leading || 135};
    node.characters = value;
    if (options.width) {
      node.resize(options.width,16);
      node.textAutoResize = 'HEIGHT';
    } else node.textAutoResize = 'WIDTH_AND_HEIGHT';
    if (options.link) node.hyperlink = {type:'URL',value:options.link};
    return node;
  }

  function divider(section, lineWidth) {
    const line = figma.createRectangle();
    section.appendChild(line);
    line.name = 'Divider';
    line.resize(lineWidth,1);
    line.fills = solid(rule);
  }

  function build(block, order) {
    if (route.children.some(node => node.getPluginData('referenceBlock') === String(order))) return;
    const inner = width - pad * 2;
    let panel;
    try {
      panel = frame(route,block.title || (block.kind === 'table' ? 'Table rows' : 'Content'),width,
        {x:pad,y:block.kind === 'hero' ? 52 : block.kind === 'table' && !block.title ? 0 : 26,
          gap:block.kind === 'table' ? 0 : 12,color:block.kind === 'hero' ? tint : undefined});
      if (block.kind === 'hero') {
        text(panel,'linear.app' + block.path,{size:14,bold:true,color:accent,link:block.url,name:'Source link'});
        text(panel,block.title,{size:52,bold:true,width:inner - 96,leading:106,name:'Page heading'});
        text(panel,block.lead,{size:18,width:Math.min(inner,620),color:muted,name:'Introduction'});
        if (block.actions.length) {
          const links = frame(panel,'Page actions',inner,{horizontal:true,gap:24,y:6});
          for (const action of block.actions) {
            const href = /^https?:\/\//.test(action.href || '') ? action.href : /^\/[^/]/.test(action.href || '') ? 'https://linear.app' + action.href : undefined;
            text(links,action.text,{size:14,bold:true,color:accent,link:href});
          }
        }
      } else {
        if (block.kind !== 'table') divider(panel,inner);
        if (block.kind !== 'split') text(panel,block.title,{size:26,bold:true,width:inner,leading:115});
        if (block.kind === 'split') {
          const row = frame(panel,'Feature section',inner,{horizontal:true,gap:44,y:9});
          text(row,block.title,{size:29,bold:true,width:350,leading:114});
          const details = frame(row,'Feature details',inner-394,{gap:12});
          for (const item of block.items) text(details,item.text,{size:item.kind==='heading'?17:16,
            bold:item.kind!=='body',width:inner-394,color:item.kind==='body'?muted:ink});
        } else if (block.kind === 'section') {
          for (const item of block.items) {
            text(panel,item.text,{size:item.kind === 'heading' ? 17 : 16,
              bold:item.kind !== 'body',width:Math.min(inner,718),color:item.kind === 'body' ? muted : ink});
          }
        } else if (block.kind === 'cards') {
          const columns = block.items.length === 4 ? 4 : 3;
          const cardWidth = (inner - 16 * (columns - 1)) / columns;
          for (let start = 0; start < block.items.length; start += columns) {
            const row = frame(panel,'Card row',inner,{horizontal:true,gap:16,y:3});
            for (const [label,detail,link] of block.items.slice(start,start+columns)) {
              const card = frame(row,'Card · '+label,cardWidth,{x:14,y:18,gap:6,color:tint});
              text(card,label,{size:17,bold:true,width:cardWidth-28,link});
              text(card,detail,{size:14,width:cardWidth-28,color:muted});
            }
          }
        } else if (block.kind === 'list') {
          for (const [label,link] of block.items) text(panel,label,{size:15,width:inner,color:accent,link});
        } else if (block.kind === 'fields') {
          for (const field of block.items) {
            const control = frame(panel,'Field · ' + field.label,520,{gap:6});
            text(control,field.label,{size:15,bold:true,width:520});
            const surface = frame(control,field.type === 'textarea' ? 'Multiline field' : 'Field input',520,{x:12,y:12,color:tint});
            text(surface,field.hint || ' ',{size:14,width:496,color:muted});
          }
        } else if (block.kind === 'table') {
          for (const [index,cells] of block.items.entries()) {
            const row = frame(panel,'Table row',inner,{horizontal:true,x:8,y:8,gap:6,color:index%2===0?tint:undefined});
            const cols = Math.min(6,cells.length);
            const cellWidth = (inner-16-6*(cols-1))/cols;
            for (const [cellIndex,cell] of cells.slice(0,cols).entries()) {
              text(row,cell || ' ',{size:13,width:cellWidth,bold:cellIndex===0});
            }
          }
        }
      }
      panel.setPluginData('referenceBlock',String(order));
    } catch (error) {
      panel?.remove();
      throw error;
    }
  }

  for (const [index,block] of request.blocks.entries()) build(block,request.start + index);
  const height = Math.ceil(Math.max(220,...group.children.map(node=>node.y+node.height+pad)));
  group.resizeWithoutConstraints(request.count*column+16,height);
  return {id:route.id,groupId:group.id,path:request.path,count:route.children.length,height:route.height,
    textCount:route.findAll(node=>node.type==='TEXT').length};
}

async function importReferenceRoutes(inputDirectory, pageId, groupLimit, groupStart = '0', selectedPaths = '') {
  if (!targetFileKey || !pageId) throw new Error('Pass --file, input directory and page id');
  const files = fs.readdirSync(inputDirectory).filter(name => /^group-\d+\.raw$/.test(name))
    .sort((left,right) => Number(left.match(/\d+/)[0])-Number(right.match(/\d+/)[0]));
  const supplementPath = path.join(inputDirectory,'supplement.raw');
  const supplements = new Map(fs.existsSync(supplementPath)
    ? readReferenceSource(supplementPath).map(entry=>[entry.path,entry]) : []);
  const groups = files.map(name=>readReferenceSource(path.join(inputDirectory,name)));
  const existing = await runFigmaCode('figma.currentPage.id === ' + JSON.stringify(pageId) +
    ' ? figma.currentPage.children.filter(n=>!n.getPluginData("referenceGroup")).map(n=>[n.x,n.y,n.height]) : null',15000);
  if (!existing) throw new Error('The target page is not active');
  const originX = existing.length ? Math.min(...existing.map(item=>item[0])) : 0;
  const originY = existing.length ? Math.max(...existing.map(item=>item[1]+item[2]))+180 : 0;
  const startGroup = Number(groupStart);
  const countGroups = groupLimit === undefined ? groups.length : Number(groupLimit);
  const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));
  const selected = new Set(csv(selectedPaths));
  for (const routes of groups.slice(startGroup,startGroup+countGroups)) {
    for (const [index,route] of routes.entries()) {
      if (selected.size && !selected.has(route.path)) continue;
      const blocks = makeReferenceBlocks(route,supplements.get(route.path));
      const base = {group:route.group,count:routes.length,index,path:route.path,
        url:route.url,title:blocks[0].title,originX,originY,replace:selected.has(route.path),revision:['/pricing','/signals','/contact/sales','/releases/2022','/releases/figma','/about','/careers'].includes(route.path)?'3':'2'};
      let result;
      for (let start=0;start<blocks.length;start+=4) {
        const request = {...base,start,blocks:blocks.slice(start,start+4)};
        result = await runIconBatch(applyReferenceChunk,pageId,request);
        if (!result?.id || result.path!==route.path || result.count<start+request.blocks.length)
          throw new Error('Canvas verification failed for ' + route.path + ', block ' + start);
        if (start+4<blocks.length) await pause(1150);
      }
      console.log(JSON.stringify({...result,expected:blocks.length}));
      await pause(1300);
    }
  }
}



async function readReferenceRoutes(manifestPath, outputDirectory, tabId, groupLimit, groupStart = '0') {
  if (!manifestPath || !outputDirectory || !tabId) throw new Error('Pass manifest, output directory and Browse tab id');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  const origin = new URL(manifest.origin).origin;
  if (!/^https:\/\//.test(origin) || !Array.isArray(manifest.groups)) throw new Error('Expected HTTPS origin and route groups');
  const target = path.resolve(outputDirectory);
  fs.mkdirSync(target,{recursive:true});
  const groups = manifest.groups;
  const first = Number(groupStart);
  const last = Math.min(groups.length, first + Number(groupLimit || groups.length));
  const { spawn } = require('node:child_process');

  for (let index = first; index < last; index++) {
    const [group,...paths] = groups[index];
    const input = {origin,group,paths,publicHome:manifest.publicHome || '/'};
    const script = '(' + collectReferenceRouteSource.toString() + ')(' + JSON.stringify(input) + ')';
    const stdout = await new Promise((resolve,reject)=>{
      const child = spawn('browse',['execute','--file','-','--tab',String(tabId),'--timeoutMs','90000'],{windowsHide:true});
      const out = [];
      const errors = [];
      child.stdout.on('data',chunk=>out.push(chunk));
      child.stderr.on('data',chunk=>errors.push(chunk));
      child.on('error',reject);
      child.on('close',status=>{
        if (status !== 0) reject(new Error(Buffer.concat(errors.length ? errors : out).toString('utf8') || 'Browse exited with code '+status));
        else resolve(Buffer.concat(out).toString('utf8'));
      });
      child.stdin.end('return '+script,'utf8');
    });
    const line = stdout.split(/\r?\n/).find(value=>value.startsWith('['));
    if (!line) throw new Error('No usable Browse output for ' + group);
    const result = JSON.parse(line);
    if (result.length !== paths.length || result.some((row,i)=>row.path!==paths[i] || row.status!==200))
      throw new Error('Source verification failed for '+group+': '+JSON.stringify(result.filter(row=>row.status!==200)));
    const filename = path.join(target,'group-'+index+'.raw');
    fs.writeFileSync(filename+'.tmp',line+'\n',{encoding:'utf8'});
    fs.renameSync(filename+'.tmp',filename);
    console.log(JSON.stringify({group,index,routes:result.length}));
    await new Promise(resolve=>setTimeout(resolve,1200));
  }
}

async function collectReferenceRouteSource({origin,group,paths,publicHome}) {
  const currentUrl = await page.url();
  if (currentUrl !== origin && !currentUrl.startsWith(origin + '/')) throw new Error('Open the manifest origin in the specified Browse tab');
  const entries = [];
  for (const route of paths) {
    if (!route.startsWith('/') || route.startsWith('//')) throw new Error('Expected a root-relative route');
    const pathToRead = route === '/' ? publicHome : route;
    if (!pathToRead.startsWith('/') || pathToRead.startsWith('//')) throw new Error('Expected a root-relative public homepage');
    const record = await page.evaluate(async ({group,route,pathToRead,origin})=>{
      const response = await fetch(pathToRead,{credentials:'omit',signal:AbortSignal.timeout(12000)});
      if (new URL(response.url).origin!==origin) throw new Error('Source redirected outside the manifest origin');
      const d = new DOMParser().parseFromString(await response.text(),'text/html');
      const root = d.querySelector('main') || d.body;
      const normalize = value => (value || '').replace(/[\u200b\u2060]/g,'').replace(/\s+/g,' ').trim();
      const text = node => normalize(node?.textContent);
      const inView = node => !node.closest('script,style,noscript,template,[hidden],[aria-hidden=true],svg');
      const short = (value,max) => value.length<=max ? value : value.slice(0,max).replace(/\s+\S*$/,'')+'…';
      const content = [];
      const seen = new Set();
      for (const node of root.querySelectorAll('h1,h2,h3,h4,[role=heading],p,summary,[role=row],tr')) {
        if (!inView(node)) continue;
        const row = node.matches('[role=row],tr');
        const label = row ? [...node.children].map(text).join(' | ') : text(node);
        if (!label || seen.has(label) || node.tagName==='P' && label.length<8) continue;
        seen.add(label);
        const level = /^H[1-4]$/.test(node.tagName) ? Number(node.tagName[1])
          : node.matches('[role=heading]') ? Number(node.getAttribute('aria-level') || 2) : 0;
        content.push({kind:row?'row':node.matches('summary')?'item':level?'heading':'body',
          level,text:short(label,level?200:150)});
      }
      const actions = [...root.querySelectorAll('a[href],button')].filter(inView).map(node=>({text:text(node),href:node.getAttribute('href')}))
        .filter(action=>/^(get started|request a demo|contact sales|contact support|download|sign up|open app|watch .+|apply now|book a demo|start building|read guidelines)$/i.test(action.text))
        .filter((action,index,list)=>list.findIndex(item=>item.text===action.text)===index).slice(0,7);
      const fields = [...new Set([...root.querySelectorAll('label')].filter(inView).map(text).filter(value=>value && value.length<65))].slice(0,14);
      return {group,path:route,url:origin+route,checked:response.url,status:response.status,
        title:d.title,h1:content.find(item=>item.level===1)?.text || text(root.querySelector('h1')),
        supporting:short(normalize(d.querySelector('meta[name="description"]')?.content),210),
        content:content.slice(0,210),actions,fields,media:root.querySelectorAll('img,video,canvas').length};
    },{origin,group,route,pathToRead});
    entries.push(record);
    await new Promise(resolve=>setTimeout(resolve,250));
  }
  return JSON.stringify(entries);
}



async function verifyReferenceRoutes(inputDirectory,pageId) {
  const files=fs.readdirSync(inputDirectory).filter(name=>/^group-\d+\.raw$/.test(name));
  const routes=files.flatMap(name=>readReferenceSource(path.join(inputDirectory,name)));
  const result=await runIconBatch(async id=>{
    const page=await figma.getNodeByIdAsync(id);
    if (!page || page.type!=='PAGE') throw new Error('Missing destination page');
    const groups=page.children.filter(node=>node.getPluginData('referenceGroup'));
    return {page:page.name,groups:groups.map(group=>({id:group.id,name:group.getPluginData('referenceGroup'),
      routes:group.children.filter(node=>node.getPluginData('referenceRoute')).map(node=>{
        const layers=node.findAll(layer=>layer.type==='TEXT');
        return {id:node.id,path:node.getPluginData('referenceRoute'),url:node.getPluginData('sourceUrl'),
          blocks:node.children.length,text:layers.length,
          sourceLink:layers.some(layer=>layer.name==='Source link' && layer.hyperlink?.type==='URL' && layer.hyperlink.value===node.getPluginData('sourceUrl')),
          fits:node.x+node.width<=group.width+.5 && node.y+node.height<=group.height+.5};
      })}))};
  },pageId);
  const found=result.groups.flatMap(group=>group.routes);
  const expected=new Set(routes.map(route=>route.path));
  const actual=new Set(found.map(route=>route.path));
  const extra=found.filter(route=>!expected.has(route.path)).map(route=>route.path);
  const missing=[...expected].filter(route=>!actual.has(route));
  const invalid=found.filter(route=>route.blocks<1 || route.text<2 || !route.sourceLink || !route.fits);
  console.log(JSON.stringify({page:result.page,expected:expected.size,found:found.length,
    groups:result.groups.map(group=>({id:group.id,name:group.name,routes:group.routes.length})),
    text:found.reduce((total,route)=>total+route.text,0),missing,extra,invalid,
    duplicates:found.length-actual.size},null,2));
  if (missing.length || extra.length || invalid.length || found.length!==actual.size)
    throw new Error('Reference audit found missing, unexpected, duplicated, or invalid routes');
}


// Replace fixed slot content with a normal component layout while retaining the
// existing main component and its default child layers.
async function configureFixedSlots(entries, preview, migrateRows) {
  figma.skipInvisibleInstanceChildren = false;

  async function visualKey(node) {
    const bytes = await node.exportAsync({ format: 'PNG' });
    let hash = 2166136261;
    for (const byte of bytes) hash = Math.imul(hash ^ byte, 16777619);
    return bytes.length + ':' + hash;
  }

  const jobs = [];
  for (const [id, controls] of entries) {
    const slot = await figma.getNodeByIdAsync(id);
    if (!slot || slot.type !== 'SLOT') throw new Error('Missing slot ' + id);
    let master = slot.parent;
    while (master && master.type !== 'COMPONENT') master = master.parent;
    if (!master) throw new Error('Missing main component for ' + id);
    const owner = master.parent.type === 'COMPONENT_SET' ? master.parent : master;
    const key = slot.componentPropertyReferences?.slotContentId;
    if (!key || owner.componentPropertyDefinitions[key]?.type !== 'SLOT') {
      throw new Error('Missing slot property for ' + id);
    }

    const instances = await master.getInstancesAsync();
    const descendants = slot.findAll();
    const childIds = [slot, ...descendants].map(node => node.id);
    for (const instance of instances) {
      const suffix = instance.id.replace(/^I/, '');
      const placed = await figma.getNodeByIdAsync('I' + suffix + ';' + id);
      if (!placed || placed.type !== 'SLOT') throw new Error('Missing placed slot for ' + instance.id);
      const placedIds = placed.findAll().map(node => node.id);
      if (!migrateRows && (placedIds.length !== descendants.length ||
          descendants.some((node, index) => placedIds[index].split(';').at(-1) !== node.id.split(';').at(-1)) ||
          [instance, ...owningInstances(instance)].some(parent => parent.overrides.some(override =>
            childIds.some(child => override.id.endsWith(';' + child)))))) {
        throw new Error('Placed slot has customized content ' + placed.id);
      }
    }
    jobs.push({ slot, master, owner, key, controls, instances,
      before: await visualKey(instances[0] || master) });
  }
  if (migrateRows) return migrateRows(jobs, replaceSlot, visualKey);

  function owningInstances(node) {
    const parents = [];
    for (let parent = node.parent; parent; parent = parent.parent) {
      if (parent.type === 'INSTANCE') parents.push(parent);
    }
    return parents;
  }

  async function replaceSlot(slot, owner, controls) {
    const children = [...slot.children];
    const parent = slot.parent;
    const frame = figma.createFrame();
    frame.name = slot.name;
    frame.resizeWithoutConstraints(slot.width, slot.height);
    frame.fills = slot.fills;
    frame.strokes = slot.strokes;
    frame.effects = slot.effects;
    frame.clipsContent = slot.clipsContent;
    frame.opacity = slot.opacity;
    frame.visible = slot.visible;
    for (const field of ['blendMode', 'strokeAlign', 'strokeTopWeight', 'strokeRightWeight',
      'strokeBottomWeight', 'strokeLeftWeight', 'topLeftRadius', 'topRightRadius',
      'bottomLeftRadius', 'bottomRightRadius', 'cornerSmoothing']) {
      if (slot[field] !== undefined) frame[field] = slot[field];
    }
    if (slot.layoutMode !== 'NONE') {
      frame.layoutMode = slot.layoutMode;
      for (const field of ['primaryAxisAlignItems', 'counterAxisAlignItems', 'itemSpacing',
        'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom', 'itemReverseZIndex']) {
        frame[field] = slot[field];
      }
    }
    const placement = Object.fromEntries(['x', 'y', 'constraints', 'layoutPositioning',
      'layoutSizingHorizontal', 'layoutSizingVertical', 'minWidth', 'maxWidth',
      'minHeight', 'maxHeight'].map(field => [field, slot[field]]));
    const position = parent.children.indexOf(slot);
    for (const child of children) {
      const { x, y, width, height, constraints, layoutSizingHorizontal, layoutSizingVertical, layoutPositioning } = child;
      frame.appendChild(child);
      if (frame.layoutMode !== 'NONE') {
        child.layoutPositioning = layoutPositioning;
        child.layoutSizingHorizontal = layoutSizingHorizontal;
        child.layoutSizingVertical = layoutSizingVertical;
      }
      if (frame.layoutMode === 'NONE' || layoutPositioning === 'ABSOLUTE') {
        if (child.width !== width || child.height !== height) child.resizeWithoutConstraints(width, height);
        child.x = x;
        child.y = y;
        child.constraints = constraints;
      }
    }
    slot.remove();
    parent.insertChild(position, frame);
    if (parent.layoutMode !== 'NONE') frame.layoutPositioning = placement.layoutPositioning;
    if (parent.layoutMode === 'NONE' || placement.layoutPositioning === 'ABSOLUTE') {
      frame.x = placement.x;
      frame.y = placement.y;
      frame.constraints = placement.constraints;
    }
    frame.layoutSizingHorizontal = placement.layoutSizingHorizontal;
    frame.layoutSizingVertical = placement.layoutSizingVertical;
    for (const field of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight']) frame[field] = placement[field];

    for (const [kind, index, name] of controls) {
      const child = Array.isArray(index)
        ? index.slice(1).reduce((node, segment) => node?.children?.[segment], children[index[0]])
        : children[index];
      if (kind === 'expose') {
        child.isExposedInstance = true;
      } else {
        const field = kind === 'text' ? 'characters' : 'visible';
        const type = kind === 'text' ? 'TEXT' : 'BOOLEAN';
        const target = child || frame;
        if (kind === 'text') await figma.loadFontAsync(target.fontName);
        const existing = Object.keys(owner.componentPropertyDefinitions)
          .find(key => key.split('#')[0] === name && owner.componentPropertyDefinitions[key].type === type);
        const property = existing || owner.addComponentProperty(name, type, target[field]);
        target.componentPropertyReferences = { ...target.componentPropertyReferences, [field]: property };
      }
    }
    return frame;
  }

  if (preview) {
    const results = [];
    const geometry = node => [node.x, node.y, node.width, node.height, node.layoutAlign,
      node.layoutGrow, node.layoutSizingHorizontal, node.layoutSizingVertical, node.layoutMode,
      node.primaryAxisSizingMode, node.counterAxisSizingMode, node.children?.map(child =>
        [child.name, child.x, child.y, child.width, child.height, child.layoutSizingHorizontal, child.layoutSizingVertical])];
    for (const {slot, master, controls} of jobs) {
      const clone = master.clone();
      try {
        const path = [];
        for (let node = slot; node !== master; node = node.parent) {
          path.unshift(node.parent.children.indexOf(node));
        }
        const cloneSlot = path.reduce((node, index) => node.children[index], clone);
        const before = await visualKey(clone);
        const oldGeometry = geometry(cloneSlot);
        const frame = await replaceSlot(cloneSlot, clone, controls);
        const matches = before === await visualKey(clone);
        results.push({ id: slot.id, matches, ...(matches ? {} : {oldGeometry, newGeometry:geometry(frame)}) });
      } finally {
        clone.remove();
      }
    }
    return results;
  }

  const results = [];
  for (const {slot, master, owner, key, controls, instances, before} of jobs) {
    const slotId = slot.id;
    const frame = await replaceSlot(slot, owner, controls);
    if (!owner.findAllWithCriteria({types:['SLOT']}).some(node =>
      node.componentPropertyReferences?.slotContentId === key)) owner.deleteComponentProperty(key);
    results.push({ slot: slotId, frame: frame.id, master: master.id, instances: instances.length,
      matches: before === await visualKey(instances[0] || master) });
  }
  return results;
}

async function configureListItemRows(jobs, replaceSlot, visualKey, apply, debug) {
  const [job] = jobs;
  const {slot, master, owner, key, instances} = job;
  const layout = master.name;
  const isAction = layout === 'Layout=With icon and trailing action';
  const isStatus = layout === 'Layout=With media and status';
  const isSeries = layout === 'Layout=With series marker';
  if (!isAction && !isStatus && !isSeries) throw new Error('Unsupported list item layout ' + layout);
  const at = (node, path) => [...path].reduce((parent, index) => parent?.children?.[Number(index)], node);
  const values = node => Object.fromEntries(Object.entries(node.componentProperties)
    .map(([key, property]) => [key, property.value]));
  const instanceSlot = instance => instance.findAllWithCriteria({types:['SLOT']})
    .find(node => node.id.endsWith(';' + slot.id));
  const framePadding = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'itemSpacing'];
  const getSpacing = node => Object.fromEntries(framePadding.map(field => [field, node[field]]));
  const localThemes = (await figma.variables.getLocalVariableCollectionsAsync()).filter(collection => collection.modes.length > 1);
  function iconPaints(icon) {
    const result = [];
    function walk(node, path) {
      for (const field of ['fills', 'strokes']) {
        if (Array.isArray(node[field])) result.push({path, field, paints: node[field]});
      }
      (node.children ?? []).forEach((child, index) => walk(child, [...path, index]));
    }
    walk(icon, []);
    return result;
  }

  async function read(source) {
    if (isSeries) return {
      title: at(source, '20').characters, detail: at(source, '21').characters,
      marker: at(source, '1').boundVariables.fills[0].id,
    };
    const description = at(source, '0110');
    const emphasis = isAction ? description.getStyledTextSegments(['fontName'])[0] : null;
    const prefix = emphasis?.fontName.style === 'Medium' && emphasis.end < description.characters.length
      ? emphasis.characters : '';
    return {
      title: at(source, '0100').characters, description: description.characters.slice(prefix.length),
      end: values(at(source, '1')),
      ...(isAction ? {
        prefix,
        icon: (await at(source, '000').getMainComponentAsync()).id,
        iconPaints: iconPaints(at(source, '000')),
        amount: at(source, '01111')?.characters,
        suffix: at(source, '0112')?.characters,
        iconSpacing: getSpacing(at(source, '00')),
        textSpacing: getSpacing(at(source, '01')),
      } : {
        avatar: values(at(source, '00')),
        avatarPaints: iconPaints(at(source, '00')).filter(entry =>
          entry.paints.some(paint => paint.type === 'IMAGE')),
        detail: at(source, '0112')?.characters,
        badgeHeight: at(source, '1').height,
      }),
    };
  }

  const defaults = await read(slot);
  const defaultFonts = slot.findAllWithCriteria({types: ['TEXT']}).flatMap(node =>
    node.getRangeAllFontNames(0, node.characters.length));
  const uniqueFonts = new Map(defaultFonts.map(font => [font.family + '/' + font.style, font]));
  await Promise.all([...uniqueFonts.values()].map(font => figma.loadFontAsync(font)));
  const sources = [];
  const comparable = value => JSON.stringify(value);
  function normalized(data, instance) {
    const scale = instance?.scaleFactor ?? 1;
    if (isStatus) return {...data, badgeHeight: Math.round(data.badgeHeight / scale * 1000) / 1000};
    if (!isAction) return data;
    const normalizeSpacing = spacing => Object.fromEntries(Object.entries(spacing)
      .map(([key, value]) => [key, Math.round(value / scale * 1000) / 1000]));
    const paints = data.iconPaints.map(entry => ({...entry, paints: entry.paints.map(paint =>
      paint.boundVariables?.color ? {...paint, color: undefined} : paint)}));
    return {...data, iconPaints: paints, iconSpacing: normalizeSpacing(data.iconSpacing), textSpacing: normalizeSpacing(data.textSpacing)};
  }
  for (const instance of instances) {
    if (instance.id.includes(';')) continue;
    const placed = instanceSlot(instance);
    const data = await read(placed);
    if (comparable(normalized(data, instance)) !== comparable(normalized(defaults))) {
      sources.push({instance, data, width: instance.width, before: await visualKey(instance)});
    }
  }
  const expected = isAction ? 5 : isStatus ? 10 : 5;
  if (sources.length < expected) throw new Error('Unexpected source row count ' + sources.length);

  for (const instance of instances) {
    if (!instance.id.includes(';')) continue;
    const nested = instanceSlot(instance);
    const source = sources.find(entry => instance.id.endsWith(';' + entry.instance.id));
    const data = await read(nested);
    if (comparable(normalized(data, instance)) !== comparable(normalized(source?.data ?? defaults, source?.instance))) {
      throw new Error('Nested row has additional overrides ' + instance.id);
    }
  }

  const templatePath = [];
  for (let node = slot; node !== master; node = node.parent) {
    templatePath.unshift(node.parent.children.indexOf(node));
  }
  const markerNodes = new Map();
  let markerFamily;
  async function makeMarkers(real) {
    const variants = [];
    const sourceRectangle = at(slot, '1');
    for (const [index, variableId] of [defaults.marker, ...sources.map(source => source.data.marker)].entries()) {
      const component = figma.createComponent();
      component.name = 'Series=' + (index + 1);
      component.resize(sourceRectangle.width, sourceRectangle.height);
      component.fills = [];
      const rectangle = sourceRectangle.clone();
      component.appendChild(rectangle);
      rectangle.x = rectangle.y = 0;
      const variable = await figma.variables.getVariableByIdAsync(variableId);
      if (!variable) throw new Error('Missing series color ' + variableId);
      rectangle.fills = rectangle.fills.map(paint =>
        figma.variables.setBoundVariableForPaint(paint, 'color', variable));
      markerNodes.set(variableId, component);
      variants.push(component);
    }
    markerFamily = figma.combineAsVariants(variants, figma.currentPage);
    markerFamily.name = 'Atoms/Chart swatch';
    if (real) {
      owner.parent.appendChild(markerFamily);
      markerFamily.x = owner.x + owner.width + 40;
      markerFamily.y = owner.y;
    }
  }

  async function configure(frame, definitions, statusDetails) {
    const controls = {};
    function bind(node, field, name, type, initial) {
      const property = definitions.addComponentProperty(name, type, initial ?? node[field]);
      controls[name] = property;
      node.componentPropertyReferences = {...node.componentPropertyReferences, [field]: property};
      return property;
    }
    function text(path, name) {
      const node = at(frame, path);
      return bind(node, 'characters', name, 'TEXT');
    }
    function expose(path, name) {
      const node = at(frame, path);
      node.name = name;
      node.isExposedInstance = true;
    }
    if (isSeries) {
      await text('20', 'Series label');
      await text('21', 'Series value');
      const rectangle = at(frame, '1');
      const marker = markerNodes.get(defaults.marker).createInstance();
      frame.insertChild(1, marker);
      rectangle.remove();
      expose('1', 'Series swatch');
      return controls;
    }

    const prefix = isAction ? 'Action row' : 'Status row';
    await text('0100', prefix + ' title');
    if (isAction) {
      const body = at(frame, '0110');
      const segments = body.getStyledTextSegments(['textStyleId', 'fills']);
      const [emphasis, regular] = segments;
      if (!regular || !defaults.prefix) throw new Error('Expected styled description text in the action master');
      const intro = body.clone();
      intro.characters = defaults.prefix;
      await intro.setTextStyleIdAsync(emphasis.textStyleId);
      intro.fills = emphasis.fills;
      body.characters = defaults.description;
      await body.setTextStyleIdAsync(regular.textStyleId);
      body.fills = regular.fills;
      const line = figma.createFrame();
      line.name = 'Action description';
      line.layoutMode = 'HORIZONTAL';
      line.primaryAxisSizingMode = 'AUTO';
      line.counterAxisSizingMode = 'AUTO';
      line.fills = [];
      body.parent.insertChild(0, line);
      line.appendChild(intro);
      line.appendChild(body);
      bind(intro, 'characters', 'Description prefix', 'TEXT');
      bind(intro, 'visible', 'Show description prefix', 'BOOLEAN');
      bind(body, 'characters', prefix + ' description', 'TEXT');
      const icon = at(frame, '000');
      bind(icon, 'mainComponent', 'Leading icon', 'INSTANCE_SWAP', defaults.icon);
      expose('1', 'Trailing action');
      await text('01111', 'Inline amount');
      await text('0112', 'Description suffix');
      const visibility = bind(at(frame, '0111'), 'visible', 'Show inline amount', 'BOOLEAN', true);
      at(frame, '0112').componentPropertyReferences = {
        ...at(frame, '0112').componentPropertyReferences, visible: visibility,
      };
    } else {
      await text('0110', prefix + ' description');
      const description = at(frame, '011');
      for (const detail of statusDetails) description.appendChild(detail);
      await text('0112', 'Status detail');
      const visibility = bind(at(frame, '0111'), 'visible', 'Show status detail', 'BOOLEAN', false);
      at(frame, '0112').componentPropertyReferences = {
        ...at(frame, '0112').componentPropertyReferences, visible: visibility,
      };
      for (const detail of statusDetails) detail.visible = false;
      expose('00', 'Avatar');
      expose('1', 'Status badge');
    }
    return controls;
  }

  function setValues(node, next) {
    const current = values(node);
    const edits = Object.fromEntries(Object.entries(next).filter(([key, value]) =>
      Object.hasOwn(current, key) && value !== current[key]));
    if (Object.keys(edits).length) node.setProperties(edits);
  }

  function applyPaints(root, entries) {
    for (const {path, field, paints} of entries) {
      const shape = at(root, path);
      if (!shape || !Array.isArray(shape[field])) throw new Error('Configured media changed structure');
      if (JSON.stringify(shape[field]) !== JSON.stringify(paints)) shape[field] = paints;
    }
  }

  function configureInstance(instance, data, framePath, controls) {
    const params = isSeries ? {'Series label':data.title,'Series value':data.detail} : {
      [isAction ? 'Action row title' : 'Status row title']:data.title,
      [isAction ? 'Action row description' : 'Status row description']:data.description,
      ...(isAction ? {'Leading icon':data.icon,'Show inline amount':!!data.amount,
        'Description prefix':data.prefix || defaults.prefix,'Show description prefix':!!data.prefix,
        'Inline amount':data.amount ?? defaults.amount,'Description suffix':data.suffix ?? defaults.suffix} :
        {'Show status detail':!!data.detail,'Status detail':data.detail ?? ''}),
    };
    setValues(instance, Object.fromEntries(Object.entries(params).map(([name, value]) => [controls[name],value])));
    const frame = framePath.reduce((node, index) => node.children[index], instance);
    if (isSeries) {
      setValues(at(frame, '1'), {Series:markerNodes.get(data.marker).name.split('=')[1]});
    } else {
      setValues(at(frame, '1'), data.end);
      if (isAction) {
        applyPaints(at(frame, '000'), data.iconPaints);
        for (const [path, spacing] of [['00',data.iconSpacing], ['01',data.textSpacing]]) {
          const node = at(frame, path);
          for (const [field, value] of Object.entries(spacing)) {
            if (node[field] !== value) node[field] = value;
          }
        }
      } else {
        setValues(at(frame, '00'), data.avatar);
        applyPaints(at(frame, '00'), data.avatarPaints);
        const badge = at(frame, '1');
        if (Math.abs(badge.height - data.badgeHeight) > 0.001) {
          badge.layoutSizingVertical = 'HUG';
          if (Math.abs(badge.height - data.badgeHeight) > 0.001) {
            badge.layoutSizingVertical = 'FIXED';
            badge.resize(badge.width, data.badgeHeight);
          }
        }
      }
    }
  }

  const sample = isStatus ? instanceSlot(sources.find(source => source.data.detail).instance) : null;
  const statusDetails = [];
  if (sample) {
    const originalDot = at(sample,'0111');
    const originalText = at(sample,'0112');
    const dot = figma.createEllipse();
    dot.name = originalDot.name;
    dot.resize(originalDot.width, originalDot.height);
    dot.fills = originalDot.fills;
    const label = figma.createText();
    label.name = 'Status detail';
    await figma.loadFontAsync(originalText.fontName);
    for (const field of ['fontName','fontSize','lineHeight','letterSpacing','textAutoResize','characters','fills']) {
      label[field] = originalText[field];
    }
    if (typeof originalText.textStyleId === 'string' && originalText.textStyleId) {
      await label.setTextStyleIdAsync(originalText.textStyleId);
      label.fills = originalText.fills;
    }
    statusDetails.push(dot, label);
  }
  const draft = apply ? null : master.clone();
  const drafts = [];
  try {
    if (isSeries) await makeMarkers(apply);
    const frame = apply ? await replaceSlot(slot, owner, []) : templatePath.reduce((node, index) => node.children[index], draft);
    const controls = await configure(frame, apply ? owner : draft, statusDetails);
    const results = [];
    let debugCount = 0;
    for (const {instance, data, width, before} of sources) {
      let target = instance;
      let reference = instance;
      if (draft) {
        target = instance.clone();
        reference = instance.clone();
        drafts.push(target, reference);
        for (const item of [reference, target]) {
          figma.currentPage.appendChild(item);
          for (const collection of localThemes) {
            const modeId = instance.resolvedVariableModes[collection.id];
            if (modeId) item.setExplicitVariableModeForCollection(collection, modeId);
          }
          item.resizeWithoutConstraints(width, instance.height);
        }
        target.swapComponent(draft);
        target.resizeWithoutConstraints(width, instance.height);
        for (const [index, child] of instance.children.entries()) {
          if (child.type !== 'SLOT' && target.children[index]?.visible !== child.visible) {
            target.children[index].visible = child.visible;
          }
        }
      }
      configureInstance(target, data, templatePath, controls);
      const matches = (draft ? await visualKey(reference) : before) === await visualKey(target);
      const result = {id:instance.id, matches};
      if (!matches && debug && debugCount++ < 4) {
        result.images = await Promise.all([reference,target].map(async node =>
          figma.base64Encode(await node.exportAsync({format:'PNG'}))));
      }
      results.push(result);
    }
    if (apply && !owner.findAllWithCriteria({types:['SLOT']}).some(node =>
      node.componentPropertyReferences?.slotContentId === key)) owner.deleteComponentProperty(key);
    return {layout, frame: apply ? frame.id : null, instances:instances.length, results,
      markerFamily:apply ? markerFamily?.id : null};
  } finally {
    if (draft) {
      drafts.forEach(node => node.remove());
      draft.remove();
      markerFamily?.remove();
    }
  }
}

async function arrangeStackSeparators(manifest) {
  const resolve = async id => {
    const node = await figma.getNodeByIdAsync(id);
    if (!node) throw new Error('Cannot find ' + id);
    return node;
  };
  const vertical = await resolve(manifest.verticalMaster);
  const horizontal = await resolve(manifest.horizontalMaster);
  if (vertical.type !== 'COMPONENT' || horizontal.type !== 'COMPONENT' ||
      vertical.parent.id !== horizontal.parent.id) {
    throw new Error('Expected both orientations in the same component set');
  }
  const horizontalJobs = await Promise.all(manifest.horizontal.map(async id => {
    const wrapper = await resolve(id);
    const [separator] = wrapper.children;
    if (wrapper.type !== 'FRAME' || wrapper.children.length !== 1 ||
        (await separator?.getMainComponentAsync())?.id !== horizontal.id ||
        wrapper.parent.layoutMode !== 'VERTICAL') {
      throw new Error('Expected a wrapped horizontal separator ' + id);
    }
    return {wrapper, separator};
  }));
  const columnJobs = await Promise.all(manifest.columns.map(async ([id, markerIds, compositeId]) => {
    const row = await resolve(id);
    const markers = await Promise.all(markerIds.map(resolve));
    const composite = compositeId ? await resolve(compositeId) : null;
    const sections = (composite ?? row).children.filter(node => node.layoutPositioning === 'AUTO');
    if (row.layoutMode !== 'HORIZONTAL' || sections.length !== markers.length + 1 ||
        markers.some(node => node.parent.id !== id || node.layoutPositioning !== 'ABSOLUTE') ||
        (composite && (composite.parent.id !== id || sections.some(node => node.type !== 'INSTANCE')))) {
      throw new Error('Expected linked sections and one separator per gap in ' + id);
    }
    const metrics = composite ? await Promise.all(sections.map(async instance => ({
      instance, master: await instance.getMainComponentAsync(),
    }))) : [];
    if (metrics.some(metric => !metric.master)) throw new Error('A metric has no linked main component');
    return {row, markers, composite, metrics};
  }));

  const horizontalIds = [];
  for (const {wrapper, separator} of horizontalJobs) {
    const stack = wrapper.parent;
    const index = stack.children.indexOf(wrapper);
    const {paddingLeft, paddingRight} = wrapper;
    stack.insertChild(index, separator);
    separator.name = 'Section divider';
    separator.paddingLeft = paddingLeft;
    separator.paddingRight = paddingRight;
    separator.layoutSizingHorizontal = 'FILL';
    separator.layoutSizingVertical = 'HUG';
    wrapper.remove();
    horizontalIds.push(separator.id);
  }

  const rows = [];
  for (const {row, markers, composite, metrics} of columnJobs) {
    if (composite) {
      // Keep the original card masters and values. The single-panel stack owns its separators.
      for (const {instance, master} of metrics) {
        const metric = master.createInstance();
        metric.name = instance.name;
        const properties = Object.fromEntries(Object.entries(instance.componentProperties)
          .filter(([, property]) => property.type !== 'VARIANT')
          .map(([name, property]) => [name, property.value]));
        metric.setProperties(properties);
        metric.fills = instance.fills;
        metric.resize(instance.width, instance.height);
        metric.minWidth = instance.minWidth;
        metric.maxWidth = instance.maxWidth;
        row.appendChild(metric);
        metric.layoutSizingHorizontal = instance.layoutSizingHorizontal;
        metric.layoutSizingVertical = instance.layoutSizingVertical;
      }
      composite.remove();
    }
    markers.forEach(node => node.remove());
    // The old 12 px gap is now divided on either side of the 1 px separator.
    row.itemSpacing = 6;
    const sections = [...row.children];
    for (const next of sections.slice(1)) {
      const separator = vertical.createInstance();
      separator.name = 'Column divider';
      row.insertChild(row.children.indexOf(next), separator);
      separator.layoutSizingHorizontal = 'HUG';
      separator.layoutSizingVertical = 'FILL';
    }
    rows.push(row.id);
  }
  return {horizontalIds, rows};
}

async function buildMonthlyCostDashboard(config) {
  const node = async id => {
    const result = await figma.getNodeByIdAsync(id);
    if (!result) throw new Error('Missing Figma node ' + id);
    return result;
  };
  const lookup = async entries => Object.fromEntries(await Promise.all(
    Object.entries(entries).map(async ([name, id]) => [name, await node(id)])));
  const source = await node(config.source);
  const refs = await lookup(config.refs);
  const content = await lookup(config.content);
  const legendMasters = await Promise.all(config.categories.map(category => node(category[4])));
  const costRows = await Promise.all(config.categories.map(async ([arc, label, amount, share], index) => ({
    arc: await node(arc),
    name: (await node(label)).characters,
    amount: (await node(amount)).characters,
    share: (await node(share)).characters,
    legend: legendMasters[index],
  })));
  const details = await Promise.all(config.details.map(async ([label, value]) => [
    (await node(label)).characters, (await node(value)).characters,
  ]));
  const collection = await figma.variables.getVariableCollectionByIdAsync(config.collection);
  const trackColor = await figma.variables.getVariableByIdAsync(config.trackColor);
  if (!collection || !trackColor || source.type !== 'FRAME') throw new Error('Missing dashboard assets');
  const page = source.parent;
  if (page.type !== 'PAGE') throw new Error('Expected the standalone source frame');
  await figma.setCurrentPageAsync(page);

  for (const name of ['heading','section','body','small','medium','amount','share']) {
    await figma.loadFontAsync(refs[name].fontName);
  }

  function layout(parent, name, direction, spacing, padding = 0) {
    const frame = figma.createFrame();
    frame.name = name;
    frame.layoutMode = direction;
    frame.primaryAxisSizingMode = 'AUTO';
    frame.counterAxisSizingMode = 'AUTO';
    frame.itemSpacing = spacing;
    frame.paddingTop = frame.paddingRight = frame.paddingBottom = frame.paddingLeft = padding;
    frame.fills = [];
    frame.clipsContent = false;
    parent.appendChild(frame);
    return frame;
  }

  function instance(parent, main, name, properties = {}) {
    if (main.type !== 'COMPONENT') throw new Error('Expected a component for ' + name);
    const result = main.createInstance();
    parent.appendChild(result);
    result.name = name;
    if (Object.keys(properties).length) result.setProperties(properties);
    return result;
  }

  async function text(parent, name, value, sample, wrap = false) {
    const label = figma.createText();
    parent.appendChild(label);
    label.name = name;
    await label.setTextStyleIdAsync(sample.textStyleId);
    label.characters = value;
    label.fills = sample.fills;
    label.textAutoResize = wrap ? 'HEIGHT' : 'WIDTH_AND_HEIGHT';
    if (wrap) label.layoutSizingHorizontal = 'FILL';
    return label;
  }

  function fillHorizontally(node) {
    node.layoutSizingHorizontal = 'FILL';
    return node;
  }

  function backdrop(parent, main, name) {
    const surface = instance(parent, main, name);
    parent.insertChild(0, surface);
    surface.layoutPositioning = 'ABSOLUTE';
    surface.resizeWithoutConstraints(parent.width, parent.height);
    surface.x = surface.y = 0;
    surface.constraints = {horizontal:'STRETCH',vertical:'STRETCH'};
    return surface;
  }

  function horizontalLine(parent, name, inset = 0) {
    const divider = instance(parent, refs.horizontal, name);
    divider.paddingLeft = divider.paddingRight = inset;
    fillHorizontally(divider);
    return divider;
  }

  const screen = layout(page, 'Monthly cost estimate · Dashboard style', 'VERTICAL', 12, 20);
  try {
    screen.resize(source.width, 10);
    screen.layoutSizingVertical = 'HUG';
    screen.setExplicitVariableModeForCollection(collection, config.light);
    const x = source.x + source.width + 100;
    const collision = page.children.some(n => n !== screen && n !== source && n.visible &&
      n.x < x + source.width && n.x + n.width > x &&
      n.y < source.y + source.height && n.y + n.height > source.y);
    screen.x = collision ? source.x : x;
    screen.y = collision ? source.y + source.height + 100 : source.y;

    const panel = fillHorizontally(layout(screen, 'Estimate workspace', 'VERTICAL', 0));
    panel.cornerRadius = refs.panel.cornerRadius;
    panel.clipsContent = true;
    const header = fillHorizontally(layout(panel, 'Estimate heading and action', 'HORIZONTAL', 20, 20));
    header.counterAxisAlignItems = 'CENTER';
    const heading = fillHorizontally(layout(header, 'Estimate overview', 'VERTICAL', 4));
    const titleRow = fillHorizontally(layout(heading, 'Title and estimate status', 'HORIZONTAL', 12));
    titleRow.counterAxisAlignItems = 'CENTER';
    await text(titleRow, 'Title', content.title.characters, refs.heading);
    instance(titleRow, refs.badge, 'Illustrative example badge', {'Label#136:232':content.badge.characters});
    await text(heading, 'Estimate basis', content.basis.characters, refs.body, true);
    const sourceActionLabel = content.action.children.find(child => child.type === 'TEXT');
    instance(header, refs.button, sourceActionLabel.characters, {'Label#128:65':sourceActionLabel.characters});
    horizontalLine(panel, 'Estimate header divider', 20);

    const body = fillHorizontally(layout(panel, 'Cost breakdown and selected details', 'HORIZONTAL', 0));
    const breakdown = fillHorizontally(layout(body, 'Cost breakdown', 'VERTICAL', 16, 20));
    breakdown.paddingTop = 20;
    breakdown.paddingBottom = 24;
    const chartHeader = fillHorizontally(layout(breakdown, 'Breakdown heading and units', 'HORIZONTAL', 12));
    chartHeader.primaryAxisAlignItems = 'SPACE_BETWEEN';
    chartHeader.counterAxisAlignItems = 'CENTER';
    await text(chartHeader, 'Section heading', content.breakdown.characters, refs.section);
    await text(chartHeader, 'Units', content.units.characters, refs.small);

    const chartRow = fillHorizontally(layout(breakdown, 'Cost chart and values', 'HORIZONTAL', 28));
    chartRow.counterAxisAlignItems = 'CENTER';
    const plot = figma.createFrame();
    chartRow.appendChild(plot);
    plot.name = 'Editable cost donut';
    const diameter = 244;
    plot.resize(diameter, diameter);
    plot.fills = [];
    plot.clipsContent = false;

    function arc(name, geometry, paints, effects = []) {
      const slice = figma.createEllipse();
      plot.appendChild(slice);
      slice.name = name;
      slice.resize(diameter, diameter);
      slice.x = slice.y = 0;
      slice.arcData = geometry;
      slice.fills = paints;
      slice.effects = effects;
      return slice;
    }
    const trackPaint = figma.variables.setBoundVariableForPaint(
      {type:'SOLID',color:{r:0,g:0,b:0}}, 'color', trackColor);
    arc('Donut track', content.track.arcData, [trackPaint]);
    const sheen = refs.finish.fills.find(paint => paint.type === 'GRADIENT_LINEAR');
    for (const data of costRows) {
      const fill = data.legend.findOne(child => child.type === 'RECTANGLE').fills[0];
      arc(data.name + ' · ' + data.share, data.arc.arcData, [fill, sheen], refs.finish.effects);
    }
    const center = layout(plot, 'Total per month', 'VERTICAL', 0);
    center.counterAxisAlignItems = 'CENTER';
    await text(center, 'Estimated total', content.totalLabel.characters, refs.small);
    await text(center, 'Estimated monthly amount', content.total.characters, refs.amount);
    await text(center, 'Period', content.period.characters, refs.small);
    center.x = (diameter - center.width) / 2;
    center.y = (diameter - center.height) / 2;
    center.constraints = {horizontal:'CENTER',vertical:'CENTER'};

    const amounts = fillHorizontally(layout(chartRow, 'Monthly amounts and shares', 'VERTICAL', 0));
    for (const [index, data] of costRows.entries()) {
      if (index) horizontalLine(amounts, 'Cost row divider');
      const row = fillHorizontally(layout(amounts, data.name + ' breakdown', 'HORIZONTAL', 12));
      row.paddingTop = row.paddingBottom = 10;
      row.counterAxisAlignItems = 'CENTER';
      const legend = instance(row, data.legend, data.name, {'Label#210:224':data.name});
      fillHorizontally(legend);
      instance(row, refs.currency, data.name + ' monthly amount', {'Amount#210:231':data.amount.replace(/^₦\s*/, '')});
      const share = await text(row, 'Share', data.share, refs.share);
      share.textAutoResize = 'NONE';
      share.resize(42, share.height);
      share.textAlignHorizontal = 'RIGHT';
    }

    const divider = instance(body, refs.vertical, 'Divider between breakdown and details');
    divider.layoutSizingVertical = 'FILL';
    const inputs = layout(body, 'Selected details and salary comparison', 'VERTICAL', 12, 20);
    inputs.paddingBottom = 24;
    inputs.resize(392, 10);
    inputs.layoutSizingVertical = 'HUG';
    await text(inputs, 'Section heading', content.selected.characters, refs.section);
    const summary = fillHorizontally(layout(inputs, 'Selected inputs', 'VERTICAL', 0));
    for (const [index, [labelText, valueText]] of details.entries()) {
      if (index) horizontalLine(summary, 'Input row divider');
      const row = fillHorizontally(layout(summary, labelText, 'HORIZONTAL', 12));
      row.primaryAxisAlignItems = 'SPACE_BETWEEN';
      row.counterAxisAlignItems = 'CENTER';
      row.paddingTop = row.paddingBottom = 8;
      await text(row, 'Label', labelText, refs.body);
      await text(row, 'Value', valueText, refs.medium);
    }
    horizontalLine(inputs, 'Salary comparison divider');
    const note = fillHorizontally(layout(inputs, 'Salary comparison guidance', 'VERTICAL', 4));
    await text(note, 'Salary comparison', content.salary.characters, refs.medium);
    await text(note, 'Salary comparison caveat', content.caveat.characters, refs.body, true);

    backdrop(panel, refs.panel, 'Workspace panel surface');
    backdrop(screen, refs.canvas, 'App canvas background');
    figma.commitUndo();
    return {id:screen.id, panel:panel.id, plot:plot.id, divider:divider.id,
      bounds:[screen.x,screen.y,screen.width,screen.height], instances:screen.findAllWithCriteria({types:['INSTANCE']}).length};
  } catch (error) {
    screen.remove();
    throw error;
  }
}

async function arrangeDashboardSectionRows(config) {
  const get = async id => {
    const node = await figma.getNodeByIdAsync(id);
    if (!node) throw new Error('Cannot find layer ' + id);
    return node;
  };
  const set = await get(config.set);
  const dividerMaster = await get(config.horizontalMaster);
  if (set.type !== 'COMPONENT_SET' || dividerMaster.type !== 'COMPONENT') {
    throw new Error('Expected the dashboard variant set and horizontal separator component');
  }
  const jobs = [];
  for (const layout of config.layouts) {
    const [workspace, pair, spend, model, wins] = await Promise.all(
      [layout.workspace, layout.pair, layout.spend, layout.model, layout.wins].map(get));
    const divider = layout.oldDivider ? await get(layout.oldDivider) : null;
    if (workspace.layoutMode !== 'VERTICAL' || pair.parent.id !== workspace.id ||
        pair.layoutMode !== 'HORIZONTAL' ||
        [spend, model, wins].some(node => node.type !== 'INSTANCE' || node.parent.id !== pair.id) ||
        (divider && (divider.type !== 'INSTANCE' || divider.parent.id !== pair.id))) {
      throw new Error('Section row differs from the expected dashboard layout');
    }
    jobs.push({workspace, pair, spend, model, wins, divider, inset:layout.newDividerInset});
  }

  const variants = [...set.children].sort((a,b) => a.y - b.y);
  const gap = variants[1].y - variants[0].y - variants[0].height;
  const bottom = set.height - variants[1].y - variants[1].height;
  const result = [];

  for (const {workspace, pair, spend, model, wins, divider, inset} of jobs) {
    const row = figma.createFrame();
    row.name = 'Spend analytics';
    row.layoutMode = 'HORIZONTAL';
    row.primaryAxisSizingMode = 'FIXED';
    row.counterAxisSizingMode = 'AUTO';
    row.fills = [];
    row.clipsContent = false;
    workspace.insertChild(workspace.children.indexOf(pair), row);
    row.layoutSizingHorizontal = 'FILL';
    row.layoutSizingVertical = 'HUG';
    row.appendChild(spend);
    spend.layoutSizingHorizontal = 'FILL';
    spend.layoutSizingVertical = 'HUG';
    pair.name = 'Model share and compare wins';
    pair.counterAxisAlignItems = 'MIN';
    for (const section of [model, wins]) {
      section.maxWidth = null;
      section.layoutSizingHorizontal = 'FILL';
    }

    let boundary = null;
    if (divider) {
      boundary = dividerMaster.createInstance();
      boundary.name = 'Section divider';
      workspace.insertChild(workspace.children.indexOf(pair), boundary);
      boundary.paddingLeft = boundary.paddingRight = inset;
      boundary.layoutSizingHorizontal = 'FILL';
      boundary.layoutSizingVertical = 'HUG';
      divider.remove();
    } else {
      // Independent panel backgrounds should end at the same edge within this row.
      const height = Math.max(model.height, wins.height);
      model.resize(model.width, height);
      model.layoutSizingHorizontal = 'FILL';
      model.layoutSizingVertical = 'FIXED';
    }
    result.push({workspace:workspace.id,row:row.id,pair:pair.id,divider:boundary?.id,
      widths:[spend.width,model.width,wins.width]});
  }

  variants[1].y = variants[0].y + variants[0].height + gap;
  set.resizeWithoutConstraints(set.width, variants[1].y + variants[1].height + bottom);
  figma.commitUndo();
  return {set:set.id,height:set.height,rows:result};
}

async function unifyDashboardWorkspaces(config) {
  figma.skipInvisibleInstanceChildren = false;
  const get = async id => {
    const node = await figma.getNodeByIdAsync(id);
    if (!node) throw new Error('Missing dashboard layer ' + id);
    return node;
  };
  const getAll = ids => Promise.all(ids.map(get));
  const [panel, horizontal, vertical] = await getAll([config.panel, config.horizontal, config.vertical]);
  if ([panel, horizontal, vertical].some(node => node.type !== 'COMPONENT')) {
    throw new Error('Expected linked component masters for the workspace surface and separators');
  }
  const prepared = [];
  for (const spec of config.workspaces) {
    const [root, clear, across, upright, stack] = await Promise.all([
      get(spec.root), getAll(spec.clear), getAll(spec.horizontal), getAll(spec.vertical), getAll(spec.stack),
    ]);
    const belongs = node => {
      for (let parent = node.parent; parent; parent = parent.parent) {
        if (parent.id === root.id) return true;
      }
      return false;
    };
    if (root.type !== 'FRAME' || root.layoutMode !== 'VERTICAL' ||
        root.children.some(node => node.name === 'Panel surface') ||
        [...clear, ...across, ...upright, ...stack].some(node => !belongs(node)) ||
        across.some(node => node.parent.layoutMode !== 'VERTICAL' && !stack.includes(node.parent)) ||
        upright.some(node => node.parent.layoutMode !== 'HORIZONTAL')) {
      throw new Error('Unexpected layout in ' + spec.root);
    }
    prepared.push({root, clear, across, upright, stack});
  }

  const result = [];
  for (const {root, clear, across, upright, stack} of prepared) {
    clear.forEach(node => { node.fills = []; });
    for (const row of stack) {
      const dimensions = row.children.map(child => ({
        child, height: child.height, sizing: child.layoutSizingVertical,
      }));
      row.layoutWrap = 'NO_WRAP';
      row.layoutMode = 'VERTICAL';
      for (const {child,height,sizing} of dimensions) {
        if (sizing === 'FILL') child.resizeWithoutConstraints(child.width,height);
        child.layoutSizingHorizontal = 'FILL';
      }
      row.layoutSizingHorizontal = 'FILL';
      row.layoutSizingVertical = 'HUG';
    }
    const separators = [];
    for (const [items, master, orientation] of [[across,horizontal,'horizontal'],[upright,vertical,'vertical']]) {
      for (const next of items) {
        const parent = next.parent;
        const line = master.createInstance();
        line.name = orientation === 'horizontal' ? 'Section divider' : 'Column divider';
        parent.insertChild(parent.children.indexOf(next),line);
        if (orientation === 'horizontal') {
          line.paddingLeft = line.paddingRight = 16;
          line.layoutSizingHorizontal = 'FILL';
          line.layoutSizingVertical = 'HUG';
        } else {
          parent.itemSpacing = 6;
          line.layoutSizingHorizontal = 'HUG';
          line.layoutSizingVertical = 'FILL';
        }
        separators.push(line.id);
      }
    }
    const surface = panel.createInstance();
    const contentStart = root.children.findIndex(node => node.layoutPositioning !== 'ABSOLUTE');
    root.insertChild(contentStart,surface);
    surface.name = 'Panel surface';
    surface.layoutPositioning = 'ABSOLUTE';
    surface.x = surface.y = 0;
    surface.resizeWithoutConstraints(root.width, root.height);
    surface.constraints = {horizontal:'STRETCH',vertical:'STRETCH'};
    result.push({root:root.id, surface:surface.id, separators, bounds:[root.width,root.height]});
  }
  figma.commitUndo();
  return result;
}

async function migrateDashboardInstances(config) {
  figma.skipInvisibleInstanceChildren = false;
  const get = async id => {
    const node = await figma.getNodeByIdAsync(id);
    if (!node) throw new Error('Missing dashboard layer ' + id);
    return node;
  };
  const [old, next] = await Promise.all([get(config.old), get(config.next)]);
  if (old.type !== 'COMPONENT' || next.type !== 'COMPONENT' || old.parent.id !== next.parent.id) {
    throw new Error('Expected two variants of the same dashboard');
  }
  const todo = [];
  for (const entry of config.instances) {
    const i = await get(entry.id);
    if (i.type !== 'INSTANCE' || (await i.getMainComponentAsync())?.id !== old.id) {
      throw new Error('Unexpected source dashboard for ' + entry.id);
    }
    const customizations = [];
    for (const [suffix, replacement, field] of entry.preserve ?? []) {
      const source = await get('I' + i.id + ';' + suffix);
      const target = await get(replacement.includes(';') ? 'I' + replacement : replacement);
      if (source.type !== target.type) throw new Error('Dashboard override layer type changed for ' + field);
      const value = field === 'visible' ? source.boundVariables.visible?.id : source[field];
      if (!value) throw new Error('Missing dashboard override for ' + field);
      customizations.push({replacement,field,value});
    }
    todo.push({i,customizations,width:i.width,name:i.name,verticalSizing:i.layoutSizingVertical});
  }
  const updated = [];
  for (const {i,customizations,width,name,verticalSizing} of todo) {
    i.swapComponent(next);
    i.name = name;
    if (i.width !== width) i.resizeWithoutConstraints(width,i.height);
    i.layoutSizingVertical = verticalSizing;
    for (const {replacement,field,value} of customizations) {
      const target = await get('I' + i.id + ';' + replacement);
      if (field === 'visible') {
        const variable = await figma.variables.getVariableByIdAsync(value);
        target.setBoundVariable('visible',variable);
      } else if (field === 'reactions') {
        await target.setReactionsAsync(value);
      } else {
        target[field] = value;
      }
    }
    updated.push({id:i.id, main:(await i.getMainComponentAsync())?.id, size:[i.width,i.height], preserved:customizations.map(x=>x.field)});
  }
  figma.commitUndo();
  return updated;
}

async function retireDashboardVariants(config) {
  const get = async id => {
    const node = await figma.getNodeByIdAsync(id);
    if (!node) throw new Error('Missing dashboard layer ' + id);
    return node;
  };
  const prepared = [];
  for (const spec of config) {
    const [old, keep] = await Promise.all([get(spec.old), get(spec.keep)]);
    const set = old.parent;
    if (old.type !== 'COMPONENT' || keep.type !== 'COMPONENT' ||
        set.type !== 'COMPONENT_SET' || keep.parent.id !== set.id || set.children.length !== 2 ||
        old.name !== 'Layout=Individual panels' || keep.name !== 'Layout=Single panel') {
      throw new Error('Unexpected layout set for ' + spec.old);
    }
    const orphaned = await old.getInstancesAsync();
    const frame = spec.obsoletePreview ? await get(spec.obsoletePreview) : null;
    if (frame) {
      const partner = await get(spec.retainedPreview);
      if (frame.type !== 'FRAME' || !frame.children.every(node => node.type === 'TEXT' ||
        (node.type === 'INSTANCE' && node.id === orphaned[0]?.id)) || orphaned.length !== 1 ||
        orphaned[0].parent.id !== frame.id || frame.parent.id !== partner.parent.id ||
        !(await keep.getInstancesAsync()).some(instance => instance.parent.id === partner.id)) {
        throw new Error('Obsolete preview has unique dependencies or no replacement');
      }
    } else if (orphaned.length) {
      throw new Error(old.name + ' still has ' + orphaned.length + ' placed instances');
    }
    prepared.push({old, keep, set, frame, nextX:old.x, nextY:old.y,
      bottom:set.height - keep.y - keep.height});
  }
  const result = [];
  for (const {old, keep, set, frame, nextX, nextY, bottom} of prepared) {
    const removed = [old.id];
    if (frame) {
      removed.push(frame.id);
      frame.remove();
    }
    if ((await old.getInstancesAsync()).length) throw new Error('The retiring variant still has instances');
    old.remove();
    keep.x = nextX;
    keep.y = nextY;
    set.resizeWithoutConstraints(set.width, keep.y + keep.height + Math.max(0,bottom));
    result.push({set: set.id, master:keep.id, removed,
      variants:set.children.map(node=>node.name), linked:(await keep.getInstancesAsync()).length});
  }
  figma.commitUndo();
  return result;
}

async function restyleDocumentPreview(config) {
  const get = async id => {
    const item = await figma.getNodeByIdAsync(id);
    if (!item) throw new Error('Missing Figma layer ' + id);
    return item;
  };
  const lookup = async object => Object.fromEntries(await Promise.all(
    Object.entries(object).map(async ([key,id]) => [key,await get(id)])));
  const source = await lookup(config.source);
  const refs = await lookup(config.refs);
  const {preview,document,table,heading,title,metadata,note,action,rule} = source;
  if (preview.type !== 'FRAME' || document.parent.id !== preview.id || table.parent.id !== document.id ||
      table.layoutMode !== 'VERTICAL' || action.type !== 'INSTANCE' ||
      preview.children.length !== 4 || document.children.length !== 4 ||
      table.children.length !== config.columns[0].length) {
    throw new Error('The selected preview does not have the expected document structure');
  }
  const originalRows = [...table.children];
  const tableCopy = originalRows.map(row => row.children.map(cell => {
    if (cell.type !== 'TEXT' || cell.reactions.length) throw new Error('Expected simple editable table copy');
    return cell.characters;
  }));
  const buttonText = (Object.values(action.componentProperties).find(property => property.type === 'TEXT'))?.value;
  if (!buttonText || tableCopy.some(row => row.length !== config.columns.length)) {
    throw new Error('Missing preview content');
  }
  const masters = await Promise.all(config.columns.map(column => Promise.all(column.map(get))));
  if (masters.flat().some(m => m.type !== 'COMPONENT')) throw new Error('Missing table cell variant');
  for (const [target, sample] of [[heading,refs.heading],[title,refs.title],[metadata,refs.body],[note,refs.body]]) {
    if (target.type !== 'TEXT' || sample.type !== 'TEXT') throw new Error('Expected local typography references');
    await figma.loadFontAsync(target.fontName);
    await figma.loadFontAsync(sample.fontName);
  }

  function frame(parent,name,direction,gap,index) {
    const f = figma.createFrame();
    f.name = name;
    f.layoutMode = direction;
    f.primaryAxisSizingMode = 'AUTO';
    f.counterAxisSizingMode = 'AUTO';
    f.itemSpacing = gap;
    f.fills = [];
    parent.insertChild(index ?? parent.children.length,f);
    return f;
  }
  function separator(parent,index,name) {
    const n = refs.separator.createInstance();
    n.name = name;
    parent.insertChild(index,n);
    n.layoutSizingHorizontal = 'FILL';
    return n;
  }
  async function useType(target,sample,wrap) {
    await target.setTextStyleIdAsync(sample.textStyleId);
    target.fills = sample.fills;
    target.textAutoResize = wrap ? 'HEIGHT' : 'WIDTH_AND_HEIGHT';
    if (wrap) target.layoutSizingHorizontal = 'FILL';
  }

  // Retain the selected frame and document, so links to the preview still work.
  preview.fills = refs.surface.fills;
  preview.strokes = refs.surface.strokes;
  preview.effects = refs.surface.effects;
  preview.cornerRadius = refs.surface.cornerRadius;
  preview.itemSpacing = 12;
  preview.paddingTop = preview.paddingRight = preview.paddingBottom = preview.paddingLeft = 20;
  document.fills = [];
  document.strokes = [];
  document.cornerRadius = 0;
  document.paddingTop = document.paddingRight = document.paddingBottom = document.paddingLeft = 0;
  document.itemSpacing = 12;
  document.layoutSizingHorizontal = 'FILL';

  const header = frame(preview,'Preview header','HORIZONTAL',12,0);
  header.layoutSizingHorizontal = 'FILL';
  header.primaryAxisAlignItems = 'SPACE_BETWEEN';
  header.counterAxisAlignItems = 'CENTER';
  header.appendChild(heading);
  const reactions = action.reactions;
  const download = refs.button.createInstance();
  header.appendChild(download);
  download.name = buttonText;
  download.setProperties({
    'Label#128:65':buttonText, 'Show icon#128:56':true,
  });
  if (reactions.length) await download.setReactionsAsync(reactions);
  action.remove();
  download.layoutSizingHorizontal = 'HUG';
  download.layoutSizingVertical = 'FIXED';
  await useType(heading,refs.heading,false);
  separator(preview,preview.children.indexOf(document),'Preview header divider');

  const identity = frame(document,'Payslip heading and details','VERTICAL',4,0);
  identity.layoutSizingHorizontal = 'FILL';
  identity.appendChild(title);
  identity.appendChild(metadata);
  await useType(title,refs.title,false);
  await useType(metadata,refs.body,true);
  rule.remove();

  // Columns own their cells. Matching row heights keep the two columns aligned.
  const columnFrames = masters.map((column,index) => {
    const name = tableCopy[0][index];
    const columnFrame = frame(table,name + ' column','VERTICAL',0);
    column.forEach((master,row) => {
      const cell = master.createInstance();
      const value = tableCopy[row][index];
      columnFrame.appendChild(cell);
      cell.name = index === 0 ? value : tableCopy[row][0] + ' amount';
      cell.setProperties({'Cell text#127:12':value});
      cell.layoutSizingHorizontal = 'FILL';
    });
    return columnFrame;
  });
  originalRows.forEach(row => row.remove());
  table.layoutMode = 'HORIZONTAL';
  table.primaryAxisAlignItems = 'MIN';
  table.layoutSizingHorizontal = 'FILL';
  table.layoutSizingVertical = 'HUG';
  table.itemSpacing = 0;
  table.fills = [];
  table.strokes = [];
  table.cornerRadius = 0;
  const [summary,amount] = columnFrames;
  amount.resizeWithoutConstraints(config.amountWidth,amount.height);
  amount.layoutSizingHorizontal = 'FIXED';
  amount.layoutSizingVertical = 'HUG';
  summary.layoutSizingHorizontal = 'FILL';
  summary.layoutSizingVertical = 'HUG';

  separator(preview,preview.children.indexOf(note),'Preview footer divider');
  await useType(note,refs.body,true);
  figma.commitUndo();
  return {preview:preview.id, document:document.id, button:download.id, table:table.id,
    contents:tableCopy, bounds:[preview.width,preview.height],
    columns:columnFrames.map(n=>[n.id,n.width,n.height,n.children.length])};
}

async function splitDashboardSectionRow(config) {
  const [row, leading, oldDivider, separator, dashboard] = await Promise.all(
    [config.row,config.leading,config.oldDivider,config.separator,config.dashboard]
      .map(id => figma.getNodeByIdAsync(id)));
  const workspace = row?.parent;
  const set = dashboard?.parent;
  if (row?.type !== 'FRAME' || workspace?.layoutMode !== 'VERTICAL' ||
      leading?.type !== 'INSTANCE' || oldDivider?.type !== 'INSTANCE' ||
      separator?.type !== 'COMPONENT' || set?.type !== 'COMPONENT_SET' || set.children.length !== 1 ||
      row.children.length !== 5 || row.children[0].id !== leading.id || row.children[1].id !== oldDivider.id) {
    throw new Error('Expected an operations row with three sections separated by two dividers');
  }
  const [, ,left,vertical,right] = row.children;
  if (left.type !== 'INSTANCE' || vertical.type !== 'INSTANCE' || right.type !== 'INSTANCE') {
    throw new Error('Expected linked section and separator instances');
  }
  const setBottom = set.height - dashboard.y - dashboard.height;
  const first = workspace.children.indexOf(row);
  const leadingHeight = leading.height;
  workspace.insertChild(first,leading);
  leading.paddingLeft = leading.paddingRight = config.inset;
  leading.layoutSizingVertical = 'FIXED';
  leading.resizeWithoutConstraints(leading.width,leadingHeight);
  leading.layoutSizingHorizontal = 'FILL';

  const horizontal = separator.createInstance();
  horizontal.name = 'Section divider';
  workspace.insertChild(first+1,horizontal);
  horizontal.paddingLeft = horizontal.paddingRight = config.inset;
  horizontal.layoutSizingHorizontal = 'FILL';

  oldDivider.remove();
  row.name = config.pairName;
  left.layoutSizingHorizontal = 'FILL';
  right.layoutSizingHorizontal = 'FILL';
  set.resizeWithoutConstraints(set.width, dashboard.y + dashboard.height + Math.max(0,setBottom));
  figma.commitUndo();
  return {leading:leading.id,pair:row.id,horizontal:horizontal.id,vertical:vertical.id,
    widths:[leading.width,left.width,right.width],heights:[leading.height,row.height,dashboard.height,set.height]};
}

async function buildAttendanceDashboard(config) {
  const get = id => figma.getNodeByIdAsync(id);
  const [source, section, map, ...components] = await Promise.all(
    [config.source, config.section, config.map, ...Object.values(config.components)].map(get)
  );
  const refs = Object.fromEntries(Object.keys(config.components).map((key, index) => [key, components[index]]));
  if (source?.type !== 'FRAME' || section?.type !== 'SECTION' || !map?.fills?.some(paint => paint.type === 'IMAGE') ||
      Object.values(refs).some(node => !node || !['INSTANCE', 'COMPONENT'].includes(node.type))) {
    throw new Error('Missing source or linked attendance assets');
  }
  const key = 'attendance-dashboard-source';
  const existing = section.children.find(node => node.getPluginData(key) === source.id);
  if (existing) return {id: existing.id, reused: true};
  const styles = new Map((await figma.getLocalTextStylesAsync()).map(style => [style.name, style]));
  const fontStyles = ['text-3xl/medium', 'text-lg/medium', 'text-sm/normal', 'text-sm/medium', 'text-xs/normal', 'text-xs/medium'];
  if (fontStyles.some(name => !styles.has(name))) throw new Error('Missing Thaddeus typography styles');
  await Promise.all(fontStyles.map(name => figma.loadFontAsync(styles.get(name).fontName)));
  const [defaultText, mutedText, panelColor] = await Promise.all(
    ['127:10543', '127:10554', '127:10540'].map(id => figma.variables.getVariableByIdAsync('VariableID:' + id))
  );
  const modes = await figma.variables.getVariableCollectionByIdAsync('VariableCollectionId:127:10538');
  const light = modes.modes.find(mode => mode.name === 'Light');
  const paint = variable => figma.variables.setBoundVariableForPaint({type:'SOLID',color:{r:0,g:0,b:0}}, 'color', variable);

  function frame(parent, name, direction = 'VERTICAL', spacing = 0, padding = 0) {
    const node = figma.createFrame();
    parent.appendChild(node);
    node.name = name;
    node.layoutMode = direction;
    node.primaryAxisSizingMode = 'AUTO';
    node.counterAxisSizingMode = 'AUTO';
    node.itemSpacing = spacing;
    node.paddingLeft = node.paddingRight = node.paddingTop = node.paddingBottom = padding;
    node.fills = [];
    return node;
  }
  const fill = node => {node.layoutSizingHorizontal = 'FILL';return node;};
  function instance(parent, ref, name, props = {}) {
    const template = refs[ref];
    const node = template.type === 'INSTANCE' ? template.clone() : template.createInstance();
    parent.appendChild(node);
    node.name = name;
    if (Object.keys(props).length) node.setProperties(props);
    return node;
  }
  async function text(parent, value, style = 'text-sm/normal', color = defaultText, wrap = false) {
    const node = figma.createText();
    parent.appendChild(node);
    await node.setTextStyleIdAsync(styles.get(style).id);
    node.characters = value;
    node.fills = [paint(color)];
    node.textAutoResize = wrap ? 'HEIGHT' : 'WIDTH_AND_HEIGHT';
    if (wrap) fill(node);
    return node;
  }
  function rule(parent, name, inset = 0) {
    const node = fill(instance(parent, 'divider', name));
    node.paddingLeft = node.paddingRight = inset;
    return node;
  }
  function backdrop(parent, reference, name) {
    const node = instance(parent, reference, name);
    parent.insertChild(0, node);
    node.layoutPositioning = 'ABSOLUTE';
    node.resize(parent.width, parent.height);
    node.x = node.y = 0;
    node.constraints = {horizontal:'STRETCH',vertical:'STRETCH'};
    return node;
  }
  function button(parent, label, variant = 'secondary') {
    return instance(parent, variant, label, {'Label#128:65':label});
  }
  function choice(parent, label, ref = 'dropdown') {
    return instance(parent, ref, label, {'Value or placeholder#215:190':label});
  }
  function badge(parent, label, ref) {
    return instance(parent, ref, label, {'Label#136:232':label});
  }
  function tab(parent, label, active) {
    return instance(parent, active ? 'activeTab' : 'tab', label, {'Label#127:6':label});
  }
  function toggle(parent, label) {
    return instance(parent,'toggle',label,{'Label#128:165':label,'Show icon#128:159':false});
  }
  function checkbox(parent, label, selected) {
    const n = instance(parent, selected ? 'checked' : 'unchecked', label, {'Label#128:84':''});
    const body = n.children[0];
    const labelNode = body.children.find(child => child.type === 'TEXT');
    if (labelNode) labelNode.visible = false;
    return n;
  }
  function fixedWidth(node, width) {
    node.resize(width, node.height);
    node.layoutSizingHorizontal = 'FIXED';
    return node;
  }
  function row(parent, name, spacing = 12) {
    const node = fill(frame(parent,name,'HORIZONTAL',spacing));
    node.counterAxisAlignItems = 'CENTER';
    return node;
  }
  function sectionFrame(parent,name,spacing) {
    return fill(frame(parent,name,'VERTICAL',spacing,20));
  }
  const screen = frame(section, 'Time & Attendance · Lagos Office', 'VERTICAL', 12, 12);
  try {
    screen.resize(config.width, 100);
    screen.primaryAxisSizingMode = 'AUTO';
    screen.setExplicitVariableModeForCollection(modes, light.modeId);
    const compact = section.children.find(node => node.name === 'Dashboard explorations · Tablet and mobile');
    screen.x = compact.x;
    screen.y = Math.max(compact.y + compact.height, ...section.children
      .filter(node => node !== screen && node.x >= compact.x - 1)
      .map(node => node.y + node.height)) + 100;

    fill(instance(screen,'appHeader','App header'));
    const workspace = row(screen,'Workspace',12);
    workspace.counterAxisAlignItems = 'MIN';
    const rail = instance(workspace,'rail','Navigation rail',{'Show utility navigation#232:299':true});
    for (const [name,state] of [['Button - Dashboard','Default'],['Button - Time & Attendance','Selected']]) {
      const item = rail.findOne(node => node.type === 'INSTANCE' && node.name === name);
      if (item) item.setProperties({State:state});
    }
    const panel = fill(frame(workspace,'Time & Attendance workspace'));
    panel.cornerRadius = refs.panel.cornerRadius;
    panel.clipsContent = true;
    const overview = sectionFrame(panel,'Workplace overview',12);
    const identity = row(overview,'Workplace details and map',24);
    const intro = fill(frame(identity,'Workplace details','VERTICAL',4));
    await text(intro,'Time & Attendance','text-sm/medium',mutedText);
    await text(intro,config.title,'text-3xl/medium');
    await text(intro,config.copy,'text-sm/normal',mutedText,true);
    const workplaceMap = figma.createRectangle();
    identity.appendChild(workplaceMap);
    workplaceMap.name = 'Lagos Office map';
    workplaceMap.resize(332,96);
    workplaceMap.cornerRadius = 6;
    workplaceMap.fills = map.fills.map(image => image.type === 'IMAGE' ? {...image,scaleMode:'FILL'} : image);

    const settings = row(overview,'Duty location and workplace status',12);
    await text(settings,'Duty location','text-sm/medium');
    fixedWidth(choice(settings,config.location,'dropdown'),160);
    const flexible = fill(frame(settings,'Flexible space'));
    flexible.resize(flexible.width,1);
    toggle(settings,'Published');
    const navigation = sectionFrame(panel,'Attendance navigation',0);
    navigation.paddingTop = navigation.paddingBottom = 0;
    const topTabs = row(navigation,'Workplace tabs',20);
    for (const [index,label] of ['Reporting','Configuration','Duty locations','Enrolled employees'].entries()) {
      tab(topTabs,label,index===0);
    }
    rule(panel,'Reporting divider',20);

    const stats = sectionFrame(panel,'Attendance overview',8);
    const statHeading = row(stats,'Overview heading and timeline');
    statHeading.primaryAxisAlignItems = 'SPACE_BETWEEN';
    await text(statHeading,'High-level stats','text-lg/medium');
    choice(statHeading,'Last 3 days');
    const metrics = row(stats,'Attendance metrics',16);
    for (const [index,[label,value,change]] of config.metrics.entries()) {
      if (index) instance(metrics,'vertical','Divider between metrics');
      const metric = fill(instance(metrics,'metric',label,{
        'Metric label#127:34':label,'Metric value#127:39':value,
        'Show sparkline#243:0':false,'Show change badge#127:102':true,
      }));
      const marker = metric.findOne(node => node.type === 'INSTANCE' && node.name === 'Change vs. previous period');
      marker.setProperties({'Value#127:0':change,Tone:change==='Same'?'Neutral':'Positive'});
    }
    rule(panel,'Divider before shift swaps',20);
    const swaps = sectionFrame(panel,'Shift swap requests',0);
    const swapRow = row(swaps,'Swap request count and action');
    const swapTitle = fill(frame(swapRow,'Request details','HORIZONTAL',8));
    swapTitle.counterAxisAlignItems = 'CENTER';
    await text(swapTitle,'Shift swap requests','text-lg/medium');
    badge(swapTitle,'66 pending','accentBadge');
    button(swapRow,'View pending requests');
    rule(panel,'Divider before attendance records',20);

    const records = sectionFrame(panel,'Attendance records',8);
    await text(records,'Attendance records','text-lg/medium');
    const employeeTabs = row(records,'Employee shift tabs',20);
    tab(employeeTabs,'Employees in shifts',true);
    tab(employeeTabs,'Employees not in shifts',false);
    rule(records,'Employee tabs divider');
    const toolbar = row(records,'Attendance filters and actions',8);
    const statuses = fill(frame(toolbar,'Record status filters','HORIZONTAL',16));
    for (const [index,label] of ['All','Pending approval · 20','Rejected'].entries()) tab(statuses,label,index===0);
    choice(toolbar,'Newest to oldest');
    button(toolbar,'Filters');
    choice(toolbar,'Actions');

    const widths = [180,104,112,88,88,128,164,276,182];
    const headers = ['Name','Shift plan','Shift period','Clock-in','Clock-out','Method','Flags','Reason','Actions'];
    function columns(parent,name) {
      const table = row(parent,name,0);
      table.counterAxisAlignItems = 'MIN';
      return widths.map((width,index) => fixedWidth(frame(table,headers[index]+' column'),width));
    }
    function cell(column,width,label,ref) {
      return fixedWidth(instance(column,ref,label,{'Cell text#127:12':label}),width);
    }
    function customCell(column,name,index,banded) {
      const n = row(column,name,8);
      n.resize(widths[index],64);
      n.layoutSizingVertical = 'FIXED';
      n.paddingLeft = n.paddingRight = 16;
      if (banded) n.fills = refs.banded.fills.length ? refs.banded.fills : [paint(panelColor)];
      return n;
    }
    let count = 0;
    for (const [date,groups] of config.dates) {
      const day = fill(frame(records,date,'VERTICAL',0));
      const title = row(day,date+' and grouping');
      title.primaryAxisAlignItems = 'SPACE_BETWEEN';
      await text(title,date,'text-sm/medium');
      toggle(title,'Group by department');
      const heading = columns(day,date+' table headers');
      headers.forEach((label,index) => cell(heading[index],widths[index],label,index===0?'headerStart':index===8?'headerEnd':'header'));
      for (const [department,entries] of groups) {
        const group = fill(frame(day,date+' · '+department));
        const groupTitle = row(group,department+' and collapse',8);
        groupTitle.paddingLeft = groupTitle.paddingRight = 16;
        checkbox(groupTitle,'Select '+department,false);
        await text(fill(frame(groupTitle,'Department name')),department,'text-sm/medium');
        button(groupTitle,'Collapse','textButton');
        rule(group,'Department divider');
        const cols = columns(group,department+' records');
        for (const [index,[initials,checked,clockIn,clockOut,method,flags,reason,action]] of entries.entries()) {
          count++;
          const alternating = index%2===1;
          const tone = alternating?'banded':'cell';
          const person = customCell(cols[0],'Tracy Johnson',0,alternating);
          checkbox(person,'Select Tracy Johnson',checked);
          const avatar = instance(person,'avatar','Tracy Johnson avatar',{'Initials#128:79':initials});
          avatar.rescale(28/avatar.width);
          await text(person,'Tracy Johnson','text-xs/medium');
          const values = ['Nurse Plan','Morning Shift',clockIn,clockOut,method];
          values.forEach((value,i) => cell(cols[i+1],widths[i+1],value,tone));
          const flagsCell = customCell(cols[6],'Attendance flags',6,alternating);
          const stack = fill(frame(flagsCell,'Flags','VERTICAL',2));
          if (!flags.length) await text(stack,'—','text-xs/normal',mutedText);
          for (const flag of flags) badge(stack,flag,'badge');
          await text(customCell(cols[7],'Attendance reason',7,alternating),reason,'text-xs/normal',mutedText,true);
          const actions = customCell(cols[8],'Approval state and actions',8,alternating);
          actions.primaryAxisAlignItems = 'MAX';
          if (action==='Review') {
            button(actions,'Approve','textButton');
            button(actions,'Reject','textButton');
          } else if (action==='—') {
            await text(actions,'—','text-xs/normal',mutedText);
          } else {
            badge(actions,action,action==='Approved'?'approvedBadge':'rejectedBadge');
            choice(actions,'More');
          }
        }
      }
    }
    rail.maxHeight = null;
    rail.resize(rail.width,panel.height);
    rail.layoutSizingVertical = 'FILL';
    backdrop(panel,'panel','Workspace panel surface');
    backdrop(screen,'canvas','App canvas background');
    screen.setPluginData(key,source.id);
    const instances = screen.findAllWithCriteria({types:['INSTANCE']}).length;
    if (count !== 10 || widthSum(widths) !== panel.width - 40 || instances < 100 ||
        screen.x + screen.width > section.width || screen.y + screen.height > section.height) {
      throw new Error('Attendance content or canvas bounds did not match the design plan');
    }
    figma.currentPage.selection = [screen];
    figma.viewport.scrollAndZoomIntoView([screen]);
    figma.commitUndo();
    return {id:screen.id,width:screen.width,height:screen.height,records:count,instances};
  } catch(error) {
    if (!screen.removed) screen.remove();
    throw error;
  }
  function widthSum(widths) {
    return widths.reduce((total,width) => total+width,0);
  }
}

const operations = {
  async refine_attendance_dashboard(screenId) {
    async function refine(screenId) {
      const get = id => figma.getNodeByIdAsync(id);
      const [screen, switchMaster, flagMaster, sourceAvatar] = await Promise.all(
        [screenId,'128:10942','136:19524','I254:145787;4804:154765'].map(get)
      );
      if (!screen?.getPluginData('attendance-dashboard-source') || !switchMaster || !flagMaster) {
        throw new Error('Missing attendance dashboard or linked refinements');
      }
      const panel = screen.findOne(node => node.name === 'Time & Attendance workspace');
      const rail = screen.findOne(node => node.name === 'Navigation rail');
      rail.maxHeight = null;
      rail.layoutSizingVertical = 'FIXED';
      rail.resize(rail.width,panel.height);
      const controls = screen.findAllWithCriteria({types:['INSTANCE']})
        .filter(node => ['Published','Group by department'].includes(node.name));
      for (const old of controls) {
        const main = await old.getMainComponentAsync();
        if (main?.id === switchMaster.id) continue;
        const control = switchMaster.createInstance();
        old.parent.insertChild(old.parent.children.indexOf(old),control);
        control.name = old.name;
        control.setProperties({'Label#128:127':old.name,'Description#128:134':''});
        const description = control.findOne(node => node.type === 'TEXT' && node.name === 'Description');
        if (description) description.visible = false;
        old.remove();
      }
      const flags = screen.findAll(node => node.type === 'FRAME' && node.name === 'Flags')
        .flatMap(node => node.children.filter(child => child.type === 'INSTANCE'));
      for (const flag of flags) {
        flag.swapComponent(flagMaster);
        flag.setProperties({'Label#136:232':flag.name});
      }
      const header = screen.findOne(node => node.name === 'App header');
      const avatar = header.findOne(node => Array.isArray(node.fills) && node.fills.some(paint => paint.type === 'IMAGE'));
      if (avatar && sourceAvatar?.fills?.some(paint => paint.type === 'IMAGE')) avatar.fills = sourceAvatar.fills;
      rail.resize(rail.width,panel.height);
      figma.commitUndo();
      return {id:screen.id,rail:rail.height,panel:panel.height,controls:controls.length,flags:flags.length};
    }
    const code = '(' + refine.toString() + ')(' + JSON.stringify(screenId) + ')';
    console.log(JSON.stringify(await runFigmaCode(code,60000),null,2));
  },
  async build_attendance_dashboard(manifestPath) {
    const config = JSON.parse(fs.readFileSync(manifestPath,'utf8').replace(/^\uFEFF/,''));
    const code = '(' + buildAttendanceDashboard.toString() + ')(' + JSON.stringify(config) + ')';
    console.log(JSON.stringify(await runFigmaCode(code,120000),null,2));
  },
  async fix_audited_library_component(scope) {
    async function fix(scope) {
      const get = async id => {
        const node = await figma.getNodeByIdAsync(id);
        if (!node) throw new Error('Missing audited layer ' + id);
        return node;
      };
      if (scope === 'chart') {
        const master = await get('127:14011');
        const viewport = await get('151:42593');
        const plot = await get('127:13980');
        if (viewport.parent !== master || plot.parent !== viewport || plot.layoutSizingHorizontal !== 'FILL' ||
            (plot.minWidth !== 520 && plot.minWidth !== 448)) throw new Error('The chart layout changed since the audit');
        plot.minWidth = 448;
        figma.commitUndo();
        return {chart: master.id, plotMinimumWidth: plot.minWidth};
      }
      if (scope === 'badge') {
        const set = await get('136:19534');
        const badges = set.children.filter(node => node.type === 'COMPONENT' && node.name.includes('Treatment=Inset outline'));
        if (badges.length !== 9) throw new Error('Expected nine inset-outline badge variants');
        const targets = badges.filter(node => !node.children.some(child => child.name === 'Inset outline border'));
        if (targets.some(node => node.strokes.length !== 1 || node.fills.length ||
            node.effects.length !== 2 || node.effects.some(effect => effect.type !== 'INNER_SHADOW'))) {
          throw new Error('The badge finish changed since the audit');
        }
        for (const badge of targets) {
          const border = figma.createRectangle();
          border.name = 'Inset outline border';
          badge.insertChild(0, border);
          border.layoutPositioning = 'ABSOLUTE';
          border.resize(badge.width, badge.height);
          border.x = border.y = 0;
          border.constraints = {horizontal: 'STRETCH', vertical: 'STRETCH'};
          border.cornerRadius = badge.cornerRadius;
          border.fills = [];
          border.strokes = badge.strokes;
          border.strokeWeight = badge.strokeWeight;
          border.strokeAlign = badge.strokeAlign;
          border.effects = badge.effects;
          badge.effects = [];
          // Retain the transparent stroke's contribution to Auto Layout sizing.
          badge.strokes = badge.strokes.map(paint => ({...paint, opacity: 0}));
        }
        figma.commitUndo();
        return {set: set.id, updated: targets.length};
      }
      if (scope === 'toolbar') {
        const toolbar = await get('181:139342');
        const property = 'Comparison note#181:128';
        const definition = toolbar.componentPropertyDefinitions[property];
        if (!definition) return {toolbar: toolbar.id, removed: false};
        const references = toolbar.findAll(node => Object.values(node.componentPropertyReferences ?? {}).includes(property));
        for (const variant of toolbar.children) {
          if (variant.type !== 'COMPONENT') continue;
          for (const instance of await variant.getInstancesAsync()) {
            const value = instance.componentProperties[property]?.value;
            if (value !== undefined && value !== definition.defaultValue) {
              throw new Error('A placed toolbar uses a custom comparison note');
            }
          }
        }
        if (references.length) throw new Error('The comparison note now has a layer binding');
        toolbar.deleteComponentProperty(property);
        figma.commitUndo();
        return {toolbar: toolbar.id, removed: true};
      }
      if (scope === 'payroll') {
        const ids = [
          '212:136100', '212:136104', '212:140320', '212:140321',
          '224:144324', '224:144335', '224:144363', '224:144383',
          '224:144403', '224:144423', '224:144448', '224:144475',
          '224:144527', '224:144573', '224:144619', '224:144665',
        ];
        const style = (await figma.getLocalTextStylesAsync()).find(item => item.name === 'text-xs/medium');
        const labels = await Promise.all(ids.map(get));
        if (!style || labels.some(label => label.type !== 'TEXT' || label.fontSize !== style.fontSize ||
            label.fontName.family !== style.fontName.family || label.fontName.style !== style.fontName.style ||
            label.lineHeight.unit !== style.lineHeight.unit || label.lineHeight.value !== style.lineHeight.value)) {
          throw new Error('The payroll typography no longer matches the shared style');
        }
        await figma.loadFontAsync(style.fontName);
        for (const label of labels) {
          const paints = label.fills;
          await label.setTextStyleIdAsync(style.id);
          label.fills = paints;
        }
        figma.commitUndo();
        return {labels: labels.length, style: style.name};
      }
      throw new Error('Expected chart, badge, toolbar or payroll');
    }
    const code = '(' + fix.toString() + ')(' + JSON.stringify(scope) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async restyle_estimate_breakdown(panelId, surfaceId, horizontalId, verticalId) {
    async function restyle(panelId, surfaceId, horizontalId, verticalId) {
      const [panel, surface, horizontal, vertical] = await Promise.all(
        [panelId, surfaceId, horizontalId, verticalId].map(id => figma.getNodeByIdAsync(id))
      );
      if (panel?.type !== 'FRAME' || surface?.type !== 'FRAME' ||
          horizontal?.type !== 'COMPONENT' || vertical?.type !== 'COMPONENT') {
        throw new Error('Expected an editable result panel, a reference surface, and linked dividers');
      }
      if (panel.getPluginData('estimate-breakdown-restyled')) return {id: panel.id, reused: true};
      const [title, description, summary, details] = panel.children;
      const estimates = [...summary.children];
      const [detailsTitle, ...detailItems] = details.children;
      const rules = detailItems.filter(node => node.name === 'Divider');
      const rows = detailItems.filter(node => node.name !== 'Divider');
      if (estimates.length !== 2 || rows.length !== 4 || rules.length !== 4 ||
          [...estimates, ...rows].some(node => node.children.length !== 2)) {
        throw new Error('Unexpected estimate panel structure');
      }
      const styles = new Map((await figma.getLocalTextStylesAsync()).map(style => [style.name, style]));
      const semantic = await Promise.all(['127:10543', '127:10554'].map(id =>
        figma.variables.getVariableByIdAsync('VariableID:' + id)
      ));
      const text = [
        [title, 'text-lg/medium', semantic[0]], [description, 'text-sm/normal', semantic[1]],
        [detailsTitle, 'text-sm/medium', semantic[0]],
        ...estimates.flatMap(metric => [
          [metric.children[0], 'text-sm/medium', semantic[1]],
          [metric.children[1], 'text-2xl/medium', semantic[0]],
        ]),
        ...rows.flatMap(row => [
          [row.children[0], 'text-sm/normal', semantic[1]],
          [row.children[1], 'text-sm/medium', semantic[0]],
        ]),
      ];
      if (text.some(([node, style, variable]) => node?.type !== 'TEXT' || !styles.has(style) || !variable)) {
        throw new Error('Missing local typography or semantic color');
      }
      await Promise.all(text.flatMap(([node, style]) => [
        figma.loadFontAsync(node.fontName),
        figma.loadFontAsync(styles.get(style).fontName),
      ]));
      const copy = text.map(([node]) => node.characters);
      function transparent(frame) {
        frame.fills = [];
        frame.strokes = [];
        frame.effects = [];
        frame.cornerRadius = 0;
      }
      function addHorizontalRule(parent, index, name) {
        const line = horizontal.createInstance();
        parent.insertChild(index, line);
        line.name = name;
        line.layoutSizingHorizontal = 'FILL';
      }
      for (const [node, styleName, variable] of text) {
        await node.setTextStyleIdAsync(styles.get(styleName).id);
        node.fills = [figma.variables.setBoundVariableForPaint({type:'SOLID',color:{r:0,g:0,b:0}}, 'color', variable)];
        node.textAutoResize = 'HEIGHT';
        node.layoutSizingHorizontal = 'FILL';
      }
      panel.fills = surface.fills;
      panel.strokes = surface.strokes;
      panel.effects = surface.effects;
      panel.cornerRadius = surface.cornerRadius;
      panel.paddingTop = panel.paddingRight = panel.paddingBottom = panel.paddingLeft = surface.paddingLeft;
      panel.itemSpacing = 16;
      panel.primaryAxisSizingMode = 'AUTO';
      const header = figma.createFrame();
      header.name = 'Result header';
      header.layoutMode = 'VERTICAL';
      header.primaryAxisSizingMode = 'AUTO';
      header.itemSpacing = 4;
      panel.insertChild(0, header);
      transparent(header);
      header.layoutSizingHorizontal = 'FILL';
      for (const node of [title, description]) {
        header.appendChild(node);
        node.layoutSizingHorizontal = 'FILL';
      }
      summary.itemSpacing = 16;
      summary.counterAxisAlignItems = 'CENTER';
      summary.layoutSizingHorizontal = 'FILL';
      summary.layoutSizingVertical = 'HUG';
      for (const metric of estimates) {
        transparent(metric);
        metric.paddingTop = metric.paddingRight = metric.paddingBottom = metric.paddingLeft = 0;
        metric.itemSpacing = 4;
        metric.layoutSizingHorizontal = 'FILL';
        metric.layoutSizingVertical = 'HUG';
      }
      const summaryLine = vertical.createInstance();
      summaryLine.name = 'Divider between estimates';
      summary.insertChild(1, summaryLine);
      addHorizontalRule(panel, panel.children.indexOf(details), 'Divider before calculation breakdown');
      details.itemSpacing = 0;
      details.layoutSizingHorizontal = 'FILL';
      details.layoutSizingVertical = 'HUG';
      for (const rule of rules) rule.remove();
      for (const [index, row] of rows.entries()) {
        row.counterAxisAlignItems = 'CENTER';
        row.resize(row.width, 32);
        row.layoutSizingVertical = 'FIXED';
        row.layoutSizingHorizontal = 'FILL';
        row.children[1].layoutSizingHorizontal = 'FIXED';
        row.children[1].textAutoResize = 'WIDTH_AND_HEIGHT';
        if (index > 0) addHorizontalRule(details, details.children.indexOf(row), 'Divider between calculation rows');
      }
      if (text.some(([node], index) => node.characters !== copy[index])) throw new Error('Estimate panel copy changed');
      panel.setPluginData('estimate-breakdown-restyled', 'true');
      figma.commitUndo();
      return {id: panel.id, width: panel.width, height: panel.height, rows: rows.map(node => node.name)};
    }
    const code = '(' + restyle.toString() + ')(...' + JSON.stringify([panelId, surfaceId, horizontalId, verticalId]) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async promote_attention_grid(masterId, explorationId, placementIds) {
    async function promote(masterId, explorationId, placementIds) {
      const get = id => figma.getNodeByIdAsync(id);
      const [master, exploration, ...placements] = await Promise.all([masterId, explorationId, ...placementIds].map(get));
      if (master?.type !== 'COMPONENT' || exploration?.type !== 'FRAME' ||
          placements.some(node => node?.type !== 'INSTANCE')) throw new Error('Expected an action queue master and its specimens');
      const [header, grid, menu, cursor] = master.children;
      const [referenceHeader, referenceGrid] = exploration.children;
      const referenceRows = referenceGrid.children.filter(node => node.type === 'FRAME');
      const originalItems = grid.children.filter(node => node.type === 'FRAME');
      const visibleText = root => root.findAllWithCriteria({types: ['TEXT']}).filter(node => {
        for (let parent = node; parent && parent !== root; parent = parent.parent) {
          if (!parent.visible) return false;
        }
        return true;
      }).map(node => node.characters);
      const approvedText = visibleText(exploration);
      if (grid.name === 'Attention items' && originalItems.length === referenceRows.length) {
        if (JSON.stringify(visibleText(master)) !== JSON.stringify(approvedText)) throw new Error('Existing master differs from exploration');
        return {id: master.id, reused: true};
      }
      const approvedItems = referenceRows.flatMap(row => row.children.filter(node => node.type === 'FRAME'));
      if (originalItems.length !== approvedItems.length || originalItems.some((node, index) =>
        JSON.stringify(visibleText(node)) !== JSON.stringify(visibleText(approvedItems[index]))
      )) throw new Error('The approved grid and master contain different action items');
      for (const instance of placements) {
        if ((await instance.getMainComponentAsync())?.id !== masterId) throw new Error('Queue placement source changed');
      }
      const rowDividers = referenceGrid.children.filter(node => node.type === 'INSTANCE');
      const columnDividers = referenceRows.map(row => row.children.find(node => node.type === 'INSTANCE'));
      if (rowDividers.length !== referenceRows.length - 1 || columnDividers.some(node => !node) ||
          originalItems.some(node => node.children[0]?.type !== 'INSTANCE')) throw new Error('Unexpected grid structure');
      const targetHeader = header.children[0];
      const approvedHeader = referenceHeader.children[0];
      targetHeader.paddingLeft = approvedHeader.paddingLeft;
      targetHeader.paddingRight = approvedHeader.paddingRight;
      targetHeader.children[1].setProperties({State: approvedHeader.children[1].componentProperties.State.value});
      menu.visible = false;
      cursor.visible = false;
      grid.name = referenceGrid.name;
      grid.itemSpacing = referenceGrid.itemSpacing;
      for (const helper of grid.children.filter(node => node.type !== 'FRAME')) helper.visible = false;
      for (const [index, approvedRow] of referenceRows.entries()) {
        if (index) {
          const line = rowDividers[index - 1].clone();
          grid.appendChild(line);
          line.layoutSizingHorizontal = 'FILL';
        }
        const row = figma.createFrame();
        grid.appendChild(row);
        row.name = approvedRow.name;
        row.fills = [];
        row.layoutMode = 'HORIZONTAL';
        row.resize(approvedRow.width, approvedRow.height);
        row.layoutSizingHorizontal = 'FILL';
        row.layoutSizingVertical = 'FIXED';
        row.counterAxisAlignItems = approvedRow.counterAxisAlignItems;
        for (const [column, item] of originalItems.slice(index * 2, index * 2 + 2).entries()) {
          if (column) row.appendChild(columnDividers[index].clone());
          row.appendChild(item);
          item.name = approvedItems[index * 2 + column].name;
          item.layoutSizingHorizontal = 'FILL';
          item.layoutSizingVertical = 'HUG';
          const content = item.children[0];
          const dividerProperty = Object.keys(content.componentProperties).find(key => key.startsWith('Show divider#'));
          if (dividerProperty) content.setProperties({[dividerProperty]: false});
        }
      }
      master.resize(master.width, exploration.height);
      const readPlacement = node => {
        const rows = node.children[1].children.filter(child => child.type === 'FRAME');
        return {id: node.id, width: node.width, height: node.height, inset: rows.map(row => {
          const divider = row.children[1];
          return [divider.y, row.height - divider.y - divider.height];
        })};
      };
      for (const instance of placements) instance.resize(instance.width, exploration.height * instance.scaleFactor);
      if ([master, ...placements].some(node => JSON.stringify(visibleText(node)) !== JSON.stringify(approvedText))) {
        throw new Error('The grid differs from the approved visible content');
      }
      figma.commitUndo();
      return {master: readPlacement(master), instances: placements.map(readPlacement)};
    }
    const args = [masterId, explorationId, csv(placementIds)];
    const code = '(' + promote.toString() + ')(...' + JSON.stringify(args) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async align_surface_sheen(manifestPath, phase, offset, limit, action = 'preview') {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const ids = manifest[phase]?.slice(Number(offset), Number(offset) + Number(limit));
    if (!ids?.length || !['preview', 'apply'].includes(action)) throw new Error('Invalid sheen batch');
    async function align(ids, arcs, action) {
      const recipes = [
        ['VariableID:171:90025', 'VariableID:171:90026'],
        ['VariableID:175:55032', 'VariableID:175:55034'],
      ];
      function isSheen(paint) {
        if (paint.type !== 'GRADIENT_LINEAR' || paint.gradientStops.length !== 3) return false;
        const [start, ...fade] = paint.gradientStops.map(stop => stop.boundVariables?.color?.id);
        return recipes.some(([highlight, clear]) => start === highlight && fade.every(id => id === clear));
      }
      function verticalTransform(node) {
        if (!arcs.includes(node.id)) {
          const [[xx, xy], [yx, yy]] = node.absoluteTransform;
          const {width, height} = node;
          const normalizedAxis = (first, second) => {
            const span = Math.abs(first) + Math.abs(second);
            return [first / span, second / span, -(Math.min(0, first) + Math.min(0, second)) / span];
          };
          return [normalizedAxis(yx * width, yy * height), normalizedAxis(-xx * width, -xy * height)];
        }
        // Sample a common vertical gradient in the unrotated plot coordinate system.
        const [[xx, xy, x], [yx, yy, y]] = node.relativeTransform;
        const {width, height} = node;
        const plot = node.parent;
        return [
          [yx * width / plot.height, yy * height / plot.height, y / plot.height],
          [-xx * width / plot.width, -xy * height / plot.width, 1 - x / plot.width],
        ];
      }
      const nodes = await Promise.all(ids.map(id => figma.getNodeByIdAsync(id)));
      const changes = [];
      for (const node of nodes) {
        if (!node || node.isMask) throw new Error('Missing or structural gradient target');
        const transform = verticalTransform(node);
        for (const field of ['fills', 'strokes']) {
          if (!Array.isArray(node[field])) continue;
          let changed = false;
          const paints = node[field].map(paint => {
            if (!isSheen(paint)) return paint;
            const matches = paint.gradientTransform.every((row, i) =>
              row.every((value, j) => Math.abs(value - transform[i][j]) < 0.0001)
            );
            if (matches) return paint;
            changed = true;
            return {...paint, gradientTransform: transform};
          });
          if (changed) changes.push({node, field, paints});
        }
      }
      if (action === 'apply') {
        for (const {node, field, paints} of changes) node[field] = paints;
        if (changes.length) figma.commitUndo();
      }
      return {checked: nodes.length, changed: changes.length};
    }
    const code = '(' + align.toString() + ')(...' + JSON.stringify([ids, manifest.arcs, action]) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async divide_action_tiles(rowId, dividerId, specimenId, mode = 'divide') {
    async function divide(rowId, dividerId, specimenId, mode) {
      const [row, divider] = await Promise.all([rowId, dividerId].map(id => figma.getNodeByIdAsync(id)));
      if (row?.layoutMode !== 'HORIZONTAL' || divider?.type !== 'COMPONENT' || divider.width !== 1) {
        throw new Error('Expected a horizontal action row and a vertical divider component');
      }
      const actions = row.children.filter(node => node.type === 'INSTANCE' && node.name !== 'Divider between actions');
      const existing = row.children.filter(node => node.name === 'Divider between actions');
      if (mode === 'restore') {
        const [masters, dividerMasters] = await Promise.all([
          Promise.all(actions.map(node => node.getMainComponentAsync())),
          Promise.all(existing.map(node => node.type === 'INSTANCE' ? node.getMainComponentAsync() : null)),
        ]);
        if (actions.length < 2 || actions.length + existing.length !== row.children.length ||
            masters.some(master => !master?.strokes?.length) || dividerMasters.some(master => master?.id !== divider.id) ||
            (existing.length && existing.length !== actions.length - 1)) {
          throw new Error('Unexpected action row structure');
        }
        for (const [index, action] of actions.entries()) {
          const master = masters[index];
          action.strokes = master.strokes;
          action.strokeTopWeight = master.strokeTopWeight;
          action.strokeRightWeight = master.strokeRightWeight;
          action.strokeBottomWeight = master.strokeBottomWeight;
          action.strokeLeftWeight = master.strokeLeftWeight;
        }
        for (const line of existing) line.remove();
        row.itemSpacing = 12;
        row.counterAxisAlignItems = 'MIN';
        figma.commitUndo();
        const specimen = await figma.getNodeByIdAsync(specimenId);
        return {id: specimen.id, gap: specimen.itemSpacing, buttons: specimen.children.map(node => [
          node.width, node.height, node.strokes.length, node.strokeTopWeight, node.strokeRightWeight,
          node.strokeBottomWeight, node.strokeLeftWeight,
        ])};
      }
      if (mode !== 'divide') throw new Error('Expected divide or restore mode');
      if (existing.length === actions.length - 1 && actions.every(node => node.strokes.length === 0)) {
        return {id: specimenId, reused: true};
      }
      if (existing.length || actions.length < 2 || actions.length !== row.children.length ||
          actions.some(node => node.layoutSizingHorizontal !== 'FILL' || !Array.isArray(node.strokes))) {
        throw new Error('Unexpected action row structure');
      }
      row.itemSpacing = 0;
      row.counterAxisAlignItems = 'CENTER';
      for (const [index, action] of actions.entries()) {
        action.strokes = [];
        if (index === 0) continue;
        const line = divider.createInstance();
        line.name = 'Divider between actions';
        row.insertChild(index * 2 - 1, line);
      }
      figma.commitUndo();
      const specimen = await figma.getNodeByIdAsync(specimenId);
      return {id: specimen.id, columns: specimen.children.map(node => [node.name, node.width, node.height, node.strokes.length])};
    }
    const code = '(' + divide.toString() + ')(...' + JSON.stringify([rowId, dividerId, specimenId, mode]) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async explore_attention_grid(sourceId, sectionId, horizontalId, verticalId) {
    async function explore(sourceId, sectionId, horizontalId, verticalId) {
      const [source, section, horizontal, vertical] = await Promise.all(
        [sourceId, sectionId, horizontalId, verticalId].map(id => figma.getNodeByIdAsync(id))
      );
      if (source?.type !== 'INSTANCE' || section?.type !== 'SECTION' ||
          horizontal?.type !== 'COMPONENT' || vertical?.type !== 'COMPONENT') {
        throw new Error('Expected the attention instance, destination section and two divider variants');
      }
      const name = source.name + ' · Grid exploration';
      const existing = section.children.find(node => node.getPluginData('attention-grid-source') === sourceId);
      const insetDivider = (line, row) => {
        line.layoutSizingVertical = 'FIXED';
        line.resize(line.width, row.height - 24);
      };
      if (existing) {
        const rows = existing.children.find(node => node.name === 'Attention items')?.children ?? [];
        const dividers = rows.flatMap(row => (row.children ?? [])
          .filter(node => node.name === 'Divider between items').map(line => ({line, row})));
        if (!dividers.length || dividers.some(({row}) => row.height <= 24 || row.counterAxisAlignItems !== 'CENTER')) {
          throw new Error('Expected dividers in centered grid rows');
        }
        for (const {line, row} of dividers) insetDivider(line, row);
        figma.commitUndo();
        return {id: existing.id, dividers: dividers.map(({line, row}) => ({id: line.id, top: line.y, bottom: row.height - line.y - line.height}))};
      }
      const visibleText = root => root.findAll(n => n.type === 'TEXT').filter(node => {
        for (let parent = node; parent && parent !== root; parent = parent.parent) {
          if (!parent.visible) return false;
        }
        return true;
      }).map(node => node.characters);
      const sourceRows = source.children[1].children.filter(node => node.type === 'FRAME');
      const surface = source.parent.children.find(node => node.name === 'Panel surface');
      if (sourceRows.length === 0 || sourceRows.length % 2 || !surface) throw new Error('Unexpected queue structure');
      let copy;
      try {
        try {
          copy = source.clone();
        } catch {
          copy = (await source.getMainComponentAsync()).createInstance();
        }
        section.appendChild(copy);
        copy = copy.detachInstance();
        copy.name = name;
        copy.setPluginData('attention-grid-source', sourceId);
        copy.fills = surface.fills;
        copy.cornerRadius = surface.cornerRadius;
        const theme = await figma.variables.getVariableCollectionByIdAsync('VariableCollectionId:127:10538');
        copy.setExplicitVariableModeForCollection(theme, source.resolvedVariableModes[theme.id]);
        copy.paddingLeft = source.paddingLeft;
        copy.paddingRight = source.paddingRight;
        const [header, grid, menu, cursor] = copy.children;
        const headerRow = header.children[0];
        headerRow.paddingLeft = headerRow.paddingRight = 12;
        headerRow.children[1].setProperties({State: 'Selected'});
        menu.visible = false;
        cursor.visible = false;
        const rows = grid.children.filter(node => node.type === 'FRAME');
        const sourceContent = sourceRows.map(visibleText);
        if (JSON.stringify(rows.map(visibleText)) !== JSON.stringify(sourceContent)) {
          throw new Error('The copy must preserve the displayed content of every source item');
        }
        grid.name = 'Attention items';
        grid.itemSpacing = 0;
        for (const helper of grid.children.filter(node => node.type !== 'FRAME')) helper.remove();
        const rowHeight = 88;
        const links = [];
        for (let index = 0; index < rows.length; index += 2) {
          if (index) {
            const line = horizontal.createInstance();
            grid.appendChild(line);
            line.name = 'Divider between rows';
            line.layoutSizingHorizontal = 'FILL';
          }
          const pair = figma.createFrame();
          grid.appendChild(pair);
          pair.name = 'Items ' + (index + 1) + ' and ' + (index + 2);
          pair.fills = [];
          pair.layoutMode = 'HORIZONTAL';
          pair.resize(200, rowHeight);
          pair.layoutSizingHorizontal = 'FILL';
          pair.layoutSizingVertical = 'FIXED';
          pair.counterAxisAlignItems = 'CENTER';
          for (const [column, item] of rows.slice(index, index + 2).entries()) {
            if (column) {
              const line = vertical.createInstance();
              pair.appendChild(line);
              line.name = 'Divider between items';
              insetDivider(line, pair);
            }
            pair.appendChild(item);
            item.name = sourceContent[index + column][0];
            item.layoutSizingHorizontal = 'FILL';
            item.layoutSizingVertical = 'HUG';
            const content = item.children[0];
            if (content.type !== 'INSTANCE') throw new Error('The queue item lost its component link');
            const dividerProperty = Object.keys(content.componentProperties).find(key => key.startsWith('Show divider#'));
            if (dividerProperty) content.setProperties({[dividerProperty]: false});
            links.push(content.id);
          }
        }
        copy.resize(source.width, source.height);
        copy.layoutSizingVertical = 'HUG';
        const bounds = section.absoluteBoundingBox;
        const templateColumn = section.children.find(node => node.name === 'Content layout');
        copy.x = templateColumn.x + templateColumn.width + 100;
        copy.y = source.absoluteBoundingBox.y - bounds.y;
        const contentAfter = rows.map(visibleText);
        if (JSON.stringify(contentAfter) !== JSON.stringify(sourceContent) || copy.x + copy.width > section.width ||
            copy.y + copy.height > section.height || rows.some(row => row.width < 400)) {
          throw new Error('Grid content or bounds failed verification');
        }
        figma.currentPage.selection = [copy];
        figma.viewport.scrollAndZoomIntoView([source, copy]);
        figma.commitUndo();
        return {id: copy.id, items: links, width: copy.width, height: copy.height, rows: sourceContent.map(row => row[0])};
      } catch (error) {
        if (copy && !copy.removed) copy.remove();
        throw error;
      }
    }
    const args = [sourceId, sectionId, horizontalId, verticalId];
    const code = '(' + explore.toString() + ')(...' + JSON.stringify(args) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async split_dashboard_section_row(manifestPath) {
    const config = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    const code = '(' + splitDashboardSectionRow.toString() + ')(' + JSON.stringify(config) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async restyle_document_preview(manifestPath) {
    const config = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    const code = '(' + restyleDocumentPreview.toString() + ')(' + JSON.stringify(config) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async trim_shared_surface_gradient(manifestPath, phase, offset = '0', limit = '80', action = 'preview') {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    const ids = manifest[phase]?.slice(Number(offset), Number(offset) + Number(limit));
    if (!ids?.length || !['preview', 'apply'].includes(action)) throw new Error('Invalid texture batch');
    async function trim(ids, action) {
      const highlightPairs = [
        ['VariableID:171:90025', 'VariableID:171:90026'],
        ['VariableID:175:55032', 'VariableID:175:55034'],
      ];
      const shadePairs = [
        ['VariableID:171:90027', 'VariableID:171:90028'],
        ['VariableID:175:55036', 'VariableID:175:55038'],
      ];
      const role = stop => stop.boundVariables?.color?.id;
      const nodes = await Promise.all(ids.map(id => figma.getNodeByIdAsync(id)));
      const changes = [];
      for (const [index, node] of nodes.entries()) {
        if (!node || node.isMask || !Array.isArray(node.fills)) throw new Error('Invalid target ' + ids[index]);
        let changed = false;
        const fills = node.fills.map(paint => {
          if (paint.type !== 'GRADIENT_LINEAR') return paint;
          const shade = shadePairs.find(pair => paint.gradientStops.some(stop => pair.includes(role(stop))));
          if (!shade) return paint;
          const [highlight, clear, ...shadeStops] = paint.gradientStops;
          const knownHighlight = highlightPairs.some(([start, end]) => role(highlight) === start && role(clear) === end);
          if (!knownHighlight || clear.color.a !== 0 ||
              shadeStops.length !== 2 || shadeStops.some((stop, i) => role(stop) !== shade[i])) {
            throw new Error('Unexpected surface recipe on ' + node.id);
          }
          changed = true;
          return {...paint, gradientStops: [highlight, clear, {...clear, position: 1}]};
        });
        if (changed) changes.push({node, fills});
      }
      if (action === 'apply') {
        for (const {node, fills} of changes) node.fills = fills;
        if (changes.length) figma.commitUndo();
      }
      return {checked: ids.length, changed: changes.length};
    }
    const code = '(' + trim.toString() + ')(...' + JSON.stringify([ids, action]) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async trim_chart_gradient(plotId, namePrefix, stopIds) {
    async function trim(plotId, namePrefix, stopIds) {
      const plot = await figma.getNodeByIdAsync(plotId);
      const bars = plot?.children?.filter(node => node.type === 'RECTANGLE' && node.name.startsWith(namePrefix));
      if (!bars?.length || !stopIds.length) throw new Error('Expected chart bars and gradient stop IDs');
      const changes = bars.map(node => {
        const paints = node.fills.map(paint => {
          if (paint.type !== 'GRADIENT_LINEAR') return paint;
          const stops = paint.gradientStops.filter(stop => !stopIds.includes(stop.boundVariables?.color?.id));
          if (stops.length === paint.gradientStops.length) return paint;
          const last = stops.at(-1);
          if (stops.length < 2 || last.color.a !== 0) {
            throw new Error('The shortened gradient must end in a transparent stop on ' + node.name);
          }
          return {...paint, gradientStops: [...stops, {...last, position: 1}]};
        });
        if (!node.fills.some(paint => paint.type === 'GRADIENT_LINEAR' &&
              paint.gradientStops.some(stop => stopIds.includes(stop.boundVariables?.color?.id)))) {
          throw new Error('No matching gradient stop on ' + node.name);
        }
        return {node,paints};
      });
      for (const {node, paints} of changes) node.fills = paints;
      figma.commitUndo();
      return {plot:plot.id, bars:changes.length};
    }
    const code = '(' + trim.toString() + ')(...' + JSON.stringify([plotId, namePrefix, csv(stopIds)]) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async retire_dashboard_variants(manifestPath) {
    const entries = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    const code = '(' + retireDashboardVariants.toString() + ')(' + JSON.stringify(entries) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async migrate_dashboard_instances(manifestPath) {
    const config = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    const code = '(' + migrateDashboardInstances.toString() + ')(' + JSON.stringify(config) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async unify_dashboard_workspaces(manifestPath) {
    const config = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    const code = '(' + unifyDashboardWorkspaces.toString() + ')(' + JSON.stringify(config) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async copy_surface_finish(sourceId, targetIds) {
    async function applyFinish(sourceId, targetIds) {
      const source = await figma.getNodeByIdAsync(sourceId);
      const targets = await Promise.all(targetIds.map(id => figma.getNodeByIdAsync(id)));
      const sheen = source?.fills?.filter(paint => paint.type === 'GRADIENT_LINEAR');
      const effects = source?.effects?.filter(effect => effect.type === 'INNER_SHADOW');
      const plain = node => Array.isArray(node?.fills) && Array.isArray(node.effects) &&
        node.fills.every(paint => paint.type === 'SOLID') && node.effects.length === 0;
      if (!sheen?.length || !effects?.length || !targets.length || !targets.every(plain)) {
        throw new Error('Expected a reference sheen and inset shadows, and targets with plain fills');
      }
      for (const target of targets) {
        target.fills = [...target.fills, ...sheen];
        target.effects = effects;
      }
      figma.commitUndo();
      return targets.map(node => ({id:node.id, name:node.name, fills:node.fills.length, effects:node.effects.length}));
    }
    const code = '(' + applyFinish.toString() + ')(...' + JSON.stringify([sourceId, csv(targetIds)]) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async arrange_dashboard_section_rows(pageId, manifestPath) {
    const config = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    const code = '(async()=>{const page=await figma.getNodeByIdAsync(' + JSON.stringify(pageId) +
      ');await figma.setCurrentPageAsync(page);return (' + arrangeDashboardSectionRows.toString() +
      ')(' + JSON.stringify(config) + ');})()';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async build_monthly_cost_dashboard(manifestPath) {
    const config = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    const code = '(' + buildMonthlyCostDashboard.toString() + ')(' + JSON.stringify(config) + ')';
    console.log(JSON.stringify(await runFigmaCode(code, 90000), null, 2));
  },
  async arrange_stack_separators(pageId, manifestPath) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    const code = '(async()=>{const page=await figma.getNodeByIdAsync(' + JSON.stringify(pageId) +
      ');await figma.setCurrentPageAsync(page);return (' + arrangeStackSeparators.toString() +
      ')(' + JSON.stringify(manifest) + ');})()';
    console.log(JSON.stringify(await runFigmaCode(code, 60000), null, 2));
  },
  async configure_list_item_rows(pageId, slotId, mode) {
    const code = '(async()=>{const page=await figma.getNodeByIdAsync(' + JSON.stringify(pageId) +
      ');await figma.setCurrentPageAsync(page);return (' + configureFixedSlots.toString() +
      ')(' + JSON.stringify([[slotId, []]]) + ', false, (jobs, replace, visual)=>(' +
      configureListItemRows.toString() + ')(jobs,replace,visual,' + (mode === 'apply') + ',' +
      (mode === 'debug') + '));})()';
    console.log(JSON.stringify(await runFigmaCode(code, 120000), null, 2));
  },
  async configure_fixed_slots(pageId, manifestPath, mode) {
    const entries = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    const code = '(async()=>{const page=await figma.getNodeByIdAsync(' + JSON.stringify(pageId) +
      ');await figma.setCurrentPageAsync(page);return (' + configureFixedSlots.toString() +
      ')(...' + JSON.stringify([entries, mode !== 'apply']) + ');})()';
    console.log(JSON.stringify(await runFigmaCode(code, 120000), null, 2));
  },
  /**
   * Add an inset outline to each configured badge tone, then relink usage examples.
   * Usage: build_inset_outline_badges <plan.json>
   */
  async build_inset_outline_badges(planPath) {
    const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
    const build = async options => {
      figma.skipInvisibleInstanceChildren = false;
      const lookup = id => figma.getNodeByIdAsync(id);
      const set = await lookup(options.setId);
      const reference = await lookup(options.referenceId);
      const label = reference.children.find(child => child.name === 'Label');
      const sources = set.children.filter(node => node.variantProperties?.Treatment === 'Filled');
      const startY = Math.max(...set.children.map(node => node.y + node.height)) + 24;
      const created = {};
      for (const [index, source] of sources.entries()) {
        const tone = source.variantProperties.Tone;
        const name = 'Tone=' + tone + ', Treatment=Inset outline';
        const existing = set.children.find(node => node.name === name);
        if (existing) {
          created[tone] = existing.id;
          continue;
        }
        const colorId = options.toneColors[tone];
        const color = colorId ? await figma.variables.getVariableByIdAsync(colorId) : null;
        if (colorId && !color) throw new Error('Missing outline color for ' + tone);
        const copy = source.clone();
        set.appendChild(copy);
        copy.name = name;
        copy.x = 24 + index % 4 * 76;
        copy.y = startY + Math.floor(index / 4) * 53;
        copy.resize(copy.width, reference.height);
        copy.fills = [];
        copy.strokes = color ? [figma.variables.setBoundVariableForPaint(reference.strokes[0], 'color', color)] : reference.strokes;
        copy.strokeWeight = reference.strokeWeight;
        copy.strokeAlign = reference.strokeAlign;
        copy.strokesIncludedInLayout = reference.strokesIncludedInLayout;
        copy.effects = tone === 'Neutral' ? reference.effects : source.effects;
        copy.children.find(child => child.name === 'Surface finish')?.remove();
        const copyLabel = copy.children.find(child => child.name === 'Label');
        copyLabel.fills = color ? [figma.variables.setBoundVariableForPaint(label.fills[0], 'color', color)] : label.fills;
        for (const child of copy.children) {
          const original = source.children.find(node => node.name === child.name);
          if (original && Object.keys(original.componentPropertyReferences ?? {}).length) {
            child.componentPropertyReferences = original.componentPropertyReferences;
          }
        }
        created[tone] = copy.id;
      }
      figma.commitUndo();
      return created;
    };

    const variants = await runIconBatch(build, plan);
    console.log(JSON.stringify(variants));
    const migrate = async (ids, variantId) => {
      figma.skipInvisibleInstanceChildren = false;
      const master = await figma.getNodeByIdAsync(variantId);
      const out = [];
      for (const id of ids) {
        const node = await figma.getNodeByIdAsync(id);
        if (!node || node.type !== 'INSTANCE') continue;
        const original = await node.getMainComponentAsync();
        if (original?.parent?.id !== master.parent.id) throw new Error('Unexpected badge source ' + id);
        if (original.id === master.id) continue;
        const content = Object.fromEntries(Object.entries(node.componentProperties)
          .filter(([, property]) => property.type !== 'VARIANT')
          .map(([key, property]) => [key, property.value]));
        const label = node.children.find(child => child.name === 'Label');
        if (label?.componentPropertyReferences.characters) {
          content[label.componentPropertyReferences.characters] = label.characters;
        }
        node.swapComponent(master);
        node.resetOverrides();
        node.setProperties(content);
        out.push([node.id, node.width, node.height, node.children.find(child => child.name === 'Label')?.characters]);
      }
      figma.commitUndo();
      return out;
    };
    await new Promise(resolve => setTimeout(resolve, 1300));
    console.log(JSON.stringify(await runIconBatch(migrate, plan.sourceIds, variants.Neutral)));
  },

  /**
   * Make standalone dashboard copies with an editable brushed finish on specified panels.
   * Usage: duplicate_with_brushed_panels <plan.json>
   */
  async duplicate_with_brushed_panels(planPath) {
    const plan = JSON.parse(fs.readFileSync(planPath, 'utf8'));
    const duplicate = async (spec, pageId, sectionId, themeCollectionId, gap) => {
      figma.skipInvisibleInstanceChildren = false;
      const [source, surface, page, section, theme] = await Promise.all([
        figma.getNodeByIdAsync(spec.sourceId),
        figma.getNodeByIdAsync(spec.surfaceId),
        figma.getNodeByIdAsync(pageId),
        figma.getNodeByIdAsync(sectionId),
        figma.variables.getVariableCollectionByIdAsync(themeCollectionId),
      ]);
      if (!source || !surface || !page || !section || !theme) throw new Error('Missing dashboard source, panel, or theme.');
      const existing = page.children.find(node => node.getPluginData('brushed-panel-source') === spec.sourceId);
      if (existing) return { id: existing.id, existing: true };

      const path = [];
      for (let node = surface; node !== source; node = node.parent) {
        if (!node.parent || node.type === 'PAGE') throw new Error('Panel is outside the source dashboard.');
        path.unshift(node.parent.children.indexOf(node));
      }
      const mode = surface.resolvedVariableModes[theme.id];
      const sectionBounds = section.absoluteBoundingBox;
      const placementX = sectionBounds.x + sectionBounds.width + gap + spec.offsetX;
      const placementY = spec.y;

      let copy = source.clone();
      try {
        page.appendChild(copy);
        if (copy.type === 'INSTANCE') copy = copy.detachInstance();
        copy.name = spec.name;
        copy.setExplicitVariableModeForCollection(theme, mode);
        copy.x = placementX;
        copy.y = placementY;

        let panel = copy;
        for (const index of path) {
          panel = panel.children[index];
          if (panel.type === 'INSTANCE') panel = panel.detachInstance();
        }
        if (panel.type !== 'FRAME' || typeof panel.cornerRadius !== 'number') {
          throw new Error('Expected a rounded panel frame.');
        }
        panel.name = spec.panelName;
        const { width, height } = panel;
        const tint = (r, g, b, a) => ({ r: r / 255, g: g / 255, b: b / 255, a });
        const cool = a => tint(179, 195, 215, a);
        const dark = a => tint(0, 5, 12, a);
        const gradient = (transform, stops) => ({
          type: 'GRADIENT_LINEAR',
          gradientTransform: transform,
          gradientStops: stops.map(([position, color]) => ({ position, color })),
        });
        const across = [[1, 0.19, -0.09], [-0.19, 1, 0.1]];
        const downward = [[0, 1, 0], [-1, 0, 1]];

        const finish = figma.createFrame();
        finish.name = 'Brushed metal finish';
        panel.insertChild(spec.overlayIndex, finish);
        if (panel.layoutMode !== 'NONE') finish.layoutPositioning = 'ABSOLUTE';
        finish.resize(width, height);
        finish.x = 0;
        finish.y = 0;
        finish.constraints = { horizontal: 'STRETCH', vertical: 'STRETCH' };
        finish.cornerRadius = panel.cornerRadius;
        finish.clipsContent = true;
        finish.fills = [
          gradient(across, [[0, cool(0.065)], [0.16, dark(0.13)], [0.31, cool(0.045)],
            [0.50, cool(0.17)], [0.61, cool(0.095)], [0.77, dark(0.19)], [1, cool(0.04)]]),
          gradient(downward, [[0, cool(0.09)], [0.11, cool(0.02)], [0.56, dark(0.02)], [1, dark(0.19)]]),
        ];
        finish.strokes = [gradient(downward, [[0, cool(0.46)], [0.16, cool(0.24)],
          [0.64, cool(0.13)], [1, cool(0.20)]])];
        finish.strokeWeight = 1;
        finish.strokeAlign = 'INSIDE';

        // Draw irregular, fine horizontal streaks in a handful of editable paths.
        const streaks = ['', '', '', ''];
        for (let y = 2; y < height - 1; y += 2 + (y % 7) / 5) {
          const variation = (Math.sin(y * 73.137) + 1) / 2;
          const lineY = y.toFixed(2);
          streaks[Math.min(3, Math.floor(variation * 4))] += 'M0 ' + lineY + 'H' + width + ' ';
        }
        const brushes = streaks.map((pathData, i) =>
          '<path fill="none" stroke="' + (i === 0 ? '#050910' : '#c7d2df') +
          '" stroke-width="0.65" opacity="' + [0.20, 0.023, 0.046, 0.071][i] +
          '" d="' + pathData + '"/>'
        ).join('');
        const grain = figma.createNodeFromSvg(
          '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height + '">' +
          brushes + '</svg>'
        );
        grain.name = 'Horizontal brushing';
        finish.appendChild(grain);
        grain.x = 0;
        grain.y = 0;
        grain.constraints = { horizontal: 'STRETCH', vertical: 'STRETCH' };

        copy.setPluginData('brushed-panel-source', spec.sourceId);
        figma.commitUndo();
        return {
          id: copy.id,
          type: copy.type,
          panelId: panel.id,
          finishId: finish.id,
          bounds: copy.absoluteBoundingBox,
          panelBounds: panel.absoluteBoundingBox,
          mode,
        };
      } catch (error) {
        copy.remove();
        throw error;
      }
    };

    for (const spec of plan.screens) {
      const result = await runIconBatch(duplicate, spec, plan.pageId, plan.sectionId, plan.themeCollectionId, plan.gap);
      console.log(JSON.stringify(result));
      await new Promise(resolve => setTimeout(resolve, 1300));
    }
  },

  /**
   * Copy a bound gradient and sharp inset edges from a reference surface onto reviewed swatches.
   * Usage: apply_swatch_finish <gradientSourceId> <edgeSourceId> <edgePixelsOrPercent> <nodeIds>
   */
  async apply_swatch_finish(gradientSourceId, edgeSourceId, edgeSize, nodeIds) {
    const ids = csv(nodeIds);
    const proportional = String(edgeSize).endsWith('%');
    const depth = Number(proportional ? edgeSize.slice(0, -1) : edgeSize);
    if (!ids.length || !Number.isFinite(depth) || depth <= 0) {
      throw new Error('Supply a positive edge depth and a comma-separated list of swatch IDs.');
    }

    const apply = async (gradientId, edgeId, edgeDepth, relativeToHeight, batch) => {
      await figma.loadAllPagesAsync();
      figma.skipInvisibleInstanceChildren = false;
      const gradientSource = await figma.getNodeByIdAsync(gradientId);
      const edgeSource = await figma.getNodeByIdAsync(edgeId);
      const gradient = gradientSource?.fills.find(paint => paint.type === 'GRADIENT_LINEAR');
      const edges = edgeSource?.effects.filter(effect =>
        effect.type === 'INNER_SHADOW' && effect.radius === 0 && effect.offset.y !== 0
      );
      if (!gradient || edges?.length !== 2) throw new Error('Expected a gradient and two sharp inset edges.');

      const swatches = await Promise.all(batch.map(id => figma.getNodeByIdAsync(id)));
      const sameEdge = (effect, reference) =>
        effect.type === reference.type && effect.radius === reference.radius &&
        effect.offset.x === reference.offset.x && effect.spread === reference.spread &&
        Math.sign(effect.offset.y) === Math.sign(reference.offset.y) &&
        effect.blendMode === reference.blendMode &&
        effect.boundVariables?.color?.id === reference.boundVariables?.color?.id;
      const sameGradient = paint => paint.type === gradient.type &&
        JSON.stringify(paint.gradientTransform) === JSON.stringify(gradient.gradientTransform) &&
        paint.gradientStops.map(stop => stop.boundVariables?.color?.id).join() ===
          gradient.gradientStops.map(stop => stop.boundVariables?.color?.id).join();
      for (const [index, node] of swatches.entries()) {
        if (!node || node.type !== 'RECTANGLE' || node.isMask ||
            Math.abs(node.width - node.height) > 0.15 || node.fillStyleId || node.effectStyleId ||
            !Array.isArray(node.fills) || node.fills[0]?.type !== 'SOLID' ||
            !node.fills.slice(1).every(sameGradient)) {
          throw new Error('Swatch has unexpected geometry or paints: ' + batch[index]);
        }
      }

      let changed = 0;
      for (const node of swatches) {
        const pixels = relativeToHeight ? node.height * edgeDepth / 100 : edgeDepth;
        const edgeEffects = edges.map(effect => ({
          ...effect,
          offset: { ...effect.offset, y: Math.sign(effect.offset.y) * pixels },
        }));
        const gradientMatches = node.fills.some(sameGradient);
        const edgesMatch = edgeEffects.every(edge => node.effects.some(effect =>
          sameEdge(effect, edge) && Math.abs(effect.offset.y - edge.offset.y) < 0.001
        ));
        if (gradientMatches && edgesMatch) continue;
        if (!gradientMatches) node.fills = [...node.fills, gradient];
        if (!edgesMatch) {
          const unrelatedEffects = node.effects.filter(effect =>
            !edgeEffects.some(edge => sameEdge(effect, edge))
          );
          node.effects = [...unrelatedEffects, ...edgeEffects];
        }
        if (!node.fills.some(sameGradient)) throw new Error('Gradient did not persist on ' + node.id);
        changed++;
      }
      if (changed) figma.commitUndo();
      return { reviewed: batch.length, changed };
    };

    const results = [];
    for (let index = 0; index < ids.length; index += 20) {
      const batch = ids.slice(index, index + 20);
      const result = await runIconBatch(apply, gradientSourceId, edgeSourceId, depth, proportional, batch);
      results.push(result);
      console.log(JSON.stringify(result));
      if (index + 20 < ids.length) await new Promise(resolve => setTimeout(resolve, 1300));
    }
    return results;
  },

  verify_reference_routes: verifyReferenceRoutes,
  read_reference_routes: readReferenceRoutes,
  import_reference_routes: importReferenceRoutes,
  build_copy_route: buildCopyRouteFromPlan,
  scale_variant_artwork: scaleVariantArtwork,
  add_outline_weight_variants: addOutlineWeightVariants,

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
   * Preserves acronyms, brand names (PaidHR, PaidLife), and words starting with two capitals.
   * Usage: node bulk-operations.js --file "ta design v2.0.2" lint_sentence_case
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
const ready = command === 'read_reference_routes' ? Promise.resolve() : send('ping', {}, 5000);
ready.then(() => {
  operations[command](...args.slice(1)).catch(e => {
    console.error('Error:', e.message);
    process.exit(1);
  });
}).catch(() => {
  console.error('Figlink not reachable — is the server running and plugin open?');
  process.exit(1);
});
