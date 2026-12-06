import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseNotes, serializeNotes, updateNote, updateIntro, addNote, nextNoteTitle, removeNote,
  noteEdges, hierarchyEdges, noteStats, countWords, DEFAULT_LEVEL,
  normalizeTag, addNoteTags, removeNoteTag, tagRecord, tagTarget,
  RELATION_KINDS, DEFAULT_RELATION, relationKind, relationKey,
  setRelation, dropRelations, removeBonds, retargetBond, relationOf, groupEndpoint, groupRelationEdges, bondEdges,
  NODE_TYPES, DEFAULT_NODE_TYPE, nodeType, nodeTypeOf, setNodeType,
  NODE_FIELDS, nodeFields, nodeFieldOf, setNodeField, dropNodeField, fieldRangeHint, UNIT_SUGGESTIONS, normalizeUnit, rememberUnit, UNIT_VOCABULARY_LIMIT, unitSuggestions,
  blankTable, normalizeTable, serializeTable, tableText, tableSummary, TABLE_MAX_COLUMNS, TABLE_MAX_ROWS, TABLE_CELL_MAX_LENGTH, TABLE_ALIGNMENTS,
  splitMarkdownTableRow, markdownTableAt, markdownTables, tableFromMarkdown, markdownTableOnly, markdownFromTable, tableCaptionOf, replaceTableCaption, syncTableMarkdown,
  parseTablePaste, pasteTableData, moveTableRow, setTableColumnAlign, tableRowOrder,
  ZOOM_MIN, ZOOM_MAX, CANVAS_SCHEMA, clampView, zoomViewAt, snapZoomView, pinchZoomStarted, anchorOfView, viewOfAnchor,
  ZOOM_DETAIL, ZOOM_FORGE, ZOOM_ANNOTATION, ZOOM_SUMMARY, ZOOM_COMPACT, ZOOM_ICON,
  zoomPercent, zoomLabel, zoomMode, applyZoomClasses,
  navigatorMap, navigatorProject, navigatorViewport, navigatorWorldPoint, navigatorModeLabel, readingOrder, coveredGroups, tightestGroup,
  FORGE_ZOOM, isForgeZoom, syncForgeZoomClass, ICON_ZOOM, isIconZoom,
  DROP_MIN_PX, dropMembershipKind,
  canvasSnapshot, pruneSnapshotAnchors, renameAnchorIn, renameSectionLinks, renameRelations, renameBondNotes,
  CARD_PRESETS, CARD_PRESET_LIMIT, CARD_PRESET_BODY_MAX, builtinCardPresets, cleanCardPresets, cardPresets, addPresetNote,
  OUTLINE_MAX_LEVEL, subtreeEnd, insertNoteAfter, insertChildNote, shiftNoteLevel, promoteNote, demoteNote, moveNoteUp, moveNoteDown, outlineCaps, moveAnchorsIn, moveHistoryAnchors,
  DEFAULT_STEP_NAME, normalizeHistoryEntry, cleanHistoryStack, historyJump, historyKey,
  cleanView, restoreSnapshot, canvasRecordPatch,
  pushHistoryStep, rewriteHistoryStack, renameHistoryAnchor, pruneHistoryStack, dropAnchorFromGroups, cleanGroupFrame, pinnedGroupFrame, capturePinnedGroupFrames, fitView,
  centreView, snapDelta, rectsOverlap, resolveOverlaps, resizePush, canvasHealth, layoutSelection, normalizeRouting, elbowPoints,   connectorCurve, routingMemoSize, clearRoutingMemo, sampleConnectorCurve, spreadConnectorCurves, prepareConnectorGeometry, CONNECTOR_LANE_PITCH, CONNECTOR_SPREAD, CONNECTOR_CUT_SPAN, cleanAnnotations,
  NODE_IMAGES_DIR, isInlineImage, nodeImageRef, nodeImageMetaName,
  nodeImageMetaNames, nodeImageMetaNamesFromSnapshot, referencedNodeImageMetaNames, orphanedNodeImageMetaNames,
  NODE_IMAGE_MAX_SIDE, NODE_IMAGE_QUALITY, nodeImageSize,
  NODE_FILES_DIR, nodeFileRef, nodeFileMetaName, nodeFileMetaNames, nodeFileMetaNamesFromSnapshot,
  referencedNodeFileMetaNames, orphanedNodeFileMetaNames, cleanNodeResources, normalizeWebUrl,
  lockedContentAnchors, sourceSectionRanges, enforceLockedSource, lockedRangeAt,
  connectedAnchors, lineageAnchors, anchorsInRect, curvesInRect, relationshipDepths, canvasSearch,
  connectorList, connectorKey, nextConnectorSelection, lensFocus, iconEdgeClass, iconEdgeTone, pathAnchors, effectiveRouting, cleanCardModes, cleanCardDims, cleanStackOrder, cleanCollapsedGroups, cleanSavedViews, proseLinkBetween, unlinkProseBetween,
  forgePalette, cleanForgePrefs, rememberForgeKind, toggleForgeFavourite, FORGE_PAIR_LIMIT,
  cleanBondNotes, BOND_NOTE_MAX,
  CARD_MIN_W, CARD_MIN_H, CARD_MAX_W, CARD_MAX_H,
  arrangeCandidateOrigins, arrangeSwapPairs, findArrangeOrigin,
  progressionColumns, layoutProgressionColumns, placeConnectorLabels,
} from '../../src/lib/worldbuild.js';

const VEIN = `---
title: Fieldwork
tags: [glass]
---
Prelude paragraph.
# Fieldwork

Intro line.

## Sieve series

Coarse to fine, see [[#Composition]].

### Composition

Mostly glass. #petrology

## Composition

Second one, links [[Sieve series]].
`;

test('parseNotes reads the intro, the headings and each note’s prose', () => {
  const model = parseNotes(VEIN);
  assert.equal(model.hasFrontmatter, true);
  assert.equal(model.frontmatterData.title, 'Fieldwork');
  assert.equal(model.intro, 'Prelude paragraph.');
  assert.deepEqual(model.notes.map((note) => note.title), [
    'Fieldwork', 'Sieve series', 'Composition', 'Composition',
  ]);
  assert.deepEqual(model.notes.map((note) => note.level), [1, 2, 3, 2]);
  assert.deepEqual(model.notes.map((note) => note.anchor), [
    'fieldwork', 'sieve-series', 'composition', 'composition-1',
  ]);
  assert.equal(model.notes[1].body, 'Coarse to fine, see [[#Composition]].');
  assert.deepEqual(model.notes[2].tags, ['petrology']);
  assert.equal(model.notes[1].links.length, 1);
  assert.equal(model.notes[1].links[0].samePage, true);
  assert.equal(model.notes[1].links[0].anchor, 'composition');
});

test('a heading inside a fence is prose, not a note', () => {
  const model = parseNotes([
    '## Real',
    '',
    '```bash',
    '# not a heading',
    '```',
  ].join('\n'));
  assert.equal(model.notes.length, 1);
  assert.ok(model.notes[0].body.includes('# not a heading'));
  assert.ok(model.notes[0].body.startsWith('```bash'));
});

test('serializeNotes writes the notes back out as markdown', () => {
  const model = parseNotes('# Title\n\nBody.\n## Next\n\nMore.\n');
  assert.equal(serializeNotes(model), '# Title\n\nBody.\n\n## Next\n\nMore.\n');
});

test('a vein survives a round trip through the canvas unchanged', () => {
  const once = serializeNotes(parseNotes(VEIN));
  assert.equal(serializeNotes(parseNotes(once)), once);
  assert.ok(once.startsWith('---\ntitle: Fieldwork\ntags: [glass]\n---\n\nPrelude paragraph.\n\n# Fieldwork'));
  assert.ok(once.endsWith('Second one, links [[Sieve series]].\n'));
});

test('updateNote rewrites a card and re-reads its links, tags and anchor', () => {
  const model = parseNotes(VEIN);
  const next = updateNote(model, 1, { body: 'Now a [[field note]] about #glass.', title: 'Coarse sieve' });
  assert.equal(next.notes[1].title, 'Coarse sieve');
  assert.equal(next.notes[1].anchor, 'coarse-sieve');
  assert.deepEqual(next.notes[1].links.map((link) => link.target), ['field note']);
  assert.deepEqual(next.notes[1].tags, ['glass']);
  // Untouched notes are the same objects: editing one card cannot disturb another.
  assert.equal(next.notes[0], model.notes[0]);
  assert.ok(serializeNotes(next).includes('## Coarse sieve\n\nNow a [[field note]] about #glass.'));
});

test('updateIntro replaces the prose before the first heading', () => {
  const model = updateIntro(parseNotes(VEIN), 'A new prelude.');
  assert.equal(model.intro, 'A new prelude.');
  assert.ok(serializeNotes(model).includes('---\n\nA new prelude.\n\n# Fieldwork'));
});

test('addNote appends a section and returns its index', () => {
  const model = parseNotes('# Title\n\nBody.\n');
  const { model: next, index } = addNote(model, { title: 'Sieve series' });
  assert.equal(index, 1);
  assert.equal(DEFAULT_LEVEL, 2);
  assert.equal(next.notes[1].anchor, 'sieve-series');
  assert.equal(serializeNotes(next), '# Title\n\nBody.\n\n## Sieve series\n');
});

test('nextNoteTitle numbers fresh default notes without reusing a label', () => {
  assert.equal(nextNoteTitle([]), 'New Note');
  assert.equal(nextNoteTitle([{ title: 'New Note' }]), 'New Note 1');
  assert.equal(nextNoteTitle([{ title: 'New note' }, { title: 'New Note 1' }]), 'New Note 2');
  assert.equal(nextNoteTitle([{ title: 'New Note' }, { title: 'New Note 2' }]), 'New Note 1');
  assert.equal(nextNoteTitle([{ title: 'New Note 2' }]), 'New Note 1');
  assert.equal(nextNoteTitle([{ title: 'Unrelated' }]), 'New Note');
});

