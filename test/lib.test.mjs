import assert from "node:assert/strict";
import { splitSections, makeCards, makeQuiz, buildPlan, gradeCard, freeSegments, topicStats, validateImport, searchSections, dstr, addDays, makeClozeCards, makeQuizFromNotes, editCard, deleteCard, dueQueue, queueStats, rescheduleMissed, docSearch, backupStatus, BACKUP_VERSION, sourceLabel } from "../public/lib.js";

const text = [
  "Photosynthesis Basics\nPhotosynthesis is the process by which plants convert light energy into chemical energy stored in glucose. Chlorophyll is the green pigment that absorbs light mostly in the red and blue wavelengths. The light reactions take place in the thylakoid membranes of the chloroplast. The Calvin cycle uses 3 molecules of carbon dioxide to build sugars in the stroma.",
  "Cell Respiration\nRespiration is the process of releasing energy from glucose inside mitochondria of the cell. Glycolysis occurs in the cytoplasm and produces 2 molecules of pyruvate from each glucose. The Krebs cycle takes place in the mitochondrial matrix and generates carrier molecules. Oxygen is the final electron acceptor in the electron transport chain. Fermentation happens when oxygen is absent from the cell environment."
];
const secs = splitSections(text);
assert.ok(secs.length >= 2, "sections " + secs.length);
const cards = secs.flatMap((s) => makeCards(s, "bio"));
assert.ok(cards.length >= 5, "cards " + cards.length);
assert.ok(cards.some((c) => c.kind === "def"));
const quiz = makeQuiz(cards, 8);
assert.ok(quiz.length >= 3);
for (const q of quiz) { assert.ok(q.options[q.answer] !== undefined); assert.equal(new Set(q.options).size, q.options.length); }

const g = gradeCard(cards[0], 4); assert.equal(g.interval, 1);
const g2 = gradeCard(g, 0); assert.equal(g2.lapses, 1);

const segs = freeSegments(new Date(2026, 10, 16), "16:00", "21:00", [{ days: [1], start: "17:00", end: "18:00" }]);
assert.deepEqual(segs, [[960, 1020], [1080, 1260]]);

const now = new Date(2026, 10, 14, 8, 0);
const st = { subjects: [{ id: "bio", name: "Biology", testDate: dstr(addDays(now, 10)) }], dailyMinutes: 90, winStart: "16:00", winEnd: "21:00", busy: [{ days: [0, 1, 2, 3, 4, 5, 6], start: "18:00", end: "19:00" }] };
const plan = buildPlan(st, { bio: secs }, now);
assert.equal(plan.days.length, 11);
for (const d of plan.days) { assert.ok(d.blocks.length <= 3); for (const b of d.blocks) assert.ok(!(b.start < "19:00" && b.end > "18:00"), "overlaps busy " + b.start); }
assert.ok(plan.days[0].blocks.some((b) => b.type === "learn"));
assert.equal(plan.days.at(-1).blocks[0].type, "test");
const ids = plan.days.flatMap((d) => d.blocks.map((b) => b.id)); assert.equal(new Set(ids).size, ids.length);

const stats = topicStats([{ topicId: "a", topic: "A", correct: false }, { topicId: "a", topic: "A", correct: false }, { topicId: "b", topic: "B", correct: true }, { topicId: "b", topic: "B", correct: true }], []);
assert.equal(stats[0].topicId, "a");
assert.ok(searchSections("where does glycolysis occur", secs).length);
assert.throws(() => validateImport({}));
validateImport({ app: "study-deck", state: { subjects: [] }, docs: [] });
console.log("all tests passed");

// six-item upgrade coverage
const cloze = makeClozeCards(secs[0], "bio");
assert.ok(cloze.length >= 1, "cloze " + cloze.length);
assert.ok(cloze[0].q.includes("_____"));
const qn = makeQuizFromNotes(secs, 6);
assert.ok(qn.length >= 1, "notes quiz " + qn.length);
for (const q of qn) assert.ok(q.explain.includes("From your notes"));
const ed = editCard(cards[0], { q: "  New Q  ", a: "New A" });
assert.equal(ed.q, "New Q"); assert.equal(ed.a, "New A"); assert.equal(ed.edited, true);
assert.equal(deleteCard(ed).deleted, true);
const nowTs = Date.now();
const cOld = { id: "a", q: "q", a: "a", due: nowTs - 2 * 86400000, reps: 2, lapses: 0 };
const cNew = { id: "b", q: "q", a: "a", due: 0, reps: 0, lapses: 0 };
const cFuture = { id: "c", q: "q", a: "a", due: nowTs + 86400000, reps: 3, lapses: 0 };
assert.equal(dueQueue([cFuture, cNew, cOld]).length, 2);
assert.equal(queueStats([cOld, cNew, cFuture]).due, 2);

