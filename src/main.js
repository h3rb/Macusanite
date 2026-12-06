/**
 * Macusanite application controller.
 *
 * Owns the state object, talks to the Rust backend through `backend.js`, and
 * hands rendering off to the UI modules. Everything the UI needs is exposed on
 * the `app` object below.
 */
import mermaid from 'mermaid';
import wikiDoc from '../Wiki.md?raw';

import { backend, isDesktop, META, onVaultChange, helpWindowUrl, HELP_WINDOW_FEATURES, virtualVault } from './backend.js';
import { NavHistory } from './lib/history.js';
import { LIVE_META, isWatched, isLiveMeta, metaChanges, metaPlan, planRefresh, currentOutcome, describeRefresh, describeMeta, staleBodies } from './lib/watch.js';
import { mergeVein, hasMergeMarkers, countConflicts, describeMerge } from './lib/merge.js';
import { tokenize, plainText, buildSearchCorpus, searchVault } from './lib/search.js';
import { mergeSettings, mergeVaultMeta, rememberColor, resetDockSlides, DEFAULT_SETTINGS } from './lib/settings.js';
import {
  REGISTRY_FILE, parseRegistry, serializeRegistry,
  rememberVault as rememberKnownVault, knownVaults as selectKnownVaults,
} from './lib/vaultRegistry.js';
import { switchWithSavedDraft } from './lib/vaultSwitch.js';
import {
  TUTORIALS_FILE, tutorialWasSeen, markTutorialSeen, clearTutorialSeen,
  cleanTutorialSeen, parseTutorialRecord, serializeTutorialRecord, mergeTutorialSeen,
} from './lib/tutorials.js';
import { THEME_HUE_VARS, cleanThemeHues, rotateHue } from './lib/themeHue.js';
import { mermaidThemeVariables } from './lib/mermaidTheme.js';
import * as colorStore from './lib/colorStore.js';
import { buildDocumentIndex } from './lib/graph.js';
import { parseCache, serializeCache, cacheRecord, planIndex, stubEntry, createIndex, isStub } from './lib/indexCache.js';
import { parseFrontmatter, documentMeta } from './lib/frontmatter.js';
import {
  setRelation, dropRelations, relationKey, setNodeType, setNodeField, dropNodeField,
  cleanHistoryStack, canvasRecordPatch, cleanView, cleanPositions, dropAnchorFromGroups, renameAnchorIn, cleanAnnotations, normalizeRouting, cleanCardModes, cleanCardSizes, cleanCardDims, cleanStackOrder, cleanNodeResources, referencedNodeFileMetaNames, cleanCollapsedGroups, cleanSavedViews,
  migrateCanvasRecord,
  lockedContentAnchors as lockedAnchorsOf, enforceLockedSource,
  referencedNodeImageMetaNames,
  normalizeUnit, rememberUnit,
  cleanForgePrefs, rememberForgeKind as forgePrefsAfterUse, toggleForgeFavourite as forgePrefsAfterPin,
  cleanBondNotes, cardPresets, moveAnchorsIn,
} from './lib/worldbuild.js';
import {
  resolveTarget, linksToHeading, retitleSectionLinks, linksToFiles, retargetFileLinks,
  missingSection, parseWikiLinks,
} from './lib/wikilinks.js';
import {
  readRetitleJournal, retitleJournalText, renameReachedFile, retypedHeadings,
  readMoveJournal, movedPairs, renameReachedPaths, indexBeforeMoves,
} from './lib/retitles.js';
import { dirname, join, basename, titleFromPath, slugify, isMarkdown } from './lib/path.js';
import { ancestorPaths, findNode } from './lib/tree.js';
import { el, qs, createToaster, askText, askConfirm } from './ui/dom.js';
import { createChrome } from './ui/chrome.js';
import { createSidebar } from './ui/sidebar.js';
import { createViewer } from './ui/viewer.js';
import { createGraphPanel } from './ui/graphPanel.js';
import { createColorPicker } from './ui/colorpicker.js';
import { createSettingsDialog } from './ui/settingsDialog.js';
import { createBackupDialog } from './ui/backupDialog.js';
import { createHistoryLog } from './ui/historyLog.js';
import { askMerge } from './ui/mergeDialog.js';
import { createSearchPanel } from './ui/searchPanel.js';
import { createWindowArchiveStore } from './lib/windowArchive.js';
import { collectVaultArchiveFiles, createVaultArchive, parseVaultArchive, planVaultImport, isBinaryBytes } from './lib/vaultArchive.js';
import { confirmImport } from './ui/importConfirm.js';
import { createResizers } from './ui/resizer.js';
import { isAutoCheckEnabled, checkForUpdates, downloadInstallAndRestart, summarizeUpdate } from './lib/updater.js';
import { createUpdateDialog } from './ui/updateDialog.js';

const SYNTAX_GUIDE_PATH = 'Macusanite Wiki.md';
// Veins read per turn of the lazy index pass, and per turn of the search read.
// Small enough that a keystroke or a click never waits behind one.
const INDEX_CHUNK = 24;
const SEARCH_CHUNK = 24;
// The cache is written this long after the last entry changed, and at least
// every this many chunks while a long pass is still running.
const INDEX_WRITE_DELAY_MS = 1200;
const INDEX_FLUSH_EVERY = 20;
const NEW_VEIN_TEMPLATE = (title) => `---\ntitle: ${title}\n---\n# ${title}\n\n`;

/* ── state ────────────────────────────────────────────────────────────── */

const state = {
  vault: null,
  // Vaults this installation has opened, newest first. Shared by every window
  // and every vault through the installation's local-storage folder; see
  // src/lib/vaultRegistry.js.
  knownVaults: [],
  tree: [],
  veins: [],
  bodies: {},
  index: [],
  // How much of the vault the document index describes so far. `indexed`
  // counts real entries; the rest are stubs waiting for a read.
  indexing: { total: 0, indexed: 0, status: 'idle', read: 0, pending: 0 },
  settings: structuredClone(DEFAULT_SETTINGS),
  colors: colorStore.emptyColorSet(),
  // An external edit the unsaved draft has not answered yet: `{ path, theirs }`.
  // While it is set, autosave holds back — see `scheduleAutosave`.
  clash: null,
  current: null,
  draft: '',
  dirty: false,
  // Teaching notes the reader has closed, by id with the stamp of the decision.
  // This is the installation's record — `tutorials.json` in the local-storage
  // folder — not the vault's: a note dismissed in one vault stays dismissed in
  // every other. Read in `init`, before any vault opens.
  tutorialSeen: {},
  // A draft that tries to rewrite a locked section structurally: it stays
  // dirty, but autosave and save refuse it until the reader answers.
  lockedBlocked: [],
  lockedNotice: '',
  nav: new NavHistory(),
  undoStack: [],
  redoStack: [],
  virtualDocs: { [SYNTAX_GUIDE_PATH]: wikiDoc },
  // Worldbuilding records by vein path: `{ marked, positions, relations }`.
  // Pure viewer bookkeeping — saved to `.macusanite/state.json`, never to the
  // vault's undo history.
  world: {},
  // The vault's card presets: seed data a new card is copied from, kept in the
  // same record as the canvases it feeds. Empty until a vault is opened; the
  // built-ins stand in for a record written before presets existed.
  presets: [],
  ui: {
    mode: 'read',
    filter: '',
    expanded: {},
    menuOpen: false,
    ready: false,
    // True while the vault is followed on disk (see app.watchVault).
    watching: false,
    // Which sidebar pane is showing: 'tree' (the vault) or 'search'.
    pane: 'tree',
  },
  search: {
    query: '',
    terms: [],
    results: [],
    total: 0,
    scanned: 0,
    activeIndex: 0,
    // Hits on the page currently open, and which of them is highlighted.
    hits: 0,
    hitIndex: 0,
    // Progress of the background read that gives search every vein's text, or
    // null when nothing is being read.
    reading: null,
  },
};

const root = qs('#app');
let toaster;
let chrome;
let sidebar;
let viewer;
let graphPanel;
let colorPicker;
let settingsDialog;
let updateDialog;
let backupDialog;
let historyLog;
let resizers;
let pageOverrides = {};
// The live document index. `state.index` is this list, so replacing an entry
// mutates the array the UI already holds.
let indexStore = createIndex([]);
// path -> {mtime, size} from the last walk of the vault: the freshness check for
// every cached entry, and the stat a new entry is recorded against.
let indexStats = new Map();
// path -> {mtime, size, entry}, the file that goes into `.macusanite/index.json`.
let cacheRecords = {};
// Background indexing passes are cancellable: only the newest id may write.
let indexPassId = 0;
let cacheTimer = null;
let searchHydrationId = 0;
let searchHydrating = false;
let corpusByPath = null;
let autosaveTimer = null;
let graphTimer = null;
let themeHueTimer = null;
let stateTimer = null;
let unwatchVault = null;
let searchPanel;
let updateCheckTimer = null;
let updateCheckRunning = false;
let pendingUpdate = null;
// The corpus (every vein, reduced to plain text) is expensive to rebuild and
// only changes when the index does.
let searchCorpus = null;
// External batches are applied one at a time: a burst must not interleave two
// half-finished refreshes of the tree, the index and the open document.
const externalQueue = [];
let externalBusy = false;


// Metadata files whose external change arrived while a write of ours was still
// on its way. Applied the moment that write lands. See `applyExternalMeta`.
const deferredMeta = new Set();

// How long an unanswered merge offer holds autosave back. Matched to the offer's
// own time on screen: while the button is there the clash is live, and when the
// offer goes away the clock takes over again rather than leaving the draft unsaved
// for as long as the reader happens to be away from the keyboard.
const CLASH_WINDOW_MS = 15_000;
let clashTimer = null;

/* ── helpers ──────────────────────────────────────────────────────────── */

const debounce = (fn, delay) => {
  let timer = null;
  let running = false;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      timer = null;
      running = true;
      try {
        await fn(...args);
      } finally {
        running = false;
      }
    }, delay);
  };
  /**
   * True while a call is waiting out the delay or actually running.
   *
   * The metadata files are watched, so this is how the viewer knows that a
   * change it can see on disk is its own write still on its way — see
   * `applyExternalMeta`.
   */
  wrapped.pending = () => timer !== null || running;
  return wrapped;
};

/**
 * Put the link rewrites still owed on disk, or take the record away when none
 * are left. Written before the change it describes, so a window that closes in
 * the middle finds it; an empty journal is deleted rather than written, so the
 * file's presence alone means something is outstanding.
 *
 * @param {Array} entries heading renames a save owes
 * @param {Array} moves file moves a rename owes
 */
async function writeRetitleJournal(entries = [], moves = []) {
  if (!state.vault) return;
  try {
    if (!entries.length && !moves.length) await backend.deleteMeta(META.retitles);
    else await backend.writeMeta(META.retitles, retitleJournalText({ pending: entries, moves }), 'pending link rewrites', false);
  } catch (error) {
    // The save can still go ahead: without the record it is only as durable as
    // the window, which is how it was before there was one.
    await backend.log('warn', `could not record the link rewrites still owed: ${error.message}`);
  }
}

/**
 * Rename a vein or chamber on disk and make the links that name it follow.
 *
 * The move goes into the journal before the filesystem is touched, so a window
 * closed between the two leaves the record the next open finishes; it is taken
 * back out once every link has followed. The vault is re-walked between them so
 * links are matched against the files where they used to be, and the index pass
 * waits until the rewrites are done rather than reading a file twice.
 *
 * @param {'vein'|'chamber'} kind
 * @param {string} from the path before the move
 * @param {string} to the path after it
 * @param {() => Promise<{moved?: boolean}>} rename the filesystem move
 * @param {(() => void)|null} [onMoved] runs once the move landed and before the
 *   vault is walked again, so the open document is never briefly missing
 * @returns {Promise<boolean>} whether anything moved
 */
async function renamePathWithLinkRepair(kind, from, to, rename, onMoved = null) {
  await writeRetitleJournal([], [{ kind, from, to }]);
  let moved = false;
  try {
    moved = Boolean((await rename())?.moved);
  } catch (error) {
    await writeRetitleJournal();
    throw error;
  }
  if (!moved) {
    await writeRetitleJournal();
    return false;
  }
  onMoved?.();
  await app.reloadVault({ tree: true });
  await app.applyMovedLinks([{ kind, from, to }]);
  await writeRetitleJournal();
  app.startIndexPass();
  return true;
}

const readMetaJson = async (name, fallback = null) => {
  const raw = await backend.readMeta(name);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};

/**
 * The record slices a canvas keeps in step when a card's anchor moves: a
 * rename or an outline edit hands them back, so the panel can swap the copies
 * it holds without re-reading the whole record.
 */
function anchorViewOf(record) {
  return {
    types: record.types ?? {},
    fields: record.fields ?? {},
    folded: record.folded ?? {},
    colors: record.colors ?? {},
    images: record.images ?? {},
    pinned: record.pinned ?? {},
    locked: record.locked ?? {},
    cardModes: record.cardModes ?? {},
    cardSizes: record.cardSizes ?? {},
    cardDims: record.cardDims ?? {},
    stack: record.stack ?? [],
    resources: record.resources ?? {},
    groups: record.groups ?? {},
    relations: record.relations ?? {},
    bondNotes: record.bondNotes ?? {},
  };
}

/* ── the app object ───────────────────────────────────────────────────── */

