// Figma Plugin Main Thread — Figlink
// Communicates with ui.html via postMessage, which relays over WebSocket to the link server.

const PLUGIN_VERSION = '1.1.0';

figma.showUI(__html__, { width: 500, height: 300, title: 'Figlink' });

// Send file identity to UI so it can include it in the WebSocket registration
figma.ui.postMessage({
  type: 'file_info',
  fileKey:  figma.fileKey  || figma.root.name,
  fileName: figma.root.name,
});

figma.ui.onmessage = async (msg) => {
  // UI control messages (not Figma API commands)
  if (msg.type === 'resize') {
    figma.ui.resize(500, msg.height);
    return;
  }
  if (msg.type === 'close_plugin') {
    figma.closePlugin();
    return;
  }
  if (msg.type === 'open_url') {
    var allowed = [
      'https://x.com/danielfransix',
      'https://danielfransix.short.gy/buy-coffee',
    ];
    if (allowed.indexOf(msg.url) !== -1) {
      figma.openExternal(msg.url);
    }
    return;
  }

  const { id, command, params } = msg;
  try {
    const result = await handleCommand(command, params || {});
    figma.ui.postMessage({ id, result });
  } catch (err) {
    figma.ui.postMessage({ id, error: err.message });
  }
};

// ─── Command Router ──────────────────────────────────────────────────────────
// Table of command name -> handler. `ping` reports these names so clients can
// detect which commands the installed plugin version supports.

const COMMAND_TABLE = {
  ping: (params) => ({
        status: 'ok', file: figma.root.name, page: figma.currentPage.name,
        editorType: figma.editorType, pluginVersion: PLUGIN_VERSION,
        selectionCount: figma.currentPage.selection.length,
        commands: Object.keys(COMMAND_TABLE).sort(),
      }),
  get_selection: (params) => figma.currentPage.selection.map(n => serializeNode(n, 3)),
  get_nodes: (params) => getNodes(params),
  get_nodes_flat: (params) => getNodesFlat(params),
  rename_node: (params) => renameNode(params.nodeId, params.name),
  get_local_styles: (params) => getLocalStyles(),
  get_all_available_styles: (params) => getAllAvailableStyles(),
  get_local_variables: (params) => getLocalVariables(),
  get_all_available_variables: (params) => getAllAvailableVariables(),
  get_page_frames: (params) => figma.currentPage.children.map(n => ({ id: n.id, name: n.name, type: n.type })),
  get_pages: (params) => figma.root.children.map(p => ({ id: p.id, name: p.name })),
  set_current_page: async (params) => {
      const page = figma.root.children.find(p => p.id === params.pageId);
      if (!page) throw new Error(`Page ${params.pageId} not found`);
      figma.currentPage = page;
      return { ok: true, pageId: page.id, name: page.name };
    },
  apply_text_style: (params) => applyTextStyle(params.nodeId, params.styleId),
  apply_fill_style: (params) => applyFillStyle(params.nodeId, params.styleId),
  apply_fill_variable: (params) => applyFillVariable(params.nodeId, params.variableId, params.fillIndex !== undefined ? params.fillIndex : 0),
  set_variable_binding: (params) => setVariableBinding(params.nodeId, params.field, params.variableId),
  remove_variable_binding: (params) => removeVariableBinding(params.nodeId, params.field),
  set_property: (params) => setProperty(params.nodeId, params.field, params.value),
  set_characters: (params) => setCharacters(params.nodeId, params.text),
  resolve_variables: (params) => resolveVariables(params.ids),
  get_all_document_variables: (params) => getAllDocumentVariables(params.allPages),
  bulk_set_characters: (params) => bulkSetCharacters(params.items),
  bulk_rename: (params) => bulkRename(params.renames),
  bulk_apply_text_style: (params) => bulkApplyTextStyle(params.items),
  bulk_apply_text_style_by_key: (params) => bulkApplyTextStyleByKey(params.items),
  bulk_set_variable_binding: (params) => bulkSetVariableBinding(params.items),
  bulk_apply_fill_variable: (params) => bulkApplyFillVariable(params.items),
  bulk_apply_fill_variable_by_key: (params) => bulkApplyFillVariableByKey(params.items),
  bulk_set_variable_binding_by_key: (params) => bulkSetVariableBindingByKey(params.items),
  import_variables_by_key: async (params) => {
      // Pre-import an array of variable keys, return { key → localId } map.
      const BATCH = 20;
      const keyToId = {};
      const keys = params.keys || [];
      for (let i = 0; i < keys.length; i += BATCH) {
        await Promise.all(keys.slice(i, i + BATCH).map(async (k) => {
          try {
            const v = await figma.variables.importVariableByKeyAsync(k);
            keyToId[k] = v.id;
          } catch (e) { keyToId[k] = null; }
        }));
      }
      return keyToId;
    },
  bulk_set_property: (params) => bulkSetProperty(params.items),
  set_style_property: (params) => setStyleProperty(params.styleId, params.field, params.value),
  bulk_set_style_property: (params) => bulkSetStyleProperty(params.items),
  set_style_variable_binding: (params) => setStyleVariableBinding(params.styleId, params.field, params.variableId),
  bulk_set_style_variable_binding: (params) => bulkSetStyleVariableBinding(params.items),
  delete_style: (params) => deleteStyle(params.styleId),
  bulk_delete_style: (params) => bulkDeleteStyle(params.styleIds),
  duplicate_text_style: (params) => duplicateTextStyle(params.styleId, params.newName, params.overrides || {}),
  bulk_duplicate_text_style: (params) => bulkDuplicateTextStyle(params.items),
  clone_component_set: (params) => cloneComponentSet(params.nodeId, params.newName, params.optionsToKeep, params.height, params.parentFrameId),
  swap_instances: (params) => swapInstances(params.containerId, params.newComponentSetId, params.searchPattern),
  create_node: (params) => createNode(params),
  create_node_tree: (params) => createNodeTree(params),
  set_node_raw: (params) => setNodeRaw(params),
  delete_node: (params) => deleteNode(params.nodeId),
  group_as_component_set: (params) => groupAsComponentSet(params.nodeIds, params.name, params.parentId),
  flatten_node: (params) => flattenNode(params.nodeId),
  reset_instance_spacing: (params) => resetInstanceSpacing(params.nodeId),
  reset_instance_text_styles: (params) => resetInstanceTextStyles(params.nodeId),
  unclip_text_parent_frames: (params) => unclipTextParentFrames(params.nodeId),
  find_image_nodes: (params) => findImageNodes(params.nodeId),
  export_node: (params) => exportNode(params.nodeId, params.format || 'PNG', params.scale || 2),
  screenshot_selection: (params) => handleScreenshotSelection(params),
  screenshot_node: (params) => handleScreenshotNode(params),
  screenshot_page_overview: (params) => handleScreenshotPageOverview(params),
  find_and_screenshot: (params) => handleFindAndScreenshot(params),
  screenshot_frame_thumbnails: (params) => handleScreenshotFrameThumbnails(params),
  screenshot_node_with_context: (params) => handleScreenshotNodeWithContext(params),
  get_viewport_info: (params) => handleGetViewportInfo(),
  find_visible_nodes: (params) => handleFindVisibleNodes(),
  screenshot_viewport_region: (params) => handleScreenshotViewportRegion(params),
  scroll_to_node: (params) => handleScrollToNode(params),
  figma_execute: async (params) => {
      // Execute arbitrary JS in the plugin context. params.code is a full JS expression or IIFE.
      // eslint-disable-next-line no-eval
      const result = eval(params.code);
      return (result && typeof result.then === 'function') ? await result : result;
    },
  clone_node: (params) => cloneNode(params.nodeId, params.parentId, params.offsetX, params.offsetY),
  move_node: (params) => moveNode(params.nodeId, params.x, params.y),
  resize_node: (params) => resizeNode(params.nodeId, params.width, params.height),
  search_components: (params) => searchComponents(params.query, params.includeLibrary, params.limit),
  get_component_details: (params) => getComponentDetails(params.nodeId),
  get_library_components: (params) => getLibraryComponents(params.query),
  instantiate_component: (params) => instantiateComponent(params.componentId, params.parentId, params.x, params.y),
  add_component_property: (params) => addComponentProperty(params.nodeId, params.property),
  edit_component_property: (params) => editComponentProperty(params.nodeId, params.propertyName, params.updates),
  delete_component_property: (params) => deleteComponentProperty(params.nodeId, params.propertyName),
  set_description: (params) => setDescription(params.nodeId, params.description),
  analyze_component_set: (params) => analyzeComponentSet(params.nodeId),
  create_variable_collection: (params) => createVariableCollection(params.name, params.modes),
  create_variable: (params) => createVariable(params),
  update_variable: (params) => updateVariable(params.variableId, params.valuesByMode, params.name),
  rename_variable: (params) => renameVariable(params.variableId, params.name),
  delete_variable: (params) => deleteVariable(params.variableId),
  delete_variable_collection: (params) => deleteVariableCollection(params.collectionId),
  add_mode: (params) => addMode(params.collectionId, params.modeName),
  rename_mode: (params) => renameMode(params.collectionId, params.oldName, params.newName),
  get_annotations: (params) => getAnnotations(params.nodeId, params.traverse),
  set_annotations: (params) => setAnnotations(params.nodeId, params.annotations),
  set_image_fill: (params) => setImageFill(params.nodeId, params.imageData, params.format, params.fillIndex),
  // ─── Newer Plugin API coverage ──────────────────────────────────────
  find_nodes: (params) => findNodes(params),
  get_css: (params) => getCss(params.nodeId),
  select_nodes: (params) => selectNodes(params.nodeIds, params.scroll),
  set_viewport: (params) => setViewport(params),
  create_page: (params) => createPage(params.name),
  delete_page: (params) => deletePage(params.pageId),
  group_nodes: (params) => groupNodes(params.nodeIds, params.parentId, params.name),
  ungroup_node: (params) => ungroupNode(params.nodeId),
  boolean_operation: (params) => booleanOperation(params.nodeIds, params.operation, params.name, params.parentId),
  flatten_to_vector: (params) => flattenToVector(params.nodeIds, params.name),
  outline_stroke: (params) => outlineStroke(params.nodeId),
  create_component_from_node: (params) => createComponentFromNode(params.nodeId),
  detach_instance: (params) => detachInstance(params.nodeId),
  reset_instance_overrides: (params) => resetInstanceOverrides(params.nodeId),
  set_instance_properties: (params) => setInstanceProperties(params.nodeId, params.properties),
  list_fonts: (params) => listFonts(params),
  create_style: (params) => createStyle(params),
  apply_style: (params) => applyStyle(params.nodeId, params.kind, params.styleId),
  set_variable_meta: (params) => setVariableMeta(params),
  get_annotation_categories: (params) => getAnnotationCategories(),
  add_annotation_category: (params) => addAnnotationCategory(params.label, params.color),
  get_plugin_data: (params) => getPluginData(params),
  set_plugin_data: (params) => setPluginData(params),
  save_version: (params) => saveVersion(params.title, params.description),
};

async function handleCommand(command, params) {
  const fn = Object.prototype.hasOwnProperty.call(COMMAND_TABLE, command) ? COMMAND_TABLE[command] : null;
  if (!fn) throw new Error(`Unknown command: ${command}`);
  return await fn(params);
}

// ─── Flatten Node ────────────────────────────────────────────────────────────

function flattenNode(nodeId) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (!node.parent) throw new Error(`Node ${nodeId} has no parent`);
  if (!('children' in node) || node.children.length === 0) {
    throw new Error(`Node ${nodeId} has no children and cannot be flattened`);
  }

  const parent = node.parent;
  const index = parent.children.indexOf(node);
  const children = [...node.children]; // clone array before moving
  // Only free-position parents need coordinates translated into the parent's space.
  // Auto-layout parents place children themselves.
  const parentIsAutoLayout = 'layoutMode' in parent && parent.layoutMode !== 'NONE';

  // Insert in order, each one after the previous, so the original z-order is preserved.
  children.forEach((child, i) => {
    const cx = child.x;
    const cy = child.y;
    parent.insertChild(index + i, child);
    if (!parentIsAutoLayout) {
      child.x = cx + node.x;
      child.y = cy + node.y;
    }
  });

  node.remove();

  return { ok: true, flattenedNodeId: nodeId, newChildrenIds: children.map(c => c.id) };
}

// ─── Reset Instance Spacing ──────────────────────────────────────────────────

function resetInstanceSpacing(nodeId) {
  const root = nodeId ? figma.getNodeById(nodeId) : figma.currentPage;
  if (!root) throw new Error(`Node ${nodeId} not found`);

  const SPACING_FIELDS = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'itemSpacing', 'counterAxisSpacing'];
  const instances = root.findAll(n => n.type === 'INSTANCE' && n.layoutMode && n.layoutMode !== 'NONE');

  let instancesModified = 0;
  let fieldsReset = 0;

  for (const inst of instances) {
    const master = inst.mainComponent;
    if (!master) continue;

    let changed = false;
    for (const field of SPACING_FIELDS) {
      if (field in inst && field in master && inst[field] !== master[field]) {
        inst[field] = master[field];
        changed = true;
        fieldsReset++;
      }
    }
    if (changed) instancesModified++;
  }

  return { ok: true, instancesModified, fieldsReset, rootId: root.id, rootName: root.name };
}