const missed = rescheduleMissed([{ date: "2026-11-10", blocks: [{ id: "m1", date: "2026-11-10", start: "16:00", end: "16:25", subjectId: "bio", subject: "Biology", type: "learn", label: "Learn X" }] }], {}, { subjects: [{ id: "bio", name: "Biology", testDate: "2026-11-20" }], dailyMinutes: 90, winStart: "16:00", winEnd: "21:00", busy: [] }, new Date(2026, 10, 15, 8, 0));
assert.equal(missed.length, 1); assert.ok(missed[0].carried || missed[0].unscheduled); if (!missed[0].unscheduled) assert.ok(missed[0].date >= "2026-11-15", "carried " + missed[0].date);
const hits = docSearch("glycolysis", secs);
assert.ok(hits.length >= 1 && hits[0].hits.length >= 1);
assert.ok(backupStatus({ lastExportAt: 0, lastImportAt: 0, docsWithPdf: 0, docsTotal: 2 }).text.includes("Never backed up"));
assert.ok(backupStatus({ lastExportAt: Date.now(), lastImportAt: 0, docsWithPdf: 1, docsTotal: 2 }).tone === "ok");
assert.equal(BACKUP_VERSION, 2);
assert.throws(() => validateImport({ app: "study-deck", state: { subjects: [] }, docs: [], version: 2 }));
assert.ok(sourceLabel({ src: { title: "Sec 1", page: 3 }, topic: "T" }).includes("Sec 1"));
console.log("upgrade tests passed");

// local-strength pass
import { highlightText, checkAnswerLocal, searchCards, pickDistractors } from "../public/lib.js";
assert.equal(highlightText("a & b test", "test"), "a &amp; b <mark>test</mark>");
assert.equal(queueStats([cOld, cNew, cFuture]).overdue, 1, "new cards are not overdue");
const chk = checkAnswerLocal("where does glycolysis occur", "Glycolysis occurs in the cytoplasm and produces pyruvate", secs);
assert.ok(chk.found && chk.score >= 6 && chk.covered.length >= 2, JSON.stringify(chk));
assert.ok(searchCards(cards, "photosynthesis").length >= 1);
assert.ok(pickDistractors("100", ["100", "200", "mitochondria", "300", "400", "glucose"]).every((x) => /\d/.test(x)));
const manySubs = { subjects: ["a", "b", "c"].map((id) => ({ id, name: id.toUpperCase(), testDate: dstr(addDays(now, 6)) })), dailyMinutes: 25, winStart: "16:00", winEnd: "21:00", busy: [], weak: {} };
const rotPlan = buildPlan(manySubs, { a: secs, b: secs, c: secs }, now);
const served = new Set(rotPlan.days.flatMap((d) => d.blocks.map((b) => b.subject)));
assert.equal(served.size, 3, "one slot/day rotates all subjects: " + [...served]);
const carriedDonePlan = rescheduleMissed([{ date: "2026-11-10", blocks: [{ id: "m1", date: "2026-11-10", start: "16:00", end: "16:25", subjectId: "bio", subject: "Biology", type: "learn", label: "Learn X" }] }], { "m1~2026-11-16": true }, { subjects: [{ id: "bio", name: "Biology", testDate: "2026-11-20" }], dailyMinutes: 90, winStart: "16:00", winEnd: "21:00", busy: [] }, new Date(2026, 10, 15, 8, 0));
assert.equal(carriedDonePlan.length, 0, "completed carried block does not reappear");
console.log("local-strength tests passed");

// section carousel: every tab angle puts that same tab at the front
import { navAngleForIndex, navFrontIndex } from "../public/lib.js";
for (let i = 0; i < 9; i++) {
  assert.equal(navFrontIndex(navAngleForIndex(i, 9), 9), i, "front index " + i);
  assert.equal(((navAngleForIndex(i, 9) + i * 40) % 360 + 360) % 360, 0, "angle+face " + i);
}
assert.equal(navFrontIndex(navAngleForIndex(3, 9), 9), 3, "Cards front, not Ask");
console.log("nav-sync tests passed");

// carousel drag: one swipe crosses several sections, flick momentum to ~4,
// slow release snaps nearest, snap preserves revolutions
import { navDragAngle, navSnapAngle, navProjectedAngle, NAV_DRAG_DEG_PER_PX } from "../public/lib.js";
assert.equal(NAV_DRAG_DEG_PER_PX, 0.8);
for (let i = 0; i < 9; i++) {
  const a = navAngleForIndex(i, 9);
  // 200px left swipe = 160deg = four sections forward in one drag
  assert.equal(navFrontIndex(navDragAngle(a, -200), 9), (i + 4) % 9, "one swipe +4 from " + i);
  assert.equal(navFrontIndex(navDragAngle(a, 200), 9), (i + 5) % 9, "one swipe -4 from " + i);
  // hard flick adds up to four sections of momentum, capped there
  assert.equal(navFrontIndex(navProjectedAngle(a, -2, 9), 9), (i + 4) % 9, "flick +4 from " + i);
  assert.equal(navFrontIndex(navProjectedAngle(a, 2, 9), 9), (i + 5) % 9, "flick -4 from " + i);
  assert.equal(navProjectedAngle(a, -9, 9), navProjectedAngle(a, -2, 9), "momentum capped " + i);
  // slow release: no projection, nearest card wins either side of halfway
  assert.equal(navProjectedAngle(a - 19, 0, 9), a, "slow snap back " + i);
  assert.equal(navProjectedAngle(a - 21, 0.05, 9), a - 40, "slow snap forward " + i);
  // snap keeps whole revolutions instead of unwinding
  assert.equal(navSnapAngle(a - 360 - 10, 9), a - 360, "snap revolution " + i);
}
console.log("nav-drag tests passed");

