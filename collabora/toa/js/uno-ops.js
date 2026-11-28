// The ONLY module that touches the document. Each exported function is a thin wrapper over
// cool.callRemote(fn, C, ...args); the fn runs server-side in the JS-UNO context, so every
// remote function below is self-contained (no imports, no closures; C is passed explicitly).
// Behaviour mirrors pythonpath/toa/document.py and table.py.

export const C = {
  STYLE: 'TOA Citation Mark',
  HL_ON: 11393254,
  HL_OFF: -1,
  PROP_KEY: 'TOA_DATA',
  PROP_REMOVEABLE: 128,
  PREFIX: 'TOA_',
  TABLE: 'TOA_TABLE',
};

const call = (fn, ...args) => globalThis.cool.callRemote(fn, C, ...args);

// ---- remote functions (each repeats its own small helpers) ------------------------------

function remoteReadState(C, withPages) {
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const ctrl = desktop.getCurrentFrame().getController();
  const model = ctrl.getModel();
  const text = model.getText();
  const vc = ctrl.getViewCursor();
  const res = {
    toaDataRaw: null, bookmarks: [], cursorMarkName: null,
    highlightOn: null, hasTableBookmark: false, selectionText: '',
  };

  try {
    const props = model.getDocumentProperties().getUserDefinedProperties();
    const v = props.getPropertyValue(C.PROP_KEY);
    res.toaDataRaw = (v === undefined || v === null) ? null : String(v);
  } catch (e) { res.toaDataRaw = null; }

  try {
    const sel = ctrl.getSelection();
    if (sel && sel.getCount() > 0) res.selectionText = String(sel.getByIndex(0).getString());
  } catch (e) { res.selectionText = ''; }

  try {
    const styles = model.getStyleFamilies().getByName('CharacterStyles');
    if (styles.hasByName(C.STYLE)) {
      res.highlightOn = styles.getByName(C.STYLE).getPropertyValue('CharHighlight') !== C.HL_OFF;
    }
  } catch (e) { res.highlightOn = null; }

  const bms = model.getBookmarks();
  res.hasTableBookmark = bms.hasByName(C.TABLE);
  const names = Array.from(bms.getElementNames())
    .filter((n) => n.indexOf(C.PREFIX) === 0 && n !== C.TABLE);

  // Containment (sign convention verified on device, same as desktop document.py).
  for (const name of names) {
    try {
      const anchor = bms.getByName(name).getAnchor();
      if (text.compareRegionStarts(anchor, vc) >= 0 && text.compareRegionEnds(anchor, vc) <= 0) {
        res.cursorMarkName = name;
        break;
      }
    } catch (e) { /* skip */ }
  }

  // Save the cursor (start and end) before pages move it. Ranges come from the view cursor's
  // own text (it may be in a table cell, header, footnote or frame). If saving fails, skip
  // pages (null) rather than move the cursor without being able to restore it.
  let savedStart = null;
  let savedEnd = null;
  let doPages = !!withPages;
  if (doPages) {
    try {
      const vcText = vc.getText();
      savedStart = vcText.createTextCursorByRange(vc.getStart());
      savedEnd = vcText.createTextCursorByRange(vc.getEnd());
    } catch (e) {
      try { savedStart = vc.getStart(); savedEnd = vc.getEnd(); } catch (e2) { doPages = false; }
    }
  }
  try {
    for (const name of names) {
      let page = null;
      let anchorText = '';
      try {
        const anchor = bms.getByName(name).getAnchor();
        anchorText = String(anchor.getString());
        if (doPages) {
          vc.gotoRange(anchor.getStart(), false);
          let p = vc.getPage();
          let after = p;
          try { if (vc.goRight(1, false)) after = vc.getPage(); } catch (e) { /* end of document */ }
          if (after > p) p = after; // anchor start sat on a page boundary
          page = Number.isInteger(p) ? p : null;
        }
      } catch (e) { page = null; }
      res.bookmarks.push({ name: name, text: anchorText, page: page });
    }
  } finally {
    if (doPages) {
      try {
        vc.gotoRange(savedStart, false);
        vc.gotoRange(savedEnd, true);
      } catch (e) { /* best effort */ }
    }
  }
  return res;
}