// ─── Reset Instance Text Styles ──────────────────────────────────────────────

// Walk from a node up to a root, recording the child index at each level.
// Then replay that path in the master to find the corresponding node.
function findCorrespondingMasterNode(node, instanceRoot, masterRoot) {
  const path = [];
  let cur = node;
  while (cur && cur.id !== instanceRoot.id) {
    const parent = cur.parent;
    if (!parent) return null;
    const idx = parent.children ? parent.children.indexOf(cur) : -1;
    if (idx === -1) return null;
    path.unshift(idx);
    cur = parent;
  }
  let masterNode = masterRoot;
  for (const idx of path) {
    if (!masterNode.children || idx >= masterNode.children.length) return null;
    masterNode = masterNode.children[idx];
  }
  return masterNode;
}

function resetInstanceTextStyles(nodeId) {
  const root = nodeId ? figma.getNodeById(nodeId) : figma.currentPage;
  if (!root) throw new Error(`Node ${nodeId} not found`);

  const instances = root.findAll(n => n.type === 'INSTANCE');

  let textsModified = 0;

  for (const inst of instances) {
    const master = inst.mainComponent;
    if (!master) continue;

    const textNodes = inst.findAll(n => n.type === 'TEXT');
    for (const textNode of textNodes) {
      const masterText = findCorrespondingMasterNode(textNode, inst, master);
      if (!masterText || masterText.type !== 'TEXT') continue;

      const masterStyleId = masterText.textStyleId;
      // Only sync when master has a definite style (non-empty, non-mixed)
      if (!masterStyleId || masterStyleId === figma.mixed) continue;
      if (textNode.textStyleId !== masterStyleId) {
        textNode.textStyleId = masterStyleId;
        textsModified++;
      }
    }
  }

  return { ok: true, textsModified, rootId: root.id, rootName: root.name };
}

// ─── Unclip Frames with Direct Text Children ─────────────────────────────────

function unclipTextParentFrames(nodeId) {
  const root = nodeId ? figma.getNodeById(nodeId) : figma.currentPage;
  if (!root) throw new Error(`Node ${nodeId} not found`);

  const CONTAINER_TYPES = new Set(['FRAME', 'COMPONENT', 'INSTANCE', 'COMPONENT_SET']);
  let framesModified = 0;

  const containers = root.findAll(n => CONTAINER_TYPES.has(n.type) && n.clipsContent === true);
  for (const frame of containers) {
    if (!frame.children) continue;
    const hasDirectText = frame.children.some(c => c.type === 'TEXT');
    if (hasDirectText) {
      frame.clipsContent = false;
      framesModified++;
    }
  }

  return { ok: true, framesModified, rootId: root.id, rootName: root.name };
}

// ─── Find Image Nodes ─────────────────────────────────────────────────────────

function findImageNodes(nodeId) {
  const root = nodeId ? figma.getNodeById(nodeId) : figma.currentPage;
  if (!root) throw new Error(`Node ${nodeId} not found`);

  const results = [];
  const seenHashes = new Set();

  function walk(node) {
    const fills = node.fills;
    if (fills && fills !== figma.mixed) {
      for (const fill of fills) {
        if (fill.type === 'IMAGE' && fill.imageHash) {
          if (!seenHashes.has(fill.imageHash)) {
            seenHashes.add(fill.imageHash);
            results.push({ id: node.id, name: node.name, type: node.type, imageHash: fill.imageHash });
          }
          break; // only first image fill per node
        }
      }
    }
    if ('children' in node) {
      for (const child of node.children) walk(child);
    }
  }

  walk(root);
  return results;
}

// ─── Base64 Utility ──────────────────────────────────────────────────────────

function uint8ToBase64(bytes) {
  const CHUNK = 0x8000;
  let result = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    result += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(result);
}

function deduplicateNodes(nodes) {
  const nodeIdSet = new Set(nodes.map(n => n.id));
  return nodes.filter(node => {
    let current = node.parent;
    while (current) {
      if (nodeIdSet.has(current.id)) return false;
      current = current.parent;
    }
    return true;
  });
}

// ─── Export Node ──────────────────────────────────────────────────────────────

const MAX_EXPORT_PIXELS = 4000; // Figma rejects raster exports above 4096px on a side

const EXPORT_MIME = { PNG: 'image/png', JPG: 'image/jpeg', SVG: 'image/svg+xml', PDF: 'application/pdf' };

// Largest scale <= requested that keeps the longest side within the export limit.
function clampScale(scale, width, height) {
  const maxDim = Math.max(width || 0, height || 0);
  if (maxDim > 0 && maxDim * scale > MAX_EXPORT_PIXELS) {
    return Math.max(0.01, MAX_EXPORT_PIXELS / maxDim);
  }
  return scale;
}

async function exportNodeAsImage(node, options) {
  const format = (options && options.format) || 'PNG';
  let scale = (options && options.scale) || 2;

  if ('width' in node && 'height' in node) scale = clampScale(scale, node.width, node.height);

  const settings = { format };
  if (format === 'PNG' || format === 'JPG') {
    settings.constraint = { type: 'SCALE', value: scale };
  }
  const bytes = await node.exportAsync(settings);
  const base64 = uint8ToBase64(bytes);
  return {
    __figlink_result_type: 'image',
    data: base64,
    mimeType: EXPORT_MIME[format] || 'image/png',
    metadata: {
      nodeId: node.id,
      name: node.name,
      type: node.type,
      format,
      scale,
      width: Math.round(node.width * scale),
      height: Math.round(node.height * scale),
    },
    export_result: { nodeId: node.id, name: node.name, format, base64 },
  };
}

async function exportNode(nodeId, format, scale) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  const fmt = String(format || 'PNG').toUpperCase();
  // Text/JSON formats come back as data, not bytes
  if (fmt === 'SVG_STRING') {
    const svg = await node.exportAsync({ format: 'SVG_STRING' });
    return { nodeId: node.id, name: node.name, format: 'SVG_STRING', svg };
  }
  if (fmt === 'JSON_REST_V1') {
    const json = await node.exportAsync({ format: 'JSON_REST_V1' });
    return { nodeId: node.id, name: node.name, format: 'JSON_REST_V1', json };
  }
  const imageResult = await exportNodeAsImage(node, { format: fmt, scale });
  return imageResult.export_result;
}

// ─── Screenshot Commands ─────────────────────────────────────────────────────

async function handleScreenshotSelection(params) {
  const selection = figma.currentPage.selection;
  if (!selection || selection.length === 0) {
    throw new Error('Nothing selected. Select one or more nodes in Figma first.');
  }

  const format = params.format || 'PNG';
  const scale = params.scale || 2;
  const page = params.page || 1;
  const pageSize = params.pageSize || 15;

  if (selection.length === 1) {
    return await exportNodeAsImage(selection[0], { format, scale });
  }

  const nodes = Array.from(selection);
  const deduped = deduplicateNodes(nodes);
  const totalCount = deduped.length;
  const startIndex = (page - 1) * pageSize;
  const pageItems = deduped.slice(startIndex, startIndex + pageSize);
  const hasMore = startIndex + pageSize < totalCount;

  const summaryLines = [`Showing page ${page} (items ${startIndex + 1}-${Math.min(startIndex + pageSize, totalCount)} of ${totalCount} total after dedup).`];
  if (hasMore) {
    summaryLines.push(`Call again with page=${page + 1} for more.`);
  }
  const spatials = pageItems.map(n => `${n.name} (${Math.round(n.x)},${Math.round(n.y)})`);
  summaryLines.push(`Nodes: ${spatials.join(' | ')}`);

  const items = [{ type: 'text', content: summaryLines.join(' ') }];

  const CONCURRENCY = 5;
  for (let i = 0; i < pageItems.length; i += CONCURRENCY) {
    const batch = pageItems.slice(i, i + CONCURRENCY);
    const results = await Promise.all(batch.map(async (node) => {
      try {
        const result = await exportNodeAsImage(node, { format, scale });
        return { type: 'image', data: result.data, mimeType: result.mimeType };
      } catch (e) {
        return { type: 'text', content: `Failed to export ${node.name} (${node.id}): ${e.message}` };
      }
    }));
    items.push(...results);
  }

  return {
    __figlink_result_type: 'mixed',
    items,
    pagination: { page, pageSize, totalCount, hasMore },
  };
}

async function handleScreenshotNode(params) {
  const node = figma.getNodeById(params.nodeId);
  if (!node) throw new Error(`Node ${params.nodeId} not found`);
  const format = params.format || 'PNG';
  const scale = params.scale || 2;
  return await exportNodeAsImage(node, { format, scale });
}

async function handleScreenshotPageOverview(params) {
  const format = params.format || 'JPG';
  let scale = params.scale || 1;

  // A page has no width/height, so size the overview from its children
  const boxes = figma.currentPage.children.map(c => c.absoluteBoundingBox).filter(Boolean);
  if (boxes.length) {
    const minX = Math.min(...boxes.map(b => b.x)), minY = Math.min(...boxes.map(b => b.y));
    const maxX = Math.max(...boxes.map(b => b.x + b.width)), maxY = Math.max(...boxes.map(b => b.y + b.height));
    scale = clampScale(scale, maxX - minX, maxY - minY);
  }

  try {
    const settings = { format };
    if (format === 'PNG' || format === 'JPG') {
      settings.constraint = { type: 'SCALE', value: scale };
    }
    const bytes = await figma.currentPage.exportAsync(settings);
    const base64 = uint8ToBase64(bytes);
    return {
      __figlink_result_type: 'image',
      data: base64,
      mimeType: EXPORT_MIME[format] || 'image/png',
      metadata: {
        nodeId: figma.currentPage.id,
        name: 'Page Overview: ' + figma.currentPage.name,
        type: 'PAGE',
        format,
        scale,
      },
    };
  } catch (e) {
    const frames = figma.currentPage.children.filter(
      c => c.type === 'FRAME' || c.type === 'COMPONENT' || c.type === 'COMPONENT_SET'
    );
    if (frames.length === 0) {
      throw new Error('Page overview export failed and page has no exportable frames as fallback. Original error: ' + e.message);
    }

    const items = [{ type: 'text', content: `Page overview export failed (${e.message}). Showing ${frames.length} top-level frames as fallback.` }];

    const CONCURRENCY = 5;
    for (let i = 0; i < frames.length; i += CONCURRENCY) {
      const batch = frames.slice(i, i + CONCURRENCY);
      const results = await Promise.all(batch.map(async (node) => {
        try {
          const result = await exportNodeAsImage(node, { format, scale });
          return { type: 'image', data: result.data, mimeType: result.mimeType };
        } catch (e2) {
          return { type: 'text', content: `Failed to export ${node.name} (${node.id}): ${e2.message}` };
        }
      }));
      items.push(...results);
    }

    return {
      __figlink_result_type: 'mixed',
      items,
    };
  }
}

async function handleFindAndScreenshot(params) {
  const root = params.rootNodeId ? figma.getNodeById(params.rootNodeId) : figma.currentPage;
  if (!root) throw new Error(`Node ${params.rootNodeId} not found`);

  const query = (params.query || '').toLowerCase();
  const targetType = params.type ? params.type.toUpperCase() : null;
  const scale = params.scale || 1;
  const page = params.page || 1;
  const pageSize = params.pageSize || 10;

  const matches = [];
  const stack = [{ node: root, depth: 0 }];
  let count = 0;

  while (stack.length > 0) {
    const { node, depth } = stack.pop();
    if (!node || depth > 100) continue;

    count++;
    if (count % 1000 === 0) {
      await new Promise(r => setTimeout(r, 5));
    }

    const nameMatch = !query || node.name.toLowerCase().includes(query);
    let textMatch = false;
    if (!nameMatch && query && node.type === 'TEXT' && node.characters) {
      textMatch = node.characters.toLowerCase().includes(query);
    }
    const typeMatch = !targetType || node.type === targetType;

    // A PAGE root is a container, not a screenshot target (it has no size to export)
    if (node.type !== 'PAGE' && (nameMatch || textMatch) && typeMatch) {
      matches.push(node);
    }

    if ('children' in node) {
      for (let i = node.children.length - 1; i >= 0; i--) {
        stack.push({ node: node.children[i], depth: depth + 1 });
      }
    }
  }

  if (matches.length === 0) {
    const reason = `No nodes found matching query "${params.query}"${targetType ? ' with type ' + targetType : ''}.`;
    return { __figlink_result_type: 'mixed', items: [{ type: 'text', content: reason }] };
  }

  const deduped = deduplicateNodes(matches);
  const totalCount = deduped.length;
  const startIndex = (page - 1) * pageSize;
  const pageItems = deduped.slice(startIndex, startIndex + pageSize);
  const hasMore = startIndex + pageSize < totalCount;

  const summaryLines = [`Found ${matches.length} matches for "${params.query}" (${totalCount} after dedup). Showing page ${page} of ${Math.ceil(totalCount / pageSize)}.`];
  if (hasMore) summaryLines.push(`Call again with page=${page + 1} for more.`);

  const items = [{ type: 'text', content: summaryLines.join(' ') }];

  const CONCURRENCY = 5;
  for (let i = 0; i < pageItems.length; i += CONCURRENCY) {
    const batch = pageItems.slice(i, i + CONCURRENCY);
    const results = await Promise.all(batch.map(async (node) => {
      try {
        const result = await exportNodeAsImage(node, { format: 'PNG', scale });
        return { type: 'image', data: result.data, mimeType: result.mimeType };
      } catch (e) {
        return { type: 'text', content: `Failed to export ${node.name} (${node.id}): ${e.message}` };
      }
    }));
    items.push(...results);
  }

  return {
    __figlink_result_type: 'mixed',
    items,
    pagination: { page, pageSize, totalCount, hasMore },
  };
}

