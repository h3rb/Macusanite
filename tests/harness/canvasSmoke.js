/**
 * Harness regression for the canvas actions a reader takes on a hand-laid map.
 *
 * The Node suite proves the records these actions produce: a group's members, a
 * copied note's title, a pruned snapshot. It cannot prove the panel's own
 * gesture — that Ctrl+click picks exactly the cards pressed, that grouping
 * draws its box around the arrangement it found without moving a single card,
 * that Duplicate writes the copy's prose into the vein, that Remove from Group
 * keeps every other card where it stood while a two-card group dissolves, or
 * that Delete and Backspace open the same named confirmation and Cancel really
 * cancels. Those are the behaviours a release used to check by hand, so this
 * drives the real panel and reads the saved record and the markdown back.
 *
 * Run it against the harness:
 *
 *   npm run harness
 *   open http://127.0.0.1:1421/?wb-smoke=canvas
 *
 * The first visit seeds the fixture vein and reloads; the second runs it. The
 * results also land on `globalThis.wbCanvasSmoke` and in the console, and the
 * page title reports the run.
 */
import {
  cardAnchors, cardFor, fail, fire, fitAllCards, harnessPhase, record, reloadForRunPhase,
  reportSmoke, sameSet, seedHarnessVault, selectedAnchors, wait, waitFor,
} from './kit.js';

const HARNESS_PATH = 'Canvas Actions.md';
const TITLE_ANCHOR = 'canvas-actions';

const ALPHA = 'alpha';
const BETA = 'beta';
const GAMMA = 'gamma';
const DELTA = 'delta';
const ECHO = 'echo';
/** The six cards the fixture seeds, the vein's own title included. */
const ALL = [TITLE_ANCHOR, ALPHA, BETA, GAMMA, DELTA, ECHO];
/** The pair a grouping takes: one row with a gutter above the rest. */
const GROUPED = [ALPHA, BETA];
/** The pair a delete takes, after the group has been made and unmade. */
const DELETED = [GAMMA, DELTA];

const TITLES = {
  'canvas-actions': 'Canvas Actions',
  alpha: 'Alpha',
  beta: 'Beta',
  gamma: 'Gamma',
  delta: 'Delta',
  echo: 'Echo',
};

/** One sentence per card, so a prose check can name exactly what it wants. */
const PROSE = {
  'canvas-actions': 'The fixture the canvas smoke moves around and puts back.',
  alpha: 'Alpha keeps this sentence beside its card.',
  beta: 'Beta keeps this sentence beside its card.',
  gamma: 'Gamma keeps this sentence beside its card.',
  delta: 'Delta keeps this sentence beside its card.',
  echo: 'Echo sits away from every action and stays put.',
};

function list(anchors) {
  return anchors.length ? anchors.join(', ') : 'nothing';
}

/** How many times one sentence appears, for a prose that a copy may share. */
function occurrences(text, needle) {
  return String(text ?? '').split(needle).length - 1;
}

/** A key-sorted serialisation, so two records compare without key order. */
function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function canvasRecord(app, path) {
  return app?.state?.world?.[path] ?? {};
}

function historySteps(app, path) {
  return (app?.worldRecord?.(path)?.history?.past ?? []).map((step) => step.name);
}

function toolbarButton(label) {
  return [...document.querySelectorAll('.wb-toolbar button')]
    .find((button) => (button.getAttribute('aria-label') ?? '').startsWith(label)) ?? null;
}