const app = {
  state,
  backend,
  mermaid,
  isDesktop,

  /* ---------------------------------------------------------- booting -- */

  async init() {
    toaster = createToaster(qs('#toasts'));
    chrome = createChrome({ app, root });
    sidebar = createSidebar({ app, root: qs('#sidebar') });
    viewer = createViewer({ app, root: qs('#viewer') });
    graphPanel = createGraphPanel({ app, root: qs('#graph-panel') });
    searchPanel = createSearchPanel({ app, root: qs('#search-pane') });
    colorPicker = createColorPicker({ app, root });
    settingsDialog = createSettingsDialog({ app });
    updateDialog = createUpdateDialog({ app });
    backupDialog = createBackupDialog({ app });
    historyLog = createHistoryLog({ app });
    resizers = createResizers({ app, root });

    applyTheme();
    applyLayout();
    applyIcons();
    app.configureMermaid();
    wireGlobalEvents();

    state.ui.ready = true;
    root.dataset.booting = 'false';
    viewer.renderEmpty();
    chrome.render();
    sidebar.render();

    // The known-vault list is read before anything opens, so the title bar can
    // offer other vaults straight away — even when none is open.
    await app.loadKnownVaults();
    // Closed teaching notes are about the reader rather than about one vault,
    // and the panes decide whether to teach as they paint: read them here, so
    // the first vault already opens quiet where it should.
    await app.loadTutorialSeen();

    // Precedence: a vault named on the command line, then the most recently
    // opened vault from the installation's shared list, then (in a plain
    // browser) the sample vault. That list is the only record of where the
    // reader was: it is written when a vault opens, so it is as fresh as the
    // old per-window key ever was and the two can never disagree.
    let initial = null;
    if (isDesktop) {
      try {
        const fromCli = await backend.startupVault();
        initial = fromCli?.path ?? state.knownVaults[0]?.path ?? null;
      } catch (error) {
        await backend.log('warn', `startup_vault failed: ${error.message}`);
        initial = state.knownVaults[0]?.path ?? null;
      }
    } else {
      initial = '/sample-vault';
    }

    // `?novault=1` skips auto-open: handy for looking at (and testing) the
    // empty state without clearing storage.
    if (new URLSearchParams(location.search).get('novault') === '1') initial = null;

    if (initial) {
      try {
        await app.openVault(initial, { silent: true });
      } catch (error) {
        app.toast(`Could not reopen ${initial}: ${error.message}`, 'warn');
        await backend.log('warn', `auto-open failed: ${error.message}`);
      }
    }
  },

  configureMermaid() {
    const computed = getComputedStyle(document.documentElement);
    const color = (name, fallback) => computed.getPropertyValue(name).trim() || fallback;
    const dark = state.settings.theme !== 'light';
    const bg = color('--bg', dark ? '#0d1117' : '#f6f7f9');
    const raised = color('--bg-raised', dark ? '#131a22' : '#ffffff');
    const sunken = color('--bg-sunken', dark ? '#090c11' : '#eceff3');
    const panel = color('--panel', dark ? '#111823' : '#ffffff');
    const border = color('--border', dark ? '#223040' : '#d6dce4');
    const borderStrong = color('--border-strong', dark ? '#2f4257' : '#bcc6d2');
    const text = color('--text', dark ? '#e6edf3' : '#16202b');
    const textDim = color('--text-dim', dark ? '#9fb0c0' : '#4d5b6a');
    const accent = color('--accent', dark ? '#58a6ff' : '#0b62d0');
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'loose',
      // `base` lets the theme variables below carry the app's palette; the
      // built-in dark/default themes are fixed blues and ignore theme hues.
      theme: 'base',
      fontFamily: '"Segoe UI", system-ui, sans-serif',
      themeVariables: {
        fontSize: '12px',
        ...mermaidThemeVariables({
          dark,
          background: bg,
          raised,
          sunken,
          panel,
          border,
          borderStrong,
          text,
          textDim,
          accent,
        }),
      },
      flowchart: { useMaxWidth: true },
      sequence: { useMaxWidth: true },
      gantt: { fontSize: 12, sectionFontSize: 12 },
    });
  },

  async quit() {
    await backend.log('info', 'viewer exit requested');
    await backend.quit();
  },

  /* ----------------------------------------------------------- updates --
   * Signed self-updates (see src/lib/updater.js). Automatic checks run
   * shortly after a vault opens unless the user turned them off; a manual
   * check from Settings always runs. An announced update waits in
   * `pendingUpdate` until the user asks for it — nothing installs itself.
   */

  scheduleUpdateCheck(delayMs = 4000) {
    clearTimeout(updateCheckTimer);
    if (!isAutoCheckEnabled(state.settings)) return;
    updateCheckTimer = setTimeout(() => {
      app.checkForUpdates({ manual: false }).catch(() => {});
    }, delayMs);
  },

  async checkForUpdates({ manual = true } = {}) {
    if (updateCheckRunning) return null;
    updateCheckRunning = true;
    try {
      const result = await checkForUpdates();
      if (result.status === 'available') {
        pendingUpdate = result.update;
        const summary = summarizeUpdate(result.update);
        await backend.log('info', `update available: ${summary.version}`);
        updateDialog?.show(summary);
        return summary;
      }
      pendingUpdate = null;
      if (manual) {
        if (result.status === 'none') app.toast('Macusanite is up to date', 'ok');
        else app.toast(result.reason, 'warn');
      } else if (result.status === 'unavailable') {
        await backend.log('warn', `update check skipped: ${result.reason}`);
      }
      return null;
    } finally {
      updateCheckRunning = false;
    }
  },

  async installUpdate(summary, onProgress) {
    if (!pendingUpdate) throw new Error('no update is waiting to install');
    const update = pendingUpdate;
    await backend.log('info', `installing update ${summary?.version ?? update.version}`);
    await downloadInstallAndRestart(update, onProgress);
  },

  /* ------------------------------------------------------------ vault -- */

  async openVault(path, options = {}) {
    const openedAt = now();
    const info = await backend.openVault(path);
    state.vault = {
      path: info.path ?? path,
      name: info.name ?? 'Untitled Vault',
      description: info.description ?? '',
      created: info.created ?? null,
    };
    state.settings = mergeSettings(DEFAULT_SETTINGS, info.settings);
    // A vault written by an older build kept its own closed-note record in
    // `settings.json`. It joins the installation's record here, once.
    await app.adoptVaultTutorialSeen();
    state.colors = colorStore.cloneColorSet(info.colors);
    state.ui.expanded = {};
    applyTheme();
    applyLayout();
    applyIcons();
    app.configureMermaid();

    // A different vault: nothing cached from the last one applies, and a search
    // read that is still running is told so by moving its id on.
    state.bodies = {};
    state.current = null;
    searchCorpus = null;
    corpusByPath = null;
    searchHydrating = false;
    searchHydrationId += 1;
    state.search.reading = null;

    // The viewer's own bookkeeping first — it names the vein to land in, which
    // is also the one the index pass should read first.
    const saved = await readMetaJson(META.state, null);
    state.nav = NavHistory.fromJSON(saved?.nav ?? null);
    // A record written by an older version is brought to the current canvas
    // shape as it loads, once, so nothing has to guess later whether a key is
    // missing because it was never set or because that version had no such
    // field. The migration is idempotent and keeps keys it does not know.
    state.world = (saved?.world && typeof saved.world === 'object' && !Array.isArray(saved.world))
      ? Object.fromEntries(Object.entries(saved.world).map(([path, record]) => [path, migrateCanvasRecord(record)]))
      : {};
    // A preset is only ever seed data, so a record that carries none (or a
    // list that cleaned away) takes the built-ins. They are written back with
    // the rest of the state, so the vault owns its palette from then on.
    state.presets = cardPresets(saved?.presets);
    if (saved?.ui?.expanded) state.ui.expanded = { ...saved.ui.expanded };
    if (saved?.ui?.mode === 'edit') state.ui.mode = 'edit';
    if (saved?.ui?.pane === 'search') app.setPane('search');

    // One walk of the vault and one cache file: no vein has been opened yet, so
    // the tree, the graph and every wiki link are already available.
    const scan = await refreshScan();
    const target = pickStartVein(scan.veins, saved);
    const cache = parseCache(await backend.readMeta(META.index));
    const plan = planIndex({ stats: scan.stats ?? [], cache, priority: target });
    adoptIndex(plan, cache);
    state.indexing = {
      total: plan.index.length,
      indexed: indexStore.indexed,
      status: plan.toRead.length ? 'indexing' : 'ready',
      read: 0,
      pending: plan.toRead.length,
    };

    // A save or a rename cut short — the window closed while other veins' links
    // were still following — left its record in `retitles.json`. It is finished
    // here, before the start vein is opened, so that vein's own text is written
    // by this pass instead of under an open draft.
    await app.resumeLinkRewrites();

    if (target) await app.openPath(target, { fromState: true });
    else {
      state.current = null;
      viewer.renderEmpty();
      chrome.render();
      sidebar.render();
      graphPanel.render();
    }

    await app.rememberVaultOpened(state.vault);
    app.watchVault();
    const fromCache = plan.index.length - plan.toRead.length;
    await backend.log(
      'info',
      `vault opened: ${state.vault.path} in ${Math.round(now() - openedAt)} ms — ${state.veins.length} veins, ${fromCache} from the index cache, ${plan.toRead.length} to read`,
    );
    if (!options.silent) {
      app.toast(`Opened “${state.vault.name}” — ${state.veins.length} veins${fromCache ? `, ${fromCache} already indexed` : ''}`, 'ok');
    }

    // Whatever the cache could not describe is read in the background.
    app.startIndexPass(plan);
    app.scheduleUpdateCheck();
  },

  /** Read the installation's shared vault list, so the title bar can offer it. */
  async loadKnownVaults() {
    try {
      state.knownVaults = parseRegistry(await backend.readLocalStorage(REGISTRY_FILE)).vaults;
    } catch (error) {
      state.knownVaults = [];
      await backend.log('warn', `could not read the known vaults: ${error.message}`);
    }
    chrome?.renderIdentity();
  },

  /**
   * Record a vault in the shared list, newest first. It is plain JSON in the
   * installation's storage folder, so the menu survives a restart and can be
   * read or edited by hand.
   */
  async rememberVaultOpened(vault) {
    if (!vault?.path) return;
    const registry = rememberKnownVault(
      { vaults: state.knownVaults },
      { path: vault.path, name: vault.name, lastOpened: Date.now() },
    );
    state.knownVaults = registry.vaults;
    try {
      await backend.writeLocalStorage(REGISTRY_FILE, serializeRegistry(registry));
    } catch (error) {
      await backend.log('warn', `could not record the known vaults: ${error.message}`);
    }
    chrome?.renderIdentity();
  },

  /** Vaults the title-bar menu offers: every known vault except the open one. */
  switchableVaults() {
    return selectKnownVaults(state.knownVaults, { current: state.vault?.path ?? null });
  },

  /**
   * Run a change of vault only once the open vein's draft is on disk.
   *
   * The draft is the only copy of the last words typed — autosave is a short
   * clock, not a promise — and every way of opening another vault replaces it
   * with that vault's start vein. A save that leaves the draft dirty (a locked
   * section, a failed write, unresolved merge markers) keeps the reader in the
   * vault their words belong to, with a note saying why.
   *
   * @param {() => Promise<unknown>} change opens or creates the other vault
   * @returns {Promise<boolean>} whether the change ran
   */
  async saveDraftThen(change) {
    // The switch owns the draft from here: a timer left running would fire
    // against whatever vault is open by then.
    clearTimeout(autosaveTimer);
    const left = state.vault?.name || 'this vault';
    return switchWithSavedDraft({
      isDirty: () => Boolean(state.current && state.dirty),
      save: async () => {
        // Autosave never writes our merge markers into a vein, and neither does
        // this: a write the reader cannot see coming must not leave `<<<<<<<`
        // in a file. The markers are the reader's to resolve first.
        if (hasMergeMarkers(state.draft)) throw new Error('unresolved merge markers');
        await app.saveCurrent({ silent: true });
      },
      open: change,
      cancel: (error) => {
        if (error?.message === 'unresolved merge markers') {
          app.toast(`Resolve the merge markers in “${left}” before switching vaults`, 'warn', 5200);
          return;
        }
        app.toast(`The draft in “${left}” could not be saved, so it stayed open`, 'warn', 4400);
        if (error) backend.log('warn', `a draft was not saved before a vault change: ${error.message}`);
      },
    });
  },

  /** Switch to a vault picked from the title-bar menu. */
  async openKnownVault(path) {
    if (!path || path === state.vault?.path) return;
    await app.saveDraftThen(async () => {
      try {
        await app.openVault(path);
      } catch (error) {
        app.toast(`Could not open “${path}”: ${error.message}`, 'error');
        await backend.log('warn', `could not switch to ${path}: ${error.message}`);
      }
    });
  },

  /**
   * Re-read the vault from disk. One walk: the tree, the vein list and every
   * vein's stat. Bodies are not touched — a vein is read when it is needed.
   * @param {{tree?: boolean, index?: boolean}|true} [options]
   */
  async reloadVault(options = {}) {
    if (!state.vault) return;
    const opts = options === true ? { tree: true, index: true } : options;
    if (opts.tree !== false) {
      const scan = await refreshScan();
      // Keep the index in step with the vein list: a vein that appeared is a
      // stub until something reads it, and one that vanished takes its cached
      // entry with it.
      const known = new Set(indexStore.list.map((entry) => entry.path));
      for (const path of scan.veins) if (!known.has(path)) indexStore.replace(stubEntry(path));
      const gone = indexStore.list.filter((entry) => !scan.veins.includes(entry.path)).map((entry) => entry.path);
      if (gone.length) forgetPaths(gone);
      state.indexing = { ...state.indexing, total: indexStore.total, indexed: indexStore.indexed };
      invalidateSearch();
      sidebar?.render();
      if (opts.index) app.startIndexPass();
    } else if (opts.index) {
      app.startIndexPass();
    }
  },

  /* ---------------------------------------------------------- the index --
   * A vault is opened by describing it, not by reading it. The walk above says
   * which veins exist and when each last changed; `.macusanite/index.json` says
   * what every unchanged vein contains (its headings, links, tags and colours),
   * so only what moved is ever opened — here in the background, a chunk at a
   * time, so the window is usable throughout.
   */

  /**
   * Index what the cache could not describe yet.
   * @param {object|null} [plan] from {@link planIndex}; one is worked out when
   *   omitted, which is what a reload wants
   */
  startIndexPass(plan = null) {
    const pass = plan ?? planIndexNow(state.current?.path ?? null);
    const id = ++indexPassId;
    if (pass.removed.length) forgetPaths(pass.removed);

    // The plan may predate the open document, which indexes itself as it
    // renders: a vein whose cache record is fresh again is already described.
    const pending = pass.toRead.filter((path) => !cacheIsFresh(path));
    state.indexing = {
      total: indexStore.total,
      indexed: indexStore.indexed,
      status: pending.length ? 'indexing' : 'ready',
      read: 0,
      pending: pending.length,
    };
    sidebar?.render();

    if (!pending.length) {
      // Every vein came straight from the cache: nothing to read, and the file
      // on disk already says so.
      invalidateSearch();
      graphPanel?.render();
      return;
    }

    (async () => {
      const started = now();
      let read = 0;
      try {
        for (let i = 0; i < pending.length; i += INDEX_CHUNK) {
          if (indexPassId !== id) return; // superseded by a newer pass
          const slice = pending.slice(i, i + INDEX_CHUNK);
          await Promise.all(slice.map((path) => indexPath(path)));
          read += slice.length;
          state.indexing = { total: indexStore.total, indexed: indexStore.indexed, status: 'indexing', read, pending: pending.length };
          // A vault big enough to take a while gets its cache written as it
          // goes, so quitting in the middle does not throw the work away.
          if (read % (INDEX_CHUNK * INDEX_FLUSH_EVERY) === 0) await app.persistIndexCache();
          else app.scheduleIndexPersist();
          scheduleLiveRefresh();
          sidebar?.render();
          await yieldToUi();
        }
      } catch (error) {
        await backend.log('warn', `indexing stopped early: ${error.message}`);
      }
      if (indexPassId !== id) return;
      state.indexing = { total: indexStore.total, indexed: indexStore.indexed, status: 'ready', read, pending: pending.length };
      sidebar?.render();
      await app.persistIndexCache();
      await backend.log(
        'info',
        `indexed ${read} vein${read === 1 ? '' : 's'} in ${Math.round(now() - started)} ms (${indexStore.indexed}/${indexStore.total} described)`,
      );
      invalidateSearch();
      graphPanel?.render();
    })();
  },

  /** Re-index veins the viewer itself just wrote, from text it already has. */
  async reindex(paths, options = {}) {
    for (const path of [].concat(paths)) {
      if (!path) continue;
      // Our own write moved the file, so the stat the walk produced is stale.
      const stat = await safeStat(path);
      if (stat) indexStats.set(path, stat);
      await indexPath(path, { ...options, stat: stat ?? undefined });
    }
    app.scheduleIndexPersist();
    scheduleLiveRefresh();
    invalidateSearch();
  },

  /** Write `.macusanite/index.json`, a little after the last change. */
  scheduleIndexPersist() {
    clearTimeout(cacheTimer);
    cacheTimer = setTimeout(() => app.persistIndexCache(), INDEX_WRITE_DELAY_MS);
  },

  async persistIndexCache() {
    clearTimeout(cacheTimer);
    cacheTimer = null;
    if (!state.vault) return;
    const known = new Set(state.veins);
    const entries = {};
    for (const [path, record] of Object.entries(cacheRecords)) {
      // A stub is not worth caching, and a vein that is gone is not worth
      // keeping: the file is a description of *this* vault. An mtime of 0 is
      // kept, because that is what a platform that will not report one gives —
      // the size still has to match for the entry to count as fresh.
      if (!known.has(path) || !record?.entry || isStub(record.entry)) continue;
      entries[path] = record;
    }
    cacheRecords = entries;
    try {
      // `record: false`: the cache is bookkeeping, not an edit to undo.
      await backend.writeMeta(META.index, serializeCache(entries, { generated: new Date().toISOString() }), 'index cache', false);
    } catch (error) {
      await backend.log('warn', `could not write the index cache: ${error.message}`);
    }
  },

  /* ------------------------------------------------------- live vault --
   * The Rust side re-arms its watcher whenever a vault is opened; this only
   * manages the frontend subscription. In a plain browser the same hook fires
   * when another tab edits the shared virtual vault.
   */

  watchVault() {
    app.stopWatching();
    if (!state.vault) return;
    try {
      const off = onVaultChange((payload) => {
        app.applyExternalChanges(payload);
      });
      // A plain browser has no filesystem watcher to subscribe to.
      unwatchVault = typeof off === 'function' ? off : null;
      state.ui.watching = unwatchVault !== null;
    } catch (error) {
      state.ui.watching = false;
      backend.log('warn', `could not watch the vault: ${error?.message ?? error}`);
    }
    chrome?.renderIdentity();
  },

  stopWatching() {
    try {
      unwatchVault?.();
    } catch {
      /* the window is going away anyway */
    }
    unwatchVault = null;
    state.ui.watching = false;
  },

  /**
   * React to changes made outside the viewer: the tree, the document index and
   * the graph all catch up without a reload. Batches queue, so a burst of
   * filesystem events cannot interleave two refreshes.
   */
  async applyExternalChanges(payload) {
    if (!state.vault) return;
    externalQueue.push(payload ?? {});
    if (externalBusy) return;
    externalBusy = true;
    try {
      while (externalQueue.length) {
        await applyExternalBatch(externalQueue.shift());
      }
    } catch (error) {
      await backend.log('warn', `external change refresh failed: ${error.message}`);
    } finally {
      externalBusy = false;
    }
  },

  /* ------------------------------------------------------- live metadata --
   * `settings.json` and `colors.json` are made to be edited by hand, so the
   * watcher follows them and this puts a hand-edit into the window that is
   * already open. Everything else in `.macusanite` stays the viewer's own.
   */

  /**
   * Apply metadata edited outside the viewer.
   *
   * Each file is re-read, spread over the defaults and re-rendered: the theme and
   * font size, the panel widths, every colour swatch and graph edge, the graph's
   * own options, and the settings dialog if it is on screen. Nothing is written
   * back and nothing enters the undo stack — reading a file is not an edit.
   *
   * The viewer's own writes are the awkward case: a save of ours would otherwise
   * come back as "changed outside the viewer" and be re-applied over the change
   * that was just made. So a write that is scheduled or in flight wins, and the
   * external change is applied when that write lands ({@link flushDeferredMeta}).
   *
   * @param {string[]} paths vault-relative paths, as `metaChanges` reports them
   * @returns {Promise<string[]>} the files that actually said something new
   */
  async applyExternalMeta(paths = []) {
    const applied = [];
    for (const path of paths) {
      const name = path.split('/').pop();
      if (!isLiveMeta(path)) continue;
      if (app.metaWritePending(name)) {
        deferredMeta.add(name);
        continue;
      }
      if (await applyMetaFromDisk(name)) applied.push(path);
    }
    if (applied.length) {
      await backend.log('info', `applied from disk (edited outside the viewer): ${applied.join(', ')}`);
    }
    return applied;
  },

  /** Is a write of ours to this metadata file scheduled or in flight? */
  metaWritePending(name) {
    if (name === META.settings) return app.persistSettings.pending();
    if (name === META.colors) return app.persistColors.pending();
    return false;
  },

  /**
   * A metadata write of ours has landed: if the file changed while it was on its
   * way, that change is someone else's and is applied now.
   */
  async flushDeferredMeta(name) {
    if (!deferredMeta.delete(name)) return;
    const applied = await app.applyExternalMeta([`.macusanite/${name}`]);
    if (applied.length) app.toast(describeMeta(applied), 'info', 4200);
  },

  /* -------------------------------------------------------------- search --
   * Vault-wide search shares the sidebar with the tree: results are a place you
   * read *from*, so the reader keeps them (and their hits) while following a
   * result into the document.
   */

  /** Show one of the two sidebar panes. */
  setPane(pane) {
    state.ui.pane = pane === 'search' ? 'search' : 'tree';
    qs('#tree-pane').classList.toggle('hidden', state.ui.pane !== 'tree');
    qs('#search-pane').classList.toggle('hidden', state.ui.pane !== 'search');
    if (state.ui.pane !== 'search') {
      // Leaving the pane drops the highlights, so the page reads normally again.
      state.search.hits = 0;
      state.search.hitIndex = 0;
      viewer.clearHits();
    }
    sidebar.render();
    if (state.ui.pane === 'search') searchPanel.render();
    app.scheduleStatePersist();
  },

  /** Open the search pane, optionally with a query already in it. */
  openSearch(query) {
    const existing = typeof query === 'string' ? query : state.search.query;
    app.setPane('search');
    searchPanel.setQuery(existing);
    app.runSearch(existing);
    searchPanel.focus(Boolean(existing));
  },

  /**
   * Search the whole vault.
   *
   * Cheap enough to run on every keystroke: the corpus is cached until the
   * index changes, and only the open vein (whose editor may hold unsaved text)
   * is patched per query.
   */
  runSearch(query) {
    const value = String(query ?? '');
    const docs = searchDocs();
    const found = tokenize(value).length
      ? searchVault({ docs, query: value, limit: 80 })
      : { query: value, terms: [], total: 0, scanned: docs.length, results: [] };

    state.search.query = value;
    state.search.terms = found.terms;
    state.search.results = found.results;
    state.search.total = found.total;
    state.search.scanned = found.scanned;
    state.search.activeIndex = 0;
    searchHighlights();
    searchPanel?.render();
    // Title, heading and tag matches are already final; body matches need the
    // text, so anything unread starts arriving from here.
    if (found.terms.length) hydrateForSearch();
  },

  moveSearchSelection(delta) {
    const search = state.search;
    if (!search.results.length) return;
    search.activeIndex = Math.max(0, Math.min(search.results.length - 1, search.activeIndex + delta));
    searchPanel.render();
  },

  /** Open a result and land on its first hit. */
  async openSearchResult(path) {
    const at = state.search.results.findIndex((result) => result.path === path);
    if (at !== -1) state.search.activeIndex = at;
    await app.openPath(path);
    app.searchHit(0);
    searchPanel.render();
  },

  /** Step through the hits marked on the open page. */
  searchHit(delta) {
    const { index, count } = viewer.goToHit(delta);
    state.search.hits = count;
    state.search.hitIndex = index;
    searchPanel?.render();
  },

  async chooseAndOpenVault() {
    const path = await backend.pickFolder();
    if (!path) return;
    await app.saveDraftThen(async () => {
      try {
        await app.openVault(path);
      } catch (error) {
        app.toast(`Could not open that folder: ${error.message}`, 'error');
      }
    });
  },

  async createVaultInteractive() {
    const path = await backend.pickFolder();
    if (!path) return;
    const name = await askText({
      title: 'Create a vault',
      label: 'Vault name',
      value: path.split(/[\\/]/).filter(Boolean).pop() ?? 'New Vault',
      hint: `Macusanite will add a .macusanite folder in ${path}`,
      confirmLabel: 'Create vault',
    });
    if (!name) return;
    await app.saveDraftThen(async () => {
      try {
        await backend.createVault(path, name, '');
        await app.openVault(path);
      } catch (error) {
        app.toast(`Could not create the vault: ${error.message}`, 'error');
      }
    });
  },

  async updateVaultMeta(patch) {
    if (!state.vault) return;
    const next = mergeVaultMeta({ ...state.vault, ...patch });
    state.vault = { ...state.vault, ...next };
    await backend.writeMeta(META.vault, `${JSON.stringify(next, null, 2)}\n`, 'vault details');
    await refreshHistory();
    chrome.renderIdentity();
    app.toast('Vault details saved', 'ok');
  },

  /** Web links open in the system browser, never inside the vault window. */
  async openExternal(url) {
    try {
      await backend.openExternal(url);
      await backend.log('info', `opened externally: ${url}`);
    } catch (error) {
      app.toast(`Could not open ${url}: ${error.message}`, 'warn');
    }
  },

  async revealMetaFolder() {
    if (!state.vault) return;
    try {
      const target = await backend.reveal();
      app.toast(`Opened ${target} — vault.json, settings.json, colors.json, history.json, logs/`, 'info', 5200);
    } catch (error) {
      app.toast(`Could not open the metadata folder: ${error.message}`, 'warn');
    }
  },

  /* ---------------------------------------------------------- documents */

  async openPath(path, options = {}) {
    if (!path) return;
    const normalized = path.replace(/\\/g, '/');
    try {
      const text = await readVein(normalized);
      const { data, body } = parseFrontmatter(text);
      const meta = documentMeta(data);
      state.current = {
        path: normalized,
        text,
        body,
        raw: text,
        frontmatter: data,
        meta,
        headings: [],
        readOnly: Boolean(state.virtualDocs[normalized]) || !isMarkdown(normalized),
      };
      // Whatever was open before is gone, and with it any question about it.
      clearClash('another vein was opened');
      state.draft = text;
      markDirty(false);
      state.lockedBlocked = [];
      state.lockedNotice = '';
      state.current.headings = buildDocumentIndex({ [normalized]: text })[0]?.headings ?? [];
      // The reader just paid for this read: describe the vein with it, so the
      // link resolution, the graph and the search corpus all see it.
      await indexPath(normalized, { text });
      app.scheduleIndexPersist();

      // A vein marked as Worldbuilding opens as a graph; any other vein the
      // reader is not editing opens as text, even if they arrived from one.
      const worldRecord = state.world[normalized];
      if (!state.current.readOnly) {
        if (worldRecord?.marked) state.ui.mode = 'world';
        else if (state.ui.mode === 'world') state.ui.mode = 'read';
      }

      if (!options.fromState) {
        state.nav.push({
          path: normalized,
          section: options.section ?? '',
          title: meta.title ?? titleFromPath(normalized),
          via: options.via ?? null,
        });
      } else if (!state.nav.current) {
        state.nav.push({ path: normalized, title: meta.title ?? titleFromPath(normalized) });
      }

      await viewer.render(state.current);
      await app.refreshGraph();
      chrome.render();
      sidebar.render();
      app.scheduleStatePersist();

      // Anchors arrive either as a slug or as the raw heading text; slugify is
      // idempotent, so normalising here covers both, including `[[Note#Sieve series]]`.
      const requested = options.anchor ?? options.section ?? '';
      const anchor = requested ? slugify(String(requested).replace(/^\^/, '')) : '';
      viewer.scrollToAnchor(anchor);

      const heading = anchor ? state.current.headings.find((h) => h.anchor === anchor) : null;
      if (heading && state.nav.current?.path === normalized) state.nav.current.section = heading.text;
      chrome.render();

      document.title = `${meta.title ?? titleFromPath(normalized)} — ${state.vault?.name ?? 'Macusanite'}`;
    } catch (error) {
      app.toast(`Could not open ${path}: ${error.message}`, 'error');
      await backend.log('error', `open failed: ${path}: ${error.message}`);
    }
  },

  resolveLink(link, fromPath) {
    if (link.samePage) {
      const anchor = link.section ? slugify(String(link.section).replace(/^\^/, '')) : '';
      // The open document is the one place the draft is ahead of the index, so
      // its links are checked against the headings the draft has now.
      const sectionMissing = missingSection(link, {
        path: fromPath,
        index: state.index,
        headings: state.current?.path === fromPath ? state.current.headings : null,
      });
      return {
        ok: true,
        path: fromPath,
        anchor,
        label: link.section || 'this page',
        ghost: false,
        sectionMissing,
      };
    }
    const resolved = resolveTarget(link, fromPath, state.index);
    return {
      ...resolved,
      label: resolved.ok && resolved.path ? (state.index.find((d) => d.path === resolved.path)?.title ?? titleFromPath(resolved.path)) : titleFromPath(link.target ?? ''),
      ghost: !resolved.ok,
    };
  },

  backlinksFor(path) {
    if (!path) return [];
    const needle = path.toLowerCase();
    const stem = path.split('/').pop().replace(/\.(md|markdown|mdx)$/i, '').toLowerCase();
    const out = [];
    for (const doc of state.index) {
      if (doc.path === path) continue;
      for (const link of doc.links) {
        const target = String(link.target ?? '').toLowerCase();
        if (!target) continue;
        const matches = target === needle
          || target === stem
          || target === needle.replace(/\.(md|markdown|mdx)$/i, '')
          || target.endsWith(`/${stem}`);
        if (matches) {
          out.push({ path: doc.path, title: doc.title, context: link.section ? `§ ${link.section}` : '' });
          break;
        }
      }
    }
    return out.sort((a, b) => a.title.localeCompare(b.title));
  },

  /* ------------------------------------------------------------ editing */

  setDraft(text) {
    const anchors = state.current ? app.lockedContentAnchors(state.current.path) : [];
    let next = text;
    if (anchors.length) {
      const enforced = enforceLockedSource(state.current.raw ?? '', text, anchors);
      if (!enforced.ok) {
        state.draft = text;
        state.lockedBlocked = enforced.blocked;
        const signature = `blocked:${enforced.blocked.join('|')}`;
        if (state.lockedNotice !== signature) {
          state.lockedNotice = signature;
          app.toast('A locked section cannot be changed in the source — undo that change or revert to save', 'warn', 3200);
        }
        markDirty(true);
        app.scheduleAutosave();
        return;
      }
      next = enforced.text;
      if (enforced.enforced) {
        const signature = 'restored';
        if (state.lockedNotice !== signature) {
          state.lockedNotice = signature;
          app.toast('Locked sections are read-only — changes there were not kept', 'warn', 2200);
        }
      } else {
        state.lockedNotice = '';
      }
      state.lockedBlocked = [];
    }
    state.draft = next;
    markDirty(state.current ? next !== state.current.raw : false);
    app.scheduleAutosave();
  },

  toggleEdit() {
    if (!state.current || state.current.readOnly) return;
    state.ui.mode = state.ui.mode === 'edit' ? 'read' : 'edit';
    viewer.render(state.current);
    app.scheduleStatePersist();
  },

  /** Switch the centre pane between the reader, the source editor and the canvas. */
  setMode(mode) {
    if (!state.current) return;
    const next = mode === 'edit' || mode === 'world' ? mode : 'read';
    if (next !== 'read' && state.current.readOnly) return;
    state.ui.mode = next;
    viewer.render(state.current);
    // Arriving from the canvas the draft is newer than the file on disk, and a
    // re-render fills the textarea from the saved text: put the draft back.
    if (next === 'edit') viewer.syncEditor(state.draft);
    app.scheduleStatePersist();
  },

  /** The upper-right switch: the same vein as notes rather than as lines. */
  toggleWorldbuilding() {
    if (!state.current || state.current.readOnly) return;
    const next = state.ui.mode === 'world' ? 'read' : 'world';
    // Looking at a vein as worldbuilding marks it as one: it will open the
    // same way next time. Switching back does not unmark — the toolbar can.
    if (next === 'world') app.markWorld(state.current.path, true);
    app.setMode(next);
  },

  /* ------------------------------------------------------ worldbuilding -- */

  /** The saved worldbuilding record for a vein, or null when it has none. */
  worldRecord(path) {
    return state.world[path] ?? null;
  },

  /** True when this vein opens as a worldbuilding graph. */
  isWorldMarked(path) {
    return Boolean(state.world[path]?.marked);
  },

  /** Anchors whose markdown is locked read-only in this vein's source. */
  lockedContentAnchors(path) {
    const record = state.world[path];
    if (!record) return [];
    return [...lockedAnchorsOf(record.groups ?? {}, record.locked ?? {})];
  },

  /**
   * Mark (or unmark) a vein as Worldbuilding. The layout and relationships
   * are kept either way, so unmarking is not a loss and re-marking restores
   * the graph.
   */
  markWorld(path, marked) {
    if (!path) return null;
    const record = { ...state.world[path], marked: Boolean(marked) };
    // A migration leaves empty containers behind (`groups: {}` and the like),
    // and those are not work: only something actually in the record is.
    const holdsSomething = (value) => {
      if (value === null || value === undefined || value === false || value === '') return false;
      if (Array.isArray(value)) return value.length > 0;
      if (typeof value === 'object') return Object.keys(value).length > 0;
      return true;
    };
    const keepsWork = ['positions', 'relations', 'bondNotes', 'types', 'fields', 'folded', 'view', 'groups', 'colors', 'images', 'resources', 'pinned', 'locked', 'annotations', 'routing', 'pushAside', 'history', 'cardModes', 'cardSizes', 'cardDims', 'stack', 'collapsedGroups', 'savedViews']
      .some((part) => holdsSomething(record[part]));
    if (record.marked || keepsWork) state.world[path] = record;
    else delete state.world[path];
    app.scheduleStatePersist();
    return state.world[path] ?? null;
  },

  /** Connector display preferences for a vein; a view choice, not canvas work. */
  saveWorldRouting(path, routing) {
    if (!path || !routing || typeof routing !== 'object') return null;
    const next = normalizeRouting(routing);
    state.world[path] = { ...state.world[path], routing: next };
    app.scheduleStatePersist();
    return next;
  },

  /** Whether drags push free cards aside for this vein; a view preference. */
  saveWorldPushAside(path, enabled) {
    if (!path) return false;
    const record = { ...(state.world[path] ?? {}) };
    if (enabled) record.pushAside = true;
    else delete record.pushAside;
    state.world[path] = record;
    app.scheduleStatePersist();
    return Boolean(enabled);
  },

  /** Free-floating annotations for a vein, keyed by annotation id. */
  saveWorldAnnotations(path, annotations) {
    if (!path || !annotations || typeof annotations !== 'object') return {};
    const next = cleanAnnotations(annotations);
    state.world[path] = { ...state.world[path], annotations: next };
    app.scheduleStatePersist();
    return next;
  },

  /** Card positions, keyed by note anchor; absent anchors sit on the grid. */
  saveWorldLayout(path, positions) {
    if (!path || !positions || typeof positions !== 'object') return;
    state.world[path] = { ...state.world[path], positions: cleanPositions(positions) };
    app.scheduleStatePersist();
  },

  /** Assert the relationship kind of one connection; returns the vein's record. */
  setWorldRelation(path, fromAnchor, toAnchor, kind) {
    const relations = setRelation(state.world[path]?.relations ?? {}, fromAnchor, toAnchor, kind);
    state.world[path] = { ...state.world[path], relations };
    app.scheduleStatePersist();
    return relations;
  },

  /** Remove one asserted directed relationship, leaving all other bonds. */
  removeWorldRelation(path, fromEndpoint, toEndpoint) {
    if (!path || !fromEndpoint || !toEndpoint) return {};
    const relations = { ...(state.world[path]?.relations ?? {}) };
    delete relations[relationKey(fromEndpoint, toEndpoint)];
    // The note explained this bond; with the bond gone it has nothing to say.
    const bondNotes = { ...(state.world[path]?.bondNotes ?? {}) };
    delete bondNotes[relationKey(fromEndpoint, toEndpoint)];
    delete bondNotes[relationKey(toEndpoint, fromEndpoint)];
    state.world[path] = { ...state.world[path], relations, bondNotes: cleanBondNotes(bondNotes) };
    app.scheduleStatePersist();
    return relations;
  },

  /**
   * The sentence or citation a bond carries, or nothing when it has none.
   * Keyed by the pair, so a note written from either end of the wire reads
   * back from both; an empty text removes it.
   */
  setWorldBondNote(path, fromEndpoint, toEndpoint, text) {
    if (!path || !fromEndpoint || !toEndpoint) return {};
    const record = state.world[path] ?? {};
    const key = relationKey(fromEndpoint, toEndpoint);
    const bondNotes = { ...(record.bondNotes ?? {}) };
    const clean = cleanBondNotes({ [key]: text })[key] ?? '';
    // One note per pair: writing the other way round replaces, never doubles.
    delete bondNotes[relationKey(toEndpoint, fromEndpoint)];
    if (clean) bondNotes[key] = clean;
    else delete bondNotes[key];
    state.world[path] = { ...record, bondNotes: cleanBondNotes(bondNotes) };
    app.scheduleStatePersist();
    return state.world[path].bondNotes;
  },

  /**
   * Replace the whole asserted-bond and bond-note maps for one vein. Used by
   * the canvas when one gesture moves or removes several bonds at once, so
   * the write lands as a single change.
   */
  saveWorldBonds(path, relations, bondNotes) {
    if (!path) return null;
    state.world[path] = {
      ...state.world[path],
      relations: { ...(relations ?? {}) },
      bondNotes: cleanBondNotes(bondNotes ?? {}),
    };
    app.scheduleStatePersist();
    return { relations: state.world[path].relations, bondNotes: state.world[path].bondNotes };
  },

  /**
   * Put the canvas record back as one undo step found it: positions, groups,
   * relationships, folds, node types, structured fields, pins and the camera
   * together, so a step is never half applied. The view is stored in the
   * same anchor form saveWorldView keeps.
   */
  restoreWorldCanvas(path, canvas) {
    if (!path) return;
    state.world[path] = { ...state.world[path], ...canvasRecordPatch(canvas ?? {}) };
    app.scheduleStatePersist();
  },

  /**
   * The vein's canvas undo/redo stacks, as persisted JSON snapshots. Canvas
   * history belongs to the canvas — never the vein's markdown undo — but it
   * survives a reload, like the layout it rewinds.
   */
  saveWorldHistory(path, history) {
    if (!path) return null;
    const next = cleanHistoryStack(history);
    state.world[path] = { ...state.world[path], history: next };
    app.scheduleStatePersist();
    return next;
  },

  /** Forget every asserted relationship touching a deleted endpoint. */
  dropWorldRelations(path, endpoint) {
    const relations = dropRelations(state.world[path]?.relations ?? {}, endpoint);
    const bondNotes = Object.fromEntries(Object.entries(state.world[path]?.bondNotes ?? {})
      .filter(([key]) => {
        const [from, to] = key.split('->');
        return from !== endpoint && to !== endpoint;
      }));
    state.world[path] = { ...state.world[path], relations, bondNotes: cleanBondNotes(bondNotes) };
    app.scheduleStatePersist();
    return relations;
  },

  /** Set a note's type (note, stat, skill, …), or clear it with null; returns the vein's type record. */
  setWorldNodeType(path, anchor, type) {
    const types = setNodeType(state.world[path]?.types ?? {}, anchor, type);
    state.world[path] = { ...state.world[path], types };
    app.scheduleStatePersist();
    return types;
  },

  /**
   * Set one of a note's structured fields (a stat's value, a skill's level,
   * …); returns the vein's fields record.
   */
  setWorldNodeField(path, anchor, type, field, value) {
    const fields = setNodeField(state.world[path]?.fields ?? {}, type, anchor, field, value);
    state.world[path] = { ...state.world[path], fields };
    app.scheduleStatePersist();
    return fields;
  },

  /** Forget one field on a node — used to retire a table's old JSON grid. */
  dropWorldNodeField(path, anchor, field) {
    const fields = dropNodeField(state.world[path]?.fields ?? {}, anchor, field);
    state.world[path] = { ...state.world[path], fields };
    app.scheduleStatePersist();
    return fields;
  },

  /**
   * Set a note's explicit colour, overriding its type's colour on the
   * canvas. A falsy colour forgets the override, and the type's colour
   * shows through again. Returns the vein's colours record.
   */
  setWorldNodeColor(path, anchor, color) {
    const colors = { ...(state.world[path]?.colors ?? {}) };
    if (color) colors[anchor] = color;
    else delete colors[anchor];
    state.world[path] = { ...state.world[path], colors };
    app.scheduleStatePersist();
    return colors;
  },

  /**
   * Set (or, with null, forget) one node's embedded image: a vault-relative
   * file reference the canvas draws as the node's medium-sized icon.
   * Returns the vein's images record.
   */
  setWorldNodeImage(path, anchor, ref) {
    if (!path || !anchor) return {};
    const images = { ...(state.world[path]?.images ?? {}) };
    if (ref) images[anchor] = ref;
    else delete images[anchor];
    state.world[path] = { ...state.world[path], images };
    app.scheduleStatePersist();
    return images;
  },

  /**
   * Set (or clear, with an empty entry) one node's resources: attached files
   * and web URLs shown on the card. Files are references into
   * `.macusanite/node-files/`; both lists are cleaned here, so the record can
   * never point at a foreign path or a non-web URL.
   */
  setWorldNodeResources(path, anchor, entry) {
    if (!path || !anchor) return {};
    const resources = { ...(state.world[path]?.resources ?? {}) };
    const clean = cleanNodeResources({ [anchor]: entry })[anchor];
    if (clean) resources[anchor] = clean;
    else delete resources[anchor];
    state.world[path] = { ...state.world[path], resources };
    app.scheduleStatePersist();
    return resources;
  },

  /**
   * Write one node's downscaled image (a data URL) to its file under
   * `.macusanite/node-images/`, unrecorded: the reference in `state.json`
   * is what history steps, not every pixel of the image.
   */
  async writeNodeImageFile(metaName, dataUrl) {
    return backend.writeMeta(metaName, dataUrl, 'node image', false);
  },

  /** Read a node image file back as a data URL for the canvas to draw. */
  async readNodeImageFile(metaName) {
    return backend.readMeta(metaName);
  },

  /**
   * Delete a node image file that nothing references any more, unrecorded:
   * the reference in `state.json` (and its history snapshots) is what undo
   * steps, so the canvas only calls this for files no snapshot names.
   */
  async deleteNodeImageFile(metaName) {
    return backend.deleteMeta(metaName);
  },

  /** Every node-image file any vein's record or history still references. */
  referencedNodeImageMetaNames() {
    return referencedNodeImageMetaNames({ worlds: state.world });
  },

  /**
   * Write one attached file (a data URL) under `.macusanite/node-files/`,
   * unrecorded: the card's record names the file, and history steps the name.
   */
  async writeNodeAttachmentFile(metaName, dataUrl) {
    return backend.writeMeta(metaName, dataUrl, 'node attachment', false);
  },

  /** Read one attached file back as a data URL. */
  async readNodeAttachmentFile(metaName) {
    return backend.readMeta(metaName);
  },

  /** Delete an attached file nothing references any more. */
  async deleteNodeAttachmentFile(metaName) {
    return backend.deleteMeta(metaName);
  },

  /**
   * Open one attached file: the desktop shell hands it to the OS default
   * application; a browser has no filesystem to open, so it downloads the
   * stored data URL instead. Both paths name the same `.macusanite` file.
   */
  async openNodeAttachmentFile(metaName, name) {
    if (!metaName) return;
    if (isDesktop) {
      await backend.openAttachment(metaName);
      await backend.log('info', `opened attachment: ${metaName}`);
      return;
    }
    const dataUrl = await backend.readMeta(metaName);
    if (!dataUrl) throw new Error('the attachment file is missing');
    const link = el('a', { href: dataUrl, download: name || metaName.split('/').pop() });
    document.body.append(link);
    link.click();
    link.remove();
  },

  /** Every attachment file any vein's record or history still references. */
  referencedNodeFileMetaNames() {
    return referencedNodeFileMetaNames({ worlds: state.world });
  },

  /**
   * Pin a note where it stands: Arrange works around pinned cards instead
   * of moving them. Returns the vein's pinned record.
   */
  setWorldNodePin(path, anchor, pin) {
    if (!path || !anchor) return {};
    const next = { ...(state.world[path]?.pinned ?? {}) };
    if (pin) next[anchor] = true;
    else delete next[anchor];
    state.world[path] = { ...state.world[path], pinned: next };
    app.scheduleStatePersist();
    return next;
  },

  /**
   * Lock one node's content read-only: its markdown, type, fields, colour
   * and image can no longer change, but the card itself can still be moved
   * (unless pinned) and linked. `'frozen'` is the Static variant of the same
   * lock; it behaves as locked and is distinguished by its snowflake icon.
   * Returns the vein's locked record.
   */
  setWorldNodeLock(path, anchor, lock) {
    if (!path || !anchor) return {};
    const next = { ...(state.world[path]?.locked ?? {}) };
    if (lock === 'frozen') next[anchor] = 'frozen';
    else if (lock) next[anchor] = true;
    else delete next[anchor];
    state.world[path] = { ...state.world[path], locked: next };
    app.scheduleStatePersist();
    return next;
  },

  /**
   * A card's display mode — `full` (default, stored nowhere), `compact`, or
   * `thumbnail`. Record state like folds, so undo and reopen both keep it.
   */
  setWorldCardMode(path, anchor, mode) {
    if (!path || !anchor) return null;
    const all = cleanCardModes({ ...(state.world[path]?.cardModes ?? {}), [anchor]: mode });
    const record = { ...state.world[path], cardModes: all };
    if (!Object.keys(all).length) delete record.cardModes;
    state.world[path] = record;
    app.scheduleStatePersist();
    return all;
  },

  /**
   * A card's height: `content` fits the card to its prose, `fixed` keeps the
   * standard box with scrolling prose. Stored per node like a card mode so a
   * node can override the vault's default either way; record state, so undo
   * and reopen both keep it.
   */
  setWorldCardSize(path, anchor, size) {
    if (!path || !anchor) return null;
    const all = cleanCardSizes({ ...(state.world[path]?.cardSizes ?? {}), [anchor]: size });
    const record = { ...state.world[path], cardSizes: all };
    if (!Object.keys(all).length) delete record.cardSizes;
    state.world[path] = record;
    app.scheduleStatePersist();
    return all;
  },

  /**
   * A dragged card's size, in canvas pixels. `null` puts the card back on the
   * standard box. Record state like a card mode, so undo and reopen both keep
   * it.
   */
  setWorldCardDims(path, anchor, dims) {
    if (!path || !anchor) return null;
    const current = { ...(state.world[path]?.cardDims ?? {}) };
    if (dims) current[anchor] = dims;
    else delete current[anchor];
    const all = cleanCardDims(current);
    const record = { ...state.world[path], cardDims: all };
    if (!Object.keys(all).length) delete record.cardDims;
    state.world[path] = record;
    app.scheduleStatePersist();
    return all;
  },

  /**
   * The cards' stacking order, bottom to top, by note anchor. Unlike a card's
   * box this is not geometry: it decides which card paints over which, and it
   * is saved with the vein so an ordered stack reopens as it was left.
   */
  saveWorldStack(path, stack) {
    if (!path) return [];
    const next = cleanStackOrder(stack);
    const record = { ...state.world[path], stack: next };
    if (!next.length) delete record.stack;
    state.world[path] = record;
    app.scheduleStatePersist();
    return next;
  },

  /** Replace the set of groups collapsed on this canvas (saved lenses use this). */
  saveWorldCollapsedGroups(path, collapsed) {
    if (!path) return null;
    const all = cleanCollapsedGroups(collapsed);
    const record = { ...state.world[path], collapsedGroups: all };
    if (!Object.keys(all).length) delete record.collapsedGroups;
    state.world[path] = record;
    app.scheduleStatePersist();
    return all;
  },

  /** Collapse a group to its summary card, or expand it back to its members. */
  setWorldGroupCollapsed(path, groupId, collapsed) {
    if (!path || !groupId) return null;
    return app.saveWorldCollapsedGroups(path, {
      ...(state.world[path]?.collapsedGroups ?? {}),
      [groupId]: collapsed,
    });
  },

  /**
   * Remember whether one card is folded to its header. Folds sit in the
   * record beside positions and view, so a vein reopens exactly as it was
   * left; a card's fold is its only fold, so any other stored part — the
   * retired `links` one included — is simply left behind.
   */
  setWorldFold(path, anchor, folded) {
    if (!path || !anchor) return {};
    const all = { ...(state.world[path]?.folded ?? {}) };
    if (folded) all[anchor] = { card: true };
    else delete all[anchor];
    state.world[path] = { ...state.world[path], folded: all };
    app.scheduleStatePersist();
    return all;
  },

  /**
   * Remember where the viewport was left for a vein: the canvas point in its
   * top-left corner (zoom-independent), and the zoom it was left at — so the
   * graph reopens exactly as it was left.
   */
  saveWorldView(path, point) {
    const view = cleanView(point);
    if (!view) return;
    state.world[path] = { ...state.world[path], view };
    app.scheduleStatePersist();
  },

  /** Named camera/filter lenses for a vein; saved views are viewer state. */
  saveWorldViews(path, views) {
    if (!path) return [];
    const savedViews = cleanSavedViews(views);
    const record = { ...state.world[path], savedViews };
    if (!savedViews.length) delete record.savedViews;
    state.world[path] = record;
    app.scheduleStatePersist();
    return savedViews;
  },

  /**
   * Replace a vein's groups wholesale (created, recoloured, dissolved).
   * A group is {members: [anchors], color}: the members' positions stay in
   * the positions record, so a group is a set and a colour over cards that
   * already remember where they are.
   */
  saveWorldGroups(path, groups) {
    state.world[path] = { ...state.world[path], groups };
    app.scheduleStatePersist();
    return groups;
  },

  /**
   * A deleted note leaves its group. A group also dissolves when nothing
   * remains in it — counting recovered children, so a parent emptied of its
   * own cards can still live on its nested groups.
   */
  dropWorldGroups(path, anchor) {
    const { groups: next, dissolved } = dropAnchorFromGroups(state.world[path]?.groups ?? {}, anchor);
    let relations = state.world[path]?.relations ?? {};
    for (const id of dissolved) relations = dropRelations(relations, `group:${id}`);
    state.world[path] = { ...state.world[path], groups: next, relations };
    app.scheduleStatePersist();
    return next;
  },

  /** Forget a deleted note's saved extras: its fields, folds, pin, lock, mode, height, size and resources. */
  dropWorldFields(path, anchor) {
    const fields = { ...(state.world[path]?.fields ?? {}) };
    // A unit typed by hand belongs to the vault's vocabulary, not just to the
    // card being deleted; keep it offerable after this record is gone.
    app.rememberWorldUnit(fields[anchor]?.unit);
    const folded = { ...(state.world[path]?.folded ?? {}) };
    const pinned = { ...(state.world[path]?.pinned ?? {}) };
    const locked = { ...(state.world[path]?.locked ?? {}) };
    const cardModes = { ...(state.world[path]?.cardModes ?? {}) };
    const cardSizes = { ...(state.world[path]?.cardSizes ?? {}) };
    const cardDims = { ...(state.world[path]?.cardDims ?? {}) };
    const stack = (state.world[path]?.stack ?? []).filter((name) => name !== anchor);
    const resources = { ...(state.world[path]?.resources ?? {}) };
    delete fields[anchor];
    delete folded[anchor];
    delete pinned[anchor];
    delete locked[anchor];
    delete cardModes[anchor];
    delete cardSizes[anchor];
    delete cardDims[anchor];
    delete resources[anchor];
    state.world[path] = { ...state.world[path], fields, folded, pinned, locked, cardModes, cardSizes, cardDims, stack, resources };
    app.scheduleStatePersist();
    return fields;
  },

  /**
   * A renamed note is still the same node: its type and fields follow the new
   * anchor, the way its position does, and so do its bonds, because the cards
   * they join did not change.
   */
  renameWorldAnchor(path, before, after) {
    const record = state.world[path];
    if (!record || !before || !after || before === after) return null;
    // The record and a history snapshot rename the same way: positions,
    // types, fields, folds, colours, group members, bonds and the notes those
    // bonds carry follow the new anchor.
    const moved = renameAnchorIn(record, before, after);
    state.world[path] = { ...record, ...moved };
    app.scheduleStatePersist();
    return anchorViewOf(moved);
  },

  /**
   * Follow an outline edit that handed anchors from one card to another — two
   * headings with the same title swap names when they swap places. The pairs
   * are applied to the record as one mapping, so a swap lands both ways at
   * once, and every slice a canvas stores by anchor follows its card.
   */
  moveWorldAnchors(path, pairs) {
    const record = state.world[path];
    if (!record || !Array.isArray(pairs) || !pairs.length) return null;
    const moved = moveAnchorsIn(record, pairs);
    if (moved === record) return null;
    state.world[path] = { ...record, ...moved };
    app.scheduleStatePersist();
    return anchorViewOf(moved);
  },

  /**
   * Finish the link rewrites an earlier window did not get to.
   *
   * Run on open, before the start vein is read: the journal is the window's own
   * note to itself, and the only way a rewrite survives the window closing right
   * after Save or a rename. Each entry is checked against the vault on disk, so a
   * change that never landed is dropped rather than pointed at something that is
   * still where it was.
   *
   * @returns {Promise<{files: number, links: number}>} what the last window left
   */
  async resumeLinkRewrites() {
    let raw = null;
    try {
      raw = await backend.readMeta(META.retitles);
    } catch (error) {
      await backend.log('warn', `could not read the link rewrites still owed: ${error.message}`);
      return { files: 0, links: 0 };
    }
    const entries = readRetitleJournal(raw);
    const moves = readMoveJournal(raw);
    if (!entries.length && !moves.length) return { files: 0, links: 0 };
    const total = { files: 0, links: 0 };

    const byPath = new Map();
    for (const entry of entries) {
      if (!byPath.has(entry.path)) byPath.set(entry.path, []);
      byPath.get(entry.path).push(entry);
    }
    for (const [path, renames] of byPath) {
      try {
        const text = await backend.readVein(path);
        state.bodies[path] = text;
        // The reopened index may still hold a stub for the renamed vein.
        // Describing it again is what lets links spelled with its title or an
        // alias resolve.
        await app.reindex([path], { text });
        const changed = await app.applyHeadingRenames(path, renames, text);
        total.files += changed.files;
        total.links += changed.links;
      } catch (error) {
        await backend.log('warn', `could not finish the link rewrites left for ${path}: ${error.message}`);
      }
    }

    const landed = moves.filter((move) => renameReachedPaths(state.veins, move));
    if (landed.length) {
      const changed = await app.applyMovedLinks(landed);
      total.files += changed.files;
      total.links += changed.links;
    }

    await writeRetitleJournal();
    if (total.links) {
      await backend.log('info', `finished ${total.links} link rewrite(s) left over from the last window`);
    }
    return total;
  },

  /**
   * Point other veins' links at the headings one vein renamed.
   *
   * A card's title is a heading, and another vein names it as
   * `[[Other vein#Heading]]`; leaving those behind would turn every such link
   * into a section that is no longer there. The links are found the way a click
   * finds them — resolved against the index, so a link written as a path, a file
   * name or a title all count — then rewritten in place, one history step per
   * file, and re-indexed so a later rename sees the new text.
   *
   * The renames are the same whether a card was retitled or a heading retyped in
   * the source editor: `saveCurrent` finds both by reading the draft against the
   * vein's last headings, and awaits this, so a save is not finished — or
   * reported — before the links are. `retitles.json` holds them until they are,
   * which is what lets a window closed in the middle finish on the next open.
   *
   * This vein itself is skipped: its own links were rewritten in the draft before
   * it was saved. Veins the index has not described yet are read for their links,
   * because skipping them would quietly miss them.
   *
   * @param {string} path the vein whose heading moved
   * @param {Array<{before: string, after: string, title: string}>} renames
   * @param {string|null} [savedText] its text as just written, when the caller has
   *   it; read back from disk otherwise
   * @returns {Promise<{files: number, links: number}>} what changed on disk
   */
  async applyHeadingRenames(path, renames = [], savedText = null) {
    if (!state.vault || !path || !renames.length) return { files: 0, links: 0 };
    let text = typeof savedText === 'string' ? savedText : null;
    if (text === null) {
      try {
        text = await backend.readVein(path);
      } catch (error) {
        await backend.log('warn', `could not read ${path} to finish its link rewrites: ${error.message}`);
        return { files: 0, links: 0 };
      }
    }
    const total = { files: 0, links: 0 };
    for (const rename of renames) {
      // A journal written before its save can outlive a save that failed.
      if (!renameReachedFile(text, rename.before)) continue;
      try {
        const changed = await app.renameHeadingLinks(path, rename.before, rename.after, rename.title);
        total.files += changed.files;
        total.links += changed.links;
      } catch (error) {
        // The save itself succeeded; this is only the links that name it.
        app.toast(`Could not update links in other veins: ${error.message}`, 'warn', 3600);
        await backend.log('warn', `could not retitle links for ${path}#${rename.before}: ${error.message}`);
      }
    }
    if (total.links) {
      app.toast(
        `Updated ${total.links} link${total.links === 1 ? '' : 's'} in ${total.files} other vein${total.files === 1 ? '' : 's'}`,
        'ok',
        2600,
      );
    }
    return total;
  },

  /**
   * Rewrite the links other veins write to one heading of one vein.
   *
   * @returns {Promise<{files: number, links: number}>} the files written and the
   *   links changed
   */
  async renameHeadingLinks(path, before, after, title) {
    const wanted = String(title ?? '').trim();
    const nothing = { files: 0, links: 0 };
    if (!state.vault || !path || !before || !after || before === after || !wanted) return nothing;
    if (/[[\]|]/.test(wanted)) return nothing;
    let files = 0;
    let links = 0;
    for (const doc of state.index) {
      if (doc.path === path || state.virtualDocs[doc.path]) continue;
      let text = null;
      let found = doc.links ?? [];
      if (isStub(doc)) {
        try {
          text = await backend.readVein(doc.path);
        } catch {
          continue;
        }
        found = parseWikiLinks(text);
      }
      // The index entry only says a matching link exists; its links carry the
      // offset a link starts at but not where it ends, so the rewrite itself runs
      // over the text, parsed whole.
      if (!linksToHeading(found, { fromPath: doc.path, index: state.index, path, anchor: before }).length) continue;
      if (typeof text !== 'string') {
        try {
          text = await backend.readVein(doc.path);
        } catch {
          continue;
        }
      }
      const hits = linksToHeading(parseWikiLinks(text), { fromPath: doc.path, index: state.index, path, anchor: before });
      if (!hits.length) continue;
      const retitled = retitleSectionLinks(text, hits, wanted);
      if (!retitled.rewritten) continue;
      await backend.writeVein(doc.path, retitled.text, `retitle ${before} -> ${wanted} in ${doc.path}`);
      await app.reindex([doc.path], { text: retitled.text });
      files += 1;
      links += retitled.rewritten;
    }
    if (links) {
      await backend.log('info', `renamed ${path}#${before} to “${wanted}” — rewrote ${links} link(s) in ${files} other vein(s)`);
    }
    return { files, links };
  },

  /**
   * Point other veins' links at a vein or chamber that just moved.
   *
   * A vein is named as `[[Home]]`, `[[Chambers/Lab/Methods]]` or
   * `[[Methods#Sieve series]]`, and a chamber rename moves every vein under it;
   * leaving those behind would turn every such link into one that opens nothing.
   * The links that named a moved file are found the way a click finds them —
   * resolved against the vault as it was before the move, so a path, a file name
   * or an alias all count — then rewritten in place, one history step per file,
   * and re-indexed so a later rename sees the new text.
   *
   * A link that still opens the file is left exactly as written: a bare name
   * survives a chamber move, and a front-matter alias is content the move never
   * touched. `retitles.json` holds the move until every link has followed, which
   * is what lets a window closed in the middle finish on the next open.
   *
   * @param {Array<{kind: 'vein'|'chamber', from: string, to: string}>} entries
   * @returns {Promise<{files: number, links: number}>} what changed on disk
   */
  async applyMovedLinks(entries = []) {
    const pairs = movedPairs(entries, state.veins);
    if (!state.vault || !pairs.length) return { files: 0, links: 0 };
    // The vault as it was before the move: a link written against an old name
    // only resolves to the file it named while the index still describes the
    // file there.
    const before = indexBeforeMoves(state.index, pairs);
    const oldPathOf = new Map(pairs.map((pair) => [pair.to, pair.from]));
    const moves = pairs.map((pair) => ({ from: pair.from, to: pair.to }));
    const description = entries.map((entry) => `${entry.from} -> ${entry.to}`).join(', ');
    let files = 0;
    let links = 0;
    for (const doc of state.index) {
      if (state.virtualDocs[doc.path]) continue;
      const fromPath = oldPathOf.get(doc.path) ?? doc.path;
      let text = null;
      let found = doc.links ?? [];
      if (isStub(doc)) {
        try {
          text = await backend.readVein(doc.path);
        } catch {
          continue;
        }
        found = parseWikiLinks(text);
      }
      if (!linksToFiles(found, { fromPath, index: before, moves }).length) continue;
      if (typeof text !== 'string') {
        try {
          text = await backend.readVein(doc.path);
        } catch {
          continue;
        }
      }
      const hits = linksToFiles(parseWikiLinks(text), { fromPath, index: before, moves });
      if (!hits.length) continue;
      const retargeted = retargetFileLinks(text, hits, { index: state.index, fromPath: doc.path });
      if (!retargeted.rewritten) continue;
      await backend.writeVein(doc.path, retargeted.text, `retarget ${description} in ${doc.path}`);
      await app.reindex([doc.path], { text: retargeted.text });
      state.bodies[doc.path] = retargeted.text;
      files += 1;
      links += retargeted.rewritten;
    }
    if (links) {
      await backend.log('info', `${description} — rewrote ${links} link(s) in ${files} vein(s)`);
      app.toast(
        `Updated ${links} link${links === 1 ? '' : 's'} in ${files} vein${files === 1 ? '' : 's'}`,
        'ok',
        2600,
      );
    }
    return { files, links };
  },

  revertDraft() {
    if (!state.current) return;
    // Discarding the draft answers the clash too: there is no second version left
    // to merge, only the one on disk.
    clearClash('the draft was discarded');
    state.draft = state.current.raw;
    state.lockedBlocked = [];
    state.lockedNotice = '';
    viewer.syncEditor(state.draft);
    markDirty(false);
  },

  async saveCurrent(options = {}) {
    if (!state.current || state.current.readOnly) return;
    if (state.lockedBlocked?.length) {
      if (!options.silent) app.toast('A locked section cannot be changed in the source — undo that change or revert to save', 'warn', 3200);
      return;
    }
    if (!state.dirty && !options.force) {
      if (!options.silent) app.toast('Nothing to save', 'info', 1600);
      return;
    }
    const anchors = app.lockedContentAnchors(state.current.path);
    let text = state.draft;
    if (anchors.length) {
      const enforced = enforceLockedSource(state.current.raw ?? '', text, anchors);
      if (!enforced.ok) {
        state.lockedBlocked = enforced.blocked;
        if (!options.silent) app.toast('A locked section cannot be changed in the source — undo that change or revert to save', 'warn', 3200);
        return;
      }
      text = enforced.text;
      state.draft = text;
      if (text === state.current.raw) {
        state.lockedBlocked = [];
        state.lockedNotice = '';
        markDirty(false);
        return;
      }
    }
    // The headings this save leaves behind, read once and wanted twice: to find
    // what the draft retyped, and to be the vein's headings from here on.
    const path = state.current.path;
    const headings = buildDocumentIndex({ [path]: text })[0]?.headings ?? [];
    // Every heading this save moves, whether a card's title was retitled or the
    // heading was retyped in the source editor: the draft read against the
    // headings the vein was last known by. A draft that changed nothing — a
    // rename taken back, a card retitled and then reverted — finds none.
    const renames = retypedHeadings(state.current.headings ?? [], headings)
      .map((rename) => ({ path, ...rename }));
    let wroteVein = false;
    try {
      // On disk before the vein: a window that closes between the two writes
      // leaves a record of what still has to follow.
      if (renames.length) await writeRetitleJournal(renames);
      await backend.writeVein(state.current.path, text, `edit ${state.current.path}`);
      wroteVein = true;
      state.bodies[state.current.path] = text;
      const { data, body } = parseFrontmatter(text);
      state.current.raw = text;
      state.current.text = text;
      state.current.body = body;
      state.current.frontmatter = data;
      state.current.meta = documentMeta(data);
      state.current.headings = headings;
      markDirty(false);
      state.lockedBlocked = [];
      state.lockedNotice = '';
      await app.reindex([state.current.path], { text });
      // The headings are on disk now, so links other veins write to their old
      // titles can safely follow. Awaited: the save is not over — and Save is not
      // reported — until they have, and what a closed window cuts short stays in
      // `retitles.json` for the next open.
      await app.applyHeadingRenames(path, renames, text);
      if (renames.length) await writeRetitleJournal([]);
      await viewer.render(state.current);
      await app.refreshGraph();
      chrome.render();
      await refreshHistory();
      // An explicit save with a conflict still in it is allowed — the reader may
      // want the marked text on disk — but never silent about it.
      if (state.clash?.path === state.current.path) clearClash('saved');
      const conflicts = countConflicts(text);
      if (!options.silent && !conflicts) app.toast('Saved', 'ok', 1400);
      if (conflicts) {
        app.toast(`Saved with ${conflicts} unresolved conflict${conflicts === 1 ? '' : 's'} still marked`, 'warn', 5600);
      }
      await backend.log('info', `saved ${state.current.path}${conflicts ? ` (${conflicts} conflict${conflicts === 1 ? '' : 's'} left marked)` : ''}`);
      // Saves are the moment the vault on disk changed; if automatic backup is
      // on, this schedules one after the typing settles.
      backupDialog?.noteSaved();
    } catch (error) {
      // Nothing reached the file, so no heading really moved: take the record
      // back out instead of leaving a rewrite for the next open to guess at.
      if (!wroteVein && renames.length) await writeRetitleJournal([]);
      app.toast(`Save failed: ${error.message}`, 'error');
    }
  },

  scheduleAutosave() {
    clearTimeout(autosaveTimer);
    if (!state.settings.autosave) return;
    if (state.lockedBlocked?.length) return;
    // The offer is only worth making if the clock cannot answer it first: saving
    // the draft now would write it over the very version it is offering to merge.
    if (state.clash && state.clash.path === state.current?.path) return;
    // A draft still carrying merge markers is never written by the clock. Writing
    // `<<<<<<<` into a vein is the one mistake autosave could make that the reader
    // cannot see coming; resolve the markers and `Ctrl+S` writes the result. The
    // check is for *our* markers, not for any line that starts with `<<<<<<<`, so a
    // vein that merely quotes a git conflict is untouched by it.
    if (hasMergeMarkers(state.draft)) return;
    autosaveTimer = setTimeout(() => {
      // Checked again here, not only when the timer was set: an external edit can
      // arrive between the keystroke and the clock, and the whole point of the
      // offer is that the clock does not get to answer it by writing the draft.
      if (state.clash && state.clash.path === state.current?.path) return;
      if (state.lockedBlocked?.length) return;
      app.saveCurrent({ silent: true });
    }, state.settings.autosaveDelayMs);
  },

  /**
   * Offer to merge a vein that changed on disk while the editor held unsaved text.
   *
   * Throws neither version away by itself: the dialog offers the line-by-line
   * merge, the disk version, or keeping the draft, and only the first two touch
   * anything. Whichever is chosen, the text now on disk becomes the version the
   * draft is measured against, which is what stops the same clash being offered
   * again every time the vault is refreshed.
   *
   * @param {string} path the vein to merge, as the batch named it
   */
  async offerMerge(path) {
    if (!state.current || state.current.path !== path) return;
    const base = state.current.raw ?? null;
    const mine = state.draft ?? '';
    let theirs = state.bodies[path] ?? null;
    if (typeof theirs !== 'string') {
      try {
        theirs = await backend.readVein(path);
      } catch {
        theirs = null;
      }
    }
    if (typeof theirs !== 'string') {
      app.toast(`Could not read “${basename(path)}” to merge it`, 'error');
      return;
    }

    const merge = mergeVein({ base, mine, theirs });
    const choice = await askMerge({ name: basename(path), merge });

    if (choice === 'keep') {
      // The dialog closed, or the reader said no: the draft stays exactly as it
      // was, nothing is written down as reconciled, and the clock is let go again
      // — keeping the draft means the draft is what should end up on disk.
      clearClash('declined');
      await backend.log('info', `merge declined for ${path} — the unsaved draft is kept`);
      return;
    }
    if (choice === 'disk') {
      await reloadCurrentFromDisk();
      await backend.log('info', `took the version of ${path} from disk, discarding the draft`);
      app.toast(`Took the disk version of “${basename(path)}”`, 'info', 3600);
      return;
    }

    const conflicts = countConflicts(merge.text);
    clearClash('answered');
    state.current.raw = theirs;
    state.draft = merge.text;
    if (state.ui.mode !== 'edit') {
      // Show it: the merged text is the draft now, and the editor is where the
      // marked regions get resolved. Render first, then put the draft back in —
      // rendering an edit-mode document fills the textarea from the saved text.
      state.ui.mode = 'edit';
      await viewer.render(state.current);
    }
    viewer.syncEditor(state.draft);
    markDirty(state.draft !== state.current.raw);
    // The clock is held back while markers remain (see `scheduleAutosave`), so a
    // conflicting merge waits for the reader instead of being written out.
    app.scheduleAutosave();
    await backend.log('info', `merged ${path}: ${describeMerge(merge)}`);
    app.toast(conflicts
      ? `Merged — ${conflicts} conflict${conflicts === 1 ? '' : 's'} marked in the editor; resolve and save`
      : `Merged: ${describeMerge(merge)}`, conflicts ? 'warn' : 'ok', 5600);
  },

  /* ------------------------------------------------------------- colour */

  colorFor(kind, parts) {
    return colorStore.resolveColor(state.colors, kind, parts, state.settings, pageOverrides);
  },

  assignedColorFor(target) {
    if (!target || target.kind === 'default') return null;
    return colorStore.assignedColor(state.colors, target.kind, target);
  },

  async applyColor(target, hex) {
    const { colors } = colorStore.setColor(state.colors, target.kind, target, hex);
    state.colors = colors;
    await app.persistColors(`colour ${target.kind} ${colorStore.colorKey(target.kind, target)}`);
    app.rememberRecentColor(hex);
    await rerenderCurrent();
    app.toast(`${target.kind} colour set to ${hex}`, 'ok', 1500);
  },

  async clearColor(target) {
    state.colors = colorStore.clearColor(state.colors, target.kind, target);
    await app.persistColors(`reset ${target.kind} colour`);
    await rerenderCurrent();
    app.toast(`${target.kind} colour back to its default`, 'info', 1600);
  },

  async resetAllColors() {
    state.colors = colorStore.emptyColorSet();
    await app.persistColors('reset all colours');
    await rerenderCurrent();
    app.toast('All colour assignments cleared', 'ok');
  },

  /**
   * Put the canvas's two edge panels back in their centred pair. A settings
   * patch cannot write null — the value that means “never moved” — so the
   * places are replaced and the canvas rebuilt around them.
   */
  async resetPanelPlaces() {
    state.settings = resetDockSlides(state.settings);
    applyLayout();
    await app.persistSettings({ record: false });
    await rerenderCurrent();
    app.toast('Panels centred on the edge', 'ok');
  },

  setDefaultColor(slot, hex, options = {}) {
    state.settings[slot] = hex;
    if (!options.quiet) applyTheme();
    app.rememberRecentColor(hex, { record: true });
    app.persistSettings();
    rerenderCurrent();
  },

  /**
   * @param {string} hex
   * @param {{record?: boolean}} [options] `record: true` makes the containing
   *   settings write undoable too — used when a colour pick is itself undoable.
   */
  rememberRecentColor(hex, options = {}) {
    state.settings.recentColors = rememberColor(state.settings.recentColors, hex);
    app.persistSettings({ record: options.record !== false });
  },

  openColorPicker(target, anchorEl) {
    if (!anchorEl) return;
    anchorEl.classList.add('is-picking');
    colorPicker.open(target, anchorEl, {
      onPreview: (hex) => {
        if (state.current && target.kind === 'section') {
          // keep the swatch preview local; the document re-renders on commit
        }
        return hex;
      },
    });
  },

  /* ------------------------------------------------------------ history */

  async undo() {
    const result = await backend.undo();
    if (!result.applied) {
      app.toast('Nothing to undo', 'info', 1400);
      return;
    }
    await afterHistoryMove(result, 'Undone');
  },

  async redo() {
    const result = await backend.redo();
    if (!result.applied) {
      app.toast('Nothing to redo', 'info', 1400);
      return;
    }
    await afterHistoryMove(result, 'Redone');
  },

  /** Jump several steps at once — the history log's click. */
  async undoSteps(count) {
    const result = await backend.undoSteps(count);
    if (!result.applied) {
      app.toast('Nothing to undo', 'info', 1400);
      return result;
    }
    await afterHistoryMove(result, 'Undone');
    return result;
  },

  async redoSteps(count) {
    const result = await backend.redoSteps(count);
    if (!result.applied) {
      app.toast('Nothing to redo', 'info', 1400);
      return result;
    }
    await afterHistoryMove(result, 'Redone');
    return result;
  },

  /* ----------------------------------------------------------- settings */

  /**
   * Add a hand-typed attribute unit to the vault's autocomplete vocabulary.
   * It lives in settings, not in the cards, so clearing the unit or deleting
   * the card cannot remove a suggestion the user has already typed.
   */
  rememberWorldUnit(raw) {
    const unit = normalizeUnit(raw);
    if (!unit) return;
    const current = state.settings.worldbuild?.units ?? [];
    const next = rememberUnit(current, unit);
    if (next.length === current.length && next.every((value, index) => value === current[index])) return;
    state.settings.worldbuild = { ...(state.settings.worldbuild ?? {}), units: next };
    app.persistSettings({ record: false });
  },

  /**
   * The vault's card presets, for the quick-add palette. They are seed data:
   * adding a card copies the preset's heading and markdown into the vein once,
   * and nothing reads the preset afterwards.
   */
  worldPresets() {
    return cardPresets(state.presets);
  },

  /**
   * The quick-forge palette's shortlist and its memory of the last kind used
   * for each source→target type pair. It lives in settings because it follows
   * the writer between veins rather than belonging to any one canvas.
   */
  forgePrefs() {
    return cleanForgePrefs(state.settings.worldbuild?.forge);
  },

  setForgePrefs(prefs) {
    const next = cleanForgePrefs(prefs);
    state.settings.worldbuild = { ...(state.settings.worldbuild ?? {}), forge: next };
    app.persistSettings({ record: false });
    return next;
  },

  /** Whether the reader has closed one of the window's teaching notes. */
  tutorialSeen(id) {
    return tutorialWasSeen(state.tutorialSeen, id);
  },

  /** Read the installation's shared record of closed teaching notes. */
  async loadTutorialSeen() {
    try {
      state.tutorialSeen = parseTutorialRecord(await backend.readLocalStorage(TUTORIALS_FILE)).seen;
    } catch (error) {
      state.tutorialSeen = {};
      await backend.log('warn', `could not read the closed teaching notes: ${error.message}`);
    }
  },

  /** Write that record; the decision itself is already applied in memory. */
  async saveTutorialSeen() {
    try {
      await backend.writeLocalStorage(TUTORIALS_FILE, serializeTutorialRecord({ seen: state.tutorialSeen }));
    } catch (error) {
      await backend.log('warn', `could not record the closed teaching notes: ${error.message}`);
    }
  },

  /**
   * Fold a vault's own closed-note record into the installation's shared one.
   * Older builds kept `settings.tutorialSeen` inside each vault; reading it here
   * means an upgrade never reopens a note the reader closed, and clearing it
   * means this vault cannot teach those notes again after a reset.
   */
  async adoptVaultTutorialSeen() {
    const own = cleanTutorialSeen(state.settings.tutorialSeen);
    if (!Object.keys(own).length) return;
    state.settings.tutorialSeen = {};
    app.persistSettings({ record: false });
    state.tutorialSeen = mergeTutorialSeen(state.tutorialSeen, own);
    await app.saveTutorialSeen();
  },

  /**
   * Remember that a teaching note was closed, so it stays closed everywhere.
   * Settings → Reading → Reset tutorials is the way back; the master Tutorial
   * notes switch hides notes without forgetting them.
   */
  closeTutorial(id) {
    state.tutorialSeen = markTutorialSeen(state.tutorialSeen, id);
    // The note is already shut on screen; the file catches up on its own.
    void app.saveTutorialSeen();
    return true;
  },

  /**
   * Every teaching note may teach again: forget which ones were closed, and
   * switch teaching notes back on so the reset actually shows something. The
   * notes themselves reappear as their own conditions arrive — the object-map
   * note on the next pass below 65%, the search tip the next empty query, the
   * editor hint the next time the source pane opens.
   */
  async resetTutorials() {
    state.tutorialSeen = clearTutorialSeen();
    await app.saveTutorialSeen();
    // A vault last opened by an older build may still carry its own copy of the
    // decisions; clearing it keeps that copy from teaching the notes again.
    state.settings.tutorialSeen = clearTutorialSeen();
    state.settings.tutorials = true;
    await app.updateSettings({});
    // The panes that draw teaching notes read the record as they paint: the
    // search pane now shows its tip again, and the viewer its editor hint (the
    // rerender above). The dialog may be open on the switch just turned on.
    searchPanel?.render();
    settingsDialog?.refresh();
    return true;
  },

  /** Remember one forged kind: recent head, and first for this pair of types. */
  rememberForgeKind(fromType, toType, kind) {
    return app.setForgePrefs(forgePrefsAfterUse(app.forgePrefs(), { fromType, toType, kind }));
  },

  /** Pin or unpin a kind in the palette's shortlist. */
  toggleForgeFavourite(kind) {
    return app.setForgePrefs(forgePrefsAfterPin(app.forgePrefs(), kind));
  },

  async updateSettings(patch) {
    clearTimeout(themeHueTimer);
    const autoCheckBefore = isAutoCheckEnabled(state.settings);
    state.settings = mergeSettings(state.settings, patch);
    applyTheme();
    applyLayout();
    applyIcons();
    app.configureMermaid();
    await app.persistSettings();
    await rerenderCurrent();
    // Turning automatic checks on asks right away; turning them off cancels
    // a check that is still waiting to run.
    const autoCheckAfter = isAutoCheckEnabled(state.settings);
    if (autoCheckAfter && !autoCheckBefore) app.scheduleUpdateCheck(800);
    if (!autoCheckAfter) clearTimeout(updateCheckTimer);
  },

  /** Move a hue slider's colour live, without waiting for the save on release. */
  previewThemeHue(key, value) {
    state.settings.themeHues = cleanThemeHues({ ...(state.settings.themeHues ?? {}), [key]: value });
    applyTheme();
    app.configureMermaid();
    // The write is debounced, so a slider dragged and then abandoned still
    // lands in this vault's settings.json (appearance is not an undoable edit).
    app.persistSettings({ record: false });
    // Re-render diagrams shortly after the thumb pauses, so they follow the
    // palette during the drag instead of only when it is released.
    clearTimeout(themeHueTimer);
    themeHueTimer = setTimeout(() => { void rerenderCurrent(); }, 220);
  },

  /**
   * Which editor the markdown pane opens in: the rendered preview beside the
   * source ("Visual Editing"), or the source alone ("Code Editing"). A
   * viewer choice, so it stays out of the undo stack like recent colours.
   */
  async setEditorMode(mode) {
    const visual = mode === 'visual';
    state.settings.editor = { ...(state.settings.editor ?? {}), livePreview: visual };
    await app.persistSettings({ record: false });
  },

  async setGraphOption(key, value) {
    state.settings.graph[key] = value;
    state.settings = mergeSettings(state.settings, { graph: state.settings.graph });
    await app.persistSettings({ record: false });
    graphPanel.render();
  },

  /**
   * Write settings.json. `record: false` keeps viewer-state-ish writes (recent
   * colours, panel widths) out of the undo stack; everything else is undoable.
   */
  persistSettings: debounce(async (options = {}) => {
    if (!state.vault) return;
    const record = options.record !== false;
    try {
      await backend.writeMeta(META.settings, `${JSON.stringify(state.settings, null, 2)}\n`, 'settings', record);
      if (record) await refreshHistory();
    } finally {
      // The file is watched, so a hand-edit that arrived while this write was on
      // its way is applied only now — after ours, never over it.
      await app.flushDeferredMeta(META.settings);
    }
  }, 250),

  openSettings() {
    settingsDialog.open();
  },

  /** The history log: every recorded change, as a list, with jump targets. */
  openHistoryLog() {
    historyLog.open();
  },

  /*
   * Export / import vault through one portable archive — the desktop twin of
   * `macusanite vault export|import`. The store used for both is a
   * `createVaultStore` over the whole vault: Export walks every file (hidden
   * folders included, `.git` excepted) and reads bytes, while Import writes
   * unrecorded so the archive's own history is the only history that lands.
   * The CLI commands stay as they are — same archive format, same conflicts.
   */
  async exportVault() {
    if (!state.vault) {
      app.toast('Open a vault first', 'warn');
      return;
    }
    const stem = String(state.vault.name || 'vault').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'vault';
    const defaultName = `${stem}.tar.gz`;
    try {
      // The archive carries what is on disk, not what the window has cached:
      // flush the debounced state persist first so state.json is current.
      await app.scheduleStatePersist();
      const store = archiveStore();
      // The shared collector reads every file as bytes, so images, PDFs and
      // other non-text files travel exactly as the CLI exports them.
      const files = await collectVaultArchiveFiles(store);
      const bytes = await createVaultArchive(files, { vaultName: state.vault.name });
      if (isDesktop) {
        const target = await backend.pickSaveArchive(defaultName);
        if (!target) return;
        await backend.writeArchiveFile(target, bytes);
        app.toast(`Exported “${state.vault.name}” to ${basename(target)} — ${files.length} files`, 'ok', 3200);
      } else {
        downloadBytes(bytes, defaultName);
        app.toast(`Exported “${state.vault.name}” — ${files.length} files (${defaultName})`, 'ok', 3200);
      }
      await backend.log('info', `exported vault to archive: ${files.length} files, ${bytes.length} bytes`);
    } catch (error) {
      app.toast(`Could not export the vault: ${error.message}`, 'error');
    }
  },

  async importVault() {
    if (!state.vault) {
      app.toast('Open a vault first', 'warn');
      return;
    }
    try {
      let bytes;
      let sourceName;
      if (isDesktop) {
        const target = await backend.pickOpenArchive();
        if (!target) return;
        sourceName = basename(target);
        bytes = await backend.readArchiveFile(target);
      } else {
        const picked = await pickBrowserArchive();
        if (!picked) return;
        sourceName = picked.name;
        bytes = picked.bytes;
      }
      // Validate and plan before anything is written: a malformed archive is
      // refused here, and the conflict list is what the dialog confirms.
      let archive;
      try {
        archive = await parseVaultArchive(bytes);
      } catch (error) {
        app.toast(`Not a valid vault archive: ${error.message}`, 'error', 4200);
        return;
      }
      const store = archiveStore();
      // Binary safety: a text-only store (the browser fallback) refuses an
      // archive carrying non-text files — naming them — instead of importing
      // them as mangled text. The desktop and the CLI handle them byte-for-byte.
      const binary = archive.files.filter((file) => isBinaryBytes(file.data)).map((file) => file.path);
      if (binary.length && store.canWriteFileBytes !== true) {
        app.toast(`Not imported: ${sourceName} contains non-text file(s): ${binary.join(', ')} — this browser session can only write text files, so importing them would corrupt the data. Use the desktop app or \`macusanite vault import\` from the CLI.`, 'error', 6000);
        return;
      }
      const existing = [];
      for (const file of archive.files) {
        const data = await store.readFileBytes(file.path);
        if (data !== null) existing.push({ path: file.path, bytes: data });
      }
      if (isDesktop) {
        // Replace also needs the local files the archive does not carry, so
        // the checkbox can name exactly what it would delete. Extra entries
        // never affect the update-only preview's added/conflicting lists.
        const known = new Set(existing.map((entry) => entry.path));
        for (const file of await store.listFiles()) {
          if (file.path === '.git' || file.path.startsWith('.git/')) continue;
          if (known.has(file.path)) continue;
          try {
            const data = await store.readFileBytes(file.path);
            if (data !== null) existing.push({ path: file.path, bytes: data });
          } catch {
            // Unreadable files cannot be compared or safely deleted; leave
            // them out of the Replace plan rather than failing the import.
          }
        }
      }
      const preview = planVaultImport(existing, archive.files);
      // The Replace preview is planned from the same snapshot, so the dialog
      // can show exactly what would disappear before the user chooses it.
      const replacePreview = isDesktop
        ? planVaultImport(existing, archive.files, { replace: true })
        : null;
      const choice = await confirmImport({
        archive,
        preview,
        replacePreview,
        sourceName,
        canReplace: isDesktop,
      });
      if (!choice) return;
      const chosen = choice.replace && replacePreview ? replacePreview : preview;
      for (const file of archive.files) {
        const current = await store.readFileBytes(file.path);
        if (current === null || current.length !== file.data.length || current.some((byte, i) => byte !== file.data[i])) {
          await store.writeFileBytes(file.path, file.data);
        }
      }
      // Replace removes only what the archive does not carry, after every write
      // has landed. The dialog named these files and the user confirmed them.
      let deleted = 0;
      for (const path of chosen.deletions) {
        await store.removeFile(path);
        deleted += 1;
      }
      await store.dropIndexCache().catch(() => {});
      await app.openVault(state.vault.path);
      const deletedNote = deleted ? `, ${deleted} deleted` : '';
      app.toast(`Imported ${sourceName} — ${chosen.added.length} added, ${chosen.conflicts.length} overwritten${deletedNote}`, 'ok', 3600);
      await backend.log('info', `imported vault archive ${sourceName}: ${chosen.added.length} added, ${chosen.conflicts.length} overwritten, ${chosen.unchanged.length} unchanged${deletedNote}`);
    } catch (error) {
      app.toast(`Could not import the vault: ${error.message}`, 'error');
    }
  },

  /** The S3 backup dialog; the CLI has the same command as `vault backup`. */
  openBackup() {
    if (!state.vault) {
      app.toast('Open a vault first', 'warn');
      return;
    }
    if (!isDesktop) {
      app.toast('S3 backups run in the desktop app — use `macusanite vault backup` from the CLI.', 'warn', 5200);
      return;
    }
    backupDialog.open();
  },

  openSyntaxGuide() {
    app.openPath(SYNTAX_GUIDE_PATH, { via: state.current?.path ?? null });
  },

  /**
   * The manual, in its own window.
   *
   * On the desktop that is a second OS window (Rust builds it, see
   * `open_help_window`); in the browser it is a new tab of the same page. It
   * carries the current theme, because the help window has no vault and so no
   * settings to read.
   */
  async openHelpWindow() {
    const theme = state.settings?.theme ?? null;
    if (!isDesktop) {
      // A browser only opens a window from a real user gesture, and awaiting
      // anything first loses that gesture — so the fallback happens right here.
      const opened = globalThis.open?.(helpWindowUrl(theme), 'macusanite-help', HELP_WINDOW_FEATURES);
      if (!opened) app.toast('The browser blocked the manual window — open help.html directly.', 'warn');
      return;
    }
    try {
      await backend.openHelpWindow(theme);
      app.log('info', 'opened the help window');
    } catch (error) {
      app.toast(`Could not open the manual: ${error.message}`, 'error');
    }
  },

  /* ------------------------------------------------------------ creating */

  async newVein(dir) {
    if (!state.vault) {
      app.toast('Open a vault first', 'warn');
      return;
    }
    const chamber = dir ?? dirname(state.current?.path ?? '');
    const name = await askText({
      title: 'New vein',
      label: 'File name',
      value: '',
      hint: chamber ? `Created in ${chamber}/` : 'Created at the vault root',
      confirmLabel: 'Create vein',
    });
    if (!name) return;
    const target = join(chamber, name.endsWith('.md') ? name : `${name}.md`);
    try {
      const result = await backend.createVein(target, NEW_VEIN_TEMPLATE(titleFromPath(target)));
      await app.reloadVault({ tree: true });
      await app.reindex([result.path ?? target]);
      await refreshHistory();
      for (const ancestor of ancestorPaths(target)) state.ui.expanded[ancestor] = true;
      await app.openPath(result.path ?? target);
      app.toast(`Created ${result.path ?? target}`, 'ok');
    } catch (error) {
      app.toast(`Could not create that vein: ${error.message}`, 'error');
    }
  },

  async newChamber(dir) {
    if (!state.vault) {
      app.toast('Open a vault first', 'warn');
      return;
    }
    const parent = dir ?? dirname(state.current?.path ?? '');
    const name = await askText({
      title: 'New chamber',
      label: 'Chamber name',
      value: '',
      hint: parent ? `Created inside ${parent}/` : 'Created at the vault root',
      confirmLabel: 'Create chamber',
    });
    if (!name) return;
    const target = join(parent, name);
    try {
      await backend.createChamber(target);
      await app.reloadVault({ tree: true });
      await refreshHistory();
      state.ui.expanded[target] = true;
      for (const ancestor of ancestorPaths(target)) state.ui.expanded[ancestor] = true;
      sidebar.render();
      app.toast(`Chamber ${target} ready`, 'ok');
    } catch (error) {
      app.toast(`Could not create that chamber: ${error.message}`, 'error');
    }
  },

  async createFromGhost(target, suggestedPath) {
    const resolved = app.resolveLink({ target, section: '', alias: null }, state.current?.path ?? '');
    const path = suggestedPath ?? resolved.suggestedPath ?? `${target}.md`;
    try {
      const result = await backend.createVein(path, NEW_VEIN_TEMPLATE(titleFromPath(path)));
      await app.reloadVault({ tree: true });
      await app.reindex([result.path ?? path]);
      await refreshHistory();
      for (const ancestor of ancestorPaths(result.path ?? path)) state.ui.expanded[ancestor] = true;
      await app.openPath(result.path ?? path, { via: state.current?.path ?? null });
      app.toast(`Wrote ${result.path ?? path}`, 'ok');
      await backend.log('info', `created from wiki link: ${result.path ?? path}`);
    } catch (error) {
      app.toast(`Could not create that page: ${error.message}`, 'error');
    }
  },

  showTreeMenu(kind, path, anchorEvent) {
    qs('.context-menu')?.remove();
    const isVein = kind === 'vein';
    const node = !isVein ? findNode(state.tree, path) : null;
    if (!isVein && !node) return;
    const menu = el('div', {
      class: 'menu-popover context-menu',
      role: 'menu',
      style: 'position: fixed;',
      'aria-label': isVein ? `Vein actions for ${path}` : `Chamber actions for ${path}`,
    });
    let dismiss;
    const close = () => {
      menu.remove();
      document.removeEventListener('click', dismiss, true);
      document.removeEventListener('contextmenu', dismiss, true);
      document.removeEventListener('keydown', escape, true);
    };
    const item = (label, action, danger = false) => el('button', {
      class: `menu-item${danger ? ' menu-danger' : ''}`,
      type: 'button',
      role: 'menuitem',
      text: label,
      title: label,
      onclick: () => {
        close();
        void action();
      },
    });
    const separator = () => el('div', { class: 'menu-sep', role: 'separator' });
    if (isVein) {
      menu.append(
        item('Open', () => app.openPath(path)),
        item('Edit', async () => {
          await app.openPath(path);
          if (state.ui.mode !== 'edit') app.toggleEdit();
        }),
        item('Set page colour…', async () => {
          await app.openPath(path);
          setTimeout(() => {
            const swatch = qs('.viewer-title-row .color-swatch');
            if (swatch) app.openColorPicker({ kind: 'page', path }, swatch);
          }, 60);
        }),
        item('Copy wiki link', async () => {
          const link = `[[${path.replace(/\.md$/i, '')}]]`;
          try {
            await navigator.clipboard.writeText(link);
            app.toast(`Copied ${link}`, 'ok');
          } catch {
            app.toast(link, 'info');
          }
        }),
        item('Show in graph', async () => {
          await app.openPath(path);
          app.toggleGraph(true);
        }),
        separator(),
        item('Rename…', () => app.renameVein(path)),
        item('Delete…', () => app.deleteVein(path), true),
      );
    } else {
      menu.append(
        item('New vein here…', () => app.newVein(path)),
        item('New chamber here…', () => app.newChamber(path)),
        separator(),
        item('Rename…', () => app.renameChamber(path)),
      );
      if (!(node.children?.length)) {
        menu.append(item('Delete empty chamber…', () => app.deleteChamber(path), true));
      }
    }
    const x = anchorEvent?.clientX ?? 40;
    const y = anchorEvent?.clientY ?? 40;
    document.body.append(menu);
    menu.style.left = `${Math.max(8, Math.min(x, window.innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, window.innerHeight - menu.offsetHeight - 8))}px`;
    dismiss = (event) => {
      if (!menu.contains(event.target)) close();
    };
    const escape = (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      close();
    };
    setTimeout(() => {
      document.addEventListener('click', dismiss, true);
      document.addEventListener('contextmenu', dismiss, true);
      // Capture, so Escape closes the menu without also leaving edit mode.
      document.addEventListener('keydown', escape, true);
    }, 0);
    menu.querySelector('button')?.focus();
  },

  async renameVein(path) {
    const originalName = path.split('/').pop();
    const requested = await askText({
      title: 'Rename vein',
      label: 'File name',
      value: originalName,
      hint: 'Rename within the current chamber. Keep a Markdown file extension.',
      confirmLabel: 'Rename',
    });
    if (!requested) return;
    if (/[\\/]/.test(requested) || requested.includes(':') || requested === '.' || requested === '..') {
      app.toast('Enter a file name, not a path', 'warn');
      return;
    }
    const extension = originalName.match(/\.(md|markdown|mdx)$/i)?.[0] ?? '.md';
    const name = /\.(md|markdown|mdx)$/i.test(requested) ? requested : `${requested}${extension}`;
    const target = join(dirname(path), name);
    if (target === path) return;
    try {
      const wasOpen = state.current?.path === path;
      if (wasOpen && state.dirty) {
        await app.saveCurrent();
        if (state.dirty) return;
      }
      // The links that name the old file follow it; the intent is on disk first,
      // so a window closed in the middle finishes them on the next open.
      const moved = await renamePathWithLinkRepair(
        'vein',
        path,
        target,
        () => backend.renameVein(path, target),
        () => migrateTreePath(path, target),
      );
      if (!moved) return;
      await refreshHistory();
      if (wasOpen) await app.openPath(target, { fromState: true });
      app.scheduleStatePersist();
      app.toast(`Renamed ${path} to ${target}`, 'ok');
    } catch (error) {
      app.toast(`Could not rename that vein: ${error.message}`, 'error');
    }
  },

  async deleteVein(path) {
    const wasOpen = state.current?.path === path;
    if (wasOpen && state.dirty) {
      app.toast('Save or discard the current edits before deleting this vein', 'warn');
      return;
    }
    const confirmed = await askConfirm({
      title: 'Delete vein',
      message: `Delete “${path}”? Undo can restore the file.`,
      confirmLabel: 'Delete vein',
    });
    if (!confirmed) return;
    try {
      const deleted = await backend.deleteVein(path);
      if (!deleted) throw new Error('vein was not found');
      delete state.world[path];
      pruneNav((entry) => entry.path === path);
      await app.reloadVault({ tree: true, index: true });
      state.colors = colorStore.pruneColorSet(state.colors, state.veins);
      await app.persistColors('delete page colours');
      await refreshHistory();
      if (wasOpen) {
        state.current = null;
        state.draft = '';
        viewer.renderEmpty();
        chrome.render();
        graphPanel.render();
        const fallback = state.veins.find((candidate) => candidate.toLowerCase() === 'home.md') ?? state.veins[0];
        if (fallback) await app.openPath(fallback);
      }
      app.scheduleStatePersist();
      app.toast(`Deleted ${path}`, 'ok');
    } catch (error) {
      app.toast(`Could not delete that vein: ${error.message}`, 'error');
    }
  },

  async renameChamber(path) {
    const requested = await askText({
      title: 'Rename chamber',
      label: 'Chamber name',
      value: path.split('/').pop(),
      hint: 'Rename within the current parent chamber.',
      confirmLabel: 'Rename',
    });
    if (!requested) return;
    if (/[\\/]/.test(requested) || requested.includes(':') || requested === '.' || requested === '..') {
      app.toast('Enter a chamber name, not a path', 'warn');
      return;
    }
    const target = join(dirname(path), requested);
    if (target === path) return;
    try {
      const currentPath = state.current?.path;
      const wasOpen = Boolean(currentPath && (currentPath === path || currentPath.startsWith(`${path}/`)));
      if (wasOpen && state.dirty) {
        await app.saveCurrent();
        if (state.dirty) return;
      }
      const moved = await renamePathWithLinkRepair(
        'chamber',
        path,
        target,
        () => backend.renameChamber(path, target),
        () => migrateTreePath(path, target),
      );
      if (!moved) return;
      await refreshHistory();
      if (wasOpen) await app.openPath(`${target}${currentPath.slice(path.length)}`, { fromState: true });
      app.scheduleStatePersist();
      app.toast(`Renamed chamber ${path} to ${target}`, 'ok');
    } catch (error) {
      app.toast(`Could not rename that chamber: ${error.message}`, 'error');
    }
  },

  async deleteChamber(path) {
    const confirmed = await askConfirm({
      title: 'Delete empty chamber',
      message: `Delete the empty chamber “${path}”? This cannot be undone.`,
      confirmLabel: 'Delete chamber',
    });
    if (!confirmed) return;
    try {
      const deleted = await backend.deleteChamber(path);
      if (!deleted) throw new Error('chamber was not found or is no longer empty');
      await app.reloadVault({ tree: true });
      delete state.ui.expanded[path];
      pruneNav((entry) => entry.path === path || entry.path.startsWith(`${path}/`));
      await refreshHistory();
      app.scheduleStatePersist();
      app.toast(`Deleted empty chamber ${path}`, 'ok');
    } catch (error) {
      app.toast(`Could not delete that chamber: ${error.message}`, 'error');
    }
  },

  /* ── drag and drop ─────────────────────────────────────────────────── */

  /** Would moving `path` into `chamber` actually change anything? */
  canMoveTreeItem(kind, path, chamber) {
    if (!path || typeof chamber !== 'string') return false;
    if (kind === 'chamber' && (chamber === path || chamber.startsWith(`${path}/`))) return false;
    return join(chamber, basename(path)) !== path;
  },

  /**
   * Move a vein or chamber into another chamber ('' is the vault root).
   *
   * A move is a rename of the path, so it keeps the file's history and reuses
   * the same state migration: the open document, navigation, expanded folders,
   * worldbuilding records and colours all follow the new name.
   */
  async moveTreeItem(kind, path, chamber) {
    if (!app.canMoveTreeItem(kind, path, chamber)) return;
    const isVein = kind === 'vein';
    const target = join(chamber, basename(path));
    const currentPath = state.current?.path;
    const openInside = Boolean(currentPath
      && (currentPath === path || (!isVein && currentPath.startsWith(`${path}/`))));
    if (openInside && state.dirty) {
      await app.saveCurrent();
      if (state.dirty) return;
    }
    try {
      const moved = await renamePathWithLinkRepair(
        isVein ? 'vein' : 'chamber',
        path,
        target,
        () => (isVein ? backend.renameVein(path, target) : backend.renameChamber(path, target)),
        () => {
          migrateTreePath(path, target);
          if (chamber) state.ui.expanded[chamber] = true;
          if (!isVein) state.ui.expanded[target] = true;
          for (const ancestor of ancestorPaths(target)) state.ui.expanded[ancestor] = true;
        },
      );
      if (!moved) return;
      await refreshHistory();
      if (openInside) {
        const reopened = isVein ? target : `${target}${currentPath.slice(path.length)}`;
        await app.openPath(reopened, { fromState: true });
      }
      app.scheduleStatePersist();
      app.toast(`Moved ${path} to ${chamber || 'the vault root'}`, 'ok');
    } catch (error) {
      app.toast(`Could not move ${isVein ? 'that vein' : 'that chamber'}: ${error.message}`, 'error');
    }
  },

  /* ---------------------------------------------------------- navigation */

  async navigateBack() {
    const entry = state.nav.back();
    if (!entry) return;
    viewer.rememberScroll(state.current?.path);
    await app.openPath(entry.path, { section: entry.section, fromState: true });
  },

  async navigateForward() {
    const entry = state.nav.forward();
    if (!entry) return;
    viewer.rememberScroll(state.current?.path);
    await app.openPath(entry.path, { section: entry.section, fromState: true });
  },

  toggleExpanded(path) {
    if (!path) return;
    state.ui.expanded[path] = !(state.ui.expanded[path] ?? true);
    sidebar.render();
    app.scheduleStatePersist();
  },

  toggleGraph(force) {
    state.settings.layout.showGraph = typeof force === 'boolean' ? force : !state.settings.layout.showGraph;
    applyLayout();
    graphPanel.render();
    app.persistSettings({ record: false });
  },

  /**
   * Fold the vault sidebar to its edge rail, or unfold it.
   *
   * It is the same fold the concept graph has, on the other side: the pane's
   * column narrows to a tab, the reader or the canvas takes the width, and the
   * state is saved in `settings.json` so the window reopens the way it was left.
   */
  toggleSidebar(force) {
    state.settings.layout.showSidebar = typeof force === 'boolean' ? force : !state.settings.layout.showSidebar;
    applyLayout();
    app.persistSettings({ record: false });
  },

  scheduleGraphRefresh() {
    clearTimeout(graphTimer);
    graphTimer = setTimeout(() => graphPanel.render(), 140);
  },

  async refreshGraph() {
    graphPanel.render();
  },

  scheduleStatePersist: debounce(async () => {
    if (!state.vault) return;
    const payload = {
      lastPath: state.current?.path ?? null,
      nav: state.nav.toJSON(),
      world: state.world,
      presets: state.presets,
      ui: { expanded: state.ui.expanded, mode: state.ui.mode, pane: state.ui.pane },
      savedAt: new Date().toISOString(),
    };
    await backend.writeMeta(META.state, `${JSON.stringify(payload, null, 2)}\n`, 'viewer state', false);
  }, 600),

  /* -------------------------------------------------------------- misc */

  toast(message, kind = 'info', timeout, action = null) {
    toaster?.show(message, kind, timeout, action);
  },

  persistColors: debounce(async (label) => {
    if (!state.vault) return;
    try {
      await backend.writeMeta(META.colors, colorStore.serializeColorSet(state.colors), label ?? 'colour change');
      await refreshHistory();
    } finally {
      await app.flushDeferredMeta(META.colors);
    }
  }, 120),

  refreshHistory,
};