async function handleScreenshotFrameThumbnails(params) {
  const scale = params.scale || 0.5;
  const page = params.page || 1;
  const pageSize = params.pageSize || 20;

  const frames = figma.currentPage.children.filter(
    c => c.type === 'FRAME' || c.type === 'COMPONENT' || c.type === 'COMPONENT_SET'
  );

  if (frames.length === 0) {
    return { __figlink_result_type: 'mixed', items: [{ type: 'text', content: 'No frames found on the current page.' }] };
  }

  const totalCount = frames.length;
  const startIndex = (page - 1) * pageSize;
  const pageItems = frames.slice(startIndex, startIndex + pageSize);
  const hasMore = startIndex + pageSize < totalCount;

  const summaryLines = [`Page "${figma.currentPage.name}" has ${totalCount} top-level frames. Showing page ${page} (${startIndex + 1}-${Math.min(startIndex + pageSize, totalCount)}).`];
  if (hasMore) summaryLines.push(`Call again with page=${page + 1} for more.`);

  const items = [{ type: 'text', content: summaryLines.join(' ') }];

  const CONCURRENCY = 5;
  for (let i = 0; i < pageItems.length; i += CONCURRENCY) {
    const batch = pageItems.slice(i, i + CONCURRENCY);
    const results = await Promise.all(batch.map(async (node) => {
      try {
        const result = await exportNodeAsImage(node, { format: 'PNG', scale });
        return { type: 'image', data: result.data, mimeType: result.mimeType };
      } catch (e) {
        return { type: 'text', content: `Failed to export ${node.name} (${node.id}): ${e.message}` };
      }
    }));
    items.push(...results);
  }

  return {
    __figlink_result_type: 'mixed',
    items,
    pagination: { page, pageSize, totalCount, hasMore },
  };
}

async function handleScreenshotNodeWithContext(params) {
  const node = figma.getNodeById(params.nodeId);
  if (!node) throw new Error(`Node ${params.nodeId} not found`);

  const format = params.format || 'PNG';
  const scale = params.scale || 2;

  let contextNode = null;
  let current = node.parent;
  while (current && current.type !== 'PAGE') {
    if (current.type === 'FRAME' || current.type === 'COMPONENT' || current.type === 'COMPONENT_SET') {
      contextNode = current;
      break;
    }
    current = current.parent;
  }

  let needsContext = true;
  let needsDetail = true;

  if (node.type === 'FRAME' || node.type === 'COMPONENT' || node.type === 'COMPONENT_SET') {
    if (!contextNode) {
      needsContext = false;
    }
  }

  if (contextNode && contextNode.id === node.id) {
    needsContext = false;
  }

  const items = [];

  const contextLabel = contextNode ? contextNode.name : 'none (top-level)';

  if (needsDetail) {
    try {
      const detail = await exportNodeAsImage(node, { format, scale });
      items.push({ type: 'text', content: `Detail: ${node.name} (${node.type})` });
      items.push({ type: 'image', data: detail.data, mimeType: detail.mimeType });
    } catch (e) {
      items.push({ type: 'text', content: `Failed to export detail ${node.name}: ${e.message}` });
    }
  }

  if (needsContext && contextNode) {
    try {
      const ctxScale = Math.min(scale, 1);
      const ctx = await exportNodeAsImage(contextNode, { format, scale: ctxScale });
      items.push({ type: 'text', content: `Context: ${contextLabel} (${contextNode.type})` });
      items.push({ type: 'image', data: ctx.data, mimeType: ctx.mimeType });
    } catch (e) {
      items.push({ type: 'text', content: `Failed to export context ${contextLabel}: ${e.message}` });
    }
  } else if (!needsContext) {
    items.unshift({ type: 'text', content: `Detail: ${node.name} (${node.type}) — this node is top-level, no separate context frame needed.` });
  }

  return {
    __figlink_result_type: 'mixed',
    items,
  };
}

function handleGetViewportInfo() {
  return {
    center: figma.viewport.center,
    zoom: figma.viewport.zoom,
    bounds: figma.viewport.bounds,
  };
}

function handleFindVisibleNodes() {
  const vp = figma.viewport.bounds;
  const visible = [];
  for (const child of figma.currentPage.children) {
    if (!('x' in child && 'y' in child && 'width' in child && 'height' in child)) continue;
    const overlapX = child.x < vp.x + vp.width && child.x + child.width > vp.x;
    const overlapY = child.y < vp.y + vp.height && child.y + child.height > vp.y;
    if (overlapX && overlapY) {
      visible.push({
        id: child.id,
        name: child.name,
        type: child.type,
        x: child.x,
        y: child.y,
        width: child.width,
        height: child.height,
      });
    }
  }
  return visible;
}

async function handleScreenshotViewportRegion(params) {
  const vp = figma.viewport.bounds;
  const scale = params.scale || 1;

  const visibleFrames = [];
  for (const child of figma.currentPage.children) {
    if (!('x' in child && 'y' in child && 'width' in child && 'height' in child)) continue;
    if (child.type !== 'FRAME' && child.type !== 'COMPONENT' && child.type !== 'COMPONENT_SET') continue;
    const overlapX = child.x < vp.x + vp.width && child.x + child.width > vp.x;
    const overlapY = child.y < vp.y + vp.height && child.y + child.height > vp.y;
    if (overlapX && overlapY) {
      visibleFrames.push(child);
    }
  }

  if (visibleFrames.length === 0) {
    throw new Error('No frames visible in the current viewport.');
  }

  const deduped = deduplicateNodes(visibleFrames);

  if (deduped.length === 1) {
    const viewportCoverageX = Math.min(1, vp.width / deduped[0].width);
    const viewportCoverageY = Math.min(1, vp.height / deduped[0].height);
    const isDominant = viewportCoverageX > 0.8 || viewportCoverageY > 0.8;

    const result = await exportNodeAsImage(deduped[0], { format: 'PNG', scale });
    if (isDominant) return result;

    const items = [
      { type: 'text', content: `Viewport region (1 frame visible): ${deduped[0].name}` },
      { type: 'image', data: result.data, mimeType: result.mimeType },
    ];
    return { __figlink_result_type: 'mixed', items };
  }

  const items = [{ type: 'text', content: `${deduped.length} frames visible in viewport.` }];

  const CONCURRENCY = 5;
  for (let i = 0; i < deduped.length; i += CONCURRENCY) {
    const batch = deduped.slice(i, i + CONCURRENCY);
    const results = await Promise.all(batch.map(async (node) => {
      try {
        const result = await exportNodeAsImage(node, { format: 'PNG', scale });
        return { type: 'image', data: result.data, mimeType: result.mimeType };
      } catch (e) {
        return { type: 'text', content: `Failed to export ${node.name}: ${e.message}` };
      }
    }));
    items.push(...results);
  }

  return {
    __figlink_result_type: 'mixed',
    items,
  };
}

function handleScrollToNode(params) {
  const node = figma.getNodeById(params.nodeId);
  if (!node) throw new Error(`Node ${params.nodeId} not found`);
  figma.viewport.scrollAndZoomIntoView([node]);
  return { ok: true, nodeId: node.id, name: node.name };
}

// ─── Constants ───────────────────────────────────────────────────────────────

// Whitelist of node fields that setProperty / bulkSetProperty may write
const SETTABLE_PROPERTIES = new Set([
  'name', 'visible', 'opacity', 'blendMode',
  'clipsContent', 'layoutMode', 'primaryAxisSizingMode', 'counterAxisSizingMode',
  'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom',
  'itemSpacing', 'counterAxisSpacing',
  'cornerRadius', 'topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius',
  'constraints', 'layoutAlign', 'layoutGrow', 'primaryAxisAlignItems', 'counterAxisAlignItems',
  'textAlignHorizontal', 'textAlignVertical', 'textAutoResize',
  'rotation', 'layoutWrap', 'layoutPositioning', 'itemReverseZIndex', 'strokesIncludedInLayout',
  'cornerSmoothing', 'lineHeight', 'letterSpacing', 'paragraphSpacing', 'textCase', 'textDecoration',
  'reactions', 'scrollBehavior', 'overflowDirection', 'flowStartingPoints'
]);

// Default font used as a fallback when a text node has mixed or unloadable fonts.
// Change this to match the primary font family in your document if Inter is not available.
const DEFAULT_FONT = { family: 'Inter', style: 'Regular' };

// Font loading cache — avoids redundant figma.loadFontAsync calls within a session
const _loadedFonts = new Set();
async function ensureFontLoaded(fontName) {
  const key = `${fontName.family}:${fontName.style}`;
  if (!_loadedFonts.has(key)) {
    await figma.loadFontAsync(fontName);
    _loadedFonts.add(key);
  }
}

// Loads every font a text node uses (all ranges when the node has mixed fonts),
// which Figma requires before any text-affecting write.
async function loadNodeFonts(node) {
  if (isMixed(node.fontName)) {
    const len = node.characters.length;
    const fonts = len > 0 ? node.getRangeAllFontNames(0, len) : [DEFAULT_FONT];
    for (const f of fonts) await ensureFontLoaded(f);
  } else if (node.fontName) {
    await ensureFontLoaded(node.fontName);
  } else {
    await ensureFontLoaded(DEFAULT_FONT);
  }
}

// ─── Serialization ───────────────────────────────────────────────────────────

function isMixed(value) {
  return value === figma.mixed;
}

function serializeFills(fills) {
  if (!fills || isMixed(fills)) return [];
  return fills.map((fill) => {
    const f = { type: fill.type, visible: fill.visible !== undefined ? fill.visible : true, opacity: fill.opacity !== undefined ? fill.opacity : 1 };
    if (fill.type === 'SOLID') {
      f.color = {
        r: Math.round(fill.color.r * 255),
        g: Math.round(fill.color.g * 255),
        b: Math.round(fill.color.b * 255),
      };
      if (fill.boundVariables && fill.boundVariables.color) {
        f.colorVariableId = fill.boundVariables.color.id;
      }
    }
    return f;
  });
}

function serializeBoundVariables(node) {
  if (!node.boundVariables) return undefined;
  const result = {};
  for (const [key, binding] of Object.entries(node.boundVariables)) {
    if (!binding) continue;
    if (Array.isArray(binding)) {
      result[key] = binding.map((b) => b && b.id ? b.id : null);
    } else {
      result[key] = binding.id;
    }
  }
  return Object.keys(result).length ? result : undefined;
}

// Effects carry Symbols/variable aliases in places; keep to plain, postMessage-safe data.
function serializeEffect(e) {
  const out = { type: e.type, visible: e.visible !== false };
  for (const k of ['radius', 'startRadius', 'spread', 'blendMode', 'showShadowBehindNode', 'noiseType', 'noiseSize', 'density', 'opacity', 'secondaryColor']) {
    if (e[k] !== undefined && typeof e[k] !== 'symbol') out[k] = e[k];
  }
  if (e.offset) out.offset = { x: e.offset.x, y: e.offset.y };
  if (e.color) out.color = { r: e.color.r, g: e.color.g, b: e.color.b, a: e.color.a };
  return out;
}