test('the built-in presets seed a person, place, scene and faction', () => {
  assert.deepEqual(CARD_PRESETS.map((preset) => preset.id), ['person', 'place', 'scene', 'faction']);
  for (const preset of CARD_PRESETS) {
    assert.ok(preset.label && preset.title && preset.body, `${preset.id} is complete seed data`);
    // A heading in the seed would open a second card; one preset makes one card.
    assert.equal(/^#{1,6}[ \t]/m.test(preset.body), false, `${preset.id} seeds no headings`);
  }
  // The three that name a type name one the canvas knows.
  assert.deepEqual(
    CARD_PRESETS.filter((preset) => preset.type).map((preset) => preset.type),
    ['person', 'place', 'scene'],
  );
  for (const preset of CARD_PRESETS.filter((p) => p.type)) assert.ok(nodeType(preset.type));
  // A faction has no type of its own, so its markdown says what it is instead.
  const faction = CARD_PRESETS.find((preset) => preset.id === 'faction');
  assert.equal('type' in faction, false);
  assert.match(faction.body, /#faction/);
});

test('a preset writes its heading and seed into the markdown once', () => {
  const person = cardPresets([]).find((preset) => preset.id === 'person');
  const model = parseNotes('# Cast\n\nIntro.\n');
  const seeded = addPresetNote(model, person);
  assert.equal(seeded.index, 1);
  assert.equal(seeded.model.notes[1].title, 'New Person');
  assert.equal(seeded.model.notes[1].level, DEFAULT_LEVEL);
  assert.equal(seeded.model.notes[1].body, person.body);
  // The type is canvas metadata, so the prose never carries it.
  assert.equal(seeded.model.notes[1].type, undefined);
  assert.equal(serializeNotes(seeded.model), `# Cast\n\nIntro.\n\n## New Person\n\n${person.body}\n`);
  // Reading the written vein back gives the same card, presets out of the picture.
  const again = parseNotes(serializeNotes(seeded.model));
  assert.equal(again.notes[1].title, 'New Person');
  assert.equal(again.notes[1].body, person.body);
  // A second card takes the next free heading rather than sharing one.
  assert.equal(addPresetNote(again, person).model.notes[2].title, 'New Person 1');
  assert.equal(addPresetNote(addPresetNote(again, person).model, person).model.notes[3].title, 'New Person 2');
  // Seed data only: editing the preset afterwards cannot reach a card it made,
  // and editing a copy cannot reach the built-in template either.
  person.body = 'Rewritten later.';
  assert.equal(again.notes[1].body, CARD_PRESETS.find((preset) => preset.id === 'person').body);
  assert.equal(builtinCardPresets()[0].body, CARD_PRESETS[0].body);
});

test('cleaning a vault’s presets keeps usable seed data and refuses the rest', () => {
  const clean = cleanCardPresets([
    { id: 'Ghost', label: 'Ghost', title: 'New Ghost', type: 'person', hint: 'Haunts', body: '  #ghost\n\nBoards.  ', extra: 'dropped' },
    { id: 'ghost', label: 'Ghost again', title: 'Duplicate id' },
    { id: '', label: 'No id', title: 'No id' },
    { id: 'label', label: '', title: 'No label' },
    { id: 'title', label: 'No title', title: '  ' },
    { id: 'typed', label: 'Typed', title: 'New Thing', type: 'not-a-type', body: 7 },
  ]);
  assert.deepEqual(clean.map((preset) => preset.id), ['ghost', 'typed']);
  assert.equal(clean[0].type, 'person', 'a known type is kept');
  assert.equal('type' in clean[1], false, 'an unknown type is dropped, not guessed');
  assert.equal(clean[0].body, '#ghost\n\nBoards.', 'seed prose is trimmed');
  assert.equal(clean[1].body, '7', 'seed prose is always text');
  assert.equal('extra' in clean[0], false, 'unknown keys are dropped');
  assert.equal(clean[0].hint, 'Haunts');
  // The record's list stands in for the built-ins; nothing at all takes them.
  assert.deepEqual(cardPresets([{ id: 'only', label: 'Only', title: 'One' }]).map((p) => p.id), ['only']);
  assert.deepEqual(cardPresets(undefined).map((p) => p.id), CARD_PRESETS.map((p) => p.id));
  assert.deepEqual(cardPresets([{ id: '', label: '', title: '' }]).map((p) => p.id), CARD_PRESETS.map((p) => p.id));
  // A long list is capped, and a long seed is cut rather than refused.
  const many = Array.from({ length: CARD_PRESET_LIMIT + 5 }, (_, i) => ({ id: `p${i}`, label: `P${i}`, title: `P${i}` }));
  assert.equal(cleanCardPresets(many).length, CARD_PRESET_LIMIT);
  const long = cleanCardPresets([{ id: 'long', label: 'Long', title: 'Long', body: 'x'.repeat(CARD_PRESET_BODY_MAX + 50) }]);
  assert.equal(long[0].body.length, CARD_PRESET_BODY_MAX);
});

test('removeNote drops that note’s heading and prose', () => {
  const model = parseNotes('# Title\n\nBody.\n## Next\n\nMore.\n');
  const next = removeNote(model, 0);
  assert.equal(next.notes.length, 1);
  assert.equal(serializeNotes(next), '## Next\n\nMore.\n');
});

/** A four-card outline with one branch: Sieve series holds Composition. */
const OUTLINE = '# Fieldwork\n\nIntro.\n\n## Sieve series\n\nCoarse to fine.\n\n### Composition\n\nMostly glass.\n\n## Composition\n\nSecond one.\n';

const shape = (model) => model.notes.map((note) => [note.title, note.level, note.anchor]);

/** The outline as a fresh parse would read it: one round trip through markdown. */
const reread = (model) => parseNotes(serializeNotes(model));

test('subtreeEnd closes a branch at the next heading that is not deeper', () => {
  const model = parseNotes(OUTLINE);
  assert.equal(subtreeEnd(model, 1), 2, 'Sieve series ends at its child');
  assert.equal(subtreeEnd(model, 2), 2, 'a leaf is its own subtree');
  assert.equal(subtreeEnd(model, 0), 3, 'the root holds every deeper heading');
  assert.equal(subtreeEnd(model, 9), -1, 'no such card');
  // A branch's range includes its own nested branches, not just its children.
  const nested = parseNotes('## A\n\n### B\n\n#### C\n\n## D\n');
  assert.equal(subtreeEnd(nested, 0), 2);
});

test('inserting after a card lands below its whole subtree, so it keeps its children', () => {
  const model = parseNotes(OUTLINE);
  const added = insertNoteAfter(model, 1, { body: 'New prose.' });
  assert.equal(added.index, 3);
  assert.equal(added.reason, '');
  assert.deepEqual(shape(added.model), [
    ['Fieldwork', 1, 'fieldwork'],
    ['Sieve series', 2, 'sieve-series'],
    ['Composition', 3, 'composition'],
    ['New Note', 2, 'new-note'],
    ['Composition', 2, 'composition-1'],
  ]);
  // Composition is still Sieve series' child, and the new card is its sibling.
  assert.equal(added.model.notes[2].body, 'Mostly glass.');
  assert.equal(added.model.notes[3].body, 'New prose.');
  assert.deepEqual(reread(added.model).notes.map((note) => note.title), ['Fieldwork', 'Sieve series', 'Composition', 'New Note', 'Composition']);
  assert.deepEqual(added.anchors, [], 'nothing changed hands');
  // A second insert takes the next free title rather than sharing a heading.
  const twice = insertNoteAfter(added.model, 3);
  assert.equal(twice.model.notes[4].title, 'New Note 1');
});

test('a new child note opens the branch it belongs to', () => {
  const model = parseNotes(OUTLINE);
  const child = insertChildNote(model, 1, { title: 'Scratch' });
  assert.equal(child.index, 2);
  assert.equal(child.model.notes[2].title, 'Scratch');
  assert.equal(child.model.notes[2].level, 3);
  // It is the first child, so it sits above the child that was there.
  assert.equal(child.model.notes[3].title, 'Composition');
  assert.deepEqual(hierarchyEdges(child.model).filter((edge) => edge.from === 1).map((edge) => edge.to), [2, 3]);
  // A level-6 heading has nowhere deeper to put a child, so nothing is written.
  const deep = parseNotes('###### Six\n\nProse.\n');
  assert.equal(OUTLINE_MAX_LEVEL, 6);
  const refused = insertChildNote(deep, 0);
  assert.equal(refused.index, null);
  assert.equal(refused.reason, 'level-limit');
  assert.equal(refused.model, deep);
});

test('promote and demote shift a whole branch, children included', () => {
  const model = parseNotes(OUTLINE);
  const promoted = promoteNote(model, 1);
  assert.deepEqual([promoted.index, promoted.reason], [1, '']);
  assert.deepEqual(shape(promoted.model).map(([title, level]) => [title, level]), [
    ['Fieldwork', 1], ['Sieve series', 1], ['Composition', 2], ['Composition', 2],
  ]);
  // The demoted branch keeps its shape: the child stays one level under it.
  const demoted = demoteNote(model, 1);
  assert.deepEqual(shape(demoted.model).map(([title, level]) => [title, level]), [
    ['Fieldwork', 1], ['Sieve series', 3], ['Composition', 4], ['Composition', 2],
  ]);
  assert.equal(hierarchyEdges(demoted.model).find((edge) => edge.to === 2).from, 1);
  // Levels never leave 1–6, and a refused shift writes nothing at all.
  assert.equal(promoteNote(model, 0).reason, 'level-limit');
  assert.equal(promoteNote(model, 0).model, model);
  const six = parseNotes('##### Five\n\n###### Six\n');
  assert.equal(demoteNote(six, 0).reason, 'level-limit', 'the branch is already six deep');
  assert.equal(shiftNoteLevel(model, 1, 0).reason, '', 'no step is no edit');
  assert.equal(shiftNoteLevel(model, 1, 0).anchors.length, 0);
  // Levels are heading levels, so a branch never lands on level 0 or 7.
  const low = parseNotes('## A\n\n### B\n');
  const shallow = promoteNote(low, 0).model;
  assert.equal(promoteNote(shallow, 0).reason, 'level-limit');
});

test('moving up and down swaps whole sibling branches, never half of one', () => {
  const model = parseNotes(OUTLINE);
  const up = moveNoteUp(model, 3);
  assert.equal(up.index, 1, 'the moved card starts where the sibling it passed did');
  assert.deepEqual(shape(up.model).map(([title, level]) => [title, level]), [
    ['Fieldwork', 1], ['Composition', 2], ['Sieve series', 2], ['Composition', 3],
  ]);
  assert.equal(hierarchyEdges(up.model).find((edge) => edge.to === 3).from, 2, 'Composition stays under Sieve series');
  const down = moveNoteDown(model, 1);
  assert.equal(down.index, 2, 'Sieve series now starts after the sibling it passed');
  assert.deepEqual(shape(down.model).map(([title, level]) => [title, level]), [
    ['Fieldwork', 1], ['Composition', 2], ['Sieve series', 2], ['Composition', 3],
  ]);
  assert.equal(hierarchyEdges(down.model).find((edge) => edge.to === 3).from, 2, 'Composition travelled with it');
  assert.deepEqual(reread(down.model).notes.map((note) => note.title), ['Fieldwork', 'Composition', 'Sieve series', 'Composition']);
  // The ends of a level have nothing to swap with, in either direction.
  assert.equal(moveNoteUp(model, 0).reason, 'no-sibling');
  assert.equal(moveNoteUp(model, 1).reason, 'no-sibling', 'Sieve series is its parent’s first child');
  assert.equal(moveNoteDown(model, 3).reason, 'no-sibling');
  assert.equal(moveNoteDown(model, 2).reason, 'no-sibling', 'a branch does not move past its parent');
  assert.equal(moveNoteUp(model, 0).model, model);
});

test('an outline move hands canvas anchors over safely when titles repeat', () => {
  const model = parseNotes('# A\n\n## C\n\nFirst.\n\n## C\n\nSecond.\n');
  assert.deepEqual(model.notes.map((note) => note.anchor), ['a', 'c', 'c-1']);
  const moved = moveNoteUp(model, 2);
  assert.deepEqual(shape(moved.model), [['A', 1, 'a'], ['C', 2, 'c'], ['C', 2, 'c-1']]);
  // The second card now owns `c`, so part of the id in record.
  // Reported in document order, after the move.
  assert.deepEqual(moved.anchors, [
    { before: 'c-1', after: 'c' },
    { before: 'c', after: 'c-1' },
  ]);
  const record = {
    positions: { a: { x: 0, y: 0 }, c: { x: 10, y: 10 }, 'c-1': { x: 20, y: 20 } },
    types: { c: 'stat', 'c-1': 'place' },
    relations: { 'c->a': 'ally', 'a->c-1': 'foe' },
    bondNotes: { 'c->a': 'The first one.' },
    groups: { g: { id: 'g', members: ['c', 'c-1'] } },
    stack: ['c', 'c-1'],
  };
  const after = moveAnchorsIn(record, moved.anchors);
  assert.deepEqual(after.positions, { a: { x: 0, y: 0 }, 'c-1': { x: 10, y: 10 }, c: { x: 20, y: 20 } });
  assert.deepEqual(after.types, { 'c-1': 'stat', c: 'place' });
  assert.deepEqual(after.relations, { 'c-1->a': 'ally', 'a->c': 'foe' });
  assert.deepEqual(after.bondNotes, { 'c-1->a': 'The first one.' });
  assert.deepEqual(after.groups.g.members, ['c-1', 'c']);
  assert.deepEqual(after.stack, ['c-1', 'c']);
  // A move with nothing to hand over leaves the record exactly as it is.
  const plain = moveNoteUp(parseNotes(OUTLINE), 2);
  assert.deepEqual(plain.anchors, []);
  assert.equal(moveAnchorsIn(record, []), record);
  // Stored undo steps follow the same mapping, so a later redo cannot put the
  // first card's data on the second one.
  const stack = { past: [{ name: 'Move', snap: canvasSnapshot({ positions: record.positions }) }], future: [] };
  moveHistoryAnchors(stack, moved.anchors);
  assert.deepEqual(JSON.parse(stack.past[0].snap).positions, after.positions);
});

test('outlineCaps says which outline edits a card can take', () => {
  const model = parseNotes(OUTLINE);
  assert.deepEqual(outlineCaps(model, 1), {
    after: true, child: true, promote: true, demote: true, up: false, down: true,
  });
  assert.deepEqual(outlineCaps(model, 0), {
    after: true, child: true, promote: false, demote: true, up: false, down: false,
  });
  assert.deepEqual(outlineCaps(model, 2), {
    after: true, child: true, promote: true, demote: true, up: false, down: false,
  });
  // A six-deep branch can be promoted but neither take a child nor go deeper.
  assert.deepEqual(outlineCaps(parseNotes('###### Six\n'), 0), {
    after: true, child: false, promote: true, demote: false, up: false, down: false,
  });
  assert.equal(outlineCaps(model, 42), null);
});

test('noteEdges joins notes by same-page links and by title', () => {
  const model = parseNotes(VEIN);
  const edges = noteEdges(model);
  const byKind = (kind) => edges.filter((edge) => edge.kind === kind);
  // `[[#Composition]]` in "Sieve series" points at the first Composition note.
  assert.deepEqual(byKind('section').map((edge) => [edge.from, edge.to]), [[1, 2]]);
  // `[[Sieve series]]` in the second Composition note points at that title.
  assert.deepEqual(byKind('mention').map((edge) => [edge.from, edge.to]), [[3, 1]]);
  assert.equal(byKind('section')[0].label, 'Composition');
});

test('noteEdges ignores a note that links to itself', () => {
  const model = parseNotes('## A\n\nSee [[#A]].\n');
  assert.deepEqual(noteEdges(model), []);
});

test('relationship kinds run weakest-first, in inverse pairs', () => {
  const ranks = RELATION_KINDS.map((kind) => kind.rank);
  assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
  assert.equal(DEFAULT_RELATION, 'associate');
  assert.equal(RELATION_KINDS[0].rank, 0);
  for (const kind of RELATION_KINDS) {
    if (!kind.inverse) continue;
    assert.equal(relationKind(kind.inverse).inverse, kind.id);
    assert.equal(relationKind(kind.inverse).rank, kind.rank);
  }
  assert.equal(relationKind('CONTAINS').id, 'contains');
  assert.equal(relationKind('nope'), null);
  // Template sits between Member Of and Parent on the scale.
  assert.equal(relationKind('template').rank, 2);
  const ids = RELATION_KINDS.map((k) => k.id);
  assert.ok(ids.indexOf('template') > ids.indexOf('member-of'));
  assert.ok(ids.indexOf('template') < ids.indexOf('parent'));
  // Tab is a structural pair: one pane of the thing it belongs to.
  assert.equal(relationKind('tab').label, 'Tab');
  assert.equal(relationKind('tab').inverse, 'tab-of');
  assert.equal(relationKind('tab-of').label, 'Tab Of');
  assert.equal(relationKind('tab-of').inverse, 'tab');
  assert.equal(relationKind('tab').rank, relationKind('member-of').rank);
  // Supplying is a structural pair at the same low rank.
  assert.equal(relationKind('supplying').label, 'Supplying');
  assert.equal(relationKind('supplying').inverse, 'supplied-by');
  assert.equal(relationKind('supplied-by').label, 'Supplied By');
  assert.equal(relationKind('supplied-by').inverse, 'supplying');
  assert.equal(relationKind('supplying').rank, relationKind('member-of').rank);
  // References is the lightest committed bond, and names its own inverse.
  assert.equal(relationKind('references').label, 'References');
  assert.equal(relationKind('references').inverse, 'referenced-by');
  assert.equal(relationKind('referenced-by').label, 'Referenced By');
  assert.equal(relationKind('references').rank, relationKind('member-of').rank);
  assert.ok(ids.indexOf('references') > ids.indexOf('associate'));
  // Transformations and conversions name their inverse pairs in both
  // directions, and sit with the structural bonds at rank 3.
  assert.equal(relationKind('transforms').label, 'Transforms');
  assert.equal(relationKind('transforms-into').label, 'Transforms Into');
  assert.equal(relationKind('transforms-into').inverse, 'transforms-from');
  assert.equal(relationKind('transforms-from').inverse, 'transforms-into');
  assert.equal(relationKind('converts-into').label, 'Converts Into');
  assert.equal(relationKind('converts-into').inverse, 'converts-from');
  assert.equal(relationKind('converts-from').inverse, 'converts-into');
  assert.equal(relationKind('transforms').rank, relationKind('contains').rank);
  assert.ok(ids.indexOf('transforms') > ids.indexOf('child'));
  assert.ok(ids.indexOf('converts-into') < ids.indexOf('controls'));
  // Affects pairs causation: above Controls, below Ally and Foe.
  assert.equal(relationKind('affects').inverse, 'affected-by');
  assert.ok(relationKind('affects').rank > relationKind('controls').rank);
  assert.ok(relationKind('affects').rank < relationKind('ally').rank);
  // Polarity bonds sit at the top of the scale: allies green, foes red.
  const last = RELATION_KINDS[RELATION_KINDS.length - 1];
  const secondLast = RELATION_KINDS[RELATION_KINDS.length - 2];
  assert.equal(secondLast.id, 'ally');
  assert.equal(last.id, 'foe');
  assert.ok(last.rank > secondLast.rank);
  assert.ok(secondLast.rank >= relationKind('controls').rank);
});

test('removeBonds drops both directions and the notes that explained them', () => {
  const relations = { 'a->b': 'ally', 'b->c': 'foe', 'c->a': 'parent' };
  const bondNotes = { 'a->b': 'why a and b', 'b->c': 'why b and c', 'c->a': 'why c and a' };
  const after = removeBonds(relations, bondNotes, [{ from: 'b', to: 'a' }]);
  assert.deepEqual(after.relations, { 'b->c': 'foe', 'c->a': 'parent' });
  assert.deepEqual(after.bondNotes, { 'b->c': 'why b and c', 'c->a': 'why c and a' });
  assert.equal(after.removed, 1);
  // A pair with nothing stored leaves both maps exactly as they were.
  const same = removeBonds(relations, bondNotes, [{ from: 'x', to: 'y' }]);
  assert.equal(same.relations, relations);
  assert.equal(same.bondNotes, bondNotes);
  assert.equal(same.removed, 0);
});

test('retargetBond moves one end and keeps the stored direction and note', () => {
  const moved = retargetBond({ 'a->b': 'parent' }, { 'a->b': 'because' }, 'a', 'b', 'from', 'c');
  assert.deepEqual(moved.relations, { 'c->b': 'parent' });
  assert.deepEqual(moved.bondNotes, { 'c->b': 'because' });
  assert.equal(moved.from, 'c');
  assert.equal(moved.to, 'b');
  assert.equal(moved.key, 'c->b');
  // A bond drawn right-to-left still moves the connector end the reader picked.
  assert.deepEqual(retargetBond({ 'b->a': 'parent' }, {}, 'a', 'b', 'from', 'c').relations, { 'b->c': 'parent' });
  assert.deepEqual(retargetBond({ 'b->a': 'parent' }, {}, 'a', 'b', 'to', 'c').relations, { 'c->a': 'parent' });
  // The ends may never meet, and a retarget never overwrites an existing bond.
  assert.equal(retargetBond({ 'a->b': 'parent' }, {}, 'a', 'b', 'from', 'b'), null);
  assert.equal(retargetBond({ 'a->b': 'parent', 'c->b': 'ally' }, {}, 'a', 'b', 'from', 'c'), null);
  assert.equal(retargetBond({}, {}, 'a', 'b', 'from', 'c'), null);
});

test('UI association kinds are available in the relationship table', () => {
  const expected = [
    ['subwindow', 'Subwindow'],
    ['panel', 'Panel'],
    ['sidebar', 'Sidebar'],
    ['left-sidebar', 'Left Sidebar'],
    ['right-sidebar', 'Right Sidebar'],
    ['center', 'Center'],
    ['canvas', 'Canvas'],
    ['top-bar', 'Top Bar'],
    ['status-bar', 'Status Bar'],
    ['subpanel', 'Subpanel'],
    ['wizard-start', 'Wizard Start'],
    ['next', 'Next'],
    ['prev', 'Prev'],
    ['goto', 'Go To'],
    ['wizard-end', 'Wizard End'],
    ['dialog', 'Dialog'],
    ['modal', 'Modal'],
    ['floating', 'Floating'],
    ['hud', 'HUD'],
    ['element', 'Element'],
  ];
  for (const [id, label] of expected) {
    const kind = relationKind(id);
    assert.ok(kind, `missing UI association kind ${id}`);
    assert.equal(kind.label, label);
    assert.equal(kind.rank, relationKind('member-of').rank);
  }
  assert.equal(relationKind('next').inverse, 'prev');
  assert.equal(relationKind('prev').inverse, 'next');
});

test('supplying and supplied by are asserted like any other kind', () => {
  const relations = setRelation({}, 'a', 'b', 'supplying');
  assert.equal(relationOf(relations, 'a', 'b').id, 'supplying');
  // A bond is directed: the other way round is not implied until asserted.
  assert.equal(relationOf(relations, 'b', 'a').id, DEFAULT_RELATION);
  const supplied = setRelation(relations, 'b', 'a', 'supplied-by');
  assert.equal(relationOf(supplied, 'b', 'a').label, 'Supplied By');
});

test('references and referenced by are asserted like any other kind', () => {
  const relations = setRelation({}, 'a', 'b', 'references');
  assert.equal(relationOf(relations, 'a', 'b').id, 'references');
  // A bond is directed: the other way round is not implied until asserted.
  assert.equal(relationOf(relations, 'b', 'a').id, DEFAULT_RELATION);
  const cited = setRelation(relations, 'b', 'a', 'referenced-by');
  assert.equal(relationOf(cited, 'b', 'a').label, 'Referenced By');
});

test('setRelation asserts a kind, overwrites it, and refuses nonsense', () => {
  let relations = setRelation({}, 'sieve-series', 'composition', 'contains');
  assert.equal(relations['sieve-series->composition'], 'contains');
  relations = setRelation(relations, 'sieve-series', 'composition', 'parent');
  assert.equal(relations['sieve-series->composition'], 'parent');
  assert.equal(setRelation(relations, 'a', 'b', 'nope'), relations);
  assert.equal(setRelation(relations, 'a', 'a', 'contains'), relations);
  assert.equal(relationKey('a', 'b'), 'a->b');
});

test('dropRelations forgets every bond touching a deleted note', () => {
  const relations = {
    'a->b': 'contains',
    'b->a': 'child',
    'a->c': 'controls',
  };
  assert.deepEqual(dropRelations(relations, 'b'), { 'a->c': 'controls' });
  assert.equal(dropRelations(relations, ''), relations);
});

test('groupRelationEdges draws group bonds that the prose cannot write', () => {
  const model = parseNotes(VEIN);
  const groups = {
    g1: { id: 'g1', members: ['sieve-series', 'composition'] },
    g2: { id: 'g2', members: ['composition-1'] },
    // A group whose cards have all left the vein draws nothing.
    gone: { id: 'gone', members: ['nowhere'] },
  };
  const relations = setRelation(
    setRelation({}, groupEndpoint('g1'), 'composition-1', 'ally'),
    groupEndpoint('g1'),
    groupEndpoint('g2'),
    'controls',
  );
  const nowhere = setRelation(relations, groupEndpoint('gone'), 'sieve-series', 'foe');
  const edges = groupRelationEdges(model, groups, withNodeBond(nowhere));
  assert.deepEqual(edges.map((edge) => [edge.from, edge.to, edge.relation]), [
    [groupEndpoint('g1'), 'composition-1', 'ally'],
    [groupEndpoint('g1'), groupEndpoint('g2'), 'controls'],
  ]);
  // Ends resolve to a card so arrangement can score the connector.
  assert.deepEqual(edges.map((edge) => [edge.fromIndex, edge.toIndex]), [[1, 3], [1, 3]]);
});

/** The same record with a plain node-to-node bond mixed in: not a group edge. */
function withNodeBond(relations) {
  return setRelation(relations, 'sieve-series', 'composition', 'contains');
}

test('noteEdges carries the asserted relationship and its strength', () => {
  const model = parseNotes(VEIN);
  const plain = noteEdges(model);
  assert.ok(plain.every((edge) => edge.relation === 'associate' && edge.strength === 0));
  const relations = setRelation({}, 'sieve-series', 'composition', 'controls');
  const defined = noteEdges(model, relations);
  const section = defined.find((edge) => edge.kind === 'section');
  assert.equal(section.relation, 'controls');
  assert.equal(section.strength, 4);
});

test('bondEdges draws a bond the prose does not link', () => {
  const model = parseNotes(VEIN);
  // sieve-series links composition in its prose, so that pair stays noteEdges'.
  let relations = setRelation({}, 'sieve-series', 'composition', 'ally');
  relations = setRelation(relations, 'composition', 'composition-1', 'parent');
  relations = setRelation(relations, groupEndpoint('g1'), 'composition-1', 'foe');
  relations = setRelation(relations, 'composition', 'gone', 'controls');
  const edges = bondEdges(model, relations);
  assert.deepEqual(edges.map((edge) => [edge.from, edge.to, edge.relation]), [
    ['composition', 'composition-1', 'parent'],
  ]);
  // Both ends name cards, so the bond draws and labels like any other edge.
  assert.deepEqual([edges[0].fromIndex, edges[0].toIndex], [2, 3]);
});

test('hierarchyEdges nest each note under the nearest shallower one', () => {
  const model = parseNotes(VEIN);
  assert.deepEqual(hierarchyEdges(model).map((edge) => [edge.from, edge.to]), [
    [0, 1], [1, 2], [0, 3],
  ]);
});

test('connectedAnchors walks prose links and bonds, seeds included', () => {
  const model = parseNotes(VEIN);
  // Sieve series links Composition in prose; second Composition links Sieve series.
  assert.deepEqual([...connectedAnchors(model, {}, ['sieve-series'])].sort(), ['composition', 'composition-1', 'sieve-series']);
  assert.deepEqual([...connectedAnchors(model, {}, ['fieldwork'])], ['fieldwork']);
  // A bond joins the outline-only parent into the component.
  const relations = setRelation({}, 'fieldwork', 'sieve-series', 'contains');
  assert.deepEqual(
    [...connectedAnchors(model, relations, ['fieldwork'])].sort(),
    ['composition', 'composition-1', 'fieldwork', 'sieve-series'],
  );
});

test('lineageAnchors walks the heading outline without the seeds', () => {
  const model = parseNotes(VEIN);
  assert.deepEqual([...lineageAnchors(model, ['fieldwork'], 'descendants')].sort(), ['composition', 'composition-1', 'sieve-series']);
  assert.deepEqual([...lineageAnchors(model, ['composition'], 'ancestors')].sort(), ['fieldwork', 'sieve-series']);
  assert.deepEqual([...lineageAnchors(model, ['sieve-series'], 'descendants')], ['composition']);
});

test('anchorsInRect finds cards intersecting the marquee', () => {
  const rects = [
    { anchor: 'a', x: 0, y: 0, width: 100, height: 100 },
    { anchor: 'b', x: 200, y: 0, width: 100, height: 100 },
    { anchor: 'c', x: 0, y: 200, width: 100, height: 100 },
  ];
  assert.deepEqual([...anchorsInRect(rects, { x: 50, y: 50, width: 100, height: 100 })].sort(), ['a']);
  // Touching an edge counts: the box from a's corner to b's edge meets both.
  assert.deepEqual([...anchorsInRect(rects, { x: 100, y: 0, width: 100, height: 100 })].sort(), ['a', 'b']);
  assert.deepEqual([...anchorsInRect(rects, { x: 400, y: 400, width: 10, height: 10 })], []);
});

test('curvesInRect picks the wires a marquee crosses, not only those ending inside', () => {
  const box = { x: 100, y: 100, width: 100, height: 100 };
  const curves = [
    // Straight through: neither end is in the box.
    { key: 'across', points: [{ x: 50, y: 150 }, { x: 250, y: 150 }] },
    // One end inside.
    { key: 'ending', points: [{ x: 150, y: 150 }, { x: 400, y: 400 }] },
    // Bent wire clearing the box entirely.
    { key: 'clear', points: [{ x: 0, y: 0 }, { x: 50, y: 250 }, { x: 400, y: 250 }] },
    // Too short to reach: the only run sits left of the box.
    { key: 'short', points: [{ x: 0, y: 150 }, { x: 60, y: 150 }] },
  ];
  assert.deepEqual([...curvesInRect(curves, box)].sort(), ['across', 'ending']);
  // A box around the short wire alone picks only it, and an empty patch of
  // canvas picks nothing.
  assert.deepEqual([...curvesInRect(curves, { x: 0, y: 145, width: 10, height: 10 })], ['short']);
  assert.deepEqual([...curvesInRect(curves, { x: 500, y: 500, width: 50, height: 50 })], []);
  assert.deepEqual([...curvesInRect([], box)], []);
  assert.deepEqual([...curvesInRect([{ key: 'bare' }, { points: [{ x: 150, y: 150 }] }], box)], []);
});

test('relationshipDepths layers a chain by longest path', () => {
  const model = parseNotes('# A\n\n[[#B]]\n\n## B\n\n[[#C]]\n\n## C\n\nEnd.\n');
  const depths = relationshipDepths(model, {}, ['a', 'b', 'c']);
  assert.deepEqual([...depths.entries()].sort(), [['a', 0], ['b', 1], ['c', 2]]);
  // A cycle still gets finite depths rather than spinning.
  const cyclic = relationshipDepths(model, setRelation({}, 'c', 'a', 'ally'), ['a', 'b', 'c']);
  assert.ok([...cyclic.values()].every((depth) => Number.isFinite(depth)));
});

test('canvasSearch matches titles, types, fields, colours and group names', () => {
  const model = parseNotes('# Alpha\n\nBody.\n\n## Beta\n\nMore.\n\n## Gamma\n\n| Mineral |\n| --- |\n| Obsidian |\n');
  const record = {
    types: { beta: 'stat', gamma: 'table' },
    fields: {
      beta: { value: '42' },
      // A stale JSON grid must not beat the markdown now that markdown is canonical.
      gamma: { table: serializeTable({ columns: ['Mineral'], rows: [['Stale']] }) },
    },
    colors: { gamma: '#58a6ff' },
    groups: { g1: { id: 'g1', name: 'Guild', members: ['alpha', 'beta'], children: [] } },
  };
  assert.deepEqual(canvasSearch(model, record, 'alpha').map((m) => m.anchor), ['alpha']);
  assert.deepEqual(canvasSearch(model, record, 'stat').map((m) => m.anchor), ['beta']);
  assert.deepEqual(canvasSearch(model, record, '42').map((m) => m.anchor), ['beta']);
  assert.deepEqual(canvasSearch(model, record, 'obsidian').map((m) => m.anchor), ['gamma']);
  assert.deepEqual(canvasSearch(model, record, 'mineral').map((m) => m.anchor), ['gamma']);
  assert.deepEqual(canvasSearch(model, record, 'stale').map((m) => m.anchor), []);
  assert.deepEqual(canvasSearch(model, record, '58a6ff').map((m) => m.anchor), ['gamma']);
  assert.deepEqual(canvasSearch(model, record, 'guild').map((m) => m.anchor), ['alpha', 'beta']);
  // Terms are ANDed: alpha is in the Guild, gamma is not.
  assert.deepEqual(canvasSearch(model, record, 'guild alpha').map((m) => m.anchor), ['alpha']);
  assert.deepEqual(canvasSearch(model, record, 'absent'), []);
  assert.deepEqual(canvasSearch(model, record, ''), []);
});

test('connectorList names every drawn connector and keys them stably', () => {
  const model = parseNotes('# A\n\n[[#B]]\n\n## B\n\nEnd.\n');
  const list = connectorList(model, {}, {});
  assert.deepEqual(list.map(connectorKey).sort(), ['contains:a->b', 'section:a->b']);
  assert.equal(connectorKey({ kind: 'bond', from: 'a', to: 'group:g1' }), 'bond:a->group:g1');
});

test('connector clicks select, re-click to deselect, switch, and Ctrl/Cmd toggle', () => {
  const first = 'contains:a->b';
  const second = 'contains:b->c';

  const selected = nextConnectorSelection(new Set(), first);
  assert.deepEqual([...selected], [first], 'a plain click selects the connector');

  const deselected = nextConnectorSelection(selected, first);
  assert.deepEqual([...deselected], [], 'a second plain click clears the sole selection');

  const switched = nextConnectorSelection(selected, second);
  assert.deepEqual([...switched], [second], 'a plain click on another connector replaces the selection');

  const added = nextConnectorSelection(selected, second, true);
  assert.deepEqual([...added], [first, second], 'Ctrl/Cmd+click adds a connector');
  const removed = nextConnectorSelection(added, first, true);
  assert.deepEqual([...removed], [second], 'Ctrl/Cmd+click removes a selected connector');
  const toggledOff = nextConnectorSelection(new Set([second]), second, true);
  assert.deepEqual([...toggledOff], [], 'Ctrl/Cmd+click clears its last selected connector');

  // The helper is pure: the caller's selection is left untouched.
  assert.deepEqual([...selected], [first]);
  assert.deepEqual([...added], [first, second]);
});

test('icon-zoom wires batch by colour and state, not by relationship kind', () => {
  const link = (relation, extra = {}) => ({ kind: 'section', from: 'a', to: 'b', relation, ...extra });

  // Kinds that differ only in weight or dash share one path at icon zoom: the
  // weight is sub-pixel there, and the colour is what reads.
  const plain = new Set(RELATION_KINDS
    .filter((kind) => kind.id !== 'ally' && kind.id !== 'foe')
    .map((kind) => iconEdgeClass(link(kind.id))));
  assert.deepEqual([...plain], ['wb-edge wb-edge-batch']);

  // The three colours the legend names: green for allies and mentions, red for
  // a foe, faint for the outline spine. Nothing else carries a tone.
  assert.equal(iconEdgeClass(link('ally')), 'wb-edge wb-edge-batch wb-edge-tone-ok');
  assert.equal(iconEdgeClass({ kind: 'mention', from: 'a', to: 'b', relation: 'associate' }),
    'wb-edge wb-edge-batch wb-edge-tone-ok');
  assert.equal(iconEdgeClass(link('foe')), 'wb-edge wb-edge-batch wb-edge-tone-error');
  assert.equal(iconEdgeClass({ kind: 'contains', from: 'a', to: 'b' }),
    'wb-edge wb-edge-batch wb-edge-tone-faint');
  assert.equal(iconEdgeTone({ kind: 'bond', relation: 'ally' }), 'ok');
  assert.equal(iconEdgeTone({ kind: 'bond', relation: 'ally', to: 'group:g1' }), 'ok',
    'a group end folds into its tone, not into another path');

  // One state each, strongest first: a pick outranks the lens, and a dimmed
  // wire is never picked.
  assert.equal(iconEdgeClass(link('associate'), { selected: true }),
    'wb-edge wb-edge-batch is-selected');
  assert.equal(iconEdgeClass(link('associate'), { lensActive: true, lensFocused: true }),
    'wb-edge wb-edge-batch is-lens');
  assert.equal(iconEdgeClass(link('associate'), { lensActive: true }),
    'wb-edge wb-edge-batch is-dimmed');
  assert.equal(iconEdgeClass(link('associate'), { lensActive: true, selected: true }),
    'wb-edge wb-edge-batch is-selected', 'an explicit pick outranks the lens dimming');
  assert.equal(iconEdgeClass(link('foe'), { lensActive: true, lensFocused: true, selected: true }),
    'wb-edge wb-edge-batch wb-edge-tone-error is-selected', 'a picked wire keeps its colour');

  // The batch layer is a bounded layer: four tones by four states, whatever
  // the vein holds. Enumerate every combination and hold it to that count.
  const buckets = new Set();
  for (const kind of ['section', 'mention', 'bond', 'contains']) {
    for (const relation of [...RELATION_KINDS.map((entry) => entry.id), undefined]) {
      for (const from of ['a', 'group:g1']) {
        for (const selected of [false, true]) {
          for (const lensFocused of [false, true]) {
            for (const lensActive of [false, true]) {
              buckets.add(iconEdgeClass({ kind, from, to: 'b', relation }, { selected, lensFocused, lensActive }));
            }
          }
        }
      }
    }
  }
  assert.equal(buckets.size, 16, `four tones by four states, got ${buckets.size}`);
});

test('lensFocus lights a card, its wires and one hop away', () => {
  const connectors = [
    { kind: 'section', from: 'a', to: 'b', relation: 'associate' },
    { kind: 'mention', from: 'c', to: 'a', relation: 'ally' },
    { kind: 'bond', from: 'a', to: 'd', relation: 'parent' },
    { kind: 'contains', from: 'p', to: 'a' },
    { kind: 'group', from: 'group:g1', to: 'a', relation: 'ally' },
    { kind: 'section', from: 'b', to: 'c', relation: 'associate' },
  ];
  const lens = lensFocus(connectors, ['a'], { g1: ['x', 'y'] });

  assert.equal(lens.active, true);
  assert.deepEqual([...lens.focus], ['a']);
  assert.deepEqual([...lens.groups], [], 'one card is not a two-card group');
  assert.deepEqual([...lens.neighbours].sort(), ['b', 'c', 'd'],
    'the outline spine does not add a neighbour');
  assert.deepEqual([...lens.neighbourGroups], ['g1']);
  assert.deepEqual([...lens.edges].sort(), [
    'bond:a->d',
    'group:group:g1->a',
    'mention:c->a',
    'section:a->b',
  ]);
  assert.equal(lens.edges.has('contains:p->a'), false, 'the spine stays out of the lens');
  // Only asserted kinds get a word on the canvas; the default stays unmarked.
  assert.deepEqual([...lens.asserted].sort(), ['bond:a->d', 'group:group:g1->a', 'mention:c->a']);

  const rows = lens.rows.map((row) => `${row.direction} ${row.endpoint} ${row.label}`).sort();
  assert.deepEqual(rows, [
    'in c mention · ally',
    'in group:g1 ally · group',
    'out b section link',
    'out d parent',
  ]);

  // A wire with both ends in the lens is inside it, not a way out.
  const both = lensFocus(connectors, ['a', 'b'], {});
  assert.ok(both.edges.has('section:a->b'));
  assert.equal(both.rows.some((row) => row.endpoint === 'b' && row.kind === 'section'), false);

  const empty = lensFocus(connectors, [], {});
  assert.equal(empty.active, false);
  assert.equal(empty.rows.length, 0);
  assert.equal(empty.edges.size, 0);
});

test('lensFocus leaves the outline spine out of the focus', () => {
  const model = parseNotes('# Hub\n\nSee [[#Other]].\n\n## Child\n\nBody.\n\n## Other\n\nBody.\n');
  const connectors = connectorList(model, {}, {});
  assert.ok(connectors.some((edge) => edge.kind === 'contains'), 'the spine is still a drawn connector');

  const lens = lensFocus(connectors, ['hub'], {});
  assert.deepEqual([...lens.neighbours], ['other'], 'only the prose link reaches out of the hub');
  assert.deepEqual(lens.rows.map((row) => `${row.endpoint} ${row.label}`), ['other section link']);
  assert.equal(lens.rows.some((row) => row.kind === 'contains'), false);
  assert.equal(lens.edges.has('contains:hub->child'), false);
  assert.equal(lens.edges.has('contains:hub->other'), false);
  assert.equal(lens.edges.has('section:hub->other'), true);
});

test('lensFocus reads an exact selection of a group as that group', () => {
  const connectors = [
    { kind: 'group', from: 'group:g1', to: 'a', relation: 'supplying' },
    { kind: 'section', from: 'x', to: 'y', relation: 'associate' },
    { kind: 'bond', from: 'x', to: 'b', relation: 'ally' },
  ];
  const groups = { g1: ['x', 'y'], g3: ['x', 'z'] };

  const group = lensFocus(connectors, ['x', 'y'], groups);
  assert.deepEqual([...group.groups], ['g1'], 'a same-sized group with other cards does not match');
  assert.ok(group.endpoints.has('group:g1'), 'the group endpoint joins the focus');
  assert.ok(group.edges.has('group:group:g1->a'));
  assert.deepEqual([...group.neighbours].sort(), ['a', 'b']);
  const out = group.rows.filter((row) => row.direction === 'out');
  assert.deepEqual(out.map((row) => `${row.endpoint} ${row.label}`).sort(), [
    'a supplying · group',
    'b ally',
  ]);
  assert.equal(group.rows.some((row) => row.endpoint === 'x'), false, 'members are not neighbours');
  assert.ok(group.edges.has('section:x->y'), 'a wire between two members stays in the lens');

  // A partial selection is a card selection: the group's own bonds stay away.
  const partial = lensFocus(connectors, ['x'], groups);
  assert.deepEqual([...partial.groups], []);
  assert.equal(partial.edges.has('group:group:g1->a'), false);
  assert.deepEqual([...partial.neighbours].sort(), ['b', 'y']);
});

test('forgePalette puts the kind remembered for the pair first', () => {
  const empty = cleanForgePrefs({});
  const plain = forgePalette({ fromType: 'person', toType: 'place', prefs: empty });
  assert.equal(plain.remembered, null);
  assert.deepEqual(plain.rows.map((row) => row.id), RELATION_KINDS.map((kind) => kind.id),
    'with no history every kind is listed once, weakest first');

  const used = rememberForgeKind(empty, { fromType: 'person', toType: 'place', kind: 'controls' });
  assert.deepEqual(used.recent, ['controls']);
  assert.equal(used.pairs['person->place'], 'controls');

  const palette = forgePalette({ fromType: 'person', toType: 'place', prefs: used });
  assert.equal(palette.remembered, 'controls');
  assert.equal(palette.rows[0].id, 'controls');
  assert.equal(palette.rows[0].section, 'remembered');
  assert.equal(palette.rows[0].remembered, true);
  assert.equal(palette.rows.filter((row) => row.id === 'controls').length, 1, 'one row per kind');
  assert.equal(palette.rows.length, RELATION_KINDS.length);

  // The pair is directed, and another pair is unaffected.
  assert.equal(forgePalette({ fromType: 'place', toType: 'person', prefs: used }).remembered, null);
  assert.equal(forgePalette({ fromType: 'person', toType: 'place', prefs: used }).remembered, 'controls');

  // Recent kinds follow the remembered one, most recent first; a repeat moves
  // to the head rather than appearing twice.
  const twice = rememberForgeKind(
    rememberForgeKind(used, { fromType: 'person', toType: 'place', kind: 'ally' }),
    { fromType: 'person', toType: 'place', kind: 'controls' },
  );
  assert.deepEqual(twice.recent, ['controls', 'ally']);
  const ownPair = forgePalette({ fromType: 'person', toType: 'place', prefs: twice }).rows;
  assert.deepEqual(ownPair.filter((row) => row.section === 'recent').map((row) => row.id), ['ally'],
    'the remembered kind is not also listed as a recent row');
  // Another pair has no memory, so the recents lead it instead.
  const elsewhere = forgePalette({ fromType: 'group', toType: 'note', prefs: twice });
  assert.equal(elsewhere.remembered, null);
  assert.deepEqual(elsewhere.rows.slice(0, 2).map((row) => [row.id, row.section]), [
    ['controls', 'recent'],
    ['ally', 'recent'],
  ]);
});

test('forgePalette shortlists pinned kinds and searches labels and ids', () => {
  let prefs = toggleForgeFavourite(cleanForgePrefs({}), 'foe');
  prefs = toggleForgeFavourite(prefs, 'references');
  assert.deepEqual(prefs.favourite, ['references', 'foe'], 'newest pin first');

  const rows = forgePalette({ prefs }).rows;
  assert.deepEqual(rows.slice(0, 2).map((row) => [row.id, row.section]), [
    ['references', 'favourite'],
    ['foe', 'favourite'],
  ]);
  assert.equal(rows.filter((row) => row.id === 'foe').length, 1);
  assert.equal(rows[1].favourite, true);

  const unpinned = toggleForgeFavourite(prefs, 'foe');
  assert.deepEqual(unpinned.favourite, ['references']);

  // Labels and ids both match, spaces and hyphens ignored.
  assert.deepEqual(forgePalette({ prefs, query: 'member' }).rows.map((row) => row.id), ['member-of']);
  assert.deepEqual(forgePalette({ prefs, query: 'tab of' }).rows.map((row) => row.id), ['tab-of']);
  assert.deepEqual(forgePalette({ prefs, query: 'suppl' }).rows.map((row) => row.id), ['supplying', 'supplied-by']);
  assert.deepEqual(forgePalette({ prefs, query: 'nothing like this' }).rows, []);
  // A search keeps the shortlist order for what still matches.
  assert.deepEqual(forgePalette({ prefs, query: 'refer' }).rows.map((row) => row.id), ['references', 'referenced-by']);
});

test('rememberForgeKind keeps a pair remembered at the pair cap', () => {
  const pairs = {};
  for (let index = 0; index < FORGE_PAIR_LIMIT; index += 1) {
    pairs[`t${index}->u${index}`] = 'ally';
  }
  const full = cleanForgePrefs({ pairs });
  assert.equal(Object.keys(full.pairs).length, FORGE_PAIR_LIMIT);

  const next = rememberForgeKind(full, { fromType: 'fresh', toType: 'pair', kind: 'foe' });
  assert.equal(Object.keys(next.pairs).length, FORGE_PAIR_LIMIT);
  assert.equal(next.pairs['fresh->pair'], 'foe', 'the pair just remembered survives the cap');
  assert.equal(Object.keys(next.pairs).at(-1), 'fresh->pair', 'it is stored as the newest pair');
  assert.equal('t0->u0' in next.pairs, false, 'the oldest pair is dropped instead');
  assert.equal(next.pairs[`t${FORGE_PAIR_LIMIT - 1}->u${FORGE_PAIR_LIMIT - 1}`], 'ally');
});

test('cleanForgePrefs drops kinds and pairs it cannot trust', () => {
  const clean = cleanForgePrefs({
    recent: ['ally', 'ally', 'nonsense', 'foe', 7, 'supplying'],
    favourite: ['controls', 'controls'],
    pairs: {
      'person->place': 'controls',
      'bad key': 'ally',
      'a->b': 'nope',
      'place->place': 'foe',
    },
  });
  assert.deepEqual(clean.recent, ['ally', 'foe', 'supplying']);
  assert.deepEqual(clean.favourite, ['controls']);
  assert.deepEqual(clean.pairs, { 'person->place': 'controls', 'place->place': 'foe' });
  assert.deepEqual(cleanForgePrefs(null), { recent: [], favourite: [], pairs: {} });
  assert.deepEqual(cleanForgePrefs('nope'), { recent: [], favourite: [], pairs: {} });

  // Both shortlists are bounded, newest first.
  const capped = cleanForgePrefs({ recent: RELATION_KINDS.map((kind) => kind.id) });
  assert.equal(capped.recent.length, 6);
  assert.deepEqual(capped.recent, RELATION_KINDS.slice(0, 6).map((kind) => kind.id));

  // Remembering an unknown kind changes nothing.
  assert.deepEqual(rememberForgeKind({}, { fromType: 'person', toType: 'place', kind: 'nope' }),
    { recent: [], favourite: [], pairs: {} });
});

test('bond notes clean to one sentence under the limit', () => {
  const clean = cleanBondNotes({
    'a->b': '  The river\n\tsupplies the mill.  ',
    'a->': 'no second end',
    'a->b->c': 'too many ends',
    'c->d': '   ',
    7: 'not a pair',
  });
  assert.deepEqual(clean, { 'a->b': 'The river supplies the mill.' });
  assert.deepEqual(cleanBondNotes(null), {});
  assert.deepEqual(cleanBondNotes('nope'), {});
  const long = cleanBondNotes({ 'a->b': 'x'.repeat(BOND_NOTE_MAX + 40) })['a->b'];
  assert.equal(long.length, BOND_NOTE_MAX);
});

test('connectorList carries each bond note on its wire', () => {
  const model = parseNotes('# A\n\nSee [[#B]].\n\n## B\n\nEnd.\n\n## C\n\nEnd.\n');
  const relations = { 'a->b': 'supplying', 'b->c': 'foe', 'group:g->b': 'controls' };
  const groups = { g: { members: ['a', 'c'] } };
  const bondNotes = {
    'a->b': 'The mill town depends on the river.',
    'b->c': 'Old border dispute.',
    'group:g->b': 'The garrison answers to the group.',
  };
  const byKey = new Map(connectorList(model, groups, relations, bondNotes).map((edge) => [connectorKey(edge), edge]));
  assert.equal(byKey.get('section:a->b')?.note, 'The mill town depends on the river.');
  assert.equal(byKey.get('bond:b->c')?.note, 'Old border dispute.');
  assert.equal(byKey.get('group:group:g->b')?.note, 'The garrison answers to the group.');
  assert.equal(byKey.get('contains:a->c')?.note, undefined, 'the outline spine carries no note');

  // A note written the other way round still reads on the wire.
  const reversed = connectorList(model, groups, relations, { 'b->a': 'The mill town depends on the river.' });
  assert.equal(reversed.find((edge) => edge.kind === 'section')?.note, 'The mill town depends on the river.');
});

test('a lens row carries the note its bond holds', () => {
  const lens = lensFocus([
    { kind: 'bond', from: 'a', to: 'b', relation: 'foe', note: 'Old border dispute.' },
    { kind: 'section', from: 'a', to: 'c', relation: 'associate' },
  ], ['a'], {});
  const row = lens.rows.find((entry) => entry.endpoint === 'b');
  assert.equal(row.note, 'Old border dispute.');
  assert.equal(lens.rows.find((entry) => entry.endpoint === 'c').note, '');
});

test('canvasSearch finds a card by a note its bond carries', () => {
  const model = parseNotes('# A\n\nBody.\n\n## B\n\nBody.\n');
  const record = { bondNotes: { 'a->b': 'The mill grinds the river salt.' } };
  const matches = canvasSearch(model, record, 'salt');
  assert.deepEqual(matches.map((match) => match.anchor), ['a', 'b'], 'both ends of the bond match');
  assert.deepEqual(matches[0].reasons, ['bond note']);
  assert.deepEqual(canvasSearch(model, record, 'salt mill').map((match) => match.anchor), ['a', 'b']);
  assert.deepEqual(canvasSearch(model, record, 'nothing'), []);
});

test('canvas snapshots and renames keep bond notes with their bonds', () => {
  const snap = canvasSnapshot({
    positions: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 }, gone: { x: 3, y: 3 } },
    relations: { 'a->b': 'ally', 'a->gone': 'foe' },
    bondNotes: { 'a->b': 'Friends since the siege.', 'a->gone': 'Lost when the card left.' },
  });
  const pruned = pruneSnapshotAnchors(JSON.parse(snap), new Set(['a', 'b']));
  assert.deepEqual(pruned.relations, { 'a->b': 'ally' });
  assert.deepEqual(pruned.bondNotes, { 'a->b': 'Friends since the siege.' });

  const restored = restoreSnapshot(snap, new Set(['a', 'b']));
  assert.deepEqual(restored.bondNotes, { 'a->b': 'Friends since the siege.' });

  // Renaming a card keeps the bonds it was an end of, notes included.
  const renamed = renameAnchorIn(JSON.parse(snap), 'b', 'b2');
  assert.deepEqual(renamed.relations, { 'a->b2': 'ally', 'a->gone': 'foe' });
  assert.deepEqual(renamed.bondNotes, {
    'a->b2': 'Friends since the siege.',
    'a->gone': 'Lost when the card left.',
  });
});