/** The fixture: six sections in a grid, the top row the pair a group takes. */
export function canvasVaultFiles() {
  const order = [TITLE_ANCHOR, ALPHA, BETA, GAMMA, DELTA, ECHO];
  const lines = [];
  for (const anchor of order) {
    // The vein's title is its own card; the rest are sections inside it.
    lines.push(`${anchor === TITLE_ANCHOR ? '#' : '##'} ${TITLES[anchor]}`, '', PROSE[anchor], '');
  }
  return {
    path: HARNESS_PATH,
    body: lines.join('\n'),
    record: {
      marked: true,
      positions: {
        [TITLE_ANCHOR]: { x: 1040, y: 840 },
        [ALPHA]: { x: 40, y: 40 },
        [BETA]: { x: 480, y: 40 },
        [GAMMA]: { x: 40, y: 440 },
        [DELTA]: { x: 480, y: 440 },
        [ECHO]: { x: 1040, y: 40 },
      },
      groups: {},
      relations: {},
      bondNotes: {},
      folded: {},
      types: {},
      fields: {},
      colors: {},
      images: {},
      resources: {},
      pinned: {},
      locked: {},
      cardModes: {},
      cardSizes: {},
      cardDims: {},
      stack: [],
      collapsedGroups: {},
      annotations: {},
      view: { x: 0, y: 0, s: 1 },
    },
  };
}

/* ------------------------------------------------------------ the pointer -- */

/** The part of a card a press is safe on: its head, never a title or a button. */
function cardHead(anchor) {
  const card = cardFor(anchor);
  if (!card) fail(`${anchor} is not on the canvas`);
  return card.querySelector('.wb-card-head') ?? card;
}

function pressPoint(anchor) {
  const rect = cardHead(anchor).getBoundingClientRect();
  if (rect.width < 2 || rect.height < 2) fail(`${anchor} has nothing to press`);
  return { x: rect.left + Math.min(30, rect.width / 2), y: rect.top + Math.min(10, rect.height / 2) };
}

/**
 * Ctrl+click a card, the gesture the canvas reserves for picking. Ctrl is the
 * modifier on Windows and Linux; the harness itself runs on either, the same
 * way the navigator smoke does.
 */
async function clickCard(anchor) {
  const head = cardHead(anchor);
  const { x, y } = pressPoint(anchor);
  fire(head, 'pointerdown', x, y, 1, { ctrlKey: true });
  fire(window, 'pointerup', x, y, 0, { ctrlKey: true });
  await wait(50);
}

async function clearSelection() {
  for (let guard = 0; guard < 12 && selectedAnchors().length; guard += 1) {
    await clickCard(selectedAnchors()[0]);
  }
  if (selectedAnchors().length) fail(`the selection will not clear: ${list(selectedAnchors())}`);
}

/** Pick exactly these cards, and say so if Ctrl+click picked anything else. */
async function pick(anchors) {
  await clearSelection();
  for (const anchor of anchors) await clickCard(anchor);
  const picked = selectedAnchors();
  if (!sameSet(picked, anchors)) {
    fail(`Ctrl+click picked ${list(picked)} instead of ${list(anchors)}`);
  }
  await wait(60);
}

/** Right-click a card at its head and return the menu it opened. */
function openCardMenu(anchor) {
  const head = cardHead(anchor);
  const { x, y } = pressPoint(anchor);
  // The press, then the contextmenu a browser sends after it: the panel reads
  // the press to tell “editing this field” from “asking about this card”.
  fire(head, 'pointerdown', x, y, 2, { button: 2 });
  head.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true, cancelable: true, composed: true, button: 2, clientX: x, clientY: y,
  }));
  const menu = document.querySelector('.wb-menu');
  if (!menu) fail(`right-clicking ${anchor} did not open a menu`);
  return menu;
}

function menuRow(menu, label) {
  // Rows carry a small leading glyph (`⧉Duplicate`), and a fixed menu has no
  // offsetParent, so visibility is read from the painted boxes instead.
  const row = [...menu.querySelectorAll('.wb-menu-item')]
    .find((candidate) => candidate.getClientRects().length
      && candidate.textContent.trim().endsWith(label));
  if (!row) fail(`the menu has no “${label}” row`);
  if (row.disabled) fail(`the “${label}” row is disabled`);
  return row;
}

/* -------------------------------------------------------------- the keys -- */

function dialogNow() {
  return document.querySelector('dialog.md-dialog');
}

function dialogItems(dialog) {
  return [...dialog.querySelectorAll('.md-dialog-list li')].map((item) => item.textContent.trim());
}

/**
 * Press a key on the canvas itself, which is where a reader's Delete lands when
 * the canvas is the visible view. Deliberately no text field is focused, so the
 * panel's own rule — the selected cards answer — is what runs.
 */