function remoteMarkSelection(C, name) {
  const errInfo = (e) => {
    const m = (e && (e.Message || e.message)) || '';
    let t = (e && (e.name || (e.constructor && e.constructor.name))) || '';
    if (!t || t === 'Object') { try { t = Object.keys(e || {}).join(',') ? '{' + Object.keys(e).join(',') + '}' : ''; } catch (x) { t = ''; } }
    return (t ? t + ' ' : '') + (m || String(e));
  };
  const step = (label, fn) => { try { return fn(); } catch (e) { throw new Error(label + ': ' + errInfo(e)); } };
  // Returns the method that worked; throws naming each attempt's failure.
  const clearCharStyle = (cur) => {
    const errs = [];
    try { cur.setPropertyToDefault('CharStyleName'); return 'setPropertyToDefault'; } catch (e) { errs.push('setPropertyToDefault: ' + errInfo(e)); }
    try { cur.setPropertyValue('CharStyleName', 'Standard'); return "'Standard'"; } catch (e) { errs.push("'Standard': " + errInfo(e)); }
    try { cur.setPropertyValue('CharStyleName', ''); return "''"; } catch (e) { errs.push("'': " + errInfo(e)); }
    throw new Error('clear style failed (' + errs.join('; ') + ')');
  };
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const ctrl = desktop.getCurrentFrame().getController();
  const model = ctrl.getModel();
  const text = model.getText();
  const msg = (e) => (e && e.message && !e.Message) ? e.message : errInfo(e);

  let range = null;
  let selText = '';
  try {
    const sel = ctrl.getSelection();
    if (sel && sel.getCount() > 0) {
      range = sel.getByIndex(0);
      selText = String(range.getString());
    }
  } catch (e) { range = null; }
  if (!range || selText.trim() === '') return { ok: false, reason: 'no-selection' };

  const um = model.getUndoManager();
  let inCtx = false;
  try { um.enterUndoContext('Mark Citation'); inCtx = true; } catch (e) { /* unsupported */ }
  try {
    let styleApplied = false;
    try {
      step('ensure style', () => {
        const styles = model.getStyleFamilies().getByName('CharacterStyles');
        if (!styles.hasByName(C.STYLE)) {
          styles.insertByName(C.STYLE, model.createInstance('com.sun.star.style.CharacterStyle'));
          styles.getByName(C.STYLE).setPropertyValue('CharHighlight', C.HL_ON);
        }
      });
      step('apply style', () => range.setPropertyValue('CharStyleName', C.STYLE));
      styleApplied = true;
      step('insert bookmark', () => {
        const bm = model.createInstance('com.sun.star.text.Bookmark');
        bm.setName(name);
        text.insertTextContent(range, bm, true);
      });
    } catch (e) {
      if (styleApplied) { try { clearCharStyle(range); } catch (x) { /* best effort rollback */ } }
      return { ok: false, reason: 'insert-failed', detail: msg(e) };
    }
    return { ok: true, text: selText };
  } finally {
    if (inCtx) um.leaveUndoContext();
  }
}

function remoteWriteData(C, json) {
  const errInfo = (e) => {
    const m = (e && (e.Message || e.message)) || '';
    let t = (e && (e.name || (e.constructor && e.constructor.name))) || '';
    if (!t || t === 'Object') { try { t = Object.keys(e || {}).join(',') ? '{' + Object.keys(e).join(',') + '}' : ''; } catch (x) { t = ''; } }
    return (t ? t + ' ' : '') + (m || String(e));
  };
  const step = (label, fn) => { try { return fn(); } catch (e) { throw new Error(label + ': ' + errInfo(e)); } };
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  const props = model.getDocumentProperties().getUserDefinedProperties();
  const um = model.getUndoManager();
  let inCtx = false;
  try { um.enterUndoContext('TOA Data'); inCtx = true; } catch (e) { /* unsupported */ }
  try {
    let exists = false;
    try { props.getPropertyValue(C.PROP_KEY); exists = true; } catch (e) { exists = false; }
    if (exists) step('write data', () => props.setPropertyValue(C.PROP_KEY, json));
    else step('add data property', () => props.addProperty(C.PROP_KEY, C.PROP_REMOVEABLE, json));
  } finally {
    if (inCtx) um.leaveUndoContext();
  }
}