/* ── implementation details ───────────────────────────────────────────── */

function markDirty(dirty) {
  // Save is an action, not a fixture: a clean vein has nothing to save, and
  // the toolbar buttons follow the same flag the navbar's dirty dot reads.
  document.body.classList.toggle('is-dirty', Boolean(dirty));
  if (state.dirty === dirty) return;
  state.dirty = dirty;
  chrome?.renderNavbar();
}

async function readVein(path) {
  if (state.virtualDocs[path]) return state.virtualDocs[path];
  if (typeof state.bodies[path] === 'string') return state.bodies[path];
  const text = await backend.readVein(path);
  state.bodies[path] = text;
  return text;
}

/** One walk of the vault: the tree, the vein list and each vein's stat. */
async function refreshScan() {
  const scan = await backend.scan();
  state.tree = scan.tree ?? state.tree;
  state.veins = scan.veins ?? [];
  indexStats = new Map((scan.stats ?? []).map((stat) => [stat.path, stat]));
  // The search pane was rendered before the walk that fills this list — a
  // vault restored with Search showing, or one reloaded from disk — so its
  // "what is there to search" line follows the vault rather than the boot.
  if (state.ui.pane === 'search') searchPanel?.render();
  return { tree: state.tree, veins: state.veins, stats: scan.stats ?? [] };
}

