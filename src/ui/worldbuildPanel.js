/**
 * Worldbuilding view: the open vein as notes on a canvas.
 *
 * Each heading of the document becomes a card holding that section's prose. The
 * cards are edited in place — typing in one rewrites the vein's markdown through
 * `app.setDraft`, so the file stays a plain markdown file and the usual autosave
 * and undo apply. Cards are joined by the associations already written in the
 * text (`[[#Heading]]`, `[[Another note]]`), with the heading outline drawn as a
 * dotted spine, which is what makes it a map of the vein rather than a list.
 */
import { el, clear, appendAll, askText, askConfirm } from './dom.js';
import { createDock } from './dock.js';
import { renderMarkdown, renderMermaidIn } from './markdown.js';
import { searchIcons } from '../lib/iconSet.js';
import {
  parseNotes, serializeNotes, updateNote, updateIntro, addNote, addPresetNote, nextNoteTitle, removeNote,
  renameSectionLinks, insertNoteAfter, insertChildNote, promoteNote, demoteNote, moveNoteUp, moveNoteDown, outlineCaps,
  noteEdges, noteStats, countWords, DEFAULT_LEVEL,
  normalizeTag, addNoteTags, removeNoteTag, tagRecord, tagTarget,
  RELATION_KINDS, DEFAULT_RELATION, relationOf, relationKind, relationKey, groupEndpoint,
  bondEdges, cleanBondNotes, BOND_NOTE_MAX, removeBonds, retargetBond,
  NODE_TYPES, nodeType, nodeTypeOf, nodeFields, nodeFieldOf, fieldRangeHint, unitSuggestions,
  blankTable, normalizeTable, tableSummary,
  markdownTables, tableCaptionOf, replaceTableCaption, syncTableMarkdown,
  parseTablePaste, pasteTableData, moveTableRow, setTableColumnAlign, tableRowOrder,
  TABLE_ALIGNMENTS, TABLE_MAX_COLUMNS, TABLE_MAX_ROWS, TABLE_HEADER_MAX_LENGTH, TABLE_CELL_MAX_LENGTH,
  dropMembershipKind,
  clampView, snapZoomView, pinchZoomStarted, zoomMode, applyZoomClasses, fitView, centreView, readingOrder, coveredGroups, tightestGroup, iconEdgeClass,
  navigatorMap, navigatorProject, navigatorViewport, navigatorWorldPoint, navigatorModeLabel, snapDelta, rectsOverlap, resolveOverlaps, resizePush, canvasHealth, layoutSelection, arrangeCandidateOrigins, arrangeSwapPairs, findArrangeOrigin, anchorOfView, viewOfAnchor,
  normalizeRouting, prepareConnectorGeometry, cleanAnnotations, makeAnnotationId,
  placeConnectorLabels,
  NODE_IMAGES_DIR, isInlineImage, nodeImageRef, nodeImageMetaName,
  nodeImageMetaNames, referencedNodeImageMetaNames, orphanedNodeImageMetaNames,
  NODE_IMAGE_MAX_SIDE, NODE_IMAGE_QUALITY, nodeImageSize,
  nodeFileRef, nodeFileMetaName, cleanNodeResources, normalizeWebUrl,
  referencedNodeFileMetaNames, orphanedNodeFileMetaNames, NODE_FILE_MAX_BYTES, NODE_RESOURCE_LIMIT,
  canvasSnapshot as snapshotCanvas, moveHistoryAnchors, pruneHistoryStack,
  connectedAnchors, lineageAnchors, anchorsInRect, curvesInRect, relationshipDepths, canvasSearch,
  connectorList, connectorKey, nextConnectorSelection, lensFocus, forgePalette, pathAnchors, effectiveRouting, spreadConnectorCurves, cleanCardModes, cleanCardSizes, cleanCardDims, cleanStackOrder, cleanCollapsedGroups, cleanSavedViews, proseLinkBetween, unlinkProseBetween,
  cleanGroupFrame, pinnedGroupFrame, capturePinnedGroupFrames,
  progressionColumns,
  DEFAULT_STEP_NAME, cleanHistoryStack, historyJump, historyKey,
  restoreSnapshot, pushHistoryStep,
  CARD_MIN_W, CARD_MIN_H, CARD_MAX_W, CARD_MAX_H,
} from '../lib/worldbuild.js';
import { slugify } from '../lib/path.js';
import { buildCanvasSvg, buildCanvasMermaid, canvasExportName } from '../lib/worldbuildExport.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Card geometry lives here *and* in styles.css (`.wb-card`). Keep them equal.
const CARD_W = 300;
const CARD_H = 260;
const ANNOTATION_W = 220;
const ANNOTATION_H = 120;
const GAP_X = 96;
const GAP_Y = 76;
const PAD = 26;
const INTRO_H = 150;
// The navigator's box, in CSS pixels and SVG viewBox units at once: small
// enough to sit in a corner of the stage, large enough to read a split.
const NAV_W = 196;
const NAV_H = 118;
// The navigator's marker layer buckets its dots into this grid. A pan settles a
// whole cell in one step, and only the cells its frame edge crosses are read
// dot by dot, so the work follows the frame's border rather than the selection.
const NAV_MARKER_COLS = 12;
const NAV_MARKER_ROWS = 8;
// One id per panel instance, so the rail's aria-controls names the drawer body
// it actually opens.
let navBodySeq = 0;
// A press on a link port becomes a forge drag only after this much movement;
// a click in place selects the port's card or group instead.
const LINK_DRAG_THRESHOLD = 4;
// Every zoom handoff (75/65/62/55/25/12.5) lives in `zoomMode` in the library,
// which also produces the stage classes and the badge text. The panel only
// reads that one record, so a mode and the number shown can never disagree.
// A clicked card is lifted above its neighbours in its own z range, well clear
// of the card ranks below and the group tabs' fixed layer above.
const CARD_RAISE_Z = 1000;
// A stacked pair leaves a short wire between them — tight enough that the
// folded card and the card under it read as one stack, not two neighbours.
const STACK_GAP = 8;
// How unaligned a folded-above-a-link pair may be and still read as a stack.
const STACK_TOLERANCE = 2;
// Picking a card with the keyboard means Ctrl everywhere except a Mac, where
// Ctrl+click is the secondary click and Cmd is the modifier that adds.
const PICK_WITH_META = typeof navigator !== 'undefined'
  && /Mac|iPhone|iPad|iPod/.test(navigator.platform || '');

/** A file size as the card shows it: bytes, KB or MB, one decimal at most. */
function formatBytes(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(value < 10 * 1024 ? 1 : 0)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function svgNode(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined) continue;
    node.setAttribute(key, String(value));
  }
  return node;
}

export function createWorldbuildPanel({ app, root }) {
  const toolbar = el('div', { class: 'wb-toolbar' });
  // The canvas's own undo pair: steps taken on the graph, not the vein's edits.
  const undoBtn = el('button', {
    class: 'btn btn-ghost btn-mini ui-icon-only', type: 'button', icon: 'undo', iconLabel: 'Undo', title: 'Undo the last canvas change', onclick: () => undoCanvas(),
  });
  const redoBtn = el('button', {
    class: 'btn btn-ghost btn-mini ui-icon-only', type: 'button', icon: 'redo', iconLabel: 'Redo', title: 'Redo the last undone canvas change', onclick: () => redoCanvas(),
  });
  // The caret beside the undo pair opens the canvas's checkpoints: every step
  // this vein has, named, each one a state to return to. Undo undoes; this
  // shows what there is to undo, so one click back never has to be blind.
  const historyBtn = el('button', {
    class: 'btn btn-ghost btn-mini wb-history-toggle',
    type: 'button',
    text: '▾',
    'aria-haspopup': 'dialog',
    'aria-expanded': 'false',
    'aria-label': 'Canvas checkpoints',
    title: 'Canvas checkpoints — every drag, resize and layout change is one named step you can return to',
    onclick: (event) => toggleCheckpoints(event.currentTarget),
  });
  const stage = el('div', { class: 'wb-stage' });
  const canvas = el('div', { class: 'wb-canvas' });
  const edgeSvg = svgNode('svg', { class: 'wb-edges', 'aria-hidden': 'true' });
  const cards = el('div', { class: 'wb-cards' });
  // Below the icon handoff a card is one small box with its type icon rather
  // than a head, a face and a page of prose. Those boxes share one layer, so a
  // thousand-card overview keeps a few hundred nodes instead of sixty thousand.
  const iconLayer = el('div', { class: 'wb-icon-layer' });
  const annotationsLayer = el('div', { class: 'wb-annotations', 'aria-hidden': 'false' });
  // Smart guides, drawn over the cards while a drag aligns with them.
  const guideV = el('div', { class: 'wb-guide wb-guide-v' });
  const guideH = el('div', { class: 'wb-guide wb-guide-h' });
  const guides = el('div', { class: 'wb-guides', 'aria-hidden': 'true' }, [guideV, guideH]);
  // The marquee box, in stage coordinates: Shift+drag on the background.
  const marqueeCount = el('span', { class: 'wb-marquee-count', text: '' });
  const marqueeBox = el('div', { class: 'wb-marquee hidden', 'aria-hidden': 'true' }, [marqueeCount]);
  // A link drag lives in stage pixels, above the cards and their group boxes:
  // the dashed rubber-band and its endpoint dot read the same at every zoom.
  const linkOverlay = svgNode('svg', {
    class: 'wb-link-overlay hidden', width: '100%', height: '100%', 'aria-hidden': 'true',
  });
  // The lens's kind words: screen-sized chips on the focused wires. They live
  // in stage pixels rather than the canvas so they stay readable when the
  // words the SVG draws on those same wires have shrunk to a few pixels.
  const lensLayer = el('div', { class: 'wb-lens-labels hidden', 'aria-hidden': 'true' });
  const linkPreviewLine = svgNode('path', { class: 'wb-link-preview-line', fill: 'none' });
  const linkPreviewDot = svgNode('circle', { class: 'wb-link-preview-dot', r: 4 });
  linkOverlay.append(linkPreviewLine, linkPreviewDot);
  // A transient scale readout. It is pointer-transparent and decorative: the
  // wheel and Fit are direct-manipulation gestures, so this stays on the
  // canvas rather than joining the app's announcement toasts.
  const zoomHudValue = el('span', { class: 'wb-zoom-hud-value', text: '100%' });
  const zoomHud = el('div', { class: 'wb-zoom-hud', 'aria-hidden': 'true' }, [
    el('span', { class: 'wb-zoom-hud-label', text: 'Zoom' }),
    zoomHudValue,
  ]);
  // The one-time note about the object map. It opens the first time the canvas
  // passes below 65%, where the link port becomes a screen-sized corner ring:
  // the rings, the group ports and click-versus-drag are exactly what a first
  // visit at that zoom misses, and nothing else on screen says them.
  const zoomTip = el('aside', {
    class: 'wb-zoom-tip hidden',
    role: 'note',
    'aria-label': 'Zoomed out: the rings still work',
  }, [
    el('div', { class: 'wb-zoom-tip-head' }, [
      el('span', { class: 'wb-zoom-tip-title', text: 'Object map: the rings still work' }),
      el('button', {
        class: 'btn btn-ghost btn-mini', type: 'button', text: 'Got it',
        title: 'Put this note away — it opens once, and Help keeps the same story',
        onclick: () => dismissZoomTip(),
      }),
    ]),
    el('p', { class: 'wb-zoom-tip-row' }, [
      el('span', { class: 'wb-zoom-tip-mark', 'aria-hidden': 'true', text: '◯' }),
      el('span', { text: 'Drag a card’s corner ring onto another card to forge a bond; a click on the ring picks the card instead of starting a wire.' }),
    ]),
    el('p', { class: 'wb-zoom-tip-row' }, [
      el('span', { class: 'wb-zoom-tip-mark', 'aria-hidden': 'true', text: '▦' }),
      el('span', { text: 'The same ring sits on a group’s tab and on a collapsed group’s summary, and bonds the whole group.' }),
    ]),
    el('p', { class: 'wb-zoom-tip-row' }, [
      el('span', { class: 'wb-zoom-tip-mark', 'aria-hidden': 'true', text: '↔' }),
      el('span', { text: 'Click picks a card, Ctrl+click adds one, dragging a card moves it, and Shift+dragging the background box-selects.' }),
    ]),
  ]);
  // The navigator: the whole canvas at one scale with the stage's viewport
  // drawn on it, the drawing mode named beside it, and the two framings that
  // answer “where did that card go?” and “what is this group?”. It floats in a
  // corner or docks as a drawer on the canvas's right edge, and closing it
  // folds it to that drawer's rail instead of taking it away: the rail slides
  // the drawer back out, and its pop-out button returns it to the corner.
  const navMode = el('span', { class: 'wb-nav-mode', text: 'Detail · 100%' });
  const navMap = svgNode('svg', {
    class: 'wb-nav-map',
    viewBox: `0 0 ${NAV_W} ${NAV_H}`,
    width: String(NAV_W),
    height: String(NAV_H),
    role: 'img',
    title: 'Click or drag to move the camera',
    'aria-label': 'Canvas overview with the viewport drawn on it; click or drag to move the camera',
  });
  const navViewport = svgNode('rect', { class: 'wb-nav-viewport', x: 0, y: 0, width: 0, height: 0, rx: 2 });
  const navFitSelection = el('button', {
    class: 'wb-nav-action', type: 'button', text: 'Fit selection',
    title: 'Frame the selected cards',
    onclick: () => zoomToFitSelection(),
  });
  const navFitGroup = el('button', {
    class: 'wb-nav-action', type: 'button', text: 'Fit group',
    title: 'Frame the group the selection belongs to',
    onclick: () => zoomToFitGroup(),
  });
  const navBodyId = `wb-dock-navigator-${++navBodySeq}`;
  /* ── the shape every edge panel shares ──────────────────────────────────
   * The navigator and the inspector are the same kind of thing: a panel that
   * lives either in a slot on the canvas's right edge or in a card over the
   * canvas, with a head that names it, its own controls and — while it floats —
   * a grip that moves the card. Building that head once means a third panel
   * only has to say its name, its readout and its buttons.
   */
  /**
   * One control in a panel's head: an icon, or a glyph such as the rail's own
   * arrow, which the reader already knows as “bring this panel to the edge”.
   */
  function panelButton({ icon, glyph = null, label, title, className = '', onclick }) {
    return el('button', {
      class: `icon-btn btn-mini ui-icon-only ${className}`.trim(),
      type: 'button',
      ...(glyph ? { 'aria-label': label } : { icon, iconLabel: label }),
      title,
      onclick,
    }, glyph ? [el('span', { class: 'wb-panel-glyph', 'aria-hidden': 'true', text: glyph })] : []);
  }

  /** The one control every panel has: send it out to a card, or bring it home. */
  function panelPopOut(id, label) {
    return panelButton({
      icon: 'popout',
      label: 'Pop out',
      className: 'wb-panel-popout',
      title: `Pop the ${label} out of the edge into a floating card`,
      onclick: () => popOutPanel(id),
    });
  }

  /**
   * The other half of the trip: the same right arrow the panel's rail shows on
   * the edge, so the card's way home reads exactly like the rail's.
   */
  function panelPopIn(id, label) {
    return panelButton({
      glyph: '›',
      label: `Dock the ${label} on the canvas’s right edge`,
      className: 'wb-panel-popin',
      title: `Dock the ${label} back on the canvas’s right edge`,
      onclick: () => dockPanel(id),
    });
  }

  /** The head: name, optional readout, the floating grip and the controls. */
  function panelHead({ kicker, meta = null, grip = null, controls = [] }) {
    return el('div', { class: 'wb-panel-head' }, [
      el('span', { class: 'wb-panel-kicker', text: kicker }),
      meta,
      el('div', { class: 'wb-panel-actions' }, [grip, ...controls].filter(Boolean)),
    ]);
  }

  // The navigator's panel: the map, its mode and its two framings. The tab that
  // names it and opens it lives on the dock's rail, so the panel itself carries
  // no tab — only its place in the edge and its float grip say where it is.
  const navBody = el('div', { class: 'wb-nav-body', id: navBodyId, tabindex: '-1' }, [
    panelHead({
      kicker: 'Navigator',
      meta: navMode,
      grip: floatGrip('navigator'),
      controls: [
        panelPopOut('navigator', 'navigator'),
        panelPopIn('navigator', 'navigator'),
        panelButton({
          icon: 'hide',
          label: 'Close',
          className: 'wb-nav-hide',
          title: 'Close the navigator — its tab on the edge opens it again',
          onclick: closeNavigator,
        }),
      ],
    }),
    navMap,
    el('div', { class: 'wb-nav-actions' }, [navFitSelection, navFitGroup]),
  ]);
  // The drawer's grip: docked, the map is resized from its inner edge, and the
  // width it is dragged to is kept as `worldbuild.navigatorWidth`, the way the
  // workspace splitters keep `layout.sidebarWidth`. Floating, it is not shown —
  // the card keeps the width it always had.
  const navGrip = el('div', {
    class: 'wb-nav-grip',
    role: 'separator',
    'aria-orientation': 'vertical',
    'aria-label': 'Navigator width',
    'aria-valuemin': '160',
    title: 'Drag to resize the navigator, or press ← and →',
    tabindex: '0',
  });
  // The body takes focus programmatically when its panel opens, so the panel's
  // own controls come next in the tab order rather than a second press of the
  // tab. `-1` keeps it out of the order otherwise.
  const navigator = el('div', {
    class: 'wb-navigator', role: 'group', 'aria-label': 'Navigator',
  }, [navGrip, navBody]);
  // The map's geometry as last drawn, so a pan or zoom only moves the
  // viewport rectangle instead of re-measuring every card.
  let navGeometry = null;
  const navCards = new Map();
  // What the map says on top of the cards: the selection's group framed, and a
  // dot per selected card that keeps it findable when its own rectangle is a
  // pixel wide. Dots are grouped into a coarse grid, so a pan settles whole
  // cells rather than walking the selection.
  let navMarkerLayer = null;
  let navMarkerCells = [];
  let navMarkersStale = true;
  // What screen readers hear from the canvas: the selection, each step of the
  // relate flow, and each bond forged. It is off-screen and politely
  // announced, so a pointer user never sees it and a fast sequence replaces
  // the last message rather than queueing behind it.
  const liveRegion = el('div', {
    class: 'wb-live', role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true',
  });
  let liveTimer = 0;
  function announce(text) {
    if (!text) return;
    clearTimeout(liveTimer);
    liveRegion.textContent = '';
    liveTimer = setTimeout(() => { liveRegion.textContent = text; }, 40);
  }
  // A quiet warning while a drag covers another card. It is decorative like
  // the scale badge; the cards themselves carry the dashed warning outline.
  const overlapHud = el('div', { class: 'wb-overlap-hud hidden', 'aria-hidden': 'true' });
  const statsBar = el('div', { class: 'wb-stats' });
  // The inspector is a second view of the selection: a place to read what a
  // card is, what it points at, and how it is grouped without opening its
  // in-place editor. It holds no state of its own, so undo, saved views and
  // the canvas camera keep treating it as chrome.
  const inspectorId = `wb-dock-inspector-${++navBodySeq}`;
  const inspectorBody = el('div', { class: 'wb-inspector-body', tabindex: '-1' });
  const inspector = el('aside', {
    class: 'wb-inspector hidden',
    id: inspectorId,
    'aria-label': 'Selected card inspector',
  }, [
    panelHead({
      kicker: 'Inspector',
      grip: floatGrip('inspector'),
      controls: [
        panelPopOut('inspector', 'inspector'),
        panelPopIn('inspector', 'inspector'),
        panelButton({
          icon: 'hide',
          label: 'Close',
          title: 'Clear the selection and close the inspector',
          onclick: closeInspector,
        }),
      ],
    }),
    inspectorBody,
  ]);
  /* ── the right-edge dock ────────────────────────────────────────────────
   * The navigator and the inspector both want the canvas's right edge, so they
   * take turns in one dock: a rail of vertical tabs on the edge, and the panel
   * of whichever tab was chosen. One panel at a time, the dock as tall as its
   * content and centred on the edge, and the rail always there — which is how a
   * closed navigator stays one press away. The dock sits over the canvas rather
   * than beside it, so panning never costs a panel's width.
   */
  let inspectorShown = false;    // the inspector's card is open
  let inspectorHadCards = false; // the open panel was reading a card
  let inspectorMuted = false;    // shut by hand while the cards stay selected
  let inspectorPeekTimer = 0;    // the seconds a folded inspector stays open
  let inspectorPinned = false;   // opened by hand: the peek never folds it
  const navOpenInSettings = () => app.state.settings.worldbuild?.navigator !== false;
  // The two cards, top to bottom, in the order the reader left their grips. An
  // id the setting does not name keeps its declared place, so an older vault's
  // order can never lose a panel.
  const PANEL_IDS = ['navigator', 'inspector'];
  const dockOrder = () => {
    const saved = app.state.settings.worldbuild?.dockOrder;
    const list = Array.isArray(saved) ? [...new Set(saved.filter((id) => PANEL_IDS.includes(id)))] : [];
    for (const id of PANEL_IDS) if (!list.includes(id)) list.push(id);
    return list;
  };
  const navigatorDocked = () => document.body.classList.contains('nav-dock-drawer');

  /* ── the edge's panels, and where each one lives ────────────────────────
   * The navigator and the inspector are not tabs of one dock: each has its own
   * card on the canvas's right edge, its own fold handle and its own grip in the
   * vertical. Either can be open at once, and either can be popped out into a
   * card over the canvas; the one left behind keeps its rail on the edge, so a
   * popped-out panel is always one press from home. The table below is the
   * whole difference between the two — a third panel is one more entry.
   */
  // `data-card` is the card's own id, which the order is kept by; `data-panel`
  // below is the dock's, naming the panel it is showing, so it comes and goes
  // with the fold and cannot be the card's identity.
  const navCard = el('div', { class: 'wb-dock', dataset: { card: 'navigator' } });
  const inspectorCard = el('div', { class: 'wb-dock', dataset: { card: 'inspector' } });
  const stack = el('div', { class: 'wb-dock-stack' }, [navCard, inspectorCard]);
  const navDock = createDock({
    root: navCard,
    labels: [{ id: 'navigator', label: 'Navigator', title: 'Navigator — the whole canvas, with the part it is showing' }],
    panels: [navigator],
    variant: 'overlay',
    railSide: 'end',
    railLabel: 'Navigator',
    onChoose: () => toggleNavigatorCard(),
  });
  const inspectorDock = createDock({
    root: inspectorCard,
    labels: [{ id: 'inspector', label: 'Inspector', title: 'Inspector — the selected cards, their fields and their bonds' }],
    panels: [inspector],
    variant: 'overlay',
    railSide: 'end',
    railLabel: 'Inspector',
    onChoose: () => toggleInspectorCard(),
  });

  const EDGE = [
    { id: 'navigator', label: 'Navigator', card: navCard, dock: navDock, panel: navigator, body: navBody },
    { id: 'inspector', label: 'Inspector', card: inspectorCard, dock: inspectorDock, panel: inspector, body: inspectorBody },
  ];
  const panelOf = (id) => EDGE.find((entry) => entry.id === id);
  /** `drawer` holds the edge, `float` is a card over the canvas. */
  const placementOf = (id) => (app.state.settings.worldbuild?.[`${id}Dock`] === 'float' ? 'float' : 'drawer');
  const floatingPanels = () => EDGE.filter((entry) => placementOf(entry.id) === 'float');

  /** A floating card's head button: bring it home to the edge, open, focused. */
  function dockPanel(id) {
    const entry = panelOf(id);
    if (!entry) return;
    if (id === 'inspector') {
      inspectorMuted = false;
      inspectorPinned = true;
      app.updateSettings({ worldbuild: { inspectorDock: 'drawer' } });
      showInspector(true);
      syncDock();
    } else {
      app.updateSettings({ worldbuild: { navigator: true, navigatorDock: 'drawer' } });
      syncDock();
    }
    entry.body.focus({ preventScroll: true });
  }

  /** A popped-out panel's head button: send it off the edge, open, focused. */
  function popOutPanel(id) {
    const entry = panelOf(id);
    if (!entry) return;
    if (id === 'inspector') {
      inspectorMuted = false;
      inspectorPinned = true;
      inspectorHadCards = false;
      showInspector(true);
      // One write, like the navigator's: settings are persisted whole, and two
      // overlapping writes can land out of order.
      app.updateSettings({ worldbuild: { inspectorDock: 'float' } });
    } else {
      app.updateSettings({ worldbuild: { navigator: true, navigatorDock: 'float' } });
    }
    syncDock();
    entry.body.focus({ preventScroll: true });
  }

  /** The map's close button: off, and home to the edge so its rail can reopen it. */
  function closeNavigator() {
    app.updateSettings({ worldbuild: { navigator: false, navigatorDock: 'drawer' } });
    // The panel goes with it, so focus returns to the tab that reopens it.
    syncDock();
    navDock.tab('navigator')?.focus({ preventScroll: true });
  }

  /**
   * A panel's rail is its fold, or its way home. Popped out, a press docks it
   * back on the edge and opens it there; on the edge, a press folds it and
   * leaves the selection on the canvas, and the next press brings it back —
   * with nothing selected, it says what it would read. The inspector's × still
   * clears the selection.
   */
  function toggleNavigatorCard() {
    if (!navigatorDocked()) {
      app.updateSettings({ worldbuild: { navigator: true, navigatorDock: 'drawer' } });
      syncDock();
      navBody.focus({ preventScroll: true });
      return;
    }
    const open = navOpenInSettings() && !document.body.classList.contains('hide-canvas-navigator');
    app.updateSettings({ worldbuild: { navigator: !open, navigatorDock: 'drawer' } });
    syncDock();
    if (open) navDock.tab('navigator')?.focus({ preventScroll: true });
    else navBody.focus({ preventScroll: true });
  }

  function toggleInspectorCard() {
    if (placementOf('inspector') === 'float') {
      inspectorMuted = false;
      inspectorPinned = true;
      app.updateSettings({ worldbuild: { inspectorDock: 'drawer' } });
      showInspector(true);
      syncDock();
      inspectorBody.focus({ preventScroll: true });
      return;
    }
    if (inspectorShown) {
      inspectorMuted = true;
      showInspector(false);
      inspectorDock.tab('inspector')?.focus({ preventScroll: true });
      return;
    }
    inspectorMuted = false;
    // A fresh open, by hand: it stays until the reader folds it.
    inspectorPinned = true;
    inspectorHadCards = false;
    showInspector(true);
    renderInspector();
    inspectorBody.focus({ preventScroll: true });
  }

  /* ── where each card sits on the edge ───────────────────────────────────
   * A card's place is a fraction of the edge's height, so it keeps its spot
   * when the window changes: 0 is the top, 1 the bottom. Until a grip is
   * dragged, the two keep the centred pair they have always been. After that
   * each stays where it was left, and the layout moves them apart only when a
   * panel's own height would close the gap between them.
   */
  const EDGE_GAP = 12;   // clear space above and below a card
  const CARD_GAP = 10;   // and between the two
  // A capped inspector keeps its head and a couple of rows before it scrolls.
  const INSPECTOR_MIN = 140;
  const clampTo = (value, min, max) => Math.max(min, Math.min(max, value));

  /** The cards' saved fractions, or null while neither grip has been dragged. */
  const savedSlides = () => {
    const slides = app.state.settings.worldbuild?.dockSlides;
    if (!slides || typeof slides !== 'object') return null;
    const out = {};
    for (const { id } of EDGE) {
      const value = slides[id];
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      out[id] = value;
    }
    return out;
  };

  const topLimit = (card) => Math.max(EDGE_GAP, stack.clientHeight - card.offsetHeight - EDGE_GAP);

  function placeCard(card, top) {
    card.style.setProperty('--wb-top', `${Math.round(clampTo(top, EDGE_GAP, topLimit(card)))}px`);
  }

  /**
   * Lay wanted tops out top to bottom, a card's height and a gap apart, inside
   * the edge: wherever one lands the next starts below it, so no two cards can
   * overlap. A run taller than the edge moves up until it starts at the top.
   */
  function stackTops(items, height) {
    items.sort((a, b) => a.want - b.want);
    let cursor = EDGE_GAP;
    for (const item of items) {
      item.top = Math.max(item.want, cursor);
      cursor = item.top + item.height + CARD_GAP;
    }
    const overflow = cursor - CARD_GAP - (height - EDGE_GAP);
    if (overflow > 0) for (const item of items) item.top -= overflow;
    if (items.some((item) => item.top < EDGE_GAP)) {
      let top = EDGE_GAP;
      for (const item of items) {
        item.top = top;
        top += item.height + CARD_GAP;
      }
    }
    for (const item of items) item.top = clampTo(item.top, EDGE_GAP, Math.max(EDGE_GAP, height - item.height - EDGE_GAP));
    return items;
  }

  /**
   * The inspector gives way. When the two edge cards cannot both sit on the
   * edge, its card is capped to the room the navigator leaves and its own
   * content scrolls inside it, so the pair never lies over each other. A card
   * that fits keeps its natural height, and the cap is dropped as soon as the
   * edge has room again.
   */
  function fitInspector(height) {
    const entry = panelOf('inspector');
    if (!entry || !height) return;
    entry.card.style.removeProperty('max-height');
    const other = EDGE.find((panel) => panel.id !== 'inspector');
    const room = height - EDGE_GAP * 2 - CARD_GAP - (other ? other.card.offsetHeight : 0);
    if (entry.card.offsetHeight > room) {
      entry.card.style.maxHeight = `${Math.max(INSPECTOR_MIN, Math.round(room))}px`;
    }
  }

  /** Put the cards where they were left — or, never moved, as one centred pair. */
  function layoutCards() {
    const height = stack.clientHeight;
    if (!height || EDGE.some(({ card }) => card.classList.contains('is-moving'))) return;
    fitInspector(height);
    const cards = dockOrder()
      .map((id) => panelOf(id))
      .filter(Boolean)
      .map((entry) => ({ card: entry.card, height: entry.card.offsetHeight, want: 0 }));
    const saved = savedSlides();
    if (!saved) {
      const total = cards.reduce((sum, item) => sum + item.height, 0) + CARD_GAP * (cards.length - 1);
      let top = (height - total) / 2;
      for (const item of cards) {
        placeCard(item.card, top);
        top += item.height + CARD_GAP;
      }
      return;
    }
    for (const item of cards) item.want = saved[item.card.dataset.card] * height;
    stackTops(cards, height);
    for (const item of cards) placeCard(item.card, item.top);
  }

  /**
   * Each card's grip: it drags that card to any height along the edge, open or
   * folded. One card cannot cover another, so the layout slides the cards below
   * it farther down as it comes, and a card dragged past another's place simply
   * changes places with it; every card's place is kept in `worldbuild.dockSlides`.
   */
  function mountGrip(entry) {
    const { card, dock, label } = entry;
    const grip = el('div', {
      class: 'wb-dock-grip',
      role: 'button',
      tabindex: '0',
      'aria-label': `Move the ${label} panel`,
      title: `Drag the ${label} to any height on the edge`,
    }, [el('span', { class: 'wb-dock-grip-mark', 'aria-hidden': 'true', text: '⠿' })]);
    dock.rail.prepend(grip);
    let drag = null;

    /** Slide this card to a client height, laying the run out around it. */
    function slideTo(clientTop) {
      const height = stack.clientHeight;
      if (!height) return;
      const wanted = clientTop - stack.getBoundingClientRect().top;
      fitInspector(height);
      const items = EDGE.map((panel) => ({
        card: panel.card,
        height: panel.card.offsetHeight,
        want: panel.card.offsetTop,
      }));
      const mine = items.find((item) => item.card === card);
      mine.want = clampTo(wanted, EDGE_GAP, Math.max(EDGE_GAP, height - card.offsetHeight - EDGE_GAP));
      stackTops(items, height);
      for (const item of items) placeCard(item.card, item.top);
    }

    function saveSlides() {
      const height = stack.clientHeight || 1;
      const slides = {};
      for (const panel of EDGE) slides[panel.id] = Math.round((panel.card.offsetTop / height) * 10000) / 10000;
      app.updateSettings({ worldbuild: { dockSlides: slides } });
    }

    grip.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      grip.focus({ preventScroll: true });
      layoutCards();
      drag = { id: event.pointerId, grab: event.clientY - stack.getBoundingClientRect().top - card.offsetTop };
      // Capture trails the pointer; a browser that refuses it still gets the
      // grip's own moves, so the drag must not be abandoned.
      try { grip.setPointerCapture?.(event.pointerId); } catch { /* its own listeners follow */ }
      card.classList.add('is-moving');
      document.body.classList.add('resizing');
    });
    grip.addEventListener('pointermove', (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      slideTo(event.clientY - drag.grab);
    });
    const end = () => {
      if (!drag) return;
      drag = null;
      card.classList.remove('is-moving');
      document.body.classList.remove('resizing');
      saveSlides();
    };
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
    window.addEventListener('mouseup', end);
    // The same slide from the keyboard, with ArrowUp/ArrowDown.
    grip.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 48 : 16;
      const delta = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      layoutCards();
      slideTo(stack.getBoundingClientRect().top + card.offsetTop + delta);
      saveSlides();
    });
  }
  for (const entry of EDGE) mountGrip(entry);

  /* ── the floating card's place ──────────────────────────────────────────
   * A popped-out panel is a card over the canvas, and its head carries a grip:
   * drag it anywhere inside the canvas, or nudge it with the arrow keys. The
   * place is kept as fractions of the room the card has to move in, so the
   * window keeps it where it was left, and an untouched card keeps its own
   * corner — the navigator's bottom right, the inspector's top left.
   */
  const FLOAT_EDGE = 12;

  /**
   * The nearest way out of the other floating card's way: a card that would lie
   * over its neighbour slides along it instead, by whichever side is closest
   * while staying on the canvas. With two cards on a short window there may be
   * no clear place; then the card keeps the place it was given.
   */
  function keepClear(id, left, top, width, height) {
    const other = floatingPanels().find((entry) => entry.id !== id && !entry.panel.classList.contains('hidden'));
    if (!other) return { left, top };
    const stageBox = stage.getBoundingClientRect();
    const box = other.panel.getBoundingClientRect();
    const o = {
      left: box.left - stageBox.left,
      top: box.top - stageBox.top,
      right: box.right - stageBox.left,
      bottom: box.bottom - stageBox.top,
    };
    if (left >= o.right || left + width <= o.left || top >= o.bottom || top + height <= o.top) return { left, top };
    const maxLeft = Math.max(FLOAT_EDGE, stage.clientWidth - width - FLOAT_EDGE);
    const maxTop = Math.max(FLOAT_EDGE, stage.clientHeight - height - FLOAT_EDGE);
    const ways = [
      { left: o.left - width, top, d: Math.abs(left - (o.left - width)) },
      { left: o.right, top, d: Math.abs(left - o.right) },
      { left, top: o.top - height, d: Math.abs(top - (o.top - height)) },
      { left, top: o.bottom, d: Math.abs(top - o.bottom) },
    ].filter((way) => way.left >= FLOAT_EDGE && way.top >= FLOAT_EDGE && way.left <= maxLeft && way.top <= maxTop);
    if (!ways.length) return { left, top };
    ways.sort((a, b) => a.d - b.d);
    return { left: Math.round(ways[0].left), top: Math.round(ways[0].top) };
  }

  /** Where a popped-out card sits, from its saved fractions or its corner. */
  function placeFloat(id, clear = true) {
    const entry = panelOf(id);
    if (!entry || entry.panel.classList.contains('hidden') || entry.panel.classList.contains('is-moving')) return;
    if (!stage.clientWidth || !stage.clientHeight) return;
    const saved = app.state.settings.worldbuild?.floatPlaces?.[id];
    const travelX = Math.max(1, stage.clientWidth - entry.panel.offsetWidth - FLOAT_EDGE * 2);
    const travelY = Math.max(1, stage.clientHeight - entry.panel.offsetHeight - FLOAT_EDGE * 2);
    // Its own corner unless it has been dragged: the map takes the bottom
    // right, where it has always floated, and the inspector the top left — the
    // corner the map's drawer leaves free.
    const fx = saved ? clampTo(Number(saved.x) || 0, 0, 1) : (id === 'inspector' ? 0 : 1);
    const fy = saved ? clampTo(Number(saved.y) || 0, 0, 1) : (id === 'inspector' ? 0 : 1);
    const left = Math.round(FLOAT_EDGE + fx * travelX);
    const top = Math.round(FLOAT_EDGE + fy * travelY);
    const spot = clear
      ? keepClear(id, left, top, entry.panel.offsetWidth, entry.panel.offsetHeight)
      : { left, top };
    entry.panel.style.left = `${spot.left}px`;
    entry.panel.style.top = `${spot.top}px`;
    entry.panel.classList.add('is-placed');
  }

  /**
   * Place every floating card. All of them first take their own saved spot, then
   * the later ones give way to the earlier ones in a single pass: resolving one
   * at a time against a neighbour that still moves would leave the pair to
   * chase each other on every resize.
   */
  function placeFloats() {
    const cards = floatingPanels();
    for (const entry of cards) placeFloat(entry.id, false);
    for (const entry of cards.slice(1)) placeFloat(entry.id, true);
  }

  /** The grip a floating card carries: drag it, or move it with the arrows. */
  function floatGrip(id) {
    const grip = el('span', {
      class: 'wb-float-grip',
      role: 'button',
      tabindex: '0',
      'aria-label': `Move the floating ${id} card`,
      title: 'Drag the card anywhere on the canvas, or press the arrow keys',
      text: '⠿',
    });
    let drag = null;
    const node = () => panelOf(id)?.panel;

    function moveTo(card, left, top) {
      if (!card) return;
      const maxLeft = Math.max(FLOAT_EDGE, stage.clientWidth - card.offsetWidth - FLOAT_EDGE);
      const maxTop = Math.max(FLOAT_EDGE, stage.clientHeight - card.offsetHeight - FLOAT_EDGE);
      const spot = keepClear(
        id,
        Math.round(clampTo(left, FLOAT_EDGE, maxLeft)),
        Math.round(clampTo(top, FLOAT_EDGE, maxTop)),
        card.offsetWidth,
        card.offsetHeight,
      );
      card.style.left = `${spot.left}px`;
      card.style.top = `${spot.top}px`;
      card.classList.add('is-placed');
    }

    /**
     * Keep the card's place — but only for a card that is really this floating
     * panel, still on the page and on screen, and only when the caller knows it
     * was just moved. A place is written by a drag or an arrow-key nudge and by
     * nothing else: a press that never moved, or one whose panel has since been
     * rebuilt or docked, must not spend the reader's saved place on whatever
     * pixels the old card happened to carry.
     */
    function savePlace(card) {
      if (!card || !card.isConnected || card.classList.contains('hidden')) return;
      if (panelOf(id)?.panel !== card || placementOf(id) !== 'float') return;
      const box = card.getBoundingClientRect();
      const stageBox = stage.getBoundingClientRect();
      const travelX = Math.max(1, stage.clientWidth - card.offsetWidth - FLOAT_EDGE * 2);
      const travelY = Math.max(1, stage.clientHeight - card.offsetHeight - FLOAT_EDGE * 2);
      const share = (px, travel) => Math.round(clampTo((px - FLOAT_EDGE) / travel, 0, 1) * 10000) / 10000;
      app.updateSettings({
        worldbuild: {
          floatPlaces: {
            [id]: {
              x: share(box.left - stageBox.left, travelX),
              y: share(box.top - stageBox.top, travelY),
            },
          },
        },
      });
    }

    grip.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      grip.focus({ preventScroll: true });
      const card = node();
      if (!card) return;
      const box = card.getBoundingClientRect();
      drag = {
        id: event.pointerId,
        card,
        startX: event.clientX,
        startY: event.clientY,
        dx: event.clientX - box.left,
        dy: event.clientY - box.top,
        moved: false,
      };
      // Capture trails the pointer; a browser that refuses it still gets the
      // grip's own moves, so the drag must not be abandoned.
      try { grip.setPointerCapture?.(event.pointerId); } catch { /* its own listeners follow */ }
      card.classList.add('is-moving');
      document.body.classList.add('resizing');
    });
    grip.addEventListener('pointermove', (event) => {
      if (!drag || drag.id !== event.pointerId) return;
      // A press that never left its starting pixel is a click, not a drag: let
      // the jitter of a shaky hand pass without moving or saving anything.
      if (!drag.moved && Math.abs(event.clientX - drag.startX) < 2 && Math.abs(event.clientY - drag.startY) < 2) return;
      drag.moved = true;
      const box = stage.getBoundingClientRect();
      moveTo(drag.card, event.clientX - box.left - drag.dx, event.clientY - box.top - drag.dy);
    });
    const end = () => {
      if (!drag) return;
      const { card, moved } = drag;
      drag = null;
      card.classList.remove('is-moving');
      document.body.classList.remove('resizing');
      if (moved) savePlace(card);
    };
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);
    window.addEventListener('mouseup', end);
    grip.addEventListener('keydown', (event) => {
      const step = event.shiftKey ? 48 : 16;
      const delta = {
        ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step],
      }[event.key];
      if (!delta) return;
      event.preventDefault();
      event.stopPropagation();
      const card = node();
      if (!card) return;
      const left = card.offsetLeft;
      const top = card.offsetTop;
      moveTo(card, left + delta[0], top + delta[1]);
      // At the canvas's edge an arrow has nowhere to go; that is not a move.
      if (card.offsetLeft !== left || card.offsetTop !== top) savePlace(card);
    });
    return grip;
  }

  /* ── the drawer's width ─────────────────────────────────────────────────
   * The drawer is dragged by the grip on its inner edge and the width is
   * remembered in `worldbuild.navigatorWidth`: live while the pointer moves,
   * written once on release, and out of the undo stack — a width is not an edit
   * to the vault. The ceiling follows the window, because a narrow one has to
   * keep canvas beside the drawer.
   */
  const NAV_WIDTH_MIN = 160;
  const NAV_WIDTH_MAX = 420;
  const navWidth = () => {
    const width = Number(app.state.settings.worldbuild?.navigatorWidth);
    return Number.isFinite(width) && width > 0 ? width : 202;
  };
  /** Apply a drawer width where the CSS reads it, and say what it became. */
  function applyNavWidth(px) {
    const cap = Math.min(NAV_WIDTH_MAX, Math.max(NAV_WIDTH_MIN, Math.round(window.innerWidth * 0.6)));
    const width = Math.max(NAV_WIDTH_MIN, Math.min(cap, Math.round(px)));
    navCard.style.setProperty('--wb-nav-w', `${width}px`);
    navGrip.setAttribute('aria-valuenow', String(width));
    navGrip.setAttribute('aria-valuemax', String(cap));
    return width;
  }
  let navResize = null;
  navGrip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    navResize = { x: event.clientX, width: Math.round(navigator.getBoundingClientRect().width) || navWidth() };
    navGrip.setPointerCapture?.(event.pointerId);
    navGrip.classList.add('dragging');
    document.body.classList.add('resizing');
  });
  navGrip.addEventListener('pointermove', (event) => {
    if (!navResize) return;
    // The grip is on the panel's inner edge, so dragging left widens it.
    app.state.settings.worldbuild.navigatorWidth = applyNavWidth(navResize.width + (navResize.x - event.clientX));
  });
  const endNavResize = () => {
    if (!navResize) return;
    navResize = null;
    navGrip.classList.remove('dragging');
    document.body.classList.remove('resizing');
    app.persistSettings({ record: false });
  };
  navGrip.addEventListener('pointerup', endNavResize);
  navGrip.addEventListener('pointercancel', endNavResize);
  // Pointer capture keeps the drag on the grip, but a release outside the
  // window would otherwise leave it stuck, exactly as the splitters do.
  window.addEventListener('mouseup', endNavResize);
  // The ceiling follows the window, so a resize re-reads both the vault's width
  // and the room this window has for it.
  window.addEventListener('resize', () => {
    applyNavWidth(navWidth());
    placeFloats();
  });
  // The same width from the keyboard, for a grip that cannot be dragged.
  navGrip.addEventListener('keydown', (event) => {
    const step = event.shiftKey ? 48 : 16;
    const delta = event.key === 'ArrowLeft' ? step : event.key === 'ArrowRight' ? -step : 0;
    if (!delta) return;
    event.preventDefault();
    app.state.settings.worldbuild.navigatorWidth = applyNavWidth(navWidth() + delta);
    app.persistSettings({ record: false });
  });
  applyNavWidth(navWidth());

  /** Put one panel in its home: the slot on the edge, or a card on the stage. */
  function syncPanel(id, open) {
    const entry = panelOf(id);
    if (!entry) return;
    const floating = placementOf(id) === 'float';
    // One element, two homes: moving it keeps the map, its camera, its content
    // and its listeners.
    const home = floating ? stage : entry.dock.slot;
    if (entry.panel.parentElement !== home) home.append(entry.panel);
    entry.panel.classList.toggle('hidden', !open);
    // A floating panel keeps its rail at the rail's own width: opening the card
    // out on the stage must not swing an empty drawer open over it.
    entry.dock.show(floating ? null : (open ? id : null));
    // A docked panel is placed by the edge, not the stage: drop the floating
    // card's offsets or they would push the panel down inside its own slot.
    if (!floating) {
      entry.panel.classList.remove('is-placed');
      entry.panel.style.removeProperty('left');
      entry.panel.style.removeProperty('top');
    }
    // Popped out, the panel is its own card but its grip stays on the edge:
    // one press brings it home, and it can still be moved along the vertical.
    entry.card.classList.toggle('is-floating', floating);
    const tab = entry.dock.tab(id);
    if (tab) {
      tab.title = floating
        ? `Bring the popped-out ${id} back to the edge`
        : (open ? `Fold the ${id} to its grip` : `Open the ${id}`);
    }
  }

  /** Put every panel in its state and its place, and the cards in their order. */
  function syncDock() {
    // The width, the order and the places live in this vault's settings, which
    // finish loading after the canvas is built: re-read them whenever the
    // layout settles.
    applyNavWidth(navWidth());
    const ordered = dockOrder().map((id) => panelOf(id)).filter(Boolean);
    if (ordered.some((entry, index) => stack.children[index] !== entry.card)) {
      for (const entry of ordered) stack.append(entry.card);
    }
    // The map is open wherever it lives, unless the setting or the harness says
    // otherwise; a floating one used to ignore its switch entirely.
    const mapOpen = navOpenInSettings() && !document.body.classList.contains('hide-canvas-navigator');
    syncPanel('navigator', mapOpen);
    syncPanel('inspector', inspectorShown);
    stage.classList.toggle('is-two-floats', floatingPanels().length > 1);
    // A floating map stays clear of a panel that holds the edge: the inspector
    // takes the corner the card would otherwise sit in.
    stage.classList.toggle('is-inspector-edge', inspectorShown && placementOf('inspector') === 'drawer');
    layoutCards();
    placeFloats();
  }

  const workbench = el('div', { class: 'wb-workbench' }, [stage, stack]);
  // A card changes height when its panel folds open, when the inspector's
  // content grows or shrinks, and when the window changes the edge's height;
  // each re-places the run — and a floating card's corner — without disturbing
  // anything being dragged.
  const cardSizer = new ResizeObserver(() => {
    layoutCards();
    placeFloats();
  });
  cardSizer.observe(navCard);
  cardSizer.observe(inspectorCard);
  cardSizer.observe(stack);
  // Docking is chrome, not canvas state: where a panel sits takes effect at
  // once, with no rebuild of the vein. The open state lives on <body>
  // (applyLayout), so the panel watches it rather than every caller having to
  // remember to tell it.
  new MutationObserver(syncDock).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  syncDock();

  // The icon layer sits under the cards layer: at icon scale the cards layer
  // holds only group tabs, and a tab must stay clickable over an icon box.
  canvas.append(edgeSvg, iconLayer, cards, annotationsLayer, guides);
  // The navigator is not appended here: `syncDock` puts it in the dock or on the
  // stage, whichever its setting asks for.
  stage.append(canvas, marqueeBox, linkOverlay, lensLayer, overlapHud, zoomHud, zoomTip, liveRegion);
  // Canvas search: titles, types, fields, colours and group names in this
  // vein, with jump-to, highlight, select-all-matches and isolate.
  const searchInput = el('input', {
    class: 'wb-search-input', type: 'search', spellcheck: 'false', autocomplete: 'off',
    placeholder: 'Search titles, types, fields, colours, groups…',
    'aria-label': 'Search this canvas',
    oninput: () => runCanvasSearch(),
    onkeydown: (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        jumpToSearchMatch(searchCurrent + 1);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        clearCanvasSearch();
        searchBar.classList.add('hidden');
      }
    },
  });
  const searchCount = el('span', { class: 'wb-search-count', text: '' });
  const searchResults = el('div', { class: 'wb-search-results hidden', role: 'listbox', 'aria-label': 'Canvas search results' });
  const searchBar = el('div', { class: 'wb-search hidden' }, [
    searchInput,
    el('button', { class: 'btn btn-ghost btn-mini ui-icon-only', type: 'button', icon: 'previous', iconLabel: 'Previous', title: 'Previous match', onclick: () => jumpToSearchMatch(searchCurrent - 1) }),
    el('button', { class: 'btn btn-ghost btn-mini ui-icon-only', type: 'button', icon: 'next', iconLabel: 'Next', title: 'Next match', onclick: () => jumpToSearchMatch(searchCurrent + 1) }),
    searchCount,
    el('button', { class: 'btn btn-ghost btn-mini', type: 'button', text: 'Select all', title: 'Select every match', onclick: selectAllSearchMatches }),
    el('button', { class: 'btn btn-ghost btn-mini', type: 'button', text: 'Isolate', title: 'Dim everything outside the connected subgraph of the matches', onclick: isolateSearchMatches }),
    el('button', { class: 'btn btn-ghost btn-mini', type: 'button', text: 'Clear', title: 'Close canvas search and clear its matches', onclick: () => clearCanvasSearch() }),
    searchResults,
  ]);
  // Connector selection bar: batch routing/arrowheads, path tracing, and
  // clearing — shown while connectors are selected.
  const connectorLabel = el('span', { class: 'wb-connector-count', text: '' });
  const connectorBar = el('div', { class: 'wb-connector-bar hidden' }, [
    connectorLabel,
    el('button', { class: 'btn btn-ghost btn-mini', type: 'button', text: 'Elbow', title: 'Make the selected connectors right-angle elbows (or curves when all are elbows)', onclick: () => batchRouting('elbow') }),
    el('button', { class: 'btn btn-ghost btn-mini', type: 'button', text: 'Arrows', title: 'Toggle arrowheads on the selected connectors', onclick: () => batchRouting('arrows') }),
    el('button', { class: 'btn btn-ghost btn-mini', type: 'button', text: 'Trim', title: 'Cut off long selected wires at a diamond, or draw them full length again', onclick: () => batchRouting('cut') }),
    el('button', { class: 'btn btn-ghost btn-mini', type: 'button', text: 'Trace upstream', title: 'Select every card that feeds into the selected connectors, following the arrows backwards', onclick: () => traceSelectedConnectors('upstream') }),
    el('button', { class: 'btn btn-ghost btn-mini', type: 'button', text: 'Trace downstream', title: 'Select every card the selected connectors lead to, following the arrows forwards', onclick: () => traceSelectedConnectors('downstream') }),
    el('button', { class: 'btn btn-ghost btn-mini', type: 'button', text: 'Clear', title: 'Clear the connector selection', onclick: () => clearConnectorSelection() }),
  ]);
  // The set's own bar: the bulk actions a region pick exists for, each
  // carrying the count it would act on so a sweep can be steered without
  // opening the inspector.
  const selectionCount = el('span', { class: 'wb-selection-count', text: '' });
  const selectionGroupBtn = el('button', {
    class: 'btn btn-ghost btn-mini', type: 'button', text: 'Group',
    title: 'Box the selected cards into a new group, leaving them where they stand',
    onclick: () => groupSelected(),
  });
  const selectionPinBtn = el('button', {
    class: 'btn btn-ghost btn-mini', type: 'button', text: 'Pin',
    title: 'Pin the selected cards where they stand, so Arrange works around them',
    onclick: () => toggleSelectionPin(),
  });
  const selectionArrangeBtn = el('button', {
    class: 'btn btn-ghost btn-mini', type: 'button', text: 'Arrange ▾',
    'aria-haspopup': 'menu',
    'aria-expanded': 'false',
    title: 'Arrange just the selected cards — grid, rows, columns, cascade, layered or progression columns',
    onclick: (event) => openSelectionArrange(event.currentTarget),
  });
  const selectionRelateBtn = el('button', {
    class: 'btn btn-ghost btn-mini', type: 'button', text: 'Relate…',
    title: 'Relate every selected card to one target, with one kind',
    onclick: () => relateSelection(selectionRelateBtn),
  });
  const selectionDeleteBtn = el('button', {
    class: 'btn btn-ghost btn-mini', type: 'button', text: 'Delete',
    title: 'Delete the selected notes from this vein',
    onclick: () => void deleteSelectedNotes(),
  });
  const selectionBar = el('div', {
    class: 'wb-selection-bar hidden', role: 'toolbar', 'aria-label': 'Selection actions',
  }, [
    selectionCount,
    selectionGroupBtn,
    selectionPinBtn,
    selectionArrangeBtn,
    selectionRelateBtn,
    selectionDeleteBtn,
    el('button', {
      class: 'btn btn-ghost btn-mini', type: 'button', text: 'Clear',
      title: 'Clear the selection',
      onclick: () => closeInspector(),
    }),
  ]);

  root.append(toolbar, searchBar, connectorBar, selectionBar, workbench, statsBar);

  let model = null;
  let currentPath = null;
  // The text this canvas last put on screen. A save re-renders the vein, and
  // re-parsing our own edit would only throw the caret away.
  let lastText = null;
  let mounted = false;
  // Where the reader dragged each card, by note anchor. Absent means "the grid".
  // Anchor-keyed (rather than index-keyed) so inserting a note does not knock
  // every card below it off its place; renaming one forfeits its position,
  // the same bargain the section colours make.
  let positions = new Map();
  // The relationships asserted for this vein, keyed by anchor pair, the note
  // types keyed by anchor, the structured fields keyed by anchor, the groups
  // (id → {members, color}), and whether the vein is marked as a
  // worldbuilding graph — all from the saved record.
  let relations = {};
  // The sentence or citation each bond carries, by the same anchor pair. A
  // note explains a pair, so it is read from either end of the wire.
  let bondNotes = {};
  // Which cards are folded to their header, by anchor. A record may also
  // still carry the retired `links` part beside it; nothing reads it.
  let folded = {};
  // Display mode per card (`compact`/`thumbnail`; full is absence) and each
  // group's collapse to a summary card, by id.
  let cardModes = {};
  // Card heights: `fixed` (the vault default, an override when stored) or
  // `content`, which grows a full card to its prose instead of scrolling it.
  let cardSizes = {};
  // Dragged card sizes, by anchor: `{ width, height }` in canvas pixels.
  let cardDims = {};
  // The cards' stacking order, bottom to top, by anchor. A card this record
  // does not name sits above the ones it does, so a note added later arrives
  // visible.
  let stackOrder = [];
  // Cards lifted above their neighbours because the reader just clicked or
  // dragged them. Transient view state: it lasts this visit and is never
  // written to the vein.
  let raisedCards = new Map();
  let raiseClock = 0;
  // The vault's default card height last built with, so a change in Settings
  // rebuilds the canvas even though the vein's text did not change.
  let lastVaultCardSize = null;
  let collapsedGroups = {};
  // Canvas edit history, per vein within the open vault, so switching veins
  // keeps each one's steps while identical paths in different vaults stay
  // apart. It covers only what the canvas owns — positions, groups,
  // relationships and folds — and never joins the vein's own undo of its
  // markdown.
  const historyByPath = new Map();
  const HISTORY_LIMIT = 60;
  // Taken when a drag starts, pushed on release: a whole drag is one step.
  let dragSnapshot = null;
  let nodeTypes = {};
  let fieldValues = {};
  // A node's explicit colour, overriding its type's: set from the context
  // menu like a group's, and forgettable back to the type's colour.
  let nodeColors = {};
  // A node's embedded image, by vault-relative file reference (older
  // records may still hold a data URL inline) — drawn as a medium-sized
  // icon in its head. File contents are cached per path as they load.
  let nodeImages = {};
  const nodeImageCache = new Map();
  // Every image file this session has seen referenced: a replaced or removed
  // image's file is swept once no node — and no undo/redo snapshot — names
  // it any more, so undo still finds the file it restores.
  const seenNodeImageRefs = new Set();
  // Files attached to a node and the web URLs beside them, by anchor. The
  // files are references into `.macusanite/node-files/`; both are cleaned on
  // the way in, so a record cannot point at a foreign path or a non-web URL.
  let nodeResources = {};
  // Every attachment file this session has seen referenced: removing or
  // deleting a node sweeps the file once no record or snapshot names it.
  const seenAttachmentRefs = new Set();
  // Notes pinned in place: Arrange must work around them, though a pinned
  // note can still be dragged by hand. Pinning a group pins its frame, not
  // its cards — see `groupBox`.
  let pinned = {};
  // Nodes whose content is locked read-only: the markdown, type, fields,
  // colour and image cannot change, but the card can still be moved (when
  // not pinned) and linked. Group locks block movement as well.
  let nodeLocked = {};
  let groups = {};
  // Free-floating margin notes, keyed by annotation id and stored with the
  // vein — independent of the heading cards they sit beside.
  let annotations = {};
  // The fold state to restore when the Overview button is clicked again.
  // Transient and scoped to the current vein; normal canvas history remains
  // the durable record of each Overview toggle.
  let overviewFolded = null;
  let overviewButton = null;
  // Connector display: bezier wires by default, optionally right-angle
  // elbows, and optionally arrowheads showing each wire's direction.
  let routing = normalizeRouting(null);
  // Whether a drag pushes free cards out of its way instead of only warning
  // about the overlap. A per-vein preference, not a canvas undo step.
  let pushAside = false;
  let marked = false;
  // The relationship the next link from each card asserts, by note index.
  let linkKinds = new Map();
  // Which markdown table a Table card is showing, by anchor. A section may
  // hold several tables; this chooses one without moving or merging them.
  let tableSelection = new Map();
  let cardEls = [];
  // The level of detail each card element was built at (`full` or `icon`), so
  // the camera can tell a card that is already right from one to rebuild.
  let cardLods = [];
  // What each card measured the last time it was on screen. An offstage card
  // is out of the DOM, but its box still has to report its real size to the
  // edges and to the arrangement passes that ask about it.
  let cardWidths = [];
  let cardHeights = [];
  // The pending paint that mounts the cards in view and the one that paints
  // the camera. Visible pages use animation frames; hidden pages use timers so
  // scripted view changes still get applied while rAF is suspended.
  const windowFrame = { pending: false, frame: 0, timer: 0, callback: null };
  const viewFrame = { pending: false, frame: 0, timer: 0, callback: null };
  const scheduledPaints = new Set();

  function runScheduledPaint(job) {
    if (!job.pending) return;
    job.pending = false;
    job.frame = 0;
    job.timer = 0;
    scheduledPaints.delete(job);
    job.callback();
  }

  function queueScheduledPaint(job) {
    if (!job.pending) return;
    if (document.hidden) {
      if (job.frame) cancelAnimationFrame(job.frame);
      job.frame = 0;
      if (!job.timer) job.timer = setTimeout(() => runScheduledPaint(job), 16);
      return;
    }
    if (job.timer) clearTimeout(job.timer);
    job.timer = 0;
    if (!job.frame) job.frame = requestAnimationFrame(() => runScheduledPaint(job));
  }

  // A queued rAF can be suspended if the tab is backgrounded after scheduling;
  // move that work to a timer, and restore frame scheduling when it is visible.
  document.addEventListener('visibilitychange', () => {
    scheduledPaints.forEach(queueScheduledPaint);
  });

  function schedulePaint(job, callback) {
    if (job.pending) return;
    job.pending = true;
    job.callback = callback;
    scheduledPaints.add(job);
    queueScheduledPaint(job);
  }
  // The camera as last painted, so a repaint of the same view is recognised.
  let lastAppliedView = '';
  // Whether the wires were last drawn at the icon level, so the crossing into
  // and out of it redraws them once.
  let wasIcon = false;
  // True while the card window is being mounted. Mounting a big card can resize
  // the canvas, and a resize repaints the camera; that repaint must not start
  // another window pass, or the two would keep waking each other.
  let syncingCards = false;
  // Watchers on content-sized cards: their height follows their prose (and
  // any image or diagram inside it), so connectors and the canvas keep up.
  let contentObservers = [];
  let layout = { cols: 1, top: PAD };
  let dragging = null;
  // A card being resized from its corner: its starting box and the point the
  // drag began at, in canvas pixels.
  let resizing = null;
  // The group a dragged card would join if released where it is — lit while
  // the card is over its box, null the rest of the time.
  let dropTargetId = null;
  let edgeFrame = 0;
  // Nodes picked with Ctrl+click or a Shift+drag marquee, by anchor.
  // Transient UI state: they can be grouped, moved together, fitted,
  // aligned, and distributed.
  let selected = new Set();
  // Coalesce inspector refreshes while a selected card is being edited. The
  // card rebuilds already refresh it once; prose typing would otherwise clear
  // and rebuild the panel on every keystroke.
  let inspectorTimer = 0;
  // An in-progress marquee: screen start, the selection to start from, and
  // whether it has grown past a click.
  let marquee = null;
  // A marquee changes the count on every frame, so it stays quiet and says
  // the result once, when the gesture ends.
  let selectionQuiet = false;
  let selectMenuEl = null;
  let arrangeMenuEl = null;
  // The quick-add palette's dropdown: the toolbar's way to add a blank note or
  // a card seeded from one of the vault's presets.
  let addMenuEl = null;
  // Canvas search state: matches, the current jump target, and — while
  // isolated — the connected subgraph kept bright.
  let searchMatches = [];
  let searchCurrent = -1;
  let isolatedAnchors = null;
  // Named lenses for this vein, loaded from its canvas record.
  let savedViews = [];
  // Connectors picked on the canvas, by connector key. Transient, like
  // card selection: they batch routing/arrowheads and seed path tracing.
  let selectedEdges = new Set();
  // The relationship lens around the current selection, recomputed whenever
  // the selection or the canvas record changes, and read by the edge painter.
  let lensState = null;
  // The kind words the lens draws in stage pixels, with their canvas points.
  let lensChips = [];
  // How each drawn wire was laid out, so a marquee can tell which connectors
  // its rectangle crosses. Rebuilt with every redraw.
  let connectorCurves = [];
  let arrangeButton = null;
  let menuEl = null;
  let submenuEl = null;
  // The viewport's view of the canvas: a translate in px and a zoom scale.
  // Transient — saved card positions live in canvas coordinates, so zooming
  // never touches them. A new vein (or tidying the grid) starts at 1:1.
  let view = { x: 0, y: 0, s: 1 };
  let panning = null;
  // A press on a link dot, waiting to become a forge drag. Until it moves, a
  // release selects the endpoint instead.
  let linkPress = null;
  // A drag from a link dot: its source endpoint, the dotted preview, and the
  // endpoint currently lit as the drop target. One pointer gesture, no step
  // until a relationship is chosen.
  let linkDrag = null;
  // The scale badge's hide timer; each wheel tick restarts it.
  let zoomHudTimer = 0;

  /** True when the canvas is scaled below legible, editable card content. */
  function isOverviewZoom() {
    return zoomMode(view.s).overview;
  }

  /** True when an annotation is below its editing floor and drags as a whole. */
  function isAnnotationDragZoom() {
    return zoomMode(view.s).annotationDrag;
  }

  /* ------------------------------------------------------------ content -- */

  /** The vein's text as the reader currently holds it (an unsaved draft wins). */
  function sourceText(doc) {
    const draft = app.state.draft;
    return typeof draft === 'string' && draft ? draft : (doc.text ?? '');
  }

  function render(doc) {
    if (!doc) {
      // Leaving the mode must not leave a floating menu behind over it.
      cancelLinkDrag();
      clearTimeout(zoomHudTimer);
      zoomHudTimer = 0;
      clearTimeout(inspectorTimer);
      inspectorTimer = 0;
      showInspector(false);
      clear(inspectorBody);
      zoomHud.classList.remove('is-visible');
      clearOverlapUi();
      closeMenu();
      closeMoreMenu({ returnFocus: false });
      closeSelectMenu();
      closeArrangeMenu();
      closeAddMenu({ returnFocus: false });
      mounted = false;
      model = null;
      currentPath = null;
      lastText = null;
      savedViews = [];
      for (const observer of contentObservers) observer.disconnect();
      contentObservers = [];
      clear(toolbar);
      clear(statsBar);
      clear(cards);
      clear(iconLayer);
      cardEls = [];
      cardLods = [];
      cardWidths = [];
      cardHeights = [];
      clear(annotationsLayer);
      return;
    }

    const text = sourceText(doc);
    const vaultSize = vaultCardSize();
    if (mounted && currentPath === doc.path && text === lastText && vaultSize === lastVaultCardSize) return;
    lastVaultCardSize = vaultSize;

    if (currentPath !== doc.path) {
      overviewFolded = null;
      selected = new Set();
      raisedCards = new Map();
      raiseClock = 0;
      searchMatches = [];
      searchCurrent = -1;
      isolatedAnchors = null;
      searchInput.value = '';
      tableSelection = new Map();
      // Each visit re-arms the once-ever object-map check; the reader's closed
      // notes still decide whether it opens, so Settings → Reset tutorials can
      // bring the note back on the next visit without reviving it mid-pan.
      zoomTipState = 'unasked';
    }
    if (currentPath === doc.path && lastText !== null && text !== lastText) overviewFolded = null;
    currentPath = doc.path;
    lastText = text;
    model = parseNotes(text);
    const record = app.worldRecord?.(doc.path) ?? null;
    marked = Boolean(record?.marked);
    savedViews = cleanSavedViews(record?.savedViews);
    positions = new Map(Object.entries(record?.positions ?? {}));
    relations = record?.relations ?? {};
    bondNotes = cleanBondNotes(record?.bondNotes);
    folded = record?.folded ?? {};
    cardModes = cleanCardModes(record?.cardModes);
    cardSizes = cleanCardSizes(record?.cardSizes);
    cardDims = cleanCardDims(record?.cardDims);
    stackOrder = cleanStackOrder(record?.stack);
    collapsedGroups = cleanCollapsedGroups(record?.collapsedGroups);
        nodeTypes = record?.types ?? {};
    fieldValues = record?.fields ?? {};
    nodeColors = record?.colors ?? {};
    nodeImages = record?.images ?? {};
    for (const ref of Object.values(nodeImages)) seenNodeImageRefs.add(ref);
    nodeResources = cleanNodeResources(record?.resources);
    for (const entry of Object.values(nodeResources)) {
      for (const file of entry.files ?? []) seenAttachmentRefs.add(file.ref);
    }
    pinned = record?.pinned ?? {};
    nodeLocked = record?.locked ?? {};
    groups = record?.groups ?? {};
    annotations = cleanAnnotations(record?.annotations);
    routing = normalizeRouting(record?.routing);
    pushAside = record?.pushAside === true;
    // The saved view: the canvas point in the viewport's top-left corner at
    // the zoom it was left at, so the graph reopens exactly as it was left.
    view = viewOfAnchor(record?.view) ?? { x: 0, y: 0, s: 1 };
    linkKinds = new Map();
    const migratedTables = migrateTableFields();
    mounted = true;
    build();
    // Cards are measured now, so a pin that predates stored frames can take
    // the rectangle it would have been given when it was first pinned.
    if (backfillPinnedGroupFrames()) drawEdges();
    if (migratedTables) commit();
  }

  /**
   * A group pinned before frames were stored has no rectangle, so it would
   * hug its cards instead of holding a boundary. Once the cards are measured,
   * take the frame that pin would have captured and save it. No card moves and
   * no undo step appears: only the bookkeeping gains the missing rectangle.
   */
  function backfillPinnedGroupFrames() {
    if (!currentPath) return false;
    const { groups: next, changed } = capturePinnedGroupFrames(groups, groupHull);
    if (!changed) return false;
    groups = app.saveWorldGroups(currentPath, next) ?? next;
    return true;
  }

  /**
   * Old records kept a second copy of a table as JSON. Markdown is the source
   * of truth now: keep that copy only long enough to seed a legacy table that
   * has no markdown yet, then remove it. A locked card is left alone until it
   * can be written safely.
   */
  function migrateTableFields() {
    if (!model || !currentPath) return false;
    let changed = false;
    for (const [index, note] of (model.notes ?? []).entries()) {
      const stored = nodeFieldOf(fieldValues, note.anchor, 'table');
      if (!stored) continue;
      if (isContentLocked(note.anchor)) continue;
      if (nodeTypeOf(nodeTypes, note.anchor).id === 'table' && !markdownTables(note.body).length) {
        const body = syncTableMarkdown(note.body, normalizeTable(stored), 0);
        if (body !== note.body) {
          model = updateNote(model, index, { body });
          changed = true;
        }
      }
      fieldValues = app.dropWorldNodeField?.(currentPath, note.anchor, 'table') ?? fieldValues;
    }
    return changed;
  }

  function build() {
    renderToolbar();
    for (const observer of contentObservers) observer.disconnect();
    contentObservers = [];
    resetCardWindow();

    const notes = model.notes ?? [];
    const cols = Math.max(1, Math.min(3, Math.ceil(Math.sqrt(Math.max(1, notes.length)))));
    layout = { cols, top: model.intro ? PAD + INTRO_H + GAP_Y : PAD };

    if (model.intro) cards.append(buildIntro());

    // Only the cards the camera can see become elements: the rest are built as
    // the view reaches them, and an offstage card is not in the DOM at all.
    syncCardWindow();

    if (!notes.length) cards.append(emptyState());
    clear(annotationsLayer);
    Object.values(annotations).forEach((annotation) => annotationsLayer.append(buildAnnotation(annotation)));
    sizeCanvas();
    // The lens reads the rebuilt cards and groups; the edges it paints are
    // drawn immediately below, so this pass does not need its own redraw.
    syncLens({ redraw: false });
    drawEdges();
    renderStats();
    renderInspector();
    syncZoomInteraction();
  }

  function commit() {
    if (!model) return;
    const text = serializeNotes(model);
    lastText = text;
    app.setDraft(text);
    drawEdges();
    renderStats();
  }

  /* ---------------------------------------------------- low-zoom detail -- */

  /** Empty both card layers and forget what had been built, before a rebuild. */
  function resetCardWindow() {
    clear(cards);
    clear(iconLayer);
    cardEls = [];
    cardLods = [];
    cardWidths = [];
    cardHeights = [];
  }

  /**
   * The canvas rectangle the camera shows, grown by half a viewport on each
   * side: a card just outside the stage is built before it can be seen, so a
   * pan never catches a blank patch.
   */
  function visibleCanvasBox() {
    const vpW = stage.clientWidth || 0;
    const vpH = stage.clientHeight || 0;
    const padX = (vpW * 0.5) / view.s;
    const padY = (vpH * 0.5) / view.s;
    return {
      x: -view.x / view.s - padX,
      y: -view.y / view.s - padY,
      right: (vpW - view.x) / view.s + padX,
      bottom: (vpH - view.y) / view.s + padY,
    };
  }

  /** `icon` below the icon handoff, `full` above it. */
  function cardLodNow() {
    return zoomMode(view.s).icon ? 'icon' : 'full';
  }

  // How many new cards one frame may build. A full card carries a head, its
  // fields and its prose; sixty of them is under a frame's worth of work at
  // icon size, and the rest of the screen fills in on the frames after.
  const MOUNT_BUDGET = 60;

  /** A card at the level of detail this zoom calls for, built once and cached. */
  function ensureCardEl(index, lod) {
    const note = model?.notes?.[index];
    if (!note) return null;
    if (cardEls[index] && cardLods[index] === lod) return cardEls[index];
    // Crossing the icon handoff changes what a card is made of, so the old
    // element is dropped rather than patched into the new shape.
    cardEls[index]?.remove();
    const card = lod === 'icon' ? buildIconCard(note, index) : buildCard(note, index);
    cardEls[index] = card;
    cardLods[index] = lod;
    return card;
  }

  /**
   * Mount every card the camera can see and unmount the ones it cannot. This is
   * the whole of the low-zoom level of detail: the canvas holds a screen's
   * worth of cards at any distance, and below the icon handoff each of those is
   * one icon box instead of a card full of head, fields, prose and controls.
   */
  function syncCardWindow() {
    if (!model || !mounted || syncingCards) return;
    syncingCards = true;
    try {
      const lod = cardLodNow();
      const box = visibleCanvasBox();
      const layer = lod === 'icon' ? iconLayer : cards;
      // A card is mounted before it is seen and only let go well after it has
      // left: the slack between the two keeps a camera resting on the edge from
      // mounting and unmounting the same card every frame.
      const slackX = (stage.clientWidth || 0) / view.s / 2;
      const slackY = (stage.clientHeight || 0) / view.s / 2;
      const mounted2 = [];
      const changed = [];
      let built = 0;
      let deferred = 0;
      (model.notes ?? []).forEach((note, index) => {
        const rect = rectOf(index);
        const seen = !isGroupHidden(note.anchor)
          && rect.x + rect.width >= box.x - slackX && rect.x <= box.right + slackX
          && rect.y + rect.height >= box.y - slackY && rect.y <= box.bottom + slackY;
        const card = cardEls[index];
        if (!seen) {
          if (card?.isConnected) card.remove();
          return;
        }
        const fresh = !card || cardLods[index] !== lod;
        // A frame builds only so many new cards: zooming out over a big graph
        // fills it in over a few frames instead of stopping the world to build
        // a thousand cards at once.
        if (fresh && built >= MOUNT_BUDGET) {
          deferred += 1;
          return;
        }
        const el2 = fresh ? ensureCardEl(index, lod) : card;
        if (!el2) return;
        if (fresh) built += 1;
        if (el2.parentElement !== layer) layer.append(el2);
        if (fresh) changed.push(index);
        mounted2.push(index);
      });
      // Measure what was just mounted in one layout pass, so an offstage card
      // reports the size it last had and the edges keep meeting the right edge.
      for (const index of mounted2) {
        const card = cardEls[index];
        if (!card) continue;
        if (card.offsetWidth) cardWidths[index] = card.offsetWidth;
        if (card.offsetHeight) cardHeights[index] = card.offsetHeight;
      }
      // Only cards that arrived this pass need their place in the stack and
      // their mode classes painted; the rest were painted when they mounted.
      if (changed.length) {
        applyCardStack(changed);
        applyCardModes(changed);
      }
      // Cards held back for this frame arrive on the next one.
      if (deferred) scheduleCardWindow();
    } finally {
      syncingCards = false;
    }
  }

  /** Mount the cards in view once per visible frame, or by timer in a hidden tab. */
  function scheduleCardWindow() {
    schedulePaint(windowFrame, syncCardWindow);
  }

  /* ------------------------------------------------------------ toolbar -- */

  /**
   * The canvas toolbar keeps only what a canvas is used for minute to minute:
   * undo/redo, a new note, arrange, overview, card shapes, fit, search, save.
   * Everything rarer — history, health, routing, quick select, legend, export,
   * the markdown source — lives in one More menu, so the canvas gets the row
   * back instead of spending it on a second line of buttons. The gesture tour
   * that used to sit here is on the title's tooltip and in Canvas gestures.
   */
  function renderToolbar() {
    moreButton = el('button', {
      class: 'btn btn-ghost btn-mini', type: 'button', text: 'More ▾',
      'data-more-toggle': '',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      title: 'More canvas actions — history, health, routing, quick select, legend, export, the markdown source',
      onclick: (event) => toggleMoreMenu(event.currentTarget),
    });
    clear(toolbar).append(
      el('div', {
        class: 'wb-title',
        title: 'Each card is a heading of this vein — typing here edits the markdown. Shift+drag on the background to box-select, Ctrl+click to pick.',
      }, [
        el('span', { class: 'wb-dot' }),
        el('strong', { text: 'Worldbuilding' }),
      ]),
      el('div', { class: 'spacer' }),
      undoBtn,
      redoBtn,
      historyBtn,
      el('button', {
        class: 'btn btn-ghost btn-mini', type: 'button', text: '+ Add ▾',
        'data-add-toggle': '',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        title: 'Add a card — a blank note, or a Person, Place, Scene or Faction preset',
        onclick: (event) => toggleAddMenu(event.currentTarget),
      }),
      el('button', {
        class: 'btn btn-ghost btn-mini', type: 'button', text: 'Arrange ▾',
        'data-arrange-toggle': '',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        title: 'Arrange the selection, a group, a connected component, or one type — grid, rows, columns, cascade, layered, or progression columns. Pinned and locked cards stay put.',
        onclick: (event) => toggleArrangeMenu(event.currentTarget),
      }),
      el('button', {
        class: `btn btn-ghost btn-mini wb-push-aside${pushAside ? ' is-active' : ''}`,
        type: 'button',
        text: 'Push aside',
        'data-push-aside': '',
        'aria-pressed': String(pushAside),
        title: pushAside
          ? 'Push-aside is on — dragging moves free cards out of the way; pinned and locked cards stay put'
          : 'Push free cards out of the way while dragging; pinned and locked cards stay put',
        onclick: togglePushAside,
      }),
      (overviewButton = el('button', {
        class: 'btn btn-ghost btn-mini', type: 'button', text: 'Overview',
        title: overviewFolded
          ? 'Restore the folding state from before Overview'
          : 'Fold every card and link section, then zoom to fit — click again to restore the previous folding state',
        onclick: overview,
      })),
      el('button', {
        class: 'btn btn-ghost btn-mini', type: 'button', text: 'Cards ▾',
        'data-cards-toggle': '',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        title: 'Card display modes and heights for the selection — full, compact, thumbnail, fixed or content height',
        onclick: (event) => toggleCardsMenu(event.currentTarget),
      }),
      el('button', {
        class: 'btn btn-ghost btn-mini', type: 'button', text: 'Fit',
        title: 'Zoom to fit every card on screen — no more hunting for edges off-screen',
        onclick: zoomToFit,
      }),
      el('button', {
        class: 'btn btn-ghost btn-mini', type: 'button', text: 'Search',
        title: 'Search this canvas — titles, types, fields, colours and group names',
        onclick: () => toggleSearchBar(),
      }),
      el('button', {
        class: 'btn btn-ghost btn-mini', type: 'button', text: 'Views ▾',
        'data-views-toggle': '',
        'aria-haspopup': 'dialog',
        'aria-expanded': 'false',
        title: 'Saved canvas views — switch a lens, or save the current filter, isolation, collapsed groups and camera',
        onclick: (event) => toggleViewsMenu(event.currentTarget),
      }),
      moreButton,
      el('button', {
        class: 'btn btn-primary btn-mini save-button', type: 'button', text: 'Save',
        title: 'Save this vein (Ctrl+S)',
        onclick: () => app.saveCurrent(),
      }),
    );
    syncHistoryButtons();
    syncSelectionUi();
    drawNavigatorMap();
  }

  /* ------------------------------------------------------------ more menu -- */

  let moreMenuEl = null;
  let moreButton = null;

  /** Whether a More-menu toggle is currently on. */
  function moreState(kind) {
    if (kind === 'marked') return marked;
    if (kind === 'pushAside') return pushAside;
    return Boolean(routing[kind]);
  }

  /** One More-menu row: a tick box, then the label. */
  function moreItem(label, title, action, { kind = null, disabled = false, attrs = {} } = {}) {
    const on = kind ? moreState(kind) : false;
    return el('button', {
      class: `wb-menu-item wb-submenu-choice${on ? ' is-current' : ''}`,
      type: 'button',
      title,
      disabled,
      onclick: action,
      ...attrs,
    }, [
      el('span', {
        class: 'wb-menu-check',
        text: on ? '✓' : '',
        ...(kind ? { 'data-more-check': kind } : {}),
      }),
      el('span', { class: 'wb-submenu-choice-label', text: label }),
    ]);
  }

  /** Close the More menu, then open one of the anchored dropdowns from it. */
  function openFromMore(open) {
    const anchor = moreButton;
    closeMoreMenu({ returnFocus: false });
    if (!anchor?.isConnected) return;
    open(anchor);
    // The popup now on screen is not the More menu, so the button must not
    // claim its own menu is expanded while it is up.
    anchor.setAttribute('aria-expanded', 'false');
  }

  function moreMenuRows() {
    const fit = selectionFitBounds();
    return [
      el('div', { class: 'wb-menu-label', text: 'Canvas' }),
      moreItem('History…', 'Browse this vein’s canvas history — undo or redo several steps at once', () => openFromMore(toggleHistory)),
      moreItem('Health…', 'Cards with nothing connected to them, and groups too thin to mean anything', () => openFromMore(toggleHealth)),
      moreItem('Quick select…', 'Connected, ancestors, descendants, same type or colour, group members, pinned, locked, untyped, imageless', () => openFromMore(toggleSelectMenu)),
      moreItem('Fit selection', fitSelectionTitle(fit), () => {
        closeMoreMenu({ returnFocus: false });
        zoomToFitSelection();
      }, { disabled: !fit, attrs: { 'data-fit-selection': '' } }),
      moreItem('Push overlaps aside', 'While dragging, move free cards out of the way; pinned and locked cards stay put', () => togglePushAside(), { kind: 'pushAside' }),
      el('div', { class: 'wb-menu-label', text: 'This vein' }),
      moreItem(marked ? 'Unmark Worldbuilding' : 'Mark as Worldbuilding', marked
        ? 'This vein opens as a worldbuilding graph — unmarking keeps the layout and relationships'
        : 'Mark this vein as Worldbuilding: it will open as a graph, with these card positions', () => {
        closeMoreMenu({ returnFocus: false });
        toggleMark();
      }, { kind: 'marked' }),
      moreItem('Add annotation…', 'Add a free-floating margin note — not tied to a heading', () => {
        closeMoreMenu({ returnFocus: false });
        addAnnotation();
      }),
      moreItem('Edit markdown source', 'Edit this vein as markdown text instead of cards', () => {
        closeMoreMenu({ returnFocus: false });
        app.setMode('edit');
      }),
      el('div', { class: 'wb-menu-label', text: 'Connectors' }),
      moreItem('Elbow routing', 'Route connectors as right-angle elbows instead of curves — applies to the selected connectors when any are selected', () => toggleRouting('elbow'), { kind: 'elbow' }),
      moreItem('Arrowheads', 'Show arrowheads on connectors — applies to the selected connectors when any are selected', () => toggleRouting('arrows'), { kind: 'arrows' }),
      moreItem('Trim long wires', 'Cut off wires longer than a screen at a diamond, instead of drawing them full length', () => toggleRouting('cut'), { kind: 'cut' }),
      el('div', { class: 'wb-menu-label', text: 'Help and output' }),
      moreItem('Legend…', 'What the lines, colours and icons mean', () => openFromMore(toggleLegend)),
      moreItem('Export…', 'Export this canvas as a standalone SVG, a PNG image, or Mermaid markdown', () => openFromMore(toggleExportMenu)),
      moreItem('Canvas gestures…', 'Selecting, grouping, renaming, cycling bonds and Fold', () => openFromMore(toggleHelp)),
    ];
  }

  function positionMoreMenu(button) {
    if (!moreMenuEl) return;
    const rect = button.getBoundingClientRect();
    const width = moreMenuEl.offsetWidth;
    moreMenuEl.style.left = `${Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8))}px`;
    moreMenuEl.style.top = `${rect.bottom + 6}px`;
    moreMenuEl.style.maxHeight = `${Math.max(160, window.innerHeight - rect.bottom - 14)}px`;
  }

  function moreEscape(event) {
    if (event.key !== 'Escape' || !moreMenuEl) return;
    event.stopPropagation();
    closeMoreMenu({ returnFocus: true });
  }

  /** Close the More menu; a keyboard dismissal or choice hands focus back. */
  function closeMoreMenu({ returnFocus = 'auto' } = {}) {
    if (!moreMenuEl) return;
    const trigger = moreMenuEl._trigger ?? null;
    const hadFocus = moreMenuEl.contains(document.activeElement);
    if (moreMenuEl._dismiss) document.removeEventListener('pointerdown', moreMenuEl._dismiss, true);
    document.removeEventListener('keydown', moreEscape);
    closeSubmenu();
    moreMenuEl.remove();
    moreMenuEl = null;
    toolbar.querySelector('[data-more-toggle]')?.setAttribute('aria-expanded', 'false');
    if (returnFocus === true || (returnFocus === 'auto' && hadFocus)) focusMenuTrigger(trigger);
  }

  function toggleMoreMenu(button) {
    if (moreMenuEl) {
      closeMoreMenu();
      return;
    }
    // Any other dropdown gives way to this one.
    closeMenu({ returnFocus: false });
    closeCardsMenu({ returnFocus: false });
    closeSelectMenu({ returnFocus: false });
    closeArrangeMenu({ returnFocus: false });
    moreButton = button;
    moreMenuEl = el('div', { class: 'wb-menu wb-more-menu', role: 'menu', 'aria-label': 'More canvas actions' }, moreMenuRows());
    moreMenuEl._trigger = button;
    document.body.append(moreMenuEl);
    button.setAttribute('aria-expanded', 'true');
    positionMoreMenu(button);
    const dismiss = (event) => {
      if (!moreMenuEl?.contains(event.target) && event.target !== button) closeMoreMenu({ returnFocus: false });
    };
    moreMenuEl.addEventListener('pointerdown', (event) => event.stopPropagation());
    moreMenuEl._dismiss = dismiss;
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', moreEscape);
    focusMenuStart(moreMenuEl);
  }

  /** Ring the toggle rows the More menu is showing, after one changes. */
  function syncMoreChecks() {
    if (!moreMenuEl) return;
    for (const node of moreMenuEl.querySelectorAll('[data-more-check]')) {
      const on = moreState(node.dataset.moreCheck);
      node.textContent = on ? '✓' : '';
      node.closest('.wb-menu-item')?.classList.toggle('is-current', on);
    }
  }

  /** Mark or unmark this vein; the head chip follows via a re-render. */
  function toggleMark() {
    if (!currentPath) return;
    marked = !marked;
    app.markWorld(currentPath, marked);
    renderToolbar();
    app.setMode(app.state.ui.mode);
    app.toast(marked ? 'Marked as Worldbuilding — it opens as a graph' : 'Unmarked', 'ok', 1800);
  }

  /** Turn live push-aside on or off for this vein; the choice survives reopen. */
  function togglePushAside() {
    if (!currentPath) return;
    pushAside = !pushAside;
    app.saveWorldPushAside?.(currentPath, pushAside);
    const button = toolbar.querySelector('[data-push-aside]');
    button?.classList.toggle('is-active', pushAside);
    button?.setAttribute('aria-pressed', String(pushAside));
    if (button) {
      button.title = pushAside
        ? 'Push-aside is on — dragging moves free cards out of the way; pinned and locked cards stay put'
        : 'Push free cards out of the way while dragging; pinned and locked cards stay put';
    }
    syncMoreChecks();
    app.toast(
      pushAside
        ? 'Push-aside on — dragging moves free cards out of the way; pinned and locked cards stay put'
        : 'Push-aside off — overlaps are warned, not moved',
      'ok',
      2200,
    );
  }

  /** Toggle a connector display preference, keeping it with this vein. */
  function toggleRouting(kind) {
    if (!currentPath) return;
    if (selectedEdges.size) {
      batchRouting(kind);
      return;
    }
    routing = normalizeRouting({ ...routing, [kind]: !routing[kind] });
    app.saveWorldRouting?.(currentPath, routing);
    syncMoreChecks();
    drawEdges();
  }

  /**
   * Batch routing/arrowheads over the selected connectors: when every one
   * already has it on, they all go off; otherwise they all go on. Each
   * connector keeps its own override beside the vein default, so clearing
   * a selection never loses what was set.
   */
  function batchRouting(kind) {
    if (!currentPath || !selectedEdges.size) return;
    const keys = [...selectedEdges];
    const allOn = keys.every((key) => effectiveRouting(routing, key)[kind]);
    const next = !allOn;
    const edges = { ...(routing.edges ?? {}) };
    for (const key of keys) {
      edges[key] = { ...(edges[key] ?? {}), [kind]: next };
    }
    routing = normalizeRouting({ ...routing, edges });
    app.saveWorldRouting?.(currentPath, routing);
    drawEdges();
    const what = kind === 'elbow'
      ? (next ? 'elbows' : 'curves')
      : kind === 'cut'
        ? (next ? 'cut off at a diamond' : 'drawn full length')
        : (next ? 'arrows on' : 'arrows off');
    app.toast(`${keys.length} connector${keys.length === 1 ? '' : 's'}: ${what}`, 'ok', 1500);
  }

  /** Pick one connector; a plain click on the sole selection clears it. Ctrl toggles. */
  function toggleConnectorSelection(key, additive) {
    selectedEdges = nextConnectorSelection(selectedEdges, key, additive);
    syncConnectorUi();
    drawEdges();
  }

  /** Put the connector bar on screen while connectors are selected. */
  function syncConnectorUi() {
    connectorBar.classList.toggle('hidden', !selectedEdges.size);
    connectorLabel.textContent = selectedEdges.size
      ? `${selectedEdges.size} connector${selectedEdges.size === 1 ? '' : 's'} selected`
      : '';
  }

  function clearConnectorSelection() {
    selectedEdges = new Set();
    isolatedAnchors = null;
    syncConnectorUi();
    syncSearchUi();
    drawEdges();
  }

  /**
   * Trace a path from the selected connectors: select every card upstream
   * or downstream of their ends, and dim everything else so the path
   * stands out. Group ends trace from their members.
   */
  function traceSelectedConnectors(direction) {
    if (!model || !selectedEdges.size) return;
    const seeds = new Set();
    for (const edge of connectorList(model, groups, relations)) {
      if (!selectedEdges.has(connectorKey(edge))) continue;
      for (const endpoint of [edge.from, edge.to]) {
        if (endpoint.startsWith('group:')) {
          const group = groups[endpoint.slice('group:'.length)];
          if (group) for (const anchor of effectiveMembers(group)) seeds.add(anchor);
        } else {
          seeds.add(endpoint);
        }
      }
    }
    const traced = pathAnchors(model, relations, seeds, direction);
    if (!traced.size) {
      app.toast(`No ${direction === 'upstream' ? 'upstream' : 'downstream'} cards from the selected connectors`, 'warn', 2000);
      return;
    }
    setSelection(traced);
    isolatedAnchors = new Set([...seeds, ...traced]);
    syncSearchUi();
    app.toast(`${traced.size} ${direction} card${traced.size === 1 ? '' : 's'} traced`, 'ok', 1800);
  }

  /** Select every connector touching one endpoint — a card or a group. */
  function selectRelationsFor(endpoint) {
    if (!model || !endpoint) return;
    const hits = connectorList(model, groups, relations)
      .filter((edge) => edge.from === endpoint || edge.to === endpoint)
      .map(connectorKey);
    if (!hits.length) {
      app.toast('No connectors touch this card', 'warn', 1800);
      return;
    }
    selectedEdges = new Set(hits);
    syncConnectorUi();
    drawEdges();
    app.toast(`${hits.length} connector${hits.length === 1 ? '' : 's'} selected`, 'ok', 1500);
  }

  /** Persist the card positions, so the graph reappears as it was left. */
  function savePositions() {
    if (!currentPath) return;
    app.saveWorldLayout(currentPath, Object.fromEntries(positions));
  }

  function saveAnnotations() {
    if (!currentPath) return;
    annotations = app.saveWorldAnnotations?.(currentPath, annotations) ?? cleanAnnotations(annotations);
  }

  /** A free-floating margin note, placed at the centre of the viewport. */
  function addAnnotation(at = null, text = '') {
    if (!currentPath) return;
    const id = makeAnnotationId(annotations);
    const x = at?.x ?? (stage.clientWidth / 2 - view.x) / view.s - ANNOTATION_W / 2;
    const y = at?.y ?? (stage.clientHeight / 2 - view.y) / view.s - ANNOTATION_H / 2;
    step(() => {
      annotations = { ...annotations, [id]: { id, x: Math.round(x), y: Math.round(y), text: text || 'Check this later…' } };
      saveAnnotations();
      build();
    }, 'Add annotation');
    // Below the annotation editing floor the note is a canvas object, not a
    // text field. Adding one there should not pull focus into inert text.
    if (!isAnnotationDragZoom()) {
      const input = annotationsLayer.querySelector(`[data-annotation-id="${id}"] textarea`);
      input?.focus();
      input?.select();
    }
    return id;
  }

  function setAnnotationColor(id, color) {
    step(() => {
      const annotation = annotations[id];
      if (!annotation) return;
      const next = { ...annotations, [id]: { ...annotation } };
      if (color) next[id].color = color;
      else delete next[id].color;
      annotations = next;
      saveAnnotations();
      const note = annotationsLayer.querySelector(`[data-annotation-id="${id}"]`);
      if (note) {
        note.style.setProperty('--wb-annotation-color', color || '#fff3a6');
        note.style.setProperty('--wb-annotation-border', color
          ? `color-mix(in srgb, ${color} 70%, #000)`
          : '#d8c94c');
      }
    }, 'Change annotation colour');
    closeMenu();
  }

  function buildAnnotation(annotation) {
    const note = el('div', {
      class: 'wb-annotation',
      dataset: { annotationId: annotation.id },
      style: `left:${annotation.x}px; top:${annotation.y}px; width:${ANNOTATION_W}px; --wb-annotation-color:${annotation.color || '#fff3a6'}; --wb-annotation-border:${annotation.color ? `color-mix(in srgb, ${annotation.color} 70%, #000)` : '#d8c94c'};`,
    });
    const fold = el('button', { class: 'wb-annotation-fold', type: 'button', text: '▾' });
    const paintFold = () => {
      const folded = annotations[annotation.id]?.folded === true;
      fold.textContent = folded ? '▸' : '▾';
      fold.title = `${folded ? 'Expand' : 'Fold'} annotation`;
      fold.setAttribute('aria-label', fold.title);
      fold.setAttribute('aria-expanded', folded ? 'false' : 'true');
      note.classList.toggle('is-folded', folded);
    };
    fold.addEventListener('click', (event) => {
      event.stopPropagation();
      const current = annotations[annotation.id];
      if (!current) return;
      const nextFolded = current.folded !== true;
      step(() => {
        const next = { ...current };
        if (nextFolded) next.folded = true;
        else delete next.folded;
        annotations = { ...annotations, [annotation.id]: next };
        saveAnnotations();
        paintFold();
      }, `${nextFolded ? 'Fold' : 'Expand'} annotation`);
    });
    paintFold();
    const head = el('div', { class: 'wb-annotation-head', title: 'Drag to move this annotation' }, [
      el('span', { class: 'wb-annotation-grip', text: '⠿' }),
      fold,
      el('span', { class: 'wb-annotation-title', text: 'Annotation' }),
      el('button', {
        class: 'wb-annotation-remove', type: 'button', text: '✕', title: 'Delete this annotation',
        'aria-label': 'Delete this annotation',
        onclick: () => step(() => {
          const next = { ...annotations };
          delete next[annotation.id];
          annotations = next;
          saveAnnotations();
          build();
        }, 'Delete annotation'),
      }),
    ]);
    const body = el('textarea', {
      class: 'wb-annotation-text', rows: 3, maxlength: 1000,
      placeholder: 'Margin scribble…',
      'aria-label': 'Annotation text',
    });
    body.value = annotation.text;
    body.addEventListener('focus', () => beginStep('Edited an annotation'));
    body.addEventListener('input', () => {
      annotations = { ...annotations, [annotation.id]: { ...annotations[annotation.id], text: body.value } };
    });
    body.addEventListener('change', () => {
      commitStep('Edited an annotation');
      saveAnnotations();
      if (!annotations[annotation.id]) build();
    });
    const startDrag = (event) => {
      if (event.button !== 0) return;
      // In annotation-drag mode the whole note, including its controls, is the
      // drag surface; no child target can take the gesture first.
      if (!isAnnotationDragZoom() && event.target.closest?.('button, textarea')) return;
      beginStep('Moved an annotation');
      const startX = event.clientX;
      const startY = event.clientY;
      const startAnnotation = annotations[annotation.id];
      const move = (moveEvent) => {
        annotations = {
          ...annotations,
          [annotation.id]: {
            ...annotations[annotation.id],
            x: Math.round(startAnnotation.x + (moveEvent.clientX - startX) / view.s),
            y: Math.round(startAnnotation.y + (moveEvent.clientY - startY) / view.s),
          },
        };
        note.style.left = `${annotations[annotation.id].x}px`;
        note.style.top = `${annotations[annotation.id].y}px`;
      };
      const end = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', end);
        commitStep('Moved an annotation');
        saveAnnotations();
        sizeCanvas();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', end);
      event.preventDefault();
    };
    head.addEventListener('pointerdown', startDrag);
    // Below 62% the whole note is a grab surface, including its head and text.
    // Above it, the head and textarea keep their own gestures.
    note.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || !isAnnotationDragZoom()) return;
      startDrag(event);
    });
    appendAll(note, [head, body]);
    return note;
  }

  /**
   * The card's fold toggle: it shows the card's open/closed glyph and writes
   * the state through, so the vein reopens as it was left.
   */
  function foldToggle(anchor) {
    const button = el('button', { class: 'wb-fold-toggle', type: 'button' });
    const paint = () => {
      const closed = isFolded(anchor);
      button.textContent = closed ? '▸' : '▾';
      button.title = `${closed ? 'Expand' : 'Fold'} section for ${endpointTitle(anchor)}`;
      button.setAttribute('aria-label', button.title);
      button.setAttribute('aria-expanded', closed ? 'false' : 'true');
    };
    paint();
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      overviewFolded = null;
      if (overviewButton) overviewButton.title = 'Fold every card and link section, then zoom to fit — click again to restore the previous folding state';
      const closed = isFolded(anchor);
      step(() => {
        folded = app.setWorldFold(currentPath, anchor, !closed) ?? folded;
        paint();
        // A fold changes a card's height, and with it every edge that meets it.
        applyFolds();
        // Only this folded card can cause a stack to move.
        restackFoldedCards([anchor]);
      }, `${closed ? 'Expanded' : 'Collapsed'} “${noteTitle(anchor)}”`);
    });
    return button;
  }

  /** Whether a card is folded to its header. */
  function isFolded(anchor) {
    const entry = folded[anchor];
    // `true` is the older shape, from when a card's own fold was the only one;
    // a record may also still carry the retired `links` part, which is ignored.
    return entry === true || Boolean(entry?.card);
  }

  /** Put every card's current fold classes on screen, then redraw to fit. */
  function applyFolds() {
    (model?.notes ?? []).forEach((note, index) => {
      const card = cardEls[index];
      if (!card) return;
      card.classList.toggle('is-folded', isFolded(note.anchor));
    });
    sizeCanvas();
    drawEdges();
  }

  /**
   * A folded card above a node it has a direct link with stacks with it:
   * every linked partner already below it — roughly in its column, in the
   * same group — is pulled directly under it, in order. Their wire then
   * runs bottom-to-top and the pair (or chain) takes up less room than two
   * free cards. Returns whether anything moved; nothing is saved here, so
   * the caller decides when the whole pass persists.
   */
  function restackAround(anchor) {
    const notes = model?.notes ?? [];
    const index = notes.findIndex((note) => note.anchor === anchor);
    if (index < 0) return false;
    const foldedBox = rectOf(index);
    const foldedCx = foldedBox.x + foldedBox.width / 2;
    const foldedMiddle = foldedBox.y + foldedBox.height / 2;
    const sameGroup = (otherAnchor) => (groupOf(anchor)?.id ?? null) === (groupOf(otherAnchor)?.id ?? null);
    const partnerIdx = new Set();
    for (const edge of [...noteEdges(model, relations), ...bondEdges(model, relations)]) {
      if (edge.fromIndex === index && edge.toIndex !== index) partnerIdx.add(edge.toIndex);
      if (edge.toIndex === index && edge.fromIndex !== index) partnerIdx.add(edge.fromIndex);
    }
    const below = [...partnerIdx]
      .map((other) => ({ other, box: rectOf(other) }))
      .filter(({ other, box }) => {
        // “Appears above”: the partner’s middle sits below the folded
        // card’s, and its centre is within the folded card’s own span.
        const cx = box.x + box.width / 2;
        return box.y + box.height / 2 > foldedMiddle && Math.abs(cx - foldedCx) <= CARD_W / 2 && sameGroup(notes[other]?.anchor) && !isAnchorFrozen(notes[other]?.anchor);
      })
      .sort((a, b) => a.box.y - b.box.y || a.other - b.other);
    if (!below.length) return false;
    let cursor = foldedBox.y + foldedBox.height + STACK_GAP;
    let moved = false;
    for (const { other, box } of below) {
      const target = { x: foldedBox.x, y: cursor };
      const current = positionOf(other);
      if (current.x !== target.x || current.y !== target.y) {
        positions.set(notes[other].anchor, target);
        moved = true;
      }
      cursor += box.height + STACK_GAP;
    }
    return moved;
  }

  /** Stack only folded cards involved in this change. */
  function restackFoldedCards(anchors) {
    let moved = false;
    for (const anchor of anchors) {
      if (isFolded(anchor) && restackAround(anchor)) moved = true;
    }
    if (moved) {
      savePositions();
      build();
    }
  }

  /* -------------------------------------------------------------- history -- */

  // Notes whose absence belongs to a deletion step still on the history
  // stacks, per vein — keyed like the stacks themselves. Every snapshot while
  // they are absent records that absence, so a redo can take the prose away
  // again after an undo restored it. Scoped per vein so a pending deletion in
  // one canvas can never fold its anchors, or the note order that comes with
  // them, into another canvas's steps.
  const noteRemovalsByPath = new Map();

  /** The pending-deletion anchors of the vein on screen. */
  function pendingRemovals() {
    const key = historyKey(app.state?.vault?.path, currentPath);
    let anchors = noteRemovalsByPath.get(key);
    if (!anchors) {
      anchors = new Set();
      noteRemovalsByPath.set(key, anchors);
    }
    return anchors;
  }

  // The canvas state an undo step puts back: every slice the canvas owns is
  // in it, so an undo of any change — a drag, an arrange, a type — brings the
  // whole record back as it was. The snapshots are pruned at each rename and
  // at each restore (see the lib helpers they call).
  function canvasSnapshot(includeTables = false, tableAnchors = null, noteAnchors = null) {
    const anchors = tableAnchors ? new Set(tableAnchors) : null;
    const noteKeys = new Set([...(noteAnchors ?? []), ...pendingRemovals()]);
    let notes = null;
    if (noteKeys.size) {
      const byAnchor = new Map((model?.notes ?? []).map((note) => [note.anchor, note]));
      notes = Object.fromEntries([...noteKeys].map((anchor) => [anchor, byAnchor.get(anchor) ?? null]));
    }
    return snapshotCanvas({
      positions: Object.fromEntries(positions),
      groups,
      relations,
      bondNotes,
      folded,
      types: nodeTypes,
      fields: fieldValues,
      colors: nodeColors,
      images: nodeImages,
      resources: nodeResources,
      pinned,
      locked: nodeLocked,
      cardModes,
      cardSizes,
      cardDims,
      stack: stackOrder,
      collapsedGroups,
      annotations,
      ...(includeTables ? {
        tables: Object.fromEntries((model?.notes ?? [])
          .filter((note) => nodeTypeOf(nodeTypes, note.anchor).id === 'table')
          .filter((note) => !anchors || anchors.has(note.anchor))
          .map((note) => [note.anchor, note.body])),
      } : {}),
      ...(notes ? { notes, noteOrder: (model?.notes ?? []).map((note) => note.anchor) } : {}),
      view: { ...view },
    });
  }

  /** Rewrite a card rename through every undo and redo snapshot. */
  function renameHistorySnapshots(before, after) {
    migrateHistoryAnchors([{ before, after }]);
  }

  /**
   * Follow anchors that changed hands through every stored step, so a later
   * undo or redo puts each card's canvas data back on the card it belonged to
   * rather than on whichever card owns that name now.
   */
  function migrateHistoryAnchors(pairs) {
    if (!pairs?.length) return;
    moveHistoryAnchors(historyFor(currentPath), pairs);
    saveHistory(currentPath);
  }

  /**
   * Take the record slices a rename or an outline move handed back, so the
   * panel's own copies match what the vein record now holds.
   */
  function adoptMovedAnchors(moved) {
    if (!moved) return;
    nodeTypes = moved.types ?? nodeTypes;
    fieldValues = moved.fields ?? fieldValues;
    folded = moved.folded ?? folded;
    nodeColors = moved.colors ?? nodeColors;
    nodeImages = moved.images ?? nodeImages;
    pinned = moved.pinned ?? pinned;
    nodeLocked = moved.locked ?? nodeLocked;
    cardModes = moved.cardModes ?? cardModes;
    cardSizes = moved.cardSizes ?? cardSizes;
    cardDims = moved.cardDims ?? cardDims;
    stackOrder = moved.stack ?? stackOrder;
    nodeResources = moved.resources ?? nodeResources;
    groups = moved.groups ?? groups;
    relations = moved.relations ?? relations;
    bondNotes = moved.bondNotes ?? bondNotes;
  }

  /** Keep deleted cards and dissolved groups out of all stored snapshots. */
  function pruneHistorySnapshots(liveAnchors) {
    pruneHistoryStack(historyFor(currentPath), liveAnchors);
    saveHistory(currentPath);
  }

  /**
   * This vein's steps; kept per vault-and-path, so switching veins keeps
   * each one's, and seeded from the vein's saved record, so the stacks
   * survive a reload and reopening the vein.
   */
  function historyFor(path) {
    if (!path) return { past: [], future: [] };
    const key = historyKey(app.state?.vault?.path, path);
    let stack = historyByPath.get(key);
    if (!stack) {
      stack = cleanHistoryStack(app.worldRecord?.(path)?.history, HISTORY_LIMIT);
      historyByPath.set(key, stack);
    }
    return stack;
  }

  /** Write one vein's canvas stacks into its saved record, so they survive. */
  function saveHistory(path) {
    if (!path) return;
    const stack = historyFor(path);
    app.saveWorldHistory?.(path, { past: stack.past, future: stack.future });
  }

  /**
   * Record one canvas change, unless it left the canvas exactly as it was.
   * A step wears the name of the change that made it, for the undo button and
   * the history browser.
   */
  function pushStep(before, name = DEFAULT_STEP_NAME, { tables = false } = {}) {
    const tableAnchors = Array.isArray(tables) ? tables : null;
    const pushed = pushHistoryStep(historyFor(currentPath), canvasSnapshot(Boolean(tables), tableAnchors), before, name, HISTORY_LIMIT);
    if (!pushed) return false;
    saveHistory(currentPath);
    syncHistoryButtons();
    // A pushed step may have dropped a snapshot (the limit, or the redo
    // branch a new step clears): if that was the last reference to an image
    // or attachment file, the file goes now. Best-effort — a failed sweep
    // never breaks the step that landed.
    void cleanupOrphanedNodeImages().catch(() => {});
    void cleanupOrphanedAttachments().catch(() => {});
    return true;
  }

  /**
   * Delete the files of images this session replaced or removed, once no
   * node and no undo/redo snapshot — here or in any other vein — still
   * references them. A failed delete leaves the file (never the record)
   * and is reported once, not raised into the canvas change.
   */
  async function cleanupOrphanedNodeImages(candidates) {
    const referenced = referencedNodeImageMetaNames({
      images: nodeImages,
      history: historyFor(currentPath),
      worlds: {},
    });
    for (const metaName of app.referencedNodeImageMetaNames?.() ?? []) referenced.add(metaName);
    const orphans = orphanedNodeImageMetaNames(candidates ?? seenNodeImageRefs, referenced);
    let failed = 0;
    for (const metaName of orphans) {
      try {
        await app.deleteNodeImageFile?.(metaName);
        nodeImageCache.delete(nodeImageRef(metaName.slice('node-images/'.length)));
      } catch {
        failed += 1;
      }
    }
    if (failed) app.toast(`Could not delete ${failed} orphaned node image${failed === 1 ? '' : 's'}`, 'warn', 2200);
  }

  /**
   * Delete attachment files this session removed, once no node and no
   * undo/redo snapshot — here or in any other vein — still names them, so an
   * undo that brings an attachment back still finds its file.
   */
  async function cleanupOrphanedAttachments(candidates) {
    const referenced = referencedNodeFileMetaNames({
      resources: nodeResources,
      history: historyFor(currentPath),
      worlds: {},
    });
    for (const metaName of app.referencedNodeFileMetaNames?.() ?? []) referenced.add(metaName);
    const orphans = orphanedNodeFileMetaNames(candidates ?? seenAttachmentRefs, referenced);
    let failed = 0;
    for (const metaName of orphans) {
      try {
        await app.deleteNodeAttachmentFile?.(metaName);
      } catch {
        failed += 1;
      }
    }
    if (failed) app.toast(`Could not delete ${failed} orphaned attachment${failed === 1 ? '' : 's'}`, 'warn', 2200);
  }

  /** Run one canvas change as a single named undoable step. */
  function step(change, name = DEFAULT_STEP_NAME) {
    const before = canvasSnapshot();
    const result = change();
    pushStep(before, name);
    return result;
  }

  /**
   * Open the step a drag (or a text-field session) closes: the record as it
   * stood before the first move. The name it lands with may be decided later,
   * by what the drop did — the name given here is the fallback.
   */
  function beginStep(name = DEFAULT_STEP_NAME) {
    dragSnapshot = { snap: canvasSnapshot(), name };
  }

  function commitStep(name) {
    const begun = dragSnapshot;
    dragSnapshot = null;
    if (!begun) return;
    pushStep(begun.snap, name ?? begun.name);
  }

  /** Put a snapshot back on screen and in the record, and never write it back
   * with an anchor the vein has no card for: the stored snapshots are pruned
   * at each rename in this panel, and this checks the cards actually on
   * screen as well, for edits made outside it (deletions in edit mode, a
   * revert). */
  function restoreCanvas(snap) {
    overviewFolded = null;
    if (overviewButton) overviewButton.title = 'Fold every card and link section, then zoom to fit — click again to restore the previous folding state';
    // Types, fields and colours come with the rest — an undo of a type or
    // colour change puts the old one back. Snapshots written before they
    // existed leave them be, and the camera comes back with the rest too:
    // a step that moved it (Arrange resets it) returns with the view the
    // user was looking through.
    let noteChanges = null;
    try {
      const raw = typeof snap === 'string' ? JSON.parse(snap) : snap;
      const notes = raw?.notes;
      if (notes && typeof notes === 'object' && !Array.isArray(notes)) noteChanges = notes;
    } catch {
      /* a malformed step has no prose to restore */
    }
    const live = new Set((model?.notes ?? []).map((note) => note.anchor));
    for (const [anchor, note] of Object.entries(noteChanges ?? {})) {
      if (note) live.add(anchor);
      else live.delete(anchor);
    }
    const saved = restoreSnapshot(snap, live, {
      types: nodeTypes,
      fields: fieldValues,
      colors: nodeColors,
      images: nodeImages,
      resources: nodeResources,
      pinned,
      locked: nodeLocked,
      cardModes,
      cardSizes,
      cardDims,
      stack: stackOrder,
      collapsedGroups,
      annotations,
      view,
    });
    if (!saved) return;
    let notesRewritten = false;
    const savedNotes = saved.notes && typeof saved.notes === 'object' && !Array.isArray(saved.notes)
      ? saved.notes
      : null;
    if (savedNotes) {
      let notes = [...(model?.notes ?? [])];
      let changed = false;
      for (const [anchor, note] of Object.entries(savedNotes)) {
        if (note) continue;
        const index = notes.findIndex((currentNote) => currentNote.anchor === anchor);
        if (index >= 0) {
          notes.splice(index, 1);
          changed = true;
        }
        pendingRemovals().add(anchor);
      }
      const savedNoteOrder = Array.isArray(saved.noteOrder)
        ? saved.noteOrder.filter((anchor) => typeof anchor === 'string')
        : [];
      const addedEntries = new Map(
        Object.entries(savedNotes).filter(([, note]) => note && typeof note === 'object'),
      );
      const additions = [
        ...savedNoteOrder.filter((anchor) => addedEntries.has(anchor)),
        ...[...addedEntries.keys()].filter((anchor) => !savedNoteOrder.includes(anchor)),
      ];
      for (const anchor of additions) {
        const note = addedEntries.get(anchor);
        if (notes.some((currentNote) => currentNote.anchor === anchor)) {
          pendingRemovals().delete(anchor);
          continue;
        }
        let at = notes.length;
        const storedAt = savedNoteOrder.indexOf(anchor);
        if (storedAt >= 0) {
          // Put the note back between the same neighbours it had before the
          // deletion. Earlier restored cards are already in `notes`, so a run
          // of restored sections keeps its original order.
          const previous = savedNoteOrder.slice(0, storedAt).reverse()
            .find((candidate) => notes.some((currentNote) => currentNote.anchor === candidate));
          if (previous) {
            at = notes.findIndex((currentNote) => currentNote.anchor === previous) + 1;
          } else {
            const next = savedNoteOrder.slice(storedAt + 1)
              .find((candidate) => notes.some((currentNote) => currentNote.anchor === candidate));
            if (next) at = notes.findIndex((currentNote) => currentNote.anchor === next);
          }
        } else if (Number.isInteger(note.index)) {
          at = Math.max(0, Math.min(notes.length, note.index));
        }
        notes.splice(at, 0, { ...note, anchor, index: at });
        pendingRemovals().delete(anchor);
        changed = true;
      }
      if (changed) {
        model = { ...model, notes: notes.map((note, index) => ({ ...note, index })) };
        notesRewritten = true;
      }
    }
    positions = new Map(Object.entries(saved.positions));
    groups = saved.groups;
    relations = saved.relations;
    bondNotes = saved.bondNotes ?? {};
    folded = saved.folded;
    cardModes = saved.cardModes ?? {};
    cardSizes = saved.cardSizes ?? {};
    cardDims = saved.cardDims ?? {};
    stackOrder = saved.stack ?? [];
    raisedCards = new Map();
    raiseClock = 0;
    collapsedGroups = saved.collapsedGroups ?? {};
    nodeTypes = saved.types;
    fieldValues = saved.fields;
    nodeColors = saved.colors;
    nodeImages = saved.images;
    nodeResources = saved.resources ?? {};
    annotations = saved.annotations ?? {};
    pinned = saved.pinned ?? {};
    nodeLocked = saved.locked ?? {};
    view = saved.view ?? view;
    // A table edit step carries the markdown it changed, so undo restores the
    // prose table itself — never a second saved grid. Snapshots from before
    // tables lived in markdown have no table slice and leave the prose alone.
    let tablesRewritten = false;
    for (const [anchor, body] of Object.entries(saved.tables ?? {})) {
      const index = (model?.notes ?? []).findIndex((note) => note.anchor === anchor);
      if (index < 0 || model.notes[index].body === body) continue;
      model = updateNote(model, index, { body: String(body ?? '') });
      tablesRewritten = true;
    }
    if (notesRewritten || tablesRewritten) commit();
    // Anchors come and go with the steps; a selection would outlive them.
    selected = new Set();
    app.restoreWorldCanvas(currentPath, {
      positions: saved.positions,
      groups,
      relations,
      bondNotes,
      folded,
      types: nodeTypes,
      fields: fieldValues,
      colors: nodeColors,
      images: nodeImages,
      resources: nodeResources,
      pinned,
      locked: nodeLocked,
      cardModes,
      cardSizes,
      cardDims,
      stack: stackOrder,
      collapsedGroups,
      annotations,
      view: anchorOfView(view),
    });
    build();
  }

  // Single steps are one-step jumps: the lib walks them the same way the
  // history browser does, so the two can never drift apart.
  function stepTableAnchors(entry) {
    try {
      const tables = JSON.parse(entry?.snap ?? 'null')?.tables;
      return tables && typeof tables === 'object' ? Object.keys(tables) : [];
    } catch {
      return [];
    }
  }

  function stepNoteAnchors(entry) {
    try {
      const notes = JSON.parse(entry?.snap ?? 'null')?.notes;
      return notes && typeof notes === 'object' && !Array.isArray(notes) ? Object.keys(notes) : [];
    } catch {
      return [];
    }
  }

  function undoCanvas() {
    const stack = historyFor(currentPath);
    const top = stack.past[stack.past.length - 1];
    const anchors = stepTableAnchors(top);
    const noteAnchors = stepNoteAnchors(top);
    const jumped = historyJump(stack, 'undo', 1, canvasSnapshot(anchors.length > 0, anchors, noteAnchors));
    if (!jumped) return;
    stack.past = jumped.past;
    stack.future = jumped.future;
    restoreCanvas(jumped.restore);
    saveHistory(currentPath);
    syncHistoryButtons();
  }

  function redoCanvas() {
    const stack = historyFor(currentPath);
    const top = stack.future[stack.future.length - 1];
    const anchors = stepTableAnchors(top);
    const noteAnchors = stepNoteAnchors(top);
    const jumped = historyJump(stack, 'redo', 1, canvasSnapshot(anchors.length > 0, anchors, noteAnchors));
    if (!jumped) return;
    stack.past = jumped.past;
    stack.future = jumped.future;
    restoreCanvas(jumped.restore);
    saveHistory(currentPath);
    syncHistoryButtons();
  }

  /** Undo and redo offer only what is there, and name what it would do. */
  function syncHistoryButtons() {
    const stack = historyFor(currentPath);
    undoBtn.disabled = !stack.past.length;
    redoBtn.disabled = !stack.future.length;
    // The button names the change it would undo, not how many steps are behind
    // it: the count is the checkpoints popover's business, and “14 steps back”
    // says nothing about what a click would actually put back.
    const undoName = stack.past[stack.past.length - 1]?.name;
    const redoName = stack.future[stack.future.length - 1]?.name;
    undoBtn.title = undoName ? `Undo: ${undoName} (Ctrl+Z)` : 'Nothing to undo on this canvas';
    redoBtn.title = redoName ? `Redo: ${redoName} (Ctrl+Shift+Z)` : 'Nothing to redo on this canvas';
    undoBtn.setAttribute('aria-label', undoName ? `Undo ${undoName}` : 'Undo');
    redoBtn.setAttribute('aria-label', redoName ? `Redo ${redoName}` : 'Redo');
    historyBtn.title = stack.past.length
      ? `Canvas checkpoints — ${stack.past.length} step${stack.past.length === 1 ? '' : 's'} behind; every drag, resize and layout change is one named step`
      : 'Canvas checkpoints — nothing to undo on this canvas yet';
  }

  /** Jump to a history entry in one restore, rewiring both stacks. */
  function jumpHistory(kind, index) {
    const stack = historyFor(currentPath);
    const top = kind === 'undo' ? stack.past[stack.past.length - 1] : stack.future[stack.future.length - 1];
    const anchors = stepTableAnchors(top);
    const count = index + 1;
    const crossed = kind === 'undo' ? stack.past.slice(-count) : stack.future.slice(-count);
    const noteAnchors = [...new Set(crossed.flatMap(stepNoteAnchors))];
    const jumped = historyJump(stack, kind, count, canvasSnapshot(anchors.length > 0, anchors, noteAnchors));
    if (!jumped) return;
    stack.past = jumped.past;
    stack.future = jumped.future;
    restoreCanvas(jumped.restore);
    saveHistory(currentPath);
    syncHistoryButtons();
    closeMenu();
  }

  // Delete belongs to the canvas whenever a set of cards or a set of wires is
  // picked: the dialog names every note or curve before anything leaves the
  // vein, so a stray keypress can never take one away unseen. Text boxes keep
  // their own Delete and Backspace, and an open menu or dialog owns the key
  // while it is up.
  document.addEventListener('keydown', (event) => {
    if (!model) return;
    // Delete and Backspace are one gesture here: whatever a keyboard calls the
    // key, the picked cards go through the same list and the same confirmation
    // the card menu's Delete row opens.
    if (event.key !== 'Delete' && event.key !== 'Backspace') return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (menuEl || submenuEl || document.querySelector('dialog.md-dialog')) return;
    // The key belongs to the canvas only while the canvas is the view on
    // screen: with the reader or the editor showing, or the window narrowed to
    // another pane, Delete is that pane's business and never reaches a set of
    // cards behind it.
    if (!root.isConnected || !stage.clientWidth || !stage.clientHeight) return;
    const target = event.target instanceof Element ? event.target : null;
    // A press anywhere outside this panel — the markdown editor, the vault
    // tree's filter, a dialog, the title bar — is not the canvas's to take.
    if (target && target !== document.body && target !== document.documentElement && !root.contains(target)) return;
    const field = event.target instanceof Element
      ? event.target.closest('input, textarea, select, [contenteditable="true"]')
      : null;
    // A field the reader can see is the one that owns the key, so a title or a
    // prose box being typed in keeps its own Delete. A card's prose textarea
    // stays in the DOM and can hold focus after an edit, but it is hidden once
    // editing ends — hidden, it is not where anything is being written, so the
    // key belongs to the canvas and the selection.
    if (field && field.offsetParent !== null) return;
    // Picked wires answer first: a click on a curve is the selection the key
    // acts on, through the same confirmation the wire menu's row opens.
    if (selectedEdges.size) {
      event.preventDefault();
      event.stopPropagation();
      void deleteSelectedConnectors();
      return;
    }
    // The picked set answers next, exactly as it does in the menu; with no
    // selection the card the key was pressed in is the one it would delete.
    const focusedCard = event.target instanceof Element ? event.target.closest('.wb-card') : null;
    const focusedAnchor = focusedCard ? model.notes[Number(focusedCard.dataset.note)]?.anchor : null;
    const targets = selected.size ? [...selected] : focusedAnchor ? [focusedAnchor] : [];
    if (!targets.length) return;
    event.preventDefault();
    event.stopPropagation();
    void deleteNotes(targets);
  }, true);

  // While the canvas is the visible view it owns Ctrl+Z outright — even with
  // an empty stack, which does nothing. The app's own undo reverts file
  // writes, and a stray Ctrl+Z on a graph must never rewrite the vein. Text
  // boxes are the exception: those edits are markdown, so they keep their
  // native undo and the vein's own history.
  document.addEventListener('keydown', (event) => {
    if (!model) return;
    if (!(event.ctrlKey || event.metaKey)) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    if (event.target instanceof HTMLElement
      && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    event.preventDefault();
    event.stopPropagation();
    if ((key === 'z' && event.shiftKey) || key === 'y') redoCanvas();
    else undoCanvas();
  }, true);

  function renderStats() {
    const stats = noteStats(model ?? {}, nodeTypes);
    // The vault-wide tag record: every tag the vault index knows about, read
    // from the same live index as search and the graph, most-used first.
    const record = tagRecord(app.state?.index ?? []);
    const limit = 24;
    const health = canvasHealth(model ?? {}, { relations, groups });
    appendAll(clear(statsBar), [
      el('span', { class: 'wb-stat', text: `${stats.notes} notes` }),
      el('span', { class: 'wb-stat', text: `${stats.associations} associations` }),
      el('span', { class: 'wb-stat', text: `${stats.links} links` }),
      health.orphans.length ? el('span', {
        class: 'wb-stat wb-stat-warn',
        text: `${health.orphans.length} orphan${health.orphans.length === 1 ? '' : 's'}`,
        title: 'Cards with nothing connected to them — see Health in the toolbar',
      }) : null,
      stats.tags ? el('span', { class: 'wb-stat', text: `${stats.tags} tags` }) : null,
      ...Object.entries(stats.types).map(([type, count]) => el('span', {
        class: 'wb-stat',
        text: `${count} ${type}${count === 1 ? '' : 's'}`,
      })),
      el('span', { class: 'wb-stat', text: `${stats.words} words` }),
      record.length ? (
        el('span', { class: 'wb-vault-tags' }, [
          el('span', { class: 'wb-stat-label', text: 'vault tags' }),
          ...record.slice(0, limit).map((row) => el('span', {
            class: 'wb-vault-tag',
            text: `#${row.tag} ×${row.count}`,
            title: `${row.count} vein${row.count === 1 ? '' : 's'}: ${row.veins.join(', ')}`,
          })),
          record.length > limit ? el('span', { class: 'wb-stat', text: `+${record.length - limit} more` }) : null,
        ])
      ) : null,
      el('span', { class: 'wb-legend-key', text: 'solid: prose links · dashed: canvas bonds · dotted: section outline' }),
    ]);
  }

  /* -------------------------------------------------------------- cards -- */

  function positionOf(index) {
    const anchor = model.notes[index]?.anchor;
    const known = anchor ? positions.get(anchor) : null;
    if (known) return known;
    const col = index % layout.cols;
    const row = Math.floor(index / layout.cols);
    return {
      x: PAD + col * (CARD_W + GAP_X),
      y: layout.top + row * (CARD_H + GAP_Y),
    };
  }

  /** A card's box on the canvas. A folded card is shorter; edges meet its middle. */
  function rectOf(index) {
    const { x, y } = positionOf(index);
    // A card in the DOM measures itself; one culled offstage reports the size
    // it had when it was last built, so its wires and its place stay right.
    const width = cardEls[index]?.offsetWidth || cardWidths[index] || CARD_W;
    const height = cardEls[index]?.offsetHeight || cardHeights[index] || CARD_H;
    return { x, y, width, height };
  }

  /**
   * The cards' bottom-to-top stacking order: the saved order first, then any
   * card it does not name — a note added since, or a legacy record — in
   * outline order. Only cards on this vein are returned.
   */
  function effectiveStack() {
    const live = new Set((model?.notes ?? []).map((note) => note.anchor));
    const out = [];
    const seen = new Set();
    for (const anchor of stackOrder) {
      if (!live.has(anchor) || seen.has(anchor)) continue;
      seen.add(anchor);
      out.push(anchor);
    }
    for (const note of model?.notes ?? []) {
      if (seen.has(note.anchor)) continue;
      seen.add(note.anchor);
      out.push(note.anchor);
    }
    return out;
  }

  /** Paint each card at its place in the stack, plus any card just clicked.
   * With `indexes` in hand only those cards are touched: the camera pass runs
   * on every frame and must not restyle a screen of cards that did not change. */
  function applyCardStack(indexes = null) {
    const ranks = new Map(effectiveStack().map((anchor, index) => [anchor, index + 1]));
    const paint = (note, index) => {
      const card = cardEls[index];
      if (!card) return;
      const raised = raisedCards.get(note.anchor);
      card.style.zIndex = String(raised ? CARD_RAISE_Z + raised : ranks.get(note.anchor) ?? 1);
    };
    if (indexes) {
      for (const index of indexes) {
        const note = model?.notes?.[index];
        if (note) paint(note, index);
      }
      return;
    }
    (model?.notes ?? []).forEach(paint);
  }

  /** Lift one card above the others for the rest of this visit. */
  function raiseCard(anchor) {
    const index = (model?.notes ?? []).findIndex((note) => note.anchor === anchor);
    const card = cardEls[index];
    if (!card) return;
    raiseClock += 1;
    raisedCards.set(anchor, raiseClock);
    card.style.zIndex = String(CARD_RAISE_Z + raiseClock);
  }

  /** True when a visible card shares canvas space with another card. */
  function overlapsAnotherCard(anchor) {
    const index = (model?.notes ?? []).findIndex((note) => note.anchor === anchor);
    if (index < 0) return false;
    const rect = rectOf(index);
    return visibleCardRects().some((other) => other.anchor !== anchor && rectsOverlap(rect, other));
  }

  /** Write a new stacking order, bottom to top, as one undoable step. */
  function setStackOrder(next, name) {
    if (!currentPath || !next.length) return;
    step(() => {
      stackOrder = app.saveWorldStack(currentPath, next) ?? next;
      raisedCards = new Map();
      raiseClock = 0;
      build();
    }, name);
  }

  /** Put cards on top of — or under — every other card, keeping their order. */
  function reorderCards(anchors, where) {
    const targets = new Set(anchors ?? []);
    if (!targets.size) return;
    const order = effectiveStack();
    const moved = order.filter((anchor) => targets.has(anchor));
    const rest = order.filter((anchor) => !targets.has(anchor));
    const next = where === 'front' ? [...rest, ...moved] : [...moved, ...rest];
    const subject = moved.length === 1 ? `“${noteTitle(moved[0])}”` : `${moved.length} cards`;
    setStackOrder(next, `${where === 'front' ? 'Bring' : 'Send'} ${subject} to the ${where}`);
  }

  /**
   * Lay every card out by size: largest at the back, smallest in front. A card
   * lying over another then leaves part of the bigger one showing, so all the
   * overlapping cards stay at least partly visible. Equal sizes keep their
   * present order.
   */
  function orderCardsBySize() {
    const order = effectiveStack();
    const next = order
      .map((anchor, index) => {
        const noteIndex = model.notes.findIndex((note) => note.anchor === anchor);
        const rect = noteIndex >= 0 ? rectOf(noteIndex) : null;
        return { anchor, index, area: rect ? rect.width * rect.height : 0 };
      })
      .sort((a, b) => (b.area - a.area) || (a.index - b.index))
      .map((entry) => entry.anchor);
    setStackOrder(next, 'Order cards by size');
  }

  function cardModeOf(anchor) {
    return cardModes[anchor] ?? 'full';
  }

  /**
   * A card's low-zoom face. It is laid out in screen pixels by `applyView`'s
   * `--wb-zoom` pair, so a title and its type survive the zoom that makes the
   * real card unreadable. It is decorative: the card underneath still owns
   * every gesture and menu.
   */
  function semanticTile({ icon, typeLabel, title, accent, typeColor, className = '', flags = [] }) {
    const typeRow = el('div', { class: 'wb-semantic-type' }, [
      el('span', { class: 'wb-semantic-icon', text: icon || '•', 'aria-hidden': 'true' }),
      el('span', { class: 'wb-semantic-type-name', text: typeLabel || 'Note' }),
      ...flags.map((flag) => el('span', {
        class: `wb-semantic-flag${flag.className ? ` ${flag.className}` : ''}`,
        text: flag.glyph,
        title: flag.title,
        'aria-hidden': 'true',
      })),
    ]);
    const titleEl = el('div', { class: 'wb-semantic-title', text: title || 'Untitled' });
    const meta = el('div', { class: 'wb-semantic-meta' });
    const tile = el('div', {
      class: `wb-semantic${className ? ` ${className}` : ''}`,
      'aria-hidden': 'true',
      style: `--wb-semantic-accent:${accent || 'var(--accent)'};--wb-semantic-type:${typeColor || accent || 'var(--text-dim)'};`,
    }, [typeRow, titleEl, meta]);
    tile.dataset.icon = icon || '';
    return { tile, title: titleEl, meta };
  }

  /** The vault's default card height, from Settings → Worldbuilding. */
  function vaultCardSize() {
    return app.state?.settings?.worldbuild?.cardSize === 'content' ? 'content' : 'fixed';
  }

  /** A node's height: its own override, else the vault's default. */
  function cardSizeOf(anchor) {
    return cardSizes[anchor] ?? vaultCardSize();
  }

  /** Only a full card has prose to grow to; compact and thumbnails stay boxes. */
  function isContentSized(anchor) {
    return cardModeOf(anchor) === 'full' && cardSizeOf(anchor) === 'content';
  }

  /** A dragged card's explicit box as inline style, or nothing for the designed one. */
  function sizeStyleOf(anchor) {
    const dims = cardDims[anchor];
    return dims ? ` width:${dims.width}px; height:${dims.height}px;` : '';
  }

  /** A card hidden inside a collapsed group's summary. */
  function isGroupHidden(anchor) {
    const group = groupOf(anchor);
    return Boolean(group && (collapsedGroups[group.id] || hasCollapsedAncestor(group.id)));
  }

  /** True when a collapsed ancestor already covers this group's display. */
  function hasCollapsedAncestor(groupId) {
    const parents = parentOf();
    const seen = new Set([groupId]);
    let current = parents.get(groupId);
    while (current && !seen.has(current)) {
      if (collapsedGroups[current]) return true;
      seen.add(current);
      current = parents.get(current);
    }
    return false;
  }

  /** Collapsed groups whose summary card is the visible group surface. */
  function summaryGroups() {
    return Object.values(groups ?? {}).filter(
      (group) => collapsedGroups[group.id] && !hasCollapsedAncestor(group.id),
    );
  }

  /** The rect a group actually occupies on screen: summary or member box. */
  function groupDisplayRect(group) {
    if (!group || hasCollapsedAncestor(group.id)) return null;
    return collapsedGroups[group.id] ? summaryRect(group) : groupBox(group);
  }

  /**
   * Set one card's (or every selected card's) display mode — full, compact,
   * or thumbnail — as one undoable step.
   */
  function setCardMode(anchor, mode) {
    const targets = selected.size ? [...selected] : [anchor];
    if (!targets.length || !model) return;
    const already = targets.every((target) => cardModeOf(target) === mode);
    step(() => {
      cardModes = app.setWorldCardMode(currentPath, anchor, mode) ?? cardModes;
      // setWorldCardMode writes one anchor; write the rest of the selection
      // through it too, so the record matches the step.
      for (const target of targets) {
        if (target !== anchor) cardModes = app.setWorldCardMode(currentPath, target, mode) ?? cardModes;
      }
      applyCardModes();
      drawEdges();
    }, `${mode === 'full' ? 'Expand' : `Set ${mode} mode on`} ${targets.length === 1 ? `“${noteTitle(targets[0])}”` : `${targets.length} cards`}`);
    // Nothing changed on screen (and so no undo step was recorded): say the
    // mode was already in effect instead of letting the menu close silently.
    if (already) {
      app.toast(
        targets.length === 1
          ? `“${noteTitle(targets[0])}” is already ${mode === 'full' ? 'a full card' : mode}`
          : `All ${targets.length} cards are already ${mode === 'full' ? 'full cards' : mode}`,
        'info',
        1800,
      );
    }
  }

  /**
   * Fit one card's height to its prose — or back to the standard box — for
   * the selection, as one undoable step. Content height needs full cards, so
   * compact and thumbnail cards keep their designed boxes.
   */
  function setCardSize(anchor, size) {
    const targets = selected.size ? [...selected] : [anchor];
    if (!targets.length || !model) return;
    const only = targets.length === 1;
    const already = targets.every((target) => cardSizeOf(target) === size);
    step(() => {
      cardSizes = app.setWorldCardSize(currentPath, anchor, size) ?? cardSizes;
      // setWorldCardSize writes one anchor; write the rest of the selection
      // through it too, so the record matches the step.
      for (const target of targets) {
        if (target !== anchor) cardSizes = app.setWorldCardSize(currentPath, target, size) ?? cardSizes;
      }
      // Content height is whatever the prose needs, so a dragged box is
      // dropped with it.
      if (size === 'content') {
        for (const target of targets) {
          cardDims = app.setWorldCardDims(currentPath, target, null) ?? cardDims;
        }
      }
      build();
    }, `${size === 'content' ? 'Fit to content' : 'Fixed height on'} ${only ? `“${noteTitle(targets[0])}”` : `${targets.length} cards`}`);
    // Content height is the only one that needs a full card; fixed height is
    // what compact and thumbnail cards already are.
    if (size === 'content' && targets.some((target) => cardModeOf(target) !== 'full')) {
      app.toast('Content height applies to full cards', 'warn', 2000);
      return;
    }
    if (already) {
      app.toast(
        only
          ? `“${noteTitle(targets[0])}” is already ${size === 'content' ? 'fit to its content' : 'a fixed-height card'}`
          : `All ${targets.length} cards are already ${size === 'content' ? 'fit to their content' : 'fixed-height'}`,
        'info',
        1800,
      );
    }
  }

  /** Sync mode classes and hidden members without rebuilding the cards. */
  function applyCardModes(indexes = null) {
    const paint = (note, index) => {
      const card = cardEls[index];
      if (!card) return;
      card.classList.toggle('is-mode-compact', cardModeOf(note.anchor) === 'compact');
      card.classList.toggle('is-mode-thumbnail', cardModeOf(note.anchor) === 'thumbnail');
      card.classList.toggle('is-group-hidden', isGroupHidden(note.anchor));
    };
    if (indexes) {
      for (const index of indexes) {
        const note = model?.notes?.[index];
        if (note) paint(note, index);
      }
      return;
    }
    (model?.notes ?? []).forEach(paint);
  }

  /** Collapse or expand one group to its summary card, as one step. */
  function setGroupCollapsed(groupId, collapsed) {
    if (!currentPath || !groups[groupId]) return;
    step(() => {
      collapsedGroups = app.setWorldGroupCollapsed(currentPath, groupId, collapsed) ?? collapsedGroups;
      build();
    }, `${collapsed ? 'Collapsed' : 'Expanded'} ${groups[groupId].name || 'Group'}`);
  }

  // The structured row for a typed node — a stat's value, a skill's level, an
  // attribute's key/value — or null for notes, whose prose is their content.
  // The prose textarea below stays for every type: links and tags live in it.
  function buildFieldsRow(note, typeId) {
    const schema = nodeFields(typeId);
    if (!schema.length) return null;
    if (schema.some((field) => field.kind === 'table')) return buildTableEditor(note);
    const type = nodeType(typeId);
    const row = el('div', { class: 'wb-fields' });
    const inputs = new Map();
    // The unit autocomplete: predetermined units, the vault's learned units,
    // and every unit currently stored anywhere in this vault. Refreshed on
    // focus and after each commit, so a hand-typed unit joins the list at once.
    let unitList = null;
    const refreshUnitList = () => {
      if (!unitList) return;
      const records = [fieldValues, ...Object.values(app.state?.world ?? {}).map((record) => record?.fields).filter(Boolean)];
      clear(unitList);
      const learned = app.state?.settings?.worldbuild?.units ?? [];
      for (const unit of unitSuggestions(records, learned)) unitList.append(el('option', { value: unit }));
    };
    for (const field of schema) {
      // A numeric field's declared range reaches the input, so its spinners,
      // steppers and validation all work from the same numbers the model
      // clamps to.
      const range = field.kind === 'number'
        ? { min: field.min, max: field.max, step: field.step }
        : {};
      const hint = fieldRangeHint(field);
      const isUnit = field.kind === 'unit';
      const stored = nodeFieldOf(fieldValues, note.anchor, field.id);
      let lastUnit = stored;
      // Seed the vault vocabulary from units that were already on cards, so
      // clearing one or deleting the card later cannot lose it.
      if (isUnit) app.rememberWorldUnit?.(stored);
      if (isUnit && !unitList) {
        unitList = el('datalist', { id: `wb-units-${note.anchor}` });
        refreshUnitList();
        row.append(unitList);
      }
      const input = el('input', {
        class: `wb-field-input${isUnit ? ' wb-unit-input' : ''}`,
        type: isUnit ? 'text' : field.kind,
        value: stored,
        placeholder: field.label,
        spellcheck: 'false',
        list: isUnit ? `wb-units-${note.anchor}` : undefined,
        title: isUnit ? 'Pick a unit, or type your own — it joins the list' : (hint ? `Allowed range: ${hint}` : undefined),
        'aria-label': `${type.label} ${field.label.toLowerCase()}${hint ? ` (${hint})` : ''} for ${note.title || 'this note'}`,
        disabled: isContentLocked(note.anchor) ? true : undefined,
        ...range,
      });
      // Numbers commit on change, not per keystroke: clamping mid-typing
      // would fight the user ("12" against a max of 10). The stored —
      // clamped — value is read back into the box afterwards. Values ride
      // in canvas history too, so a change is one undoable step — for text,
      // bracketed by focus/blur so typing is one step, not one per key.
      inputs.set(field.id, input);
      const commit = () => {
        if (isUnit) {
          if (input.value.trim()) lastUnit = input.value;
          // Clearing removes the only stored copy; keep the last value typed.
          else app.rememberWorldUnit?.(lastUnit);
        }
        fieldValues = app.setWorldNodeField(currentPath, note.anchor, type.id, field.id, input.value) ?? fieldValues;
        // Read back every box in the row: committing one end of a min/max
        // pair can move the other end with it.
        for (const [fieldId, box] of inputs) box.value = nodeFieldOf(fieldValues, note.anchor, fieldId);
        refreshUnitList();
      };
      const fieldName = `Set ${field.label.toLowerCase()} on “${note.title}”`;
      let fieldBefore = null;
      const finishFieldEdit = () => {
        // Blur is the point a hand-typed unit is complete. Remembering it here
        // keeps partial keystrokes out of the suggestions and still records
        // the unit before a later clear or card deletion.
        if (isUnit) app.rememberWorldUnit?.(input.value || lastUnit);
        if (fieldBefore === null) return;
        const before = fieldBefore;
        fieldBefore = null;
        pushStep(before, fieldName);
      };
      input.addEventListener('focus', () => {
        if (isUnit) {
          if (input.value.trim()) lastUnit = input.value;
          app.rememberWorldUnit?.(lastUnit);
        }
        refreshUnitList();
        fieldBefore = canvasSnapshot();
      });
      input.addEventListener('blur', finishFieldEdit);
      if (field.kind === 'number') {
        input.addEventListener('change', () => {
          const before = fieldBefore ?? canvasSnapshot();
          fieldBefore = null;
          commit();
          pushStep(before, fieldName);
        });
      } else {
        input.addEventListener('input', commit);
      }
      row.append(el('label', { class: 'wb-field' }, [
        el('span', { text: `${field.label}:` }),
        input,
        // The allowed range, visible beside the box — never a secret.
        hint ? el('span', { class: 'wb-field-range', text: hint }) : null,
      ]));
    }
    return row;
  }

  /**
   * A table node's editor. The markdown table is canonical: the grid is read
   * from the section on every build and every edit writes it back, so reader,
   * CLI and MCP changes cannot hide behind a saved copy. A section with more
   * than one table gets a picker; each table keeps its position and prose.
   */
  function buildTableEditor(note) {
    const noteName = note.title || 'note';
    const locked = isContentLocked(note.anchor);
    const lockNote = 'Locked content cannot be edited';
    let selectedIndex = tableSelection.get(note.anchor) ?? 0;
    let tableCount = 0;
    let table = blankTable();
    let filterQuery = '';
    let sortColumn = -1;
    let sortDirection = 'asc';
    const host = el('div', {
      class: 'wb-fields wb-table-editor',
      role: 'group',
      'aria-label': `Table for ${noteName}`,
    });
    let editBefore = null;
    let editDirty = false;
    let editName = '';
    let dragRow = null;

    /** Read the selected table from the live markdown, clamping the picker. */
    function readTable() {
      const live = model?.notes.find((candidate) => candidate.anchor === note.anchor);
      const tables = markdownTables(live?.body ?? note.body);
      tableCount = tables.length;
      const last = Math.max(0, tableCount - 1);
      selectedIndex = Math.min(Math.max(0, selectedIndex), last);
      tableSelection.set(note.anchor, selectedIndex);
      table = tables[selectedIndex]?.table ?? blankTable();
    }
    readTable();

    function persistTable() {
      const liveIndex = model.notes.findIndex((candidate) => candidate.anchor === note.anchor);
      const live = liveIndex >= 0 ? model.notes[liveIndex] : null;
      if (live) {
        const body = syncTableMarkdown(live.body, table, selectedIndex);
        if (body !== live.body) {
          model = updateNote(model, liveIndex, { body });
          commit();
        }
        tableCount = markdownTables(body).length;
      }
    }

    function beginEdit() {
      if (editBefore !== null) return;
      editBefore = canvasSnapshot(true, [note.anchor]);
      editDirty = false;
      editName = `Edit table on “${noteName}”`;
    }

    function finishEdit() {
      if (editBefore === null) return;
      const before = editBefore;
      const dirty = editDirty;
      const name = editName || `Edit table on “${noteName}”`;
      editBefore = null;
      editDirty = false;
      editName = '';
      if (dirty) pushStep(before, name, { tables: [note.anchor] });
    }

    function markEdit() {
      editDirty = true;
      persistTable();
    }

    function focusCell(row, column) {
      const input = host.querySelector(`.wb-table-cell-input[data-row="${row}"][data-col="${column}"]`);
      if (!input) return;
      input.focus();
      input.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    function focusHeader(column) {
      const input = host.querySelector(`.wb-table-header-input[data-col="${column}"]`);
      input?.focus();
    }

    function addRow(focusColumn = 0) {
      if (locked) return;
      if (table.rows.length >= TABLE_MAX_ROWS) {
        app.toast(`A table can hold at most ${TABLE_MAX_ROWS} rows`, 'warn', 2000);
        return;
      }
      finishEdit();
      const before = canvasSnapshot(true, [note.anchor]);
      table.rows.push(table.columns.map(() => ''));
      filterQuery = '';
      sortColumn = -1;
      persistTable();
      pushStep(before, `Add row to table on “${noteName}”`, { tables: [note.anchor] });
      render(() => focusCell(table.rows.length - 1, Math.min(focusColumn, table.columns.length - 1)));
    }

    function removeRow(index) {
      if (locked || index < 0 || index >= table.rows.length) return;
      finishEdit();
      const before = canvasSnapshot(true, [note.anchor]);
      table.rows.splice(index, 1);
      persistTable();
      pushStep(before, `Delete row from table on “${noteName}”`, { tables: [note.anchor] });
      const nextRow = Math.min(index, table.rows.length - 1);
      render(() => {
        if (nextRow >= 0) focusCell(nextRow, 0);
        else host.querySelector('.wb-table-add-row')?.focus();
      });
    }

    function addColumn() {
      if (locked) return;
      if (table.columns.length >= TABLE_MAX_COLUMNS) {
        app.toast(`A table can hold at most ${TABLE_MAX_COLUMNS} columns`, 'warn', 2000);
        return;
      }
      finishEdit();
      const before = canvasSnapshot(true, [note.anchor]);
      table.columns.push('');
      table.align.push('default');
      for (const row of table.rows) row.push('');
      filterQuery = '';
      sortColumn = -1;
      persistTable();
      pushStep(before, `Add column to table on “${noteName}”`, { tables: [note.anchor] });
      render(() => focusHeader(table.columns.length - 1));
    }

    function removeColumn(index) {
      if (locked || table.columns.length <= 1 || index < 0 || index >= table.columns.length) return;
      finishEdit();
      const before = canvasSnapshot(true, [note.anchor]);
      table.columns.splice(index, 1);
      table.align.splice(index, 1);
      for (const row of table.rows) row.splice(index, 1);
      if (sortColumn === index) sortColumn = -1;
      else if (sortColumn > index) sortColumn -= 1;
      persistTable();
      pushStep(before, `Delete column from table on “${noteName}”`, { tables: [note.anchor] });
      render(() => focusHeader(Math.min(index, table.columns.length - 1)));
    }

    function cycleAlign(index) {
      if (locked) return;
      finishEdit();
      const before = canvasSnapshot(true, [note.anchor]);
      const current = table.align[index] ?? 'default';
      const next = TABLE_ALIGNMENTS[(TABLE_ALIGNMENTS.indexOf(current) + 1) % TABLE_ALIGNMENTS.length];
      table = setTableColumnAlign(table, index, next);
      persistTable();
      pushStep(before, `Align column ${index + 1} on “${noteName}”`, { tables: [note.anchor] });
      render(() => focusHeader(index));
    }

    function selectTable(index) {
      finishEdit();
      selectedIndex = Math.max(0, index);
      tableSelection.set(note.anchor, selectedIndex);
      filterQuery = '';
      sortColumn = -1;
      readTable();
      render();
    }

    function moveRow(from, to) {
      if (locked || filterQuery.trim() || sortColumn >= 0) return;
      finishEdit();
      const before = canvasSnapshot(true, [note.anchor]);
      table = moveTableRow(table, from, to);
      persistTable();
      pushStep(before, `Move row in table on “${noteName}”`, { tables: [note.anchor] });
      render(() => focusRow(to));
    }

    function focusRow(index) {
      const row = host.querySelector(`.wb-table tbody tr[data-source-row="${index}"]`);
      const head = row?.querySelector('.wb-table-row-head');
      head?.focus();
      row?.scrollIntoView({ block: 'nearest' });
    }

    function pasteAt(row, column, text) {
      if (locked) return false;
      const block = parseTablePaste(text);
      const width = Math.max(0, ...block.map((cells) => cells.length));
      if (block.length < 2 && width < 2) return false;
      beginEdit();
      const clipped = block.length > TABLE_MAX_ROWS
        || width > TABLE_MAX_COLUMNS
        || row + block.length > TABLE_MAX_ROWS
        || column + width > TABLE_MAX_COLUMNS;
      table = pasteTableData(table, block, { row, column });
      editName = `Paste into table on “${noteName}”`;
      markEdit();
      // A paste is a complete structural edit: record it now rather than
      // waiting for a blur that may not arrive after the grid is rebuilt.
      finishEdit();
      const lastRow = Math.min(table.rows.length - 1, row + block.length - 1);
      const lastColumn = Math.min(table.columns.length - 1, column + width - 1);
      render(() => focusCell(Math.max(0, lastRow), Math.max(0, lastColumn)));
      if (clipped) app.toast(`Paste was clipped to ${TABLE_MAX_ROWS} rows and ${TABLE_MAX_COLUMNS} columns`, 'warn', 2600);
      return true;
    }

    function render(afterRender = null) {
      const previousScroll = host.querySelector('.wb-table-scroll');
      const scrollTop = previousScroll?.scrollTop ?? 0;
      const scrollLeft = previousScroll?.scrollLeft ?? 0;
      clear(host);

      const scroller = el('div', { class: 'wb-table-scroll' });
      const tableEl = el('table', {
        class: 'wb-table',
        'aria-label': `Table for ${noteName}`,
        style: `min-width:${28 + table.columns.length * 68}px`,
      });
      const thead = el('thead');
      const headRow = el('tr', {}, el('th', { class: 'wb-table-corner', scope: 'col', 'aria-label': 'Row number' }, '#'));
      table.columns.forEach((value, column) => {
        const alignment = table.align[column] ?? 'default';
        const header = el('input', {
          class: 'wb-table-header-input',
          type: 'text',
          value,
          placeholder: `Heading ${column + 1}`,
          maxlength: TABLE_HEADER_MAX_LENGTH,
          spellcheck: 'false',
          'aria-label': `Column ${column + 1} heading for ${noteName}`,
          'data-col': column,
          disabled: locked ? true : undefined,
          title: locked ? lockNote : 'Edit this column heading',
          style: alignment === 'center' ? 'text-align:center' : alignment === 'right' ? 'text-align:right' : undefined,
        });
        header.addEventListener('focus', beginEdit);
        header.addEventListener('input', () => {
          table.columns[column] = header.value;
          markEdit();
        });
        header.addEventListener('blur', finishEdit);
        header.addEventListener('keydown', (event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault();
          if (table.rows.length) focusCell(0, column);
          else addRow(column);
        });
        const remove = el('button', {
          class: 'wb-table-del',
          type: 'button',
          text: '×',
          title: locked
            ? lockNote
            : table.columns.length <= 1
              ? 'A table needs at least one column'
              : 'Delete this column',
          'aria-label': `Delete column ${column + 1}`,
          disabled: locked || table.columns.length <= 1 ? true : undefined,
          onclick: () => removeColumn(column),
        });
        const alignButton = el('button', {
          class: `wb-table-align is-${alignment}`,
          type: 'button',
          text: alignment === 'center' ? '↔' : alignment === 'right' ? '→' : alignment === 'left' ? '←' : '—',
          title: locked
            ? lockNote
            : `Column alignment: ${alignment} — click to cycle default, left, centre, right`,
          'aria-label': `Alignment for column ${column + 1}: ${alignment}`,
          disabled: locked ? true : undefined,
          onclick: () => cycleAlign(column),
        });
        headRow.append(el('th', { class: 'wb-table-header-cell', scope: 'col' }, [
          el('div', { class: 'wb-table-header-wrap' }, [header, alignButton, remove]),
        ]));
      });
      thead.append(headRow);
      tableEl.append(thead);

      const tbody = el('tbody');
      const viewActive = Boolean(filterQuery.trim()) || sortColumn >= 0;
      const sourceRows = tableRowOrder(table, { query: filterQuery, sortColumn, sortDirection });
      if (!sourceRows.length) {
        tbody.append(el('tr', {}, el('td', { class: 'wb-table-empty', colspan: table.columns.length + 1 }, [
          el('span', { text: viewActive ? 'No rows match this view' : 'No rows yet — paste or add one' }),
        ])));
      }
      sourceRows.forEach((rowIndex) => {
        const row = table.rows[rowIndex];
        const reorderable = !locked && !viewActive;
        const tr = el('tr', { dataset: { sourceRow: String(rowIndex) } });
        const rowHead = el('th', {
          class: 'wb-table-row-head',
          scope: 'row',
          tabindex: '0',
          draggable: reorderable ? 'true' : undefined,
          title: reorderable
            ? 'Drag this row number to reorder — the markdown rows move with it'
            : viewActive
              ? 'Clear the sort and filter view to reorder rows'
              : lockNote,
        }, [
          el('span', { class: 'wb-table-row-num', text: String(rowIndex + 1) }),
          el('button', {
            class: 'wb-table-del',
            type: 'button',
            text: '×',
            title: locked ? lockNote : 'Delete this row',
            'aria-label': `Delete row ${rowIndex + 1}`,
            disabled: locked ? true : undefined,
            onclick: () => removeRow(rowIndex),
          }),
        ]);
        const remove = rowHead.querySelector('.wb-table-del');
        remove?.addEventListener('dragstart', (event) => event.preventDefault());
        if (reorderable) {
          rowHead.addEventListener('dragstart', (event) => {
            dragRow = rowIndex;
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', String(rowIndex));
            tr.classList.add('is-row-dragging');
          });
          rowHead.addEventListener('dragend', () => {
            dragRow = null;
            host.querySelectorAll('.is-row-dragging, .is-row-drop').forEach((node) => node.classList.remove('is-row-dragging', 'is-row-drop'));
          });
          tr.addEventListener('dragover', (event) => {
            if (dragRow === null || dragRow === rowIndex) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            tr.classList.add('is-row-drop');
          });
          tr.addEventListener('dragleave', () => tr.classList.remove('is-row-drop'));
          tr.addEventListener('drop', (event) => {
            event.preventDefault();
            tr.classList.remove('is-row-drop');
            if (dragRow === null || dragRow === rowIndex) return;
            const from = dragRow;
            dragRow = null;
            moveRow(from, rowIndex);
          });
        }
        tr.append(rowHead);
        row.forEach((value, column) => {
          const alignment = table.align[column] ?? 'default';
          const input = el('input', {
            class: 'wb-table-cell-input',
            type: 'text',
            value,
            maxlength: TABLE_CELL_MAX_LENGTH,
            spellcheck: 'false',
            'aria-label': `Row ${rowIndex + 1}, column ${column + 1} for ${noteName}`,
            'data-row': rowIndex,
            'data-col': column,
            disabled: locked ? true : undefined,
            title: locked ? lockNote : undefined,
            style: alignment === 'center' ? 'text-align:center' : alignment === 'right' ? 'text-align:right' : undefined,
          });
          input.addEventListener('focus', beginEdit);
          input.addEventListener('input', () => {
            table.rows[rowIndex][column] = input.value;
            markEdit();
          });
          input.addEventListener('blur', finishEdit);
          input.addEventListener('paste', (event) => {
            const text = event.clipboardData?.getData('text/plain') ?? '';
            if (!text.includes('\t') && !text.includes('\n') && !text.includes(',')) return;
            if (pasteAt(rowIndex, column, text)) event.preventDefault();
          });
          input.addEventListener('keydown', (event) => {
            if (event.key === 'Escape') {
              input.blur();
              return;
            }
            if (event.key !== 'Enter') return;
            event.preventDefault();
            const shownIndex = sourceRows.indexOf(rowIndex);
            if (event.shiftKey) {
              if (shownIndex > 0) focusCell(sourceRows[shownIndex - 1], column);
            } else if (shownIndex >= 0 && shownIndex < sourceRows.length - 1) {
              focusCell(sourceRows[shownIndex + 1], column);
            } else if (!viewActive) {
              addRow(column);
            }
          });
          tr.append(el('td', {}, input));
        });
        tbody.append(tr);
      });
      tableEl.append(tbody);
      scroller.append(tableEl);

      const addRowButton = el('button', {
        class: 'btn btn-ghost btn-mini wb-table-add-row',
        type: 'button',
        text: '+ Row',
        title: locked
          ? lockNote
          : table.rows.length >= TABLE_MAX_ROWS
            ? `A table can hold at most ${TABLE_MAX_ROWS} rows`
            : 'Add a row at the bottom',
        disabled: locked || table.rows.length >= TABLE_MAX_ROWS ? true : undefined,
        onclick: () => addRow(0),
      });
      const addColumnButton = el('button', {
        class: 'btn btn-ghost btn-mini',
        type: 'button',
        text: '+ Column',
        title: locked
          ? lockNote
          : table.columns.length >= TABLE_MAX_COLUMNS
            ? `A table can hold at most ${TABLE_MAX_COLUMNS} columns`
            : 'Add a column on the right',
        disabled: locked || table.columns.length >= TABLE_MAX_COLUMNS ? true : undefined,
        onclick: addColumn,
      });
      const pickerTables = markdownTables(model?.notes.find((candidate) => candidate.anchor === note.anchor)?.body ?? note.body);
      const picker = tableCount > 1 && pickerTables.length > 1
        ? el('select', {
            class: 'wb-table-picker',
            'aria-label': `Table to edit in ${noteName}`,
            title: 'This section has several markdown tables — each keeps its place',
            onchange: (event) => selectTable(Number(event.currentTarget.value)),
          }, pickerTables.map((hit, index) => el('option', {
            value: String(index),
            text: `Table ${index + 1}${hit.table.columns[0]?.trim() ? ` · ${hit.table.columns[0].trim()}` : ''}`,
          })))
        : null;
      if (picker) picker.value = String(selectedIndex);

      const filter = el('input', {
        class: 'wb-table-filter',
        type: 'search',
        value: filterQuery,
        placeholder: 'Filter rows…',
        spellcheck: 'false',
        'aria-label': `Filter rows in table for ${noteName}`,
        title: 'Filter this view only — the markdown row order is unchanged',
      });
      filter.addEventListener('input', () => {
        const caret = filter.selectionStart ?? filter.value.length;
        filterQuery = filter.value;
        render(() => {
          const next = host.querySelector('.wb-table-filter');
          next?.focus();
          next?.setSelectionRange(caret, caret);
        });
      });
      const sort = el('select', {
        class: 'wb-table-sort',
        'aria-label': `Sort rows in table for ${noteName}`,
        title: 'Sort this view only — the markdown row order is unchanged',
        onchange: (event) => {
          sortColumn = Number(event.currentTarget.value);
          render();
        },
      }, [
        el('option', { value: '-1', text: 'Row order' }),
        ...table.columns.map((column, index) => el('option', {
          value: String(index),
          text: `Sort: ${column.trim() || `Column ${index + 1}`}`,
        })),
      ]);
      sort.value = String(sortColumn);
      const sortDirectionButton = sortColumn >= 0
        ? el('button', {
            class: 'btn btn-ghost btn-mini wb-table-direction',
            type: 'button',
            text: sortDirection === 'asc' ? '↑' : '↓',
            title: sortDirection === 'asc' ? 'Ascending — click for descending' : 'Descending — click for ascending',
            'aria-label': `Sort direction: ${sortDirection}`,
            onclick: () => {
              sortDirection = sortDirection === 'asc' ? 'desc' : 'asc';
              render();
            },
          })
        : null;
      const clearView = viewActive
        ? el('button', {
            class: 'btn btn-ghost btn-mini',
            type: 'button',
            text: 'Clear view',
            title: 'Show every row in markdown order again',
            onclick: () => {
              filterQuery = '';
              sortColumn = -1;
              render();
            },
          })
        : null;
      const sourceBadge = el('span', {
        class: 'wb-table-source',
        text: 'markdown',
        title: 'Read from and written to the markdown table — paste TSV/CSV into a cell, drag a row number to reorder, or use a heading arrow to change alignment',
      });
      const rowSummary = viewActive
        ? `${sourceRows.length} of ${table.rows.length} rows`
        : `${table.columns.length} × ${table.rows.length}`;
      const bar = el('div', { class: 'wb-table-bar' }, [
        addRowButton,
        addColumnButton,
        picker,
        sourceBadge,
        el('span', { class: 'wb-table-size', text: rowSummary }),
      ]);
      const viewBar = el('div', { class: 'wb-table-bar wb-table-view' }, [
        filter,
        sort,
        sortDirectionButton,
        clearView,
      ]);
      host.append(scroller, bar, viewBar);
      scroller.scrollTop = scrollTop;
      scroller.scrollLeft = scrollLeft;
      if (afterRender) afterRender();
      if (host.isConnected && isContentSized(note.anchor)) {
        sizeCanvas();
        scheduleEdges();
      }
    }

    render();
    return host;
  }

  /**
   * A card's press-time work, whatever the pointer type: lift it above any
   * card it overlaps, and let the selection modifier pick it without starting
   * a drag. Returns true when the press was a pick and must not continue into
   * a drag or touch hold.
   */
  function cardPress(event, anchor) {
    if (event.button !== 0) return false;
    // The lift is view state: it lasts this visit and never joins the vein's
    // record or its history. A buried card is never left half hidden while it
    // is being worked on.
    if (overlapsAnotherCard(anchor)) raiseCard(anchor);
    // Ctrl+click — Cmd+click on a Mac, where Ctrl+click is the secondary click
    // — picks this card from anywhere on it, title and prose included. The
    // press is taken in the capture phase so the field under the pointer never
    // starts an edit: picking a card is not typing in it.
    if (!selectionClick(event)) return false;
    if (event.target.closest?.('.wb-resize, button, a, select')) return false;
    event.preventDefault();
    event.stopPropagation();
    toggleSelected(anchor);
    return true;
  }

  /** At overview zoom a press picks the card before it moves or forges. */
  function pickOverviewCard(anchor) {
    if (!isOverviewZoom() || selected.has(anchor)) return;
    setSelection([anchor]);
  }

  /**
   * The pointer gestures a card and its head share, whichever form the card was
   * built in: rise above what it overlaps, Ctrl+click to pick it, drag it (and
   * its selection), double-click to centre it. The icon form passes itself as
   * its own head, so the same gestures survive the low-zoom handoff.
   */
  function wireCardGestures(card, head, { index, note }) {
    card.addEventListener('pointerdown', (event) => {
      cardPress(event, model.notes[index]?.anchor ?? note.anchor);
    }, true);

    /** Start a card grab: a drag carries it (and the picked set it belongs to).
     * Below 75% a plain grab also picks the card, because its content no longer
     * takes clicks of its own. */
    function grabCard(event) {
      if (event.button !== 0) return;
      if (event.target.closest?.('input, button, select, textarea')) return;
      pickOverviewCard(note.anchor);
      // A picked card can carry the whole selection with it; a solo card
      // moves on its own, and dropping it inside or outside a group's box
      // decides its membership. The tab is the handle that moves a nest.
      // Locked cards never move: a selection drag carries only its free
      // cards, and dragging a locked card itself is refused.
      const pickingSelection = selected.has(note.anchor) && selected.size > 1;
      const anchors = (pickingSelection ? [...selected] : [note.anchor])
        .filter((anchor) => !isAnchorLocked(anchor) && !isAnchorFrozen(anchor));
      if (!anchors.length) {
        contentLockedToast(note.anchor);
        event.preventDefault();
        return;
      }
      dragMembers(anchors, event, card, { joinable: !pickingSelection, selection: pickingSelection });
    }

    head.addEventListener('pointerdown', grabCard);
    if (head !== card) {
      // Below 75% the card content is inert, so the body becomes a grab surface
      // as well: drag it, or Ctrl+click to add it to the selection.
      card.addEventListener('pointerdown', (event) => {
        if (event.button !== 0 || !isOverviewZoom()) return;
        if (event.target.closest?.('.wb-card-head, .wb-resize, .wb-fold-toggle')) return;
        grabCard(event);
      });
    }
    // Double-click the head to centre the card in the viewport.
    head.addEventListener('dblclick', (event) => {
      if (event.target.closest?.('input, button, select, textarea')) return;
      centreOn(index);
    });
  }

  /**
   * A card as the icon handoff draws it: its anchored box, its type icon and its
   * forge port, and nothing else. At overview scale this is the whole of a
   * card, so the canvas holds a few nodes per visible card instead of sixty.
   */
  function buildIconCard(note, index) {
    const pos = positionOf(index);
    const accent = app.colorFor('section', { path: currentPath, anchor: note.anchor });
    const type = nodeTypeOf(nodeTypes, note.anchor);
    const card = el('article', {
      class: `wb-card is-icon-form${selected.has(note.anchor) ? ' is-selected' : ''}${isGroupHidden(note.anchor) ? ' is-group-hidden' : ''}${isFolded(note.anchor) ? ' is-folded' : ''}${searchMatches.some((m) => m.anchor === note.anchor) ? ' is-search-hit' : ''}${searchMatches[searchCurrent]?.anchor === note.anchor ? ' is-search-current' : ''}${isolatedAnchors && !isolatedAnchors.has(note.anchor) ? ' is-dimmed' : ''}${isAnchorPinned(note.anchor) ? ' is-pinned' : ''}`,
      style: `left:${pos.x}px; top:${pos.y}px; border-left-color:${accent};${sizeStyleOf(note.anchor)}`,
      'data-note': String(index),
      'data-anchor': note.anchor,
      // The keyboard and the card menu still find it: both are handled by the
      // stage, off the card's own anchor.
      tabindex: '0',
      'aria-haspopup': 'menu',
      'aria-keyshortcuts': 'Shift+F10 Shift+R',
      title: note.title,
      'aria-label': note.title,
    });
    // The type icon in the node's own colour, when it has one, exactly as the
    // semantic face showed it before the handoff. The icon sits in a pill: at
    // this scale the chip is the whole of a node, and a chip stays visible
    // where a bare glyph only a few pixels wide would not.
    const icon = el('span', { class: 'wb-icon', 'aria-hidden': 'true', text: type.icon ?? '' });
    const tint = nodeColors[note.anchor] ?? type.color;
    if (tint) icon.style.color = tint;
    card.append(el('span', { class: 'wb-icon-pill', 'aria-hidden': 'true' }, [icon]));
    card.append(linkHandle(note.anchor, `“${note.title || 'this card'}”`));
    wireCardGestures(card, card, { index, note });
    return card;
  }

  function buildCard(note, index) {
    const pos = positionOf(index);
    const accent = app.colorFor('section', { path: currentPath, anchor: note.anchor });
    const type = nodeTypeOf(nodeTypes, note.anchor);
    const lockedGroup = lockedGroupOf(note.anchor);
    const frozenGroup = frozenGroupOf(note.anchor);
    const nodeFrozen = isNodeFrozen(note.anchor);
    const frozen = nodeFrozen || Boolean(frozenGroup);
    const locked = Boolean(lockedGroup);
    const noteLocked = isNodeLocked(note.anchor);
    const contentLocked = locked || noteLocked;
    const notePinned = isAnchorPinned(note.anchor);
    const lockTitle = nodeFrozen
      ? `“${note.title || 'This note'}” is frozen (Static) — right-click it and choose Unfreeze to edit it`
      : frozenGroup
        ? `“${note.title || 'This note'}” is inside frozen group “${frozenGroup.name || 'Group'}” — right-click that group and choose Unfreeze`
        : locked
          ? `“${note.title || 'This note'}” is in locked group “${lockedGroup.name || 'Group'}” — click its padlock to unlock it`
          : noteLocked
            ? `“${note.title || 'This note'}” is locked read-only — click its padlock to unlock it`
            : undefined;
    const mode = cardModeOf(note.anchor);
    const card = el('article', {
      class: `wb-card wb-level-${note.level}${mode === 'compact' ? ' is-mode-compact' : ''}${mode === 'thumbnail' ? ' is-mode-thumbnail' : ''}${isContentSized(note.anchor) ? ' is-content-sized' : ''}${isGroupHidden(note.anchor) ? ' is-group-hidden' : ''}${selected.has(note.anchor) ? ' is-selected' : ''}${locked ? ' is-locked' : ''}${frozen ? ' is-frozen' : ''}${notePinned ? ' is-pinned' : ''}${isFolded(note.anchor) ? ' is-folded' : ''}${searchMatches.some((m) => m.anchor === note.anchor) ? ' is-search-hit' : ''}${searchMatches[searchCurrent]?.anchor === note.anchor ? ' is-search-current' : ''}${isolatedAnchors && !isolatedAnchors.has(note.anchor) ? ' is-dimmed' : ''}`,
      style: `left:${pos.x}px; top:${pos.y}px; border-left-color:${accent};${sizeStyleOf(note.anchor)}`,
      'data-note': String(index),
      'data-anchor': note.anchor,
      // A card is a keyboard stop of its own, so Shift+F10 can open its menu
      // without having to tab through the controls in its head first.
      tabindex: '0',
      'aria-haspopup': 'menu',
      'aria-keyshortcuts': 'Shift+F10 Shift+R',
      title: mode === 'thumbnail' ? note.title : undefined,
    });

    // The chip is the type's icon in its colour — the node's explicit
    // colour, when it has one, in its type's — and the heading level
    // survives only as a tooltip now that the icon stands in for it.
    const typeChip = el('span', { class: 'wb-level' });
    const paintTypeChip = (typeId) => {
      const record0 = NODE_TYPES.find((t) => t.id === typeId) ?? NODE_TYPES[0];
      typeChip.textContent = record0.icon ?? '';
      typeChip.style.color = nodeColors[note.anchor] ?? record0.color ?? '';
      typeChip.title = `${record0.label} · heading level ${note.level}`;
    };
    paintTypeChip(type.id);
    const typeSelect = el('select', {
      class: 'wb-type',
      style: (nodeColors[note.anchor] ?? type.color) ? `color:${nodeColors[note.anchor] ?? type.color}` : undefined,
      'aria-label': `Type of ${note.title || 'this note'}`,
      title: contentLocked ? lockTitle : 'What this node is (a note holds markdown, diagrams included)',
      disabled: contentLocked ? true : undefined,
    });
    for (const candidate of NODE_TYPES) {
      typeSelect.append(el('option', { value: candidate.id, text: candidate.label }));
    }
    typeSelect.value = type.id;
    typeSelect.addEventListener('change', () => {
      const nextId = typeSelect.value;
      const label = NODE_TYPES.find((t) => t.id === nextId)?.label ?? nextId;
      // A type change is a canvas change like any other: one undo puts the
      // old type (and its field values) back. Table is the one type whose
      // markdown and grid meet. The markdown table is already canonical, so
      // entering and leaving Table mode never has to copy a saved grid over
      // the prose; the grid simply appears beside the table the section has.
      step(() => {
        nodeTypes = app.setWorldNodeType(currentPath, note.anchor, nextId) ?? nodeTypes;
      }, `Set type on “${note.title || 'note'}” to ${label}`);
      // The fields row and the prose editor are both type-specific (Table
      // swaps the prose for a caption), so rebuild the card instead of only
      // replacing the fields row.
      build();
      app.toast(`“${note.title || 'note'}” is a ${label.toLowerCase()}`, 'ok', 1500);
    });
    // The node's embedded image, when it has one: a medium-sized icon in
    // the head, before the type chip — the face of the node. File-backed
    // references load once and cache; legacy inline data URLs draw as-is.
    const imageRef = nodeImages[note.anchor];
    let nodeImage = null;
    if (imageRef) {
      nodeImage = el('img', {
        class: 'wb-node-image',
        alt: `Image for ${note.title || 'this note'}`,
        draggable: 'false',
      });
      if (isInlineImage(imageRef)) {
        nodeImage.src = imageRef;
      } else if (nodeImageCache.has(imageRef)) {
        nodeImage.src = nodeImageCache.get(imageRef);
      } else {
        const metaName = nodeImageMetaName(imageRef);
        if (metaName) {
          app.readNodeImageFile?.(metaName).then((dataUrl) => {
            if (typeof dataUrl === 'string' && dataUrl) {
              nodeImageCache.set(imageRef, dataUrl);
              if (nodeImage.isConnected) nodeImage.src = dataUrl;
            }
          }).catch(() => {});
        }
      }
    }
    const title = el('input', {
      class: 'wb-card-title',
      value: note.title,
      spellcheck: 'false',
      'aria-label': `Note title: ${note.title}`,
      disabled: contentLocked ? true : undefined,
    });
    const fold = foldToggle(note.anchor);
    const linkFrom = linkHandle(note.anchor, `“${note.title || 'this card'}”`);
    const remove = el('button', {
      class: 'wb-card-del', type: 'button', title: contentLocked ? lockTitle : 'Delete this note', text: '✕',
      disabled: contentLocked ? true : undefined,
    });
    const head = el('div', { class: 'wb-card-head' }, [
      fold,
      el('span', { class: 'wb-grip', text: '⠿', title: frozen || locked ? lockTitle : 'Drag to move this note' }),
      notePinned ? el('span', { class: 'wb-pin', text: '📌', title: 'Pinned — Arrange works around this card' }) : null,
      contentLocked ? el('button', {
        class: `wb-pin wb-node-lock${frozen ? ' is-frozen' : ''}`,
        type: 'button',
        text: frozen ? '❄' : '🔒',
        title: lockTitle ?? 'Content locked read-only — click to unlock',
        'aria-label': lockTitle ?? 'Unlock content',
        onclick: (event) => {
          event.stopPropagation();
          unlockCardFromIcon(note.anchor);
        },
      }) : null,
      nodeImage,
      typeChip,
      typeSelect,
      title,
      linkFrom,
      remove,
    ]);
    const fieldsRow = buildFieldsRow(note, type.id);

    const body = el('textarea', {
      class: 'wb-card-body hidden',
      spellcheck: 'false',
      'aria-label': type.id === 'table' ? `Caption for ${note.title}` : `Prose for ${note.title}`,
      disabled: contentLocked ? true : undefined,
    });
    const tableMode = type.id === 'table';
    const sectionTables = tableMode ? markdownTables(note.body) : [];
    const multiTable = sectionTables.length > 1;
    body.value = tableMode && !multiTable ? tableCaptionOf(note.body) : note.body;
    if (tableMode) {
      body.classList.add('wb-table-caption-body');
      body.placeholder = 'Write a caption in markdown. It stays outside the table.';
    }

    // The prose rendered the way the reader shows it, until it is clicked.
    // Clicking (when not locked) swaps in the source textarea; leaving the
    // textarea swaps back, so the card reads as markdown at rest.
    const rendered = el('div', {
      class: `wb-card-rendered markdown-body${tableMode ? ' wb-table-caption-preview' : ''}`,
      'aria-label': tableMode ? `Rendered caption for ${note.title}` : `Rendered prose for ${note.title}`,
      tabindex: contentLocked ? undefined : '0',
      title: contentLocked ? lockTitle : 'Click to edit',
    });
    const paintRendered = () => {
      const live = model.notes[index];
      const raw = live ? live.body : note.body;
      const text = tableMode ? tableCaptionOf(raw) : raw;
      rendered.classList.toggle('is-caption-empty', tableMode && !text.trim());
      if (tableMode && !text.trim()) {
        clear(rendered).append(el('span', {
          class: 'wb-caption-empty',
          text: contentLocked ? 'No caption' : 'Add a caption in markdown…',
        }));
        return;
      }
      const out = renderMarkdown(text, {
        currentPath,
        resolveLink: (link) => app.resolveLink(link, currentPath),
        colorFor: (kind, parts) => app.colorFor(kind, parts),
      });
      clear(rendered).innerHTML = out.html;
      renderMermaidIn(rendered, out.mermaid, app.mermaid);
    };
    paintRendered();
    // A content-sized card has no fixed box: while its textarea is on screen
    // it carries the prose, so it grows to its scroll height and the card
    // follows. At rest the rendered prose sets the height instead.
    const growBody = () => {
      if (!isContentSized(note.anchor) || body.classList.contains('hidden')) return;
      body.style.height = 'auto';
      body.style.height = `${body.scrollHeight}px`;
      sizeCanvas();
      scheduleEdges();
    };
    const editBody = () => {
      if (contentLocked) {
        contentLockedToast(note.anchor);
        return;
      }
      const live = model.notes[index];
      body.value = tableMode ? tableCaptionOf(live?.body ?? note.body) : (live?.body ?? note.body);
      rendered.classList.add('hidden');
      body.classList.remove('hidden');
      body.focus();
      growBody();
    };
    const doneEditing = () => {
      body.style.height = '';
      paintRendered();
      body.classList.add('hidden');
      rendered.classList.remove('hidden');
    };
    rendered.addEventListener('click', (event) => {
      // A wiki link still navigates; the rest of the rendered prose edits.
      if (event.target.closest('a')) return;
      editBody();
    });
    rendered.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        editBody();
      }
    });
    body.addEventListener('blur', () => {
      if (!body.classList.contains('hidden')) doneEditing();
    });
    body.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        body.blur();
      }
    });

    const captionLabel = tableMode
      ? el('div', { class: 'wb-caption-label' }, [
          el('span', { text: 'Caption' }),
          el('span', { class: 'wb-caption-hint', text: 'markdown outside the table' }),
        ])
      : null;
    const multiTableNote = multiTable
      ? el('div', { class: 'wb-table-note' }, [
          el('strong', { text: `${sectionTables.length} markdown tables` }),
          el('span', { text: ' — pick one above. Captions stay in the reader so every table keeps its place.' }),
        ])
      : null;

    const tagsRow = el('div', { class: 'wb-tags' });
    const words = el('span', { class: 'wb-words' });
    // Links live in the node's right-click menu now — the card itself keeps no
    // "Link to" chrome, just its tags and word count.
    const foot = el('div', { class: 'wb-card-foot' }, [tagsRow, words]);
    const refreshWords = () => {
      const live = model.notes[index];
      if (live) words.textContent = `${countWords(live.title) + countWords(live.body)} words`;
      refreshSemantic();
      if (selected.has(note.anchor)) scheduleInspector();
    };

    // Thumbnail mode's face: the node's image full-bleed, or its initial
    // when it has none — compact mode instead keeps a one-line meta row.
    let thumb = null;
    if (mode === 'thumbnail') {
      thumb = el('div', { class: 'wb-thumb' });
      if (imageRef) {
        const cover = el('img', { class: 'wb-thumb-img', alt: '', draggable: 'false' });
        if (isInlineImage(imageRef)) {
          cover.src = imageRef;
        } else if (nodeImageCache.has(imageRef)) {
          cover.src = nodeImageCache.get(imageRef);
        } else {
          const metaName = nodeImageMetaName(imageRef);
          if (metaName) {
            app.readNodeImageFile?.(metaName).then((dataUrl) => {
              if (typeof dataUrl === 'string' && dataUrl) {
                nodeImageCache.set(imageRef, dataUrl);
                if (cover.isConnected) cover.src = dataUrl;
              }
            }).catch(() => {});
          }
        }
        thumb.append(cover);
      } else {
        thumb.append(el('span', { class: 'wb-thumb-initial', text: (note.title ?? '?').trim().charAt(0).toUpperCase() || '?', style: `color:${accent}` }));
      }
      thumb.append(el('span', { class: 'wb-thumb-title', text: note.title }));
    }
    const metaLine = mode === 'compact'
      ? el('div', { class: 'wb-meta-line' }, [
          el('span', { class: 'wb-meta-type', text: type.label, style: `color:${nodeColors[note.anchor] ?? type.color ?? ''}` }),
          el('span', { text: `· ${note.links?.length ?? 0} link${(note.links?.length ?? 0) === 1 ? '' : 's'}` }),
          el('span', { text: `· ${note.body?.trim() ? `${note.body.trim().split(/\s+/).length} words` : 'no prose'}` }),
        ])
      : null;

    // Below the summary scale the real card is too small to read, so it wears
    // this summary instead. The tile is decorative and takes no pointer events;
    // the card below still receives the drag, context menu and selection
    // gestures.
    const semantic = semanticTile({
      icon: type.icon,
      typeLabel: type.label,
      title: note.title || 'Untitled',
      accent,
      typeColor: nodeColors[note.anchor] ?? type.color,
      className: 'wb-card-semantic',
      flags: [
        frozen
          ? { glyph: '❄', title: lockTitle ?? 'Frozen (Static)', className: 'is-frozen' }
          : noteLocked || locked
            ? { glyph: '🔒', title: lockTitle ?? 'Locked' }
            : notePinned ? { glyph: '📌', title: 'Pinned' } : null,
      ].filter(Boolean),
    });
    const semanticLinks = el('span', { class: 'wb-semantic-count' });
    const semanticWords = el('span', { class: 'wb-semantic-count' });
    semantic.meta.append(
      semanticLinks,
      el('span', { class: 'wb-semantic-dot', text: '·' }),
      semanticWords,
    );
    /** Keep the summary honest while a title or prose is edited at full size. */
    function refreshSemantic() {
      const live = model.notes[index];
      if (!live) return;
      const title = live.title || 'Untitled';
      const links = live.links?.length ?? 0;
      const words = countWords(live.title) + countWords(live.body);
      const linkLabel = `${links} link${links === 1 ? '' : 's'}`;
      const wordLabel = `${words} word${words === 1 ? '' : 's'}`;
      semantic.title.textContent = title;
      semanticLinks.textContent = linkLabel;
      semanticLinks.title = linkLabel;
      semanticWords.textContent = `${words}w`;
      semanticWords.title = wordLabel;
      semantic.tile.title = `${title} — ${type.label} · ${linkLabel} · ${wordLabel}`;
    }

    // appendAll, not append: a note's fields row is null, and `append(null)`
    // inserts the literal text "null" (dom.js says so itself).
    // Attachments and URLs sit under the prose, above the tags, as part of
    // the card's content: they open on click and are removed in place.
    const resourceStrip = (() => {
      const entry = nodeResources[note.anchor];
      const files = entry?.files ?? [];
      const urls = entry?.urls ?? [];
      if (!files.length && !urls.length) return null;
      const wrap = el('div', { class: 'wb-resources' });
      for (const file of files) {
        wrap.append(el('div', { class: 'wb-resource' }, [
          el('button', {
            class: 'wb-resource-link',
            type: 'button',
            title: `Open “${file.name}”${file.size ? ` (${formatBytes(file.size)})` : ''}`,
            onclick: () => {
              const metaName = nodeFileMetaName(file.ref);
              if (!metaName) return;
              void app.openNodeAttachmentFile?.(metaName, file.name)?.catch((error) => {
                app.toast(`Could not open “${file.name}”: ${error.message}`, 'warn', 2400);
              });
            },
          }, [
            el('span', { class: 'wb-resource-icon', text: '📎' }),
            el('span', { class: 'wb-resource-name', text: file.name }),
          ]),
          file.size ? el('span', { class: 'wb-resource-meta', text: formatBytes(file.size) }) : null,
          contentLocked ? null : el('button', {
            class: 'wb-resource-x',
            type: 'button',
            text: '✕',
            title: 'Remove this attachment',
            onclick: () => removeNodeResource(note.anchor, 'files', file.ref),
          }),
        ]));
      }
      for (const link of urls) {
        wrap.append(el('div', { class: 'wb-resource' }, [
          el('button', {
            class: 'wb-resource-link',
            type: 'button',
            title: link.url,
            onclick: () => app.openExternal(link.url),
          }, [
            el('span', { class: 'wb-resource-icon', text: '↗' }),
            el('span', { class: 'wb-resource-name', text: link.label }),
          ]),
          contentLocked ? null : el('button', {
            class: 'wb-resource-x',
            type: 'button',
            text: '✕',
            title: 'Remove this URL',
            onclick: () => removeNodeResource(note.anchor, 'urls', link.url),
          }),
        ]));
      }
      return wrap;
    })();

    appendAll(card, [
      head,
      fieldsRow,
      metaLine,
      multiTable ? null : captionLabel,
      multiTable ? null : rendered,
      multiTable ? null : body,
      multiTableNote,
      resourceStrip,
      foot,
      thumb,
      semantic.tile,
    ]);

    // The corner handle: a drag sizes this note; a double-click gives it the
    // designed box back. Only full cards have a box to size (compact and
    // thumbnail cards keep theirs, and a folded one is just its head).
    if (mode === 'full') {
      const resize = el('span', {
        class: 'wb-resize',
        title: 'Drag the corner to resize this note — double-click to reset its size',
      });
      resize.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        const anchor = model.notes[index]?.anchor ?? note.anchor;
        if (isAnchorLocked(anchor) || isAnchorFrozen(anchor)) {
          contentLockedToast(anchor);
          return;
        }
        // One drag is one undo step, and the snapshot is taken before the
        // first frame moves the corner.
        beginStep('Resized a card');
        const box = rectOf(index);
        resizing = {
          index,
          anchor,
          el: card,
          startW: box.width,
          startH: box.height,
          // The box the drag began from, and every other card at its own
          // starting place: the push is measured from these, so returning the
          // corner to its first size restores the canvas around it.
          startRect: { x: box.x, y: box.y, width: box.width, height: box.height },
          bases: visibleCardRects()
            .filter((rect) => rect.anchor !== anchor)
            .map(({ anchor: key, x, y, width, height }) => ({
              key,
              x,
              y,
              width,
              height,
              movable: !isAnchorPinned(key) && !isContentLocked(key) && !isAnchorFrozen(key),
            })),
          start: canvasPoint(event),
          width: Math.round(box.width),
          height: Math.round(box.height),
          moved: false,
          pushed: false,
        };
        card.classList.add('is-resizing');
      });
      resize.addEventListener('dblclick', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const anchor = model.notes[index]?.anchor ?? note.anchor;
        if (!cardDims[anchor]) return;
        step(() => {
          cardDims = app.setWorldCardDims(currentPath, anchor, null) ?? cardDims;
          build();
        }, `Reset size of “${note.title || 'note'}”`);
      });
      card.append(resize);
    }

    // A content-sized card's height is whatever its prose makes it — a
    // diagram, an image or a tag can change that after paint. Watch the card
    // itself so the canvas edge and every connector follows.
    if (isContentSized(note.anchor) && typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(() => {
        if (!card.isConnected) return;
        sizeCanvas();
        scheduleEdges();
      });
      observer.observe(card);
      contentObservers.push(observer);
    }

    // A title commits on Enter or when the field is left, never on each
    // keystroke: a half-typed name is not a heading yet, and every keystroke
    // used to rename the anchor, drop the card's bonds and rewrite the draft.
    // Escape puts the heading back.
    const commitTitle = () => {
      if (renameCard(index, title.value)) {
        build();
        return;
      }
      title.value = model.notes[index]?.title ?? note.title;
    };
    title.addEventListener('keydown', (event) => {
      // The canvas's own keys must not also act on a title being committed or
      // abandoned: leaving the field is the field's business, not the view's.
      if (event.key === 'Enter') {
        event.preventDefault();
        event.stopPropagation();
        commitTitle();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        title.value = model.notes[index]?.title ?? note.title;
        title.blur();
      }
    });
    title.addEventListener('blur', commitTitle);

    body.addEventListener('input', () => {
      const live = model.notes[index];
      const bodyText = tableMode
        ? replaceTableCaption(live?.body ?? '', body.value)
        : body.value;
      model = updateNote(model, index, { body: bodyText });
      commit();
      refreshWords();
      refreshTags();
      growBody();
    });

    // Deleting a note deletes its prose from the file, so it asks once.
    let armed = 0;
    remove.addEventListener('click', () => {
      if (isContentLocked(note.anchor)) {
        contentLockedToast(note.anchor);
        return;
      }
      if (!armed) {
        remove.classList.add('is-armed');
        remove.textContent = 'Delete?';
        remove.title = 'Click again to delete this note';
        armed = setTimeout(() => {
          armed = 0;
          remove.classList.remove('is-armed');
          remove.textContent = '✕';
          remove.title = 'Delete this note';
        }, 3000);
        return;
      }
      clearTimeout(armed);
      armed = 0;
      // The card's own anchor, not the index it was built at: deleting an
      // earlier note shifts the list under a card that is still on screen.
      const gone = note.anchor;
      const at = model.notes.findIndex((candidate) => candidate.anchor === gone);
      if (at < 0) return;
      // One card is deleted the same way a picked set is: capture the note and
      // the canvas before either is gone, so the step's undo puts the prose and
      // the card back together and its redo takes them away again.
      const label = model.notes[at].title || gone;
      const before = canvasSnapshot(false, null, [gone]);
      if (!removeNotesFromCanvas([gone]).length) return;
      // Prune the older steps before pushing this one: its snapshot deliberately
      // keeps the card that is no longer on the canvas.
      pruneHistorySnapshots(new Set(model.notes.map((liveNote) => liveNote.anchor)));
      // A selection that still named the card would outlive it; the others stay.
      if (selected.has(gone)) setSelection([...selected].filter((anchor) => anchor !== gone));
      pushStep(before, `Delete “${label}”`);
      savePositions();
      commit();
      build();
      void cleanupOrphanedNodeImages().catch(() => {});
      void cleanupOrphanedAttachments().catch(() => {});
    });

        wireCardGestures(card, head, { index, note });


    /** The note's tags as chips, with a field for tagging the note. */
    function refreshTags() {
      const live = model.notes[index];
      if (!live) return;
      clear(tagsRow);
      // Tags write into the note's markdown, so they are content like title,
      // body, type, fields, colour and image: a content-locked node (group or
      // node lock) gets no ✕ and no add field. Linking stays allowed.
      const locked = isContentLocked(live.anchor);

      for (const tag of live.tags ?? []) {
        // A tag that names a card is a way there: it can be screens away on
        // the canvas, so clicking it flies the camera to that node. A tag
        // naming the card it sits on has nowhere to go — flying there would
        // only re-centre the card under the reader's nose — so it stays
        // plain text instead of becoming a door.
        const target = tagTarget(tag, model.notes ?? []);
        const here = Boolean(target && target.anchor === live.anchor);
        const label = target && !here
          ? el('button', {
              class: 'wb-tag-link', type: 'button', text: `#${tag}`,
              title: `#${tag} names “${target.title || target.anchor}” — click to fly there`,
              onclick: (event) => {
                event.stopPropagation();
                focusEndpoint(target.anchor);
              },
            })
          : el('span', { text: `#${tag}` });
        tagsRow.append(el('span', {
          class: `wb-tag${target && !here ? ' is-node-link' : ''}`,
          title: here ? `#${tag} names this card` : target ? undefined : `Tag: ${tag}`,
        }, [
          label,
          locked ? null : el('button', {
            class: 'wb-tag-x', type: 'button', text: '✕',
            title: `Remove #${tag} from this note`,
            onclick: () => {
              model = removeNoteTag(model, index, tag, { locked: isContentLocked(live.anchor) });
              // The textarea is the body: it must show what the model holds, or
              // the next keystroke would resurrect the tag just removed.
              body.value = model.notes[index].body;
              commit();
              refreshTags();
              refreshWords();
            },
          }),
        ]));
      }

      const input = el('input', {
        class: 'wb-tag-input',
        placeholder: '#add tag',
        spellcheck: 'false',
        'aria-label': `Add a tag to ${live.title || 'this note'}`,
        disabled: locked ? true : undefined,
      });
      const addFromInput = () => {
        const parts = input.value.split(/\s+/).filter(Boolean);
        if (!parts.length) return;
        const invalid = parts.filter((part) => !normalizeTag(part));
        if (invalid.length) {
          app.toast(`Not a tag: ${invalid.slice(0, 3).join(', ')}`, 'warn', 1800);
        }
        const before = (model.notes[index].tags ?? []).length;
        model = addNoteTags(model, index, parts, { locked: isContentLocked(live.anchor) });
        const added = (model.notes[index].tags ?? []).length - before;
        if (added > 0) {
          body.value = model.notes[index].body;
          commit();
          refreshTags();
          refreshWords();
          tagsRow.querySelector('.wb-tag-input')?.focus();
        } else if (!invalid.length) {
          app.toast('That note already has those tags', 'info', 1800);
        }
        input.value = '';
      };
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') addFromInput();
      });
      // Clicking a tag's ✕ inside the same row should not commit half a tag.
      input.addEventListener('blur', (event) => {
        if (!event.relatedTarget?.closest?.('.wb-tags')) addFromInput();
      });
      tagsRow.append(input);
    }

    refreshWords();
    refreshTags();
    return card;
  }

  function buildIntro() {
    const card = el('article', {
      class: 'wb-card wb-intro',
      style: `left:${PAD}px; top:${PAD}px; width:${CARD_W + 160}px; height:${INTRO_H}px;`,
    });
    const area = el('textarea', {
      class: 'wb-card-body',
      spellcheck: 'false',
      'aria-label': 'Prose before the first heading',
    });
    area.value = model.intro;
    const semantic = semanticTile({
      icon: '¶',
      typeLabel: 'Intro',
      title: 'Before the first heading',
      accent: 'var(--accent)',
      typeColor: 'var(--text-dim)',
      className: 'wb-intro-semantic',
    });
    const semanticWords = el('span', { class: 'wb-semantic-count' });
    semantic.meta.append(semanticWords);
    const refreshIntroSemantic = () => {
      const words = countWords(model.intro);
      const label = `${words} word${words === 1 ? '' : 's'}`;
      semanticWords.textContent = `${words}w`;
      semanticWords.title = label;
      semantic.tile.title = `Before the first heading — Intro · ${label}`;
    };
    area.addEventListener('input', () => {
      model = updateIntro(model, area.value);
      refreshIntroSemantic();
      commit();
    });
    refreshIntroSemantic();
    card.append(
      el('div', { class: 'wb-card-head' }, [
        el('span', { class: 'wb-level', text: 'intro' }),
        el('span', { class: 'wb-card-title static', text: 'Before the first heading' }),
      ]),
      area,
      semantic.tile,
    );
    return card;
  }

  function emptyState() {
    return el('div', {
      class: 'wb-empty',
      style: `left:${PAD}px; top:${layout.top}px;`,
    }, [
      el('strong', { text: 'This vein has no headings yet' }),
      el('p', { text: 'A note is a heading plus its prose. Add one and it is written into the markdown for you.' }),
      el('button', { class: 'btn btn-primary', type: 'button', text: '+ First note', title: 'Create this vein’s first note', onclick: addNewNote }),
    ]);
  }

  function addNewNote() {
    if (!model) return;
    const added = addNote(model, { title: nextNoteTitle(model.notes), level: DEFAULT_LEVEL });
    model = added.model;
    commit();
    build();
    focusNewNote(added.index);
  }

  /**
   * Add a card from a preset. The heading and the seed markdown are written
   * into the vein here, once — the preset is not stored on the card, marked in
   * the prose or consulted again — and the preset's node type, which is canvas
   * metadata like a colour, goes into the vein's record.
   */
  function addPreset(preset) {
    if (!model || !preset) return;
    const added = addPresetNote(model, preset);
    model = added.model;
    const note = model.notes[added.index];
    if (preset.type) nodeTypes = app.setWorldNodeType(currentPath, note.anchor, preset.type) ?? nodeTypes;
    commit();
    build();
    focusNewNote(added.index);
    app.toast(`Added “${note.title}”`, 'ok', 1500);
  }

  /* ------------------------------------------------- the quick-add palette -- */

  /** The rows of the add menu: a blank note, then one row per preset. */
  function addMenuRows() {
    const rows = [
      el('div', { class: 'wb-menu-label', text: 'Add a card' }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Blank note',
        title: 'A new heading with an empty card',
        onclick: () => {
          closeAddMenu({ returnFocus: false });
          addNewNote();
        },
      }),
    ];
    const presets = app.worldPresets?.() ?? [];
    if (!presets.length) return rows;
    rows.push(el('div', { class: 'wb-menu-label', text: 'Presets' }));
    for (const preset of presets) {
      // A preset with no type of its own (Faction) still wears its own glyph.
      const icon = nodeType(preset.type)?.icon ?? preset.icon ?? '＋';
      rows.push(el('button', {
        class: 'wb-menu-item', type: 'button', text: `${icon} ${preset.label}`,
        title: preset.hint
          ? `${preset.title} — ${preset.hint}. Writes the heading and markdown once.`
          : `${preset.title} — writes the heading and markdown once`,
        onclick: () => {
          closeAddMenu({ returnFocus: false });
          addPreset(preset);
        },
      }));
    }
    return rows;
  }

  function toggleAddMenu(button) {
    if (addMenuEl) {
      closeAddMenu();
      return;
    }
    addMenuEl = el('div', {
      class: 'wb-menu wb-add-menu', role: 'menu', 'aria-label': 'Add a card',
    }, addMenuRows());
    addMenuEl._trigger = button;
    document.body.append(addMenuEl);
    button.setAttribute('aria-expanded', 'true');
    const rect = button.getBoundingClientRect();
    addMenuEl.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - addMenuEl.offsetWidth - 8))}px`;
    addMenuEl.style.top = `${rect.bottom + 6}px`;
    addMenuEl.style.maxHeight = `${Math.max(160, window.innerHeight - rect.bottom - 14)}px`;
    const dismiss = (event) => {
      if (!addMenuEl?.contains(event.target) && event.target !== button) closeAddMenu({ returnFocus: false });
    };
    addMenuEl.addEventListener('pointerdown', (event) => event.stopPropagation());
    addMenuEl._dismiss = dismiss;
    document.addEventListener('pointerdown', dismiss, true);
    document.addEventListener('keydown', addEscape);
    focusMenuStart(addMenuEl);
  }

  function addEscape(event) {
    if (event.key !== 'Escape' || !addMenuEl) return;
    event.stopPropagation();
    closeAddMenu({ returnFocus: true });
  }

  /** Close the add menu; a keyboard dismissal hands focus back to its button. */
  function closeAddMenu({ returnFocus = 'auto' } = {}) {
    if (!addMenuEl) return;
    const trigger = addMenuEl._trigger ?? null;
    const hadFocus = addMenuEl.contains(document.activeElement);
    if (addMenuEl._dismiss) document.removeEventListener('pointerdown', addMenuEl._dismiss, true);
    document.removeEventListener('keydown', addEscape);
    addMenuEl.remove();
    addMenuEl = null;
    toolbar.querySelector('[data-add-toggle]')?.setAttribute('aria-expanded', 'false');
    if (returnFocus === true || (returnFocus === 'auto' && hadFocus)) focusMenuTrigger(trigger);
  }

  /**
   * The "Link to… + New Note" path: create a note in this vein and link the
   * current card to it, in one step.
   */
  function createLinkedNote(fromIndex) {
    if (!model) return;
    const added = addNote(model, { title: nextNoteTitle(model.notes), level: DEFAULT_LEVEL });
    model = added.model;
    const target = model.notes[added.index];
    const live = model.notes[fromIndex];
    // As above: a locked card gains the bond, never a prose link.
    if (!isContentLocked(live.anchor)) {
      const nextBody = `${live.body}${live.body ? '\n\n' : ''}[[#${target.title}]]`;
      model = updateNote(model, fromIndex, { body: nextBody });
    }
    const kind = linkKinds.get(fromIndex) ?? DEFAULT_RELATION;
    relations = app.setWorldRelation(currentPath, model.notes[fromIndex].anchor, target.anchor, kind) ?? relations;
    commit();
    build();
    focusNewNote(added.index);
    const label = RELATION_KINDS.find((k) => k.id === kind)?.label ?? kind;
    app.toast(`Created “${target.title}” — ${label.toLowerCase()} this note`, 'ok', 1800);
  }

  /**
   * Bring a just-added note into view and start editing its title.
   *
   * A new note is appended to the end of the grid, which is often below the
   * viewport, so the camera follows it — at the reader's current zoom, the way
   * every other "go to this card" move works — before its title is selected
   * for typing.
   */
  function focusNewNote(index) {
    centreOn(index);
    const input = cardEls[index]?.querySelector('.wb-card-title');
    input?.focus();
    input?.select();
  }

  /**
   * “Title (copy)”, then “Title (copy 2)”, … — a free title *and* a free anchor,
   * so a copy never lands on a heading the vein already has.
   */
  function copyNoteTitle(notes, title) {
    const base = String(title ?? '').trim() || 'Note';
    const taken = new Set((notes ?? []).map((note) => String(note?.title ?? '').trim().toLowerCase()));
    const anchors = new Set((notes ?? []).map((note) => note.anchor));
    for (let n = 1; ; n += 1) {
      const candidate = n === 1 ? `${base} (copy)` : `${base} (copy ${n})`;
      if (taken.has(candidate.toLowerCase())) continue;
      if (anchors.has(slugify(candidate))) continue;
      return candidate;
    }
  }

  /**
   * The first free place for a copy: beside its original, then below it, then
   * a ring further out — never on top of a card that is already there.
   */
  function copySpot(from, size, occupied) {
    const free = (at) => !occupied.some((other) => at.x < other.x + other.width && at.x + size.width > other.x
      && at.y < other.y + other.height && at.y + size.height > other.y);
    const stepX = size.width + GAP_X;
    const stepY = size.height + GAP_Y;
    for (let ring = 1; ring <= 6; ring += 1) {
      for (const [dx, dy] of [[ring * stepX, 0], [0, ring * stepY], [ring * stepX, ring * stepY]]) {
        const at = { x: Math.round(from.x + dx), y: Math.round(from.y + dy) };
        if (free(at)) return at;
      }
    }
    return { x: Math.round(from.x + stepX), y: Math.round(from.y) };
  }

  /**
   * Copy cards into the same vein. A copy carries the prose, type, fields,
   * colour, image, card mode, height choice and measured size of the card it
   * came from, takes the title “<name> (copy)”, lands in the first free place
   * beside its original, and joins the group its original is in unless that
   * group is locked. One press copies a whole picked set, and the copies are
   * written in one step, the way adding a card is.
   */
  function duplicateNotes(anchors) {
    if (!model || !currentPath || !anchors.length) return;
    const notes = model.notes ?? [];
    const indexes = anchors
      .map((anchor) => notes.findIndex((note) => note.anchor === anchor))
      .filter((index) => index >= 0);
    if (!indexes.length) return;
    // What each copy inherits is read before anything is added: places, sizes,
    // the look of the card, its stored fields and the group it stands in.
    const occupied = notes.map((note, index) => rectOf(index));
    const sources = indexes.map((index) => {
      const note = notes[index];
      const rect = rectOf(index);
      const type = nodeTypes[note.anchor] ?? null;
      return {
        note,
        rect,
        type,
        fields: { ...(fieldValues[note.anchor] ?? {}) },
        color: nodeColors[note.anchor] ?? null,
        image: nodeImages[note.anchor] ?? null,
        mode: cardModes[note.anchor] ?? null,
        size: cardSizes[note.anchor] ?? null,
        dims: cardDims[note.anchor] ?? null,
        group: groupOf(note.anchor),
      };
    });
    // The copies are planned before the step is opened, so its “before” state
    // can record them as absent: undo takes the cards and their prose away,
    // and redo writes them both back.
    const planned = [];
    const seen = [...notes];
    for (const source of sources) {
      const title = copyNoteTitle(seen, source.note.title);
      const plan = { title, anchor: slugify(title) };
      seen.push(plan);
      planned.push(plan);
    }
    const before = canvasSnapshot(false, null, planned.map((plan) => plan.anchor));
    const made = [];
    for (const [index, source] of sources.entries()) {
      const added = addNote(model, {
        title: planned[index].title,
        level: source.note.level,
        body: source.note.body,
      });
      model = added.model;
      made.push({ copy: model.notes[added.index], source });
    }
    commit();
    const nextGroups = { ...groups };
    let joined = false;
    for (const { copy, source } of made) {
      const typeId = source.type ?? nodeTypeOf(nodeTypes, source.note.anchor).id;
      if (source.type) nodeTypes = app.setWorldNodeType(currentPath, copy.anchor, source.type) ?? nodeTypes;
      if (source.color) nodeColors = app.setWorldNodeColor(currentPath, copy.anchor, source.color) ?? nodeColors;
      if (source.image) nodeImages = app.setWorldNodeImage(currentPath, copy.anchor, source.image) ?? nodeImages;
      if (source.mode) cardModes = app.setWorldCardMode(currentPath, copy.anchor, source.mode) ?? cardModes;
      if (source.size) cardSizes = app.setWorldCardSize(currentPath, copy.anchor, source.size) ?? cardSizes;
      if (source.dims) cardDims = app.setWorldCardDims(currentPath, copy.anchor, source.dims) ?? cardDims;
      for (const [fieldId, raw] of Object.entries(source.fields)) {
        const spec = nodeFields(typeId).find((field) => field.id === fieldId);
        if (!spec || raw === '') continue;
        // A table field is stored as JSON text, but its setter takes the grid.
        let value = raw;
        if (spec.kind === 'table') {
          try { value = JSON.parse(raw); } catch { continue; }
        }
        fieldValues = app.setWorldNodeField(currentPath, copy.anchor, typeId, fieldId, value) ?? fieldValues;
      }
      const spot = copySpot(source.rect, source.rect, occupied);
      occupied.push({ ...spot, width: source.rect.width, height: source.rect.height });
      positions.set(copy.anchor, spot);
      const group = source.group && !isGroupLocked(source.group) ? nextGroups[source.group.id] : null;
      if (group) {
        nextGroups[group.id] = { ...group, members: [...group.members, copy.anchor] };
        joined = true;
      }
    }
    if (joined) groups = app.saveWorldGroups(currentPath, nextGroups) ?? nextGroups;
    savePositions();
    pushStep(before, made.length === 1
      ? `Duplicate “${sources[0].note.title}”`
      : `Duplicate ${made.length} cards`);
    build();
    const message = made.length === 1
      ? `Duplicated as “${made[0].copy.title}”`
      : `Duplicated ${made.length} cards`;
    app.toast(message, 'ok', 1600);
    announce(message);
  }

  /**
   * Commit a card's title, which renames its heading in the markdown. The card
   * keeps everything the canvas stores about it — place, type, fields, bonds
   * and the notes those bonds carry follow the new anchor — and every
   * same-vein link that named the old heading is rewritten to the new one. An
   * empty title is refused, because a heading needs words to be a heading.
   *
   * @returns {boolean} whether the vein changed
   */
  function renameCard(index, rawTitle) {
    const note = model?.notes?.[index];
    if (!note) return false;
    const wanted = String(rawTitle ?? '').trim();
    if (!wanted || wanted === note.title) return false;
    const before = note.anchor;
    model = updateNote(model, index, { title: wanted });
    const after = model.notes[index].anchor;
    if (before !== after) {
      // Links name the heading they point at, so this vein's follow it here —
      // `[[#Old]]` and a spelled-out `[[This vein#Old]]` alike. Other veins'
      // links follow when the save finds the same rename against the file.
      const namesHeading = (link) => {
        if (link.samePage) return link.anchor === before;
        const resolved = app.resolveLink(link, currentPath);
        return Boolean(resolved.ok) && resolved.path === currentPath && resolved.anchor === before;
      };
      model = renameSectionLinks(model, before, after, wanted, namesHeading).model;
      if (positions.has(before)) positions.set(after, positions.get(before));
      positions.delete(before);
      if (tableSelection.has(before)) tableSelection.set(after, tableSelection.get(before));
      tableSelection.delete(before);
      const moved = app.renameWorldAnchor(currentPath, before, after);
      adoptMovedAnchors(moved);
      if (moved && raisedCards.has(before)) {
        raisedCards.set(after, raisedCards.get(before));
        raisedCards.delete(before);
      }
      savePositions();
      renameHistorySnapshots(before, after);
    }
    commit();
    return true;
  }

  /* ------------------------------------------------------------- outline -- */

  /** Why an outline edit did nothing, in words the writer can act on. */
  const OUTLINE_REFUSALS = {
    'level-limit': 'That heading is already as deep or as shallow as this vein goes',
    'no-sibling': 'There is no sibling that way to move past',
    missing: 'That card is no longer on the canvas',
  };

  /**
   * Run one outline edit and put the result on screen: the markdown is
   * committed once, and any card that changed anchors hands its canvas record
   * over with it — positions, types, fields, bonds, groups and stored steps.
   *
   * @returns {number|null} where the edited card now sits, or null when the
   *   edit was refused, in which case it has already said why
   */
  function applyOutline(result, message) {
    if (!result) return null;
    if (result.index === null) {
      app.toast(OUTLINE_REFUSALS[result.reason] ?? 'That outline edit cannot be made here', 'warn', 2400);
      return null;
    }
    model = result.model;
    if (result.anchors.length) {
      adoptMovedAnchors(app.moveWorldAnchors?.(currentPath, result.anchors));
      migrateHistoryAnchors(result.anchors);
    }
    commit();
    build();
    if (message) app.toast(message, 'ok', 1600);
    return result.index;
  }

  /**
   * The card menu's Outline submenu: add a sibling or a child, change the
   * heading level, or reorder the card among its siblings. A move keeps the
   * branch whole, so children travel with their card. An action that cannot
   * apply is disabled and says why in its own tooltip.
   */
  function outlineMenuItems(index) {
    const note = model?.notes?.[index];
    const caps = outlineCaps(model ?? {}, index);
    if (!note || !caps) return [];
    const title = note.title || 'this card';
    const run = (change, message, focus = false) => {
      closeMenu();
      const at = applyOutline(change, message);
      if (at !== null && focus) focusNewNote(at);
    };
    return [
      el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Insert note after',
        title: `Add a sibling below “${title}” and its branch`,
        onclick: () => run(insertNoteAfter(model, index), `Added a card after “${title}”`, true),
      }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: 'New child note',
        title: caps.child
          ? `Add a first child under “${title}”`
          : 'This heading is already six levels deep, so it cannot hold a child',
        disabled: caps.child ? undefined : true,
        onclick: () => run(insertChildNote(model, index), `Added a child under “${title}”`, true),
      }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Promote',
        title: caps.promote ? `Outdent “${title}” and its branch one level` : 'This heading is already level 1',
        disabled: caps.promote ? undefined : true,
        onclick: () => run(promoteNote(model, index), `Promoted “${title}”`),
      }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Demote',
        title: caps.demote ? `Indent “${title}” and its branch one level` : 'This branch is already six levels deep',
        disabled: caps.demote ? undefined : true,
        onclick: () => run(demoteNote(model, index), `Demoted “${title}”`),
      }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Move up',
        title: caps.up
          ? `Swap “${title}” with the sibling above it, branches whole`
          : 'This card is the first at its level',
        disabled: caps.up ? undefined : true,
        onclick: () => run(moveNoteUp(model, index), `Moved “${title}” up`),
      }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Move down',
        title: caps.down
          ? `Swap “${title}” with the sibling below it, branches whole`
          : 'This card is the last at its level',
        disabled: caps.down ? undefined : true,
        onclick: () => run(moveNoteDown(model, index), `Moved “${title}” down`),
      }),
    ];
  }

  /* -------------------------------------------------------------- canvas -- */

  function sizeCanvas() {
    let maxX = PAD + CARD_W;
    let maxY = layout.top + CARD_H;
    const expand = (rect) => {
      if (!rect) return;
      maxX = Math.max(maxX, rect.x + rect.width);
      maxY = Math.max(maxY, rect.y + rect.height);
    };
    (model?.notes ?? []).forEach((note, index) => {
      // A hidden member's saved position is kept for expansion, but it must
      // not keep the visible canvas sized to the collapsed group's box.
      if (isGroupHidden(note.anchor)) return;
      expand(rectOf(index));
    });
    // A trimmed wire can reach a card hidden in a collapsed group; size the
    // canvas for that card's real place so its diamond is reachable, even
    // though the card itself stays hidden.
    if (routing.cut || Object.keys(routing.edges ?? {}).length) {
      for (const edge of connectorList(model, groups, relations)) {
        if (edge.kind === 'contains' || !isGroupHidden(edge.to)) continue;
        if (!effectiveRouting(routing, connectorKey(edge)).cut) continue;
        const index = model.notes.findIndex((note) => note.anchor === edge.to);
        if (index >= 0) expand(rectOf(index));
      }
    }
    for (const group of summaryGroups()) expand(summaryRect(group));
    Object.values(annotations).forEach((annotation) => {
      maxX = Math.max(maxX, annotation.x + ANNOTATION_W);
      maxY = Math.max(maxY, annotation.y + ANNOTATION_H);
    });
    if (model?.intro) maxY = Math.max(maxY, PAD + INTRO_H);

    const width = Math.max(stage.clientWidth || 0, maxX + PAD);
    const height = maxY + PAD + 40;
    // Mounting a card can resize the canvas; writing the same size back would
    // wake its observer again for nothing, so only a real change is written.
    if (canvas.offsetWidth === width && canvas.offsetHeight === height) return;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    edgeSvg.setAttribute('width', String(width));
    edgeSvg.setAttribute('height', String(height));
    edgeSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    applyView();
  }

  /**
   * Paint the camera once per visible frame, or by timer while the tab is
   * hidden. A wheel or pan stream still coalesces instead of painting per event.
   */
  function scheduleView() {
    schedulePaint(viewFrame, applyView);
  }

  /** Put the current view on the canvas, clamped to the viewport with a
   * slight overpan past the canvas edges so wires there stay reachable. */
  function applyView() {
    view = clampView(view, canvas.clientWidth, canvas.clientHeight, stage.clientWidth, stage.clientHeight);
    const mode = zoomMode(view.s);
    maybeShowZoomTip(mode);
    const wasOverview = stage.classList.contains('is-zoomed-out');
    const wasAnnotationDrag = stage.classList.contains('is-annotation-drag');
    // Only a change of interaction floor needs the tabindex and blur sweep;
    // the classes themselves are cheap and are reapplied every frame.
    if (mode.overview !== wasOverview || mode.annotationDrag !== wasAnnotationDrag) {
      syncZoomInteraction(mode, { wasOverview, wasAnnotationDrag });
    } else {
      applyZoomClasses(stage.classList, mode);
    }
    // Crossing into or out of the icon handoff changes how the wires are drawn
    // (one batched path below it, a path and its labels above it), so the
    // edges are laid out again at the new level — once per crossing, not per
    // frame.
    if (mode.icon !== wasIcon) {
      wasIcon = mode.icon;
      scheduleEdges();
    }
    // The semantic face is laid out in screen pixels: the canvas scale shrinks
    // its box, while its own inverse scale keeps its type and counts legible.
    // Below 25% that fixed size is too large to see a whole graph, so both the
    // face and its type shrink together until the icon handoff at 12.5%.
    canvas.style.setProperty('--wb-zoom', String(view.s));
    canvas.style.setProperty('--wb-inv-zoom', String(1 / view.s));
    canvas.style.setProperty('--wb-semantic-shrink', String(mode.semanticShrink));
    canvas.style.setProperty('--wb-icon-font', `${mode.iconFont}px`);
    canvas.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.s})`;
    // Cards follow the camera on the next frame too: a zoom that crosses the
    // icon handoff rebuilds one screen of cards, and a pan mounts the screen it
    // is arriving at, both once per frame. Only a changed view schedules that
    // work — a repaint over the same camera must not start another frame, or a
    // card that resizes the canvas on mount would keep the loop awake.
    const applied = `${view.x},${view.y},${view.s}`;
    if (applied !== lastAppliedView && !syncingCards) {
      lastAppliedView = applied;
      scheduleCardWindow();
    }
    positionLensChips();
    syncNavigatorViewport();
  }

  // One answer per visit: 'unasked' until the canvas first goes below 65%,
  // then 'asked' whether the note opened, tutorials were off, or the settings
  // said it was seen.
  let zoomTipState = 'unasked';

  /** The first pass below 65% opens the object-map note, once ever. */
  function maybeShowZoomTip(mode) {
    if (zoomTipState !== 'unasked' || !mode?.forge || !model) return;
    zoomTipState = 'asked';
    if (app.state.settings?.tutorials === false) return;
    if (app.tutorialSeen('object-map')) return;
    zoomTip.classList.remove('hidden');
    announce('Object map: drag a card’s corner ring to bond it to another card or group; a click picks instead. This note opens once.');
  }

  /** Retire the note for good; the same story stays in Help. */
  function dismissZoomTip() {
    zoomTip.classList.add('hidden');
    app.closeTutorial('object-map');
    announce('Object map note dismissed');
  }

  /** Show the current scale for a moment; a continuous wheel keeps it up. */
  function showZoomHud() {
    const mode = zoomMode(view.s);
    if (!mode.scale) return;
    zoomHudValue.textContent = mode.label;
    zoomHud.classList.add('is-visible');
    clearTimeout(zoomHudTimer);
    zoomHudTimer = setTimeout(() => zoomHud.classList.remove('is-visible'), 1100);
  }

  /**
   * Keep card and annotation interaction in step with the camera. Cards give
   * up their detail controls below 75%, though the link port still forges
   * bonds there — below 65% it is redrawn as a screen-sized corner ring.
   * Annotations keep their text editable down to 62%, then become one drag
   * surface with every inner control out of reach. The CSS handles pointer
   * shielding; this also keeps disabled controls out of the Tab order.
   */
  function syncZoomInteraction(mode = zoomMode(view.s), was = {}) {
    const wasOverview = was.wasOverview ?? stage.classList.contains('is-zoomed-out');
    const wasAnnotationDrag = was.wasAnnotationDrag ?? stage.classList.contains('is-annotation-drag');
    const { overview, annotationDrag } = mode;
    applyZoomClasses(stage.classList, mode);
    if (overview && !wasOverview) {
      const active = document.activeElement;
      if (
        active && active !== document.body && stage.contains(active)
        && !active.closest?.('.wb-annotation')
      ) active.blur();
    }
    if (annotationDrag && !wasAnnotationDrag) {
      const active = document.activeElement;
      if (active && stage.contains(active) && active.closest?.('.wb-annotation')) active.blur();
    }
    const controls = stage.querySelectorAll(
      '.wb-card input, .wb-card select, .wb-card textarea, .wb-card button, .wb-card a[href], .wb-card [contenteditable="true"], .wb-card [tabindex]',
    );
    for (const control of controls) {
      if (control.classList.contains('wb-fold-toggle')) continue;
      if (overview) {
        if (!control.hasAttribute('data-detail-tabindex')) {
          control.dataset.detailTabindex = control.getAttribute('tabindex') ?? '';
        }
        control.setAttribute('tabindex', '-1');
      } else if (control.hasAttribute('data-detail-tabindex')) {
        const previous = control.dataset.detailTabindex;
        delete control.dataset.detailTabindex;
        if (previous) control.setAttribute('tabindex', previous);
        else control.removeAttribute('tabindex');
      }
    }
    const annotationControls = stage.querySelectorAll(
      '.wb-annotation textarea, .wb-annotation button, .wb-annotation [tabindex]',
    );
    for (const control of annotationControls) {
      if (annotationDrag) {
        if (!control.hasAttribute('data-annotation-tabindex')) {
          control.dataset.annotationTabindex = control.getAttribute('tabindex') ?? '';
        }
        control.setAttribute('tabindex', '-1');
      } else if (control.hasAttribute('data-annotation-tabindex')) {
        const previous = control.dataset.annotationTabindex;
        delete control.dataset.annotationTabindex;
        if (previous) control.setAttribute('tabindex', previous);
        else control.removeAttribute('tabindex');
      }
    }
  }

  /** Draw the smart guides a drag matched, or hide them when it matched
   * nothing. Lines are in canvas coordinates, inside the transformed canvas. */
  function paintGuides(lines) {
    const vertical = lines.find((line) => line.axis === 'x');
    const horizontal = lines.find((line) => line.axis === 'y');
    guideV.style.display = vertical ? 'block' : 'none';
    if (vertical) guideV.style.left = `${vertical.at}px`;
    guideH.style.display = horizontal ? 'block' : 'none';
    if (horizontal) guideH.style.top = `${horizontal.at}px`;
  }

  /** Remember the view for this vein; the writer debounces underneath. */
  function persistView() {
    if (currentPath) app.saveWorldView(currentPath, anchorOfView(view));
  }

  /** The bounds of the given cards (all of them by default), plus the intro
   * card and every group's frame around its cards — so fitting the canvas
   * never clips a wire's endpoint. */
  function contentBounds(indexes = null) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const expand = (rect) => {
      minX = Math.min(minX, rect.x);
      minY = Math.min(minY, rect.y);
      maxX = Math.max(maxX, rect.x + rect.width);
      maxY = Math.max(maxY, rect.y + rect.height);
    };
    const notes = model?.notes ?? [];
    const wanted = indexes ?? notes.map((_, index) => index);
    const wantedAnchors = new Set(wanted.map((index) => notes[index]?.anchor).filter(Boolean));
    wanted.forEach((index) => {
      const note = notes[index];
      if (note && !isGroupHidden(note.anchor)) expand(rectOf(index));
    });
    if (!indexes && model?.intro) expand({ x: PAD, y: PAD, width: CARD_W, height: INTRO_H });
    if (!indexes) {
      for (const group of Object.values(groups ?? {})) {
        const rect = groupDisplayRect(group);
        if (rect) expand(rect);
      }
    } else {
      // Fitting a hidden member fits the summary that represents it.
      for (const group of summaryGroups()) {
        const summary = summaryRect(group);
        if (summary && [...effectiveMembers(group)].some((anchor) => wantedAnchors.has(anchor))) {
          expand(summary);
        }
      }
    }
    return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : null;
  }

  /**
   * Overview toggles every note to its header, then fits the whole canvas.
   * The prior fold state is kept so the next click restores it; each direction
   * is also a normal canvas-history step.
   */
  function overview() {
    const notes = model?.notes ?? [];
    if (!notes.length) {
      overviewFolded = null;
      zoomToFit();
      return;
    }
    const restoreFolds = overviewFolded;
    overviewFolded = restoreFolds ? null : { ...folded };
    if (overviewButton) {
      overviewButton.title = overviewFolded
        ? 'Restore the folding state from before Overview'
        : 'Fold every card and link section, then zoom to fit — click again to restore the previous folding state';
    }
    step(() => {
      for (const note of notes) {
        const saved = restoreFolds?.[note.anchor];
        const shouldFold = restoreFolds ? (saved === true || Boolean(saved?.card)) : true;
        folded = app.setWorldFold(currentPath, note.anchor, shouldFold) ?? folded;
      }
      build();
      zoomToFit();
    }, restoreFolds ? 'Restore folds after Overview' : 'Fold all cards — Overview');
  }

  /**
   * Fit every card into the viewport, centred: cards dragged far apart stop
   * hiding their wires off-screen. Like panning and wheel zoom this is a
   * view, not a canvas change — it persists the anchor and takes no undo
   * step.
   */
  function zoomToFit() {
    const fitted = fitView(contentBounds(), stage.clientWidth, stage.clientHeight);
    if (!fitted) return;
    view = fitted;
    persistView();
    applyView();
    showZoomHud();
  }

  /** Put the camera back at one scale, keeping the middle of the view still. */
  function zoomToScale(scale) {
    const factor = scale / view.s;
    if (!Number.isFinite(factor) || factor <= 0) return;
    view = snapZoomView(view, stage.clientWidth / 2, stage.clientHeight / 2, factor);
    persistView();
    applyView();
    showZoomHud();
  }

  /**
   * What Fit selection can frame: the selected cards that are on screen, plus
   * the summary of any collapsed group holding one of the selected cards. A
   * hidden member has no rect of its own, so its summary is the visible surface
   * that stands in for it. Null when the selection has nothing visible to fit.
   */
  function selectionFitBounds() {
    const indexes = (model?.notes ?? [])
      .map((note, index) => (selected.has(note.anchor) ? index : -1))
      .filter((index) => index >= 0);
    return indexes.length ? contentBounds(indexes) : null;
  }

  function fitSelectionTitle(bounds) {
    if (bounds) return 'Frame the selected cards';
    return selected.size
      ? 'The selected cards are hidden inside a collapsed group with no summary — expand the group to fit them'
      : 'Select cards to fit them';
  }

  /** Fit just the Ctrl-clicked selection into the viewport. */
  function zoomToFitSelection() {
    const bounds = selectionFitBounds();
    if (!bounds) {
      app.toast(fitSelectionTitle(bounds), 'info', 2600);
      return;
    }
    const fitted = fitView(bounds, stage.clientWidth, stage.clientHeight);
    if (!fitted) return;
    view = fitted;
    persistView();
    applyView();
    showZoomHud();
  }

  /**
   * The group a selection stands for: the tightest group holding all of it,
   * so a nested child wins over the outer group that also contains its cards.
   * When the selection spans separate groups, the first group holding one of
   * them stands in, as before.
   */
  function navigatorGroup() {
    if (!selected.size) return null;
    return tightestGroup(groups, selected)
      ?? Object.values(groups ?? {}).find(
        (group) => [...effectiveMembers(group)].some((anchor) => selected.has(anchor)),
      )
      ?? null;
  }

  /**
   * Frame the group the selection belongs to: the group's frame and padding,
   * not its cards one by one, so a group whose cards are spread out still
   * reads as one object at any zoom.
   */
  function zoomToFitGroup() {
    const group = navigatorGroup();
    if (!group) {
      app.toast('Select cards in a group to fit it', 'info', 2000);
      return;
    }
    const rect = groupDisplayRect(group) ?? groupBox(group);
    if (!rect) {
      app.toast(`“${group.name || 'Group'}” is inside a collapsed group — expand it first`, 'info', 2400);
      return;
    }
    const fitted = fitView(
      { minX: rect.x, minY: rect.y, maxX: rect.x + rect.width, maxY: rect.y + rect.height },
      stage.clientWidth, stage.clientHeight, 60,
    );
    if (!fitted) return;
    view = fitted;
    persistView();
    applyView();
    showZoomHud();
  }

  /**
   * The navigator's map: every card and group at one scale, selected cards
   * ringed, and the viewport rectangle on top. It is rebuilt with the canvas,
   * because that is when a card's place can change; a pan or a zoom only moves
   * the rectangle (see syncNavigatorViewport).
   */
  function drawNavigatorMap() {
    navCards.clear();
    navMap.replaceChildren();
    navGeometry = null;
    navMarkerLayer = null;
    navMarkerCells = [];
    navMarkersStale = true;
    if (!model || !(model.notes ?? []).length) {
      syncNavigatorViewport();
      return;
    }
    const map = navigatorMap(contentBounds(), NAV_W, NAV_H, 8);
    if (!map) {
      syncNavigatorViewport();
      return;
    }
    navGeometry = map;
    // A group is a region of the map, not its furniture: the fill sits behind
    // the cards and the edge is drawn over them, both in the group's own colour
    // (the one its canvas frame uses). Two passes rather than one, because a
    // tint under the cards cannot show its border where cards cover it, and a
    // tint over them would muddy every card's own colour.
    const groupFills = svgNode('g');
    const groupEdges = svgNode('g');
    for (const group of Object.values(groups ?? {})) {
      const rect = groupDisplayRect(group);
      const box = rect ? navigatorProject(map, rect) : null;
      if (!box) continue;
      const color = group.color || GROUP_DEFAULT_COLOR;
      const shape = {
        x: box.x, y: box.y, width: box.width, height: box.height, rx: 2,
        fill: color, stroke: color,
      };
      groupFills.append(svgNode('rect', { class: 'wb-nav-group', ...shape }));
      groupEdges.append(svgNode('rect', { class: 'wb-nav-group-edge', ...shape }));
    }
    const shapes = svgNode('g');
    (model.notes ?? []).forEach((note, index) => {
      if (isGroupHidden(note.anchor)) return;
      const box = navigatorProject(map, rectOf(index));
      const rect = svgNode('rect', {
        class: `wb-nav-card${selected.has(note.anchor) ? ' is-selected' : ''}`,
        x: box.x,
        y: box.y,
        width: Math.max(1.5, box.width),
        height: Math.max(1.5, box.height),
        rx: 1.5,
        fill: cardTint(note.anchor),
      });
      navCards.set(note.anchor, rect);
      shapes.append(rect);
    });
    navMarkerLayer = svgNode('g', { class: 'wb-nav-markers', 'aria-hidden': 'true' });
    navMarkersStale = true;
    navMap.append(groupFills, shapes, groupEdges, navMarkerLayer, navViewport);
    syncNavigatorViewport();
  }

  /** Centre the camera on one point in the navigator's box. */
  function moveCameraToNavigator(event) {
    if (!navGeometry) return false;
    const rect = navMap.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return false;
    const point = navigatorWorldPoint(
      navGeometry,
      ((event.clientX - rect.left) / rect.width) * NAV_W,
      ((event.clientY - rect.top) / rect.height) * NAV_H,
    );
    if (!point) return false;
    const centred = centreView(
      { x: point.x, y: point.y, width: 0, height: 0 },
      stage.clientWidth, stage.clientHeight, view.s,
    );
    if (!centred) return false;
    view = centred;
    scheduleView();
    return true;
  }

  // The map is a way to steer as well as to read: a press centres the camera
  // where it landed, and a drag keeps following the pointer until it lifts.
  let navDrag = null;
  navMap.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    navDrag = event.pointerId;
    navMap.classList.add('is-dragging');
    moveCameraToNavigator(event);
  });
  window.addEventListener('pointermove', (event) => {
    if (navDrag === null || event.pointerId !== navDrag) return;
    event.preventDefault();
    moveCameraToNavigator(event);
  }, { passive: false });
  const endNavigatorDrag = (event) => {
    if (navDrag === null || event.pointerId !== navDrag) return;
    navDrag = null;
    navMap.classList.remove('is-dragging');
    // Apply the last position at once (clamped), then save it once for the
    // whole gesture rather than on every move.
    applyView();
    persistView();
  };
  window.addEventListener('pointerup', endNavigatorDrag);
  window.addEventListener('pointercancel', endNavigatorDrag);

  /** The viewport rectangle on the map, and the drawing mode beside it. */
  function syncNavigatorViewport() {
    const mode = zoomMode(view.s);
    navMode.textContent = `${navigatorModeLabel(mode)} · ${mode.label}`;
    if (!navGeometry) {
      navViewport.setAttribute('width', '0');
      navViewport.setAttribute('height', '0');
      navMarkerLayer?.replaceChildren();
      navMarkerCells = [];
      navMarkersStale = true;
      return;
    }
    const box = navigatorViewport(
      navGeometry, view, stage.clientWidth || 1, stage.clientHeight || 1, NAV_W, NAV_H,
    );
    if (!box) return;
    navViewport.setAttribute('x', String(box.x));
    navViewport.setAttribute('y', String(box.y));
    // A viewport that holds the whole canvas still gets a frame to read.
    navViewport.setAttribute('width', String(Math.max(2, box.width)));
    navViewport.setAttribute('height', String(Math.max(2, box.height)));
    syncNavigatorMarkers(box);
  }

  /**
   * Rebuild the map's reading — the group frame and a dot per selected card —
   * because the selection or the map changed. A pan never comes here: the dots
   * keep their places, and only their rings move (see syncNavigatorMarkers).
   *
   * Each dot lands in a grid cell that holds its own group, so a frame that
   * leaves a cell behind costs one class on the cell rather than a walk over
   * its cards.
   */
  function buildNavigatorMarkers() {
    navMarkerCells = [];
    if (!navMarkerLayer || !navGeometry) return;
    navMarkerLayer.replaceChildren();
    const group = navigatorGroup();
    const groupRect = group ? groupDisplayRect(group) : null;
    const groupBox = groupRect ? navigatorProject(navGeometry, groupRect) : null;
    if (groupBox) {
      navMarkerLayer.append(svgNode('rect', {
        class: 'wb-nav-focus-group',
        x: groupBox.x, y: groupBox.y, width: groupBox.width, height: groupBox.height, rx: 2,
      }));
    }
    if (!selected.size) return;
    const cellW = NAV_W / NAV_MARKER_COLS;
    const cellH = NAV_H / NAV_MARKER_ROWS;
    const cells = new Array(NAV_MARKER_COLS * NAV_MARKER_ROWS).fill(null);
    for (const anchor of selected) {
      const rect = navCards.get(anchor);
      if (!rect) continue;
      const x = Number(rect.getAttribute('x')) + Number(rect.getAttribute('width')) / 2;
      const y = Number(rect.getAttribute('y')) + Number(rect.getAttribute('height')) / 2;
      const col = Math.min(NAV_MARKER_COLS - 1, Math.max(0, Math.floor(x / cellW)));
      const row = Math.min(NAV_MARKER_ROWS - 1, Math.max(0, Math.floor(y / cellH)));
      const index = row * NAV_MARKER_COLS + col;
      let cell = cells[index];
      if (!cell) {
        cell = {
          el: svgNode('g', { class: 'wb-nav-cell' }),
          dots: [],
          away: null,
          x0: col * cellW, x1: (col + 1) * cellW,
          y0: row * cellH, y1: (row + 1) * cellH,
        };
        cells[index] = cell;
        navMarkerLayer.append(cell.el);
      }
      const marker = svgNode('g', { class: 'wb-nav-marker' });
      marker.append(
        svgNode('circle', { class: 'wb-nav-away', cx: x, cy: y, r: 4.2 }),
        svgNode('circle', { class: 'wb-nav-dot', cx: x, cy: y, r: 2 }),
      );
      cell.dots.push({ el: marker, x, y, away: null });
      cell.el.append(marker);
    }
    navMarkerCells = cells.filter(Boolean);
  }

  /** Ring one dot, or leave it alone when it already agrees. */
  function setNavigatorDotAway(dot, away) {
    if (dot.away === away) return;
    dot.away = away;
    dot.el.classList.toggle('is-away', away);
  }

  /**
   * The map's reading as the frame moves: every selected card keeps a dot of
   * its own size, and one the camera has left outside the frame is ringed —
   * which is what “where did that card go?” looks like on the map.
   *
   * A cell wholly inside or outside the frame answers for all of its dots at
   * once, and only the cells the frame's edge crosses are read one dot at a
   * time. A pan therefore costs its own border, not the cards in hand, so a
   * whole-vein selection pans as cheaply as a single card.
   */
  function syncNavigatorMarkers(box) {
    if (!navMarkerLayer || !navGeometry) return;
    if (navMarkersStale) {
      navMarkersStale = false;
      buildNavigatorMarkers();
    }
    const left = box ? box.x : Number.POSITIVE_INFINITY;
    const right = box ? box.x + Math.max(2, box.width) : Number.NEGATIVE_INFINITY;
    const top = box ? box.y : Number.POSITIVE_INFINITY;
    const bottom = box ? box.y + Math.max(2, box.height) : Number.NEGATIVE_INFINITY;
    for (const cell of navMarkerCells) {
      // A cell that only touches the frame's edge is read as crossed, because a
      // dot sitting exactly on the edge counts as inside.
      const inside = cell.x0 >= left && cell.x1 <= right && cell.y0 >= top && cell.y1 <= bottom;
      const outside = !box
        || cell.x1 <= left || cell.x0 > right || cell.y1 <= top || cell.y0 > bottom;
      if (!inside && !outside) {
        cell.away = null;
        for (const dot of cell.dots) {
          setNavigatorDotAway(dot, dot.x < left || dot.x > right || dot.y < top || dot.y > bottom);
        }
        continue;
      }
      const away = outside;
      if (cell.away === away) continue;
      cell.away = away;
      for (const dot of cell.dots) setNavigatorDotAway(dot, away);
    }
  }

  /** Ring the selected cards on the map without re-measuring it. */
  function syncNavigatorSelection() {
    for (const [anchor, rect] of navCards) rect.classList.toggle('is-selected', selected.has(anchor));
    // A new selection means new dots, so the markers are rebuilt once on the
    // next viewport sync rather than on every frame after it.
    navMarkersStale = true;
    syncNavigatorViewport();
  }

  /** Offer only the framings that can do something. */
  function syncNavigatorActions() {
    const fit = selectionFitBounds();
    navFitSelection.disabled = !fit;
    navFitSelection.title = fitSelectionTitle(fit);
    const group = navigatorGroup();
    navFitGroup.disabled = !group;
    navFitGroup.title = group
      ? `Frame the group “${group.name || 'Group'}”`
      : 'Select cards in a group to fit it';
  }

  /** Centre one card in the viewport at the current zoom. */
  function centreOn(index) {
    const centred = centreView(rectOf(index), stage.clientWidth, stage.clientHeight, view.s);
    if (!centred) return;
    view = centred;
    persistView();
    applyView();
  }

  /**
   * Fly the camera to one end of a relationship, keeping the zoom: the far
   * card of a cut-off wire can be screens away, so its diamond is a door to
   * it. A group end lands on the group's box. A card hidden inside a
   * collapsed group is revealed first, and when it cannot be revealed the
   * reason is said out loud rather than the click quietly doing nothing.
   */
  function focusEndpoint(endpoint) {
    if (!model || !endpoint) return;
    if (!endpoint.startsWith('group:')) {
      const index = model.notes.findIndex((note) => note.anchor === endpoint);
      if (index < 0) {
        app.toast(`“${endpointTitle(endpoint)}” is no longer on this canvas`, 'warn', 2400);
        return;
      }
      const blocked = revealCard(endpoint);
      if (blocked) {
        app.toast(blocked, 'warn', 2800);
        return;
      }
      centreOn(index);
      return;
    }
    const rect = endpointRect(endpoint);
    if (!rect) {
      app.toast(`“${endpointTitle(endpoint)}” has no place on this canvas to fly to`, 'warn', 2400);
      return;
    }
    const centred = centreView(rect, stage.clientWidth, stage.clientHeight, view.s);
    if (!centred) return;
    view = centred;
    persistView();
    applyView();
  }

  /**
   * Bring a card out of the collapsed groups hiding it — innermost first, as
   * one undoable step — so the camera has somewhere to land. Returns why the
   * card still cannot be flown to, or null when it can (it may already be
   * on screen).
   */
  function revealCard(anchor) {
    const collapsed = collapsedGroupChain(anchor);
    if (collapsed.length) {
      step(() => {
        for (const id of collapsed) {
          collapsedGroups = app.setWorldGroupCollapsed(currentPath, id, false) ?? collapsedGroups;
        }
        build();
      }, `Reveal “${endpointTitle(anchor)}”`);
    }
    if (!isGroupHidden(anchor)) return null;
    // Still hidden with nothing left to expand: say what is holding it rather
    // than panning the camera to a card the reader cannot see.
    const group = groupOf(anchor);
    if (!group) return `“${endpointTitle(anchor)}” is hidden on this canvas, but no group holds it`;
    return `“${endpointTitle(anchor)}” is still hidden inside “${group.name || 'Group'}” — expand that group to fly there`;
  }

  /** The collapsed groups hiding one card, innermost first. */
  function collapsedGroupChain(anchor) {
    const out = [];
    const parents = parentOf();
    const seen = new Set();
    let group = groupOf(anchor);
    while (group && !seen.has(group.id)) {
      seen.add(group.id);
      if (collapsedGroups[group.id]) out.push(group.id);
      const parentId = parents.get(group.id);
      group = parentId ? groups[parentId] : null;
    }
    return out;
  }

  /**
   * Tidy every unit onto a grid, group boundaries included: a group is one
   * unit in the grid, and its members keep the offsets they already had from
   * the unit's first card, so a column stays a column.
   */
  function arrangeAll() {
    const notes = model?.notes ?? [];
    // Pinned notes and locked groups keep their cards where they are: capture
    // those places before the grid is rebuilt, keep them as obstacles while
    // other units flow into free cells, and put them back afterwards. A
    // pinned group is a place too: arranging the whole vein leaves its frame
    // and its cards alone, exactly as it leaves a pinned card alone.
    const pinnedGroupAnchors = new Set();
    for (const group of Object.values(groups ?? {})) {
      if (!group.pinned) continue;
      for (const anchor of effectiveMembers(group)) pinnedGroupAnchors.add(anchor);
    }
    const fixedBefore = new Map();
    notes.forEach((note, index) => {
      if (isAnchorPinned(note.anchor) || pinnedGroupAnchors.has(note.anchor) || isAnchorLocked(note.anchor)) {
        fixedBefore.set(note.anchor, positionOf(index));
      }
    });
    const fixedAnchors = new Set(fixedBefore.keys());
    const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    const fixedRects = [];
    for (const group of Object.values(groups ?? {})) {
      if (!group.pinned) continue;
      const box = groupDisplayRect(group);
      if (box) fixedRects.push({ x: box.x - BOX_PAD, y: box.y - BOX_PAD, width: box.width + BOX_PAD * 2, height: box.height + BOX_PAD * 2 });
    }
    notes.forEach((note, index) => {
      if (fixedAnchors.has(note.anchor) && !isGroupHidden(note.anchor)) fixedRects.push(rectOf(index));
    });
    // Outermost groups are the units; a nested group rides inside its parent.
    const childIds = new Set(Object.values(groups ?? {}).flatMap((group) => group.children ?? []));
    const groupedFirst = new Map();
    for (const group of Object.values(groups ?? {})) {
      if (childIds.has(group.id)) continue;
      const indexes = [...effectiveMembers(group)]
        .map((anchor) => notes.findIndex((note) => note.anchor === anchor))
        .filter((index) => index >= 0);
      if (indexes.length >= 2) groupedFirst.set(Math.min(...indexes), indexes);
    }
    const units = [];
    const placed = new Set();
    notes.forEach((note, index) => {
      if (placed.has(index)) return;
      const unit = groupedFirst.get(index) ?? [index];
      unit.forEach((i) => placed.add(i));
      units.push(unit);
    });
    // Capture each unit's shape before the map is cleared.
    const shapes = units.map((unit) => {
      const first = positionOf(unit[0]);
      const members = unit.map((i) => {
        const pos = positionOf(i);
        return { anchor: notes[i].anchor, dx: pos.x - first.x, dy: pos.y - first.y, height: rectOf(i).height };
      });
      return {
        members,
        firstPos: first,
        // A unit holding a pinned or locked card stays put whole: moving a
        // group around one of its fixed cards would stretch its frame.
        fixed: unit.some((i) => fixedAnchors.has(notes[i].anchor)),
        width: Math.max(...members.map((m) => m.dx)) + CARD_W,
        height: Math.max(...members.map((m) => m.dy + m.height)),
      };
    });
    positions = new Map();
    const cols = Math.max(1, Math.min(3, Math.ceil(Math.sqrt(Math.max(1, shapes.length)))));
    let rowTop = layout.top;
    let rowHeight = 0;
    let col = 0;
    const origins = [];
    for (const shape of shapes) {
      if (shape.fixed) {
        origins.push(shape.firstPos);
        continue;
      }
      let origin = null;
      while (!origin) {
        const candidate = { x: PAD + col * (CARD_W + GAP_X), y: rowTop };
        const freeRects = shape.members
          .filter((member) => !fixedAnchors.has(member.anchor))
          .map((member) => ({ x: candidate.x + member.dx, y: candidate.y + member.dy, width: CARD_W, height: member.height }));
        if (freeRects.every((rect) => !fixedRects.some((blocker) => overlaps(rect, blocker)))) {
          origin = candidate;
          break;
        }
        col += 1;
        if (col >= cols) {
          col = 0;
          rowTop += rowHeight + GAP_Y;
          rowHeight = 0;
        }
      }
      origins.push(origin);
      rowHeight = Math.max(rowHeight, shape.height);
      col += 1;
      if (col >= cols) {
        col = 0;
        rowTop += rowHeight + GAP_Y;
        rowHeight = 0;
      }
    }
    for (const [shapeIndex, shape] of shapes.entries()) {
      const origin = origins[shapeIndex];
      for (const member of shape.members) {
        positions.set(
          member.anchor,
          fixedBefore.get(member.anchor) ?? { x: origin.x + member.dx, y: origin.y + member.dy },
        );
      }
    }
    untangle(shapes, origins, fixedBefore);
    for (const [anchor, at] of fixedBefore) positions.set(anchor, at);
  }

  /**
   * Whether two ends form a stack: a folded card directly above the card it
   * links to, in the same column. Only prose/bond links count — the outline
   * spine stays sideways. Holds only as long as the pair stays stacked.
   */
  function isStackedPair(from, to, boxAt = (index) => rectOf(index)) {
    if (from.startsWith('group:') || to.startsWith('group:')) return false;
    const notes = model?.notes ?? [];
    const fromIndex = notes.findIndex((note) => note.anchor === from);
    const toIndex = notes.findIndex((note) => note.anchor === to);
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) return false;
    const a = boxAt(fromIndex);
    const b = boxAt(toIndex);
    const upper = a.y <= b.y ? { index: fromIndex, box: a } : { index: toIndex, box: b };
    const lower = upper.index === fromIndex ? { index: toIndex, box: b } : { index: fromIndex, box: a };
    if (!isFolded(notes[upper.index]?.anchor)) return false;
    return Math.abs(upper.box.x - lower.box.x) <= STACK_TOLERANCE;
  }

  /**
   * Hill-climb the units' grid slots so relationships stop passing behind
   * cards. The score counts, for every drawn relationship, how many sampled
   * points of its curve lie inside some other card; a swap is only kept when
   * it strictly lowers the total, so the grid is only ever improved.
   */
  function untangle(shapes, origins, fixedBefore = new Map()) {
    const notes = model.notes ?? [];
    if (shapes.length < 2 || notes.length < 2) return;
    const indexOf = new Map(notes.map((note, index) => [note.anchor, index]));
    const endpointIndex = (endpoint) => {
      const value = String(endpoint ?? '');
      if (value.startsWith('group:')) {
        const group = groups[value.slice('group:'.length)];
        for (const anchor of group?.members ?? []) {
          const index = indexOf.get(anchor);
          if (index !== undefined) return index;
        }
        return -1;
      }
      return indexOf.get(value) ?? -1;
    };
    const unitOf = new Map();
    shapes.forEach((shape, unitIndex) => {
      shape.members.forEach((member) => {
        const index = indexOf.get(member.anchor);
        if (index !== undefined) unitOf.set(index, unitIndex);
      });
    });
    const positionsByIndex = new Array(notes.length);
    notes.forEach((note, index) => {
      const fixed = fixedBefore.get(note.anchor);
      if (fixed) positionsByIndex[index] = fixed;
    });
    const place = (unitIndex) => {
      const origin = origins[unitIndex];
      for (const member of shapes[unitIndex].members) {
        const index = indexOf.get(member.anchor);
        if (index === undefined) continue;
        const fixed = fixedBefore.get(member.anchor);
        positionsByIndex[index] = fixed ?? { x: origin.x + member.dx, y: origin.y + member.dy };
      }
    };
    shapes.forEach((_, unitIndex) => place(unitIndex));
    // Actual on-screen card boxes: width and height both come from the card,
    // so a content-sized card's extra height counts. A candidate arrangement
    // only moves these boxes; it never resizes them.
    const widths = notes.map((_, index) => rectOf(index).width || CARD_W);
    const heights = notes.map((_, index) => rectOf(index).height || CARD_H);
    const box = (pos, index) => ({ ...pos, width: widths[index] ?? CARD_W, height: heights[index] ?? CARD_H });
    const cardBox = (lookup, index) => box(lookup(index), index);
    const endpointBox = (endpoint, lookup) => {
      const value = String(endpoint ?? '');
      if (value.startsWith('group:')) {
        const id = value.slice('group:'.length);
        const group = groups?.[id];
        if (!group) return null;
        const members = [...effectiveMembers(group)]
          .map((anchor) => indexOf.get(anchor))
          .filter((index) => index !== undefined)
          .map((index) => cardBox(lookup, index));
        if (members.length < 2) return null;
        const minX = Math.min(...members.map((rect) => rect.x));
        const minY = Math.min(...members.map((rect) => rect.y));
        const maxX = Math.max(...members.map((rect) => rect.x + rect.width));
        const maxY = Math.max(...members.map((rect) => rect.y + rect.height));
        const extent = { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
        // A collapsed group is represented by the summary card at its corner.
        return collapsedGroups[id]
          ? { x: extent.x - 12, y: extent.y - 12, width: 280, height: 120 }
          : extent;
      }
      if (isGroupHidden(value)) return null;
      const index = indexOf.get(value);
      return index === undefined ? null : cardBox(lookup, index);
    };
    const isStackedAt = (from, to, lookup) => isStackedPair(
      from,
      to,
      (index) => cardBox(lookup, index),
    );
    // Every connector the canvas draws, in drawing order: the relationships,
    // the outline spine and group bonds alike. Keeping `kind` and both
    // endpoints lets the scorer use each edge's own routing and lanes.
    const edges = connectorList(model, groups, relations)
      .map((edge) => ({
        ...edge,
        fromIndex: endpointIndex(edge.from),
        toIndex: endpointIndex(edge.to),
      }))
      .filter((edge) => edge.fromIndex >= 0 && edge.toIndex >= 0 && edge.fromIndex !== edge.toIndex);
    if (!edges.length) return;
    for (const edge of edges) {
      edge.fromUnit = unitOf.get(edge.fromIndex) ?? -1;
      edge.toUnit = unitOf.get(edge.toIndex) ?? -1;
    }
    // Occlusion under a candidate set of positions, using the very same
    // preparation and spread pass as the canvas: actual rects, lanes, stacked
    // verticals, cut limits and per-edge elbow routing all included.
    const score = (subset, lookup) => {
      const prepared = prepareConnectorGeometry(edges, {
        rectFor: (endpoint) => endpointBox(endpoint, lookup),
        routing,
        isStacked: (from, to) => isStackedAt(from, to, lookup),
        proxyRectFor: (endpoint) => {
          if (!endpoint || endpoint.startsWith('group:') || !isGroupHidden(endpoint)) return null;
          const index = indexOf.get(endpoint);
          return index === undefined ? null : cardBox(lookup, index);
        },
      });
      const wires = spreadConnectorCurves(prepared);
      const wanted = new Set(subset);
      let total = 0;
      for (const wire of wires) {
        const edge = wire.edge;
        if (!wanted.has(edge)) continue;
        for (let step = 0; step <= 16; step += 1) {
          const point = wire.at(step / 16);
          for (let j = 0; j < positionsByIndex.length; j += 1) {
            if (j === edge.fromIndex || j === edge.toIndex) continue;
            const rect = cardBox(lookup, j);
            if (point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height) {
              total += 1;
              break;
            }
          }
        }
      }
      return total;
    };
    const startOrigins = origins.map((origin) => ({ ...origin }));
    const initial = score(edges, (index) => positionsByIndex[index]);
    let current = initial;
    for (let pass = 0; pass < 6 && current > 0; pass += 1) {
      let best = null;
      for (const [a, b] of arrangeSwapPairs(shapes)) {
        const affected = edges.filter((edge) => [edge.fromUnit, edge.toUnit].includes(a) || [edge.fromUnit, edge.toUnit].includes(b));
        if (!affected.length) continue;
        const [originA, originB] = [origins[a], origins[b]];
        const swapped = (index) => {
          const fixed = fixedBefore.get(notes[index]?.anchor);
          if (fixed) return fixed;
          const unit = unitOf.get(index);
          if (unit === a) return { ...positionsByIndex[index], x: positionsByIndex[index].x + originB.x - originA.x, y: positionsByIndex[index].y + originB.y - originA.y };
          if (unit === b) return { ...positionsByIndex[index], x: positionsByIndex[index].x + originA.x - originB.x, y: positionsByIndex[index].y + originA.y - originB.y };
          return positionsByIndex[index];
        };
        const delta = score(affected, swapped) - score(affected, (index) => positionsByIndex[index]);
        if (delta < 0 && (!best || delta < best.delta)) best = { a, b, delta };
      }
      if (!best) break;
      // Keep the swap: exchange the units' grid origins.
      [origins[best.a], origins[best.b]] = [origins[best.b], origins[best.a]];
      [best.a, best.b].forEach((unit) => place(unit));
      current = score(edges, (index) => positionsByIndex[index]);
    }
    // A moved unit can occlude an edge between two others, which the
    // per-swap delta cannot see — never finish worse than the plain grid.
    if (current > initial) {
      origins.forEach((origin, i) => { origin.x = startOrigins[i].x; origin.y = startOrigins[i].y; });
      shapes.forEach((_, unitIndex) => place(unitIndex));
    }
    positionsByIndex.forEach((pos, index) => {
      if (pos && notes[index]) positions.set(notes[index].anchor, pos);
    });
  }

  /* ------------------------------------------------- selection & grouping -- */

  /** A pointer event in canvas coordinates (the inverse of the view transform). */
  function canvasPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) / view.s, y: (event.clientY - rect.top) / view.s };
  }

    /** Begin dragging a set of notes (one card, the Ctrl-click selection, or
   * a whole group) from a grab. A solo card's drag can change membership;
   * a whole-nest drag from a tab can, too — its group can nest into another
   * or out of its parent. A selection drag moves its cards together without
   * changing anyone's group membership. */
  function dragMembers(anchors, event, el, { joinable = false, groupId = null, selection = false } = {}) {
    // One drag is one step, however many frames it takes: the snapshot is
    // taken here and pushed when the pointer comes up.
    beginStep();
    const rect = canvas.getBoundingClientRect();
    dragging = {
      el,
      // Only a single card's drag can join a box — a nest drag takes its
      // group, not a card, along, so its membership needs its own gate.
      joinable,
      groupId,
      selection,
      // How far the drag has carried the card so far, in canvas pixels.
      distance: 0,
      // The group the card (or nested group) started the drag sitting
      // inside, if any — an arrival only joins a box entered during the
      // drag, and a departure only leaves the one it started in.
      startGroupId: null,
      grab: {
        x: (event.clientX - rect.left) / view.s,
        y: (event.clientY - rect.top) / view.s,
      },
      members: [...new Set(anchors)].map((anchor) => {
        const i = model.notes.findIndex((n) => n.anchor === anchor);
        return { anchor, el: cardEls[i], start: i >= 0 ? positionOf(i) : { x: 0, y: 0 } };
      }).filter((member) => member.el),
    };
    if (groupId) {
      dragging.startGroupId = parentOf().get(groupId) ?? null;
    } else if (joinable) {
      const index = model.notes.findIndex((note) => note.anchor === anchors[0]?.anchor);
      if (index >= 0) {
        const box = rectOf(index);
        dragging.startGroupId = groupAtPoint({ x: box.x + box.width / 2, y: box.y + box.height / 2 })?.id ?? null;
      }
    }
    el?.classList.add('is-dragging');
    dragging.members.forEach((member) => {
      member.el.classList.add('is-dragging');
      // The cards being carried paint above the ones they pass over.
      raiseCard(member.anchor);
    });
    paintDragOverlapUi(anchors);
    event.preventDefault();
  }

  /* ------------------------------------------------------- overlap safety -- */

  /** Every visible card's current canvas box, with its anchor and index. */
  function visibleCardRects() {
    return (model?.notes ?? []).map((note, index) => {
      if (isGroupHidden(note.anchor)) return null;
      return { anchor: note.anchor, index, ...rectOf(index) };
    }).filter(Boolean);
  }

  /** Pairs of visible cards that overlap where at least one is in `anchors`. */
  function overlapPairsForAnchors(anchors) {
    const wanted = new Set(anchors ?? []);
    if (!wanted.size) return [];
    const rects = visibleCardRects();
    const picked = rects.filter((rect) => wanted.has(rect.anchor));
    const others = rects.filter((rect) => !wanted.has(rect.anchor));
    const pairs = [];
    // Compare the picked set against the rest once, then against itself. A
    // whole-canvas pair sweep would be quadratic on every drag frame.
    for (const rect of picked) {
      for (const other of others) {
        if (rectsOverlap(rect, other)) pairs.push([rect, other]);
      }
    }
    for (let i = 0; i < picked.length; i += 1) {
      for (let j = i + 1; j < picked.length; j += 1) {
        if (rectsOverlap(picked[i], picked[j])) pairs.push([picked[i], picked[j]]);
      }
    }
    return pairs;
  }

  /** Hide the overlap badge and the dashed edges on cards. */
  function clearOverlapUi() {
    overlapHud.classList.add('hidden');
    overlapHud.textContent = '';
    for (const card of cardEls) card?.classList.remove('is-overlapping', 'is-overlap-under');
  }

  /** Mark the dragged cards and the cards they cover while a grab is live. */
  function paintDragOverlapUi(anchors) {
    clearOverlapUi();
    const dragged = new Set(anchors ?? []);
    const pairs = overlapPairsForAnchors(dragged);
    if (!pairs.length) return;
    const fixed = new Set();
    for (const [a, b] of pairs) {
      for (const rect of [a, b]) {
        const card = cardEls[rect.index];
        if (dragged.has(rect.anchor)) {
          card?.classList.add('is-overlapping');
        } else {
          card?.classList.add('is-overlap-under');
          if (isAnchorPinned(rect.anchor) || isContentLocked(rect.anchor)) fixed.add(rect.anchor);
        }
      }
    }
    const count = pairs.length;
    overlapHud.textContent = `${count} overlap${count === 1 ? '' : 's'}${fixed.size ? ` · ${fixed.size} pinned/locked` : ''}`;
    overlapHud.classList.remove('hidden');
  }

  /**
   * Live push-aside: move free cards that the drag currently covers just far
   * enough to clear every visible card. Pinned and locked cards are obstacles,
   * never entrants, so the warning stays visible when one is in the way.
   */
  function pushAsideDragOverlaps(anchors) {
    if (!pushAside || !dragging || !model) return 0;
    const dragged = new Set(anchors ?? []);
    const rects = visibleCardRects();
    const draggedRects = rects.filter((rect) => dragged.has(rect.anchor));
    if (!draggedRects.length) return 0;
    const entries = rects
      .filter((rect) => !dragged.has(rect.anchor)
        && !isAnchorPinned(rect.anchor)
        && !isContentLocked(rect.anchor)
        && draggedRects.some((dragRect) => rectsOverlap(rect, dragRect)))
      .map(({ anchor, x, y, width, height }) => ({ key: anchor, x, y, width, height }));
    if (!entries.length) return 0;
    const blockers = rects.map(({ anchor, x, y, width, height }) => ({ key: anchor, x, y, width, height }));
    const result = resolveOverlaps(entries, blockers, { gap: 12, minX: 4, minY: 4 });
    for (const [anchor, at] of result.positions) {
      if (!result.moved.has(anchor)) continue;
      positions.set(anchor, at);
      const index = model.notes.findIndex((note) => note.anchor === anchor);
      if (index < 0) continue;
      const card = cardEls[index];
      if (card) {
        card.style.left = `${at.x}px`;
        card.style.top = `${at.y}px`;
      }
    }
    return result.moved.size;
  }

  /**
   * Cards beside the corner being dragged stick to the edges it moves: each is
   * pushed once an edge reaches it, and comes back in when the corner is
   * dragged back, so a resize that ends at its first size leaves the canvas
   * around it as it was. Only the card being resized and the cards that follow
   * it move; pinned, frozen and content-locked cards stay put and block a push.
   */
  function pushResizeNeighbours() {
    if (!resizing?.startRect || !model) return 0;
    const targets = resizePush({
      start: resizing.startRect,
      next: { ...resizing.startRect, width: resizing.width, height: resizing.height },
      cards: resizing.bases,
      gap: 0,
      minX: 4,
      minY: 4,
    });
    let moved = 0;
    for (const [anchor, at] of targets) {
      const current = positions.get(anchor);
      if (current && Math.round(current.x) === at.x && Math.round(current.y) === at.y) continue;
      positions.set(anchor, at);
      const index = model.notes.findIndex((note) => note.anchor === anchor);
      const card = index >= 0 ? cardEls[index] : null;
      if (card) {
        card.style.left = `${at.x}px`;
        card.style.top = `${at.y}px`;
      }
      moved += 1;
    }
    if (moved) resizing.pushed = true;
    return moved;
  }

  /**
   * The one-click cleanup from the inspector: move selected free cards to
   * clear every overlap. Selected pinned/locked cards stay where they are and
   * act as obstacles for the cards that can move.
   */
  function resolveSelectionOverlaps() {
    if (!model || !selected.size) return;
    const notes = model.notes ?? [];
    const pairs = overlapPairsForAnchors(selected);
    if (!pairs.length) {
      app.toast('No overlaps in the selection', 'info', 1800);
      return;
    }
    const blockers = visibleCardRects().map(({ anchor, x, y, width, height }) => ({ key: anchor, x, y, width, height }));
    const entries = [];
    let fixed = 0;
    for (const [index, note] of notes.entries()) {
      if (!selected.has(note.anchor) || isGroupHidden(note.anchor)) continue;
      if (isAnchorPinned(note.anchor) || isContentLocked(note.anchor)) {
        fixed += 1;
        continue;
      }
      const rect = rectOf(index);
      entries.push({ key: note.anchor, x: rect.x, y: rect.y, width: rect.width, height: rect.height });
    }
    const result = resolveOverlaps(entries, blockers, { gap: 12, minX: 4, minY: 4 });
    if (!result.moved.size) {
      app.toast(
        fixed
          ? 'Pinned and locked cards cannot move — select the cards covering them'
          : 'No free space to resolve these overlaps',
        'warn',
        2400,
      );
      return;
    }
    step(() => {
      for (const [anchor, at] of result.positions) {
        if (result.moved.has(anchor)) positions.set(anchor, at);
      }
      savePositions();
      build();
    }, 'Resolve overlaps in selection');
    const remaining = overlapPairsForAnchors(selected).length;
    const moved = result.moved.size;
    if (remaining) {
      app.toast(`Moved ${moved} card${moved === 1 ? '' : 's'}; ${remaining} overlap${remaining === 1 ? '' : 's'} still involve pinned or locked cards`, 'warn', 2800);
    } else {
      app.toast(`Resolved ${pairs.length} overlap${pairs.length === 1 ? '' : 's'} by moving ${moved} card${moved === 1 ? '' : 's'}`, 'ok', 2200);
    }
  }

  /** The inspector's one-click cleanup, disabled when the selection is clear. */
  function resolveOverlapsButton() {
    const count = overlapPairsForAnchors(selected).length;
    return el('button', {
      class: 'btn btn-ghost btn-mini',
      type: 'button',
      text: count ? `Resolve overlaps (${count})` : 'Resolve overlaps',
      title: count
        ? 'Move selected free cards out of overlapping positions; pinned and locked cards stay put'
        : 'No overlaps in the selection',
      disabled: count ? undefined : true,
      onclick: resolveSelectionOverlaps,
    });
  }

  const GROUP_COLORS = ['#58a6ff', '#57d364', '#da70d6', '#d29922', '#f97066', '#45c4b0', '#f778ba', '#8b949e'];
  const GROUP_DEFAULT_COLOR = '#58a6ff';
  // What a group's tab may wear: a generic mark of a set, and every note type.
  const GROUP_GENERIC_ICON = '⁂';
  const GROUP_ICONS = [GROUP_GENERIC_ICON, ...NODE_TYPES.map((type) => type.icon)];

  /** The innermost group a note belongs to, if any. */
  function groupOf(anchor) {
    return Object.values(groups ?? {}).find((group) => group.members.includes(anchor)) ?? null;
  }

  /** child group id → parent group id, for every nested group. */
  function parentOf() {
    const map = new Map();
    for (const [id, group] of Object.entries(groups ?? {})) {
      for (const child of group.children ?? []) map.set(child, id);
    }
    return map;
  }

  /** The nearest ancestor group carrying a pin or lock for this group. */
  function restrictingParentGroup(id, property) {
    const parents = parentOf();
    const seen = new Set();
    let parentId = parents.get(id);
    while (parentId && !seen.has(parentId)) {
      seen.add(parentId);
      const parent = groups[parentId];
      if (!parent) return null;
      if (parent[property]) return parent;
      parentId = parents.get(parentId);
    }
    return null;
  }

  /** Walk a group and its ancestors, returning the first one matching. */
  function matchingGroupAncestor(group, predicate) {
    let current = typeof group === 'string' ? groups[group] : group;
    const parents = parentOf();
    const seen = new Set();
    while (current && !seen.has(current.id)) {
      if (predicate(current)) return current;
      seen.add(current.id);
      const parentId = parents.get(current.id);
      current = parentId ? groups[parentId] : null;
    }
    return null;
  }

  /** The group or ancestor whose lock is holding this group. */
  function lockedGroupAncestor(group) {
    return matchingGroupAncestor(group, (candidate) => Boolean(candidate.locked));
  }

  /** The group or ancestor whose Static/frozen mode is holding this group. */
  function frozenGroupAncestor(group) {
    return matchingGroupAncestor(group, (candidate) => candidate.locked === 'frozen');
  }

  /**
   * A group is locked when it — or any group it is nested inside — carries
   * the lock. Locking guards the group's contents, not its relationships,
   * so a locked group can still receive or send links. A frozen group is
   * the same lock with a snowflake instead of the padlock.
   */
  function isGroupLocked(group) {
    return Boolean(lockedGroupAncestor(group));
  }

  function isGroupFrozen(group) {
    return Boolean(frozenGroupAncestor(group));
  }

  /** The innermost locked group containing a note, through nesting, if any. */
  function lockedGroupOf(anchor) {
    const locked = Object.values(groups ?? {}).filter(
      (group) => group.locked && effectiveMembers(group).has(anchor),
    );
    if (!locked.length) return null;
    const depths = groupDepths();
    return locked.sort((a, b) => (depths.get(b.id) ?? 0) - (depths.get(a.id) ?? 0))[0];
  }

  /** The innermost frozen group containing a note, if any. */
  function frozenGroupOf(anchor) {
    const frozen = Object.values(groups ?? {}).filter(
      (group) => group.locked === 'frozen' && effectiveMembers(group).has(anchor),
    );
    if (!frozen.length) return null;
    const depths = groupDepths();
    return frozen.sort((a, b) => (depths.get(b.id) ?? 0) - (depths.get(a.id) ?? 0))[0];
  }

  function isAnchorLocked(anchor) {
    return Boolean(lockedGroupOf(anchor));
  }

  function isNodeFrozen(anchor) {
    return nodeLocked[anchor] === 'frozen';
  }

  /** This note is held static by its own snowflake or a frozen group. */
  function isAnchorFrozen(anchor) {
    return isNodeFrozen(anchor) || Boolean(frozenGroupOf(anchor));
  }

  /** This note's content is individually locked read-only. */
  function isNodeLocked(anchor) {
    return Boolean(nodeLocked[anchor]);
  }

  /**
   * Content locked either way — group or node: title, prose, type, fields,
   * colour, image and tags are all read-only, and the note cannot be removed.
   * Movement is a separate question: group locks block it, node locks don't.
   */
  function isContentLocked(anchor) {
    return isAnchorLocked(anchor) || isNodeLocked(anchor);
  }

  function contentLockedToast(anchor) {
    const frozenGroup = frozenGroupOf(anchor);
    if (isNodeFrozen(anchor)) {
      app.toast(
        `“${noteTitle(anchor)}” is frozen (Static) — right-click it and choose Unfreeze to edit it`,
        'warn',
        2600,
      );
      return;
    }
    if (frozenGroup) {
      app.toast(
        `“${noteTitle(anchor)}” is inside frozen group “${frozenGroup.name || 'Group'}” — right-click that group and choose Unfreeze`,
        'warn',
        2800,
      );
      return;
    }
    if (isAnchorLocked(anchor)) {
      lockedToast(anchor);
      return;
    }
    app.toast(
      `“${noteTitle(anchor)}” is locked — click its padlock to unlock it (it can still be moved and linked)`,
      'warn',
      2200,
    );
  }

  function lockedToast(anchor) {
    const group = lockedGroupOf(anchor);
    const frozen = group?.locked === 'frozen';
    app.toast(
      frozen
        ? `“${noteTitle(anchor)}” is in frozen group “${group?.name || 'Group'}” — right-click that group and choose Unfreeze`
        : `“${noteTitle(anchor)}” is in locked group “${group?.name || 'Group'}” — click its padlock to unlock it`,
      'warn',
      frozen ? 2800 : 2200,
    );
  }

  /**
   * A note is pinned when its own pin says so. A pinned group pins its frame,
   * not its cards.
   */
  function isAnchorPinned(anchor) {
    return Boolean(pinned[anchor]);
  }

  /** Every note a group contains: its own cards plus all descendants'. */
  function effectiveMembers(group, seen = new Set()) {
    const out = new Set();
    const visit = (id) => {
      if (seen.has(id)) return;
      seen.add(id);
      const current = groups[id];
      if (!current) return;
      current.members.forEach((anchor) => out.add(anchor));
      (current.children ?? []).forEach(visit);
    };
    visit(group.id);
    return out;
  }

  /** Each group's nesting depth, id → 0 at the top: inner boxes draw on top. */
  function groupDepths() {
    const parents = parentOf();
    const depths = new Map();
    const depthOf = (id) => {
      if (depths.has(id)) return depths.get(id);
      const depth = parents.has(id) ? depthOf(parents.get(id)) + 1 : 0;
      depths.set(id, depth);
      return depth;
    };
    for (const id of Object.keys(groups ?? {})) depthOf(id);
    return depths;
  }

  /** Put the selection on screen: card outlines, the lens, the Fit button, the inspector. */
  function syncSelectionUi() {
    (model?.notes ?? []).forEach((note, index) => {
      cardEls[index]?.classList.toggle('is-selected', selected.has(note.anchor));
    });
    const fitButton = moreMenuEl?.querySelector('[data-fit-selection]');
    if (fitButton) {
      const fit = selectionFitBounds();
      fitButton.toggleAttribute('disabled', !fit);
      fitButton.title = fitSelectionTitle(fit);
    }
    syncSelectionBar();
    syncLens();
    renderInspector();
    syncNavigatorSelection();
    syncNavigatorActions();
  }

  /* ------------------------------------------------------------- lens -- */

  /** Each group's effective members, the shape the lens reads a group by. */
  function groupMemberLists() {
    const out = {};
    for (const group of Object.values(groups ?? {})) out[group.id] = [...effectiveMembers(group)];
    return out;
  }

  /**
   * Recompute the relationship lens around the selection: the selected cards,
   * the group an exact selection of its cards stands for, the wires that touch
   * them, and the cards one hop away. Only the reading is new — every
   * relationship it uses is already in the canvas record.
   */
  function syncLens({ redraw = true } = {}) {
    lensState = lensFocus(
      model ? connectorList(model, groups, relations, bondNotes) : [],
      [...selected],
      groupMemberLists(),
    );
    syncCardDimming();
    for (const node of annotationsLayer.children) {
      node.classList.toggle('is-dimmed', lensState.active);
    }
    if (redraw) scheduleEdges();
  }

  /**
   * One owner for card dimming: a search isolation and the lens both hide
   * cards, and whichever changed last must not clear the other. Everything
   * the focus touches stays bright, including the group frames around it.
   */
  function syncCardDimming() {
    const bright = lensState?.active
      ? new Set([...lensState.focus, ...lensState.neighbours])
      : null;
    (model?.notes ?? []).forEach((note, index) => {
      const outOfSearch = Boolean(isolatedAnchors) && !isolatedAnchors.has(note.anchor);
      const outOfLens = Boolean(bright) && !bright.has(note.anchor);
      cardEls[index]?.classList.toggle('is-dimmed', outOfSearch || outOfLens);
    });
    stage.classList.toggle('is-lens', Boolean(lensState?.active));
  }

  /** Whether a group stays bright: it is the focus or a neighbour, or a card
   * the lens keeps bright sits inside it. */
  function lensKeepsGroup(id) {
    if (!lensState?.active) return true;
    if (lensState.groups.has(id) || lensState.neighbourGroups.has(id)) return true;
    const group = groups?.[id];
    return group
      ? [...effectiveMembers(group)].some(
        (anchor) => lensState.focus.has(anchor) || lensState.neighbours.has(anchor),
      )
      : true;
  }

  /** Rebuild the screen-sized kind words the lens puts on its focused wires. */
  function renderLensChips(chips) {
    lensChips = chips.map((chip) => ({ ...chip, el: null }));
    clear(lensLayer);
    for (const chip of lensChips) {
      chip.el = el('span', {
        class: `wb-lens-label wb-rel-${chip.relation}`,
        text: chip.label,
        title: chip.note ? `${chip.label} — “${chip.note}”` : chip.label,
      });
      lensLayer.append(chip.el);
    }
    positionLensChips();
  }

  /**
   * Put the kind words on their wire points. Down to the summary handoff the
   * SVG's own word is still drawn, so a second one would double it; below that
   * the word on the wire is under six pixels tall and the chips carry it.
   */
  function positionLensChips() {
    const show = Boolean(lensState?.active) && lensChips.length > 0 && zoomMode(view.s).semantic;
    lensLayer.classList.toggle('hidden', !show);
    if (!show) return;
    lensChips.forEach((chip, index) => {
      if (!chip.el) return;
      chip.el.style.left = `${view.x + chip.x * view.s}px`;
      chip.el.style.top = `${view.y + chip.y * view.s}px`;
      chip.el.style.setProperty('--wb-lens-shift', `${((index % 3) - 1) * 13}px`);
    });
  }

  /* ---------------------------------------------------------- inspector -- */

  /** Let the selection go and return focus to the first card it held. */
  function closeInspector() {
    const anchor = [...selected][0] ?? null;
    setSelection([]);
    inspectorMuted = true;
    showInspector(false);
    const index = anchor && model ? model.notes.findIndex((note) => note.anchor === anchor) : -1;
    if (index >= 0) cardEls[index]?.focus();
  }

  /** Coalesce inspector updates while the selected card's prose changes. */
  function scheduleInspector() {
    if (inspectorTimer) return;
    inspectorTimer = setTimeout(() => {
      inspectorTimer = 0;
      renderInspector();
    }, 0);
  }

  function inspectorColor(anchor) {
    return app.colorFor('section', { path: currentPath, anchor });
  }

  /**
   * The colour a card wears on the canvas — its own, else its type's — which is
   * what the map paints it with: a vein of places and people reads at a glance,
   * and a plain note stays neutral.
   */
  function cardTint(anchor) {
    return nodeColors[anchor] ?? nodeTypeOf(nodeTypes, anchor).color ?? 'var(--text-faint)';
  }

  /**
   * One direction of the lens as inspector rows: each neighbour's title,
   * colour and the kind of wire that reaches it. Prose links, canvas bonds and
   * group bonds arrive through the lens; the outline spine stays a drawn
   * background, so a lone card and a whole group are read the same way.
   */
  function lensRowEntries(direction) {
    if (!lensState?.active || !model) return [];
    const byAnchor = new Map((model.notes ?? []).map((note) => [note.anchor, note]));
    // One row per neighbour, however many wires reach it: a card the prose
    // links and a bond also names is still one place to walk to.
    const merged = new Map();
    for (const row of lensState.rows) {
      if (row.direction !== direction) continue;
      let entry = merged.get(row.endpoint);
      if (!entry) {
        if (row.endpoint.startsWith('group:')) {
          const group = groups[row.endpoint.slice('group:'.length)];
          if (!group) continue;
          entry = {
            endpoint: row.endpoint,
            title: group.name || 'Group',
            color: group.color || GROUP_DEFAULT_COLOR,
            icon: group.icon || GROUP_GENERIC_ICON,
            kinds: [],
            notes: [],
            edge: null,
          };
        } else {
          const note = byAnchor.get(row.endpoint);
          if (!note) continue;
          entry = {
            endpoint: row.endpoint,
            title: note.title || 'Untitled',
            color: inspectorColor(note.anchor),
            icon: '',
            kinds: [],
            notes: [],
            edge: null,
          };
        }
        merged.set(row.endpoint, entry);
      }
      if (!entry.kinds.includes(row.label)) entry.kinds.push(row.label);
      // A row can be reached by a prose link and a bond at once; a canvas bond
      // is the better handle for the pair's note when one is present.
      if (row.kind !== 'contains' && row.from && row.to && (!entry.edge || (row.kind === 'bond' && entry.edge.kind !== 'bond'))) {
        entry.edge = { from: row.from, to: row.to, relation: row.relation, kind: row.kind };
      }
      // The note the bond carries, once per pair however many wires say it.
      if (row.note && !entry.notes.includes(row.note)) entry.notes.push(row.note);
    }
    return [...merged.values()]
      .map((entry) => ({ ...entry, label: entry.kinds.join(' · ') }))
      .sort((a, b) => a.title.localeCompare(b.title));
  }

  /** Jump along a row: the neighbour becomes the focus and is centred. */
  function jumpAlong(entry) {
    if (!entry?.endpoint) return;
    if (entry.endpoint.startsWith('group:')) {
      const group = groups[entry.endpoint.slice('group:'.length)];
      if (!group) return;
      setSelection([...effectiveMembers(group)]);
      focusEndpoint(entry.endpoint);
      return;
    }
    if (!(model?.notes ?? []).some((note) => note.anchor === entry.endpoint)) return;
    setSelection([entry.endpoint]);
    focusEndpoint(entry.endpoint);
  }

  function inspectorLink(entry) {
    const notes = entry.notes ?? [];
    const link = el('button', {
      class: 'wb-inspector-link',
      type: 'button',
      dataset: { endpoint: entry.endpoint },
      title: `Jump to “${entry.title}” — ${entry.label}${notes.length ? `\n“${notes.join('” “')}”` : ''}`,
      onclick: () => jumpAlong(entry),
    }, [
      el('span', { class: 'wb-inspector-link-dot', style: `background:${entry.color || 'var(--text-faint)'}` }),
      entry.icon ? el('span', { class: 'wb-inspector-link-icon', text: entry.icon }) : null,
      el('span', { class: 'wb-inspector-link-name', text: entry.title }),
      el('span', { class: 'wb-inspector-link-kind', text: entry.label }),
      ...notes.map((note) => el('span', { class: 'wb-inspector-link-note', text: `“${note}”` })),
    ]);
    if (!entry.edge) return link;
    const noteButton = el('button', {
      class: 'wb-inspector-note',
      type: 'button',
      text: notes.length ? 'Edit note' : 'Add note',
      title: `${notes.length ? 'Edit' : 'Add'} the bond note between the focus and “${entry.title}”`,
      onclick: () => openBondNoteEditor(entry.edge, noteButton),
    });
    return el('div', { class: 'wb-inspector-link-row' }, [link, noteButton]);
  }

  /** The lens list, split the way the wires run: out of the focus, into it. */
  function connectionsSection(outgoing = lensRowEntries('out'), incoming = lensRowEntries('in')) {
    const total = outgoing.length + incoming.length;
    const body = el('div', { class: 'wb-inspector-connections' });
    if (!total) {
      body.append(inspectorEmpty('No prose links, canvas bonds or outline step in this vein.'));
    } else {
      for (const [label, rows] of [['Outgoing', outgoing], ['Incoming', incoming]]) {
        if (!rows.length) continue;
        body.append(el('div', { class: 'wb-inspector-subhead' }, [
          el('span', { text: label }),
          el('span', { text: String(rows.length) }),
        ]));
        rows.forEach((entry) => body.append(inspectorLink(entry)));
      }
    }
    return inspectorSection('Connections', body, total);
  }

  function inspectorSection(title, content, count = null) {
    return el('section', { class: 'wb-inspector-section' }, [
      el('div', { class: 'wb-inspector-section-head' }, [
        el('span', { class: 'wb-inspector-section-title', text: title }),
        count === null ? null : el('span', { class: 'wb-inspector-section-count', text: String(count) }),
      ]),
      content,
    ]);
  }

  function inspectorEmpty(text, modifier = '') {
    return el('p', { class: `wb-inspector-empty${modifier ? ` ${modifier}` : ''}`, text });
  }

  /*
   * Show or hide the inspector — and tell the workbench, because the docked
   * navigator takes its edge from what is beside it: with the panel open the
   * drawer docks to the canvas's own edge instead of reaching over the panel to
   * the splitter.
   */
  function showInspector(open) {
    // Any fold ends a running peek, and a panel closed by hand or by its own
    // clock is no longer held open by the reader.
    if (!open) {
      clearPeekTimer();
      inspectorPinned = false;
    }
    if (inspectorShown === open) return;
    inspectorShown = open;
    syncDock();
  }

  function clearPeekTimer() {
    inspector.classList.remove('is-peeking');
    if (!inspectorPeekTimer) return;
    clearTimeout(inspectorPeekTimer);
    inspectorPeekTimer = 0;
  }

  /** The seconds a peek lasts, as Settings names them, or the seven it started with. */
  function peekSeconds() {
    const saved = Number(app.state.settings.worldbuild?.inspectorPeek);
    return Number.isFinite(saved) ? clampTo(saved, 0, 120) : 7;
  }

  /**
   * The peek's clock, from now: whatever it was counting is forgotten. The
   * head's hairline burns down with it, so the fold never comes unannounced.
   */
  function startPeekClock() {
    const seconds = peekSeconds();
    clearPeekTimer();
    inspector.style.setProperty('--wb-peek', `${seconds}s`);
    if (!seconds) return; // 0 keeps it open until it is folded by hand
    // Reading the box between removing and re-adding the mark restarts the
    // burn from full; the class alone would keep the old progress.
    void inspector.offsetWidth;
    inspector.classList.add('is-peeking');
    inspectorPeekTimer = setTimeout(() => {
      inspectorPeekTimer = 0;
      if (inspectorPinned) return;
      // Folded by its own clock: a later render must not open it again. Only a
      // fresh selection (which clears the mute) or the reader's own press will.
      inspectorMuted = true;
      showInspector(false);
    }, seconds * 1000);
  }

  /**
   * A card arriving asks for the inspector. Held open by the reader, it simply
   * follows the selection; folded into its tab, it opens for the seconds
   * Settings names and then folds itself back, so a glance at a card never
   * leaves the panel standing over the canvas.
   */
  function peekInspector() {
    if (inspectorPinned || inspectorShown) return;
    showInspector(true);
    startPeekClock();
  }

  /**
   * A new card during a peek gets the whole time again — the clock belongs to
   * the card the panel is showing, not to the one that happened to open it. A
   * panel the reader opened has no clock, so this leaves it alone.
   */
  function restartPeekClock() {
    if (inspectorPinned || !inspectorShown || !inspectorPeekTimer) return;
    startPeekClock();
  }

  function renderInspector() {
    const notes = model?.notes ?? [];
    const picked = selected.size ? notes.filter((note) => selected.has(note.anchor)) : [];
    if (!picked.length) {
      clear(inspectorBody);
      // A panel that was reading a card folds back with it; one the reader
      // opened from its tab stays open and says what would fill it.
      if (inspectorHadCards) {
        inspectorHadCards = false;
        showInspector(false);
      } else if (inspectorShown) {
        inspectorBody.append(inspectorEmpty('Nothing selected — click a card to read its fields, its bonds and its group here.', 'wb-inspector-empty--panel'));
      }
      return;
    }
    inspectorHadCards = true;
    clear(inspectorBody);

    if (picked.length > 1) {
      inspector.setAttribute('aria-label', `${picked.length} selected cards`);
      const kinds = new Map();
      for (const note of picked) {
        const label = nodeTypeOf(nodeTypes, note.anchor).label;
        kinds.set(label, (kinds.get(label) ?? 0) + 1);
      }
      // A group is selected by selecting every card it holds; naming it here
      // is what turns the same list into the lens on that group's bonds.
      const focusedGroup = lensState?.groups?.size === 1
        ? groups[[...lensState.groups][0]]
        : null;
      const summary = el('div', { class: 'wb-inspector-summary' }, [
        el('strong', {
          text: focusedGroup
            ? `Group “${focusedGroup.name || 'Group'}”`
            : `${picked.length} cards selected`,
        }),
        el('span', { text: `${picked.length} card${picked.length === 1 ? '' : 's'} · ${[...kinds].map(([label, count]) => `${count} ${label.toLowerCase()}${count === 1 ? '' : 's'}`).join(' · ')}` }),
      ]);
      const list = el('div', { class: 'wb-inspector-list' });
      for (const note of picked) {
        const index = notes.findIndex((entry) => entry.anchor === note.anchor);
        const type = nodeTypeOf(nodeTypes, note.anchor);
        list.append(el('button', {
          class: 'wb-inspector-picked',
          type: 'button',
          title: `Inspect “${note.title || 'Untitled'}”`,
          onclick: () => {
            setSelection([note.anchor]);
            centreOn(index);
          },
        }, [
          el('span', { class: 'wb-inspector-link-dot', style: `background:${inspectorColor(note.anchor)}` }),
          el('span', { class: 'wb-inspector-picked-name', text: note.title || 'Untitled' }),
          el('span', { class: 'wb-inspector-picked-type', text: `${type.icon} ${type.label}` }),
        ]));
      }
      const actions = el('div', { class: 'wb-inspector-actions' }, [
        resolveOverlapsButton(),
        el('button', { class: 'btn btn-ghost btn-mini', type: 'button', text: 'Fit selection', title: 'Zoom to fit every selected card', onclick: zoomToFitSelection }),
        el('button', { class: 'btn btn-ghost btn-mini', type: 'button', text: 'Clear selection', title: 'Clear the selection and close the inspector', onclick: closeInspector }),
      ]);
      inspectorBody.append(
        summary,
        inspectorSection('Selected cards', list, picked.length),
        connectionsSection(),
        actions,
      );
      if (!inspectorMuted) peekInspector();
      return;
    }

    const note = picked[0];
    const index = notes.findIndex((entry) => entry.anchor === note.anchor);
    const type = nodeTypeOf(nodeTypes, note.anchor);
    const typeColor = nodeColors[note.anchor] ?? type.color ?? 'var(--text-dim)';
    const group = groupOf(note.anchor);
    const outgoing = lensRowEntries('out');
    const incoming = lensRowEntries('in');
    const mode = cardModeOf(note.anchor);
    const modeLabel = mode === 'full' ? null : (mode === 'compact' ? 'Compact card' : 'Thumbnail card');
    inspector.setAttribute('aria-label', `Inspector for ${note.title || 'Untitled'}`);

    const titleRow = el('div', { class: 'wb-inspector-title-row' }, [
      el('span', { class: 'wb-inspector-type-icon', style: `color:${typeColor}`, text: type.icon, title: type.label }),
      el('h3', { class: 'wb-inspector-title', text: note.title || 'Untitled' }),
    ]);
    const badges = el('div', { class: 'wb-inspector-badges' }, [
      el('span', { class: 'wb-inspector-badge', style: `color:${typeColor}`, text: type.label }),
      el('span', { class: 'wb-inspector-badge', text: `H${note.level}` }),
      modeLabel ? el('span', { class: 'wb-inspector-badge', text: modeLabel }) : null,
      isFolded(note.anchor) ? el('span', { class: 'wb-inspector-badge', text: 'Folded' }) : null,
      isAnchorPinned(note.anchor) ? el('span', { class: 'wb-inspector-badge', text: 'Pinned' }) : null,
      isNodeFrozen(note.anchor)
        ? el('span', { class: 'wb-inspector-badge is-frozen', text: 'Frozen' })
        : isNodeLocked(note.anchor) ? el('span', { class: 'wb-inspector-badge', text: 'Locked' }) : null,
      frozenGroupOf(note.anchor)
        ? el('span', { class: 'wb-inspector-badge is-frozen', text: 'Group frozen' })
        : lockedGroupOf(note.anchor) ? el('span', { class: 'wb-inspector-badge', text: 'Group locked' }) : null,
    ]);
    const words = countWords(note.title) + countWords(note.body);
    const meta = el('div', { class: 'wb-inspector-meta' }, [
      el('span', { text: `${words} words` }),
      el('span', { text: `${outgoing.length} out · ${incoming.length} in` }),
    ]);
    const actions = el('div', { class: 'wb-inspector-actions' }, [
      resolveOverlapsButton(),
      el('button', { class: 'btn btn-ghost btn-mini', type: 'button', text: 'Focus', title: 'Centre this card in the canvas', onclick: () => centreOn(index) }),
      el('button', { class: 'btn btn-ghost btn-mini', type: 'button', text: 'Clear', title: 'Clear the selection and close the inspector', onclick: closeInspector }),
    ]);

    const pieces = [titleRow, badges, meta, actions];

    const tags = note.tags ?? [];
    if (tags.length) {
      pieces.push(inspectorSection('Tags', el('div', { class: 'wb-inspector-tags' },
        tags.map((tag) => el('span', { class: 'wb-inspector-tag', text: `#${tag}` }))), tags.length));
    }

    const fieldRows = [];
    for (const field of nodeFields(type.id)) {
      if (field.kind === 'table') continue;
      const value = nodeFieldOf(fieldValues, note.anchor, field.id);
      if (!value) continue;
      fieldRows.push(el('div', { class: 'wb-inspector-field' }, [
        el('span', { class: 'wb-inspector-field-label', text: field.label }),
        el('span', { class: 'wb-inspector-field-value', text: value }),
      ]));
    }
    const tableCount = type.id === 'table' ? markdownTables(note.body).length : 0;
    if (tableCount) {
      fieldRows.push(el('div', { class: 'wb-inspector-field' }, [
        el('span', { class: 'wb-inspector-field-label', text: 'Table' }),
        el('span', { class: 'wb-inspector-field-value', text: `${tableCount} markdown table${tableCount === 1 ? '' : 's'}` }),
      ]));
    }
    if (fieldRows.length) pieces.push(inspectorSection('Fields', el('div', { class: 'wb-inspector-fields' }, fieldRows), fieldRows.length));

    if (group) {
      const memberCount = effectiveMembers(group).size;
      pieces.push(inspectorSection('Group', el('div', { class: 'wb-inspector-group' }, [
        el('strong', { text: group.name || 'Group' }),
        el('span', { text: `${memberCount} card${memberCount === 1 ? '' : 's'}` }),
      ])));
    }

    pieces.push(connectionsSection(outgoing, incoming));

    inspectorBody.append(...pieces);
    if (!inspectorMuted) peekInspector();
  }

  /** Toggle the canvas search bar. */
  function toggleSearchBar() {
    searchBar.classList.toggle('hidden');
    if (!searchBar.classList.contains('hidden')) {
      searchInput.focus();
      searchInput.select();
    } else {
      clearCanvasSearch();
    }
  }

  /** Run the current query and put the matches on screen. */
  function runCanvasSearch() {
    const query = searchInput.value.trim();
    isolatedAnchors = null;
    if (!query || !model) {
      searchMatches = [];
      searchCurrent = -1;
      renderSearchResults();
      syncSearchUi();
      return;
    }
    searchMatches = canvasSearch(model, {
      types: nodeTypes, fields: fieldValues, colors: nodeColors, groups, bondNotes,
    }, query);
    searchCurrent = searchMatches.length ? 0 : -1;
    renderSearchResults();
    syncSearchUi();
  }

  function renderSearchResults() {
    searchCount.textContent = searchMatches.length
      ? `${searchCurrent + 1} of ${searchMatches.length}`
      : (searchInput.value.trim() ? 'no matches' : '');
    searchResults.classList.toggle('hidden', !searchMatches.length);
    clear(searchResults);
    searchMatches.forEach((match, index) => {
      const chips = match.reasons.map((reason) => el('span', { class: 'wb-search-chip', text: reason }));
      searchResults.append(el('button', {
        class: `wb-search-result${index === searchCurrent ? ' is-active' : ''}`,
        type: 'button', role: 'option', 'aria-selected': index === searchCurrent ? 'true' : 'false',
        title: match.title,
        onclick: () => jumpToSearchMatch(index),
      }, [
        el('span', { class: 'wb-search-result-title', text: match.title }),
        ...chips,
      ]));
    });
  }

  /** Put search highlights, the current target, and dimming on screen. */
  function syncSearchUi() {
    const hits = new Set(searchMatches.map((match) => match.anchor));
    const currentAnchor = searchMatches[searchCurrent]?.anchor ?? null;
    (model?.notes ?? []).forEach((note, index) => {
      const card = cardEls[index];
      if (!card) return;
      card.classList.toggle('is-search-hit', hits.has(note.anchor));
      card.classList.toggle('is-search-current', note.anchor === currentAnchor);
    });
    syncCardDimming();
    stage.classList.toggle('is-isolating', Boolean(isolatedAnchors));
  }

  /** Jump to one match: centre it, mark it current, and move the list. */
  function jumpToSearchMatch(index) {
    if (!searchMatches.length) return;
    searchCurrent = ((index % searchMatches.length) + searchMatches.length) % searchMatches.length;
    const match = searchMatches[searchCurrent];
    centreOn(match.index);
    renderSearchResults();
    syncSearchUi();
  }

  /** Select every match, so they can be grouped, arranged, or fitted. */
  function selectAllSearchMatches() {
    if (!searchMatches.length) return;
    setSelection(searchMatches.map((match) => match.anchor));
    app.toast(`${searchMatches.length} match${searchMatches.length === 1 ? '' : 'es'} selected`, 'ok', 1500);
  }

  /**
   * Isolate the connected subgraph of the matches: everything outside it
   * dims, and the view fits what stays bright.
   */
  function isolateSearchMatches() {
    if (!searchMatches.length || !model) return;
    isolatedAnchors = connectedAnchors(model, relations, searchMatches.map((match) => match.anchor));
    syncSearchUi();
    const indexes = (model.notes ?? [])
      .map((note, index) => (isolatedAnchors.has(note.anchor) ? index : -1))
      .filter((index) => index >= 0);
    fitIndexes(indexes);
    app.toast(`Isolated ${indexes.length} connected card${indexes.length === 1 ? '' : 's'}`, 'ok', 1800);
  }

  /** Forget the query, the matches, and any isolation. */
  function clearCanvasSearch() {
    searchInput.value = '';
    searchMatches = [];
    searchCurrent = -1;
    isolatedAnchors = null;
    renderSearchResults();
    syncSearchUi();
  }

  /** Whether a click carries the selection modifier. */
  function selectionClick(event) {
    return PICK_WITH_META ? Boolean(event.metaKey) : Boolean(event.ctrlKey);
  }

  /** Add a card to the selection, or take it out again. */
  function toggleSelected(anchor) {
    const next = new Set(selected);
    if (next.has(anchor)) next.delete(anchor);
    else next.add(anchor);
    setSelection(next);
  }

  /** What a screen reader hears when the selection changes. */
  function announceSelection() {
    if (selectionQuiet) return;
    const anchors = [...selected];
    if (!anchors.length) {
      announce('Selection cleared');
      return;
    }
    if (anchors.length === 1) {
      announce(`Selected “${endpointTitle(anchors[0])}”`);
      return;
    }
    const boxes = coveredGroups(groups, anchors).length;
    announce(`${anchors.length} cards selected${boxes ? `, ${boxes} group${boxes === 1 ? '' : 's'}` : ''}`);
  }

  /**
   * The selection bar's reading of the set: how many cards, how many boxes it
   * covers whole and how many cards are locked out of the moving actions.
   */
  function syncSelectionBar() {
    const count = selected.size;
    selectionBar.classList.toggle('hidden', count < 2);
    if (count < 2) {
      selectionCount.textContent = '';
      return;
    }
    const anchors = [...selected];
    const boxes = coveredGroups(groups, anchors).length;
    const locked = anchors.filter((anchor) => isAnchorLocked(anchor)).length;
    const unlocked = count - locked;
    const unpinned = anchors.filter((anchor) => !pinned[anchor]).length;
    selectionCount.textContent = `${count} cards${boxes ? ` · ${boxes} group${boxes === 1 ? '' : 's'}` : ''}${locked ? ` · ${locked} locked` : ''}`;
    selectionGroupBtn.textContent = `Group ${count}`;
    selectionGroupBtn.title = locked
      ? `${locked} selected card${locked === 1 ? ' is' : 's are'} locked — group its unlocked cards instead`
      : `Box the ${count} selected cards into a new group where they stand`;
    // Pinning is all-or-nothing: a set with any free card pins the rest, a
    // set already pinned in full unpins.
    selectionPinBtn.textContent = unpinned ? `Pin ${unpinned}` : `Unpin ${count}`;
    selectionPinBtn.title = unpinned
      ? `Pin ${unpinned} card${unpinned === 1 ? '' : 's'} where ${unpinned === 1 ? 'it stands' : 'they stand'} — Arrange works around ${unpinned === 1 ? 'it' : 'them'}`
      : 'Unpin every selected card so Arrange may move it again';
    selectionArrangeBtn.textContent = `Arrange ${count} ▾`;
    selectionArrangeBtn.disabled = unlocked < 2;
    selectionArrangeBtn.title = unlocked < 2
      ? 'Arrange needs two unlocked cards in the selection'
      : `Arrange just the ${unlocked} unlocked card${unlocked === 1 ? '' : 's'} in this selection`;
    selectionRelateBtn.textContent = `Relate ${count}…`;
    selectionRelateBtn.title = `Relate every one of the ${count} selected cards to one target, with one kind`;
    selectionDeleteBtn.textContent = `Delete ${count}`;
    selectionDeleteBtn.disabled = locked === count;
    selectionDeleteBtn.title = locked === count
      ? 'Every selected card is locked — unlock it before deleting'
      : `Delete the ${count - locked} selected note${count - locked === 1 ? '' : 's'}${locked ? ` (${locked} locked left alone)` : ''}`;
  }

  /** Replace the selection with the given anchors that still exist. */
  function setSelection(anchors) {
    const live = new Set((model?.notes ?? []).map((note) => note.anchor));
    const next = new Set([...(anchors ?? [])].filter((anchor) => live.has(anchor)));
    const changed = next.size !== selected.size || [...next].some((anchor) => !selected.has(anchor));
    // A new selection asks for the inspector, so a reader who was looking at
    // the map gets the panel that follows the cards back.
    if (changed) inspectorMuted = false;
    selected = next;
    syncSelectionUi();
    // The panel may have opened for this card; a peek then counts from here.
    if (changed) restartPeekClock();
    announceSelection();
    // `showInspector` only syncs when the flag itself changes, so hand the dock
    // the reset explicitly: a reader who was on the map gets the inspector back
    // even though it was already the open panel a moment ago.
    syncDock();
  }

  /**
   * Quick selections. Connected, lineage, same type/colour and group
   * members grow from the current selection; pinned, locked, untyped and
   * imageless gather every matching card in the vein. Selection only —
   * nothing here moves, locks, or rewires anything.
   */
  function quickSelect(kind) {
    if (!model) return;
    const notes = model.notes ?? [];
    if (!['pinned', 'locked', 'untyped', 'imageless'].includes(kind) && !selected.size) {
      app.toast('Select a card first — Ctrl+click or Shift+drag', 'warn', 2200);
      return;
    }
    const effectiveColor = (anchor) => nodeColors[anchor] ?? nodeTypeOf(nodeTypes, anchor).color ?? '';
    let next = new Set();
    if (kind === 'pinned') {
      next = new Set(notes.filter((note) => isAnchorPinned(note.anchor)).map((note) => note.anchor));
    } else if (kind === 'locked') {
      next = new Set(notes.filter((note) => isContentLocked(note.anchor)).map((note) => note.anchor));
    } else if (kind === 'untyped') {
      next = new Set(notes.filter((note) => !nodeTypes[note.anchor]).map((note) => note.anchor));
    } else if (kind === 'imageless') {
      next = new Set(notes.filter((note) => !nodeImages[note.anchor]).map((note) => note.anchor));
    } else if (kind === 'connected') {
      next = connectedAnchors(model, relations, selected);
    } else if (kind === 'ancestors') {
      next = lineageAnchors(model, selected, 'ancestors');
    } else if (kind === 'descendants') {
      next = lineageAnchors(model, selected, 'descendants');
    } else if (kind === 'same-type') {
      const types = new Set([...selected].map((anchor) => nodeTypeOf(nodeTypes, anchor).id));
      next = new Set(notes.filter((note) => types.has(nodeTypeOf(nodeTypes, note.anchor).id)).map((note) => note.anchor));
    } else if (kind === 'same-colour') {
      const colors = new Set([...selected].map(effectiveColor).filter(Boolean));
      if (!colors.size) {
        app.toast('The selected cards have no colour to match', 'warn', 2200);
        return;
      }
      next = new Set(notes.filter((note) => colors.has(effectiveColor(note.anchor))).map((note) => note.anchor));
    } else if (kind === 'group-members') {
      for (const anchor of selected) {
        const group = groupOf(anchor);
        if (group) for (const member of effectiveMembers(group)) next.add(member);
      }
    }
    setSelection(next);
    app.toast(next.size ? `${next.size} card${next.size === 1 ? '' : 's'} selected` : 'No matching cards', 'ok', 1500);
  }

  /** The Select menu: quick picks, seeded by the current selection. */
  let cardsMenuEl = null;

  function cardsEscape(event) {
    if (event.key !== 'Escape' || !cardsMenuEl) return;
    event.stopPropagation();
    closeCardsMenu({ returnFocus: true });
  }

  /** Close the Cards menu; a keyboard dismissal or choice hands focus back. */
  function closeCardsMenu({ returnFocus = 'auto' } = {}) {
    if (!cardsMenuEl) return;
    const trigger = cardsMenuEl._trigger ?? null;
    const hadFocus = cardsMenuEl.contains(document.activeElement);
    cardsMenuEl.remove();
    cardsMenuEl = null;
    toolbar.querySelector('[data-cards-toggle]')?.setAttribute('aria-expanded', 'false');
    document.removeEventListener('keydown', cardsEscape);
    if (returnFocus === true || (returnFocus === 'auto' && hadFocus)) focusMenuTrigger(trigger);
  }

  function toggleCardsMenu(button) {
    if (cardsMenuEl) {
      closeCardsMenu({ returnFocus: false });
      return;
    }
    const targets = selected.size ? [...selected] : null;
    const items = [
      ['Full cards', 'full', 'The whole node — prose, fields and links'],
      ['Compact cards', 'compact', 'Title, type, link and word counts only'],
      ['Thumbnail cards', 'thumbnail', 'Just the node’s image (or its initial)'],
    ].map(([label, mode, hint]) => el('button', {
      class: 'wb-menu-item',
      type: 'button',
      text: label,
      title: targets ? hint : `${hint} — select cards first`,
      onclick: () => {
        if (!targets) {
          app.toast('Select cards first to set their mode', 'warn', 1800);
          return;
        }
        const anchor = targets[0];
        setCardMode(anchor, mode);
        closeCardsMenu();
      },
    }));
    items.push(el('span', { class: 'wb-menu-label', text: 'Card height' }));
    for (const [label, size, hint] of [
      ['Fit cards to content', 'content', 'Grow each card to its prose so the whole note shows'],
      ['Fixed card height', 'fixed', 'Keep the standard box; prose scrolls'],
    ]) {
      items.push(el('button', {
        class: 'wb-menu-item',
        type: 'button',
        text: label,
        title: targets ? hint : `${hint} — select cards first`,
        onclick: () => {
          if (!targets) {
            app.toast('Select cards first to set their height', 'warn', 1800);
            return;
          }
          setCardSize(targets[0], size);
          closeCardsMenu();
        },
      }));
    }
    items.push(el('span', { class: 'wb-menu-label', text: 'Groups' }));
    items.push(el('button', {
      class: 'wb-menu-item', type: 'button', text: 'Collapse all groups to summaries',
      title: 'Every group becomes one summary card',
      onclick: () => {
        const all = Object.values(groups ?? {});
        if (!all.length) {
          app.toast('This canvas has no groups to collapse', 'info', 1800);
        } else {
          step(() => {
            for (const group of all) {
              collapsedGroups = app.setWorldGroupCollapsed(currentPath, group.id, true) ?? collapsedGroups;
            }
            build();
          }, 'Collapse all groups');
          if (all.every((group) => collapsedGroups[group.id])) {
            app.toast('Every group is already collapsed', 'info', 1800);
          }
        }
        closeCardsMenu();
      },
    }));
    items.push(el('button', {
      class: 'wb-menu-item', type: 'button', text: 'Expand all groups',
      title: 'Show every group’s cards again',
      onclick: () => {
        const all = Object.values(groups ?? {});
        if (!all.length) {
          app.toast('This canvas has no groups to expand', 'info', 1800);
        } else {
          step(() => {
            for (const group of all) {
              collapsedGroups = app.setWorldGroupCollapsed(currentPath, group.id, false) ?? collapsedGroups;
            }
            build();
          }, 'Expand all groups');
          if (all.every((group) => !collapsedGroups[group.id])) {
            app.toast('Every group is already expanded', 'info', 1800);
          }
        }
        closeCardsMenu();
      },
    }));
    cardsMenuEl = el('div', { class: 'wb-menu', role: 'menu' }, items);
    cardsMenuEl._trigger = button;
    button.setAttribute('aria-expanded', 'true');
    button.after(cardsMenuEl);
    document.addEventListener('keydown', cardsEscape);
    focusMenuStart(cardsMenuEl);
  }

  function toggleSelectMenu(anchorButton) {
    if (selectMenuEl) {
      closeSelectMenu();
      return;
    }
    const items = [
      ['Connected nodes', 'connected', 'Every card linked to the selection, through prose links and bonds'],
      ['Ancestors', 'ancestors', 'Cards above the selection in the heading outline'],
      ['Descendants', 'descendants', 'Cards below the selection in the heading outline'],
      ['Same type', 'same-type', 'Every card of the selected cards’ types'],
      ['Same colour', 'same-colour', 'Every card sharing the selected cards’ colours'],
      ['Group members', 'group-members', 'Every card in the selected cards’ groups'],
      ['Pinned', 'pinned', 'Every pinned card in this vein'],
      ['Locked', 'locked', 'Every locked card in this vein — group or node locks'],
      ['Untyped', 'untyped', 'Every card with no type chosen'],
      ['No image', 'imageless', 'Every card without an embedded image'],
    ].map(([label, kind, title]) => el('button', {
      class: 'wb-menu-item', type: 'button', text: label, title,
      onclick: () => {
        closeSelectMenu();
        quickSelect(kind);
      },
    }));
    items.push(el('button', {
      class: 'wb-menu-item', type: 'button', text: 'Clear selection',
      title: 'Unpick every card',
      onclick: () => {
        closeSelectMenu();
        setSelection([]);
      },
    }));
    selectMenuEl = el('div', { class: 'wb-menu wb-select-menu', role: 'menu' }, items);
    selectMenuEl._trigger = anchorButton;
    document.body.append(selectMenuEl);
    const rect = anchorButton.getBoundingClientRect();
    selectMenuEl.style.left = `${Math.max(8, rect.left)}px`;
    selectMenuEl.style.top = `${rect.bottom + 6}px`;
    anchorButton.setAttribute('aria-expanded', 'true');
    const dismiss = (event) => {
      if (!selectMenuEl?.contains(event.target) && event.target !== anchorButton) closeSelectMenu({ returnFocus: false });
    };
    document.addEventListener('pointerdown', dismiss, true);
    selectMenuEl.addEventListener('pointerdown', (event) => event.stopPropagation());
    selectMenuEl._dismiss = dismiss;
    document.addEventListener('keydown', selectEscape);
    focusMenuStart(selectMenuEl);
  }

  function selectEscape(event) {
    if (event.key !== 'Escape' || !selectMenuEl) return;
    event.stopPropagation();
    closeSelectMenu({ returnFocus: true });
  }

  /** Close the Select menu; a keyboard dismissal or choice hands focus back. */
  function closeSelectMenu({ returnFocus = 'auto' } = {}) {
    if (!selectMenuEl) return;
    const trigger = selectMenuEl._trigger ?? null;
    const hadFocus = selectMenuEl.contains(document.activeElement);
    if (selectMenuEl._dismiss) document.removeEventListener('pointerdown', selectMenuEl._dismiss, true);
    document.removeEventListener('keydown', selectEscape);
    selectMenuEl.remove();
    selectMenuEl = null;
    toolbar.querySelector('[data-select-toggle]')?.setAttribute('aria-expanded', 'false');
    if (returnFocus === true || (returnFocus === 'auto' && hadFocus)) focusMenuTrigger(trigger);
  }

  /**
   * What an arrange scope means right now: concrete card indexes plus a
   * label for the undo step. Group, component and type grow from the
   * first selected card; without a selection they have nothing to grow
   * from and resolve to null.
   */
  function arrangeScope(scope) {
    const notes = model?.notes ?? [];
    if (scope === 'selection') {
      return { indexes: selectedIndexes(), label: 'selection' };
    }
    const firstIndex = selectedIndexes()[0];
    if (firstIndex === undefined) return null;
    const first = notes[firstIndex];
    if (scope === 'group') {
      const group = groupOf(first.anchor);
      if (!group) return null;
      const indexes = [...effectiveMembers(group)]
        .map((anchor) => notes.findIndex((note) => note.anchor === anchor))
        .filter((index) => index >= 0);
      return { indexes, label: `group “${group.name || 'Group'}”`, groupId: group.id };
    }
    if (scope === 'component') {
      const anchors = connectedAnchors(model, relations, selected);
      const indexes = notes.map((note, index) => (anchors.has(note.anchor) ? index : -1)).filter((index) => index >= 0);
      return { indexes, label: 'connected component' };
    }
    if (scope === 'type') {
      const type = nodeTypeOf(nodeTypes, first.anchor);
      const indexes = notes.map((note, index) => (nodeTypeOf(nodeTypes, note.anchor).id === type.id ? index : -1)).filter((index) => index >= 0);
      return { indexes, label: `type “${type.label}”` };
    }
    return null;
  }

  function fitIndexes(indexes) {
    if (!indexes?.length) return;
    const fitted = fitView(contentBounds(indexes), stage.clientWidth, stage.clientHeight);
    if (!fitted) return;
    view = fitted;
    persistView();
    applyView();
  }

  /**
   * Arrange the target cards with one layout. Units are whole outermost
   * groups fully inside the target (they keep their internal offsets);
   * everything else moves card by card. A unit holding a pinned or locked
   * card never moves, and free placements flow around every other card —
   * so an arrangement can neither tear a locked group nor land on top of
   * a neighbour.
   *
   * A pinned group is never such a unit: its frame is a place, not something
   * to move. Cards inside it flow individually when the target names them,
   * letting the frame grow and contract, and every other pinned frame stays
   * an obstacle. `explicitGroupId` names the group the arrangement was aimed
   * at, so a pinned group's own layout starts from its frame's corner.
   */
  function arrangeTargets(indexes, layout, { explicitGroupId = null } = {}) {
    const notes = model?.notes ?? [];
    const targetIndexes = [...new Set(indexes ?? [])].filter((index) => notes[index] !== undefined).sort((a, b) => a - b);
    if (targetIndexes.length < 2) return;
    const targetSet = new Set(targetIndexes);
    const fixedAnchors = new Set(
      targetIndexes
        .map((index) => notes[index].anchor)
        .filter((anchor) => isAnchorPinned(anchor) || isAnchorLocked(anchor)),
    );
    // Pinned groups and who they hold: their frames are obstacles, unless the
    // arrangement names one of their cards and may therefore lay it out inside.
    const pinnedGroups = Object.values(groups ?? {}).filter((group) => group.pinned);
    const pinnedMembers = new Map(pinnedGroups.map((group) => [group.id, effectiveMembers(group)]));
    // Whole groups fully inside the target move as one unit — outermost
    // first, so a parent claims its nested groups, but a nested group that
    // is itself the target (scope: group) still moves as one.
    const groupedFirst = new Map();
    const claimed = new Set();
    const depths = groupDepths();
    const orderedGroups = Object.values(groups ?? {}).sort(
      (a, b) => (depths.get(a.id) ?? 0) - (depths.get(b.id) ?? 0),
    );
    // Progression columns move cards one by one: a whole group kept as one
    // unit would keep its offsets and could never split across tiers.
    for (const group of layout === 'progression' ? [] : orderedGroups) {
      // A pinned group keeps its frame where it is: its cards are arranged
      // one by one, never carried as a rigid block to a new place.
      if (group.pinned) continue;
      const memberIndexes = [...effectiveMembers(group)]
        .map((anchor) => notes.findIndex((note) => note.anchor === anchor))
        .filter((index) => index >= 0);
      if (memberIndexes.length < 2 || !memberIndexes.every((index) => targetSet.has(index))) continue;
      if (memberIndexes.some((index) => claimed.has(index))) continue;
      memberIndexes.forEach((index) => claimed.add(index));
      groupedFirst.set(Math.min(...memberIndexes), memberIndexes);
    }
    const units = [];
    const placed = new Set();
    targetIndexes.forEach((index) => {
      if (placed.has(index)) return;
      const unit = groupedFirst.get(index) ?? [index];
      unit.forEach((i) => placed.add(i));
      units.push(unit);
    });
    const shapes = units.map((unit) => {
      const first = positionOf(unit[0]);
      const members = unit.map((index) => {
        const pos = positionOf(index);
        return { anchor: notes[index].anchor, dx: pos.x - first.x, dy: pos.y - first.y, height: rectOf(index).height };
      });
      return {
        members,
        firstPos: first,
        fixed: unit.some((index) => fixedAnchors.has(notes[index].anchor)),
        minIndex: Math.min(...unit),
      };
    });
    const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    const blockers = [];
    notes.forEach((note, index) => {
      if (!targetSet.has(index) && !isGroupHidden(note.anchor)) blockers.push(rectOf(index));
    });
    // A collapsed group is represented by its summary wherever it is not
    // itself the arrangement target; hidden member boxes are not blockers.
    for (const group of summaryGroups()) {
      const memberIndexes = [...effectiveMembers(group)]
        .map((anchor) => notes.findIndex((note) => note.anchor === anchor))
        .filter((index) => index >= 0);
      if (memberIndexes.length && memberIndexes.every((index) => targetSet.has(index))) continue;
      const rect = summaryRect(group);
      if (rect) blockers.push(rect);
    }
    for (const shape of shapes) {
      if (!shape.fixed) continue;
      for (const member of shape.members) {
        const index = notes.findIndex((note) => note.anchor === member.anchor);
        if (index >= 0 && !isGroupHidden(member.anchor)) blockers.push(rectOf(index));
      }
    }
    for (const group of pinnedGroups) {
      const memberIndexes = [...pinnedMembers.get(group.id)]
        .map((anchor) => notes.findIndex((note) => note.anchor === anchor))
        .filter((index) => index >= 0);
      if (memberIndexes.some((index) => targetSet.has(index))) continue;
      const box = groupDisplayRect(group);
      if (box) blockers.push({ x: box.x - BOX_PAD, y: box.y - BOX_PAD, width: box.width + BOX_PAD * 2, height: box.height + BOX_PAD * 2 });
    }
    const targetRects = targetIndexes
      .filter((index) => !isGroupHidden(notes[index].anchor))
      .map((index) => rectOf(index));
    for (const group of summaryGroups()) {
      const memberIndexes = [...effectiveMembers(group)]
        .map((anchor) => notes.findIndex((note) => note.anchor === anchor))
        .filter((index) => index >= 0);
      if (memberIndexes.some((index) => targetSet.has(index))) {
        const rect = summaryRect(group);
        if (rect) targetRects.push(rect);
      }
    }
    const targetOrigin = targetRects.length
      ? {
          x: Math.min(...targetRects.map((rect) => rect.x)),
          y: Math.min(...targetRects.map((rect) => rect.y)),
        }
      : { x: PAD, y: layout.top };
    // A pinned group's own layout starts at its frame's corner: the frame is
    // the group's place, so the arrangement grows into it rather than the
    // group sliding to wherever the cards happened to sit.
    const explicitFrame = explicitGroupId ? cleanGroupFrame(groups[explicitGroupId]?.frame) : null;
    const origin = explicitFrame ? { x: explicitFrame.x, y: explicitFrame.y } : targetOrigin;
    const freeShapes = shapes.filter((shape) => !shape.fixed);
    if (layout === 'progression') {
      const columns = progressionColumns(model, targetIndexes.map((index) => notes[index].anchor));
      for (const shape of freeShapes) {
        shape.column = Math.min(...shape.members.map((member) => columns.get(member.anchor) ?? 0));
      }
      freeShapes.sort((a, b) => a.column - b.column || a.minIndex - b.minIndex);
    } else if (layout === 'layered') {
      const depths = relationshipDepths(model, relations, targetIndexes.map((index) => notes[index].anchor));
      for (const shape of freeShapes) {
        shape.layer = Math.min(...shape.members.map((member) => depths.get(member.anchor) ?? 0));
      }
      freeShapes.sort((a, b) => a.layer - b.layer || a.firstPos.x - b.firstPos.x || a.minIndex - b.minIndex);
    } else {
      freeShapes.sort((a, b) => a.minIndex - b.minIndex);
    }
    const cols = Math.max(1, Math.ceil(Math.sqrt(Math.max(1, freeShapes.length))));
    // Rows are spaced by the tallest target, so a content-sized card is not
    // walked into by the next row's candidate.
    const stepY = Math.max(CARD_H, ...targetRects.map((rect) => rect.height)) + GAP_Y;
    const candidatesFor = (shape) => arrangeCandidateOrigins(layout, origin, {
      columns: cols,
      stepX: CARD_W + GAP_X,
      stepY,
      layer: shape.layer ?? 0,
      column: shape.column ?? 0,
    });
    const placedRects = [];
    const fits = (at, shape) => shape.members.every((member) => {
      const rect = { x: at.x + member.dx, y: at.y + member.dy, width: CARD_W, height: member.height };
      return !blockers.some((blocker) => overlaps(rect, blocker)) && !placedRects.some((other) => overlaps(rect, other));
    });
    for (const shape of freeShapes) {
      // The candidate search is capped in the library. Keep the shape where
      // it stands rather than moving it to the arrangement origin, where it
      // could land on a blocker.
      shape.origin = findArrangeOrigin(candidatesFor(shape), (at) => fits(at, shape)) ?? { ...shape.firstPos };
      for (const member of shape.members) {
        placedRects.push({ x: shape.origin.x + member.dx, y: shape.origin.y + member.dy, width: CARD_W, height: member.height });
      }
    }
    for (const shape of freeShapes) {
      for (const member of shape.members) {
        positions.set(member.anchor, { x: shape.origin.x + member.dx, y: shape.origin.y + member.dy });
      }
    }
  }

  /** Run one arrange step and fit the result into view. */
  function runArrange(scope, layout) {
    const resolved = arrangeScope(scope);
    if (!resolved) {
      app.toast('Select a card first — Ctrl+click or Shift+drag', 'warn', 2200);
      return;
    }
    if (resolved.indexes.length < 2) {
      app.toast('Nothing to arrange — fewer than two cards in scope', 'warn', 1800);
      return;
    }
    const layoutLabel = { grid: 'Grid', rows: 'Rows', columns: 'Columns', cascade: 'Cascade', layered: 'Layered', progression: 'Progression columns' }[layout] ?? layout;
    step(() => {
      // A group split into progression columns keeps its board: the lanes
      // and tier headers are drawn from the flag, and a collapsed group
      // opens so its cards can be seen in their columns.
      if (layout === 'progression' && resolved.groupId && groups[resolved.groupId]) {
        if (collapsedGroups[resolved.groupId]) {
          collapsedGroups = app.setWorldGroupCollapsed(currentPath, resolved.groupId, false) ?? collapsedGroups;
        }
        groups = { ...groups, [resolved.groupId]: { ...groups[resolved.groupId], layout: 'progression' } };
        app.saveWorldGroups(currentPath, groups);
      }
      arrangeTargets(resolved.indexes, layout, { explicitGroupId: resolved.groupId ?? null });
      savePositions();
      sizeCanvas();
      drawEdges();
      build();
      fitIndexes(resolved.indexes);
    }, `Arrange ${resolved.label} — ${layoutLabel}`);
  }

  /**
   * Split one group into progression columns: its cards re-laid by heading-
   * tree tier, top items left, deeper tiers right, as one undoable step —
   * the group's Arrange → Progression columns, aimed at the group itself.
   */
  function splitGroupProgression(groupId) {
    const group = groups[groupId];
    if (!group || !model) return;
    if (isGroupLocked(group)) {
      app.toast(`“${group.name || 'Group'}” is locked — unlock it before splitting it`, 'warn', 2200);
      return;
    }
    const notes = model.notes ?? [];
    const indexes = [...effectiveMembers(group)]
      .map((anchor) => notes.findIndex((note) => note.anchor === anchor))
      .filter((index) => index >= 0);
    if (indexes.length < 2) {
      app.toast('Nothing to split — fewer than two cards in the group', 'warn', 1800);
      return;
    }
    step(() => {
      if (collapsedGroups[groupId]) {
        collapsedGroups = app.setWorldGroupCollapsed(currentPath, groupId, false) ?? collapsedGroups;
      }
      groups = { ...groups, [groupId]: { ...groups[groupId], layout: 'progression' } };
      app.saveWorldGroups(currentPath, groups);
      arrangeTargets(indexes, 'progression', { explicitGroupId: groupId });
      savePositions();
      sizeCanvas();
      drawEdges();
      build();
      fitIndexes(indexes);
    }, `Split “${group.name || 'Group'}” into progression columns`);
    app.toast(`“${group.name || 'Group'}” split into progression columns`, 'ok', 1800);
  }

  /** The Arrange menu: pick a scope, then a layout. */
  function toggleArrangeMenu(button) {
    if (arrangeMenuEl) {
      closeArrangeMenu();
      return;
    }
    arrangeButton = button;
    showArrangeScopes(button);
  }

  function arrangeMenuShell(button, children) {
    closeArrangeMenu({ returnFocus: false });
    arrangeButton = button;
    arrangeMenuEl = el('div', { class: 'wb-menu wb-arrange-menu', role: 'menu' }, children);
    document.body.append(arrangeMenuEl);
    const rect = button.getBoundingClientRect();
    arrangeMenuEl.style.left = `${Math.max(8, rect.left)}px`;
    arrangeMenuEl.style.top = `${rect.bottom + 6}px`;
    button.setAttribute('aria-expanded', 'true');
    const dismiss = (event) => {
      if (!arrangeMenuEl?.contains(event.target) && event.target !== button) closeArrangeMenu({ returnFocus: false });
    };
    document.addEventListener('pointerdown', dismiss, true);
    arrangeMenuEl.addEventListener('pointerdown', (event) => event.stopPropagation());
    arrangeMenuEl._dismiss = dismiss;
    arrangeMenuEl._trigger = button;
    document.addEventListener('keydown', arrangeEscape);
    focusMenuStart(arrangeMenuEl);
  }

  function arrangeEscape(event) {
    if (event.key !== 'Escape' || !arrangeMenuEl) return;
    event.stopPropagation();
    closeArrangeMenu({ returnFocus: true });
  }

  function showArrangeScopes(button) {
    const scopes = [
      ['selection', 'Selection'],
      ['group', 'Group'],
      ['component', 'Connected component'],
      ['type', 'One type'],
    ];
    const items = scopes.map(([scope, label]) => {
      const resolved = arrangeScope(scope);
      const ready = resolved && resolved.indexes.length >= 2;
      return el('button', {
        class: 'wb-menu-item', type: 'button', text: ready ? `${label} (${resolved.indexes.length})` : label,
        title: ready ? `Arrange ${resolved.label}` : (scope === 'selection' ? 'Select at least two cards first' : 'Select a card first — Ctrl+click or Shift+drag'),
        disabled: ready ? false : true,
        onclick: () => showArrangeLayouts(button, scope, resolved),
      });
    });
    items.push(el('button', {
      class: 'wb-menu-item', type: 'button', text: 'Whole vein (grid)',
      title: 'The original whole-canvas tidy',
      onclick: () => {
        closeArrangeMenu();
        step(() => {
          arrangeAll();
          view = { x: 0, y: 0, s: 1 };
          savePositions();
          persistView();
          build();
        }, 'Arrange whole vein — Grid');
      },
    }));
    arrangeMenuShell(button, items);
  }

  function showArrangeLayouts(button, scope, resolved) {
    const layouts = [
      ['grid', 'Grid', 'Rows of cards in a near-square block'],
      ['rows', 'Rows', 'One horizontal row'],
      ['columns', 'Columns', 'One vertical column'],
      ['cascade', 'Cascade', 'Each card offset down and right from the last'],
      ['layered', 'Layered', 'Relationship depth as rows, roots on top'],
      ['progression', 'Progression columns', 'Heading-tree tiers as columns, top items on the left, deeper tiers to the right'],
    ];
    const items = [el('span', { class: 'wb-menu-label', text: `Arrange ${resolved.label} (${resolved.indexes.length})` })];
    for (const [layout, label, title] of layouts) {
      items.push(el('button', {
        class: 'wb-menu-item', type: 'button', text: label, title,
        onclick: () => {
          closeArrangeMenu();
          runArrange(scope, layout);
        },
      }));
    }
    items.push(el('button', {
      class: 'wb-menu-item', type: 'button', text: '‹ Back',
      title: 'Back to the arrange scopes',
      onclick: () => showArrangeScopes(button),
    }));
    arrangeMenuShell(button, items);
  }

  /** Close the Arrange menu; a keyboard dismissal or layout choice hands focus back. */
  function closeArrangeMenu({ returnFocus = 'auto' } = {}) {
    if (!arrangeMenuEl) return;
    const trigger = arrangeButton ?? arrangeMenuEl._trigger ?? null;
    const hadFocus = arrangeMenuEl.contains(document.activeElement);
    if (arrangeMenuEl._dismiss) document.removeEventListener('pointerdown', arrangeMenuEl._dismiss, true);
    document.removeEventListener('keydown', arrangeEscape);
    arrangeMenuEl.remove();
    arrangeMenuEl = null;
    arrangeButton?.setAttribute('aria-expanded', 'false');
    arrangeButton = null;
    if (returnFocus === true || (returnFocus === 'auto' && hadFocus)) focusMenuTrigger(trigger);
  }

  /** The note indexes in the current Ctrl-click selection, in card order. */
  function selectedIndexes() {
    return (model?.notes ?? [])
      .map((note, index) => (selected.has(note.anchor) ? index : -1))
      .filter((index) => index >= 0);
  }

  /** Align or distribute the Ctrl-click selection as one undoable layout. */
  function applySelectionLayout(mode, name) {
    const indexes = selectedIndexes().filter(
      (index) => !isAnchorLocked(model.notes[index].anchor),
    );
    if (indexes.length < 2) {
      if (selectedIndexes().length >= 2) {
        app.toast('Locked cards cannot be aligned or distributed', 'warn', 2200);
      }
      return;
    }
    const rects = indexes.map((index) => ({ key: model.notes[index].anchor, ...rectOf(index) }));
    const next = layoutSelection(rects, mode);
    step(() => {
      for (const index of indexes) {
        const anchor = model.notes[index].anchor;
        const at = next.get(anchor);
        if (!at) continue;
        positions.set(anchor, at);
        const card = cardEls[index];
        if (card) {
          card.style.left = `${at.x}px`;
          card.style.top = `${at.y}px`;
        }
      }
      savePositions();
      sizeCanvas();
      drawEdges();
    }, name);
  }

  /**
   * Pin every selected card where it stands, or unpin the whole set when it
   * is already pinned throughout. One step, so one undo puts them all back.
   */
  function toggleSelectionPin() {
    const anchors = [...selected];
    if (!currentPath || !anchors.length) return;
    const unpinned = anchors.filter((anchor) => !pinned[anchor]);
    const pinning = unpinned.length > 0;
    const targets = pinning ? unpinned : anchors;
    step(() => {
      for (const anchor of targets) {
        pinned = app.setWorldNodePin(currentPath, anchor, pinning) ?? pinned;
      }
      build();
    }, `${pinning ? 'Pin' : 'Unpin'} ${targets.length} card${targets.length === 1 ? '' : 's'}`);
    const message = `${pinning ? 'Pinned' : 'Unpinned'} ${targets.length} card${targets.length === 1 ? '' : 's'}`;
    app.toast(message, 'ok', 1800);
    announce(message);
  }

  /** The bar's Arrange button: the selection scope, straight to its layouts. */
  function openSelectionArrange(button) {
    const resolved = arrangeScope('selection');
    if (!resolved || resolved.indexes.length < 2) {
      app.toast('Select at least two cards first — Shift+drag or Ctrl+click', 'warn', 2200);
      return;
    }
    showArrangeLayouts(button, 'selection', resolved);
  }

  /** Relate the whole selection to one target, through the announced flow. */
  function relateSelection(anchorEl) {
    const sources = [...selected].filter((anchor) => endpointKnown(anchor));
    if (sources.length < 2) {
      app.toast('Select at least two cards to relate as a set', 'warn', 2200);
      return;
    }
    openRelateFlow(sources, anchorEl);
  }

  /**
   * Forget everything the canvas stores about one deleted card: its box, its
   * bonds, its fields, fold, pin, lock, mode, height, size, type, colour,
   * image, group memberships and attachments. The prose belongs to the model
   * and is removed by the caller, which carries the note in its undo step.
   */
  function forgetDeletedCard(anchor) {
    if (nodeImages[anchor]) seenNodeImageRefs.add(nodeImages[anchor]);
    for (const file of nodeResources[anchor]?.files ?? []) seenAttachmentRefs.add(file.ref);
    positions.delete(anchor);
    relations = app.dropWorldRelations(currentPath, anchor) ?? relations;
    fieldValues = app.dropWorldFields(currentPath, anchor) ?? fieldValues;
    nodeTypes = app.setWorldNodeType(currentPath, anchor, null) ?? nodeTypes;
    delete nodeResources[anchor];
    delete pinned[anchor];
    nodeColors = app.setWorldNodeColor(currentPath, anchor, null) ?? nodeColors;
    nodeImages = app.setWorldNodeImage(currentPath, anchor, null) ?? nodeImages;
    groups = app.dropWorldGroups(currentPath, anchor) ?? groups;
  }

  /** Remove notes and their canvas records through the same path for ✕ and Delete. */
  function removeNotesFromCanvas(anchors) {
    const removed = [];
    for (const anchor of anchors ?? []) {
      const index = (model?.notes ?? []).findIndex((note) => note.anchor === anchor);
      if (index < 0) continue;
      model = removeNote(model, index);
      forgetDeletedCard(anchor);
      pendingRemovals().add(anchor);
      removed.push(anchor);
    }
    return removed;
  }

  /**
   * Delete every selected card, asking once with the counts on the button.
   * The same bookkeeping as a card's own ✕: the prose leaves the vein's
   * markdown and the card's bonds, fields, pin, colour, image and group box go
   * with it. The whole set is one canvas step, with the removed notes carried
   * in its snapshot so undo can put both the prose and the cards back.
   */
  function deleteSelectedNotes() {
    return deleteNotes([...selected]);
  }

  /**
   * Delete the given cards, asking once — and naming each one in the dialog, so
   * the reader sees exactly which notes would leave the vein. Called by the
   * selection bar, the card menu and the Delete key alike.
   */
  async function deleteNotes(chosen) {
    if (!currentPath || !model) return;
    const anchors = (chosen ?? []).filter((anchor) => endpointKnown(anchor));
    const deletable = anchors.filter((anchor) => !isContentLocked(anchor));
    const lockedCount = anchors.length - deletable.length;
    if (!deletable.length) {
      app.toast('Every selected card is locked — unlock it before deleting', 'warn', 2400);
      return;
    }
    // A long sweep is summarised rather than made into a wall of rows; the
    // count in the title and on the button always speaks for all of them.
    const listing = deletable.slice(0, 12).map((anchor) => `“${noteTitle(anchor)}”`);
    if (deletable.length > listing.length) listing.push(`…and ${deletable.length - listing.length} more`);
    const confirmed = await askConfirm({
      title: `Delete ${deletable.length} note${deletable.length === 1 ? '' : 's'}?`,
      message: `Their prose is removed from this vein's markdown. One undo restores the cards and their prose${lockedCount ? `; ${lockedCount} locked card${lockedCount === 1 ? ' stays' : 's stay'} on the canvas` : ''}.`,
      confirmLabel: `Delete ${deletable.length}`,
      items: listing,
    });
    if (!confirmed) {
      announce('Delete cancelled');
      return;
    }
    // Capture the prose before the loop removes it: the step's undo restores
    // these note objects, while the after-state records their absence for a
    // redo. The snapshot is taken before the canvas record loses their boxes.
    const before = canvasSnapshot(false, null, deletable);
    const removed = removeNotesFromCanvas(deletable);
    if (!removed.length) return;
    setSelection([]);
    // Prune the older steps before pushing this one: its snapshot deliberately
    // keeps the cards that are no longer on the canvas.
    pruneHistorySnapshots(new Set((model?.notes ?? []).map((liveNote) => liveNote.anchor)));
    pushStep(before, `Delete ${removed.length} note${removed.length === 1 ? '' : 's'}`);
    savePositions();
    commit();
    build();
    // Once no card and no snapshot here or elsewhere names the files, they go.
    void cleanupOrphanedNodeImages().catch(() => {});
    void cleanupOrphanedAttachments().catch(() => {});
    const message = `Deleted ${removed.length} note${removed.length === 1 ? '' : 's'}${lockedCount ? ` — ${lockedCount} locked card${lockedCount === 1 ? '' : 's'} left alone` : ''}`;
    app.toast(message, 'ok', 2600);
    announce(message);
  }

  /** Open a coloured box around the selected cards exactly where they stand:
   * grouping never moves what was picked. Anything else left standing inside
   * that box steps out of it instead. A grouping that covers a whole group
   * nests it instead of dissolving it; partial picks are pulled out of
   * their groups, which dissolve below two members left behind. */
  function groupSelected() {
    const picked = (model?.notes ?? []).filter((note) => selected.has(note.anchor));
    if (picked.length < 2) return;
    step(() => groupPicked(picked), `Group ${picked.length} cards`);
  }

  function groupPicked(picked) {
    if (picked.some((note) => isAnchorLocked(note.anchor))) {
      app.toast('Locked group contents cannot be regrouped', 'warn', 2200);
      return;
    }
    const pickedAnchors = new Set(picked.map((note) => note.anchor));
    const claimed = new Set();
    const whole = [];
    for (const [id, group] of Object.entries(groups)) {
      if (group.members.every((a) => pickedAnchors.has(a))) {
        whole.push(id);
        group.members.forEach((a) => claimed.add(a));
      }
    }
    if (whole.length && whole.length + picked.length - claimed.size < 2) return; // already exactly this group
    const loose = picked.filter((note) => !claimed.has(note.anchor));
    if (whole.length && whole.length + loose.length >= 2) {
      // Nest the covered groups under the new one; loose picks join as the
      // parent's own cards. Nothing is restacked: these cards are already
      // arranged, and the new box is drawn around the arrangement as it is.
      // Loose picks are freed from any partial group they were drawn out of,
      // so no note ends up claimed by two groups.
      const next = {};
      for (const [id, group] of Object.entries(groups)) {
        if (whole.includes(id)) {
          next[id] = group;
          continue;
        }
        const rest = group.members.filter((a) => !pickedAnchors.has(a));
        if (rest.length >= 2 || (group.children ?? []).length) next[id] = { ...group, members: rest };
      }
      const id = `g${Date.now().toString(36)}`;
      next[id] = {
        id,
        color: GROUP_DEFAULT_COLOR,
        name: nextGroupName(),
        members: loose.map((note) => note.anchor),
        children: whole,
      };
      groups = app.saveWorldGroups(currentPath, next) ?? next;
      clearGroupFootprint(id);
    } else {
      // A flat group of loose cards keeps every card where it stands: the box
      // is drawn around the arrangement the reader already made, because
      // grouping must not shuffle a map that was laid out by hand.
      const next = {};
      for (const [id, group] of Object.entries(groups)) {
        const rest = group.members.filter((a) => !pickedAnchors.has(a));
        if (rest.length >= 2 || (group.children ?? []).length) next[id] = { ...group, members: rest };
      }
      const id = `g${Date.now().toString(36)}`;
      next[id] = { id, color: GROUP_DEFAULT_COLOR, name: nextGroupName(), members: picked.map((note) => note.anchor) };
      groups = app.saveWorldGroups(currentPath, next) ?? next;
      clearGroupFootprint(id);
    }
    selected = new Set();
    savePositions();
    build();
    app.toast(`Grouped ${picked.length} notes`, 'ok', 1500);
    announce(`Grouped ${picked.length} notes`);
  }

  /** The rectangle a group's box is drawn with: its cards' hull plus the padded
   * border that makes the box read as a box. */
  function groupFrameRect(box, group) {
    const top = group?.layout === 'progression' ? 30 : BOX_PAD;
    return {
      x: box.x - BOX_PAD,
      y: box.y - top,
      width: box.width + BOX_PAD * 2,
      height: box.height + top + BOX_PAD,
    };
  }

  /**
   * A group is the rectangle its own cards make, so a card or a group left
   * standing inside that rectangle would be swallowed by a box it does not
   * belong to. Grouping never moves the picked cards: everything else caught
   * inside the new box steps just clear of it, by the shortest way out. A card
   * a pin, a lock or a freeze holds in place stays where it is, and a group
   * holding such a card stays whole rather than being torn apart.
   */
  function clearGroupFootprint(groupId) {
    const group = groups?.[groupId];
    const box = group ? groupBox(group) : null;
    if (!box) return;
    const notes = model?.notes ?? [];
    const members = effectiveMembers(group);
    const target = groupFrameRect(box, group);
    const margin = 24;
    const overlaps = (a, b) =>
      a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
    const movable = (anchor) =>
      !members.has(anchor) && !isAnchorLocked(anchor) && !isAnchorFrozen(anchor) && !isAnchorPinned(anchor);
    /** The frame a unit occupies: its cards' hull inside that unit's padding. */
    const frameOf = (anchors, pad) => {
      const rects = [];
      for (const anchor of anchors) {
        const index = notes.findIndex((note) => note.anchor === anchor);
        if (index >= 0) rects.push(rectOf(index));
      }
      if (!rects.length) return null;
      const x = Math.min(...rects.map((rect) => rect.x));
      const y = Math.min(...rects.map((rect) => rect.y));
      const width = Math.max(...rects.map((rect) => rect.x + rect.width)) - x;
      const height = Math.max(...rects.map((rect) => rect.y + rect.height)) - y;
      return {
        x: x - pad.side,
        y: y - pad.top,
        width: width + pad.side * 2,
        height: height + pad.top + pad.bottom,
      };
    };
    const shift = (anchors, dx, dy) => {
      for (const anchor of anchors) {
        const index = notes.findIndex((note) => note.anchor === anchor);
        if (index < 0) continue;
        const at = positions.get(anchor) ?? positionOf(index);
        positions.set(anchor, { x: Math.round(at.x + dx), y: Math.round(at.y + dy) });
      }
    };
    // A group moves whole, so a free group is one unit to push rather than its
    // cards one at a time. Only outermost groups are units: a nested group
    // rides along with the parent that holds it, and every card a group holds
    // is counted as that group's, never pushed twice.
    const parents = parentOf();
    const grouped = new Set();
    const units = [];
    for (const other of Object.values(groups ?? {})) {
      const anchors = [...effectiveMembers(other)];
      anchors.forEach((anchor) => grouped.add(anchor));
      if (other.id === group.id || other.pinned || parents.has(other.id)) continue;
      if (!anchors.length || anchors.some((anchor) => !movable(anchor))) continue;
      units.push({
        anchors,
        pad: { side: BOX_PAD, top: other.layout === 'progression' ? 30 : BOX_PAD, bottom: BOX_PAD },
      });
    }
    for (const note of notes) {
      if (grouped.has(note.anchor) || !movable(note.anchor)) continue;
      units.push({ anchors: [note.anchor], pad: { side: 0, top: 0, bottom: 0 } });
    }
    for (const unit of units) {
      const frame = frameOf(unit.anchors, unit.pad);
      if (!frame || !overlaps(frame, target)) continue;
      // Every way out, and never off the canvas's top-left corner. On a tie a
      // sideways step wins, so a card is pushed aside before it is pushed down.
      const ways = [
        { dx: target.x + target.width + margin - frame.x, dy: 0 },
        { dx: target.x - margin - (frame.x + frame.width), dy: 0 },
        { dx: 0, dy: target.y + target.height + margin - frame.y },
        { dx: 0, dy: target.y - margin - (frame.y + frame.height) },
      ].filter((way) => frame.x + way.dx >= 4 && frame.y + way.dy >= 4);
      if (!ways.length) continue;
      const cost = (way) => Math.abs(way.dx) + Math.abs(way.dy) + (way.dy ? 0.5 : 0);
      const way = ways.reduce((pick, option) => (cost(option) < cost(pick) ? option : pick));
      shift(unit.anchors, way.dx, way.dy);
    }
  }

  /** The lowest "Group N" no group is using, so no two groups share a name
   * in the menus that list them by name. */
  function nextGroupName() {
    const taken = new Set(Object.values(groups ?? {}).map((group) => group.name));
    let n = 1;
    while (taken.has(`Group ${n}`)) n += 1;
    return `Group ${n}`;
  }

  /** Rename a group by editing its name in place: Enter/blur commits, Escape leaves it. */
  function inlineGroupRename(span, group) {
    const current = group.name || 'Group';
    const input = el('input', {
      class: 'wb-card-title',
      value: current,
      size: String(Math.max(4, current.length)),
      spellcheck: 'false',
      'aria-label': 'Group name',
    });
    span.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = (save) => {
      if (done) return;
      done = true;
      const value = input.value.trim();
      if (save && value && value !== current) {
        step(() => {
          groups = { ...groups, [group.id]: { ...group, name: value } };
          app.saveWorldGroups(currentPath, groups);
        }, `Rename group to “${value}”`);
      }
      drawEdges();
    };
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') finish(true);
      else if (event.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('pointerdown', (event) => event.stopPropagation());
  }

  async function renameGroup(id) {
    const group = groups[id];
    if (!group) return;
    const name = await askText({
      title: 'Rename group',
      label: 'Name',
      value: group.name || 'Group',
      confirmLabel: 'Rename',
    });
    const trimmed = String(name ?? '').trim();
    if (name === null || !trimmed) return;
    step(() => {
      groups = { ...groups, [id]: { ...group, name: trimmed } };
      app.saveWorldGroups(currentPath, groups);
      drawEdges();
    }, `Rename group to “${trimmed}”`);
  }

  /**
   * The first control a menu offers, so opening it by keyboard or click puts
   * focus inside. A menu with no control takes focus itself rather than
   * leaving it on the page behind.
   */
  function focusMenuStart(menu) {
    if (!menu) return;
    const first = menu.querySelector('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [href], [tabindex]:not([tabindex="-1"])');
    if (first) {
      first.focus();
      return;
    }
    menu.tabIndex = -1;
    menu.focus();
  }

  /** The enabled buttons an open menu moves between with the arrow keys. */
  function menuKeyboardItems(menu) {
    return [...menu.querySelectorAll('button:not([disabled])')]
      .filter((button) => button.getClientRects().length > 0);
  }

  /**
   * Roving keyboard focus for the right-click menu and its submenus. Arrow
   * keys, Home and End move between buttons; native controls such as the
   * relationship selectors keep their own arrow-key behaviour.
   */
  function moveMenuFocus(event, menu) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    const items = menuKeyboardItems(menu);
    if (!items.length) return;
    event.preventDefault();
    event.stopPropagation();
    const current = items.indexOf(document.activeElement);
    let next = 0;
    if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'ArrowUp') next = current <= 0 ? items.length - 1 : current - 1;
    else if (current === -1 || current === items.length - 1) next = 0;
    else next = current + 1;
    items[next]?.focus();
  }

  /** Hand focus back to the control that opened a menu, if it still exists. */
  function focusMenuTrigger(trigger) {
    if (trigger?.isConnected) trigger.focus();
  }

  /**
   * Close the shared dropdown. `returnFocus: 'auto'` hands focus back to the
   * toggle when the keyboard (or a menu choice) was in the menu, while an
   * outside press leaves focus to whatever the pointer lands on.
   */
  function closeMenu({ returnFocus = 'auto' } = {}) {
    if (!menuEl) return;
    const trigger = menuEl._trigger ?? null;
    const origin = menuEl._focusOrigin ?? null;
    const originAnchor = menuEl._focusOriginAnchor ?? null;
    const originGroup = menuEl._focusOriginGroup ?? null;
    const originInTargetCard = Boolean(originAnchor) && origin?.closest?.('.wb-card')?.dataset.anchor === originAnchor;
    const hadFocus = menuEl.contains(document.activeElement) || Boolean(submenuEl?.contains(document.activeElement));
    closeSubmenu();
    menuEl.remove();
    menuEl = null;
    // A toggle may have been rebuilt since it opened; clear every one.
    document.querySelectorAll('[data-legend-toggle], [data-export-toggle], [data-help-toggle], [data-history-toggle], [data-health-toggle], [data-more-toggle], [data-views-toggle]')
      .forEach((button) => button.setAttribute('aria-expanded', 'false'));
    document.removeEventListener('pointerdown', dismissMenu, true);
    document.removeEventListener('keydown', escapeMenu, true);
    if (returnFocus === true || (returnFocus === 'auto' && hadFocus)) {
      if (trigger) focusMenuTrigger(trigger);
      else if (originAnchor) {
        if (originInTargetCard && origin?.isConnected && origin !== document.body) origin.focus();
        else {
          const card = [...document.querySelectorAll('.wb-card')].find((element) => element.dataset.anchor === originAnchor);
          if (card?.offsetParent !== null) {
            card.tabIndex = 0;
            card.focus();
          }
        }
      } else if (originGroup) {
        // A group action redraws its tab (or, zoomed out, its caption), so
        // focus the visible replacement rather than the disconnected element
        // that opened the menu.
        const tab = [...document.querySelectorAll('.wb-group-tab, .wb-group-caption')]
          .find((element) => element.dataset.groupId === originGroup);
        if (tab?.offsetParent !== null) tab.focus();
      } else if (origin?.isConnected && origin !== document.body) origin.focus();
    }
  }

  function closeSubmenu({ returnFocus = false } = {}) {
    if (!submenuEl) return;
    const trigger = submenuEl._trigger;
    trigger?.setAttribute('aria-expanded', 'false');
    submenuEl.remove();
    submenuEl = null;
    if (returnFocus) trigger?.focus();
  }

  function positionSubmenu(trigger, panel) {
    const rect = trigger.getBoundingClientRect();
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const left = rect.right + width + 8 <= window.innerWidth
      ? rect.right + 4
      : rect.left - width - 4;
    panel.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, left))}px`;
    panel.style.top = `${Math.max(8, Math.min(window.innerHeight - height - 8, rect.top))}px`;
  }

  function openSubmenu(trigger, label, children) {
    if (submenuEl?._trigger === trigger) {
      closeSubmenu({ returnFocus: true });
      return;
    }
    closeSubmenu();
    const panel = el('div', {
      class: 'wb-menu wb-submenu-panel',
      role: 'menu',
      'aria-label': label,
    }, children);
    panel.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        event.stopPropagation();
        closeSubmenu({ returnFocus: true });
        return;
      }
      moveMenuFocus(event, panel);
    });
    panel._trigger = trigger;
    document.body.append(panel);
    submenuEl = panel;
    trigger.setAttribute('aria-expanded', 'true');
    positionSubmenu(trigger, panel);
    focusMenuStart(panel);
  }

  function submenuItem(label, children, value = '') {
    const button = el('button', {
      class: 'wb-menu-item wb-submenu-trigger',
      type: 'button',
      'aria-haspopup': 'menu',
      'aria-expanded': 'false',
      title: value ? `${label}: ${value}` : label,
      'aria-label': value ? `${label}: ${value}` : label,
      onclick: () => openSubmenu(button, label, children),
      onkeydown: (event) => {
        if (event.key === 'ArrowRight') {
          event.preventDefault();
          if (submenuEl?._trigger !== button) openSubmenu(button, label, children);
        } else if (event.key === 'ArrowLeft' && submenuEl?._trigger === button) {
          event.preventDefault();
          closeSubmenu();
        }
      },
    }, [
      el('span', { class: 'wb-submenu-label', text: label }),
      value ? el('span', { class: 'wb-submenu-value', text: value }) : null,
      el('span', { class: 'wb-submenu-arrow', 'aria-hidden': 'true', text: '›' }),
    ]);
    return button;
  }

  /** The Freeze/Unfreeze row, led by a blue snowflake. */
  function freezeMenuItem(frozen, onToggle) {
    return el('button', {
      class: 'wb-menu-item wb-freeze-menu-item',
      type: 'button',
      title: frozen
        ? 'Unfreeze this item — return it to normal editing'
        : 'Freeze this item — lock it into Static mode and show a blue snowflake',
      'aria-label': frozen ? 'Unfreeze' : 'Freeze',
      onclick: onToggle,
    }, [
      el('span', { class: 'wb-menu-freeze-icon', text: '❄', 'aria-hidden': 'true' }),
      el('span', { text: frozen ? 'Unfreeze' : 'Freeze' }),
    ]);
  }

  /** A submenu whose every control is unavailable: disable its parent row. */
  function disableSubmenu(trigger, reason) {
    trigger.disabled = true;
    trigger.title = reason;
    trigger.setAttribute('aria-label', `${trigger.getAttribute('aria-label') || trigger.textContent.trim()} — ${reason}`);
    return trigger;
  }

  /** Show a right-click menu at the cursor and keep it until dismissed. */
  function showMenu(event, items) {
    menuEl = el('div', { class: 'wb-menu', role: 'menu' }, items);
    menuEl._focusOrigin = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const originCard = event.target.closest?.('.wb-card')
      ?? menuEl._focusOrigin?.closest?.('.wb-card')
      ?? null;
    menuEl._focusOriginAnchor = originCard?.dataset.anchor ?? null;
    menuEl._focusOriginGroup = event.target.closest?.('[data-group-id]')?.getAttribute('data-group-id')
      ?? menuEl._focusOrigin?.closest?.('[data-group-id]')?.getAttribute('data-group-id')
      ?? null;
    menuEl.addEventListener('keydown', (event) => moveMenuFocus(event, menuEl));
    document.body.append(menuEl);
    menuEl.style.left = `${Math.min(event.clientX, window.innerWidth - menuEl.offsetWidth - 8)}px`;
    menuEl.style.top = `${Math.min(event.clientY, window.innerHeight - menuEl.offsetHeight - 8)}px`;
    focusMenuStart(menuEl);
    document.addEventListener('pointerdown', dismissMenu, true);
    // Capture, so closing the menu with Escape cannot also leave edit or
    // worldbuilding mode through the app-level Escape handler.
    document.addEventListener('keydown', escapeMenu, true);
  }

  // Outside the menu, the next pointer-down — or Escape — dismisses it.
  // Clicks *inside* the menu must reach their buttons, so the closer
  // ignores them rather than closing on the first press.
  function dismissMenu(event) {
    if (event.target.closest?.('.wb-menu')) return;
    // The dropdown buttons toggle, so their press must reach the handler;
    // dismissing here would close and reopen the menu at once.
    if (event.target.closest?.('[data-legend-toggle], [data-export-toggle], [data-help-toggle], [data-history-toggle], [data-health-toggle], [data-more-toggle], [data-views-toggle]')) return;
    // The pointer, not the menu, decides where focus goes next.
    closeMenu({ returnFocus: false });
  }

  function escapeMenu(event) {
    if (event.key !== 'Escape') return;
    if (!menuEl) return;
    event.preventDefault();
    event.stopPropagation();
    if (submenuEl) {
      closeSubmenu({ returnFocus: true });
    } else {
      // A flow that is abandoned says so, so a screen reader is not left
      // waiting for a step that will never come.
      const message = menuEl._cancelAnnounce;
      closeMenu({ returnFocus: true });
      if (message) announce(message);
    }
  }

  /**
   * Shift+F10 and the keyboard's Menu key open the card or group menu on the
   * focused target. A field keeps its native editing menu; the card itself is
   * a focus stop, so the canvas menu is always one Shift+Tab away.
   */
  function openMenuFromKeyboard(event) {
    if (!model) return;
    const menuKey = event.key === 'ContextMenu'
      || event.key === 'Apps'
      || event.code === 'ContextMenu'
      || (event.key === 'F10' && event.shiftKey);
    if (!menuKey) return;
    const target = event.target.closest?.('.wb-card, .wb-group-tab, .wb-group-caption');
    if (!target) return;
    if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = target.getBoundingClientRect();
    openMenu({
      target,
      clientX: rect.left + Math.min(24, rect.width / 2),
      clientY: rect.top + Math.min(24, rect.height / 2),
      preventDefault: () => event.preventDefault(),
    });
  }

  stage.addEventListener('keydown', openMenuFromKeyboard);

  /** A small drawn sample of one line style, so the legend shows the wire. */
  function legendSample(cls) {
    const svg = svgNode('svg', { width: 44, height: 12, viewBox: '0 0 44 12', 'aria-hidden': 'true' });
    svg.append(svgNode('path', { class: cls, d: 'M1 6 H43', fill: 'none' }));
    return svg;
  }

  /** One legend entry: a drawn wire or a glyph, then what it means. */
  function legendRow(mark, title, blurb) {
    return el('div', { class: 'wb-legend-row' }, [
      typeof mark === 'string' ? el('span', { class: 'wb-legend-glyph', text: mark }) : mark,
      el('span', { class: 'wb-legend-text' }, [el('strong', { text: title }), ` — ${blurb}`]),
    ]);
  }

  /** What each wire, its colour and the cards' icons stand for. */
  function legendRows() {
    return [
      el('div', { class: 'wb-menu-label', text: 'Lines' }),
      legendRow(legendSample('wb-edge wb-edge-contains'), 'Dotted', 'the vein’s outline: each card nested under its nearest shallower heading.'),
      legendRow(legendSample('wb-edge wb-edge-section'), 'Solid', 'a link in the prose — [[#Heading]] — between two notes.'),
      legendRow(legendSample('wb-edge wb-edge-mention'), 'Green and faint', 'a mention, [[Another note]], reaching across the vault.'),
      legendRow(legendSample('wb-edge wb-edge-section wb-rel-affects'), 'A word on the line', 'is its relationship: associate, references, member of, tab/tab of, supplying/supplied by, template, parent, child, contains, controls, affects, and on to ally and foe — thickening as it strengthens. Click the word to step it.'),
      legendRow(legendSample('wb-edge wb-edge-bond wb-rel-ally'), 'Dashed', 'a canvas bond asserted from a link dot — no prose link stands behind it.'),
      legendRow(legendSample('wb-edge wb-edge-group wb-rel-ally'), 'Dashed and doubled', 'a canvas bond to a group, drawn at twice the weight of a card bond of the same kind.'),
      el('div', { class: 'wb-menu-label', text: 'Colour' }),
      legendRow(legendSample('wb-edge wb-rel-ally'), 'Green', 'ally, and mentions; red is a foe. Every other kind rides on the accent.'),
      el('div', { class: 'wb-menu-label', text: 'Icons' }),
      legendRow('⠿', 'The grip', 'drag it to move the card, or a group’s tab to move the whole group.'),
      legendRow('▾', 'Fold', 'collapse a card to its header.'),
      legendRow('◉', 'A link dot', 'in a card’s head, a group’s tab or a collapsed group’s summary — drag it to another card or group and choose the relationship on release. It stays grabbable at every zoom, as a screen-sized ring on the card’s corner when the view is compact.'),
      legendRow('✕', 'Delete', 'click once to arm, again to delete the note.'),
      legendRow('⌂', 'A type', 'a coloured icon — Place, Person, Thing, Scene, Stat, Skill, and more — chosen from the drop-down on the card.'),
      legendRow('⁂', 'A group icon', '⁂ until one is picked; then whatever the group’s menu set, in the group’s colour.'),
    ];
  }

  /** One toolbar dropdown: open its rows below `button`, or close it. It opens
   * below, scrolling in the room left, and closes on an outside press or Escape. */
  function toggleDropdown(button, name, label, rows) {
    const open = button.getAttribute('aria-expanded') === 'true';
    closeMenu();
    if (open) {
      button.setAttribute('aria-expanded', 'false');
      return;
    }
    button.setAttribute('aria-expanded', 'true');
    menuEl = el('div', { class: `wb-menu ${name}`, role: 'dialog', 'aria-label': label }, rows);
    menuEl._trigger = button;
    document.body.append(menuEl);
    const rect = button.getBoundingClientRect();
    menuEl.style.maxHeight = `${Math.max(0, window.innerHeight - rect.bottom - 14)}px`;
    menuEl.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - menuEl.offsetWidth - 8))}px`;
    menuEl.style.top = `${rect.bottom + 6}px`;
    document.addEventListener('pointerdown', dismissMenu, true);
    document.addEventListener('keydown', escapeMenu);
    focusMenuStart(menuEl);
  }

  /** The legend as a drop-down below the toolbar; it toggles from its button. */
  function toggleLegend(button) {
    toggleDropdown(button, 'wb-legend', 'Worldbuilding legend', legendRows());
  }

  /* ---------------------------------------------------------- saved views -- */

  /** What a saved lens stores in the toolbar menu, in one quiet line. */
  function savedViewSummary(saved) {
    const bits = [];
    const query = saved.filters?.query;
    if (query) bits.push(`filter “${query}”`);
    if (saved.isolated?.length) bits.push(`${saved.isolated.length} isolated`);
    const folded = Object.keys(saved.collapsedGroups ?? {}).length;
    if (folded) bits.push(`${folded} group${folded === 1 ? '' : 's'} folded`);
    bits.push(`camera ${Math.round((saved.view?.s ?? 1) * 100)}%`);
    return bits.join(' · ');
  }

  function newSavedViewId() {
    return `view-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
  }

  /** Apply a lens: its filters, isolation, folded groups and camera together. */
  function applySavedView(saved) {
    if (!model || !currentPath || !saved) return;
    const liveAnchors = new Set(model.notes.map((note) => note.anchor));
    const liveGroups = new Set(Object.keys(groups ?? {}));
    const collapsed = Object.fromEntries(
      Object.entries(saved.collapsedGroups ?? {})
        .filter(([id, on]) => on && liveGroups.has(id)),
    );
    collapsedGroups = app.saveWorldCollapsedGroups?.(currentPath, collapsed) ?? collapsed;

    const query = String(saved.filters?.query ?? '');
    searchInput.value = query;
    searchMatches = query ? canvasSearch(model, {
      types: nodeTypes, fields: fieldValues, colors: nodeColors, groups, bondNotes,
    }, query) : [];
    searchCurrent = searchMatches.length ? 0 : -1;
    const isolated = Array.isArray(saved.isolated)
      ? new Set(saved.isolated.filter((anchor) => liveAnchors.has(anchor)))
      : null;
    isolatedAnchors = isolated?.size ? isolated : null;
    searchBar.classList.toggle('hidden', !query);

    const camera = viewOfAnchor(saved.view);
    if (camera) view = camera;
    overviewFolded = null;
    build();
    syncSearchUi();
    renderSearchResults();
    persistView();
    app.toast(`View “${saved.name}”`, 'ok', 1600);
  }

  function deleteSavedView(saved) {
    if (!currentPath || !saved) return;
    const next = savedViews.filter((view) => view.id !== saved.id);
    savedViews = app.saveWorldViews?.(currentPath, next) ?? cleanSavedViews(next);
    closeMenu({ returnFocus: false });
    app.toast(`Deleted view “${saved.name}”`, 'info', 1600);
  }

  /** Save the current camera and canvas lens under a name; a repeat name updates it. */
  async function saveCurrentViewAs() {
    closeMenu({ returnFocus: false });
    if (!model || !currentPath) return;
    const name = await askText({
      title: 'Save canvas view',
      label: 'View name',
      hint: 'Stores the current filter, isolation, collapsed groups and camera. Saving an existing name updates that view.',
      confirmLabel: 'Save view',
    });
    const trimmed = String(name ?? '').trim();
    if (!trimmed) return;

    const liveAnchors = new Set(model.notes.map((note) => note.anchor));
    const liveGroups = new Set(Object.keys(groups ?? {}));
    const existing = savedViews.find((view) => view.name.toLowerCase() === trimmed.toLowerCase());
    const next = {
      id: existing?.id ?? newSavedViewId(),
      name: trimmed,
      filters: { query: searchInput.value.trim() },
      isolated: isolatedAnchors
        ? [...isolatedAnchors].filter((anchor) => liveAnchors.has(anchor))
        : null,
      collapsedGroups: Object.fromEntries(
        Object.entries(collapsedGroups ?? {}).filter(([id, on]) => on && liveGroups.has(id)),
      ),
      view: anchorOfView(view),
    };
    if (!next.isolated?.length) next.isolated = null;
    const merged = existing
      ? savedViews.map((view) => (view.id === existing.id ? next : view))
      : [...savedViews, next];
    savedViews = app.saveWorldViews?.(currentPath, merged) ?? cleanSavedViews(merged);
    app.toast(existing ? `Updated view “${trimmed}”` : `Saved view “${trimmed}”`, 'ok', 1800);
  }

  /** The Views drop-down: switch a saved lens, remove one, or save this one. */
  function savedViewRows() {
    const rows = [el('div', { class: 'wb-menu-label', text: 'Saved views' })];
    if (!savedViews.length) {
      rows.push(el('span', {
        class: 'wb-menu-note',
        text: 'No saved views for this vein yet. Set up a filter, isolation or folded groups, then save the lens.',
      }));
    }
    for (const saved of savedViews) {
      const summary = savedViewSummary(saved);
      rows.push(el('div', { class: 'wb-saved-view-row' }, [
        el('button', {
          class: 'wb-menu-item wb-saved-view-apply',
          type: 'button',
          icon: false,
          title: `Apply “${saved.name}” — ${summary}`,
          onclick: () => {
            closeMenu({ returnFocus: false });
            applySavedView(saved);
          },
        }, [
          el('span', { class: 'wb-saved-view-name', text: saved.name }),
          el('span', { class: 'wb-saved-view-meta', text: summary }),
        ]),
        el('button', {
          class: 'wb-menu-icon wb-saved-view-del',
          type: 'button',
          text: '✕',
          title: `Delete saved view “${saved.name}”`,
          'aria-label': `Delete saved view “${saved.name}”`,
          onclick: () => deleteSavedView(saved),
        }),
      ]));
    }
    rows.push(el('button', {
      class: 'wb-menu-item',
      type: 'button',
      text: 'Save current view…',
      title: 'Save the current filter, isolation, collapsed groups and camera as a named view',
      onclick: () => { void saveCurrentViewAs(); },
    }));
    return rows;
  }

  function toggleViewsMenu(button) {
    toggleDropdown(button, 'wb-saved-views', 'Saved canvas views', savedViewRows());
  }

  /** The gestures the canvas runs on, one cheatsheet row each. */
  function helpRows() {
    return [
      el('div', { class: 'wb-menu-label', text: 'Selecting' }),
      legendRow('Click', 'A card', 'selects it; Ctrl+click toggles it in and out of the selection, and the set drags as a unit.'),
      legendRow('Shift+drag', 'The background', 'box-selects every card it touches. The Select ▾ menu offers quick picks — connected, ancestors, descendants, same type or colour, group members.'),
      el('div', { class: 'wb-menu-label', text: 'Grouping' }),
      legendRow('Right-click', 'A card', 'opens its menu: link it to another card or group, add a linked note, relate it, and set its colour, image, mode, pin or lock. On a selection it also groups or bonds it. Right-click a group to rename, fold, lock or split it.'),
      legendRow('2× click', 'A group’s tab', 'renames the group in place.'),
      el('div', { class: 'wb-menu-label', text: 'Connectors' }),
      legendRow('◉', 'A link dot', 'drag it to another card or group and choose the relationship on release. That asserts a dashed canvas bond without writing prose; a pair already joined by a markdown link is left to that wire.'),
      legendRow('Click', 'The word on a line', 'steps its relationship to the next kind — associate, member of, tab, tab of, supplying, supplied by, template, parent, child, contains, controls, affects, ally, foe.'),
      legendRow('◇', 'A cut-off wire', 'a wire longer than a screen ends in a diamond; click it to reveal the far card if it is inside a collapsed group, then centre the view on it. Otherwise the view centres on the card directly. Trim on the toolbar switches this on.'),
      el('div', { class: 'wb-menu-label', text: 'Fold' }),
      legendRow('▾', 'A card’s Fold chevron', 'collapses the card to its header. Overview folds every card, then zooms to fit.'),
      el('div', { class: 'wb-menu-label', text: 'History' }),
      legendRow('↶ ↷', 'Undo and redo', 'one canvas step, named in the tooltip; Ctrl+Z and Ctrl+Shift+Z (or Ctrl+Y) work too, History lists every step to jump between them, each vein keeps its own stack, and typing in a card’s text boxes keeps the field’s own undo.'),
    ];
  }

  /** The gesture cheatsheet, on the legend's terms. */
  function toggleHelp(button) {
    toggleDropdown(button, 'wb-help', 'Canvas gestures', helpRows());
  }

  /* --------------------------------------------------------------- export -- */

  function toggleExportMenu(button) {
    toggleDropdown(button, 'wb-export', 'Export canvas', [
      el('div', { class: 'wb-menu-label', text: 'Export this canvas' }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: 'SVG — vector file',
        title: 'Download a standalone .svg of every card, wire, group and annotation',
        onclick: () => { closeMenu(); exportCanvasSvg(); },
      }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: 'SVG — Inkscape layers',
        title: 'Download a layered .svg that opens in Inkscape with Groups, Connectors, Cards and Annotations as separate editable layers',
        onclick: () => { closeMenu(); exportCanvasSvg({ inkscape: true }); },
      }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: 'PNG — image file',
        title: 'Download a PNG of the whole canvas at twice its size',
        onclick: () => { closeMenu(); void exportCanvasPng(); },
      }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Mermaid — markdown file',
        title: 'Download a .md file holding the graph as a Mermaid flowchart',
        onclick: () => { closeMenu(); exportCanvasMermaid(); },
      }),
    ]);
  }

  /** The colours and fonts the canvas is wearing right now. */
  function exportTheme() {
    const styles = getComputedStyle(document.documentElement);
    const read = (name, fallback) => styles.getPropertyValue(name).trim() || fallback;
    return {
      bg: read('--bg', '#0d1117'),
      raised: read('--bg-raised', '#131a22'),
      border: read('--border-strong', '#2f4257'),
      text: read('--text', '#e6edf3'),
      textDim: read('--text-dim', '#9fb0c0'),
      textFaint: read('--text-faint', '#6f8296'),
      accent: read('--accent', '#58a6ff'),
      ok: read('--ok', '#56d364'),
      error: read('--error', '#ff6b6b'),
      sans: read('--sans', 'system-ui, sans-serif'),
    };
  }

  /**
   * The canvas as a plain scene: live card boxes, group frames, connector
   * paths and annotations, with the theme they are drawn in. Both exports read
   * this, so the file matches the screen instead of a second renderer.
   */
  function exportScene() {
    const theme = exportTheme();
    const notes = model?.notes ?? [];
    const cards = notes.map((note, index) => {
      const type = nodeTypeOf(nodeTypes, note.anchor);
      const links = note.links?.length ?? 0;
      const words = countWords(note.title) + countWords(note.body);
      return {
        anchor: note.anchor,
        title: note.title || note.anchor,
        typeLabel: type.label,
        typeIcon: type.icon,
        color: nodeColors[note.anchor] ?? type.color,
        mode: cardModeOf(note.anchor),
        folded: isFolded(note.anchor),
        meta: `${links} link${links === 1 ? '' : 's'} · ${words} words`,
        fields: nodeFields(type.id)
          .map((field) => {
            if (field.kind === 'table') {
              const tables = markdownTables(note.body);
              return {
                label: field.label,
                value: tables.length ? `${tables.length > 1 ? `${tables.length} tables · ` : ''}${tableSummary(tables[0].table)}` : '',
              };
            }
            const value = nodeFieldOf(fieldValues, note.anchor, field.id);
            return {
              label: field.label,
              value,
            };
          })
          .filter((field) => field.value),
        body: note.body,
        hidden: isGroupHidden(note.anchor),
        groupId: groupOf(note.anchor)?.id ?? null,
        ...rectOf(index),
      };
    });

    const groupsForExport = Object.values(groups ?? {}).map((group) => {
      const hidden = hasCollapsedAncestor(group.id);
      const summary = Boolean(collapsedGroups[group.id]) && !hidden;
      const members = [...effectiveMembers(group)];
      const links = members.reduce(
        (sum, anchor) => sum + (notes.find((note) => note.anchor === anchor)?.links?.length ?? 0),
        0,
      );
      let rect = null;
      if (summary) rect = summaryRect(group);
      else {
        const box = groupBox(group);
        if (box) {
          const pad = 12;
          const topPad = group.layout === 'progression' ? 30 : pad;
          rect = { x: box.x - pad, y: box.y - topPad, width: box.width + pad * 2, height: box.height + topPad + pad };
        }
      }
      return {
        id: group.id,
        name: group.name || 'Group',
        icon: group.icon,
        color: group.color,
        children: group.children ?? [],
        locked: isGroupLocked(group),
        hidden,
        summary,
        meta: `${members.length} card${members.length === 1 ? '' : 's'} · ${links} link${links === 1 ? '' : 's'}`,
        ...(rect ?? { x: 0, y: 0, width: 0, height: 0 }),
      };
    });

    const connectors = [];
    if (model) {
      const list = connectorList(model, groups, relations);
      // Fan several bonds at one end into lanes, exactly as the canvas does.
      const bonds = new Map();
      for (const edge of list) {
        bonds.set(edge.from, (bonds.get(edge.from) ?? 0) + 1);
        bonds.set(edge.to, (bonds.get(edge.to) ?? 0) + 1);
      }
      const lanes = new Map();
      const laneRect = (rect, endpoint) => {
        const total = bonds.get(endpoint) ?? 1;
        const taken = lanes.get(endpoint) ?? 0;
        lanes.set(endpoint, taken + 1);
        const shift = (taken - (total - 1) / 2) * LANE_PITCH;
        return shift ? { ...rect, y: rect.y + shift } : rect;
      };
      // The same spread pass the canvas uses: an export must not stack two
      // different relationships on one line either.
      const prepared = [];
      for (const edge of list) {
        const from = endpointRect(edge.from);
        const to = endpointRect(edge.to);
        if (!from || !to) continue;
        const key = connectorKey(edge);
        const eff = effectiveRouting(routing, key);
        const stacked = edge.kind !== 'contains' && isStackedPair(edge.from, edge.to);
        prepared.push({
          edge,
          eff,
          stacked,
          from: stacked ? from : laneRect(from, edge.from),
          to: stacked ? to : laneRect(to, edge.to),
          vertical: stacked,
          elbow: eff.elbow,
        });
      }
      for (const { edge, eff, stacked, path, at, head, headDir } of spreadConnectorCurves(prepared)) {
        const relation = edge.relation ? relationKind(edge.relation) : null;
        let color = theme.accent;
        let width = relation ? 1.6 + relation.rank * 0.22 : 1.6;
        let opacity = 0.55;
        let dashed = false;
        if (edge.kind === 'contains') {
          color = theme.textFaint;
          width = 1.2;
          dashed = true;
        } else if (edge.kind === 'mention') {
          color = theme.ok;
          opacity = 0.42;
        } else if (relation?.id === 'ally') color = theme.ok;
        else if (relation?.id === 'foe') color = theme.error;
        if (edge.kind === 'bond') { opacity = 0.72; dashed = true; }
        if (edge.kind === 'group') { width *= 2; opacity = 0.72; dashed = true; }
        const showLabel = relation && relation.id !== DEFAULT_RELATION && !stacked;
        connectors.push({
          from: edge.from,
          to: edge.to,
          kind: edge.kind,
          label: showLabel ? relation.label.toLowerCase() : '',
          labelAt: at(0.5),
          color,
          width,
          opacity,
          dashed,
          arrow: eff.arrows ? { x: head.x, y: head.y, angle: (Math.atan2(headDir.y, headDir.x) * 180) / Math.PI } : null,
          d: path,
        });
      }
    }

    const annotationsForExport = Object.values(annotations).map((annotation) => ({
      x: annotation.x,
      y: annotation.y,
      width: ANNOTATION_W,
      height: ANNOTATION_H,
      text: annotation.text,
    }));

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const include = (rect) => {
      if (!rect || !rect.width || !rect.height) return;
      minX = Math.min(minX, rect.x);
      minY = Math.min(minY, rect.y);
      maxX = Math.max(maxX, rect.x + rect.width);
      maxY = Math.max(maxY, rect.y + rect.height);
    };
    cards.filter((card) => !card.hidden).forEach(include);
    // A group frame's tab straddles its top edge.
    groupsForExport.filter((group) => !group.hidden).forEach((group) => include({
      ...group,
      y: group.y - 12,
      height: group.height + 12,
    }));
    annotationsForExport.forEach(include);
    const padding = 28;
    const bounds = Number.isFinite(minX)
      ? { x: minX - padding, y: minY - padding, width: maxX - minX + padding * 2, height: maxY - minY + padding * 2 }
      : { x: 0, y: 0, width: 800, height: 600 };

    return {
      title: `${String(currentPath ?? 'Vein').split('/').pop().replace(/\.md$/i, '')} — Worldbuilding canvas`,
      bounds,
      theme,
      cards,
      groups: groupsForExport,
      connectors,
      annotations: annotationsForExport,
    };
  }

  function downloadFile(blob, name) {
    const url = URL.createObjectURL(blob);
    const link = el('a', { href: url, download: name });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function exportCanvasSvg({ inkscape = false } = {}) {
    if (!model) return;
    const scene = exportScene();
    const name = `${canvasExportName(currentPath, inkscape ? 'inkscape' : 'canvas')}.svg`;
    downloadFile(new Blob([buildCanvasSvg(scene, { inkscape })], { type: 'image/svg+xml' }), name);
    app.toast(inkscape ? 'Canvas exported as an Inkscape SVG' : 'Canvas exported as SVG', 'ok', 1600);
  }

  async function exportCanvasPng() {
    if (!model) return;
    const scene = exportScene();
    const url = URL.createObjectURL(new Blob([buildCanvasSvg(scene)], { type: 'image/svg+xml' }));
    try {
      const image = await new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('the SVG could not be drawn'));
        img.src = url;
      });
      const scale = Math.min(2, 8192 / Math.max(scene.bounds.width, scene.bounds.height));
      const target = document.createElement('canvas');
      target.width = Math.max(1, Math.round(scene.bounds.width * scale));
      target.height = Math.max(1, Math.round(scene.bounds.height * scale));
      target.getContext('2d').drawImage(image, 0, 0, target.width, target.height);
      const blob = await new Promise((resolve) => target.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('the PNG encoder returned nothing');
      downloadFile(blob, `${canvasExportName(currentPath)}.png`);
      app.toast('Canvas exported as PNG', 'ok', 1600);
    } catch (error) {
      app.toast(`Could not export PNG: ${error.message}`, 'warn', 2600);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  function exportCanvasMermaid() {
    if (!model) return;
    const scene = exportScene();
    const markdown = `# ${scene.title}\n\n\`\`\`mermaid\n${buildCanvasMermaid(scene)}\`\`\`\n`;
    downloadFile(new Blob([markdown], { type: 'text/markdown' }), `${canvasExportName(currentPath, 'graph')}.md`);
    app.toast('Canvas exported as Mermaid markdown', 'ok', 1600);
  }
  /** One history entry as a jump target: its name and how far it is from now. */
  function historyRow(entry, kind, glyph, steps) {
    const direction = kind === 'undo' ? 'back' : 'forward';
    const restore = kind === 'undo' ? 'before' : 'after';
    const count = `${steps} step${steps === 1 ? '' : 's'} ${direction}`;
    return el('button', {
      class: 'wb-checkpoint',
      type: 'button',
      title: `Return to the canvas as it was ${restore} this step — ${count}`,
      onclick: () => jumpHistory(kind, steps - 1),
    }, [
      el('span', { class: 'wb-checkpoint-glyph', text: glyph, 'aria-hidden': 'true' }),
      el('span', { class: 'wb-checkpoint-name', text: entry.name }),
      el('span', { class: 'wb-checkpoint-steps', text: count }),
    ]);
  }

  /**
   * Every step of this vein's canvas history, nearest to now first: the same
   * rows for the History browser and the checkpoints popover. `heading` and
   * `hint` are for the popover's extra context; the steps themselves are
   * always built here, so the two lists cannot drift apart.
   */
  function historyRows({ heading = null, hint = null } = {}) {
    const stack = historyFor(currentPath);
    const rows = [];
    if (heading) rows.push(el('span', { class: 'wb-menu-label', text: heading }));
    if (hint) rows.push(el('span', { class: 'wb-checkpoint-hint', text: hint }));
    if (stack.future.length) {
      rows.push(el('span', { class: 'wb-menu-label', text: 'Ahead' }));
      [...stack.future].reverse().forEach((entry, i) => rows.push(historyRow(entry, 'redo', '↷', i + 1)));
    }
    rows.push(el('span', {
      class: 'wb-checkpoint-now',
      text: stack.past.length
        ? `⦿ now — ${stack.past.length} step${stack.past.length === 1 ? '' : 's'} behind`
        : '⦿ now — nothing behind yet',
    }));
    if (stack.past.length) {
      rows.push(el('span', { class: 'wb-menu-label', text: 'Behind' }));
      [...stack.past].reverse().forEach((entry, i) => rows.push(historyRow(entry, 'undo', '↶', i + 1)));
    } else if (!stack.future.length) {
      rows.push(el('span', { class: 'wb-history-empty', text: 'Nothing to undo on this canvas yet.' }));
    }
    return rows;
  }

  /** The history browser as a drop-down below the toolbar, on the menu's
   * own terms: dismissed by an outside press or Escape, and it toggles from
   * its button. Picking an entry undoes or redoes all the way to it. */
  function toggleHistory(button) {
    toggleDropdown(button, 'wb-history', 'Canvas history', historyRows());
  }

  /** The checkpoints popover, opened from the caret beside undo. */
  function toggleCheckpoints(button) {
    toggleDropdown(button, 'wb-checkpoints', 'Canvas checkpoints', historyRows({
      heading: 'Canvas checkpoints',
      hint: 'Every drag, resize and layout change is one step. Pick one to return to the canvas as it was then.',
    }));
  }

  /** The health panel as a drop-down below the toolbar, on the menu's own
   * terms: orphans centre on click, thin groups fit on click. */
  function toggleHealth(button) {
    const health = canvasHealth(model ?? {}, { relations, groups });
    const notes = model?.notes ?? [];
    const indexOf = (anchor) => notes.findIndex((note) => note.anchor === anchor);
    const rows = [
      el('span', {
        class: 'wb-menu-label',
        text: `${health.notes} notes · ${health.edges} connections · ${health.groups} groups`,
      }),
    ];
    if (health.orphans.length) {
      rows.push(el('span', { class: 'wb-menu-label', text: `Orphans (${health.orphans.length})` }));
      for (const orphan of health.orphans) {
        rows.push(el('button', {
          class: 'wb-menu-item',
          type: 'button',
          text: `◎ ${orphan.title}`,
          title: 'Nothing connects to this card — jump to it',
          onclick: () => {
            closeMenu();
            const index = indexOf(orphan.anchor);
            if (index >= 0) centreOn(index);
          },
        }));
      }
    }
    if (health.thinGroups.length) {
      rows.push(el('span', { class: 'wb-menu-label', text: `Thin groups (${health.thinGroups.length})` }));
      for (const thin of health.thinGroups) {
        rows.push(el('button', {
          class: 'wb-menu-item',
          type: 'button',
          text: `⁂ ${thin.name}`,
          title: 'Fewer than two cards — jump to it',
          onclick: () => {
            closeMenu();
            const group = groups[thin.id];
            if (!group) return;
            const indexes = [...effectiveMembers(group)]
              .map((anchor) => indexOf(anchor))
              .filter((index) => index >= 0);
            const fitted = fitView(contentBounds(indexes), stage.clientWidth, stage.clientHeight);
            if (fitted) {
              view = fitted;
              persistView();
              applyView();
            }
          },
        }));
      }
    }
    if (!health.orphans.length && !health.thinGroups.length) {
      rows.push(el('span', {
        class: 'wb-history-empty',
        text: 'Every card connects to something, and every group holds at least two cards.',
      }));
    }
    toggleDropdown(button, 'wb-health', 'Canvas health', rows);
  }

  function setGroupColor(id, color) {
    step(() => {
      groups = { ...groups, [id]: { ...groups[id], color } };
      app.saveWorldGroups(currentPath, groups);
      drawEdges();
    }, `Set colour on “${groups[id]?.name || 'group'}”`);
    closeMenu();
  }

  function setGroupIcon(id, icon) {
    step(() => {
      groups = { ...groups, [id]: { ...groups[id], icon } };
      app.saveWorldGroups(currentPath, groups);
      drawEdges();
    }, `Set group icon for “${groups[id]?.name || 'group'}”`);
    closeMenu();
  }

  /**
   * Every character a group tab can wear, behind one search box. The icon row
   * in the menu covers the everyday marks; this reaches the rest of Unicode,
   * the dingbats and emoji, matching on names and keywords as well as shape.
   */
  function pickGroupIcon(id) {
    const group = groups[id];
    if (!group || !currentPath) return;
    for (const stale of document.querySelectorAll('dialog.wb-icon-dialog')) stale.remove();
    const dialog = el('dialog', { class: 'md-dialog wb-icon-dialog', 'aria-label': 'Choose a group icon' });
    const current = group.icon || GROUP_GENERIC_ICON;
    const search = el('input', {
      class: 'md-input wb-icon-search',
      type: 'search',
      placeholder: 'Search icons — star, castle, sword, weather…',
      'aria-label': 'Search icons',
      autocomplete: 'off',
      spellcheck: 'false',
    });
    const results = el('div', { class: 'wb-icon-results' });
    const status = el('p', { class: 'md-hint wb-icon-status' });

    const finish = (icon) => {
      document.removeEventListener('keydown', escapeDialog, true);
      if (dialog.open) dialog.close();
      dialog.remove();
      // Picking the icon the group already wears is not a canvas step.
      if (icon && icon !== current) setGroupIcon(id, icon);
    };

    function escapeDialog(event) {
      if (event.key !== 'Escape' || !dialog.open) return;
      event.preventDefault();
      event.stopPropagation();
      finish(null);
    }

    function paint() {
      const matches = searchIcons(search.value);
      clear(results);
      let section = null;
      for (const icon of matches) {
        if (icon.section !== section) {
          section = icon.section;
          results.append(el('span', { class: 'wb-icon-section', text: section }));
        }
        results.append(el('button', {
          class: `wb-icon-cell${icon.char === current ? ' is-current' : ''}`,
          type: 'button',
          text: icon.char,
          title: icon.name,
          'aria-label': `${icon.name}${icon.char === current ? ' (current icon)' : ''}`,
          onclick: () => finish(icon.char),
        }));
      }
      status.textContent = matches.length
        ? `${matches.length} icon${matches.length === 1 ? '' : 's'} — Enter picks the first`
        : 'No icon matches that search';
      if (!matches.length) {
        results.append(el('p', {
          class: 'md-hint wb-icon-empty',
          text: 'Try a plainer word: star, boat, tree, tool, face, heart.',
        }));
      }
    }

    search.addEventListener('input', paint);
    search.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        results.querySelector('.wb-icon-cell')?.click();
      }
    });

    dialog.append(el('div', { class: 'md-dialog-form' }, [
      el('h2', { class: 'md-dialog-title', text: `Icon for “${group.name || 'Group'}”` }),
      search,
      status,
      results,
      el('div', { class: 'md-dialog-actions' }, [
        el('button', {
          type: 'button',
          class: 'btn',
          text: 'Cancel',
          title: 'Keep the current icon',
          onclick: () => finish(null),
        }),
      ]),
    ]));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(null);
    });
    document.addEventListener('keydown', escapeDialog, true);
    document.body.append(dialog);
    paint();
    dialog.showModal();
    search.focus();
  }

  /**
   * Repaint a card's chip and type text now that its explicit colour
   * changed — the rest of the card (type, fields) stands as it was set.
   */
  function repaintNodeColor(anchor) {
    // The map wears the same colour, so it is redrawn with the card.
    drawNavigatorMap();
    const index = model?.notes.findIndex((note) => note.anchor === anchor) ?? -1;
    const card = cardEls[index];
    if (!card) return;
    const color = nodeColors[anchor] ?? nodeTypeOf(nodeTypes, anchor).color ?? '';
    card.querySelector('.wb-level')?.style.setProperty('color', color);
    const select = card.querySelector('.wb-type');
    if (select) select.style.color = color;
  }

  /** Set (or, with null, forget) one node's explicit colour: one undoable
   * canvas step, like a type or field change — the colour rides the
   * snapshot, so undo puts the old colour (or none) back. */
  function setNodeColor(anchor, color) {
    const name = color
      ? `Set colour on “${noteTitle(anchor)}”`
      : `Use type colour on “${noteTitle(anchor)}”`;
    step(() => {
      nodeColors = app.setWorldNodeColor(currentPath, anchor, color) ?? nodeColors;
      repaintNodeColor(anchor);
    }, name);
    closeMenu();
  }

  /**
   * The lossy codec node images are stored with: WebP where the browser
   * can encode it (usually the smallest file), JPEG otherwise. Probed
   * once — a browser that cannot encode the requested type quietly
   * hands back PNG instead.
   */
  let nodeImageEncodeType = null;
  function preferredNodeImageType() {
    if (nodeImageEncodeType) return nodeImageEncodeType;
    try {
      const probe = document.createElement('canvas').toDataURL('image/webp');
      nodeImageEncodeType = probe.startsWith('data:image/webp') ? 'image/webp' : 'image/jpeg';
    } catch {
      nodeImageEncodeType = 'image/jpeg';
    }
    return nodeImageEncodeType;
  }

  /**
   * Read an image file down to a small, compressed data URL for storage
   * as a vault file. The icon shows at 44px, so 320px on the longest
   * side is retina-sharp with room to spare. The image is always
   * re-encoded through a canvas — never stored as picked — so a large
   * PNG photograph becomes a small WebP/JPEG and camera metadata is
   * stripped. This only ever applies to node-graph icons; images a
   * writer embeds in markdown prose are their own files and are left
   * exactly as they are. Animated images keep their first frame.
   */
  async function readImageFile(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => resolve(null);
        image.src = url;
      });
      if (!img || !img.naturalWidth || !img.naturalHeight) return null;
      const [width, height] = nodeImageSize(img.naturalWidth, img.naturalHeight, NODE_IMAGE_MAX_SIDE);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(img, 0, 0, width, height);
      const type = preferredNodeImageType();
      let dataUrl = canvas.toDataURL(type, NODE_IMAGE_QUALITY);
      if (!dataUrl.startsWith(`data:${type};`)) dataUrl = canvas.toDataURL('image/png');
      return typeof dataUrl === 'string' && dataUrl.startsWith('data:image/') ? dataUrl : null;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /** A unique file name for one node's image, from its anchor and format. */
  function nodeImageFileName(anchor, dataUrl) {
    const mime = /^data:image\/([a-z0-9.+-]+);/i.exec(dataUrl)?.[1] ?? 'png';
    const ext = mime === 'jpeg' ? 'jpg' : mime.replace(/[^a-z0-9]/gi, '') || 'png';
    const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    return `${String(anchor || 'node').replace(/[^a-z0-9]+/gi, '-').slice(0, 40) || 'node'}-${stamp}.${ext}`;
  }

  /** Pick an image file for a node, from the right-click menu. */
  function pickNodeImage(anchor) {
    closeMenu();
    const input = el('input', { type: 'file', accept: 'image/*' });
    input.style.display = 'none';
    document.body.append(input);
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        app.toast('That is not an image file', 'warn', 1800);
        return;
      }
      const dataUrl = await readImageFile(file);
      if (!dataUrl) {
        app.toast('Could not read that image', 'warn', 1800);
        return;
      }
      const fileName = nodeImageFileName(anchor, dataUrl);
      try {
        await app.writeNodeImageFile(`node-images/${fileName}`, dataUrl);
      } catch (error) {
        app.toast(`Could not save that image: ${error.message}`, 'warn', 2200);
        return;
      }
      setNodeImage(anchor, nodeImageRef(fileName));
    });
    input.click();
  }

  /** Embed (or, with null, forget) one node's image: one undoable canvas
   * step, drawn as the node's medium-sized icon in its head. */
  function setNodeImage(anchor, ref) {
    const name = ref
      ? `Set image on “${noteTitle(anchor)}”`
      : `Remove image from “${noteTitle(anchor)}”`;
    if (ref) seenNodeImageRefs.add(ref);
    if (nodeImages[anchor]) seenNodeImageRefs.add(nodeImages[anchor]);
    step(() => {
      nodeImages = app.setWorldNodeImage(currentPath, anchor, ref) ?? nodeImages;
      // The head gains or loses an element, so the card rebuilds whole —
      // its height (and every wire) follows.
      build();
    }, name);
    closeMenu();
  }

  /** Read any file as a data URL, for storage beside node images. */
  function readFileDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => reject(reader.error ?? new Error('the file could not be read'));
      reader.readAsDataURL(file);
    });
  }

  /** A unique name for one attached file, keeping the original extension. */
  function attachmentFileName(anchor, original) {
    const ext = (/\.[A-Za-z0-9]{1,12}$/.exec(String(original ?? ''))?.[0] ?? '').toLowerCase().replace(/[^a-z0-9.]/g, '');
    const base = String(anchor || 'node').replace(/[^a-z0-9]+/gi, '-').slice(0, 40) || 'node';
    const stamp = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    return `${base}-${stamp}${ext}`;
  }

  /** Record one node's resources as one undoable canvas step. */
  function setNodeResourcesEntry(anchor, entry, name) {
    step(() => {
      nodeResources = app.setWorldNodeResources(currentPath, anchor, entry) ?? nodeResources;
      // The strip is part of the card's content: a rebuild carries its height
      // and every connector with it.
      build();
    }, name);
  }

  /** Pick a file for a node: copy it into the vault and attach the reference. */
  function attachFileToNode(anchor) {
    closeMenu();
    const current = nodeResources[anchor] ?? {};
    if ((current.files ?? []).length >= NODE_RESOURCE_LIMIT) {
      app.toast(`A node can hold ${NODE_RESOURCE_LIMIT} attachments`, 'warn', 2000);
      return;
    }
    const input = el('input', { type: 'file' });
    input.style.display = 'none';
    document.body.append(input);
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return;
      if (file.size > NODE_FILE_MAX_BYTES) {
        app.toast(`“${file.name}” is larger than ${formatBytes(NODE_FILE_MAX_BYTES)}`, 'warn', 2600);
        return;
      }
      let dataUrl;
      try {
        dataUrl = await readFileDataUrl(file);
      } catch (error) {
        app.toast(`Could not read “${file.name}”: ${error.message}`, 'warn', 2400);
        return;
      }
      if (!dataUrl) {
        app.toast(`Could not read “${file.name}”`, 'warn', 2000);
        return;
      }
      const fileName = attachmentFileName(anchor, file.name);
      try {
        await app.writeNodeAttachmentFile(`node-files/${fileName}`, dataUrl);
      } catch (error) {
        app.toast(`Could not store “${file.name}”: ${error.message}`, 'warn', 2600);
        return;
      }
      const ref = nodeFileRef(fileName);
      seenAttachmentRefs.add(ref);
      const latest = nodeResources[anchor] ?? {};
      setNodeResourcesEntry(anchor, {
        files: [...(latest.files ?? []), { name: file.name, ref, size: file.size, type: file.type }],
        urls: latest.urls ?? [],
      }, `Attach “${file.name}” to “${noteTitle(anchor)}”`);
      app.toast(`Attached “${file.name}”`, 'ok', 1600);
    });
    input.click();
  }

  /** Ask for a web address and attach it to the node, opening externally. */
  async function addNodeUrl(anchor) {
    closeMenu();
    const current = nodeResources[anchor] ?? {};
    if ((current.urls ?? []).length >= NODE_RESOURCE_LIMIT) {
      app.toast(`A node can hold ${NODE_RESOURCE_LIMIT} URLs`, 'warn', 2000);
      return;
    }
    const raw = await askText({
      title: 'Attach a web URL',
      label: 'URL',
      hint: 'An http:// or https:// address — it opens in your browser.',
      confirmLabel: 'Attach',
    });
    if (!raw) return;
    const url = normalizeWebUrl(raw);
    if (!url) {
      app.toast('Only http:// and https:// web addresses can be attached', 'warn', 2400);
      return;
    }
    if ((current.urls ?? []).some((link) => link.url === url)) {
      app.toast('That URL is already attached', 'warn', 2000);
      return;
    }
    let label = url;
    try {
      label = new URL(url).hostname.replace(/^www\./i, '') || url;
    } catch {
      // normalizeWebUrl already parsed it; the fallback is the URL itself.
    }
    const latest = nodeResources[anchor] ?? {};
    setNodeResourcesEntry(anchor, {
      files: latest.files ?? [],
      urls: [...(latest.urls ?? []), { label: label.slice(0, 120), url }],
    }, `Attach a URL to “${noteTitle(anchor)}”`);
    app.toast(`Attached ${label}`, 'ok', 1600);
  }

  /** Remove one attachment or URL from a node, sweeping the file when free. */
  function removeNodeResource(anchor, kind, key) {
    const entry = nodeResources[anchor] ?? {};
    const files = (entry.files ?? []).filter((file) => file.ref !== key);
    const urls = (entry.urls ?? []).filter((link) => link.url !== key);
    if (kind === 'files') seenAttachmentRefs.add(key);
    setNodeResourcesEntry(anchor, { files, urls }, kind === 'files'
      ? `Remove attachment from “${noteTitle(anchor)}”`
      : `Remove URL from “${noteTitle(anchor)}”`);
    if (kind === 'files') void cleanupOrphanedAttachments().catch(() => {});
  }

  /**
   * Ungroup: a nested group detaches into the world on its own; a top-level
   * group dissolves back into its cards, orphaning any children it had.
   */
  function ungroup(id) {
    if (isGroupLocked(groups[id])) {
      app.toast(`“${groups[id]?.name || 'Group'}” is locked — unlock it before ungrouping`, 'warn', 2200);
      closeMenu();
      return;
    }
    step(() => ungroupNow(id), `Ungroup “${groups[id]?.name || 'group'}”`);
    closeMenu();
  }

  /** Lock a group's contents, or unlock them again. The lock itself is a
   * canvas change: one undo restores the earlier state. */
  function toggleGroupLock(id) {
    const group = groups[id];
    if (!group) return;
    if (group.locked === 'frozen') {
      app.toast(`“${group.name || 'Group'}” is frozen (Static) — right-click it and choose Unfreeze`, 'info', 2600);
      return;
    }
    const nextLocked = !group.locked;
    const parent = restrictingParentGroup(id, 'locked');
    step(() => {
      const next = { ...groups, [id]: { ...group, locked: nextLocked } };
      groups = app.saveWorldGroups(currentPath, next) ?? next;
      build();
    }, nextLocked ? `Lock “${group.name || 'group'}”` : `Unlock “${group.name || 'group'}”`);
    closeMenu();
    if (parent) {
      app.toast(
        nextLocked
          ? `“${group.name || 'Group'}” is already read-only inside locked group “${parent.name || 'Group'}” — locked on its own too`
          : `“${group.name || 'Group'}” is still read-only — locked group “${parent.name || 'Group'}” holds it`,
        'info',
        2600,
      );
    }
  }

  /** Freeze a group into Static, or unfreeze it from the Group menu. */
  function toggleGroupFreeze(id) {
    const group = groups[id];
    if (!group) return;
    const nextFrozen = group.locked !== 'frozen';
    step(() => {
      const nextGroup = { ...group };
      if (nextFrozen) nextGroup.locked = 'frozen';
      else delete nextGroup.locked;
      const next = { ...groups, [id]: nextGroup };
      groups = app.saveWorldGroups(currentPath, next) ?? next;
      build();
    }, nextFrozen ? `Freeze “${group.name || 'group'}”` : `Unfreeze “${group.name || 'group'}”`);
    closeMenu();
  }

  /** Unlock a group from its clickable padlock, or explain why it cannot. */
  function unlockGroupFromIcon(id) {
    const group = groups[id];
    if (!group) return;
    const frozen = frozenGroupAncestor(group);
    if (frozen) {
      const own = frozen.id === group.id;
      app.toast(
        own
          ? `“${group.name || 'Group'}” is frozen (Static) — right-click it and choose Unfreeze`
          : `“${group.name || 'Group'}” is inside frozen group “${frozen.name || 'Group'}” — right-click that group and choose Unfreeze`,
        'info',
        2800,
      );
      return;
    }
    if (group.locked === true) {
      toggleGroupLock(id);
      return;
    }
    const locked = lockedGroupAncestor(group);
    if (locked) toggleGroupLock(locked.id);
  }

  /**
   * Lock one note's content read-only, or unlock it again. The lock blocks
   * content changes only: the card can still be moved when not pinned, and
   * links in and out still work.
   */
  function toggleNodeLock(anchor) {
    if (isNodeFrozen(anchor)) {
      app.toast(`“${noteTitle(anchor)}” is frozen (Static) — right-click it and choose Unfreeze`, 'info', 2600);
      return;
    }
    const nextLocked = !nodeLocked[anchor];
    const group = lockedGroupOf(anchor);
    step(() => {
      nodeLocked = app.setWorldNodeLock(currentPath, anchor, nextLocked) ?? nodeLocked;
      build();
    }, nextLocked ? `Lock “${noteTitle(anchor)}” content` : `Unlock “${noteTitle(anchor)}” content`);
    closeMenu();
    // A lock a group already holds leaves the card looking exactly the same:
    // say which lock is doing the work, so the click does not read as ignored.
    if (group) {
      app.toast(
        nextLocked
          ? `“${noteTitle(anchor)}” is already read-only inside locked group “${group.name || 'Group'}” — locked on its own too`
          : `“${noteTitle(anchor)}” is still read-only — locked group “${group.name || 'Group'}” holds it`,
        'info',
        2600,
      );
    }
  }

  /** Freeze one note into Static, or unfreeze it from its menu. */
  function toggleNodeFreeze(anchor) {
    const nextFrozen = !isNodeFrozen(anchor);
    step(() => {
      nodeLocked = app.setWorldNodeLock(currentPath, anchor, nextFrozen ? 'frozen' : false) ?? nodeLocked;
      build();
    }, nextFrozen ? `Freeze “${noteTitle(anchor)}”` : `Unfreeze “${noteTitle(anchor)}”`);
    closeMenu();
  }

  /** Unlock a card's content from its clickable padlock, or explain why not. */
  function unlockCardFromIcon(anchor) {
    const frozenGroup = frozenGroupOf(anchor);
    if (isNodeFrozen(anchor)) {
      app.toast(`“${noteTitle(anchor)}” is frozen (Static) — right-click it and choose Unfreeze`, 'info', 2600);
      return;
    }
    if (frozenGroup) {
      app.toast(
        `“${noteTitle(anchor)}” is inside frozen group “${frozenGroup.name || 'Group'}” — right-click that group and choose Unfreeze`,
        'info',
        2800,
      );
      return;
    }
    if (isNodeLocked(anchor)) {
      toggleNodeLock(anchor);
      return;
    }
    const group = lockedGroupOf(anchor);
    if (group) toggleGroupLock(group.id);
  }

  /** Refuse a whole-group drag on a pinned group: its frame is a place, not a handle. */
  function refusePinnedGroupDrag(event, group) {
    app.toast(`“${group.name || 'Group'}” is pinned — its frame stays put; drag its cards to move them, or unpin it to move the group`, 'info', 2800);
    event.preventDefault();
  }

  /** Pin one note where it stands, or unpin it again. */
  function toggleNodePin(anchor) {
    const nextPinned = !pinned[anchor];
    step(() => {
      pinned = app.setWorldNodePin(currentPath, anchor, nextPinned) ?? pinned;
      build();
    }, nextPinned ? `Pin “${noteTitle(anchor)}”` : `Unpin “${noteTitle(anchor)}”`);
    closeMenu();
  }

  /** Pin a whole group's frame where it stands, or unpin it again. */
  function toggleGroupPin(id) {
    const group = groups[id];
    if (!group) return;
    const nextPinned = !group.pinned;
    const parent = restrictingParentGroup(id, 'pinned');
    step(() => {
      // The frame is taken now and kept as the group's place: cards can later
      // stretch it outwards and back, but it is never rewritten and Arrange
      // never shifts it.
      const frame = nextPinned ? cleanGroupFrame(groupHull(group)) : null;
      const nextGroup = { ...group, pinned: nextPinned };
      if (frame) nextGroup.frame = frame;
      else delete nextGroup.frame;
      const next = { ...groups, [id]: nextGroup };
      groups = app.saveWorldGroups(currentPath, next) ?? next;
      build();
    }, nextPinned ? `Pin “${group.name || 'group'}”` : `Unpin “${group.name || 'group'}”`);
    closeMenu();
    if (parent) {
      app.toast(
        nextPinned
          ? `“${group.name || 'Group'}” sits inside pinned group “${parent.name || 'Group'}” — its cards can still move, but the outer frame stays put`
          : `“${group.name || 'Group'}” is still inside pinned group “${parent.name || 'Group'}”`,
        'info',
        2600,
      );
    }
  }

  function ungroupNow(id) {
    const parents = parentOf();
    const parentId = parents.get(id);
    const next = { ...groups };
    if (parentId && groups[parentId]) {
      const parent = groups[parentId];
      const children = (parent.children ?? []).filter((child) => child !== id);
      if (children.length || parent.members.length) next[parentId] = { ...parent, children };
      else delete next[parentId];
    } else {
      delete next[id];
      // A dissolved group leaves its relationships behind, exactly like a
      // deleted node.
      relations = app.dropWorldRelations(currentPath, groupEndpoint(id)) ?? relations;
    }
    groups = app.saveWorldGroups(currentPath, next) ?? next;
    drawEdges();
  }

  /* ---------------------------------------------- joining and leaving -- */

  // The padded border a group's box is drawn with: a drop is inside a box
  // when it is inside that border, exactly as the box looks on screen.
  const BOX_PAD = 12;

  /** The innermost group whose box covers a canvas point. */
  function groupAtPoint(point) {
    const depths = groupDepths();
    let hit = null;
    for (const group of Object.values(groups ?? {})) {
      if (isGroupLocked(group)) continue;
      const box = groupBox(group);
      if (!box) continue;
      if (point.x < box.x - BOX_PAD || point.x > box.x + box.width + BOX_PAD) continue;
      if (point.y < box.y - BOX_PAD || point.y > box.y + box.height + BOX_PAD) continue;
      // Nested boxes overlap by design: the innermost one wins the drop.
      if (!hit || (depths.get(group.id) ?? 0) > (depths.get(hit.id) ?? 0)) hit = group;
    }
    return hit;
  }

  /**
   * Where a dragged group's drop would land: the innermost group whose box
   * covers the point, never the dragged group itself nor anything nested
   * inside it — a group cannot be nested into itself.
   */
  function groupJoinTarget(point, selfId) {
    const excluded = new Set([selfId]);
    const visit = (id) => {
      for (const child of groups[id]?.children ?? []) {
        if (!excluded.has(child)) {
          excluded.add(child);
          visit(child);
        }
      }
    };
    visit(selfId);
    const depths = groupDepths();
    let hit = null;
    for (const group of Object.values(groups ?? {})) {
      if (excluded.has(group.id) || isGroupLocked(group)) continue;
      const box = groupBox(group);
      if (!box) continue;
      if (point.x < box.x - BOX_PAD || point.x > box.x + box.width + BOX_PAD) continue;
      if (point.y < box.y - BOX_PAD || point.y > box.y + box.height + BOX_PAD) continue;
      if (!hit || (depths.get(group.id) ?? 0) > (depths.get(hit.id) ?? 0)) hit = group;
    }
    return hit;
  }

  /**
   * Nest one group inside another (or, with null, out of its parent, making
   * it top-level): the group's own cards and nested groups stay with it, and
   * nothing dissolves — a drag never dissolves a group.
   */
  function nestGroup(groupId, targetId) {
    const group = groups[groupId];
    if (!group || groupId === targetId) return null;
    if (isGroupLocked(group) || (targetId && isGroupLocked(groups[targetId]))) return null;
    const oldParentId = parentOf().get(groupId) ?? null;
    if (oldParentId === targetId) return null;
    if (targetId && !groups[targetId]) return null;
    const next = { ...groups };
    if (oldParentId && groups[oldParentId]) {
      const parent = groups[oldParentId];
      next[oldParentId] = { ...parent, children: (parent.children ?? []).filter((child) => child !== groupId) };
    }
    if (targetId) {
      const target = groups[targetId];
      next[targetId] = { ...target, children: [...(target.children ?? []), groupId] };
    }
    groups = app.saveWorldGroups(currentPath, next) ?? next;
    return groups[groupId] ?? group;
  }

  /** The group whose box a card's middle sits inside right now, if any. */
  function groupUnder(anchor) {
    const index = model.notes.findIndex((note) => note.anchor === anchor);
    if (index < 0) return null;
    const box = rectOf(index);
    return groupAtPoint({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
  }

  /** The group a dragging card or group would join/nest into if released here. */
  function joinTargetId() {
    if (dragging?.groupId) {
      const group = groups[dragging.groupId];
      const box = group ? groupBox(group) : null;
      if (!box) return null;
      const target = groupJoinTarget({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, dragging.groupId);
      return dropMembershipKind({ distance: dragging.distance, startGroupId: dragging.startGroupId, targetId: target?.id ?? null }) === 'join'
        ? target.id
        : null;
    }
    if (!dragging?.joinable) return null;
    const anchor = dragging.members[0]?.anchor;
    if (!anchor) return null;
    const target = groupUnder(anchor);
    return dropMembershipKind({ distance: dragging.distance, startGroupId: dragging.startGroupId, targetId: target?.id ?? null }) === 'join'
      ? target.id
      : null;
  }

  /**
   * What a solo card's drop does to its membership: dropped inside a box it
   * entered during this drag, it joins that group (leaving its old one
   * without dissolving it); dropped outside the group it started the drag
   * in, it leaves that group. Either way nothing is restacked — the card
   * keeps the place it was dropped in and every card already in either
   * group stays put.
   */
  // The drag's step wears the name of what its drop did — membership first,
  // a plain move otherwise. Returns the name, or null for no membership change.
  /**
   * What a drag's step is called: what moved, and how much of it. One drag is
   * one step however far it went, so its name is the whole of the change —
   * “Moved 3 cards”, not “Move card” three times over.
   */
  function moveStepName(drop) {
    const count = drop.members.length;
    if (drop.groupId) {
      const name = groups[drop.groupId]?.name;
      return name ? `Moved Group “${name}”` : `Moved ${count} cards`;
    }
    if (drop.selection || count > 1) return `Moved ${count} cards`;
    return `Moved “${noteTitle(drop.members[0]?.anchor)}”`;
  }

  function dropMembership(drop) {
    if (drop.groupId) return dropGroup(drop);
    if (!drop.joinable) return null;
    const anchor = drop.members[0]?.anchor;
    if (!anchor) return null;
    const target = groupUnder(anchor);
    const kind = dropMembershipKind({ distance: drop.distance, startGroupId: drop.startGroupId, targetId: target?.id ?? null });
    if (kind === 'join' && target) {
      const joined = joinGroup(anchor, target.id, { keepThin: true });
      if (!joined) return null;
      savePositions();
      build();
      app.toast(`Added “${noteTitle(anchor)}” to ${joined.name || 'the group'}`, 'ok', 1600);
      return `Add “${noteTitle(anchor)}” to ${joined.name || 'the group'}`;
    } else if (kind === 'leave') {
      const left = leaveGroup(anchor);
      if (!left) return null;
      savePositions();
      build();
      app.toast(`“${noteTitle(anchor)}” left ${left.name || 'the group'}`, 'ok', 1600);
      return `Remove “${noteTitle(anchor)}” from ${left.name || 'the group'}`;
    }
    return null;
  }

  /**
   * What a dragged group's drop does to its nesting, gated the same way as
   * a card's: carried at least a deliberate move, the group's box inside a
   * box it did not start inside nests it there; outside the parent it
   * started the drag in, it un-nests and becomes top-level. It never nests
   * into itself or anything inside it, and nothing dissolves.
   */
  function dropGroup(drop) {
    const group = groups[drop.groupId];
    if (!group) return null;
    const box = groupBox(group);
    if (!box) return null;
    const target = groupJoinTarget({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, drop.groupId);
    const kind = dropMembershipKind({ distance: drop.distance, startGroupId: drop.startGroupId, targetId: target?.id ?? null });
    if (kind === 'join' && target) {
      const nested = nestGroup(drop.groupId, target.id);
      if (!nested) return null;
      savePositions();
      build();
      app.toast(`Nested “${nested.name || 'the group'}” into ${target.name || 'the group'}`, 'ok', 1600);
      return `Nest “${nested.name || 'the group'}” into ${target.name || 'the group'}`;
    } else if (kind === 'leave') {
      const unnested = nestGroup(drop.groupId, null);
      if (!unnested) return null;
      savePositions();
      build();
      app.toast(`“${unnested.name || 'the group'}” left its group`, 'ok', 1600);
      return `Un-nest “${unnested.name || 'the group'}”`;
    }
    return null;
  }

  /**
   * Put one note into a group where it sits. A note belongs to one group at a
   * time, so this also takes it out of the one it had, dropping that group
   * when it no longer has the two cards a box needs — except when keepThin,
   * which lets the group it left survive however few cards it keeps (a
   * drag never dissolves a group). No card is moved — the box simply grows
   * around the arrangement it finds.
   */
  function joinGroup(anchor, id, { keepThin = false } = {}) {
    const target = groups[id];
    if (!target || effectiveMembers(target).has(anchor)) return null;
    if (isGroupLocked(target) || isAnchorLocked(anchor)) return null;
    const prevId = groupOf(anchor)?.id ?? null;
    const next = {};
    for (const [otherId, group] of Object.entries(groups)) {
      const rest = group.members.filter((member) => member !== anchor);
      if (rest.length === group.members.length || rest.length >= 2 || (group.children ?? []).length || (keepThin && otherId === prevId)) {
        next[otherId] = rest.length === group.members.length ? group : { ...group, members: rest };
      }
      // Below two cards and with no children a group has no box left to draw,
      // so it is gone; groups it nested surface as top-level groups.
    }
    next[id] = { ...target, members: [...target.members, anchor] };
    groups = app.saveWorldGroups(currentPath, next) ?? next;
    return groups[id] ?? target;
  }

  /**
   * Take one note out of its group without dissolving the group — even when
   * that leaves underneath two cards: a drag-out never dissolves anything.
   */
  function leaveGroup(anchor) {
    const group = groupOf(anchor);
    if (!group || isGroupLocked(group)) return null;
    const next = { ...groups, [group.id]: { ...group, members: group.members.filter((member) => member !== anchor) } };
    groups = app.saveWorldGroups(currentPath, next) ?? next;
    return group;
  }

  /** Take one note out of its group, leaving every other card where it is. */
  function removeFromGroup(anchor) {
    const group = groupOf(anchor);
    if (!group || isGroupLocked(group)) return null;
    const rest = group.members.filter((member) => member !== anchor);
    const next = { ...groups };
    if (rest.length >= 2 || (group.children ?? []).length) next[group.id] = { ...group, members: rest };
    else delete next[group.id];
    groups = app.saveWorldGroups(currentPath, next) ?? next;
    return group;
  }

  /**
   * The card menu's own “Remove from Group” row: a grouped card, or a whole
   * selection of grouped ones, leaves its box without a trip into the Group
   * submenu. A card that is not in a group adds nothing, and a locked group
   * keeps what it holds — the row stays visible but disabled, so the reason is
   * legible rather than the action quietly missing.
   */
  function removeFromGroupItems(anchor) {
    if (!anchor || !model) return [];
    const set = selected.has(anchor) && selected.size > 1 ? [...selected] : [anchor];
    const targets = set
      .map((target) => ({ anchor: target, group: groupOf(target) }))
      .filter((entry) => entry.group);
    if (!targets.length) return [];
    const movable = targets.filter((entry) => !isGroupLocked(entry.group) && !isAnchorLocked(entry.anchor));
    const names = [...new Set(targets.map((entry) => entry.group.name || 'the group'))];
    const title = !movable.length
      ? 'Locked group contents cannot be removed'
      : movable.length === 1
        ? `Take “${noteTitle(movable[0].anchor)}” out of ${movable[0].group.name || 'its group'} — every other card stays put`
        : `Take ${movable.length} selected cards out of ${names.length === 1 ? names[0] : 'their groups'} — every other card stays put`;
    return [el('button', {
      class: 'wb-menu-item',
      type: 'button',
      text: 'Remove from Group',
      title,
      disabled: movable.length ? undefined : true,
      onclick: () => {
        closeMenu();
        removeFromGroups(movable.map((entry) => entry.anchor));
      },
    })];
  }

  /** Take a card, or a whole selection of them, out of its group in one step. */
  function removeFromGroups(anchors) {
    const targets = anchors.filter((anchor) => {
      const group = groupOf(anchor);
      return Boolean(group) && !isGroupLocked(group) && !isAnchorLocked(anchor);
    });
    if (!targets.length) return;
    const names = [...new Set(targets.map((anchor) => groupOf(anchor).name || 'the group'))];
    const who = targets.length === 1 ? `“${noteTitle(targets[0])}”` : `${targets.length} cards`;
    const where = names.length === 1 ? names[0] : 'their groups';
    let left = [];
    step(() => {
      left = targets.map((anchor) => removeFromGroup(anchor)).filter(Boolean);
      if (!left.length) return;
      savePositions();
      build();
    }, `Remove ${who} from ${where}`);
    if (!left.length) return;
    // Groups left with fewer than two cards dissolve, and the toast says so —
    // counted once each, however many cards left the same group.
    const dissolved = [...new Set(left.map((group) => group.id))].filter((id) => !groups[id]);
    const message = dissolved.length
      ? `${who} left ${where} — ${dissolved.length === 1 ? 'the group is gone' : 'the groups are gone'}`
      : `${who} left ${where}`;
    app.toast(message, 'ok', 1600);
    announce(message);
  }

  /** A note's title, for the menus and toasts about membership. */
  function noteTitle(anchor) {
    return (model?.notes ?? []).find((note) => note.anchor === anchor)?.title || 'note';
  }

  /** "Add to group" rows: every group that does not already hold this note. */
  function addToGroupItems(anchor) {
    if (!anchor || isAnchorLocked(anchor)) return [];
    const options = Object.values(groups ?? {}).filter(
      (group) => !isGroupLocked(group) && !effectiveMembers(group).has(anchor),
    );
    if (!anchor || !options.length) return [];
    return [submenuItem('Add to group', options.map((group) => el('button', {
        class: 'wb-menu-item',
        type: 'button',
        text: group.name || 'Group',
        title: `Add “${noteTitle(anchor)}” to ${group.name || 'this group'} where it sits`,
        onclick: () => {
          const oldGroup = groupOf(anchor);
          let joined = null;
          step(() => {
            joined = joinGroup(anchor, group.id);
            if (!joined) return;
            savePositions();
            build();
          }, `Add “${noteTitle(anchor)}” to ${group.name || 'the group'}`);
          closeMenu();
          if (!joined) return;
          // The move emptied the card's old group, so that group dissolved:
          // it is gone from the record, and the toast says so.
          const dissolvedOld = Boolean(oldGroup) && !groups[oldGroup.id];
          app.toast(dissolvedOld
            ? `Added “${noteTitle(anchor)}” to ${joined.name || 'the group'} — ${oldGroup.name || 'the group'} is gone`
            : `Added “${noteTitle(anchor)}” to ${joined.name || 'the group'}`,
            'ok', 1600);
        },
      })))];
  }

  /* ------------------------------------------------------ direct linking -- */

  /**
   * The little port in a card's head, a group's tab, or a collapsed group's
   * summary. Dragging from one is the direct way to assert a canvas bond;
   * like the grip it is a pointer affordance (the card and group menus remain
   * the keyboard path for linking), so it stays out of the Tab order.
   */
  function linkHandle(endpoint, label, className = '') {
    const handle = el('span', {
      class: `wb-link-handle${className ? ` ${className}` : ''}`,
      title: `Drag to link ${label} to another card or group; click to select`,
      'aria-hidden': 'true',
      dataset: { linkEndpoint: endpoint },
    }, [el('span', { class: 'wb-link-handle-core', 'aria-hidden': 'true' })]);
    handle.addEventListener('pointerdown', (event) => beginLinkPress(event, endpoint, handle));
    handle.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    return handle;
  }

  /** Select the card, or the group's members, when a port press does not drag. */
  function selectLinkEndpoint(endpoint, event) {
    if (!endpoint) return;
    if (endpoint.startsWith('group:')) {
      const group = groups[endpoint.slice('group:'.length)];
      if (!group) return;
      const members = [...effectiveMembers(group)];
      if (!members.length) return;
      if (selectionClick(event)) {
        const next = new Set(selected);
        const all = members.every((anchor) => next.has(anchor));
        for (const anchor of members) {
          if (all) next.delete(anchor);
          else next.add(anchor);
        }
        setSelection(next);
      } else {
        setSelection(members);
      }
      return;
    }
    if (selectionClick(event)) toggleSelected(endpoint);
    else setSelection([endpoint]);
  }

  /** The innermost visible group under a canvas point, including locked ones. */
  function linkGroupAtPoint(point) {
    const depths = groupDepths();
    let hit = null;
    for (const group of Object.values(groups ?? {})) {
      if (hasCollapsedAncestor(group.id)) continue;
      const box = collapsedGroups[group.id] ? summaryRect(group) : groupBox(group);
      if (!box) continue;
      const pad = collapsedGroups[group.id] ? 0 : BOX_PAD;
      if (point.x < box.x - pad || point.x > box.x + box.width + pad) continue;
      if (point.y < box.y - pad || point.y > box.y + box.height + pad) continue;
      if (!hit || (depths.get(group.id) ?? 0) > (depths.get(hit.id) ?? 0)) hit = group;
    }
    return hit;
  }

  /**
   * What a link drag would land on. A card or group chrome wins over the
   * group box behind it; only empty space inside a group resolves to the
   * group itself. The source end is never a target.
   */
  function linkTargetAt(clientX, clientY) {
    if (!linkDrag || !model) return null;
    const box = stage.getBoundingClientRect();
    if (clientX < box.left || clientX > box.right || clientY < box.top || clientY > box.bottom) return null;
    const element = document.elementFromPoint(clientX, clientY);
    if (!element) return null;
    const card = element.closest?.('.wb-card');
    if (card) {
      const anchor = model.notes[Number(card.dataset.note)]?.anchor ?? null;
      return anchor && anchor !== linkDrag.from ? anchor : null;
    }
    const groupEl = element.closest?.('[data-group-id]');
    if (groupEl) {
      const endpoint = groupEndpoint(groupEl.getAttribute('data-group-id'));
      return endpoint !== linkDrag.from ? endpoint : null;
    }
    const group = linkGroupAtPoint(canvasPoint({ clientX, clientY }));
    if (!group) return null;
    const endpoint = groupEndpoint(group.id);
    return endpoint !== linkDrag.from ? endpoint : null;
  }

  /** Light the target a release would use, and only that target. */
  function paintLinkTarget(target) {
    if (!linkDrag || linkDrag.target === target) return;
    linkDrag.target = target;
    stage.querySelectorAll('.is-link-target').forEach((node) => node.classList.remove('is-link-target'));
    linkOverlay.classList.toggle('is-over-target', Boolean(target));
    if (!target) return;
    if (target.startsWith('group:')) {
      const id = target.slice('group:'.length);
      stage.querySelectorAll('[data-group-id]').forEach((node) => {
        if (node.getAttribute('data-group-id') === id) node.classList.add('is-link-target');
      });
      edgeSvg.querySelectorAll('.wb-box[data-link-group]').forEach((node) => {
        if (node.getAttribute('data-link-group') === id) node.classList.add('is-link-target');
      });
      return;
    }
    const index = model.notes.findIndex((note) => note.anchor === target);
    if (index >= 0) cardEls[index]?.classList.add('is-link-target');
  }

  /** Draw the dashed rubber-band from the source handle to the pointer. */
  function updateLinkPreview(clientX, clientY) {
    if (!linkDrag) return;
    const box = stage.getBoundingClientRect();
    const endX = clientX - box.left;
    const endY = clientY - box.top;
    const startX = linkDrag.startX;
    const startY = linkDrag.startY;
    const bend = Math.max(42, Math.abs(endX - startX) * 0.45) * (endX >= startX ? 1 : -1);
    linkPreviewLine.setAttribute('d', `M ${startX} ${startY} C ${startX + bend} ${startY}, ${endX - bend} ${endY}, ${endX} ${endY}`);
    linkPreviewDot.setAttribute('cx', String(endX));
    linkPreviewDot.setAttribute('cy', String(endY));
  }

  /** Hold a port press until it either moves into a forge drag or clicks. */
  function beginLinkPress(event, from, handle) {
    if (event.button !== 0 || !currentPath || !model) return;
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    linkPress = {
      from,
      handle,
      event,
      startX: event.clientX,
      startY: event.clientY,
    };
  }

  function startLinkDrag(event, from, handle) {
    // Forging stays available at every zoom: zoomed out, the handle is the
    // card's screen-sized corner ring rather than its tiny head port.
    if (event.button !== 0 || !currentPath || !model) return;
    event.preventDefault();
    event.stopPropagation();
    closeMenu();
    const box = stage.getBoundingClientRect();
    const grip = handle.getBoundingClientRect();
    linkDrag = {
      from,
      handle,
      target: null,
      startX: grip.left + grip.width / 2 - box.left,
      startY: grip.top + grip.height / 2 - box.top,
    };
    handle.classList.add('is-linking');
    stage.classList.add('is-linking');
    linkOverlay.classList.remove('hidden', 'is-over-target');
    updateLinkPreview(event.clientX, event.clientY);
  }

  function finishLinkDrag() {
    if (!linkDrag) return null;
    const done = linkDrag;
    linkDrag = null;
    done.handle.classList.remove('is-linking');
    stage.classList.remove('is-linking');
    linkOverlay.classList.add('hidden');
    linkOverlay.classList.remove('is-over-target');
    stage.querySelectorAll('.is-link-target').forEach((node) => node.classList.remove('is-link-target'));
    return done;
  }

  function cancelLinkDrag() {
    linkPress = null;
    finishLinkDrag();
  }

  /* ----------------------------------------------------------- touch -- */

  // How long a finger must rest before the press becomes a forge, and how far
  // it may drift before the press is a move instead. Screen pixels.
  const TOUCH_HOLD_MS = 450;
  const TOUCH_SLOP = 10;
  // The one press being weighed, the two fingers of a pinch, and every finger
  // currently down on the stage, by pointerId. All empty unless the reader
  // turned tablet gestures on in Settings → Worldbuilding.
  let touchHold = null;
  let pinch = null;
  const touchPointers = new Map();

  /** Whether tablet gestures are switched on. Read per event, so the setting
   * takes effect without a rebuild. */
  function touchGestures() {
    return document.body.classList.contains('is-touch-canvas');
  }

  /** The card or group a touch landed on, with the endpoint a forge starts from. */
  function touchEndpoint(target) {
    if (!model || !(target instanceof Element)) return null;
    // A control inside the card keeps its own touch: typing, buttons, links
    // and the resize corner are not gestures.
    if (target.closest('input, textarea, select, button, a[href], [contenteditable="true"], .wb-resize')) return null;
    const card = target.closest('.wb-card');
    if (card) {
      const anchor = model.notes[Number(card.dataset.note)]?.anchor;
      return anchor ? { kind: 'card', endpoint: anchor, el: card } : null;
    }
    const groupEl = target.closest('[data-group-id]');
    const groupId = groupEl?.getAttribute('data-group-id');
    if (groupId && groups[groupId]) return { kind: 'group', groupId, endpoint: groupEndpoint(groupId), el: groupEl };
    return null;
  }

  /** Stop waiting on a press. Returns it when one was still being weighed. */
  function endTouchHold() {
    if (!touchHold) return null;
    const hold = touchHold;
    clearTimeout(hold.timer);
    touchHold = null;
    return hold;
  }

  /** A press that rested long enough: forge from it, starting at the finger. */
  function forgeFromHold(hold) {
    if (!currentPath || !model) return;
    // No click-versus-drag weighing here: the press already waited, and its
    // release must end the drag at whatever it lands on.
    startLinkDrag(hold.event, hold.endpoint, hold.el);
    if (!linkDrag) return;
    const box = stage.getBoundingClientRect();
    linkDrag.startX = hold.startX - box.left;
    linkDrag.startY = hold.startY - box.top;
    updateLinkPreview(hold.startX, hold.startY);
    announce(`Forging from “${endpointTitle(hold.endpoint)}” — drag onto another card and release`);
  }

  /** A press that started moving: the ordinary move gesture, from the finger. */
  function moveFromHold(hold) {
    if (!currentPath || !model) return;
    if (hold.kind === 'group') {
      const group = groups[hold.groupId];
      if (!group || group.pinned) return;
      const movable = [...effectiveMembers(group)].filter(
        (anchor) => !isAnchorLocked(anchor) && !isAnchorFrozen(anchor),
      );
      if (!movable.length) return;
      dragMembers(movable, hold.event, hold.el, { groupId: group.id });
      return;
    }
    // Zoomed out, a touch on a card also picks it: its content no longer takes
    // the finger, so the press is the only way to say “this one”.
    pickOverviewCard(hold.endpoint);
    if (isAnchorLocked(hold.endpoint) || isAnchorFrozen(hold.endpoint)) return;
    const picking = selected.has(hold.endpoint) && selected.size > 1;
    const anchors = (picking ? [...selected] : [hold.endpoint])
      .filter((anchor) => !isAnchorLocked(anchor) && !isAnchorFrozen(anchor));
    if (!anchors.length) return;
    dragMembers(anchors, hold.event, hold.el, { joinable: !picking, selection: picking });
  }

  /** The two fingers a pinch reads, or null when fewer than two are down. */
  function pinchPair() {
    const points = [...touchPointers.values()].slice(0, 2);
    if (points.length < 2) return null;
    const [a, b] = points;
    return {
      distance: Math.hypot(a.x - b.x, a.y - b.y) || 1,
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
    };
  }

  /** Undo a move a pinch interrupted, without writing a step. */
  function cancelTouchMove() {
    if (!dragging) return;
    const drop = dragging;
    dragging = null;
    drop.el?.classList.remove('is-dragging');
    for (const member of drop.members) {
      member.el.classList.remove('is-dragging');
      positions.set(member.anchor, member.start);
      member.el.style.left = `${member.start.x}px`;
      member.el.style.top = `${member.start.y}px`;
    }
    dropTargetId = null;
    paintGuides([]);
    clearOverlapUi();
    sizeCanvas();
    drawEdges();
    // Pushes nothing when the cards went back exactly where they were.
    commitStep();
  }

  /** A second finger lands: the press is abandoned and the pinch begins. */
  function startPinch() {
    endTouchHold();
    cancelTouchMove();
    const pair = pinchPair();
    if (!pair) return;
    pinch = { ...pair, startDistance: pair.distance, zooming: false };
  }

  /**
   * Two fingers: pan with their midpoint, and zoom once their spread changes
   * enough to be intentional. Small drift during a pan must not move scale.
   */
  function stepPinch() {
    const pair = pinchPair();
    if (!pinch || !pair) return;
    if (!pinch.zooming && pinchZoomStarted(pinch.startDistance, pair.distance)) {
      // Re-anchor at the threshold, so crossing it does not jump the scale by
      // the drift the pan was allowed to ignore.
      pinch.zooming = true;
      pinch.distance = pair.distance;
    }
    if (pinch.zooming) {
      const rect = stage.getBoundingClientRect();
      view = snapZoomView(view, pair.midX - rect.left, pair.midY - rect.top, pair.distance / pinch.distance);
      pinch.distance = pair.distance;
    }
    view.x += pair.midX - pinch.midX;
    view.y += pair.midY - pinch.midY;
    pinch.midX = pair.midX;
    pinch.midY = pair.midY;
    applyView();
    showZoomHud();
  }

  /**
   * One touch press on a card or group, read once: resting forges from it,
   * moving moves it, and lifting without either leaves the click to do the
   * picking. The press is taken in the capture phase so the card's own drag
   * does not claim it first; without the setting this does nothing at all.
   */
  stage.addEventListener('pointerdown', (event) => {
    if (!touchGestures() || event.pointerType !== 'touch') return;
    touchPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (touchPointers.size >= 2) {
      startPinch();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    const at = touchEndpoint(event.target);
    if (!at) return;
    if (at.kind === 'card') {
      // This capture handler took the press before the card's own listeners
      // could run. Do their press-time work here, before deciding whether the
      // touch becomes a hold: raise a buried card, and honour the selection
      // modifier. An overview press also picks the card before it moves.
      if (cardPress(event, at.endpoint)) return;
      pickOverviewCard(at.endpoint);
    }
    event.preventDefault();
    event.stopPropagation();
    const hold = { ...at, event, startX: event.clientX, startY: event.clientY, timer: 0 };
    hold.timer = setTimeout(() => {
      if (touchHold !== hold) return;
      touchHold = null;
      forgeFromHold(hold);
    }, TOUCH_HOLD_MS);
    touchHold = hold;
  }, true);

  window.addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'touch' || !touchGestures()) return;
    if (touchPointers.has(event.pointerId)) touchPointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch) {
      if (event.cancelable) event.preventDefault();
      stepPinch();
      return;
    }
    if (!touchHold) return;
    if (Math.hypot(event.clientX - touchHold.startX, event.clientY - touchHold.startY) < TOUCH_SLOP) return;
    const hold = endTouchHold();
    if (hold) moveFromHold(hold);
  }, { capture: true, passive: false });

  const endTouchPointer = (event) => {
    if (event.pointerType !== 'touch') return;
    touchPointers.delete(event.pointerId);
    if (touchHold) endTouchHold();
    if (pinch && touchPointers.size < 2) {
      pinch = null;
      persistView();
    }
  };
  window.addEventListener('pointerup', endTouchPointer, true);
  window.addEventListener('pointercancel', endTouchPointer, true);

  /** The type an end of a bond contributes to the palette's pair memory. */
  function endpointTypeId(endpoint) {
    if (String(endpoint).startsWith('group:')) return 'group';
    return nodeTypeOf(nodeTypes, endpoint).id;
  }

  /** Point a dialog's close back at the card or group a flow started from. */
  function focusOriginFor(panel, endpoint) {
    if (String(endpoint).startsWith('group:')) {
      panel._focusOriginGroup = endpoint.slice('group:'.length);
      return;
    }
    const index = (model?.notes ?? []).findIndex((note) => note.anchor === endpoint);
    if (index >= 0 && cardEls[index]) {
      panel._focusOrigin = cardEls[index];
      panel._focusOriginAnchor = endpoint;
    }
  }

  /**
   * A drag's release: canvas bonds are only for pairs with no prose link, and
   * the release point is where the kind palette opens.
   */
  function openCanvasLinkMenu(event, from, to) {
    if (!model || !currentPath || !from || !to || from === to) return;
    if (proseLinkBetween(model, from, to)) {
      app.toast(
        `“${endpointTitle(from)}” and “${endpointTitle(to)}” are already joined by a markdown link — click its word on the wire to change the relationship`,
        'info',
        4200,
      );
      announce(`“${endpointTitle(from)}” and “${endpointTitle(to)}” are already joined by a markdown link`);
      return;
    }
    openKindPalette(from, to, { x: event.clientX, y: event.clientY });
  }

  /**
   * A searchable, sectioned option list shared by the relate target step and
   * the kind palette: one query box, one active row, and the same
   * arrow/digit/Enter shortcuts. The caller supplies the rows for a query, the
   * row markup, and what choosing a row means.
   */
  function filteredPicker({
    searchClass,
    searchLabel,
    placeholder,
    listClass,
    listId,
    listLabel,
    sectionClass,
    emptyClass,
    emptyText,
    rowsFor,
    sectionLabel = (section) => section,
    rowClass,
    optionId,
    rowAttrs = () => ({}),
    rowContents,
    onChoose,
    onStar = null,
    initialActive = 0,
  }) {
    let rows = [];
    let active = initialActive;
    const search = el('input', {
      class: searchClass,
      type: 'text',
      role: 'combobox',
      'aria-expanded': 'true',
      'aria-controls': listId,
      'aria-autocomplete': 'list',
      'aria-label': searchLabel,
      placeholder,
      autocomplete: 'off',
      spellcheck: 'false',
      onkeydown: (event) => keydown(event),
      oninput: () => refresh(),
    });
    const list = el('div', {
      class: listClass,
      id: listId,
      role: 'listbox',
      'aria-label': listLabel,
    });

    function refresh(activeId = null) {
      rows = rowsFor(search.value) ?? [];
      if (activeId !== null) {
        const index = rows.findIndex((row) => row.id === activeId);
        active = index >= 0 ? index : Math.min(active, Math.max(0, rows.length - 1));
      } else if (active >= rows.length) {
        active = Math.max(0, rows.length - 1);
      }
      list.replaceChildren();
      let section = null;
      rows.forEach((row, index) => {
        if (row.section !== section) {
          section = row.section;
          list.append(el('div', { class: sectionClass, text: sectionLabel(section) }));
        }
        list.append(el('div', {
          class: `${rowClass(row, index)}${index === active ? ' is-active' : ''}`,
          id: optionId(row, index),
          role: 'option',
          'aria-selected': index === active ? 'true' : 'false',
          ...rowAttrs(row, index),
          onclick: () => choose(row),
          onpointerenter: () => {
            active = index;
            syncActive();
          },
        }, rowContents(row, index)));
      });
      if (!rows.length) list.append(el('p', { class: emptyClass, text: emptyText }));
      syncActive();
    }

    function syncActive() {
      const items = [...list.querySelectorAll('[role="option"]')];
      items.forEach((node, index) => {
        const on = index === active;
        node.classList.toggle('is-active', on);
        node.setAttribute('aria-selected', on ? 'true' : 'false');
        if (on) node.scrollIntoView({ block: 'nearest' });
      });
      const row = rows[active];
      if (row) search.setAttribute('aria-activedescendant', optionId(row, active));
      else search.removeAttribute('aria-activedescendant');
    }

    function choose(row) {
      if (row) onChoose(row);
    }

    function keydown(event) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (!rows.length) return;
        event.preventDefault();
        const step = event.key === 'ArrowDown' ? 1 : -1;
        active = (active + step + rows.length) % rows.length;
        syncActive();
        return;
      }
      if (event.key === 'Enter') {
        const row = rows[active];
        if (!row) return;
        event.preventDefault();
        choose(row);
        return;
      }
      // Digits can never occur in a kind's name, so they are always shortcuts.
      if (/^[1-9]$/.test(event.key) && !event.altKey && !event.ctrlKey && !event.metaKey) {
        const row = rows[Number(event.key) - 1];
        if (!row) return;
        event.preventDefault();
        choose(row);
        return;
      }
      if (onStar && event.key === '*' && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        const row = rows[active];
        if (row) onStar(row);
      }
    }

    return { search, list, refresh };
  }

  /**
   * The kind step of forging, wherever it was started: a drag's release, the
   * keyboard's relate flow, or a menu. Nineteen kinds would be a long list, so
   * it is a compact palette — the kind last used for this pair of types is
   * already active, favourites and recent kinds follow, typing searches the
   * rest, and digits pick from what is on screen.
   */
  function openKindPalette(from, to, at = null, { alsoFrom = [] } = {}) {
    if (!model || !currentPath || !from || !to || from === to) return;
    // A bulk relate forges one kind from several sources to the same target;
    // the first source keeps the pair memory and the palette's shape.
    const also = (alsoFrom ?? []).filter((anchor) => anchor && anchor !== from && anchor !== to && endpointKnown(anchor));
    const fromTitle = also.length ? `${also.length + 1} cards` : endpointTitle(from);
    const toTitle = endpointTitle(to);
    const forwardKey = relationKey(from, to);
    const hasForward = forwardKey in (relations ?? {});
    const hasReverse = !hasForward && relationKey(to, from) in (relations ?? {});
    const current = hasForward ? relationOf(relations, from, to) : null;
    const fromType = endpointTypeId(from);
    const toType = endpointTypeId(to);
    let prefs = app.forgePrefs();
    // A bond that already exists opens on the kind it has; otherwise the pair's
    // remembered kind is one Enter away.
    const opening = forgePalette({ fromType, toType, prefs }).rows;
    const initialActive = Math.max(0, current
      ? opening.findIndex((row) => row.id === current.id)
      : opening.findIndex((row) => row.remembered));
    const picker = filteredPicker({
      searchClass: 'wb-forge-search',
      searchLabel: 'Find a relationship kind',
      placeholder: 'Find a kind…',
      listClass: 'wb-forge-list',
      listId: 'wb-forge-listbox',
      listLabel: 'Relationship kinds',
      sectionClass: 'wb-forge-section',
      emptyClass: 'wb-forge-empty',
      emptyText: 'No kind matches that.',
      rowsFor: (query) => forgePalette({ fromType, toType, prefs, query }).rows,
      sectionLabel: (section) => ({
        remembered: 'Last used for this pair',
        favourite: 'Favourites',
        recent: 'Recent',
        other: 'All kinds',
      })[section],
      rowClass: (row) => `wb-forge-row${row.favourite ? ' is-favourite' : ''}`,
      optionId: (row) => `wb-forge-option-${row.id}`,
      rowAttrs: (row) => ({
        title: row.remembered
          ? `Last kind forged from ${fromType} to ${toType}`
          : `Assert “${fromTitle}” ${row.label.toLowerCase()} “${toTitle}”`,
        dataset: { kind: row.id },
      }),
      rowContents: (row, index) => [
        el('span', { class: 'wb-forge-number', 'aria-hidden': 'true', text: index < 9 ? String(index + 1) : '' }),
        el('span', { class: 'wb-forge-label', text: row.label }),
        row.remembered ? el('span', { class: 'wb-forge-tag', text: 'last' }) : null,
        row.recent && !row.remembered ? el('span', { class: 'wb-forge-tag', text: 'recent' }) : null,
        // A star on every row, not only the pinned ones: it is the mouse's way
        // to pin, and it must not choose the kind the way the row does.
        el('button', {
          class: `wb-forge-star${row.favourite ? ' is-favourite' : ''}`,
          type: 'button',
          tabindex: '-1',
          icon: false,
          'aria-pressed': row.favourite ? 'true' : 'false',
          'aria-label': `${row.favourite ? 'Unpin' : 'Pin'} ${row.label} ${row.favourite ? 'from' : 'to'} favourites`,
          title: `${row.favourite ? 'Unpin' : 'Pin'} ${row.label.toLowerCase()} ${row.favourite ? 'from' : 'to'} favourites`,
          onclick: (event) => {
            event.stopPropagation();
            toggleFavourite(row.id);
          },
        }, [row.favourite ? '★' : '☆']),
        current?.id === row.id ? el('span', { class: 'wb-menu-check', 'aria-hidden': 'true', text: '✓' }) : null,
      ],
      onChoose: (row) => choose(row.id),
      onStar: (row) => toggleFavourite(row.id),
      initialActive,
    });
    const { search, list } = picker;
    const panel = el('div', {
      class: 'wb-menu wb-forge-palette',
      role: 'dialog',
      'aria-label': `Forge ${also.length ? fromTitle : `“${fromTitle}”`} → “${toTitle}”`,
    }, [
      el('div', { class: 'wb-forge-head' }, [
        el('div', { class: 'wb-menu-label', text: `${fromTitle} → ${toTitle}` }),
        el('span', {
          class: 'wb-menu-note',
          text: hasReverse
            ? 'A bond already runs the other way; choosing a kind replaces its direction.'
            : 'Canvas bond — no link is written into either note.',
        }),
      ]),
      search,
      list,
      el('div', { class: 'wb-forge-hint' }, [
        el('span', { text: 'Enter asserts' }),
        el('span', { text: '1–9 picks' }),
        el('span', { text: '* pins' }),
      ]),
    ]);

    function choose(kindId) {
      prefs = app.rememberForgeKind(fromType, toType, kindId);
      closeMenu({ returnFocus: false });
      if (also.length) assertCanvasBonds([from, ...also], to, kindId);
      else assertCanvasBond(from, to, kindId, { replaceReverse: hasReverse });
    }

    function toggleFavourite(kindId) {
      prefs = app.toggleForgeFavourite(kindId);
      // Pinning moves a kind into Favourites (or back out), so the active row
      // follows the kind rather than staying at the old index.
      picker.refresh(kindId);
      picker.search.focus();
    }

    menuEl = panel;
    panel._cancelAnnounce = 'Relationship cancelled';
    focusOriginFor(panel, from);
    document.body.append(panel);
    panel.style.maxHeight = `${Math.max(240, Math.min(560, window.innerHeight - 24))}px`;
    picker.refresh();
    // Keep the whole palette on screen: a drop near an edge, or at 20%, must
    // not push half the list past the window.
    const box = stage.getBoundingClientRect();
    const atX = at?.x ?? box.left + 24;
    const atY = at?.y ?? box.top + 24;
    panel.style.left = `${Math.max(8, Math.min(atX, window.innerWidth - panel.offsetWidth - 8))}px`;
    panel.style.top = `${Math.max(8, Math.min(atY, window.innerHeight - panel.offsetHeight - 8))}px`;
    document.addEventListener('pointerdown', dismissMenu, true);
    document.addEventListener('keydown', escapeMenu, true);
    focusMenuStart(panel);
  }

  /**
   * The keyboard's relate flow: a source (the focused card), “Relate to…”, a
   * target searched in the order the canvas reads, then the kind. Every step
   * is announced, and the kind step is the same palette a drag opens, so the
   * two ways of forging cannot drift apart.
   */
  function openRelateFlow(sources, anchorEl = null) {
    const picked = [...new Set([].concat(sources ?? []))].filter((anchor) => endpointKnown(anchor));
    if (!model || !currentPath || !picked.length) return;
    const sourceSet = new Set(picked);
    // One source reads as its name; a set reads as its count.
    const sourceName = picked.length === 1 ? `“${endpointTitle(picked[0])}”` : `${picked.length} cards`;
    const notes = model.notes ?? [];
    const cards = readingOrder(notes
      .map((note, index) => ({ key: note.anchor, ...rectOf(index) }))
      .filter((entry) => !sourceSet.has(entry.key) && !isGroupHidden(entry.key)))
      .map((anchor) => ({
        anchor,
        title: notes.find((note) => note.anchor === anchor)?.title || 'Untitled',
        type: nodeTypeOf(nodeTypes, anchor).label,
        section: 'Cards',
      }));
    const groupRows = readingOrder(Object.values(groups ?? {})
      .filter((group) => !hasCollapsedAncestor(group.id) && !sourceSet.has(groupEndpoint(group.id)))
      .map((group) => {
        const rect = groupDisplayRect(group);
        return rect ? { key: group.id, x: rect.x, y: rect.y } : null;
      })
      .filter(Boolean))
      .map((id) => ({
        anchor: groupEndpoint(id),
        title: groups[id]?.name || 'Group',
        type: 'Group',
        section: 'Groups',
      }));
    const targets = [...cards, ...groupRows];
    const squash = (value) => String(value).toLowerCase().replace(/[^a-z0-9]/g, '');
    const picker = filteredPicker({
      searchClass: 'wb-forge-search wb-relate-search',
      searchLabel: `Relate ${sourceName} to which card?`,
      placeholder: 'Find a card or group…',
      listClass: 'wb-relate-list',
      listId: 'wb-relate-listbox',
      listLabel: 'Targets in canvas order',
      sectionClass: 'wb-relate-section',
      emptyClass: 'wb-relate-empty',
      emptyText: 'No card matches that.',
      rowsFor: (query) => {
        const terms = query.trim().toLowerCase().split(/\s+/).map(squash).filter(Boolean);
        return targets.filter((row) => {
          if (!terms.length) return true;
          const text = squash(`${row.title} ${row.type} ${row.anchor}`);
          return terms.every((term) => text.includes(term));
        });
      },
      rowClass: () => 'wb-relate-row',
      optionId: (row, index) => `wb-relate-option-${index}`,
      rowAttrs: (row) => ({
        title: `Relate ${sourceName} to “${row.title}”`,
        dataset: { target: row.anchor },
      }),
      rowContents: (row, index) => [
        el('span', { class: 'wb-relate-number', 'aria-hidden': 'true', text: index < 9 ? String(index + 1) : '' }),
        el('span', { class: 'wb-relate-name', text: row.title }),
        el('span', { class: 'wb-relate-type', text: row.type }),
      ],
      onChoose: (row) => chooseTarget(row.anchor),
    });
    const { search, list } = picker;
    const panel = el('div', {
      class: 'wb-menu wb-relate',
      role: 'dialog',
      'aria-label': `Relate ${sourceName}`,
    }, [
      el('div', { class: 'wb-relate-head' }, [
        el('div', { class: 'wb-menu-label', text: `Relate ${sourceName} to…` }),
        el('span', { class: 'wb-relate-step', text: 'Step 1 of 2 · target' }),
      ]),
      search,
      list,
      el('div', { class: 'wb-relate-hint' }, [
        el('span', { text: 'Enter chooses' }),
        el('span', { text: '1–9 picks' }),
        el('span', { text: '↑↓ move' }),
        el('span', { text: 'Esc cancels' }),
      ]),
    ]);

    function chooseTarget(anchor) {
      if (!anchor || sourceSet.has(anchor)) return;
      // A single source can be told why one pair is out; a set is counted per
      // pair by the bulk forge instead, so a mix of prose links is fine.
      if (picked.length === 1 && proseLinkBetween(model, picked[0], anchor)) {
        app.toast(
          `“${endpointTitle(picked[0])}” and “${endpointTitle(anchor)}” are already joined by a markdown link — its relationship belongs on that wire`,
          'info',
          3800,
        );
        announce('Those two are already joined by a markdown link; change its relationship on the wire');
        return;
      }
      const at = panel.getBoundingClientRect();
      closeMenu({ returnFocus: false });
      announce(`Target: “${endpointTitle(anchor)}”. Choose a relationship kind.`);
      openKindPalette(picked[0], anchor, { x: at.left, y: at.top }, { alsoFrom: picked.slice(1) });
    }

    menuEl = panel;
    panel._cancelAnnounce = 'Relationship cancelled';
    if (picked.length === 1) focusOriginFor(panel, picked[0]);
    document.body.append(panel);
    panel.style.maxHeight = `${Math.max(240, Math.min(520, window.innerHeight - 24))}px`;
    picker.refresh();
    const anchorBox = anchorEl?.getBoundingClientRect() ?? null;
    const box = stage.getBoundingClientRect();
    const atX = anchorBox ? anchorBox.right + 8 : box.left + 24;
    const atY = anchorBox ? anchorBox.top : box.top + 24;
    panel.style.left = `${Math.max(8, Math.min(atX, window.innerWidth - panel.offsetWidth - 8))}px`;
    panel.style.top = `${Math.max(8, Math.min(atY, window.innerHeight - panel.offsetHeight - 8))}px`;
    document.addEventListener('pointerdown', dismissMenu, true);
    document.addEventListener('keydown', escapeMenu, true);
    focusMenuStart(panel);
    announce(`Relate ${sourceName} to which card? ${targets.length} targets, in canvas order.`);
  }

  /**
   * The keyboard's side of the canvas. A card is a focus stop of its own, so
   * Enter or Space picks it and Shift+R starts a relationship from it — at
   * every zoom, including the overview where the pointer's port is a small
   * ring. A group tab does the same for its members — and below the semantic
   * handoff, its caption, which is what the reader can see and reach there.
   */
  function canvasKeyboard(event) {
    if (!model) return;
    const card = event.target.closest?.('.wb-card');
    const tab = event.target.closest?.('.wb-group-tab, .wb-group-caption');
    const target = card ?? tab;
    if (!target) return;
    // A control inside the card keeps its own keys; only the card itself acts.
    if (event.target !== target) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const anchor = card?.dataset.anchor ?? null;
    const groupId = tab?.dataset.groupId ?? null;
    if (!anchor && !groupId) return;
    if ((event.key === 'Enter' || event.key === ' ') && !event.shiftKey) {
      event.preventDefault();
      if (anchor) {
        setSelection([anchor]);
      } else {
        const group = groups[groupId];
        if (group) setSelection([...effectiveMembers(group)]);
      }
      return;
    }
    if (event.shiftKey && event.key.toLowerCase() === 'r') {
      event.preventDefault();
      event.stopPropagation();
      const source = anchor ?? groupEndpoint(groupId);
      setSelection(anchor ? [anchor] : [...effectiveMembers(groups[groupId])]);
      openRelateFlow([source], target);
    }
  }
  stage.addEventListener('keydown', canvasKeyboard);

  /** Assert a canvas-owned bond as one named, undoable step. */
  function assertCanvasBond(from, to, kindId, { replaceReverse = false } = {}) {
    if (!currentPath || !from || !to || from === to) return;
    const kind = relationKind(kindId);
    if (!kind) return;
    if (proseLinkBetween(model, from, to)) {
      app.toast(
        `“${endpointTitle(from)}” and “${endpointTitle(to)}” already share a prose link — its relationship belongs on that wire`,
        'info',
        3400,
      );
      announce(`“${endpointTitle(from)}” and “${endpointTitle(to)}” already share a prose link`);
      return;
    }
    const forwardKey = relationKey(from, to);
    if (!replaceReverse && forwardKey in (relations ?? {}) && relationOf(relations, from, to).id === kind.id) {
      app.toast(`“${endpointTitle(from)}” already ${kind.label.toLowerCase()} “${endpointTitle(to)}”`, 'info', 1800);
      announce(`Already ${kind.label.toLowerCase()}`);
      return;
    }
    // Replacing a bond that ran the other way keeps the note it carried.
    const previousNote = replaceReverse ? (bondNotes[relationKey(to, from)] ?? '') : '';
    step(() => {
      if (replaceReverse) relations = app.removeWorldRelation(currentPath, to, from) ?? relations;
      relations = app.setWorldRelation(currentPath, from, to, kind.id) ?? relations;
      if (previousNote) bondNotes = app.setWorldBondNote(currentPath, from, to, previousNote) ?? bondNotes;
      drawEdges();
      build();
    }, `Link “${endpointTitle(from)}” ${kind.label.toLowerCase()} “${endpointTitle(to)}”`);
    app.toast(`Canvas bond: “${endpointTitle(from)}” ${kind.label.toLowerCase()} “${endpointTitle(to)}”`, 'ok', 2200);
    announce(`Bond forged: “${endpointTitle(from)}” ${kind.label.toLowerCase()} “${endpointTitle(to)}”`);
  }

  /**
   * Forge one kind from many cards to one target, as a single step. A pair a
   * prose link already joins, and a pair that already holds that kind, are
   * counted and left alone, so a bulk relate writes no duplicate and never
   * talks over a sentence.
   */
  function assertCanvasBonds(sources, to, kindId) {
    if (!currentPath || !to) return 0;
    const kind = relationKind(kindId);
    if (!kind) return 0;
    const unique = [...new Set(sources ?? [])].filter((anchor) => anchor && anchor !== to && endpointKnown(anchor));
    if (!unique.length) return 0;
    const prose = unique.filter((anchor) => proseLinkBetween(model, anchor, to));
    const already = unique.filter((anchor) => !prose.includes(anchor)
      && relationKey(anchor, to) in (relations ?? {})
      && relationOf(relations, anchor, to).id === kind.id);
    const todo = unique.filter((anchor) => !prose.includes(anchor) && !already.includes(anchor));
    const targetTitle = endpointTitle(to);
    if (!todo.length) {
      app.toast(
        prose.length
          ? 'Every pair there is already joined by a markdown link — its relationship belongs on that wire'
          : `All ${unique.length} already ${kind.label.toLowerCase()} “${targetTitle}”`,
        'info',
        2800,
      );
      announce('Nothing to forge — those pairs already carry it');
      return 0;
    }
    step(() => {
      for (const from of todo) {
        relations = app.setWorldRelation(currentPath, from, to, kind.id) ?? relations;
      }
      drawEdges();
      build();
    }, `Link ${todo.length} card${todo.length === 1 ? '' : 's'} ${kind.label.toLowerCase()} “${targetTitle}”`);
    const detail = [];
    if (already.length) detail.push(`${already.length} already ${kind.label.toLowerCase()}`);
    if (prose.length) detail.push(`${prose.length} joined by prose`);
    const message = `${todo.length} bond${todo.length === 1 ? '' : 's'} forged → “${targetTitle}”${detail.length ? ` — ${detail.join(', ')}` : ''}`;
    app.toast(message, 'ok', 3000);
    announce(message);
    return todo.length;
  }

  window.addEventListener('pointermove', (event) => {
    if (linkPress && !linkDrag) {
      const moved = Math.hypot(event.clientX - linkPress.startX, event.clientY - linkPress.startY);
      if (moved < LINK_DRAG_THRESHOLD) return;
      const press = linkPress;
      linkPress = null;
      startLinkDrag(press.event, press.from, press.handle);
    }
    if (!linkDrag) return;
    updateLinkPreview(event.clientX, event.clientY);
    paintLinkTarget(linkTargetAt(event.clientX, event.clientY));
  });

  window.addEventListener('pointerup', (event) => {
    if (linkPress) {
      const press = linkPress;
      linkPress = null;
      const moved = Math.hypot(event.clientX - press.startX, event.clientY - press.startY);
      if (moved < LINK_DRAG_THRESHOLD) {
        selectLinkEndpoint(press.from, event);
        return;
      }
      startLinkDrag(press.event, press.from, press.handle);
    }
    if (!linkDrag) return;
    const target = linkTargetAt(event.clientX, event.clientY);
    const done = finishLinkDrag();
    if (!done || !target) return;
    openCanvasLinkMenu(event, done.from, target);
  });

  window.addEventListener('pointercancel', () => {
    if (linkPress || linkDrag) cancelLinkDrag();
  });
  window.addEventListener('blur', () => {
    if (linkPress || linkDrag) cancelLinkDrag();
  });
  window.addEventListener('keydown', (event) => {
    if ((!linkPress && !linkDrag) || event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    cancelLinkDrag();
  }, true);

  /** What an end of a relationship is called: a note's title, or a group's name. */
  function endpointTitle(endpoint) {
    if (endpoint.startsWith('group:')) {
      const group = groups[endpoint.slice('group:'.length)];
      return group?.name || 'Group';
    }
    return model.notes.find((note) => note.anchor === endpoint)?.title || endpoint;
  }

  /** True when an endpoint still has a card or a box to sit on. */
  function endpointKnown(endpoint) {
    if (String(endpoint).startsWith('group:')) return Boolean(groups[endpoint.slice('group:'.length)]);
    return (model?.notes ?? []).some((note) => note.anchor === endpoint);
  }

  /** Every stored bond touching one endpoint, whichever way it points. */
  function bondRows(own) {
    const rows = [];
    for (const [key, kind] of Object.entries(relations ?? {})) {
      const [from, to] = String(key).split('->');
      if (!from || !to || (from !== own && to !== own)) continue;
      if (!endpointKnown(from) || !endpointKnown(to)) continue;
      const known = relationKind(kind) ?? relationKind(DEFAULT_RELATION);
      const note = bondNotes[key] ?? bondNotes[relationKey(to, from)] ?? '';
      rows.push({ from, to, relation: known.id, rank: known.rank, note });
    }
    // Weakest first, so the meaning of the list grows as it is read.
    return rows.sort((a, b) => a.rank - b.rank);
  }

  /**
   * The relationship block for an endpoint — a note or a group — or for
   * both at once (a note's own bonds listed beside its group's, so a grouped
   * card reads as one control instead of two): every stored bond whichever
   * way it points, weakest first, deduped between endpoints, and each
   * removable by clicking it; then one set of pickers for asserting another
   * — for the first endpoint, the thing the menu opened on. The ends on
   * offer are every other card and every group.
   */
  function relationshipItems(owns, label) {
    const endpoints = [].concat(owns ?? []).filter(Boolean);
    const own = endpoints[0];
    const items = [];
    const bonds = new Map();
    for (const endpoint of endpoints) {
      for (const bond of bondRows(endpoint)) bonds.set(`${bond.from}->${bond.to}`, bond);
    }
    const rows = [...bonds.values()].sort((a, b) => a.rank - b.rank);
    for (const bond of rows) {
      const noteButton = el('button', {
        class: 'wb-bond-row-note-action',
        type: 'button',
        text: bond.note ? 'Edit note' : 'Add note',
        title: `${bond.note ? 'Edit' : 'Add'} the note on “${endpointTitle(bond.from)}” ${relationKind(bond.relation).label.toLowerCase()} “${endpointTitle(bond.to)}”`,
        onclick: () => openBondNoteEditor(bond, noteButton),
      });
      items.push(el('div', { class: 'wb-bond-row' }, [
        el('button', {
          class: 'wb-menu-item wb-bond-row-remove',
          type: 'button',
          title: `Remove this relationship — a prose link between the two notes stays${bond.note ? `\nNote: ${bond.note}` : ''}`,
          onclick: () => {
            step(() => {
              relations = app.removeWorldRelation(currentPath, bond.from, bond.to) ?? relations;
              drawEdges();
              build();
            }, `Remove “${endpointTitle(bond.from)}” ${relationKind(bond.relation).label.toLowerCase()} “${endpointTitle(bond.to)}”`);
            announceBondRemoved(bond.from, bond.to, relationKind(bond.relation).label);
            closeMenu();
          },
        }, [
          el('span', {
            class: 'wb-bond-row-title',
            text: `${endpointTitle(bond.from)} ${relationKind(bond.relation).label.toLowerCase()} ${endpointTitle(bond.to)} ✕`,
          }),
          bond.note ? el('span', { class: 'wb-bond-row-note', text: `“${bond.note}”` }) : null,
        ]),
        noteButton,
      ]));
    }

    const kind = el('select', { class: 'wb-menu-select', 'aria-label': 'Relationship kind' }, RELATION_KINDS.map(
      (candidate) => el('option', { value: candidate.id, text: candidate.label }),
    ));
    const target = el('select', { class: 'wb-menu-select', 'aria-label': 'Relationship target' }, [
      el('option', { value: '', text: 'Relate to…' }),
      ...(model.notes ?? [])
        .filter((note) => note.anchor !== own)
        .map((note) => el('option', { value: note.anchor, text: note.title || note.anchor })),
      ...Object.values(groups ?? {})
        .filter((group) => groupEndpoint(group.id) !== own)
        .map((group) => el('option', { value: groupEndpoint(group.id), text: group.name || 'Group' })),
    ]);
    items.push(el('div', { class: 'wb-menu-relationship' }, [kind, target, el('button', {
      class: 'wb-menu-item',
      type: 'button',
      text: 'Add relationship',
      onclick: () => {
        if (!target.value) return;
        step(() => {
          relations = app.setWorldRelation(currentPath, own, target.value, kind.value) ?? relations;
          drawEdges();
          build();
        }, `Relate “${endpointTitle(own)}” to “${endpointTitle(target.value)}”: ${relationKind(kind.value).label}`);
        closeMenu();
        app.toast(`${endpointTitle(own)} ${relationKind(kind.value).label.toLowerCase()} ${endpointTitle(target.value)}`, 'ok', 1800);
      },
    })]));
    items.push(el('button', {
      class: 'wb-menu-item',
      type: 'button',
      text: 'Select all relations',
      title: 'Select every connector touching this card, for batch routing and path tracing',
      onclick: () => {
        selectRelationsFor(own);
        closeMenu();
      },
    }));
    return [submenuItem(label, items, rows.length ? `${rows.length} bond${rows.length === 1 ? '' : 's'}` : '')];
  }

  /**
   * A note's prose links as the card's chips used to read them: the label, the
   * asserted relationship, where following the link goes, and whether it is a
   * ghost — a note nobody has written yet.
   */
  function noteLinkRows(note) {
    return (note.links ?? []).map((link) => {
      const resolved = app.resolveLink({
        target: link.target,
        section: link.section,
        alias: link.alias,
        samePage: link.samePage,
        anchor: link.anchor,
      }, currentPath);
      // What this connection asserts, when it asserts more than Associate.
      let targetAnchor = link.anchor;
      if (!link.samePage && link.target) {
        targetAnchor = (model.notes ?? []).find((n) => String(n.title).toLowerCase() === String(link.target).toLowerCase())?.anchor ?? link.anchor;
      }
      const asserted = relationOf(relations, note.anchor, targetAnchor);
      const assertText = asserted.id !== DEFAULT_RELATION ? ` — ${asserted.label.toLowerCase()}` : '';
      return {
        ghost: Boolean(resolved.ghost),
        text: (link.alias || (link.samePage
          ? `§ ${link.section || 'this page'}`
          : `${link.target}${link.section ? ` › ${link.section}` : ''}`)) + assertText,
        title: (resolved.ghost ? `Not written yet: ${link.target || link.section} — click to create it` : (resolved.path ?? '')) + assertText,
        open: () => {
          if (resolved.ghost) app.createFromGhost(link.target || link.section, resolved.suggestedPath);
          else app.openPath(resolved.path, { anchor: resolved.anchor, via: currentPath });
        },
      };
    });
  }

  /**
   * The node's "Link to" block, moved here from the card's foot: the links
   * already written in its prose (one click follows one), the picker that
   * writes another — another card, a group, or a brand-new note — and the
   * relationship it asserts. A locked node gains the bond without the prose,
   * exactly as linking always has.
   */
  function linkToItems(anchor) {
    const index = model.notes.findIndex((note) => note.anchor === anchor);
    const note = model.notes[index];
    if (!note) return [];
    const items = [];
    const rows = noteLinkRows(note);
    for (const row of rows) {
      items.push(el('button', {
        class: 'wb-menu-item',
        type: 'button',
        text: row.ghost ? `+ ${row.text}` : row.text,
        title: row.title,
        onclick: () => {
          closeMenu();
          row.open();
        },
      }));
    }
    if (!rows.length) items.push(el('span', { class: 'wb-menu-note', text: 'No links in this note’s prose yet' }));
    const kind = el('select', { class: 'wb-menu-select', 'aria-label': 'What the new link asserts' }, RELATION_KINDS.map(
      (candidate) => el('option', { value: candidate.id, text: candidate.label }),
    ));
    kind.value = linkKinds.get(index) ?? DEFAULT_RELATION;
    kind.addEventListener('change', () => linkKinds.set(index, kind.value));
    const target = el('select', { class: 'wb-menu-select', 'aria-label': 'Link this note to' }, [
      el('option', { value: '', text: 'Link to…' }),
      ...(model.notes ?? [])
        .filter((other) => other.anchor !== anchor)
        .map((other) => el('option', { value: other.anchor, text: other.title || other.anchor })),
      ...Object.values(groups ?? {})
        .map((group) => el('option', { value: groupEndpoint(group.id), text: `Group: ${group.name || 'Group'}` })),
    ]);
    items.push(el('div', { class: 'wb-menu-relationship' }, [kind, target, el('button', {
      class: 'wb-menu-item',
      type: 'button',
      text: 'Add link',
      onclick: () => {
        if (!target.value) return;
        closeMenu();
        linkNoteTo(anchor, target.value, kind.value);
      },
    })]));
    items.push(el('button', {
      class: 'wb-menu-item',
      type: 'button',
      text: '+ New linked note',
      title: 'Write a new note into this vein and link this one to it',
      onclick: () => {
        closeMenu();
        createLinkedNote(index);
      },
    }));
    return [submenuItem('Link to', items, rows.length ? `${rows.length} link${rows.length === 1 ? '' : 's'}` : '')];
  }

  /**
   * Link a note to another end from its menu: an existing card gains the prose
   * link (unless the source is locked) and the asserted relationship; a group
   * takes the relationship alone. A card that is already linked is not linked
   * twice — its relationship is re-asserted.
   */
  function linkNoteTo(anchor, target, kind) {
    if (!model || !target) return;
    const index = model.notes.findIndex((note) => note.anchor === anchor);
    if (index < 0) return;
    const live = model.notes[index];
    const label = RELATION_KINDS.find((candidate) => candidate.id === kind)?.label ?? kind;
    if (target.startsWith('group:')) {
      const group = groups[target.slice('group:'.length)];
      if (!group) return;
      step(() => {
        relations = app.setWorldRelation(currentPath, anchor, target, kind) ?? relations;
        drawEdges();
      }, `Relate “${live.title || 'note'}” to “${group.name || 'Group'}”: ${label}`);
      app.toast(`“${live.title || 'note'}” ${label.toLowerCase()} “${group.name || 'Group'}”`, 'ok', 1800);
      return;
    }
    const targetNote = model.notes.find((note) => note.anchor === target);
    if (!targetNote) return;
    const alreadyLinked = (live.links ?? []).some((link) => link.samePage && link.anchor === targetNote.anchor);
    // A locked source card keeps its prose untouched: the relationship still
    // lands as a canvas bond below, so locking never blocks links.
    if (!alreadyLinked && !isContentLocked(live.anchor)) {
      model = updateNote(model, index, { body: `${live.body}${live.body ? '\n\n' : ''}[[#${targetNote.title}]]` });
      commit();
      // The card shows the new link in its rendered prose and word count.
      build();
    }
    // The bond is the canvas's, the link above is the vein's: an undo here
    // restores the kind and leaves the prose to the vein's own undo.
    step(() => {
      relations = app.setWorldRelation(currentPath, model.notes[index].anchor, targetNote.anchor, kind) ?? relations;
      drawEdges();
    }, `Relate “${live.title || 'note'}” to “${targetNote.title}”: ${label}`);
    app.toast(`“${live.title || 'note'}” ${label.toLowerCase()} “${targetNote.title}”`, 'ok', 1800);
  }

  /** The connector currently drawn under a key, if it still exists. */
  function findConnector(key) {
    if (!model || !key) return null;
    return connectorList(model, groups, relations).find((edge) => connectorKey(edge) === key) ?? null;
  }

  function connectorKindLabel(edge) {
    if (edge.kind === 'contains') return 'Hierarchy';
    if (edge.kind === 'section') return 'Section link';
    if (edge.kind === 'mention') return 'Mention';
    if (edge.kind === 'group') return 'Group bond';
    return 'Canvas bond';
  }

  function selectConnectorEndpoint(endpoint) {
    if (!endpoint) return;
    if (endpoint.startsWith('group:')) {
      const group = groups[endpoint.slice('group:'.length)];
      setSelection(new Set(group ? effectiveMembers(group) : []));
    } else {
      setSelection(new Set([endpoint]));
    }
  }

  function setConnectorRelation(edge, kindId) {
    if (edge.kind === 'contains' || !currentPath) return;
    const kind = relationKind(kindId);
    if (!kind) return;
    step(() => {
      relations = app.setWorldRelation(currentPath, edge.from, edge.to, kind.id) ?? relations;
      drawEdges();
      build();
    }, `Relate “${endpointTitle(edge.from)}” to “${endpointTitle(edge.to)}”: ${kind.label}`);
    app.toast(`“${endpointTitle(edge.from)}” ${kind.label.toLowerCase()} “${endpointTitle(edge.to)}”`, 'ok', 1800);
  }

  function removeConnectorRelation(edge) {
    if (edge.kind === 'contains' || !currentPath) return;
    const key = relationKey(edge.from, edge.to);
    if (!(key in (relations ?? {}))) return;
    const current = relationOf(relations, edge.from, edge.to);
    step(() => {
      relations = app.removeWorldRelation(currentPath, edge.from, edge.to) ?? relations;
      drawEdges();
      build();
    }, `Remove “${endpointTitle(edge.from)}” ${current.label.toLowerCase()} “${endpointTitle(edge.to)}”`);
    announceBondRemoved(edge.from, edge.to, current.label);
  }

  /**
   * Say what removing a stated bond left behind. When the prose links the same
   * two notes, the wire is drawn from that markdown link and stays put — and a
   * silent click would read as one that did nothing, so it says so plainly,
   * and offers to take that link out too.
   */
  function announceBondRemoved(from, to, label) {
    if (!proseLinkBetween(model, from, to)) {
      app.toast(`Removed the “${label.toLowerCase()}” bond between “${endpointTitle(from)}” and “${endpointTitle(to)}”`, 'ok', 1800);
      return;
    }
    app.toast(
      `Removed the “${label.toLowerCase()}” bond — “${endpointTitle(from)}” and “${endpointTitle(to)}” are still joined by a markdown link in the prose, so the line stays.`,
      'info',
      6000,
      { label: 'Remove the link', onClick: () => unlinkBondProse(from, to) },
    );
  }

  /**
   * Take the markdown link between two cards out of the prose, keeping the
   * words the reader saw. That is a prose edit, not a canvas change: it
   * commits the way a title, body or tag edit does, so it takes no canvas undo
   * step and the vein's own undo brings the links back.
   */
  function unlinkBondProse(from, to) {
    if (!model) return;
    const { model: next, removed } = unlinkProseBetween(model, from, to);
    if (!removed) {
      app.toast(`No markdown link is left between “${endpointTitle(from)}” and “${endpointTitle(to)}”`, 'info', 2200);
      return;
    }
    model = next;
    commit();
    // The cards show the unlinked prose and their new word counts.
    build();
    app.toast(
      `Unlinked “${endpointTitle(from)}” and “${endpointTitle(to)}”${removed > 1 ? ` (${removed} links)` : ''} — the words stay, the line goes`,
      'ok',
      2600,
    );
  }

  function reverseConnectorRelation(edge) {
    if (edge.kind === 'contains' || !currentPath) return;
    const key = relationKey(edge.from, edge.to);
    const current = relationKind(relations?.[key]);
    const inverse = current?.inverse ? relationKind(current.inverse) : null;
    if (!current || !inverse) return;
    // The note explains the bond, not the direction it was written in.
    const note = bondNotes[key] ?? bondNotes[relationKey(edge.to, edge.from)] ?? '';
    step(() => {
      relations = app.setWorldRelation(currentPath, edge.to, edge.from, inverse.id) ?? relations;
      relations = app.removeWorldRelation(currentPath, edge.from, edge.to) ?? relations;
      bondNotes = app.setWorldBondNote(currentPath, edge.to, edge.from, note) ?? bondNotes;
      drawEdges();
      build();
    }, `Reverse “${endpointTitle(edge.from)}” ${current.label.toLowerCase()} “${endpointTitle(edge.to)}”`);
    app.toast(`Reversed: “${endpointTitle(edge.to)}” ${inverse.label.toLowerCase()} “${endpointTitle(edge.from)}”`, 'ok', 1800);
  }

  /**
   * The picked wires whose bond the canvas owns: canvas bonds and group
   * bonds. A prose link is drawn by the markdown and the outline spine by the
   * heading tree, so neither can be deleted from the record.
   */
  function deletableConnectorRows() {
    if (!model) return [];
    const rows = [];
    const seen = new Set();
    for (const edge of connectorList(model, groups, relations, bondNotes)) {
      if (!selectedEdges.has(connectorKey(edge))) continue;
      if (edge.kind !== 'bond' && edge.kind !== 'group') continue;
      const forward = relationKey(edge.from, edge.to);
      const reverse = relationKey(edge.to, edge.from);
      const stored = forward in relations ? forward : reverse in relations ? reverse : null;
      if (!stored || seen.has(stored)) continue;
      seen.add(stored);
      rows.push({ edge, stored });
    }
    return rows;
  }

  /**
   * Delete the picked relationship curves. One curve goes at once; more than
   * one asks first and names every bond it would take. The bonds and their
   * notes are one canvas step, so one undo restores all of them.
   */
  async function deleteSelectedConnectors() {
    if (!model || !currentPath || !selectedEdges.size) return;
    const picked = connectorList(model, groups, relations, bondNotes)
      .filter((edge) => selectedEdges.has(connectorKey(edge)));
    const rows = deletableConnectorRows();
    const skipped = picked.length - rows.length;
    if (!rows.length) {
      const outlineOnly = picked.every((edge) => edge.kind === 'contains');
      app.toast(outlineOnly
        ? 'The outline spine follows the heading tree — move or delete the card instead'
        : 'Prose links are drawn by the markdown — remove the link in the note instead', 'info', 3400);
      announce(outlineOnly ? 'Nothing to delete: the outline follows the heading tree' : 'Nothing to delete: those wires are prose links');
      return;
    }
    const labels = rows.map(({ edge }) => {
      const kind = relationKind(edge.relation) ?? relationOf(relations, edge.from, edge.to);
      return `“${endpointTitle(edge.from)}” ${kind.label.toLowerCase()} “${endpointTitle(edge.to)}”${edge.note ? ' — with its bond note' : ''}`;
    });
    if (rows.length > 1) {
      const confirmed = await askConfirm({
        title: `Delete ${rows.length} relationship curves?`,
        message: `Their bonds and bond notes leave the canvas. One undo restores every one.${skipped ? ` ${skipped} picked wire${skipped === 1 ? ' is' : 's are'} drawn by the prose or the outline and ${skipped === 1 ? 'stays' : 'stay'}.` : ''}`,
        confirmLabel: `Delete ${rows.length}`,
        items: labels,
      });
      if (!confirmed) {
        announce('Delete cancelled');
        return;
      }
    }
    const pairs = rows.map(({ edge }) => ({ from: edge.from, to: edge.to }));
    let removed = 0;
    step(() => {
      const next = removeBonds(relations, bondNotes, pairs);
      if (!next.removed) return;
      const saved = app.saveWorldBonds(currentPath, next.relations, next.bondNotes);
      relations = saved?.relations ?? next.relations;
      bondNotes = saved?.bondNotes ?? next.bondNotes;
      removed = next.removed;
      selectedEdges = new Set();
      isolatedAnchors = null;
      syncConnectorUi();
      syncSearchUi();
      drawEdges();
      build();
    }, `Delete ${rows.length} relationship curve${rows.length === 1 ? '' : 's'}`);
    if (!removed) {
      app.toast('Those bonds were already gone', 'info', 2000);
      return;
    }
    const message = `Deleted ${removed} relationship curve${removed === 1 ? '' : 's'}${skipped ? ` — ${skipped} prose or outline wire${skipped === 1 ? '' : 's'} left alone` : ''}`;
    app.toast(message, 'ok', 2400);
    announce(message);
  }

  /**
   * Move one end of a canvas or group bond onto another card or group, from
   * the connector menu's Retarget submenu. The bond keeps its kind, direction
   * and note, its routing override follows it, and the whole change is one
   * undo step.
   */
  function retargetConnector(edge, end, target) {
    if (!model || !currentPath || !edge || !target) return;
    if (end !== 'from' && end !== 'to') return;
    const moving = end === 'from' ? edge.from : edge.to;
    const fixed = end === 'from' ? edge.to : edge.from;
    if (target === moving) return;
    if (target === fixed) {
      app.toast('A curve needs two different ends', 'warn', 2200);
      return;
    }
    if (relationKey(fixed, target) in relations || relationKey(target, fixed) in relations) {
      app.toast(
        `“${endpointTitle(fixed)}” and “${endpointTitle(target)}” already have an asserted relationship — delete it first to retarget this curve`,
        'info',
        3600,
      );
      return;
    }
    if (!fixed.startsWith('group:') && !target.startsWith('group:') && proseLinkBetween(model, fixed, target)) {
      app.toast(
        `“${endpointTitle(fixed)}” and “${endpointTitle(target)}” already share a markdown link — its relationship belongs on that wire`,
        'info',
        3400,
      );
      return;
    }
    const oldKey = connectorKey(edge);
    let nextKey = oldKey;
    let moved = null;
    step(() => {
      moved = retargetBond(relations, bondNotes, edge.from, edge.to, end, target);
      if (!moved) return;
      const saved = app.saveWorldBonds(currentPath, moved.relations, moved.bondNotes);
      relations = saved?.relations ?? moved.relations;
      bondNotes = saved?.bondNotes ?? moved.bondNotes;
      nextKey = `${edge.kind}:${moved.from}->${moved.to}`;
      // A curve's own elbow, arrow and cut choices belong to the curve, so
      // they move with its end rather than staying on a line that is gone.
      const edges = { ...(routing.edges ?? {}) };
      if (edges[oldKey]) {
        edges[nextKey] = edges[oldKey];
        delete edges[oldKey];
        routing = normalizeRouting({ ...routing, edges });
        app.saveWorldRouting?.(currentPath, routing);
      }
      selectedEdges = new Set([nextKey]);
      syncConnectorUi();
      drawEdges();
      build();
    }, `Retarget “${endpointTitle(moving)}” to “${endpointTitle(target)}”`);
    if (!moved) {
      app.toast('That curve could not be retargeted — its new pair already has a bond', 'warn', 2800);
      return;
    }
    const message = `Retargeted the ${end === 'from' ? 'start' : 'end'}: “${endpointTitle(moving)}” → “${endpointTitle(target)}”`;
    app.toast(message, 'ok', 2400);
    announce(message);
  }

  /**
   * The picker behind Retarget: every other card and group, in canvas order,
   * leaving out any target that already carries a bond or prose link with the
   * end that stays. Choosing one moves the curve's end in one undoable step.
   */
  function openRetargetPicker(edge, end) {
    if (!model || !currentPath || !edge) return;
    if (edge.kind !== 'bond' && edge.kind !== 'group') {
      app.toast(edge.kind === 'contains'
        ? 'The outline spine follows the heading tree — move the card instead'
        : 'A prose wire follows its markdown link — edit the link in the note instead', 'info', 3400);
      return;
    }
    const moving = end === 'from' ? edge.from : edge.to;
    const fixed = end === 'from' ? edge.to : edge.from;
    const movingLabel = end === 'from' ? 'start' : 'end';
    const notes = model.notes ?? [];
    const bonded = (anchor) => relationKey(fixed, anchor) in relations || relationKey(anchor, fixed) in relations;
    const proseBound = (anchor) => !fixed.startsWith('group:')
      && !anchor.startsWith('group:')
      && Boolean(proseLinkBetween(model, fixed, anchor));
    const cards = readingOrder(notes
      .map((note, index) => ({ key: note.anchor, ...rectOf(index) }))
      .filter((entry) => entry.key !== moving
        && entry.key !== fixed
        && !isGroupHidden(entry.key)
        && !bonded(entry.key)
        && !proseBound(entry.key)))
      .map((anchor) => ({
        anchor,
        title: noteTitle(anchor),
        type: nodeTypeOf(nodeTypes, anchor).label,
        section: 'Cards',
      }));
    const groupRows = readingOrder(Object.values(groups ?? {})
      .filter((group) => !hasCollapsedAncestor(group.id)
        && groupEndpoint(group.id) !== fixed
        && groupEndpoint(group.id) !== moving
        && !bonded(groupEndpoint(group.id)))
      .map((group) => {
        const rect = groupDisplayRect(group);
        return rect ? { key: group.id, x: rect.x, y: rect.y } : null;
      })
      .filter(Boolean))
      .map((id) => ({
        anchor: groupEndpoint(id),
        title: groups[id]?.name || 'Group',
        type: 'Group',
        section: 'Groups',
      }));
    const targets = [...cards, ...groupRows];
    const movingName = `“${endpointTitle(moving)}”`;
    const fixedName = `“${endpointTitle(fixed)}”`;
    const squash = (value) => String(value).toLowerCase().replace(/[^a-z0-9]/g, '');
    const anchorBox = menuEl?.getBoundingClientRect() ?? null;
    closeMenu({ returnFocus: false });
    const picker = filteredPicker({
      searchClass: 'wb-forge-search wb-relate-search',
      searchLabel: `Move the ${movingLabel} of the curve from ${movingName} to which card?`,
      placeholder: 'Find a card or group…',
      listClass: 'wb-relate-list',
      listId: 'wb-retarget-listbox',
      listLabel: 'Retarget targets in canvas order',
      sectionClass: 'wb-relate-section',
      emptyClass: 'wb-relate-empty',
      emptyText: 'No card matches that.',
      rowsFor: (query) => {
        const terms = query.trim().toLowerCase().split(/\s+/).map(squash).filter(Boolean);
        return targets.filter((row) => {
          if (!terms.length) return true;
          const text = squash(`${row.title} ${row.type} ${row.anchor}`);
          return terms.every((term) => text.includes(term));
        });
      },
      rowClass: () => 'wb-relate-row',
      optionId: (row, index) => `wb-retarget-option-${index}`,
      rowAttrs: (row) => ({
        title: `Move this curve’s ${movingLabel} from ${movingName} to “${row.title}”`,
        dataset: { target: row.anchor },
      }),
      rowContents: (row, index) => [
        el('span', { class: 'wb-relate-number', 'aria-hidden': 'true', text: index < 9 ? String(index + 1) : '' }),
        el('span', { class: 'wb-relate-name', text: row.title }),
        el('span', { class: 'wb-relate-type', text: row.type }),
      ],
      onChoose: (row) => {
        closeMenu({ returnFocus: false });
        retargetConnector(edge, end, row.anchor);
      },
    });
    const panel = el('div', {
      class: 'wb-menu wb-relate',
      role: 'dialog',
      'aria-label': `Retarget the ${movingLabel} of the curve from ${movingName}`,
    }, [
      el('div', { class: 'wb-relate-head' }, [
        el('div', { class: 'wb-menu-label', text: `Move the ${movingLabel} from ${movingName}` }),
        el('span', { class: 'wb-relate-step', text: `The other end stays ${fixedName}` }),
      ]),
      picker.search,
      picker.list,
      el('div', { class: 'wb-relate-hint' }, [
        el('span', { text: 'Enter chooses' }),
        el('span', { text: '1–9 picks' }),
        el('span', { text: '↑↓ move' }),
        el('span', { text: 'Esc cancels' }),
      ]),
    ]);
    menuEl = panel;
    panel._cancelAnnounce = 'Retarget cancelled';
    document.body.append(panel);
    panel.style.maxHeight = `${Math.max(240, Math.min(520, window.innerHeight - 24))}px`;
    picker.refresh();
    const box = stage.getBoundingClientRect();
    const atX = anchorBox ? anchorBox.right + 8 : box.left + 24;
    const atY = anchorBox ? anchorBox.top : box.top + 24;
    panel.style.left = `${Math.max(8, Math.min(atX, window.innerWidth - panel.offsetWidth - 8))}px`;
    panel.style.top = `${Math.max(8, Math.min(atY, window.innerHeight - panel.offsetHeight - 8))}px`;
    document.addEventListener('pointerdown', dismissMenu, true);
    document.addEventListener('keydown', escapeMenu, true);
    focusMenuStart(panel);
    announce(`Move the ${movingLabel} of this curve to which card? ${targets.length} targets, in canvas order.`);
  }

  /** Set one routing preference on every selected connector, or clear it. */
  function setSelectedConnectorRouting(kind, value) {
    if (!currentPath || !selectedEdges.size) return;
    const keys = [...selectedEdges];
    const edges = { ...(routing.edges ?? {}) };
    for (const key of keys) {
      if (value === null) {
        const next = { ...(edges[key] ?? {}) };
        delete next[kind];
        if (Object.keys(next).length) edges[key] = next;
        else delete edges[key];
      } else {
        edges[key] = { ...(edges[key] ?? {}), [kind]: value };
      }
    }
    routing = normalizeRouting({ ...routing, edges });
    app.saveWorldRouting?.(currentPath, routing);
    drawEdges();
  }

  /**
   * Store one bond's note as an undoable step. The note is keyed by the pair,
   * so it reads back from either end of the wire, and an empty text removes it.
   */
  function setBondNote(edge, text) {
    if (!currentPath || !edge?.from || !edge.to) return;
    const from = edge.from;
    const to = edge.to;
    const kind = relationKind(edge.relation);
    const what = kind
      ? `“${endpointTitle(from)}” ${kind.label.toLowerCase()} “${endpointTitle(to)}”`
      : `“${endpointTitle(from)}” → “${endpointTitle(to)}”`;
    const clean = String(text ?? '').trim();
    step(() => {
      bondNotes = app.setWorldBondNote(currentPath, from, to, clean) ?? bondNotes;
      drawEdges();
      build();
    }, clean ? `Bond note on ${what}` : `Remove bond note from ${what}`);
    app.toast(clean ? 'Bond note saved' : 'Bond note removed', 'ok', 1600);
  }

  /**
   * The note for one bond: a sentence or a source citation, kept with the bond
   * and read in the inspector, the wire's tooltip and canvas search. The box is
   * a menu panel, so Escape and an outside click close it like any other.
   */
  function openBondNoteEditor(edge, origin = null) {
    if (!currentPath || !edge?.from || !edge.to) return;
    const anchor = origin?.getBoundingClientRect?.() ?? menuEl?.getBoundingClientRect() ?? null;
    closeMenu({ returnFocus: false });
    const key = relationKey(edge.from, edge.to);
    const existing = bondNotes[key] ?? bondNotes[relationKey(edge.to, edge.from)] ?? '';
    const relation = relationKind(edge.relation);
    const label = `${endpointTitle(edge.from)} ${relation ? relation.label.toLowerCase() : '→'} ${endpointTitle(edge.to)}`;
    const field = el('textarea', {
      class: 'wb-bond-note-field',
      rows: '3',
      maxlength: String(BOND_NOTE_MAX),
      spellcheck: 'true',
      'aria-label': `Bond note for ${label}`,
      placeholder: 'Why this bond holds — a sentence, or where it comes from.',
      onkeydown: (event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
          event.preventDefault();
          save();
        }
      },
    });
    field.value = existing;
    function save() {
      const text = field.value.trim();
      closeMenu({ returnFocus: false });
      setBondNote(edge, text);
    }
    const panel = el('div', {
      class: 'wb-menu wb-bond-note',
      role: 'dialog',
      'aria-label': `Bond note for ${label}`,
    }, [
      el('div', { class: 'wb-menu-label', text: label }),
      el('span', { class: 'wb-menu-note', text: 'Kept with the bond — Ctrl+Enter saves.' }),
      field,
      el('div', { class: 'wb-bond-note-actions' }, [
        el('button', { class: 'wb-menu-item wb-bond-note-save', type: 'button', text: 'Save note', onclick: save }),
        existing ? el('button', {
          class: 'wb-menu-item',
          type: 'button',
          text: 'Remove',
          onclick: () => {
            closeMenu({ returnFocus: false });
            setBondNote(edge, '');
          },
        }) : null,
        el('button', { class: 'wb-menu-item', type: 'button', text: 'Cancel', onclick: () => closeMenu({ returnFocus: true }) }),
      ]),
    ]);
    menuEl = panel;
    document.body.append(panel);
    panel.style.left = `${Math.max(8, Math.min(anchor?.left ?? 8, window.innerWidth - panel.offsetWidth - 8))}px`;
    panel.style.top = `${Math.max(8, Math.min(anchor?.top ?? 8, window.innerHeight - panel.offsetHeight - 8))}px`;
    document.addEventListener('pointerdown', dismissMenu, true);
    document.addEventListener('keydown', escapeMenu, true);
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  }

  /**
   * The right-click menu for one connector: its relationship, its curve and
   * arrowhead, and the cards it touches. Routing controls follow the current
   * connector selection; relationship controls act on this connector only.
   */
  function connectorMenuItems(edge) {
    const key = connectorKey(edge);
    if (!selectedEdges.has(key)) {
      selectedEdges = new Set([key]);
      syncConnectorUi();
      drawEdges();
    }
    const items = [];
    const fromTitle = endpointTitle(edge.from);
    const toTitle = endpointTitle(edge.to);
    items.push(el('span', {
      class: 'wb-menu-label',
      text: `${fromTitle} → ${toTitle} · ${connectorKindLabel(edge)}`,
    }));

    if (edge.kind !== 'contains') {
      const current = edge.relation ? relationKind(edge.relation) : relationOf(relations, edge.from, edge.to);
      const relationshipItems = [];
      for (const kind of RELATION_KINDS) {
        relationshipItems.push(el('button', {
          class: `wb-menu-item wb-submenu-choice${current?.id === kind.id ? ' is-current' : ''}`,
          type: 'button',
          'aria-current': current?.id === kind.id ? 'true' : undefined,
          title: `Assert “${fromTitle}” ${kind.label.toLowerCase()} “${toTitle}”`,
          onclick: () => { setConnectorRelation(edge, kind.id); closeMenu(); },
        }, [
          el('span', { class: 'wb-submenu-choice-label', text: kind.label }),
          el('span', { class: 'wb-menu-check', 'aria-hidden': 'true', text: current?.id === kind.id ? '✓' : '' }),
        ]));
      }
      relationshipItems.push(el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Cycle relationship',
        title: 'Step this relationship to the next kind in the strength scale',
        onclick: () => { cycleRelation(edge); closeMenu(); },
      }));
      const relationKeyValue = relationKey(edge.from, edge.to);
      const stored = relationKeyValue in (relations ?? {});
      const inverse = current?.inverse ? relationKind(current.inverse) : null;
      if (stored && inverse) {
        relationshipItems.push(el('button', {
          class: 'wb-menu-item', type: 'button', text: 'Reverse relationship',
          title: `Assert “${toTitle}” ${inverse.label.toLowerCase()} “${fromTitle}” instead`,
          onclick: () => { reverseConnectorRelation(edge); closeMenu(); },
        }));
      }
      const removeButton = el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Remove asserted relationship',
        title: edge.kind === 'section' || edge.kind === 'mention'
          ? 'Drop the asserted kind — the prose link itself stays'
          : 'Delete this bond',
        disabled: stored ? undefined : true,
        onclick: () => { removeConnectorRelation(edge); closeMenu(); },
      });
      relationshipItems.push(removeButton);
      items.push(submenuItem('Relationship', relationshipItems, current?.label ?? 'Associate'));
      const bondKey = relationKey(edge.from, edge.to);
      const note = bondNotes[bondKey] ?? bondNotes[relationKey(edge.to, edge.from)] ?? '';
      if (note) items.push(el('span', { class: 'wb-menu-note wb-bond-note-text', text: `“${note}”` }));
      items.push(el('button', {
        class: 'wb-menu-item',
        type: 'button',
        text: note ? 'Edit bond note…' : 'Bond note…',
        title: 'Why this bond holds — a sentence or a source citation, read in the inspector, the wire tooltip and searches',
        onclick: () => openBondNoteEditor(edge),
      }));
    }

    // A canvas or group bond's ends are the canvas's to move. A prose wire's
    // ends are written in the note and an outline wire's in the heading tree,
    // so the submenu explains that rather than offering a change it cannot make.
    const retargetable = edge.kind === 'bond' || edge.kind === 'group';
    const retargetItems = [
      el('button', {
        class: 'wb-menu-item', type: 'button', text: `Start — “${fromTitle}”`,
        title: `Move this curve’s start from “${fromTitle}” to another card or group`,
        onclick: () => openRetargetPicker(edge, 'from'),
      }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: `End — “${toTitle}”`,
        title: `Move this curve’s end from “${toTitle}” to another card or group`,
        onclick: () => openRetargetPicker(edge, 'to'),
      }),
    ];
    const retargetTrigger = submenuItem('Retarget', retargetItems, retargetable ? '' : (edge.kind === 'contains' ? 'Outline' : 'Prose'));
    if (!retargetable) {
      disableSubmenu(retargetTrigger, edge.kind === 'contains'
        ? 'The outline spine follows the heading tree — move the card instead'
        : 'A prose wire follows its markdown link — edit the link instead');
    }
    items.push(retargetTrigger);

    const deletable = deletableConnectorRows();
    items.push(el('button', {
      class: 'wb-menu-item', type: 'button',
      text: deletable.length > 1 ? `Delete ${deletable.length} relationship curves` : 'Delete relationship curve',
      title: deletable.length
        ? (deletable.length > 1
          ? 'Remove the picked bonds and their notes — one undo restores them all'
          : 'Remove this bond and its note — one undo restores it')
        : edge.kind === 'contains'
          ? 'The outline spine follows the heading tree — move or delete the card instead'
          : 'Prose links are drawn by the markdown — remove the link in the note instead',
      disabled: deletable.length ? undefined : true,
      onclick: () => { closeMenu(); void deleteSelectedConnectors(); },
    }));

    const eff = effectiveRouting(routing, key);
    const selectedCount = selectedEdges.size;
    const selectedSuffix = selectedCount > 1 ? ` (${selectedCount} selected)` : '';
    const curveItems = [];
    curveItems.push(el('button', {
      class: `wb-menu-item${eff.elbow ? ' is-current' : ''}`, type: 'button', text: 'Elbow curve',
      title: 'Route as right-angle elbows',
      onclick: () => { setSelectedConnectorRouting('elbow', true); closeMenu(); },
    }));
    curveItems.push(el('button', {
      class: `wb-menu-item${!eff.elbow ? ' is-current' : ''}`, type: 'button', text: 'Smooth curve',
      title: 'Route as a smooth bezier curve',
      onclick: () => { setSelectedConnectorRouting('elbow', false); closeMenu(); },
    }));
    curveItems.push(el('button', {
      class: `wb-menu-item${eff.arrows ? ' is-current' : ''}`, type: 'button', text: eff.arrows ? 'Hide arrowhead' : 'Show arrowhead',
      title: 'Toggle the arrowhead on the selected connectors',
      onclick: () => { setSelectedConnectorRouting('arrows', !eff.arrows); closeMenu(); },
    }));
    curveItems.push(el('button', {
      class: `wb-menu-item${eff.cut ? ' is-current' : ''}`, type: 'button',
      text: eff.cut ? 'Draw long wires full length' : 'Cut off long wires',
      title: eff.cut
        ? 'Draw this connector whole, however far its ends are apart'
        : 'When its ends are far apart, draw only part of this connector and end it in a diamond that flies to the other card',
      onclick: () => { setSelectedConnectorRouting('cut', !eff.cut); closeMenu(); },
    }));
    curveItems.push(el('button', {
      class: 'wb-menu-item', type: 'button', text: 'Use vein default routing',
      title: 'Drop this connector’s routing override and follow the vein-wide Elbow/Arrows settings',
      onclick: () => {
        setSelectedConnectorRouting('elbow', null);
        setSelectedConnectorRouting('arrows', null);
        closeMenu();
      },
    }));
    items.push(submenuItem(`Curve${selectedSuffix}`, curveItems));

    const pathItems = [];
    pathItems.push(el('button', {
      class: 'wb-menu-item', type: 'button', text: `Select “${fromTitle}”`,
      onclick: () => { selectConnectorEndpoint(edge.from); closeMenu(); },
    }));
    pathItems.push(el('button', {
      class: 'wb-menu-item', type: 'button', text: `Select “${toTitle}”`,
      onclick: () => { selectConnectorEndpoint(edge.to); closeMenu(); },
    }));
    pathItems.push(el('button', {
      class: 'wb-menu-item', type: 'button', text: 'Select both ends',
      onclick: () => {
        const endpoints = [];
        for (const endpoint of [edge.from, edge.to]) {
          if (endpoint.startsWith('group:')) {
            const group = groups[endpoint.slice('group:'.length)];
            if (group) endpoints.push(...effectiveMembers(group));
          } else {
            endpoints.push(endpoint);
          }
        }
        setSelection(new Set(endpoints));
        closeMenu();
      },
    }));
    pathItems.push(el('button', {
      class: 'wb-menu-item', type: 'button', text: 'Trace upstream',
      title: 'Select every card that feeds into the selected connectors',
      onclick: () => { traceSelectedConnectors('upstream'); closeMenu(); },
    }));
    pathItems.push(el('button', {
      class: 'wb-menu-item', type: 'button', text: 'Trace downstream',
      title: 'Select every card the selected connectors lead to',
      onclick: () => { traceSelectedConnectors('downstream'); closeMenu(); },
    }));
    pathItems.push(el('button', {
      class: 'wb-menu-item', type: 'button', text: 'Select all connectors',
      title: 'Select every connector on this canvas',
      onclick: () => {
        selectedEdges = new Set(connectorList(model, groups, relations).map(connectorKey));
        syncConnectorUi();
        drawEdges();
        closeMenu();
      },
    }));
    items.push(submenuItem('Ends & Paths', pathItems));
    return items;
  }

  // A context-menu press focuses the field under it before the browser fires
  // contextmenu, so by then document.activeElement cannot say whether the
  // writer was already editing that field. macOS Ctrl+click arrives as a left
  // pointerdown, so remember it alongside a normal right-press.
  let contextMenuPressSeen = false;
  let contextMenuPressField = null;
  stage.addEventListener('pointerdown', (event) => {
    const contextMenuPress = event.button === 2 || (event.button === 0 && event.ctrlKey);
    if (!contextMenuPress) {
      contextMenuPressSeen = false;
      contextMenuPressField = null;
      return;
    }
    contextMenuPressSeen = true;
    const field = event.target.closest?.('input, textarea');
    contextMenuPressField = field && field === document.activeElement ? field : null;
  }, true);

  /**
   * The canvas's own menu, for a right-click on empty canvas with nothing under
   * the pointer and nothing selected. Cards, groups, wires and annotations all
   * have their own menus, so what is left is the vein as a whole: something to
   * add at the pointer, a selection, the camera framings that answer “where is
   * everything?”, and the two history steps. Each one closes the menu first, so
   * a command never leaves a panel floating over the result it changed.
   */
  function canvasMenuItems(event) {
    const rect = stage.getBoundingClientRect();
    const point = {
      x: (event.clientX - rect.left - view.x) / view.s,
      y: (event.clientY - rect.top - view.y) / view.s,
    };
    const notes = model?.notes ?? [];
    const stack = historyFor(currentPath);
    const undoName = stack.past[stack.past.length - 1]?.name;
    const redoName = stack.future[stack.future.length - 1]?.name;
    const atDetail = Math.abs(view.s - 1) < 0.005;
    return [
      el('span', { class: 'wb-menu-label', text: 'Canvas' }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: 'New note',
        title: 'Add a note to this vein — a card per heading, written into the markdown for you',
        onclick: () => { closeMenu(); addNewNote(); },
      }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: 'New annotation here',
        title: 'Drop a margin note at this point, free of every heading',
        onclick: () => {
          closeMenu();
          addAnnotation({ x: point.x - ANNOTATION_W / 2, y: point.y - ANNOTATION_H / 2 });
        },
      }),
      el('button', {
        class: 'wb-menu-item', type: 'button',
        text: notes.length ? `Select all ${notes.length} cards` : 'Select all cards',
        title: 'Select every card on this canvas',
        disabled: notes.length === 0,
        onclick: () => { closeMenu(); setSelection(notes.map((note) => note.anchor)); },
      }),
      el('span', { class: 'wb-menu-label', text: 'Camera' }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Fit every card',
        title: 'Zoom to fit every card on screen — no more hunting for edges off-screen',
        onclick: () => { closeMenu(); zoomToFit(); },
      }),
      el('button', {
        class: 'wb-menu-item', type: 'button', text: atDetail ? 'Already at 100%' : 'Back to 100%',
        title: 'Return the camera to full size, keeping the middle of the view still',
        disabled: atDetail,
        onclick: () => { closeMenu(); zoomToScale(1); },
      }),
      el('button', {
        class: 'wb-menu-item', type: 'button',
        text: overviewFolded ? 'Restore the folds from before Overview' : 'Overview — fold every card, then fit',
        title: overviewFolded
          ? 'Restore the folding state from before Overview'
          : 'Fold every card and link section, then zoom to fit',
        onclick: () => { closeMenu(); overview(); },
      }),
      el('span', { class: 'wb-menu-label', text: 'History' }),
      el('button', {
        class: 'wb-menu-item', type: 'button',
        text: undoName ? `Undo ${undoName}` : 'Nothing to undo',
        title: undoName ? `Undo: ${undoName} (Ctrl+Z)` : 'Nothing to undo on this canvas',
        disabled: !undoName,
        onclick: () => { closeMenu(); undoCanvas(); },
      }),
      el('button', {
        class: 'wb-menu-item', type: 'button',
        text: redoName ? `Redo ${redoName}` : 'Nothing to redo',
        title: redoName ? `Redo: ${redoName} (Ctrl+Shift+Z)` : 'Nothing to redo on this canvas',
        disabled: !redoName,
        onclick: () => { closeMenu(); redoCanvas(); },
      }),
    ];
  }

  /**
   * The right-click menu: a selection groups, a grouped node recolors, and
   * every node relates itself. A field the writer was already editing keeps
   * its browser menu — cut, copy, paste and the spellchecker's menu belong to
   * the edit — and a dropdown keeps its own. A field the right-press merely
   * focused is still the node's menu: the head is mostly its title input, and
   * treating that as an edit swallowed the node's menu entirely.
   */
  function openMenu(event) {
    // The press that led here, if any: a keyboard menu key has no pointerdown
    // and keeps the old activeElement rule.
    const pressed = contextMenuPressSeen;
    const pressedField = contextMenuPressField;
    contextMenuPressSeen = false;
    contextMenuPressField = null;
    if (event.target.closest?.('select')) return;
    const field = event.target.closest?.('input, textarea');
    const editing = pressed ? field === pressedField : field === document.activeElement;
    if (field && editing) return;
    closeMenu();
    if (!model) return;
    const edgeEl = event.target.closest?.('[data-edge-key]');
    if (edgeEl) {
      const edge = findConnector(edgeEl.getAttribute('data-edge-key'));
      if (edge) {
        event.preventDefault();
        showMenu(event, connectorMenuItems(edge));
        return;
      }
    }
    const cardEl = event.target.closest?.('.wb-card');
    const anchor = cardEl ? model.notes[Number(cardEl.dataset.note)]?.anchor : null;
    // Right-clicking the handle or name reaches the same menu as a member.
    const marked = event.target.closest?.('[data-group-id]')?.getAttribute('data-group-id');
    const group = (anchor ? groupOf(anchor) : null) ?? (marked ? groups[marked] ?? null : null);
    // A lone card still has membership to offer, so a card is worth a menu.
    // With nothing under the pointer and nothing selected, the canvas itself
    // is the target: its own menu acts on the whole vein.
    if (!selected.size && !group && !anchor) {
      event.preventDefault();
      showMenu(event, canvasMenuItems(event));
      return;
    }
    event.preventDefault();
    const items = [];
    // One relationship block: a card's own bonds beside its group's when it
    // has one, so a grouped card's menu is one control, not two blocks with
    // identical pickers. The pickers assert for the thing it opened on.
    if (anchor && group) {
      items.push(...relationshipItems([anchor, groupEndpoint(group.id)], 'Relate this note'));
    } else if (anchor) {
      items.push(...relationshipItems(anchor, 'Relate this note'));
    } else if (group) {
      items.push(...relationshipItems(groupEndpoint(group.id), 'Relate this group'));
    }
    if (anchor) {
      items.push(...linkToItems(anchor));
      const anchorLocked = isContentLocked(anchor);
      const lockNote = isNodeLocked(anchor) && !isAnchorLocked(anchor)
        ? 'This node’s content is locked — unlock it to change it'
        : 'Locked group contents cannot be recoloured';
      const lockedContentNote = isNodeLocked(anchor) && !isAnchorLocked(anchor)
        ? 'This node’s content is locked — unlock it to change it'
        : 'Locked group contents cannot be changed';
      const colorItems = [el('div', { class: 'wb-menu-swatches' }, GROUP_COLORS.map((color) => el('button', {
        class: `wb-menu-swatch${nodeColors[anchor] === color ? ' is-current' : ''}`,
        type: 'button',
        style: `background:${color}`,
        'aria-label': `Node colour ${color}`,
        disabled: anchorLocked ? true : undefined,
        title: anchorLocked ? lockNote : undefined,
        onclick: () => setNodeColor(anchor, color),
      })))];
      if (nodeColors[anchor]) {
        colorItems.push(el('button', {
          class: 'wb-menu-item', type: 'button', text: 'Use the type colour',
          title: anchorLocked ? 'Locked group contents cannot be recoloured' : 'Drop this node’s custom colour, back to its type’s',
          disabled: anchorLocked ? true : undefined,
          onclick: () => setNodeColor(anchor, null),
        }));
      }
      const colorMenu = submenuItem('Node colour', colorItems, nodeColors[anchor] ? 'Custom' : 'Type colour');
      items.push(anchorLocked ? disableSubmenu(colorMenu, lockNote) : colorMenu);
      const imageItems = [el('button', {
        class: 'wb-menu-item', type: 'button',
        text: nodeImages[anchor] ? 'Replace image…' : 'Add image…',
        title: anchorLocked ? 'Locked group contents cannot change image' : 'Use an image file as this node’s icon — stored with the vein, drawn in its head',
        disabled: anchorLocked ? true : undefined,
        onclick: () => pickNodeImage(anchor),
      })];
      if (nodeImages[anchor]) {
        imageItems.push(el('button', {
          class: 'wb-menu-item', type: 'button', text: 'Remove image',
          title: anchorLocked ? 'Locked group contents cannot change image' : 'Take this node’s image back off',
          disabled: anchorLocked ? true : undefined,
          onclick: () => setNodeImage(anchor, null),
        }));
      }
      const imageMenu = submenuItem('Node image', imageItems, nodeImages[anchor] ? 'Set' : '');
      items.push(anchorLocked ? disableSubmenu(imageMenu, lockedContentNote) : imageMenu);
      const attachmentMenu = submenuItem('Attachments', [el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Attach file…',
        title: anchorLocked ? lockNote : 'Copy a file into this vault and attach it to this node',
        disabled: anchorLocked ? true : undefined,
        onclick: () => attachFileToNode(anchor),
      }), el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Add web URL…',
        title: anchorLocked ? lockNote : 'Attach an http(s) address to this node',
        disabled: anchorLocked ? true : undefined,
        onclick: () => addNodeUrl(anchor),
      })]);
      items.push(anchorLocked ? disableSubmenu(attachmentMenu, lockedContentNote) : attachmentMenu);
      const cardIndex = model.notes.findIndex((note) => note.anchor === anchor);
      items.push(el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Rename node',
        title: anchorLocked ? 'Locked group contents cannot be renamed' : 'Edit this note’s title in place',
        disabled: anchorLocked ? true : undefined,
        onclick: () => {
          closeMenu();
          const input = cardEls[cardIndex]?.querySelector('.wb-card-title');
          if (!input) return;
          input.focus();
          input.select();
        },
      }));
      const copyTargets = selected.has(anchor) && selected.size > 1 ? [...selected] : [anchor];
      const copyable = copyTargets.filter((target) => model.notes.some((note) => note.anchor === target));
      items.push(el('button', {
        class: 'wb-menu-item', type: 'button',
        text: copyable.length > 1 ? `Duplicate ${copyable.length} cards` : 'Duplicate',
        title: copyable.length > 1
          ? `Copy ${copyable.length} cards beside their originals — each copy’s title gains “(copy)”`
          : 'Copy this card beside it — the copy’s title gains “(copy)”, with its prose, type, fields, colour, image and size',
        onclick: () => { closeMenu(); duplicateNotes(copyable); },
      }));
      if (cardIndex >= 0) {
        const outlineMenu = submenuItem('Outline', outlineMenuItems(cardIndex), `Level ${model.notes[cardIndex].level}`);
        items.push(anchorLocked ? disableSubmenu(outlineMenu, lockedContentNote) : outlineMenu);
      }
      const modeItems = [];
      for (const [label, mode] of [['Full card', 'full'], ['Compact card', 'compact'], ['Card thumbnail', 'thumbnail']]) {
        modeItems.push(el('button', {
          class: `wb-menu-item${cardModeOf(anchor) === mode ? ' is-current' : ''}`,
          type: 'button',
          text: label,
          title: mode === 'full' ? 'The whole node — prose, fields and links' : mode === 'compact' ? 'Title, type, link and word counts only' : 'Just the node’s image (or its initial)',
          onclick: () => { setCardMode(anchor, mode); closeMenu(); },
        }));
      }
      items.push(submenuItem('Card mode', modeItems, { full: 'Full card', compact: 'Compact card', thumbnail: 'Thumbnail' }[cardModeOf(anchor)] ?? ''));
      const heightItems = [];
      for (const [label, size, hint] of [
        ['Fit to content', 'content', 'Grow this card to its prose — the whole note shows, no scrolling'],
        ['Fixed height', 'fixed', 'Keep the standard card box; its prose scrolls'],
      ]) {
        heightItems.push(el('button', {
          class: `wb-menu-item${cardSizeOf(anchor) === size ? ' is-current' : ''}`,
          type: 'button',
          text: label,
          title: cardModeOf(anchor) === 'full' ? hint : `${hint} — full cards only`,
          onclick: () => { setCardSize(anchor, size); closeMenu(); },
        }));
      }
      items.push(submenuItem('Card height', heightItems, cardSizeOf(anchor) === 'content' ? 'Fit to content' : 'Fixed height'));
      const orderTargets = selected.size ? [...selected] : [anchor];
      const orderSubject = orderTargets.length === 1
        ? `“${noteTitle(orderTargets[0])}”`
        : `${orderTargets.length} selected cards`;
      items.push(submenuItem('Order', [
        el('button', {
          class: 'wb-menu-item', type: 'button', text: 'Bring to Front',
          title: `Put ${orderSubject} above every other card`,
          onclick: () => { closeMenu(); reorderCards(orderTargets, 'front'); },
        }),
        el('button', {
          class: 'wb-menu-item', type: 'button', text: 'Send to Back',
          title: `Put ${orderSubject} behind every other card`,
          onclick: () => { closeMenu(); reorderCards(orderTargets, 'back'); },
        }),
        el('button', {
          class: 'wb-menu-item', type: 'button', text: 'Order by Size',
          title: 'Order every card largest at the back, smallest in front — each overlapping card stays at least partly visible',
          onclick: () => { closeMenu(); orderCardsBySize(); },
        }),
      ]));
      items.push(el('button', {
        class: 'wb-menu-item', type: 'button', text: pinned[anchor] ? 'Unpin node' : 'Pin node',
        title: pinned[anchor]
          ? 'Unpin this node — Arrange may move it again'
          : 'Pin this node where it stands — Arrange works around it',
        onclick: () => toggleNodePin(anchor),
      }));
      if (isNodeFrozen(anchor)) {
        items.push(freezeMenuItem(true, () => toggleNodeFreeze(anchor)));
      } else {
        items.push(el('button', {
          class: 'wb-menu-item', type: 'button', text: nodeLocked[anchor] ? 'Unlock node content' : 'Lock node content',
          title: nodeLocked[anchor]
            ? 'Unlock this node’s content so it can be edited again'
            : 'Lock this node’s content read-only — it can still be moved and linked',
          onclick: () => toggleNodeLock(anchor),
        }));
        items.push(freezeMenuItem(false, () => toggleNodeFreeze(anchor)));
      }
    }
    if (group) {
      items.push(submenuItem('Group colour', [el('div', { class: 'wb-menu-swatches' }, GROUP_COLORS.map((color) => el('button', {
        class: 'wb-menu-swatch',
        type: 'button',
        style: `background:${color}`,
        'aria-label': `Group colour ${color}`,
        onclick: () => setGroupColor(group.id, color),
      })))]));
      const currentIcon = group.icon || GROUP_GENERIC_ICON;
      const iconButtons = GROUP_ICONS.map((icon) => el('button', {
        class: `wb-menu-icon${icon === currentIcon ? ' is-current' : ''}`,
        type: 'button',
        text: icon,
        'aria-label': `Group icon ${icon}`,
        onclick: () => setGroupIcon(group.id, icon),
      }));
      // Past the everyday marks: the whole character set, searchable.
      iconButtons.push(el('button', {
        class: 'wb-menu-icon is-more',
        type: 'button',
        text: '…',
        'aria-label': 'Search every icon',
        title: 'Search every icon — Unicode marks, dingbats and emoji',
        onclick: () => {
          closeMenu();
          pickGroupIcon(group.id);
        },
      }));
      items.push(submenuItem('Group icon', [el('div', { class: 'wb-menu-icons' }, iconButtons)], currentIcon));
      // On a group's own menu, Freeze/Unfreeze is a top-level action; on a
      // card's menu it belongs in the Group submenu with the other group state.
      if (!anchor) items.push(freezeMenuItem(group.locked === 'frozen', () => toggleGroupFreeze(group.id)));
      const groupItems = [];
      groupItems.push(el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Rename group',
        onclick: () => { closeMenu(); renameGroup(group.id); },
      }));
      groupItems.push(el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Split into progression columns',
        title: isGroupLocked(group)
          ? 'Locked group contents cannot be rearranged'
          : 'Lay the group out like a Kanban board: top items of the heading tree on the left, each deeper tier one column to the right',
        disabled: isGroupLocked(group) ? true : undefined,
        onclick: () => {
          closeMenu();
          splitGroupProgression(group.id);
        },
      }));
      groupItems.push(el('button', {
        class: 'wb-menu-item', type: 'button', text: collapsedGroups[group.id] ? 'Expand group' : 'Collapse to summary',
        title: collapsedGroups[group.id]
          ? 'Show the group’s cards again'
          : 'Hide the group’s cards behind one summary card — name, count, types, links',
        onclick: () => { setGroupCollapsed(group.id, !collapsedGroups[group.id]); closeMenu(); },
      }));
      if (group.locked === 'frozen') {
        if (anchor) groupItems.push(freezeMenuItem(true, () => toggleGroupFreeze(group.id)));
      } else {
        groupItems.push(el('button', {
          class: 'wb-menu-item', type: 'button', text: group.locked ? 'Unlock group' : 'Lock group',
          title: group.locked
            ? 'Unlock this group’s contents — relationships to the group stay in place'
            : 'Lock this group’s contents against moving, regrouping, and removal — relationships in and out still work',
          onclick: () => toggleGroupLock(group.id),
        }));
        if (anchor) groupItems.push(freezeMenuItem(false, () => toggleGroupFreeze(group.id)));
      }
      groupItems.push(el('button', {
        class: 'wb-menu-item', type: 'button', text: group.pinned ? 'Unpin group' : 'Pin group',
        title: group.pinned
          ? 'Unpin this group — Arrange may move its contents again'
          : 'Pin this group where it stands — Arrange works around its contents',
        onclick: () => toggleGroupPin(group.id),
      }));
      const ungroupButton = el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Ungroup',
        title: isGroupLocked(group) ? 'Locked group contents cannot be removed' : 'Dissolve the whole group, leaving its cards where they are',
        onclick: () => ungroup(group.id),
      });
      if (isGroupLocked(group)) ungroupButton.disabled = true;
      groupItems.push(ungroupButton);
      // A member card can move to another group, or simply leave this one —
      // unless the group is locked, when its contents stay put. Keep the row
      // visible when locked, disabled, so the reason is legible instead of the
      // action silently vanishing from the submenu.
      if (anchor) {
        const removeButton = el('button', {
          class: 'wb-menu-item', type: 'button', text: `Remove from ${group.name || 'group'}`,
          title: isGroupLocked(group)
            ? 'Locked group contents cannot be removed'
            : 'Take this note out of the group — every other card stays put',
          onclick: () => {
            let left = null;
            step(() => {
              left = removeFromGroup(anchor);
              if (!left) return;
              savePositions();
              build();
            }, `Remove “${noteTitle(anchor)}” from ${group.name || 'the group'}`);
            closeMenu();
            if (!left) return;
            // Removing the last-but-one card dissolved the group: it is gone
            // from the record, and the toast says so.
            const dissolved = !groups[left.id];
            app.toast(dissolved
              ? `“${noteTitle(anchor)}” left ${left.name || 'the group'} — the group is gone`
              : `“${noteTitle(anchor)}” left ${left.name || 'the group'}`,
              'ok', 1600);
          },
        });
        if (isGroupLocked(group)) removeButton.disabled = true;
        groupItems.push(removeButton);
      }
      items.push(submenuItem('Group', groupItems));
      if (!isGroupLocked(group)) items.push(...addToGroupItems(anchor));
    } else {      const groupButton = el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Group',
        title: selected.size < 2 ? 'Select at least two nodes (Ctrl+click)' : `Box ${selected.size} selected notes into a new group where they stand`,
        onclick: () => { closeMenu(); groupSelected(); },
      });
      if (selected.size < 2) groupButton.disabled = true;
      items.push(groupButton);
      items.push(...addToGroupItems(anchor));
    }
    // A grouped card — or a whole selection of grouped ones — steps out of its
    // box straight from the canvas, not only from inside the Group submenu.
    items.push(...removeFromGroupItems(anchor));
    if (selected.size >= 2) {
      const movableCount = [...selected].filter((anchor) => !isAnchorLocked(anchor)).length;
      const canAlign = movableCount >= 2;
      const canDistribute = movableCount >= 3;
      const alignLockNote = 'Select at least two unlocked cards to align or distribute';
      const distributeLockNote = 'Select at least three unlocked cards to distribute';
      const layoutTargets = movableCount === selected.size
        ? `the ${selected.size} selected cards`
        : `the ${movableCount} unlocked cards in this selection`;
      const layoutItems = [];
      const layouts = [
        ['Align left', 'left'],
        ['Align centres', 'center-x'],
        ['Align right', 'right'],
        ['Align top', 'top'],
        ['Align vertical centres', 'center-y'],
        ['Align bottom', 'bottom'],
      ];
      if (selected.size >= 3) {
        layouts.push(['Distribute horizontally', 'distribute-x']);
        layouts.push(['Distribute vertically', 'distribute-y']);
      }
      for (const [label, mode] of layouts) {
        const isDistribute = mode === 'distribute-x' || mode === 'distribute-y';
        const blocked = !canAlign || (isDistribute && !canDistribute);
        const reason = !canAlign ? alignLockNote : distributeLockNote;
        layoutItems.push(el('button', {
          class: 'wb-menu-item', type: 'button', text: label,
          title: blocked ? reason : `Lay out ${layoutTargets}: ${label.toLowerCase()}`,
          disabled: blocked || undefined,
          onclick: () => { closeMenu(); applySelectionLayout(mode, label); },
        }));
      }
      const layoutValue = movableCount === selected.size
        ? `${selected.size} cards`
        : `${movableCount} of ${selected.size} cards`;
      const layoutMenu = submenuItem('Align & distribute', layoutItems, layoutValue);
      items.push(canAlign ? layoutMenu : disableSubmenu(layoutMenu, alignLockNote));
    }
    // Deleting from the canvas asks first, with every note it would take named
    // in the dialog — the same list the Delete key and the selection bar show.
    const deleteTargets = anchor && !(selected.has(anchor) && selected.size > 1) ? [anchor] : [...selected];
    const deletableTargets = deleteTargets.filter((target) => !isContentLocked(target));
    if (deleteTargets.length) {
      items.push(el('button', {
        class: 'wb-menu-item', type: 'button',
        text: deleteTargets.length > 1 ? `Delete ${deleteTargets.length} notes…` : 'Delete note…',
        title: deletableTargets.length
          ? `Remove ${deleteTargets.length === 1 ? 'this note' : `these ${deleteTargets.length} notes`} from the vein — the list of what goes comes first`
          : 'Every card here is locked — unlock it before deleting',
        disabled: deletableTargets.length ? undefined : true,
        onclick: () => { closeMenu(); void deleteNotes(deleteTargets); },
      }));
    }
    if (selected.size) {
      items.push(el('button', {
        class: 'wb-menu-item', type: 'button', text: 'Clear selection',
        onclick: () => { selected = new Set(); closeMenu(); build(); },
      }));
    }
    showMenu(event, items);
  }

  // A connector’s invisible hit path sits over its visible line, but a
  // click can still land on the painted stroke. Treat either as a wire
  // selection before the stage can treat it as background panning. Labels
  // are excluded: their click cycles the relationship instead.
  edgeSvg.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    // The diamond ending a cut-off wire is a shortcut to the card beyond it.
    const cut = event.target.closest?.('[data-cut-to]');
    if (cut) {
      event.stopPropagation();
      event.preventDefault();
      focusEndpoint(cut.getAttribute('data-cut-to'));
      return;
    }
    const target = event.target.closest?.('.wb-edge, .wb-edge-hit');
    const key = target?.getAttribute('data-edge-key');
    if (!key) return;
    event.stopPropagation();
    event.preventDefault();
    toggleConnectorSelection(key, event.ctrlKey || event.metaKey);
  });

      stage.addEventListener('contextmenu', (event) => {
      const annotation = event.target.closest?.('[data-annotation-id]');
      if (annotation) {
        const pressed = contextMenuPressSeen;
        const pressedField = contextMenuPressField;
        contextMenuPressSeen = false;
        contextMenuPressField = null;
        const field = event.target.closest?.('input, textarea');
        const editing = pressed ? field === pressedField : field === document.activeElement;
        if (field && editing) return;
        const id = annotation.getAttribute('data-annotation-id');
        const current = annotations[id];
        if (!current) return;
        event.preventDefault();
        closeMenu();
        const items = [
          el('span', { class: 'wb-menu-label', text: 'Annotation colour' }),
          el('div', { class: 'wb-menu-swatches' }, GROUP_COLORS.map((color) => el('button', {
            class: `wb-menu-swatch${current.color === color ? ' is-current' : ''}`,
            type: 'button',
            style: `background:${color}`,
            'aria-label': `Annotation colour ${color}`,
            onclick: () => setAnnotationColor(id, color),
          }))),
        ];
        if (current.color) {
          items.push(el('button', {
            class: 'wb-menu-item', type: 'button', text: 'Use default colour',
            title: 'Return this annotation to its default yellow',
            onclick: () => setAnnotationColor(id, null),
          }));
        }
        showMenu(event, items);
        return;
      }
      openMenu(event);
    });


  /** A DOM element's box in canvas coordinates, for the label clearance pass. */
  function canvasRectOf(element) {
    if (!element) return null;
    const stageBox = stage.getBoundingClientRect();
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height) return null;
    return {
      x: (box.left - stageBox.left - view.x) / view.s,
      y: (box.top - stageBox.top - view.y) / view.s,
      width: box.width / view.s,
      height: box.height / view.s,
    };
  }

  /**
   * The surfaces a connector word must not cover: every visible card, a
   * collapsed group's summary, a group's border stroke (its fill is only a
   * backdrop, so a word may sit inside the box), and a group's title — its tab
   * or, zoomed out, its caption.
   * Built once per draw and shared by every label.
   */
  function labelSurfaceRects() {
    const rects = [];
    if (model?.intro) rects.push({ x: PAD, y: PAD, width: CARD_W + 160, height: INTRO_H });
    (model?.notes ?? []).forEach((note, index) => {
      if (!isGroupHidden(note.anchor)) rects.push(rectOf(index));
    });
    const stroke = 4;
    for (const group of Object.values(groups ?? {})) {
      if (hasCollapsedAncestor(group.id)) continue;
      if (collapsedGroups[group.id]) {
        const summary = summaryRect(group);
        if (summary) rects.push(summary);
        continue;
      }
      const box = groupBox(group);
      if (!box) continue;
      const pad = 12;
      const topPad = group.layout === 'progression' ? 30 : pad;
      const x = box.x - pad;
      const y = box.y - topPad;
      const width = box.width + pad * 2;
      const height = box.height + topPad + pad;
      rects.push(
        { x, y: y - stroke, width, height: stroke * 2 },
        { x, y: y + height - stroke, width, height: stroke * 2 },
        { x: x - stroke, y, width: stroke * 2, height },
        { x: x + width - stroke, y, width: stroke * 2, height },
      );
    }
    cards.querySelectorAll('.wb-group-tab, .wb-group-caption').forEach((tab) => {
      const rect = canvasRectOf(tab);
      if (rect) rects.push(rect);
    });
    return rects;
  }

  /** The smallest rectangle around a group's cards, plus those cards' indexes. */
  function groupHull(group) {
    const indexes = [...effectiveMembers(group)]
      .map((anchor) => model.notes.findIndex((note) => note.anchor === anchor))
      .filter((index) => index >= 0);
    if (indexes.length < 2) return null;
    const rects = indexes.map(rectOf);
    const minX = Math.min(...rects.map((rect) => rect.x));
    const minY = Math.min(...rects.map((rect) => rect.y));
    const maxX = Math.max(...rects.map((rect) => rect.x + rect.width));
    const maxY = Math.max(...rects.map((rect) => rect.y + rect.height));
    return { x: minX, y: minY, width: maxX - minX, height: maxY - minY, indexes };
  }

  /**
   * The rectangle a group draws: its cards' hull, or — once pinned — the frame
   * it was pinned with, grown around any card moved outside it. Cards moving
   * back contract the frame to the pinned shape, so the group keeps its place
   * while its boundary expands and contracts around what it holds.
   */
  function groupBox(group) {
    const hull = groupHull(group);
    if (!hull || !group?.frame) return hull;
    const frame = pinnedGroupFrame(group.frame, hull);
    return frame ? { ...frame, indexes: hull.indexes } : hull;
  }

  /** Where one end of a relationship sits: a card's box, or a group's bounds. */
  function endpointRect(endpoint) {
    if (endpoint.startsWith('group:')) {
      const group = groups[endpoint.slice('group:'.length)];
      if (!group) return null;
      return collapsedGroups[group.id] ? summaryRect(group) : groupBox(group);
    }
    if (isGroupHidden(endpoint)) return null;
    const index = model.notes.findIndex((note) => note.anchor === endpoint);
    return index < 0 ? null : rectOf(index);
  }

  /**
   * A hidden card's real place, for a trimmed wire: the card is inside a
   * collapsed group, but its diamond must still point the way to it and be
   * clickable. Ordinary (short) wires keep the collapsed group clean and are
   * not drawn at all.
   */
  function hiddenCardRect(endpoint) {
    if (!endpoint || endpoint.startsWith('group:') || !isGroupHidden(endpoint)) return null;
    const index = model.notes.findIndex((note) => note.anchor === endpoint);
    return index < 0 ? null : rectOf(index);
  }

  /** Step one bond's asserted kind to the next in the scale, and persist it. */
  function cycleRelation({ from, to }) {
    if (!from || !to || !currentPath) return;
    const current = relationOf(relations, from, to);
    const index = RELATION_KINDS.findIndex((kind) => kind.id === current.id);
    const next = RELATION_KINDS[(index + 1) % RELATION_KINDS.length];
    step(() => {
      relations = app.setWorldRelation(currentPath, from, to, next.id) ?? relations;
      drawEdges();
      build();
    }, `Relate “${endpointTitle(from)}” to “${endpointTitle(to)}”: ${next.label}`);
    app.toast(`“${endpointTitle(from)}” ${next.label.toLowerCase()} “${endpointTitle(to)}”`, 'ok', 1800);
  }

  /** A collapsed group's summary card sits at its box's top-left. */
  function summaryRect(group) {
    const box = groupBox(group);
    if (!box) return null;
    return { x: box.x - 12, y: box.y - 12, width: 280, height: 120 };
  }

  function buildGroupSummary(group) {
    const rect = summaryRect(group);
    if (!rect) return null;
    const color = group.color || GROUP_DEFAULT_COLOR;
    const members = [...effectiveMembers(group)];
    const typeCounts = new Map();
    let links = 0;
    for (const anchor of members) {
      const note = (model.notes ?? []).find((n) => n.anchor === anchor);
      if (!note) continue;
      typeCounts.set(nodeTypeOf(nodeTypes, anchor).label, (typeCounts.get(nodeTypeOf(nodeTypes, anchor).label) ?? 0) + 1);
      links += note.links?.length ?? 0;
    }
    const breakdown = [...typeCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([label, count]) => `${count} ${label.toLowerCase()}${count === 1 ? '' : 's'}`).join(' · ');
    const semantic = semanticTile({
      icon: group.icon || GROUP_GENERIC_ICON,
      typeLabel: 'Group',
      title: group.name || 'Group',
      accent: color,
      typeColor: color,
      className: 'wb-group-semantic',
      flags: [
        isGroupFrozen(group)
          ? { glyph: '❄', title: 'Frozen (Static) — right-click the group and choose Unfreeze', className: 'is-frozen' }
          : isGroupLocked(group)
            ? { glyph: '🔒', title: 'Locked' }
            : group.pinned ? { glyph: '📌', title: 'Pinned' } : null,
      ].filter(Boolean),
    });
    const cardCount = `${members.length} card${members.length === 1 ? '' : 's'}`;
    const linkCount = `${links} link${links === 1 ? '' : 's'}`;
    semantic.meta.append(
      el('span', { class: 'wb-semantic-count', text: cardCount, title: cardCount }),
      el('span', { class: 'wb-semantic-dot', text: '·' }),
      el('span', { class: 'wb-semantic-count', text: linkCount, title: linkCount }),
    );
    semantic.tile.title = `${group.name || 'Group'} — ${cardCount}${breakdown ? ` · ${breakdown}` : ''} · ${linkCount}`;
    const summaryFrozen = frozenGroupAncestor(group);
    const summaryLocked = lockedGroupAncestor(group);
    const summaryFrozenTitle = summaryFrozen?.id === group.id
      ? `“${group.name || 'Group'}” is frozen (Static) — right-click it and choose Unfreeze`
      : `“${group.name || 'Group'}” is inside frozen group “${summaryFrozen?.name || 'Group'}” — right-click that group and choose Unfreeze`;
    const summaryLockedTitle = group.locked === true
      ? `“${group.name || 'Group'}” is locked — click the padlock to unlock it`
      : `“${group.name || 'Group'}” is inside locked group “${summaryLocked?.name || 'Group'}” — click that group’s padlock to unlock it`;
    const summaryLock = summaryFrozen
      ? el('button', {
          class: 'wb-group-lock wb-group-summary-lock is-frozen',
          type: 'button',
          text: '❄',
          title: summaryFrozenTitle,
          'aria-label': summaryFrozenTitle,
          onclick: (event) => {
            event.stopPropagation();
            app.toast(summaryFrozenTitle, 'info', 2800);
          },
        })
      : summaryLocked
        ? el('button', {
            class: 'wb-group-lock wb-group-summary-lock',
            type: 'button',
            text: '🔒',
            title: summaryLockedTitle,
            'aria-label': summaryLockedTitle,
            onclick: (event) => {
              event.stopPropagation();
              unlockGroupFromIcon(group.id);
            },
          })
        : null;
    const summary = el('div', {
      class: `wb-group-summary${summaryLocked ? ' is-locked' : ''}${summaryFrozen ? ' is-frozen' : ''}${group.pinned ? ' is-pinned' : ''}${lensKeepsGroup(group.id) ? '' : ' is-dimmed'}`,
      dataset: { groupId: group.id },
      title: summaryFrozen
        ? summaryFrozenTitle
        : summaryLocked ? summaryLockedTitle : `${group.name || 'Group'} — ${members.length} cards · drag to move · double-click to expand`,
    }, [
      el('span', { class: 'wb-group-summary-icon', text: group.icon || GROUP_GENERIC_ICON, style: `color:${color}` }),
      el('span', { class: 'wb-group-summary-name', text: group.name || 'Group' }),
      el('span', { class: 'wb-group-summary-meta', text: `${members.length} card${members.length === 1 ? '' : 's'}${breakdown ? ` · ${breakdown}` : ''} · ${links} link${links === 1 ? '' : 's'}` }),
      el('span', { class: 'wb-group-summary-hint', text: 'Double-click to expand' }),
      summaryLock,
      linkHandle(groupEndpoint(group.id), `“${group.name || 'Group'}”`, 'wb-group-link-handle'),
      semantic.tile,
    ]);
    summary.style.left = `${rect.x}px`;
    summary.style.top = `${rect.y}px`;
    summary.style.borderLeftColor = color;
    summary.addEventListener('pointerdown', (event) => {
      if (event.target.closest?.('.wb-group-lock')) return;
      event.stopPropagation();
      if (event.button !== 0) return;
      if (summaryFrozen) {
        app.toast(`“${group.name || 'Group'}” is frozen (Static) — right-click it and choose Unfreeze`, 'warn', 2800);
        event.preventDefault();
        return;
      }
      if (isGroupLocked(group)) {
        app.toast(`“${group.name || 'Group'}” is locked — click the padlock to unlock it before moving its contents`, 'warn', 2400);
        event.preventDefault();
        return;
      }
      if (group.pinned) {
        refusePinnedGroupDrag(event, group);
        return;
      }
      const movable = members.filter((anchor) => !isAnchorLocked(anchor) && !isAnchorFrozen(anchor));
      if (!movable.length) {
        if (members[0]) contentLockedToast(members[0]);
        event.preventDefault();
        return;
      }
      const indexes = movable
        .map((anchor) => model.notes.findIndex((note) => note.anchor === anchor))
        .filter((index) => index >= 0);
      if (!indexes.length) return;
      dragMembers(movable, event, summary, { groupId: group.id });
    });
    summary.addEventListener('click', () => setSelection(new Set(members)));
    summary.addEventListener('dblclick', (event) => {
      event.stopPropagation();
      setGroupCollapsed(group.id, false);
    });
    return summary;
  }

  /** The coloured box around a group: the tightest rect over its cards. */
  function drawGroupBoxes() {
    // Tabs and their low-zoom captions live in the DOM cards layer, not the SVG
    // that drawEdges clears — remove them first or every draw (every drag
    // frame!) stacks another.
    cards.querySelectorAll('.wb-group-tab, .wb-group-caption, .wb-group-summary').forEach((tab) => tab.remove());
    // Parents first, so nested boxes draw over the fill of their parents.
    const depths = groupDepths();
    const ordered = Object.values(groups ?? {}).sort((a, b) => depths.get(a.id) - depths.get(b.id));
    for (const group of ordered) {
      if (hasCollapsedAncestor(group.id)) continue;
      if (collapsedGroups[group.id]) {
        // A collapsed group is its summary card; its members hide beneath it.
        const summary = buildGroupSummary(group);
        if (summary) cards.append(summary);
        continue;
      }
      const box = groupBox(group);
      if (!box) continue;
      const indexes = box.indexes;
      const pad = 12;
      // A progression board reserves a header strip above its top cards:
      // the tier words sit there, in the box's own padding, instead of
      // under the cards that start each lane.
      const topPad = group.layout === 'progression' ? 30 : pad;
      const color = group.color || GROUP_DEFAULT_COLOR;
      const boxX = box.x - pad;
      const boxY = box.y - topPad;
      const boxHeight = box.height + topPad + pad;
      edgeSvg.append(svgNode('rect', {
        class: `wb-box${dropTargetId === group.id ? ' is-drop-target' : ''}${isGroupLocked(group) ? ' is-locked' : ''}${group.pinned ? ' is-pinned' : ''}${lensKeepsGroup(group.id) ? '' : ' is-dimmed'}`,
        'data-link-group': group.id,
        x: boxX,
        y: boxY,
        width: box.width + pad * 2,
        height: boxHeight,
        rx: 10,
        fill: color,
        'fill-opacity': 0.07,
        stroke: color,
        'stroke-opacity': 0.75,
        'stroke-width': 2,
      }));
      const tierLabels = [];
      // A group split into progression columns wears its board: one lane per
      // heading-tree tier, labelled at the top, behind the cards.
      if (group.layout === 'progression') {
        const columns = progressionColumns(model, [...effectiveMembers(group)]);
        const byColumn = new Map();
        for (const index of indexes) {
          const column = columns.get(model.notes[index].anchor) ?? 0;
          const list = byColumn.get(column) ?? [];
          list.push(rectOf(index));
          byColumn.set(column, list);
        }
        for (const [column, rects] of [...byColumn.entries()].sort((a, b) => a[0] - b[0])) {
          const laneX = Math.min(...rects.map((rect) => rect.x)) - 8;
          const laneW = Math.max(...rects.map((rect) => rect.x + rect.width)) - laneX + 8;
          edgeSvg.append(svgNode('rect', {
            class: 'wb-column-lane',
            x: laneX,
            y: boxY,
            width: laneW,
            height: boxHeight,
            rx: 8,
            fill: color,
            'fill-opacity': column % 2 ? 0.04 : 0.1,
          }));
          const label = svgNode('text', {
            class: 'wb-column-label',
            x: laneX + 10,
            y: boxY + 21,
          });
          label.textContent = `Tier ${column + 1}`;
          edgeSvg.append(label);
          tierLabels.push(label);
        }
      }
      // The title: a mini node header straddling the box's top-left corner —
      // grip, accent edge, name — and it grabs the whole group to drag.
      const name = group.name || 'Group';
      const frozenAncestor = frozenGroupAncestor(group);
      const lockedAncestor = lockedGroupAncestor(group);
      const groupFrozen = Boolean(frozenAncestor);
      const groupLocked = Boolean(lockedAncestor);
      const frozenTitle = frozenAncestor?.id === group.id
        ? `“${name}” is frozen (Static) — right-click it and choose Unfreeze`
        : `“${name}” is inside frozen group “${frozenAncestor?.name || 'Group'}” — right-click that group and choose Unfreeze`;
      const groupLockTitle = group.locked === true
        ? `“${name}” is locked — click the padlock to unlock it`
        : `“${name}” is inside locked group “${lockedAncestor?.name || 'Group'}” — click that group’s padlock to unlock it`;
      const lockControl = groupFrozen
        ? el('button', {
            class: 'wb-grip wb-group-lock is-frozen',
            type: 'button',
            text: '❄',
            title: frozenTitle,
            'aria-label': frozenTitle,
            onclick: (event) => {
              event.stopPropagation();
              app.toast(frozenTitle, 'info', 2800);
            },
          })
        : groupLocked
          ? el('button', {
              class: 'wb-grip wb-group-lock',
              type: 'button',
              text: '🔒',
              title: groupLockTitle,
              'aria-label': groupLockTitle,
              onclick: (event) => {
                event.stopPropagation();
                unlockGroupFromIcon(group.id);
              },
            })
          : el('span', { class: 'wb-grip', text: group.pinned ? '📌' : '⠿' });
      const tab = el('div', {
        class: `wb-group-tab${groupLocked ? ' is-locked' : ''}${groupFrozen ? ' is-frozen' : ''}${group.pinned ? ' is-pinned' : ''}${lensKeepsGroup(group.id) ? '' : ' is-dimmed'}`,
        dataset: { groupId: group.id },
        tabindex: '0',
        'aria-haspopup': 'menu',
        'aria-keyshortcuts': 'Shift+F10 Shift+R',
        title: groupFrozen
          ? frozenTitle
          : groupLocked ? groupLockTitle : group.pinned ? `${name} — pinned frame; Arrange works around it, and its cards still move` : `${name} — drag to move the group`,
      }, [
        lockControl,
        el('span', {
          class: 'wb-group-icon',
          text: group.icon || GROUP_GENERIC_ICON,
          style: `color:${color}`,
          title: group.icon ? `Icon: ${group.icon}` : 'No icon set',
        }),
        el('span', { class: 'wb-card-title static', text: name }),
        linkHandle(groupEndpoint(group.id), `“${name}”`, 'wb-group-link-handle'),
      ]);
      tab.style.left = `${boxX}px`;
      tab.style.top = `${boxY - 12}px`;
      tab.style.borderLeft = `3px solid ${color}`;
      /** A press on the tab — or on the low-zoom caption that stands in for
       * it — moves the group, with the same refusals either way. */
      const groupPress = (event) => {
        if (event.target.closest?.('.wb-group-lock')) return;
        event.stopPropagation();
        if (event.button !== 0) return;
        if (groupFrozen) {
          app.toast(`“${name}” is frozen (Static) — right-click it and choose Unfreeze`, 'warn', 2800);
          event.preventDefault();
          return;
        }
        if (groupLocked) {
          app.toast(`“${name}” is locked — click the padlock to unlock it before moving its contents`, 'warn', 2400);
          event.preventDefault();
          return;
        }
        if (group.pinned) {
          refusePinnedGroupDrag(event, group);
          return;
        }
        const movable = [...effectiveMembers(group)].filter(
          (anchor) => !isAnchorLocked(anchor) && !isAnchorFrozen(anchor),
        );
        if (!movable.length) {
          const [first] = effectiveMembers(group);
          if (first) contentLockedToast(first);
          event.preventDefault();
          return;
        }
        dragMembers(movable, event, cardEls[indexes[0]], { groupId: group.id });
      };
      tab.addEventListener('pointerdown', groupPress);
      // Double-clicking the name edits it in place, like a card's title.
      const nameEl = tab.querySelector('.wb-card-title');
      nameEl.addEventListener('dblclick', (event) => {
        event.stopPropagation();
        inlineGroupRename(nameEl, group);
      });
      // The tab shrinks with the canvas until, at the semantic handoff, it is a
      // speck on a map. That is where the group's name becomes a caption: it
      // spans the box, centres over the box's top edge, and is drawn at a fixed
      // screen size — about a compact card's title — so every group stays named
      // however far the camera pulls back. The caption carries the tab's press,
      // keys and menu, because the tab is hidden while the caption shows.
      const caption = el('div', {
        class: `wb-group-caption${groupLocked ? ' is-locked' : ''}${groupFrozen ? ' is-frozen' : ''}${group.pinned ? ' is-pinned' : ''}${lensKeepsGroup(group.id) ? '' : ' is-dimmed'}`,
        dataset: { groupId: group.id },
        tabindex: '0',
        role: 'button',
        'aria-haspopup': 'menu',
        'aria-keyshortcuts': 'Shift+F10 Shift+R',
        title: groupFrozen
          ? frozenTitle
          : groupLocked ? groupLockTitle : group.pinned ? `${name} — pinned frame; Arrange works around it, and its cards still move` : `${name} — drag to move the group`,
        style: `left:${boxX}px;top:${boxY}px;width:${box.width + pad * 2}px;--wb-group-accent:${color}`,
      }, [el('span', { class: 'wb-group-caption-text', text: name })]);
      caption.addEventListener('pointerdown', groupPress);
      cards.append(tab, caption);
      // The tab straddles the box's top-left corner, exactly where Tier 1
      // would sit: nudge that one word right of the tab (in canvas units)
      // so the first header is not covered by the group's own title.
      if (tierLabels.length) {
        const first = tierLabels[0];
        const shift = (tab.getBoundingClientRect().right - first.getBoundingClientRect().left + 8) / view.s;
        if (shift > 0) first.setAttribute('x', String(Number(first.getAttribute('x')) + shift));
      }
    }
  }

  function drawEdges() {
    clear(edgeSvg);
    if (!model) return;
    const defs = svgNode('defs');
    const marker = svgNode('marker', {
      id: 'wb-arrow',
      markerWidth: 10,
      markerHeight: 10,
      refX: 8,
      refY: 5,
      orient: 'auto-start-reverse',
      markerUnits: 'userSpaceOnUse',
    });
    marker.append(svgNode('path', { d: 'M0,0 L10,5 L0,10 z', class: 'wb-arrowhead' }));
    defs.append(marker);
    edgeSvg.append(defs);
    drawGroupBoxes();

    // Every connector names its ends the same way — a note anchor or a group
    // endpoint — so prose links, the outline spine and group bonds all draw
    // and label through one path.
    const connectors = connectorList(model, groups, relations, bondNotes);
    // A selection outlives a redraw but not its connector: prune dead keys.
    const live = new Set(connectors.map(connectorKey));
    if ([...selectedEdges].some((key) => !live.has(key))) {
      selectedEdges = new Set([...selectedEdges].filter((key) => live.has(key)));
    }

    // Every connector keeps its own geometry: the shared preparation fans
    // bonds that share an end into lanes, keeps stacked pairs vertical, and
    // applies each edge's routing; the spread pass then separates whole wires
    // that would still land on one path. The scorer calls the same preparation
    // against its candidate boxes, so it scores what is drawn.
    const prepared = prepareConnectorGeometry(connectors, {
      rectFor: endpointRect,
      routing,
      isStacked: (from, to) => isStackedPair(from, to),
      proxyRectFor: hiddenCardRect,
    });

    // Words are placed once every wire is drawn: each sits on its own wire,
    // and moves along it to avoid neighbours, crossing wires, cards and group
    // borders.
    const labels = [];
    // The lens's screen-sized kind words, one per focused asserted bond.
    const chips = [];
    const lens = lensState?.active ? lensState : null;
    const surfaceRects = labelSurfaceRects();
    const drawnConnectors = spreadConnectorCurves(prepared);
    connectorCurves = drawnConnectors.map(({ key, at }) => ({ key, at }));
    // At icon scale a wire is a hairline a pixel wide, and there can be a
    // thousand of them: paint one path per look instead of a path and a hit
    // twin per wire. The look is the kind's colour plus its picking and lens
    // state (iconEdgeClass), a bounded set, so the canvas holds a handful of
    // SVG nodes however many connectors it has and a pan repaints that handful.
    if (zoomMode(view.s).icon) {
      const buckets = new Map();
      for (const { edge, key, path, at } of drawnConnectors) {
        const relation = edge.relation ? relationKind(edge.relation) : null;
        const lensFocused = Boolean(lens?.edges.has(key));
        const cls = iconEdgeClass(edge, {
          selected: selectedEdges.has(key), lensFocused, lensActive: Boolean(lens),
        });
        buckets.set(cls, `${buckets.get(cls) ?? ''} ${path}`);
        if (lensFocused && relation) {
          const point = at(0.5);
          chips.push({ key, x: point.x, y: point.y, label: relation.label.toLowerCase(), relation: relation.id, note: typeof edge.note === 'string' ? edge.note : '' });
        }
      }
      for (const [cls, d] of buckets) {
        edgeSvg.append(svgNode('path', { class: cls, d: d.trim(), fill: 'none' }));
      }
      renderLensChips(chips);
      syncConnectorUi();
      return;
    }
    // A wire whose two ends are both well off the screen is not painted: at
    // detail zoom the canvas can hold a thousand connectors and show a dozen.
    const stageBox = visibleCanvasBox();
    const reachesScreen = (edge) => {
      const a = endpointRect(edge.from);
      const b = endpointRect(edge.to);
      if (!a || !b) return Boolean(a || b);
      // The box the wire lives in, both ends and the whole bend between them:
      // a wire that crosses the screen keeps drawing, one entirely past an
      // edge does not.
      const left = Math.min(a.x, b.x);
      const top = Math.min(a.y, b.y);
      const right = Math.max(a.x + a.width, b.x + b.width);
      const bottom = Math.max(a.y + a.height, b.y + b.height);
      return right >= stageBox.x && left <= stageBox.right && bottom >= stageBox.y && top <= stageBox.bottom;
    };
    for (const { edge, key, eff, stacked, path, at, headAtStart, cut } of drawnConnectors) {
      if (!reachesScreen(edge)) continue;
      const isGroup = edge.from.startsWith('group:') || edge.to.startsWith('group:');
      const relation = edge.relation ? relationKind(edge.relation) : null;
      const kindClass = `wb-edge-${isGroup ? 'group' : edge.kind}`;
      // A wire the lens keeps is the point of the picture; the rest of the
      // canvas steps back so the neighbourhood reads as one shape.
      const lensFocused = Boolean(lens?.edges.has(key));
      // A wire the reader picked explicitly keeps its own weight: lens dimming
      // is about the neighbourhood, not about overruling a connector choice.
      const lensClass = lensFocused
        ? ' is-lens'
        : (lens && !selectedEdges.has(key) ? ' is-dimmed' : '');
      const line = svgNode('path', {
        class: `wb-edge ${kindClass}${relation ? ` wb-rel-${relation.id}` : ''}${selectedEdges.has(key) ? ' is-selected' : ''}${lensClass}`,
        d: path,
        fill: 'none',
        'data-from': edge.from,
        'data-to': edge.to,
        'data-edge-key': key,
        ...(eff.arrows && !cut
          ? headAtStart ? { 'marker-start': 'url(#wb-arrow)' } : { 'marker-end': 'url(#wb-arrow)' }
          : {}),
      });
      const note = typeof edge.note === 'string' ? edge.note : '';
      const title = svgNode('title');
      const kindPrefix = edge.kind === 'bond' ? 'Canvas bond · ' : isGroup ? 'Group bond · ' : '';
      title.textContent = kindPrefix + (relation
        ? `${endpointTitle(edge.from)} ${relation.label.toLowerCase()} ${endpointTitle(edge.to)}`
        : `${endpointTitle(edge.from)} → ${endpointTitle(edge.to)}`) + (note ? `\n“${note}”` : '');
      line.append(title);
      edgeSvg.append(line);
      // Put the invisible fat twin over the visible wire, so the whole wire
      // is a selection target rather than only its painted stroke.
      const hit = svgNode('path', {
        class: 'wb-edge-hit',
        d: path,
        fill: 'none',
        'data-edge-key': key,
      });
      edgeSvg.append(hit);
      if (cut) edgeSvg.append(cutMarker(edge, key, cut, relation, isGroup ? '' : kindClass, lensClass));
      // The asserted kind, read right on the line; Associate stays unlabelled
      // because it is the default every plain link already has. A stacked
      // pair's wire is only STACK_GAP long — the word would sit on the cards
      // (and the slots near its ends land inside them), so stacked wires
      // carry no word; the kind is still on the wire's tooltip and in its
      // right-click menu.
      if (!relation || relation.id === DEFAULT_RELATION || stacked) continue;
      const text = svgNode('text', {
        class: `wb-edge-label wb-rel-${relation.id}${lensClass}`,
        'text-anchor': 'middle',
        'dominant-baseline': 'central',
        'data-edge-key': key,
      });
      text.textContent = relation.label.toLowerCase();
      // The same word rides a screen-sized chip when the canvas is zoomed
      // out far enough that the SVG's own word stops being legible.
      if (lensFocused) {
        const point = at(0.5);
        chips.push({
          key,
          x: point.x,
          y: point.y,
          label: relation.label.toLowerCase(),
          relation: relation.id,
          note,
        });
      }
      // The word is the handle: click it and the asserted kind steps to the
      // next one in the scale (weakest to strongest, then wraps).
      const tip = svgNode('title');
      tip.textContent = `Click to change this relationship — right-click for more connector options${note ? `\n“${note}”` : ''}`;
      text.append(tip);
      text.addEventListener('click', (event) => {
        event.stopPropagation();
        cycleRelation(edge);
      });
      edgeSvg.append(text);
      let box = null;
      try {
        box = text.getBBox();
      } catch {
        // A not-yet-laid-out SVG can refuse measurement; the helper falls
        // back to a conservative word-sized box in that case.
      }
      labels.push({
        text,
        at,
        label: relation.label.toLowerCase(),
        width: box?.width,
        height: box?.height,
        obstacles: drawnConnectors
          .filter((connector) => connector.key !== key)
          .map((connector) => connector.at),
        rects: surfaceRects,
      });
    }
    placeLabels(labels);
    renderLensChips(chips);
    syncConnectorUi();
  }

  /**
   * The geometric end of a cut-off wire: a diamond facing the far card, with
   * a chevron inside it. That card can be screens away, so the diamond is
   * also the way there — a click flies the camera to it.
   */
  function cutMarker(edge, key, cut, relation, kindClass = '', lensClass = '') {
    const angle = (Math.atan2(cut.dir.y, cut.dir.x) * 180) / Math.PI;
    const marker = svgNode('g', {
      class: `wb-edge-cut${kindClass ? ` ${kindClass}` : ''}${relation ? ` wb-rel-${relation.id}` : ''}${selectedEdges.has(key) ? ' is-selected' : ''}${lensClass}`,
      transform: `translate(${cut.x} ${cut.y}) rotate(${angle})`,
      'data-cut-to': edge.to,
    });
    const tip = svgNode('title');
    tip.textContent = `“${endpointTitle(edge.to)}” is ${Math.round(cut.total - cut.length)}px beyond this cut — click to fly to it`;
    marker.append(tip);
    marker.append(svgNode('circle', { class: 'wb-edge-cut-hit', r: 15 }));
    marker.append(svgNode('path', { class: 'wb-edge-cut-shape', d: 'M 0 -10 L 10 0 L 0 10 L -10 0 Z' }));
    marker.append(svgNode('path', { class: 'wb-edge-cut-chevron', d: 'M -3 -5 L 3 0 L -3 5' }));
    return marker;
  }

  // Where along the wire a word may sit, nearest to the middle first: a crowded
  // word walks outwards in small steps instead of settling on a neighbour,
  // which is what keeps a hub's fan of kinds readable. The far ends are left
  // alone — a word nearer than a fifth of the way sits on the card it leaves.
  // The least daylight between two words, enough for the halo around each
  // one's glyphs. Connector lanes are only 16px apart, so words on neighbouring
  // wires often need to stagger along the wire to stay separate.
  const LANE_PITCH = 16;

  /** Lay labels at clear wire slots, or with a short leader when crowded. */
  function placeLabels(labels) {
    const positions = placeConnectorLabels(labels);
    labels.forEach(({ text }, index) => {
      const spot = positions[index];
      if (!spot) {
        text.remove();
        return;
      }
      if (spot.leader) {
        const leader = svgNode('path', {
          class: 'wb-edge-label-leader',
          d: `M ${spot.leader.x} ${spot.leader.y} L ${spot.x} ${spot.y}`,
          fill: 'none',
          'aria-hidden': 'true',
        });
        edgeSvg.insertBefore(leader, text);
      }
      text.setAttribute('x', spot.x);
      text.setAttribute('y', spot.y);
    });
  }

  function scheduleEdges() {
    if (edgeFrame) return;
    edgeFrame = requestAnimationFrame(() => {
      edgeFrame = 0;
      drawEdges();
    });
  }

  stage.addEventListener('pointerdown', (event) => {
    // Cards and annotations handle their own drags and controls; everything
    // else in the stage is background: dragging it pans, and Shift+dragging
    // it draws a marquee selection (Ctrl+Shift adds to the selection).
    if (event.target.closest?.('.wb-card, .wb-annotation, .wb-navigator, [data-edge-key], button, input, select, textarea')) return;
    if (event.shiftKey && event.button === 0) {
      const additive = event.ctrlKey || event.metaKey;
      marquee = {
        startX: event.clientX,
        startY: event.clientY,
        additive,
        base: additive ? new Set(selected) : new Set(),
        // Connectors picked before the drag: while there are any, the
        // rectangle also gathers the wires it crosses.
        connectorBase: new Set(selectedEdges),
        moved: false,
      };
      selectionQuiet = true;
      // Keep the drag alive outside the window; losing the capture is one of
      // the ways the gesture can end below. Synthetic harness pointers are
      // not active, so capture is best-effort there.
      try {
        stage.setPointerCapture(event.pointerId);
      } catch {
        /* not an active pointer */
      }
      event.preventDefault();
      return;
    }
    panning = { startX: event.clientX, startY: event.clientY, viewX: view.x, viewY: view.y };
    stage.classList.add('is-panning');
    event.preventDefault();
  });

  stage.addEventListener('dblclick', (event) => {
    if (event.target.closest?.('.wb-card, .wb-annotation, .wb-navigator, button, input, select, textarea')) return;
    const rect = stage.getBoundingClientRect();
    addAnnotation({
      x: (event.clientX - rect.left - view.x) / view.s - ANNOTATION_W / 2,
      y: (event.clientY - rect.top - view.y) / view.s - ANNOTATION_H / 2,
    });
  });

  window.addEventListener('resize', applyView);
  // Words are placed from the glyphs' own measured boxes. A canvas that is
  // laid out while hidden — or before its font settles — measures nothing, so
  // every word degenerates to the middle of its wire and stays there. Lay the
  // words out again once the stage has a real size and once the fonts are
  // ready: the pane may be shown long after it was first drawn.
  if (typeof ResizeObserver === 'function') {
    const stageObserver = new ResizeObserver(() => {
      // Leaving Worldbuilding hides the stage with the pane, but the panel's
      // menus attach to the body: close them so none floats over the reader.
      if (!stage.offsetWidth) closeMenu();
      applyView();
      scheduleEdges();
    });
    stageObserver.observe(stage);
  }
  const relayoutLabels = () => scheduleEdges();
  document.fonts?.ready?.then(relayoutLabels);
  document.fonts?.addEventListener?.('loadingdone', relayoutLabels);

  window.addEventListener('pointermove', (event) => {
    if (resizing) {
      const point = canvasPoint(event);
      resizing.width = Math.round(Math.min(CARD_MAX_W, Math.max(CARD_MIN_W, resizing.startW + (point.x - resizing.start.x))));
      resizing.height = Math.round(Math.min(CARD_MAX_H, Math.max(CARD_MIN_H, resizing.startH + (point.y - resizing.start.y))));
      resizing.moved = true;
      resizing.el.style.width = `${resizing.width}px`;
      resizing.el.style.height = `${resizing.height}px`;
      pushResizeNeighbours();
      sizeCanvas();
      scheduleEdges();
      return;
    }
    if (marquee) {
      const rect = stage.getBoundingClientRect();
      const left = Math.min(marquee.startX, event.clientX) - rect.left;
      const top = Math.min(marquee.startY, event.clientY) - rect.top;
      const width = Math.abs(event.clientX - marquee.startX);
      const height = Math.abs(event.clientY - marquee.startY);
      if (Math.max(width, height) > 3) marquee.moved = true;
      marqueeBox.classList.toggle('hidden', !marquee.moved);
      if (marquee.moved) {
        marqueeBox.style.left = `${left}px`;
        marqueeBox.style.top = `${top}px`;
        marqueeBox.style.width = `${width}px`;
        marqueeBox.style.height = `${height}px`;
        const box = {
          x: (left - view.x) / view.s,
          y: (top - view.y) / view.s,
          width: width / view.s,
          height: height / view.s,
        };
        const rects = (model?.notes ?? []).map((note, index) => ({ anchor: note.anchor, ...rectOf(index) }));
        const hits = anchorsInRect(rects, box);
        setSelection(marquee.additive ? new Set([...marquee.base, ...hits]) : hits);
        if (marquee.connectorBase.size) {
          // A connector already picked turns the rectangle into a connector
          // picker too: every wire it crosses joins the pick instead of
          // replacing it, so a set of connectors can be swept up in one drag.
          const crossed = curvesInRect(
            connectorCurves.map(({ key, at }) => ({
              key,
              points: Array.from({ length: 13 }, (_, i) => at(i / 12)),
            })),
            box,
          );
          selectedEdges = new Set([...marquee.connectorBase, ...crossed]);
          syncConnectorUi();
          scheduleEdges();
        }
        // What the sweep holds so far, on the box itself: at a zoom where a
        // card is only an icon, the count is what steering the drag needs.
        const hitCount = hits instanceof Set ? hits.size : hits.length;
        const parts = [`${hitCount} card${hitCount === 1 ? '' : 's'}`];
        const covered = coveredGroups(groups, hits).length;
        if (covered) parts.push(`${covered} group${covered === 1 ? '' : 's'}`);
        if (marquee.connectorBase.size) parts.push(`${selectedEdges.size} wire${selectedEdges.size === 1 ? '' : 's'}`);
        marqueeCount.textContent = parts.join(' · ');
      }
      return;
    }
    if (panning) {
      view.x = panning.viewX + (event.clientX - panning.startX);
      view.y = panning.viewY + (event.clientY - panning.startY);
      scheduleView();
      return;
    }
    if (!dragging) return;
    const rect = canvas.getBoundingClientRect();
    const point = {
      x: (event.clientX - rect.left) / view.s,
      y: (event.clientY - rect.top) / view.s,
    };
    // One shared delta for every member (clamped so none leaves the canvas
    // at the top-left), so a group can never tear itself apart mid-drag.
    const minStartX = Math.min(...dragging.members.map((m) => m.start.x));
    const minStartY = Math.min(...dragging.members.map((m) => m.start.y));
    let dx = Math.max(4 - minStartX, point.x - dragging.grab.x);
    let dy = Math.max(4 - minStartY, point.y - dragging.grab.y);
    // Smart guides: line the dragged set up with every other card's edges
    // and centrelines when it comes within a few screen pixels, and draw
    // the lines it matched. The threshold is screen-space, so it grows in
    // canvas pixels as the canvas zooms out.
    const rects = dragging.members.map((member) => ({
      x: member.start.x + dx,
      y: member.start.y + dy,
      width: member.el.offsetWidth || CARD_W,
      height: member.el.offsetHeight || CARD_H,
    }));
    const dragRect = {
      x: Math.min(...rects.map((rect) => rect.x)),
      y: Math.min(...rects.map((rect) => rect.y)),
      width: Math.max(...rects.map((rect) => rect.x + rect.width)) - Math.min(...rects.map((rect) => rect.x)),
      height: Math.max(...rects.map((rect) => rect.y + rect.height)) - Math.min(...rects.map((rect) => rect.y)),
    };
    const draggedAnchors = new Set(dragging.members.map((member) => member.anchor));
    const others = (model?.notes ?? [])
      .map((note, index) => ({ note, index }))
      .filter(({ note }) => !draggedAnchors.has(note.anchor))
      .map(({ index }) => rectOf(index));
    const snapped = snapDelta(dragRect, others, Math.min(16, Math.max(2, 8 / view.s)));
    dx = Math.max(4 - minStartX, dx + snapped.dx);
    dy = Math.max(4 - minStartY, dy + snapped.dy);
    paintGuides(snapped.guides);
    dragging.distance = Math.hypot(dx, dy);
    for (const member of dragging.members) {
      const x = member.start.x + dx;
      const y = member.start.y + dy;
      positions.set(member.anchor, { x, y });
      member.el.style.left = `${x}px`;
      member.el.style.top = `${y}px`;
    }
    // Push free cards clear when the reader asked for it, then paint whatever
    // unavoidable overlaps remain (usually pinned or locked cards). A card
    // pushed past the canvas edge must get room immediately, not only on drop.
    if (pushAside) {
      const pushed = pushAsideDragOverlaps(draggedAnchors);
      if (pushed) sizeCanvas();
    }
    paintDragOverlapUi(draggedAnchors);
    // The box this card would join is drawn lit while it is over it.
    dropTargetId = joinTargetId();
    scheduleEdges();
  });

  /** Whether the pointer is over a descendant that can scroll its content. */
  function scrollRegionAtPointer(event) {
    const overflowValues = new Set(['auto', 'scroll', 'overlay']);
    const seen = new Set();
    const starts = [
      ...(event.composedPath?.() ?? [event.target]),
      document.elementFromPoint(event.clientX, event.clientY),
    ];
    for (const start of starts) {
      if (!(start instanceof Element) || !stage.contains(start)) continue;
      for (let node = start; node && node !== stage; node = node.parentElement) {
        if (seen.has(node)) continue;
        seen.add(node);
        if (!(node instanceof HTMLElement)) continue;
        const style = getComputedStyle(node);
        const scrollsX = overflowValues.has(style.overflowX) && node.scrollWidth > node.clientWidth + 1;
        const scrollsY = overflowValues.has(style.overflowY) && node.scrollHeight > node.clientHeight + 1;
        if (scrollsX || scrollsY) return true;
      }
    }
    return false;
  }

  // The wheel zooms the graph around the pointer — no modifier needed (a
  // trackpad pinch is just a ctrl+wheel, which zooms the same way). Let native
  // scrolling win over zoom inside overflowing card content and table grids,
  // including when the pointer is over their scrollbar.
  stage.addEventListener('wheel', (event) => {
    if (scrollRegionAtPointer(event)) {
      event.stopPropagation();
      return;
    }
    event.preventDefault();
    const rect = stage.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    view = snapZoomView(view, px, py, Math.exp(-event.deltaY * 0.002));
    scheduleView();
    showZoomHud();
    // Zooming moves the saved anchor too; the save is debounced underneath,
    // so a pinch stream collapses into one write.
    persistView();
  }, { passive: false });

  /**
   * End a marquee exactly once, however the gesture ends. A pointerup on
   * empty canvas is also a Shift+click and clears the selection; a cancelled
   * or blurred gesture keeps whatever the box gathered. The drag stayed quiet
   * while it ran, so its result is the announcement here.
   */
  function finishMarquee({ fromPointerUp = false } = {}) {
    if (!marquee) return;
    if (fromPointerUp && !marquee.moved && !marquee.additive) setSelection([]);
    marquee = null;
    marqueeBox.classList.add('hidden');
    marqueeCount.textContent = '';
    selectionQuiet = false;
    announceSelection();
  }

  window.addEventListener('pointerup', () => {
    finishMarquee({ fromPointerUp: true });
    if (panning) {
      panning = null;
      stage.classList.remove('is-panning');
      persistView();
    }
    if (resizing) {
      const done = resizing;
      resizing = null;
      done.el.classList.remove('is-resizing');
      if (done.moved) {
        // A dragged box is a fixed one: content height yields to the corner,
        // so the height the reader just chose is the height they get.
        if (cardSizeOf(done.anchor) === 'content') {
          cardSizes = app.setWorldCardSize(currentPath, done.anchor, 'fixed') ?? cardSizes;
          done.el.classList.remove('is-content-sized');
        }
        cardDims = app.setWorldCardDims(currentPath, done.anchor, { width: done.width, height: done.height }) ?? cardDims;
        // Whatever the push moved is part of the same drag, so the one undo
        // step restores the size and the cards around it together.
        if (done.pushed) savePositions();
        sizeCanvas();
        drawEdges();
      }
      commitStep(done.moved ? `Resized “${noteTitle(done.anchor)}”` : undefined);
    }
    if (!dragging) return;
    const drop = dragging;
    dragging = null;
    dropTargetId = null;
    paintGuides([]);
    clearOverlapUi();
    drop.el.classList.remove('is-dragging');
    drop.members.forEach((member) => member.el.classList.remove('is-dragging'));
    sizeCanvas();
    drawEdges();
    savePositions();
    // A drop's membership change is part of the drag, so one undo puts the
    // card back where it came from and out of the group again. A folded card
    // dropped above a node it links to stacks with it, in the same step.
    const dropName = dropMembership(drop);
    restackFoldedCards(drop.members.map((member) => member.anchor));
    commitStep(dropName ?? moveStepName(drop));
  });

  // A marquee can end without a pointerup: the browser may cancel the
  // pointer, the window may lose focus, or a capture may be lost. Each path
  // must close the box and announce the selection just as a release would.
  window.addEventListener('pointercancel', () => finishMarquee());
  window.addEventListener('blur', () => finishMarquee());
  // lostpointercapture does not bubble, so watch it in the capture phase.
  window.addEventListener('lostpointercapture', () => finishMarquee(), true);

  return {
    render,
    refresh: () => (model ? build() : null),
    get stage() {
      return stage;
    },
  };
}