function remoteRemoveMarkBookmark(C, name) {
  const errInfo = (e) => {
    const m = (e && (e.Message || e.message)) || '';
    let t = (e && (e.name || (e.constructor && e.constructor.name))) || '';
    if (!t || t === 'Object') { try { t = Object.keys(e || {}).join(',') ? '{' + Object.keys(e).join(',') + '}' : ''; } catch (x) { t = ''; } }
    return (t ? t + ' ' : '') + (m || String(e));
  };
  const step = (label, fn) => { try { return fn(); } catch (e) { throw new Error(label + ': ' + errInfo(e)); } };
  // Returns the method that worked; throws naming each attempt's failure.
  const clearCharStyle = (cur) => {
    const errs = [];
    try { cur.setPropertyToDefault('CharStyleName'); return 'setPropertyToDefault'; } catch (e) { errs.push('setPropertyToDefault: ' + errInfo(e)); }
    try { cur.setPropertyValue('CharStyleName', 'Standard'); return "'Standard'"; } catch (e) { errs.push("'Standard': " + errInfo(e)); }
    try { cur.setPropertyValue('CharStyleName', ''); return "''"; } catch (e) { errs.push("'': " + errInfo(e)); }
    throw new Error('clear style failed (' + errs.join('; ') + ')');
  };
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  const text = model.getText();
  const bms = model.getBookmarks();
  if (!bms.hasByName(name)) return false;
  const um = model.getUndoManager();
  let inCtx = false;
  try { um.enterUndoContext('Remove Citation Mark'); inCtx = true; } catch (e) { /* unsupported */ }
  try {
    const bm = step('find bookmark', () => bms.getByName(name));
    const cur = step('anchor cursor', () => text.createTextCursorByRange(bm.getAnchor()));
    try { clearCharStyle(cur); } catch (e) { throw new Error('clear style: ' + e.message); }
    step('remove bookmark', () => text.removeTextContent(bm));
    return true;
  } finally {
    if (inCtx) um.leaveUndoContext();
  }
}

function remoteRenameBookmark(C, oldName, newName) {
  const errInfo = (e) => {
    const m = (e && (e.Message || e.message)) || '';
    let t = (e && (e.name || (e.constructor && e.constructor.name))) || '';
    if (!t || t === 'Object') { try { t = Object.keys(e || {}).join(',') ? '{' + Object.keys(e).join(',') + '}' : ''; } catch (x) { t = ''; } }
    return (t ? t + ' ' : '') + (m || String(e));
  };
  const step = (label, fn) => { try { return fn(); } catch (e) { throw new Error(label + ': ' + errInfo(e)); } };
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  const text = model.getText();
  const bms = model.getBookmarks();
  if (!bms.hasByName(oldName) || bms.hasByName(newName)) return { ok: false, method: 'setName' };
  const um = model.getUndoManager();
  let inCtx = false;
  try { um.enterUndoContext('Rename Citation Mark'); inCtx = true; } catch (e) { /* unsupported */ }
  try {
    const bm = step('find bookmark', () => bms.getByName(oldName));
    try {
      bm.setName(newName);
      return { ok: bms.hasByName(newName) && !bms.hasByName(oldName), method: 'setName' };
    } catch (e) {
      // Fallback: remove and re-insert over the same anchor.
      const anchor = step('rename anchor', () => bm.getAnchor());
      const cur = step('rename cursor', () => text.createTextCursorByRange(anchor));
      step('rename remove old', () => text.removeTextContent(bm));
      step('rename insert new', () => {
        const nb = model.createInstance('com.sun.star.text.Bookmark');
        nb.setName(newName);
        text.insertTextContent(cur, nb, true);
      });
      return { ok: bms.hasByName(newName), method: 'reinsert' };
    }
  } finally {
    if (inCtx) um.leaveUndoContext();
  }
}

function remoteSetHighlight(C, on) {
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  const styles = model.getStyleFamilies().getByName('CharacterStyles');
  if (!styles.hasByName(C.STYLE)) return null;
  const um = model.getUndoManager();
  let inCtx = false;
  try { um.enterUndoContext('Toggle Citation Highlight'); inCtx = true; } catch (e) { /* unsupported */ }
  try {
    styles.getByName(C.STYLE).setPropertyValue('CharHighlight', on ? C.HL_ON : C.HL_OFF);
    return !!on;
  } finally {
    if (inCtx) um.leaveUndoContext();
  }
}

function remoteReadCursorMark(C) {
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const ctrl = desktop.getCurrentFrame().getController();
  const model = ctrl.getModel();
  const text = model.getText();
  const vc = ctrl.getViewCursor();
  const bms = model.getBookmarks();
  const names = Array.from(bms.getElementNames())
    .filter((n) => n.indexOf(C.PREFIX) === 0 && n !== C.TABLE);
  for (const name of names) {
    try {
      const anchor = bms.getByName(name).getAnchor();
      if (text.compareRegionStarts(anchor, vc) >= 0 && text.compareRegionEnds(anchor, vc) <= 0) return name;
    } catch (e) { /* skip */ }
  }
  return null;
}