/** Where to land when a vault opens: the last vein read, else Home, else the first. */
function pickStartVein(veins, saved) {
  if (saved?.lastPath && veins.includes(saved.lastPath)) return saved.lastPath;
  return veins.find((path) => path.toLowerCase() === 'home.md') ?? veins[0] ?? null;
}

/**
 * Take a planned index as the live one: the entries the cache vouched for stay,
 * everything else is a stub, and the cache records that survived are what will
 * be written back.
 */
function adoptIndex(plan, cache = null) {
  indexStats = plan.stats instanceof Map ? plan.stats : new Map();
  indexStore = createIndex(plan.index);
  state.index = indexStore.list;

  const cached = cache?.entries ?? {};
  cacheRecords = {};
  for (const entry of plan.index) {
    if (!isStub(entry) && cached[entry.path]) cacheRecords[entry.path] = cached[entry.path];
  }

  pageOverrides = {};
  for (const entry of plan.index) setPageOverride(entry.path, entry.color);
  invalidateSearch();
}

/** Page colours come from the front matter the index has already read. */
function setPageOverride(path, color) {
  if (color) pageOverrides[path] = color;
  else delete pageOverrides[path];
}

/** Drop veins the vault no longer has: index, cache, bodies and colours. */
function forgetPaths(paths) {
  const list = [].concat(paths ?? []).filter(Boolean);
  if (!list.length) return;
  indexStore.drop(list);
  for (const path of list) {
    delete cacheRecords[path];
    delete state.bodies[path];
    setPageOverride(path, null);
  }
  state.indexing = { ...state.indexing, total: indexStore.total, indexed: indexStore.indexed };
}