function serializeNode(node, depth) {
  const base = {
    id: node.id,
    name: node.name,
    type: node.type,
  };

  if ('x' in node) base.x = node.x;
  if ('y' in node) base.y = node.y;
  if ('width' in node) base.width = node.width;
  if ('height' in node) base.height = node.height;
  if ('rotation' in node && node.rotation !== 0) base.rotation = node.rotation;
  if ('opacity' in node && node.opacity !== 1) base.opacity = node.opacity;
  if ('effects' in node && node.effects.length > 0) {
    base.effects = node.effects.map(serializeEffect);
  }
  if ('layoutPositioning' in node && node.layoutPositioning === 'ABSOLUTE') base.layoutPositioning = node.layoutPositioning;
  if ('layoutAlign' in node) base.layoutAlign = node.layoutAlign;
  if ('layoutGrow' in node) base.layoutGrow = node.layoutGrow;
  if ('visible' in node && node.visible === false) base.visible = false;
  if ('locked' in node && node.locked) base.locked = true;
  if ('blendMode' in node && node.blendMode !== 'PASS_THROUGH' && node.blendMode !== 'NORMAL') base.blendMode = node.blendMode;
  if ('constraints' in node && node.constraints) base.constraints = node.constraints;
  if ('clipsContent' in node) base.clipsContent = node.clipsContent;
  if ('layoutSizingHorizontal' in node) base.layoutSizingHorizontal = node.layoutSizingHorizontal;
  if ('layoutSizingVertical' in node) base.layoutSizingVertical = node.layoutSizingVertical;
  if ('layoutMode' in node) {
    base.layoutMode = node.layoutMode;
    if (node.layoutMode !== 'NONE') {
      base.primaryAxisSizingMode = node.primaryAxisSizingMode;
      base.counterAxisSizingMode = node.counterAxisSizingMode;
      base.primaryAxisAlignItems = node.primaryAxisAlignItems;
      base.counterAxisAlignItems = node.counterAxisAlignItems;
    }
  }
  if (node.type === 'INSTANCE') {
    try { base.mainComponentId = node.mainComponent ? node.mainComponent.id : null; } catch (e) { /* remote component */ }
  }
  if ((node.type === 'COMPONENT' || node.type === 'COMPONENT_SET') && node.description) base.description = node.description;
  
  if ('reactions' in node && node.reactions.length > 0) {
    base.reactions = node.reactions;
  }
  
  if ('scrollBehavior' in node) {
    base.scrollBehavior = node.scrollBehavior;
  }
  if ('overflowDirection' in node) {
    base.overflowDirection = node.overflowDirection;
  }
  if (node.type === 'PAGE' && 'flowStartingPoints' in node) {
    base.flowStartingPoints = node.flowStartingPoints;
  }

  // TEXT
  if (node.type === 'TEXT') {
    base.text = node.characters;
    base.fontSize = isMixed(node.fontSize) ? null : node.fontSize;
    base.textAlignHorizontal = node.textAlignHorizontal;
    base.textAlignVertical = node.textAlignVertical;
    base.textAutoResize = node.textAutoResize;
    if (!isMixed(node.lineHeight)) base.lineHeight = node.lineHeight;
    if (!isMixed(node.letterSpacing)) base.letterSpacing = node.letterSpacing;
    if (!isMixed(node.paragraphSpacing)) base.paragraphSpacing = node.paragraphSpacing;
    if (!isMixed(node.textCase)) base.textCase = node.textCase;
    if (!isMixed(node.textDecoration)) base.textDecoration = node.textDecoration;
    
    if (!isMixed(node.fontName) && node.fontName) {
      base.fontFamily = node.fontName.family;
      base.fontWeight = node.fontName.style;
    }
    const tsId = node.textStyleId;
    base.textStyleId = isMixed(tsId) ? null : (tsId || null);
    if (base.textStyleId) {
      try {
        const s = figma.getStyleById(base.textStyleId);
        base.textStyleName = s ? s.name : null;
        if (s) {
           base.styleFontSize = s.fontSize;
           base.styleFontFamily = s.fontName ? s.fontName.family : null;
           base.styleFontWeight = s.fontName ? s.fontName.style : null;
        }
      } catch (e) { console.warn(`[Figlink] Could not resolve text style ${base.textStyleId}: ${e.message}`); }
    }
    base.fills = serializeFills(node.fills);
    const bv = serializeBoundVariables(node);
    if (bv) base.boundVariables = bv;
  }

  // Geometry / fills
  if (node.type !== 'TEXT' && 'fills' in node) {
    if (!isMixed(node.fills)) base.fills = serializeFills(node.fills);
    // fillStyleId is figma.mixed (a Symbol) when ranges differ; symbols cannot cross postMessage
    if (node.fillStyleId && !isMixed(node.fillStyleId)) base.fillStyleId = node.fillStyleId;
    const bv = serializeBoundVariables(node);
    if (bv) base.boundVariables = bv;
  }

  // Corner radius
  if ('cornerRadius' in node) {
    base.cornerRadius = isMixed(node.cornerRadius) ? null : node.cornerRadius;
    if ('cornerSmoothing' in node) {
      base.cornerSmoothing = node.cornerSmoothing;
    }
    if ('topLeftRadius' in node) {
      base.topLeftRadius = node.topLeftRadius;
      base.topRightRadius = node.topRightRadius;
      base.bottomRightRadius = node.bottomRightRadius;
      base.bottomLeftRadius = node.bottomLeftRadius;
    }
  }

  // Strokes
  if ('strokes' in node) {
    if (!isMixed(node.strokes)) base.strokes = serializeFills(node.strokes); // Re-use serializeFills for strokes
    if ('strokeWeight' in node) {
      base.strokeWeight = isMixed(node.strokeWeight) ? null : node.strokeWeight;
    }
  }

  // Auto-layout / padding
  if ('paddingTop' in node) {
    base.paddingTop = node.paddingTop;
    base.paddingRight = node.paddingRight;
    base.paddingBottom = node.paddingBottom;
    base.paddingLeft = node.paddingLeft;
    
    if ('primaryAxisAlignItems' in node && node.primaryAxisAlignItems === 'SPACE_BETWEEN') {
      base.itemSpacing = 'auto';
    } else {
      base.itemSpacing = node.itemSpacing;
    }
    
    if ('counterAxisAlignContent' in node && node.counterAxisAlignContent === 'SPACE_BETWEEN') {
      base.counterAxisSpacing = 'auto';
    } else {
      base.counterAxisSpacing = node.counterAxisSpacing !== undefined ? node.counterAxisSpacing : null;
    }
    
    if ('layoutWrap' in node) base.layoutWrap = node.layoutWrap;
    if ('itemReverseZIndex' in node && node.itemReverseZIndex) base.itemReverseZIndex = node.itemReverseZIndex;
    if ('strokesIncludedInLayout' in node && node.strokesIncludedInLayout) base.strokesIncludedInLayout = node.strokesIncludedInLayout;
  }

  // Recurse
  if (depth > 0 && 'children' in node) {
    base.children = node.children.map((c) => serializeNode(c, depth - 1));
  } else if ('children' in node) {
    base.childCount = node.children.length;
  }

  return base;
}

// ─── Commands ────────────────────────────────────────────────────────────────

function getNodes({ nodeId, depth = 3 }) {
  const root = nodeId ? figma.getNodeById(nodeId) : figma.currentPage;
  if (!root) throw new Error(`Node ${nodeId} not found`);
  return serializeNode(root, Math.max(0, depth));
}

async function getNodesFlat({ nodeId, skipVectors = true, skipInstanceChildren = true, limit }) {
  const root = nodeId ? figma.getNodeById(nodeId) : figma.currentPage;
  if (!root) throw new Error(`Node ${nodeId} not found`);

  const VECTOR_TYPES = new Set(['VECTOR', 'IMAGE', 'BOOLEAN_OPERATION', 'STAR', 'POLYGON', 'ELLIPSE', 'LINE']);
  // No limit by default (callers like process.js expect the full array). With a limit,
  // the result becomes { nodes, truncated, limit } when it was cut short.
  const max = Number.isFinite(limit) && limit > 0 ? limit : Infinity;
  const results = [];
  const stack = [{ node: root, depth: 0 }];
  let count = 0;
  let truncated = false;

  while (stack.length > 0) {
    const { node, depth } = stack.pop();
    if (!node || depth > 100) continue;

    count++;
    if (count % 1000 === 0) {
      await new Promise(r => setTimeout(r, 5));
    }

    const isVectorLike = VECTOR_TYPES.has(node.type);
    const isInstanceChild = node.id.includes(';');

    if (!(skipVectors && isVectorLike) && !(skipInstanceChildren && isInstanceChild)) {
      if (results.length >= max) { truncated = true; break; }
      results.push(serializeNode(node, 0));
    }

    if ('children' in node) {
      for (let i = node.children.length - 1; i >= 0; i--) {
        stack.push({ node: node.children[i], depth: depth + 1 });
      }
    }
  }

  return truncated ? { nodes: results, truncated: true, limit: max } : results;
}

function renameNode(nodeId, name) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  const oldName = node.name;
  node.name = name;
  return { ok: true, id: nodeId, oldName, newName: name };
}

function bulkRename(renames) {
  const results = [];
  for (const { nodeId, name } of renames) {
    try {
      results.push(renameNode(nodeId, name));
    } catch (e) {
      results.push({ ok: false, id: nodeId, error: e.message });
    }
  }
  return results;
}

function getLocalStyles() {
  const textStyles = figma.getLocalTextStyles().map((s) => ({
    id: s.id,
    name: s.name,
    fontSize: s.fontSize,
    fontWeight: s.fontName ? s.fontName.style : null,
    fontFamily: s.fontName ? s.fontName.family : null,
    lineHeight: s.lineHeight,
    letterSpacing: s.letterSpacing,
    leadingTrim: s.leadingTrim,
  }));

  const colorStyles = figma.getLocalPaintStyles().map((s) => ({
    id: s.id,
    name: s.name,
    paints: s.paints.map((p) => ({
      type: p.type,
      color: p.type === 'SOLID' ? {
        r: Math.round(p.color.r * 255),
        g: Math.round(p.color.g * 255),
        b: Math.round(p.color.b * 255),
      } : null,
    })),
  }));

  return { textStyles, colorStyles };
}

function serializeTextStyle(s) {
  return {
    id: s.id,
    key: s.key,
    name: s.name,
    fontSize: s.fontSize,
    fontWeight: s.fontName ? s.fontName.style : null,
    fontFamily: s.fontName ? s.fontName.family : null,
  };
}

// Returns all text styles available in the document — local + any library styles
// found in use on the current page (library styles aren't exposed via getLocalTextStyles).
function getAllAvailableStyles() {
  const stylesById = new Map();

  for (const s of figma.getLocalTextStyles()) {
    stylesById.set(s.id, serializeTextStyle(s));
  }

  // Walk the current page to discover any library text styles in use
  function walk(node) {
    if (node.type === 'TEXT') {
      const tsId = node.textStyleId;
      if (tsId && tsId !== figma.mixed && !stylesById.has(tsId)) {
        try {
          const s = figma.getStyleById(tsId);
          if (s) stylesById.set(tsId, serializeTextStyle(s));
        } catch (e) { /* style not resolvable — skip */ }
      }
    }
    if ('children' in node) {
      for (const child of node.children) walk(child);
    }
  }
  walk(figma.currentPage);

  return { textStyles: [...stylesById.values()] };
}

function getLocalVariables() {
  const collections = figma.variables.getLocalVariableCollections().map((c) => ({
    id: c.id,
    name: c.name,
    modes: c.modes,
    variableIds: c.variableIds,
  }));

  const variables = figma.variables.getLocalVariables().map((v) => ({
    id: v.id,
    key: v.key,
    name: v.name,
    resolvedType: v.resolvedType,
    collectionId: v.variableCollectionId,
    valuesByMode: v.valuesByMode,
  }));

  return { collections, variables };
}

async function getAllAvailableVariables() {
  // 1. Local variables (includes any already-imported library vars)
  const local = figma.variables.getLocalVariables().map((v) => ({
    id: v.id,
    name: v.name,
    resolvedType: v.resolvedType,
    collectionId: v.variableCollectionId,
    valuesByMode: v.valuesByMode,
  }));

  // 2. Library variables from all connected team libraries (parallelized in batches)
  const IMPORT_BATCH = 20;
  const libraryVars = [];
  try {
    const collections = await figma.teamLibrary.getAvailableLibraryVariableCollectionsAsync();
    for (const collection of collections) {
      const vars = await figma.teamLibrary.getVariablesInLibraryCollectionAsync(collection.key);
      const targets = vars.filter(v => v.resolvedType === 'COLOR' || v.resolvedType === 'FLOAT');
      for (let i = 0; i < targets.length; i += IMPORT_BATCH) {
        const batch = targets.slice(i, i + IMPORT_BATCH);
        const results = await Promise.all(batch.map(async (libVar) => {
          try {
            const imported = await figma.variables.importVariableByKeyAsync(libVar.key);
            return {
              id: imported.id,
              name: libVar.name,
              resolvedType: libVar.resolvedType,
              collectionId: imported.variableCollectionId,
              valuesByMode: imported.valuesByMode,
            };
          } catch (e) {
            console.warn(`[Figlink] Could not import variable "${libVar.name}" (${libVar.key}): ${e.message}`);
            return null;
          }
        }));
        libraryVars.push(...results.filter(Boolean));
      }
    }
  } catch (e) { console.warn(`[Figlink] Could not fetch team library variable collections: ${e.message}`); }

  // Merge: local first, then library (deduplicate by id)
  const seen = new Set(local.map(v => v.id));
  const merged = [...local];
  for (const v of libraryVars) {
    if (!seen.has(v.id)) {
      seen.add(v.id);
      merged.push(v);
    }
  }
  return merged;
}