// slide PDFs: geometry, tables, sparse slides, vision merge
import { itemsToLines, detectTables, tableFacts, slideSections, isSlideDeck, validateVision, mergeVision, checkAnswerLocal as chkLocal } from "../public/lib.js";
const slideItems = [
  { str: "Cell Energy", x: 40, y: 500, w: 180, h: 32, fontSize: 32 },
  { str: "• Mitochondria produces most ATP in the cell", x: 40, y: 440, w: 420, h: 18, fontSize: 18 },
  { str: "Organelle", x: 40, y: 380, w: 90, h: 16, fontSize: 16 },
  { str: "ATP yield", x: 260, y: 380, w: 90, h: 16, fontSize: 16 },
  { str: "Location", x: 460, y: 380, w: 90, h: 16, fontSize: 16 },
  { str: "Mitochondria", x: 40, y: 350, w: 110, h: 16, fontSize: 16 },
  { str: "36", x: 260, y: 350, w: 30, h: 16, fontSize: 16 },
  { str: "Cytoplasm", x: 460, y: 350, w: 100, h: 16, fontSize: 16 },
  { str: "Chloroplast", x: 40, y: 320, w: 110, h: 16, fontSize: 16 },
  { str: "18", x: 260, y: 320, w: 30, h: 16, fontSize: 16 },
  { str: "Leaf cells", x: 460, y: 320, w: 90, h: 16, fontSize: 16 },
];
const lines = itemsToLines(slideItems);
assert.equal(lines[0].text, "Cell Energy");
assert.ok(lines.some((l) => l.cells.length === 3), "table row cells: " + JSON.stringify(lines));
const tables = detectTables(lines);
assert.equal(tables.length, 1); assert.deepEqual(tables[0].headers, ["Organelle", "ATP yield", "Location"]);
assert.ok(tableFacts(tables[0]).some((f) => f.label === "Mitochondria ATP yield" && f.value === "36"));
const slidePages = [
  { page: 1, width: 960, height: 540, lines, imageCount: 1, pathOps: 5 },
  { page: 2, width: 960, height: 540, lines: itemsToLines([{ str: "Diagram", x: 40, y: 500, w: 120, h: 30, fontSize: 30 }]), imageCount: 1, pathOps: 80 },
];
assert.ok(isSlideDeck(slidePages));
const slideSecs = slideSections(slidePages);
assert.equal(slideSecs.length, 2, "sparse slide kept");
assert.equal(slideSecs[0].title, "Cell Energy");
assert.ok(slideSecs[0].text.includes("| Organelle | ATP yield | Location |"), "markdown table");
assert.ok(slideSecs[0].text.includes("Mitochondria ATP yield is 36."), "fact sentence");
assert.ok(slideSecs[1].meta.sparse && slideSecs[1].meta.needsVision, "diagram slide needs vision");
const slideCards = slideSecs.flatMap((s) => makeCards(s, "bio"));
assert.ok(slideCards.some((c) => c.kind === "table" && c.a === "36"), "table card: " + JSON.stringify(slideCards));
assert.ok(makeQuizFromNotes(slideSecs, 10).some((q) => q.q.includes("ATP yield")), "table quiz");
assert.ok(docSearch("ATP yield", slideSecs).length >= 1, "table search");
assert.ok(searchSections("mitochondria ATP yield", slideSecs).length >= 1, "Ask search table fact");
const merged = mergeVision(slideSecs[1], { title: "Krebs Diagram", bullets: ["Acetyl-CoA enters the cycle"], labels: ["NADH carries electrons"], caption: "Diagram of the Krebs cycle in mitochondria", table: null, text: "Diagram. Carbon dioxide is released." });
assert.equal(merged.title, "Diagram", "typed title kept");
assert.ok(merged.text.includes("NADH carries electrons") && merged.meta.visionDone);
assert.equal(merged.text.split("Carbon dioxide is released").length, 2, "vision text deduped vs title line");
assert.throws(() => validateVision({ bullets: [] }));
assert.throws(() => validateImport({ app: "study-deck", state: { subjects: [] }, docs: [{ name: "x", sections: [{ title: "t", text: "y", facts: [{ label: 1 }] }] }] }));
validateImport({ app: "study-deck", state: { subjects: [] }, docs: [{ name: "x", sections: [{ title: "t", text: "y", meta: { slide: true }, facts: [{ label: "A B", value: "36", sentence: "A B is 36." }] }] }] });
console.log("slide tests passed");