function replaceTreePath(value, before, after) {
  return value === before || value.startsWith(`${before}/`)
    ? `${after}${value.slice(before.length)}`
    : value;
}

/** Drop history entries for paths that no longer exist, keeping the current step. */
function pruneNav(drop) {
  const { entries, index } = state.nav;
  const current = entries[index] ?? null;
  const kept = entries.filter((entry) => !drop(entry));
  state.nav.entries = kept;
  const moved = kept.indexOf(current);
  state.nav.index = current && moved >= 0 ? moved : Math.min(index, kept.length - 1);
}

/** Keep path-keyed viewer state in step when a vein or chamber is renamed. */
function migrateTreePath(before, after) {
  state.world = Object.fromEntries(Object.entries(state.world).map(([path, record]) => [
    replaceTreePath(path, before, after), record,
  ]));
  state.ui.expanded = Object.fromEntries(Object.entries(state.ui.expanded).map(([path, expanded]) => [
    replaceTreePath(path, before, after), expanded,
  ]));
  for (const entry of state.nav.entries) {
    entry.path = replaceTreePath(entry.path, before, after);
    if (entry.via) entry.via = replaceTreePath(entry.via, before, after);
  }
  if (state.current?.path) state.current.path = replaceTreePath(state.current.path, before, after);

  const renameKeyPath = (key) => {
    const anchorAt = key.indexOf('#');
    const path = anchorAt < 0 ? key : key.slice(0, anchorAt);
    return `${replaceTreePath(path, before, after)}${anchorAt < 0 ? '' : key.slice(anchorAt)}`;
  };
  const colors = colorStore.cloneColorSet(state.colors);
  colors.pages = Object.fromEntries(Object.entries(colors.pages).map(([key, color]) => [renameKeyPath(key), color]));
  colors.sections = Object.fromEntries(Object.entries(colors.sections).map(([key, color]) => [renameKeyPath(key), color]));
  colors.links = Object.fromEntries(Object.entries(colors.links).map(([key, color]) => {
    const anchorAt = key.indexOf('#');
    const endpoints = anchorAt < 0 ? key : key.slice(0, anchorAt);
    const anchor = anchorAt < 0 ? '' : key.slice(anchorAt);
    const separator = endpoints.indexOf('->');
    if (separator < 0) return [key, color];
    const from = replaceTreePath(endpoints.slice(0, separator), before, after);
    const to = replaceTreePath(endpoints.slice(separator + 2), before, after);
    return [`${from}->${to}${anchor}`, color];
  }));
  state.colors = colors;
  app.persistColors('rename page colours');
}