test('canvas snapshots carry deleted notes for prose undo and redo', () => {
  const before = canvasSnapshot({
    positions: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } },
    notes: {
      a: { index: 0, anchor: 'a', title: 'A', level: 1, body: 'First.' },
      b: null,
    },
    noteOrder: ['a', 'b', 'c'],
  });
  const restored = restoreSnapshot(before, new Set(['a']), {});
  assert.deepEqual(restored.notes, {
    a: { index: 0, anchor: 'a', title: 'A', level: 1, body: 'First.' },
    b: null,
  });
  assert.deepEqual(restored.noteOrder, ['a', 'b', 'c']);
  // Pruning keeps the restorable cards' canvas data beside the prose payload.
  const pruned = pruneSnapshotAnchors(JSON.parse(before), new Set());
  assert.deepEqual(pruned.notes, {
    a: { index: 0, anchor: 'a', title: 'A', level: 1, body: 'First.' },
    b: null,
  });
  assert.deepEqual(pruned.noteOrder, ['a', 'b', 'c']);
  assert.deepEqual(pruned.positions, { a: { x: 1, y: 2 } });
  // Ordinary snapshots keep their old shape, so an older restore sees none.
  assert.equal(restoreSnapshot(canvasSnapshot({ positions: { a: { x: 1, y: 2 } } }), new Set(['a']), {}).notes, undefined);
  assert.equal(restoreSnapshot(canvasSnapshot({ positions: { a: { x: 1, y: 2 } } }), new Set(['a']), {}).noteOrder, undefined);
});

test('proseLinkBetween reports the markdown link a bond removal leaves behind', () => {
  const model = parseNotes('# A\n\nSee [[#B]].\n\n## B\n\nEnd.\n');
  assert.equal(proseLinkBetween(model, 'a', 'b')?.kind, 'section');
  assert.equal(proseLinkBetween(model, 'b', 'a')?.kind, 'section', 'either direction counts');
  // A mention, [[Elsewhere]], is prose too — it draws the same kind of wire.
  const mention = parseNotes('# A\n\nSee [[Elsewhere]].\n\n## Elsewhere\n\nEnd.\n');
  assert.equal(proseLinkBetween(mention, 'a', 'elsewhere')?.kind, 'mention');
  // No link in the prose, an unknown end, or the same note twice: nothing.
  const bare = parseNotes('# A\n\nBody.\n\n## B\n\nBody.\n');
  assert.equal(proseLinkBetween(bare, 'a', 'b'), null);
  assert.equal(proseLinkBetween(mention, 'a', 'missing'), null);
  assert.equal(proseLinkBetween(mention, 'a', 'a'), null);
});

test('renameSectionLinks rewrites the same-vein links that named a heading', () => {
  const model = parseNotes([
    '# Fieldwork',
    '',
    '## Coarse sieve',
    '',
    'Coarse to fine, see [[#Fine sieve]].',
    '',
    '## Fine sieve',
    '',
    'Back to [[#Coarse sieve]], [[#Coarse sieve|the coarse end]] and ![[#Coarse sieve]].',
    '',
    '```md',
    '[[#Coarse sieve]]',
    '```',
    '',
    'Left alone: [[#Elsewhere]] and [[Other note#Coarse sieve]].',
  ].join('\n'));
  // The panel renames the heading first and then points its links at the new
  // name, so the two are committed together.
  const retitled = updateNote(model, 1, { title: 'Coarse mesh' });
  const renamed = renameSectionLinks(retitled, 'coarse-sieve', retitled.notes[1].anchor, 'Coarse mesh');
  // The plain link, its aliased twin and the embed. The example in the fence, a
  // same-vein link to another heading and a link into another vein stay put.
  assert.equal(renamed.rewritten, 3);
  assert.equal(renamed.model.notes[1].body, 'Coarse to fine, see [[#Fine sieve]].');
  assert.equal(
    renamed.model.notes[2].body,
    'Back to [[#Coarse mesh]], [[#Coarse mesh|the coarse end]] and ![[#Coarse mesh]].\n\n```md\n[[#Coarse sieve]]\n```\n\nLeft alone: [[#Elsewhere]] and [[Other note#Coarse sieve]].',
  );
  // The rewritten markdown reads back as links to the renamed card, so the wire
  // the prose draws survives the rename in both directions.
  const again = parseNotes(serializeNotes(renamed.model));
  // The link into another vein still names the old heading: repairing those is
  // a separate pass over the whole vault, not this vein's rename.
  assert.deepEqual(again.notes[2].links.map((link) => link.anchor), ['coarse-mesh', 'coarse-mesh', 'coarse-mesh', 'elsewhere', 'coarse-sieve']);
  assert.deepEqual(
    noteEdges(again).filter((edge) => edge.kind === 'section').map((edge) => [edge.from, edge.to]),
    [[1, 2], [2, 1]],
  );
  // A block reference names a block, not a heading, so it is not a heading's to rename.
  const block = parseNotes('# A\n\nSee [[#^quote]].\n');
  assert.equal(renameSectionLinks(block, 'a', 'b', 'B').rewritten, 0);
  // Nothing to do: the same model comes back, not a copy of it.
  assert.equal(renameSectionLinks(model, 'fine-sieve', 'fine-sieve', 'Fine sieve').model, model);
  assert.equal(renameSectionLinks(model, 'coarse-sieve', 'coarse-mesh', '   ').model, model);
  // A title that cannot be written inside brackets leaves the links readable.
  assert.equal(renameSectionLinks(model, 'coarse-sieve', 'coarse-mesh', 'Coarse | mesh').model, model);
});

test('renameSectionLinks follows links that spell this vein out', () => {
  const model = parseNotes([
    '# Fieldwork',
    '',
    '## Coarse sieve',
    '',
    'See [[#Coarse sieve]], [[Fieldwork#Coarse sieve|the coarse end]] and [[Other note#Coarse sieve]].',
  ].join('\n'));
  // The canvas knows which vein the card belongs to, so it widens the rewrite to
  // links that name it: `[[Fieldwork#Coarse sieve]]` written in Fieldwork.md is
  // the same heading as `[[#Coarse sieve]]`.
  const reaches = (link) => (link.samePage
    ? link.anchor === 'coarse-sieve'
    : link.target === 'Fieldwork' && link.anchor === 'coarse-sieve');
  const renamed = renameSectionLinks(model, 'coarse-sieve', 'coarse-mesh', 'Coarse mesh', reaches);
  assert.equal(renamed.rewritten, 2);
  assert.equal(
    renamed.model.notes[1].body,
    'See [[#Coarse mesh]], [[Fieldwork#Coarse mesh|the coarse end]] and [[Other note#Coarse sieve]].',
  );
  // Without the predicate only the same-page link moves: another vein's link is
  // the save-time pass's business, not this model's.
  const sameVeinOnly = renameSectionLinks(model, 'coarse-sieve', 'coarse-mesh', 'Coarse mesh');
  assert.equal(sameVeinOnly.rewritten, 1);
  assert.equal(
    sameVeinOnly.model.notes[1].body,
    'See [[#Coarse mesh]], [[Fieldwork#Coarse sieve|the coarse end]] and [[Other note#Coarse sieve]].',
  );
  // A block reference still names a block, not the heading, even when the
  // predicate would otherwise say yes.
  const block = parseNotes('# A\n\nSee [[#^quote]].\n');
  assert.equal(renameSectionLinks(block, 'a', 'b', 'B', (link) => link.anchor === 'a').rewritten, 0);
});

test('bonds and the notes they carry follow a renamed card', () => {
  const relations = { 'a->b': 'ally', 'b->c': 'foe', 'c->b': 'contains', 'b->gone': 'controls' };
  assert.deepEqual(renameRelations(relations, 'b', 'b2'), {
    'a->b2': 'ally', 'b2->c': 'foe', 'c->b2': 'contains', 'b2->gone': 'controls',
  });
  assert.deepEqual(renameBondNotes({ 'a->b': 'Friends.', 'c->b': 'Holds the river.' }, 'b', 'b2'), {
    'a->b2': 'Friends.', 'c->b2': 'Holds the river.',
  });
  // A bond the new name already carries wins, and renaming a card onto the
  // other end of a bond would join it to itself, so that bond goes.
  assert.deepEqual(renameRelations({ 'a->b': 'ally', 'a->c': 'foe' }, 'b', 'c'), { 'a->c': 'foe' });
  assert.deepEqual(renameRelations({ 'a->b': 'ally' }, 'a', 'b'), {});
  // Nothing to rename is the record back again.
  assert.equal(renameRelations(relations, 'b', 'b'), relations);
});

test('unlinkProseBetween takes the markdown link out and keeps its words', () => {
  const model = parseNotes('# A\n\nSee [[#B]] and [[#C]].\n\n## B\n\n[[A]] again.\n\n## C\n\nEnd.\n');
  // Both directions go: the wire only leaves once neither note links the other.
  const unlinked = unlinkProseBetween(model, 'a', 'b');
  assert.equal(unlinked.removed, 2);
  assert.equal(unlinked.model.notes[0].body, 'See B and [[#C]].');
  assert.equal(unlinked.model.notes[1].body, 'A again.');
  assert.equal(proseLinkBetween(unlinked.model, 'a', 'b'), null);
  assert.equal(proseLinkBetween(unlinked.model, 'a', 'c')?.kind, 'section', 'other links stay');
  // The alias is what the reader saw, so it is what the prose keeps.
  const aliased = parseNotes('# A\n\nSee [[#B|the second one]].\n\n## B\n\nEnd.\n');
  assert.equal(unlinkProseBetween(aliased, 'a', 'b').model.notes[0].body, 'See the second one.');
  // Links parse again from the new prose, so nothing else about the note drifts.
  assert.deepEqual(unlinked.model.notes[0].links.map((link) => link.anchor), ['c']);
  // Nothing to unlink: the model comes back untouched.
  const bare = parseNotes('# A\n\nBody.\n\n## B\n\nBody.\n');
  assert.equal(unlinkProseBetween(bare, 'a', 'b').removed, 0);
  assert.equal(unlinkProseBetween(bare, 'a', 'b').model, bare);
  assert.equal(unlinkProseBetween(bare, 'a', 'a').removed, 0);
});

test('pathAnchors traces downstream and upstream along directed bonds', () => {
  const model = parseNotes('# A\n\nBody.\n\n## B\n\nBody.\n\n## C\n\nBody.\n');
  const relations = setRelation(setRelation({}, 'a', 'b', 'contains'), 'b', 'c', 'controls');
  assert.deepEqual([...pathAnchors(model, relations, ['a'], 'downstream')].sort(), ['b', 'c']);
  assert.deepEqual([...pathAnchors(model, relations, ['c'], 'upstream')].sort(), ['a', 'b']);
  assert.deepEqual([...pathAnchors(model, relations, ['b'], 'downstream')], ['c']);
});

test('routing overrides sit beside the vein default', () => {
  const routing = normalizeRouting({ elbow: true, arrows: false, cut: true, edges: { 'bond:a->b': { arrows: true, cut: false }, junk: 'x', 'bond:c->d': {} } });
  assert.deepEqual(routing, { elbow: true, arrows: false, cut: true, edges: { 'bond:a->b': { arrows: true, cut: false } } });
  assert.deepEqual(effectiveRouting(routing, 'bond:a->b'), { elbow: true, arrows: true, cut: false });
  assert.deepEqual(effectiveRouting(routing, 'bond:x->y'), { elbow: true, arrows: false, cut: true });
  assert.deepEqual(normalizeRouting(null), { elbow: false, arrows: false, cut: false, edges: {} });
});

test('cleanCardModes keeps only compact and thumbnail', () => {
  assert.deepEqual(cleanCardModes({ a: 'compact', b: 'thumbnail', c: 'full', d: 'huge', '': 'compact' }), { a: 'compact', b: 'thumbnail' });
  assert.deepEqual(cleanCardModes(null), {});
});

test('cleanCardDims keeps dragged boxes, rounded and inside the draggable range', () => {
  assert.deepEqual(cleanCardDims({ a: { width: 420.4, height: 339.6 } }), { a: { width: 420, height: 340 } });
  // A corner dragged past the limits stops at them, rather than losing the box.
  assert.deepEqual(cleanCardDims({ a: { width: 20, height: 40 }, b: { width: 5000, height: 9000 } }), {
    a: { width: CARD_MIN_W, height: CARD_MIN_H },
    b: { width: CARD_MAX_W, height: CARD_MAX_H },
  });
  // Only a real pair of numbers is a box; junk is dropped.
  assert.deepEqual(cleanCardDims({
    '': { width: 300, height: 260 },
    missing: null,
    empty: {},
    text: { width: 'wide', height: 260 },
    half: { width: 300 },
  }), {});
  // Nothing else a stored entry carries leaks into the record.
  assert.deepEqual(cleanCardDims({ a: { width: 300, height: 260, left: 10 } }), { a: { width: 300, height: 260 } });
  assert.deepEqual(cleanCardDims(null), {});
  assert.deepEqual(cleanCardDims(), {});
});

test('cleanStackOrder keeps anchors once, bottom to top', () => {
  assert.deepEqual(cleanStackOrder(['b', 'a', 'b', '', 3, null, 'a']), ['b', 'a']);
  assert.deepEqual(cleanStackOrder('a'), []);
  assert.deepEqual(cleanStackOrder(), []);
});

test('the card stack survives a snapshot, a prune and a rename', () => {
  const snap = canvasSnapshot({
    positions: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 }, gone: { x: 5, y: 6 } },
    stack: ['b', 'gone', 'a'],
  });
  assert.deepEqual(restoreSnapshot(snap, new Set(['a', 'b']), {}).stack, ['b', 'a']);
  assert.deepEqual(pruneSnapshotAnchors(JSON.parse(snap), new Set(['a', 'b'])).stack, ['b', 'a']);
  assert.deepEqual(renameAnchorIn(JSON.parse(snap), 'a', 'c').stack, ['b', 'gone', 'c']);
  // A snapshot written before the stack existed restores the order in hand.
  const legacy = JSON.stringify({ positions: { a: { x: 1, y: 2 } } });
  assert.deepEqual(restoreSnapshot(legacy, new Set(['a']), { stack: ['a'] }).stack, ['a']);
  assert.deepEqual(canvasRecordPatch({ stack: ['b', 'a'] }).stack, ['b', 'a']);
});

test('cleanCollapsedGroups keeps only true entries', () => {
  assert.deepEqual(cleanCollapsedGroups({ g1: true, g2: false, g3: 'yes' }), { g1: true });
  assert.deepEqual(cleanCollapsedGroups(null), {});
});

test('cleanSavedViews keeps named filters, isolation, groups and cameras', () => {
  const views = cleanSavedViews([
    {
      id: 'factions',
      name: ' Factions ',
      filters: { query: ' faction ' },
      isolated: ['alpha', 'alpha', 'beta', '', 7],
      collapsedGroups: { g1: true, g2: false },
      view: { x: 12, y: -4, s: 1.5 },
    },
    { id: 'no-name', name: '   ', view: { x: 0, y: 0, s: 1 } },
    { id: 'no-camera', name: 'No camera', view: null },
    { id: 'places', name: 'factions', view: { x: 1, y: 2, s: 1 } },
    {
      name: 'Places',
      filters: { query: 'town' },
      isolated: null,
      collapsedGroups: { g3: true },
      view: { x: 0, y: 0, s: 2 },
    },
  ]);
  assert.deepEqual(views, [
    {
      id: 'factions',
      name: 'Factions',
      filters: { query: 'faction' },
      isolated: ['alpha', 'beta'],
      collapsedGroups: { g1: true },
      view: { x: 12, y: -4, s: 1.5 },
    },
    {
      id: 'view-2',
      name: 'Places',
      filters: { query: 'town' },
      isolated: null,
      collapsedGroups: { g3: true },
      view: { x: 0, y: 0, s: 2 },
    },
  ]);
  assert.deepEqual(cleanSavedViews(null), []);
});

test('canvas snapshots carry card modes and group collapse through an undo', () => {
  const snap = canvasSnapshot({
    positions: { a: { x: 1, y: 2 }, b: { x: 3, y: 4 } },
    groups: { g1: { members: ['a', 'b'] } },
    cardModes: { a: 'compact' }, collapsedGroups: { g1: true },
  });
  const restored = restoreSnapshot(snap, new Set(['a', 'b']), {});
  assert.deepEqual(restored.cardModes, { a: 'compact' });
  assert.deepEqual(restored.collapsedGroups, { g1: true });
  // Legacy snapshots without the slices restore clean.
  const legacy = restoreSnapshot(JSON.stringify({ positions: { a: { x: 1, y: 2 } } }), new Set(['a']), {});
  assert.deepEqual(legacy.cardModes, {});
  assert.deepEqual(legacy.collapsedGroups, {});
});