function remoteUndoDepth(C) {
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  try { return Array.from(model.getUndoManager().getAllUndoActionTitles()).length; } catch (e) { throw new Error('undo depth: ' + ((e && (e.Message || e.message)) || String(e))); }
}

function remoteUndoLast(C, expectedTitle, expectedDepth) {
  const errInfo = (e) => {
    const m = (e && (e.Message || e.message)) || '';
    let t = (e && (e.name || (e.constructor && e.constructor.name))) || '';
    if (!t || t === 'Object') { try { t = Object.keys(e || {}).join(',') ? '{' + Object.keys(e).join(',') + '}' : ''; } catch (x) { t = ''; } }
    return (t ? t + ' ' : '') + (m || String(e));
  };
  const step = (label, fn) => { try { return fn(); } catch (e) { throw new Error(label + ': ' + errInfo(e)); } };
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  const um = step('undo manager', () => model.getUndoManager());
  const possible = step('undo possible', () => um.isUndoPossible());
  const title = possible ? step('undo title', () => um.getCurrentUndoActionTitle()) : null;
  const currentTitle = (title === undefined || title === null) ? null : String(title);
  const depth = step('undo depth', () => Array.from(um.getAllUndoActionTitles()).length);
  if (possible && currentTitle === expectedTitle && depth === expectedDepth) {
    step('undo', () => um.undo());
    return { ok: true };
  }
  return { ok: false, currentTitle: currentTitle, depth: depth };
}

function remoteJumpToMark(C, name) {
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const ctrl = desktop.getCurrentFrame().getController();
  const bms = ctrl.getModel().getBookmarks();
  if (!bms.hasByName(name)) return false;
  ctrl.select(bms.getByName(name).getAnchor());
  return true;
}