async function applyTextStyle(nodeId, styleId) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (node.type !== 'TEXT') throw new Error(`Node ${nodeId} is not a TEXT node (got ${node.type})`);

  const style = figma.getStyleById(styleId);
  if (!style) throw new Error(`Style ${styleId} not found`);

  // Ensure font is loaded before mutating
  const fontName = isMixed(node.fontName)
    ? DEFAULT_FONT
    : node.fontName;
  await ensureFontLoaded(fontName);

  node.textStyleId = styleId;
  return { ok: true, nodeId, styleId, styleName: style.name };
}

async function bulkApplyTextStyle(items) {
  const results = [];
  for (const { nodeId, styleId } of items) {
    try {
      results.push(await applyTextStyle(nodeId, styleId));
    } catch (e) {
      results.push({ ok: false, nodeId, error: e.message });
    }
  }
  return results;
}

// Import library text styles by key in batches, then apply to text nodes.
// items: [{ styleKey, nodeId }]
async function bulkApplyTextStyleByKey(items) {
  const BATCH = 15;
  const results = [];
  const keyToId = {};
  for (let i = 0; i < items.length; i += BATCH) {
    const batch = items.slice(i, i + BATCH);
    await Promise.all(batch.map(async (item) => {
      if (keyToId[item.styleKey] === undefined) {
        try {
          const s = await figma.importStyleByKeyAsync(item.styleKey);
          keyToId[item.styleKey] = s.id;
        } catch (e) {
          keyToId[item.styleKey] = null;
        }
      }
    }));
    for (const item of batch) {
      const styleId = keyToId[item.styleKey];
      if (!styleId) { results.push({ ok: false, nodeId: item.nodeId, error: 'style import failed' }); continue; }
      try { results.push(await applyTextStyle(item.nodeId, styleId)); }
      catch (e) { results.push({ ok: false, nodeId: item.nodeId, error: e.message }); }
    }
  }
  return results;
}

function applyFillStyle(nodeId, styleId) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  node.fillStyleId = styleId;
  return { ok: true, nodeId, styleId };
}

function applyFillVariable(nodeId, variableId, fillIndex) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (!('fills' in node)) throw new Error(`Node ${nodeId} does not support fills`);

  const variable = figma.variables.getVariableById(variableId);
  if (!variable) throw new Error(`Variable ${variableId} not found`);

  const fills = JSON.parse(JSON.stringify(node.fills));
  if (!fills.length) fills.push({ type: 'SOLID', color: { r: 0, g: 0, b: 0 } });

  if (fillIndex < 0 || fillIndex >= fills.length) {
    throw new Error(`fillIndex ${fillIndex} is out of bounds (node has ${fills.length} fill(s))`);
  }

  fills[fillIndex] = figma.variables.setBoundVariableForPaint(fills[fillIndex], 'color', variable);
  node.fills = fills;

  return { ok: true, nodeId, variableId, fillIndex };
}

function bulkApplyFillVariable(items) {
  const results = [];
  for (const { nodeId, variableId, fillIndex = 0 } of items) {
    try {
      results.push(applyFillVariable(nodeId, variableId, fillIndex));
    } catch (e) {
      results.push({ ok: false, nodeId, error: e.message });
    }
  }
  return results;
}

function setVariableBinding(nodeId, field, variableId) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);

  const variable = figma.variables.getVariableById(variableId);
  if (!variable) throw new Error(`Variable ${variableId} not found`);

  node.setBoundVariable(field, variable);
  return { ok: true, nodeId, field, variableId, variableName: variable.name };
}

function bulkSetVariableBinding(items) {
  const results = [];
  for (const { nodeId, field, variableId } of items) {
    try {
      results.push(setVariableBinding(nodeId, field, variableId));
    } catch (e) {
      results.push({ ok: false, nodeId, field, error: e.message });
    }
  }
  return results;
}

// Import library variables by key in parallel batches, then apply fills.
// items: [{ variableKey, nodeId, fillIndex }]
async function bulkApplyFillVariableByKey(items) {
  const BATCH = 15;
  const results = [];
  // Deduplicate imports — cache key → imported variable id
  const keyToId = {};
  for (let i = 0; i < items.length; i += BATCH) {
    const batch = items.slice(i, i + BATCH);
    await Promise.all(batch.map(async (item) => {
      if (!keyToId[item.variableKey]) {
        try {
          const v = await figma.variables.importVariableByKeyAsync(item.variableKey);
          keyToId[item.variableKey] = v.id;
        } catch (e) {
          keyToId[item.variableKey] = null;
        }
      }
    }));
    for (const item of batch) {
      const varId = keyToId[item.variableKey];
      if (!varId) { results.push({ ok: false, nodeId: item.nodeId, error: 'import failed' }); continue; }
      try { results.push(applyFillVariable(item.nodeId, varId, item.fillIndex || 0)); }
      catch (e) { results.push({ ok: false, nodeId: item.nodeId, error: e.message }); }
    }
  }
  return results;
}

// Import library variables by key in parallel batches, then apply layout/radius bindings.
// items: [{ variableKey, nodeId, field }]
async function bulkSetVariableBindingByKey(items) {
  const BATCH = 15;
  const results = [];
  const keyToId = {};
  for (let i = 0; i < items.length; i += BATCH) {
    const batch = items.slice(i, i + BATCH);
    await Promise.all(batch.map(async (item) => {
      if (!keyToId[item.variableKey]) {
        try {
          const v = await figma.variables.importVariableByKeyAsync(item.variableKey);
          keyToId[item.variableKey] = v.id;
        } catch (e) {
          keyToId[item.variableKey] = null;
        }
      }
    }));
    for (const item of batch) {
      const varId = keyToId[item.variableKey];
      if (!varId) { results.push({ ok: false, nodeId: item.nodeId, error: 'import failed' }); continue; }
      try { results.push(setVariableBinding(item.nodeId, item.field, varId)); }
      catch (e) { results.push({ ok: false, nodeId: item.nodeId, error: e.message }); }
    }
  }
  return results;
}

function removeVariableBinding(nodeId, field) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  node.setBoundVariable(field, null);
  return { ok: true, nodeId, field };
}

const TEXT_FONT_FIELDS = new Set(['lineHeight', 'letterSpacing', 'paragraphSpacing', 'textCase', 'textDecoration']);

async function setProperty(nodeId, field, value) {
  if (!SETTABLE_PROPERTIES.has(field))
    throw new Error(`Property "${field}" is not in the allowed list`);
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (node.type === 'TEXT' && TEXT_FONT_FIELDS.has(field)) await loadNodeFonts(node);
  node[field] = value;
  return { ok: true, nodeId, field, value };
}

async function bulkSetProperty(items) {
  const results = [];
  for (const { nodeId, field, value } of items) {
    try {
      results.push(await setProperty(nodeId, field, value));
    } catch (e) {
      results.push({ ok: false, nodeId, field, error: e.message });
    }
  }
  return results;
}

function resolveVariables(ids) {
  return ids.map(id => {
    try {
      const v = figma.variables.getVariableById(id);
      if (!v) return { id, error: 'not found' };
      return { id, name: v.name, resolvedType: v.resolvedType, collectionId: v.variableCollectionId, valuesByMode: v.valuesByMode };
    } catch (e) {
      return { id, error: e.message };
    }
  });
}

function getAllDocumentVariables(allPages) {
  // Collect every variable referenced by a node, including paints (fills/strokes),
  // effects and layout grids, which carry their own boundVariables.
  const varIds = new Set();
  const addAlias = (a) => {
    if (!a) return;
    if (Array.isArray(a)) a.forEach(addAlias);
    else if (a.id) varIds.add(a.id);
  };
  const addBoundMap = (bv) => {
    if (!bv) return;
    Object.values(bv).forEach(addAlias);
  };
  const addList = (list) => {
    if (!list || isMixed(list) || !Array.isArray(list)) return;
    list.forEach((item) => item && addBoundMap(item.boundVariables));
  };

  const stack = allPages ? [...figma.root.children] : [figma.currentPage];
  while (stack.length) {
    const node = stack.pop();
    addBoundMap(node.boundVariables);
    if ('fills' in node) addList(node.fills);
    if ('strokes' in node) addList(node.strokes);
    if ('effects' in node) addList(node.effects);
    if ('layoutGrids' in node) addList(node.layoutGrids);
    if ('children' in node) for (const c of node.children) stack.push(c);
  }

  const resolved = [];
  varIds.forEach(id => {
    try {
      const v = figma.variables.getVariableById(id);
      if (v) resolved.push({ id, name: v.name, resolvedType: v.resolvedType, collectionId: v.variableCollectionId, valuesByMode: v.valuesByMode });
    } catch (e) { console.warn(`[Figlink] Could not resolve variable ${id}: ${e.message}`); }
  });
  return resolved;
}

async function setCharacters(nodeId, text) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (node.type !== 'TEXT') throw new Error(`Node ${nodeId} is not a TEXT node`);
  await loadNodeFonts(node);
  const oldText = node.characters;
  node.characters = text;
  return { ok: true, nodeId, oldText, newText: text };
}

async function bulkSetCharacters(items) {
  const results = [];
  for (const { nodeId, text } of items) {
    try {
      results.push(await setCharacters(nodeId, text));
    } catch (e) {
      results.push({ ok: false, nodeId, error: e.message });
    }
  }
  return results;
}

async function duplicateTextStyle(styleId, newName, overrides) {
  const src = figma.getStyleById(styleId);
  if (!src) throw new Error(`Style ${styleId} not found`);
  if (src.type !== 'TEXT') throw new Error(`Style ${styleId} is not a text style`);

  await ensureFontLoaded(DEFAULT_FONT);
  await ensureFontLoaded(src.fontName);
  if (overrides && overrides.fontName) await ensureFontLoaded(overrides.fontName);

  const s = figma.createTextStyle();
  s.name = newName;
  s.fontSize = src.fontSize;
  s.fontName = src.fontName;
  s.lineHeight = src.lineHeight;
  s.letterSpacing = src.letterSpacing;
  s.paragraphSpacing = src.paragraphSpacing;
  s.paragraphIndent = src.paragraphIndent;
  s.textCase = src.textCase;
  s.textDecoration = src.textDecoration;
  s.leadingTrim = src.leadingTrim;

  for (const [field, value] of Object.entries(overrides)) {
    s[field] = value;
  }

  return { ok: true, newId: s.id, newName: s.name };
}

async function bulkDuplicateTextStyle(items) {
  const results = [];
  for (const { styleId, newName, overrides = {} } of items) {
    try {
      results.push(await duplicateTextStyle(styleId, newName, overrides));
    } catch (e) {
      results.push({ ok: false, styleId, error: e.message });
    }
  }
  return results;
}

async function setStyleProperty(styleId, field, value) {
  const style = figma.getStyleById(styleId);
  if (!style) throw new Error(`Style ${styleId} not found`);
  if (style.type === 'TEXT') {
    if (style.fontName) await ensureFontLoaded(style.fontName);
    if (field === 'fontName' && value) await ensureFontLoaded(value);
  }
  style[field] = value;
  return { ok: true, styleId, field, value };
}

async function bulkSetStyleProperty(items) {
  const results = [];
  for (const { styleId, field, value } of items) {
    try {
      results.push(await setStyleProperty(styleId, field, value));
    } catch (e) {
      results.push({ ok: false, styleId, field, error: e.message });
    }
  }
  return results;
}

function deleteStyle(styleId) {
  const style = figma.getStyleById(styleId);
  if (!style) throw new Error(`Style ${styleId} not found`);
  style.remove();
  return { ok: true, styleId };
}

function bulkDeleteStyle(styleIds) {
  const results = [];
  for (const styleId of styleIds) {
    try {
      results.push(deleteStyle(styleId));
    } catch (e) {
      results.push({ ok: false, styleId, error: e.message });
    }
  }
  return results;
}

async function setStyleVariableBinding(styleId, field, variableId) {
  const style = figma.getStyleById(styleId);
  if (!style) throw new Error(`Style ${styleId} not found`);
  if (style.type === 'TEXT' && style.fontName) {
    await figma.loadFontAsync(style.fontName);
  }
  const variable = figma.variables.getVariableById(variableId);
  if (!variable) throw new Error(`Variable ${variableId} not found`);
  style.setBoundVariable(field, variable);
  return { ok: true, styleId, field, variableId };
}

async function bulkSetStyleVariableBinding(items) {
  const results = [];
  for (const { styleId, field, variableId } of items) {
    try {
      results.push(await setStyleVariableBinding(styleId, field, variableId));
    } catch (e) {
      results.push({ ok: false, styleId, field, error: e.message });
    }
  }
  return results;
}

