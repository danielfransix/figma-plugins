'use strict';
// Minimal in-memory Figma Plugin API used to run figma-plugin/code.js under Node.
// It models only what the Figlink commands touch, and it enforces the same
// rules the real API enforces for the behaviours under test (loaded fonts,
// read-only members, parent/child bookkeeping).

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PLUGIN_PATH = path.join(__dirname, '..', '..', 'figlink-codebase', 'figma-plugin', 'code.js');

function createFigmaMock({ editorType = 'figma', fileKey = 'FILEKEY' } = {}) {
  let nextId = 1;
  const nodes = new Map();
  const loadedFonts = new Set();
  const fontKey = (f) => `${f.family}:${f.style}`;
  const mixed = Symbol('mixed');
  const posted = [];

  class MockNode {
    constructor(type, props = {}) {
      this.id = `${nextId++}:1`;
      this.type = type;
      this.name = type.toLowerCase();
      this.parent = null;
      this.x = 0; this.y = 0; this.width = 100; this.height = 100;
      this.visible = true;
      this.removed = false;
      if (type === 'FRAME' || type === 'COMPONENT') {
        Object.assign(this, { layoutMode: 'NONE', primaryAxisAlignItems: 'MIN', counterAxisAlignItems: 'MIN', itemSpacing: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 });
      }
      if (['FRAME', 'COMPONENT', 'RECTANGLE', 'ELLIPSE', 'VECTOR'].includes(type)) { this.fills = []; this.strokes = []; }
      if (type === 'PAGE') this.selection = [];
      Object.assign(this, props);
      if (this._container) this.children = [];
      nodes.set(this.id, this);
    }
    get _container() { return ['PAGE', 'FRAME', 'GROUP', 'SECTION', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'DOCUMENT'].includes(this.type); }
    appendChild(child) { this.insertChild(this.children.length, child); }
    insertChild(index, child) {
      if (child.parent) child.parent.children.splice(child.parent.children.indexOf(child), 1);
      child.parent = this;
      this.children.splice(index, 0, child);
    }
    remove() {
      if (this.parent) this.parent.children.splice(this.parent.children.indexOf(this), 1);
      this.parent = null; this.removed = true; nodes.delete(this.id);
    }
    resize(w, h) { this.width = w; this.height = h; }
    findAll(cb) {
      const out = [];
      const walk = (n) => { for (const c of n.children || []) { if (!cb || cb(c)) out.push(c); walk(c); } };
      walk(this);
      return out;
    }
    findOne(cb) { return this.findAll(cb)[0] || null; }
    findAllWithCriteria({ types }) { return this.findAll((n) => types.includes(n.type)); }
    clone() { return new MockNode(this.type, { name: this.name }); }
    getPluginData(k) { return (this._pd && this._pd[k]) || ''; }
    setPluginData(k, v) { (this._pd = this._pd || {})[k] = v; }
    getPluginDataKeys() { return Object.keys(this._pd || {}); }
    getSharedPluginData(ns, k) { return (this._spd && this._spd[ns + '/' + k]) || ''; }
    setSharedPluginData(ns, k, v) { (this._spd = this._spd || {})[ns + '/' + k] = v; }
    getSharedPluginDataKeys(ns) { return Object.keys(this._spd || {}).filter((x) => x.startsWith(ns + '/')).map((x) => x.slice(ns.length + 1)); }
    async exportAsync(settings) {
      if (settings.format === 'SVG_STRING') return '<svg/>';
      if (settings.format === 'JSON_REST_V1') return { document: { id: this.id } };
      return new Uint8Array([1, 2, 3]);
    }
  }

  class MockText extends MockNode {
    constructor() {
      super('TEXT');
      this._font = { family: 'Inter', style: 'Regular' };
      this._chars = '';
      this._lineHeight = { unit: 'AUTO' };
      this.fontRanges = null; // optional array of fonts used inside a mixed text node
    }
    _need(font) { if (!loadedFonts.has(fontKey(font))) throw new Error('Cannot write to node with unloaded font'); }
    get fontName() { return this.fontRanges ? mixed : this._font; }
    set fontName(f) { this._need(f); this._font = f; }
    get characters() { return this._chars; }
    set characters(v) { for (const f of (this.fontRanges || [this._font])) this._need(f); this._chars = v; }
    get lineHeight() { return this._lineHeight; }
    set lineHeight(v) { this._need(this._font); this._lineHeight = v; }
    getRangeAllFontNames() { return this.fontRanges || [this._font]; }
  }

  const events = {};
  const figma = {
    mixed,
    root: null,
    currentPage: null,
    editorType,
    fileKey,
    viewport: { center: { x: 0, y: 0 }, zoom: 1, bounds: { x: 0, y: 0, width: 1000, height: 800 } },
    ui: { postMessage: (m) => posted.push(m), onmessage: null, resize() {} },
    showUI() {},
    closePlugin() {},
    on(type, fn) { (events[type] = events[type] || []).push(fn); },
    emit(type, ev) { for (const fn of events[type] || []) fn(ev); },
    getNodeById: (id) => nodes.get(id) || null,
    getNodeByIdAsync: async (id) => nodes.get(id) || null,
    loadFontAsync: async (f) => { loadedFonts.add(fontKey(f)); },
    createFrame: () => new MockNode('FRAME'),
    createRectangle: () => new MockNode('RECTANGLE'),
    createText: () => new MockText(),
    createComponent: () => new MockNode('COMPONENT'),
    createEllipse: () => new MockNode('ELLIPSE'),
    createLine: () => new MockNode('LINE'),
    createVector: () => new MockNode('VECTOR'),
    createSection: () => new MockNode('SECTION'),
    createStar: () => new MockNode('STAR'),
    createPolygon: () => new MockNode('POLYGON'),
    createSlice: () => new MockNode('SLICE'),
    createPage: () => { const p = new MockNode('PAGE'); figma.root.appendChild(p); return p; },
    importComponentSetByKeyAsync: async () => { throw new Error('not a library key'); },
    importComponentByKeyAsync: async () => { throw new Error('not a library key'); },
    base64Encode(bytes) {
      if (!(bytes instanceof Uint8Array)) throw new TypeError('base64Encode expects a Uint8Array');
      return Buffer.from(bytes).toString('base64');
    },
    base64Decode(str) {
      if (typeof str !== 'string') throw new TypeError('base64Decode expects a string');
      return new Uint8Array(Buffer.from(str, 'base64'));
    },
    createImage(bytes) {
      if (!(bytes instanceof Uint8Array)) throw new TypeError('createImage expects a Uint8Array');
      return { hash: 'HASH' + bytes.length };
    },
    variables: {
      collections: new Map(),
      getVariableCollectionById(id) { return this.collections.get(id) || null; },
      vars: new Map(),
      getVariableById(id) { return this.vars.get(id) || null; },
      getLocalVariableCollections() { return [...this.collections.values()]; },
      getLocalVariables() { return []; },
    },
    getLocalTextStyles: () => [],
    getLocalPaintStyles: () => [],
    getLocalEffectStyles: () => [],
    getLocalGridStyles: () => [],
    getStyleById: (id) => nodes.get(id) || null,
    listAvailableFontsAsync: async () => [
      { fontName: { family: 'Inter', style: 'Regular' } },
      { fontName: { family: 'Inter', style: 'Bold' } },
      { fontName: { family: 'Roboto', style: 'Regular' } },
    ],
    group(children, parent) {
      const g = new MockNode('GROUP', { name: 'Group' });
      parent.appendChild(g);
      for (const c of children) g.appendChild(c);
      return g;
    },
    ungroup(node) {
      const parent = node.parent; const kids = [...node.children];
      for (const k of kids) parent.appendChild(k);
      node.remove();
      return kids;
    },
    union: (nodes, parent) => { const b = new MockNode('BOOLEAN_OPERATION', { name: 'Union' }); parent.appendChild(b); return b; },
    createPaintStyle: () => { const st = new MockNode('PAINT_STYLE'); st.type = 'PAINT'; st.remove = () => { st.removed = true; nodes.delete(st.id); }; return st; },
    annotations: {
      cats: [],
      async getAnnotationCategoriesAsync() { return this.cats; },
      async addAnnotationCategoryAsync(c) { const cat = { id: 'cat' + (this.cats.length + 1), isPreset: false, ...c }; this.cats.push(cat); return cat; },
    },
  };

  // FigJam has board objects and none of Design's component and style factories.
  if (editorType === 'figjam') {
    for (const name of ['createComponent', 'createPaintStyle']) delete figma[name];
    const withText = (type, props) => { const n = new MockNode(type, props); n.text = new MockText(); return n; };
    figma.createSticky = () => withText('STICKY', { width: 240, height: 240, authorName: 'Tester', fills: [] });
    figma.createShapeWithText = () => withText('SHAPE_WITH_TEXT', { shapeType: 'SQUARE', fills: [] });
    figma.createConnector = () => withText('CONNECTOR', { connectorLineType: 'ELBOWED' });
  }

  figma.root = new MockNode('DOCUMENT', { name: 'Test file' });
  figma.currentPage = new MockNode('PAGE', { name: 'Page 1' });
  figma.root.appendChild(figma.currentPage);

  return { figma, MockNode, MockText, posted, loadedFonts, nodes };
}