/**
 * Describe one vein and remember what it was described from.
 *
 * The text is deliberately not kept: the search corpus holds the plain text of
 * what the reader has searched, the open vein keeps its body, and everything else
 * is relearned from the cache. That is what keeps a large vault's memory flat.
 *
 * @param {string} path
 * @param {{text?: string, stat?: object}} [options] text the caller already has
 */
async function indexPath(path, options = {}) {
  if (state.virtualDocs[path] || !isMarkdown(path)) return null;
  const text = typeof options.text === 'string' ? options.text : await readForIndex(path);
  if (typeof text !== 'string') return null;
  const entry = buildDocumentIndex({ [path]: text })[0] ?? stubEntry(path);
  indexStore.replace(entry);

  const stat = options.stat ?? indexStats.get(path) ?? await safeStat(path);
  if (stat) indexStats.set(path, stat);
  cacheRecords[path] = cacheRecord(stat ?? { mtime: 0, size: text.length }, entry);
  setPageOverride(path, entry.color);
  return entry;
}

/** Read a vein for its entry alone — the text is used and dropped. */
async function readForIndex(path) {
  if (state.virtualDocs[path]) return state.virtualDocs[path];
  if (typeof state.bodies[path] === 'string') return state.bodies[path];
  try {
    return await backend.readVein(path);
  } catch {
    return null;
  }
}