function cloneComponentSet(nodeId, newName, optionsToKeep, height, parentFrameId) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (node.type !== 'COMPONENT_SET') throw new Error(`Node ${nodeId} is not a COMPONENT_SET`);

  // Clone the component set
  const clone = node.clone();
  clone.name = newName;
  
  if (parentFrameId) {
    const parentNode = figma.getNodeById(parentFrameId);
    if (parentNode && ('appendChild' in parentNode)) {
       parentNode.appendChild(clone);
    }
  } else {
    clone.y = node.y + node.height + 100; // Position it below the original
  }

  const hiddenVariantIds = [];
  // Filter children (components)
  if (optionsToKeep) {
    const childrenToRemove = [];
    for (const child of clone.children) {
      if (child.type === 'COMPONENT') {
        // Parse variant properties from the name (e.g. "Property 1=Default, Size=Large")
        let keep = true;
        // Split by comma but be careful about spaces around the equals sign
        const props = child.name.split(',').map(s => s.trim());
        
        for (const [key, val] of Object.entries(optionsToKeep)) {
          // Check if the property array has an entry starting with "Key=" or "Key =" and ending with val (case insensitive to be safe)
          const hasProp = props.some(p => {
             const parts = p.split('=');
             if (parts.length !== 2) return false;
             return parts[0].trim().toLowerCase() === key.toLowerCase() && parts[1].trim().toLowerCase() === val.toLowerCase();
          });
          
          if (!hasProp) {
            keep = false;
            break;
          }
        }
        
        if (!keep) {
          childrenToRemove.push(child);
        } else {
          // Rename the component to remove the filtered property since it's now constant
          const newProps = props.filter(p => {
             const parts = p.split('=');
             if (parts.length !== 2) return true;
             return !Object.keys(optionsToKeep).some(k => k.toLowerCase() === parts[0].trim().toLowerCase());
          });
          
          // Resize the component
          if (height) {
            try {
              child.resize(child.width, height);
              // if it's an auto-layout frame, we might need to set its height to FIXED to override hug contents
              if (child.layoutMode !== 'NONE') {
                child.primaryAxisSizingMode = 'FIXED';
                child.counterAxisSizingMode = 'FIXED';
                child.resize(child.width, height);
              }
            } catch(e) {
               // ignore resize errors on complex components
            }
          }
          
          try {
             child.name = newProps.join(', ') || 'Default';
          } catch(e) {}
        }
      }
    }
    
    // To avoid Figma destroying the set due to variant conflict or sudden deletions:
    // Let's NOT delete the nodes immediately. Let's just group them and hide them,
    // or rename them to "DELETE_ME" so you can manually delete them, ensuring the engine doesn't crash.
    childrenToRemove.forEach(c => {
       try { 
          c.name = "DELETE_ME";
          c.visible = false;
          hiddenVariantIds.push(c.id);
       } catch(e) {}
    });
  }

  return { ok: true, oldId: nodeId, newId: clone.id, newName: clone.name, hiddenVariantIds };
}

async function swapInstances(containerId, newComponentSetId, searchPattern) {
  const container = figma.getNodeById(containerId);
  if (!container) throw new Error(`Container ${containerId} not found`);

  // Try importing the component set
  let newSet;
  try {
    newSet = await figma.importComponentSetByKeyAsync(newComponentSetId);
  } catch (e) {
    // Fallback: assume it's in the same file and the ID was passed
    newSet = figma.getNodeById(newComponentSetId);
  }

  if (!newSet || newSet.type !== 'COMPONENT_SET') {
    throw new Error(`New component set ${newComponentSetId} not found or not a COMPONENT_SET`);
  }

  const results = [];
  
  // An empty or missing pattern matches every instance in the container
  const pattern = (searchPattern || '').toLowerCase();
  const instances = container.findAll(n => n.type === 'INSTANCE' && n.name.toLowerCase().includes(pattern));
  
  for (const instance of instances) {
    try {
      // Find the text content of the old button
      const oldTextNode = instance.findOne(n => n.type === 'TEXT');
      const oldText = oldTextNode ? oldTextNode.characters : null;
      
      // Determine variant properties to match
      const oldVariantProps = instance.componentProperties;
      let newVariantProps = {};
      
      if (oldVariantProps) {
         // Attempt to map variant properties. Adjust keys as needed based on the design system.
         // Default mappings, prioritizing Variant/State
         for (const [key, prop] of Object.entries(oldVariantProps)) {
             if (prop.type === 'VARIANT') {
                 // Convert key to new naming convention if necessary or keep as is
                 // Example: mapping 'State' to 'State', 'Variant' to 'Variant'
                 newVariantProps[key] = prop.value;
             }
         }
      }
      
      // Find the matching component in the new set
      let targetComponent = newSet.defaultVariant;
      
      if (Object.keys(newVariantProps).length > 0) {
         // Try to find an exact match
         const match = newSet.children.find(c => {
             if (c.type !== 'COMPONENT' || c.name === 'DELETE_ME') return false;
             
             const cProps = {};
             c.name.split(',').forEach(p => {
                 const [k, v] = p.split('=').map(s => s.trim());
                 if (k && v) cProps[k] = v;
             });
             
             // Check if all requested props match
             for (const [k, v] of Object.entries(newVariantProps)) {
                 if (cProps[k] && cProps[k] !== v) return false;
             }
             return true;
         });
         
         if (match) targetComponent = match;
      }
      
      if (!targetComponent) {
          results.push({ ok: false, id: instance.id, error: 'Target component variant not found' });
          continue;
      }
      
      // Swap the instance
      instance.swapComponent(targetComponent);
      
      // Restore the text
      if (oldText) {
          const newTextNode = instance.findOne(n => n.type === 'TEXT');
          if (newTextNode) {
              await loadNodeFonts(newTextNode);
              newTextNode.characters = oldText;
          }
      }
      
      results.push({ ok: true, id: instance.id, name: instance.name });
    } catch (e) {
      results.push({ ok: false, id: instance.id, error: e.message });
    }
  }

  return results;
}

// ─── Node Creation ────────────────────────────────────────────────────────────

function makeFill(f) {
  // Native Figma paints ({color:{r,g,b} in 0..1}) pass through untouched
  if (f.type === 'SOLID' && f.r !== undefined) {
    const fill = { type: 'SOLID', color: { r: f.r / 255, g: f.g / 255, b: f.b / 255 } };
    if (f.opacity !== undefined) fill.opacity = f.opacity;
    return fill;
  }
  return f;
}

function makeStroke(s) {
  if (s.type === 'SOLID' && s.r !== undefined) {
    const stroke = { type: 'SOLID', color: { r: s.r / 255, g: s.g / 255, b: s.b / 255 } };
    if (s.opacity !== undefined) stroke.opacity = s.opacity;
    return stroke;
  }
  return s;
}

async function applyNodeProps(node, props) {
  const warnings = [];
  // Load font before any text operations
  if (node.type === 'TEXT') {
    const fn = props.fontName || DEFAULT_FONT;
    await ensureFontLoaded(fn);
    node.fontName = fn;
  }

  const SKIP = new Set(['type', 'children', 'fontName']);

  for (const [key, value] of Object.entries(props)) {
    if (SKIP.has(key)) continue;
    try {
      if (key === 'itemSpacing' && value === 'auto') {
        node.primaryAxisAlignItems = 'SPACE_BETWEEN';
      } else if (key === 'itemSpacing' && typeof value === 'number') {
        // A numeric spacing only needs to undo "auto" (SPACE_BETWEEN); keep any other alignment
        if (node.primaryAxisAlignItems === 'SPACE_BETWEEN') node.primaryAxisAlignItems = 'MIN';
        node.itemSpacing = value;
      } else if (key === 'fills') {
        if (!Array.isArray(value)) throw new Error('fills must be an array');
        node.fills = value.map(makeFill);
      } else if (key === 'strokes') {
        if (!Array.isArray(value)) throw new Error('strokes must be an array');
        node.strokes = value.map(makeStroke);
      } else if (key === 'characters') {
        const fn = isMixed(node.fontName) ? DEFAULT_FONT : node.fontName;
        await ensureFontLoaded(fn);
        node.characters = value;
      } else if (key === 'effects') {
        node.effects = value;
      } else if (key === 'reactions') {
        await node.setReactionsAsync(value);
      } else if (key === 'strokeWeight') {
        node.strokeWeight = value;
      } else if (key === 'strokeAlign') {
        node.strokeAlign = value;
      } else if (key === 'x' || key === 'y') {
        node[key] = value;
      } else if (key === 'width' || key === 'height') {
        if ('resize' in node) {
          const w = key === 'width' ? value : node.width;
          const h = key === 'height' ? value : node.height;
          node.resize(w, h);
        }
      } else if (key in node) {
        node[key] = value;
      } else {
        warnings.push(`${key}: not a property of ${node.type}`);
      }
    } catch (e) {
      console.warn(`[Figlink] applyNodeProps: could not set "${key}": ${e.message}`);
      warnings.push(`${key}: ${e.message}`);
    }
  }

  // Apply width/height together to lock in final size
  if ('width' in props && 'height' in props && 'resize' in node) {
    try { node.resize(props.width, props.height); } catch (e) { warnings.push(`size: ${e.message}`); }
  }
  return warnings;
}

function instantiateNode(type) {
  switch (type) {
    case 'FRAME':     return figma.createFrame();
    case 'COMPONENT': return figma.createComponent();
    case 'RECTANGLE': return figma.createRectangle();
    case 'ELLIPSE':   return figma.createEllipse();
    case 'LINE':      return figma.createLine();
    case 'TEXT':      return figma.createText();
    case 'VECTOR':    return figma.createVector();
    case 'SECTION':   return figma.createSection();
    case 'STAR':      return figma.createStar();
    case 'POLYGON':   return figma.createPolygon();
    default: throw new Error(`Unsupported node type: ${type}`);
  }
}

async function createNode({ type, parentId, props = {} }) {
  const parent = parentId ? figma.getNodeById(parentId) : figma.currentPage;
  if (!parent) throw new Error(`Parent ${parentId} not found`);
  const node = instantiateNode(type);
  try {
    if ('appendChild' in parent) parent.appendChild(node);
    const warnings = await applyNodeProps(node, props);
    const result = { id: node.id, name: node.name, type: node.type };
    if (warnings.length) result.warnings = warnings;
    return result;
  } catch (e) {
    try { node.remove(); } catch (_) { /* already gone */ }
    throw e;
  }
}

async function setNodeRaw({ nodeId, props = {} }) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  const warnings = await applyNodeProps(node, props);
  const result = { ok: true, nodeId };
  if (warnings.length) result.warnings = warnings;
  return result;
}

async function createNodeTree({ tree, parentId }) {
  const parent = parentId ? figma.getNodeById(parentId) : figma.currentPage;
  if (!parent) throw new Error(`Parent ${parentId} not found`);

  const idMap = {}; // name → id
  const warnings = [];
  const createdRoots = [];

  async function build(def, parentNode) {
    const type = def.type;
    const children = def.children || [];
    const props = {};
    for (const k in def) {
      if (k !== 'type' && k !== 'children') props[k] = def[k];
    }
    const node = instantiateNode(type);
    if (parentNode === parent) createdRoots.push(node);
    if ('appendChild' in parentNode) parentNode.appendChild(node);
    const w = await applyNodeProps(node, props);
    for (const msg of w) warnings.push(`${props.name || type}: ${msg}`);
    if (props.name) idMap[props.name] = node.id;
    for (const child of children) {
      await build(child, node);
    }
    return node;
  }

  const defs = Array.isArray(tree) ? tree : [tree];
  try {
    for (const def of defs) {
      await build(def, parent);
    }
  } catch (e) {
    // All-or-nothing: do not leave half a tree on the canvas
    for (const n of createdRoots) { try { n.remove(); } catch (_) { /* already gone */ } }
    throw e;
  }

  if (warnings.length) idMap._warnings = warnings;
  return idMap;
}

function deleteNode(nodeId) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  node.remove();
  return { ok: true, nodeId };
}

function groupAsComponentSet(nodeIds, name, parentId) {
  const nodes = nodeIds.map(id => {
    const n = figma.getNodeById(id);
    if (!n) throw new Error(`Node ${id} not found`);
    if (n.type !== 'COMPONENT') throw new Error(`Node ${id} is not a COMPONENT (got ${n.type})`);
    return n;
  });
  const set = figma.combineAsVariants(nodes, parentId ? figma.getNodeById(parentId) : figma.currentPage);
  set.name = name;
  return { ok: true, id: set.id, name: set.name };
}

// ─── Node Manipulation (new) ─────────────────────────────────────────────────

function cloneNode(nodeId, parentId, offsetX, offsetY) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  const clone = node.clone();
  if (parentId) {
    const parent = figma.getNodeById(parentId);
    if (!parent || !('appendChild' in parent)) throw new Error(`Parent ${parentId} not found or cannot contain children`);
    parent.appendChild(clone);
  }
  if (offsetX !== undefined) clone.x += offsetX;
  if (offsetY !== undefined) clone.y += offsetY;
  return { ok: true, id: clone.id, name: clone.name, type: clone.type };
}