test('canvas snapshots carry dragged card sizes through an undo and a prune', () => {
  const snap = canvasSnapshot({
    positions: { a: { x: 1, y: 2 }, gone: { x: 3, y: 4 } },
    cardDims: { a: { width: 420, height: 340 }, gone: { width: 500, height: 400 } },
  });
  const restored = restoreSnapshot(snap, new Set(['a']), {});
  assert.deepEqual(restored.cardDims, { a: { width: 420, height: 340 } });
  // Rewriting a snapshot after a delete drops the dead card's box with it.
  assert.deepEqual(pruneSnapshotAnchors(JSON.parse(snap), new Set(['a'])).cardDims, { a: { width: 420, height: 340 } });
  // A snapshot written before sizes existed restores the boxes in hand.
  const legacy = JSON.stringify({ positions: { a: { x: 1, y: 2 } } });
  assert.deepEqual(
    restoreSnapshot(legacy, new Set(['a']), { cardDims: { a: { width: 300, height: 260 } } }).cardDims,
    { a: { width: 300, height: 260 } },
  );
  assert.deepEqual(restoreSnapshot(legacy, new Set(['a'])).cardDims, {});
});

test('untangle never swaps a fixed pinned or locked unit with a free unit', () => {
  const shapes = [
    { fixed: true }, // pinned or locked
    { fixed: false },
    { fixed: true }, // another fixed unit
    { fixed: false },
  ];
  assert.deepEqual([...arrangeSwapPairs(shapes)], [[1, 3]]);
});

test('arrangement search keeps going past a huge blocker', () => {
  const overlaps = (a, b) => a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
  const blockers = [{ x: -1000, y: -1000, width: 200000, height: 2000 }];
  const fits = (at) => !blockers.some((blocker) => overlaps({ x: at.x, y: at.y, width: 300, height: 260 }, blocker));
  const found = findArrangeOrigin(
    arrangeCandidateOrigins('rows', { x: 0, y: 0 }, { stepX: 100, stepY: 100 }),
    fits,
  );
  assert.equal(found.x, 199000);
  assert.equal(found.y, 0);
});

test('arrangement search stops at its safety bound', () => {
  let checks = 0;
  const found = findArrangeOrigin(
    arrangeCandidateOrigins('rows', { x: 0, y: 0 }, { stepX: 1, stepY: 1 }),
    () => {
      checks += 1;
      return false;
    },
    3,
  );
  assert.equal(found, null);
  assert.equal(checks, 3);
});

test('progressionColumns puts top tree items left and deeper tiers right', () => {
  const model = parseNotes(VEIN);
  const columns = progressionColumns(model, ['fieldwork', 'sieve-series', 'composition', 'composition-1']);
  assert.deepEqual([...columns.entries()], [
    ['fieldwork', 0],
    ['sieve-series', 1],
    ['composition', 2],
    ['composition-1', 1],
  ]);
  // A card whose parent is outside the set is a top item of the set.
  const subset = progressionColumns(model, ['composition']);
  assert.deepEqual([...subset.entries()], [['composition', 0]]);
  assert.deepEqual([...progressionColumns(model, []).entries()], []);
});

test('layoutProgressionColumns stacks each column top to bottom', () => {
  const next = layoutProgressionColumns([
    { key: 'a', column: 0, height: 100 },
    { key: 'b', column: 1, height: 100 },
    { key: 'c', column: 0, height: 50 },
    { key: 'd', column: 2, height: 100 },
  ], { origin: { x: 10, y: 20 }, stepX: 300, stepY: 40 });
  assert.deepEqual(next.get('a'), { x: 10, y: 20 });
  assert.deepEqual(next.get('b'), { x: 310, y: 20 });
  assert.deepEqual(next.get('c'), { x: 10, y: 160 });
  assert.deepEqual(next.get('d'), { x: 610, y: 20 });
});

test('progression arrangement walks down one column', () => {
  const candidates = arrangeCandidateOrigins('progression', { x: 5, y: 7 }, { stepX: 300, stepY: 100, column: 2 });
  assert.deepEqual(candidates.next().value, { x: 605, y: 7 });
  assert.deepEqual(candidates.next().value, { x: 605, y: 107 });
});

test('normalizeTag cleans up and rejects what the reader cannot read back', () => {
  assert.equal(normalizeTag('#Glass '), 'glass');
  assert.equal(normalizeTag('a/b_c-d'), 'a/b_c-d');
  assert.equal(normalizeTag('##'), null);
  assert.equal(normalizeTag('my tag'), null);
  assert.equal(normalizeTag(''), null);
  assert.equal(normalizeTag(null), null);
});

test('addNoteTags writes the tokens into the prose and reads them back', () => {
  const model = parseNotes('## Sieve\n\nCoarse to fine.\n');
  const next = addNoteTags(model, 0, ['#Glass', 'petrology']);
  assert.deepEqual(next.notes[0].tags, ['glass', 'petrology']);
  assert.equal(serializeNotes(next), '## Sieve\n\nCoarse to fine.\n\n#glass #petrology\n');
  // The tag survives a round trip: the vault index will see the same tags.
  assert.deepEqual(parseNotes(serializeNotes(next)).notes[0].tags, ['glass', 'petrology']);
  // Re-adding existing tags is a no-op — the same model comes back.
  assert.equal(addNoteTags(next, 0, ['glass']), next);
  // A trailing tags line takes the new tokens instead of growing a second one.
  const more = addNoteTags(next, 0, ['methods']);
  assert.ok(serializeNotes(more).endsWith('#glass #petrology #methods\n'));
});

test('tagTarget finds the node a tag names, and nothing else', () => {
  const model = parseNotes('# Field checklist\n\nBody.\n\n## Field notes\n\nText.\n');
  assert.equal(tagTarget('field-checklist', model.notes)?.anchor, 'field-checklist');
  assert.equal(tagTarget('#field-checklist', model.notes)?.title, 'Field checklist');
  assert.equal(tagTarget('FIELD-CHECKLIST', model.notes)?.anchor, 'field-checklist');
  // Only an exact anchor match counts — a prefix or a space is no node.
  assert.equal(tagTarget('field', model.notes), null);
  assert.equal(tagTarget('field checklist', model.notes), null);
  assert.equal(tagTarget('missing', model.notes), null);
  assert.equal(tagTarget('', model.notes), null);
  assert.equal(tagTarget('glass', null), null);
});

test('removeNoteTag strips the token, keeps the prose, and respects fences', () => {
  const vein = '## Sieve\n\nCoarse #glass to fine.\n\n```bash\n#glass in a fence\n```\n\n#glass #petrology\n';
  const model = parseNotes(vein);
  const next = removeNoteTag(model, 0, 'glass');
  assert.deepEqual(next.notes[0].tags, ['petrology']);
  const body = next.notes[0].body;
  assert.ok(body.includes('Coarse to fine.'));
  assert.ok(body.includes('#glass in a fence'));
  assert.ok(body.trimEnd().endsWith('#petrology'));
  assert.equal(serializeNotes(parseNotes(serializeNotes(next))), serializeNotes(next));
  // Untagging a tag the note does not have returns the same model.
  assert.equal(removeNoteTag(next, 0, 'absent'), next);
});

test('a content-locked node\'s tags cannot change; linking is not a tag', () => {
  const model = parseNotes('## Sieve\n\nCoarse to fine.\n\n#glass\n');
  // Locked: add and remove both hand the same model back, prose untouched.
  assert.equal(addNoteTags(model, 0, ['petrology'], { locked: true }), model);
  assert.equal(removeNoteTag(model, 0, 'glass', { locked: true }), model);
  assert.equal(serializeNotes(model), '## Sieve\n\nCoarse to fine.\n\n#glass\n');
  // Unlocked: the same calls still work, as the tests above pin down.
  assert.deepEqual(addNoteTags(model, 0, ['petrology']).notes[0].tags, ['glass', 'petrology']);
  assert.deepEqual(removeNoteTag(model, 0, 'glass').notes[0].tags, []);
  // The lock combination the panel gates on: a node lock and a locked group
  // both count as content-locked, exactly as for title/body/type/fields.
  assert.deepEqual([...lockedContentAnchors({ g: { members: ['sieve'], locked: true } }, { sieve: false })], ['sieve']);
  assert.deepEqual([...lockedContentAnchors({}, { sieve: true })], ['sieve']);
  // Static/frozen is the same locked state with a distinct marker.
  assert.deepEqual([...lockedContentAnchors({ g: { members: ['sieve'], locked: 'frozen' } }, { sieve: false })], ['sieve']);
  assert.deepEqual([...lockedContentAnchors({}, { sieve: 'frozen' })], ['sieve']);
});

test('tagRecord counts every tag across the vault index, most-used first', () => {
  const record = tagRecord([
    { path: 'a.md', tags: ['glass', 'Petrology'] },
    { path: 'b.md', tags: ['glass', 'glass'] },
    { path: 'c.md', tags: ['methods'] },
    { path: 'd.md', tags: [], indexed: false },
  ]);
  assert.deepEqual(record, [
    { tag: 'glass', count: 2, veins: ['a.md', 'b.md'] },
    { tag: 'methods', count: 1, veins: ['c.md'] },
    { tag: 'petrology', count: 1, veins: ['a.md'] },
  ]);
});

test('node types default to note and validate on the way in', () => {
  assert.equal(NODE_TYPES[0].id, 'note');
  assert.equal(DEFAULT_NODE_TYPE, 'note');
  assert.deepEqual(
    NODE_TYPES.map((t) => t.id),
    ['note', 'stat', 'skill', 'ability', 'attribute', 'property', 'table', 'rating', 'place', 'person', 'thing', 'prop', 'location', 'scene', 'sound', 'image', 'animation', 'mode', 'actor', 'voiceover', 'dialog', 'line', 'action', 'locale', 'biome', 'perk', 'effect', 'condition'],
  );
  // Every typed node reads at a glance in its own colour; notes stay plain.
  const colors = NODE_TYPES.filter((t) => t.id !== 'note').map((t) => t.color);
  assert.ok(colors.every(Boolean));
  assert.equal(new Set(colors).size, colors.length);
  // And every type has its own icon for the card head.
  const icons = NODE_TYPES.map((t) => t.icon);
  assert.ok(icons.every(Boolean));
  assert.equal(new Set(icons).size, icons.length);
  // Place-like types are prose cards, like notes.
  assert.deepEqual(nodeFields('place'), []);
  assert.deepEqual(nodeFields('person'), []);
  for (const type of ['sound', 'image', 'animation', 'mode', 'prop', 'actor', 'voiceover', 'dialog', 'line', 'action']) {
    assert.deepEqual(nodeFields(type), []);
  }
  assert.deepEqual(nodeFields('biome'), []);
  assert.deepEqual(nodeFields('perk'), []);
  assert.deepEqual(nodeFields('effect'), []);
  assert.deepEqual(nodeFields('condition'), []);
  assert.equal(nodeType('STAT').id, 'stat');
  assert.equal(nodeType('nope'), null);
  assert.equal(nodeTypeOf({}, 'a').id, 'note');
  assert.equal(nodeTypeOf({ a: 'nope' }, 'a').id, 'note');
  let types = setNodeType({}, 'a', 'skill');
  assert.equal(types.a, 'skill');
  types = setNodeType(types, 'a', 'ability');
  assert.equal(types.a, 'ability');
  assert.equal(setNodeType(types, 'a', 'nope'), types);
  // A deleted card's type is cleared, not left on a dead anchor; nothing to
  // clear answers with the same record.
  assert.deepEqual(setNodeType({ a: 'skill', b: 'stat' }, 'a', null), { b: 'stat' });
  assert.deepEqual(setNodeType({ a: 'skill' }, 'a', ''), {});
  assert.equal(setNodeType({ b: 'stat' }, 'a', null).a, undefined);
});

test('non-note types take structured fields; notes take none', () => {
  assert.deepEqual(nodeFields('note'), []);
  assert.deepEqual(nodeFields('nope'), []);
  assert.deepEqual(nodeFields('stat').map((f) => f.id), ['value']);
  assert.deepEqual(nodeFields('skill').map((f) => f.id), ['level']);
  assert.deepEqual(nodeFields('ability').map((f) => f.id), ['min', 'max']);
  assert.deepEqual(nodeFields('rating').map((f) => f.id), ['value']);
  assert.equal(nodeFields('rating')[0].kind, 'number');
  assert.deepEqual(
    { min: nodeFields('skill')[0].min, max: nodeFields('skill')[0].max, step: nodeFields('skill')[0].step },
    { min: 0, max: 10, step: 1 },
  );
  assert.deepEqual(nodeFields('attribute').map((f) => f.id), ['key', 'value', 'unit']);
  assert.deepEqual(nodeFields('property').map((f) => f.id), ['key', 'value']);
  assert.deepEqual(nodeFields('table').map((f) => f.id), ['table']);
  assert.equal(nodeFields('table')[0].kind, 'table');
  let fields = setNodeField({}, 'stat', 'a', 'value', '42');
  assert.equal(nodeFieldOf(fields, 'a', 'value'), '42');
  fields = setNodeField(fields, 'attribute', 'a', 'key', 'temper');
  assert.equal(nodeFieldOf(fields, 'a', 'key'), 'temper');
  assert.equal(nodeFieldOf(fields, 'b', 'value'), '');
  // A note's schema is empty, so it can never grow structured data.
  assert.equal(setNodeField(fields, 'note', 'a', 'value', 'x'), fields);
  assert.equal(setNodeField(fields, 'stat', 'a', 'nope', 'x'), fields);
});

test('an attribute is a value and unit pair; units normalise and join the autocomplete', () => {
  let fields = setNodeField({}, 'attribute', 'a', 'value', '1200');
  fields = setNodeField(fields, 'attribute', 'a', 'unit', '  °C  ');
  assert.equal(nodeFieldOf(fields, 'a', 'value'), '1200');
  assert.equal(nodeFieldOf(fields, 'a', 'unit'), '°C');
  // Inner whitespace collapses; property (the other key/value type) has no unit.
  fields = setNodeField(fields, 'attribute', 'a', 'unit', 'tokens  per  day');
  assert.equal(nodeFieldOf(fields, 'a', 'unit'), 'tokens per day');
  assert.equal(setNodeField(fields, 'property', 'a', 'unit', '°C'), fields);
  assert.deepEqual(nodeFields('attribute').find((f) => f.id === 'unit'), { id: 'unit', label: 'Unit', kind: 'unit' });
  // The predetermined list leads; hand-entered units join it, de-duplicated
  // case-insensitively, across every record handed in.
  const suggestions = unitSuggestions([fields, { b: { unit: 'furlongs' } }, { c: { unit: 'TOKENS PER DAY' } }]);
  assert.deepEqual(suggestions.slice(0, UNIT_SUGGESTIONS.length), UNIT_SUGGESTIONS);
  assert.ok(suggestions.includes('tokens per day'));
  assert.ok(suggestions.includes('furlongs'));
  assert.equal(suggestions.filter((u) => u.toLowerCase() === 'tokens per day').length, 1);
  assert.equal(normalizeUnit('  kg  '), 'kg');
  assert.equal(normalizeUnit(''), '');
});

test('hand-typed units stay offered after their field is cleared or card deleted', () => {
  let fields = setNodeField({}, 'attribute', 'a', 'unit', '  furlongs  per  day ');
  let learned = rememberUnit([], nodeFieldOf(fields, 'a', 'unit'));
  assert.deepEqual(learned, ['furlongs per day']);
  assert.ok(unitSuggestions(fields, learned).includes('furlongs per day'));

  // Clearing the unit removes it from the stored fields, but not from the
  // vocabulary that feeds the autocomplete.
  fields = setNodeField(fields, 'attribute', 'a', 'unit', '');
  assert.equal(nodeFieldOf(fields, 'a', 'unit'), '');
  assert.ok(unitSuggestions(fields, learned).includes('furlongs per day'));

  // Deleting the card removes its fields record entirely; the suggestion stays.
  delete fields.a;
  assert.ok(unitSuggestions(fields, learned).includes('furlongs per day'));

  // Learned units lead the non-predetermined suggestions, newest first, and
  // de-duplicate case-insensitively against both learned and stored values.
  learned = rememberUnit(learned, 'Tokens');
  learned = rememberUnit(learned, 'tokens');
  const suggestions = unitSuggestions({ b: { unit: 'FURLONGS PER DAY' } }, learned);
  assert.deepEqual(suggestions.slice(UNIT_SUGGESTIONS.length, UNIT_SUGGESTIONS.length + 2), ['tokens', 'furlongs per day']);
  assert.equal(suggestions.filter((unit) => unit.toLowerCase() === 'tokens').length, 1);
  assert.equal(suggestions.filter((unit) => unit.toLowerCase() === 'furlongs per day').length, 1);

  // An empty input never adds a blank suggestion, and the list is bounded.
  assert.deepEqual(rememberUnit(learned, '   '), learned);
  let many = [];
  for (let i = 0; i <= UNIT_VOCABULARY_LIMIT; i++) many = rememberUnit(many, `unit ${i}`);
  assert.equal(many.length, UNIT_VOCABULARY_LIMIT);
  assert.equal(many[0], `unit ${UNIT_VOCABULARY_LIMIT}`);
});

test('fieldRangeHint renders the declared range for the editor', () => {
  assert.equal(fieldRangeHint(nodeFields('skill')[0]), '0–10');
  assert.equal(fieldRangeHint({ kind: 'number', min: 2 }), '≥ 2');
  assert.equal(fieldRangeHint({ kind: 'number', max: 5 }), '≤ 5');
  assert.equal(fieldRangeHint({ kind: 'number' }), null);
  assert.equal(fieldRangeHint(nodeFields('stat')[0]), null);
  assert.equal(fieldRangeHint(null), null);
});

test('numeric fields clamp to their declared range on the way in', () => {
  let fields = {};
  fields = setNodeField(fields, 'skill', 'a', 'level', '7');
  assert.equal(nodeFieldOf(fields, 'a', 'level'), '7');
  fields = setNodeField(fields, 'skill', 'a', 'level', '12');
  assert.equal(nodeFieldOf(fields, 'a', 'level'), '10');
  fields = setNodeField(fields, 'skill', 'a', 'level', '-3');
  assert.equal(nodeFieldOf(fields, 'a', 'level'), '0');
  // Text fields ignore ranges entirely; a cleared number stays cleared.
  fields = setNodeField(fields, 'stat', 'a', 'value', '99');
  assert.equal(nodeFieldOf(fields, 'a', 'value'), '99');
  fields = setNodeField(fields, 'skill', 'a', 'level', '');
  assert.equal(nodeFieldOf(fields, 'a', 'level'), '');
});

test('an ability keeps its min/max pair ordered, last edit winning', () => {
  let fields = {};
  fields = setNodeField(fields, 'ability', 'a', 'min', '2');
  fields = setNodeField(fields, 'ability', 'a', 'max', '8');
  assert.equal(nodeFieldOf(fields, 'a', 'min'), '2');
  assert.equal(nodeFieldOf(fields, 'a', 'max'), '8');
  // Setting min past max pulls max up with it.
  fields = setNodeField(fields, 'ability', 'a', 'min', '9');
  assert.equal(nodeFieldOf(fields, 'a', 'min'), '9');
  assert.equal(nodeFieldOf(fields, 'a', 'max'), '9');
  // Setting max below min pulls min down with it.
  fields = setNodeField(fields, 'ability', 'a', 'max', '4');
  assert.equal(nodeFieldOf(fields, 'a', 'min'), '4');
  assert.equal(nodeFieldOf(fields, 'a', 'max'), '4');
  // A cleared end leaves the other alone.
  fields = setNodeField(fields, 'ability', 'a', 'min', '');
  assert.equal(nodeFieldOf(fields, 'a', 'max'), '4');
  // The ends are unbounded: an ability can outgrow a 0–10 scale.
  fields = setNodeField(fields, 'ability', 'a', 'min', '250');
  assert.equal(nodeFieldOf(fields, 'a', 'min'), '250');
  assert.equal(nodeFieldOf(fields, 'a', 'max'), '250');
  fields = setNodeField(fields, 'ability', 'a', 'max', '-12');
  assert.equal(nodeFieldOf(fields, 'a', 'min'), '-12');
  assert.equal(nodeFieldOf(fields, 'a', 'max'), '-12');
  assert.equal(fieldRangeHint(nodeFields('ability')[0]), null);
});

test('table grids normalize, serialize and respect their limits', () => {
  const blank = blankTable();
  assert.equal(blank.columns.length, 3);
  assert.equal(blank.rows.length, 3);
  assert.deepEqual(blank.rows[0], ['', '', '']);

  const parsed = normalizeTable(JSON.stringify({
    columns: ['Item', 'Qty', 'Notes', 'Extra'],
    rows: [['Basalt', '3'], ['Obsidian', '5', 'Glassy', 'x']],
  }));
  assert.deepEqual(parsed.columns, ['Item', 'Qty', 'Notes', 'Extra']);
  assert.deepEqual(parsed.rows, [
    ['Basalt', '3', '', ''],
    ['Obsidian', '5', 'Glassy', 'x'],
  ]);

  const wide = normalizeTable({
    columns: Array.from({ length: 12 }, (_, index) => `c${index}`),
    rows: Array.from({ length: 60 }, () => Array.from({ length: 12 }, () => 'x')),
  });
  assert.equal(wide.columns.length, TABLE_MAX_COLUMNS);
  assert.equal(wide.rows.length, TABLE_MAX_ROWS);
  assert.equal(wide.rows[0].length, TABLE_MAX_COLUMNS);

  const clipped = normalizeTable({ columns: ['A'], rows: [['x'.repeat(TABLE_CELL_MAX_LENGTH + 20)]] });
  assert.equal(clipped.rows[0][0].length, TABLE_CELL_MAX_LENGTH);
  assert.equal(normalizeTable('not json').columns.length, 3);
  assert.equal(normalizeTable(null).rows.length, 3);

  let fields = setNodeField({}, 'table', 'a', 'table', {
    columns: ['Item', 'Qty'],
    rows: [['Basalt', '3']],
  });
  const stored = nodeFieldOf(fields, 'a', 'table');
  assert.equal(typeof stored, 'string');
  assert.deepEqual(normalizeTable(stored), {
    columns: ['Item', 'Qty'],
    rows: [['Basalt', '3']],
    align: ['default', 'default'],
  });
  assert.equal(tableText(stored), 'Item Qty Basalt 3');
  assert.equal(tableSummary(stored), 'Item, Qty · 1 row');
  assert.equal(tableSummary(serializeTable(blankTable({ columns: 2, rows: 0 }))), 'Column 1, Column 2 · 0 rows');
  assert.equal(setNodeField(fields, 'note', 'a', 'table', '{}'), fields);
});

test('markdown tables import their column headings, rows and caption', () => {
  const source = [
    'The three panes, at a glance.',
    '',
    '| Pane | What it does |',
    '| :--- | ---: |',
    '| Left | Vault tree |',
    '| Centre | Rendered vein |',
    '| Right | Concept graph |',
    '',
    'Everything below is a live document.',
  ].join('\n');

  assert.deepEqual(splitMarkdownTableRow('| A | B \\| C | `x|y` | [[Target|label]] |'), [
    'A', 'B | C', '`x|y`', '[[Target|label]]',
  ]);
  assert.equal(splitMarkdownTableRow('not a row'), null);

  const hit = markdownTableAt(source);
  assert.ok(hit);
  assert.deepEqual(hit.table.columns, ['Pane', 'What it does']);
  assert.deepEqual(hit.table.rows, [
    ['Left', 'Vault tree'],
    ['Centre', 'Rendered vein'],
    ['Right', 'Concept graph'],
  ]);
  assert.equal(markdownTableOnly(source), false);
  assert.equal(markdownTableOnly('\n| A | B |\n| --- | --- |\n| 1 | 2 |\n'), true);
  assert.deepEqual(tableFromMarkdown('no table here'), null);
  assert.deepEqual(tableFromMarkdown(source), hit.table);
  assert.equal(tableCaptionOf(source), 'The three panes, at a glance.\n\nEverything below is a live document.');
  assert.equal(tableCaptionOf('| A |\n| --- |'), '');

  // A caption edit rewrites only the prose outside the table.
  const captured = replaceTableCaption(source, 'A caption with **markdown**.');
  assert.ok(captured.startsWith('A caption with **markdown**.'));
  assert.ok(captured.includes('| Pane | What it does |'));
  assert.ok(!captured.includes('The three panes, at a glance.'));
  assert.ok(!captured.includes('Everything below is a live document.'));
  assert.equal(tableCaptionOf(captured), 'A caption with **markdown**.');

  // Leaving Table mode writes the edited grid back, preserving its caption.
  const edited = normalizeTable({ columns: ['Pane', 'Role'], rows: [['Left', 'Tree']] });
  const synced = syncTableMarkdown(captured, edited);
  assert.ok(synced.startsWith('A caption with **markdown**.'));
  assert.ok(synced.includes('| Pane | Role |'));
  assert.ok(synced.includes('| Left | Tree |'));
  assert.ok(!synced.includes('| Centre | Rendered vein |'));
  assert.deepEqual(tableFromMarkdown(synced), edited);

  // Serialising puts the column headings on the header row and escapes cells.
  assert.equal(markdownFromTable({ columns: ['A', 'B'], rows: [['x|y', 'z']] }), [
    '| A | B |',
    '| --- | --- |',
    '| x\\|y | z |',
  ].join('\n'));
  assert.equal(markdownTableOnly('```\n| A |\n| --- |\n```'), false);
});

test('markdown is canonical for every table in a section', () => {
  const source = [
    'Before.',
    '',
    '| One | Two |',
    '| :--- | ---: |',
    '| a | b |',
    '',
    'Between.',
    '',
    '| Three |',
    '| :---: |',
    '| c |',
    '',
    'After.',
  ].join('\n');

  const hits = markdownTables(source);
  assert.equal(hits.length, 2);
  assert.deepEqual(hits.map((hit) => hit.table.align), [
    ['left', 'right'],
    ['center'],
  ]);
  assert.deepEqual(tableFromMarkdown(source, 1).rows, [['c']]);

  // Editing table two leaves table one, its caption and the prose around both alone.
  const second = normalizeTable({ columns: ['Third'], rows: [['changed']], align: ['center'] });
  const synced = syncTableMarkdown(source, second, 1);
  assert.equal(markdownTables(synced).length, 2);
  assert.deepEqual(tableFromMarkdown(synced, 0).rows, [['a', 'b']]);
  assert.deepEqual(tableFromMarkdown(synced, 1), second);
  assert.ok(synced.includes('Before.'));
  assert.ok(synced.includes('Between.'));
  assert.ok(synced.includes('After.'));

  // There is no single safe caption to edit in a multi-table section.
  assert.equal(tableCaptionOf(source), '');
  assert.equal(replaceTableCaption(source, 'Nope'), source);
});