function remoteInsertTable(C, paragraphs) {
  const errInfo = (e) => {
    const m = (e && (e.Message || e.message)) || '';
    let t = (e && (e.name || (e.constructor && e.constructor.name))) || '';
    if (!t || t === 'Object') { try { t = Object.keys(e || {}).join(',') ? '{' + Object.keys(e).join(',') + '}' : ''; } catch (x) { t = ''; } }
    return (t ? t + ' ' : '') + (m || String(e));
  };
  const step = (label, fn) => { try { return fn(); } catch (e) { throw new Error(label + ': ' + errInfo(e)); } };
  // Returns the method that worked; throws naming each attempt's failure.
  const clearCharStyle = (cur) => {
    const errs = [];
    try { cur.setPropertyToDefault('CharStyleName'); return 'setPropertyToDefault'; } catch (e) { errs.push('setPropertyToDefault: ' + errInfo(e)); }
    try { cur.setPropertyValue('CharStyleName', 'Standard'); return "'Standard'"; } catch (e) { errs.push("'Standard': " + errInfo(e)); }
    try { cur.setPropertyValue('CharStyleName', ''); return "''"; } catch (e) { errs.push("'': " + errInfo(e)); }
    throw new Error('clear style failed (' + errs.join('; ') + ')');
  };
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const ctrl = desktop.getCurrentFrame().getController();
  const model = ctrl.getModel();
  const text = model.getText();
  const vc = ctrl.getViewCursor();
  const msg = (e) => String((e && (e.Message || e.message)) || e);
  const sty = uno.idl.com.sun.star.style;
  const BOLD = 150.0;
  const NORMAL = 100.0;

  // Text-area width (1/100 mm): page style of the cursor, else defaults, else ~6 in.
  let width = 15240;
  try {
    const pageStyles = model.getStyleFamilies().getByName('PageStyles');
    const cands = [];
    try { cands.push(String(vc.getPropertyValue('PageStyleName'))); } catch (e) { /* ignore */ }
    cands.push('Default Page Style', 'Default Style', 'Standard');
    for (const n of cands) {
      try {
        const s = pageStyles.getByName(n);
        const w = s.getPropertyValue('Width') - s.getPropertyValue('LeftMargin') - s.getPropertyValue('RightMargin');
        if (w > 0) { width = w; break; }
      } catch (e) { /* next */ }
    }
  } catch (e) { /* keep fallback */ }

  const seqType = uno.type.sequence(uno.type.struct(sty.TabStop));
  const noTabs = () => new uno.Any(seqType, []);
  const dotTab = () => {
    const ts = new sty.TabStop({
      Position: width - 100, Alignment: sty.TabAlign.RIGHT, DecimalChar: '.', FillChar: '.',
    });
    return new uno.Any(seqType, [ts]);
  };
  const best = (cur, prop, val) => { try { cur.setPropertyValue(prop, val); } catch (e) { /* ignore like desktop _set */ } };

  const um = model.getUndoManager();
  let inCtx = false;
  const UNDO_TITLE = 'Insert Table of Authorities';
  try { um.enterUndoContext(UNDO_TITLE); inCtx = true; } catch (e) { /* unsupported */ }
  let failure = null;
  try {
    const insertRange = vc.getStart();
    const cursor = text.createTextCursorByRange(insertRange);
    for (const p of paragraphs) {
      const kind = p.kind;
      try { clearCharStyle(cursor); } catch (e) { /* best effort, like desktop _set */ }
      best(cursor, 'CharHighlight', C.HL_OFF);
      best(cursor, 'CharWeight', (kind === 'title' || kind === 'heading') ? BOLD : NORMAL);
      best(cursor, 'CharUnderline', kind === 'heading' ? 1 : 0);
      best(cursor, 'ParaAdjust', kind === 'title' ? sty.ParagraphAdjust.CENTER : sty.ParagraphAdjust.LEFT);
      // Must not fail silently: no dot leaders means a wrong table.
      cursor.setPropertyValue('ParaTabStops', kind === 'entry' ? dotTab() : noTabs());
      if (kind === 'entry') {
        const rb = Array.from(cursor.getPropertyValue('ParaTabStops'));
        // LibreOffice stores tab positions in twips, so the readback is rounded.
        const al = rb.length ? rb[0].Alignment : null;
        const alOk = al !== null && (String(al).indexOf('RIGHT') >= 0 ||
          (al && al.value === 'RIGHT') || al === 2);
        if (rb.length !== 1 || Math.abs(rb[0].Position - (width - 100)) > 5 ||
            String(rb[0].FillChar) !== '.' || !alOk) {
          const r0 = rb[0] || {};
          throw new Error('tab stops not applied (readback: count=' + rb.length +
            ', Position=' + r0.Position + ' want ' + (width - 100) +
            ', FillChar=' + JSON.stringify(String(r0.FillChar)) +
            ', Alignment=' + String(r0.Alignment) + ')');
        }
      }
      best(cursor, 'ParaLeftMargin', 0);
      best(cursor, 'ParaFirstLineIndent', 0);
      text.insertString(cursor, kind === 'blank' ? '' : String(p.text), false);
      text.insertControlCharacter(cursor, 0, false); // PARAGRAPH_BREAK
    }
    try {
      const bms = model.getBookmarks();
      if (bms.hasByName(C.TABLE)) text.removeTextContent(bms.getByName(C.TABLE));
      const bm = model.createInstance('com.sun.star.text.Bookmark');
      bm.setName(C.TABLE);
      text.insertTextContent(text.createTextCursorByRange(insertRange), bm, false);
    } catch (e) { /* best-effort, like desktop */ }
  } catch (e) {
    failure = msg(e);
  } finally {
    if (inCtx) um.leaveUndoContext();
  }
  if (failure !== null) {
    // Roll back only our own undo action, identified by its exact title on top of the stack.
    try {
      if (inCtx && um.isUndoPossible() && um.getCurrentUndoActionTitle() === UNDO_TITLE) {
        um.undo();
        failure += ' (partial insert undone)';
      }
    } catch (e) { failure += ' (rollback failed)'; }
    return { ok: false, error: failure };
  }
  return { ok: true };
}

// ---- public API ------------------------------------------------------------------------

export const readState = ({ withPages = false } = {}) => call(remoteReadState, !!withPages);
export const markSelection = (name) => call(remoteMarkSelection, name);
export const writeData = (json) => call(remoteWriteData, json);
export const removeMarkBookmark = (name) => call(remoteRemoveMarkBookmark, name);
export const renameBookmark = (oldName, newName) => call(remoteRenameBookmark, oldName, newName);
export const setHighlight = (on) => call(remoteSetHighlight, !!on);
export const jumpToMark = (name) => call(remoteJumpToMark, name);
export const insertTable = (paragraphs) => call(remoteInsertTable, paragraphs);
export const undoDepth = () => call(remoteUndoDepth);
export const undoLast = (expectedTitle, expectedDepth) => call(remoteUndoLast, String(expectedTitle), expectedDepth);
export const readCursorMark = () => call(remoteReadCursorMark);