function moveNode(nodeId, x, y) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (x !== undefined) node.x = x;
  if (y !== undefined) node.y = y;
  return { ok: true, nodeId, x: node.x, y: node.y };
}

function resizeNode(nodeId, width, height) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (width !== undefined) node.resize(width, node.height);
  if (height !== undefined) node.resize(node.width, height);
  return { ok: true, nodeId, width: node.width, height: node.height };
}

// ─── Component Operations (new) ──────────────────────────────────────────────

function searchComponents(query, includeLibrary, limit) {
  const q = (query || '').toLowerCase();
  const max = Number.isFinite(limit) && limit > 0 ? limit : 500;
  const results = [];
  let truncated = false;

  // findAllWithCriteria is an indexed lookup; much cheaper than walking every node
  for (const page of figma.root.children) {
    const found = page.findAllWithCriteria({ types: ['COMPONENT', 'COMPONENT_SET'] });
    for (const node of found) {
      if (!node.name.toLowerCase().includes(q)) continue;
      if (results.length >= max) { truncated = true; break; }
      results.push({ id: node.id, name: node.name, type: node.type, pageName: page.name });
    }
    if (truncated) break;
  }

  const out = { results, count: results.length, query: q };
  if (truncated) out.truncated = true;
  if (includeLibrary) {
    out.libraryNote = 'Team library components cannot be enumerated from the plugin API; import one by key with get_library_components guidance or the *_by_key commands.';
  }
  return out;
}

function getComponentDetails(nodeId) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (node.type !== 'COMPONENT' && node.type !== 'COMPONENT_SET') {
    throw new Error(`Node ${nodeId} is not a COMPONENT or COMPONENT_SET (got ${node.type})`);
  }

  const details = { id: node.id, name: node.name, type: node.type, description: node.description || null };

  if (node.type === 'COMPONENT_SET') {
    details.variants = node.children.map(c => ({
      id: c.id, name: c.name, type: c.type,
    }));
    if (node.variantGroupProperties) {
      details.variantProperties = Object.entries(node.variantGroupProperties).map(([prop, def]) => ({
        property: prop, values: Array.from((def && def.values) || []),
      }));
    }
  }

  if ('componentPropertyDefinitions' in node && node.componentPropertyDefinitions) {
    details.componentProperties = Object.entries(node.componentPropertyDefinitions).map(([name, def]) => ({
      name, type: def.type, defaultValue: def.defaultValue, preferredValues: def.variantOptions || null,
    }));
  }

  return details;
}

function getLibraryComponents(query) {
  // Library component enumeration requires the REST API.
  // This returns an informative message directing users to use figma_execute for explicit-key imports.
  return {
    note: 'Library component enumeration requires the Figma REST API. Use figma_execute to import by key via figma.importComponentSetByKeyAsync(key) or figma.importComponentByKeyAsync(key).',
    hint: 'If you have a specific component key, use figma_import_variables_by_key pattern or figma_execute to import it.',
    query,
  };
}

function instantiateComponent(componentId, parentId, x, y) {
  const component = figma.getNodeById(componentId);
  if (!component) throw new Error(`Component ${componentId} not found`);
  if (component.type !== 'COMPONENT') {
    if (component.type === 'COMPONENT_SET') {
      // Instantiate the default variant
      const defaultVariant = component.defaultVariant || component.children[0];
      if (!defaultVariant) throw new Error(`Component set ${componentId} has no variants`);
      const instance = defaultVariant.createInstance();
      return placeInstance(instance, parentId, x, y);
    }
    throw new Error(`Node ${componentId} is not a COMPONENT (got ${component.type})`);
  }
  const instance = component.createInstance();
  return placeInstance(instance, parentId, x, y);
}

function placeInstance(instance, parentId, x, y) {
  if (parentId) {
    const parent = figma.getNodeById(parentId);
    if (!parent || !('appendChild' in parent)) throw new Error(`Parent ${parentId} not found or cannot contain children`);
    parent.appendChild(instance);
  }
  if (x !== undefined) instance.x = x;
  if (y !== undefined) instance.y = y;
  return { ok: true, id: instance.id, name: instance.name, type: instance.type, mainComponentId: instance.mainComponent ? instance.mainComponent.id : undefined };
}

function addComponentProperty(nodeId, property) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (node.type !== 'COMPONENT' && node.type !== 'COMPONENT_SET') {
    throw new Error(`Node ${nodeId} is not a COMPONENT or COMPONENT_SET`);
  }
  node.addComponentProperty(property.name, property.type, property.defaultValue, property.options);
  return { ok: true, nodeId, propertyName: property.name };
}

function editComponentProperty(nodeId, propertyName, updates) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (node.type !== 'COMPONENT' && node.type !== 'COMPONENT_SET') {
    throw new Error(`Node ${nodeId} is not a COMPONENT or COMPONENT_SET`);
  }
  node.editComponentProperty(propertyName, updates);
  return { ok: true, nodeId, propertyName };
}

function deleteComponentProperty(nodeId, propertyName) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (node.type !== 'COMPONENT' && node.type !== 'COMPONENT_SET') {
    throw new Error(`Node ${nodeId} is not a COMPONENT or COMPONENT_SET`);
  }
  node.deleteComponentProperty(propertyName);
  return { ok: true, nodeId, propertyName };
}

function setDescription(nodeId, description) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  node.description = description;
  return { ok: true, nodeId, description };
}

function analyzeComponentSet(nodeId) {
  const node = figma.getNodeById(nodeId);
  if (!node || node.type !== 'COMPONENT_SET') throw new Error(`Node ${nodeId} not found or not a COMPONENT_SET`);

  const variants = node.children.filter(c => c.type === 'COMPONENT');
  const analysis = {
    id: node.id, name: node.name, variantCount: variants.length,
    variantProperties: node.variantGroupProperties ? Object.entries(node.variantGroupProperties).map(([k, def]) => ({
      property: k, values: Array.from((def && def.values) || []),
    })) : [],
    variants: variants.map(v => {
      const overrides = [];
      if (v.componentPropertyDefinitions) {
        for (const [propName, def] of Object.entries(v.componentPropertyDefinitions)) {
          overrides.push({ name: propName, type: def.type, defaultValue: def.defaultValue });
        }
      }
      return { id: v.id, name: v.name, propertyOverrides: overrides };
    }),
  };

  // Find divergences between variants
  if (variants.length >= 2) {
    analysis.divergences = [];
    const first = variants[0];
    const firstProps = serializeNode(first, 99);
    for (let i = 1; i < variants.length; i++) {
      const curr = variants[i];
      const currProps = serializeNode(curr, 99);
      const diffs = deepDiff(firstProps, currProps, first.name, curr.name);
      if (diffs.length > 0) analysis.divergences.push(...diffs);
    }
  }

  return analysis;
}

// ─── Variable CRUD (new) ─────────────────────────────────────────────────────

function createVariableCollection(name, modes) {
  const collection = figma.variables.createVariableCollection(name);
  try {
    if (modes && Array.isArray(modes) && modes.length > 0) {
      // A new collection starts with one default mode; the first requested mode renames it
      collection.renameMode(collection.modes[0].modeId, modes[0]);
      for (const modeName of modes.slice(1)) collection.addMode(modeName);
    }
  } catch (e) {
    try { collection.remove(); } catch (_) { /* nothing left to undo */ }
    throw e;
  }
  return { ok: true, id: collection.id, name: collection.name, modes: collection.modes.map(m => ({ modeId: m.modeId, name: m.name })) };
}

function createVariable(params) {
  const { collectionId, name, resolvedType, valuesByMode } = params;
  const collection = figma.variables.getVariableCollectionById(collectionId);
  if (!collection) throw new Error(`Collection ${collectionId} not found`);
  const variable = figma.variables.createVariable(name, collection, resolvedType || 'COLOR');
  try {
    if (valuesByMode) {
      for (const [modeId, value] of Object.entries(valuesByMode)) {
        variable.setValueForMode(modeId, value);
      }
    }
  } catch (e) {
    // Do not leave a half-initialised variable behind
    try { variable.remove(); } catch (_) { /* already gone */ }
    throw e;
  }
  return { ok: true, id: variable.id, name: variable.name, resolvedType: variable.resolvedType };
}

function updateVariable(variableId, valuesByMode, name) {
  const variable = figma.variables.getVariableById(variableId);
  if (!variable) throw new Error(`Variable ${variableId} not found`);
  if (name) variable.name = name;
  if (valuesByMode) {
    for (const [modeId, value] of Object.entries(valuesByMode)) {
      variable.setValueForMode(modeId, value);
    }
  }
  return { ok: true, variableId, name: variable.name, valuesByMode: variable.valuesByMode };
}

function renameVariable(variableId, name) {
  const variable = figma.variables.getVariableById(variableId);
  if (!variable) throw new Error(`Variable ${variableId} not found`);
  variable.name = name;
  return { ok: true, variableId, newName: name };
}

function deleteVariable(variableId) {
  const variable = figma.variables.getVariableById(variableId);
  if (!variable) throw new Error(`Variable ${variableId} not found`);
  variable.remove();
  return { ok: true, variableId };
}

function deleteVariableCollection(collectionId) {
  const collection = figma.variables.getVariableCollectionById(collectionId);
  if (!collection) throw new Error(`Collection ${collectionId} not found`);
  collection.remove();
  return { ok: true, collectionId };
}

function addMode(collectionId, modeName) {
  const collection = figma.variables.getVariableCollectionById(collectionId);
  if (!collection) throw new Error(`Collection ${collectionId} not found`);
  collection.addMode(modeName);
  return { ok: true, collectionId, modes: collection.modes.map(m => ({ modeId: m.modeId, name: m.name })) };
}

function renameMode(collectionId, oldName, newName) {
  const collection = figma.variables.getVariableCollectionById(collectionId);
  if (!collection) throw new Error(`Collection ${collectionId} not found`);
  const mode = collection.modes.find(m => m.name === oldName);
  if (!mode) throw new Error(`Mode "${oldName}" not found in collection ${collectionId}`);
  collection.renameMode(mode.modeId, newName);
  return { ok: true, collectionId, oldName, newName };
}

// ─── Annotations & Image (new) ───────────────────────────────────────────────

function getAnnotations(nodeId, traverse) {
  const node = nodeId ? figma.getNodeById(nodeId) : figma.currentPage;
  if (!node) throw new Error(`Node ${nodeId} not found`);

  const results = [];
  function collect(n) {
    if (n.annotations && n.annotations.length > 0) {
      for (const a of n.annotations) {
        results.push({
          nodeId: n.id, nodeName: n.name,
          label: a.label, labelMarkdown: a.labelMarkdown,
          properties: a.properties, categoryId: a.categoryId,
        });
      }
    }
    if (traverse && 'children' in n) {
      for (const child of n.children) collect(child);
    }
  }
  collect(node);
  return { results, count: results.length, rootId: node.id };
}

// Annotation shape per the Plugin API: { label | labelMarkdown, properties?, categoryId? }.
// `message` is accepted as an alias of `label` for older callers.
function setAnnotations(nodeId, annotations) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (!('annotations' in node)) throw new Error(`Node ${nodeId} (${node.type}) does not support annotations`);
  const mapped = annotations.map((a) => {
    const out = {};
    if (a.labelMarkdown) out.labelMarkdown = a.labelMarkdown;
    else out.label = a.label || a.message || '';
    if (a.properties && a.properties.length) out.properties = a.properties;
    if (a.categoryId) out.categoryId = a.categoryId;
    return out;
  });
  node.annotations = mapped;
  return { ok: true, nodeId, count: mapped.length };
}

const IMAGE_SCALE_MODES = new Set(['FILL', 'FIT', 'CROP', 'TILE']);

function setImageFill(nodeId, imageData, format, fillIndex) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  if (!('fills' in node)) throw new Error(`Node ${nodeId} does not support fills`);

  const idx = fillIndex !== undefined ? fillIndex : 0;
  let bytes;
  if (typeof imageData === 'string') {
    // Accept raw base64 or a data: URI
    bytes = figma.base64Decode(imageData.replace(/^data:[^,]*,/, ''));
  } else if (imageData instanceof Uint8Array) {
    bytes = imageData;
  } else if (Array.isArray(imageData)) {
    bytes = new Uint8Array(imageData);
  } else {
    throw new Error('imageData must be a base64 string, data URI or byte array');
  }
  const img = figma.createImage(bytes);
  const scaleMode = IMAGE_SCALE_MODES.has(String(format).toUpperCase()) ? String(format).toUpperCase() : 'FILL';
  const fill = { type: 'IMAGE', imageHash: img.hash, scaleMode };
  const fills = Array.isArray(node.fills) ? node.fills.slice() : [];
  while (fills.length <= idx) fills.push({ type: 'SOLID', color: { r: 1, g: 1, b: 1 } });
  fills[idx] = fill;
  node.fills = fills;
  return { ok: true, nodeId, fillIndex: idx, imageHash: img.hash, scaleMode };
}

// ─── Newer Plugin API coverage ───────────────────────────────────────────────

