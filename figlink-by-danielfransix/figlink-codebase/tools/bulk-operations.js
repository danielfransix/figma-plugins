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

async function makeOutlineCatalogBatch(sectionId, entries, mode) {
  const section = await figma.getNodeByIdAsync(sectionId);
  if (section?.type !== 'SECTION' || section.parent?.id !== figma.currentPage.id) {
    throw new Error('Open the page containing the target Outline section.');
  }
  const shelves = section.children;
  const byLetter = new Map(shelves.filter(node => /^[A-Z]$/.test(node.name)).map(node => [node.name, node]));
  const template = shelves.flatMap(node => node.children ?? []).find(node =>
    node.type === 'COMPONENT_SET' && node.children.map(child => child.name).join() === 'Weight=Regular,Weight=Bold');
  if (!template) throw new Error('No Regular/Bold component set found to use as a layout reference.');

  const initialLayout = shelves.map((node, i) => ({ node, y: node.y, height: node.height,
    gap: i ? node.y - shelves[i - 1].y - shelves[i - 1].height : node.y }));
  const bottomPadding = section.height - shelves.at(-1).y - shelves.at(-1).height;
  const initialHeight = section.height;
  const created = [];
  const report = [];
  let proof;

  function inspect(set, name, shelf) {
    const variants = set.children;
    const weights = set.componentPropertyDefinitions.Weight;
    if (set.type !== 'COMPONENT_SET' || variants.length !== 2 || weights?.defaultValue !== 'Regular' ||
        weights.variantOptions.join() !== 'Regular,Bold' || set.width !== template.width || set.height !== template.height) {
      throw new Error('Invalid component set: ' + name);
    }
    for (let i = 0; i < variants.length; i++) {
      const variant = variants[i];
      const art = variant.children[0];
      if (variant.width !== 24 || variant.height !== 24 || variant.x !== template.children[i].x ||
          variant.y !== template.children[i].y || variant.children.length !== 1 || art?.type !== 'VECTOR' ||
          art.strokes.length || !art.fills.length || art.x < -0.01 || art.y < -0.01 ||
          art.x + art.width > 24.01 || art.y + art.height > 24.01) {
        throw new Error('Unexpected artwork or canvas for ' + name + ' ' + variant.name);
      }
    }
    return { name, id: set.id, shelf: shelf.name, index: shelf.children.indexOf(set),
      variants: variants.map(node => ({ id: node.id, name: node.name })) };
  }

  function draw(weight, width, pathData) {
    const master = figma.createComponent();
    created.push(master);
    master.resize(24, 24);
    master.name = 'Weight=' + weight;
    master.fills = [];
    master.clipsContent = true;
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
      '<path fill="none" stroke="#000" stroke-width="' + width + '" stroke-linecap="round" stroke-linejoin="round" d="' +
      pathData + '"/></svg>';
    const wrapper = figma.createNodeFromSvg(svg);
    created.push(wrapper);
    wrapper.x = 0;
    wrapper.y = 0;
    const line = wrapper.children[0];
    const transform = line.absoluteTransform;
    figma.currentPage.appendChild(line);
    created.push(line);
    line.relativeTransform = transform;
    const vector = line.outlineStroke();
    if (!vector) throw new Error('Unable to expand the ' + weight + ' outline.');
    created.push(vector);
    const expandedTransform = vector.absoluteTransform;
    master.appendChild(vector);
    vector.relativeTransform = expandedTransform;
    vector.name = 'Vector';
    line.remove();
    wrapper.remove();
    return master;
  }

  try {
    if (mode === 'preview') {
      proof = figma.createFrame();
      created.push(proof);
      proof.resize(640, Math.ceil(entries.length / 8) * 72);
      proof.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
      await figma.loadFontAsync({ family: 'Inter', style: 'Regular' });
    }
    for (const [i, entry] of entries.entries()) {
      const { name, pathData } = entry;
      const shelf = byLetter.get(name[0].toUpperCase());
      if (!shelf) throw new Error('No shelf for ' + name);
      const existing = section.findOne(node => node.type === 'COMPONENT_SET' && node.name === name);
      if (mode === 'verify' || (mode === 'build' && existing)) {
        if (existing?.parent.id !== shelf.id || existing.getPluginData('outlineCatalogPath') !== pathData) {
          throw new Error('Missing icon or conflicting existing name: ' + name);
        }
        const item = inspect(existing, name, shelf);
        if (mode === 'verify') {
          const instance = existing.defaultVariant.createInstance();
          try {
            for (let j = 0; j < 2; j++) {
              instance.setProperties({ Weight: item.variants[j].name.split('=')[1] });
              if ((await instance.getMainComponentAsync()).id !== item.variants[j].id) throw new Error('Invalid Weight switch: ' + name);
            }
          } finally { instance.remove(); }
        }
        report.push(item);
        continue;
      }
      if (existing) throw new Error('Conflicting existing name: ' + name);
      const regular = draw('Regular', 1.5, pathData);
      const bold = draw('Bold', 2, pathData);
      const index = shelf.children.findIndex(child => child.name.toLowerCase() > name);
      const set = mode === 'build'
        ? figma.combineAsVariants([regular, bold], shelf, index < 0 ? shelf.children.length : index)
        : figma.combineAsVariants([regular, bold], proof);
      created.push(set);
      set.name = name;
      set.fills = [];
      set.strokes = [];
      set.cornerRadius = template.cornerRadius;
      set.clipsContent = template.clipsContent;
      set.resizeWithoutConstraints(template.width, template.height);
      for (const [j, node] of [regular, bold].entries()) {
        node.x = template.children[j].x;
        node.y = template.children[j].y;
      }
      set.setPluginData('outlineCatalogPath', pathData);
      report.push(inspect(set, name, shelf));
      if (proof) {
        set.x = i % 8 * 80 + 8;
        set.y = Math.floor(i / 8) * 72 + 8;
        const label = figma.createText();
        proof.appendChild(label);
        label.fontName = { family: 'Inter', style: 'Regular' };
        label.fontSize = 8;
        label.characters = name.replace(/-/g, ' ');
        label.textAutoResize = 'HEIGHT';
        label.resize(76, 16);
        label.textAlignHorizontal = 'CENTER';
        label.x = set.x - 6;
        label.y = set.y + 35;
      }
    }
    if (mode === 'build') {
      let y = 0;
      for (const { node, gap } of initialLayout) {
        y += gap;
        node.y = y;
        y += node.height;
      }
      section.resizeWithoutConstraints(section.width, y + bottomPadding);
      figma.commitUndo();
    }
    const layout = shelves.map(node => ({ id: node.id, name: node.name, y: node.y, height: node.height,
      count: node.children.length }));
    const png = proof ? figma.base64Encode(await proof.exportAsync({ format: 'PNG', constraint: { type: 'SCALE', value: 2 } })) : undefined;
    return { report, layout, sectionHeight: section.height, png };
  } catch (error) {
    for (const node of created.reverse()) if (!node.removed) node.remove();
    if (mode === 'build') {
      for (const { node, y } of initialLayout) node.y = y;
      section.resizeWithoutConstraints(section.width, initialHeight);
    }
    throw error;
  } finally {
    if (proof && !proof.removed) proof.remove();
  }
}

async function authorOutlineCatalogIcons(sectionId, manifestPath, mode = 'preview', outputPath) {
  if (!targetFileKey || !sectionId || !manifestPath || !['preview', 'build', 'verify'].includes(mode)) {
    throw new Error('Usage: --file <fileKey> author_outline_catalog_icons <sectionId> <manifest.json> <preview|build|verify> [output]');
  }
  const entries = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  if (!Array.isArray(entries) || !entries.length || entries.some(entry =>
    !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(entry.name) ||
    !/^[mM][0-9a-zA-Z.,+\s-]+$/.test(entry.pathData)) ||
    new Set(entries.map(entry => entry.name)).size !== entries.length) {
    throw new Error('Manifest must have unique kebab-case names and SVG path data.');
  }
  const report = [];
  let layout;
  let sectionHeight;
  const batchSize = mode === 'preview' ? entries.length : 12;
  for (let start = 0; start < entries.length; start += batchSize) {
    if (start) await new Promise(resolve => setTimeout(resolve, 1500));
    const batch = await runIconBatch(makeOutlineCatalogBatch, sectionId, entries.slice(start, start + batchSize), mode);
    report.push(...batch.report);
    ({ layout, sectionHeight } = batch);
    if (batch.png && outputPath) fs.writeFileSync(outputPath, Buffer.from(batch.png, 'base64'));
  }
  const result = JSON.stringify({ mode, count: report.length, report, layout, sectionHeight }, null, 2);
  if (mode !== 'preview' && outputPath) fs.writeFileSync(outputPath, result);
  console.log(outputPath ? `${mode}: ${report.length} icon sets` : result);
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

async function stageLocalComponentFamilies(pageId, sourceIds, previous) {
  const page = await figma.getNodeByIdAsync(pageId);
  if (page?.type !== 'PAGE') throw new Error('Expected a library page');
  await page.loadAsync();
  const mappings = { ...previous.mappings };
  const clones = [];
  const families = [...sourceIds];
  try {
    for (const id of families) {
      const source = id.startsWith('key:')
        ? await figma.importComponentByKeyAsync(id.slice(4))
        : await figma.getNodeByIdAsync(id);
      if (mappings[source?.id]) continue;
      if (source?.type !== 'COMPONENT' || !source.remote) continue;
      const family = source.parent?.type === 'COMPONENT_SET' ? source.parent : source;
      const copy = family.clone();
      clones.push(copy);
      page.appendChild(copy);
      const originalVariants = family.type === 'COMPONENT_SET' ? family.children : [family];
      const localVariants = copy.type === 'COMPONENT_SET' ? copy.children : [copy];
      for (const [index, original] of originalVariants.entries()) {
        const local = localVariants[index];
        if (local?.type !== 'COMPONENT' || local.remote || original.name !== local.name) {
          throw new Error('Component clone changed the variant structure of ' + family.name);
        }
        local.setPluginData('originalComponentKey', original.key);
        mappings[original.id] = local.id;
      }
      const children = [...copy.children];
      while (children.length) {
        const child = children.pop();
        if (child.type === 'INSTANCE') {
          const master = await child.getMainComponentAsync();
          if (master?.remote && !mappings[master.id]) families.push(master.id);
        } else if ('children' in child) {
          children.push(...child.children);
        }
      }
    }
    const remapAction = action => {
      if (action?.type === 'NODE' && mappings[action.destinationId]) {
        return { ...action, destinationId: mappings[action.destinationId] };
      }
      if (action?.type === 'CONDITIONAL') {
        return { ...action, conditionalBlocks: action.conditionalBlocks.map(block => ({
          ...block, actions: block.actions.map(remapAction)
        })) };
      }
      return action;
    };
    for (const clone of clones) {
      const stack = [clone];
      while (stack.length) {
        const node = stack.pop();
        const reactions = node.reactions;
        if (node.type === 'INSTANCE') {
          const main = await node.getMainComponentAsync();
          const target = mappings[main?.id];
          if (target) node.swapComponent(await figma.getNodeByIdAsync(target));
        } else if ('children' in node) {
          stack.push(...node.children);
        }
        if (reactions?.length) {
          await node.setReactionsAsync(reactions.map(({ action, actions, trigger }) => ({
            trigger, actions: (actions || [action]).map(remapAction)
          })));
        }
      }
    }
    if (!clones.length) return previous;
    let section = previous.sectionId ? await figma.getNodeByIdAsync(previous.sectionId) : null;
    if (section?.type !== 'SECTION') {
      section = figma.createSection();
      page.appendChild(section);
      section.name = 'Local library components';
      section.x = Math.max(0, ...page.children.filter(node => node !== section && !clones.includes(node)).map(node => node.x + node.width)) + 400;
      section.y = 0;
    }
    let y = Math.max(0, ...section.children.map(node => node.y + node.height)) + 48;
    for (const clone of clones) {
      section.appendChild(clone);
      clone.x = 48;
      clone.y = y;
      y += clone.height + 48;
    }
    section.resizeWithoutConstraints(Math.max(...section.children.map(node => node.width)) + 96, y);
    const addedFamilies = clones.map(node => ({ id: node.id, name: node.name }));
    const result = { sectionId: section.id, mappings, families: [...(previous.families || []), ...addedFamilies] };
    section.setPluginData('localComponentMigration', JSON.stringify(result));
    return result;
  } catch (error) {
    for (const clone of clones) if (!clone.removed) clone.remove();
    throw error;
  }
}

async function relinkLocalComponentInstances(rootIds, mappings, names, preview, verification, includeNested) {
  const serialize = value => JSON.stringify(value, (_, item) =>
    typeof item === 'number' ? Math.round(item * 10000) / 10000 : item
  );
  const readReactions = node => node.reactions?.map(({ action, actions, trigger }) => ({
    trigger, actions: actions || [action]
  }));
  const remapAction = action => {
    if (action?.type === 'NODE' && mappings[action.destinationId]) {
      return { ...action, destinationId: mappings[action.destinationId] };
    }
    if (action?.type === 'CONDITIONAL') {
      return { ...action, conditionalBlocks: action.conditionalBlocks.map(block => ({
        ...block, actions: block.actions.map(remapAction)
      })) };
    }
    return action;
  };
  const capture = async root => {
    const result = [];
    const visit = (node, path) => {
      const item = {
        path, type: node.type, name: node.name, width: node.width, height: node.height, visible: node.visible,
        x: path.length ? node.x : 0, y: path.length ? node.y : 0,
        characters: node.type === 'TEXT' ? node.characters : undefined,
        reactions: readReactions(node)
      };
      if (node.type === 'INSTANCE') {
        item.properties = Object.fromEntries(Object.entries(node.componentProperties).map(([key, prop]) => [key, prop.value]));
      }
      if (verification === 'appearance') {
        item.appearance = [
          'opacity', 'rotation', 'relativeTransform', 'fills', 'fillStyleId', 'strokes',
          'strokeStyleId', 'strokeWeight', 'effects', 'effectStyleId', 'boundVariables',
          'vectorPaths', 'vectorNetwork', 'blendMode', 'isMask'
        ].map(field => typeof node[field] === 'symbol' ? null : node[field]);
      }
      result.push(item);
      if ((node.visible || includeNested) && 'children' in node) {
        node.children.forEach((child, index) => visit(child, [...path, index]));
      }
    };
    visit(root, []);
    const instances = result.filter(item => item.type === 'INSTANCE');
    for (let index = 0; index < instances.length; index += 48) {
      await Promise.all(instances.slice(index, index + 48).map(async item => {
        const node = lookup(root, item.path);
        item.masterId = (await node.getMainComponentAsync())?.id;
      }));
    }
    return result;
  };
  const lookup = (root, path) => path.reduce((node, index) => node?.children?.[index], root);
  const restore = async (root, snapshot, remap) => {
    for (const baseline of snapshot) {
      const node = lookup(root, baseline.path);
      if (!node || node.type !== baseline.type) throw new Error('Layer structure changed at ' + baseline.path.join('.'));
      if (baseline.properties && node.type === 'INSTANCE') {
        const expectedId = remap && mappings[baseline.masterId] || baseline.masterId;
        const currentMaster = await node.getMainComponentAsync();
        if (expectedId && currentMaster?.id !== expectedId) {
          node.swapComponent(await figma.getNodeByIdAsync(expectedId));
        }
        const current = node.componentProperties;
        const differences = Object.entries(baseline.properties).filter(([key, value]) => {
          return current[key] && current[key].value !== (remap && mappings[value] || value);
        });
        if (differences.length) {
          node.setProperties(Object.fromEntries(differences.map(([key, value]) => [key, remap && mappings[value] || value])));
        }
      }
      const expected = baseline.reactions?.map(({ actions, trigger }) => ({
        trigger, actions: remap ? actions.map(remapAction) : actions
      }));
      if (expected && serialize(expected) !== serialize(readReactions(node))) {
        await node.setReactionsAsync(expected);
      }
    }
  };
  const validate = (before, after) => {
    if (before.length !== after.length) throw new Error('Visible layer count changed');
    for (const [index, first] of before.entries()) {
      const next = after[index];
      if (first.type !== next.type || first.visible !== next.visible || first.characters !== next.characters) {
        const changed = ['type', 'visible', 'characters'].filter(field => first[field] !== next[field]);
        throw new Error('Layer ' + changed.join(', ') + ' changed at ' + first.path.join('.') + ' (' + first.name + ')');
      }
      if (['width', 'height', 'x', 'y'].some(field => Math.abs(first[field] - next[field]) > 0.1)) {
        throw new Error('Layer geometry changed at ' + first.path.join('.'));
      }
      const expectedReactions = first.reactions?.map(({ actions, trigger }) => ({ trigger, actions: actions.map(remapAction) }));
      if (serialize(expectedReactions) !== serialize(next.reactions)) {
        throw new Error('Layer reactions changed at ' + first.path.join('.'));
      }
      if (first.masterId && (mappings[first.masterId] || first.masterId) !== next.masterId) {
        throw new Error('Component source changed unexpectedly at ' + first.path.join('.'));
      }
      if (first.appearance && serialize(first.appearance) !== serialize(next.appearance)) {
        throw new Error('Layer appearance changed at ' + first.path.join('.'));
      }
    }
  };
  const report = { changed: [], failed: [] };
  for (const rootId of rootIds) {
    const scope = await figma.getNodeByIdAsync(rootId);
    if (scope?.type === 'PAGE') await scope.loadAsync();
    const candidates = [];
    const stack = scope ? [scope] : [];
    while (stack.length) {
      const node = stack.pop();
      if (node.type === 'INSTANCE') candidates.push(node);
      else if ('children' in node) stack.push(...node.children);
    }
    for (const original of candidates) {
      if (original.removed || (names.length && !names.includes(original.name))) continue;
      let parent = original.parent;
      while (parent && parent.type !== 'INSTANCE') parent = parent.parent;
      if (parent) continue;
      const source = await original.getMainComponentAsync();
      if (!mappings[source?.id] && !includeNested) continue;
      const snapshot = await capture(original);
      if (!snapshot.some(item => mappings[item.masterId])) continue;
      const target = mappings[source?.id] ? await figma.getNodeByIdAsync(mappings[source.id]) : null;
      const test = original.clone();
      try {
        if (target) test.swapComponent(target);
        await restore(test, snapshot, true);
        validate(snapshot, await capture(test));
        if (verification === 'png') {
          const format = { format: 'PNG', useAbsoluteBounds: true };
          const before = await original.exportAsync(format);
          const after = await test.exportAsync(format);
          if (before.length !== after.length || before.some((byte, index) => byte !== after[index])) {
            throw new Error('Rendered PNG changed');
          }
        }
        if (!preview) {
          try {
            if (target) original.swapComponent(target);
            await restore(original, snapshot, true);
            validate(snapshot, await capture(original));
          } catch (error) {
            if (target) original.swapComponent(source);
            await restore(original, snapshot, false);
            throw error;
          }
        }
        report.changed.push({ id: original.id, source: source?.id, target: target?.id || source?.id });
      } catch (error) {
        report.failed.push({ id: original.id, reason: error.message || JSON.stringify(error) || String(error) });
      } finally {
        test.remove();
      }
    }
  }
  return report;
}

async function relinkLocalSwapChoices(pageId, mappings, applyChanges, stagedSectionId) {
  const page = await figma.getNodeByIdAsync(pageId);
  await page.loadAsync();
  const keyMappings = new Map();
  for (const [sourceId, targetId] of Object.entries(mappings)) {
    const [source, target] = await Promise.all([figma.getNodeByIdAsync(sourceId), figma.getNodeByIdAsync(targetId)]);
    if (source?.type !== 'COMPONENT' || target?.type !== 'COMPONENT') continue;
    keyMappings.set(source.key, target.key);
    if (source.parent?.type === 'COMPONENT_SET' && target.parent?.type === 'COMPONENT_SET') {
      keyMappings.set(source.parent.key, target.parent.key);
    }
  }
  const definitions = page.findAllWithCriteria({ types: ['COMPONENT', 'COMPONENT_SET'] }).filter(node => !node.remote);
  const localKeys = new Set(definitions.map(node => node.key));
  for (const node of definitions) {
    if (node.type !== 'COMPONENT') continue;
    const originalKey = node.getPluginData('originalComponentKey');
    if (!originalKey || keyMappings.has(originalKey)) continue;
    const canonical = mappings[node.id] ? await figma.getNodeByIdAsync(mappings[node.id]) : node;
    if (canonical?.type === 'COMPONENT' && !canonical.remote) keyMappings.set(originalKey, canonical.key);
  }
  for (const otherPage of figma.root.children) {
    if (otherPage.id === pageId) continue;
    await otherPage.loadAsync();
    for (const node of otherPage.findAllWithCriteria({ types: ['COMPONENT', 'COMPONENT_SET'] })) {
      if (!node.remote) localKeys.add(node.key);
    }
  }
  const owners = definitions.filter(node => {
    return !node.remote && (node.type === 'COMPONENT_SET' || node.parent?.type !== 'COMPONENT_SET');
  });
  const report = { updated: [], unresolved: [], failed: [], pruned: 0 };
  for (const owner of owners) {
    for (const [name, definition] of Object.entries(owner.componentPropertyDefinitions)) {
      if (definition.type !== 'INSTANCE_SWAP') continue;
      const patch = {};
      if (mappings[definition.defaultValue]) patch.defaultValue = mappings[definition.defaultValue];
      else if (definition.defaultValue) {
        const oldDefault = await figma.getNodeByIdAsync(definition.defaultValue);
        if (oldDefault?.remote) report.unresolved.push({ owner: owner.id, name, value: oldDefault.id });
      }
      let preferredValues = definition.preferredValues?.map(item => {
        return keyMappings.has(item.key) ? { ...item, key: keyMappings.get(item.key) } : item;
      });
      if (preferredValues) {
        const seen = new Set();
        preferredValues = preferredValues.filter(item => {
          if (seen.has(item.key)) return false;
          seen.add(item.key);
          return true;
        });
      }
      if (owner.parent?.id === stagedSectionId && preferredValues) {
        const retained = preferredValues.filter(item => localKeys.has(item.key));
        report.pruned += preferredValues.length - retained.length;
        preferredValues = retained;
      }
      for (const item of preferredValues || []) {
        if (!localKeys.has(item.key)) report.unresolved.push({ owner: owner.id, name, preferred: item.key, type: item.type });
      }
      if (preferredValues && (preferredValues.length !== definition.preferredValues.length ||
          preferredValues.some((item, index) => item.key !== definition.preferredValues[index].key))) {
        patch.preferredValues = preferredValues;
      }
      if (!Object.keys(patch).length) continue;
      try {
        if (applyChanges) owner.editComponentProperty(name, patch);
        report.updated.push({ owner: owner.id, name, default: !!patch.defaultValue, preferred: patch.preferredValues?.length });
      } catch (error) {
        report.failed.push({ owner: owner.id, name, reason: error.message || String(error) });
      }
    }
  }
  return report;
}

async function auditComponentOwnership(rootIds) {
  figma.skipInvisibleInstanceChildren = false;
  const report = [];
  for (const id of rootIds) {
    const root = await figma.getNodeByIdAsync(id);
    if (!root) continue;
    if (root.type === 'PAGE') await root.loadAsync();
    const nodes = root.type === 'INSTANCE' ? [root] : root.findAllWithCriteria({ types: ['INSTANCE'] });
    const remote = {};
    const owners = new Set();
    const unreadable = [];
    for (let offset = 0; offset < nodes.length; offset += 96) {
      await Promise.all(nodes.slice(offset, offset + 96).map(async node => {
        try {
          const master = await node.getMainComponentAsync();
          if (!master) { unreadable.push(node.id); return; }
          if (!master.remote) return;
          const item = remote[master.id] ??= { count: 0, authored: 0, examples: [] };
          item.count += 1;
          if (!node.id.startsWith('I')) item.authored += 1;
          owners.add(node.id.startsWith('I') ? node.id.slice(1).split(';')[0] : node.id);
          if (item.examples.length < 3) item.examples.push(node.id);
        } catch {
          unreadable.push(node.id);
        }
      }));
    }
    const authored = nodes.filter(node => !node.id.startsWith('I')).length;
    report.push({ id, name: root.name, total: nodes.length, authored, remote, owners: [...owners], unreadable });
  }
  return report;
}

async function checkDuplicateComponentReferences(ids, applyChanges) {
  await figma.loadAllPagesAsync();
  const sources = new Map();
  const keyToId = new Map();
  for (const id of ids) {
    const source = await figma.getNodeByIdAsync(id);
    if (source?.type !== 'COMPONENT' || source.remote || source.parent?.type === 'COMPONENT_SET') continue;
    sources.set(id, { source, locations: new Set() });
    keyToId.set(source.key, id);
  }
  const inspectAction = (node, action) => {
    if (action?.type === 'NODE') sources.get(action.destinationId)?.locations.add(node.id);
    if (action?.type === 'CONDITIONAL') {
      for (const block of action.conditionalBlocks) for (const child of block.actions) inspectAction(node, child);
    }
  };
  for (const page of figma.root.children) {
    const cache = page.findAll(node => {
      for (const reaction of node.reactions || []) {
        for (const action of reaction.actions || [reaction.action]) inspectAction(node, action);
      }
      return !node.remote && (node.type === 'COMPONENT_SET' ||
        (node.type === 'COMPONENT' && node.parent?.type !== 'COMPONENT_SET'));
    });
    for (const owner of cache) {
      for (const definition of Object.values(owner.componentPropertyDefinitions)) {
        if (definition.type !== 'INSTANCE_SWAP') continue;
        sources.get(definition.defaultValue)?.locations.add(owner.id);
        for (const choice of definition.preferredValues || []) {
          sources.get(keyToId.get(choice.key))?.locations.add(owner.id);
        }
      }
    }
  }
  const report = [];
  for (const id of ids) {
    const entry = sources.get(id);
    if (!entry) {
      report.push({ id, error: 'Expected a local standalone component' });
      continue;
    }
    const { source, locations } = entry;
    const instances = await source.getInstancesAsync();
    const removable = !instances.length && !locations.size;
    const name = source.name;
    if (removable && applyChanges) source.remove();
    report.push({ id, name, instances: instances.map(instance => instance.id), otherReferences: [...locations], removable });
  }
  return report;
}

async function findDuplicateGlyphMasters(pageId, stagedIds) {
  const page = await figma.getNodeByIdAsync(pageId);
  await page.loadAsync();
  const staged = new Set(stagedIds);
  const fields = [
    'type', 'width', 'height', 'visible', 'opacity', 'rotation', 'fills', 'strokes', 'strokeWeight',
    'strokeAlign', 'cornerRadius', 'vectorPaths', 'vectorNetwork', 'effects', 'constraints', 'layoutMode',
    'layoutSizingHorizontal', 'layoutSizingVertical', 'layoutAlign', 'layoutGrow', 'clipsContent',
    'fillStyleId', 'boundVariables', 'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom',
    'itemSpacing', 'componentPropertyReferences', 'isMask', 'blendMode'
  ];
  const fingerprint = node => {
    const values = fields.map(field => typeof node[field] === 'symbol' ? null : node[field]);
    return [values, node.children?.map(child => [child.name, child.x, child.y, fingerprint(child)])];
  };
  const shapeTypes = new Set(['FRAME', 'GROUP', 'BOOLEAN_OPERATION', 'VECTOR', 'RECTANGLE', 'ELLIPSE', 'LINE', 'POLYGON', 'STAR']);
  const candidates = new Map();
  for (const node of page.findAllWithCriteria({ types: ['COMPONENT'] })) {
    if (node.remote || node.width > 48 || node.height > 48 || node.reactions?.length) continue;
    if (node.parent?.type !== 'COMPONENT_SET' && Object.keys(node.componentPropertyDefinitions).length) continue;
    const children = node.findAll();
    if (!children.length || children.some(child => !shapeTypes.has(child.type) || child.reactions?.length)) continue;
    const variant = node.parent?.type === 'COMPONENT_SET';
    const name = variant ? node.parent.name : node.name;
    const normalized = name.toLowerCase().replace(/[^a-z0-9]/g, '');
    const signature = JSON.stringify(fingerprint(node), (_, item) =>
      typeof item === 'number' ? Math.round(item * 100000) / 100000 : item
    );
    const key = normalized + ':' + signature;
    const group = candidates.get(key) || [];
    group.push({ id: node.id, name, variant, staged: staged.has(node.id) });
    candidates.set(key, group);
  }
  const results = [];
  for (const group of candidates.values()) {
    if (group.length < 2) continue;
    group.sort((a, b) => Number(a.staged) - Number(b.staged) || Number(b.variant) - Number(a.variant));
    const [canonical, ...others] = group;
    for (const other of others) {
      if (other.staged && !other.variant) results.push({ source: other, canonical });
    }
  }
  return results;
}

const operations = {
  async configure_paired_run_dropdowns(rowId, setId, configJson) {
    const configure = async (rowId, setId, config) => {
      const get = id => figma.getNodeByIdAsync(id);
      const [row, set, schedule, scheduleDivider, ...runs] = await Promise.all([
        get(rowId), get(setId), get(config.scheduleId), get(config.scheduleDividerId),
        ...config.runIds.map(get),
      ]);
      if (row?.type !== 'FRAME' || set?.type !== 'COMPONENT_SET' ||
          schedule?.parent?.id !== rowId || scheduleDivider?.parent?.id !== rowId) {
        throw new Error('Expected the authored comparison row and its schedule');
      }
      const existing = row.children.filter(node => node.name.endsWith(' run dropdown'));
      if (existing.length === 2) return { row: row.id, triggers: existing.map(node => node.id), alreadyConfigured: true };
      if (existing.length || runs.some(run => run?.parent?.id !== rowId || run.children.length !== 2)) {
        throw new Error('Unexpected comparison row contents');
      }
      const variants = ['Selected', 'Open'].map(state => set.children.find(node => {
        const properties = node.variantProperties;
        return properties.State === state && properties.Appearance === 'Borderless' && properties.Width === 'Hug contents';
      }));
      const inputs = variants.map(variant => variant?.findOne(node => node.name === 'Input'));
      if (inputs.some(input => input?.layoutMode !== 'HORIZONTAL' || input.children.length !== 2)) {
        throw new Error('Expected an existing date label and chevron in both trigger states');
      }
      const oldChildren = row.children.filter(child => child !== schedule && child !== scheduleDivider);
      const samples = await Promise.all(runs.map(async run => {
        const [date, badge] = run.children;
        return { name: run.name, date: date.characters, badge: await badge.getMainComponentAsync(),
          badgeProperties: Object.fromEntries(Object.entries(badge.componentProperties)
            .filter(([, property]) => ['TEXT', 'VARIANT'].includes(property.type))
            .map(([key, property]) => [key, property.value])) };
      }));
      const cueSource = schedule.children[0];
      await figma.loadFontAsync(cueSource.fontName);
      const masterWidths = variants.map(variant => variant.width);
      const previousBadgeKey = Object.keys(set.componentPropertyDefinitions).find(key => key.startsWith('Show badge#'));
      const showBadge = previousBadgeKey || set.addComponentProperty('Show badge', 'BOOLEAN', false);
      const value = Object.keys(set.componentPropertyDefinitions).find(key => key.startsWith('Value or placeholder#'));
      const added = [];
      try {
        for (const input of inputs) {
          const badge = samples[0].badge.createInstance();
          added.push(badge);
          badge.name = 'Badge';
          input.insertChild(1, badge);
          badge.isExposedInstance = true;
          badge.componentPropertyReferences = { ...badge.componentPropertyReferences, visible: showBadge };
          badge.visible = false;
        }
        if (variants.some((variant, index) => variant.width !== masterWidths[index])) {
          throw new Error('Default trigger width changed with the badge disabled');
        }
        const triggers = samples.map(sample => {
          const trigger = variants[0].createInstance();
          added.push(trigger);
          trigger.name = sample.name + ' dropdown';
          row.insertChild(row.children.indexOf(scheduleDivider), trigger);
          trigger.layoutSizingHorizontal = 'HUG';
          trigger.setProperties({ [value]: sample.date, [showBadge]: true });
          const badge = trigger.findOne(node => node.type === 'INSTANCE' && node.name === 'Badge');
          badge.setProperties(sample.badgeProperties);
          if (!badge.visible || trigger.height !== 44) throw new Error('Expected a visible badge and 44 px trigger');
          return { id: trigger.id, date: sample.date, badge: badge.id, width: trigger.width };
        });
        const cue = cueSource.clone();
        added.push(cue);
        row.insertChild(row.children.findIndex(child => child.id === triggers[1].id), cue);
        cue.name = 'Comparison cue';
        cue.characters = 'compared to';
        cue.textAutoResize = 'WIDTH_AND_HEIGHT';
        for (const child of oldChildren) child.remove();
        figma.commitUndo();
        return { row: row.id, triggers, showBadge, open: variants[1].id, schedule: schedule.id };
      } catch (error) {
        for (const node of added.reverse()) if (!node.removed) node.remove();
        if (!previousBadgeKey) set.deleteComponentProperty(showBadge);
        throw error;
      }
    };
    const params = [rowId, setId, JSON.parse(configJson)];
    const result = await runFigmaCode('(' + configure.toString() + ')(...' + JSON.stringify(params) + ')', 40000);
    console.log(JSON.stringify(result));
  },

  async show_paired_run_menus(rowId, destinationId, panelId, optionsJson) {
    const build = async (rowId, destinationId, panelId, options) => {
      const [row, destination, panelMaster] = await Promise.all(
        [rowId, destinationId, panelId].map(id => figma.getNodeByIdAsync(id))
      );
      if (row?.type !== 'FRAME' || destination?.layoutMode !== 'VERTICAL' || panelMaster?.type !== 'COMPONENT') {
        throw new Error('Expected a comparison row, template shelf and shared panel master');
      }
      const name = 'Payroll comparison · Run dropdown open states';
      const existing = destination.children.find(node => node.name === name);
      if (existing) return { id: existing.id, alreadyCreated: true };
      const authoredTriggers = row.children.filter(node => node.name.endsWith(' run dropdown'));
      if (authoredTriggers.length !== 2) throw new Error('Expected two dated run dropdowns');
      const sheet = figma.createFrame();
      try {
        sheet.name = name;
        sheet.layoutMode = 'VERTICAL';
        sheet.primaryAxisSizingMode = 'AUTO';
        sheet.itemSpacing = 16;
        sheet.paddingTop = sheet.paddingBottom = sheet.paddingLeft = sheet.paddingRight = 24;
        sheet.cornerRadius = 16;
        const surface = panelMaster.findOne(node => node.name === 'Panel surface');
        sheet.fills = surface.fills;
        destination.appendChild(sheet);
        sheet.layoutSizingHorizontal = 'HUG';
        const parentTitle = row.parent.findOne(node => node.type === 'TEXT' && node.characters === 'Payroll Variance');
        await figma.loadFontAsync(parentTitle.fontName);
        const heading = parentTitle.clone();
        sheet.appendChild(heading);
        heading.characters = 'Payroll run dropdowns';
        heading.textAutoResize = 'WIDTH_AND_HEIGHT';
        const previews = [];
        for (let active = 0; active < authoredTriggers.length; active++) {
          const preview = row.clone();
          sheet.appendChild(preview);
          preview.name = authoredTriggers[active].name + ' · open';
          preview.layoutSizingHorizontal = 'HUG';
          const trigger = preview.children.filter(node => node.name.endsWith(' run dropdown'))[active];
          const closedBadge = trigger.exposedInstances.find(node => node.name === 'Badge');
          const badgeProperties = Object.fromEntries(Object.entries(closedBadge.componentProperties)
            .filter(([, property]) => ['TEXT', 'VARIANT'].includes(property.type))
            .map(([key, property]) => [key, property.value]));
          trigger.setProperties({ State: 'Open' });
          trigger.exposedInstances.find(node => node.name === 'Badge').setProperties(badgeProperties);
          const menuRow = figma.createFrame();
          menuRow.name = 'Run choices';
          menuRow.layoutMode = 'HORIZONTAL';
          menuRow.fills = [];
          menuRow.paddingLeft = trigger.x;
          sheet.appendChild(menuRow);
          menuRow.layoutSizingHorizontal = menuRow.layoutSizingVertical = 'HUG';
          const menu = panelMaster.createInstance();
          menuRow.appendChild(menu);
          menu.resize(340, menu.height);
          menu.name = 'Payroll run options';
          const header = menu.findOne(node => node.name === 'Group label' && node.type === 'TEXT');
          await figma.loadFontAsync(header.fontName);
          header.characters = 'Select payroll run';
          const selected = Object.entries(trigger.componentProperties)
            .find(([key]) => key.startsWith('Value or placeholder#'))[1].value;
          const entries = menu.findAll(node => node.type === 'INSTANCE' && /^Option [0-9]+$/.test(node.name));
          if (entries.length !== options.length) throw new Error('Unexpected number of dropdown options');
          for (const [index, entry] of entries.entries()) {
            const [date, status] = options[index];
            entry.setProperties({
              'Label#136:268': date,
              'Supporting text#213:6375': status,
              'Show supporting text#213:6383': true,
              'Show selection check#151:430': date === selected,
              State: date === selected ? 'Checked' : 'Default',
            });
          }
          previews.push({ row: preview.id, trigger: trigger.id, menu: menu.id, selected, entries: entries.map(e => e.id) });
        }
        figma.commitUndo();
        return { id: sheet.id, previews };
      } catch (error) {
        sheet.remove();
        throw error;
      }
    };
    const params = [rowId, destinationId, panelId, JSON.parse(optionsJson)];
    const result = await runFigmaCode('(' + build.toString() + ')(...' + JSON.stringify(params) + ')', 40000);
    console.log(JSON.stringify(result));
  },

  async move_dropdown_status_to_options(configJson) {
    const edit = async ({ rowId, specimenId, menuIds, badgeIds }) => {
      const get = id => figma.getNodeByIdAsync(id);
      const [row, specimen, ...menus] = await Promise.all([rowId, specimenId, ...menuIds].map(get));
      if (row?.type !== 'FRAME' || specimen?.type !== 'FRAME' || menus.some(menu => menu?.type !== 'INSTANCE')) {
        throw new Error('Expected the paired run row and both open menus');
      }
      const optionRows = menu => menu.findAll(node => node.type === 'INSTANCE' && /^Option [0-9]+$/.test(node.name));
      const options = menus.flatMap(optionRows);
      const statuses = options.map(option => {
        const status = option.componentProperties['Supporting text#213:6375'].value;
        return status;
      });
      const masters = [...new Set(await Promise.all(options.map(option => option.getMainComponentAsync())))];
      const set = masters[0]?.parent;
      const badgeMasters = Object.fromEntries(await Promise.all(
        Object.entries(badgeIds).map(async ([status, id]) => [status, await get(id)])
      ));
      const content = masters.map(master => master.children.find(child => child.name === 'Label and inline icon'));
      if (set?.type !== 'COMPONENT_SET' || masters.some(master => master.parent !== set) ||
          content.some(item => item?.layoutMode !== 'HORIZONTAL') ||
          Object.values(badgeMasters).some(master => master?.type !== 'COMPONENT')) {
        throw new Error('Expected native dropdown option and badge masters');
      }
      const triggers = [row, ...specimen.children.filter(child => child.name.endsWith('dropdown · open'))].flatMap(
        container => container.children.filter(child => child.name.endsWith(' run dropdown'))
      );
      const showOnTrigger = Object.keys(triggers[0].componentProperties).find(key => key.startsWith('Show badge#'));
      let showOnOption = Object.keys(set.componentPropertyDefinitions).find(key => key.startsWith('Show badge#'));
      const newProperty = !showOnOption;
      if (newProperty) showOnOption = set.addComponentProperty('Show badge', 'BOOLEAN', false);
      const added = [];
      try {
        for (const group of content) {
          if (group.children.some(child => child.name === 'Status badge')) continue;
          const badge = badgeMasters.Submitted.createInstance();
          added.push(badge);
          badge.name = 'Status badge';
          group.appendChild(badge);
          badge.isExposedInstance = true;
          badge.componentPropertyReferences = { ...badge.componentPropertyReferences, visible: showOnOption };
          badge.visible = false;
        }
        for (const [index, option] of options.entries()) {
          const status = statuses[index];
          option.setProperties({ [showOnOption]: true, 'Show supporting text#213:6383': false });
          const badge = option.exposedInstances.find(node => node.name === 'Status badge');
          badge.setProperties({
            'Label#136:232': status,
            Tone: badgeMasters[status].variantProperties.Tone,
            Treatment: 'Outlined',
          });
          if (!badge.visible || option.height !== 40) throw new Error('Expected a visible badge in a 40 px option');
        }
        for (const trigger of triggers) trigger.setProperties({ [showOnTrigger]: false });
        for (const menu of menus) {
          const surface = menu.children[0];
          menu.resize(320, menu.height);
          surface.layoutSizingHorizontal = 'FILL';
          const wrapper = menu.parent;
          const active = wrapper.parent.children[wrapper.parent.children.indexOf(wrapper) - 1].children.find(
            child => child.type === 'INSTANCE' && child.componentProperties.State?.value === 'Open'
          );
          wrapper.paddingLeft = active.x;
        }
        figma.commitUndo();
        return { triggers: triggers.map(node => node.id), options: options.map(node => node.id), set: set.id, showOnOption };
      } catch (error) {
        for (const badge of added) if (!badge.removed) badge.remove();
        if (newProperty) set.deleteComponentProperty(showOnOption);
        throw error;
      }
    };
    const result = await runFigmaCode('(' + edit.toString() + ')(' + JSON.stringify(JSON.parse(configJson)) + ')', 40000);
    console.log(JSON.stringify(result));
  },


  async apply_paired_run_dropdowns_mobile(configJson) {
    const edit = async ({ headerId, runGroupId, desktopRowId, specimenId, menuIds }) => {
      const get = id => figma.getNodeByIdAsync(id);
      const [header, oldGroup, desktopRow, specimen, ...menus] = await Promise.all(
        [headerId, runGroupId, desktopRowId, specimenId, ...menuIds].map(get)
      );
      if (header?.type !== 'FRAME' || oldGroup?.parent?.id !== headerId ||
          desktopRow?.type !== 'FRAME' || specimen?.type !== 'FRAME' ||
          menus.some(menu => menu?.type !== 'INSTANCE')) throw new Error('Expected mobile heading and paired desktop source');
      const oldSelector = header.children.find(child => child.name === 'Payroll run selector');
      const schedule = oldGroup.children.find(child => child.name === 'Payroll schedule');
      const source = desktopRow.children.filter(child =>
        child.name.endsWith(' run dropdown') || child.name === 'Comparison cue'
      );
      if (!oldSelector || !schedule || source.length !== 3) throw new Error('Unexpected payroll heading contents');
      const headingLabel = header.children.find(child => child.type === 'TEXT');
      const oldRuns = oldGroup.children.filter(child => child !== schedule);
      const added = [];
      const stack = (parent, name, direction, gap) => {
        const frame = figma.createFrame();
        added.push(frame);
        frame.name = name;
        frame.fills = [];
        frame.layoutMode = direction;
        frame.itemSpacing = gap;
        parent.appendChild(frame);
        frame.layoutSizingHorizontal = 'FILL';
        frame.layoutSizingVertical = 'HUG';
        return frame;
      };
      try {
        const controls = stack(oldGroup, 'Compared payroll runs', 'VERTICAL', 0);
        oldGroup.insertChild(0, controls);
        for (const item of source) {
          const copy = item.clone();
          added.push(copy);
          controls.appendChild(copy);
        }
        const mobile = stack(specimen, 'Mobile · Run dropdown open states', 'HORIZONTAL', 16);
        const mobileSamples = [];
        for (let active = 0; active < menus.length; active++) {
          const example = stack(mobile, ['Previous run · mobile open', 'Current run · mobile open'][active], 'VERTICAL', 8);
          example.layoutSizingHorizontal = 'FIXED';
          example.resize(header.width, example.height);
          const title = headingLabel.clone();
          example.appendChild(title);
          const sampleControls = controls.clone();
          example.appendChild(sampleControls);
          sampleControls.layoutSizingHorizontal = 'FILL';
          const selector = sampleControls.children.filter(child => child.type === 'INSTANCE')[active];
          selector.setProperties({ State: 'Open' });
          const menu = menus[active].clone();
          sampleControls.insertChild(sampleControls.children.indexOf(selector) + 1, menu);
          const scheduleCopy = schedule.clone();
          example.appendChild(scheduleCopy);
          scheduleCopy.layoutSizingHorizontal = 'FILL';
          mobileSamples.push({ id: example.id, menu: menu.id });
        }
        for (const run of oldRuns) run.remove();
        oldSelector.remove();
        oldGroup.name = 'Payroll runs and schedule';
        header.itemSpacing = 8;
        figma.commitUndo();
        return { header: header.id, controls: controls.id, mobileSamples };
      } catch (error) {
        for (const item of added.reverse()) if (!item.removed) item.remove();
        throw error;
      }
    };
    const result = await runFigmaCode('(' + edit.toString() + ')(' + JSON.stringify(JSON.parse(configJson)) + ')', 40000);
    console.log(JSON.stringify(result));
  },


  async wire_paired_run_menu_overlays(configJson) {
    const wire = async ({ screens, referenceSection }) => {
      const get = id => figma.getNodeByIdAsync(id);
      const reference = await get(referenceSection);
      const page = figma.currentPage;
      const shelfName = 'Payroll comparison · Prototype overlays';
      const existing = page.children.find(node => node.name === shelfName);
      if (existing) throw new Error('Prototype overlay section already exists. Verify saved links before making changes.');

      const targets = [];
      for (const screenConfig of screens) {
        const screen = await get(screenConfig.id);
        if (!screen?.absoluteBoundingBox) throw new Error('Missing source viewport ' + screenConfig.id);
        for (const [index, ids] of screenConfig.pairs.entries()) {
          const [trigger, sourceMenu] = await Promise.all(ids.map(get));
          if (trigger?.type !== 'INSTANCE' || sourceMenu?.type !== 'INSTANCE' || trigger.reactions.length) {
            throw new Error('Expected an unwired run trigger and a linked menu for ' + screenConfig.id);
          }
          targets.push({ screen, trigger, sourceMenu, index, name: screenConfig.name });
        }
      }

      const shelf = figma.createSection();
      shelf.name = shelfName;
      const referenceBox = reference.absoluteBoundingBox;
      shelf.x = referenceBox.x + referenceBox.width + 300;
      shelf.y = referenceBox.y;
      const maxWidth = Math.max(...targets.map(item => item.screen.width));
      const saved = [];
      const rigged = [];
      const click = action => [{ trigger: { type: 'ON_CLICK' }, actions: [action] }];
      try {
        let offsetY = 100;
        for (const item of targets) {
          const { screen, trigger, sourceMenu, index, name } = item;
          const overlay = figma.createFrame();
          shelf.appendChild(overlay);
          overlay.name = name + (index ? ' · Current run' : ' · Previous run');
          overlay.resize(screen.width, screen.height);
          overlay.x = 100 + index * (maxWidth + 100);
          overlay.y = offsetY;
          if (index) offsetY += screen.height + 100;
          overlay.fills = [];
          overlay.clipsContent = true;
          for (const [id, mode] of Object.entries(screen.resolvedVariableModes)) {
            const collection = await figma.variables.getVariableCollectionByIdAsync(id);
            if (collection && mode !== overlay.resolvedVariableModes[id]) {
              overlay.setExplicitVariableModeForCollection(collection, mode);
            }
          }

          const backdrop = figma.createRectangle();
          overlay.appendChild(backdrop);
          backdrop.name = 'Click outside to dismiss';
          backdrop.resize(screen.width, screen.height);
          backdrop.x = backdrop.y = 0;
          backdrop.fills = [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 0 }];
          await backdrop.setReactionsAsync(click({ type: 'CLOSE' }));

          const triggerBounds = trigger.absoluteBoundingBox;
          const screenBounds = screen.absoluteBoundingBox;
          const menu = sourceMenu.clone();
          overlay.appendChild(menu);
          menu.name = 'Payroll run options';
          menu.x = Math.max(0, Math.min(triggerBounds.x - screenBounds.x, overlay.width - menu.width));
          menu.y = triggerBounds.y - screenBounds.y + trigger.height + 4;
          const selected = menu.findOne(node => node.type === 'INSTANCE' &&
            /^Option [0-9]+$/.test(node.name) &&
            node.componentProperties['Show selection check#151:430']?.value === true);
          if (!selected || menu.y + menu.height > overlay.height) throw new Error('Invalid anchored run menu');
          await selected.setReactionsAsync(click({ type: 'CLOSE' }));
          await trigger.setReactionsAsync(click({
            type: 'NODE', destinationId: overlay.id, navigation: 'OVERLAY',
            transition: null, preserveScrollPosition: false,
          }));
          rigged.push(trigger);
          const actual = trigger.reactions[0]?.actions?.[0];
          if (actual?.navigation !== 'OVERLAY' || actual.destinationId !== overlay.id ||
              selected.reactions[0]?.actions?.[0]?.type !== 'CLOSE') {
            throw new Error('Prototype reaction did not read back: ' + trigger.id);
          }
          saved.push({ trigger: trigger.id, overlay: overlay.id, menu: menu.id, selected: selected.id, backdrop: backdrop.id });
        }
        shelf.resizeWithoutConstraints(maxWidth * 2 + 300, offsetY);
        figma.commitUndo();
        return { section: shelf.id, saved };
      } catch (error) {
        for (const trigger of rigged.reverse()) await trigger.setReactionsAsync([]);
        shelf.remove();
        throw error;
      }
    };
    const result = await runFigmaCode('(' + wire.toString() + ')(' + JSON.stringify(JSON.parse(configJson)) + ')', 80000);
    console.log(JSON.stringify(result));
  },


  async inline_numeric_heading_badges(rootId, editsJson) {
    const edit = async (rootId, edits) => {
      const get = id => figma.getNodeByIdAsync(id);
      const changes = [];
      for (const { parentId, textId, badgeId } of edits) {
        const [heading, label, badge] = await Promise.all([parentId, textId, badgeId].map(get));
        let ancestor = heading;
        while (ancestor && ancestor.id !== rootId) ancestor = ancestor.parent;
        if (!ancestor || label?.type !== 'TEXT' || label.parent?.id !== parentId ||
            badge?.type !== 'INSTANCE' || badge.parent?.id !== parentId ||
            heading.children.indexOf(label) + 1 !== heading.children.indexOf(badge) ||
            badge.reactions.length) throw new Error('Unexpected heading structure: ' + parentId);
        const count = Object.entries(badge.componentProperties).find(
          ([key, property]) => key.startsWith('Label#') && property.type === 'TEXT'
        )?.[1].value;
        if (!/^\d+$/.test(count)) throw new Error('Expected a numeric badge: ' + badgeId);
        const fonts = label.getRangeAllFontNames(0, label.characters.length);
        await Promise.all(fonts.map(font => figma.loadFontAsync(font)));
        changes.push({ label, badge, suffix: ' (' + count + ')' });
      }
      for (const { label, suffix } of changes) label.insertCharacters(label.characters.length, suffix, 'BEFORE');
      for (const { badge } of changes) badge.remove();
      figma.commitUndo();
      return changes.map(({ label }) => [label.id, label.characters]);
    };
    const args = [rootId, JSON.parse(editsJson)];
    const result = await runFigmaCode('(' + edit.toString() + ')(...' + JSON.stringify(args) + ')', 30000);
    console.log(JSON.stringify(result));
  },


  async add_candidate_metadata_warning(configJson, reiconPath) {
    const source = fs.readFileSync(reiconPath, 'utf8');
    const outline = source.match(/^  O: `([^`]+)`/m)?.[1];
    if (!outline) throw new Error('Missing exact Reicon Outline artwork');
    const edit = async ({ rowId, groupId, catalogId, iconColorId, errorColorId }, outline) => {
      const get = id => figma.getNodeByIdAsync(id);
      const [row, metadata, catalog, iconColor, errorColor] = await Promise.all([
        get(rowId), get(groupId), get(catalogId),
        figma.variables.getVariableByIdAsync(iconColorId), figma.variables.getVariableByIdAsync(errorColorId),
      ]);
      if (row?.type !== 'COMPONENT' || !row.findOne(node => node.id === groupId) ||
          metadata?.layoutMode !== 'HORIZONTAL' || catalog?.type !== 'SECTION' || !iconColor || !errorColor) {
        throw new Error('Expected candidate row, metadata, local icon catalog and semantic roles');
      }
      const [stage, percentage, note] = metadata.children;
      if (metadata.children.length !== 3 || stage?.type !== 'TEXT' ||
          percentage?.type !== 'INSTANCE' || note?.type !== 'TEXT') throw new Error('Unexpected metadata structure');
      const textKey = note.componentPropertyReferences.characters;
      const showNote = note.componentPropertyReferences.visible;
      const instances = (await row.getInstancesAsync()).filter(node => !node.id.includes(';'));
      const withNotes = instances.filter(node => node.componentProperties[showNote]?.value).map(node => ({
        node, note: node.componentProperties[textKey].value.replace(/^\s*·\s*/, ''),
      }));
      if (!withNotes.some(item => item.note === 'Email bounced')) throw new Error('Expected the authored error sample');
      const fill = (variable, consumer) => figma.variables.setBoundVariableForPaint(
        { type: 'SOLID', color: variable.resolveForConsumer(consumer).value }, 'color', variable
      );
      const makeDot = () => {
        const dot = figma.createEllipse();
        dot.name = 'Metadata dot';
        dot.resize(3, 3);
        dot.fills = stage.fills;
        return dot;
      };
      const flags = [];
      const old = new Map(withNotes.map(({ node }) => [node, {
        [textKey]: node.componentProperties[textKey].value, [showNote]: true,
      }]));
      const added = [];
      const add = node => { added.push(node); return node; };
      let showWarning;
      try {
        let glyph = catalog.children.find(node => node.type === 'COMPONENT' && node.name === 'alert-triangle');
        if (!glyph) {
          glyph = add(figma.createComponent());
          glyph.name = 'alert-triangle';
          glyph.description = 'Reicon Outline · AlertTriangle';
          glyph.fills = [];
          catalog.appendChild(glyph);
          const neighbors = catalog.children.filter(node => node !== glyph);
          glyph.x = Math.min(...neighbors.map(node => node.x));
          glyph.y = Math.max(...neighbors.map(node => node.y + node.height)) + 24;
          glyph.resize(24, 24);
          const artwork = figma.createNodeFromSvg(
            '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
            outline.replace(/currentColor/g, '#000000') + '</svg>'
          );
          glyph.appendChild(artwork);
          artwork.name = 'Reicon Outline';
          for (const vector of artwork.findAllWithCriteria({ types: ['VECTOR'] })) {
            vector.fills = [fill(iconColor, vector)];
          }
        }
        showWarning = row.addComponentProperty('Show warning', 'BOOLEAN', false);
        const warning = add(figma.createFrame());
        metadata.appendChild(warning);
        warning.name = 'Warning';
        warning.fills = [];
        warning.layoutMode = 'HORIZONTAL';
        warning.primaryAxisSizingMode = warning.counterAxisSizingMode = 'AUTO';
        warning.counterAxisAlignItems = 'CENTER';
        warning.itemSpacing = metadata.itemSpacing;
        warning.componentPropertyReferences = { visible: showWarning };
        warning.visible = false;
        warning.appendChild(makeDot());
        const icon = glyph.createInstance();
        warning.appendChild(icon);
        icon.rescale(16 / 24);
        icon.name = 'Warning indicator';
        for (const vector of icon.findAllWithCriteria({ types: ['VECTOR'] })) {
          vector.fills = [fill(errorColor, vector)];
        }
        const percentDot = add(makeDot());
        metadata.insertChild(1, percentDot);
        const noteDot = add(makeDot());
        metadata.insertChild(metadata.children.indexOf(note), noteDot);
        noteDot.componentPropertyReferences = { visible: showNote };
        noteDot.visible = false;
        for (const item of withNotes) {
          if (item.note === 'Email bounced') {
            item.node.setProperties({ [showNote]: false, [showWarning]: true });
            flags.push(item.node.id);
          } else {
            item.node.setProperties({ [textKey]: item.note });
          }
        }
        if (flags.some(id => !instances.find(node => node.id === id).findOne(node => node.name === 'Warning')?.visible)) {
          throw new Error('Warning indicator did not become visible');
        }
        figma.commitUndo();
        return { rows: instances.length, warningRows: flags, glyph: glyph.id };
      } catch (error) {
        for (const [node, values] of old) node.setProperties(values);
        for (const node of added.reverse()) if (!node.removed) node.remove();
        if (showWarning) row.deleteComponentProperty(showWarning);
        throw error;
      }
    };
    const args = [JSON.parse(configJson), outline];
    const result = await runFigmaCode('(' + edit.toString() + ')(...' + JSON.stringify(args) + ')', 45000);
    console.log(JSON.stringify(result));
  },


  async align_shared_table_data(setId, ids, outputPath = '') {
    const edit = async (componentSetId, variantIds) => {
      const set = await figma.getNodeByIdAsync(componentSetId);
      if (set?.type !== 'COMPONENT_SET') throw new Error('Expected a table cell set');
      const texts = node => node.findAllWithCriteria({ types: ['TEXT'] }).map(n => n.characters);
      const body = node => node.children.find(n => n.name === 'Cell contents');
      const fix = async node => {
        const content = body(node);
        if (!content || content.layoutMode !== 'HORIZONTAL') throw new Error('Missing horizontal cell contents');
        const labels = content.children.filter(n => n.type === 'TEXT' && n.textAlignHorizontal !== 'LEFT');
        for (const label of labels) {
          const fonts = label.characters ? label.getRangeAllFontNames(0, label.characters.length) : [label.fontName];
          await Promise.all(fonts.map(font => figma.loadFontAsync(font)));
          label.textAlignHorizontal = 'LEFT';
        }
        content.primaryAxisAlignItems = 'MIN';
      };
      const report = { masters: [], swapped: [], scoped: [], failed: [] };
      for (const id of variantIds) {
        const variant = await figma.getNodeByIdAsync(id);
        if (variant?.parent?.id !== set.id) throw new Error('Variant does not belong to the expected set: ' + id);
        const current = variant.variantProperties;
        if (current.Alignment === 'Left') continue;
        const expected = { ...current, Alignment: 'Left' };
        const left = set.children.find(n => n !== variant &&
          Object.entries(expected).every(([key, value]) => n.variantProperties[key] === value));
        if (!left) {
          await fix(variant);
          variant.name = variant.name.replace(/Alignment=Right/, 'Alignment=Left');
          report.masters.push(variant.id);
          continue;
        }
        const instances = [...await variant.getInstancesAsync()].sort((a, b) => a.id.split(';').length - b.id.split(';').length);
        for (const instance of instances) {
          try {
            if (instance.removed || (await instance.getMainComponentAsync())?.id !== variant.id) continue;
            const before = JSON.stringify(texts(instance));
            const dimensions = [instance.width, instance.height];
            const oldLayout = [instance.layoutSizingHorizontal, instance.layoutSizingVertical];
            const actions = JSON.stringify(instance.reactions);
            instance.setProperties({ Alignment: 'Left' });
            if (JSON.stringify(texts(instance)) !== before || JSON.stringify(instance.reactions) !== actions) {
              instance.setProperties({ Alignment: 'Right' });
              await fix(instance);
              report.scoped.push(instance.id);
            } else {
              if (dimensions.some((value, index) => Math.abs(value - [instance.width, instance.height][index]) > 0.05)) {
                instance.resizeWithoutConstraints(...dimensions);
                instance.layoutSizingHorizontal = oldLayout[0];
                instance.layoutSizingVertical = oldLayout[1];
              }
              await fix(instance);
              report.swapped.push(instance.id);
            }
          } catch (error) {
            report.failed.push({ id: instance.id, reason: error.message });
          }
        }
      }
      figma.commitUndo();
      return report;
    };
    const result = await runFigmaCode(
      '(' + edit.toString() + ')(...' + JSON.stringify([setId, csv(ids)]) + ')', 120000
    );
    if (outputPath) fs.writeFileSync(outputPath, JSON.stringify(result, null, 2));
    console.log(JSON.stringify({ masters: result.masters, swapped: result.swapped.length,
      scoped: result.scoped.length, failed: result.failed }));
  },
  async align_authored_table_columns(columnIds) {
    const edit = async ids => {
      const report = [];
      for (const id of ids) {
        const column = await figma.getNodeByIdAsync(id);
        if (column?.type !== 'FRAME' || !/\bcolumn$/i.test(column.name)) {
          throw new Error('Expected an authored table column: ' + id);
        }
        const labels = column.findAllWithCriteria({ types: ['TEXT'] }).filter(node =>
          !node.id.startsWith('I') && node.visible && node.characters.trim() && node.textAlignHorizontal !== 'LEFT');
        const rows = column.children.filter(node => node.type === 'FRAME' && node.layoutMode === 'HORIZONTAL' &&
          node.primaryAxisAlignItems === 'MAX' && node.findOne(child => child.type === 'TEXT' && child.visible));
        for (const node of labels) {
          await Promise.all(node.getRangeAllFontNames(0, node.characters.length).map(font => figma.loadFontAsync(font)));
        }
        for (const node of labels) node.textAlignHorizontal = 'LEFT';
        for (const row of rows) row.primaryAxisAlignItems = 'MIN';
        report.push({ id, name: column.name, labels: labels.length, rows: rows.length });
      }
      figma.commitUndo();
      return report;
    };
    const result = await runFigmaCode('(' + edit.toString() + ')(' + JSON.stringify(csv(columnIds)) + ')', 60000);
    console.log(JSON.stringify(result));
  },
  async add_empty_stage_illustration_options(emptyId, sectionId, neighborId) {
    const edit = async (emptyId, sectionId, neighborId) => {
      const get = id => figma.getNodeByIdAsync(id);
      const [empty, section, neighbor, surface, detail] = await Promise.all([
        get(emptyId), get(sectionId), get(neighborId),
        figma.variables.getVariableByIdAsync('VariableID:127:10540'),
        figma.variables.getVariableByIdAsync('VariableID:127:10590'),
      ]);
      if (empty?.type !== 'FRAME' || section?.type !== 'SECTION' || neighbor?.parent?.id !== sectionId ||
          !surface || !detail || empty.children.some(n => n.name === 'Candidate card illustration')) {
        throw new Error('Expected the unillustrated Hiring empty state and its template shelf');
      }
      const titleSource = empty.children.find(n => n.type === 'TEXT' && n.name === 'Empty title');
      await figma.loadFontAsync(titleSource.fontName);
      const paint = (entry, variable) => figma.variables.setBoundVariableForPaint(entry, 'color', variable);
      const body = {
        Stroke: '<g fill="none" stroke="#000000" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
          '<rect x="2" y="5" width="44" height="28" rx="5"/><circle cx="14" cy="14.5" r="3"/>' +
          '<path d="M8.5 24.5C9.1 21.5 11 20 14 20C17 20 18.9 21.5 19.5 24.5"/>' +
          '<path d="M25 15.5H38M25 22H34"/></g>',
        Fill: '<rect x="2" y="5" width="44" height="28" rx="5" fill="#ffffff"/>' +
          '<circle cx="14" cy="14.5" r="3.4" fill="#000000"/>' +
          '<path d="M8.5 24.6C9 21.3 11.1 19.7 14 19.7C16.9 19.7 19 21.3 19.5 24.6Z" fill="#000000"/>' +
          '<rect x="24.25" y="14.5" width="14.5" height="2" rx="1" fill="#000000"/>' +
          '<rect x="24.25" y="21" width="10.5" height="2" rx="1" fill="#000000"/>',
      };
      const illustration = (state, style) => {
        const wrapper = figma.createFrame();
        wrapper.name = 'Candidate card illustration';
        wrapper.fills = [];
        wrapper.resize(48, 44);
        state.insertChild(0, wrapper);
        const glyph = figma.createNodeFromSvg(
          '<svg xmlns="http://www.w3.org/2000/svg" width="48" height="36" viewBox="0 0 48 36">' + body[style] + '</svg>'
        );
        wrapper.appendChild(glyph);
        glyph.name = style + ' artwork';
        for (const shape of glyph.findAll(node => ['VECTOR', 'RECTANGLE', 'ELLIPSE'].includes(node.type))) {
          shape.fills = style === 'Stroke' ? [] : shape.fills.map(p => paint(p, p.color.r > 0.8 ? surface : detail));
          shape.strokes = style === 'Fill' ? [] : shape.strokes.map(p => paint(p, detail));
        }
        return wrapper;
      };
      const make = (parent, name, direction, spacing) => {
        const frame = figma.createFrame();
        frame.name = name;
        frame.fills = [];
        frame.layoutMode = direction;
        frame.primaryAxisSizingMode = frame.counterAxisSizingMode = 'AUTO';
        frame.itemSpacing = spacing;
        parent.appendChild(frame);
        frame.layoutSizingHorizontal = frame.layoutSizingVertical = 'HUG';
        return frame;
      };
      const label = (parent, value) => {
        const n = titleSource.clone();
        parent.appendChild(n);
        n.name = value;
        n.characters = value;
        return n;
      };
      const review = make(section, 'Hiring · Interview empty-state illustrations', 'VERTICAL', 16);
      try {
        review.x = neighbor.x + neighbor.width + 100;
        review.y = neighbor.y;
        review.cornerRadius = 12;
        review.paddingTop = review.paddingRight = review.paddingBottom = review.paddingLeft = 20;
        review.fills = [paint({ type: 'SOLID', color: surface.resolveForConsumer(review).value }, surface)];
        label(review, 'Interview empty-state illustrations');
        const pair = make(review, 'Illustration options', 'HORIZONTAL', 16);
        const cards = [];
        for (const style of ['Stroke', 'Fill']) {
          const group = make(pair, style, 'VERTICAL', 8);
          label(group, style);
          const card = make(group, 'Interview empty state', 'VERTICAL', 0);
          card.cornerRadius = empty.parent.cornerRadius;
          card.fills = empty.parent.fills;
          card.paddingTop = card.paddingRight = card.paddingLeft = card.paddingBottom = 12;
          const state = empty.clone();
          card.appendChild(state);
          state.layoutSizingHorizontal = 'FIXED';
          state.resize(empty.width, state.height);
          state.layoutSizingVertical = 'HUG';
          const glyph = illustration(state, style);
          cards.push({ style, state: state.id, glyph: glyph.id });
        }
        const live = illustration(empty, 'Stroke');
        figma.commitUndo();
        return { review: review.id, cards, live: live.id, empty: empty.id };
      } catch (error) {
        review.remove();
        throw error;
      }
    };
    const args = [emptyId, sectionId, neighborId];
    console.log(JSON.stringify(await runFigmaCode('(' + edit.toString() + ')(...' + JSON.stringify(args) + ')', 40000)));
  },


  async update_hiring_avatar_and_settings(configJson) {
    const edit = async ({ avatarSet, avatarIds, menuIds, settingsIds, gearKey }) => {
      const get = id => figma.getNodeByIdAsync(id);
      const [set, gear, neutral] = await Promise.all([
        get(avatarSet), figma.importComponentByKeyAsync(gearKey),
        figma.variables.getVariableByIdAsync('VariableID:127:10544'),
      ]);
      const [avatars, menus, settings] = await Promise.all(
        [avatarIds, menuIds, settingsIds].map(ids => Promise.all(ids.map(get)))
      );
      if (set?.type !== 'COMPONENT_SET' || !gear.remote || gear.key !== gearKey ||
          avatars.some(n => n?.type !== 'INSTANCE') || menus.some(n => n?.type !== 'FRAME') ||
          settings.some(n => n?.type !== 'INSTANCE' || n.name !== 'Settings')) {
        throw new Error('Expected the Hiring avatars, More menus and published Reicon gear');
      }
      const reveal = menu => {
        const heading = menu.children.find(node => node.name === 'Danger zone heading');
        const divider = menu.children[menu.children.indexOf(heading) - 1];
        const sample = menu.children.find(node => node.name === 'Notify people');
        return { heading, divider, sample };
      };
      const details = menus.map(reveal);
      if (details.some(({heading, divider, sample}) => heading?.children[0]?.type !== 'TEXT' ||
          divider?.type !== 'RECTANGLE' || sample?.type !== 'INSTANCE')) {
        throw new Error('Expected the approved grouped Hiring dropdown structure');
      }
      await figma.loadFontAsync(details[0].heading.children[0].fontName);
      const imageNodes = avatar => avatar.findAll(node => typeof node.fills !== 'symbol' &&
        Array.isArray(node.fills) && node.fills.some(p => p.type === 'IMAGE'));
      const originals = await Promise.all(avatars.map(async node => ({
        node, master: await node.getMainComponentAsync(), size: node.width, name: node.name,
        images: imageNodes(node).map(child => ({ name: child.name, fills: child.fills, radius: child.cornerRadius })),
      })));
      if (originals.some(item => item.master.parent.id !== set.id || item.images.length !== 2)) {
        throw new Error('Expected the image avatar and both portrait overrides');
      }
      const states = set.children.map(n => ({ n, name: n.name, state: n.variantProperties.State, size: n.variantProperties.Size }));
      const compact = new Map(states.filter(item => item.size === '24').map(item => [item.state, item.n]));
      const added = [];
      const switched = [];
      const dims = [set.width, set.height];
      const restorePhoto = (avatar, images) => {
        for (const original of images) {
          const child = avatar.findOne(node => node.name === original.name && 'fills' in node);
          if (!child) throw new Error('Avatar image descendant did not survive the variant change');
          child.fills = original.fills;
          if (typeof original.radius === 'number' && original.radius > 0) child.cornerRadius = avatar.width / 2;
        }
      };
      const actions = n => n.reactions.map(({trigger, action, actions}) => ({trigger, actions: actions ?? [action]}));
      try {
        const y = Math.max(...states.filter(item => item.size !== '24').map(item => item.n.y + item.n.height)) + 24;
        let x = Math.min(...states.map(item => item.n.x));
        for (const item of states.filter(item => !item.size || item.size === '44')) {
          if (compact.has(item.state)) continue;
          const clone = item.n.clone();
          added.push(clone);
          clone.name = 'State=' + item.state + ', Size=24';

          compact.set(item.state, clone);
        }
        for (const item of states.filter(item => !item.size)) item.n.name = 'State=' + item.state + ', Size=44';
        for (const [state, clone] of compact) {
          if (clone.parent === set) continue;
          set.appendChild(clone);
          const content = clone.children[0];
          const face = content.children[0];
          face.rescale(24 / face.width);
          content.resize(24, 24);
          clone.resize(24, 24);
          clone.x = x;
          clone.y = y;
          x += 48;
          if (state === 'Fallback' || state === 'Error') {
            const text = clone.findOne(n => n.type === 'TEXT' && n.name === 'Initials');
            await figma.loadFontAsync(text.fontName);
            text.fontSize = 10;
            text.componentPropertyReferences = { ...text.componentPropertyReferences, characters: 'Initials#128:79' };
          }
          if (Math.abs(clone.width - 24) > 0.01 || Math.abs(clone.height - 24) > 0.01) throw new Error('Avatar geometry ' + state + ' ' + clone.width + ' × ' + clone.height + ' / ' + clone.layoutSizingHorizontal + ' ' + clone.layoutSizingVertical);
        }
        if (x > Math.min(...states.map(item => item.n.x))) set.resizeWithoutConstraints(Math.max(set.width, x + 24), Math.max(set.height, y + 48));

        for (const item of originals) {
          const { node, master, name, images } = item;
          const target = compact.get(master.variantProperties.State);
          if (!target) throw new Error('Missing avatar size/state pair');
          switched.push(item);
          node.swapComponent(target);
          if (Math.abs(node.width - 24) > 0.001) node.rescale(24 / node.width);
          node.name = name;
          restorePhoto(node, images);
          const hashes = imageNodes(node).flatMap(x => x.fills.filter(p => p.type === 'IMAGE').map(p => p.imageHash));
          if (Math.abs(node.width - 24) > 0.01 || Math.abs(node.height - 24) > 0.01 ||
              !images.every(img => img.fills.filter(p => p.type === 'IMAGE').every(p => hashes.includes(p.imageHash)))) {
            throw new Error('Placed avatar did not preserve size or photo');
          }
        }

        for (const [index, menu] of menus.entries()) {
          const { heading, divider, sample } = details[index];
          const at = menu.children.indexOf(divider);
          const line = divider.clone();
          const section = heading.clone();
          const entry = sample.clone();
          added.push(line, section, entry);
          menu.insertChild(at, line);
          menu.insertChild(at + 1, section);
          menu.insertChild(at + 2, entry);
          section.name = 'Role heading';
          section.children[0].name = section.children[0].characters = 'Role';
          entry.name = 'Settings';
          entry.setProperties({ 'Label#136:268': 'Settings', 'Show leading icon#136:262': true, 'Leading icon#151:422': gear.id });
          const icon = entry.findOne(node => node.type === 'INSTANCE' && node.componentPropertyReferences?.mainComponent === 'Leading icon#151:422');
          if ((await icon.getMainComponentAsync()).key !== gearKey || !icon.visible) throw new Error('Settings gear failed to link');
          for (const paintNode of icon.findAllWithCriteria({ types: ['VECTOR'] })) {
            for (const property of ['fills', 'strokes']) {
              paintNode[property] = paintNode[property].map(p => p.type === 'SOLID' ?
                figma.variables.setBoundVariableForPaint(p, 'color', neutral) : p);
            }
          }
          const existingActions = index ? actions(settings[index - 1]) : [];
          if (JSON.stringify(actions(entry)) !== JSON.stringify(existingActions)) await entry.setReactionsAsync(existingActions);
          if (index === 0) {
            const holder = menu.parent;
            holder.resize(holder.width, menu.height);
            menu.x = holder.width - menu.width;
          }
        }
        for (const button of settings) button.remove();
        figma.commitUndo();
        return { sizes: [...compact].map(([state, n]) => [state, n.id, n.width, n.height]),
          avatars: avatars.map(n => [n.id, n.width, n.height]),
          menus: menus.map(n => [n.id, n.height, n.children.find(child => child.name === 'Settings').id]) };
      } catch (error) {
        for (const item of switched.reverse()) {
          item.node.swapComponent(item.master);
          if (Math.abs(item.node.width - item.size) > 0.001) item.node.rescale(item.size / item.node.width);
          restorePhoto(item.node, item.images);
        }
        for (const node of added.reverse()) if (!node.removed) node.remove();
        for (const item of states) item.n.name = item.name;
        set.resizeWithoutConstraints(...dims);
        throw error;
      }
    };
    console.log(JSON.stringify(await runFigmaCode('(' + edit.toString() + ')(' + JSON.stringify(JSON.parse(configJson)) + ')', 50000)));
  },


  async apply_approved_hiring_toolbar(approvedId, approvedMenuId, destinationsJson) {
    const edit = async (approvedId, approvedMenuId, destinations) => {
      const get = id => figma.getNodeByIdAsync(id);
      const [approved, approvedMenu] = await Promise.all([get(approvedId), get(approvedMenuId)]);
      const toolbar = approved?.children?.find(node => node.name === 'Candidates heading and controls');
      const group = toolbar?.children?.find(node => node.name === 'Toolbar controls');
      if (group?.type !== 'FRAME' || approvedMenu?.type !== 'FRAME') {
        throw new Error('Expected the approved Hiring toolbar and open menu');
      }
      const order = group.children.filter(node => node.visible).map(node => node.name);
      const spacing = group.itemSpacing;
      const leading = 'Leading icon#151:422';
      const visible = 'Show leading icon#136:262';
      const icon = option => option.findOne(node => node.type === 'INSTANCE' &&
        node.componentPropertyReferences?.mainComponent === leading);
      const vectors = node => node.findAllWithCriteria({ types: ['VECTOR'] });
      const reactions = node => JSON.stringify(node.reactions ?? []);
      const box = node => [node.x, node.y, node.width, node.height];
      const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
      const structurals = menu => menu.children.map(node => [node.name, node.type, node.visible, ...box(node)]);
      const approvedRows = approvedMenu.children.filter(node => node.type === 'INSTANCE');
      const sourceRows = new Map();
      for (const row of approvedRows) {
        const glyph = icon(row);
        const main = glyph && await glyph.getMainComponentAsync();
        if (!main?.remote || !glyph.visible || row.componentProperties[leading]?.value !== main.id) {
          throw new Error('Unverified icon in the approved menu: ' + row.name);
        }
        sourceRows.set(row.name, {
          master: main,
          artwork: vectors(glyph).map(vector => ({ fills: vector.fills, strokes: vector.strokes })),
        });
      }
      const jobs = [];
      for (const { boardId, toolbarId } of destinations) {
        const [screen, row] = await Promise.all([get(boardId), get(toolbarId)]);
        if (screen?.type !== 'FRAME' || row?.type !== 'FRAME' || row.height !== toolbar.height) {
          throw new Error('Expected a Hiring screen with the same toolbar height');
        }
        const controls = row.children.filter(node => order.includes(node.name) && node.visible);
        if (controls.length !== order.length || new Set(controls.map(node => node.name)).size !== order.length) {
          throw new Error('Expected all approved controls in ' + screen.name);
        }
        const byName = new Map(controls.map(node => [node.name, node]));
        const [search, more] = [byName.get('Search candidates'), byName.get('More')];
        const click = node => node.reactions.find(item => item.trigger.type === 'ON_CLICK')
          ?.actions?.find(action => action.navigation === 'OVERLAY');
        const [moreOverlay, searchOverlay] = await Promise.all([get(click(more)?.destinationId), get(click(search)?.destinationId)]);
        const menu = moreOverlay?.children.find(node => node.name === approvedMenu.name);
        const searchPanel = searchOverlay?.children.find(node => node.name === 'Candidate search');
        if (!searchPanel || !menu || !equal(structurals(menu), structurals(approvedMenu))) {
          throw new Error('Expected compatible More and Search overlays for ' + screen.name);
        }
        const rows = menu.children.filter(node => node.type === 'INSTANCE');
        if (rows.length !== sourceRows.size || rows.some(item => !sourceRows.has(item.name))) {
          throw new Error('The menu options do not match the approved set for ' + screen.name);
        }
        jobs.push({
          screen, row, controls, byName, search, more, moreOverlay, searchOverlay, menu, searchPanel, rows,
          menuBox: box(menu), overlayBox: box(moreOverlay), searchOverlayBox: box(searchOverlay),
          searchPos: search.absoluteBoundingBox.x, morePos: more.absoluteBoundingBox.x, searchPanelBox: box(searchPanel),
          controlOrder: [...row.children], rowSpacing: row.itemSpacing,
          links: [...controls, ...byName.get('Candidate view').children, ...rows,
            moreOverlay.children[0], searchOverlay.children[0]].map(node => [node, reactions(node)]),
        });
      }
      const report = [];
      for (const job of jobs) {
        const { row, byName, search, more, searchPanel, menu, rows } = job;
        const original = rows.map(option => ({
          option, id: option.componentProperties[leading].value, show: option.componentProperties[visible].value,
          artwork: vectors(icon(option)).map(vector => ({ fills: vector.fills, strokes: vector.strokes })),
        }));
        try {
          const rightStart = Math.min(...job.controls.map(node => row.children.indexOf(node)));
          for (const [i, name] of order.entries()) row.insertChild(rightStart + i, byName.get(name));
          row.itemSpacing = spacing;
          const searchShift = search.absoluteBoundingBox.x - job.searchPos;
          searchPanel.x = job.searchPanelBox[0] + searchShift;
          if (Math.abs(more.absoluteBoundingBox.x - job.morePos) > 0.01 ||
              !equal(row.children.filter(node => job.controls.includes(node)).map(node => node.name), order)) {
            throw new Error('Toolbar control alignment changed unexpectedly');
          }
          for (const option of rows) {
            const desired = sourceRows.get(option.name);
            option.setProperties({ [leading]: desired.master.id, [visible]: true });
            const glyph = icon(option);
            const main = await glyph.getMainComponentAsync();
            const artwork = vectors(glyph);
            if (!glyph.visible || !main.remote || main.key !== desired.master.key ||
                artwork.length !== desired.artwork.length) {
              throw new Error('The option did not inherit the approved library glyph: ' + option.name);
            }
            for (const [i, vector] of artwork.entries()) {
              vector.fills = desired.artwork[i].fills;
              vector.strokes = desired.artwork[i].strokes;
            }
          }
          if (!equal(job.menuBox, box(menu)) || !equal(job.overlayBox, box(job.moreOverlay)) ||
              !equal(job.searchOverlayBox, box(job.searchOverlay)) || !equal(structurals(menu), structurals(approvedMenu)) ||
              !job.links.every(([node, saved]) => reactions(node) === saved)) {
            throw new Error('Menu layout, row, or interactions changed unexpectedly');
          }
          report.push({
            screen: job.screen.name, screenId: job.screen.id, toolbarId: row.id, menuId: menu.id,
            order, spacing, searchShift, icons: rows.map(option => [option.name, sourceRows.get(option.name).master.key]),
          });
        } catch (error) {
          for (const [i, child] of job.controlOrder.entries()) row.insertChild(i, child);
          row.itemSpacing = job.rowSpacing;
          searchPanel.x = job.searchPanelBox[0];
          for (const { option, id, show, artwork } of original) {
            option.setProperties({ [leading]: id, [visible]: show });
            for (const [i, node] of vectors(icon(option)).entries()) {
              if (artwork[i]) {
                node.fills = artwork[i].fills;
                node.strokes = artwork[i].strokes;
              }
            }
          }
          throw error;
        }
        figma.commitUndo();
      }
      return report;
    };
    const args = [approvedId, approvedMenuId, JSON.parse(destinationsJson)];
    console.log(JSON.stringify(await runFigmaCode('(' + edit.toString() + ')(...' + JSON.stringify(args) + ')', 40000)));
  },


  async migrate_audited_icon_swap_properties(auditPath, start = '0', limit = '5') {
    const audit = JSON.parse(fs.readFileSync(auditPath, 'utf8'));
    const refs = {
      'circle-info|Weight=Bold': '6ac3f47a2fc5043ea5b8dd00e2a85b8265705494',
      'check|Weight=Regular': '1c821b8da30253622381c279fb62e73eedfc592f',
      'chevron-down|Weight=Bold': '59f94d777a8d766d08e1aeb09c5d641ee6d147aa',
      'chevron-up|Weight=Bold': '0bf63481b4b08a30140c3513bd58b5a53549f83f',
      'chevron-left|Weight=Bold': '36729283e66c2926f61f1b8c60dd6702c1b59458',
      'chevron-right|Weight=Bold': 'c6943eedc6b5faaffa6eeb428717b8dc00a511fb',
      'chevron-right|Weight=Regular': '3f4daeaff93e3c2fd7fa6d1754e41b50d68e209',
    };
    const role = (family, path, glyph) => {
      if (family === 'Atoms/Badge') return path.startsWith('Left') ? 'Left icon' : 'Right icon';
      if (family === 'Table cell') return 'Icon';
      if (family === 'Molecules/List item') return 'Trailing icon';
      if (family === 'Molecules/Calendar') {
        if (path.includes('Previous month')) return 'Previous month icon';
        if (path.includes('Next month')) return 'Next month icon';
        return 'Month menu icon';
      }
      if (family === 'Molecules/Tree view') {
        if (path.startsWith('Branch')) return 'Branch disclosure icon';
        return glyph === 'chevron-right' ? 'Collapsed disclosure icon' : 'Expanded disclosure icon';
      }
      if (family === 'Organisms/Editable data grid') return 'Sort icon';
      if (glyph === 'chevron-up') return 'Open icon';
      if (family === 'Suggested prompt') return 'Trailing icon';
      return 'Disclosure icon';
    };
    const batch = audit.slice(Number(start), Number(start) + Number(limit)).map(family => ({
      id: family.id,
      records: family.records.map(([id, path, glyph, weight, current]) => {
        const key = refs[glyph + '|' + weight];
        if (!key) throw new Error('The catalog has no verified match for ' + glyph + ' ' + weight);
        return { id, name: role(family.name, path, glyph), current, key };
      }),
    }));
    const edit = async batch => {
      const get = id => figma.getNodeByIdAsync(id);
      const imports = new Map();
      for (const key of new Set(batch.flatMap(family => family.records.map(record => record.key)))) {
        const source = await figma.importComponentByKeyAsync(key);
        if (!source.remote || source.key !== key) throw new Error('The Reicon source is not published: ' + key);
        imports.set(key, source);
      }
      const results = [];
      const readActions = node => node.reactions.map(({ trigger, action, actions }) => ({ trigger, actions: actions ?? [action] }));
      const iconColor = node => {
        const source = node.findAllWithCriteria({ types: ['VECTOR'] }).flatMap(v => [...v.fills, ...v.strokes])
          .find(paint => paint.type === 'SOLID' && paint.visible !== false);
        return source ? { variable: source.boundVariables?.color?.id, color: source.color } : null;
      };
      for (const family of batch) {
        const owner = await get(family.id);
        if (!owner || !['COMPONENT', 'COMPONENT_SET'].includes(owner.type)) throw new Error('Unknown component family');
        const measured = await Promise.all(family.records.map(async record => {
          const node = await get(record.id);
          if (node?.type !== 'INSTANCE') throw new Error('Missing icon instance ' + record.id);
          return { ...record, node, oldMaster: await node.getMainComponentAsync(), references: node.componentPropertyReferences,
            visible: node.visible, size: [node.width, node.height], reactions: readActions(node), color: iconColor(node) };
        }));
        const defs = owner.componentPropertyDefinitions;
        const groups = new Map();
        for (const item of measured) {
          const property = item.current || Object.keys(defs).find(key => key.startsWith(item.name + '#'));
          const key = property || item.name;
          if (!groups.has(key)) groups.set(key, { property, name: item.name, key: item.key, items: [] });
          const group = groups.get(key);
          if (group.key !== item.key) throw new Error('Conflicting defaults on ' + owner.name + ' / ' + key);
          group.items.push(item);
        }
        const added = [];
        const changed = [];
        const modified = [];
        try {
          for (const group of groups.values()) {
            const source = imports.get(group.key);
            const def = group.property && defs[group.property];
            const options = { defaultValue: source.id, preferredValues: [
              { type: 'COMPONENT', key: source.key },
              ...(def?.preferredValues ?? []).filter(x => x.key !== source.key),
            ] };
            if (def) {
              owner.editComponentProperty(group.property, options);
              modified.push([group.property, def]);
            } else {
              group.property = owner.addComponentProperty(group.name, 'INSTANCE_SWAP', source.id, {
                preferredValues: options.preferredValues,
              });
              added.push(group.property);
            }
            for (const item of group.items) {
              changed.push(item);
              const { node } = item;
              if ((await node.getMainComponentAsync()).key !== source.key) node.swapComponent(source);
              node.componentPropertyReferences = { ...item.references, mainComponent: group.property };
              const foreground = item.color?.variable && await figma.variables.getVariableByIdAsync(item.color.variable);
              if (item.color) {
                for (const vector of node.findAllWithCriteria({ types: ['VECTOR'] })) {
                  for (const field of ['fills', 'strokes']) {
                    vector[field] = vector[field].map(paint => paint.type !== 'SOLID' ? paint : foreground ?
                      figma.variables.setBoundVariableForPaint(paint, 'color', foreground) : { ...paint, color: item.color.color });
                  }
                }
              }
              if (node.visible !== item.visible ||
                  [node.width, node.height].some((value, i) => Math.abs(value - item.size[i]) > 0.05) ||
                  JSON.stringify(readActions(node)) !== JSON.stringify(item.reactions)) {
                throw new Error('Visibility, size or reactions changed for ' + node.id);
              }
              const linked = await node.getMainComponentAsync();
              if (!linked.remote || linked.key !== group.key || node.componentPropertyReferences.mainComponent !== group.property) {
                throw new Error('The icon link or property did not persist for ' + node.id);
              }
            }
          }
          const verify = [];
          for (const [key, def] of Object.entries(owner.componentPropertyDefinitions)) {
            if (def.type === 'INSTANCE_SWAP' && [...groups.values()].some(group => group.property === key)) {
              verify.push([key, def.defaultValue]);
            }
          }
          figma.commitUndo();
          results.push({ id: owner.id, name: owner.name, checked: measured.length, properties: verify });
        } catch (error) {
          for (const [key, def] of modified.reverse()) owner.editComponentProperty(key, {
            defaultValue: def.defaultValue, preferredValues: def.preferredValues,
          });
          for (const item of changed.reverse()) {
            item.node.componentPropertyReferences = item.references;
            item.node.swapComponent(item.oldMaster);
          }
          for (const key of added.reverse()) owner.deleteComponentProperty(key);
          results.push({ id: owner.id, name: owner.name, error: error.message });
        }
      }
      return results;
    };
    console.log(JSON.stringify(await runFigmaCode('(' + edit.toString() + ')(' + JSON.stringify(batch) + ')', 70000)));
  },


  async link_dropdown_option_icons(menuId, setId, iconMapJson, trailingKey) {
    const edit = async (menuId, setId, iconMap, trailingKey) => {
      const [menu, set] = await Promise.all([menuId, setId].map(id => figma.getNodeByIdAsync(id)));
      if (menu?.type !== 'FRAME' || set?.type !== 'COMPONENT_SET') throw new Error('Expected a dropdown menu and Dropdown option component set');
      const items = menu.children.filter(node => node.type === 'INSTANCE');
      if (items.length !== Object.keys(iconMap).length || items.some(node => !iconMap[node.name])) {
        throw new Error('The supplied Reicon choices must match the authored options');
      }
      const sources = {};
      for (const key of new Set([...Object.values(iconMap), trailingKey])) {
        const icon = await figma.importComponentByKeyAsync(key);
        if (!icon.remote || icon.key !== key) throw new Error('Expected the published Reicon master: ' + key);
        sources[key] = icon;
      }
      const names = Object.keys(set.componentPropertyDefinitions);
      const property = prefix => names.find(name => name.startsWith(prefix + '#'));
      const leading = property('Leading icon');
      const inline = property('Inline icon');
      const trailing = property('Trailing icon');
      const showLeading = property('Show leading icon');
      if ([leading, inline, trailing, showLeading].some(key => !key)) throw new Error('Missing the icon controls on Dropdown option');
      const iconNode = (parent, key) => parent.findOne(node =>
        node.type === 'INSTANCE' && node.componentPropertyReferences?.mainComponent === key
      );
      const [neutral, danger] = await Promise.all(['VariableID:127:10544','VariableID:139:42438'].map(
        id => figma.variables.getVariableByIdAsync(id)
      ));
      const tint = (icon, token) => {
        for (const vector of icon.findAllWithCriteria({ types: ['VECTOR'] })) {
          for (const field of ['fills', 'strokes']) {
            vector[field] = vector[field].map(paint => paint.type === 'SOLID' ?
              figma.variables.setBoundVariableForPaint(paint, 'color', token) : paint);
          }
        }
      };
      const reports = [];
      for (const item of items) {
        const key = iconMap[item.name];
        const old = iconNode(item, leading);
        if (!old?.visible) throw new Error('An expected leading icon is hidden: ' + item.name);
        const dimensions = [item.width, item.height, old.width, old.height];
        item.setProperties({ [leading]: sources[key].id, [showLeading]: true });
        const linked = iconNode(item, leading);
        const master = await linked.getMainComponentAsync();
        if (!master.remote || master.key !== key || !linked.visible ||
            JSON.stringify(dimensions) !== JSON.stringify([item.width, item.height, linked.width, linked.height])) {
          throw new Error('Icon link or row geometry changed unexpectedly at ' + item.name);
        }
        tint(linked, item.name === 'Delete candidates' ? danger : neutral);
        reports.push([item.name, master.key, item.id]);
      }
      const preferred = list => [...new Set(list)].map(key => ({ type: 'COMPONENT', key }));
      const downloadKey = iconMap['Export candidates'];
      for (const [key, defaultKey, recommended] of [
        [leading, downloadKey, Object.values(iconMap)], [inline, downloadKey, [downloadKey]],
        [trailing, trailingKey, [trailingKey]],
      ]) {
        for (const variant of set.children) {
          const icon = iconNode(variant, key);
          if (!icon) continue;
          const prior = await icon.getMainComponentAsync();
          const expectedName = defaultKey === trailingKey ? 'chevron-right' : 'download';
          if (prior.key === defaultKey || prior.parent?.name === expectedName) {
            const width = icon.width;
            const height = icon.height;
            if (prior.key !== defaultKey) icon.swapComponent(sources[defaultKey]);
            icon.componentPropertyReferences = { ...icon.componentPropertyReferences, mainComponent: key };
            if (icon.width !== width || icon.height !== height) throw new Error('Shared icon geometry changed');
            tint(icon, neutral);
          }
        }
        set.editComponentProperty(key, { defaultValue: sources[defaultKey].id, preferredValues: preferred(recommended) });
      }
      figma.commitUndo();
      return { items: reports, properties: [leading, inline, trailing] };
    };
    const args = [menuId, setId, JSON.parse(iconMapJson), trailingKey];
    console.log(JSON.stringify(await runFigmaCode('(' + edit.toString() + ')(...' + JSON.stringify(args) + ')', 70000)));
  },


  async expose_dropdown_indicator_swaps(setId, downKey, upKey) {
    const edit = async (setId, downKey, upKey) => {
      const set = await figma.getNodeByIdAsync(setId);
      if (set?.type !== 'COMPONENT_SET') throw new Error('Expected a dropdown trigger set');
      const [down, up] = await Promise.all([downKey, upKey].map(key => figma.importComponentByKeyAsync(key)));
      if (!down.remote || !up.remote || down.key !== downKey || up.key !== upKey) {
        throw new Error('Expected the published Reicon indicator variants');
      }
      const rows = set.children.map(master => {
        const input = master.findOne(node => node.name === 'Input');
        const indicator = input?.children.find(node => node.type === 'INSTANCE' && /^chevron-(down|up)$/.test(node.name));
        const vector = indicator?.findOne(node => node.type === 'VECTOR');
        const oldColor = vector?.fills?.[0]?.boundVariables?.color?.id;
        return { master, indicator, oldColor, size: [indicator?.width, indicator?.height], open: master.variantProperties.State === 'Open' };
      });
      if (rows.some(row => !row.indicator)) throw new Error('A trigger is missing an indicator');
      const controls = Object.keys(set.componentPropertyDefinitions);
      const preferredValues = [down, up].map(node => ({ type: 'COMPONENT', key: node.key }));
      const swapProperty = (name, component) => controls.find(key => key.startsWith(name + '#')) ||
        set.addComponentProperty(name, 'INSTANCE_SWAP', component.id, { preferredValues });
      const closedKey = swapProperty('Icon', down);
      const openKey = swapProperty('Open icon', up);
      const defaultColor = await figma.variables.getVariableByIdAsync('VariableID:127:10544');
      for (const item of rows) {
        const { indicator, open, size } = item;
        const source = open ? up : down;
        const token = (item.oldColor && await figma.variables.getVariableByIdAsync(item.oldColor)) || defaultColor;
        indicator.swapComponent(source);
        indicator.name = open ? 'chevron-up' : 'chevron-down';
        indicator.componentPropertyReferences = { ...indicator.componentPropertyReferences, mainComponent: open ? openKey : closedKey };
        for (const vector of indicator.findAllWithCriteria({ types: ['VECTOR'] })) {
          for (const property of ['fills', 'strokes']) {
            vector[property] = vector[property].map(paint => paint.type === 'SOLID' ?
              figma.variables.setBoundVariableForPaint(paint, 'color', token) : paint);
          }
        }
        if (Math.abs(indicator.width - size[0]) > 0.05 || Math.abs(indicator.height - size[1]) > 0.05) {
          throw new Error('Indicator resized after library swap');
        }
      }
      figma.commitUndo();
      return { count: rows.length, closedKey, openKey };
    };
    const args = [setId, downKey, upKey];
    console.log(JSON.stringify(await runFigmaCode('(' + edit.toString() + ')(...' + JSON.stringify(args) + ')', 45000)));
  },


  async apply_dropdown_border_states(setId, secondarySurfaceId, hoverTokenId) {
    const edit = async (setId, secondarySurfaceId, hoverTokenId) => {
      const get = id => figma.getNodeByIdAsync(id);
      const [set, secondary, hovered] = await Promise.all([
        get(setId), get(secondarySurfaceId), figma.variables.getVariableByIdAsync(hoverTokenId),
      ]);
      const subtleId = secondary?.strokes?.[0]?.boundVariables?.color?.id;
      const subtle = subtleId && await figma.variables.getVariableByIdAsync(subtleId);
      if (set?.type !== 'COMPONENT_SET' || subtle?.name !== 'line/subtle' || hovered?.name !== 'line/input-hover') {
        throw new Error('Expected the shared dropdown and its two existing border roles');
      }
      const hoverStates = { Placeholder: 'Hover placeholder', Selected: 'Hover', Multiple: 'Hover multiple' };
      const restStates = ['Placeholder', 'Selected', 'Multiple', 'Open', 'Disabled', 'Read only'];
      const variants = set.children.map(master => ({
        master, properties: master.variantProperties, input: master.findOne(node => node.name === 'Input'),
      }));
      const rest = variants.filter(item => item.properties.Appearance === 'Standard' && restStates.includes(item.properties.State));
      if (rest.length !== 12 || rest.some(item => item.input?.strokes.length !== 1)) throw new Error('Unexpected dropdown variants');
      const glyphDimensions = item => [item.master.width, item.master.height, item.input.width, item.input.height];
      for (const item of rest) {
        item.geometry = glyphDimensions(item);
        item.strokes = item.input.strokes;
        item.reactions = item.master.reactions.map(({ trigger, action, actions }) => ({ trigger, actions: actions ?? [action] }));
      }
      const bindStroke = (input, token) => {
        input.strokes = input.strokes.map(paint => figma.variables.setBoundVariableForPaint(paint, 'color', token));
      };
      const propertyNames = new Set(Object.keys(set.componentPropertyDefinitions));
      let cursor = 100;
      const y = Math.max(...set.children.map(n => n.y + n.height)) + 32;
      const added = [];
      const mutations = [];
      const hoverReport = [];
      const originalSize = [set.width, set.height];
      try {
        for (const item of rest) {
          const { master, properties } = item;
          mutations.push(item);
          const state = hoverStates[properties.State];
          if (state) {
            let hover = variants.find(v => v.properties.State === state && v.properties.Width === properties.Width &&
              v.properties.Appearance === 'Standard')?.master;
            if (!hover) {
              const ownText = master.findAllWithCriteria({ types: ['TEXT'] }).filter(node => !node.id.includes(';'));
              const references = ownText.map(node => Object.fromEntries(
                Object.entries(node.componentPropertyReferences ?? {}).filter(([, key]) => propertyNames.has(key))
              ));
              const clone = master.clone();
              added.push(clone);
              clone.name = 'State=' + state + ', Appearance=Standard, Width=' + properties.Width;
              set.appendChild(clone);
              const labels = clone.findAllWithCriteria({ types: ['TEXT'] }).filter(node => !node.id.includes(';'));
              if (labels.length !== references.length) throw new Error('Hover clone did not retain its text structure');
              labels.forEach((label, index) => { label.componentPropertyReferences = references[index]; });
              clone.x = cursor;
              clone.y = y;
              cursor += clone.width + 32;
              hover = clone;
            }
            const hoverInput = hover.findOne(node => node.name === 'Input');
            bindStroke(hoverInput, hovered);
            if (JSON.stringify(glyphDimensions({ master: hover, input: hoverInput })) !== JSON.stringify(item.geometry)) {
              throw new Error('Hover geometry changed for ' + master.name);
            }
            const current = item.reactions.filter(r => r.trigger.type !== 'ON_HOVER');
            await master.setReactionsAsync([...current, { trigger: { type: 'ON_HOVER' },
              actions: [{ type: 'NODE', destinationId: hover.id, navigation: 'CHANGE_TO', transition: null,
                preserveScrollPosition: false }] }]);
            if (!master.reactions.some(r => r.trigger.type === 'ON_HOVER' &&
                r.actions?.some(a => a.destinationId === hover.id))) throw new Error('Missing saved hover link');
            hoverReport.push([master.id, hover.id]);
          }
          bindStroke(item.input, subtle);
          if (JSON.stringify(glyphDimensions(item)) !== JSON.stringify(item.geometry)) throw new Error('Resting geometry changed');
        }
        if (added.length) set.resizeWithoutConstraints(Math.max(set.width, cursor + 68), Math.max(set.height, y + 179));
        figma.commitUndo();
        return { rest: rest.map(item => item.master.id), hover: hoverReport };
      } catch (error) {
        for (const item of mutations.reverse()) {
          item.input.strokes = item.strokes;
          await item.master.setReactionsAsync(item.reactions);
        }
        for (const node of added.reverse()) if (!node.removed) node.remove();
        set.resizeWithoutConstraints(...originalSize);
        throw error;
      }
    };
    const args = [setId, secondarySurfaceId, hoverTokenId];
    console.log(JSON.stringify(await runFigmaCode('(' + edit.toString() + ')(...' + JSON.stringify(args) + ')', 55000)));
  },


  async add_segmented_control_size(setId, instanceIds, height = '44') {
    const edit = async (setId, ids, height) => {
      const get = id => figma.getNodeByIdAsync(id);
      const set = await get(setId);
      const instances = await Promise.all(ids.map(get));
      if (set?.type !== 'COMPONENT_SET' || instances.some(node => node?.type !== 'INSTANCE')) {
        throw new Error('Expected a segmented control set and linked instances');
      }
      const variantMasters = set.children.map(node => ({
        node, name: node.name, options: node.variantProperties.Options,
        size: node.variantProperties.Size, dimensions: [node.width, node.height],
      }));
      if (variantMasters.some(item => !item.options)) throw new Error('Missing an Options variant');
      const before = await Promise.all(instances.map(async node => {
        const main = await node.getMainComponentAsync();
        if (main?.parent?.id !== setId) throw new Error('Unrelated instance ' + node.id);
        return { node, main, tabs: node.children.map(child => ({
          name: child.name,
          props: Object.fromEntries(Object.entries(child.componentProperties).map(([key, p]) => [key, p.value])),
          reactions: child.reactions.map(({ trigger, action, actions }) => ({ trigger, actions: actions ?? [action] })),
        })) };
      }));
      const format = (options, size) => 'Options=' + options + ', Size=' + size;
      const sizeName = 'Large';
      const large = new Map(variantMasters.filter(item => item.size === sizeName).map(item => [item.options, item.node]));
      const added = [];
      const switched = [];
      const applyTab = async (tab, saved) => {
        const changed = Object.fromEntries(Object.entries(saved.props).filter(([key, value]) => tab.componentProperties[key]?.value !== value));
        if (Object.keys(changed).length) tab.setProperties(changed);
        tab.name = saved.name;
        if (JSON.stringify(tab.reactions.map(({ trigger, action, actions }) => ({ trigger, actions: actions ?? [action] }))) !==
            JSON.stringify(saved.reactions)) await tab.setReactionsAsync(saved.reactions);
      };
      const originalSize = [set.width, set.height];
      try {
        for (const item of variantMasters.filter(item => !item.size || item.size === 'Compact')) {
          if (large.has(item.options)) continue;
          const clone = item.node.clone();
          added.push(clone);
          clone.name = format(item.options, sizeName);
          const tabHeight = height - clone.paddingTop - clone.paddingBottom;
          clone.cornerRadius = 8;
          for (const tab of clone.children) {
            if (tab.type !== 'INSTANCE') throw new Error('Expected linked Segment tab in ' + item.name);
            tab.minHeight = null;
            tab.maxHeight = null;
            tab.resize(tab.width, tabHeight);
            tab.minHeight = tabHeight;
            tab.maxHeight = tabHeight;
            tab.paddingLeft = tab.paddingRight = 12;
            tab.cornerRadius = 6;
            tab.layoutSizingHorizontal = 'HUG';
            tab.layoutSizingVertical = 'FIXED';
          }
          if (clone.height !== height) throw new Error('Large segmented control height is ' + clone.height);
          large.set(item.options, clone);
        }
        for (const item of variantMasters.filter(item => !item.size)) item.node.name = format(item.options, 'Compact');
        const newY = Math.max(...variantMasters.filter(item => item.size !== sizeName).map(item => item.node.y + item.node.height)) + 24;
        let rightEdge = set.width;
        for (const clone of added) {
          const options = [...large].find(([, value]) => value === clone)[0];
          const position = variantMasters.find(item => item.options === options);
          set.appendChild(clone);
          clone.x = position.node.x;
          clone.y = newY;
          rightEdge = Math.max(rightEdge, clone.x + clone.width + 24);
        }
        if (added.length) set.resizeWithoutConstraints(rightEdge, Math.max(set.height, newY + height + 24));
        for (const record of before) {
          const target = large.get(record.main.variantProperties.Options);
          if (!target) throw new Error('Missing large size for ' + record.main.name);
          if (record.main !== target) {
            record.node.swapComponent(target);
            switched.push(record);
          }
          for (const [index, tab] of record.node.children.entries()) await applyTab(tab, record.tabs[index]);
          record.node.layoutSizingHorizontal = 'HUG';
          record.node.layoutSizingVertical = 'HUG';
          if (record.node.height !== height) throw new Error('Placed segmented control height is ' + record.node.height);
        }
        if (variantMasters.filter(item => item.size !== sizeName).some(item =>
          item.node.height !== item.dimensions[1] || item.node.width !== item.dimensions[0])) {
          throw new Error('Compact variant geometry changed');
        }
        figma.commitUndo();
        return {
          set: set.id, variants: [...large].map(([options, node]) => [options, node.id, node.width, node.height]),
          instances: before.map(({ node }) => [node.id, node.width, node.height,
            node.children.map(tab => [tab.name, tab.height, tab.reactions.map(r => r.actions?.map(a => a.destinationId))])]),
        };
      } catch (error) {
        for (const saved of switched.reverse()) {
          saved.node.swapComponent(saved.main);
          for (const [index, tab] of saved.node.children.entries()) await applyTab(tab, saved.tabs[index]);
        }
        for (const node of added.reverse()) if (!node.removed) node.remove();
        for (const item of variantMasters) item.node.name = item.name;
        set.resizeWithoutConstraints(...originalSize);
        throw error;
      }
    };
    const args = [setId, csv(instanceIds), Number(height)];
    console.log(JSON.stringify(await runFigmaCode('(' + edit.toString() + ')(...' + JSON.stringify(args) + ')', 45000)));
  },


  async apply_chosen_hiring_toolbar(configJson, reiconDir) {
    const outlines = Object.fromEntries(['Kanban', 'Grid'].map(name => {
      const source = fs.readFileSync(path.join(reiconDir, name + '.js'), 'utf8');
      const outline = source.match(/^  O: `([^`]+)`/m)?.[1];
      if (!outline) throw new Error('Missing Reicon Outline ' + name);
      return [name, outline];
    }));
    const edit = async (config, outlines) => {
      const get = id => figma.getNodeByIdAsync(id);
      const [preview, board, table, moreMenu, segmentSet, catalog, searchMaster, groupLabel, searchGlyph] =
        await Promise.all(config.ids.map(get));
      if ([preview, board, table, moreMenu].some(node => node?.type !== 'FRAME') ||
          segmentSet?.type !== 'COMPONENT_SET' || catalog?.type !== 'SECTION') {
        throw new Error('Expected the chosen preview and matching Hiring toolbars');
      }
      const groupRows = ['Filters', 'Add candidate', 'Delete candidates'].map(name =>
        moreMenu.children.find(node => node.name === name));
      const headingGroup = preview.children.find(node => node.name === 'Heading and view');
      const toolsGroup = preview.children.find(node => node.name === 'Toolbar controls');
      const moreSource = toolsGroup.children.find(node => node.name === 'More');
      const viewSource = headingGroup.children.find(node => node.name === 'Candidate view');
      const searchSource = toolsGroup.children.find(node => node.name === 'Search candidates');
      const actual = [board, table].map(row => ({
        row, view: row.children.find(node => node.name === 'Candidate view'),
        search: row.children.find(node => node.name === 'Search candidates'),
        left: row.children.find(node => node.name === 'Candidate count and actions'),
      }));
      if (!moreSource || !viewSource || !searchSource || groupRows.some(node => !node) ||
          actual.some(item => !item.view || !item.search)) throw new Error('Unexpected control names on the canvas');
      await figma.loadFontAsync(groupLabel.fontName);
      const authLabel = actual[1].left.children.find(node => node.type === 'TEXT');
      await figma.loadFontAsync(authLabel.fontName);
      const color = await figma.variables.getVariableByIdAsync('VariableID:127:10544');
      const fill = (node, variable) => [figma.variables.setBoundVariableForPaint(
        { type: 'SOLID', color: variable.resolveForConsumer(node).value }, 'color', variable
      )];
      const glyph = (name, asset) => {
        const existing = catalog.children.find(node => node.name === name && node.type === 'COMPONENT');
        if (existing) return existing;
        const master = figma.createComponent();
        master.name = name;
        master.description = 'Reicon Outline · ' + asset;
        master.resize(24, 24);
        master.fills = [];
        const bottom = Math.max(...catalog.children.map(node => node.y + node.height));
        catalog.appendChild(master);
        master.x = 48;
        master.y = bottom + 16;
        const artwork = figma.createNodeFromSvg(
          '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
          outlines[asset].replace(/currentColor/g, '#000000') + '</svg>'
        );
        master.appendChild(artwork);
        artwork.name = 'Reicon Outline';
        for (const vector of artwork.findAllWithCriteria({ types: ['VECTOR'] })) vector.fills = fill(vector, color);
        return master;
      };
      const boardGlyph = glyph('kanban', 'Kanban');
      const tableGlyph = glyph('grid', 'Grid');
      const propertyKey = name => Object.keys(segmentSet.componentPropertyDefinitions).find(key => key.startsWith(name + '#'));
      const showLabel = propertyKey('Show label') || segmentSet.addComponentProperty('Show label', 'BOOLEAN', true);
      const showIcon = propertyKey('Show icon') || segmentSet.addComponentProperty('Show icon', 'BOOLEAN', false);
      const iconKey = propertyKey('Icon') || segmentSet.addComponentProperty('Icon', 'INSTANCE_SWAP', boardGlyph.id, {
        preferredValues: [boardGlyph, tableGlyph].map(icon => ({ type: 'COMPONENT', key: icon.key })),
      });
      for (const state of segmentSet.children) {
        const label = state.children.find(node => node.type === 'TEXT');
        label.componentPropertyReferences = { ...label.componentPropertyReferences, visible: showLabel };
        if (state.children.some(node => node.componentPropertyReferences?.mainComponent === iconKey)) continue;
        const icon = boardGlyph.createInstance();
        state.insertChild(0, icon);
        icon.name = 'View icon';
        icon.rescale(16 / 24);
        icon.componentPropertyReferences = { visible: showIcon, mainComponent: iconKey };
        icon.visible = false;
      }
      for (const view of [viewSource, ...actual.map(item => item.view)]) {
        const saved = view.children.map(child => JSON.stringify(child.reactions));
        for (const [index, child] of view.children.entries()) {
          child.setProperties({ [showLabel]: false, [showIcon]: true, [iconKey]: index ? tableGlyph.id : boardGlyph.id });
        }
        if (view.children.some((child, index) =>
          !child.findOne(node => node.type === 'INSTANCE' && node.componentPropertyReferences?.mainComponent === iconKey)?.visible || JSON.stringify(child.reactions) !== saved[index]
        )) throw new Error('Segment icon or saved navigation changed unexpectedly');
      }
      const iconSearch = parent => {
        const search = searchMaster.createInstance();
        parent.appendChild(search);
        search.name = 'Search candidates';
        search.setProperties({ 'Icon#129:1740': searchGlyph.id });
        return search;
      };
      for (const [index, title] of ['Search & filters', 'Candidate actions', 'Danger zone'].entries()) {
        const label = groupLabel.clone();
        const wrapper = figma.createFrame();
        moreMenu.insertChild(moreMenu.children.indexOf(groupRows[index]), wrapper);
        wrapper.name = title + ' heading';
        wrapper.fills = [];
        wrapper.layoutMode = 'HORIZONTAL';
        wrapper.paddingLeft = 8;
        wrapper.paddingTop = 4;
        wrapper.appendChild(label);
        label.characters = title;
        label.name = title;
        wrapper.layoutSizingHorizontal = 'FILL';
        wrapper.layoutSizingVertical = 'HUG';
      }
      const menuSlot = moreMenu.parent;
      menuSlot.resize(menuSlot.width, moreMenu.height);
      moreMenu.x = menuSlot.width - moreMenu.width;
      moreMenu.y = 0;
      const sampleSearch = iconSearch(toolsGroup);
      toolsGroup.insertChild(0, sampleSearch);
      searchSource.remove();

      const results = [];
      for (const { row, view, search, left } of actual) {
        const old = row.children.filter(node => node !== view && node !== left &&
          !['Candidates', 'Toolbar spacing'].includes(node.name));
        const searchField = search.clone();
        const newSearch = iconSearch(row);
        const more = moreSource.clone();
        row.appendChild(more);
        more.name = 'More';
        if (left) {
          const count = left.children.find(node => node.type === 'INSTANCE' && node.componentProperties['Label#136:232']);
          const countLabel = count?.componentProperties['Label#136:232'].value;
          if (countLabel) authLabel.characters += ' (' + countLabel + ')';
          for (const child of [...left.children]) if (child !== authLabel) child.remove();
          left.appendChild(view);
        } else {
          row.insertChild(1, view);
        }
        for (const node of old) node.remove();
        searchField.visible = false;
        searchField.name = 'Candidate search field · source';
        row.appendChild(searchField);
        row.itemSpacing = 12;
        results.push({ row: row.id, view: view.id, more: more.id, search: newSearch.id, field: searchField.id });
      }
      figma.commitUndo();
      return { menu: moreMenu.id, sample: preview.id, toolbars: results };
    };
    const args = [JSON.parse(configJson), outlines];
    console.log(JSON.stringify(await runFigmaCode('(' + edit.toString() + ')(...' + JSON.stringify(args) + ')', 50000)));
  },


  async finish_hiring_toolbar_popovers(configJson, reiconDir) {
    const names = ['Kanban', 'Grid9'];
    const paths = names.map(name => {
      const source = fs.readFileSync(path.join(reiconDir, name + '.js'), 'utf8');
      const outline = source.match(/^  O: `([^`]+)`/m)?.[1];
      if (!outline) throw new Error('Missing exact Reicon artwork: ' + name);
      return outline;
    });
    const edit = async (config, paths) => {
      const get = id => figma.getNodeByIdAsync(id);
      const [menu, reference, ...glyphs] = await Promise.all([config.menu, config.anchor, ...config.glyphs].map(get));
      const controls = await Promise.all(config.screens.map(async item => ({
        screen: await get(item.screen), more: await get(item.more),
        search: await get(item.search), field: await get(item.field),
      })));
      if (!menu || !reference || glyphs.some(node => node?.type !== 'COMPONENT') ||
          controls.some(item => !item.screen || !item.more || !item.search || !item.field)) {
        throw new Error('Expected the latest Hiring toolbar controls and glyphs');
      }
      if (controls.some(item => [item.more, item.search].some(node => node.reactions.some(r => r.trigger.type === 'ON_CLICK')))) {
        throw new Error('A toolbar already has an open action. Verify the existing destinations.');
      }
      const color = await figma.variables.getVariableByIdAsync('VariableID:127:10544');
      const built = [];
      for (const [index, glyph] of glyphs.entries()) {
        const existing = [...glyph.children];
        const importFrame = figma.createNodeFromSvg(
          '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none">' +
          paths[index].replace(/currentColor/g, '#000000') + '</svg>'
        );
        glyph.appendChild(importFrame);
        importFrame.name = 'Reicon Outline';
        for (const vector of importFrame.findAllWithCriteria({ types: ['VECTOR'] })) {
          for (const property of ['fills', 'strokes']) {
            vector[property] = vector[property].map(paint => paint.type === 'SOLID' ?
              figma.variables.setBoundVariableForPaint(paint, 'color', color) : paint);
          }
        }
        importFrame.constraints = { horizontal: 'SCALE', vertical: 'SCALE' };
        glyph.name = index ? 'grid-9' : 'kanban';
        glyph.description = 'Reicon Outline · ' + (index ? 'Grid9' : 'Kanban');
        for (const old of existing) old.remove();
      }
      const shelf = figma.createSection();
      shelf.name = 'Hiring · Toolbar popovers';
      shelf.x = reference.x + reference.width + 160;
      shelf.y = reference.y;
      const click = action => ({ trigger: { type: 'ON_CLICK' }, actions: [action] });
      const maxWidth = Math.max(...controls.map(item => item.screen.width));
      const wired = [];
      let y = 100;
      try {
        for (const { screen, more, search, field } of controls) {
          for (const [index, trigger] of [more, search].entries()) {
            const overlay = figma.createFrame();
            shelf.appendChild(overlay);
            overlay.name = screen.name + (index ? ' · Search' : ' · More');
            overlay.fills = [];
            overlay.resize(screen.width, screen.height);
            overlay.x = 100 + index * (maxWidth + 100);
            overlay.y = y;
            const backdrop = figma.createRectangle();
            overlay.appendChild(backdrop);
            backdrop.resize(overlay.width, overlay.height);
            backdrop.fills = [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 0 }];
            backdrop.name = 'Click outside to dismiss';
            await backdrop.setReactionsAsync([click({ type: 'CLOSE' })]);
            let panel;
            if (index) {
              panel = figma.createFrame();
              overlay.appendChild(panel);
              panel.name = 'Candidate search';
              panel.layoutMode = 'VERTICAL';
              panel.cornerRadius = menu.cornerRadius;
              panel.fills = menu.fills;
              panel.strokes = menu.strokes;
              panel.strokeAlign = 'INSIDE';
              panel.paddingLeft = panel.paddingRight = 12;
              panel.paddingTop = panel.paddingBottom = 8;
              const input = field.clone();
              panel.appendChild(input);
              input.name = 'Search candidates by name';
              input.visible = true;
              panel.primaryAxisSizingMode = panel.counterAxisSizingMode = 'AUTO';
            } else {
              panel = menu.clone();
              overlay.appendChild(panel);
            }
            const bounds = trigger.absoluteBoundingBox;
            const root = screen.absoluteBoundingBox;
            panel.x = bounds.x - root.x + trigger.width - panel.width;
            panel.y = bounds.y - root.y + trigger.height + 8;
            if (panel.x < 0 || panel.x + panel.width > overlay.width) throw new Error('Popover extends beyond its Hiring screen');
            const previous = [...trigger.reactions];
            await trigger.setReactionsAsync([...previous, click({
              type: 'NODE', destinationId: overlay.id, navigation: 'OVERLAY',
              transition: null, preserveScrollPosition: false,
            })]);
            wired.push({ trigger, previous });
            if (!trigger.reactions.some(r => r.actions?.some(a => a.destinationId === overlay.id))) {
              throw new Error('Popover click did not persist');
            }
            built.push([trigger.id, overlay.id, panel.id]);
          }
          y += screen.height + 100;
        }
        shelf.resizeWithoutConstraints(maxWidth * 2 + 300, y);
        figma.commitUndo();
        return { section: shelf.id, built };
      } catch (error) {
        for (const { trigger, previous } of wired.reverse()) await trigger.setReactionsAsync(previous);
        shelf.remove();
        throw error;
      }
    };
    const args = [JSON.parse(configJson), paths];
    console.log(JSON.stringify(await runFigmaCode('(' + edit.toString() + ')(...' + JSON.stringify(args) + ')', 50000)));
  },


  async explore_hiring_toolbar_action_layouts(boardId, sourceId) {
    const build = async (boardId, sourceId) => {
      const get = id => figma.getNodeByIdAsync(id);
      const [board, source, primary, secondary, option, destructive, surface, pageColor] = await Promise.all([
        get(boardId), get(sourceId), get('128:10614'), get('128:10646'), get('136:19535'),
        get('136:19558'), get('215:83574'), figma.variables.getVariableByIdAsync('VariableID:127:10539'),
      ]);
      const destination = board?.parent;
      const components = Object.fromEntries(source?.children.map(node => [node.name, node]) ?? []);
      if (destination?.type !== 'SECTION' || source?.layoutMode !== 'HORIZONTAL' ||
          !components.Candidates || !components['Search candidates'] || !components['Candidate view'] ||
          !components['Candidate actions'] || !surface || !pageColor) throw new Error('Expected Hiring toolbar and shared components');
      const sourceTitle = components.Candidates;
      await figma.loadFontAsync(sourceTitle.fontName);
      const padding = (frame, vertical, horizontal = vertical) => {
        frame.paddingTop = frame.paddingBottom = vertical;
        frame.paddingLeft = frame.paddingRight = horizontal;
      };
      const fit = (frame, width = 'HUG') => {
        frame.layoutSizingHorizontal = width;
        frame.layoutSizingVertical = 'HUG';
      };
      const group = (parent, name, direction, gap) => {
        const frame = figma.createFrame();
        frame.name = name;
        frame.layoutMode = direction;
        frame.counterAxisAlignItems = direction === 'HORIZONTAL' ? 'CENTER' : 'MIN';
        frame.itemSpacing = gap;
        frame.fills = [];
        parent.appendChild(frame);
        fit(frame);
        return frame;
      };
      const label = (frame, name, style = 'heading') => {
        const text = sourceTitle.clone();
        frame.appendChild(text);
        text.name = name;
        text.characters = name;
        text.fontSize = style === 'section' ? 16 : (style === 'compact' ? 14 : sourceTitle.fontSize);
        text.textAutoResize = 'WIDTH_AND_HEIGHT';
        return text;
      };
      const clone = (sourceNode, frame, name) => {
        const item = sourceNode.clone();
        frame.appendChild(item);
        if (name) item.name = name;
        return item;
      };
      const trigger = (frame, name, kind = 'secondary', chevron = true) => {
        const item = kind === 'link' ? clone(components['Candidate actions'], frame, name) :
          (kind === 'primary' ? primary : secondary).createInstance();
        if (kind !== 'link') frame.appendChild(item);
        item.name = name;
        item.setProperties({ 'Label#128:65': name, 'Show icon#128:56': chevron });
        if (chevron) item.setProperties({ 'Icon#128:1387': components['Candidate actions'].componentProperties['Icon#128:1387'].value });
        item.layoutSizingHorizontal = 'HUG';
        return item;
      };
      const search = (parent, width = 192) => {
        const field = clone(components['Search candidates'], parent);
        field.setProperties({ 'Placeholder#150:10': 'Search candidates' });
        field.resize(width, field.height);
        return field;
      };
      const view = parent => clone(components['Candidate view'], parent);
      const paintPage = frame => {
        frame.fills = [figma.variables.setBoundVariableForPaint({
          type: 'SOLID', color: pageColor.resolveForConsumer(frame).value,
        }, 'color', pageColor)];
      };
      const actionItems = ['Add candidate', 'Bulk actions', 'Export candidates', 'Notify people', 'Delete candidates'];
      const toolItems = ['Filters', 'Search with AI'];
      const required = [...actionItems, ...toolItems, 'Search candidates', 'Board', 'Table'];
      const separator = parent => {
        const line = figma.createRectangle();
        line.name = 'Menu divider';
        parent.appendChild(line);
        line.resize(1, 1);
        line.fills = surface.strokes;
        line.layoutSizingHorizontal = 'FILL';
      };
      const menuItem = (parent, text) => {
        const item = (text === 'Delete candidates' ? destructive : option).createInstance();
        parent.appendChild(item);
        item.name = text;
        item.setProperties({ 'Label#136:268': text, 'Destructive label#136:286': text, 'Show shortcut#136:280': false,
          'Show supporting text#213:6383': false, 'Show selection check#151:430': false });
        item.layoutSizingHorizontal = 'FILL';
        return item;
      };
      const pane = (parent, name, width, rounded = surface.cornerRadius) => {
        const n = group(parent, name, 'VERTICAL', 4);
        n.fills = surface.fills;
        n.strokes = surface.strokes;
        n.strokeAlign = 'INSIDE';
        n.strokeWeight = surface.strokeWeight;
        n.cornerRadius = rounded;
        n.resize(width, 12);
        n.layoutSizingHorizontal = 'FIXED';
        padding(n, 8);
        return n;
      };
      const menu = (parent, name, width, parts) => {
        const n = pane(parent, name, width);
        for (const [index, part] of parts.entries()) {
          if (index) separator(n);
          for (const title of part) menuItem(n, title);
        }
        return n;
      };
      const placements = [];
      const popovers = (card, anchors) => {
        const slot = group(card, 'Expanded controls', 'VERTICAL', 0);
        slot.layoutMode = 'NONE';
        slot.layoutSizingHorizontal = 'FILL';
        let height = 0;
        for (const { panel, anchor, align } of anchors) {
          slot.appendChild(panel);
          panel.layoutSizingVertical = 'HUG';

          height = Math.max(height, panel.height);
        }
        slot.resize(slot.width, height);
        placements.push({ slot, anchors });
      };
      const review = group(destination, 'Hiring · Candidates toolbar options', 'VERTICAL', 16);
      try {
        review.resize(1504, 100);
        review.layoutSizingHorizontal = 'FIXED';
        padding(review, 24);
        review.cornerRadius = 16;
        paintPage(review);
        label(review, 'Candidates toolbar options');
        const cardRows = [group(review, 'Toolbar options · first pair', 'HORIZONTAL', 16)];
        const cards = [];
        const card = (name, index) => {
          if (index === 2) cardRows.push(group(review, 'Toolbar options · second pair', 'HORIZONTAL', 16));
          const band = cardRows.at(-1);
          band.layoutSizingHorizontal = 'FILL';
          band.counterAxisAlignItems = 'MIN';
          const frame = pane(band, name, 720, 12);
          frame.layoutSizingHorizontal = 'FILL';
          frame.layoutSizingVertical = 'HUG';
          frame.itemSpacing = 12;
          padding(frame, 16);
          label(frame, name, 'section');
          cards.push(frame);
          return frame;
        };
        const toolbar = frame => {
          const row = group(frame, 'Candidates heading and controls', 'HORIZONTAL', 12);
          row.layoutSizingHorizontal = 'FILL';
          row.primaryAxisAlignItems = 'SPACE_BETWEEN';
          const left = group(row, 'Heading and view', 'HORIZONTAL', 12);
          const right = group(row, 'Toolbar controls', 'HORIZONTAL', 8);
          label(left, sourceTitle.characters);
          return { left, right };
        };

        const first = card('Search + one overflow menu', 0);
        const a = toolbar(first);
        view(a.left);
        search(a.right);
        const more = trigger(a.right, 'More');
        const all = menu(first, 'More · open', 232, [toolItems, actionItems.slice(0, -1), ['Delete candidates']]);
        popovers(first, [{ panel: all, anchor: more, align: 'right' }]);

        const second = card('Find candidates popover', 1);
        const b = toolbar(second);
        const actions = trigger(b.left, 'Actions', 'link');
        const find = trigger(b.right, 'Find candidates');
        view(b.right);
        const actionsList = menu(second, 'Actions · open', 228, [actionItems.slice(0, -1), ['Delete candidates']]);
        const findPane = pane(second, 'Find candidates · open', 260);
        search(findPane, 234);
        for (const title of toolItems) menuItem(findPane, title);
        popovers(second, [{ panel: actionsList, anchor: actions }, { panel: findPane, anchor: find, align: 'left' }]);

        const third = card('Dedicated search strip', 2);
        const c = toolbar(third);
        trigger(c.right, 'Add candidate', 'primary', false);
        const secondaryActions = trigger(c.right, 'Actions', 'link');
        const strip = group(third, 'Candidate discovery strip', 'HORIZONTAL', 8);
        strip.layoutSizingHorizontal = 'FILL';
        strip.primaryAxisAlignItems = 'SPACE_BETWEEN';
        strip.cornerRadius = 8;
        padding(strip, 4, 12);
        paintPage(strip);
        const discovery = group(strip, 'Search and filters', 'HORIZONTAL', 12);
        search(discovery);
        trigger(discovery, 'Filters', 'link', false);
        trigger(discovery, 'Search with AI', 'link', false);
        view(strip);
        const rest = menu(third, 'Actions · open', 228, [actionItems.slice(1, -1), ['Delete candidates']]);
        popovers(third, [{ panel: rest, anchor: secondaryActions, align: 'right' }]);

        const fourth = card('Right-side management panel', 3);
        const d = toolbar(fourth);
        view(d.left);
        search(d.right);
        const manage = trigger(d.right, 'Manage', 'secondary', false);
        const drawer = pane(fourth, 'Manage candidates · open', 280);
        label(drawer, 'Manage candidates', 'section');
        trigger(drawer, 'Add candidate', 'primary', false);
        separator(drawer);
        for (const title of toolItems) menuItem(drawer, title);
        separator(drawer);
        for (const title of actionItems.slice(1)) menuItem(drawer, title);
        popovers(fourth, [{ panel: drawer, anchor: manage, align: 'right' }]);

        for (const { slot, anchors } of placements) {
          for (const { panel, anchor, align } of anchors) {
            const offset = anchor.absoluteBoundingBox.x - slot.absoluteBoundingBox.x +
              (align === 'right' ? anchor.width - panel.width : 0);
            panel.x = Math.max(0, Math.min(slot.width - panel.width, offset));
            panel.y = 0;
          }
        }
        const reports = cards.map(frame => {
          const labels = frame.findAllWithCriteria({ types: ['TEXT'] }).filter(node => node.visible).map(node => node.characters);
          const missing = required.filter(title => !labels.includes(title));
          if (missing.length) throw new Error(frame.name + ' missing ' + missing.join(', '));
          return { name: frame.name, id: frame.id, size: [frame.width, frame.height] };
        });
        figma.commitUndo();
        return { id: review.id, cards: reports };
      } catch (error) {
        review.remove();
        throw error;
      }
    };
    const args = [boardId, sourceId];
    const result = await runFigmaCode('(' + build.toString() + ')(...' + JSON.stringify(args) + ')', 55000);
    console.log(JSON.stringify(result));
  },


  async explore_candidate_toolbar(id, outputPath = '') {
    const build = async sourceId => {
      const source = await figma.getNodeByIdAsync(sourceId);
      if (source?.type !== 'FRAME' || source.layoutMode !== 'HORIZONTAL') throw Error('Select the Candidates toolbar');
      const screen = source.parent.parent.parent.parent;
      const destination = screen.parent;
      if (destination?.type !== 'SECTION') throw Error('Expected the hiring template section');
      const titleSource = source.children[0].children.find(node => node.type === 'TEXT');
      const plain = await figma.getNodeByIdAsync('127:12730');
      const menuMaster = await figma.getNodeByIdAsync('215:81619');
      const semantic = await figma.variables.getVariableCollectionByIdAsync('VariableCollectionId:127:10538');
      const pageColor = await figma.variables.getVariableByIdAsync('VariableID:127:10539');
      const panelColor = await figma.variables.getVariableByIdAsync('VariableID:127:10540');
      await figma.loadFontAsync(titleSource.fontName);
      const remove = node => node.remove();
      const box = (name, layout = 'VERTICAL') => {
        const n = figma.createFrame();
        n.name = name;
        n.layoutMode = layout;
        n.fills = [];
        return n;
      };
      const paint = (node, color) => {
        node.fills = [figma.variables.setBoundVariableForPaint({
          type: 'SOLID', color: color.resolveForConsumer(node).value
        }, 'color', color)];
      };
      const padding = (node, value) => {
        node.paddingTop = node.paddingRight = node.paddingBottom = node.paddingLeft = value;
      };
      const addText = (frame, text) => {
        const label = titleSource.clone();
        frame.appendChild(label);
        label.characters = text;
        return label;
      };
      const review = box('Candidates toolbar explorations');
      try {
        destination.appendChild(review);
        review.x = screen.x;
        review.y = Math.max(...destination.children.filter(node => node !== review &&
          node.x < screen.x + 1642 && node.x + node.width > screen.x).map(node => node.y + node.height)) + 96;
        review.setExplicitVariableModeForCollection(semantic, semantic.modes.find(mode => mode.name === 'Light').modeId);
        review.resize(source.width + 80, 100);
        padding(review, 24);
        review.itemSpacing = 16;
        paint(review, pageColor);
        const card = name => {
          const n = box(name);
          review.appendChild(n);
          n.layoutSizingHorizontal = 'FILL';
          n.layoutSizingVertical = 'HUG';
          n.itemSpacing = 8;
          n.cornerRadius = 8;
          padding(n, 16);
          paint(n, panelColor);
          addText(n, name);
          const row = source.clone();
          n.appendChild(row);
          row.layoutSizingHorizontal = 'FILL';
          return [n, row];
        };
        const controls = row => Object.fromEntries(row.children.map(n => [n.name, n]));
        const linkStyle = (button, label) => {
          button.setProperties({ Appearance: 'Text link', State: 'Default', 'Label#128:65': label });
          button.layoutSizingHorizontal = 'HUG';
        };
        const showMenu = (cardFrame, anchor, entries) => {
          const holder = box(anchor.name + ' · Open');
          cardFrame.appendChild(holder);
          holder.layoutMode = 'NONE';
          holder.layoutSizingHorizontal = 'FILL';
          const menu = menuMaster.createInstance();
          holder.appendChild(menu);
          menu.setProperties({ 'Show title#215:243': false, 'Show footer note#215:246': false,
            'Show actions#215:249': false, 'Show filters#215:252': false });
          const groupLabel = menu.children[0].children.find(node => node.name === 'Group label');
          if (groupLabel) groupLabel.visible = false;
          for (const [i, option] of menu.children[0].children.filter(x => x.type === 'INSTANCE').entries()) {
            const entry = entries[i];
            option.visible = !!entry;
            if (!entry) continue;
            option.name = entry.label;
            option.setProperties({
              'Label#136:268': entry.label,
              'Show shortcut#136:280': false,
              'Show selection check#151:430': false,
              State: 'Default',
              'Show leading icon#136:262': !!entry.icon,
              ...(entry.icon ? { 'Leading icon#151:422': entry.icon } : {})
            });
          }
          menu.x = Math.max(0, Math.min(anchor.x, holder.width - menu.width));
          menu.y = 0;
          holder.resize(holder.width, menu.height + 2);
          return menu;
        };
        const asIcon = (row, original, name, glyph) => {
          const icon = plain.createInstance();
          row.insertChild(row.children.indexOf(original), icon);
          icon.name = name;
          icon.setProperties({ 'Icon#129:1740': glyph });
          original.remove();
          return icon;
        };
        const result = [];
        const [, baseline] = card('Current toolbar');
        result.push({name:'Current toolbar',id:baseline.id});

        const [, quiet] = card('Quiet direct controls');
        const q = controls(quiet);
        linkStyle(q.Filters, 'Filters');
        linkStyle(q['Search with AI'], 'Search with AI');
        remove(q['Metadata divider']);
        result.push({name:'Quiet direct controls',id:quiet.id});

        const [searchCard, search] = card('One search entry point');
        const a = controls(search);
        const launcher = a['Candidate count and actions'].children.find(n => n.name === 'Candidate actions').clone();
        search.insertChild(search.children.indexOf(a['Search candidates']), launcher);
        launcher.name = 'Search';
        launcher.setProperties({ 'Label#128:65': 'Search' });
        remove(a['Search candidates']);
        remove(a['Search with AI']);
        remove(a['Metadata divider']);
        const searchMenu = showMenu(searchCard, launcher, [
          {label:'Search candidates by name',icon:'282:107229'},
          {label:'Search with AI',icon:'286:156309'}
        ]);
        result.push({name:'One search entry point',id:search.id,menu:searchMenu.id});

        const [toolsCard, toolsRow] = card('Search first with a Tools menu');
        const t = controls(toolsRow);
        const menuTrigger = t['Candidate count and actions'].children.find(n => n.name === 'Candidate actions').clone();
        toolsRow.insertChild(toolsRow.children.indexOf(t.Filters), menuTrigger);
        menuTrigger.name = 'Tools';
        menuTrigger.setProperties({ 'Label#128:65': 'Tools' });
        remove(t.Filters);
        remove(t['Search with AI']);
        remove(t['Metadata divider']);
        const toolsMenu = showMenu(toolsCard, menuTrigger, [
          {label:'Filters',icon:'282:114275'},
          {label:'Search with AI',icon:'286:156309'}
        ]);
        result.push({name:'Search first with a Tools menu',id:toolsRow.id,menu:toolsMenu.id});

        const [, compact] = card('Compact icon actions');
        const c = controls(compact);
        remove(c['Metadata divider']);
        const layout = box('Candidate tools', 'HORIZONTAL');
        compact.insertChild(compact.children.indexOf(c.Filters), layout);
        layout.counterAxisAlignItems = 'CENTER';
        layout.itemSpacing = 4;
        const filter = asIcon(compact, c.Filters, 'Filters', '282:114275');
        const ai = asIcon(compact, c['Search with AI'], 'Search with AI', '286:156309');
        layout.appendChild(filter);
        layout.appendChild(ai);
        layout.layoutSizingHorizontal = 'HUG';
        layout.layoutSizingVertical = 'HUG';
        compact.insertChild(1, c['Candidate view']);
        result.push({name:'Compact icon actions',id:compact.id});

        if (result.length !== 5 || review.children.length !== 5) throw Error('Expected the baseline and four alternatives');
        const extent = review.y + review.height;
        if (extent + 100 > destination.height) destination.resizeWithoutConstraints(destination.width, extent + 100);
        figma.currentPage.selection = [review];
        figma.viewport.scrollAndZoomIntoView([review]);
        const png = figma.base64Encode(await review.exportAsync({format:'PNG',constraint:{type:'SCALE',value:0.85}}));
        figma.commitUndo();
        return {id:review.id,width:review.width,height:review.height,result,png};
      } catch (error) {
        if (!review.removed) review.remove();
        throw error;
      }
    };
    const result = await runFigmaCode('(' + build.toString() + ')(' + JSON.stringify(id) + ')', 60000);
    if (outputPath) fs.writeFileSync(outputPath, Buffer.from(result.png, 'base64'));
    delete result.png;
    console.log(JSON.stringify(result));
  },
  async place_breadcrumb_trail(variantId, placeholderIds, ...labels) {
    const place = async (masterId, ids, trail) => {
      const master = await figma.getNodeByIdAsync(masterId);
      if (master?.type !== 'COMPONENT' || master.remote || master.parent?.name !== 'Molecules/Breadcrumbs') {
        throw new Error('Expected a local Breadcrumbs variant');
      }
      const placeholders = await Promise.all(ids.map(id => figma.getNodeByIdAsync(id)));
      if (placeholders.some(node => node?.type !== 'TEXT' || node.parent?.layoutMode !== 'VERTICAL')) {
        throw new Error('Expected a standalone text placeholder in each header');
      }
      const configured = [];
      try {
        for (const old of placeholders) {
          const parent = old.parent;
          const trailInstance = master.createInstance();
          configured.push({ old, trailInstance });
          parent.insertChild(parent.children.indexOf(old), trailInstance);
          trailInstance.name = 'Breadcrumbs';
          trailInstance.layoutSizingHorizontal = 'HUG';
          trailInstance.layoutSizingVertical = 'HUG';
          const propertyKey = (node, name) => Object.keys(node.componentProperties)
            .find(key => key.startsWith(name + '#') && node.componentProperties[key].type === 'TEXT');
          const links = trailInstance.children.filter(node => node.type === 'INSTANCE' && propertyKey(node, 'Label'));
          const current = propertyKey(trailInstance, 'Current page');
          if (!current || links.length !== trail.length - 1) throw new Error('Breadcrumb depth differs from the variant');
          for (const [i, link] of links.entries()) link.setProperties({ [propertyKey(link, 'Label')]: trail[i] });
          trailInstance.setProperties({ [current]: trail.at(-1) });
          const rendered = trailInstance.children.flatMap(node => {
            if (node.type === 'TEXT') return [node.characters];
            if (links.includes(node)) {
              return [node.findOne(child => child.type === 'TEXT' && child.visible)?.characters];
            }
            return [];
          });
          if (JSON.stringify(rendered) !== JSON.stringify(trail) ||
            (await trailInstance.getMainComponentAsync())?.id !== master.id) {
            throw new Error('The rendered trail or source did not match');
          }
        }
      } catch (error) {
        for (const { trailInstance } of configured) trailInstance.remove();
        throw error;
      }
      for (const { old } of configured) old.remove();
      figma.commitUndo();
      return configured.map(({ trailInstance }) => ({
        id: trailInstance.id, parent: trailInstance.parent.id,
        x: trailInstance.x, y: trailInstance.y, width: trailInstance.width, height: trailInstance.height, trail
      }));
    };
    const result = await runFigmaCode(
      '(' + place.toString() + ')(...' + JSON.stringify([variantId, csv(placeholderIds), labels]) + ')', 30000
    );
    console.log(JSON.stringify(result));
  },
  async integrate_navigation_rail_utilities(railSetId, utilityId, outputPath, action = 'preview', baselinePath = '') {
    const baseline = baselinePath ? JSON.parse(fs.readFileSync(baselinePath, 'utf8')).snapshots : null;
    const integrate = async (setId, sourceId, apply, previous) => {
      const [set, source] = await Promise.all([figma.getNodeByIdAsync(setId), figma.getNodeByIdAsync(sourceId)]);
      if (set?.type !== 'COMPONENT_SET' || source?.type !== 'COMPONENT') {
        throw new Error('Expected the Navigation rail set and its utility component');
      }
      const toggle = Object.keys(set.componentPropertyDefinitions).find(key => key.startsWith('Show utility navigation#'));
      if (!toggle && !previous) throw new Error('The legacy utility visibility property is missing');
      const vertical = set.children.filter(node => node.variantProperties.Orientation === 'Vertical');
      const horizontal = set.children.filter(node => node.variantProperties.Orientation === 'Horizontal');
      const groupIn = rail => rail.children.find(node => node.name === 'Navigation utilities' ||
        (toggle && node.componentPropertyReferences?.visible === toggle));
      const values = node => Object.fromEntries(Object.entries(node.componentProperties)
        .filter(([key]) => key !== toggle).map(([key, property]) => [key, property.value]));
      const reactions = node => node.reactions.map(({ trigger, actions, action }) => ({ trigger, actions: actions || [action] }));
      const utilityButtons = group => group.children.filter(node => node.type === 'INSTANCE');
      const describe = async group => await Promise.all(utilityButtons(group).map(async button => ({
        name: button.name,
        master: (await button.getMainComponentAsync())?.id,
        width: button.width,
        height: button.height,
        values: values(button),
        reactions: reactions(button)
      })));
      const json = value => JSON.stringify(value);
      const snapshots = previous || [];
      for (const master of previous ? [] : set.children) {
        const placed = await master.getInstancesAsync();
        for (const rail of placed) {
          const group = groupIn(rail);
          snapshots.push({
            id: rail.id,
            orientation: master.variantProperties.Orientation,
            master: master.id,
            properties: values(rail),
            rootReactions: reactions(rail),
            controls: group ? await describe(group) : null
          });
        }
      }
      const uses = await source.getInstancesAsync();
      const legacy = [];
      for (const master of vertical) {
        const group = groupIn(master);
        if (group?.type === 'FRAME' && previous) continue;
        if (group?.type !== 'INSTANCE' || (await group.getMainComponentAsync())?.id !== sourceId) {
          throw new Error('The vertical main component has a different utility source: ' + master.name);
        }
        legacy.push({ master, group });
      }
      const sourceStatus = await source.getPublishStatusAsync();
      if (horizontal.some(groupIn) || uses.some(node => !node.id.startsWith('I') && !legacy.some(item => item.group.id === node.id))) {
        throw new Error('The utility component has a use outside the vertical rail');
      }
      if (!apply) {
        const testInstance = source.createInstance();
        const detached = testInstance.detachInstance();
        try {
          if (json(await describe(detached)) !== json(await describe(source))) {
            throw new Error('A frame would change the linked utility controls');
          }
        } finally {
          detached.remove();
        }
        return { vertical: vertical.length, horizontal: horizontal.length, snapshots, sourceStatus };
      }

      for (const { master, group } of legacy) {
        const frame = group.detachInstance();
        frame.name = 'Navigation utilities';
        frame.componentPropertyReferences = {};
        frame.visible = true;
        frame.layoutSizingHorizontal = 'HUG';
        frame.layoutSizingVertical = 'HUG';
      }
      for (const master of vertical) {
        master.maxHeight = null;
        master.itemSpacing = 12;
        master.minHeight = master.children[0].height + groupIn(master).height + master.itemSpacing;
      }
      if (toggle) set.deleteComponentProperty(toggle);
      const inside = (parent, child) => child.x >= 0 && child.y >= 0 &&
        child.x + child.width <= parent.width + 0.1 && child.y + child.height <= parent.height + 0.1;

      const workspaceRails = [];
      for (const saved of snapshots) {
        const rail = await figma.getNodeByIdAsync(saved.id);
        if (!rail || saved.orientation !== 'Vertical' || rail.id.startsWith('I')) continue;
        const parent = rail.parent;
        const hasContentBesideRail = parent?.layoutMode === 'HORIZONTAL' &&
          parent.children.some(child => child !== rail && child.visible && child.height > rail.height + 50);
        if (hasContentBesideRail) {
          rail.maxHeight = null;
          rail.layoutSizingVertical = 'FILL';
          workspaceRails.push(rail.id);
        }
      }

      const maxBottom = Math.max(...set.children.map(node => node.y + node.height)) + 20;
      if (maxBottom > set.height) set.resizeWithoutConstraints(set.width, maxBottom);
      const audit = [];
      for (const saved of snapshots) {
        const rail = await figma.getNodeByIdAsync(saved.id);
        if (!rail) throw new Error('Missing placed rail ' + saved.id);
        const group = groupIn(rail);
        if (saved.orientation === 'Vertical' && group) {
          if (!group.visible) group.visible = true;
          const buttons = utilityButtons(group);
          for (const [index, old] of saved.controls.entries()) {
            const button = buttons[index];
            if (!button) throw new Error('Utility button missing in ' + rail.id);
            const props = values(button);
            const overrides = Object.fromEntries(Object.entries(old.values).filter(([key, value]) =>
              key in props && props[key] !== value));
            if (Object.keys(overrides).length) button.setProperties(overrides);
            if (json(reactions(button)) !== json(old.reactions)) await button.setReactionsAsync(old.reactions);
          }
        }
        const linked = (await rail.getMainComponentAsync())?.id === saved.master;
        const unchanged = json(values(rail)) === json(saved.properties) &&
          json(reactions(rail)) === json(saved.rootReactions);
        const expected = saved.orientation === 'Vertical'
          ? group?.type === 'FRAME' && group.visible && inside(rail, group) &&
            Math.abs(rail.height - group.y - group.height) < 0.1 &&
            group.y >= rail.children[0].height + 11.9 &&
            json(await describe(group)) === json(saved.controls)
          : !group;
        audit.push({ id: rail.id, orientation: saved.orientation, linked, unchanged, expected: !!expected });
      }
      const remaining = (await source.getInstancesAsync()).map(node => node.id);
      return { vertical: vertical.length, horizontal: horizontal.length, workspaceRails, audit, remaining, sourceStatus };
    };
    const result = await runFigmaCode(
      '(' + integrate.toString() + ')(...' + JSON.stringify([railSetId, utilityId, action === 'apply', baseline]) + ')', 60000
    );
    if (outputPath) fs.writeFileSync(outputPath, JSON.stringify(result, null, 2));
    console.log(JSON.stringify({
      vertical: result.vertical, horizontal: result.horizontal, sourceStatus: result.sourceStatus,
      samples: result.snapshots?.length, workspaceRails: result.workspaceRails,
      verified: result.audit?.filter(row => row.linked && row.unchanged && row.expected).length,
      failures: result.audit?.filter(row => !row.linked || !row.unchanged || !row.expected),
      remaining: result.remaining
    }));
  },
  async space_candidate_pipeline(boardId, desktopWidth = '1680', scoresPath = '') {
    const savedScores = scoresPath ? JSON.parse(fs.readFileSync(scoresPath, 'utf8').replace(/^\uFEFF/, '')) : {};
    const update = async (id, width, recoveredScores) => {
      const board = await figma.getNodeByIdAsync(id);
      const screen = board?.parent?.parent?.parent?.parent;
      if (board?.type !== 'FRAME' || screen?.type !== 'FRAME' || screen.parent?.type !== 'SECTION') {
        throw new Error('Expected a candidate pipeline in a desktop mockup');
      }
      const lanes = board.children.filter(node => node.type === 'FRAME');
      const rows = lanes.flatMap(lane => lane.children.filter(node => node.type === 'INSTANCE' &&
        !node.name.endsWith('divider')));
      const master = await rows[0]?.getMainComponentAsync();
      if (master?.type !== 'COMPONENT' || !rows.length) throw new Error('Candidate row master is missing');
      const uses = await master.getInstancesAsync();
      if (uses.some(node => !rows.some(row => row.id === node.id))) {
        throw new Error('The candidate row master is shared with another board');
      }
      const named = (parent, name) => parent.findOne(node => node.name === name);
      const score = node => named(node, 'Role match');
      const time = node => named(node, 'Time in stage');
      const note = node => named(node, 'Status note');
      const move = node => named(node, 'Move to next stage');
      const scoreLabel = node => Object.keys(node.componentProperties).find(key => key.startsWith('Label#'));
      const values = node => ({
        properties: Object.fromEntries(Object.entries(node.componentProperties).map(([key, value]) => [key, value.value])),
        score: score(node).componentProperties[scoreLabel(score(node))].value,
        notePaint: note(node).fills,
        actions: [node.reactions, move(node).reactions]
      });
      const baseline = new Map(rows.map(row => {
        const value = values(row);
        return [row.id, { ...value, score: recoveredScores[row.id] ?? value.score }];
      }));
      const roleMatch = score(master);
      const stageTime = time(master);
      const status = note(master);
      const title = named(master, 'Candidate and role match') || named(master, 'Candidate name row');
      const metadata = stageTime.parent;
      const badge = (await roleMatch.getMainComponentAsync()).parent;
      const plainBadge = badge.children.find(node => node.variantProperties?.Tone === 'Neutral' &&
        node.variantProperties?.Treatment === 'Text only');
      const colors = await figma.variables.getLocalVariablesAsync('COLOR');
      const panel = colors.find(variable => variable.name === 'surface/panel');
      const raised = colors.find(variable => variable.name === 'surface/raised');
      const radii = await figma.variables.getLocalVariablesAsync('FLOAT');
      const radius = value => radii.find(variable => /radius/i.test(variable.name) &&
        Object.values(variable.valuesByMode).every(modeValue => modeValue === value));
      const cardRadius = radius(8);
      const laneRadius = radius(12);
      if (!plainBadge || !panel || !raised) throw new Error('Expected the neutral text-only Badge and semantic surfaces');
      await Promise.all(status.getRangeAllFontNames(0, status.characters.length).map(font => figma.loadFontAsync(font)));
      const fill = (node, variable) => {
        const color = variable.resolveForConsumer(node).value;
        node.fills = [figma.variables.setBoundVariableForPaint({ type: 'SOLID', color }, 'color', variable)];
      };
      const rounded = (node, size, variable) => {
        node.cornerRadius = size;
        if (!variable) return;
        for (const corner of ['topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius']) {
          node.setBoundVariable(corner, variable);
        }
      };
      const inset = (node, size) => {
        node.paddingTop = node.paddingRight = node.paddingBottom = node.paddingLeft = size;
      };
      const canvasNeighbors = screen.parent.children.filter(node => node.id !== screen.id &&
        node.x >= screen.x + screen.width && node.y < screen.y + screen.height && node.y + node.height > screen.y);
      const extra = width - screen.width;
      if (extra > 0) {
        for (const node of canvasNeighbors) node.x += extra;
        screen.resize(width, screen.height);
      }

      master.itemSpacing = 4;
      inset(master, 12);
      rounded(master, 8, cardRadius);
      fill(master, panel);
      title.name = 'Candidate name row';
      title.minHeight = 20;
      metadata.itemSpacing = 8;
      if (roleMatch.parent.id !== metadata.id) metadata.insertChild(1, roleMatch);
      if ((await roleMatch.getMainComponentAsync()).id !== plainBadge.id) roleMatch.swapComponent(plainBadge);
      roleMatch.isExposedInstance = true;
      status.textTruncation = 'ENDING';
      status.maxLines = 1;
      status.layoutSizingHorizontal = 'FILL';
      master.primaryAxisSizingMode = 'AUTO';
      for (const row of rows) {
        row.layoutSizingVertical = 'HUG';
        const instance = score(row);
        const saved = baseline.get(row.id);
        if (instance.componentProperties.Treatment.value !== 'Text only') instance.swapComponent(plainBadge);
        const label = scoreLabel(instance);
        if (instance.componentProperties[label].value !== saved.score) instance.setProperties({ [label]: saved.score });
        if (JSON.stringify(saved.notePaint) !== JSON.stringify(note(row).fills)) note(row).fills = saved.notePaint;
      }

      board.itemSpacing = 16;
      board.clipsContent = true;
      board.overflowDirection = 'HORIZONTAL';
      const dividers = [...board.children.filter(node => node.name === 'Stage separator')];
      for (const lane of lanes) {
        inset(lane, 12);
        lane.itemSpacing = 8;
        lane.minWidth = 296;
        rounded(lane, 12, laneRadius);
        fill(lane, raised);
        dividers.push(...lane.children.filter(node => node.name.endsWith('divider')));
      }
      for (const divider of dividers) divider.visible = false;
      for (const row of rows) {
        const before = baseline.get(row.id);
        const instance = score(row);
        if (JSON.stringify(before) !== JSON.stringify(values(row)) ||
          instance.parent.id !== time(row).parent.id ||
          instance.parent.children.indexOf(instance) !== instance.parent.children.indexOf(time(row)) + 1 ||
          instance.fills.length || instance.strokes.length || instance.effects.length || row.height < 68) {
          throw new Error('Candidate row verification failed for ' + row.name);
        }
      }
      for (const divider of dividers) divider.remove();
      figma.commitUndo();
      return {
        board: [board.width, board.height], workspace: [screen.width, screen.height],
        stageWidths: lanes.map(lane => lane.width), rows: rows.length,
        rowHeights: [...new Set(rows.map(row => row.height))],
        removedDividers: dividers.length, movedNeighbors: extra > 0 ? canvasNeighbors.map(node => node.name) : []
      };
    };
    const result = await runFigmaCode(
      '(' + update.toString() + ')(...' + JSON.stringify([boardId, Number(desktopWidth), savedScores]) + ')', 45000
    );
    console.log(JSON.stringify(result));
  },
  async find_duplicate_glyph_masters(pageId, mappingPath) {
    const { mappings } = JSON.parse(fs.readFileSync(mappingPath, 'utf8').replace(/^\uFEFF/, ''));
    const response = await runFigmaCode(
      '(' + findDuplicateGlyphMasters.toString() + ')(...' + JSON.stringify([pageId, Object.values(mappings)]) + ')',
      60000
    );
    console.log(JSON.stringify(response));
  },
  async check_duplicate_component_references(ids, action = 'preview') {
    const response = await runFigmaCode(
      '(' + checkDuplicateComponentReferences.toString() + ')(...' + JSON.stringify([csv(ids), action === 'apply']) + ')',
      90000
    );
    console.log(JSON.stringify(response));
  },
  async audit_component_ownership(rootIds) {
    const response = await runFigmaCode(
      '(' + auditComponentOwnership.toString() + ')(' + JSON.stringify(csv(rootIds)) + ')',
      90000
    );
    console.log(JSON.stringify(response));
  },
  async relink_local_swap_choices(pageId, mappingPath, action = 'preview', scope = '') {
    const { mappings, sectionId } = JSON.parse(fs.readFileSync(mappingPath, 'utf8').replace(/^\uFEFF/, ''));
    const response = await runFigmaCode(
      '(' + relinkLocalSwapChoices.toString() + ')(...' + JSON.stringify([
        pageId, mappings, action === 'apply', scope === 'prune_staged' ? sectionId : null
      ]) + ')',
      120000
    );
    console.log(JSON.stringify(response));
  },
  async relink_local_component_instances(mappingPath, rootIds, names = '', action = 'preview', verification = '') {
    const { mappings } = JSON.parse(fs.readFileSync(mappingPath, 'utf8').replace(/^\uFEFF/, ''));
    const response = await runFigmaCode(
      '(' + relinkLocalComponentInstances.toString() + ')(...' + JSON.stringify([
        csv(rootIds), mappings, csv(names), !action.startsWith('apply'), verification, action.endsWith('_nested')
      ]) + ')',
      120000
    );
    console.log(JSON.stringify(response));
  },
  async stage_local_component_families(pageId, ids, previousPath) {
    const previous = previousPath ? JSON.parse(fs.readFileSync(previousPath, 'utf8').replace(/^\uFEFF/, '')) : {};
    const response = await runFigmaCode(
      '(' + stageLocalComponentFamilies.toString() + ')(...' + JSON.stringify([pageId, csv(ids), previous]) + ')',
      90000
    );
    console.log(JSON.stringify(response));
  },
  author_outline_catalog_icons: authorOutlineCatalogIcons,
  async prefer_bold_control_icons(propertiesPath, catalogPath) {
    const properties = JSON.parse(fs.readFileSync(propertiesPath, 'utf8'));
    const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
    const byKey = new Map(catalog.map(row => [row.key,row]));
    const boldBySet = new Map(catalog.filter(row => row.name==='Weight=Bold').map(row=>[row.set,row.key]));
    const jobs = properties.flatMap(({owner,property,preferred}) => {
      const values = (preferred??[]).map(value => {
        const original = byKey.get(value.key);
        const key = original?.set ? boldBySet.get(original.set) : undefined;
        return key && value.type==='COMPONENT' ? {...value,key} : value;
      });
      const unique = [...new Map(values.map(value => [value.type+'|'+value.key,value])).values()];
      return JSON.stringify(unique)===JSON.stringify(preferred??[]) ? [] : [{owner,property,preferred,values:unique}];
    });
    async function update(jobs) {
      const changes = [];
      for (const job of jobs) {
        const owner = await figma.getNodeByIdAsync(job.owner);
        const current = owner?.componentPropertyDefinitions?.[job.property];
        if (current?.type!=='INSTANCE_SWAP' || JSON.stringify(current.preferredValues)!==JSON.stringify(job.preferred)) {
          throw new Error('The icon choices changed since inventory for ' + job.owner);
        }
        owner.editComponentProperty(job.property,{preferredValues:job.values});
        changes.push([job.owner,job.property,owner.componentPropertyDefinitions[job.property].preferredValues.length]);
      }
      if (changes.length) figma.commitUndo();
      return changes;
    }
    console.log(JSON.stringify(await runFigmaCode('('+update.toString()+')('+JSON.stringify(jobs)+')',30000)));
  },

  async relink_raw_control_icons(manifestPath) {
    const jobs = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    async function relink(jobs) {
      const applied = [];
      for (const {id, parentId, key} of jobs) {
        const old = await figma.getNodeByIdAsync(id);
        const parent = await figma.getNodeByIdAsync(parentId);
        if (parent?.type !== 'FRAME') throw new Error('Missing icon container ' + parentId);
        if (!old && parent.children.length===1 && parent.children[0].type==='INSTANCE' &&
            (await parent.children[0].getMainComponentAsync())?.key===key) continue;
        if (old?.type !== 'VECTOR' || old.parent !== parent || old.reactions?.length ||
            old.strokes?.length!==1 || old.strokes[0].type!=='SOLID') throw new Error('Unexpected raw icon ' + id);
        const master = await figma.importComponentByKeyAsync(key);
        if (!master.remote || master.key!==key || master.name!=='Weight=Bold') throw new Error('Invalid linked icon ' + id);
        const paint = old.strokes[0];
        const instance = master.createInstance();
        try {
          parent.insertChild(parent.children.indexOf(old),instance);
          instance.resize(parent.width,parent.height);
          instance.x = 0;
          instance.y = 0;
          const vectors = instance.findAll(node=>node.type==='VECTOR' && Array.isArray(node.fills) && node.fills.length);
          if (!vectors.length) throw new Error('Linked glyph has no editable foreground');
          for (const vector of vectors) vector.fills = vector.fills.map(fill=>
            fill.type==='SOLID' ? {...fill,color:paint.color,boundVariables:paint.boundVariables} : fill);
          old.remove();
          applied.push({old:id,icon:instance.id,master:master.key,size:[instance.width,instance.height]});
        } catch (error) {
          if (!instance.removed) instance.remove();
          throw error;
        }
      }
      figma.commitUndo();
      return applied;
    }
    console.log(JSON.stringify(await runFigmaCode('('+relink.toString()+')('+JSON.stringify(jobs)+')',30000)));
  },

  async apply_interactive_icon_lint(manifestPath, phase, start = '0', limit = '24') {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const jobs = manifest[phase];
    if (!Array.isArray(jobs)) throw new Error('Expected a direct or inherited icon lint batch.');

    async function apply(jobs) {
      const ready = new Map();
      const errors = new Map();
      for (const key of [...new Set(jobs.map(job => job.target))]) {
        try {
          const icon = await Promise.race([
            figma.importComponentByKeyAsync(key),
            new Promise((_, reject) => setTimeout(() => reject(new Error('Library import timed out')), 7000))
          ]);
          if (!icon.remote || icon.key !== key || icon.name !== 'Weight=Bold') throw new Error('Unexpected imported master');
          ready.set(key,icon);
        } catch (error) {
          errors.set(key,error.message);
        }
      }
      const inMask = node => {
        for (let parent=node.parent;parent && parent.type!=='INSTANCE' && parent.type!=='COMPONENT';parent=parent.parent) {
          if (parent.isMask || /glyph mask/i.test(parent.name)) return true;
        }
        return false;
      };
      const paintFields = ['fills', 'strokes'];
      const vectorLayers = node => node.findAll(child => ['VECTOR','ELLIPSE','RECTANGLE','LINE','BOOLEAN_OPERATION','POLYGON'].includes(child.type));
      const solidPaints = node => vectorLayers(node).flatMap(child =>
        paintFields.flatMap(field => Array.isArray(child[field]) ?
          child[field].filter(paint => paint.type==='SOLID' && paint.visible!==false && (paint.opacity??1)>0) : []));
      const paintSignature = paint => JSON.stringify([paint.boundVariables?.color?.id ?? paint.color,paint.opacity??1]);
      const updatePaint = (glyph, oldPaint) => {
        for (const child of vectorLayers(glyph)) {
          for (const field of paintFields) {
            if (!Array.isArray(child[field]) || !child[field].some(paint => paint.type==='SOLID' && paint.visible!==false)) continue;
            child[field] = child[field].map(paint => paint.type==='SOLID' && paint.visible!==false ?
              {...paint,color:oldPaint.color,opacity:oldPaint.opacity??1,boundVariables:oldPaint.boundVariables} : paint);
          }
        }
      };
      const getBinding = async node => {
        if (node.componentPropertyReferences?.mainComponent) return node.componentPropertyReferences.mainComponent;
        if (!node.id.includes(';')) return undefined;
        const source = await figma.getNodeByIdAsync(node.id.split(';').at(-1));
        return source?.componentPropertyReferences?.mainComponent;
      };
      const changes = [], passed = [], issues = [];
      for (const job of jobs) {
        try {
          const glyph = await figma.getNodeByIdAsync(job.id);
          if (glyph?.type !== 'INSTANCE') throw new Error('Instance unavailable');
          const old = await glyph.getMainComponentAsync();
          if (old?.key === job.target) {
            if (job.paint && solidPaints(glyph).some(paint=>paintSignature(paint)!==paintSignature(job.paint))) {
              updatePaint(glyph,job.paint);
              changes.push(job.id);
            } else passed.push(job.id);
            continue;
          }
          if (old?.key !== job.originalKey) throw new Error('Source changed since inventory');
          const target = ready.get(job.target);
          if (!target) throw new Error(errors.get(job.target) || 'Published variant unavailable');
          const pos = [glyph.width,glyph.height,glyph.x,glyph.y];
          const masked = inMask(glyph);
          const colors = masked ? [] : job.paint ? [job.paint] : solidPaints(glyph);
          const unique = new Set(colors.map(paintSignature));
          if (job.mixed || unique.size>1) throw new Error('Multiple artwork paints require review');
          const bindings = glyph.componentPropertyReferences;
          const property = await getBinding(glyph);
          let owner = glyph.parent;
          while (owner && owner.type!=='COMPONENT' && owner.type!=='INSTANCE') owner=owner.parent;
          if (property && owner?.type==='INSTANCE' && owner.componentProperties[property]?.value===old.id) {
            owner.setProperties({[property]:target.id});
          } else if (property && owner?.type==='COMPONENT') {
            const definitionOwner = owner.parent?.type==='COMPONENT_SET' ? owner.parent : owner;
            const definition = definitionOwner.componentPropertyDefinitions[property];
            if (definition?.type==='INSTANCE_SWAP' && definition.defaultValue===old.id) {
              definitionOwner.editComponentProperty(property,{defaultValue:target.id});
            }
            if ((await glyph.getMainComponentAsync())?.key!==target.key) glyph.swapComponent(target);
            if (bindings?.mainComponent && !glyph.componentPropertyReferences?.mainComponent) glyph.componentPropertyReferences=bindings;
          } else {
            glyph.swapComponent(target);
          }
          const live = await figma.getNodeByIdAsync(job.id);
          if (!live || (await live.getMainComponentAsync())?.key!==job.target) throw new Error('Bold source did not persist');
          if (live.width!==pos[0] || live.height!==pos[1]) live.resize(pos[0],pos[1]);
          if (live.x!==pos[2] && (live.parent?.layoutMode==='NONE'||live.layoutPositioning==='ABSOLUTE')) live.x=pos[2];
          if (live.y!==pos[3] && (live.parent?.layoutMode==='NONE'||live.layoutPositioning==='ABSOLUTE')) live.y=pos[3];
          if (colors.length && solidPaints(live).some(paint=>paintSignature(paint)!==paintSignature(colors[0]))) updatePaint(live,colors[0]);
          if (colors.length && !solidPaints(live).some(paint=>paintSignature(paint)===paintSignature(colors[0]))) {
            throw new Error('Unmasked icon foreground needs verification');
          }
          changes.push(job.id);
        } catch (error) {
          issues.push({id:job.id,glyph:job.glyph,role:job.role,error:error.message});
        }
      }
      if (changes.length || issues.length) figma.commitUndo();
      return {changes,passed,issues};
    }

    const slice = jobs.slice(Number(start),Number(start)+Number(limit));
    const result = await runFigmaCode('('+apply.toString()+')('+JSON.stringify(slice)+')',120000);
    console.log(JSON.stringify({offset:Number(start),requested:slice.length,...result}));
  },

  lint_interactive_icons: async (mode, inventoryPath, catalogPath, outputPath) => {
    const read = filename => JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
    const rows = read(inventoryPath);
    const catalog = read(catalogPath);
    const boldBySet = new Map(catalog.filter(row => row.name === 'Weight=Bold').map(row => [row.set, row]));
    const boldByName = new Map([...boldBySet.values()].map(row => [row.group.toLowerCase(), row]));
    const byKey = new Map(catalog.map(row => [row.key, row]));
    const masterNames = new Map(read(path.join(__dirname, '..', 'temp', 'reicon-lint-pages.json')).flatMap(page => page.masters));

    const controlFamily = /(?:^|\/)(?:secondary button|icon button|button(?: group)?|field(?: layout)?|toggle(?: group)?|switch|checkbox(?: group)?|radio group|(?:segment|navigation|page) tabs?|segmented control|filter dropdown|navigation item|company switcher|autocomplete|collapsible|combobox|menu|menubar|context menu|command menu|number field|dropdown(?: trigger| panel| option)?|select(?: \(legacy\))?|toolbar|pagination|breadcrumbs|tree view|calendar(?: day)?|(?:date|time|color) picker|tag input|rating|accordion|drawer|dialog|navigation menu|suggested prompt|conversation selector|message composer|assistant header|navigation rail|navigation utilities|bottom navigation dock|assistant launcher|file upload|attachment|message actions|model picker)$/i;
    const interactiveLayer = /^(?:button(?:\b|\/)|icon button|action(?: icon)? button|navigation item|nav item|menu item|dropdown (?:trigger|option)|filter dropdown|combobox|select trigger|checkbox|collapse(?: button)?|expand(?: button)?|(?:chevron|caret|disclosure)(?:[- ](?:up|down|right|left))?|selection indicator|disclosure trigger|show close|clear(?: button)?|close(?: button)?|copy(?: button)?|remove(?: button)?|search(?: icon)?|(?:previous|next) (?:button|page|month)|more actions|reject|approve|scroll (?:left|right)|toolbar action|back button|forward button)$/i;
    const nonInteractive = /^(?:status icon|status indicator|spinner|loader|illustration|brand mark|company logo|logo|avatar|currency amount|threshold indicator|chart mark|legend item|chart swatch)$/i;
    const sourceGlyphs = new Map();
    const actionNames = new Map();
    const concerns = [];
    const clean = value => String(value??'').toLowerCase().trim();
    const keyFallback = {'hourglassmedium - phosphor':'hourglass','caretdown - phosphor':'chevron-down'};
    const symbol = row => {
      const listed = byKey.get(row[5]);
      if (listed?.name === 'Weight=Bold') return listed;
      if (listed?.set && boldBySet.has(listed.set)) return boldBySet.get(listed.set);
      const names = [keyFallback[clean(row[4])], keyFallback[clean(row[2])], listed?.name, row[11], row[4], row[2]];
      for (const name of names) if (boldByName.has(clean(name))) return boldByName.get(clean(name));
      return null;
    };
    const localRole = row => {
      if (!row[6]) return null;
      const published = byKey.get(row[5]);
      const base = clean(published?.group ?? published?.name ?? row[11] ?? row[4]);
      if (/^(?:currency[- ]|loader$|spinner$|brand[- ]|logo[- ])/.test(base)) return null;
      const names = row[12].map(part => part[1]);
      const owner = row[12].find(part => masterNames.has(part[0]));
      if (names.some(name => nonInteractive.test(name))) return null;
      if (owner && /^Table cell$/.test(masterNames.get(owner[0])) && base === 'circle-info') return 'Table cell info';
      if (owner && /^Atoms\/Button$/.test(masterNames.get(owner[0])) && /hourglass/i.test(row[2]+' '+row[4])) return 'Atoms/Button';
      if (owner && controlFamily.test(masterNames.get(owner[0]))) return masterNames.get(owner[0]);
      if (interactiveLayer.test(row[2]) || names.some(name => interactiveLayer.test(name))) {
        if (owner && /badge|list item|card|table cell|trace|toast|plan step|handoff|checkpoint|ledger|artifact|permission|test results|workflow/i.test(masterNames.get(owner[0])) &&
            ![row[2],...names].some(name => /chevron|copy|close|button|clear|selection indicator|disclosure trigger/i.test(name))) return null;
        return owner ? masterNames.get(owner[0]) : 'Placed control';
      }
      return null;
    };
    for (const row of rows) {
      if (row[1].includes(';')) continue;
      const role = localRole(row);
      if (!role) continue;
      const target = symbol(row);
      if (!target) {
        if (row[7] || row[10]) concerns.push({id:row[1],from:row[4],layer:row[2],role,path:row[12].slice(0,4).map(part=>part[1])});
        continue;
      }
      sourceGlyphs.set(row[1], target);
      actionNames.set(row[1],role);
    }

    const jobs = [], passed = [], mapped = new Set();
    for (const row of rows) {
      const [page,id,layer,main,from,originalKey,remote,visible,w,h,property,,parents] = row;
      const base = sourceGlyphs.get(id.split(';').at(-1));
      const role = actionNames.get(id.split(';').at(-1)) ?? localRole(row);
      if (!role || !remote) continue;
      const target = symbol(row) ?? (originalKey===base?.key ? base : null);
      if (!target) {
        if (id.includes(';') && visible && !parents.some(part=>part[3]===false)) {
          const k = originalKey+'|'+role;
          if (!mapped.has(k)) concerns.push({id,from,layer,role,path:parents.slice(0,4).map(part=>part[1])});
          mapped.add(k);
        }
        continue;
      }
      if (target.key===originalKey) {passed.push(id);continue;}
      if (id.includes(';') && (!visible || parents.some(part=>part[3]===false))) continue;
      const owner = parents.find(part=>part[2]==='COMPONENT');
      jobs.push({page,id,layer,from,originalKey,target:target.key,glyph:target.group,property,role,
        owner:owner?.[0],w,h,ancestor:parents.find(part=>part[2]==='INSTANCE')?.[0]});
    }
    const direct = jobs.filter(job=>!job.id.includes(';')), inherited = jobs.filter(job=>job.id.includes(';'));
    const report={direct,inherited,passed:passed.length,concerns};
    if (mode!=='plan') throw Error('Use plan mode to produce the icon lint inventory.');
    fs.writeFileSync(outputPath,JSON.stringify(report,null,2));
    console.log(JSON.stringify({direct:direct.length,inherited:inherited.length,passed:passed.length,
      families:[...new Set(direct.map(job=>job.role))],concerns:concerns.slice(0,38)},null,2));
  },

  async restyle_initials_avatars() {
    async function restyle() {
      const collection = await figma.variables.getVariableCollectionByIdAsync('VariableCollectionId:127:10538');
      const light = collection.modes.find(mode => mode.name === 'Light');
      const dark = collection.modes.find(mode => mode.name === 'Dark');
      const variable = id => figma.variables.getVariableByIdAsync('VariableID:' + id);
      const alias = (role, mode, target) => role.setValueForMode(mode.modeId, {type:'VARIABLE_ALIAS',id:target.id});
      const [surface,ink,lightGray,darkModeGray,charcoal] = await Promise.all(
        ['127:10541','127:10542','8:396','8:397','8:403'].map(variable)
      );
      const masters = await Promise.all(['128:10690','128:10699'].map(id => figma.getNodeByIdAsync(id)));
      const clients = (await Promise.all(masters.map(node => node.getInstancesAsync()))).flat();
      const disk = node => node.findOne(child => child.type === 'FRAME' && child.name === 'Fallback');
      const colorId = node => node.fills[0]?.boundVariables?.color?.id;
      const retired = (await figma.variables.getLocalVariablesAsync('COLOR')).filter(variable =>
        variable.variableCollectionId === collection.id &&
        ['surface/avatar/teal','surface/avatar/violet'].includes(variable.name)
      );
      const alternate = new Set(['VariableID:8:219','VariableID:8:289',...retired.map(role => role.id)]);
      const custom = clients.filter(node => !node.id.includes(';')).map(disk)
        .filter(node => node && alternate.has(colorId(node)));
      if (masters.some(node => !disk(node) || disk(node).children[0]?.type !== 'TEXT')) throw new Error('Unexpected initials avatar structure');
      const bind = (node, role) => {
        node.fills = [figma.variables.setBoundVariableForPaint(node.fills[0],'color',role)];
      };
      alias(surface,light,lightGray);
      alias(surface,dark,darkModeGray);
      alias(ink,light,charcoal);
      alias(ink,dark,charcoal);
      for (const master of masters) {
        const bg = disk(master);
        bind(bg,surface);
        bind(bg.children[0],ink);
      }
      for (const node of custom) bind(node,surface);
      figma.commitUndo();
      const mismatches = clients.filter(instance => {
        const bg = disk(instance);
        return !bg || colorId(bg) !== surface.id || colorId(bg.children[0]) !== ink.id;
      }).map(instance => instance.id);
      return {masters:masters.map(node => node.name),instances:clients.length,customSources:custom.length,mismatches};
    }
    console.log(JSON.stringify(await runFigmaCode('(' + restyle.toString() + ')()',60000),null,2));
  },
  async set_hug_icon_button(setId, defaultId, hoverId, screenId, mode = 'inspect') {
    async function update(setId, defaultId, hoverId, screenId, mode) {
      const [set, paddedDefault, paddedHover, screen] = await Promise.all(
        [setId, defaultId, hoverId, screenId].map(id => figma.getNodeByIdAsync(id))
      );
      if (set?.type !== 'COMPONENT_SET' || paddedDefault?.parent !== set ||
          paddedHover?.parent !== set || screen?.type !== 'FRAME') {
        throw new Error('Expected an icon button set, its default and hover variants, and the target screen.');
      }

      const rows = screen.findAll(node => node.type === 'FRAME' && node.name === 'Approval state and actions');
      const triggers = rows.flatMap(row => row.children.filter(node =>
        node.type === 'INSTANCE' && ['More', 'More actions'].includes(node.name)));
      const variants = () => set.children.filter(node => node.name.includes('Fit=Hug'));
      const iconKey = Object.keys(set.componentPropertyDefinitions).find(key => key.startsWith('Icon#'));
      const badgeKey = Object.keys(set.componentPropertyDefinitions).find(key => key.startsWith('Show badge#'));
      const dimensions = node => [node.width, node.height];
      const check = async () => ({
        setId: set.id,
        fit: set.componentPropertyDefinitions.Fit,
        screen: dimensions(screen),
        variants: variants().map(node => ({
          id: node.id, name: node.name, size: dimensions(node), layout: [node.layoutSizingHorizontal, node.layoutSizingVertical],
          padding: [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft],
          hover: node.reactions[0]?.actions?.[0]?.destinationId
        })),
        rows: await Promise.all(triggers.map(async node => {
          const status = node.parent.children[0];
          const icon = node.findOne(child => child.type === 'INSTANCE' && child.name === 'Reicon glyph');
          return {
            id: node.id, name: node.name, status: status.name, size: dimensions(node),
            row: dimensions(node.parent), gap: node.x - status.x - status.width,
            centerDelta: (node.y + node.height / 2) - (status.y + status.height / 2),
            main: (await node.getMainComponentAsync())?.id,
            icon: (await icon?.getMainComponentAsync())?.name
          };
        })),
        visibleMoreLabels: screen.findAll(node => node.type === 'TEXT' && node.characters === 'More').length,
        bulkActions: screen.findAll(node => node.type === 'INSTANCE' && node.name === 'Actions').map(node => node.id)
      });
      if (mode === 'inspect') return check();

      const pending = triggers.filter(node => node.name === 'More');
      if (!pending.length) return check();
      if (pending.some(node => node.reactions.length || node.findOne(child => child.reactions?.length))) {
        throw new Error('The existing triggers have prototype interactions. Inspect them before replacing.');
      }
      const glyph = pending[0].findOne(node => node.type === 'INSTANCE' && node.name === 'chevron-down');
      const chevron = await glyph?.getMainComponentAsync();
      if (!chevron || !iconKey || !badgeKey) throw new Error('Missing shared chevron or Icon button properties.');

      let defaultHug = variants().find(node => node.variantProperties.State === 'Default');
      let hoverHug = variants().find(node => node.variantProperties.State === 'Hover');
      if (!defaultHug && !hoverHug) {
        const padded = set.children.slice();
        if (padded.some(node => node.variantProperties.Fit && node.variantProperties.Fit !== 'Padded')) throw new Error('The set already uses Fit for another layout.');
        for (const node of padded.filter(node => !node.variantProperties.Fit)) node.name += ', Fit=Padded';
        const makeHug = (source, x) => {
          const node = source.clone();
          set.appendChild(node);
          node.name = source.name.replace('Fit=Padded', 'Fit=Hug');
          const icon = node.findOne(child => child.type === 'INSTANCE' && child.name === 'Reicon glyph');
          const badge = node.findOne(child => child.name === 'Badge');
          icon.componentPropertyReferences = { mainComponent: iconKey };
          badge.componentPropertyReferences = { visible: badgeKey };
          for (const edge of ['Top', 'Right', 'Bottom', 'Left']) {
            const field = 'padding' + edge;
            node.setBoundVariable(field, null);
            node[field] = 0;
          }
          node.minWidth = null;
          node.minHeight = null;
          node.layoutSizingHorizontal = 'HUG';
          node.layoutSizingVertical = 'HUG';
          node.description = 'An inline icon button sized to its glyph. Its containing layout provides any additional hit area.';
          node.x = x;
          node.y = paddedHover.y + (paddedHover.height - node.height) / 2;
          return node;
        };
        const x = Math.max(...padded.filter(node => node.y === paddedHover.y).map(node => node.x + node.width)) + 24;
        defaultHug = makeHug(paddedDefault, x);
        hoverHug = makeHug(paddedHover, x + defaultHug.width + 24);
        const hoverReaction = paddedDefault.reactions.find(reaction => reaction.trigger.type === 'ON_HOVER');
        await defaultHug.setReactionsAsync([{
          trigger: hoverReaction.trigger,
          actions: hoverReaction.actions.map(action => ({ ...action, destinationId: hoverHug.id }))
        }]);
      }
      if (!defaultHug || !hoverHug) throw new Error('The Hug state pair is incomplete.');
      if (mode === 'variants') {
        figma.commitUndo();
        return check();
      }
      if (mode !== 'apply') throw new Error('Use inspect, variants, or apply.');

      const configure = button => {
        button.setProperties({ [iconKey]: chevron.id });
        button.layoutSizingHorizontal = 'HUG';
        button.layoutSizingVertical = 'HUG';
      };
      const sample = defaultHug.createInstance();
      try {
        configure(sample);
        const swapped = sample.findOne(node => node.type === 'INSTANCE' && node.name === 'Reicon glyph');
        if ((await swapped?.getMainComponentAsync())?.id !== chevron.id ||
            sample.width !== glyph.width || sample.height !== glyph.height) {
          throw new Error('The configured icon does not match the original chevron dimensions.');
        }
      } finally {
        sample.remove();
      }

      for (const node of pending) {
        node.swapComponent(defaultHug);
        node.resetOverrides();
        configure(node);
        node.name = 'More actions';
        node.parent.itemSpacing = 4;
      }
      figma.commitUndo();
      return check();
    }

    const args = JSON.stringify([setId, defaultId, hoverId, screenId, mode]);
    console.log(JSON.stringify(await runFigmaCode('(' + update.toString() + ')(...' + args + ')', 60000), null, 2));
  },

  async use_icon_buttons_for_named_actions(screenId, masterId, iconsJson) {
    async function replace(screenId, masterId, icons) {
      const [screen, master, ...glyphs] = await Promise.all(
        [screenId, masterId, ...Object.values(icons)].map(id => figma.getNodeByIdAsync(id))
      );
      if (screen?.type !== 'FRAME' || master?.type !== 'COMPONENT' ||
          glyphs.some(glyph => glyph?.type !== 'COMPONENT')) {
        throw new Error('Expected the target screen, Icon button variant, and linked glyph components.');
      }
      const glyphByAction = new Map(Object.keys(icons).map((name, index) => [name, glyphs[index]]));
      const iconKey = Object.keys(master.parent.componentPropertyDefinitions).find(key => key.startsWith('Icon#'));
      if (!iconKey) throw new Error('The Icon button has no glyph swap property.');
      const groups = screen.findAll(node => node.type === 'FRAME' && node.name === 'Approval state and actions')
        .filter(group => group.children.every(node => node.type === 'INSTANCE' && glyphByAction.has(node.name)) &&
          group.children.length === glyphByAction.size);
      if (!groups.length) throw new Error('No matching action groups.');
      const pending = [];
      for (const node of groups.flatMap(group => group.children)) {
        if ((await node.getMainComponentAsync())?.id === master.id) continue;
        if (node.reactions.length || node.findOne(child => child.reactions?.length)) {
          throw new Error('Inspect existing interactions before swapping ' + node.id);
        }
        pending.push({ node, name: node.name });
      }
      for (const { node, name } of pending) {
        node.swapComponent(master);
        node.resetOverrides();
        node.setProperties({ [iconKey]: glyphByAction.get(name).id });
        node.name = name;
      }
      for (const group of groups) group.itemSpacing = 4;
      figma.commitUndo();

      return Promise.all(groups.map(async group => ({
        id: group.id,
        size: [group.width, group.height],
        gap: group.itemSpacing,
        buttons: await Promise.all(group.children.map(async node => {
          const glyph = node.findOne(child => child.type === 'INSTANCE' && child.name === 'Reicon glyph');
          return {
            id: node.id, name: node.name, main: (await node.getMainComponentAsync())?.id,
            glyph: (await glyph?.getMainComponentAsync())?.id, size: [node.width, node.height],
            hover: node.reactions.some(reaction => reaction.trigger.type === 'ON_HOVER')
          };
        }))
      })));
    }
    const args = JSON.stringify([screenId, masterId, JSON.parse(iconsJson)]);
    console.log(JSON.stringify(await runFigmaCode('(' + replace.toString() + ')(...' + args + ')', 60000), null, 2));
  },

  async match_icon_buttons_to_status(screenId, defaultId, hoverId) {
    async function match(screenId, defaultId, hoverId) {
      const [screen, rest, hover] = await Promise.all(
        [screenId, defaultId, hoverId].map(id => figma.getNodeByIdAsync(id))
      );
      if (screen?.type !== 'FRAME' || rest?.type !== 'COMPONENT' ||
          hover?.parent !== rest.parent || rest.parent.type !== 'COMPONENT_SET') {
        throw new Error('Expected a screen and linked Default and Hover variants.');
      }
      const set = rest.parent;
      const tint = node => node.findOne(child => child.name === 'Icon tint');
      const glyph = node => node.findOne(child => child.type === 'INSTANCE' && child.parent.name === 'Glyph mask');
      const iconKey = Object.keys(set.componentPropertyDefinitions).find(key => key.startsWith('Icon#'));
      const badgeKey = Object.keys(set.componentPropertyDefinitions).find(key => key.startsWith('Show badge#'));
      const buttons = screen.findAllWithCriteria({types:['INSTANCE']}).filter(node =>
        node.name === 'More actions' && node.parent.name === 'Approval state and actions');
      if (!buttons.length || !iconKey || !badgeKey) throw new Error('The linked status triggers were not found.');
      const statuses = new Map();
      const rows = [];
      for (const button of buttons) {
        const badge = button.parent.children[0];
        const tone = badge.variantProperties?.Tone;
        const roleId = badge.findOne(node => node.type === 'TEXT')?.boundVariables?.fills?.[0]?.id;
        const icon = await glyph(button)?.getMainComponentAsync();
        if (!tone || !roleId || !icon || (await button.getMainComponentAsync())?.parent !== set) {
          throw new Error('Cannot read the status or glyph at ' + button.id);
        }
        if (!statuses.has(tone)) statuses.set(tone, await figma.variables.getVariableByIdAsync(roleId));
        if (statuses.get(tone)?.id !== roleId) throw new Error('Conflicting text roles for ' + tone);
        rows.push({button, tone, icon});
      }

      const themed = new Map();
      const gap = 24;
      let x = Math.max(...set.children.filter(node => node.y > 70).map(node => node.x + node.width)) + gap;
      const getVariant = (source, tone, role) => {
        const name = source.name.replace('Treatment=Plain', 'Treatment=' + tone);
        const existing = set.children.find(node => node.name === name);
        if (existing) return existing;
        const node = source.clone();
        set.appendChild(node);
        node.name = name;
        glyph(node).componentPropertyReferences = {mainComponent:iconKey};
        node.findOne(child => child.name === 'Badge').componentPropertyReferences = {visible:badgeKey};
        const paint = tint(node);
        paint.fills = [figma.variables.setBoundVariableForPaint(paint.fills[0], 'color', role)];
        node.x = x;
        node.y = source.y;
        x += node.width + gap;
        return node;
      };
      for (const [tone,role] of statuses) {
        const normal = getVariant(rest, tone, role);
        const over = getVariant(hover, tone, role);
        const reaction = rest.reactions.find(item => item.trigger.type === 'ON_HOVER');
        await normal.setReactionsAsync([{
          trigger: reaction.trigger,
          actions: reaction.actions.map(action => ({...action, destinationId:over.id}))
        }]);
        themed.set(tone, {normal, over, role});
      }
      for (const {button,tone,icon} of rows) {
        const target = themed.get(tone).normal;
        if ((await button.getMainComponentAsync())?.id !== target.id) {
          button.swapComponent(target);
          button.resetOverrides();
          button.setProperties({[iconKey]:icon.id});
          button.name = 'More actions';
        }
      }
      figma.commitUndo();
      return {
        rows: await Promise.all(rows.map(async ({button,tone}) => ({
          id:button.id, tone, size:[button.width,button.height],
          glyph:(await glyph(button).getMainComponentAsync()).name,
          labelRole:themed.get(tone).role.id, iconRole:tint(button).boundVariables.fills[0].id
        }))),
        states:[...themed].map(([tone,{normal,over}]) => ({
          tone, normal:normal.id, hover:over.id,
          normalRole:tint(normal).boundVariables.fills[0].id, hoverRole:tint(over).boundVariables.fills[0].id
        }))
      };
    }
    const args = JSON.stringify([screenId, defaultId, hoverId]);
    console.log(JSON.stringify(await runFigmaCode('(' + match.toString() + ')(...' + args + ')', 60000), null, 2));
  },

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
  /**
   * Add a Hug contents sizing option to an existing dropdown trigger set.
   * Usage: bulk-operations.js --file <file> add_dropdown_hug_sizing <instanceId>
   */
  async add_dropdown_hug_sizing(instanceId) {
    if (!instanceId || !targetFileKey) throw new Error('Expected a file and dropdown trigger instance ID.');
    const result = await runFigmaCode(`
      (async () => {
        const instance = await figma.getNodeByIdAsync(${JSON.stringify(instanceId)});
        if (instance?.type !== 'INSTANCE') throw new Error('Target must be a dropdown trigger instance.');
        const master = await instance.getMainComponentAsync();
        const set = master?.parent;
        if (set?.type !== 'COMPONENT_SET' || !set.name.endsWith('/Dropdown trigger') || master.remote) {
          throw new Error('Target must use a local Dropdown trigger component set.');
        }
        const previous = instance.componentProperties;
        if (previous.Width?.value === 'Hug contents') return { alreadyApplied: true, width: instance.width };
        if (previous.Appearance?.value !== 'Standard') throw new Error('Target must use the Standard appearance.');
        const labelKey = Object.keys(previous).find(key => key.startsWith('Value or placeholder#'));
        if (!labelKey) throw new Error('Expected an exposed label property.');
        const textProps = Object.fromEntries(Object.entries(previous)
          .filter(([, prop]) => prop.type === 'TEXT').map(([key, prop]) => [key, prop.value]));
        const sources = set.children.filter(node => node.variantProperties?.Appearance === 'Standard'
          && node.variantProperties.Width !== 'Hug contents');
        const originalNames = new Map(set.children.map(node => [node, node.name]));
        const originalWidth = set.width;
        const originalHeight = set.height;
        const copies = [];
        const getInput = node => node.children[0]?.children.find(child => child.name === 'Input');
        const isHugging = node => {
          const input = getInput(node);
          const label = input?.children.find(child => child.type === 'TEXT');
          const glyph = input?.children.find(child => child.type === 'INSTANCE');
          return label?.characters === textProps[labelKey]
            && label.layoutSizingHorizontal === 'HUG' && glyph
            && Math.abs(glyph.x - label.x - label.width - input.itemSpacing) < 0.05
            && input.height === 44;
        };
        const targets = new Map(set.children.filter(node => node.variantProperties?.Appearance === 'Standard'
          && node.variantProperties.Width === 'Hug contents').map(node => [node.variantProperties.State, node]));
        const states = sources.map(source => ({ source, state: source.variantProperties.State }));
        let switched = false;
        try {
          for (const { source, state } of states) {

            if (targets.has(state)) continue;
            const copy = source.clone();
            copies.push(copy);
            set.appendChild(copy);
            copy.name = 'State=' + state + ', Appearance=Standard, Width=Hug contents';
            copy.x = source.x;
            copy.y = originalHeight + source.y - 64;
            const input = getInput(copy);
            const label = input?.children.find(child => child.type === 'TEXT');
            if (!label) throw new Error('A dropdown input is missing its value label.');
            await Promise.all(label.getRangeAllFontNames(0, label.characters.length).map(font => figma.loadFontAsync(font)));
            label.textAutoResize = 'WIDTH_AND_HEIGHT';
            label.layoutSizingHorizontal = 'HUG';
            input.primaryAxisAlignItems = 'MIN';
            input.layoutSizingHorizontal = 'HUG';
            copy.children[0].layoutSizingHorizontal = 'HUG';
            const originalText = source.findAll(child => child.type === 'TEXT'
              && Object.hasOwn(textProps, child.componentPropertyReferences?.characters));
            const clonedText = copy.findAll(child => child.type === 'TEXT');
            for (const original of originalText) {
              const labelCopy = clonedText.find(child => child.name === original.name);
              labelCopy.componentPropertyReferences = { ...labelCopy.componentPropertyReferences,
                characters: original.componentPropertyReferences.characters };
            }
            targets.set(state, copy);
          }
          for (const [node, name] of originalNames) {
            if (name.includes(', Width=')) continue;
            node.name = name + ', Width=' + (name.includes('Appearance=Borderless') ? 'Hug contents' : 'Stretch');
          }
          if (copies.length) set.resizeWithoutConstraints(originalWidth,
            Math.max(originalHeight, ...copies.map(copy => copy.y + copy.height + 60)));
          const selected = targets.get(previous.State?.value);
          if (!selected) throw new Error('Missing Hug contents variant for the target state.');
          const sample = selected.createInstance();
          try {
            sample.setProperties(textProps);
            if (!isHugging(sample)) throw new Error('The new variant failed the label or spacing check.');
          } finally {
            sample.remove();
          }
          const name = instance.name;
          instance.swapComponent(selected);
          switched = true;
          instance.setProperties(textProps);
          if (!isHugging(instance)) {
            instance.resetOverrides();
            instance.setProperties(textProps);
            instance.layoutSizingHorizontal = 'HUG';
          }
          instance.name = name;
          if (!isHugging(instance)) throw new Error('The placed dropdown failed the label or spacing check.');
          figma.commitUndo();
          return { setId: set.id, variantId: selected.id, instanceId: ${JSON.stringify(instanceId)}, width: instance.width,
            height: getInput(instance).height, gap: getInput(instance).itemSpacing, created: copies.length };
        } catch (error) {
          if (switched) {
            instance.swapComponent(master);
            instance.setProperties(textProps);
          }
          for (const copy of copies) copy.remove();
          for (const [node, name] of originalNames) node.name = name;
          set.resizeWithoutConstraints(originalWidth, originalHeight);
          throw error;
        }
      })()`, 30000);
    console.log(JSON.stringify(result));
  },

  /**
   * Compact flag badges inside column-built tables while preserving the table width.
   * Usage: bulk-operations.js --file <file> compact_flag_columns <columnIdsCsv>
   */
  async compact_flag_columns(columnIds) {
    const ids = csv(columnIds);
    if (!targetFileKey || !ids.length) throw new Error('Expected a file and Flags column IDs.');
    const result = await runFigmaCode(`
      (async () => {
        const ids = ${JSON.stringify(ids)};
        const columns = await Promise.all(ids.map(id => figma.getNodeByIdAsync(id)));
        const gap = 6;
        const label = chip => Object.keys(chip.componentProperties).find(key => key.startsWith('Label#'));
        const groups = [];
        const layouts = columns.map(column => {
          if (column?.type !== 'FRAME' || column.name !== 'Flags column') throw Error('Invalid Flags column');
          const table = column.parent;
          const actions = table.children.find(node => node.name === 'Actions column');
          if (!actions || table.layoutMode !== 'HORIZONTAL') throw Error('Expected a column-built table');
          for (const cell of column.children.filter(node => node.name === 'Attendance flags')) {
            const group = cell.children.find(node => node.type === 'FRAME' && node.name === 'Flags');
            if (!group) continue;
            const chips = group.children.filter(node => node.type === 'INSTANCE' && node.visible);
            if (!chips.length && group.children.some(node => node.type === 'TEXT')) continue;
            if (!chips.length || chips.some(chip => !label(chip))) throw Error('Expected linked flag badges');
            const remaining = chips.slice(1).reduce((total, chip) => {
              const value = chip.componentProperties[label(chip)].value;
              const count = value.match(/^\\+([0-9]+)(?: Flags?)?$/i);
              return total + (count ? Number(count[1]) : 1);
            }, 0);
            groups.push({ cell, group, chips, remaining });
          }
          return { column, actions, tableWidth: table.width };
        });
        const first = groups[0]?.chips[0];
        if (!first) throw Error('No flags found.');
        const sample = first.clone();
        let minimum;
        try {
          const values = [...Array.from({ length: 10 }, (_, digit) => '+' + digit), '+99',
            ...groups.filter(entry => entry.remaining).map(entry => '+' + entry.remaining)];
          const countWidth = Math.max(...values.map(value => {
            sample.setProperties({ [label(sample)]: value });
            return sample.width;
          }));
          minimum = Math.max(...groups.map(({ cell, chips }) =>
            cell.paddingLeft + chips[0].width + gap + countWidth + cell.paddingRight));
        } finally {
          sample.remove();
        }
        const width = Math.ceil(minimum / 4) * 4;
        for (const { column, actions } of layouts) {
          const delta = width - column.width;
          const actionMin = Math.max(...actions.children.map(cell => cell.paddingLeft + cell.paddingRight
            + cell.children.filter(child => child.visible && child.layoutSizingHorizontal !== 'FILL').reduce((sum, child) => sum + child.width, 0)
            + Math.max(0, cell.children.filter(child => child.visible).length - 1) * cell.itemSpacing));
          if (actions.width - delta < actionMin) throw Error('Insufficient space in Actions column');
        }
        const resize = (column, width) => {
          column.resize(width, column.height);
          for (const cell of column.children) {
            if (cell.layoutSizingHorizontal === 'FILL') continue;
            cell.resize(width, cell.height);
          }
        };
        for (const { column, actions } of layouts) {
          const newActionsWidth = actions.width - (width - column.width);
          resize(column, width);
          resize(actions, newActionsWidth);
        }
        for (const { group, chips, remaining } of groups) {
          group.layoutMode = 'HORIZONTAL';
          group.layoutWrap = 'NO_WRAP';
          group.itemSpacing = gap;
          group.counterAxisAlignItems = 'CENTER';
          group.layoutSizingVertical = 'HUG';
          if (remaining) {
            chips[1].setProperties({ [label(chips[1])]: '+' + remaining });
            chips[1].name = '+' + remaining;
          }
          for (const extra of chips.slice(2)) extra.remove();
        }
        const rows = groups.map(({ cell, group }) => {
          const chips = group.children.filter(node => node.visible);
          if (chips.length > 2 || chips.some(chip => chip.y !== chips[0].y)
            || chips.at(-1).x + chips.at(-1).width > group.width || cell.height !== 64) {
            throw Error('Flag badges did not fit on one line.');
          }
          return { id: cell.id, badges: chips.map(chip => chip.componentProperties[label(chip)].value) };
        });
        if (layouts.some(({ column, tableWidth }) => column.parent.width !== tableWidth)) {
          throw Error('Table width changed.');
        }
        figma.commitUndo();
        return { width, rows, columns: layouts.map(({ column, actions }) => [column.id, column.width, actions.width]) };
      })()
    `, 30000);
    console.log(JSON.stringify(result));
  },

  /**
   * Turn reusable avatar/name and action compositions into variants of Table cell.
   * Usage: bulk-operations.js --file <file> link_table_identity_and_actions <screenId> <tableCellSetId>
   */
  async link_table_identity_and_actions(screenId, setId) {
    if (!targetFileKey || !screenId || !setId) throw Error('Expected a file, screen and Table cell set.');
    const result = await runFigmaCode(`
      (async () => {
        const screen = await figma.getNodeByIdAsync(${JSON.stringify(screenId)});
        const set = await figma.getNodeByIdAsync(${JSON.stringify(setId)});
        if (screen?.type !== 'FRAME' || set?.type !== 'COMPONENT_SET') throw Error('Invalid screen or Table cell set.');
        figma.skipInvisibleInstanceChildren = true;
        const rowTables = screen.findAllWithCriteria({ types: ['FRAME'] }).filter(n =>
          n.children.some(c => c.name === 'Name column') && n.children.some(c => c.name === 'Actions column')
          && n.children[0]?.children.some(c => c.type === 'FRAME' && c.children?.some(x => x.name.endsWith(' avatar'))));
        const cells = rowTables.flatMap(table => table.children.filter(c => ['Name column', 'Actions column'].includes(c.name))
          .flatMap(column => column.children.filter(c => c.type === 'FRAME').flatMap(cell => {
            const parts = cell.children;
            const type = column.name === 'Name column' ? 'Avatar and name'
              : parts.length === 2 && parts.every(part => part.type === 'INSTANCE')
                ? (parts[0].name === 'Approve' ? 'Icon actions' : 'Status and action') : null;
            const tone = cell.fills.length ? 'Banded' : 'Plain';
            return type ? [{ cell, parts, type, tone }] : [];
          })));
        if (!cells.length) throw Error('No matching authored table cells.');
        const textKey = Object.keys(set.componentPropertyDefinitions).find(key => key.startsWith('Cell text#'));
        const valueProps = node => Object.fromEntries(Object.entries(node.componentProperties)
          .filter(([, property]) => property.type !== 'VARIANT' || property.value !== undefined)
          .map(([key, property]) => [key, property.value]));
        const archetypes = [...new Map(cells.map(entry => [entry.type, entry])).values()];
        const table = array => new Map(array.map(node => [node.name, node]));
        const masters = table(set.children);
        const specs = archetypes.flatMap(entry => ['Plain','Banded'].map((tone,index) => {
          const left = entry.type === 'Avatar and name';
          const name = 'Tone=' + tone + ', Alignment=' + (left ? 'Left' : 'Right')
            + ', Edge=' + (left ? 'Start' : 'End') + ', Content=' + entry.type;
          const base = masters.get('Tone=' + tone + ', Alignment=' + (left ? 'Left' : 'Right')
            + ', Edge=' + (left ? 'Start' : 'End') + ', Content=Text');
          if (!base) throw Error('Missing base Table cell variant: ' + name);
          return { ...entry, tone, name, base, x: 20 + index * 204, row: archetypes.indexOf(entry) };
        }));
        const originals = { width: set.width, height: set.height };
        const newMasters = [];
        const replacements = [];
        const copyContent = instance => instance.children.find(child => child.name === 'Cell contents');
        const fonts = new Map();
        for (const entry of archetypes) for (const part of entry.parts.filter(p => p.type === 'TEXT')) {
          for (const font of part.getRangeAllFontNames(0, part.characters.length)) fonts.set(JSON.stringify(font), font);
        }
        await Promise.all([...fonts.values()].map(font => figma.loadFontAsync(font)));
        try {
          for (const spec of specs) {
            if (masters.has(spec.name)) continue;
            const master = spec.base.clone();
            newMasters.push(master);
            set.appendChild(master);
            master.name = spec.name;
            master.resize(spec.cell.width, 64);
            master.x = spec.x;
            master.y = originals.height + 8 + spec.row * 88;
            const content = copyContent(master);
            for (const child of [...content.children]) child.remove();
            content.primaryAxisAlignItems = spec.type === 'Avatar and name' ? 'MIN' : 'MAX';
            content.itemSpacing = spec.cell.itemSpacing;
            for (const [index, part] of spec.parts.entries()) {
              const child = part.clone();
              content.appendChild(child);
              if (child.type === 'TEXT') {
                child.name = 'Name';
                child.componentPropertyReferences = { characters: textKey };
              } else {
                const names = spec.type === 'Avatar and name' ? ['Checkbox','Avatar']
                  : spec.type === 'Status and action' ? ['Status','Action'] : ['First action','Second action'];
                child.name = names[index];
                child.isExposedInstance = true;
                if (part.reactions.length) await child.setReactionsAsync(part.reactions);
              }
            }
            masters.set(spec.name, master);
          }
          if (newMasters.length) set.resize(originals.width,
            Math.max(originals.height, ...newMasters.map(n => n.y + n.height + 20)));
          for (const { cell, parts, type, tone } of cells) {
            const spec = specs.find(entry => entry.type === type && entry.tone === tone);
            const master = masters.get(spec.name);
            const instance = master.createInstance();
            replacements.push({ cell, instance });
            const name = parts.find(p => p.type === 'TEXT');
            if (name) instance.setProperties({ [textKey]: name.characters });
            const content = copyContent(instance);
            for (const [index, original] of parts.entries()) {
              const part = content.children[index];
              if (original.type === 'INSTANCE') {
                part.setProperties(valueProps(original));
                if (JSON.stringify(part.reactions) !== JSON.stringify(original.reactions)) {
                  await part.setReactionsAsync(original.reactions);
                }
              }
              if (JSON.stringify(part.reactions) !== JSON.stringify(original.reactions)
                || part.width !== original.width || part.height !== original.height
                || Math.abs(content.x + part.x - original.x) > 0.05
                || Math.abs(content.y + part.y - original.y) > 0.05
                || (name === original && part.characters !== name.characters)) {
                throw Error('Variant failed geometry, content or prototype check for ' + cell.id + '/' + original.name);
              }
            }
            if (instance.width !== cell.width || instance.height !== cell.height) throw Error('Table cell size changed.');
            instance.name = cell.name;
          }
          const linked = [];
          for (const { cell, instance } of replacements) {
            const column = cell.parent;
            const index = column.children.indexOf(cell);
            const originalId = cell.id;
            column.insertChild(index, instance);
            instance.layoutSizingHorizontal = 'FILL';
            cell.remove();
            linked.push([originalId, instance.id]);
          }
          figma.commitUndo();
          return { linked, masters: newMasters.map(n => [n.id,n.name]) };
        } catch (error) {
          for (const { cell, instance } of replacements) if (!cell.removed) instance.remove();
          if (!replacements.some(({ cell }) => cell.removed)) {
            for (const master of newMasters) master.remove();
            set.resize(originals.width, originals.height);
          }
          throw error;
        }
      })()
    `, 55000);
    console.log(JSON.stringify(result));
  },

  /**
   * Create linked Board and Table shells for an existing role prototype.
   * Usage: bulk-operations.js --file <file> build_hiring_role_shells <avatarPng>
   */
  async build_hiring_role_shells(avatarPath) {
    if (!targetFileKey || !avatarPath) throw Error('Expected a file and a role creator image.');
    const creatorImage = fs.readFileSync(avatarPath).toString('base64');
    const result = await runFigmaCode(`
      (async () => {
        const node = id => figma.getNodeByIdAsync(id);
        const section = await node('130:15534');
        const template = await node('254:154578');
        const navSet = await node('127:13376');
        const names = ['Product Designer · Board', 'Product Designer · Table'];
        if (section.children.some(child => names.includes(child.name))) throw Error('Hiring shells are already present.');
        const ids = {
          press: '128:10646', icon: '127:12730', success: '136:19528', neutral: '136:19524',
          segment: '127:12073', field: '127:11896', separator: '210:106100', compactSeparator: '210:106102',
          photo: '128:10686', briefcase: '274:157806', copy: '274:157713', filter: '274:157680',
          sparkles: '274:157695', info: '210:99425', search: '274:157575'
        };
        const deps = Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([key,id]) => [key,await node(id)])));
        const [eyebrow, heading, sectionTitle, body, small] = await Promise.all(
          ['254:154722','254:154723','254:154763','254:154727','127:11604'].map(node));
        await Promise.all(['Regular','Medium'].map(style => figma.loadFontAsync({ family:'Atyp Display', style })));
        const variables = Object.fromEntries(await Promise.all(Object.entries({
          primary:'127:10543', secondary:'127:10554', muted:'127:10555', neutral:'127:10547',
          link:'145:31973', positive:'127:10564', error:'139:42438'
        }).map(async ([key,id]) => [key,await figma.variables.getVariableByIdAsync('VariableID:'+id)])));
        const fill = role => [figma.variables.setBoundVariableForPaint(
          { type:'SOLID', color:{ r:0,g:0,b:0 } }, 'color', variables[role])];
        const make = (p, name, axis, gap, padding = [0,0,0,0]) => {
          const f = figma.createFrame();
          f.name = name;
          f.fills = [];
          f.layoutMode = axis;
          f.counterAxisAlignItems = 'CENTER';
          f.itemSpacing = gap;
          [f.paddingTop, f.paddingRight, f.paddingBottom, f.paddingLeft] = padding;
          p.appendChild(f);
          f.layoutSizingHorizontal = 'HUG';
          f.layoutSizingVertical = 'HUG';
          return f;
        };
        const makeText = async (p, source, value, role) => {
          const tx = figma.createText();
          p.appendChild(tx);
          await tx.setTextStyleIdAsync(source.textStyleId);
          tx.characters = value;
          tx.name = value;
          tx.fills = role ? fill(role) : source.fills;
          tx.textAutoResize = 'WIDTH_AND_HEIGHT';
          return tx;
        };
        const addInstance = (p, master, name, props = {}) => {
          if (!master || master.type !== 'COMPONENT') throw Error('Missing component for ' + name);
          const i = master.createInstance();
          p.appendChild(i);
          i.name = name;
          i.setProperties(props);
          return i;
        };
        const badge = (p, name, master=deps.neutral) => addInstance(p, master, name, { 'Label#136:232':name });
        const button = (p, name, icon) => addInstance(p, deps.press, name,
          { 'Label#128:65':name,'Show icon#128:56':!!icon,...(icon?{'Icon#128:1387':icon.id}:{}) });
        const iconButton = (p, name, icon, fit='Hug') => addInstance(p, deps.icon, name,
          { 'Icon#129:1740':icon.id, Fit:fit, 'Show badge#127:92':false });
        const vertices = async (p) => {
          const separator = addInstance(p, deps.separator, 'Section divider');
          separator.layoutSizingHorizontal = 'FILL';
          return separator;
        };
        const cap = parent => {
          const sep = addInstance(parent,deps.compactSeparator,'Metadata divider');
          sep.layoutSizingHorizontal = 'FIXED';
          return sep;
        };
        const created = [];
        let nav;
        let createdNav = false;
        const navHeight = navSet.height;
        try {
          nav = navSet.children.find(n => n.name==='Selected item=Hiring, Orientation=Vertical');
          if (!nav) {
            const raw = await node('127:13375');
            nav = raw.clone();
            navSet.appendChild(nav);
            createdNav = true;
            nav.name = 'Selected item=Hiring, Orientation=Vertical';
            const menu = nav.children.find(n=>n.name==='Navigation - Main navigation');
            for (const button of menu.children.filter(n=>n.type==='INSTANCE')) button.setProperties({State:'Default'});
            const hiring = addInstance(menu, await node('232:179230'), 'Button - Hiring', { 'Icon#128:1722':deps.briefcase.id });
            menu.insertChild(4,hiring);
            nav.x = 20;
            nav.y = navHeight + 16;
            navSet.resizeWithoutConstraints(navSet.width, nav.y + nav.height + 20);
          }
          const render = async (view) => {
            const screen = template.clone();
            created.push(screen);
            section.appendChild(screen);
            screen.name = 'Product Designer · ' + view;
            const workspace = screen.children.find(n=>n.name==='Workspace');
            const rail = workspace.children.find(n=>n.name==='Navigation rail');
            rail.swapComponent(nav);
            rail.setProperties({ 'Show utility navigation#232:299':true });
            for (const item of rail.children[0].children.filter(node => node.type === 'INSTANCE')) {
              item.setProperties({ State: item.name === 'Button - Hiring' ? 'Selected' : 'Default' });
            }
            const hiringRail = rail.findOne(n=>n.type==='INSTANCE' && n.name==='Button - Hiring');
            if (hiringRail?.componentProperties.State.value!=='Selected') throw Error('Expected selected Hiring navigation.');
            const main = workspace.children.find(n=>n.name==='Time & Attendance workspace');
            main.name = 'Hiring role workspace';
            const surface = main.children.find(n=>n.name==='Workspace panel surface');
            for (const old of [...main.children]) if (old !== surface) old.remove();

            const intro = make(main,'Role overview','VERTICAL',12,[16,20,16,20]);
            intro.layoutSizingHorizontal = 'FILL';
            intro.counterAxisAlignItems = 'MIN';
            await makeText(intro,eyebrow,'Hiring');
            const headingRow = make(intro,'Role title and settings','HORIZONTAL',12);
            headingRow.layoutSizingHorizontal = 'FILL';
            headingRow.primaryAxisAlignItems = 'SPACE_BETWEEN';
            const title = make(headingRow,'Role title and status','HORIZONTAL',10);
            await makeText(title,heading,'Product Designer');
            badge(title,'Active',deps.success);
            iconButton(title,'Help for Product Designer',deps.info);
            button(headingRow,'Settings');

            const meta = make(intro,'Role details and application link','HORIZONTAL',14);
            const creator = make(meta,'Role creator','HORIZONTAL',8);
            const photo = addInstance(creator,deps.photo,'John Mark');
            photo.rescale(32/44);
            const image = figma.createImage(figma.base64Decode(${JSON.stringify(creatorImage)}));
            const avatarImage = photo.findOne(n=>n.type==='INSTANCE' && n.name==='Avatar image');
            if (!avatarImage) throw Error('Missing linked avatar image.');
            const imageLayer = avatarImage.children.find(node => node.name === 'Image');
            imageLayer.fills = [{ type:'IMAGE', scaleMode:'FILL', imageHash:image.hash }];
            avatarImage.cornerRadius = 16;
            await makeText(creator,small,'Role creator','secondary');
            await makeText(creator,eyebrow,'John Mark','primary');
            cap(meta);
            const target = make(meta,'Hiring target','HORIZONTAL',8);
            await makeText(target,small,'Hiring target','secondary');
            await makeText(target,eyebrow,'2 of 4 filled','primary');
            cap(meta);
            const posting = make(meta,'Application status and link','HORIZONTAL',8);
            const dot = figma.createEllipse();
            posting.appendChild(dot);
            dot.resize(6,6);
            dot.name = 'Accepting applications';
            dot.fills = fill('positive');
            await makeText(posting,body,'Accepting applications','primary');
            const url = await makeText(posting,eyebrow,'careers.paidhr.com/product-designer','link');
            url.setRangeHyperlink(0,url.characters.length,{type:'URL',value:'https://careers.paidhr.com/product-designer'});
            iconButton(posting,'Copy application link',deps.copy);

            const alert = make(intro,'Email connection notice','HORIZONTAL',12,[4,12,4,12]);
            alert.layoutSizingHorizontal = 'FILL';
            alert.cornerRadius = 8;
            alert.fills = fill('neutral');
            const alertIcon = addInstance(alert,deps.info,'Email connection warning');
            alertIcon.resize(16,16);
            for (const shape of alertIcon.findAll(n=>n.type==='VECTOR')) {
              if (shape.fills.length) shape.fills = fill('error');
            }
            const message = await makeText(alert,body,'careers@example.com is disconnected, so no emails can be sent for this role.','primary');
            message.textAutoResize = 'TRUNCATE';
            message.layoutSizingHorizontal = 'FILL';
            message.textTruncation = 'ENDING';
            message.maxLines = 1;
            const linkMaster = (await node('128:10656')).children.find(n=>n.name==='State=Default, Appearance=Text link');
            addInstance(alert,linkMaster,'Open email connection',{'Label#128:65':'Open email connection','Show icon#128:56':false});

            await vertices(main);
            const candidates = make(main,'Candidates','VERTICAL',14,[14,20,20,20]);
            candidates.layoutSizingHorizontal = 'FILL';
            candidates.counterAxisAlignItems = 'MIN';
            const toolbar = make(candidates,'Candidates heading and controls','HORIZONTAL',16);
            toolbar.layoutSizingHorizontal = 'FILL';
            const identity = make(toolbar,'Candidate count and actions','HORIZONTAL',8);
            await makeText(identity,sectionTitle,'Candidates');
            badge(identity,'23');
            const menuButton = addInstance(identity,linkMaster,'Candidate actions',{'Label#128:65':'Actions','Show icon#128:56':true});
            menuButton.setProperties({'Icon#128:1387':'274:157551'});
            const flexible = make(toolbar,'Toolbar spacing','HORIZONTAL',0);
            flexible.layoutSizingHorizontal='FILL';
            flexible.resize(1,1);
            flexible.layoutSizingVertical = 'FIXED';
            const search = addInstance(toolbar,deps.field,'Search candidates',
              {'Placeholder#150:10':'Search candidates by name','Show leading icon#128:189':true,'Leading icon#128:1402':deps.search.id});
            search.resize(240,44);
            button(toolbar,'Filters',deps.filter);
            button(toolbar,'Search with AI',deps.sparkles);
            cap(toolbar);
            const segment = addInstance(toolbar,deps.segment,'Candidate view');
            for (const [index, child] of segment.children.entries()) {
              const label = ['Board','Table'][index];
              child.setProperties({'Label#127:3':label,State:view===label?'Selected':'Default'});
              child.name = label;
            }

            return {id:screen.id, candidateArea:candidates.id, segment:segment.id, workspace:main.id,
              toolbar:[toolbar.width,toolbar.height], header:[intro.width,intro.height], roleLink:url.id};
          };
          const board = await render('Board');
          const table = await render('Table');
          figma.commitUndo();
          return {board,table,nav:nav.id,section:section.id};
        } catch (error) {
          for (const screen of created) if (!screen.removed) screen.remove();
          if (createdNav && !nav.removed) {
            nav.remove();
            navSet.resizeWithoutConstraints(navSet.width,navHeight);
          }
          throw error;
        }
      })()
    `, 55000);
    console.log(JSON.stringify(result));
  },

};

// Build one carousel section from a manifest, reusing live copy and logo variants.
operations.compose_campaign_carousel = async function (manifestPath) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const images = manifest.slides.map(slide => fs.readFileSync(
    path.resolve(path.dirname(manifestPath), slide.image),
  ).toString('base64'));

  async function compose(spec, artwork) {
    const anchor = await figma.getNodeByIdAsync(spec.anchor);
    if (!anchor || anchor.type !== 'SECTION' || anchor.parent.type !== 'PAGE') {
      throw new Error('Expected an existing page-level section as the placement anchor.');
    }
    const page = anchor.parent;
    await page.loadAsync();
    const pos = {
      x: anchor.x + (spec.offsetX ?? 0),
      y: anchor.y + (spec.offsetY ?? anchor.height + spec.offset),
    };
    const cardWidth = anchor.children[0].width;
    const cardHeight = anchor.children[0].height;
    const gap = 40;
    const pad = 100;
    const width = 2 * pad + spec.slides.length * cardWidth + (spec.slides.length - 1) * gap;
    const height = 2 * pad + cardHeight;
    const logo = await figma.getNodeByIdAsync(spec.logo);
    if (!logo || logo.type !== 'INSTANCE') throw new Error('Missing source logo instance.');
    const fonts = {};
    for (const style of ['Semibold', 'Regular', 'Medium']) {
      const font = { family: spec.font, style: spec.fontStyles?.[style] || style };
      await figma.loadFontAsync(font);
      fonts[style] = font;
    }
    const copy = new Map();
    for (const slide of spec.slides) {
      for (const item of slide.text) {
        const node = await figma.getNodeByIdAsync(item.source);
        if (!node || node.type !== 'TEXT') throw new Error('Missing source copy ' + item.source);
        copy.set(item.source, node.characters);
      }
    }
    const rgb = hex => {
      const value = parseInt(hex.slice(1), 16);
      return { r: (value >> 16) / 255, g: (value >> 8 & 255) / 255, b: (value & 255) / 255 };
    };
    const painted = (hex, opacity = 1) => [{ type: 'SOLID', color: rgb(hex), opacity }];
    const position = (node, parent, x, y) => {
      parent.appendChild(node);
      node.x = x;
      node.y = y;
    };
    const rectangle = (parent, name, box, fills) => {
      const [x, y, w, h, radius = 0] = box;
      const node = figma.createRectangle();
      node.name = name;
      node.resize(w, h);
      node.cornerRadius = radius;
      node.fills = fills;
      position(node, parent, x, y);
      return node;
    };
    const collision = page.children.find(node =>
      node.x < pos.x + width && node.x + node.width > pos.x &&
      node.y < pos.y + height && node.y + node.height > pos.y
    );
    if (collision) throw new Error('Destination overlaps ' + collision.name + ' (' + collision.id + ').');

    const set = figma.createSection();
    try {
      set.name = spec.name;
      set.fills = painted(spec.sectionColor);
      page.appendChild(set);
      set.x = pos.x;
      set.y = pos.y;
      set.resizeWithoutConstraints(width, height);
      const cards = [];

      for (const [i, slide] of spec.slides.entries()) {
        const card = figma.createFrame();
        card.name = slide.name;
        card.resize(cardWidth, cardHeight);
        card.clipsContent = true;
        card.fills = painted(spec.background);
        position(card, set, pad + (cardWidth + gap) * i, pad);

        const image = figma.createImage(figma.base64Decode(artwork[i]));
        rectangle(card, slide.artName, spec.artBox, [
          { type: 'IMAGE', imageHash: image.hash, scaleMode: 'FILL' },
        ]);
        const mark = logo.clone();
        position(mark, card, spec.logoX ?? spec.inset, spec.logoY);
        mark.setProperties({ Color: spec.logoColor });
        mark.rescale(spec.logoWidth / mark.width);
        mark.name = 'PaidHR';

        const textLayers = [];
        for (const item of slide.text) {
          const text = figma.createText();
          position(text, card, item.x, item.y);
          text.fontName = fonts[item.style];
          text.fontSize = item.size;
          text.fills = painted(item.color);
          text.characters = copy.get(item.source);
          text.name = item.name;
          text.textAutoResize = 'HEIGHT';
          text.resize(item.width, text.height);
          text.textAlignHorizontal = item.align || 'LEFT';
          text.letterSpacing = { unit: 'PERCENT', value: item.tracking || 0 };
          text.lineHeight = { unit: 'PERCENT', value: item.leading || 110 };
          if (item.emphasis) {
            const start = text.characters.indexOf(item.emphasis);
            if (start < 0) throw new Error('Emphasis does not match source copy in ' + slide.name);
            text.setRangeFills(start, start + item.emphasis.length, painted(spec.accent));
          }
          while (text.height > item.maxHeight && text.fontSize > item.minSize) {
            text.fontSize -= 1;
          }
          if (text.height > item.maxHeight || text.y + text.height > cardHeight) {
            throw new Error('Text exceeds its reserved area in ' + slide.name + ' / ' + item.name);
          }
          textLayers.push({ id: text.id, characters: text.characters, size: text.fontSize, y: text.y, height: text.height });
        }

        const progressWidth = (spec.slides.length - 1) * 34 + 28;
        const progressX = i === spec.slides.length - 1 ? cardWidth - spec.inset - progressWidth : spec.inset;
        for (let j = 0; j < spec.slides.length; j += 1) {
          rectangle(card, j === i ? 'Current slide' : 'Carousel progress',
            [progressX + j * 34, spec.progressY, 28, 5, 2.5],
            painted(j === i ? spec.accent : spec.foreground, j === i ? 1 : 0.24));
        }
        if (i < spec.slides.length - 1) {
          const arrow = figma.createNodeFromSvg('<svg width="32" height="24" viewBox="0 0 32 24" xmlns="http://www.w3.org/2000/svg"><path d="M2 12h25m-9-8 9 8-9 8" fill="none" stroke="' + spec.accent + '" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>');
          arrow.name = 'Swipe arrow';
          position(arrow, card, cardWidth - spec.inset - 32, spec.progressY - 10);
        }
        cards.push({ id: card.id, width: card.width, height: card.height, logo: mark.id, textLayers });
      }
      figma.commitUndo();
      return { id: set.id, name: set.name, cards };
    } catch (error) {
      set.remove();
      throw error;
    }
  }

  const result = await runFigmaCode(
    '(' + compose.toString() + ')(...' + JSON.stringify([manifest, images]) + ')',
    120000,
  );
  console.log(JSON.stringify(result));
};

// Duplicate a carousel and swap its artwork while preserving the slide layouts.
operations.clone_carousel_with_artwork = async function (manifestPath) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const artwork = manifest.slides.map(slide => fs.readFileSync(
    path.resolve(path.dirname(manifestPath), slide.image),
  ).toString('base64'));

  async function cloneWithArtwork(spec, images) {
    const source = await figma.getNodeByIdAsync(spec.source);
    if (!source || source.type !== 'SECTION' || source.parent.type !== 'PAGE') {
      throw new Error('Expected a page-level carousel section.');
    }
    const page = source.parent;
    await page.loadAsync();
    if (source.children.length !== spec.slides.length ||
        source.children.some((node, i) => node.id !== spec.slides[i].source)) {
      throw new Error('The carousel slides changed since the artwork was prepared.');
    }

    const artworkIndices = source.children.map((frame, i) => {
      const index = frame.children.findIndex(node => node.id === spec.slides[i].art);
      const layer = frame.children[index];
      if (layer?.type !== 'RECTANGLE' || layer.fills.length !== 1 || layer.fills[0].type !== 'IMAGE') {
        throw new Error('Expected a single image fill on ' + frame.name + '.');
      }
      return index;
    });
    const x = source.x + source.width + spec.gap;
    const y = source.y;
    const collision = page.children.find(node =>
      node.x < x + source.width && node.x + node.width > x &&
      node.y < y + source.height && node.y + node.height > y
    );
    if (collision) throw new Error('Destination overlaps ' + collision.name + ' (' + collision.id + ').');

    const copy = source.clone();
    try {
      copy.name = spec.name;
      copy.x = x;
      copy.y = y;
      const slides = copy.children.map((frame, i) => {
        const layer = frame.children[artworkIndices[i]];
        const image = figma.createImage(figma.base64Decode(images[i]));
        layer.name = spec.slides[i].name;
        layer.fills = [{ ...layer.fills[0], imageHash: image.hash }];
        return { id: frame.id, art: layer.id };
      });
      figma.commitUndo();
      return { id: copy.id, name: copy.name, slides };
    } catch (error) {
      copy.remove();
      throw error;
    }
  }

  const result = await runFigmaCode(
    '(' + cloneWithArtwork.toString() + ')(...' + JSON.stringify([manifest, artwork]) + ')',
    120000,
  );
  console.log(JSON.stringify(result));
};

// Lay out editable headlines with artwork placed in the same rows as the words.
operations.compose_inline_art_carousel = async function (manifestPath) {
  const spec = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const assets = spec.assets.map(file => fs.readFileSync(
    path.resolve(path.dirname(manifestPath), file),
  ).toString('base64'));

  async function compose(manifest, assets) {
    const source = await figma.getNodeByIdAsync(manifest.anchor);
    const logo = await figma.getNodeByIdAsync(manifest.logo);
    if (source?.type !== 'SECTION' || source.parent.type !== 'PAGE' || logo?.type !== 'INSTANCE') {
      throw new Error('Expected a page-level section and a linked logo.');
    }
    const page = source.parent;
    await page.loadAsync();
    const [headline, small] = [
      { family: 'Gilroy', style: 'SemiBold' },
      { family: 'Gilroy', style: 'Medium' },
    ];
    await Promise.all([figma.loadFontAsync(headline), figma.loadFontAsync(small)]);
    const nodes = new Map();
    for (const slide of manifest.slides) {
      const keys = [slide.headline, slide.label, slide.footer, slide.arrow].filter(Boolean);
      for (const id of keys) {
        const node = await figma.getNodeByIdAsync(id);
        if (node?.type !== 'TEXT') throw new Error('Source copy is missing: ' + id);
        nodes.set(id, node.characters);
      }
      const normalize = value => value.trim().replace(/\s+/g, ' ');
      const visibleCopy = slide.lines.flat().filter(item => item.text).map(item => item.text).join(' ');
      if (normalize(visibleCopy) !== normalize(nodes.get(slide.headline))) {
        throw new Error('Reflowed headline differs from source: ' + slide.name);
      }
    }

    const x = source.x + manifest.offsetX;
    const y = source.y + manifest.offsetY;
    const width = source.width;
    const height = source.height;
    const cardWidth = source.children[0].width;
    const cardHeight = source.children[0].height;
    const padding = source.children[0].x;
    const pitch = source.children[1].x - padding;
    if (page.children.some(n => n.x < x + width && n.x + n.width > x &&
        n.y < y + height && n.y + n.height > y)) {
      throw new Error('The destination is no longer clear.');
    }

    const paint = (hex, opacity = 1) => {
      const int = parseInt(hex.slice(1), 16);
      return [{ type: 'SOLID', color: {
        r: (int >> 16) / 255, g: (int >> 8 & 255) / 255, b: (int & 255) / 255,
      }, opacity }];
    };
    const place = (node, parent, x, y) => {
      parent.appendChild(node);
      node.x = x;
      node.y = y;
      return node;
    };
    const makeText = (parent, value, font, size, color, name) => {
      const t = place(figma.createText(), parent, 0, 0);
      t.fontName = font;
      t.fontSize = size;
      t.letterSpacing = { unit: 'PERCENT', value: font === headline ? -3 : 0 };
      t.lineHeight = { unit: 'PERCENT', value: 102 };
      t.textAutoResize = 'WIDTH_AND_HEIGHT';
      t.characters = value;
      t.fills = paint(color);
      t.name = name || value;
      return t;
    };
    const rect = (parent, name, w, h, round, fills) => {
      const r = place(figma.createRectangle(), parent, 0, 0);
      r.name = name;
      r.resize(w, h);
      r.cornerRadius = round;
      r.fills = fills;
      return r;
    };
    const section = figma.createSection();
    try {
      place(section, page, x, y);
      section.name = manifest.name;
      section.fills = paint('#0C1B3D');
      section.resizeWithoutConstraints(width, height);
      const cards = [];
      for (const [index, slide] of manifest.slides.entries()) {
        const card = place(figma.createFrame(), section, padding + index * pitch, padding);
        card.name = slide.name;
        card.resize(cardWidth, cardHeight);
        card.clipsContent = true;
        card.fills = paint(slide.background);

        const mark = place(logo.clone(), card, 76, 62);
        mark.setProperties({ Color: slide.logoColor });
        mark.rescale(184 / mark.width);
        mark.name = 'PaidHR';
        const rows = slide.lines.map((items, i) => {
          const frame = place(figma.createFrame(), card, 0, 0);
          frame.name = 'Headline line ' + (i + 1);
          frame.fills = [];
          const children = items.map(item => {
            if (item.text) {
              return makeText(frame, item.text, headline, slide.size,
                item.accent ? slide.accent : slide.foreground);
            }
            const image = figma.createImage(figma.base64Decode(assets[item.image]));
            const art = rect(frame, item.name, item.width, item.height, 25, [
              { type: 'IMAGE', scaleMode: 'FILL', imageHash: image.hash },
            ]);
            return art;
          });
          return { frame, children };
        });
        let size = slide.size;
        const gap = 22;
        const rowWidth = row => row.children.reduce((total, n) => total + n.width, 0) +
          gap * (row.children.length - 1);
        while (rows.some(row => rowWidth(row) > cardWidth - 124) && size > 67) {
          size -= 1;
          for (const row of rows) {
            for (const node of row.children) if (node.type === 'TEXT') node.fontSize = size;
          }
        }
        if (rows.some(row => rowWidth(row) > cardWidth - 124)) {
          throw new Error('A headline row is too wide: ' + slide.name);
        }
        const rowHeights = rows.map(row => Math.max(...row.children.map(node => node.height)));
        const rowGap = 5;
        const blockHeight = rowHeights.reduce((sum, h) => sum + h, 0) + rowGap * (rows.length - 1);
        let top = (cardHeight - blockHeight) / 2 - (slide.brandLine ? 33 : 0);
        if (slide.label) {
          const label = makeText(card, nodes.get(slide.label), small, 39, slide.foreground, 'Audience');
          label.x = (cardWidth - label.width) / 2;
          label.y = top - label.height - 36;
        }
        for (const [i, row] of rows.entries()) {
          const w = rowWidth(row);
          const h = rowHeights[i];
          row.frame.resize(w, h);
          row.frame.x = (cardWidth - w) / 2;
          row.frame.y = top;
          let left = 0;
          for (const node of row.children) {
            node.x = left;
            node.y = (h - node.height) / 2;
            left += node.width + gap;
          }
          top += h + rowGap;
        }
        if (slide.brandLine) {
          const brandLine = makeText(card, nodes.get(slide.footer), small, 36, slide.foreground, 'Brand line');
          brandLine.x = (cardWidth - brandLine.width) / 2;
          brandLine.y = top + 46;
        } else {
          const swipe = makeText(card, nodes.get(slide.footer) + ' ' + nodes.get(slide.arrow),
            small, 31, slide.accent, 'Swipe');
          swipe.x = cardWidth - 76 - swipe.width;
          swipe.y = 1250;
        }
        const progressX = slide.brandLine ? cardWidth - 76 - (manifest.slides.length * 34 - 6) : 76;
        for (let i = 0; i < manifest.slides.length; i += 1) {
          const current = i === index;
          const tick = rect(card, current ? 'Current slide' : 'Carousel progress',
            28, 5, 2.5, paint(current ? slide.accent : slide.foreground, current ? 1 : 0.26));
          tick.x = progressX + i * 34;
          tick.y = 1265;
        }
        cards.push({ id: card.id, name: card.name, rows: rows.map(row => row.frame.id), size });
      }
      figma.commitUndo();
      return { id: section.id, name: section.name, cards };
    } catch (error) {
      section.remove();
      throw error;
    }
  }

  const result = await runFigmaCode(
    '(' + compose.toString() + ')(...' + JSON.stringify([spec, assets]) + ')',
    120000,
  );
  console.log(JSON.stringify(result));
};

// Restyle selected carousel slides in place, leaving their copy and layout editable.
operations.style_inline_carousel = async function (manifestPath, slideNumbers) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const selected = csv(slideNumbers).map(Number);
  const slides = manifest.slides.filter((slide, i) => !selected.length || selected.includes(i + 1));
  const inputs = slides.map(slide => ({
    ...slide,
    art: slide.art.map(item => ({
      ...item,
      bytes: item.image ? fs.readFileSync(path.resolve(path.dirname(manifestPath), item.image)).toString('base64') : null,
    })),
  }));

  async function styleSlides(sectionId, slides) {
    const section = await figma.getNodeByIdAsync(sectionId);
    if (section?.type !== 'SECTION') throw new Error('The selected carousel section is missing.');
    const rgb = hex => {
      const n = parseInt(hex.slice(1), 16);
      return { r: (n >> 16) / 255, g: (n >> 8 & 255) / 255, b: (n & 255) / 255 };
    };
    const solid = (hex, opacity = 1) => ({ type: 'SOLID', opacity, color: rgb(hex) });
    const gradient = (type, transform, stops) => ({
      type, gradientTransform: transform,
      gradientStops: stops.map(([position, hex, a]) => ({ position, color: { ...rgb(hex), a } })),
    });
    const prepared = [];
    for (const slide of slides) {
      const frame = await figma.getNodeByIdAsync(slide.id);
      if (frame?.parent?.id !== sectionId || frame.children.some(n => n.name === 'Background / Cobalt arcs')) {
        throw new Error('The slide is missing or already styled: ' + slide.id);
      }
      const mark = await figma.getNodeByIdAsync(slide.mark);
      if (mark?.type !== 'INSTANCE' || mark.parent.id !== frame.id) {
        throw new Error('The slide logo is missing: ' + slide.id);
      }
      const content = [];
      for (const item of [...slide.text, ...slide.art]) {
        const node = await figma.getNodeByIdAsync(item.id);
        const isTextOrMarker = Boolean(item.color);
        if (!node || (!isTextOrMarker && node.fills[0]?.imageHash !== item.hash)) {
          throw new Error('The slide content changed before styling: ' + item.id);
        }
        content.push({ node, fills: node.fills,
          replacement: isTextOrMarker
            ? [solid(item.color, item.opacity)]
            : item.bytes
              ? [{ ...node.fills[0], imageHash: figma.createImage(figma.base64Decode(item.bytes)).hash }]
              : null,
          name: node.name, nextName: item.name,
        });
      }
      prepared.push({ frame, mark, logoColor: mark.componentProperties.Color.value, content, backdrop: null });
    }

    const idTransform = [[1, 0, 0], [0, 1, 0]];
    const makeRect = (parent, name, x, y, w, h, fill) => {
      const node = figma.createRectangle();
      parent.appendChild(node);
      node.name = name;
      node.resize(w, h);
      node.x = x;
      node.y = y;
      node.fills = [fill];
      return node;
    };
    try {
      for (const [i, entry] of prepared.entries()) {
        const { frame, mark, content } = entry;
        const { width, height } = frame;
        const backdrop = figma.createFrame();
        entry.backdrop = backdrop;
        backdrop.name = 'Background / Cobalt arcs';
        frame.insertChild(0, backdrop);
        backdrop.x = 0;
        backdrop.y = 0;
        backdrop.resize(width, height);
        backdrop.clipsContent = true;
        backdrop.fills = [];
        const base = makeRect(backdrop, 'Ink blue and fine grain', 0, 0, width, height,
          gradient('GRADIENT_LINEAR', [[0, 1, 0], [1, 0, 0]], [
            [0, '#0C1B3D', 1], [.56, '#081533', 1], [1, '#03091D', 1],
          ]));
        base.effects = [{
          type: 'NOISE', visible: true, noiseType: 'MONOTONE', noiseSize: .85, density: .64,
          color: { ...rgb('#9FBAFB'), a: .075 },
        }];
        const phase = slides[i].phase;
        const glow = (name, x, y, w, h, a) => makeRect(backdrop, name, x, y, w, h,
          gradient('GRADIENT_RADIAL', idTransform, [[0, '#004AF5', a], [.47, '#003ED3', a * .50], [1, '#004AF5', 0]]));
        glow('Upper cobalt bloom', 290 + phase, -455, 1460, 1100, .58);
        glow('Lower cobalt bloom', -795 + phase, 845, 1700, 1050, .48);

        const arcs = (name, cx, cy, radii) => {
          for (const [i, r] of radii.entries()) {
            const ellipse = figma.createEllipse();
            backdrop.appendChild(ellipse);
            ellipse.name = name;
            ellipse.resize(r * 2, r * 2);
            ellipse.x = cx - r;
            ellipse.y = cy - r;
            ellipse.fills = [];
            ellipse.strokes = [solid('#89B1FE', i === 1 ? .28 : .16)];
            ellipse.strokeWeight = i === 1 ? 2.3 : 1.5;
          }
        };
        arcs('Upper orbit line', width + 23 + phase, 45, [270, 350, 430, 522]);
        arcs('Lower orbit line', -52 + phase, height + 2, [260, 347, 439, 530]);
        mark.setProperties({ Color: 'white' });
        for (const item of content) {
          if (item.replacement) item.node.fills = item.replacement;
          if (item.nextName) item.node.name = item.nextName;
        }
      }
      figma.commitUndo();
      return prepared.map(({ frame, backdrop }) => ({ slide: frame.id, background: backdrop.id }));
    } catch (error) {
      for (const { backdrop, content, mark, logoColor } of prepared) {
        if (!backdrop) continue;
        backdrop.remove();
        mark.setProperties({ Color: logoColor });
        for (const { node, fills, name } of content) {
          node.fills = fills;
          node.name = name;
        }
      }
      throw error;
    }
  }

  const result = await runFigmaCode(
    '(' + styleSlides.toString() + ')(...' + JSON.stringify([manifest.section, inputs]) + ')',
    120000,
  );
  console.log(JSON.stringify(result));
};


function drawIllustrativeNode(item, parent, regular, medium) {
  const color = hex => ({
    r: parseInt(hex.slice(0, 2), 16) / 255,
    g: parseInt(hex.slice(2, 4), 16) / 255,
    b: parseInt(hex.slice(4, 6), 16) / 255
  });
  const paint = hex => [{ type: 'SOLID', color: color(hex) }];
  const isText = item.value !== undefined;
  const node = isText ? figma.createText() : item.children ? figma.createFrame() : figma.createRectangle();
  parent.appendChild(node);
  node.name = item.name;
  node.x = item.x;
  node.y = item.y;
  if (isText) {
    node.fontName = item.medium ? medium : regular;
    node.fontSize = item.size;
    node.lineHeight = { unit: 'PIXELS', value: Math.round(item.size * 1.35) };
    node.characters = item.value;
    node.textAutoResize = 'NONE';
    node.resize(item.w, 1);
    node.textAutoResize = 'HEIGHT';
    node.fills = paint(item.color);
    return node;
  }
  node.resize(item.w, item.h);
  node.fills = item.fill ? paint(item.fill) : [];
  if (item.gradient) {
    node.fills = [{
      type: 'GRADIENT_LINEAR',
      gradientTransform: [[0.65, 0.35, 0], [-0.35, 0.65, 0.35]],
      gradientStops: item.gradient.map((hex, position) => ({ position, color: { ...color(hex), a: 1 } }))
    }];
  }
  if (item.stroke) {
    node.strokes = paint(item.stroke);
    node.strokeAlign = 'INSIDE';
  }
  node.cornerRadius = item.r ?? 0;
  if (item.children) {
    node.clipsContent = true;
    for (const child of item.children) drawIllustrativeNode(child, node, regular, medium);
  }
  if (item.shadow) node.effects = [{
    type: 'DROP_SHADOW', color: { r: 0.12, g: 0.22, b: 0.4, a: 0.15 },
    radius: 24, spread: 0, offset: { x: 0, y: 12 }, visible: true, blendMode: 'NORMAL'
  }];
  return node;
}

async function applyIllustrativeSectionLayout(spec, draw) {
  const [section, row, stage, copy, cta, reference] = await Promise.all(
    [spec.section, spec.row, spec.stage, spec.copy, spec.cta, spec.ref].map(id => figma.getNodeByIdAsync(id))
  );
  if (section?.parent == null || row?.parent !== section || stage?.parent !== row ||
      copy?.parent !== row || cta?.parent !== copy || reference?.type !== 'TEXT') {
    throw new Error('Section structure has changed. Inspect the live section before applying the layout.');
  }
  if (spec.art.w + spec.copyWidth + spec.gap !== row.width || spec.art.h !== row.height) {
    throw new Error('The stage and copy must fit the existing row.');
  }

  const paintTargets = new Map([['section', section], ...copy.children.map(child => [child.id, child])]);
  const sharedPaints = await Promise.all(Object.entries(spec.fillSources ?? {}).map(async ([key, sourceId]) => {
    const destination = paintTargets.get(key);
    const source = await figma.getNodeByIdAsync(sourceId);
    if (!destination || !source || !Array.isArray(source.fills)) {
      throw new Error('Missing paint source or destination: ' + sourceId);
    }
    return [destination, source.fills];
  }));

  const regular = { family: 'Atyp Display', style: 'Regular' };
  const medium = { family: 'Atyp Display', style: 'Medium' };
  await Promise.all([regular, medium, reference.fontName].map(font => figma.loadFontAsync(font)));


  const staging = figma.createFrame();
  let art;
  try {
    art = draw(spec.art, staging, regular, medium);
    art.setPluginData('section-artwork', 'editable-placeholder');
    const previous = [...stage.children];
    const replacedArt = previous.find(child => child.id === spec.previousArt &&
      child.getPluginData('section-artwork') === 'editable-placeholder');
    const before = [section.width, section.height, section.y];
    stage.appendChild(art);
    for (const child of previous) child.visible = false;
    stage.paddingTop = stage.paddingRight = stage.paddingBottom = stage.paddingLeft = 0;
    stage.itemSpacing = 0;
    stage.resize(spec.art.w, spec.art.h);
    stage.layoutSizingHorizontal = 'FIXED';
    stage.layoutSizingVertical = 'FIXED';
    art.layoutSizingHorizontal = 'FILL';
    art.layoutSizingVertical = 'FILL';
    row.itemSpacing = spec.gap;
    row.counterAxisAlignItems = 'CENTER';
    row.insertChild(0, spec.artFirst ? stage : copy);
    copy.resize(spec.copyWidth, copy.height);
    copy.layoutSizingHorizontal = 'FIXED';
    copy.layoutSizingVertical = 'HUG';
    for (const child of copy.children) {
      if (child.type === 'TEXT') child.layoutSizingHorizontal = 'FILL';
    }
    reference.setRangeHyperlink(0, reference.characters.length, { type: 'URL', value: spec.source });
    for (const [node, fills] of sharedPaints) node.fills = fills;
    replacedArt?.remove();
    const after = [section.width, section.height, section.y];
    return {
      section: section.id, art: art.id, before, after, row: [row.width, row.height],
      artBounds: [stage.x, stage.y, stage.width, stage.height],
      copyBounds: [copy.x, copy.y, copy.width, copy.height],
      cta: { id: cta.id, reactions: cta.reactions }, source: reference.hyperlink
    };
  } finally {
    staging.remove();
  }
}

operations.apply_illustrative_section_layout = async function (manifestPath, key, outputPath) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  if (!Object.hasOwn(manifest, key)) throw new Error('Unknown section in manifest: ' + key);
  const result = await runFigmaCode(
    '(' + applyIllustrativeSectionLayout.toString() + ')(' + JSON.stringify(manifest[key]) + ',' + drawIllustrativeNode.toString() + ')', 90000
  );
  console.log(JSON.stringify(result, null, 2));
  if (outputPath) {
    const encoded = await runFigmaCode(
      '(async () => figma.base64Encode(await (await figma.getNodeByIdAsync(' +
      JSON.stringify(manifest[key].section) + ')).exportAsync({ format: "PNG" })))()', 45000
    );
    fs.writeFileSync(outputPath, Buffer.from(encoded, 'base64'));
  }
};



async function applyStagePreviewLayout(spec, draw) {
  const load = id => figma.getNodeByIdAsync(id);
  const [section, content, row, original, discussion, reference, surface] = await Promise.all(
    [spec.section, spec.content, spec.row, spec.previousArt, spec.discussion, spec.reference, spec.surfaceSource].map(load)
  );
  const stages = await Promise.all(spec.stages.map(async ([id, preview]) => ({ node: await load(id), preview })));
  if (!section || content?.parent !== section || row?.parent !== content || original?.parent !== row ||
      discussion?.parent !== content || reference?.type !== 'TEXT' || !Array.isArray(surface?.fills) ||
      stages.some(({ node, preview }) => node?.parent !== row || node.width - node.paddingLeft - node.paddingRight < preview.w)) {
    throw new Error('Section structure does not match the layout manifest.');
  }
  if (row.children.some(node => node.name === spec.background.name)) throw new Error('This layout is already applied.');

  const regular = { family: 'Atyp Display', style: 'Regular' };
  const medium = { family: 'Atyp Display', style: 'Medium' };
  await Promise.all([regular, medium, reference.fontName].map(font => figma.loadFontAsync(font)));

  const staging = figma.createFrame();
  try {
    const art = stages.map(({ preview }) => draw(preview, staging, regular, medium));
    const background = draw(spec.background, staging, regular, medium);
    const before = [section.width, section.height, section.y];
    const white = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
    stages.forEach(({ node }, index) => {
      node.fills = white;
      node.strokes = art[index].strokes;
      node.strokeAlign = 'INSIDE';
      node.strokesIncludedInLayout = false;
      node.cornerRadius = 12;
      node.paddingTop = 20;
      node.insertChild(1, art[index]);
    });
    row.insertChild(0, background);
    background.layoutPositioning = 'ABSOLUTE';
    background.x = background.y = 0;
    original.visible = false;
    section.fills = surface.fills;
    discussion.fills = white;
    discussion.strokes = art[0].strokes;
    discussion.strokeAlign = 'INSIDE';
    discussion.strokesIncludedInLayout = false;
    discussion.cornerRadius = 12;
    reference.setRangeHyperlink(0, reference.characters.length, { type: 'URL', value: spec.source });

    return {
      section: section.id, before, after: [section.width, section.height, section.y],
      stages: stages.map(({ node }, index) => ({
        id: node.id, preview: art[index].id, previewBounds: [art[index].x, art[index].y, art[index].width, art[index].height],
        text: node.children.filter(child => child.type === 'TEXT').map(child => child.characters)
      })),
      discussion: discussion.children.map(child => child.characters),
      source: reference.hyperlink
    };
  } finally {
    staging.remove();
  }
}

operations.apply_stage_preview_layout = async function (manifestPath, outputPath) {
  const spec = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  const result = await runFigmaCode(
    '(' + applyStagePreviewLayout.toString() + ')(' + JSON.stringify(spec) + ',' + drawIllustrativeNode.toString() + ')', 90000
  );
  console.log(JSON.stringify(result, null, 2));
  if (outputPath) {
    const encoded = await runFigmaCode(
      '(async () => figma.base64Encode(await (await figma.getNodeByIdAsync(' +
      JSON.stringify(spec.section) + ')).exportAsync({ format: "PNG" })))()', 45000
    );
    fs.writeFileSync(outputPath, Buffer.from(encoded, 'base64'));
  }
};



async function insertDecorativeBackground(spec, svg) {
  const [pageFrame, hero, anchor, ...protectedNodes] = await Promise.all(
    [spec.pageFrame, spec.hero, spec.anchor, ...spec.protectedNodes].map(id => figma.getNodeByIdAsync(id))
  );
  if (hero?.parent !== pageFrame || anchor?.parent !== hero || !pageFrame || protectedNodes.some(node => !node)) {
    throw new Error('The destination or background anchor changed.');
  }
  if (hero.children.some(node => node.name === spec.name)) throw new Error('The background already exists.');
  const measure = () => [pageFrame, hero, anchor, ...protectedNodes].map(node => [
    node.id, node.x, node.y, node.width, node.height
  ]);
  const before = measure();
  const background = figma.createNodeFromSvg(svg);
  try {
    hero.insertChild(hero.children.indexOf(anchor), background);
    background.layoutPositioning = 'ABSOLUTE';
    background.name = spec.name;
    background.x = 0;
    background.y = spec.top;
    background.constraints = { horizontal: 'STRETCH', vertical: 'MIN' };
    background.locked = true;
    background.setPluginData('inspiration-url', spec.source);
    const after = measure();
    if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error('Unexpected change to existing layout.');
    return {
      background: background.id, hero: hero.id, pageFrame: pageFrame.id,
      verified: after, vectorCount: background.findAll(node => node.type === 'VECTOR').length,
      source: background.getPluginData('inspiration-url')
    };
  } catch (error) {
    background.remove();
    throw error;
  }
}

operations.insert_decorative_background = async function (manifestPath, svgPath, outputPath) {
  const spec = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  const svg = fs.readFileSync(svgPath, 'utf8').replace(/^\uFEFF/, '');
  const result = await runFigmaCode(
    '(' + insertDecorativeBackground.toString() + ')(' + JSON.stringify(spec) + ',' + JSON.stringify(svg) + ')', 90000
  );
  console.log(JSON.stringify(result, null, 2));
  if (outputPath) {
    const encoded = await runFigmaCode(
      '(async () => figma.base64Encode(await (await figma.getNodeByIdAsync(' +
      JSON.stringify(spec.pageFrame) + ')).exportAsync({ format: "PNG", constraint: { type: "SCALE", value: 0.75 } })))()', 45000
    );
    fs.writeFileSync(outputPath, Buffer.from(encoded, 'base64'));
  }
};



async function applyPressEditorialBatch(pageId, step, draw) {
  const page = await figma.getNodeByIdAsync(pageId);
  const node = async id => {
    const result = await figma.getNodeByIdAsync(id);
    let ancestor = result;
    while (ancestor && ancestor !== page) ancestor = ancestor.parent;
    if (!ancestor) throw new Error('Expected a node in the selected page: ' + id);
    return result;
  };
  const navy = [{ type: 'SOLID', color: { r: 8 / 255, g: 21 / 255, b: 50 / 255 } }];
  const white = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
  const rule = [{ type: 'SOLID', color: { r: 0.85, g: 0.89, b: 0.94 } }];
  const info = [];

  if (step === 'hero') {
    const [hero, texture, oldArt, logo] = await Promise.all(
      ['686:8090','692:44577','692:43958','692:43966'].map(node)
    );
    if (texture.parent !== hero || oldArt.parent !== hero || !oldArt.visible) throw new Error('Unexpected hero structure.');
    const guides = [];
    for (const x of [46,126,206,289,372,452,532]) {
      guides.push({ name: 'Vertical alignment guide', x, y: 39, w: 1, h: 274, fill: '223654' });
    }
    for (const y of [39,107,176,245,313]) {
      guides.push({ name: 'Horizontal alignment guide', x: 46, y, w: 486, h: 1, fill: '223654' });
    }
    const staging = figma.createFrame();
    try {
      const panel = draw({
        name: 'Press kit · Wordmark specimen', x: 0, y: 0, w: 578, h: 352, r: 12,
        fill: '111F38', stroke: '304463', children: guides
      }, staging);
      const mark = logo.clone();
      panel.appendChild(mark);
      mark.rescale(270 / mark.width);
      mark.x = (panel.width - mark.width) / 2;
      mark.y = (panel.height - mark.height) / 2;
      const at = hero.children.indexOf(oldArt);
      hero.insertChild(at, panel);
      texture.visible = false;
      oldArt.visible = false;
      hero.fills = navy;
      hero.minHeight = 736;
      hero.resize(hero.width, 736);
      hero.layoutSizingVertical = 'FIXED';
      hero.layoutSizingHorizontal = 'FILL';
      info.push({ hero: hero.id, size: [hero.width, hero.height], panel: panel.id, wordmark: mark.id });
    } finally {
      staging.remove();
    }
  } else if (step === 'coverage') {
    const [wrapper, viewport, rail, leading, leftFade, rightFade, divider, end, footerAction] = await Promise.all(
      ['690:43068','690:43069','688:9692','741:154585','741:154636','741:154639','690:43087','741:154575','690:43071'].map(node)
    );
    const cards = await Promise.all(['688:9693','688:9717','688:9743'].map(node));
    if (rail.parent !== viewport || viewport.parent !== wrapper || cards.some(card => card.parent !== rail)) {
      throw new Error('Unexpected coverage structure.');
    }
    const thumbnails = cards.map(card => card.children.find(child => child.name === 'Thumbnail'));
    if (thumbnails.some(child => !child)) throw new Error('Missing article thumbnail slot.');
    for (const thumbnail of thumbnails) thumbnail.visible = false;
    for (const card of cards) {
      const title = card.findOne(child => child.type === 'TEXT' && child.name === 'Article title');
      title.textTruncation = 'ENDING';
      title.maxLines = 2;
      title.textAutoResize = 'HEIGHT';
      title.layoutSizingVertical = 'HUG';
    }
    for (const element of [leading,leftFade,rightFade,divider,end]) element.visible = false;
    viewport.overflowDirection = 'NONE';
    wrapper.name = 'Press coverage';
    rail.name = 'Editorial coverage grid';
    rail.paddingTop = rail.paddingBottom = 0;
    rail.strokes = rule;
    rail.strokeTopWeight = 1;
    rail.strokeBottomWeight = 1;
    rail.strokeLeftWeight = 0;
    rail.strokeRightWeight = 0;
    rail.strokeAlign = 'INSIDE';
    rail.strokesIncludedInLayout = false;
    rail.paddingTop = rail.paddingBottom = 21;
    footerAction.paddingRight = 80;
    footerAction.primaryAxisAlignItems = 'MAX';
    info.push({ cards: cards.map(card => [card.id, card.width, card.height, card.reactions[0]?.actions[0]?.url]),
      railWidth: rail.width, railHeight: rail.height, thumbnails: thumbnails.map(thumb => thumb.visible) });
  } else if (step === 'assets') {
    const columns = await Promise.all(['688:9849','688:9850'].map(node));
    const entries = [
      ['688:9851','688:9866','688:9870'],['688:9877','688:9880','688:9884'],
      ['688:9891','688:9894','688:9898'],['688:9905','688:9908','688:9912']
    ];
    const cards = await Promise.all(entries.map(entry => Promise.all(entry.map(node))));
    if (cards.some(([card, group, button]) => group.parent !== card || button.parent !== group)) {
      throw new Error('Unexpected media asset structure.');
    }
    for (const column of columns) {
      column.resize(632, column.height);
      column.layoutSizingHorizontal = 'FIXED';
      column.layoutSizingVertical = 'HUG';
    }
    for (const [card, group, button] of cards) {
      for (const child of card.children) child.visible = child === group;
      card.appendChild(button);
      card.fills = white;
      card.strokes = rule;
      card.strokeAlign = 'INSIDE';
      card.cornerRadius = 12;
      card.resize(632, 144);
      group.resize(442, group.height);
      group.x = 24;
      group.y = (card.height - group.height) / 2;
      button.x = card.width - 24 - button.width;
      button.y = (card.height - button.height) / 2;
      info.push({ asset: card.name, size: [card.width,card.height], button: button.id, copy: [group.x,group.y,group.width,group.height] });
    }
    cards[0][0].parent.parent.name = 'Media asset catalog';
  } else if (step === 'enquiries') {
    const [panel, copy, button] = await Promise.all(
      ['692:44190','692:44192','692:44195'].map(node)
    );
    if (copy.parent !== panel || button.parent !== copy) throw new Error('Unexpected enquiries structure.');
    panel.appendChild(button);
    for (const child of panel.children) child.visible = child === copy || child === button;
    panel.fills = navy;
    panel.cornerRadius = 12;
    panel.paddingLeft = panel.paddingRight = 49;
    panel.paddingTop = panel.paddingBottom = 40;
    panel.primaryAxisAlignItems = 'SPACE_BETWEEN';
    panel.resize(panel.width, 204);
    panel.layoutSizingHorizontal = 'FILL';
    panel.layoutSizingVertical = 'FIXED';
    copy.resize(720,copy.height);
    copy.layoutSizingHorizontal = 'FIXED';
    copy.layoutSizingVertical = 'HUG';
    info.push({ panel: panel.id, size: [panel.width,panel.height], contact: button.reactions[0]?.actions[0]?.url });
  } else throw new Error('Unknown editorial batch: ' + step);
  return { step, info, pageSize: [page.width,page.height], visibleSections: page.children.filter(child => child.visible).map(child => child.id) };
}

operations.apply_press_editorial_batch = async function (pageId, step, outputPath) {
  const result = await runFigmaCode(
    '(' + applyPressEditorialBatch.toString() + ')(' + JSON.stringify(pageId) + ',' + JSON.stringify(step) + ',' + drawIllustrativeNode.toString() + ')',
    90000
  );
  console.log(JSON.stringify(result, null, 2));
  if (outputPath) {
    const encoded = await runFigmaCode(
      '(async () => figma.base64Encode(await (await figma.getNodeByIdAsync(' +
      JSON.stringify(pageId) + ')).exportAsync({ format: "PNG", constraint: { type: "SCALE", value: 0.65 } })))()', 45000
    );
    fs.writeFileSync(outputPath, Buffer.from(encoded, 'base64'));
  }
};


// Build a background from an existing brush motif and editable print details.
operations.add_print_carousel_backgrounds = async function (manifestPath, slideNumbers) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const selected = csv(slideNumbers).map(Number);
  const slides = manifest.slides.filter((_, i) => !selected.length || selected.includes(i + 1));

  async function addBackgrounds(slides) {
    const rgb = hex => {
      const n = parseInt(hex.slice(1), 16);
      return { r: (n >> 16) / 255, g: (n >> 8 & 255) / 255, b: (n & 255) / 255 };
    };
    const gradient = (type, transform, stops) => ({
      type, gradientTransform: transform,
      gradientStops: stops.map(([position, hex, a]) => ({ position, color: { ...rgb(hex), a } })),
    });
    const ready = [];
    for (const item of slides) {
      const frame = await figma.getNodeByIdAsync(item.frame);
      const brush = await figma.getNodeByIdAsync(item.brush);
      if (frame?.type !== 'FRAME' || !frame.clipsContent ||
          brush?.type !== 'GROUP' || brush.parent.id !== frame.id ||
          frame.children.some(node => node.name === 'Background / Cobalt print')) {
        throw new Error('The selected frame or original brush motif changed: ' + item.frame);
      }
      ready.push({ frame, brush, item });
    }
    const makeRect = (parent, name, box, fill) => {
      const node = figma.createRectangle();
      parent.appendChild(node);
      node.resize(box[2], box[3]);
      node.x = box[0];
      node.y = box[1];
      node.name = name;
      node.fills = [fill];
      return node;
    };
    const halftone = (parent, name, box, color, opacity, lean) => {
      const [x, y, width, height] = box;
      const spacing = 16;
      let d = '';
      for (let row = 0; row * spacing < height - 12; row += 1) {
        const cy = 7 + row * spacing;
        for (let col = 0; col * spacing < width - 12; col += 1) {
          const cx = 7 + col * spacing + (row % 2) * 5;
          if (cx >= width - 5) continue;
          const px = (cx / width - .5) * 2;
          const py = (cy / height - .5) * 2;
          const radius = 4.4 * Math.max(0, 1 - ((px + py * lean) ** 2 + py ** 2));
          if (radius < .55) continue;
          const r = radius.toFixed(2);
          d += 'M' + (cx - radius).toFixed(2) + ',' + cy +
            'a' + r + ',' + r + ' 0 1 0 ' + (radius * 2).toFixed(2) + ',0a' +
            r + ',' + r + ' 0 1 0 ' + (-radius * 2).toFixed(2) + ',0Z';
        }
      }
      const node = figma.createNodeFromSvg(
        '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
        '" viewBox="0 0 ' + width + ' ' + height + '"><path fill="' + color + '" d="' + d + '"/></svg>',
      );
      parent.appendChild(node);
      node.name = name;
      node.opacity = opacity;
      node.x = x;
      node.y = y;
    };
    const created = [];
    try {
      for (const { frame, brush, item } of ready) {
        const { width, height } = frame;
        const background = figma.createFrame();
        created.push(background);
        frame.insertChild(0, background);
        background.name = 'Background / Cobalt print';
        background.x = 0;
        background.y = 0;
        background.resize(width, height);
        background.fills = [];
        background.clipsContent = true;
        makeRect(background, 'Cobalt ink gradient', [0, 0, width, height],
          gradient('GRADIENT_LINEAR', [[.32, .82, 0], [-.82, .32, .65]], [
            [0, '#00299F', 1], [.36, '#0034BA', 1], [.74, '#004AF5', 1], [1, '#0034BA', 1],
          ]));
        makeRect(background, 'Blue ink wash', item.glow,
          gradient('GRADIENT_RADIAL', [[1, 0, 0], [0, 1, 0]], [
            [0, '#4982FD', .88], [.50, '#004AF5', .53], [1, '#004AF5', 0],
          ]));

        const echo = brush.clone();
        background.appendChild(echo);
        echo.name = 'Offset brush overprint';
        echo.x = brush.x + item.brushOffset[0];
        echo.y = brush.y + item.brushOffset[1];
        echo.opacity = .52;
        for (const [i, stroke] of echo.children.entries()) {
          if (stroke.type !== 'VECTOR' || !stroke.strokes.length) continue;
          stroke.strokes = [{ type: 'SOLID', color: rgb(i % 3 === 0 ? '#4982FD' : '#3660F7') }];
        }
        halftone(background, 'Faded halftone / upper edge', item.upperDots, '#89B1FE', .37, -.42);
        halftone(background, 'Faded halftone / lower edge', item.lowerDots, '#CCDBFD', .23, -.48);
      }
      figma.commitUndo();
      return ready.map(({ frame }, i) => ({ id: frame.id, background: created[i].id }));
    } catch (error) {
      for (const background of created) background.remove();
      throw error;
    }
  }

  const result = await runFigmaCode('(' + addBackgrounds.toString() + ')(' + JSON.stringify(slides) + ')', 60000);
  console.log(JSON.stringify(result));
};

// Make a side-by-side background comparison without editing the source slides.
operations.duplicate_with_vertical_pattern = async function (manifestPath) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  async function duplicate(spec) {
    const source = await figma.getNodeByIdAsync(spec.section);
    if (source?.type !== 'SECTION' || source.parent.type !== 'PAGE') {
      throw new Error('Expected a page-level source section.');
    }
    const page = source.parent;
    await page.loadAsync();
    const frames = [];
    for (const item of spec.slides) {
      const frame = await figma.getNodeByIdAsync(item.id);
      const background = await figma.getNodeByIdAsync(item.background);
      if (frame?.type !== 'FRAME' || frame.parent.id !== source.id ||
          background?.type !== 'FRAME' || background.parent.id !== frame.id) {
        throw new Error('The source frame or background changed: ' + item.id);
      }
      const paths = [];
      for (const id of item.patternGroups) {
        let n = await figma.getNodeByIdAsync(id);
        const path = [];
        while (n && n.id !== frame.id && n.type !== 'PAGE') {
          path.unshift(n.parent.children.findIndex(child => child.id === n.id));
          n = n.parent;
        }
        if (n?.id !== frame.id) throw new Error('Pattern is no longer inside the source frame: ' + id);
        paths.push(path);
      }
      frames.push({ frame, backgroundIndex: frame.children.indexOf(background), paths });
    }
    const x = source.x + source.width + spec.gap;
    const y = source.y;
    if (page.children.some(n => n.x < x + source.width && n.x + n.width > x &&
        n.y < y + source.height && n.y + n.height > y)) {
      throw new Error('The comparison area is occupied.');
    }

    const comparison = figma.createSection();
    try {
      page.appendChild(comparison);
      comparison.name = spec.name;
      comparison.fills = source.fills;
      comparison.x = x;
      comparison.y = y;
      comparison.resizeWithoutConstraints(source.width, source.height);
      const copies = [];
      for (const { frame, backgroundIndex, paths } of frames) {
        const copy = frame.clone();
        comparison.appendChild(copy);
        copy.x = frame.x;
        copy.y = frame.y;
        copy.name = frame.name + ' / vertical lines';
        const backdrop = copy.children[backgroundIndex];
        for (const path of paths) {
          const dots = path.reduce((node, index) => node.children[index], copy);
          dots.visible = false;
        }
        const lines = [];
        for (let x = spec.spacing / 2; x < backdrop.width; x += spec.spacing) {
          lines.push('M' + x + ',0V' + backdrop.height);
        }
        const pattern = figma.createNodeFromSvg(
          '<svg xmlns="http://www.w3.org/2000/svg" width="' + backdrop.width +
          '" height="' + backdrop.height + '" viewBox="0 0 ' + backdrop.width + ' ' + backdrop.height +
          '"><defs><linearGradient id="linefade" x1="0" x2="0" y1="0" y2="1" gradientUnits="objectBoundingBox">' +
          '<stop offset="0" stop-color="' + spec.color + '" stop-opacity=".23"/>' +
          '<stop offset=".57" stop-color="' + spec.color + '" stop-opacity=".15"/>' +
          '<stop offset="1" stop-color="' + spec.color + '" stop-opacity=".045"/>' +
          '</linearGradient></defs><path d="' + lines.join('') +
          '" fill="none" stroke="url(#linefade)" stroke-width="' + spec.weight + '"/></svg>',
        );
        backdrop.appendChild(pattern);
        pattern.name = 'Vertical lines / faded';
        pattern.x = 0;
        pattern.y = 0;
        copies.push({ id: copy.id, source: frame.id, pattern: pattern.id });
      }
      figma.commitUndo();
      return { id: comparison.id, slides: copies };
    } catch (error) {
      comparison.remove();
      throw error;
    }
  }

  const result = await runFigmaCode('(' + duplicate.toString() + ')(' + JSON.stringify(manifest) + ')', 60000);
  console.log(JSON.stringify(result));
};

// Assemble full-page reference captures as contiguous, native image layers.
operations.import_screenshot_gallery = async function (pageId, sectionName, ...manifestPaths) {
  if (!targetFileKey || !manifestPaths.length) {
    throw new Error('Pass --file, a page ID, a section name, and at least one manifest.');
  }
  const { spawnSync } = require('node:child_process');
  const records = new Map();
  for (const manifestPath of manifestPaths) {
    const rows = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
    for (const row of rows) {
      const url = new URL(row.url);
      if (url.protocol !== 'https:' || !row.title || !row.images?.length) {
        throw new Error('Expected a title, HTTPS source URL, and screenshot paths.');
      }
      url.hash = '';
      if (!records.has(url.href)) records.set(url.href, {
        title: row.title, url: url.href, replace: row.replace === true,
        images: row.images.map(image => path.resolve(path.dirname(manifestPath), image)),
      });
    }
  }
  if (!records.size) throw new Error('The manifests contain no screenshots.');

  const tileImages = `
from PIL import Image
from io import BytesIO
import base64, json, sys
tiles = []
for filename in json.load(sys.stdin):
    with Image.open(filename) as image:
        width, height = image.size
        if not 500 <= width <= 4096 or height < 100:
            raise ValueError(f"Unexpected screenshot size: {width} × {height}")
        for y in range(0, height, 2200):
            tile = image.crop((0, y, width, min(y + 2200, height))).convert("RGB")
            buffer = BytesIO()
            tile.save(buffer, "JPEG", quality=94, subsampling=0)
            tiles.append({"width": width, "height": tile.height,
                          "bytes": base64.b64encode(buffer.getvalue()).decode()})
print(json.dumps(tiles))
`;

  async function writeCapture(pageId, sectionName, capture, tiles) {
    const page = await figma.getNodeByIdAsync(pageId);
    if (page?.type !== 'PAGE' || figma.editorType !== 'figma') {
      throw new Error('The target Design page is unavailable.');
    }
    await page.loadAsync();
    const width = 1440;
    const columns = 6;
    const inset = 96;
    const gap = 96;
    const stride = width + gap;
    const sectionWidth = inset * 2 + columns * stride - gap;
    const font = { family: 'Inter', style: 'Medium' };
    const sectionKey = 'screenshotGallery';
    const urlKey = 'screenshotGalleryUrl';
    let section = page.children.find(node =>
      node.type === 'SECTION' && node.getPluginData(sectionKey) === sectionName);
    if (!capture) {
      return section ? {
        sectionId: section.id, x: section.x, y: section.y,
        width: section.width, height: section.height,
        captures: section.children.map(frame => ({
          id: frame.id,
          url: frame.getPluginData(urlKey),
          name: frame.name,
          width: frame.width,
          height: frame.height,
          x: frame.x,
          y: frame.y,
          labelUrl: frame.children[0]?.hyperlink?.value,
          tiles: frame.children.slice(1).map(tile => ({
            y: tile.y, height: tile.height, width: tile.width,
            hash: tile.fills?.[0]?.imageHash,
          })),
        })),
      } : null;
    }
    const prior = section?.children.find(frame => frame.getPluginData(urlKey) === capture.url);
    if (prior && !capture.replace) return { sectionId: section.id, id: prior.id, url: capture.url, existed: true };

    await figma.loadFontAsync(font);
    const paints = tiles.map(tile => ({
      height: tile.height * width / tile.width,
      hash: figma.createImage(figma.base64Decode(tile.bytes)).hash,
    }));
    const newSection = !section;
    if (newSection) {
      const x = Math.max(0, ...page.children.map(node => node.x + node.width)) + 320;
      const y = Math.min(0, ...page.children.map(node => node.y));
      section = figma.createSection();
      page.appendChild(section);
      section.name = sectionName;
      section.setPluginData(sectionKey, sectionName);
      section.resizeWithoutConstraints(sectionWidth, inset * 2);
      section.x = x;
      section.y = y;
    }
    const bottoms = Array(columns).fill(inset);
    for (const node of section.children) {
      const column = Math.round((node.x - inset) / stride);
      bottoms[column] = Math.max(bottoms[column], node.y + node.height + gap);
    }
    const column = bottoms.indexOf(Math.min(...bottoms));
    const frame = figma.createFrame();
    try {
      section.appendChild(frame);
      frame.name = capture.title;
      frame.setPluginData(urlKey, capture.url);
      frame.fills = [];
      frame.clipsContent = false;
      frame.x = inset + column * stride;
      frame.y = bottoms[column];
      const label = figma.createText();
      frame.appendChild(label);
      label.name = 'Source link';
      label.fontName = font;
      label.fontSize = 22;
      label.characters = capture.title + '  ·  ' + capture.url.replace(/^https:\/\//, '');
      label.hyperlink = { type: 'URL', value: capture.url };
      label.y = 0;
      let y = 46;
      for (const [index, paint] of paints.entries()) {
        const tile = figma.createRectangle();
        frame.appendChild(tile);
        tile.name = 'Browser capture · ' + (index + 1);
        tile.resizeWithoutConstraints(width, paint.height);
        tile.y = y;
        tile.fills = [{ type: 'IMAGE', scaleMode: 'FILL', imageHash: paint.hash }];
        y += paint.height;
      }
      frame.resizeWithoutConstraints(width, y);
      section.resizeWithoutConstraints(sectionWidth, Math.max(section.height, frame.y + y + inset));
      if (prior) prior.remove();
      figma.commitUndo();
      return { sectionId: section.id, id: frame.id, url: capture.url, tiles: paints.length };
    } catch (error) {
      frame.remove();
      if (newSection) section.remove();
      throw error;
    }
  }

  async function onCanvas(capture, tiles) {
    return runFigmaCode('(' + writeCapture.toString() + ')(...' +
      JSON.stringify([pageId, sectionName, capture, tiles]) + ')', 90000);
  }
  const existing = await onCanvas(null, null);
  const imported = new Set(existing?.captures.map(record => record.url));
  for (const capture of records.values()) {
    if (imported.has(capture.url) && !capture.replace) continue;
    const result = spawnSync('python', ['-c', tileImages], {
      input: JSON.stringify(capture.images), encoding: 'utf8', maxBuffer: 50 * 1024 * 1024,
    });
    if (result.status !== 0) throw new Error(result.stderr || result.error?.message || 'Screenshot tiling failed.');
    const tiles = JSON.parse(result.stdout);
    console.log(JSON.stringify(await onCanvas(capture, tiles)));
    await new Promise(resolve => setTimeout(resolve, 1100));
  }
  const verified = await onCanvas(null, null);
  for (const capture of verified.captures) {
    let bottom = 46;
    if (!capture.tiles.length || capture.labelUrl !== capture.url ||
        capture.tiles.some(tile => {
          const invalid = !tile.hash || tile.width !== capture.width || Math.abs(tile.y - bottom) > 0.02;
          bottom += tile.height;
          return invalid;
        }) || Math.abs(bottom - capture.height) > 0.02) {
      throw new Error('Image geometry or source-link verification failed for ' + capture.url);
    }
  }
  const verifiedUrls = new Set(verified.captures.map(capture => capture.url));
  if ([...records.keys()].some(url => !verifiedUrls.has(url))) throw new Error('Some requested routes are missing.');
  console.log(JSON.stringify(verified));
};

// Repack a screenshot gallery in final manifest order after template deduplication.
operations.finalize_screenshot_gallery = async function (sectionId, manifestPath) {
  const rows = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  const urls = [...new Set(rows.map(row => new URL(row.url).href))];
  if (!urls.length) throw new Error('Pass a non-empty final capture manifest.');

  async function finalize(sectionId, urls) {
    const section = await figma.getNodeByIdAsync(sectionId);
    if (section?.type !== 'SECTION' || !section.getPluginData('screenshotGallery')) {
      throw new Error('Expected a section created by import_screenshot_gallery.');
    }
    const urlFor = frame => frame.getPluginData('screenshotGalleryUrl');
    const routeFrames = new Map(section.children.map(frame => [urlFor(frame), frame]));
    if (routeFrames.size !== section.children.length || routeFrames.has('') ||
        urls.some(url => !routeFrames.has(url))) {
      throw new Error('The section contains unexpected frames or a final route is missing.');
    }
    const inset = 96;
    const gap = 96;
    const width = 1440;
    const columns = 6;
    const heights = Array(columns).fill(inset);
    const used = new Set(urls);
    const obsolete = section.children.filter(frame => !used.has(urlFor(frame)));
    for (const [i, url] of urls.entries()) {
      const frame = routeFrames.get(url);
      const column = heights.indexOf(Math.min(...heights));
      section.insertChild(i, frame);
      frame.x = inset + column * (width + gap);
      frame.y = heights[column];
      heights[column] += frame.height + gap;
    }
    for (const frame of obsolete) frame.remove();
    section.resizeWithoutConstraints(inset * 2 + (width + gap) * columns - gap, Math.max(...heights) - gap + inset);
    figma.commitUndo();
    return { id: section.id, count: section.children.length,
      orderVerified: section.children.every((frame, index) => urlFor(frame) === urls[index]),
      widthsVerified: section.children.every(frame => frame.width === width),
      inBounds: section.children.every(frame =>
        frame.x >= inset && frame.y >= inset && frame.x + frame.width <= section.width - inset &&
        frame.y + frame.height <= section.height - inset + 0.02),
    };
  }
  const result = await runFigmaCode('(' + finalize.toString() + ')(...' + JSON.stringify([sectionId, urls]) + ')', 60000);
  if (result.count !== urls.length || !result.orderVerified || !result.widthsVerified || !result.inBounds) {
    throw new Error('Final section verification failed: ' + JSON.stringify(result));
  }
  console.log(JSON.stringify(result));
};


async function applyEditorialCapabilities(spec, draw) {
  const load = id => figma.getNodeByIdAsync(id);
  const [section, intro, heading, body, oldArt] = await Promise.all(
    [spec.section, spec.intro, spec.heading, spec.body, spec.oldArt].map(load)
  );
  if (!section || intro?.parent !== section || oldArt?.parent !== section ||
      heading?.parent !== intro || body?.parent !== intro || !oldArt.visible) {
    throw new Error('The selected section has changed.');
  }

  const regular = { family: 'Atyp Display', style: 'Regular' };
  const medium = { family: 'Atyp Display', style: 'Medium' };
  await Promise.all([regular, medium].map(font => figma.loadFontAsync(font)));

  const before = [section.width, section.height, section.y];
  const originalCopy = [heading.characters, body.characters];
  const width = section.width - section.paddingLeft - section.paddingRight;
  const cellWidth = width / spec.cells.length;
  const gridHeight = 167;
  const lineColor = 'DAE2EE';
  const children = [
    { name: 'Top rule', x: 0, y: 0, w: width, h: 1, fill: lineColor },
    { name: 'Bottom rule', x: 0, y: gridHeight - 1, w: width, h: 1, fill: lineColor }
  ];
  for (const [index, [title, caption]] of spec.cells.entries()) {
    const x = index * cellWidth;
    const inset = index === 0 ? 0 : 24;
    if (index > 0) children.push({ name: 'Column rule', x, y: 1, w: 1, h: gridHeight - 2, fill: lineColor });
    children.push({
      name: title, x, y: 0, w: cellWidth, h: gridHeight,
      children: [
        { name: 'Capability', value: title, x: inset, y: 53, w: cellWidth - inset - 16, size: 20, color: '081532', medium: true },
        { name: 'Scope', value: caption, x: inset, y: 89, w: cellWidth - inset - 16, size: 14, color: '45556C' }
      ]
    });
  }

  const staging = figma.createFrame();
  try {
    const grid = draw({ name: 'Platform capabilities', x: 0, y: 0, w: width, h: gridHeight, children }, staging, regular, medium);
    grid.setPluginData('inspiration-urls', JSON.stringify(spec.sources));
    grid.setPluginData('inspiration-node-ids', JSON.stringify(spec.referenceNodes));

    oldArt.visible = false;
    section.layoutMode = 'VERTICAL';
    section.itemSpacing = 56;
    section.counterAxisAlignItems = 'MIN';
    intro.layoutMode = 'HORIZONTAL';
    intro.itemSpacing = 64;
    intro.counterAxisAlignItems = 'CENTER';
    heading.resize(384, heading.height);
    heading.layoutSizingHorizontal = 'FIXED';
    heading.layoutSizingVertical = 'HUG';
    body.resize(680, body.height);
    body.layoutSizingHorizontal = 'FIXED';
    body.layoutSizingVertical = 'HUG';
    intro.resize(width, 107);
    intro.layoutSizingHorizontal = 'FILL';
    intro.layoutSizingVertical = 'FIXED';
    section.insertChild(1, grid);
    section.layoutSizingHorizontal = 'FILL';
    section.layoutSizingVertical = 'HUG';

    const after = [section.width, section.height, section.y];
    if (JSON.stringify(before) !== JSON.stringify(after) ||
        heading.characters !== originalCopy[0] || body.characters !== originalCopy[1]) {
      throw new Error('Section bounds or original copy changed.');
    }
    return {
      section: section.id, grid: grid.id, bounds: after, title: heading.characters,
      labels: grid.findAll(node => node.type === 'TEXT' && node.name === 'Capability').map(node => node.characters),
      sourceNodes: spec.referenceNodes
    };
  } finally {
    staging.remove();
  }
}

operations.apply_editorial_capabilities = async function (manifestPath, outputPath) {
  const spec = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  const result = await runFigmaCode(
    '(' + applyEditorialCapabilities.toString() + ')(' + JSON.stringify(spec) + ',' + drawIllustrativeNode.toString() + ')', 90000
  );
  console.log(JSON.stringify(result, null, 2));
  if (outputPath) {
    const png = await runFigmaCode(
      '(async () => figma.base64Encode(await (await figma.getNodeByIdAsync(' +
      JSON.stringify(spec.section) + ')).exportAsync({ format: "PNG" })))()', 45000
    );
    fs.writeFileSync(outputPath, Buffer.from(png, 'base64'));
  }
};



async function applyMediaDownloadDirectory(spec, draw) {
  const load = id => figma.getNodeByIdAsync(id);
  const [section, catalog, ...columns] = await Promise.all([spec.section, spec.catalog, ...spec.columns].map(load));
  const rows = await Promise.all(spec.rows.map(row => Promise.all(row.map(load))));
  if (!section || catalog?.parent !== section || columns.some(column => column?.parent !== catalog) ||
      rows.some(([row, information, button, artwork]) => !row || !columns.includes(row.parent) ||
        information?.parent !== row || button?.parent !== row || !artwork)) {
    throw new Error('Media asset structure no longer matches the manifest.');
  }

  const originalLinks = rows.map(([, , button]) => JSON.stringify(button.reactions));
  const originalText = rows.map(([, information]) => information.findAll(node => node.type === 'TEXT').map(node => node.characters));
  const staging = figma.createFrame();
  try {
    const previews = rows.map(([, , , artwork], index) => {
      const preview = draw({
        name: 'Asset preview', x: 0, y: 0, w: 176, h: 72, r: 6,
        fill: index === 0 ? '101F3A' : 'F6F8FB', stroke: index === 0 ? '223857' : 'E3E9F2', children: []
      }, staging);
      const sample = artwork.clone();
      preview.appendChild(sample);
      const maxWidth = index === 0 ? 104 : 132;
      sample.visible = true;
      sample.rotation = 0;
      sample.rescale(Math.min(maxWidth / sample.width, 58 / sample.height));
      sample.x = (preview.width - sample.width) / 2;
      sample.y = (preview.height - sample.height) / 2;
      return preview;
    });

    const width = catalog.width;
    const rule = [{ type: 'SOLID', color: { r: 0.855, g: 0.886, b: 0.933 } }];
    catalog.layoutMode = 'VERTICAL';
    catalog.itemSpacing = 0;
    rows.forEach(([row, information, button], index) => {
      catalog.appendChild(row);
      for (const child of row.children) {
        if (child !== information && child !== button) child.visible = false;
      }
      row.insertChild(1 + row.children.indexOf(information), previews[index]);
      row.layoutMode = 'HORIZONTAL';
      row.counterAxisAlignItems = 'CENTER';
      row.primaryAxisAlignItems = 'MIN';
      row.itemSpacing = 32;
      row.paddingTop = row.paddingBottom = row.paddingLeft = row.paddingRight = 0;
      row.fills = [];
      row.effects = [];
      row.strokes = rule;
      row.strokeTopWeight = index === 0 ? 1 : 0;
      row.strokeBottomWeight = 1;
      row.strokeLeftWeight = row.strokeRightWeight = 0;
      row.strokeAlign = 'INSIDE';
      row.strokesIncludedInLayout = false;
      row.cornerRadius = 0;
      row.resize(width, 104);
      row.layoutSizingHorizontal = 'FILL';
      row.layoutSizingVertical = 'FIXED';
      information.layoutSizingHorizontal = 'FILL';
      information.layoutSizingVertical = 'HUG';
      previews[index].layoutSizingHorizontal = 'FIXED';
      previews[index].layoutSizingVertical = 'FIXED';
    });
    for (const column of columns) column.visible = false;
    catalog.layoutSizingHorizontal = 'FILL';
    catalog.layoutSizingVertical = 'HUG';
    catalog.name = 'Media asset download directory';
    catalog.setPluginData('inspiration-urls', JSON.stringify(spec.sources));
    catalog.setPluginData('inspiration-node-ids', JSON.stringify(spec.references));

    const placed = rows.map(([row, information, button], index) => {
      const text = information.findAll(node => node.type === 'TEXT').map(node => node.characters);
      if (JSON.stringify(text) !== JSON.stringify(originalText[index]) ||
          JSON.stringify(button.reactions) !== originalLinks[index]) throw new Error('Copy or download links changed.');
      return { id: row.id, text, width: row.width, button: button.id,
        targetCount: button.reactions.length, preview: previews[index].id,
        buttonX: button.x };
    });
    return { section: section.id, width: section.width, height: section.height, rows: placed };
  } finally {
    staging.remove();
  }
}

operations.apply_media_download_directory = async function (manifestPath, outputPath) {
  const spec = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  const result = await runFigmaCode(
    '(' + applyMediaDownloadDirectory.toString() + ')(' + JSON.stringify(spec) + ',' + drawIllustrativeNode.toString() + ')', 90000
  );
  console.log(JSON.stringify(result, null, 2));
  if (outputPath) {
    const png = await runFigmaCode(
      '(async () => figma.base64Encode(await (await figma.getNodeByIdAsync(' +
      JSON.stringify(spec.section) + ')).exportAsync({ format: "PNG" })))()', 45000
    );
    fs.writeFileSync(outputPath, Buffer.from(png, 'base64'));
  }
};



async function applyEditorialContact(spec) {
  const load = id => figma.getNodeByIdAsync(id);
  const [section, panel, column, title, body, button, titleSource, bodySource, linkVariant] = await Promise.all(
    [spec.section, spec.panel, spec.column, spec.title, spec.body, spec.button,
     spec.titleSource, spec.bodySource, spec.linkVariant].map(load)
  );
  if (!section || panel?.parent !== section || column?.parent !== panel ||
      title?.parent !== column || body?.parent !== column || button?.parent !== panel ||
      linkVariant?.type !== 'INSTANCE') throw new Error('The existing contact block has changed.');

  const priorReactions = JSON.stringify(button.reactions);
  const destination = button.reactions[0]?.actions[0]?.url;
  const variant = linkVariant.componentProperties.Variant?.value;
  const size = linkVariant.componentProperties.Size?.value;
  if (!destination?.startsWith('mailto:') || !variant || !size) throw new Error('Missing existing address or link style.');
  const address = destination.slice('mailto:'.length);

  button.setProperties({ Variant: variant, Size: size, 'Label#462:0': address });
  if (JSON.stringify(button.reactions) !== priorReactions) throw new Error('The email action changed.');
  button.name = 'Press email';

  const before = [section.width, section.height, section.y];
  panel.insertChild(panel.children.indexOf(column), title);
  column.appendChild(button);
  panel.name = 'Press contact · Editorial row';
  panel.fills = [];
  panel.strokes = [{ type: 'SOLID', color: { r: 0.855, g: 0.886, b: 0.933 } }];
  panel.strokeTopWeight = 1;
  panel.strokeBottomWeight = panel.strokeLeftWeight = panel.strokeRightWeight = 0;
  panel.strokeAlign = 'INSIDE';
  panel.strokesIncludedInLayout = false;
  panel.cornerRadius = 0;
  panel.paddingLeft = panel.paddingRight = 0;
  panel.paddingTop = panel.paddingBottom = 0;
  panel.counterAxisAlignItems = 'CENTER';
  panel.primaryAxisAlignItems = 'MIN';
  panel.itemSpacing = 64;

  title.resize(384, title.height);
  title.layoutSizingHorizontal = 'FIXED';
  title.layoutSizingVertical = 'HUG';
  title.fills = titleSource.fills;
  body.fills = bodySource.fills;
  body.resize(600, body.height);
  body.layoutSizingHorizontal = 'FILL';
  body.layoutSizingVertical = 'HUG';
  column.resize(600, column.height);
  column.layoutSizingHorizontal = 'FIXED';
  column.layoutSizingVertical = 'HUG';
  column.itemSpacing = 12;

  panel.setPluginData('inspiration-url', spec.source);
  panel.setPluginData('inspiration-node-id', spec.reference);
  const after = [section.width, section.height, section.y];
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error('Unexpected contact section bounds.');
  return { section: section.id, bounds: after, address, destination, title: title.characters, body: body.characters };
}

operations.apply_editorial_contact = async function (manifestPath, outputPath) {
  const spec = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  const result = await runFigmaCode('(' + applyEditorialContact.toString() + ')(' + JSON.stringify(spec) + ')', 45000);
  console.log(JSON.stringify(result, null, 2));
  if (outputPath) {
    const png = await runFigmaCode(
      '(async () => figma.base64Encode(await (await figma.getNodeByIdAsync(' +
      JSON.stringify(spec.section) + ')).exportAsync({ format: "PNG" })))()', 45000
    );
    fs.writeFileSync(outputPath, Buffer.from(png, 'base64'));
  }
};



function whiteHeroBackdropSvg(width, height, motif) {
  const geometry = {
    payroll: [0.25, 0.78, 'ledger', 'B0C8F5'],
    workspace: [0.50, 0.76, 'panels', 'BBCEFA'],
    security: [0.75, 0.49, 'brackets', 'C1D5F4'],
    customers: [0.50, 0.62, 'gallery', 'C1D4F7'],
    cards: [0.24, 0.70, 'stack', 'CAD9F5'],
    cycle: [0.74, 0.55, 'rings', 'B7D5F9'],
    speakers: [0.72, 0.51, 'stage', 'D0CAF7'],
    broadcast: [0.76, 0.30, 'broadcast', 'BDCDF8'],
    research: [0.77, 0.52, 'map', 'B5CEF4'],
    publication: [0.72, 0.50, 'bars', 'BFD2F8']
  };
  const [cx, cy, pattern, tint] = geometry[motif];
  const marks = {
    ledger: '<path d="M84 698H576M84 730H552M84 762H518M145 685V780M290 685V780M435 685V780"/>',
    panels: '<rect x="85" y="515" width="415" height="340" rx="32"/><rect x="938" y="555" width="415" height="340" rx="32"/><path d="M112 564H472M963 606H1327"/>',
    brackets: '<path d="M925 211v-36h36m324 36v-36h-36M925 501v36h36m324-36v36h-36"/><rect x="971" y="219" width="268" height="272" rx="28"/><rect x="997" y="245" width="216" height="220" rx="24"/>',
    gallery: '<path d="M80 319H1360M80 800H1360M80 298V826M396 298V826M1044 298V826M1360 298V826"/>',
    stack: '<rect x="78" y="160" width="270" height="184" rx="18"/><rect x="112" y="198" width="270" height="184" rx="18"/><path d="M128 240H332M128 262H310"/>',
    rings: '<circle cx="1080" cy="422" r="290"/><circle cx="1080" cy="422" r="340"/><circle cx="1080" cy="422" r="390"/>',
    stage: '<path d="M690 610A345 345 0 1 1 1380 610M730 610A305 305 0 1 1 1340 610M770 610A265 265 0 1 1 1300 610"/>',
    broadcast: '<circle cx="1177" cy="272" r="90"/><circle cx="1177" cy="272" r="126"/><circle cx="1177" cy="272" r="162"/><path d="M1020 272h314m-157-157v314"/>',
    map: '<path d="M795 650L875 600L940 620L1020 564L1135 600L1235 545L1370 580M795 700L885 665L948 680L1020 623L1137 663L1240 605L1370 643M875 600L885 665M940 620L948 680M1020 564V623M1135 600L1137 663M1235 545L1240 605"/><circle cx="1020" cy="623" r="4"/><circle cx="1235" cy="545" r="4"/>',
    bars: '<path d="M760 745H1360M780 250V745M820 745V610H895V745M925 745V552H1000V745M1030 745V484H1105V745M1135 745V392H1210V745M1240 745V320H1315V745"/>'
  };
  const photo = motif === 'cards';
  const fadeStart = motif === 'payroll' ? 0.50 : 0.43;
  const fadeEnd = motif === 'payroll' ? 0.66 : 0.68;
  const fade = photo ? '<rect width="1440" height="888" fill="url(#seam)"/>' : '';
  return '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
    '" viewBox="0 0 1440 888" preserveAspectRatio="none"><defs>' +
    '<radialGradient id="wash"><stop stop-color="#' + tint + '" stop-opacity=".42"/><stop offset=".60" stop-color="#' +
    tint + '" stop-opacity=".20"/><stop offset="1" stop-color="#' + tint + '" stop-opacity="0"/></radialGradient>' +
    '<linearGradient id="seam"><stop stop-color="#FFF"/><stop offset="' + fadeStart +
    '" stop-color="#FFF"/><stop offset="' + fadeEnd + '" stop-color="#FFF" stop-opacity="0"/></linearGradient></defs>' +
    fade + '<ellipse cx="' + cx * 1440 + '" cy="' + cy * 888 + '" rx="' + (photo ? 391 : 560) +
    '" ry="346" fill="url(#wash)"/><g fill="none" stroke="#A3B9E5" stroke-opacity=".34" stroke-width="1.1">' +
    marks[pattern] + '</g></svg>';
}

async function applyWhiteWebsiteHero(spec, makeSvg) {
  const load = id => figma.getNodeByIdAsync(id);
  const [pageFrame, hero, header, whiteSource, inkSource, bodySource, linkButton] = await Promise.all(
    [spec.p, spec.h, spec.header, '686:8168', '686:8129', '686:8130', '692:44195'].map(load)
  );
  const linkSource = linkButton?.findOne(node => node.type === 'TEXT' && node.name === 'Label');
  if (!hero || hero.parent !== pageFrame || (!spec.legacy && header?.type !== 'INSTANCE') ||
      !whiteSource || !inkSource || !bodySource || !linkSource) throw new Error('The hero or design references changed.');
  if (hero.getPluginData('white-hero-background')) throw new Error('A white background is already applied to ' + hero.name);
  const [copy, hide, extra, cards, index] = await Promise.all(
    [spec.copy, spec.hide, spec.extra ?? [], spec.cards ?? [], spec.index ?? []].map(ids => Promise.all(ids.map(load)))
  );
  const photo = spec.photo ? await load(spec.photo) : null;
  const lightSurface = spec.lightSurface ? await load(spec.lightSurface) : null;
  if ([...copy, ...hide, ...extra, ...cards, ...index].some(node => !node) || (spec.photo && photo?.parent !== hero)) {
    throw new Error('An expected layer could not be loaded: ' + hero.name);
  }

  const directText = root => {
    if (!root.visible || root.type === 'INSTANCE') return [];
    if (root.type === 'TEXT') return [root];
    return root.children?.flatMap(directText) ?? [];
  };
  const lightLinks = await Promise.all((spec.lightLinks ?? []).map(load));
  const linkLabels = lightLinks.map(button => button?.findOne(node => node.type === 'TEXT' && node.name === 'Label'));
  if (linkLabels.some(node => !node)) throw new Error('An expected link label could not be loaded.');
  const texts = [...copy.flatMap(directText), ...extra, ...index, ...linkLabels];
  const solid = color => [{ type: 'SOLID', color }];
  const light = paint => paint.type === 'SOLID' && paint.visible !== false &&
    .2126 * paint.color.r + .7152 * paint.color.g + .0722 * paint.color.b > .60;
  const textFill = (node, isLink) => isLink ? linkSource.fills : node.fontSize >= 24 ? inkSource.fills : bodySource.fills;
  const segments = new Map();
  for (const text of texts) {
    if (text.fills === figma.mixed) segments.set(text, text.getStyledTextSegments(['fills','hyperlink','fontName']));
  }
  await Promise.all([...segments.values()].flat().map(part => figma.loadFontAsync(part.fontName)));

  if (figma.currentPage.id !== spec.canvasPage) throw new Error('Open the target canvas page first.');
  const before = [hero.width, hero.height];
  const backup = texts.map(text => text.characters);
  const art = figma.createNodeFromSvg(makeSvg(hero.width, hero.height, spec.motif));
  art.name = 'Light hero background · ' + spec.motif;
  if (photo && spec.motif === 'payroll') {
    const width = 562;
    photo.resize(width, Math.round(photo.height * width / photo.width));
    photo.x = hero.width - 80 - width;
    photo.y = Math.round((hero.height - photo.height) / 2) + 34;
    photo.cornerRadius = 16;
  }
  hero.insertChild(photo ? hero.children.indexOf(photo) + (spec.motif === 'payroll' ? 0 : 1) : 0, art);
  if (hero.layoutMode !== 'NONE') art.layoutPositioning = 'ABSOLUTE';
  art.resize(before[0], before[1]);
  art.x = 0;
  art.y = 0;
  art.constraints = { horizontal: 'STRETCH', vertical: 'STRETCH' };
  art.locked = true;
  hero.fills = whiteSource.fills;
  for (const old of hide) old.visible = false;

  for (const text of texts) {
    if (segments.has(text)) {
      for (const part of segments.get(text)) {
        if (part.fills.some(light)) text.setRangeFills(part.start, part.end, textFill(text, !!part.hyperlink));
      }
    } else if (text.fills.some(light)) {
      text.fills = textFill(text, linkLabels.includes(text));
    }
  }
  if (spec.legacy) {
    header.fills = [];
    for (const vector of header.findAll(node => node.type === 'VECTOR' && node.visible)) {
      if (Array.isArray(vector.fills) && vector.fills.some(light)) vector.fills = inkSource.fills;
    }
    for (const text of texts.filter(node => segments.has(node))) {
      for (const part of segments.get(text)) {
        if (part.fills.some(paint => paint.type === 'SOLID' && paint.color.r > .70 && paint.color.b < .36)) {
          text.setRangeFills(part.start, part.end, linkSource.fills);
        }
      }
    }
  } else if (spec.headerAppearance || header.componentProperties.Appearance?.value === 'Translucent') {
    header.setProperties({ Appearance: spec.headerAppearance ?? 'Translucent ink' });
  }
  if (lightSurface) lightSurface.fills = solid({ r: .91, g: .94, b: 1 });

  const rule = solid({ r: .84, g: .89, b: .96 });
  for (const card of cards) {
    card.fills = solid({ r: .97, g: .98, b: 1 });
    card.strokes = rule;
    for (const child of card.children) {
      if (child.name === 'Fine grain' || child.name.startsWith('Atmosphere ·')) child.visible = false;
      if (child.name === 'Principle title') child.fills = inkSource.fills;
      if (child.name === 'Principle description') child.fills = bodySource.fills;
      if (child.name === 'Principle divider') child.fills = rule;
    }
  }
  if (hero.width !== before[0] || hero.height !== before[1] || texts.some((text, i) => text.characters !== backup[i])) {
    throw new Error('Hero dimensions or text changed: ' + hero.name);
  }
  hero.setPluginData('white-hero-background', art.id);
  return { hero: hero.id, art: art.id, size: before, page: figma.currentPage.name,
    header: header.componentProperties?.Appearance?.value, textLayers: texts.length };
}

operations.apply_white_website_heroes = async function (manifestPath, batchKeys, outputDirectory) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  const keys = csv(batchKeys);
  for (const [index, key] of keys.entries()) {
    const spec = manifest[key];
    if (!spec) throw new Error('Unknown hero: ' + key);
    if (!spec.canvasPage) throw new Error('Canvas page is required: ' + key);
    await send('set_current_page', { pageId: spec.canvasPage }, 15000);
    const result = await runFigmaCode(
      '(' + applyWhiteWebsiteHero.toString() + ')(' + JSON.stringify(spec) + ',' + whiteHeroBackdropSvg.toString() + ')', 90000
    );
    if (result?.hero !== spec.h) throw new Error('No confirmed canvas change for ' + key);
    console.log(JSON.stringify({ key, ...result }));
    if (outputDirectory) {
      const code = '(async () => figma.base64Encode(await (await figma.getNodeByIdAsync(' +
        JSON.stringify(spec.h) + ')).exportAsync({ format: "PNG", constraint: { type: "SCALE", value: 0.4 } })))()';
      const png = await runFigmaCode(code, 45000);
      fs.writeFileSync(path.join(outputDirectory, 'white-heroes-after-' + key + '.png'), Buffer.from(png, 'base64'));
    }
    if (index < keys.length - 1) await new Promise(resolve => setTimeout(resolve, 1450));
  }
};



async function applyInsetPhotoHero(spec, bytes) {
  const load = id => figma.getNodeByIdAsync(id);
  const [page, section, header, copy, title, description, actions, next, ...related] = await Promise.all(
    [spec.page, spec.section, spec.header, spec.copy, spec.title, spec.description, spec.actions, spec.next, ...spec.ctaIds, ...spec.hide].map(load)
  );
  if (!section || section.parent !== page || header?.parent !== page || copy?.parent !== section ||
      title?.parent !== copy || description?.parent !== copy || actions?.parent !== copy ||
      next?.parent !== page || related.some(node => !node)) throw new Error('The selected hero structure changed.');

  const ctas = related.slice(0, spec.ctaIds.length);
  const oldDecor = related.slice(spec.ctaIds.length);
  const prior = [section.width, section.height, next.y];
  const links = JSON.stringify(ctas.map(button => button.reactions));
  const originalText = [title.characters, description.characters];
  const width = section.width - 2 * spec.inset;
  const height = section.height - spec.inset;
  if (height < spec.minimum) throw new Error('Existing hero does not fit the required minimum.');

  const image = figma.createImage(figma.base64Decode(bytes));
  const imageSize = await image.getSizeAsync();
  const panel = figma.createFrame();
  panel.name = 'Inset conversation hero';
  panel.resize(width, height);
  panel.cornerRadius = 24;
  panel.clipsContent = true;
  panel.fills = [{ type: 'IMAGE', scaleMode: 'FILL', imageHash: image.hash }];

  const scrim = figma.createNodeFromSvg(
    '<svg xmlns="http://www.w3.org/2000/svg" width="' + width + '" height="' + height +
    '" viewBox="0 0 ' + width + ' ' + height + '"><defs><linearGradient id="soft">' +
    '<stop stop-color="#FFFFFF" stop-opacity=".70"/><stop offset=".31" stop-color="#FFFFFF" stop-opacity=".52"/>' +
    '<stop offset=".42" stop-color="#FFFFFF" stop-opacity=".24"/><stop offset=".56" stop-color="#FFFFFF" stop-opacity="0"/>' +
    '</linearGradient></defs><rect width="' + width + '" height="' + height + '" fill="url(#soft)"/></svg>'
  );
  panel.appendChild(scrim);
  scrim.name = 'Soft light behind headline';
  scrim.x = 0;
  scrim.y = 0;
  scrim.constraints = { horizontal: 'STRETCH', vertical: 'STRETCH' };
  scrim.locked = true;

  section.paddingTop = section.paddingLeft = section.paddingRight = spec.inset;
  section.paddingBottom = 0;
  section.counterAxisAlignItems = 'MIN';
  section.insertChild(0, panel);
  panel.layoutSizingHorizontal = 'FILL';
  panel.layoutSizingVertical = 'FIXED';
  panel.minHeight = spec.minimum;

  for (const layer of oldDecor) layer.visible = false;
  panel.appendChild(copy);
  copy.counterAxisAlignItems = 'MIN';
  copy.resize(spec.copyWidth, copy.height);
  copy.layoutSizingVertical = 'HUG';
  for (const [layer, targetWidth] of [[title, spec.copyWidth], [description, spec.bodyWidth]]) {
    layer.textAlignHorizontal = 'LEFT';
    layer.resize(targetWidth, layer.height);
    layer.layoutSizingHorizontal = 'FIXED';
    layer.layoutSizingVertical = 'HUG';
  }
  if (spec.titleStyleSource) {
    const styleSource = await load(spec.titleStyleSource);
    await Promise.all([styleSource.fontName, title.fontName].map(font => figma.loadFontAsync(font)));
    await title.setTextStyleIdAsync(styleSource.textStyleId);
  }
  if (spec.equalButtonHeights) {
    const size = ctas[0].componentProperties.Size.value;
    for (const button of ctas.slice(1)) button.setProperties({ Size: size });
  }
  copy.x = 64;
  copy.y = spec.copyTop ?? Math.round((height - copy.height) / 2) + 12;
  copy.constraints = { horizontal: 'MIN', vertical: 'CENTER' };

  panel.appendChild(header);
  header.setProperties({ Appearance: 'Raised' });
  header.resize(width, header.height);
  header.x = 0;
  header.y = 0;
  header.constraints = { horizontal: 'STRETCH', vertical: 'MIN' };

  if (JSON.stringify(prior) !== JSON.stringify([section.width, section.height, next.y]) ||
      JSON.stringify(originalText) !== JSON.stringify([title.characters, description.characters]) ||
      JSON.stringify(ctas.map(button => button.reactions)) !== links) throw new Error('Unexpected changes to geometry, copy or CTA targets.');
  return { section: section.id, panel: panel.id, panelBounds: [panel.x, panel.y, panel.width, panel.height],
    minimum: panel.minHeight, photo: imageSize, header: [header.id,header.parent.id,header.componentProperties.Appearance.value],
    copy: [copy.x,copy.y,copy.width,copy.height], dest: ctas.map(cta => cta.reactions[0]?.actions[0]?.url) };
}

operations.apply_inset_photo_hero = async function (manifestPath, imagePath, outputPath) {
  const spec = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  const bytes = fs.readFileSync(imagePath).toString('base64');
  const result = await runFigmaCode(
    '(' + applyInsetPhotoHero.toString() + ')(' + JSON.stringify(spec) + ',' + JSON.stringify(bytes) + ')', 90000
  );
  if (result?.section !== spec.section) throw new Error('The canvas did not confirm the photo hero change.');
  console.log(JSON.stringify(result, null, 2));
  if (outputPath) {
    const png = await runFigmaCode(
      '(async()=>figma.base64Encode(await (await figma.getNodeByIdAsync(' +
      JSON.stringify(spec.section) + ')).exportAsync({format:"PNG",constraint:{type:"SCALE",value:.75}})))()', 45000
    );
    fs.writeFileSync(outputPath, Buffer.from(png, 'base64'));
  }
};



async function applySingleStepConversation(spec) {
  const load = id => figma.getNodeByIdAsync(id);
  const [form, details, interest, privacy, submit, sentenceSource, fieldSource] = await Promise.all(
    [spec.form, spec.details, spec.interest, spec.privacy, spec.submit, spec.sentenceSource, spec.fieldSource].map(load)
  );
  if (!form || details?.parent !== form || interest?.type !== 'TEXT' || privacy?.type !== 'TEXT' ||
      submit?.type !== 'INSTANCE' || sentenceSource?.type !== 'TEXT' || fieldSource?.type !== 'FRAME') {
    throw new Error('The form or shared styling sources changed.');
  }
  if (details.getPluginData('format') === 'single-step-conversation') throw new Error('Conversational rows already exist.');
  const sourcePlaceholder = fieldSource.children.find(child => child.type === 'TEXT');
  const sourceUnderline = fieldSource.children.find(child => child.type === 'RECTANGLE');
  if (!sourcePlaceholder || !sourceUnderline) throw new Error('The shared inline field is missing a placeholder or underline.');
  await Promise.all([sentenceSource.fontName, sourcePlaceholder.fontName, interest.fontName].map(font => figma.loadFontAsync(font)));

  const privacyState = JSON.stringify([privacy.characters, privacy.getStyledTextSegments(['hyperlink'])]);
  const submitState = JSON.stringify(submit.reactions);
  const staging = figma.createFrame();
  function horizontal(name, parent, gap) {
    const frame = figma.createFrame();
    parent.appendChild(frame);
    frame.name = name;
    frame.fills = [];
    frame.layoutMode = 'HORIZONTAL';
    frame.itemSpacing = gap;
    frame.primaryAxisSizingMode = 'AUTO';
    frame.counterAxisSizingMode = 'AUTO';
    return frame;
  }
  function prose(value, parent) {
    const frame = horizontal(value, parent, 0);
    frame.paddingTop = 3;
    const label = sentenceSource.clone();
    frame.appendChild(label);
    label.characters = value;
    label.name = value;
    label.textAutoResize = 'WIDTH_AND_HEIGHT';
    return frame;
  }
  function inlineField(part, parent) {
    const wrapper = part.period ? horizontal(part.label + ' and punctuation', parent, 2) : parent;
    const control = fieldSource.clone();
    wrapper.appendChild(control);
    control.name = part.label;
    const placeholder = control.children.find(child => child.type === 'TEXT');
    const underline = control.children.find(child => child.type === 'RECTANGLE');
    placeholder.characters = part.placeholder;
    placeholder.resize(part.width - 1, placeholder.height);
    placeholder.layoutSizingVertical = 'HUG';
    control.resize(part.width, control.height);
    control.layoutSizingHorizontal = 'FIXED';
    control.layoutSizingVertical = 'HUG';
    underline.layoutSizingHorizontal = 'FILL';
    if (part.period) prose('.', wrapper);
    return control.id;
  }
  try {
    const fieldIds = [];
    const rows = spec.rows.map(({ name, parts }) => {
      const row = horizontal(name, staging, 7);
      row.resize(details.width, 38);
      row.primaryAxisSizingMode = 'FIXED';
      row.layoutWrap = 'WRAP';
      row.counterAxisSpacing = 4;
      for (const part of parts) {
        if (typeof part === 'string') prose(part, row);
        else fieldIds.push(inlineField(part, row));
      }
      row.counterAxisSizingMode = 'AUTO';
      return row;
    });

    for (const oldRow of details.children) oldRow.visible = false;
    for (const row of rows) {
      details.appendChild(row);
      row.layoutSizingHorizontal = 'FILL';
      row.layoutSizingVertical = 'HUG';
    }
    details.itemSpacing = 10;
    details.setPluginData('format', 'single-step-conversation');
    details.name = 'Conversational business details';
    interest.characters = 'I’m interested in';
    interest.fills = sentenceSource.fills;
    if (sentenceSource.textStyleId && sentenceSource.textStyleId !== figma.mixed) {
      await interest.setTextStyleIdAsync(sentenceSource.textStyleId);
    } else {
      interest.fontName = sentenceSource.fontName;
    }

    if (JSON.stringify([privacy.characters, privacy.getStyledTextSegments(['hyperlink'])]) !== privacyState ||
        JSON.stringify(submit.reactions) !== submitState) throw new Error('Privacy copy or submit behavior changed.');
    return { form: form.id, size: [form.width,form.height], rows: rows.map(row=>[row.name,row.width,row.height]),
      fieldIds, productPrompt: interest.characters, destination: submit.reactions[0]?.actions[0]?.destinationId };
  } finally {
    staging.remove();
  }
}

operations.apply_single_step_conversation = async function (manifestPath, outputPath) {
  const spec = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  const result = await runFigmaCode('(' + applySingleStepConversation.toString() + ')(' + JSON.stringify(spec) + ')', 45000);
  if (result?.form !== spec.form) throw new Error('The canvas did not confirm the form change.');
  console.log(JSON.stringify(result, null, 2));
  if (outputPath) {
    const png = await runFigmaCode(
      '(async()=>figma.base64Encode(await (await figma.getNodeByIdAsync(' +
      JSON.stringify(spec.form) + ')).exportAsync({format:"PNG"})))()', 45000
    );
    fs.writeFileSync(outputPath, Buffer.from(png, 'base64'));
  }
};



async function buildSingleSelectForForm(spec) {
  const load = id => figma.getNodeByIdAsync(id);
  const [library, product, oldOptions, triggerSource, form, submit, ...labelSources] = await Promise.all(
    [spec.library, spec.product, spec.options, spec.trigger, spec.form, spec.submit, ...spec.labels].map(load)
  );
  if (figma.currentPage.id !== spec.page || library?.type !== 'PAGE' || product?.parent !== form ||
      oldOptions?.parent !== product || !oldOptions.visible || triggerSource?.type !== 'COMPONENT' ||
      labelSources.some(node => node?.type !== 'TEXT')) throw new Error('Unexpected dropdown source or destination.');
  await library.loadAsync();
  await Promise.all(labelSources.map(node => figma.loadFontAsync(node.fontName)));

  const width = product.width;
  const height = triggerSource.height;
  const values = ['Select a product', ...labelSources.map(node => node.characters)];
  const choices = ['None', 'Embedded Payroll API', 'White-label payroll'];
  const states = [];
  const submitBefore = JSON.stringify(submit.reactions);
  const white = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
  const selected = [{ type: 'SOLID', color: { r: .93, g: .96, b: 1 } }];
  let set;
  let placed;

  try {
    for (const [valueIndex, label] of values.entries()) {
      for (const open of [false, true]) {
        const component = figma.createComponent();
        const rows = [];
        states.push({ component, rows, valueIndex, open });
        component.name = 'Value=' + choices[valueIndex] + ', State=' + (open ? 'Open' : 'Closed');
        component.resize(width, height);
        component.fills = [];
        component.clipsContent = false;
        component.x = valueIndex * (width + 56);
        component.y = open ? 108 : 0;

        const trigger = triggerSource.createInstance();
        component.appendChild(trigger);
        trigger.resize(width, height);
        trigger.x = trigger.y = 0;
        trigger.setProperties({ 'Label#752:646': label });
        states.at(-1).trigger = trigger;
        if (!open) continue;

        const menu = figma.createFrame();
        component.appendChild(menu);
        menu.name = 'Product options';
        menu.resize(width, 96);
        menu.x = 0;
        menu.y = height + 6;
        menu.cornerRadius = 8;
        menu.fills = white;
        menu.strokes = triggerSource.strokes;
        menu.strokeAlign = 'INSIDE';
        menu.effects = [{
          type:'DROP_SHADOW',color:{r:.03,g:.08,b:.20,a:.14},offset:{x:0,y:8},radius:20,spread:0,
          visible:true,blendMode:'NORMAL'
        }];
        for (const [index, source] of labelSources.entries()) {
          const row = figma.createFrame();
          menu.appendChild(row);
          row.name = source.characters;
          row.fills = valueIndex === index + 1 ? selected : [];
          row.resize(width - 8, 44);
          row.cornerRadius = 5;
          row.x = 4;
          row.y = 4 + index * 44;
          const copy = source.clone();
          row.appendChild(copy);
          copy.x = 12;
          copy.y = (row.height - copy.height) / 2;
          rows.push(row);
        }
      }
    }

    set = figma.combineAsVariants(states.map(state => state.component), figma.currentPage);
    set.name = 'Select · Early access product';
    const stateFor = (value, open) => states.find(state => state.valueIndex === value && state.open === open);
    const change = async (node, destination) => {
      await node.setReactionsAsync([{ trigger: { type: 'ON_CLICK' }, actions: [{
        type: 'NODE', destinationId: destination.id, navigation: 'CHANGE_TO', transition: null
      }] }]);
    };
    for (const state of states) {
      await change(state.trigger, stateFor(state.valueIndex, !state.open).component);
      for (const [index, row] of state.rows.entries()) await change(row, stateFor(index + 1, false).component);
    }

    const right = Math.max(0, ...library.children.map(child => child.x + child.width));
    library.appendChild(set);
    set.x = right + 160;
    set.y = 0;
    placed = stateFor(0,false).component.createInstance();
    product.insertChild(product.children.indexOf(oldOptions), placed);
    placed.name = 'Product of interest · Select';
    placed.layoutSizingHorizontal = 'FILL';
    placed.layoutSizingVertical = 'FIXED';
    product.clipsContent = false;
    form.itemReverseZIndex = true;
    oldOptions.visible = false;

    if (JSON.stringify(submit.reactions) !== submitBefore || placed.width !== width) {
      throw new Error('Unexpected change to form width or confirmation action.');
    }
    return { field: product.id, instance: placed.id, set: set.id, size: [placed.width,placed.height],
      options: values.slice(1), states: states.map(state => ({ id: state.component.id,
        value: values[state.valueIndex], open: state.open,
        trigger: state.trigger.reactions[0]?.actions[0]?.destinationId,
        choices: state.rows.map(row => row.reactions[0]?.actions[0]?.destinationId) })) };
  } catch (error) {
    if (placed) placed.remove();
    if (set) set.remove();
    else for (const state of states) state.component.remove();
    oldOptions.visible = true;
    throw error;
  }
}

operations.build_single_select_for_form = async function (manifestPath, outputPath) {
  const spec = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  const result = await runFigmaCode('(' + buildSingleSelectForForm.toString() + ')(' + JSON.stringify(spec) + ')', 90000);
  if (result?.field !== spec.product) throw new Error('The canvas did not confirm the Select.');
  console.log(JSON.stringify(result, null, 2));
  if (outputPath) {
    const png = await runFigmaCode(
      '(async()=>figma.base64Encode(await (await figma.getNodeByIdAsync(' +
      JSON.stringify(spec.form) + ')).exportAsync({format:"PNG"})))()', 45000
    );
    fs.writeFileSync(outputPath, Buffer.from(png, 'base64'));
  }
};



async function buildResponsiveDashboardCopies(entries, options) {
  const get = id => figma.getNodeByIdAsync(id);
  const [mobile, surface, menuSource, buttonSource, semantic, prototype] = await Promise.all([
    get(options.mobile), get(options.surface), get(options.menuSource), get(options.buttonSource),
    figma.variables.getVariableCollectionByIdAsync(options.semantic),
    figma.variables.getVariableCollectionByIdAsync(options.prototype)
  ]);
  if (figma.currentPage.id !== options.page || !mobile || !surface || !semantic || !prototype) {
    throw new Error('The dashboard source, variable collections or Templates page could not be resolved.');
  }

  const viewportWidth = mobile.width - mobile.paddingLeft - mobile.paddingRight;
  const shellParts = mobile.children.filter(node => node.type === 'INSTANCE');
  if (shellParts.length !== 3 || viewportWidth <= 0) throw new Error('The linked mobile shell changed.');
  const iconCatalog = await get(options.iconCatalog);
  if (!iconCatalog) throw new Error('The icon catalog could not be resolved.');
  let menuGlyph = iconCatalog.children.find(node => node.type === 'COMPONENT' && node.name === 'MoreH · Outline');
  if (!menuGlyph) {
    menuGlyph = figma.createComponent();
    iconCatalog.appendChild(menuGlyph);
    menuGlyph.name = 'MoreH · Outline';
    menuGlyph.description = 'Reicon Outline horizontal overflow glyph.';
    menuGlyph.resizeWithoutConstraints(24, 24);
    menuGlyph.fills = [];
    const shape = figma.createNodeFromSvg(options.menuArtwork);
    menuGlyph.appendChild(shape);
    shape.constraints = { horizontal: 'SCALE', vertical: 'SCALE' };
  }
  const plans = [];
  for (const entry of entries) {
    const [lightRow, darkRow, source] = await Promise.all([...entry.row.map(get), get(entry.panels[0])]);
    if (lightRow?.type !== 'SECTION' || darkRow?.type !== 'SECTION' || !source) {
      throw new Error('A source is missing for ' + entry.name);
    }
    plans.push({ entry, lightRow, darkRow, source });
  }

  function makeFrame(name, parent, mode = 'NONE') {
    const frame = figma.createFrame();
    parent.appendChild(frame);
    frame.name = name;
    frame.fills = [];
    frame.clipsContent = false;
    if (mode !== 'NONE') {
      frame.layoutMode = mode;
      frame.primaryAxisSizingMode = 'AUTO';
      frame.counterAxisSizingMode = 'FIXED';
    }
    return frame;
  }

  function fixed(node, width, height = node.height) {
    node.minWidth = null;
    node.maxWidth = null;
    node.resizeWithoutConstraints(width, Math.max(1, height));
    if (node.parent.layoutMode && node.parent.layoutMode !== 'NONE' && node.layoutPositioning !== 'ABSOLUTE') {
      node.layoutSizingHorizontal = 'FIXED';
    }
  }

  function addFadeViewport(node, width, inset = 0) {
    const parent = node.parent;
    const index = parent.children.indexOf(node);
    const viewport = makeFrame(node.name + ' · horizontal scroll', parent);
    parent.insertChild(index, viewport);
    const span = width + 2 * inset;
    viewport.resizeWithoutConstraints(span, node.height);
    viewport.clipsContent = true;
    const scroll = makeFrame('Horizontal scroll', viewport);
    scroll.resizeWithoutConstraints(span, node.height);
    scroll.overflowDirection = 'HORIZONTAL';
    const mask = figma.createRectangle();
    viewport.insertChild(0, mask);
    mask.name = 'Trailing edge fade · start';
    mask.resizeWithoutConstraints(span, node.height);
    mask.fills = [{
      type: 'GRADIENT_LINEAR', gradientTransform: [[1, 0, 0], [0, 1, 0]],
      gradientStops: [
        { position: 0, color: { r: 1, g: 1, b: 1, a: 1 } },
        { position: (span - 22) / span, color: { r: 1, g: 1, b: 1, a: 1 } },
        { position: 1, color: { r: 1, g: 1, b: 1, a: 0 } }
      ]
    }];
    mask.isMask = true;
    mask.maskType = 'ALPHA';
    const track = makeFrame('Content track', scroll);
    track.resizeWithoutConstraints(node.width + inset + 32, node.height);
    track.appendChild(node);
    node.x = inset;
    node.y = 0;
    if (inset) viewport.layoutAlign = 'INHERIT';
    return viewport;
  }

  const textProperties = node => Object.entries(node.componentProperties || {})
    .filter(([, prop]) => prop.type === 'TEXT');
  function setLabel(node, label) {
    const key = textProperties(node).find(([k]) => /label|value/i.test(k))?.[0];
    if (key) node.setProperties({ [key]: label });
  }
  function isControl(node) {
    if (!node.visible || node.type !== 'INSTANCE' || node.height < 32) return false;
    return !/breadcrumb|divider|separator|panel surface|segmented control/i.test(node.name);
  }

  async function setOpen(trigger, variable, value) {
    await trigger.setReactionsAsync([{
      trigger: { type: 'ON_CLICK' },
      actions: [{ type: 'SET_VARIABLE', variableId: variable.id, variableValue: { type: 'BOOLEAN', resolvedType: 'BOOLEAN', value } }]
    }]);
  }

  async function addMenu(row, controls, kind, width, key, variables) {
    const parent = row.parent;
    const panel = makeFrame(kind + ' panel', parent, 'VERTICAL');
    parent.insertChild(parent.children.indexOf(row) + 1, panel);
    panel.itemSpacing = 4;
    panel.paddingTop = panel.paddingBottom = panel.paddingLeft = panel.paddingRight = 8;
    panel.cornerRadius = 8;
    const panelToken = await figma.variables.getVariableByIdAsync(options.fill);
    panel.fills = [figma.variables.setBoundVariableForPaint({
      type: 'SOLID', color: { r: 0, g: 0, b: 0 }
    }, 'color', panelToken)];
    fixed(panel, width);
    panel.layoutSizingVertical = 'HUG';

    const open = (kind === 'Filters' ? buttonSource : menuSource).clone();
    row.appendChild(open);
    open.name = kind;
    if (kind === 'Filters') setLabel(open, kind);
    else {
      const property = Object.keys(open.componentProperties).find(name => name.startsWith('Icon#'));
      if (!property) throw new Error('The linked overflow button no longer exposes its glyph.');
      open.setProperties({ [property]: menuGlyph.id });
    }
    const done = buttonSource.clone();
    panel.appendChild(done);
    done.name = 'Close ' + kind;
    setLabel(done, 'Done');
    for (const control of controls) {
      panel.insertChild(panel.children.indexOf(done), control);
      control.layoutSizingHorizontal = 'FIXED';
      if (control.width > width - 16) fixed(control, width - 16);
    }
    const variable = figma.variables.createVariable(key + '/' + kind + ' ' + variables.length, prototype, 'BOOLEAN');
    variables.push(variable);
    variable.scopes = ["ALL_SCOPES"];
    variable.setValueForMode(prototype.defaultModeId, false);
    panel.setBoundVariable('visible', variable);
    await setOpen(open, variable, true);
    await setOpen(done, variable, false);
  }

  async function reflow(node, width, context) {
    if (!node.visible || node.layoutPositioning === 'ABSOLUTE') return;
    const name = node.name;
    if (node.type === 'TEXT') {
      if (node.width > width && node.parent.layoutMode === 'VERTICAL') {
        addFadeViewport(node, width);
      }
      return;
    }
    if (node.width <= width + 1 && node.type !== 'FRAME') return;
    if (node.type === 'INSTANCE') {
      if (/breadcrumb/i.test(name)) {
        const main = await node.getMainComponentAsync();
        if (main?.parent?.type === 'COMPONENT_SET' && node.componentProperties.View) {
          try { node.setProperties({ View: 'Compact' }); } catch (_) {}
        }
        if (node.width > width) {
          const textLeafs = node.findAll(child => child.type === 'TEXT' && child.visible && child.characters !== '…');
          if (textLeafs.length > 2) {
            for (const leaf of textLeafs.slice(1, -1)) {
              if (node.width <= width) break;
              const fonts = leaf.getRangeAllFontNames(0, leaf.characters.length);
              await Promise.all(fonts.map(font => figma.loadFontAsync(font)));
              leaf.characters = '…';
            }
          }
        }
        return;
      }
      if (/table|legend|date ticket|control/i.test(name) && node.width > width) {
        addFadeViewport(node, width);
      } else {
        fixed(node, width);
      }
      return;
    }
    if (node.type !== 'FRAME') {
      if (node.width > width && typeof node.resizeWithoutConstraints === 'function') fixed(node, width);
      return;
    }

    let children = node.children.filter(child => child.visible && child.layoutPositioning !== 'ABSOLUTE');
    const hasHorizontalOverflow = node.layoutMode === 'HORIZONTAL';
    const track = /candidate pipeline|table columns|candidates table|totals table|comparison table|section tabs|workflow stages|summary metrics|attendance overview|payroll and EWA|details groups|analytics|article carousel|record-status/i.test(name);
    if (hasHorizontalOverflow && track) {
      const cards = /metrics|overview|payroll and EWA|details groups|analytics/i.test(name) && !/table|workflow/i.test(name);
      const inset = Math.min(node.paddingLeft, 16);
      if (cards) {
        for (const child of children) {
          if (child.width > 2 && /FRAME|INSTANCE/.test(child.type)) {
            const cardWidth = /metrics/.test(name) ? 184 : 270;
            fixed(child, cardWidth);
          }
          if (child.layoutSizingHorizontal === 'FILL') child.layoutSizingHorizontal = 'FIXED';
        }
      }
      const minWidth = children.reduce((sum, child) => sum + child.width, 0) +
        Math.max(0, children.length - 1) * Math.min(node.itemSpacing, 16);
      node.primaryAxisAlignItems = 'MIN';
      node.itemSpacing = Math.min(node.itemSpacing, 16);
      node.paddingLeft = node.paddingRight = 0;
      fixed(node, Math.max(width, minWidth));
      if (node.width > width - 2 * inset + 1) addFadeViewport(node, width - 2 * inset, inset);
      else node.paddingLeft = node.paddingRight = inset;
      return;
    }

    if (node.layoutMode === 'HORIZONTAL' && /title and actions|candidates heading and controls|search and filters|records heading|toolbar/i.test(name)) {
      const isFilters = /search and filters/i.test(name);
      const actionGroup = children.find(child => /page actions|header actions|title actions/i.test(child.name) && child.type === 'FRAME');
      const spacer = children.filter(child => /spac(er|ing)|flexible space|column divider/i.test(child.name));
      for (const child of spacer) child.remove();
      const controls = actionGroup ? [...actionGroup.children].filter(isControl) : node.children.filter(child =>
        isControl(child) && (isFilters ? !/^search$/i.test(child.name) : !/^search candidates$/i.test(child.name))
      );
      node.primaryAxisAlignItems = 'SPACE_BETWEEN';
      node.itemSpacing = 8;
      if (controls.length >= 1 && (actionGroup || isFilters || /controls|toolbar/i.test(name))) {
        await addMenu(node, controls, isFilters ? 'Filters' : 'More actions', width, context.key, context.variables);
        if (actionGroup && !actionGroup.children.length) actionGroup.remove();
      }
      const search = node.children.find(child => child.type === 'INSTANCE' && /^search$/i.test(child.name));
      if (search) fixed(search, Math.min(search.width, width - 106));
      fixed(node, width);
      for (const child of node.children) {
        if (!/page title|role title|title and status/i.test(child.name) || child.type !== 'FRAME') continue;
        child.layoutWrap = 'WRAP';
        fixed(child, Math.min(child.width, width - 54));
        child.layoutSizingVertical = 'HUG';
        const label = child.children.find(part => part.type === 'TEXT' && part.width > child.width);
        if (label) {
          label.textAutoResize = 'HEIGHT';
          label.resize(child.width, label.height);
        }
      }
      return;
    }

    if (node.layoutMode === 'VERTICAL') {
      node.paddingLeft = Math.min(node.paddingLeft, 16);
      node.paddingRight = Math.min(node.paddingRight, 16);
      const available = width - node.paddingLeft - node.paddingRight;
      fixed(node, width);
      node.layoutSizingVertical = 'HUG';
      for (const child of children) await reflow(child, available, context);
      return;
    }

    if (hasHorizontalOverflow && /split workspace|important events and leave|payroll history and campaign|workforce and employment type|report catalogue/i.test(name)) {
      node.layoutMode = 'VERTICAL';
      node.itemSpacing = 12;
      fixed(node, width);
      node.layoutSizingVertical = 'HUG';
      for (const child of children) {
        if (child.width <= 2 && child.height > 48 && /divider/i.test(child.name)) child.remove();
        else await reflow(child, width, context);
      }
      return;
    }

    if (hasHorizontalOverflow) {
      const required = children.reduce((sum, child) => sum + child.width, 0) +
        Math.max(0, children.length - 1) * Math.min(node.itemSpacing, 12);
      node.primaryAxisAlignItems = 'MIN';
      node.itemSpacing = Math.min(node.itemSpacing, 12);
      node.paddingLeft = node.paddingRight = 0;
      fixed(node, Math.max(width, required));
      if (node.width > width + 1) addFadeViewport(node, width);
      return;
    }

    if (node.width > width) {
      if (children.length) addFadeViewport(node, width);
      else fixed(node, width);
    }
  }

  const result = [];
  for (const { entry, lightRow, darkRow, source } of plans) {
    const name = entry.name.replace(/^Templates\//, '') + ' · Mobile';
    const pair = [lightRow, darkRow].map(row => row.children.find(node => node.name === name));
    if (pair.some(Boolean) && !entry.replace) {
      if (pair[0]?.type !== 'COMPONENT' || pair[1]?.type !== 'INSTANCE' ||
        (await pair[1].getMainComponentAsync())?.id !== pair[0].id) {
        throw new Error('Unexpected existing mobile nodes for ' + name);
      }
      result.push({ name, light: pair[0].id, dark: pair[1].id, existing: true });
      continue;
    }
    if (entry.replace && (pair[0]?.id !== entry.replace[0] || pair[1]?.id !== entry.replace[1])) {
      throw new Error('Unexpected pilot frame IDs for ' + name);
    }
    const master = figma.createComponent();
    let dark;
    const variables = [];
    try {
      master.name = name;
      master.description = '390 px mobile counterpart of ' + entry.name.replace(/^Templates\//, '') + '. The Dark specimen is linked to this template.';
      master.resizeWithoutConstraints(mobile.width, mobile.height);
      master.fills = [];
      master.clipsContent = true;

      const [background, header, dock] = shellParts.map(part => part.clone());
      master.appendChild(background);
      background.x = 0;
      background.y = 0;

      const viewport = makeFrame('Dashboard scroll viewport', master, 'VERTICAL');
      viewport.resizeWithoutConstraints(viewportWidth, mobile.height - options.contentTop);
      viewport.primaryAxisSizingMode = 'FIXED';
      viewport.x = mobile.paddingLeft;
      viewport.y = options.contentTop;
      viewport.clipsContent = true;
      viewport.paddingBottom = 96;
      const content = source.clone();
      viewport.appendChild(content);
      for (const old of content.children.filter(child =>
        child.layoutPositioning === 'ABSOLUTE' && /panel surface|artwork|ambient/i.test(child.name))) {
        old.remove();
      }
      content.name = 'Dashboard content';
      if (content.explicitVariableModes[semantic.id]) content.clearExplicitVariableModeForCollection(semantic);
      content.paddingLeft = content.paddingRight = 0;
      await reflow(content, viewportWidth, { key: name, variables });

      const skin = surface.clone();
      content.insertChild(0, skin);
      skin.layoutPositioning = 'ABSOLUTE';
      skin.x = skin.y = 0;
      skin.resizeWithoutConstraints(content.width, content.height);
      skin.constraints = { horizontal: 'STRETCH', vertical: 'STRETCH' };
      // Keep the full-width surface stable when an inline action group expands.
      const panelToken = await figma.variables.getVariableByIdAsync(options.fill);
      content.fills = [figma.variables.setBoundVariableForPaint({
        type: 'SOLID', color: { r: 0, g: 0, b: 0 }
      }, 'color', panelToken)];
      content.cornerRadius = 12;

      viewport.overflowDirection = viewport.height < content.height + viewport.paddingBottom ? 'VERTICAL' : 'NONE';
      master.appendChild(header);
      header.x = mobile.paddingLeft;
      header.y = mobile.paddingTop;
      master.appendChild(dock);
      dock.x = 0;
      dock.y = mobile.height - dock.height;

      lightRow.appendChild(master);
      dark = master.createInstance();
      dark.name = name;
      darkRow.appendChild(dark);
      if (entry.replace) {
        const variableIds = pair[0].findAllWithCriteria({ types: ['FRAME'] })
          .map(frame => frame.boundVariables?.visible?.id).filter(Boolean);
        pair[1].remove();
        pair[0].remove();
        for (const id of variableIds) {
          const variable = await figma.variables.getVariableByIdAsync(id);
          if (variable?.variableCollectionId === prototype.id) variable.remove();
        }
      }
      result.push({
        name, light: master.id, dark: dark.id, size: [master.width, master.height], content: content.height,
        scroll: viewport.overflowDirection, menus: variables.length,
        modes: [master.resolvedVariableModes[semantic.id], dark.resolvedVariableModes[semantic.id]]
      });
    } catch (error) {
      if (dark) dark.remove();
      master.remove();
      for (const variable of variables) variable.remove();
      result.push({ name, error: error?.message ?? String(error), stack: error?.stack?.slice(0, 1800) });
    }
  }
  return result;
}

operations.build_responsive_dashboard_copies = async function (manifestPath, group) {
  const spec = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
  const source = fs.readFileSync(spec.options.menuArtworkPath, 'utf8');
  const outline = source.match(/^  O: `([^`]+)`/m)?.[1];
  if (!outline) throw new Error('Missing Reicon Outline MoreH.');
  spec.options.menuArtwork = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">' +
    outline.replace(/currentColor/g, '#000000') + '</svg>';
  const batch = group ? spec.entries.filter(entry => entry.group === group) : spec.entries;
  if (!batch.length) throw new Error('No dashboard entries match the requested group.');
  const result = await runFigmaCode(
    '(' + buildResponsiveDashboardCopies.toString() + ')(' + JSON.stringify(batch) + ',' +
    JSON.stringify(spec.options) + ')', 110000
  );
  console.log(JSON.stringify(result));
  if (result.some(item => item.error)) process.exitCode = 1;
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
const ready = command === 'read_reference_routes' ? Promise.resolve() : send('ping', {}, command === 'build_responsive_dashboard_copies' ? 45000 : 5000);
ready.then(() => {
  operations[command](...args.slice(1)).catch(e => {
    console.error('Error:', e.message);
    process.exit(1);
  });
}).catch(error => {
  console.error('Figlink ping failed:', error.message);
  process.exit(1);
});