test('table alignment is read from and written into the delimiter row', () => {
  const table = normalizeTable({
    columns: ['A', 'B', 'C', 'D'],
    rows: [['1', '2', '3', '4']],
    align: ['left', 'center', 'right', 'default'],
  });
  assert.deepEqual(table.align, ['left', 'center', 'right', 'default']);
  assert.equal(markdownFromTable(table).split('\n')[1], '| :--- | :---: | ---: | --- |');
  assert.deepEqual(tableFromMarkdown(markdownFromTable(table)).align, table.align);
  assert.deepEqual(setTableColumnAlign(table, 1, 'right').align, ['left', 'right', 'right', 'default']);
  assert.equal(TABLE_ALIGNMENTS.includes('center'), true);
  assert.deepEqual(normalizeTable({ columns: ['A'], rows: [], align: ['bogus'] }).align, ['default']);
});

test('TSV and CSV paste fills and grows a table from one cell', () => {
  assert.deepEqual(parseTablePaste('a\tb\nc\td\n'), [['a', 'b'], ['c', 'd']]);
  assert.deepEqual(parseTablePaste('"a,b","say ""hi"""\r\nc,d'), [['a,b', 'say "hi"'], ['c', 'd']]);
  assert.deepEqual(parseTablePaste('one'), [['one']]);

  const base = normalizeTable({ columns: ['A'], rows: [['old']] });
  const pasted = pasteTableData(base, [['x', 'y'], ['z', 'w']], { row: 1, column: 0 });
  assert.deepEqual(pasted.columns, ['A', '']);
  assert.deepEqual(pasted.rows, [['old', ''], ['x', 'y'], ['z', 'w']]);
  assert.deepEqual(pasted.align, ['default', 'default']);
});

test('row moving and table views preserve source order', () => {
  const table = normalizeTable({ columns: ['Name', 'Qty'], rows: [['Basalt', '10'], ['Obsidian', '2'], ['Quartz', '30']] });
  assert.deepEqual(moveTableRow(table, 2, 0).rows, [['Quartz', '30'], ['Basalt', '10'], ['Obsidian', '2']]);
  assert.deepEqual(tableRowOrder(table, { query: 'as' }), [0]);
  assert.deepEqual(tableRowOrder(table, { sortColumn: 1, sortDirection: 'asc' }), [1, 0, 2]);
  assert.deepEqual(tableRowOrder(table, { sortColumn: 1, sortDirection: 'desc' }), [2, 0, 1]);
  assert.deepEqual(tableRowOrder(table, { query: 'zzz' }), []);
  assert.deepEqual(moveTableRow(table, 9, 0), table);
});

test('retiring one field leaves the rest of a node’s fields intact', () => {
  const fields = { a: { value: '42', table: '{}' }, b: { table: '{}' } };
  const next = dropNodeField(fields, 'a', 'table');
  assert.deepEqual(next, { a: { value: '42' }, b: { table: '{}' } });
  assert.deepEqual(dropNodeField(next, 'b', 'table'), { a: { value: '42' } });
  assert.equal(dropNodeField(fields, 'missing', 'table'), fields);
});

test('canvas snapshots carry and prune table prose for table undo', () => {
  const snap = canvasSnapshot({ tables: { a: '| A |\n| --- |' }, positions: { a: { x: 1, y: 2 } } });
  const restored = restoreSnapshot(snap, new Set(['a']), {});
  assert.deepEqual(restored.tables, { a: '| A |\n| --- |' });
  const pruned = restoreSnapshot(snap, new Set(), {});
  assert.deepEqual(pruned.tables, {});
  assert.equal(JSON.parse(snap).tables.a, '| A |\n| --- |');
});

test('relationOf defaults to Associate and reads what was asserted', () => {
  assert.equal(relationOf({}, 'a', 'b').id, 'associate');
  assert.equal(relationOf({ 'a->b': 'controls' }, 'a', 'b').id, 'controls');
  assert.equal(relationOf({ 'a->b': 'nope' }, 'a', 'b').id, 'associate');
});

test('noteStats counts the non-note types', () => {
  const model = parseNotes('# A\n\nOne.\n## B\n\nTwo.\n');
  const stats = noteStats(model, { b: 'stat', a: 'note' });
  assert.deepEqual(stats.types, { stat: 1 });
  assert.deepEqual(noteStats(model).types, {});
});

test('zoomViewAt keeps the canvas point under the pointer fixed', () => {
  const view = { x: -100, y: -50, s: 1 };
  const next = zoomViewAt(view, 200, 150, 2);
  assert.equal(next.s, 2);
  // The canvas point at (300, 200) was under the pointer; it still is.
  assert.equal(next.x + 2 * 300, 200);
  assert.equal(next.y + 2 * 200, 150);
  assert.equal(zoomViewAt(view, 200, 150, 100).s, ZOOM_MAX);
  assert.equal(zoomViewAt(view, 200, 150, 0.0000001).s, ZOOM_MIN);
});

test('a two-finger pan ignores small spread changes until the pinch is intentional', () => {
  // The harness saw a pan drift 4% (1.5 → 1.56 in scale); that stays a pan.
  assert.equal(pinchZoomStarted(200, 208), false);
  assert.equal(pinchZoomStarted(200, 192), false);
  assert.equal(pinchZoomStarted(200, 210), true);
  assert.equal(pinchZoomStarted(200, 190), true);
  // The 10px floor keeps a short two-finger span from zooming on noise.
  assert.equal(pinchZoomStarted(100, 109), false);
  assert.equal(pinchZoomStarted(100, 110), true);
  // A wide span gets the same 5% threshold, not 10px.
  assert.equal(pinchZoomStarted(400, 419), false);
  assert.equal(pinchZoomStarted(400, 420), true);
});

test('snapZoomView makes 100% a detent when a wheel step crosses it', () => {
  const view = { x: -100, y: -50, s: 1.2 };
  const out = snapZoomView(view, 200, 150, Math.exp(-0.2));
  assert.equal(out.s, 1);
  // The canvas point under the pointer does not move when the snap lands.
  const point = { x: (200 - view.x) / view.s, y: (150 - view.y) / view.s };
  assert.ok(Math.abs(out.x + point.x - 200) < 1e-9);
  assert.ok(Math.abs(out.y + point.y - 150) < 1e-9);
  assert.equal(snapZoomView({ ...view, s: 0.9 }, 200, 150, Math.exp(0.2)).s, 1);
  assert.equal(snapZoomView({ ...view, s: 0.95 }, 200, 150, Math.exp(0.2)).s, 1);
});

test('snapZoomView leaves 100 and far crossings untouched', () => {
  // Starting exactly at 100%, the next step must be able to leave in either
  // direction rather than being caught by the detent.
  assert.equal(snapZoomView({ x: 0, y: 0, s: 1 }, 0, 0, Math.exp(-0.2)).s, Math.exp(-0.2));
  assert.equal(snapZoomView({ x: 0, y: 0, s: 1 }, 0, 0, Math.exp(0.2)).s, Math.exp(0.2));
  // A fling that crosses 100% but lands far past it is not dragged back.
  assert.equal(snapZoomView({ x: 0, y: 0, s: 1.2 }, 0, 0, 0.5).s, 0.6);
  assert.equal(snapZoomView({ x: 0, y: 0, s: 0.25 }, 0, 0, Math.exp(2)).s, Math.exp(2) * 0.25);
});

test('zoom labels round the way the badge prints them', () => {
  assert.equal(zoomPercent(1), 100);
  assert.equal(zoomLabel(1), '100%');
  assert.equal(zoomLabel(0.55), '55%');
  assert.equal(zoomLabel(0.5), '50%');
  assert.equal(zoomLabel(0.0749), '7.49%');
  assert.equal(zoomLabel(0.0001), '0.01%');
  // A wheel step targeting 12.5% lands a few millionths high; the badge must
  // still read 12.5%, because that label is what the icon mode is read from.
  assert.equal(zoomLabel(0.12500006666670221), '12.5%');
  assert.equal(zoomMode(0.12500006666670221).icon, true);
});

test('zoomMode switches every handoff at the percentage its badge shows', () => {
  assert.deepEqual(
    [ZOOM_DETAIL, ZOOM_FORGE, ZOOM_ANNOTATION, ZOOM_SUMMARY, ZOOM_COMPACT, ZOOM_ICON],
    [0.75, 0.65, 0.62, 0.55, 0.25, 0.125],
  );

  // 75%: the cards are editable at the boundary and an object map just below.
  const detail = zoomMode(0.75);
  assert.equal(detail.label, '75%');
  assert.equal(detail.detail, true);
  assert.equal(detail.overview, false);
  assert.equal(zoomMode(0.7494).label, '74.9%');
  assert.equal(zoomMode(0.7494).overview, true);

  // 65%: the port stays in the card head at the boundary, and a badge that
  // still prints 65.0% belongs to that side too.
  assert.equal(zoomMode(0.65).forge, false);
  assert.equal(zoomMode(0.6499).label, '65%');
  assert.equal(zoomMode(0.6499).forge, false);
  assert.equal(zoomMode(0.6494).label, '64.9%');
  assert.equal(zoomMode(0.6494).forge, true);

  // 62%: annotations stay editable at the boundary, drag as one surface below.
  assert.equal(zoomMode(0.62).annotationDrag, false);
  assert.equal(zoomMode(0.6199).annotationDrag, false);
  assert.equal(zoomMode(0.6194).label, '61.9%');
  assert.equal(zoomMode(0.6194).annotationDrag, true);

  // 55%: full cards at the boundary, screen-readable summaries below.
  assert.equal(zoomMode(0.55).semantic, false);
  assert.equal(zoomMode(0.5499).semantic, false);
  assert.equal(zoomMode(0.5494).label, '54.9%');
  assert.equal(zoomMode(0.5494).semantic, true);

  // 25%: summaries hold their screen size at the boundary, shrink below.
  assert.equal(zoomMode(0.25).compact, false);
  assert.equal(zoomMode(0.2499).compact, false);
  assert.equal(zoomMode(0.2494).label, '24.9%');
  assert.equal(zoomMode(0.2494).compact, true);

  // 12.5%: icon zoom starts at the boundary and every displayed 12.5%.
  assert.equal(zoomMode(0.1256).label, '12.6%');
  assert.equal(zoomMode(0.1256).icon, false);
  assert.equal(zoomMode(0.1254).label, '12.5%');
  assert.equal(zoomMode(0.1254).icon, true);
  assert.equal(zoomMode(0.125).icon, true);
  assert.equal(zoomMode(0.12).icon, true);

  // The continuous sizes share those thresholds.
  assert.equal(zoomMode(0.25).semanticShrink, 1);
  assert.equal(zoomMode(0.2).semanticShrink, 0.8);
  assert.equal(zoomMode(0.125).semanticShrink, 0.5);
  assert.equal(zoomMode(0.05).semanticShrink, 0.5);
  assert.equal(zoomMode(0.125).iconFont, 18);
  assert.equal(zoomMode(0.05).iconFont, 7.2);
});

test('zoomMode supplies the stage classes the modes map to', () => {
  const classesOf = (mode) => Object.entries(mode.classes).filter(([, on]) => on).map(([name]) => name);
  assert.deepEqual(classesOf(zoomMode(1)), []);
  assert.deepEqual(classesOf(zoomMode(0.75)), []);
  assert.deepEqual(classesOf(zoomMode(0.7)), ['is-zoomed-out']);
  assert.deepEqual(classesOf(zoomMode(0.6)), ['is-zoomed-out', 'is-forge-zoom', 'is-annotation-drag']);
  assert.deepEqual(
    classesOf(zoomMode(0.2)),
    ['is-zoomed-out', 'is-forge-zoom', 'is-annotation-drag', 'is-semantic-zoom'],
  );
  assert.deepEqual(
    classesOf(zoomMode(0.125)),
    ['is-zoomed-out', 'is-forge-zoom', 'is-annotation-drag', 'is-semantic-zoom', 'is-icon-zoom'],
  );

  // Applying a mode clears classes left by an earlier one — the stale-class
  // case that made a zoomed-in canvas keep its icon face.
  const classes = new Set(['is-icon-zoom', 'is-semantic-zoom', 'is-forge-zoom']);
  const classList = {
    contains: (name) => classes.has(name),
    toggle: (name, force) => (force ? classes.add(name) : classes.delete(name)),
  };
  assert.equal(applyZoomClasses(classList, zoomMode(1)).scale, 1);
  assert.equal(classes.size, 0);
  applyZoomClasses(classList, zoomMode(0.6));
  assert.deepEqual([...classes].sort(), ['is-annotation-drag', 'is-forge-zoom', 'is-zoomed-out']);
});

test('a marquee covers a group only when it takes every card in it', () => {
  const groups = {
    a: { id: 'a', members: ['one', 'two'] },
    b: { id: 'b', members: ['three'], children: ['a'] },
    c: { id: 'c', members: [], children: ['b'] },
  };
  // One card of two is a partial pick: the box is not covered.
  assert.deepEqual(coveredGroups(groups, ['one']), []);
  assert.deepEqual(coveredGroups(groups, ['one', 'two']), ['a']);
  // Covering a nested group's members covers its parent too, and a wrapper
  // that holds only children counts once everything under it is picked.
  assert.deepEqual(coveredGroups(groups, new Set(['one', 'two', 'three'])), ['a', 'b', 'c']);
  assert.deepEqual(coveredGroups(groups, ['one', 'two', 'three']), ['a', 'b', 'c']);
  // A group with no cards of its own and no cards under it has nothing to cover.
  assert.deepEqual(coveredGroups(groups, []), []);
  assert.deepEqual(coveredGroups({ empty: { id: 'empty', members: [] } }, ['one']), []);
  assert.deepEqual(coveredGroups({}, ['one']), []);
});

test('tightestGroup picks the deepest group that holds the whole selection', () => {
  const groups = {
    outer: { id: 'outer', members: ['one'], children: ['inner'] },
    inner: { id: 'inner', members: ['two', 'three'], children: ['leaf'] },
    leaf: { id: 'leaf', members: ['four', 'five'] },
    side: { id: 'side', members: ['six', 'seven'] },
  };
  assert.equal(tightestGroup(groups, ['four']).id, 'leaf');
  assert.equal(tightestGroup(groups, ['four', 'five']).id, 'leaf');
  assert.equal(tightestGroup(groups, ['two', 'four']).id, 'inner');
  assert.equal(tightestGroup(groups, ['one', 'two']).id, 'outer');
  assert.equal(tightestGroup(groups, ['six']).id, 'side');
  assert.equal(tightestGroup(groups, ['four', 'six']), null);
  assert.equal(tightestGroup(groups, []), null);
  assert.equal(tightestGroup({}, ['one']), null);
  // A wrapper that holds only a child has the same cards as that child; the
  // nested group is still the tighter fit.
  const wrapper = {
    outer: { id: 'outer', members: [], children: ['inner'] },
    inner: { id: 'inner', members: ['one', 'two'] },
  };
  assert.equal(tightestGroup(wrapper, ['one']).id, 'inner');
  assert.equal(tightestGroup(wrapper, ['one', 'two']).id, 'inner');
});

test('readingOrder walks the canvas rows before its columns', () => {
  const items = [
    { key: 'c', x: 40, y: 260 },
    { key: 'a', x: 40, y: 40 },
    { key: 'b', x: 420, y: 48 },
    { key: 'd', x: 420, y: 268 },
    { key: 'e', x: 40, y: 520 },
  ];
  assert.deepEqual(readingOrder(items), ['a', 'b', 'c', 'd', 'e']);

  // A row is a band, not a pixel line: the left card sits 60px lower and
  // still comes first because it is left of the other.
  assert.deepEqual(
    readingOrder([{ key: 'right', x: 400, y: 10 }, { key: 'left', x: 20, y: 70 }]),
    ['left', 'right'],
  );

  // A row far enough down starts a new band, even when it starts to the left.
  assert.deepEqual(
    readingOrder([{ key: 'right', x: 400, y: 10 }, { key: 'left', x: 20, y: 200 }]),
    ['right', 'left'],
  );

  assert.deepEqual(readingOrder([]), []);
  assert.deepEqual(readingOrder([{ key: 'x', x: NaN, y: 0 }, { key: 'y', x: 0, y: 0 }]), ['y']);
});

test('the navigator names the drawing mode at every handoff', () => {
  assert.equal(navigatorModeLabel(zoomMode(1)), 'Detail');
  assert.equal(navigatorModeLabel(zoomMode(0.8)), 'Detail');
  assert.equal(navigatorModeLabel(zoomMode(0.6)), 'Overview');
  assert.equal(navigatorModeLabel(zoomMode(0.5)), 'Summary');
  assert.equal(navigatorModeLabel(zoomMode(0.2)), 'Map');
  assert.equal(navigatorModeLabel(zoomMode(0.12)), 'Icons');
  assert.equal(navigatorModeLabel(zoomMode(0)), 'No scale');
});

test('the navigator fits the canvas into its box and frames the viewport', () => {
  // A 1000×500 canvas in a 200×100 box with 10 padding: the height is the
  // tighter axis, so the scale is 0.16 and the map is centred with one scale.
  const map = navigatorMap({ minX: 0, minY: 0, maxX: 1000, maxY: 500 }, 200, 100, 10);
  assert.equal(map.scale, 0.16);
  const corner = navigatorProject(map, { x: 0, y: 0, width: 500, height: 250 });
  assert.deepEqual(corner, { x: 20, y: 10, width: 80, height: 40 });
  const bottomRight = navigatorProject(map, { x: 500, y: 250, width: 500, height: 250 });
  assert.equal(bottomRight.x + bottomRight.width, 180);
  assert.equal(bottomRight.y + bottomRight.height, 90);

  // A stage showing the top-left quarter draws that quarter on the map.
  const stage = 500;
  const topLeft = navigatorViewport(map, { x: 0, y: 0, s: 1 }, stage, 400, 200, 100);
  assert.deepEqual(topLeft, { x: 20, y: 10, width: 80, height: 64 });

  // Panned far right, the rectangle is clipped to the map instead of drawing
  // outside it.
  const panned = navigatorViewport(map, { x: -1000, y: -100, s: 1 }, stage, 400, 200, 100);
  assert.equal(panned.x, 180);
  assert.equal(panned.width, 20);
  assert.equal(panned.y, 26);

  // Zoomed out past the content, the rectangle spans the whole map.
  const wide = navigatorViewport(map, { x: 100, y: 50, s: 0.2 }, stage, 400, 200, 100);
  assert.deepEqual(wide, { x: 0, y: 0, width: 200, height: 100 });

  // Nothing to fit, or no view, yields nothing to draw.
  assert.equal(navigatorMap(null, 200, 100), null);
  assert.equal(navigatorMap({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }, 200, 100), null);
  assert.equal(navigatorViewport(map, null, 500, 400, 200, 100), null);
  assert.equal(navigatorViewport(map, { x: 0, y: 0, s: 0 }, 500, 400, 200, 100), null);

  // A point in the map converts back to the canvas, the inverse of project.
  assert.deepEqual(navigatorWorldPoint(map, 20, 10), { x: 0, y: 0 });
  assert.deepEqual(navigatorWorldPoint(map, 100, 50), { x: 500, y: 250 });
  const roundTrip = navigatorProject(map, { x: 320, y: 160, width: 0, height: 0 });
  assert.deepEqual(navigatorWorldPoint(map, roundTrip.x, roundTrip.y), { x: 320, y: 160 });
  assert.equal(navigatorWorldPoint(null, 20, 10), null);
  assert.equal(navigatorWorldPoint(map, NaN, 10), null);
});

test('forge handoff keeps the boundary port and toggles only its class', () => {
  assert.equal(FORGE_ZOOM, 0.65);
  assert.equal(isForgeZoom(0.65), false);
  assert.equal(isForgeZoom(0.6501), false);
  assert.equal(isForgeZoom(0.6494), true);

  const classes = new Set();
  const classList = {
    contains: (name) => classes.has(name),
    toggle: (name, force) => (force ? classes.add(name) : classes.delete(name)),
  };
  assert.equal(syncForgeZoomClass(classList, 0.65), false);
  assert.equal(classes.has('is-forge-zoom'), false);
  assert.equal(syncForgeZoomClass(classList, 0.6), true);
  assert.equal(classes.has('is-forge-zoom'), true);
  // Crossing back up at the boundary clears it, and a stale class is corrected.
  assert.equal(syncForgeZoomClass(classList, 0.65), false);
  assert.equal(classes.has('is-forge-zoom'), false);
  classes.add('is-forge-zoom');
  assert.equal(syncForgeZoomClass(classList, 0.7), false);
  assert.equal(classes.has('is-forge-zoom'), false);
});

test('icon zoom covers every displayed 12.5%', () => {
  assert.equal(ICON_ZOOM, 0.125);
  assert.equal(isIconZoom(0.12500006666670221), true);
  assert.equal(isIconZoom(0.125), true);
  assert.equal(isIconZoom(0.12), true);
  assert.equal(isIconZoom(0.1254), true);
  assert.equal(isIconZoom(0.1256), false);
  assert.equal(isIconZoom(0.13), false);
});

test('rectsOverlap leaves touching edges clear', () => {
  const card = { x: 10, y: 20, width: 100, height: 80 };
  assert.equal(rectsOverlap(card, { x: 110, y: 20, width: 100, height: 80 }), false);
  assert.equal(rectsOverlap(card, { x: 109, y: 20, width: 100, height: 80 }), true);
  assert.equal(rectsOverlap(card, { x: 10, y: 100, width: 100, height: 80 }), false);
});

test('resolveOverlaps moves a covered card clear with breathing room', () => {
  const fixed = { key: 'fixed', x: 100, y: 100, width: 300, height: 200 };
  const moving = { key: 'moving', x: 120, y: 120, width: 300, height: 200 };
  const result = resolveOverlaps([moving], [fixed, moving], { gap: 8, minX: 0, minY: 0 });
  assert.ok(result.moved.has('moving'));
  assert.equal(result.unresolved.size, 0);
  const at = result.positions.get('moving');
  const placed = { ...moving, ...at };
  assert.equal(rectsOverlap(placed, fixed), false);
  assert.ok(
    placed.x + placed.width + 8 <= fixed.x
      || fixed.x + fixed.width + 8 <= placed.x
      || placed.y + placed.height + 8 <= fixed.y
      || fixed.y + fixed.height + 8 <= placed.y,
  );
});

test('resolveOverlaps clears a pile and leaves distant cards alone', () => {
  const a = { key: 'a', x: 0, y: 0, width: 100, height: 100 };
  const b = { key: 'b', x: 20, y: 20, width: 100, height: 100 };
  const distant = { key: 'distant', x: 500, y: 0, width: 100, height: 100 };
  const result = resolveOverlaps([a, b], [a, b, distant], { gap: 0, minX: 0, minY: 0 });
  assert.ok(result.moved.size >= 1);
  const placedA = { ...a, ...result.positions.get('a') };
  const placedB = { ...b, ...result.positions.get('b') };
  assert.equal(rectsOverlap(placedA, placedB), false);
  assert.equal(result.moved.has('distant'), false);
});

test('resolveOverlaps does not move a card that is merely near another', () => {
  const fixed = { key: 'fixed', x: 0, y: 0, width: 100, height: 100 };
  const near = { key: 'near', x: 108, y: 0, width: 100, height: 100 };
  const result = resolveOverlaps([near], [fixed], { gap: 20, minX: 0, minY: 0 });
  assert.equal(result.moved.size, 0);
  assert.deepEqual(result.positions.get('near'), { x: 108, y: 0 });
});

const RESIZE_START = { x: 100, y: 100, width: 200, height: 150 };

/** The resized card's box at a dragged corner; only width and height move. */
const atCorner = (width, height = RESIZE_START.height) => ({ ...RESIZE_START, width, height });

test('a card beside the resized edge is pushed out and comes back with the corner', () => {
  const cards = [{ key: 'b', x: 300, y: 120, width: 120, height: 80 }];
  // The edge reaches the card and carries it along.
  assert.deepEqual(resizePush({ start: RESIZE_START, next: atCorner(260), cards }).get('b'), { x: 360, y: 120 });
  // Dragged back to the first size, every card is back where it began.
  assert.deepEqual(resizePush({ start: RESIZE_START, next: atCorner(200), cards }).get('b'), { x: 300, y: 120 });
});

test('a card past the growing edge stays put until the edge reaches it', () => {
  const cards = [{ key: 'far', x: 600, y: 120, width: 100, height: 80 }];
  assert.deepEqual(resizePush({ start: RESIZE_START, next: atCorner(260), cards }).get('far'), { x: 600, y: 120 });
  assert.deepEqual(resizePush({ start: RESIZE_START, next: atCorner(560), cards }).get('far'), { x: 660, y: 120 });
});

test('shrinking the card pulls the cards beside it in', () => {
  const cards = [{ key: 'b', x: 300, y: 120, width: 100, height: 80 }];
  // 50px narrower: the card beside the edge closes the same 50px.
  assert.deepEqual(resizePush({ start: RESIZE_START, next: atCorner(150), cards }).get('b'), { x: 250, y: 120 });
});

test('a card that cannot come back in without a collision stays where it was', () => {
  const cards = [
    // A pinned card holds the space the follower would move into.
    { key: 'pinned', x: 700, y: 120, width: 60, height: 80, movable: false },
    { key: 'b', x: 800, y: 120, width: 100, height: 80 },
  ];
  const wide = { x: 100, y: 100, width: 500, height: 150 };
  const out = resizePush({ start: wide, next: { ...wide, width: 400 }, cards });
  assert.deepEqual(out.get('b'), { x: 800, y: 120 });
  // The pinned card never moves and never appears in the result.
  assert.equal(out.get('pinned'), undefined);
});

test('a push travels through the cards it meets', () => {
  const cards = [
    { key: 'b', x: 300, y: 120, width: 100, height: 80 },
    { key: 'c', x: 400, y: 120, width: 100, height: 80 },
  ];
  const out = resizePush({ start: RESIZE_START, next: atCorner(260), cards });
  assert.deepEqual(out.get('b'), { x: 360, y: 120 });
  // The first card's new box reaches the second, which moves on in turn.
  assert.deepEqual(out.get('c'), { x: 460, y: 120 });
});

test('the bottom edge carries the cards below it, and a corner card clears downwards', () => {
  const below = { key: 'below', x: 150, y: 250, width: 100, height: 100 };
  const out = resizePush({ start: RESIZE_START, next: atCorner(200, 200), cards: [below] });
  assert.deepEqual(out.get('below'), { x: 150, y: 300 });

  // Below and to the right of the first box: no edge band reaches it, so it
  // is cleared along the axis that moves it least.
  const corner = { key: 'corner', x: 350, y: 300, width: 100, height: 100 };
  const grown = resizePush({ start: RESIZE_START, next: atCorner(400, 300), cards: [corner] });
  assert.deepEqual(grown.get('corner'), { x: 350, y: 400 });
});

