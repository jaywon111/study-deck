// Pure logic: no DOM, no network. Tested in test/lib.test.mjs
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const BLOCK = 25, BREAK = 5;

export const pad = (n) => String(n).padStart(2, "0");
export const dstr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const parseD = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
export const toMin = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };
export const fromMin = (m) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;

// ---------- text -> sections ----------
const isHeading = (l) => {
  const t = l.trim();
  if (t.length < 4 || t.length > 80) return false;
  if (/[.,;:]$/.test(t)) return false;
  if (!/^[A-Z0-9]/.test(t)) return false;
  const words = t.split(/\s+/);
  if (words.length > 10) return false;
  return /^(chapter|unit|section|topic|lesson|part)\b/i.test(t) || /^\d+(\.\d+)*[ .)]\s*\S/.test(t) || t === t.toUpperCase() || words.filter((w) => /^[A-Z]/.test(w)).length >= Math.ceil(words.length * 0.7);
};

export function splitSections(pageTexts, maxChars = 3500) {
  const out = [];
  let cur = null;
  const push = () => { if (cur && cur.text.trim().length > 80) out.push(cur); cur = null; };
  pageTexts.forEach((pt, i) => {
    const lines = pt.split("\n").map((l) => l.trim()).filter(Boolean);
    for (const line of lines) {
      if (isHeading(line) && (!cur || cur.text.length > 200 || cur.text.length === 0)) {
        if (cur && cur.text.length === 0) { cur.title = line; continue; }
        push();
        cur = { id: uid(), title: line, text: "", page: i + 1 };
        continue;
      }
      if (!cur) cur = { id: uid(), title: `Pages ${i + 1}+`, text: "", page: i + 1 };
      cur.text += line + " ";
      if (cur.text.length > maxChars) { const t = cur.title.replace(/ \(cont\.\)$/, ""); push(); cur = { id: uid(), title: t + " (cont.)", text: "", page: i + 1 }; }
    }
  });
  push();
  if (!out.length) {
    const all = pageTexts.join(" ").trim();
    if (all.length > 40) out.push({ id: uid(), title: "Document", text: all.slice(0, maxChars * 3), page: 1 });
  }
  return out;
}

// ---------- slides: geometry, tables, vision merge ----------
// Slide PDFs are not prose: sparse bullets, columns, tables, diagrams.
// Each slide becomes its own section (sparse ones kept), table cells become
// searchable "header: value" facts, and image/diagram slides can be enriched
// by Gemini vision (mergeVision) with a local-only fallback.
export const MAX_PDF_BYTES = 40 * 1024 * 1024;
export const VISION_PAGE_CAP = 20;
export const SECTION_TEXT_CAP = 8000;
export const DOC_TEXT_CAP = 400000;

export const normLine = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const cleanCell = (s) => String(s || "").replace(/\s+/g, " ").replace(/\|/g, "/").trim().slice(0, 160);

// items: [{str,x,y,w,h,fontSize}] in PDF points, y up. Returns visual lines
// top-to-bottom: [{text,cells,fontSize,x,y,bullet}]
export function itemsToLines(items) {
  const its = (items || []).filter((i) => i && String(i.str || "").trim())
    .map((i) => ({ str: String(i.str).replace(/\s+/g, " ").trim(), x: +i.x || 0, y: +i.y || 0, w: +i.w || 0, fontSize: +i.fontSize || +i.h || 12 }))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const rows = [];
  for (const it of its) {
    const tol = Math.max(2, it.fontSize * 0.55);
    const row = rows.find((r) => Math.abs(r.y - it.y) <= tol);
    if (row) { row.items.push(it); row.fontSize = Math.max(row.fontSize, it.fontSize); }
    else rows.push({ y: it.y, fontSize: it.fontSize, items: [it] });
  }
  return rows.sort((a, b) => b.y - a.y).map((row) => {
    const sorted = row.items.sort((a, b) => a.x - b.x);
    const cells = [];
    let cur = null, prevEnd = null;
    for (const it of sorted) {
      const gap = prevEnd === null ? 0 : it.x - prevEnd;
      // A wide horizontal gap means a new column / table cell, not a space.
      if (cur !== null && gap > Math.max(28, row.fontSize * 2.2)) { cells.push(cur.trim()); cur = it.str; }
      else cur = cur === null ? it.str : cur + (gap > row.fontSize * 0.25 ? " " : "") + it.str;
      prevEnd = it.x + it.w;
    }
    if (cur !== null && cur.trim()) cells.push(cur.trim());
    const text = cells.join(" | ");
    return { text, cells, fontSize: row.fontSize, x: sorted[0]?.x || 0, y: row.y, bullet: /^[•·▪◦\-–—*]\s+/.test(text) };
  }).filter((l) => l.text.trim());
}