/** A stat we can do without: no answer simply means "read it next time". */
async function safeStat(path) {
  try {
    return await backend.stat(path);
  } catch {
    return null;
  }
}

/** Paths the index already describes, whatever became of their text. */
function indexedPaths() {
  return indexStore.list.filter((entry) => !isStub(entry)).map((entry) => entry.path);
}

/** True when the cached entry for `path` still matches the last walk of the vault. */
function cacheIsFresh(path) {
  const record = cacheRecords[path];
  const stat = indexStats.get(path);
  if (!record || !stat) return false;
  return record.mtime === stat.mtime && record.size === stat.size;
}

/** Plan against the vault as it stands right now. */
function planIndexNow(priority = null) {
  return planIndex({ stats: [...indexStats.values()], cache: { entries: cacheRecords }, priority });
}

/**
 * Let the browser paint and take input between two chunks of work.
 *
 * A hidden window has no frames to lose — and its timers are throttled to about
 * one a second, which would turn a large vault's first index into an hour of
 * work for a reader who minimised the window. So the yield is skipped while the
 * document is hidden, and the pass runs at the speed of the disk instead.
 */
function yieldToUi() {
  if (typeof document !== 'undefined' && document.hidden) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * Mark the search terms in the open page — but only while the search pane is
 * showing. Re-running a query in the background (the vault changed, a vein was
 * saved) must not paint highlights on a page the reader has left search from.
 */
function searchHighlights() {
  if (state.ui.pane !== 'search') {
    state.search.hits = 0;
    state.search.hitIndex = 0;
    viewer.clearHits();
    return;
  }
  state.search.hits = viewer.setTerms(state.search.terms);
  state.search.hitIndex = 0;
}

/**
 * The vault moved (or we moved it): the graph and an open query should follow,
 * but not once per chunk — a reader cannot read four hundred updates a second.
 */
const refreshLiveSoon = debounce(() => {
  graphPanel?.render();
  rerunSearchSoon();
}, 250);

/** Re-run the open query, without rebuilding the corpus. */
const rerunSearchSoon = debounce(() => {
  if (state.search.terms.length && searchPanel) app.runSearch(state.search.query);
}, 250);

function scheduleLiveRefresh() {
  refreshLiveSoon();
}

/**
 * The index changed, so what search sees changed too. An open query is re-run in
 * place: results stay live while the vault is edited — by the reader or by
 * another program through the watcher.
 */function invalidateSearch() {
  searchCorpus = null;
  corpusByPath = null;
  if (state.search.terms.length && searchPanel) app.runSearch(state.search.query);
}

/**
 * The documents search looks at: the cached corpus, with the open vein patched
 * to whatever its editor currently shows. Unsaved text is searchable, and
 * reverting a draft restores the disk text.
 *
 * A vein is in the corpus whether or not its text has been read — its title,
 * headings and tags come from the index cache — so a lazily opened vault can be
 * searched the moment it appears.
 */
function searchDocs() {
  if (!searchCorpus) {
    searchCorpus = buildSearchCorpus({ index: state.index, bodies: state.bodies });
    corpusByPath = new Map(searchCorpus.map((doc) => [doc.path, doc]));
  }
  const path = state.current?.path;
  if (path) {
    const doc = corpusByPath.get(path);
    if (doc) {
      const text = state.dirty ? state.draft : state.bodies[path];
      if (typeof text === 'string') {
        doc.text = text;
        doc.clean = plainText(text);
      }
    }
  }
  return searchCorpus;
}

/** Veins whose text the viewer has not read (and has not tried to). */
function unreadVeins() {
  return state.veins.filter((path) => typeof state.bodies[path] !== 'string' && !state.virtualDocs[path]);
}

/**
 * Read the vault for search, a chunk at a time.
 *
 * A query is answered immediately from cached metadata; body matches need the
 * text, so the search reads on and the results grow into the full answer while
 * the reader keeps typing. The read is deliberately not kept in `state.bodies`
 * beyond this session's corpus, and a newer search (or a reloaded vault) cancels
 * it by moving `searchHydrationId` on.
 */
async function hydrateForSearch() {
  if (searchHydrating) return;
  const missing = unreadVeins();
  if (!missing.length) return;

  const id = ++searchHydrationId;
  searchHydrating = true;
  state.search.reading = { done: 0, total: missing.length };
  searchPanel?.render();
  try {
    for (let i = 0; i < missing.length; i += SEARCH_CHUNK) {
      if (searchHydrationId !== id) return;
      const slice = missing.slice(i, i + SEARCH_CHUNK);
      const texts = await Promise.all(slice.map((path) => readForIndex(path)));
      slice.forEach((path, j) => {
        // An unreadable vein is remembered as empty, so it is not retried for
        // every keystroke.
        state.bodies[path] = typeof texts[j] === 'string' ? texts[j] : '';
        const doc = corpusByPath?.get(path);
        if (doc && typeof texts[j] === 'string') {
          doc.text = texts[j];
          doc.clean = plainText(texts[j]);
        }
      });
      state.search.reading = { done: Math.min(i + slice.length, missing.length), total: missing.length };
      rerunSearchSoon();
      searchPanel?.render();
      await yieldToUi();
    }
  } finally {
    if (searchHydrationId === id) {
      searchHydrating = false;
      state.search.reading = null;
      if (state.search.terms.length) app.runSearch(state.search.query);
      searchPanel?.render();
    }
  }
}

async function refreshHistory() {
  try {
    const stacks = await backend.history();
    state.undoStack = stacks.undo ?? [];
    state.redoStack = stacks.redo ?? [];
  } catch {
    state.undoStack = [];
    state.redoStack = [];
  }
  chrome?.renderNavbar();
  historyLog?.refresh();
}

async function afterHistoryMove(result, verb) {
  await refreshHistory();
  // A jump may have moved several files: every one of them goes through the
  // same readers a hand-edit does.
  const paths = result.paths?.length ? result.paths : (result.path ? [result.path] : []);
  for (const affected of paths) {
    if (affected.endsWith(META.colors) || affected.endsWith(META.settings)) {
      // An undo of a metadata change moves the same file a hand-edit does, so it
      // goes through the same reader. `render: false`: this function's own tail
      // re-renders the document, the graph and the chrome.
      await applyMetaFromDisk(affected.endsWith(META.colors) ? META.colors : META.settings, { render: false });
    } else if (affected.endsWith(META.vault)) {
      const raw = await backend.readMeta(META.vault);
      state.vault = { ...state.vault, ...mergeVaultMeta(raw ? JSON.parse(raw) : null) };
    } else if (isMarkdown(affected)) {
      try {
        const text = await backend.readVein(affected);
        state.bodies[affected] = text;
        if (state.current?.path === affected) {
          const { data, body } = parseFrontmatter(text);
          state.current = {
            ...state.current,
            text,
            body,
            raw: text,
            frontmatter: data,
            meta: documentMeta(data),
            headings: buildDocumentIndex({ [affected]: text })[0]?.headings ?? [],
          };
          state.draft = text;
          viewer.syncEditor(text);
          markDirty(false);
        }
      } catch {
        /* the file may have been removed by the undo */
      }
    }
  }
  await app.reloadVault({ tree: true });
  const markdownPaths = paths.filter(isMarkdown);
  if (markdownPaths.length) await app.reindex(markdownPaths);
  if (state.current) await viewer.render(state.current);
  graphPanel.render();
  chrome.render();
  sidebar.render();
  app.toast((result.steps ?? 1) > 1 ? `${verb} ${result.steps} steps` : `${verb} ${result.label ?? ''}`.trim(), 'info', 1600);
}

/**
 * Re-read one `.macusanite` file and put it into the running viewer.
 *
 * This is the single place that turns a file on disk into live settings or live
 * colours, shared by the watcher (a hand-edit) and by undo/redo (the stacks hold
 * metadata files too).
 *
 * Returns true when the file said something *different*: a rewrite that changes
 * nothing — a formatter, another program's no-op save, our own write coming back
 * in a window the watcher did not suppress — costs no re-render and shows no
 * toast.
 *
 * A file that cannot be parsed is refused rather than trusted: half a broken
 * settings file would otherwise blank the theme, and a broken colours file would
 * drop every colour in the vault.
 *
 * @param {string} name `settings.json` or `colors.json`
 * @param {{render?: boolean}} [options] `render: false` when the caller renders
 */
async function applyMetaFromDisk(name, { render = true } = {}) {
  const raw = await backend.readMeta(name);

  if (name === META.settings) {
    let parsed = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        await backend.log('warn', `settings.json could not be parsed, keeping the current settings: ${error.message}`);
        return false;
      }
    }
    const next = mergeSettings(DEFAULT_SETTINGS, parsed);
    if (JSON.stringify(next) === JSON.stringify(state.settings)) return false;
    state.settings = next;
    applyTheme();
    applyLayout();
    applyIcons();
    app.configureMermaid();
    settingsDialog?.refresh();
    if (render) await rerenderCurrent();
    return true;
  }

  if (name === META.colors) {
    let parsed = null;
    if (raw) {
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        await backend.log('warn', `colors.json could not be parsed, keeping the current colours: ${error.message}`);
        return false;
      }
    }
    const next = parsed === null ? colorStore.emptyColorSet() : colorStore.cloneColorSet(parsed);
    if (colorStore.serializeColorSet(next) === colorStore.serializeColorSet(state.colors)) return false;
    state.colors = next;
    settingsDialog?.refresh();
    if (render) await rerenderCurrent();
    return true;
  }

  return false;
}

function applyTheme() {
  const root = document.documentElement;
  root.dataset.theme = state.settings.theme;
  root.style.setProperty('--font-size', `${state.settings.fontSize}px`);
  root.style.setProperty('--line-width', `${state.settings.lineWidth}ch`);

  // The palette is authored in CSS; hue shifts are applied as overrides. Clear
  // the old overrides first so the base read is the theme's own colours, not
  // last frame's rotated ones.
  const names = Object.values(THEME_HUE_VARS).flat();
  for (const name of names) root.style.removeProperty(name);
  const hues = state.settings.themeHues ?? {};
  const computed = getComputedStyle(root);
  const base = new Map(names.map((name) => [name, computed.getPropertyValue(name).trim()]));
  for (const [group, groupNames] of Object.entries(THEME_HUE_VARS)) {
    const shift = Number(hues[group]) || 0;
    if (!shift) continue;
    for (const name of groupNames) {
      const value = base.get(name);
      if (value) root.style.setProperty(name, rotateHue(value, shift));
    }
  }
}