test('cards clear of the resized edges keep their place, overlaps and all', () => {
  const cards = [
    { key: 'left', x: 120, y: 400, width: 100, height: 80 },
    // These two already overlap each other; a resize elsewhere must not tidy them.
    { key: 'pileA', x: 900, y: 120, width: 100, height: 80 },
    { key: 'pileB', x: 950, y: 140, width: 100, height: 80 },
  ];
  const out = resizePush({ start: RESIZE_START, next: atCorner(320), cards });
  for (const key of ['left', 'pileA', 'pileB']) {
    assert.equal(out.get(key).x, cards.find((card) => card.key === key).x);
    assert.equal(out.get(key).y, cards.find((card) => card.key === key).y);
  }
});

test('clampView keeps the canvas covering the viewport, with a slight overpan', () => {
  const canvas = { w: 800, h: 600 };
  const vp = { w: 400, h: 300 };
  // A canvas bigger than the viewport: translate may overshoot each exact
  // edge by PAN_OVERHANG, so wires past the canvas rect stay reachable.
  assert.deepEqual(clampView({ x: 50, y: 50, s: 1 }, 800, 600, 400, 300), { x: 50, y: 50, s: 1 });
  assert.deepEqual(clampView({ x: -9999, y: -9999, s: 1 }, 800, 600, 400, 300), { x: -520, y: -420, s: 1 });
  // Smaller than the viewport (zoomed out): the flush position may be
  // overshot by the same margin on each side.
  assert.deepEqual(clampView({ x: -99, y: -99, s: 1 }, 200, 150, 400, 300), { x: -99, y: -99, s: 1 });
  assert.deepEqual(clampView({ x: 9999, y: 9999, s: 1 }, 200, 150, 400, 300), { x: 320, y: 270, s: 1 });
  // Scale is clamped too.
  assert.equal(clampView({ x: 0, y: 0, s: 99 }, 800, 600, 400, 300).s, ZOOM_MAX);
  assert.equal(clampView({ x: 0, y: 0, s: 0 }, 800, 600, 400, 300).s, ZOOM_MIN);
});

test('a drop changes membership only on a deliberate move', () => {
  // Join: dragged across a group's border from outside it.
  assert.equal(dropMembershipKind({ distance: 40, startGroupId: null, targetId: 'g1' }), 'join');
  assert.equal(dropMembershipKind({ distance: DROP_MIN_PX, startGroupId: null, targetId: 'g1' }), 'join');
  assert.equal(dropMembershipKind({ distance: 120, startGroupId: null, targetId: 'g1' }), 'join');
  assert.equal(dropMembershipKind({ distance: 5, startGroupId: null, targetId: 'g1' }), null);
  // Leave: dragged out of the group it started the drag in.
  assert.equal(dropMembershipKind({ distance: 40, startGroupId: 'g1', targetId: null }), 'leave');
  assert.equal(dropMembershipKind({ distance: 5, startGroupId: 'g1', targetId: null }), null);
  // Stay: still inside the group it started in, however far it moved.
  assert.equal(dropMembershipKind({ distance: 40, startGroupId: 'g1', targetId: 'g1' }), null);
  assert.equal(dropMembershipKind({ distance: 3, startGroupId: 'g1', targetId: 'g1' }), null);
  // Moving between two groups counts as a join of the new one.
  assert.equal(dropMembershipKind({ distance: 60, startGroupId: 'g1', targetId: 'g2' }), 'join');
  // Ungrouped and dropped on empty canvas, or not moved at all.
  assert.equal(dropMembershipKind({ distance: 60, startGroupId: null, targetId: null }), null);
  assert.equal(dropMembershipKind({ distance: NaN, startGroupId: null, targetId: 'g1' }), null);
  assert.equal(dropMembershipKind({ distance: undefined, startGroupId: null, targetId: 'g1' }), null);
});

test('anchorOfView and viewOfAnchor round-trip a left view', () => {
  const view = { x: -863.923, y: -505.375, s: 1.64872 };
  const anchor = anchorOfView(view);
  assert.ok(Math.abs(anchor.x - 523.996) < 0.001);
  assert.ok(Math.abs(anchor.y - 306.525) < 0.001);
  const restored = viewOfAnchor(anchor);
  assert.ok(Math.abs(restored.x - view.x) < 0.001);
  assert.ok(Math.abs(restored.y - view.y) < 0.001);
  assert.equal(restored.s, view.s);
  // Junk in the record falls back to the origin, missing zoom to 1:1.
  assert.equal(viewOfAnchor(null), null);
  assert.equal(viewOfAnchor({ x: 'a', y: 1 }), null);
  assert.deepEqual(viewOfAnchor({ x: 10, y: 20 }), { x: -10, y: -20, s: 1 });
  assert.equal(viewOfAnchor({ x: 0, y: 0, s: 99 }).s, ZOOM_MAX);
});

test('canvasSnapshot carries every canvas slice, node types, fields and colours included', () => {
  const str = canvasSnapshot({
    positions: { a: { x: 10, y: 20 } },
    groups: { g: { members: ['a', 'b'], locked: true } },
    relations: { 'a->b': 'ally' },
    folded: { a: { card: true } },
    types: { a: 'stat', b: 'perk' },
    fields: { a: { min: '5', max: '10' }, b: {} },
    colors: { a: '#ff0000', b: '#00ff00' },
    images: { a: 'data:image/png;base64,AAA' },
    locked: { a: true },
    cardSizes: { a: 'content', b: 'fixed' },
    cardDims: { a: { width: 420, height: 340 } },
    resources: { a: { files: [{ name: 'field.pdf', ref: '.macusanite/node-files/field.pdf', size: 2048 }], urls: [{ label: 'example.com', url: 'https://example.com/' }] } },
    view: { x: 3, y: 4, s: 1.5 },
  });
  const back = JSON.parse(str);
  assert.deepEqual(back.positions, { a: { x: 10, y: 20 } });
  assert.deepEqual(back.groups, { g: { members: ['a', 'b'], locked: true } });
  assert.deepEqual(back.relations, { 'a->b': 'ally' });
  assert.deepEqual(back.folded, { a: { card: true } });
  assert.deepEqual(back.types, { a: 'stat', b: 'perk' });
  assert.deepEqual(back.fields, { a: { min: '5', max: '10' }, b: {} });
  assert.deepEqual(back.colors, { a: '#ff0000', b: '#00ff00' });
  assert.deepEqual(back.images, { a: 'data:image/png;base64,AAA' });
  assert.deepEqual(back.locked, { a: true });
  // Both heights survive: `fixed` is an override of a content-sized vault.
  assert.deepEqual(back.cardSizes, { a: 'content', b: 'fixed' });
  // A dragged box survives beside them, whole pixels and all.
  assert.deepEqual(back.cardDims, { a: { width: 420, height: 340 } });
  assert.deepEqual(back.resources.a.urls, [{ label: 'example.com', url: 'https://example.com/' }]);
  assert.equal(back.resources.a.files[0].ref, '.macusanite/node-files/field.pdf');
  assert.deepEqual(back.view, { x: 3, y: 4, s: 1.5 });
  // Missing slices default, camera included.
  const bare = JSON.parse(canvasSnapshot());
  assert.deepEqual(bare, {
    schema: CANVAS_SCHEMA, positions: {}, groups: {}, relations: {}, bondNotes: {}, folded: {}, types: {}, fields: {}, colors: {}, images: {}, resources: {}, pinned: {}, locked: {},     cardModes: {}, cardSizes: {}, cardDims: {}, stack: [], collapsedGroups: {}, annotations: {}, view: { x: 0, y: 0, s: 1 },
  });
});

test('pruneSnapshotAnchors drops dead anchors, thin groups and their bonds', () => {
  const snap = JSON.parse(canvasSnapshot({
    positions: { a: { x: 1, y: 2 }, gone: { x: 3, y: 4 }, b: { x: 5, y: 6 } },
    groups: {
      main: { members: ['a', 'b', 'gone'] },
      thin: { members: ['a', 'gone'] },
    },
    relations: {
      'a->b': 'ally', 'a->gone': 'foe',
      'a->group:main': 'affects', 'a->group:thin': 'foe',
    },
    collapsedGroups: { main: true, thin: true },
    folded: { gone: { card: true }, a: { links: true } },
    types: { gone: 'stat', a: 'perk' },
    fields: { gone: { min: '1' }, a: { max: '9' } },
    colors: { gone: '#ff0000', a: '#0000ff' },
    images: { gone: 'data:image/png;base64,XXX', a: 'data:image/png;base64,YYY' },
    pinned: { gone: true, a: true },
    locked: { gone: true, a: true },
    annotations: { note: { x: 10, y: 20, text: 'check this later', folded: true }, bad: { x: 'no', y: 0, text: 'junk' } },
  }));
  const pruned = pruneSnapshotAnchors(snap, new Set(['a', 'b']));
  assert.deepEqual(pruned.positions, { a: { x: 1, y: 2 }, b: { x: 5, y: 6 } });
  assert.deepEqual(pruned.folded, { a: { links: true } });
  assert.deepEqual(pruned.types, { a: 'perk' });
  assert.deepEqual(pruned.fields, { a: { max: '9' } });
  assert.deepEqual(pruned.colors, { a: '#0000ff' });
  assert.deepEqual(pruned.images, { a: 'data:image/png;base64,YYY' });
  assert.deepEqual(pruned.pinned, { a: true });
  assert.deepEqual(pruned.locked, { a: true });
  assert.deepEqual(pruned.annotations, { note: { id: 'note', x: 10, y: 20, text: 'check this later', folded: true } });
  // A group left under two cards dissolves with its bonds; one that survives
  // sheds only the dead members.
  assert.deepEqual(Object.keys(pruned.groups), ['main']);
  assert.deepEqual(pruned.groups.main.members, ['a', 'b']);
  assert.deepEqual(pruned.relations, { 'a->b': 'ally', 'a->group:main': 'affects' });
  assert.deepEqual(pruned.collapsedGroups, { main: true });
  // Snapshots written before types, fields and colours existed gain none here.
  const old = JSON.parse(JSON.stringify(snap));
  delete old.types;
  delete old.fields;
  delete old.colors;
  delete old.images;
  delete old.pinned;
  delete old.annotations;
  const repruned = pruneSnapshotAnchors(old, new Set(['a', 'b']));
  assert.equal('types' in repruned, false);
  assert.equal('fields' in repruned, false);
  assert.equal('colors' in repruned, false);
  assert.equal('images' in repruned, false);
  assert.equal('pinned' in repruned, false);
  assert.equal('annotations' in repruned, false);
});

test('snapshots round float drag positions to the persisted integers exactly', () => {
  // A drag ends between pixels, but the record persists whole pixels —
  // so the snapshot, and therefore one undo, must carry the same integer.
  const snap = canvasSnapshot({ positions: { a: { x: 2349.199, y: 412.6 } } });
  const parsed = JSON.parse(snap);
  assert.deepEqual(parsed.positions, { a: { x: 2349, y: 413 } });
  // Undo restores exactly what was saved, not the live float.
  const restored = restoreSnapshot(snap, new Set(['a']), {});
  assert.deepEqual(restored.positions, { a: { x: 2349, y: 413 } });
  // Even a legacy snapshot holding the raw float restores the integer.
  const legacy = JSON.stringify({ positions: { a: { x: 2349.199, y: 412.6 } } });
  assert.deepEqual(restoreSnapshot(legacy, new Set(['a']), {}).positions, { a: { x: 2349, y: 413 } });
});

test('node image references are file paths, with legacy data URLs still recognised', () => {
  assert.equal(NODE_IMAGES_DIR, '.macusanite/node-images');
  assert.equal(nodeImageRef('lens.png'), '.macusanite/node-images/lens.png');
  assert.equal(nodeImageMetaName('.macusanite/node-images/lens.png'), 'node-images/lens.png');
  assert.equal(isInlineImage('data:image/png;base64,AAA'), true);
  assert.equal(nodeImageMetaName('data:image/png;base64,AAA'), null);
  assert.equal(isInlineImage('.macusanite/node-images/lens.png'), false);
});

test('replaced or removed node images are orphaned only once nothing references them', () => {
  const snap = (images) => JSON.stringify({ images });
  const referenced = referencedNodeImageMetaNames({
    images: { b: '.macusanite/node-images/b.png', inline: 'data:image/png;base64,AAA' },
    history: { past: [{ name: 'Set image', snap: snap({ a: '.macusanite/node-images/a.png' }) }], future: [] },
    worlds: {
      'Other.md': {
        images: { c: '.macusanite/node-images/c.png' },
        history: { past: [], future: [{ name: 'redo', snap: snap({ d: '.macusanite/node-images/d.png' }) }] },
      },
    },
  });
  assert.deepEqual([...referenced].sort(), [
    'node-images/a.png', 'node-images/b.png', 'node-images/c.png', 'node-images/d.png',
  ]);
  // a.png is gone from the nodes but an undo snapshot still names it: kept.
  assert.deepEqual(
    orphanedNodeImageMetaNames(['.macusanite/node-images/a.png', '.macusanite/node-images/gone.png', 'data:image/png;base64,AAA'], referenced),
    ['node-images/gone.png'],
  );
  // Once the snapshot is dropped, a.png is an orphan too.
  assert.deepEqual(
    orphanedNodeImageMetaNames(['node-images/a.png'], new Set()),
    ['node-images/a.png'],
  );
  // A file shared by two nodes is never orphaned while one still names it.
  assert.deepEqual(nodeImageMetaNames({ x: '.macusanite/node-images/s.png', y: '.macusanite/node-images/s.png' }), ['node-images/s.png']);
  assert.deepEqual(nodeImageMetaNamesFromSnapshot('not json'), []);
});

test('node resources attach files under node-files and validate web URLs', () => {
  assert.equal(NODE_FILES_DIR, '.macusanite/node-files');
  assert.equal(nodeFileRef('brief.pdf'), '.macusanite/node-files/brief.pdf');
  assert.equal(nodeFileMetaName('.macusanite/node-files/brief.pdf'), 'node-files/brief.pdf');
  assert.equal(nodeFileMetaName('node-files/brief.pdf'), 'node-files/brief.pdf');
  assert.equal(nodeFileMetaName('.macusanite/node-images/x.png'), null);
  assert.equal(nodeFileMetaName('../secret.txt'), null);
  assert.equal(normalizeWebUrl('https://example.com/a b'), 'https://example.com/a%20b');
  assert.equal(normalizeWebUrl('http://example.com'), 'http://example.com/');
  assert.equal(normalizeWebUrl('javascript:alert(1)'), null);
  assert.equal(normalizeWebUrl('file:///etc/passwd'), null);
  assert.equal(normalizeWebUrl('not a url'), null);

  const cleaned = cleanNodeResources({
    a: {
      files: [
        { name: 'brief.pdf', ref: '.macusanite/node-files/brief.pdf', size: 2048, type: 'application/pdf' },
        { name: 'again.pdf', ref: '.macusanite/node-files/brief.pdf' },
        { name: 'escape', ref: '../secret.txt' },
      ],
      urls: [
        { label: 'Example', url: 'https://example.com/' },
        { label: 'dup', url: 'https://example.com/' },
        { label: 'bad', url: 'file:///etc/passwd' },
      ],
    },
    empty: { files: [], urls: [] },
    junk: 'nope',
  });
  assert.deepEqual(Object.keys(cleaned), ['a']);
  assert.equal(cleaned.a.files.length, 1);
  assert.deepEqual(cleaned.a.files[0], {
    name: 'brief.pdf', ref: '.macusanite/node-files/brief.pdf', size: 2048, type: 'application/pdf',
  });
  assert.deepEqual(cleaned.a.urls, [{ label: 'Example', url: 'https://example.com/' }]);
});

test('attachment files are orphans only when no record or snapshot names them', () => {
  const snap = (resources) => JSON.stringify({ resources });
  const resources = { a: { files: [{ ref: '.macusanite/node-files/keep.pdf' }] } };
  const referenced = referencedNodeFileMetaNames({
    resources,
    history: { past: [{ name: 'Attach', snap: snap(resources) }], future: [] },
    worlds: { 'Other.md': { resources: { b: { files: [{ ref: '.macusanite/node-files/undo.pdf' }] } } } },
  });
  assert.deepEqual([...referenced].sort(), ['node-files/keep.pdf', 'node-files/undo.pdf']);
  assert.deepEqual(
    orphanedNodeFileMetaNames(['.macusanite/node-files/gone.pdf', '.macusanite/node-files/keep.pdf'], referenced),
    ['node-files/gone.pdf'],
  );
  assert.deepEqual(nodeFileMetaNames(resources), ['node-files/keep.pdf']);
  assert.deepEqual(nodeFileMetaNamesFromSnapshot('not json'), []);
});

test('node images are capped at 320px on the longest side and never upscaled', () => {
  assert.equal(NODE_IMAGE_MAX_SIDE, 320);
  assert.equal(NODE_IMAGE_QUALITY, 0.8);
  assert.deepEqual(nodeImageSize(4000, 3000), [320, 240]);
  assert.deepEqual(nodeImageSize(100, 50), [100, 50]);
  assert.deepEqual(nodeImageSize(320, 320), [320, 320]);
  assert.deepEqual(nodeImageSize(321, 10), [320, 10]);
});

test('locked content anchors include nested group members and node locks', () => {
  const anchors = lockedContentAnchors({
    outer: { id: 'outer', members: ['a'], children: ['inner'], locked: true },
    inner: { id: 'inner', members: ['b'], children: [] },
    free: { id: 'free', members: ['c'], children: [] },
    icy: { id: 'icy', members: ['e'], children: [], locked: 'frozen' },
  }, { d: true, e: false });
  assert.deepEqual([...anchors].sort(), ['a', 'b', 'd', 'e']);
});

test('source sections map headings to their prose ranges', () => {
  const text = '---\ntitle: Demo\n---\n# Title\n\nIntro ignored.\n\n## Locked\n\nKeep me.\n\n## Free\n\nChange me.\n';
  const ranges = sourceSectionRanges(text);
  assert.deepEqual(ranges.map((range) => [range.anchor, range.startLine, range.endLine]), [
    ['title', 3, 7],
    ['locked', 7, 11],
    ['free', 11, 15],
  ]);
  assert.equal(text.slice(ranges[1].start, ranges[1].end), '## Locked\n\nKeep me.\n\n');
});

test('locked ranges block carets and selections that touch them', () => {
  const ranges = [{ anchor: 'locked', start: 10, end: 20 }];
  assert.equal(lockedRangeAt(ranges, 10, 10)?.anchor, 'locked');
  assert.equal(lockedRangeAt(ranges, 15, 15)?.anchor, 'locked');
  assert.equal(lockedRangeAt(ranges, 20, 20), null);
  assert.equal(lockedRangeAt(ranges, 0, 10), null);
  assert.equal(lockedRangeAt(ranges, 9, 11)?.anchor, 'locked');
  assert.equal(lockedRangeAt(ranges, 19, 30)?.anchor, 'locked');
});

test('enforcing locked source keeps outside edits and restores locked prose', () => {
  const base = '---\ntitle: Demo\n---\n# Title\n\n## Locked\n\nKeep me.\n\n## Free\n\nOriginal.\n';
  const draft = base.replace('Original.', 'Changed.').replace('Keep me.', 'Changed too.');
  const enforced = enforceLockedSource(base, draft, new Set(['locked']));
  assert.equal(enforced.ok, true);
  assert.match(enforced.text, /Keep me\./);
  assert.match(enforced.text, /Changed\./);
  assert.doesNotMatch(enforced.text, /Changed too\./);
});

test('enforcing locked source refuses structural escapes', () => {
  const base = '# Title\n\n## Locked\n\nKeep me.\n\n## Free\n\nOriginal.\n';
  const renamed = enforceLockedSource(base, base.replace('## Locked', '## Renamed'), new Set(['locked']));
  assert.equal(renamed.ok, false);
  assert.deepEqual(renamed.blocked, ['locked']);
  const inserted = enforceLockedSource(base, base.replace('Keep me.\n\n## Free', 'Keep me.\n## New\n\nInside.\n\n## Free'), new Set(['locked']));
  assert.equal(inserted.ok, false);
  assert.ok(inserted.blocked.includes('new'));
});

test('node content locks survive snapshot, restore and rename', () => {
  const snap = JSON.parse(canvasSnapshot({
    positions: { a: { x: 1, y: 2 } },
    locked: { a: true, frozen: 'frozen' },
  }));
  const restored = restoreSnapshot(canvasSnapshot(JSON.parse(JSON.stringify(snap))), new Set(['a', 'frozen']), { locked: {} });
  assert.deepEqual(restored.locked, { a: true, frozen: 'frozen' });
  const renamed = renameAnchorIn(snap, 'a', 'b');
  assert.deepEqual(renamed.locked, { b: true, frozen: 'frozen' });
  const patch = canvasRecordPatch({ positions: {}, groups: {}, relations: {}, folded: {}, locked: { b: true, frozen: 'frozen' } });
  assert.deepEqual(patch.locked, { b: true, frozen: 'frozen' });
});

test('renameAnchorIn carries types and fields onto the new name', () => {
  const snap = JSON.parse(canvasSnapshot({
    positions: { old: { x: 1, y: 2 } },
    folded: { old: { card: true } },
    types: { old: 'stat' },
    fields: { old: { min: '5' } },
    relations: { 'old->a': 'ally', 'a->b': 'foe' },
    groups: { g: { members: ['old', 'a'] } },
    view: { x: 0, y: 0, s: 1 },
  }));
  const renamed = renameAnchorIn(snap, 'old', 'new');
  assert.deepEqual(renamed.positions, { new: { x: 1, y: 2 } });
  assert.deepEqual(renamed.folded, { new: { card: true } });
  assert.deepEqual(renamed.types, { new: 'stat' });
  assert.deepEqual(renamed.fields, { new: { min: '5' } });
  // Bonds naming the old name move with it, as the record's do; members follow.
  assert.deepEqual(renamed.relations, { 'new->a': 'ally', 'a->b': 'foe' });
  assert.deepEqual(renamed.groups.g.members, ['new', 'a']);
  // Snapshots without types/fields stay that way.
  const old = JSON.parse(JSON.stringify(snap));
  delete old.types;
  delete old.fields;
  const r2 = renameAnchorIn(old, 'old', 'new');
  assert.equal('types' in r2, false);
  assert.equal('fields' in r2, false);
});

test('renameAnchorIn moves a dragged card size onto the new name', () => {
  const snap = JSON.parse(canvasSnapshot({
    positions: { old: { x: 1, y: 2 } },
    cardDims: { old: { width: 410, height: 320 } },
  }));
  const renamed = renameAnchorIn(snap, 'old', 'new');
  assert.deepEqual(renamed.cardDims, { new: { width: 410, height: 320 } });
  // A snapshot without sizes gains none from the rename.
  const old = JSON.parse(JSON.stringify(snap));
  delete old.cardDims;
  assert.deepEqual(renameAnchorIn(old, 'old', 'new').cardDims, {});
});

const step = (name, snap) => ({ name, snap });
const S = (n) => JSON.stringify({ n });

test('historyKey keeps identical vein paths in different vaults apart', () => {
  assert.equal(historyKey('/vaults/one', 'thoughts/a.md'), '/vaults/one\0thoughts/a.md');
  assert.notEqual(historyKey('/vaults/one', 'thoughts/a.md'), historyKey('/vaults/two', 'thoughts/a.md'));
  assert.equal(historyKey(null, 'thoughts/a.md'), '\0thoughts/a.md');
});

test('normalizeHistoryEntry settles stored entries to name and snap', () => {
  assert.deepEqual(normalizeHistoryEntry(S(1)), { name: DEFAULT_STEP_NAME, snap: S(1) });
  assert.deepEqual(normalizeHistoryEntry({ name: 'Arrange', snap: S(2) }), { name: 'Arrange', snap: S(2) });
  assert.deepEqual(normalizeHistoryEntry({ name: '  ', snap: S(3) }), { name: DEFAULT_STEP_NAME, snap: S(3) });
  assert.deepEqual(normalizeHistoryEntry({ snap: S(4) }), { name: DEFAULT_STEP_NAME, snap: S(4) });
  assert.equal(normalizeHistoryEntry(null), null);
  assert.equal(normalizeHistoryEntry({ name: 'Arrange' }), null);
  assert.equal(normalizeHistoryEntry({ name: 'Arrange', snap: 42 }), null);
  assert.equal(normalizeHistoryEntry(17), null);
});

test('cleanHistoryStack keeps entries, drops junk and caps the length', () => {
  assert.deepEqual(cleanHistoryStack(undefined), { past: [], future: [] });
  assert.deepEqual(cleanHistoryStack({ past: 'nope', future: null }), { past: [], future: [] });
  const cleaned = cleanHistoryStack({
    past: [S(1), { name: 'Arrange', snap: S(2) }, null, { name: 'Odd', snap: 3 }],
    future: [{ name: 'Move card', snap: S(4) }, 17],
  });
  assert.deepEqual(cleaned, {
    past: [{ name: DEFAULT_STEP_NAME, snap: S(1) }, step('Arrange', S(2))],
    future: [step('Move card', S(4))],
  });
  const capped = cleanHistoryStack({ past: [S(1), S(2), S(3)], future: [S(4), S(5)] }, 2);
  assert.deepEqual(capped.past.map((entry) => entry.snap), [S(2), S(3)]);
  assert.deepEqual(capped.future.map((entry) => entry.snap), [S(4), S(5)]);
});

test('historyJump undoes several steps at once, and single-stepping works back', () => {
  const stack = { past: [step('A', S(0)), step('B', S(1)), step('C', S(2))], future: [] };
  const jumped = historyJump(stack, 'undo', 2, S(3));
  assert.equal(jumped.restore, S(1));
  assert.deepEqual(jumped.past, [step('A', S(0))]);
  assert.deepEqual(jumped.future, [step('C', S(3)), step('B', S(2))]);
  // Redoing from here walks the same two states back, newest name first.
  const again = historyJump(jumped, 'redo', 1, S(1));
  assert.equal(again.restore, S(2));
  const home = historyJump(again, 'redo', 1, S(2));
  assert.equal(home.restore, S(3));
  assert.deepEqual(home.future, []);
  assert.deepEqual(home.past, [step('A', S(0)), step('B', S(1)), step('C', S(2))]);
});