function pressKey(key) {
  const stage = document.querySelector('.wb-stage');
  if (!stage || !stage.clientWidth) fail('the canvas is not on screen');
  stage.dispatchEvent(new KeyboardEvent('keydown', {
    key, bubbles: true, cancelable: true, composed: true,
  }));
}

/** Cancel the open confirmation, the way its own button does. */
function cancelDialog(dialog) {
  const cancel = [...dialog.querySelectorAll('button')]
    .find((button) => button.textContent.trim().endsWith('Cancel'));
  if (!cancel) fail('the confirmation has no Cancel button');
  cancel.click();
}

function confirmDialog(dialog) {
  const submit = dialog.querySelector('.md-dialog-actions button[type="submit"]');
  if (!submit) fail('the confirmation has no confirm button');
  submit.click();
}

/* ------------------------------------------------------------- snapshots -- */

function cardRects(anchors) {
  const rects = {};
  // Measured from the stage, not the window: the selection bar changing the
  // panel's height moves the stage up, and a map that never moved with it is
  // still in the same place on the canvas.
  const origin = document.querySelector('.wb-stage')?.getBoundingClientRect();
  for (const anchor of anchors) {
    const rect = cardFor(anchor)?.getBoundingClientRect();
    rects[anchor] = rect && origin ? {
      left: Math.round(rect.left - origin.left), top: Math.round(rect.top - origin.top),
      width: Math.round(rect.width), height: Math.round(rect.height),
    } : null;
  }
  return rects;
}

/** How two card layouts differ, by card: named, so a failure says what moved. */
function rectDifferences(before, after) {
  const moved = [];
  for (const anchor of Object.keys(before)) {
    const was = before[anchor];
    const now = after[anchor];
    if (!was || !now) {
      moved.push(`${anchor}: ${was ? 'left the canvas' : 'was not there before'}`);
      continue;
    }
    const delta = ['left', 'top', 'width', 'height'].map((key) => Math.abs(was[key] - now[key]));
    if (delta.some((value) => value > 1)) {
      moved.push(`${anchor}: ${was.left},${was.top} ${was.width}x${was.height} -> ${now.left},${now.top} ${now.width}x${now.height}`);
    }
  }
  return moved;
}

function snapshot(app, path) {
  return {
    text: app?.state?.draft ?? '',
    positions: stable(canvasRecord(app, path).positions ?? {}),
    cards: cardAnchors(),
    steps: historySteps(app, path),
    // Every card on the canvas, a copy included: a group or a membership edit
    // must not nudge a bystander either.
    rects: cardRects(cardAnchors()),
  };
}

/* ------------------------------------------------------------ the checks -- */