/**
 * Show or hide button icons everywhere at once.
 *
 * The icons are already in the DOM; the root attribute lets styles.css remove
 * them without a re-render, and icon-only controls fall back to their text
 * label in the same rule.
 */
function applyIcons() {
  // On <html>, not #app: dialogs and menus are appended to <body>.
  document.documentElement.dataset.icons = state.settings.icons === false ? 'off' : 'on';
}

function applyLayout() {
  resizers?.apply();
  // The canvas navigator is chrome, not canvas state: where it sits takes
  // effect at once, with no rebuild of the vein. It floats in a corner or
  // docks as a drawer on the canvas's right edge, and a closed navigator is
  // that drawer's rail — closing it folds it to the edge rather than taking it
  // off the canvas, so `navigator: false` always docks it.
  const navSettings = state.settings.worldbuild ?? {};
  const navOpen = navSettings.navigator !== false;
  const navDocked = !navOpen || navSettings.navigatorDock === 'drawer';
  document.body.classList.toggle('nav-dock-drawer', navDocked);
  document.body.classList.toggle('nav-drawer-closed', navDocked && !navOpen);
  // Touch gestures are a way of operating the canvas, not canvas state: the
  // panel reads this class on every pointer event, so the setting takes
  // effect at once and never needs a rebuild of the vein.
  document.body.classList.toggle('is-touch-canvas', state.settings.worldbuild?.touch === true);
  // Tutorial notes are teaching chrome, not content: Settings turns the
  // object-map note, the search tip and the editor hint off in one step, and a
  // note already on screen goes with them.
  document.body.classList.toggle('hide-tutorials', state.settings.tutorials === false);
  const show = state.settings.layout.showGraph;
  qs('#workspace').classList.toggle('is-graph-folded', !show);
  qs('#graph-panel').classList.remove('hidden');
  qs('#graph-resizer').classList.toggle('hidden', !show);
  // The vault sidebar folds the same way, to a vertical tab on the left edge;
  // the two folds are independent, and either alone widens the centre pane.
  // Each pane's dock owns its tab and its panel; the layout only says which
  // columns the workspace gives up.
  const sidebarShown = state.settings.layout.showSidebar !== false;
  qs('#workspace').classList.toggle('is-sidebar-folded', !sidebarShown);
  qs('#sidebar-resizer').classList.toggle('hidden', !sidebarShown);
  sidebar?.sync?.();
  graphPanel?.sync?.();
  document.documentElement.style.setProperty('--sidebar-width', `${state.settings.layout.sidebarWidth}px`);
  document.documentElement.style.setProperty('--graph-width', `${state.settings.layout.graphWidth}px`);
  const graphButton = qs('#graph-btn');
  if (graphButton) {
    graphButton.title = show ? 'Fold the concept graph' : 'Expand the concept graph';
    graphButton.setAttribute('aria-pressed', String(show));
  }
}

/**
 * Apply one batch of changes made outside the viewer.
 *
 * The vein list from disk is the source of truth: a path that still exists is
 * re-read whatever the event claimed (a delete-and-recreate reports both), and a
 * cached body whose file is gone is dropped. The tree, the index, the graph and
 * the open document then catch up — no reload, no lost scroll position, and no
 * clobbering of unsaved text.
 *
 * Only what the walk says has moved is opened. A batch that names a path whose
 * stat still matches the index cache is a duplicate of a change the viewer has
 * already accounted for, and costs nothing at all.
 */
async function applyExternalBatch(payload) {
  const full = payload?.full === true;
  const changes = Array.isArray(payload?.changes) ? payload.changes : [];
  const rendered = changes.some((change) => isWatched(typeof change === 'string' ? change : change?.path));

  // Hand-edited metadata is followed even when no vein moved — it is what makes a
  // theme or a colour changed in an editor land in the window that is already
  // open. After an overflow (`full`) both files are read again, because the batch
  // that would have named them is the one that was dropped; a file that says
  // nothing new is compared before anything is re-rendered, so a redundant read
  // costs a round trip and no more.
  const meta = full ? metaPlan(LIVE_META) : metaChanges(changes);
  const applied = meta.paths.length ? await app.applyExternalMeta(meta.paths) : [];

  // The other way out of this function: nothing the viewer renders moved.
  const stopHere = () => {
    if (applied.length) app.toast(describeMeta(applied), 'info', 4200);
  };

  if (!rendered && !full) {
    // A metadata-only batch: no scan, no index, no document re-render. A file
    // that changed nothing (our own write arriving a beat late, another window
    // saving the same settings) says nothing at all.
    stopHere();
    return;
  }

  const previous = { tree: state.tree, veins: state.veins };
  const scan = await refreshScan();

  let plan;
  if (full) {
    // Events were missed (or another window is sharing this vault): trust the
    // walk instead, and let the same cache decision say what moved. A batch that
    // really changes nothing — the viewer's own bookkeeping, say — stops here.
    const refreshed = planIndexNow(state.current?.path ?? null);
    const treeChanged = JSON.stringify(previous.veins) !== JSON.stringify(scan.veins)
      || JSON.stringify(previous.tree) !== JSON.stringify(scan.tree);
    plan = {
      added: refreshed.toRead.filter((path) => !cacheRecords[path]),
      relevant: refreshed.toRead.filter((path) => Boolean(cacheRecords[path])),
      removed: refreshed.removed,
      chambers: [],
      touched: treeChanged || refreshed.toRead.length > 0 || refreshed.removed.length > 0,
      treeChanged,
      rereadAll: true,
    };
    if (!plan.touched) {
      // The walk found no vein to re-read: the metadata was the whole batch.
      stopHere();
      return;
    }
  } else {
    plan = planRefresh({ changes, veins: state.veins, indexed: indexedPaths() });
    if (!plan.touched) return;
    // Re-read only what the walk agrees has changed since the cache was written.
    const stale = [...plan.added, ...plan.relevant].filter((path) => !cacheIsFresh(path));
    plan = { ...plan, added: plan.added.filter((path) => stale.includes(path)), relevant: plan.relevant.filter((path) => stale.includes(path)) };
    if (plan.added.length + plan.relevant.length + plan.removed.length + plan.chambers.length === 0) {
      // Every event was one the viewer had already accounted for.
      stopHere();
      return;
    }
  }

  if (plan.removed.length) forgetPaths(plan.removed);

  // The open vein needs its text (that is how a draft is compared with disk);
  // every other changed vein is described and its text dropped again.
  const open = state.current?.path ?? null;
  for (const path of [...plan.added, ...plan.relevant]) {
    if (path === open) {
      try {
        const text = await backend.readVein(path);
        state.bodies[path] = text;
        await indexPath(path, { text });
      } catch {
        delete state.bodies[path];
      }
    } else {
      await indexPath(path);
    }
  }
  for (const path of staleBodies(state.bodies, state.veins)) delete state.bodies[path];
  app.scheduleIndexPersist();
  scheduleLiveRefresh();
  invalidateSearch();

  const path = state.current?.path ?? null;
  const outcome = currentOutcome({
    currentPath: path,
    exists: Boolean(path) && state.veins.includes(path),
    raw: state.current?.raw ?? null,
    diskText: path ? state.bodies[path] ?? null : null,
    dirty: state.dirty,
  });
  const name = path ? basename(path) : 'this vein';

  if (outcome === 'reload') await reloadCurrentFromDisk();
  else if (outcome === 'keep-draft') {
    const merge = planExternalMerge(path);
    if (merge?.unchanged) {
      // Whoever else wrote the file wrote what the editor already holds: the draft
      // is on disk, so there is nothing unsaved after all.
      clearClash('the disk caught up');
      state.current.raw = state.bodies[path];
      markDirty(false);
      await backend.log('info', `${path}: the version on disk is the unsaved draft`);
      app.toast(`“${name}” was saved elsewhere with this draft's text`, 'ok', 4600);
    } else if (merge?.supported) {
      // The offer, and the reason it can be acted on: for as long as it is on
      // screen, autosave is held back, so the clock cannot quietly save the draft
      // over the version this button is offering to merge with it.
      noteClash(path);
      app.toast(`“${name}” changed on disk — your draft is kept, autosave paused`, 'warn', CLASH_WINDOW_MS, {
        label: 'Merge…',
        onClick: () => app.offerMerge(path),
      });
      await backend.log('info', `${path} changed on disk while the draft was unsaved — ${describeMerge(merge)}`);
    } else {
      app.toast(`“${name}” changed on disk — your unsaved text is kept`, 'warn', 5600);
    }
  } else if (outcome === 'removed') {
    app.toast(`“${name}” is gone from disk — Save writes it back`, 'warn', 6200);
  }

  sidebar.render();
  chrome.render();
  // reloadCurrentFromDisk has already re-rendered the graph.
  if (outcome !== 'reload') graphPanel.render();
  app.scheduleStatePersist();

  // Metadata that came in with the same batch gets its own sentence: it was
  // applied by the time we get here, and the plan does not describe it.
  const summary = [applied.length ? describeMeta(applied) : '', describeRefresh(plan)]
    .filter(Boolean)
    .join(' · ');
  const touched = [...plan.added, ...plan.relevant, ...plan.removed, ...plan.chambers];
  const detail = [
    touched.length ? touched.slice(0, 8).join(', ') : '',
    path ? `open vein: ${outcome}` : '',
  ].filter(Boolean).join('; ');
  await backend.log('info', `external change: ${summary}${detail ? ` (${detail})` : ''}`);
  app.toast(summary, 'info', 4200);
}

/**
 * Remember that the open vein has an external edit the draft has not answered.
 * Autosave holds back until the reader chooses ({@link app.offerMerge}), saves
 * anyway, or the offer goes unanswered for `CLASH_WINDOW_MS`.
 */
function noteClash(path) {
  state.clash = { path };
  clearTimeout(clashTimer);
  clashTimer = setTimeout(() => {
    const open = state.clash;
    if (!open) return;
    state.clash = null;
    backend.log('info', `the merge offer for ${open.path} went unanswered — autosave resumes`);
    app.scheduleAutosave();
  }, CLASH_WINDOW_MS);
}

/** A clash has been resolved (or answered with no). */
function clearClash(reason) {
  const open = state.clash;
  if (!open) return;
  state.clash = null;
  clearTimeout(clashTimer);
  clashTimer = null;
  backend.log('info', `unresolved disk clash for ${open.path} cleared: ${reason}`);
  // The clock was held back while this stood; whatever is unsaved now is the
  // reader's again.
  app.scheduleAutosave();
}

/**
 * What a line-by-line merge of the open vein would do right now, or null when
 * there is nothing to compare: no open document, a different vein, or a body the
 * batch never read. Pure, so the decision to *offer* a merge costs no dialogue.
 */
function planExternalMerge(path) {
  if (!state.current || state.current.path !== path) return null;
  const theirs = state.bodies[path];
  if (typeof theirs !== 'string') return null;
  return mergeVein({ base: state.current.raw ?? null, mine: state.draft ?? '', theirs });
}

/** Re-read the open vein from disk and re-render it where the reader was. */
async function reloadCurrentFromDisk() {
  const path = state.current.path;
  clearClash('the disk version was taken');
  const text = state.virtualDocs[path] ?? await backend.readVein(path);
  state.bodies[path] = text;

  const { data, body } = parseFrontmatter(text);
  state.current = {
    ...state.current,
    text,
    raw: text,
    body,
    frontmatter: data,
    meta: documentMeta(data),
    headings: buildDocumentIndex({ [path]: text })[0]?.headings ?? [],
  };
  state.draft = text;
  markDirty(false);

  const scrollTop = qs('#viewer').scrollTop;
  await viewer.render(state.current);
  qs('#viewer').scrollTop = scrollTop;
  graphPanel.render();
  chrome.render();
  document.title = `${state.current.meta.title ?? titleFromPath(path)} — ${state.vault?.name ?? 'Macusanite'}`;
}

async function rerenderCurrent() {
  if (!state.current) {
    graphPanel.render();
    return;
  }
  const scrollTop = qs('#viewer').scrollTop;
  await viewer.render(state.current);
  qs('#viewer').scrollTop = scrollTop;
  graphPanel.render();
  chrome.render();
}

function wireGlobalEvents() {
  // Colour swatches: one delegated listener for the whole window.
  document.addEventListener('click', (event) => {
    const swatch = event.target.closest?.('.color-swatch');
    if (!swatch) return;
    event.preventDefault();
    event.stopPropagation();
    const target = JSON.parse(decodeURIComponent(swatch.dataset.colorTarget));
    app.openColorPicker(target, swatch);
  });

  // Wiki links and markdown file links inside the document.
  qs('#viewer').addEventListener('click', (event) => {
    const link = event.target.closest?.('.wikilink');
    if (link) {
      event.preventDefault();
      const section = link.dataset.section ?? '';
      const ghost = link.dataset.ghost === 'true';
      const resolved = link.dataset.resolved;
      if (ghost || !resolved) {
        app.createFromGhost(link.dataset.target, undefined);
      } else {
        app.openPath(resolved, { section, via: state.current?.path ?? null });
      }
      return;
    }
    const anchor = event.target.closest?.('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href') ?? '';

    // Anything pointing off-machine belongs in the user's browser.
    if (anchor.dataset.external === 'true' || /^(https?|mailto):/i.test(href)) {
      event.preventDefault();
      app.openExternal(href);
      return;
    }

    const vaultFile = anchor.dataset.vaultFile ?? (!/^[a-z]+:/i.test(href) && isMarkdown(href.split('#')[0]) ? href : '');
    if (vaultFile) {
      event.preventDefault();
      const [file, anchorId] = vaultFile.split('#');
      app.openPath(decodeURIComponent(file), {
        anchor: anchorId ? decodeURIComponent(anchorId) : '',
        via: state.current?.path ?? null,
      });
    }
  });

  document.addEventListener('keydown', (event) => {
    const inEditor = event.target instanceof HTMLElement && ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target.tagName);
    const mod = event.ctrlKey || event.metaKey;

    if (mod && event.key.toLowerCase() === 's') {
      event.preventDefault();
      app.saveCurrent();
      return;
    }
    if (mod && event.key.toLowerCase() === 'f') {
      event.preventDefault();
      app.openSearch(state.search.query);
      return;
    }
    if (mod && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      chrome.openJump();
      return;
    }
    if (event.key === 'F3') {
      event.preventDefault();
      app.searchHit(event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === 'F1') {
      event.preventDefault();
      app.openHelpWindow();
      return;
    }
    if (mod && event.key.toLowerCase() === 'z' && !inEditor) {
      event.preventDefault();
      if (event.shiftKey) app.redo();
      else app.undo();
      return;
    }
    if (mod && event.key.toLowerCase() === 'y' && !inEditor) {
      event.preventDefault();
      app.redo();
      return;
    }
    if (event.altKey && event.key === 'ArrowLeft') {
      event.preventDefault();
      app.navigateBack();
      return;
    }
    if (event.altKey && event.key === 'ArrowRight') {
      event.preventDefault();
      app.navigateForward();
      return;
    }
    if (event.key === 'Escape') {
      // Escape unwinds the search the way the reader expects: the query first,
      // then the pane, and only then edit mode.
      if (state.ui.pane === 'search') {
        if (state.search.query) {
          searchPanel.setQuery('');
          app.runSearch('');
        } else {
          app.setPane('tree');
        }
        return;
      }
      if (state.ui.mode === 'edit') app.toggleEdit();
      if (state.ui.mode === 'world') app.setMode('read');
    }
  });

  window.addEventListener('beforeunload', () => {
    if (state.dirty && state.settings.autosave) app.saveCurrent({ silent: true });
  });
}

/* ── vault archives in the window ─────────────────────────────────── */

/** The window's byte-backed vault store for Export and Import vault. */
function archiveStore() {
  return createWindowArchiveStore({ backend, isDesktop, root: state.vault?.path ?? '' });
}

/** Browser Export: hand the archive back as a download. */
function downloadBytes(bytes, name) {
  const blob = new Blob([bytes], { type: 'application/gzip' });
  const url = URL.createObjectURL(blob);
  const link = el('a', { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/** Browser Import: pick an archive file; resolves null when cancelled. */
function pickBrowserArchive() {
  return new Promise((resolve) => {
    const input = el('input', { type: 'file', accept: '.tar.gz,application/gzip' });
    input.style.display = 'none';
    document.body.append(input);
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.remove();
      if (!file) return resolve(null);
      resolve({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
    });
    input.click();
  });
}

/* ── go ───────────────────────────────────────────────────────────────── */

// Handy for debugging and for scripted smoke checks in the browser.
globalThis.macusanite = app;

/**
 * `?wb-smoke=zoom`, `?wb-smoke=lens`, `?wb-smoke=delete`, `?wb-smoke=marquee`,
 * `?wb-smoke=canvas` and `?wb-smoke=navigator` run the canvas smoke tests against the harness, and
 * `?wb-perf=1000` runs the canvas performance budget at that many cards; all
 * report through the console and the page title. Development only: the dynamic
 * imports are dropped from a production build.
 */
async function runRequestedSmoke() {
  if (!import.meta.env.DEV) return;
  const params = new URLSearchParams(location.search);
  if (params.get('wb-smoke') === 'zoom') {
    const { runZoomSmoke } = await import('../tests/harness/zoomSmoke.js');
    await runZoomSmoke(location.search);
  }
  if (params.get('wb-smoke') === 'lens') {
    const { runLensSmoke } = await import('../tests/harness/lensSmoke.js');
    await runLensSmoke();
  }
  if (params.get('wb-smoke') === 'delete') {
    const { runDeleteSmoke } = await import('../tests/harness/deleteSmoke.js');
    await runDeleteSmoke(location.search);
  }
  if (params.get('wb-smoke') === 'marquee') {
    const { runMarqueeSmoke } = await import('../tests/harness/marqueeSmoke.js');
    await runMarqueeSmoke(location.search);
  }
  if (params.get('wb-smoke') === 'canvas') {
    const { runCanvasSmoke } = await import('../tests/harness/canvasSmoke.js');
    await runCanvasSmoke(location.search);
  }
  if (params.get('wb-smoke') === 'navigator') {
    const { runNavigatorSmoke } = await import('../tests/harness/navigatorSmoke.js');
    await runNavigatorSmoke(location.search);
  }
  if (params.get('wb-perf')) {
    const { runPerfBudget } = await import('../tests/harness/perfBudget.js');
    await runPerfBudget(location.search);
  }
}

app.init()
  .then(() => runRequestedSmoke().catch((error) => console.error('smoke check could not run', error)))
  .catch(async (error) => {
    console.error(error);
    const host = qs('#toasts');
    if (host) host.append(el('div', { class: 'toast toast-error', text: `Startup failed: ${error.message}` }));
    try {
      await backend.log('error', `startup failed: ${error.message}`);
    } catch {
      /* nothing else to do */
    }
  });

export default app;