test('historyJump redoes several steps at once, and undo returns to the current canvas', () => {
  const stack = { past: [], future: [step('C', S(3)), step('B', S(2)), step('A', S(1))] };
  const jumped = historyJump(stack, 'redo', 2, S(0));
  assert.equal(jumped.restore, S(2));
  assert.deepEqual(jumped.future, [step('C', S(3))]);
  assert.deepEqual(jumped.past, [step('A', S(0)), step('B', S(1))]);
  const back = historyJump(jumped, 'undo', 1, S(2));
  assert.equal(back.restore, S(1));
  assert.deepEqual(back.past, [step('A', S(0))]);
  assert.deepEqual(back.future, [step('C', S(3)), step('B', S(2))]);
});

test('historyJump refuses a jump it cannot make', () => {
  const stack = { past: [S(0)].map((snap) => step('A', snap)), future: [] };
  assert.equal(historyJump(stack, 'undo', 0, S(1)), null);
  assert.equal(historyJump(stack, 'undo', 2, S(1)), null);
  assert.equal(historyJump(stack, 'redo', 1, S(1)), null);
  assert.equal(historyJump(stack, 'up', 1, S(1)), null);
  assert.equal(historyJump(null, 'undo', 1, S(1)), null);
});

test('cleanView keeps the camera, clamped, or keeps the fallback', () => {
  assert.deepEqual(cleanView({ x: 10, y: -20, s: 1.5 }), { x: 10, y: -20, s: 1.5 });
  assert.deepEqual(cleanView({ x: 10, y: -20 }), { x: 10, y: -20, s: 1 });
  assert.equal(cleanView({ x: 0, y: 0, s: 99 }).s, ZOOM_MAX);
  assert.equal(cleanView({ x: 0, y: 0, s: 0.01 }).s, 0.01);
  assert.equal(cleanView({ x: 0, y: 0, s: 0.00000001 }).s, ZOOM_MIN);
  // An unusable stored view keeps whatever camera was there.
  const current = { x: 5, y: 6, s: 2 };
  assert.deepEqual(cleanView(null, current), current);
  assert.deepEqual(cleanView({ x: 'a', y: 1 }, current), current);
  assert.deepEqual(cleanView({ y: 1 }, current), current);
  assert.equal(cleanView({ y: 1 }), null);
});

test('restoreSnapshot restores only references to anchors and groups that are live', () => {
  const snap = canvasSnapshot({
    positions: { a: { x: 1, y: 2 }, gone: { x: 3, y: 4 } },
    groups: { main: { members: ['a', 'b', 'gone'] } },
    relations: {
      'a->b': 'ally', 'a->gone': 'foe',
      'a->group:main': 'affects', 'group:main->gone': 'foe',
    },
    collapsedGroups: { main: true, stale: true },
    folded: { gone: { card: true } },
    types: { a: 'stat', gone: 'perk' },
    fields: { a: { min: '5' }, gone: { min: '1' } },
    colors: { a: '#ff0000', gone: '#00ff00' },
    images: { a: 'data:image/png;base64,AAA', gone: 'data:image/png;base64,BBB' },
    pinned: { a: true, gone: true },
    annotations: { note: { x: 3, y: 4, text: 'margin scribble' } },
    view: { x: 7, y: 8, s: 2 },
  });
  const restored = restoreSnapshot(snap, new Set(['a', 'b']), {
    types: { b: 'note' }, fields: { b: {} }, colors: { b: '#111111' }, images: { b: 'data:image/png;base64,CCC' }, view: { x: 0, y: 0, s: 1 },
  });
  assert.deepEqual(restored.positions, { a: { x: 1, y: 2 } });
  assert.deepEqual(restored.groups, { main: { members: ['a', 'b'], children: [] } });
  assert.deepEqual(restored.relations, { 'a->b': 'ally', 'a->group:main': 'affects' });
  assert.deepEqual(restored.collapsedGroups, { main: true });
  assert.deepEqual(restored.folded, {});
  assert.deepEqual(restored.types, { a: 'stat' });
  assert.deepEqual(restored.fields, { a: { min: '5' } });
  assert.deepEqual(restored.colors, { a: '#ff0000' });
  assert.deepEqual(restored.images, { a: 'data:image/png;base64,AAA' });
  assert.deepEqual(restored.pinned, { a: true });
  assert.deepEqual(restored.annotations, { note: { id: 'note', x: 3, y: 4, text: 'margin scribble' } });
  assert.deepEqual(restored.view, { x: 7, y: 8, s: 2 });
  // A pre-types snapshot keeps the current types, fields, colours, images, pins, locks and camera.
  const legacy = JSON.parse(snap);
  delete legacy.types;
  delete legacy.fields;
  delete legacy.colors;
  delete legacy.images;
  delete legacy.pinned;
  delete legacy.locked;
  delete legacy.view;
  const kept = restoreSnapshot(legacy, new Set(['a', 'b']), {
    types: { b: 'note' }, fields: { b: { max: '3' } }, colors: { b: '#222222' }, images: { b: 'data:image/png;base64,DDD' },
    pinned: { b: true }, locked: { b: true }, view: { x: 9, y: 9, s: 1 },
  });
  assert.deepEqual(kept.types, { b: 'note' });
  assert.deepEqual(kept.fields, { b: { max: '3' } });
  assert.deepEqual(kept.colors, { b: '#222222' });
  assert.deepEqual(kept.images, { b: 'data:image/png;base64,DDD' });
  assert.deepEqual(kept.pinned, { b: true });
  assert.deepEqual(kept.locked, { b: true });
  assert.deepEqual(kept.view, { x: 9, y: 9, s: 1 });
  // A snapshot that is not one restores nothing.
  assert.equal(restoreSnapshot('{not json', new Set(['a'])), null);
  assert.equal(restoreSnapshot(JSON.stringify(42), new Set(['a'])), null);
  assert.equal(restoreSnapshot(null, new Set(['a'])), null);
});

test('restoreSnapshot preserves the view however the snapshot wrote it', () => {
  const base = JSON.parse(canvasSnapshot({ positions: { a: { x: 1, y: 1 } } }));
  // Zoom past the limits clamps, as leaving the canvas does.
  const zoomed = restoreSnapshot({ ...base, view: { x: 4, y: 5, s: 42 } }, new Set(['a']));
  assert.deepEqual(zoomed.view, { x: 4, y: 5, s: ZOOM_MAX });
  // A view the record cannot use leaves the current camera alone.
  const broken = restoreSnapshot({ ...base, view: { x: NaN, y: 5, s: 2 } }, new Set(['a']), { view: { x: 1, y: 1, s: 1 } });
  assert.deepEqual(broken.view, { x: 1, y: 1, s: 1 });
});

test('canvasRecordPatch writes a step whole, or not at all', () => {
  const patch = canvasRecordPatch({
    positions: { a: { x: 1, y: 2 } },
    groups: {}, relations: {}, folded: {},
    types: { a: 'stat' }, fields: {},     colors: { a: '#ff0000' }, images: { a: 'data:image/png;base64,AAA' }, pinned: { a: true }, annotations: { note: { x: 1.4, y: 2.6, text: ' check later ', folded: true } },
    view: { x: 1, y: 2, s: 99 },
  });
  assert.deepEqual(patch, {
    schema: CANVAS_SCHEMA, positions: { a: { x: 1, y: 2 } }, groups: {}, relations: {}, folded: {},
    types: { a: 'stat' }, fields: {}, colors: { a: '#ff0000' }, images: { a: 'data:image/png;base64,AAA' }, pinned: { a: true }, annotations: { note: { id: 'note', x: 1, y: 3, text: 'check later', folded: true } }, view: { x: 1, y: 2, s: ZOOM_MAX },
  });
  // No types, fields, colours, images or view in the step: none are written.
  const bare = canvasRecordPatch({});
  assert.deepEqual(bare, { schema: CANVAS_SCHEMA, positions: {}, groups: {}, relations: {}, folded: {} });
  assert.equal('types' in bare, false);
  assert.equal('colors' in bare, false);
  assert.equal('images' in bare, false);
  assert.equal('pinned' in bare, false);
  assert.equal('annotations' in bare, false);
  assert.equal('view' in bare, false);
});

test('canvasRecordPatch writes dragged card sizes, or leaves the record alone', () => {
  const patch = canvasRecordPatch({
    positions: {}, groups: {}, relations: {}, folded: {},
    cardDims: { a: { width: 420.4, height: 339.6 }, small: { width: 40, height: 40 } },
  });
  // A step's sizes go through the same clean-up as the record's.
  assert.deepEqual(patch.cardDims, {
    a: { width: 420, height: 340 },
    small: { width: CARD_MIN_W, height: CARD_MIN_H },
  });
  // A step taken without any resize leaves the sizes in hand untouched.
  const bare = canvasRecordPatch({ positions: {}, groups: {}, relations: {}, folded: {} });
  assert.equal('cardDims' in bare, false);
});

test('pushHistoryStep records a change once, caps the past and clears redo', () => {
  const stack = { past: [step('A', S(0))], future: [step('B', S(1))] };
  // A change that changed nothing lands no step and keeps the redo branch.
  assert.equal(pushHistoryStep(stack, S(1), S(1), 'Move card'), false);
  assert.deepEqual(stack.future, [step('B', S(1))]);
  // A real change lands named, and the redo branch is gone.
  assert.equal(pushHistoryStep(stack, S(1), S(2), 'Move card', 2), true);
  assert.deepEqual(stack, { past: [step('A', S(0)), step('Move card', S(2))], future: [] });
  // Past the limit, the oldest step gives way.
  assert.equal(pushHistoryStep(stack, S(2), S(3), 'Arrange', 2), true);
  assert.deepEqual(stack.past, [step('Move card', S(2)), step('Arrange', S(3))]);
});

test('renameHistoryAnchor follows a rename in both stacks, names intact', () => {
  const stack = {
    past: [step('A', canvasSnapshot({ positions: { old: { x: 1, y: 1 } } }))],
    future: [step('B', canvasSnapshot({ positions: { old: { x: 2, y: 2 }, a: { x: 0, y: 0 } } }))],
  };
  renameHistoryAnchor(stack, 'old', 'new');
  assert.equal(stack.past[0].name, 'A');
  assert.deepEqual(JSON.parse(stack.past[0].snap).positions, { new: { x: 1, y: 1 } });
  assert.deepEqual(JSON.parse(stack.future[0].snap).positions, { new: { x: 2, y: 2 }, a: { x: 0, y: 0 } });
});

test('renameHistoryAnchor moves every anchored slice in every past and future snapshot', () => {
  const snapshot = canvasSnapshot({
    positions: { old: { x: 1, y: 1 }, a: { x: 0, y: 0 } },
    groups: { g: { id: 'g', members: ['old', 'a'], children: [] } },
    relations: { 'old->a': 'ally', 'a->old': 'foe', 'a->b': 'contains' },
    folded: { old: { card: true } },
    types: { old: 'stat', a: 'note' },
    fields: { old: { value: '1' }, a: {} },
    colors: { old: '#ff0000', a: '#00ff00' },
    images: { old: '.macusanite/node-images/x.png' },
    resources: { old: { files: [{ ref: '.macusanite/node-files/x.pdf' }], urls: [] } },
    pinned: { old: true },
    locked: { old: true },
    cardModes: { old: 'compact' },
    cardSizes: { old: 'content' },
    collapsedGroups: { g: true },
    view: { x: 1, y: 2, s: 1.5 },
  });
  const stack = {
    past: [step('Move card', snapshot), step('Arrange', snapshot)],
    future: [step('Redo arrange', snapshot)],
  };

  renameHistoryAnchor(stack, 'old', 'new');

  const slices = ['positions', 'folded', 'types', 'fields', 'colors', 'images', 'resources', 'pinned', 'locked', 'cardModes', 'cardSizes'];
  for (const entry of [...stack.past, ...stack.future]) {
    const snap = JSON.parse(entry.snap);
    for (const slice of slices) {
      // Older snapshots do not carry every slice yet; the ones they do carry
      // are all anchor-keyed and must follow the rename.
      if (!snap[slice]) continue;
      assert.equal('old' in snap[slice], false, `${slice} keeps no old anchor`);
      assert.ok('new' in snap[slice], `${slice} carries the new anchor`);
    }
    assert.deepEqual(snap.groups.g.members, ['new', 'a']);
    assert.deepEqual(
      snap.relations,
      { 'new->a': 'ally', 'a->new': 'foe', 'a->b': 'contains' },
      'bonds naming the old name move with it',
    );
    assert.deepEqual(snap.collapsedGroups, { g: true }, 'group ids are not note anchors');
    assert.deepEqual(snap.view, { x: 1, y: 2, s: 1.5 });
  }
  assert.deepEqual(stack.past.map((entry) => entry.name), ['Move card', 'Arrange']);
  assert.deepEqual(stack.future.map((entry) => entry.name), ['Redo arrange']);
});

test('renameHistoryAnchor keeps a malformed legacy snapshot and still renames the valid ones', () => {
  const good = canvasSnapshot({ positions: { old: { x: 1, y: 1 } }, colors: { old: '#ff0000' } });
  const bad = '{not json';
  const stack = {
    past: [step('Broken', bad), step('Good', good)],
    future: [step('Good again', good), step('Broken again', bad)],
  };

  renameHistoryAnchor(stack, 'old', 'new');

  assert.equal(stack.past[0].snap, bad, 'the malformed entry is left exactly as it was');
  assert.equal(stack.future[1].snap, bad);
  assert.deepEqual(JSON.parse(stack.past[1].snap).positions, { new: { x: 1, y: 1 } });
  assert.deepEqual(JSON.parse(stack.future[0].snap).colors, { new: '#ff0000' });
  assert.deepEqual([...stack.past, ...stack.future].map((entry) => entry.name), ['Broken', 'Good', 'Good again', 'Broken again']);
});

test('pruneHistoryStack clears every anchored slice on both sides of the stack', () => {
  const snapshot = canvasSnapshot({
    positions: { a: { x: 0, y: 0 }, gone: { x: 3, y: 3 } },
    groups: {
      pair: { id: 'pair', members: ['a', 'b'], children: [] },
      thin: { id: 'thin', members: ['a', 'gone'], children: [] },
    },
    relations: { 'a->b': 'ally', 'a->gone': 'foe', 'a->group:thin': 'contains' },
    folded: { gone: { card: true } },
    types: { gone: 'stat' },
    fields: { gone: { value: '1' } },
    colors: { gone: '#ff0000' },
    images: { gone: '.macusanite/node-images/x.png' },
    resources: { gone: { files: [{ ref: '.macusanite/node-files/x.pdf' }], urls: [] } },
    pinned: { gone: true },
    locked: { gone: true },
    cardModes: { gone: 'compact' },
    cardSizes: { gone: 'content' },
    collapsedGroups: { thin: true },
  });
  const stack = {
    past: [step('Delete', snapshot), step('Broken', 'nope')],
    future: [step('Redo delete', snapshot)],
  };

  pruneHistoryStack(stack, new Set(['a', 'b']));

  const slices = ['positions', 'folded', 'types', 'fields', 'colors', 'images', 'resources', 'pinned', 'locked', 'cardModes', 'cardSizes'];
  for (const entry of [stack.past[0], stack.future[0]]) {
    const snap = JSON.parse(entry.snap);
    for (const slice of slices) {
      if (!snap[slice]) continue;
      assert.equal('gone' in snap[slice], false, `${slice} drops the deleted anchor`);
    }
    assert.deepEqual(snap.groups, { pair: { id: 'pair', members: ['a', 'b'], children: [] } });
    assert.deepEqual(snap.relations, { 'a->b': 'ally' }, 'bonds to the deleted card and its dissolved group drop');
    assert.deepEqual(snap.collapsedGroups, {}, 'a dissolved group takes its collapse with it');
  }
  assert.equal(stack.past[1].snap, 'nope', 'a malformed entry is kept unchanged');
  assert.deepEqual([...stack.past, ...stack.future].map((entry) => entry.name), ['Delete', 'Broken', 'Redo delete']);
});

test('pruneHistoryStack removes deleted anchors from past and future, dissolving thin groups', () => {
  const snapshot = canvasSnapshot({
    positions: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 }, gone: { x: 3, y: 3 } },
    groups: {
      surviving: { members: ['a', 'b', 'gone'] },
      thin: { members: ['a', 'gone'] },
    },
    relations: {
      'a->b': 'ally', 'a->group:surviving': 'affects',
      'a->group:thin': 'foe', 'b->gone': 'foe',
    },
    collapsedGroups: { surviving: true, thin: true },
  });
  const stack = {
    past: [step('Delete', snapshot)],
    future: [step('Redo delete', snapshot)],
  };

  pruneHistoryStack(stack, new Set(['a', 'b']));
  for (const entry of [...stack.past, ...stack.future]) {
    const pruned = JSON.parse(entry.snap);
    assert.deepEqual(pruned.positions, { a: { x: 1, y: 1 }, b: { x: 2, y: 2 } });
    assert.deepEqual(pruned.groups, { surviving: { members: ['a', 'b'], children: [] } });
    assert.deepEqual(pruned.relations, { 'a->b': 'ally', 'a->group:surviving': 'affects' });
    assert.deepEqual(pruned.collapsedGroups, { surviving: true });
  }
  assert.equal(stack.past[0].name, 'Delete');
  assert.equal(stack.future[0].name, 'Redo delete');
});

test('historyJump takes single steps the way undoCanvas and redoCanvas do', () => {
  const stack = { past: [step('Fold', S(0)), step('Arrange', S(1))], future: [] };
  const undone = historyJump(stack, 'undo', 1, S(2));
  assert.equal(undone.restore, S(1));
  assert.deepEqual(undone.past, [step('Fold', S(0))]);
  // The step going forward keeps its name, with the canvas as it stood.
  assert.deepEqual(undone.future, [step('Arrange', S(2))]);
  const redone = historyJump(undone, 'redo', 1, S(1));
  assert.equal(redone.restore, S(2));
  assert.deepEqual(redone.past, [step('Fold', S(0)), step('Arrange', S(1))]);
  assert.deepEqual(redone.future, []);
});

test('canvas history restores node type and structured field edits on undo and redo', () => {
  const live = new Set(['a']);
  let current = {
    types: {},
    fields: {},
  };
  const stack = { past: [], future: [] };

  const beforeType = canvasSnapshot(current);
  current = { ...current, types: setNodeType(current.types, 'a', 'stat') };
  const typed = canvasSnapshot(current);
  assert.equal(pushHistoryStep(stack, typed, beforeType, 'Set type to Stat'), true);

  const beforeField = typed;
  current = { ...current, fields: setNodeField(current.fields, 'stat', 'a', 'value', '7') };
  const valued = canvasSnapshot(current);
  assert.equal(pushHistoryStep(stack, valued, beforeField, 'Set value on “A”'), true);

  let jumped = historyJump(stack, 'undo', 1, valued);
  stack.past = jumped.past;
  stack.future = jumped.future;
  current = restoreSnapshot(jumped.restore, live, current);
  assert.equal(current.types.a, 'stat');
  assert.deepEqual(current.fields, {});

  jumped = historyJump(stack, 'undo', 1, canvasSnapshot(current));
  stack.past = jumped.past;
  stack.future = jumped.future;
  current = restoreSnapshot(jumped.restore, live, current);
  assert.equal(current.types.a, undefined);
  assert.deepEqual(current.fields, {});

  jumped = historyJump(stack, 'redo', 1, canvasSnapshot(current));
  stack.past = jumped.past;
  stack.future = jumped.future;
  current = restoreSnapshot(jumped.restore, live, current);
  assert.equal(current.types.a, 'stat');

  jumped = historyJump(stack, 'redo', 1, canvasSnapshot(current));
  current = restoreSnapshot(jumped.restore, live, current);
  assert.equal(current.types.a, 'stat');
  assert.equal(nodeFieldOf(current.fields, 'a', 'value'), '7');
});

test('a pinned group frame keeps its place and stretches around moved cards', () => {
  const frame = cleanGroupFrame({ x: 100, y: 50, width: 400, height: 300 });
  assert.deepEqual(frame, { x: 100, y: 50, width: 400, height: 300 });
  // Cards still inside the frame leave it exactly as it was pinned.
  assert.deepEqual(
    pinnedGroupFrame(frame, { x: 150, y: 90, width: 200, height: 120 }),
    { x: 100, y: 50, width: 400, height: 300 },
  );
  // A card dragged past the right and bottom edges expands the frame, whose
  // top-left never moves.
  const stretched = pinnedGroupFrame(frame, { x: 150, y: 90, width: 420, height: 340 });
  assert.deepEqual(stretched, { x: 100, y: 50, width: 470, height: 380 });
  // Moving that card back contracts the frame to the pinned shape again.
  assert.deepEqual(
    pinnedGroupFrame(frame, { x: 150, y: 90, width: 200, height: 120 }),
    frame,
  );
  // A card moved above or left of the frame expands it on that side too.
  assert.deepEqual(
    pinnedGroupFrame(frame, { x: 60, y: 20, width: 100, height: 80 }),
    { x: 60, y: 20, width: 440, height: 330 },
  );
  // Older records and junk fall back safely instead of drawing nonsense.
  assert.deepEqual(pinnedGroupFrame(null, { x: 1, y: 2, width: 3, height: 4 }), { x: 1, y: 2, width: 3, height: 4 });
  assert.deepEqual(pinnedGroupFrame(frame, null), frame);
  assert.equal(cleanGroupFrame({ x: 0, y: 0, width: -1, height: 10 }), null);
  assert.equal(cleanGroupFrame({ x: '1', y: 0, width: 10, height: 10 }), null);
  assert.equal(cleanGroupFrame(null), null);
});

test('an old pinned group gains its frame on load, without touching anything else', () => {
  const groups = {
    legacy: { id: 'legacy', members: ['a', 'b'], pinned: true },
    fresh: { id: 'fresh', members: ['c', 'd'], pinned: true, frame: { x: 5, y: 6, width: 200, height: 100 } },
    plain: { id: 'plain', members: ['e', 'f'] },
  };
  const hull = { x: 40, y: 50, width: 320, height: 620 };
  const { groups: next, changed } = capturePinnedGroupFrames(groups, () => hull);
  assert.equal(changed, true);
  assert.deepEqual(next.legacy.frame, { x: 40, y: 50, width: 320, height: 620 });
  // A pin that already has its frame keeps it, and an unpinned group gains none.
  assert.deepEqual(next.fresh, groups.fresh);
  assert.equal('frame' in next.plain, false);
  // The original record is not mutated.
  assert.equal('frame' in groups.legacy, false);
  // Nothing to capture leaves the same object and reports no change; an
  // unmeasurable hull (fewer than two cards, say) does the same.
  const already = { g: { id: 'g', members: ['a', 'b'], pinned: true, frame: { x: 1, y: 1, width: 2, height: 2 } } };
  const none = capturePinnedGroupFrames(already, () => hull);
  assert.equal(none.changed, false);
  assert.equal(none.groups, already);
  const thin = { thin: { id: 'thin', members: ['a'], pinned: true } };
  assert.deepEqual(capturePinnedGroupFrames(thin, () => null), { groups: thin, changed: false });
});

test('dropAnchorFromGroups drops one card and dissolves thin groups', () => {
  const { groups, dissolved } = dropAnchorFromGroups({
    trio: { members: ['a', 'b', 'gone'] },
    pair: { members: ['gone', 'solo'] },
    parent: { members: ['a'], children: ['trio'] },
  }, 'gone');
  // A thinned pair dissolves; a trio that still holds two cards survives.
  assert.deepEqual(dissolved, ['pair']);
  assert.deepEqual(groups.trio.members, ['a', 'b']);
  // A parent can live on its children's cards alone.
  assert.deepEqual(groups.parent, { members: ['a'], children: ['trio'] });
  // Deleting the last of a nested line dissolves the whole nest.
  const nested = dropAnchorFromGroups({
    child: { members: ['a', 'gone'] },
    parent: { members: [], children: ['child'] },
  }, 'gone');
  assert.deepEqual(nested.groups, {});
  assert.deepEqual([...nested.dissolved].sort(), ['child', 'parent']);
});

test('renameAnchor in a record carries colours onto the new name', () => {
  const record = {
    positions: { old: { x: 1, y: 2 } },
    colors: { old: '#ff0000', a: '#00ff00' },
    images: { old: 'data:image/png;base64,AAA', a: 'data:image/png;base64,BBB' },
    pinned: { old: true, a: true },
    types: { old: 'stat' },
    groups: { g: { members: ['old', 'a'] } },
    relations: { 'old->a': 'ally', 'a->b': 'foe' },
    folded: { old: { card: true } },
  };
  const renamed = renameAnchorIn(record, 'old', 'new');
  assert.deepEqual(renamed.colors, { new: '#ff0000', a: '#00ff00' });
  assert.deepEqual(renamed.images, { new: 'data:image/png;base64,AAA', a: 'data:image/png;base64,BBB' });
  assert.deepEqual(renamed.pinned, { new: true, a: true });
  assert.deepEqual(renamed.positions, { new: { x: 1, y: 2 } });
  assert.deepEqual(renamed.types, { new: 'stat' });
  assert.deepEqual(renamed.folded, { new: { card: true } });
  assert.deepEqual(renamed.groups.g.members, ['new', 'a']);
  assert.deepEqual(renamed.relations, { 'new->a': 'ally', 'a->b': 'foe' });
  // Snapshots without colours stay that way.
  const plain = JSON.parse(canvasSnapshot({ positions: { old: { x: 1, y: 1 } } }));
  delete plain.colors;
  assert.equal('colors' in renameAnchorIn(plain, 'old', 'new'), false);
});

test('fitView centres content in the viewport with a margin', () => {
  // Wide content in a squarer viewport: the width decides the scale.
  const wide = fitView({ minX: 0, minY: 0, maxX: 800, maxY: 200 }, 400, 400, 0);
  assert.equal(wide.s, 0.5);
  assert.deepEqual({ x: wide.x, y: wide.y }, { x: 0, y: 150 });
  // Tall content: the height decides.
  const tall = fitView({ minX: 0, minY: 0, maxX: 200, maxY: 800 }, 400, 400, 0);
  assert.equal(tall.s, 0.5);
  assert.deepEqual({ x: tall.x, y: tall.y }, { x: 150, y: 0 });
  // An offset origin shifts the translate, so the content — not the canvas
  // corner — is what centres.
  const offset = fitView({ minX: 100, minY: 50, maxX: 400, maxY: 250 }, 600, 400, 0);
  assert.equal(offset.s, 2);
  assert.deepEqual({ x: offset.x, y: offset.y }, { x: -200, y: -100 });
  // The content's corner lands centred: (vp - size*s)/2 from each edge.
  assert.equal(offset.x + 100 * offset.s, 0);
  assert.equal(offset.y + 50 * offset.s, 0);
});