async function runActions(app, results) {
  const path = HARNESS_PATH;
  const stage = document.querySelector('.wb-stage');
  if (!stage || !stage.offsetWidth) {
    results.push({ name: 'setup', status: 'fail', detail: 'the canvas is not visible' });
    return;
  }
  const ctx = {};

  await record(results, 'the fixture is on the canvas', async () => {
    await fitAllCards(stage, ALL);
    const missing = ALL.filter((anchor) => !cardFor(anchor));
    if (missing.length) fail(`the canvas is missing ${list(missing)}`);
    const positions = canvasRecord(app, path).positions ?? {};
    const unplaced = ALL.filter((anchor) => !positions[anchor]);
    if (unplaced.length) fail(`the record has no place for ${list(unplaced)}`);
    if (historySteps(app, path).length) fail('the fixture starts with canvas history');
    ctx.before = snapshot(app, path);
    return { detail: `${ALL.length} cards, ${ctx.before.text.length} characters of markdown` };
  });

  await record(results, 'Ctrl+click picks exactly the two cards a grouping would take', async () => {
    if (!ctx.before) fail('the fixture did not settle');
    await pick(GROUPED);
    const bar = document.querySelector('.wb-selection-bar');
    if (!bar || bar.classList.contains('hidden')) fail('the selection bar did not open');
    const count = bar.querySelector('.wb-selection-count')?.textContent ?? '';
    if (!count.startsWith(`${GROUPED.length} cards`)) fail(`the selection bar reads “${count}”`);
    ctx.groupButton = [...bar.querySelectorAll('button')]
      .find((button) => button.textContent.trim() === `Group ${GROUPED.length}`);
    if (!ctx.groupButton) fail(`the selection bar has no “Group ${GROUPED.length}” button`);
    return { detail: `${GROUPED.join(' + ')} picked, bar reads “${count}”` };
  });

  await record(results, 'grouping draws a box round the cards without moving one', async () => {
    if (!ctx.groupButton) fail('the pick did not run');
    ctx.beforeGroup = snapshot(app, path);
    ctx.groupButton.click();
    const group = await waitFor(() => {
      const stored = Object.values(canvasRecord(app, path).groups ?? {})[0];
      return stored && sameSet(stored.members ?? [], GROUPED) ? stored : null;
    });
    if (!group) fail('grouping did not record the two picked cards as one group');
    ctx.groupId = group.id;
    ctx.groupName = group.name || 'Group';

    const after = snapshot(app, path);
    if (after.positions !== ctx.beforeGroup.positions) {
      fail('grouping moved the saved map: the record positions changed');
    }
    const moved = rectDifferences(ctx.beforeGroup.rects, after.rects);
    if (moved.length) fail(`grouping moved cards on screen — ${moved.join(' | ')}`);
    if (!document.querySelector(`.wb-group-tab[data-group-id="${ctx.groupId}"]`)) {
      fail('the new group has no frame on the canvas');
    }
    if (after.steps.at(-1) !== `Group ${GROUPED.length} cards`) {
      fail(`the step is named “${after.steps.at(-1) ?? 'none'}”`);
    }
    return { detail: `“${ctx.groupName}” round ${GROUPED.join(' + ')}; every card position unchanged` };
  });

  await record(results, 'undo and redo grouping put the frame back without moving anything', async () => {
    if (!ctx.groupId) fail('the grouping did not run');
    const undo = toolbarButton('Undo');
    if (!undo || undo.disabled) fail('undo is not offered after grouping');
    if (!undo.title.startsWith(`Undo: Group ${GROUPED.length} cards`)) fail(`undo names “${undo.title}”`);
    undo.click();
    const unmade = await waitFor(() => !canvasRecord(app, path).groups?.[ctx.groupId]);
    if (!unmade) fail('undo left the group on the canvas');
    let now = snapshot(app, path);
    if (now.positions !== ctx.beforeGroup.positions) fail('undo of grouping moved the saved map');
    const movedByUndo = rectDifferences(ctx.beforeGroup.rects, now.rects);
    if (movedByUndo.length) fail(`undo of grouping moved cards — ${movedByUndo.join(' | ')}`);

    const redo = toolbarButton('Redo');
    if (!redo || redo.disabled) fail('redo is not offered after undoing the group');
    if (!redo.title.startsWith(`Redo: Group ${GROUPED.length} cards`)) fail(`redo names “${redo.title}”`);
    redo.click();
    const remade = await waitFor(() => {
      const stored = canvasRecord(app, path).groups?.[ctx.groupId];
      return stored && sameSet(stored.members ?? [], GROUPED) ? stored : null;
    });
    if (!remade) fail('redo did not restore the group');
    now = snapshot(app, path);
    if (now.positions !== ctx.beforeGroup.positions) fail('redo of grouping moved the saved map');
    const movedByRedo = rectDifferences(ctx.beforeGroup.rects, now.rects);
    if (movedByRedo.length) fail(`redo of grouping moved cards — ${movedByRedo.join(' | ')}`);
    if (!document.querySelector(`.wb-group-tab[data-group-id="${ctx.groupId}"]`)) {
      fail('redo did not draw the group frame again');
    }
    return { detail: 'frame gone and back; the map never shifted' };
  });

  await record(results, 'Duplicate copies the prose and lands the copy off the original', async () => {
    const before = snapshot(app, path);
    ctx.beforeDuplicate = before;
    const menu = openCardMenu(DELTA);
    menuRow(menu, 'Duplicate').click();
    const copyAnchor = `${DELTA}-copy`;
    const copied = await waitFor(() => canvasRecord(app, path).positions?.[copyAnchor], 2000);
    if (!copied) fail(`no copy of ${DELTA} was written`);
    if (!cardFor(copyAnchor)) fail('the copy is not on the canvas');
    if (!(app.state.draft ?? '').includes(`## ${TITLES[DELTA]} (copy)`)) {
      fail('the copy has no heading of its own in the markdown');
    }
    if ((app.state.draft ?? '').split(PROSE[DELTA]).length - 1 !== 2) {
      fail('the copy did not carry the note’s prose');
    }
    const original = canvasRecord(app, path).positions?.[DELTA];
    if (stable(copied) === stable(original)) fail('the copy landed exactly on its original');
    const steps = historySteps(app, path);
    if (steps.at(-1) !== `Duplicate “${TITLES[DELTA]}”`) fail(`the step is named “${steps.at(-1) ?? 'none'}”`);

    await fitAllCards(stage, [...ALL, copyAnchor]);
    const copyRect = cardFor(copyAnchor).getBoundingClientRect();
    const clash = ALL.filter((anchor) => {
      const rect = cardFor(anchor)?.getBoundingClientRect();
      return rect && rect.right > copyRect.left + 1 && rect.left < copyRect.right - 1
        && rect.bottom > copyRect.top + 1 && rect.top < copyRect.bottom - 1;
    });
    if (clash.length) fail(`the copy overlaps ${list(clash)}`);
    return { detail: `“${TITLES[DELTA]} (copy)” at ${copied.x},${copied.y}, clear of every card` };
  });

  await record(results, 'undo and redo take the copy’s prose and card away and back', async () => {
    if (!ctx.beforeDuplicate) fail('the duplicate did not run');
    const undo = toolbarButton('Undo');
    if (!undo || undo.disabled) fail('undo is not offered after duplicating');
    if (!undo.title.startsWith(`Undo: Duplicate “${TITLES[DELTA]}”`)) fail(`undo names “${undo.title}”`);
    undo.click();
    const gone = await waitFor(() => !cardFor(`${DELTA}-copy`), 2000);
    if (!gone) fail('undo left the copy on the canvas');
    let now = snapshot(app, path);
    if (now.text !== ctx.beforeDuplicate.text) fail('undo did not restore the markdown the copy changed');
    if (now.positions !== ctx.beforeDuplicate.positions) fail('undo did not restore the saved map');
    if (!sameSet(now.cards, ctx.beforeDuplicate.cards)) {
      fail(`undo left ${list(now.cards)} instead of ${list(ctx.beforeDuplicate.cards)}`);
    }

    const redo = toolbarButton('Redo');
    if (!redo || redo.disabled) fail('redo is not offered after undoing the copy');
    if (!redo.title.startsWith(`Redo: Duplicate “${TITLES[DELTA]}”`)) fail(`redo names “${redo.title}”`);
    redo.click();
    const back = await waitFor(() => cardFor(`${DELTA}-copy`), 2000);
    if (!back) fail('redo did not put the copy back');
    now = snapshot(app, path);
    if (now.positions === ctx.beforeDuplicate.positions) fail('redo did not restore the copy’s place');
    if (!(app.state.draft ?? '').includes(`## ${TITLES[DELTA]} (copy)`)) {
      fail('redo did not write the copy’s heading back');
    }
    return { detail: 'copy and its prose gone, then back in its place' };
  });

  await record(results, 'Remove from Group leaves every other card where it stands', async () => {
    const group = canvasRecord(app, path).groups?.[ctx.groupId];
    if (!group) fail('the group is not there to leave');
    const before = snapshot(app, path);
    ctx.beforeLeave = before;
    const menu = openCardMenu(ALPHA);
    menuRow(menu, 'Remove from Group').click();
    const left = await waitFor(() => !canvasRecord(app, path).groups?.[ctx.groupId]);
    if (!left) fail('Alpha is still in the group');
    if (!cardFor(ALPHA) || !cardFor(BETA)) fail('leaving the group took a card with it');
    const after = snapshot(app, path);
    if (after.positions !== before.positions) fail('leaving the group moved the saved map');
    const moved = rectDifferences(before.rects, after.rects);
    if (moved.length) fail(`leaving the group moved cards — ${moved.join(' | ')}`);
    const step = `Remove “${TITLES[ALPHA]}” from ${ctx.groupName}`;
    if (after.steps.at(-1) !== step) fail(`the step is named “${after.steps.at(-1) ?? 'none'}” instead of “${step}”`);
    return { detail: `“${TITLES[ALPHA]}” left “${ctx.groupName}”, which had one card left; positions unchanged` };
  });

  await record(results, 'undo and redo of Remove from Group move only the membership', async () => {
    if (!ctx.beforeLeave) fail('the removal did not run');
    const undo = toolbarButton('Undo');
    if (!undo || undo.disabled) fail('undo is not offered after leaving the group');
    if (!undo.title.startsWith(`Undo: Remove “${TITLES[ALPHA]}” from ${ctx.groupName}`)) {
      fail(`undo names “${undo.title}”`);
    }
    undo.click();
    const restored = await waitFor(() => {
      const stored = canvasRecord(app, path).groups?.[ctx.groupId];
      return stored && sameSet(stored.members ?? [], GROUPED) ? stored : null;
    });
    if (!restored) fail('undo did not put Alpha back in the group');
    let now = snapshot(app, path);
    if (now.positions !== ctx.beforeLeave.positions) fail('undo moved the saved map');
    const movedByUndo = rectDifferences(ctx.beforeLeave.rects, now.rects);
    if (movedByUndo.length) fail(`undo moved cards — ${movedByUndo.join(' | ')}`);

    const redo = toolbarButton('Redo');
    if (!redo || redo.disabled) fail('redo is not offered after undoing the removal');
    redo.click();
    const gone = await waitFor(() => !canvasRecord(app, path).groups?.[ctx.groupId]);
    if (!gone) fail('redo did not remove Alpha from the group again');
    now = snapshot(app, path);
    if (now.positions !== ctx.beforeLeave.positions) fail('redo moved the saved map');
    const movedByRedo = rectDifferences(ctx.beforeLeave.rects, now.rects);
    if (movedByRedo.length) fail(`redo moved cards — ${movedByRedo.join(' | ')}`);
    return { detail: 'membership undone and redone; no card moved' };
  });

  await record(results, 'Backspace names the cards and Cancel keeps them', async () => {
    const before = snapshot(app, path);
    ctx.beforeDelete = before;
    await pick(DELETED);
    pressKey('Backspace');
    const dialog = await waitFor(dialogNow, 1000);
    if (!dialog) fail('Backspace did not ask before deleting');
    const title = dialog.querySelector('.md-dialog-title')?.textContent ?? '';
    const expected = `Delete ${DELETED.length} notes?`;
    if (title !== expected) fail(`the confirmation asks “${title}” instead of “${expected}”`);
    const items = dialogItems(dialog);
    const names = DELETED.map((anchor) => `“${TITLES[anchor]}”`);
    if (!sameSet(items, names)) fail(`the confirmation lists ${list(items)} instead of ${list(names)}`);
    cancelDialog(dialog);
    const closed = await waitFor(() => !dialogNow(), 1000);
    if (!closed) fail('Cancel left the confirmation open');
    if (!DELETED.every((anchor) => cardFor(anchor))) fail('Cancel took a card away');
    const after = snapshot(app, path);
    if (after.text !== before.text) fail('Cancel changed the markdown');
    if (after.steps.length !== before.steps.length) fail('Cancel recorded a step');
    return { detail: `“${expected}” listing ${items.join(', ')}; nothing changed` };
  });

  await record(results, 'Delete takes the cards and their prose, and undo brings both back', async () => {
    if (!ctx.beforeDelete) fail('the confirmation did not run');
    if (!DELETED.every((anchor) => cardFor(anchor))) fail('the cards are no longer there to delete');
    await pick(DELETED);
    pressKey('Delete');
    const dialog = await waitFor(dialogNow, 1000);
    if (!dialog) fail('Delete did not ask before deleting');
    const title = dialog.querySelector('.md-dialog-title')?.textContent ?? '';
    if (title !== `Delete ${DELETED.length} notes?`) fail(`Delete asks “${title}”`);
    confirmDialog(dialog);

    const cleared = await waitFor(() => DELETED.every((anchor) => !cardFor(anchor)), 2000);
    if (!cleared) fail(`the delete left ${list(DELETED.filter((anchor) => cardFor(anchor)))}`);
    if (dialogNow()) fail('the confirmation stayed open');
    for (const anchor of [ALPHA, BETA, ECHO, TITLE_ANCHOR]) {
      if (!cardFor(anchor)) fail(`the delete took bystander ${anchor}`);
    }
    const recordAfter = canvasRecord(app, path);
    for (const anchor of DELETED) {
      if (recordAfter.positions?.[anchor]) fail(`${anchor} kept its saved place`);
      // Delta has a copy carrying the same sentence, so the delete must take one
      // section away, not every occurrence of the prose.
      const was = occurrences(ctx.beforeDelete.text, PROSE[anchor]);
      const now = occurrences(app.state.draft ?? '', PROSE[anchor]);
      if (now !== was - 1) fail(`${anchor}'s prose went from ${was} to ${now} sections in the markdown`);
    }
    const steps = historySteps(app, path);
    if (steps.at(-1) !== `Delete ${DELETED.length} notes`) {
      fail(`the step is named “${steps.at(-1) ?? 'none'}”`);
    }

    const undo = toolbarButton('Undo');
    if (!undo || undo.disabled) fail('undo is not offered after the delete');
    if (!undo.title.startsWith(`Undo: Delete ${DELETED.length} notes`)) fail(`undo names “${undo.title}”`);
    undo.click();
    const restored = await waitFor(() => DELETED.every((anchor) => cardFor(anchor)), 2000);
    if (!restored) fail('undo did not put the cards back');
    const now = snapshot(app, path);
    if (now.text !== ctx.beforeDelete.text) fail('undo did not restore the markdown exactly');
    if (now.positions !== ctx.beforeDelete.positions) fail('undo did not restore the saved map');
    if (!sameSet(now.cards, ctx.beforeDelete.cards)) fail(`undo left ${list(now.cards)}`);

    const redo = toolbarButton('Redo');
    if (!redo || redo.disabled) fail('redo is not offered after undoing the delete');
    redo.click();
    const goneAgain = await waitFor(() => DELETED.every((anchor) => !cardFor(anchor)), 2000);
    if (!goneAgain) fail('redo left a deleted card behind');
    return { detail: `${DELETED.length} cards and their prose gone; undo restored them exactly; redo removed them` };
  });
}

/** Seed on the first visit and reload so the vault is read fresh, then run. */
export async function runCanvasSmoke(search = globalThis.location?.search ?? '') {
  if (!import.meta.env.DEV) return null;
  const params = new URLSearchParams(search);
  if (params.get('wb-smoke') !== 'canvas') return null;
  const app = globalThis.macusanite;
  if (!app) return null;

  if (harnessPhase(search) === 'seed') {
    const error = seedHarnessVault(canvasVaultFiles());
    if (error) return reportSmoke('canvas smoke', 'wbCanvasSmoke', [{ name: 'setup', status: 'fail', detail: error }]);
    reloadForRunPhase();
    return null;
  }

  const results = [];
  try {
    await app.openPath(HARNESS_PATH);
    if (app.state.ui.mode !== 'world') app.setMode('world');
    await wait(150);
  } catch (error) {
    results.push({ name: 'setup', status: 'fail', detail: `the fixture vein could not be opened: ${error?.message ?? error}` });
    return reportSmoke('canvas smoke', 'wbCanvasSmoke', results);
  }
  await runActions(app, results);
  return reportSmoke('canvas smoke', 'wbCanvasSmoke', results);
}