// Loads code.js into a fresh VM context and returns helpers.
function loadPlugin(extraGlobals = {}, mockOptions = {}, beforeLoad) {
  const env = createFigmaMock(mockOptions);
  if (beforeLoad) beforeLoad(env);
  const sandbox = {
    figma: env.figma,
    __html__: '<html></html>',
    console: { log() {}, warn() {}, error() {} },
    setTimeout, clearTimeout, Promise, Symbol, Set, Map, Object, Array, JSON, Math, Date, Error, TypeError,
    Uint8Array, btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    ...extraGlobals,
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(PLUGIN_PATH, 'utf8'), sandbox, { filename: 'code.js' });

  let seq = 0;
  async function call(command, params = {}) {
    const id = `t${++seq}`;
    env.posted.length = 0;
    await env.figma.ui.onmessage({ id, command, params });
    const reply = env.posted.find((m) => m.id === id);
    if (!reply) throw new Error(`No reply for ${command}`);
    if (reply.error) throw new Error(reply.error);
    // Results cross postMessage in real life; normalise them out of the VM realm.
    return reply.result === undefined ? undefined : JSON.parse(JSON.stringify(reply.result));
  }
  return { ...env, call };
}

// Plain-data copy of a node property, comparable with deepEqual across VM realms.
const plain = (v) => JSON.parse(JSON.stringify(v));

module.exports = { loadPlugin, createFigmaMock, plain };