// Consecutive multi-cell lines with a consistent column count = a table.
export function detectTables(lines) {
  const tables = [];
  let run = [];
  const flush = () => {
    if (run.length >= 2) {
      const cols = Math.max(...run.map((r) => r.cells.length));
      const rows = run.map((r) => Array.from({ length: cols }, (_, i) => cleanCell(r.cells[i] || "")));
      if (rows[0].filter(Boolean).length >= 2) tables.push({ headers: rows[0], rows: rows.slice(1) });
    }
    run = [];
  };
  for (const l of lines || []) {
    if (l.cells && l.cells.length >= 2) {
      if (run.length && Math.abs(l.cells.length - run[0].cells.length) > 1) flush();
      run.push(l);
    } else flush();
  }
  flush();
  return tables.filter((t) => t.rows.length >= 1);
}
export function tableMarkdown(table) {
  const head = table.headers.map(cleanCell);
  const lines = [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`];
  for (const r of table.rows.slice(0, 40)) lines.push(`| ${head.map((_, i) => cleanCell(r[i] || "")).join(" | ")} |`);
  return lines.join("\n");
}
// "Mitochondria ATP yield: 36" facts + a sentence form, so cards, quiz,
// search and Ask (which work on sentences) can use table data.
export function tableFacts(table) {
  const facts = [];
  const head = table.headers.map(cleanCell);
  for (const r of table.rows.slice(0, 40)) {
    const label = cleanCell(r[0] || "");
    for (let j = 1; j < head.length; j++) {
      const value = cleanCell(r[j] || "");
      if (!value || !head[j]) continue;
      const name = label ? `${label} ${head[j]}` : head[j];
      facts.push({ label: name, value, sentence: `${name} is ${value}.` });
    }
    if (label && r.slice(1).some(Boolean) && head.length === 2) { /* covered above */ }
  }
  return facts.slice(0, 80);
}

const asSentence = (l) => {
  const t = l.replace(/^[•·▪◦\-–—*]\s+/, "").trim();
  if (!t) return "";
  return /[.!?:]$/.test(t) ? t : t + ".";
};

// pages: [{page,width,height,lines,imageCount,pathOps}]
export function slideSections(pages) {
  return (pages || []).map((p) => {
    const lines = p.lines || [];
    const tables = detectTables(lines);
    const facts = tables.flatMap(tableFacts);
    const tableLineTexts = new Set();
    // Title: biggest font near the top, else first line, else Slide N.
    const byFont = [...lines].sort((a, b) => b.fontSize - a.fontSize || b.y - a.y);
    const titleLine = byFont[0] && byFont[0].text.length <= 90 && !byFont[0].text.includes(" | ") ? byFont[0] : lines[0];
    const title = (titleLine ? titleLine.text.replace(/^[•·▪◦\-–—*]\s+/, "").trim() : "") || `Slide ${p.page}`;
    const body = [];
    for (const l of lines) {
      if (l === titleLine) continue;
      if (l.cells && l.cells.length >= 2) { tableLineTexts.add(l.text); continue; } // rendered as markdown below
      const s = asSentence(l.text);
      if (s) body.push(l.bullet ? `• ${s}` : s);
    }
    for (const t of tables) body.push(tableMarkdown(t));
    for (const f of facts) body.push(f.sentence);
    let text = body.join("\n").trim();
    const sparse = text.replace(/[^A-Za-z0-9]/g, "").length < 80;
    if (!text) text = `${title}. (Slide ${p.page}: mostly image or diagram, little typed text.)`;
    const needsVision = sparse || (p.imageCount > 0 && text.length < 900) || ((p.pathOps || 0) > 40 && text.length < 500);
    return {
      id: uid(), title: title.slice(0, 90), text: text.slice(0, SECTION_TEXT_CAP), page: p.page,
      facts: facts.slice(0, 40),
      meta: { slide: true, page: p.page, imageCount: p.imageCount || 0, pathOps: p.pathOps || 0, tables: tables.length, sparse, needsVision, visionDone: false },
    };
  });
}
export function isSlideDeck(pages) {
  if (!pages || pages.length < 2) return false;
  const landscape = pages.filter((p) => p.width > p.height * 1.12).length;
  const avgChars = pages.reduce((a, p) => a + (p.lines || []).reduce((x, l) => x + l.text.length, 0), 0) / pages.length;
  const imaged = pages.filter((p) => p.imageCount > 0).length;
  return landscape >= Math.ceil(pages.length / 2) || (avgChars < 900 && imaged >= Math.ceil(pages.length / 3));
}

// Vision output is untrusted model JSON: validate + cap everything.
export function validateVision(data) {
  if (!data || typeof data !== "object") throw new Error("vision output not an object");
  const str = (x, n) => String(x || "").replace(/\s+/g, " ").trim().slice(0, n);
  const list = (x, n, len) => (Array.isArray(x) ? x.map((v) => str(v, len)).filter(Boolean).slice(0, n) : []);
  let table = null;
  const rawTable = data.table && typeof data.table === "object" ? data.table : null;
  if (rawTable && Array.isArray(rawTable.headers) && Array.isArray(rawTable.rows)) {
    const headers = rawTable.headers.map((h) => cleanCell(h)).filter(Boolean).slice(0, 8);
    const rows = rawTable.rows.filter(Array.isArray).slice(0, 40)
      .map((r) => headers.map((_, i) => cleanCell(r[i] || ""))).filter((r) => r.some(Boolean));
    if (headers.length >= 2 && rows.length) table = { headers, rows };
  }
  const out = {
    title: str(data.title, 90), bullets: list(data.bullets, 20, 300),
    labels: list(data.labels, 30, 120), caption: str(data.caption, 500),
    text: str(data.text, 4000), table,
  };
  if (!out.title && !out.bullets.length && !out.labels.length && !out.caption && !out.text && !out.table)
    throw new Error("vision output empty");
  return out;
}

// Merge vision extraction into a slide section, deduped against typed text.
export function mergeVision(section, vision, provider = "gemini") {
  const v = validateVision(vision);
  const seen = new Set(section.text.split("\n").map(normLine).filter(Boolean));
  const add = [];
  const pushLine = (line) => {
    const key = normLine(line);
    if (!key || seen.has(key)) return;
    // Skip lines already contained in typed text (diagram labels typed too).
    if ([...seen].some((s) => s.length > 12 && (s.includes(key) || key.includes(s)))) return;
    seen.add(key); add.push(line);
  };
  if (v.caption) pushLine(asSentence(v.caption));
  for (const b of v.bullets) pushLine(`• ${asSentence(b)}`);
  for (const l of v.labels) pushLine(asSentence(l));
  const newFacts = [];
  if (v.table) {
    pushLine(tableMarkdown(v.table));
    for (const f of tableFacts(v.table)) { pushLine(f.sentence); newFacts.push(f); }
  }
  if (v.text) for (const part of v.text.split(/(?<=[.!?])\s+/)) pushLine(asSentence(part));
  const title = /^Slide \d+$/.test(section.title) && v.title ? v.title : section.title;
  return {
    ...section, title,
    text: [section.text, ...add].join("\n").slice(0, SECTION_TEXT_CAP),
    facts: [...(section.facts || []), ...newFacts].slice(0, 40),
    meta: { ...(section.meta || {}), visionDone: true, visionProvider: provider, tables: (section.meta?.tables || 0) + (v.table ? 1 : 0), needsVision: false },
  };
}

// ---------- cards and quizzes (no AI) ----------
export const sentences = (text) => String(text || "").split("\n")
  .flatMap((line) => {
    const t = line.trim();
    if (!t || t.startsWith("|") || t.startsWith("(")) return []; // table markdown / placeholders
    return t.replace(/^[•·▪◦\-–—*]\s+/, "").replace(/\s+/g, " ")
      .split(/(?<=[.!?])\s+(?=[A-Z0-9"(])/).map((s) => s.trim());
  })
  .filter((s) => s.length > 18 && s.length < 320 && !s.includes("mostly image or diagram"));
const shuffle = (arr, rnd = Math.random) => { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const STOP = new Set("the a an and or of to in on for with that this these those is are was were be been by as at from it its which who whom their there than then also can may will would should could into such not have has had more most other some any each".split(" "));
export const keywords = (s) => (s.match(/[A-Za-z][A-Za-z-]{3,}/g) || []).filter((w) => !STOP.has(w.toLowerCase()));

const BAD_SUBJECT = /^(it|this|that|there|they|he|she|we|you|one|each|both|all|most|many|some|the following|in|on|for|when|where|which)$/i;
export function makeCards(section, subjectId, max = 12) {
  const cards = [];
  const seen = new Set();
  // Table facts first: "What is Mitochondria ATP yield?" -> "36".
  for (const f of section.facts || []) {
    if (cards.length >= Math.min(max, 8)) break;
    const q = `What is ${f.label}?`;
    if (seen.has(q.toLowerCase()) || !f.value) continue;
    seen.add(q.toLowerCase());
    cards.push(newCard(subjectId, section, q, f.value, "table", f.sentence || `${f.label}: ${f.value}`));
  }
  const defRe = /^(?:An?\s+|The\s+)?([A-Z][\w\s-]{2,50}?)\s+(is defined as|is called|refers to|means|is|are)\s+(.{15,260})$/;
  for (const s of sentences(section.text)) {
    if (cards.length >= max) break;
    const m = s.match(defRe);
    const subject = m ? m[1].trim().replace(/^the\s+/i, "") : "";
    if (m && subject.split(" ").length <= 6 && !BAD_SUBJECT.test(subject)) {
      const q = `What ${m[2] === "are" ? "are" : "is"} ${subject}?`;
      if (seen.has(q.toLowerCase())) continue;
      seen.add(q.toLowerCase());
      const answer = m[3].replace(/[.!?]$/, "").trim();
      cards.push({ ...newCard(subjectId, section, q, answer.charAt(0).toUpperCase() + answer.slice(1), "def", s) });
      continue;
    }
    const cz = makeCloze(s);
    if (cz && !seen.has(cz.q.toLowerCase())) {
      seen.add(cz.q.toLowerCase());
      cards.push(newCard(subjectId, section, cz.q, cz.a, "cloze", s));
    }
  }
  return cards;
}
function newCard(subjectId, section, q, a, kind, ctx) {
  const src = section.docId || section.docName ? { docId: section.docId || null, docName: section.docName || null, sectionId: section.id, title: section.title, page: section.page || null } : { docId: null, docName: null, sectionId: section.id, title: section.title, page: section.page || null };
  return { id: uid(), subjectId, topicId: section.id, topic: section.title, q, a, kind, ctx: ctx || a, src, ease: 2.5, interval: 0, due: 0, reps: 0, lapses: 0, created: Date.now(), edited: false, deleted: false };
}

export function makeCloze(sentence) {
  const clean = sentence.replace(/\s+/g, " ").trim();
  if (clean.length <= 34) return null;
  // Prefer a meaningful term: number with unit context, capitalised term
  // mid-sentence, then a mid-length content word. Longest-word picking
  // produced obscure blanks nobody could answer.
  const words = [...clean.matchAll(/[A-Za-z][A-Za-z-]{3,}/g)]
    .map((m) => ({ w: m[0], at: m.index }))
    .filter(({ w }) => !STOP.has(w.toLowerCase()) && w.length <= 16);
  const num = clean.match(/\b\d[\d,.]*\s?(?:%|kg|g|mg|km|m|cm|mm|hours?|minutes?|seconds?|days?|years?|degrees?|molecules?|cells?)?\b/i);
  let target = null;
  if (num && /\d/.test(num[0]) && num[0].trim().length > 1 && /[%a-z]/i.test(num[0].replace(/[\d,.\s]/g, ""))) target = num[0].trim();
  if (!target) {
    const cap = words.find(({ w, at }) => at > 0 && /^[A-Z]/.test(w));
    const scored = words
      .map((x) => ({ ...x, score: (x.w.length >= 5 && x.w.length <= 12 ? 3 : 0) + (x.at > 10 ? 1 : 0) - (x.w.length > 13 ? 2 : 0) }))
      .sort((a, b) => b.score - a.score || a.at - b.at);
    target = (cap && cap.w) || (scored[0] && scored[0].w) || null;
  }
  if (!target) return null;
  const re = new RegExp(`\\b${target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
  if (!re.test(clean)) return null;
  return { q: clean.replace(re, "_____"), a: target, sentence: clean };
}

export function makeClozeCards(section, subjectId, max = 12) {
  const out = [];
  for (const s of sentences(section.text)) {
    if (out.length >= max) break;
    const cz = makeCloze(s);
    if (cz) out.push(newCard(subjectId, section, cz.q, cz.a, "cloze", cz.sentence));
  }
  return out;
}

export function makeQuizFromNotes(sections, n = 10, rnd = Math.random) {
  const items = [];
  for (const sec of sections) {
    // Table facts quiz cleanly: blank the value, distractors are other values.
    for (const f of sec.facts || []) {
      if (f.value && f.sentence) items.push({ q: `What is ${f.label}?`, a: f.value, sentence: f.sentence, sec });
    }
    for (const s of sentences(sec.text)) {
      const cz = makeCloze(s);
      if (cz) items.push({ ...cz, sec });
    }
  }
  const pool = shuffle(items, rnd).slice(0, n);
  const answers = [...new Set(items.map((x) => x.a))];
  const qs = [];
  for (const it of pool) {
    const wrong = pickDistractors(it.a, answers, rnd);
    if (wrong.length < 2) continue;
    const opts = shuffle([it.a, ...wrong], rnd);
    qs.push({ id: uid(), topicId: it.sec.id, topic: it.sec.title, subjectId: it.sec.subjectId || null, q: it.q, options: opts, answer: opts.indexOf(it.a), explain: `From your notes (${it.sec.title}): ${it.sentence}` });
  }
  return qs;
}

// Distractors of the same type (number vs word), similar length, unique
// ignoring case, so options cannot be eliminated by shape alone.
export function pickDistractors(answer, pool, rnd = Math.random, count = 3) {
  const isNum = /\d/.test(answer);
  const norm = (x) => String(x).trim().toLowerCase();
  const cands = [...new Map(pool.filter((x) => norm(x) !== norm(answer)).map((x) => [norm(x), x])).values()]
    .sort((a, b) => {
      const score = (x) => (/\d/.test(x) === isNum ? 0 : 10) + Math.abs(String(x).length - String(answer).length) / 8;
      return score(a) - score(b);
    });
  const sameType = cands.filter((x) => /\d/.test(x) === isNum);
  const near = sameType.length >= count ? sameType.slice(0, count + 3) : cands.slice(0, count + 3);
  return shuffle(near, rnd).slice(0, count);
}

export function editCard(card, { q, a } = {}) {
  const c = { ...card, edited: true };
  if (typeof q === "string" && q.trim()) c.q = q.trim();
  if (typeof a === "string" && a.trim()) c.a = a.trim();
  if (c.kind === "cloze" && typeof q === "string" && q.trim()) c.ctx = q.trim();
  return c;
}

export function deleteCard(card) { return { ...card, deleted: true }; }

export function dueQueue(cards, now = Date.now()) {
  // Overdue reviews first, then learning, new cards last (due=0 is "new",
  // not "overdue since 1970").
  const rank = (c) => (c.reps > 0 && c.due > 0 && c.due < now - 86400000 ? 0 : c.reps > 0 ? 1 : 2);
  return cards.filter((c) => !c.deleted && c.due <= now)
    .sort((x, y) => rank(x) - rank(y) || (x.due || now) - (y.due || now) || y.lapses - x.lapses || x.id.localeCompare(y.id));
}

export function queueStats(cards, now = Date.now()) {
  const live = cards.filter((c) => !c.deleted);
  const due = live.filter((c) => c.due <= now);
  return { total: live.length, due: due.length, overdue: due.filter((c) => c.due > 0 && c.due < now - 86400000).length, newCards: live.filter((c) => c.reps === 0 && c.due <= now).length, learning: live.filter((c) => c.reps > 0 && c.due <= now).length, future: live.length - due.length };
}

export function gradeCard(card, quality, now = Date.now()) {
  // quality: 0 again, 3 hard, 4 good, 5 easy
  const c = { ...card };
  if (quality < 3) { c.lapses++; c.reps = 0; c.interval = 0; c.due = now + 10 * 60 * 1000; }
  else {
    c.reps++;
    const base = c.reps === 1 ? 1 : c.reps === 2 ? 3 : Math.max(1, Math.round(c.interval * c.ease));
    c.interval = quality === 3 ? Math.max(1, Math.round(base * 0.6)) : quality === 5 ? Math.round(base * 1.3) : base;
    c.due = now + c.interval * 86400000;
  }
  c.ease = Math.max(1.3, c.ease + 0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
  return c;
}
export const dueCards = (cards, now = Date.now()) => dueQueue(cards, now);

export function sourceLabel(card) {
  const s = card && (card.src || {});
  const bits = [s.docName, s.title, s.page ? `p.${s.page}` : null].filter(Boolean);
  return bits.length ? `From: ${bits.join(" · ")}` : card && card.topic ? `From: ${card.topic}` : "From: your notes";
}

export function makeQuiz(cards, n = 10, rnd = Math.random) {
  const cloze = cards.filter((c) => c.kind === "cloze");
  const defs = cards.filter((c) => c.kind === "def");
  const pool = shuffle(cards.filter((c) => c.kind === "cloze" || c.kind === "def" || c.kind === "table"), rnd).slice(0, n);
  const answers = [...new Set(cloze.map((c) => c.a))];
  const defAnswers = [...new Set([...defs, ...cards.filter((c) => c.kind === "table")].map((c) => c.a))];
  const qs = [];
  for (const c of pool) {
    const same = c.kind === "cloze" ? answers : defAnswers;
    const wrong = pickDistractors(c.a, same, rnd);
    if (wrong.length < 2) continue;
    const opts = shuffle([c.a, ...wrong], rnd);
    qs.push({ id: c.id, topicId: c.topicId, topic: c.topic, subjectId: c.subjectId, q: c.q, options: opts, answer: opts.indexOf(c.a), explain: `${c.kind === "cloze" ? "From your notes: " : "Your notes say: "}${c.ctx}` });
  }
  return qs;
}

// ---------- topic stats ----------
export function topicStats(attempts, cards) {
  const m = new Map();
  const get = (id, name, subjectId) => { if (!m.has(id)) m.set(id, { topicId: id, topic: name, subjectId, right: 0, wrong: 0 }); return m.get(id); };
  for (const a of attempts) { const t = get(a.topicId, a.topic, a.subjectId); a.correct ? t.right++ : t.wrong++; }
  for (const c of cards) if (c.lapses) get(c.topicId, c.topic, c.subjectId).wrong += c.lapses;
  return [...m.values()].map((t) => ({ ...t, n: t.right + t.wrong, acc: t.right / Math.max(1, t.right + t.wrong) }))
    .filter((t) => t.n >= 2).sort((a, b) => a.acc - b.acc || b.n - a.n);
}

// ---------- plan ----------
export function freeSegments(dayDate, winStart, winEnd, busy, nowMin = 0) {
  const dow = dayDate.getDay();
  let segs = [[Math.max(toMin(winStart), nowMin), toMin(winEnd)]];
  for (const b of busy) {
    if (!b.days.includes(dow)) continue;
    const bs = toMin(b.start), be = toMin(b.end);
    segs = segs.flatMap(([s, e]) => (be <= s || bs >= e ? [[s, e]] : [[s, Math.min(e, bs)], [Math.max(s, be), e]])).filter(([s, e]) => e - s > 0);
  }
  return segs.filter(([s, e]) => e - s >= BLOCK);
}

export function daySlots(dayDate, st, nowMin = 0) {
  const segs = freeSegments(dayDate, st.winStart, st.winEnd, st.busy, nowMin);
  const slots = [];
  for (const [s, e] of segs) for (let t = s; t + BLOCK <= e; t += BLOCK + BREAK) slots.push([t, t + BLOCK]);
  return slots.slice(0, Math.max(1, Math.floor(st.dailyMinutes / BLOCK)));
}

export function buildPlan(st, sectionsBySubject, now = new Date(), prevDone = {}) {
  const today = parseD(dstr(now));
  const nowMin = now.getHours() * 60 + now.getMinutes() + 5;
  const subs = st.subjects.filter((s) => s.testDate && parseD(s.testDate) >= today);
  const ptr = Object.fromEntries(subs.map((s) => [s.id, 0]));
  const warnings = [];
  const days = [];
  const last = subs.length ? new Date(Math.max(...subs.map((s) => parseD(s.testDate)))) : today;
  const weak = st.weak || {};
  for (let d = new Date(today); d <= last; d = addDays(d, 1)) {
    const key = dstr(d);
    const slots = daySlots(d, st, key === dstr(now) ? nowMin : 0);
    const active = subs.filter((s) => parseD(s.testDate) >= d);
    const blocks = [];
    if (!slots.length || !active.length) { days.push({ date: key, blocks, free: slots.length }); continue; }
    const w = active.map((s) => {
      const left = Math.max(1, Math.round((parseD(s.testDate) - d) / 86400000) + 1);
      const secs = (sectionsBySubject[s.id] || []).length;
      return { s, left, weight: 1 / left + (secs - ptr[s.id]) / (left * 6) + 0.05 };
    });
    const tot = w.reduce((a, x) => a + x.weight, 0);
    // Largest-remainder allocation, rotated by day so one slot a day
    // rotates subjects instead of starving everyone after the first.
    const dayIdx = Math.round((d - today) / 86400000);
    const raw = w.map((x) => (x.weight / tot) * slots.length);
    const alloc = raw.map((r) => Math.floor(r));
    let leftSlots = slots.length - alloc.reduce((a, b) => a + b, 0);
    const order = w.map((_, i) => i).sort((a, b) => (raw[b] - alloc[b]) - (raw[a] - alloc[a]) || ((a + dayIdx) % w.length) - ((b + dayIdx) % w.length));
    for (let k = 0; leftSlots > 0 && order.length; k++, leftSlots--) alloc[order[k % order.length]]++;
    let si = 0;
    const rotated = w.map((x, wi) => [x, wi]).sort((a, b) => ((a[1] + dayIdx) % w.length) - ((b[1] + dayIdx) % w.length));
    rotated.forEach(([x, wi]) => {
      const secs = sectionsBySubject[x.s.id] || [];
      for (let k = 0; k < alloc[wi] && si < slots.length; k++, si++) {
        const [a, b] = slots[si];
        let type, sec = null, label;
        const learned = secs.slice(0, ptr[x.s.id]);
        if (x.left === 1) { type = "test"; label = "Practice test, then fix mistakes"; }
        else if (x.left === 2 && k === 0) { type = "review"; label = "Review weak topics and cards"; }
        else if (ptr[x.s.id] < secs.length && x.left > 2 && k % 3 === 0) { sec = secs[ptr[x.s.id]++]; type = "learn"; label = `Learn: ${sec.title}`; }
        else if (learned.length && k % 3 === 1) { type = "practice"; sec = learned[learned.length - 1]; label = `Quiz: ${sec.title}`; }
        else if (learned.length) {
          const wk = learned.find((s) => weak[s.id]) || learned[Math.floor((d.getDate() + k) % learned.length)];
          type = "review"; sec = wk; label = `Review: ${wk.title}`;
        } else if (secs.length && ptr[x.s.id] < secs.length) { sec = secs[ptr[x.s.id]++]; type = "learn"; label = `Learn: ${sec.title}`; }
        else { type = "setup"; label = "Add a PDF for this subject"; }
        const id = `${key}|${x.s.id}|${k}`;
        blocks.push({ id, date: key, start: fromMin(a), end: fromMin(b), subjectId: x.s.id, subject: x.s.name, type, label, topicId: sec ? sec.id : null, part: a < 12 * 60 ? "Morning" : a < 17 * 60 ? "Afternoon" : "Evening", done: !!prevDone[id] });
      }
    });
    blocks.sort((p, q) => p.start.localeCompare(q.start));
    days.push({ date: key, blocks, free: slots.length });
  }
  for (const s of subs) {
    const secs = (sectionsBySubject[s.id] || []).length;
    if (secs && ptr[s.id] < secs) warnings.push(`${s.name}: only ${ptr[s.id]} of ${secs} sections fit before ${s.testDate}. Add daily minutes or free time.`);
    if (!secs) warnings.push(`${s.name}: no PDF yet, plan has placeholders.`);
  }
  return { days, warnings, builtAt: now.toISOString() };
}

// ---------- reschedule missed blocks (adaptive planner) ----------
export function overlappedByBusy(startMin, endMin, dayDate, st) {
  const dow = dayDate.getDay();
  return (st.busy || []).some((b) => b.days.includes(dow) && toMin(b.start) < endMin && toMin(b.end) > startMin);
}
export function rescheduleMissed(plannedBlocks, doneMap, st, now = new Date()) {
  const today = dstr(now);
  const missed = [];
  for (const d of plannedBlocks) if (d.date < today) for (const b of d.blocks) {
    const carriedDone = Object.keys(doneMap).some((k) => k.startsWith(b.id + "~") && doneMap[k]);
    if (!doneMap[b.id] && !carriedDone) missed.push(b);
  }
  const taken = new Set();
  for (const d of plannedBlocks) for (const b of d.blocks) taken.add(`${d.date}|${toMin(b.start)}`);
  const placed = [];
  for (const b of missed) {
    let done = false;
    for (let off = 0; off <= 14 && !done; off++) {
      const date = addDays(now, off);
      const key = dstr(date);
      const sub = st.subjects.find((s) => s.id === b.subjectId);
      if (sub && sub.testDate && key > sub.testDate) break;
      for (const [s, e] of daySlots(date, st, off === 0 ? now.getHours() * 60 + now.getMinutes() + 5 : 0)) {
        const slot = `${key}|${s}`;
        if (taken.has(slot)) continue;
        if (overlappedByBusy(s, e, date, st)) continue;
        taken.add(slot);
        placed.push({ ...b, id: `${b.id}~${key}`, date: key, start: fromMin(s), end: fromMin(e), carried: true, label: `${b.label} (carried over)` });
        done = true; break;
      }
    }
    if (!done) placed.push({ ...b, id: `${b.id}~unscheduled`, date: null, unscheduled: true, label: `${b.label} (could not fit: no free window before its test date)` });
  }
  return placed;
}

// ---------- doc search / guide ----------
export function docSearch(query, sections, perSection = 4) {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  return sections
    .map((sec) => {
      const text = sec.text;
      const lower = text.toLowerCase();
      const hits = [];
      let from = 0;
      while (hits.length < perSection) {
        const at = lower.indexOf(q, from);
        if (at < 0) break;
        const start = Math.max(0, at - 80);
        const end = Math.min(text.length, at + q.length + 120);
        hits.push({ start, end, snippet: text.slice(start, end), matchAt: at - start, matchLen: q.length });
        from = at + q.length;
      }
      return hits.length ? { section: sec, hits } : null;
    })
    .filter(Boolean);
}
export const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const highlightText = (t, q) => {
  if (!q || !q.trim()) return escHtml(t);
  const re = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi");
  let out = "", last = 0, m;
  while ((m = re.exec(t))) { out += escHtml(t.slice(last, m.index)) + "<mark>" + escHtml(m[0]) + "</mark>"; last = m.index + m[0].length; if (!m[0].length) re.lastIndex++; }
  return out + escHtml(t.slice(last));
};
const stem = (w) => w.toLowerCase().replace(/(ing|edly|ed|es|s)$/, "");
export function searchSections(query, sections, k = 3) {
  const qk = new Set(keywords(query).map(stem));
  if (!qk.size) return [];
  const phrase = query.trim().toLowerCase();
  const scored = [];
  for (const sec of sections) for (const s of sentences(sec.text)) {
    const words = new Set(keywords(s).map(stem));
    let hit = 0;
    for (const w of qk) if (words.has(w)) hit++;
    if (phrase.length > 8 && s.toLowerCase().includes(phrase)) hit += 2;
    if (hit) scored.push({ score: hit / qk.size, sentence: s, title: sec.title, sectionId: sec.id });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, k * 2);
}

// No-AI written-answer check: keyword coverage against the best matching
// notes sentences. Honest heuristic, labelled as such in the UI.
export function checkAnswerLocal(question, answer, sections) {
  const allHits = searchSections(question || answer, sections, 4);
  // Keep only hits close to the best match. Weak extra sentences polluted
  // key terms and scored correct short answers far too low in E2E testing.
  const best = allHits[0]?.score || 0;
  const hits = allHits.filter((h) => h.score >= Math.max(0.34, best * 0.6)).slice(0, 3);
  const ref = hits.map((h) => h.sentence).join(" ");
  const keyTerms = [...new Map(keywords(ref).map((w) => [stem(w), w])).entries()]
    .filter(([s]) => s.length >= 4).slice(0, 14);
  const ansStems = new Set(keywords(answer).map(stem));
  const covered = keyTerms.filter(([s]) => ansStems.has(s)).map(([, w]) => w);
  const missing = keyTerms.filter(([s]) => !ansStems.has(s)).map(([, w]) => w);
  const ratio = keyTerms.length ? covered.length / keyTerms.length : 0;
  const score = Math.round(ratio * 10);
  return { score, covered, missing, model: hits.slice(0, 3).map((h) => h.sentence), found: hits.length > 0 };
}

export function searchCards(cards, query, subjectId = "") {
  const q = (query || "").trim().toLowerCase();
  return cards.filter((c) => !c.deleted && (!subjectId || c.subjectId === subjectId) &&
    (!q || `${c.q} ${c.a} ${c.topic || ""}`.toLowerCase().includes(q)));
}

// ---------- export / import ----------
export const BACKUP_VERSION = 2;
export function validateImport(obj) {
  if (!obj || typeof obj !== "object" || obj.app !== "study-deck") throw new Error("Not a Study Deck backup file");
  if (!obj.state || typeof obj.state !== "object") throw new Error("Backup is missing settings");
  if (!Array.isArray(obj.docs)) throw new Error("Backup is missing documents");
  if (!Array.isArray(obj.state.subjects)) throw new Error("Backup is missing subjects");
  const cards = obj.cards || [];
  if (!Array.isArray(cards)) throw new Error("Backup cards are invalid");
  if (!cards.every((c) => c && typeof c.q === "string" && typeof c.a === "string")) throw new Error("A card in this backup is missing its question or answer");
  if (obj.version && obj.version > BACKUP_VERSION) throw new Error("This backup is from a newer app version. Update the app first.");
  if (obj.version >= 2 && !Array.isArray(obj.pdfs)) throw new Error("Backup has no PDF shelf");
  for (const d of obj.docs) {
    if (!d || typeof d.name !== "string" || !Array.isArray(d.sections)) throw new Error("A document in this backup is damaged");
    for (const sec of d.sections) {
      if (!sec || typeof sec.title !== "string" || typeof sec.text !== "string") throw new Error("A section in this backup is damaged");
      // Optional slide metadata/facts (newer backups); old backups omit them.
      if (sec.meta !== undefined && (typeof sec.meta !== "object" || sec.meta === null || Array.isArray(sec.meta))) throw new Error("A section in this backup is damaged");
      if (sec.facts !== undefined && (!Array.isArray(sec.facts) || !sec.facts.every((f) => f && typeof f.label === "string" && typeof f.value === "string"))) throw new Error("A section in this backup is damaged");
      if (sec.text.length > SECTION_TEXT_CAP * 2) sec.text = sec.text.slice(0, SECTION_TEXT_CAP * 2);
      if (Array.isArray(sec.facts)) sec.facts = sec.facts.slice(0, 40);
    }
  }
  for (const key of ["attempts", "sessions", "marks"]) if (obj[key] !== undefined && !Array.isArray(obj[key])) throw new Error(`Backup ${key} are invalid`);
  for (const p of obj.pdfs || []) {
    if (!p || typeof p.data !== "string" || !/^[A-Za-z0-9+/=\s]*$/.test(p.data)) throw new Error("A PDF in this backup is damaged");
  }
  return obj;
}
export function backupStatus({ lastExportAt, lastImportAt, docsWithPdf, docsTotal, pending }) {
  if (pending) return { tone: "warn", text: "Backup in progress, hold on a moment." };
  if (!lastExportAt && !lastImportAt) return { tone: "warn", text: `Never backed up on this device yet. ${docsTotal} PDF(s) held locally, ${docsWithPdf} with original file kept.` };
  const when = Math.max(lastExportAt || 0, lastImportAt || 0);
  const days = Math.floor((Date.now() - when) / 86400000);
  const tone = days >= 7 ? "warn" : "ok";
  return { tone, text: `Last backup ${days === 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`} (${docsWithPdf}/${docsTotal} PDF originals included).` };
}

// ---------- safe rich text (answers, explanations, guide) ----------
// AI and notes arrive as markdown-ish text. Render a small safe subset:
// headings, bold/italic, inline + fenced code, lists, tables, quotes, math.
// Everything is escaped first; no raw HTML from notes or AI ever passes.
function richInline(s) {
  let t = escHtml(s);
  t = t.replace(/`([^`]+)`/g, "<code>$1</code>");
  t = t.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  t = t.replace(/__([^_]+)__/g, "<strong>$1</strong>");
  t = t.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
  t = t.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  t = t.replace(/\$\$([^$]+)\$\$/g, '<span class="math">$1</span>');
  t = t.replace(/\$([^$\n]+)\$/g, '<span class="math">$1</span>');
  return t;
}
const isTableRow = (l) => /^\s*\|.*\|\s*$/.test(l);
const isTableSep = (l) => /^\s*\|?[\s:|-]+\|?\s*$/.test(l) && l.includes("-");
const tableCells = (l) => l.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
export function richText(text) {
  const lines = String(text || "").replace(/\r\n?/g, "\n").split("\n");
  const out = [];
  let i = 0, para = [], list = null;
  const flushPara = () => { if (para.length) { out.push(`<p>${para.map(richInline).join("<br>")}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<${list.tag}>${list.items.map((x) => `<li>${richInline(x)}</li>`).join("")}</${list.tag}>`); list = null; } };
  const flush = () => { flushPara(); flushList(); };
  while (i < lines.length) {
    const line = lines[i], t = line.trim();
    if (/^```/.test(t)) {
      flush(); const buf = []; i++;
      while (i < lines.length && !/^```/.test(lines[i].trim())) buf.push(lines[i++]);
      i++; out.push(`<pre><code>${escHtml(buf.join("\n"))}</code></pre>`); continue;
    }
    if (isTableRow(line) && i + 1 < lines.length && isTableSep(lines[i + 1])) {
      flush();
      const head = tableCells(line); i += 2; const rows = [];
      while (i < lines.length && isTableRow(lines[i])) rows.push(tableCells(lines[i++]));
      out.push(`<div class="tablewrap"><table><thead><tr>${head.map((h) => `<th>${richInline(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_, j) => `<td>${richInline(r[j] || "")}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if (!t) { flush(); i++; continue; }
    const h = t.match(/^(#{1,4})\s+(.*)$/);
    if (h) { flush(); const lvl = Math.min(4, h[1].length + 2); out.push(`<h${lvl}>${richInline(h[2])}</h${lvl}>`); i++; continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(t)) { flush(); out.push("<hr>"); i++; continue; }
    if (/^>\s?/.test(t)) { flush(); const buf = []; while (i < lines.length && /^>\s?/.test(lines[i].trim())) buf.push(lines[i++].trim().replace(/^>\s?/, "")); out.push(`<blockquote>${buf.map(richInline).join("<br>")}</blockquote>`); continue; }
    const ul = t.match(/^[-*•]\s+(.*)$/), ol = t.match(/^\d+[.)]\s+(.*)$/);
    if (ul || ol) {
      flushPara();
      const tag = ul ? "ul" : "ol";
      if (!list || list.tag !== tag) { flushList(); list = { tag, items: [] }; }
      list.items.push((ul || ol)[1]); i++; continue;
    }
    flushList();
    para.push(t); i++;
  }
  flush();
  return out.join("");
}