function requireNode(nodeId) {
  const node = figma.getNodeById(nodeId);
  if (!node) throw new Error(`Node ${nodeId} not found`);
  return node;
}

function requireNodes(nodeIds) {
  if (!Array.isArray(nodeIds) || nodeIds.length === 0) throw new Error('nodeIds must be a non-empty array');
  return nodeIds.map(requireNode);
}

// Find nodes by type / name / text. Uses the indexed findAllWithCriteria for pure type
// searches and a filtered findAll when name or text matching is needed.
function findNodes({ rootId, types, name, text, exact, limit }) {
  const root = rootId ? requireNode(rootId) : figma.currentPage;
  if (!('findAll' in root)) throw new Error(`Node ${rootId} cannot contain children`);
  const max = Number.isFinite(limit) && limit > 0 ? limit : 200;
  const nameQ = name ? String(name).toLowerCase() : null;
  const textQ = text ? String(text).toLowerCase() : null;
  const typeList = Array.isArray(types) && types.length ? types.map(t => String(t).toUpperCase()) : null;

  const nameOk = (n) => !nameQ || (exact ? n.name.toLowerCase() === nameQ : n.name.toLowerCase().includes(nameQ));
  const textOk = (n) => !textQ || (n.type === 'TEXT' && n.characters.toLowerCase().includes(textQ));

  let found;
  if (typeList && !nameQ && !textQ && 'findAllWithCriteria' in root) {
    found = root.findAllWithCriteria({ types: typeList });
  } else {
    found = root.findAll(n => (!typeList || typeList.includes(n.type)) && nameOk(n) && textOk(n));
  }
  const total = found.length;
  const nodes = found.slice(0, max).map(n => ({
    id: n.id, name: n.name, type: n.type,
    x: n.x, y: n.y, width: n.width, height: n.height,
    parentId: n.parent ? n.parent.id : null,
  }));
  return { nodes, count: nodes.length, total, truncated: total > nodes.length };
}

async function getCss(nodeId) {
  const node = requireNode(nodeId);
  if (typeof node.getCSSAsync !== 'function') throw new Error(`Node ${nodeId} (${node.type}) does not support CSS export`);
  const css = await node.getCSSAsync();
  return { nodeId, css };
}

function selectNodes(nodeIds, scroll) {
  const nodes = requireNodes(nodeIds);
  // Selection must live on one page
  const page = (n) => { let c = n; while (c && c.type !== 'PAGE') c = c.parent; return c; };
  const target = page(nodes[0]);
  if (target && target !== figma.currentPage) figma.currentPage = target;
  figma.currentPage.selection = nodes;
  if (scroll !== false) figma.viewport.scrollAndZoomIntoView(nodes);
  return { ok: true, selected: nodes.map(n => n.id) };
}

function setViewport({ center, zoom }) {
  if (center) figma.viewport.center = { x: center.x, y: center.y };
  if (zoom !== undefined) figma.viewport.zoom = zoom;
  return { ok: true, center: figma.viewport.center, zoom: figma.viewport.zoom };
}

function createPage(name) {
  const page = figma.createPage();
  if (name) page.name = name;
  return { ok: true, id: page.id, name: page.name };
}

function deletePage(pageId) {
  const page = requireNode(pageId);
  if (page.type !== 'PAGE') throw new Error(`Node ${pageId} is not a PAGE`);
  if (figma.root.children.length <= 1) throw new Error('A document must keep at least one page');
  const name = page.name;
  if (figma.currentPage === page) {
    figma.currentPage = figma.root.children.find(p => p !== page);
  }
  page.remove();
  return { ok: true, pageId, name };
}

function groupNodes(nodeIds, parentId, name) {
  const nodes = requireNodes(nodeIds);
  const parent = parentId ? requireNode(parentId) : nodes[0].parent;
  if (!parent || !('appendChild' in parent)) throw new Error('Cannot group into that parent');
  const group = figma.group(nodes, parent);
  if (name) group.name = name;
  return { ok: true, id: group.id, name: group.name, childIds: group.children.map(c => c.id) };
}

function ungroupNode(nodeId) {
  const node = requireNode(nodeId);
  if (node.type !== 'GROUP' && node.type !== 'FRAME') throw new Error(`Node ${nodeId} is not a GROUP or FRAME`);
  const children = figma.ungroup(node);
  return { ok: true, nodeId, childIds: children.map(c => c.id) };
}

const BOOLEAN_OPS = { UNION: 'union', SUBTRACT: 'subtract', INTERSECT: 'intersect', EXCLUDE: 'exclude' };

function booleanOperation(nodeIds, operation, name, parentId) {
  const nodes = requireNodes(nodeIds);
  const key = BOOLEAN_OPS[String(operation || '').toUpperCase()];
  if (!key) throw new Error(`operation must be one of ${Object.keys(BOOLEAN_OPS).join(', ')}`);
  const parent = parentId ? requireNode(parentId) : nodes[0].parent;
  const method = { union: 'union', subtract: 'subtract', intersect: 'intersect', exclude: 'exclude' }[key];
  const result = figma[method](nodes, parent);
  if (name) result.name = name;
  return { ok: true, id: result.id, name: result.name, type: result.type };
}

function flattenToVector(nodeIds, name) {
  const nodes = requireNodes(nodeIds);
  const vec = figma.flatten(nodes, nodes[0].parent);
  if (name) vec.name = name;
  return { ok: true, id: vec.id, name: vec.name, type: vec.type };
}

function outlineStroke(nodeId) {
  const node = requireNode(nodeId);
  if (typeof node.outlineStroke !== 'function') throw new Error(`Node ${nodeId} (${node.type}) cannot outline its stroke`);
  const outlined = node.outlineStroke();
  if (!outlined) throw new Error('Node has no stroke to outline');
  return { ok: true, id: outlined.id, name: outlined.name, type: outlined.type };
}

function createComponentFromNode(nodeId) {
  const node = requireNode(nodeId);
  const comp = figma.createComponentFromNode(node);
  return { ok: true, id: comp.id, name: comp.name, type: comp.type };
}

function detachInstance(nodeId) {
  const node = requireNode(nodeId);
  if (node.type !== 'INSTANCE') throw new Error(`Node ${nodeId} is not an INSTANCE`);
  const frame = node.detachInstance();
  return { ok: true, id: frame.id, name: frame.name, type: frame.type };
}

function resetInstanceOverrides(nodeId) {
  const node = requireNode(nodeId);
  if (node.type !== 'INSTANCE') throw new Error(`Node ${nodeId} is not an INSTANCE`);
  node.resetOverrides();
  return { ok: true, nodeId };
}

// properties: { "Label#123:0": "Hello", "Size": "Large", "Show icon#1:2": false }
function setInstanceProperties(nodeId, properties) {
  const node = requireNode(nodeId);
  if (node.type !== 'INSTANCE') throw new Error(`Node ${nodeId} is not an INSTANCE`);
  if (!properties || typeof properties !== 'object') throw new Error('properties must be an object');
  node.setProperties(properties);
  const current = {};
  for (const [k, v] of Object.entries(node.componentProperties || {})) current[k] = { type: v.type, value: v.value };
  return { ok: true, nodeId, componentProperties: current };
}

async function listFonts({ query, limit }) {
  const fonts = await figma.listAvailableFontsAsync();
  const q = query ? String(query).toLowerCase() : null;
  const max = Number.isFinite(limit) && limit > 0 ? limit : 200;
  const filtered = q ? fonts.filter(f => f.fontName.family.toLowerCase().includes(q)) : fonts;
  const families = {};
  for (const f of filtered) {
    (families[f.fontName.family] = families[f.fontName.family] || []).push(f.fontName.style);
  }
  const names = Object.keys(families).sort();
  const shown = names.slice(0, max);
  return { families: shown.map(family => ({ family, styles: families[family] })), total: names.length, truncated: names.length > shown.length };
}

const STYLE_FACTORIES = {
  PAINT: () => figma.createPaintStyle(),
  TEXT: () => figma.createTextStyle(),
  EFFECT: () => figma.createEffectStyle(),
  GRID: () => figma.createGridStyle(),
};

// props are applied as-is: paints -> { paints: [...] }, text -> { fontName, fontSize, ... },
// effect -> { effects: [...] }, grid -> { layoutGrids: [...] }
async function createStyle({ kind, name, props }) {
  const make = STYLE_FACTORIES[String(kind || '').toUpperCase()];
  if (!make) throw new Error(`kind must be one of ${Object.keys(STYLE_FACTORIES).join(', ')}`);
  const style = make();
  try {
    style.name = name;
    const p = props || {};
    if (String(kind).toUpperCase() === 'TEXT') {
      await ensureFontLoaded(p.fontName || DEFAULT_FONT);
      if (!p.fontName) style.fontName = DEFAULT_FONT;
    }
    for (const [key, value] of Object.entries(p)) {
      style[key] = (key === 'paints') ? value.map(makeFill) : value;
    }
  } catch (e) {
    try { style.remove(); } catch (_) { /* nothing to undo */ }
    throw e;
  }
  return { ok: true, id: style.id, name: style.name, type: style.type };
}

const STYLE_TARGETS = { fill: 'fillStyleId', stroke: 'strokeStyleId', effect: 'effectStyleId', grid: 'gridStyleId', text: 'textStyleId' };

async function applyStyle(nodeId, kind, styleId) {
  const node = requireNode(nodeId);
  const field = STYLE_TARGETS[String(kind || '').toLowerCase()];
  if (!field) throw new Error(`kind must be one of ${Object.keys(STYLE_TARGETS).join(', ')}`);
  if (!(field in node)) throw new Error(`Node ${nodeId} (${node.type}) does not support ${kind} styles`);
  if (field === 'textStyleId') await loadNodeFonts(node);
  node[field] = styleId;
  return { ok: true, nodeId, kind, styleId };
}

function setVariableMeta({ variableId, scopes, codeSyntax, description, hiddenFromPublishing }) {
  const variable = figma.variables.getVariableById(variableId);
  if (!variable) throw new Error(`Variable ${variableId} not found`);
  if (scopes !== undefined) variable.scopes = scopes;
  if (codeSyntax) {
    for (const [platform, value] of Object.entries(codeSyntax)) {
      if (value === null) variable.removeVariableCodeSyntax(platform);
      else variable.setVariableCodeSyntax(platform, value);
    }
  }
  if (description !== undefined) variable.description = description;
  if (hiddenFromPublishing !== undefined) variable.hiddenFromPublishing = hiddenFromPublishing;
  return {
    ok: true, variableId,
    scopes: variable.scopes, codeSyntax: variable.codeSyntax,
    description: variable.description, hiddenFromPublishing: variable.hiddenFromPublishing,
  };
}

async function getAnnotationCategories() {
  const cats = await figma.annotations.getAnnotationCategoriesAsync();
  return { categories: cats.map(c => ({ id: c.id, label: c.label, color: c.color, isPreset: c.isPreset })) };
}

async function addAnnotationCategory(label, color) {
  const cat = await figma.annotations.addAnnotationCategoryAsync({ label, color });
  return { ok: true, id: cat.id, label: cat.label, color: cat.color };
}

// Plugin data is private to this plugin; shared data is readable by any plugin under a namespace.
function getPluginData({ nodeId, key, shared, namespace }) {
  const node = nodeId ? requireNode(nodeId) : figma.root;
  if (key === undefined) {
    return { keys: shared ? node.getSharedPluginDataKeys(namespace) : node.getPluginDataKeys() };
  }
  const value = shared ? node.getSharedPluginData(namespace, key) : node.getPluginData(key);
  return { nodeId: node.id, key, value };
}

function setPluginData({ nodeId, key, value, shared, namespace }) {
  const node = nodeId ? requireNode(nodeId) : figma.root;
  if (shared) node.setSharedPluginData(namespace, key, String(value));
  else node.setPluginData(key, String(value));
  return { ok: true, nodeId: node.id, key };
}

async function saveVersion(title, description) {
  const res = await figma.saveVersionHistoryAsync(title, description || '');
  return { ok: true, id: res && res.id ? res.id : null, title };
}

// ─── Deep Diff helper for analyzeComponentSet ────────────────────────────────

function deepDiff(a, b, nameA, nameB, prefix) {
  const diffs = [];
  const p = prefix || '';
  if (typeof a !== typeof b) { diffs.push({ path: p, [nameA]: a, [nameB]: b }); return diffs; }
  if (a === null || b === null) { if (a !== b) diffs.push({ path: p, [nameA]: a, [nameB]: b }); return diffs; }
  if (typeof a !== 'object') { if (a !== b) diffs.push({ path: p, [nameA]: a, [nameB]: b }); return diffs; }
  if (Array.isArray(a) !== Array.isArray(b)) { diffs.push({ path: p, [nameA]: a, [nameB]: b }); return diffs; }
  const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    if (k === 'id' || k === 'name') continue;
    const childDiffs = deepDiff(a[k], b[k], nameA, nameB, p ? `${p}.${k}` : k);
    diffs.push(...childDiffs);
  }
  return diffs;
}