test('fitView keeps its margin and fits huge canvases below 25%', () => {
  const content = { minX: 0, minY: 0, maxX: 1000, maxY: 1000 };
  // A 40px margin per side leaves 920 of 1000px at 1:1 in a 1000px viewport.
  const margined = fitView(content, 1000, 1000);
  assert.ok(Math.abs(margined.s - 0.92) < 1e-9);
  assert.ok(Math.abs(margined.x - 40) < 1e-9);
  // A graph far wider than the viewport no longer bottoms out at 25%: its
  // whole width lands inside the viewport, with the standard margin.
  const huge = fitView({ minX: 0, minY: 0, maxX: 100000, maxY: 100 }, 800, 600);
  assert.ok(Math.abs(huge.s - 0.0072) < 1e-12);
  assert.ok(huge.s < 0.25);
  assert.ok(Math.abs(huge.x - 40) < 1e-9);
  // An extremely large canvas still gets a usable, non-zero scale.
  const giant = fitView({ minX: 0, minY: 0, maxX: 10000000, maxY: 1000 }, 800, 600);
  assert.ok(giant.s > 0);
  assert.ok(giant.s < 0.001);
  assert.ok(Number.isFinite(giant.x) && Number.isFinite(giant.y));
  // A single small card tops out at maximum zoom, centred.
  const small = fitView({ minX: 26, minY: 26, maxX: 326, maxY: 286 }, 1200, 800, 0);
  assert.equal(small.s, ZOOM_MAX);
  assert.deepEqual({ x: small.x, y: small.y }, { x: 72, y: -68 });
});

test('fitView refuses to fit nothing into nothing', () => {
  assert.equal(fitView(null, 800, 600), null);
  assert.equal(fitView({ minX: 0, minY: 0, maxX: 0, maxY: 10 }, 800, 600), null);
  assert.equal(fitView({ minX: 0, minY: 0, maxX: 10, maxY: 0 }, 800, 600), null);
  assert.equal(fitView({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, 0, 600), null);
  assert.equal(fitView({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, 800, 0), null);
});

test('cleanAnnotations keeps usable margin notes only', () => {
  assert.deepEqual(cleanAnnotations(null), {});
  assert.deepEqual(cleanAnnotations({
    memo: { x: 12.4, y: 30.6, text: '  check this later  ' },
    colored: { x: 20, y: 40, text: 'remember color', color: '#57D364' },
    folded: { x: 40, y: 50, text: 'keep me folded', folded: true },
    open: { x: 60, y: 70, text: 'stay open', folded: false },
    invalidColor: { x: 50, y: 60, text: 'ignore invalid color', color: 'red' },
    blank: { x: 0, y: 0, text: '   ' },
    broken: { x: 'east', y: 0, text: 'junk' },
  }), {
    memo: { id: 'memo', x: 12, y: 31, text: 'check this later' },
    colored: { id: 'colored', x: 20, y: 40, text: 'remember color', color: '#57d364' },
    folded: { id: 'folded', x: 40, y: 50, text: 'keep me folded', folded: true },
    open: { id: 'open', x: 60, y: 70, text: 'stay open' },
    invalidColor: { id: 'invalidColor', x: 50, y: 60, text: 'ignore invalid color' },
  });
});

test('normalizeRouting keeps only the three connector switches', () => {
  assert.deepEqual(normalizeRouting(null), { elbow: false, arrows: false, cut: false, edges: {} });
  assert.deepEqual(normalizeRouting({ elbow: 'yes', arrows: 1, cut: 0, junk: true }), { elbow: true, arrows: true, cut: false, edges: {} });
  assert.deepEqual(normalizeRouting({ elbow: false }), { elbow: false, arrows: false, cut: false, edges: {} });
  assert.deepEqual(normalizeRouting({ elbow: false, cut: true }), { elbow: false, arrows: false, cut: true, edges: {} });
});

test('elbowPoints turns once on each side of the wire', () => {
  const horizontal = elbowPoints(
    { x: 0, y: 0, width: 100, height: 50 },
    { x: 200, y: 100, width: 100, height: 50 },
  );
  assert.deepEqual(horizontal, [
    { x: 100, y: 25 },
    { x: 150, y: 25 },
    { x: 150, y: 125 },
    { x: 200, y: 125 },
  ]);
  const vertical = elbowPoints(
    { x: 0, y: 0, width: 100, height: 50 },
    { x: 100, y: 100, width: 100, height: 50 },
    true,
  );
  assert.deepEqual(vertical, [
    { x: 50, y: 50 },
    { x: 50, y: 75 },
    { x: 150, y: 75 },
    { x: 150, y: 100 },
  ]);
});

test('the occlusion sampler is the drawn curve: sampled points lie on the SVG path', () => {
  // Parse the drawn path the way the browser would, then Bernstein-sample
  // that parsed cubic: the scorer's points must land on it exactly.
  const parseCubic = (path) => {
    const nums = path.match(/-?\d+(\.\d+)?/g).map(Number);
    assert.equal(nums.length, 8, `cubic path carries 4 points: ${path}`);
    return [[nums[0], nums[1]], [nums[2], nums[3]], [nums[4], nums[5]], [nums[6], nums[7]]];
  };
  const bernstein = (pts, t) => {
    const m = 1 - t;
    const w = [m ** 3, 3 * m * m * t, 3 * m * t * t, t ** 3];
    return {
      x: w.reduce((sum, weight, i) => sum + weight * pts[i][0], 0),
      y: w.reduce((sum, weight, i) => sum + weight * pts[i][1], 0),
    };
  };
  const pairs = [
    [{ x: 0, y: 0, width: 100, height: 50 }, { x: 300, y: 100, width: 100, height: 50 }, {}],
    [{ x: 300, y: 100, width: 100, height: 50 }, { x: 0, y: 0, width: 100, height: 50 }, {}],
    [{ x: 0, y: 0, width: 100, height: 50 }, { x: 120, y: 200, width: 100, height: 50 }, { vertical: true }],
    [{ x: 0, y: 0, width: 100, height: 50 }, { x: 300, y: 100, width: 100, height: 50 }, { elbow: true }],
  ];
  for (const [from, to, opts] of pairs) {
    const curve = connectorCurve(from, to, opts);
    const scored = sampleConnectorCurve(from, to, { ...opts, steps: 16 });
    // The scorer samples the very function the drawing exposes.
    assert.deepEqual(scored, Array.from({ length: 17 }, (_, i) => curve.at(i / 16)));
    assert.deepEqual(scored[0], curve.at(0));
    assert.deepEqual(scored.at(-1), curve.at(1));
    if (!opts.elbow) {
      const drawn = parseCubic(curve.path);
      for (let i = 0; i <= 16; i += 1) {
        const onTheWire = bernstein(drawn, i / 16);
        assert.ok(Math.abs(onTheWire.x - scored[i].x) < 1e-9 && Math.abs(onTheWire.y - scored[i].y) < 1e-9,
          `scored point ${i} lies on the drawn path`);
      }
    } else {
      // Elbow: sampled points walk the polyline end to end, never leaving it.
      const pts = elbowPoints(from, to, opts.vertical ?? false);
      assert.deepEqual(scored[0], pts[0]);
      assert.deepEqual(scored.at(-1), pts.at(-1));
      for (const point of scored) {
        const onSegment = pts.some((seg, i) => i === 0 ||
          (point.y === seg.y && point.x >= Math.min(pts[i - 1].x, seg.x) && point.x <= Math.max(pts[i - 1].x, seg.x)) ||
          (point.x === seg.x && point.y >= Math.min(pts[i - 1].y, seg.y) && point.y <= Math.max(pts[i - 1].y, seg.y)));
        assert.ok(onSegment, `elbow sample on a segment: ${JSON.stringify(point)}`);
      }
    }
  }
  // The bend itself: 45% of the side gap, floored at 36px — one definition,
  // pinned here so a change is a deliberate, visible edit.
  const wide = connectorCurve({ x: 0, y: 0, width: 100, height: 50 }, { x: 300, y: 100, width: 100, height: 50 });
  // Routing is memoised: the same two boxes hand back the same curve, a moved
  // card is routed afresh, and clearing the memo changes neither answer.
  {
    const from = { x: 0, y: 0, width: 300, height: 260 };
    const to = { x: 600, y: 40, width: 300, height: 260 };
    clearRoutingMemo();
    const first = connectorCurve(from, to);
    assert.equal(routingMemoSize(), 1);
    assert.equal(connectorCurve(from, to), first);
    assert.equal(routingMemoSize(), 1);
    const moved = connectorCurve(from, { ...to, x: 640 });
    assert.notEqual(moved, first);
    assert.notEqual(moved.path, first.path);
    assert.deepEqual(connectorCurve(from, { ...to, x: 640 }, { elbow: true }).path === first.path, false);
    clearRoutingMemo();
    assert.equal(routingMemoSize(), 0);
    assert.equal(connectorCurve(from, to).path, first.path);
  }
  assert.match(wide.path, /^M 100 25 C 190 25 210 125 300 125$/);
  const narrow = connectorCurve({ x: 0, y: 0, width: 100, height: 50 }, { x: 130, y: 0, width: 100, height: 50 });
  assert.match(narrow.path, /^M 100 25 C 136 25 94 25 130 25$/);
});

test('connector preparation uses actual card rects, lane offsets and per-edge routing', () => {
  const a = { x: 0, y: 0, width: 300, height: 500 };
  const b = { x: 500, y: 0, width: 320, height: 100 };
  const c = { x: 500, y: 300, width: 300, height: 100 };
  const connectors = [
    { from: 'a', to: 'b', kind: 'mention' },
    { from: 'a', to: 'c', kind: 'mention' },
  ];
  const prepared = prepareConnectorGeometry(connectors, {
    rectFor: (endpoint) => ({ a, b, c })[endpoint] ?? null,
    routing: normalizeRouting({ edges: { 'mention:a->b': { elbow: true } } }),
    isStacked: () => false,
  });
  assert.equal(prepared.length, 2);
  // a has two wires: half a lane above and half below its real centre.
  assert.equal(CONNECTOR_LANE_PITCH, 16);
  assert.equal(prepared[0].from.y, -8);
  assert.equal(prepared[1].from.y, 8);
  assert.equal(prepared[0].from.height, 500, 'the content-sized height is not CARD_H');
  assert.equal(prepared[0].elbow, true);
  assert.equal(prepared[1].elbow, false);
  // The drawn start uses a's 500px height and the first lane offset, not a
  // plain 260px card: 0 + 500/2 - 8.
  assert.match(
    connectorCurve(prepared[0].from, prepared[0].to, prepared[0]).path,
    /^M 300 242 /,
  );
  // The second wire is a horizontal curve on the lower lane, while the first
  // takes its own elbow routing.
  assert.match(
    connectorCurve(prepared[1].from, prepared[1].to, prepared[1]).path,
    /^M 300 258 C /,
  );
  assert.match(
    connectorCurve(prepared[0].from, prepared[0].to, prepared[0]).path,
    /^M 300 242 L /,
  );

  // A stacked pair skips the lane offset and stays vertical.
  const stacked = prepareConnectorGeometry([connectors[0]], {
    rectFor: (endpoint) => ({ a, b })[endpoint] ?? null,
    isStacked: () => true,
  });
  assert.equal(stacked[0].vertical, true);
  assert.equal(stacked[0].from.y, 0);
});

test('connector labels with zero-size measurements still keep clear of neighbours', () => {
  const label = (y) => ({
    label: 'ally',
    width: 0,
    height: 0,
    at: (t) => ({ x: t * 400, y }),
  });
  const [first, second] = placeConnectorLabels([label(0), label(16)]);

  assert.deepEqual(first, { x: 200, y: 0 });
  assert.deepEqual(second, { x: 152, y: 16 }, 'the second word slides along its wire using the fallback text box');
  const fallbackWidth = 'ally'.length * 6 + 6;
  const fallbackHeight = 12 + 6;
  const apartX = Math.abs(first.x - second.x) - fallbackWidth;
  const apartY = Math.abs(first.y - second.y) - fallbackHeight;
  assert.ok(apartX >= 14 || apartY >= 14, 'estimated text boxes retain the label gap');

  const stuck = { label: 'ally', width: 0, height: 0, at: () => ({ x: 40, y: 40 }) };
  const [onWire, fallback] = placeConnectorLabels([stuck, stuck]);
  assert.deepEqual(onWire, { x: 40, y: 40 });
  assert.deepEqual(fallback, { x: 40, y: 76, leader: { x: 40, y: 40 } },
    'coincident wire labels move off the midpoint and get a leader instead of overlapping');
});

test('connector labels stay off a node instead of sitting behind it', () => {
  const wire = (t) => ({ x: t * 800, y: 100 });
  const card = { x: 320, y: 20, width: 300, height: 200 };
  const [spot] = placeConnectorLabels([{ label: 'ally', width: 40, height: 12, at: wire, rects: [card] }]);
  assert.ok(spot, 'the word is still placed');
  // The midpoint (400, 100) is inside the card; the word slides along its wire.
  assert.ok(spot.x < card.x - 4 || spot.x > card.x + card.width + 4, `clear of the card, got ${spot.x}`);
});

test('connector labels clear a group border and its title tab', () => {
  const band = { x: 100, y: 100, width: 400, height: 8 };
  const down = (t) => ({ x: 300, y: t * 300 });
  const [overBand] = placeConnectorLabels([{ label: 'ally', width: 40, height: 12, at: down, rects: [band] }]);
  assert.ok(overBand);
  assert.ok(overBand.y < band.y - 4 || overBand.y > band.y + band.height + 4,
    `the word leaves the border band, got ${overBand.y}`);

  // A group's fill is not a surface: the same wire may keep its midpoint word.
  const [insideBox] = placeConnectorLabels([{ label: 'ally', width: 40, height: 12, at: down }]);
  assert.deepEqual(insideBox, { x: 300, y: 150 });
});

test('connector labels stay visible when every slot is covered', () => {
  const card = { x: 0, y: 0, width: 800, height: 300 };
  const wire = (t) => ({ x: t * 800, y: 100 });
  const [spot] = placeConnectorLabels([{ label: 'ally', width: 40, height: 12, at: wire, rects: [card] }]);
  // No slot or leader is clear, so the least-covered slot is kept rather than
  // hiding the relationship word entirely.
  assert.ok(spot);
  assert.equal(typeof spot.x, 'number');
});

test('connector labels move away from another wire crossing their candidate position', () => {
  const horizontal = (y) => (t) => ({ x: t * 400, y });
  const verticalCrossing = (t) => ({ x: 200, y: -80 + t * 160 });
  const [spot] = placeConnectorLabels([{
    label: 'ally', width: 0, height: 0,
    at: horizontal(0),
    obstacles: [verticalCrossing],
  }]);

  assert.deepEqual(spot, { x: 176, y: 0 }, 'the midpoint crossing is avoided using the next along-wire slot');
});

test('a trimmed wire can point at a card hidden by a collapsed group', () => {
  const source = { x: 0, y: 0, width: 300, height: 100 };
  const hidden = { x: 2400, y: 0, width: 300, height: 100 };
  const connectors = [{ from: 'source', to: 'hidden', kind: 'mention' }];
  // The far card is inside a collapsed group, so the canvas has no visible
  // rect for it; its real place comes only from the cut-wire proxy.
  const rectFor = (endpoint) => (endpoint === 'source' ? source : null);
  let proxied = 0;
  const proxyRectFor = (endpoint) => {
    proxied += 1;
    return endpoint === 'hidden' ? hidden : null;
  };

  // Without Trim the hidden end stays hidden, exactly as before.
  assert.deepEqual(prepareConnectorGeometry(connectors, { rectFor, proxyRectFor }), []);
  assert.equal(proxied, 0);

  for (const elbow of [false, true]) {
    const prepared = prepareConnectorGeometry(connectors, {
      rectFor,
      proxyRectFor,
      routing: normalizeRouting({ cut: true, elbow }),
    });
    assert.equal(prepared.length, 1);
    assert.equal(prepared[0].edge.to, 'hidden');
    assert.equal(prepared[0].to.x, hidden.x);
    assert.equal(prepared[0].limit, CONNECTOR_CUT_SPAN);
    const [wire] = spreadConnectorCurves(prepared);
    assert.ok(wire.cut, `${elbow ? 'elbow' : 'curve'} wire is cut`);
    assert.ok(wire.cut.total > CONNECTOR_CUT_SPAN);
    assert.ok(wire.cut.x >= CONNECTOR_CUT_SPAN - 1);
  }
});

test('connectors that would share a path are spread apart', () => {
  const a = { x: 0, y: 0, width: 100, height: 50 };
  const b = { x: 300, y: 0, width: 100, height: 50 };
  const entries = [
    { from: a, to: b, key: 'first' },
    { from: a, to: b, key: 'second' },
    { from: a, to: b, key: 'third' },
    { from: b, to: a, key: 'reverse' },
  ];
  const curves = spreadConnectorCurves(entries);
  const paths = curves.map((curve) => curve.path);
  assert.equal(new Set(paths).size, paths.length, 'every wire has its own path');
  assert.equal(curves[0].path, connectorCurve(a, b).path, 'the first wire keeps its place');
  // Spread is perpendicular, in even lanes, and the caller's fields survive.
  assert.equal(curves[1].from.y - a.y, CONNECTOR_SPREAD);
  assert.equal(curves[2].from.y - a.y, -CONNECTOR_SPREAD);
  assert.equal(curves[1].key, 'second');
  assert.deepEqual(spreadConnectorCurves(entries).map((curve) => curve.path), paths, 'stable for the same order');
  // An uncrowded canvas is untouched.
  const alone = spreadConnectorCurves([{ from: a, to: b }]);
  assert.equal(alone[0].path, connectorCurve(a, b).path);
});

test('stacked connectors spread sideways, keeping their column height', () => {
  const top = { x: 0, y: 0, width: 100, height: 50 };
  const bottom = { x: 0, y: 120, width: 100, height: 50 };
  const [first, second] = spreadConnectorCurves([
    { from: top, to: bottom, vertical: true, kind: 'section' },
    { from: top, to: bottom, vertical: true, kind: 'mention' },
  ]);
  assert.notEqual(first.path, second.path);
  assert.equal(second.from.x - top.x, CONNECTOR_SPREAD);
  assert.equal(second.from.y, top.y);
  assert.equal(second.to.y, bottom.y);
});

test('a long wire is cut off at the limit, facing the card beyond it', () => {
  const from = { x: 0, y: 0, width: 300, height: 260 };
  const to = { x: 4000, y: 1200, width: 300, height: 260 };
  const full = connectorCurve(from, to);
  assert.equal(full.cut, undefined);
  const cut = connectorCurve(from, to, { limit: 500 });
  assert.ok(cut.cut);
  assert.equal(cut.cut.length, 500);
  assert.ok(cut.cut.total > 1000, `the whole wire is longer than the cut: ${cut.cut.total}`);
  // The drawn wire stops 500px along the whole curve and ends exactly there.
  let walked = 0;
  let previous = full.at(0);
  let reached = null;
  for (let i = 1; i <= 4000 && !reached; i += 1) {
    const next = full.at(i / 4000);
    walked += Math.hypot(next.x - previous.x, next.y - previous.y);
    if (walked >= 500) reached = next;
    previous = next;
  }
  assert.ok(reached);
  assert.ok(Math.hypot(cut.cut.x - reached.x, cut.cut.y - reached.y) < 2);
  assert.ok(Math.hypot(cut.at(1).x - cut.cut.x, cut.at(1).y - cut.cut.y) < 1e-9);
  // The marker faces the destination, along the curve's own tangent.
  assert.ok(Math.abs(Math.hypot(cut.cut.dir.x, cut.cut.dir.y) - 1) < 1e-9);
  assert.ok(cut.cut.dir.x > 0.8 && cut.cut.dir.y >= 0);
  // A wire that fits its limit is drawn whole, with no marker.
  const short = connectorCurve(from, { x: 600, y: 0, width: 300, height: 260 }, { limit: 500 });
  assert.equal(short.cut, undefined);
  assert.match(short.path, /^M /);
  assert.ok(CONNECTOR_CUT_SPAN > 500);
});

test('an elbow wire cuts on its first segment, pointing along it', () => {
  const from = { x: 0, y: 0, width: 300, height: 260 };
  const to = { x: 3000, y: 900, width: 300, height: 260 };
  const points = elbowPoints(from, to, false);
  const cut = connectorCurve(from, to, { elbow: true, limit: 400 });
  assert.ok(cut.cut);
  assert.deepEqual(cut.at(0), points[0]);
  // The first segment runs 1350px here, so the cut lands 400px along it.
  assert.ok(Math.abs(cut.cut.x - (points[0].x + 400)) < 1e-9);
  assert.equal(cut.cut.y, points[0].y);
  assert.deepEqual(cut.cut.dir, { x: 1, y: 0 });
  // Two points only: where it starts, and where it stops.
  assert.equal(cut.path.split(' ').filter((part) => part !== 'M' && part !== 'L').length, 4);
  const short = connectorCurve(from, { x: 600, y: 0, width: 300, height: 260 }, { elbow: true, limit: 400 });
  assert.equal(short.cut, undefined);
});

test('centreView centres a rect at the current scale', () => {
  const centred = centreView({ x: 100, y: 50, width: 300, height: 260 }, 800, 600, 2);
  assert.equal(centred.s, 2);
  assert.deepEqual({ x: centred.x, y: centred.y }, { x: -100, y: -60 });
  // The scale clamps, and a missing scale means 1:1.
  assert.equal(centreView({ x: 0, y: 0, width: 10, height: 10 }, 800, 600, 99).s, ZOOM_MAX);
  assert.equal(centreView({ x: 0, y: 0, width: 10, height: 10 }, 800, 600).s, 1);
  assert.equal(centreView(null, 800, 600), null);
  assert.equal(centreView({ x: 0, y: 0, width: 10, height: 10 }, 0, 600), null);
});

test('snapDelta lines up edges and centrelines within the threshold', () => {
  const other = { x: 200, y: 100, width: 300, height: 260 };
  // A drag whose left edge is 4px from the other's left edge snaps left.
  const drag = { x: 204, y: 300, width: 300, height: 260 };
  const snapped = snapDelta(drag, [other], 8);
  assert.equal(snapped.dx, -4);
  assert.deepEqual(snapped.guides, [{ axis: 'x', at: 200 }]);
  // Centre-to-centre also snaps: 3px out on the vertical centre.
  const centred = snapDelta({ x: 203, y: 103, width: 300, height: 260 }, [other], 8);
  assert.equal(centred.dx, -3);
  assert.equal(centred.dy, -3);
  assert.equal(centred.guides.length, 2);
  // Beyond the threshold nothing snaps and no guides draw.
  const far = snapDelta({ x: 300, y: 300, width: 300, height: 260 }, [other], 8);
  assert.deepEqual(far, { dx: 0, dy: 0, guides: [] });
  // The closest alignment wins when several are in range.
  const crowded = snapDelta(
    { x: 206, y: 500, width: 300, height: 260 },
    [{ x: 200, y: 0, width: 300, height: 260 }, { x: 210, y: 0, width: 300, height: 260 }],
    8,
  );
  assert.equal(crowded.dx, 4);
  assert.deepEqual(crowded.guides, [{ axis: 'x', at: 210 }]);
});

test('layoutSelection aligns and distributes a selected set', () => {
  const rects = [
    { key: 'a', x: 10, y: 20, width: 100, height: 40 },
    { key: 'b', x: 200, y: 90, width: 80, height: 60 },
    { key: 'c', x: 430, y: 10, width: 120, height: 30 },
  ];
  const left = layoutSelection(rects, 'left');
  assert.deepEqual([...left.values()].map(({ x }) => x), [10, 10, 10]);
  assert.deepEqual([...left.values()].map(({ y }) => y), [20, 90, 10]);
  const centred = layoutSelection(rects, 'center-x');
  assert.deepEqual([...centred.values()].map(({ x }) => x), [230, 240, 220]);
  const bottom = layoutSelection(rects, 'bottom');
  assert.deepEqual([...bottom.values()].map(({ y }) => y), [110, 90, 120]);
  const across = layoutSelection(rects, 'distribute-x');
  assert.deepEqual(across.get('a'), { x: 10, y: 20 });
  assert.deepEqual(across.get('b'), { x: 235, y: 90 });
  assert.deepEqual(across.get('c'), { x: 430, y: 10 });
  const vertical = [
    { key: 'a', x: 10, y: 0, width: 100, height: 40 },
    { key: 'b', x: 200, y: 10, width: 80, height: 40 },
    { key: 'c', x: 430, y: 200, width: 120, height: 40 },
  ];
  const down = layoutSelection(vertical, 'distribute-y');
  assert.deepEqual(down.get('b'), { x: 200, y: 100 });
  // A pair cannot be distributed and an unknown mode changes nothing.
  assert.deepEqual(layoutSelection(rects.slice(0, 2), 'distribute-x').get('b'), { x: 200, y: 90 });
  assert.deepEqual(layoutSelection(rects, 'sideways').get('b'), { x: 200, y: 90 });
});

test('canvasHealth finds orphans and thin groups', () => {
  const model = parseNotes(VEIN);
  // VEIN: Fieldwork (h1) > Sieve series (h2) > Composition (h3), and a second
  // Composition (h2) linking [[Sieve series]]. Every note has a wire.
  const healthy = canvasHealth(model, { relations: {}, groups: {} });
  assert.equal(healthy.notes, 4);
  assert.deepEqual(healthy.orphans, []);
  assert.deepEqual(healthy.thinGroups, []);
  // A lone flat card attached to nothing is an orphan; a card in a group is not.
  const flat = parseNotes('# Alone\n\ntext\n\n# Linked\n\nsee [[Alone]]\n');
  const withOrphan = canvasHealth(flat, { relations: {}, groups: {} });
  assert.deepEqual(withOrphan.orphans.map((orphan) => orphan.anchor), []);
  const lone = parseNotes('# Alone\n\ntext\n\n# Also alone\n\nmore\n');
  const isolated = canvasHealth(lone, { relations: {}, groups: {} });
  assert.deepEqual(isolated.orphans.map((orphan) => orphan.anchor), ['alone', 'also-alone']);
  const grouped = canvasHealth(lone, { relations: {}, groups: { g: { members: ['alone', 'also-alone'] } } });
  assert.deepEqual(grouped.orphans, []);
  assert.deepEqual(grouped.thinGroups, []);
  const thin = canvasHealth(lone, { relations: {}, groups: { g: { members: ['alone'], name: 'Thin' } } });
  assert.deepEqual(thin.thinGroups, [{ id: 'g', name: 'Thin' }]);
  assert.deepEqual(thin.orphans.map((orphan) => orphan.anchor), ['also-alone']);
});

test('countWords and noteStats summarise the canvas', () => {
  assert.equal(countWords('  '), 0);
  assert.equal(countWords('one two  three'), 3);
  const stats = noteStats(parseNotes(VEIN));
  assert.equal(stats.notes, 4);
  assert.equal(stats.associations, 2);
  assert.equal(stats.links, 2);
  assert.equal(stats.tags, 1);
});
