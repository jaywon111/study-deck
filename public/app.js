import { uid, BLOCK, dstr, parseD, splitSections, makeCards, makeQuiz, gradeCard, dueCards, topicStats, buildPlan, searchSections, validateImport, makeClozeCards, makeQuizFromNotes, editCard, deleteCard, dueQueue, queueStats, sourceLabel, rescheduleMissed, backupStatus, BACKUP_VERSION, docSearch, checkAnswerLocal, searchCards, itemsToLines, slideSections, isSlideDeck, mergeVision, richText, MAX_PDF_BYTES, VISION_PAGE_CAP, DOC_TEXT_CAP } from "/lib.js";

// ---------- IndexedDB (schema unchanged: existing data keeps working) ----------
const STORES = ["kv", "docs", "cards", "attempts", "sessions", "marks"];
const dbp = new Promise((res, rej) => {
  const r = indexedDB.open("study-deck", 3);
  r.onupgradeneeded = () => {
    for (const s of STORES) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, { keyPath: s === "kv" ? "k" : "id" });
  };
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
const tx = async (s, mode, fn) => { const db = await dbp; return new Promise((res, rej) => { const t = db.transaction(s, mode); const out = fn(t.objectStore(s)); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error); }); };
const all = (s) => tx(s, "readonly", (o) => o.getAll());
const put = (s, v) => tx(s, "readwrite", (o) => o.put(v));
const del = (s, id) => tx(s, "readwrite", (o) => o.delete(id));
const clear = (s) => tx(s, "readwrite", (o) => o.clear());

const DEF = { subjects: [], dailyMinutes: 90, winStart: "16:00", winEnd: "21:00", busy: [], weak: {}, done: {}, lastExportAt: 0, lastImportAt: 0, snapAt: 0 };
let st = { ...DEF }, docs = [], cards = [], attempts = [], sessions = [], marks = [], plan = null, tab = "today", ai = { ready: false };
let carried = [], carriedDone = {}, sess = null, sessTimer = 0, guideSel = null, flash = "";
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const rich = (s) => `<div class="rich">${richText(s)}</div>`;
const saveSt = () => put("kv", { k: "state", v: st });
const subName = (id) => (st.subjects.find((s) => s.id === id) || {}).name || "All subjects";
const secsBySub = () => { const m = {}; for (const d of docs) (m[d.subjectId] ||= []).push(...d.sections); return m; };
const allSecs = () => docs.flatMap((d) => d.sections.map((s) => ({ ...s, subjectId: d.subjectId })));
const secById = (id) => allSecs().find((s) => s.id === id);
const liveCards = () => cards.filter((c) => !c.deleted);
const replan = () => {
  plan = buildPlan(st, secsBySub(), new Date(), st.done);
  carried = rescheduleMissed(plan.days, st.done, st, new Date());
};
const b64 = async (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.readAsDataURL(blob); });
const blobFromB64 = (b64s) => Uint8Array.from(atob(b64s), (c) => c.charCodeAt(0));
const go = (t) => { tab = t; render(); };
const pageHead = (title, sub) => `<h1>${esc(title)}</h1>${sub ? `<p class="page-sub">${esc(sub)}</p>` : ""}${flash ? `<div class="okbox">${esc(flash)}</div>` : ""}`;
async function busy(btn, label, fn) {
  if (!btn || btn.disabled) return;
  const old = btn.textContent; btn.disabled = true; btn.textContent = label;
  try { return await fn(); } finally { btn.disabled = false; if (btn.isConnected) btn.textContent = old; }
}
const optHTML = (o, k, extra = "") => `<button type="button" class="opt" data-k="${k}" ${extra}><span class="letter">${"ABCD"[k] || k + 1}</span><span>${esc(o)}</span></button>`;

async function load() {
  const kv = (await all("kv")).find((x) => x.k === "state");
  st = { ...DEF, ...(kv ? kv.v : {}) };
  docs = await all("docs"); cards = await all("cards"); attempts = await all("attempts");
  try { sessions = await all("sessions"); } catch {} try { marks = await all("marks"); } catch {}
  replan();
}

// ---------- AI (server function, key never in browser) ----------
async function callAI(body) {
  const r = await fetch("/api/ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.message || j.error || "AI error");
  return j;
}
async function checkAI() {
  try { const j = await callAI({ task: "status" }); ai = { ready: !!j.ready, providers: j.providers || {}, primary: j.primary || null }; } catch { ai = { ready: false, providers: {} }; }
  const b = $("#aiBadge");
  // Status only proves a key is configured, not that it works. Say so plainly.
  b.textContent = ai.ready ? "AI on" : "AI off · local works";
  b.className = "badge" + (ai.ready ? " on" : "");
  if (tab === "library" || tab === "ask" || tab === "quiz" || tab === "setup") render();
}

// ---------- plain tab navigation ----------
const TABS = [["today", "Today"], ["plan", "Plan"], ["session", "Focus"], ["cards", "Cards"], ["quiz", "Quiz"], ["library", "Library"], ["ask", "Ask"], ["progress", "Progress"], ["setup", "Setup"]];
function nav() {
  const navEl = $("#nav");
  navEl.innerHTML = TABS.map(([k, n]) => `<button type="button" data-t="${k}" class="${tab === k ? "on" : ""}" ${tab === k ? 'aria-current="page"' : ""}>${n}</button>`).join("");
  navEl.querySelectorAll("button").forEach((b) => b.onclick = () => go(b.dataset.t));
  const on = navEl.querySelector("button.on");
  if (on) on.scrollIntoView({ block: "nearest", inline: "center" });
  $("#brandHome").onclick = (e) => { e.preventDefault(); go("today"); };
}
function render() {
  nav();
  const v = $("#view"); v.innerHTML = ""; (views[tab] || views.today)(v);
  flash = "";
  window.scrollTo(0, 0);
  try { history.replaceState(null, "", "#" + tab); } catch {}
}

// ---------- plan blocks ----------
const sectionsOf = (blocks) => ["Morning", "Afternoon", "Evening"].map((p) => [p, blocks.filter((b) => b.part === p)]).filter(([, b]) => b.length);
function blockHTML(b) {
  return `<label class="blk ${b.done ? "done" : ""}"><input type="checkbox" data-b="${b.id}" ${b.done ? "checked" : ""}><span class="t"><span class="tag ${b.type}">${b.type}</span><b>${esc(b.subject)}</b> · ${esc(b.label)}<br><span class="mut">${b.start}–${b.end} (${BLOCK} min)</span></span></label>`;
}
function bindChecks(root) {
  root.querySelectorAll("input[data-b]").forEach((c) => c.onchange = async () => { st.done[c.dataset.b] = c.checked; if (!c.checked) delete st.done[c.dataset.b]; await saveSt(); replan(); render(); });
}
const dayHTML = (d) => d.blocks.length
  ? sectionsOf(d.blocks).map(([p, bl]) => `<h3>${p}</h3><div class="card">${bl.map(blockHTML).join("")}<div class="mut">5 min break after each block.</div></div>`).join("")
  : `<div class="card mut">Nothing scheduled${d.free ? "" : " (no free time in your study window)"}.</div>`;
const carriedHTML = () => {
  const open = carried.filter((b) => !b.unscheduled && !carriedDone[b.id]);
  const stuck = carried.filter((b) => b.unscheduled);
  if (!open.length && !stuck.length) return "";
  return `<h2>Missed blocks</h2><div class="card">${open.map((b) => `<div class="list-row"><label class="blk grow" style="border:0;padding:0"><input type="checkbox" data-carried="${b.id}"><span class="t"><span class="tag ${b.type}">${b.type}</span><b>${esc(b.subject)}</b> · ${esc(b.label)}<br><span class="mut">Moved to ${parseD(b.date).toDateString()}, ${b.start}–${b.end}</span></span></label><button class="b alt" data-focus="${b.id}">Focus</button></div>`).join("")}${stuck.map((b) => `<div class="warn">${esc(b.subject)}: ${esc(b.label)}</div>`).join("")}</div>`;
};
function bindCarried(root) {
  root.querySelectorAll("input[data-carried]").forEach((c) => c.onchange = async () => { carriedDone[c.dataset.carried] = c.checked; st.done[c.dataset.carried] = c.checked; if (!c.checked) { delete carriedDone[c.dataset.carried]; delete st.done[c.dataset.carried]; } await saveSt(); replan(); render(); });
  root.querySelectorAll("[data-focus]").forEach((b) => b.onclick = () => { const blk = carried.find((x) => x.id === b.dataset.focus); startSession(blk ? blk.subjectId : "", blk); go("session"); });
}

// ---------- focus session ----------
const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
function startSession(subId, block, opts = {}) {
  const secs = allSecs().filter((s) => !subId || s.subjectId === subId);
  const pool = liveCards().filter((c) => !subId || c.subjectId === subId);
  const due = dueQueue(pool).slice(0, 12);
  const quizN = Math.max(1, Math.min(10, opts.quizN || 3));
  const quiz = [...makeQuiz(due.length ? due : pool, quizN), ...makeQuizFromNotes(secs, Math.max(0, quizN - 2))].slice(0, quizN);
  const minutes = opts.minutes || 25;
  sess = { started: Date.now(), subjectId: subId || null, total: minutes * 60, left: minutes * 60, endsAt: Date.now() + minutes * 60000, pausedLeft: null, reviewed: 0, minutes, notes: block ? `${block.label}\n` : "", cards: due, shown: false, quiz, qi: 0, quizRight: 0, block: block || null, timeUp: false };
  clearInterval(sessTimer);
  sessTimer = setInterval(tickSession, 500);
}
function tickSession() {
  if (!sess || sess.pausedLeft !== null) return;
  sess.left = Math.max(0, Math.round((sess.endsAt - Date.now()) / 1000));
  const t = $("#sestime"); if (t) t.textContent = mmss(sess.left);
  if (sess.left <= 0 && !sess.timeUp) {
    sess.timeUp = true; clearInterval(sessTimer); sessTimer = 0;
    const m = $("#sesmsg"); if (m) m.innerHTML = `<div class="okbox">Time is up. Finish the card or quiz, then tap Finish session.</div>`;
    if (navigator.vibrate) navigator.vibrate(200);
  }
}
function drawSession(v) {
  const c = sess.cards[0];
  const q = sess.quiz[sess.qi];
  v.innerHTML = `${pageHead("Focus", sess.block ? `${sess.block.subject}: ${sess.block.label}` : subName(sess.subjectId))}
  <div class="card"><div class="row"><span class="timer" id="sestime">${mmss(sess.left)}</span><span class="mut">${sess.reviewed} cards reviewed · quiz ${sess.quizRight} right</span></div>
  <div class="bar"><i style="width:${sess.total ? Math.round(sess.left / sess.total * 100) : 0}%"></i></div>
  <div id="sesmsg">${sess.timeUp ? `<div class="okbox">Time is up. Finish the card or quiz, then tap Finish session.</div>` : ""}</div>
  <button class="b alt" id="sepause">${sess.pausedLeft === null ? "Pause" : "Resume"}</button><button class="b" id="seend">Finish session</button></div>
  ${c ? `<div class="card"><div class="mut">Card · ${sess.cards.length} left in this session · ${esc(sourceLabel(c))}</div><div class="qtext">${esc(c.q)}</div>${sess.shown ? `<div class="atext rich">${richText(c.a)}</div><div class="grade-row"><button class="b bad" data-sq="0">Again</button><button class="b alt" data-sq="3">Hard</button><button class="b" data-sq="4">Good</button><button class="b alt" data-sq="5">Easy</button></div>` : `<button class="b big" id="seshow">Show answer</button>`}</div>`
    : q ? `<div class="card"><div class="mut">Quick quiz ${sess.qi + 1} of ${sess.quiz.length}</div><div class="qtext">${esc(q.q)}</div>${q.options.map((o, k) => optHTML(o, k)).join("")}<div id="seex"></div></div>`
    : `<div class="card"><b>Cards and quiz done.</b><div class="mut">Tap Finish session to save it${sess.block ? " and tick the plan block done" : ""}.</div></div>`}
  <details><summary>Session notes</summary><textarea id="senotes" rows="4" placeholder="Jot what you learned">${esc(sess.notes)}</textarea></details>`;
  $("#senotes").oninput = (e) => { sess.notes = e.target.value; };
  $("#sepause").onclick = () => { if (sess.pausedLeft === null) { sess.pausedLeft = sess.left; clearInterval(sessTimer); sessTimer = 0; } else { sess.endsAt = Date.now() + sess.pausedLeft * 1000; sess.pausedLeft = null; sess.timeUp = false; sessTimer = setInterval(tickSession, 500); } drawSession(v); };
  $("#seend").onclick = async () => {
    clearInterval(sessTimer); sessTimer = 0;
    const mins = Math.max(1, Math.round((sess.total - sess.left) / 60));
    const rec = { id: uid(), subjectId: sess.subjectId, started: sess.started, minutes: mins, cards: sess.reviewed, quizRight: sess.quizRight, quizN: sess.quiz.length, notes: sess.notes };
    await put("sessions", rec); sessions.push(rec);
    if (sess.block && sess.block.id) { st.done[sess.block.id] = true; await saveSt(); }
    sess = null; replan(); flash = `Session saved (${mins} min).`; go("today");
  };
  const sh = $("#seshow"); if (sh) sh.onclick = () => { sess.shown = true; drawSession(v); };
  v.querySelectorAll("[data-sq]").forEach((b) => b.onclick = async () => { const nd = gradeCard(c, +b.dataset.sq); await put("cards", nd); cards[cards.findIndex((x) => x.id === c.id)] = nd; sess.cards.shift(); sess.reviewed++; sess.shown = false; drawSession(v); });
  v.querySelectorAll(".opt").forEach((b) => b.onclick = async () => {
    if (!q || b.disabled) return;
    const ok = +b.dataset.k === q.answer; if (ok) sess.quizRight++;
    v.querySelectorAll(".opt").forEach((x) => { x.disabled = true; if (+x.dataset.k === q.answer) x.classList.add("ok"); });
    if (!ok) b.classList.add("no");
    const a = { id: uid(), topicId: q.topicId, topic: q.topic, subjectId: q.subjectId, correct: ok, at: Date.now() };
    await put("attempts", a); attempts.push(a);
    $("#seex").innerHTML = `<div class="${ok ? "okbox" : "warn"}">${ok ? "Correct." : "Not quite. Correct answer is highlighted."}</div>${q.explain ? rich(q.explain) : ""}<button class="b big" id="seqn">${sess.qi + 1 >= sess.quiz.length ? "Done" : "Next question"}</button>`;
    $("#seqn").onclick = () => { sess.qi++; drawSession(v); };
  });
}

// ---------- screens: one primary action each ----------
const views = {
  today(v) {
    if (!st.subjects.length) {
      v.innerHTML = `${pageHead("Start studying", "Three steps. Everything stays on this device and works offline.")}
      <div class="card"><ol class="steps">
        <li><b>Add a subject</b> and its test date in Setup.</li>
        <li><b>Import a PDF</b> (slides are fine) in Library.</li>
        <li><b>Follow Today:</b> short blocks, flashcards and quizzes made from your PDF.</li>
      </ol><button class="b big" id="go">Step 1: Add a subject</button></div>`;
      $("#go").onclick = () => go("setup");
      return;
    }
    const key = dstr(new Date());
    const d = plan.days.find((x) => x.date === key);
    const due = dueCards(liveCards()).length;
    const nextBlk = d?.blocks.find((b) => !b.done) || carried.find((b) => !b.unscheduled);
    const tests = st.subjects.filter((s) => s.testDate).map((s) => {
      const n = Math.round((parseD(s.testDate) - parseD(key)) / 86400000);
      return `${esc(s.name)}: ${n < 0 ? "date passed, update it in Setup" : n === 0 ? "test TODAY" : n === 1 ? "test tomorrow" : `test in ${n} days`}`;
    });
    let next;
    if (!docs.length) next = `<b>Next: import a PDF</b><div class="mut">Your plan needs material. Slides, tables and diagrams are read too.</div><button class="b big" id="nextBtn">Import a PDF</button>`;
    else if (due) next = `<b>Next: review ${due} due card${due === 1 ? "" : "s"}</b><div class="mut">Answer in your head, show the answer, grade honestly.</div><button class="b big" id="nextBtn">Review cards</button>`;
    else if (nextBlk) next = `<b>Next block: ${esc(nextBlk.subject)} · ${esc(nextBlk.label)}</b><div class="mut">${nextBlk.start}–${nextBlk.end}</div><button class="b big" id="nextBtn">Start focus</button>`;
    else next = `<b>All done for today.</b><div class="mut">No cards due and no blocks left. A short quiz keeps it fresh.</div><button class="b big" id="nextBtn">Take a quiz</button>`;
    v.innerHTML = `${pageHead("Today", tests.join(" · ") || "Add test dates in Setup so the plan can count down.")}
    ${plan.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join("")}
    <div class="card">${next}</div>
    <h2>Today's blocks</h2>${d ? dayHTML(d) : `<div class="card mut">No study days left. Add a future test date in Setup.</div>`}
    ${carriedHTML()}`;
    $("#nextBtn").onclick = () => go(!docs.length ? "library" : due ? "cards" : nextBlk ? "session" : "quiz");
    bindChecks(v); bindCarried(v);
  },

  plan(v) {
    const key = dstr(new Date());
    v.innerHTML = `${pageHead("Plan", "Built from your test dates, daily minutes and busy times. Tick blocks off as you finish them.")}
    ${plan.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join("")}
    ${carriedHTML()}
    ${plan.days.map((d) => d.date === key
      ? `<h2>Today · ${parseD(d.date).toDateString()}</h2>${dayHTML(d)}`
      : `<details><summary>${parseD(d.date).toDateString()} · ${d.blocks.length} block${d.blocks.length === 1 ? "" : "s"}${d.blocks.some((b) => b.done) ? ` · ${d.blocks.filter((b) => b.done).length} done` : ""}</summary>${dayHTML(d)}</details>`).join("")
      || `<div class="card mut">No plan yet. Add a subject with a future test date in Setup.</div>`}`;
    bindChecks(v); bindCarried(v);
  },

  session(v) {
    if (sess) { drawSession(v); return; }
    if (!st.subjects.length) { v.innerHTML = `${pageHead("Focus")}<div class="card">Add a subject in Setup first.<button class="b big" id="go">Go to Setup</button></div>`; $("#go").onclick = () => go("setup"); return; }
    const todayKey = dstr(new Date());
    const todayBlk = (plan.days.find((x) => x.date === todayKey) || { blocks: [] }).blocks.find((b) => !b.done) || carried.find((b) => !b.unscheduled);
    v.innerHTML = `${pageHead("Focus", "Timer, due cards, then a short quiz. Works offline.")}
    <div class="card">
      ${todayBlk ? `<div class="okbox">Up next: <b>${esc(todayBlk.subject)}</b> · ${esc(todayBlk.label)} (${todayBlk.start}–${todayBlk.end}). Finishing ticks it done.</div>` : ""}
      <label>Subject<select id="fesub"><option value="">All subjects</option>${st.subjects.map((s) => `<option value="${s.id}" ${todayBlk && todayBlk.subjectId === s.id ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label>
      <div class="row">
        <label>Minutes<input type="number" id="femin" min="5" max="180" step="5" value="25"></label>
        <label>Quiz questions after cards<input type="number" id="fequiz" min="1" max="10" value="3"></label>
      </div>
      <button class="b big" id="fgo">Start focus</button>
    </div>
    ${sessions.length ? `<details><summary>Recent sessions</summary>${sessions.slice(-6).reverse().map((s) => `<div class="list-row"><span class="grow">${new Date(s.started).toLocaleDateString()} · ${esc(subName(s.subjectId))}</span><span class="mut">${s.minutes} min · ${s.cards} cards · quiz ${s.quizRight}/${s.quizN}</span></div>`).join("")}</details>` : ""}`;
    $("#fgo").onclick = () => {
      const sub = $("#fesub").value;
      startSession(sub, todayBlk && sub === todayBlk.subjectId ? todayBlk : null, { minutes: Math.max(5, Math.min(180, +$("#femin").value || 25)), quizN: +$("#fequiz").value || 3 });
      render();
    };
  },

  library(v) {
    if (!st.subjects.length) { v.innerHTML = `${pageHead("Library")}<div class="card">Add a subject in Setup first, then import its PDFs here.<button class="b big" id="go">Go to Setup</button></div>`; $("#go").onclick = () => go("setup"); return; }
    const bm = marks.filter((m) => m.kind === "bookmark");
    v.innerHTML = `${pageHead("Library", "Import PDFs here. Slides, tables and diagram labels are read; cards and the plan update automatically.")}
    <div class="card"><h2>Import a PDF</h2>
      <label>Subject<select id="sub">${st.subjects.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select></label>
      <label>PDF file(s)<input type="file" id="pdf" accept="application/pdf,.pdf" multiple></label>
      <div id="prog" class="mut" aria-live="polite">Typed text and tables import on this device. Image/diagram slides are read by Gemini when online (up to 20 per PDF). Nothing else leaves the device.</div>
    </div>
    <h2>Your PDFs</h2>
    ${docs.length ? docs.map((d) => `<div class="card"><b>${esc(d.name)}</b>
      <div class="mut">${esc(subName(d.subjectId))} · ${d.pages} pages · ${d.sections.length} sections${d.slideMeta?.tables ? ` · ${d.slideMeta.tables} table(s)` : ""}${d.slideMeta?.visionRead ? ` · ${d.slideMeta.visionRead} image slide(s) read` : ""}</div>
      <div class="mut">${d.sections.slice(0, 5).map((s) => esc(s.title)).join(" · ")}${d.sections.length > 5 ? " …" : ""}</div>
      <button class="b" data-guide="${d.id}">Read / search</button>
      <details><summary>More actions</summary>
        <button class="b alt" data-gen="${d.id}">Make more cards</button>
        <button class="b alt" data-cloze="${d.id}">Fill-in-blank cards</button>
        ${ai.ready ? `<button class="b alt" data-aigen="${d.id}">AI cards</button>` : ""}
        <button class="b bad" data-del="${d.id}">Delete PDF and its cards</button>
        <div class="mut" data-actmsg="${d.id}"></div>
      </details></div>`).join("")
      : `<div class="card mut">No PDFs yet. Import one above.</div>`}
    ${bm.length ? `<details><summary>Bookmarks (${bm.length})</summary>${bm.map((m) => `<div class="list-row"><span class="grow">${esc(m.label)} <span class="mut">${m.page ? "p." + m.page : ""}</span></span><button class="b alt" data-open-guide="${m.sectionId}">Open</button></div>`).join("")}</details>` : ""}
    <div class="card" id="guideCard"><h2>Search your PDFs</h2>
      <div class="row"><input id="gq" class="grow" placeholder="Type a word or phrase, e.g. glycolysis"><button class="b" id="gsearch">Search</button></div>
      <div id="gout"></div><div id="gsec"></div>
    </div>`;
    $("#pdf").onchange = async (e) => {
      const el = e.target, fs = Array.from(el.files || []), sub = $("#sub").value, pg = $("#prog");
      if (!fs.length) return;
      el.disabled = true;
      const loaded = [];
      for (const f of fs) {
        try { loaded.push(new File([await f.arrayBuffer()], f.name, { type: f.type || "application/pdf" })); }
        catch (err) { pg.innerHTML = `<span class="warn" style="display:block">Could not read ${esc(f.name)}: ${esc(err.message)}. Pick it from Downloads or Files instead of Drive.</span>`; }
      }
      try { el.value = ""; } catch {}
      const msgs = [];
      for (const f of loaded) { const m = await importPdf(f, sub); if (m) msgs.push(m); }
      flash = msgs.join(" ");
      render();
    };
    const actMsg = (id, t) => { const x = v.querySelector(`[data-actmsg="${id}"]`); if (x) x.textContent = t; };
    v.querySelectorAll("[data-gen]").forEach((b) => b.onclick = () => busy(b, "Making…", async () => { const d = docs.find((x) => x.id === b.dataset.gen); const n = await genCards(d); actMsg(d.id, n ? `Added ${n} cards. Review them in Cards.` : "No new cards: this PDF's cards already exist."); }));
    v.querySelectorAll("[data-cloze]").forEach((b) => b.onclick = () => busy(b, "Making…", async () => {
      const d = docs.find((x) => x.id === b.dataset.cloze); const have = new Set(liveCards().map((c) => c.q)); let n = 0;
      for (const s of d.sections) for (const c of makeClozeCards(s, d.subjectId)) { if (have.has(c.q)) continue; have.add(c.q); await put("cards", c); cards.push(c); n++; }
      actMsg(d.id, n ? `Added ${n} fill-in-blank cards.` : "No new fill-in blanks found.");
    }));
    v.querySelectorAll("[data-aigen]").forEach((b) => b.onclick = () => busy(b, "AI working…", async () => {
      const d = docs.find((x) => x.id === b.dataset.aigen);
      try { const n = await aiCards(d); actMsg(d.id, n ? `Added ${n} AI cards.` : "AI returned no new cards."); }
      catch (e) { actMsg(d.id, "AI failed: " + e.message + " Local cards still work."); }
    }));
    v.querySelectorAll("[data-guide]").forEach((b) => b.onclick = () => { const d = docs.find((x) => x.id === b.dataset.guide); if (!d?.sections?.length) return alert("This PDF has no readable sections."); guideSel = d.sections[0].id; drawGuide(v); $("#guideCard").scrollIntoView({ behavior: "smooth" }); });
    v.querySelectorAll("[data-open-guide]").forEach((b) => b.onclick = () => { guideSel = b.dataset.openGuide; drawGuide(v); $("#guideCard").scrollIntoView({ behavior: "smooth" }); });
    const doSearch = () => {
      const q = $("#gq").value.trim();
      if (!q) { $("#gout").innerHTML = `<div class="warn">Type something to search for first.</div>`; return; }
      const hits = docSearch(q, allSecs());
      $("#gout").innerHTML = hits.length
        ? hits.map(({ section, hits: hs }) => `<div class="card"><div class="row"><b class="grow">${esc(section.title)}${section.page ? ` <span class="mut">p.${section.page}</span>` : ""}</b><button class="b alt" data-gopen="${section.id}">Open</button></div>${hs.map((h) => `<p class="mut">…${esc(h.snippet)}…</p>`).join("")}</div>`).join("")
        : `<div class="warn">Nothing found for “${esc(q)}”. Try a shorter word.</div>`;
      $("#gout").querySelectorAll("[data-gopen]").forEach((x) => x.onclick = () => { guideSel = x.dataset.gopen; drawGuide(v); });
    };
    $("#gsearch").onclick = doSearch;
    $("#gq").onkeydown = (e) => { if (e.key === "Enter") doSearch(); };
    if (guideSel) drawGuide(v);
    v.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => {
      const d = docs.find((x) => x.id === b.dataset.del);
      if (!confirm(`Delete "${d.name}" and its cards from this device?`)) return;
      for (const c of cards.filter((c) => d.sections.some((s) => s.id === c.topicId))) await del("cards", c.id);
      for (const m of marks.filter((m) => d.sections.some((s) => s.id === m.sectionId))) await del("marks", m.id);
      await del("docs", d.id);
      if (guideSel && d.sections.some((s) => s.id === guideSel)) guideSel = null;
      flash = `Deleted ${d.name}.`;
      await load(); render();
    });
  },

  cards(v) {
    const qs = queueStats(cards);
    const due = dueQueue(cards);
    v.innerHTML = `${pageHead("Cards", qs.total ? `${qs.due} due now · ${qs.newCards} new · ${qs.future} saved for later · ${qs.total} total` : "Flashcards from your PDFs, repeated at the right time.")}
    <div id="dueCard"></div>
    <details><summary>Browse, search and add cards</summary>
      <div class="row"><input id="cardq" class="grow" placeholder="Search cards"><select id="cardsub"><option value="">All subjects</option>${st.subjects.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select></div>
      <div id="cardlist"></div>
      <h3>Add your own card</h3>
      <label>Question<input id="mq" placeholder="e.g. Where does glycolysis happen?"></label>
      <label>Answer<textarea id="ma" rows="2" placeholder="In the cytoplasm"></textarea></label>
      <label>Subject<select id="msub">${st.subjects.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select></label>
      <button class="b" id="madd">Add card</button>
      <div class="mut" id="mmsg"></div>
    </details>`;
    const drawList = () => {
      const found = searchCards(cards, $("#cardq").value, $("#cardsub").value).slice(0, 30);
      $("#cardlist").innerHTML = found.length
        ? found.map((x) => `<div class="list-row"><span class="grow"><b>${esc(x.q)}</b><br>${esc(x.a)}<br><span class="mut">${esc(subName(x.subjectId))} · ${esc(x.topic || "")}</span></span><button class="b bad" data-carddel="${x.id}">Delete</button></div>`).join("")
        : `<p class="mut">No cards match.</p>`;
      $("#cardlist").querySelectorAll("[data-carddel]").forEach((b) => b.onclick = async () => { const x = cards.find((y) => y.id === b.dataset.carddel); const n = deleteCard(x); await put("cards", n); cards[cards.findIndex((y) => y.id === x.id)] = n; render(); });
    };
    $("#cardq").oninput = drawList; $("#cardsub").onchange = drawList; drawList();
    $("#madd").onclick = async () => {
      const q = $("#mq").value.trim(), a = $("#ma").value.trim();
      if (!$("#msub").value) { $("#mmsg").textContent = "Add a subject in Setup first."; return; }
      if (!q || !a) { $("#mmsg").textContent = "Write both a question and an answer."; return; }
      const c = { id: uid(), subjectId: $("#msub").value, topicId: "manual", topic: "My cards", q, a, kind: "manual", ctx: a, src: { title: "My cards" }, ease: 2.5, interval: 0, due: 0, reps: 0, lapses: 0, created: Date.now(), edited: false, deleted: false };
      await put("cards", c); cards.push(c); flash = "Card added. It is due now."; render();
    };
    const box = $("#dueCard");
    if (!qs.total) { box.innerHTML = `<div class="card">No cards yet. Import a PDF in Library, cards are made automatically.<button class="b big" id="goLib">Import a PDF</button></div>`; $("#goLib").onclick = () => go("library"); return; }
    if (!due.length) { box.innerHTML = `<div class="card"><b>All caught up.</b><div class="mut">Nothing due. Come back tomorrow, or take a quiz.</div><button class="b big" id="goQuiz">Take a quiz</button></div>`; $("#goQuiz").onclick = () => go("quiz"); return; }
    const c = due[0];
    let shown = false, editing = false;
    const draw = () => {
      box.innerHTML = `<div class="card"><div class="mut">${due.length} due · ${esc(sourceLabel(c))}</div>
      <div class="qtext">${esc(c.q)}</div>
      ${shown ? `<div class="atext rich">${richText(c.a)}</div>
        <div class="mut">How well did you know it? Again = forgot (back in 10 min). Easy = knew it cold.</div>
        <div class="grade-row"><button class="b bad" data-q="0">Again</button><button class="b alt" data-q="3">Hard</button><button class="b" data-q="4">Good</button><button class="b alt" data-q="5">Easy</button></div>
        <button class="b alt" id="cedit">${editing ? "Close edit" : "Edit card"}</button><button class="b bad" id="cdel">Delete</button>`
        : `<div class="mut">Say the answer in your head first.</div><button class="b big" id="show">Show answer</button>`}
      ${editing ? `<label>Question<textarea id="cq" rows="2">${esc(c.q)}</textarea></label><label>Answer<textarea id="ca" rows="3">${esc(c.a)}</textarea></label><button class="b" id="csave">Save card</button>` : ""}
      </div>`;
      if (!shown) box.querySelector("#show").onclick = () => { shown = true; draw(); };
      else {
        box.querySelectorAll("[data-q]").forEach((b) => b.onclick = async () => {
          const q = +b.dataset.q, n = gradeCard(c, q);
          await put("cards", n); cards[cards.findIndex((x) => x.id === c.id)] = n;
          if (q === 0) { st.weak[c.topicId] = true; await saveSt(); }
          render();
        });
        box.querySelector("#cedit").onclick = () => { editing = !editing; draw(); };
        box.querySelector("#cdel").onclick = async () => { if (!confirm("Delete this card?")) return; const n = deleteCard(c); await put("cards", n); cards[cards.findIndex((x) => x.id === c.id)] = n; render(); };
        if (editing) box.querySelector("#csave").onclick = async () => {
          const n = editCard(c, { q: box.querySelector("#cq").value, a: box.querySelector("#ca").value });
          await put("cards", n); cards[cards.findIndex((x) => x.id === c.id)] = n; flash = "Card saved."; render();
        };
      }
    };
    draw();
  },

  quiz(v) {
    v.innerHTML = `${pageHead("Quiz", "Questions from your cards and notes. Wrong topics show up in Progress.")}
    <div class="card">
      <label>Subject<select id="qs"><option value="">All subjects</option>${st.subjects.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select></label>
      <label>How many questions<select id="qn"><option>5</option><option selected>10</option><option>20</option></select></label>
      <button class="b big" id="start">Start quiz</button>
      ${ai.ready ? `<button class="b alt" id="aiq">AI quiz instead</button>` : `<div class="mut">AI is off, so quizzes come from your cards and notes. That still works fully.</div>`}
      <div id="qerr"></div>
    </div><div id="qbox"></div>`;
    const err = (t) => { $("#qerr").innerHTML = `<div class="warn">${esc(t)}</div>`; };
    $("#start").onclick = () => {
      const sid = $("#qs").value, n = +$("#qn").value;
      const pool = liveCards().filter((c) => !sid || c.subjectId === sid);
      const fromNotes = makeQuizFromNotes(allSecs().filter((x) => !sid || x.subjectId === sid), n);
      const q = [...makeQuiz(pool, n), ...fromNotes].slice(0, n);
      if (q.length < 2) { err("Not enough material yet. Import a PDF in Library first, then come back."); return; }
      $("#qerr").innerHTML = "";
      runQuiz(q);
      $("#qbox").scrollIntoView({ behavior: "smooth" });
    };
    const aiBtn = $("#aiq");
    if (aiBtn) aiBtn.onclick = () => busy(aiBtn, "AI writing quiz…", async () => {
      const sid = $("#qs").value;
      const txt = allSecs().filter((s) => !sid || s.subjectId === sid).map((s) => s.text).join("\n").slice(0, 28000);
      if (!txt) { err("No PDF text yet. Import a PDF in Library first."); return; }
      try {
        const j = await callAI({ task: "quiz", text: txt });
        $("#qerr").innerHTML = "";
        runQuiz(j.data.map((x) => ({ id: uid(), topicId: sid || "ai", topic: "AI quiz", subjectId: sid, q: x.q, options: x.options, answer: x.answer, explain: x.explain })));
        $("#qbox").scrollIntoView({ behavior: "smooth" });
      } catch (e) { err("AI quiz failed: " + e.message + " Use Start quiz for the local one."); }
    });
  },

  ask(v) {
    v.innerHTML = `${pageHead("Ask", "Look things up in your own PDFs first. AI is optional help on top.")}
    <div class="card"><h2>Find in my notes</h2>
      <label>Question<textarea id="q" rows="2" placeholder="e.g. Where does glycolysis happen?"></textarea></label>
      <button class="b big" id="find">Search my notes</button>
      ${ai.ready ? `<button class="b alt" id="exp">Explain with AI</button>` : ""}
      <div id="out" aria-live="polite"></div>
    </div>
    <div class="card"><h2>Check my answer</h2>
      <div class="mut">Uses the question above. Type your answer, or attach a photo of handwritten work for AI checking.</div>
      <label>Your answer<textarea id="ans" rows="4" placeholder="Write your answer here"></textarea></label>
      <label>Photo of your answer (optional, AI only)<input type="file" id="img" accept="image/*" capture="environment"></label>
      <button class="b big" id="chklocal">Check against my notes</button>
      ${ai.ready ? `<button class="b alt" id="chk">Check with AI</button>` : `<div class="mut">AI is off: typed answers still check against your notes. Photo checking needs AI.</div>`}
      <div id="out2" aria-live="polite"></div>
    </div>`;
    const question = () => $("#q").value.trim();
    const needQ = (box) => { if (question()) return false; $(box).innerHTML = `<div class="warn">Write the question in the box above first.</div>`; $("#q").focus(); return true; };
    const hitsHTML = (r) => r.map((x) => `<div class="card"><div class="mut">From: ${esc(x.title)}</div>${rich(x.sentence)}</div>`).join("");
    $("#find").onclick = () => {
      if (needQ("#out")) return;
      const r = searchSections(question(), allSecs());
      $("#out").innerHTML = r.length ? hitsHTML(r) : `<div class="warn">Nothing found in your PDFs for that. Try fewer words, or import the PDF that covers it.</div>`;
    };
    $("#chklocal").onclick = () => {
      if (needQ("#out2")) return;
      if (!$("#ans").value.trim()) { $("#out2").innerHTML = `<div class="warn">Type your answer first. Photo checking needs the AI button.</div>`; return; }
      const r = checkAnswerLocal(question(), $("#ans").value, allSecs());
      $("#out2").innerHTML = r.found
        ? `<div class="card"><b>About ${r.score}/10</b> <span class="mut">(keyword check against your notes, not a teacher mark)</span>
           <p><b>You covered:</b> ${esc(r.covered.join(", ") || "nothing yet")}</p>
           <p><b>Missing:</b> ${esc(r.missing.join(", ") || "nothing major")}</p>
           <p class="mut">Your notes say:</p>${rich(r.model.join(" "))}</div>`
        : `<div class="warn">No matching notes found. Import the PDF that covers this, or reword the question.</div>`;
    };
    if (ai.ready) {
      $("#exp").onclick = (e) => { if (needQ("#out")) return; busy(e.currentTarget, "Thinking…", async () => {
        const hits = searchSections(question(), allSecs()).map((x) => x.sentence).join(" ");
        const ctx = hits || allSecs().slice(0, 20).map((s) => s.text).join("\n").slice(0, 8000);
        try { const j = await callAI({ task: "explain", text: ctx, question: question() }); $("#out").innerHTML = `<div class="card">${rich(j.text)}</div>`; }
        catch (err) { const r = searchSections(question(), allSecs()); $("#out").innerHTML = `<div class="warn">AI failed: ${esc(err.message)} Here is what your notes say:</div>` + (r.length ? hitsHTML(r) : `<div class="mut">Nothing in your PDFs either.</div>`); }
      }); };
      $("#chk").onclick = (e) => { if (needQ("#out2")) return; busy(e.currentTarget, "Checking…", async () => {
        const f = $("#img").files[0];
        if (!f && !$("#ans").value.trim()) { $("#out2").innerHTML = `<div class="warn">Type your answer or attach a photo first.</div>`; return; }
        let image, mime;
        if (f) { image = await shrink(f); mime = "image/jpeg"; }
        try {
          const j = await callAI({ task: "check", text: (image ? "" : "Student answer: " + $("#ans").value + "\n") + searchSections(question(), allSecs()).map((x) => x.sentence).join(" "), question: question(), image, mime });
          $("#out2").innerHTML = `<div class="card">${rich(j.text)}</div>`;
        } catch (err) { $("#out2").innerHTML = `<div class="warn">AI check failed: ${esc(err.message)} Try “Check against my notes”.</div>`; }
      }); };
    }
  },

  progress(v) {
    const ts = topicStats(attempts, liveCards());
    const planIds = new Set(plan.days.flatMap((d) => d.blocks.map((b) => b.id)));
    const done = Object.keys(st.done).filter((id) => planIds.has(id)).length;
    const total = plan.days.reduce((a, d) => a + d.blocks.length, 0);
    const weak = ts.filter((t) => t.acc < 0.7);
    v.innerHTML = `${pageHead("Progress", "What is done, and what to fix next.")}
    <div class="card"><b>Plan: ${done} of ${total} blocks done</b>
      <div class="bar"><i style="width:${total ? Math.round((done / total) * 100) : 0}%"></i></div>
      <div class="mut">${liveCards().length} cards · ${attempts.length} quiz answers · ${sessions.length} focus sessions</div>
      <button class="b alt" id="goCards">Review due cards</button><button class="b alt" id="goQuiz">Take a quiz</button>
    </div>
    <h2>Weak topics</h2>
    ${weak.length ? weak.map((t) => `<div class="card"><b>${esc(t.topic)}</b> <span class="mut">${esc(subName(t.subjectId))}</span>
      <div class="bar"><i style="width:${Math.round(t.acc * 100)}%;background:var(--bad)"></i></div>
      <div class="mut">${Math.round(t.acc * 100)}% right over ${t.n} tries. Re-read this section in Library, then quiz again.</div></div>`).join("")
      : `<div class="card mut">${attempts.length ? "No weak topics. Keep reviewing cards so it stays that way." : "Nothing here yet. Take a quiz and review cards, weak topics will appear here."}</div>`}`;
    $("#goCards").onclick = () => go("cards");
    $("#goQuiz").onclick = () => go("quiz");
  },

  setup(v) {
    const bk = backupStatus({ lastExportAt: st.lastExportAt, lastImportAt: st.lastImportAt, docsWithPdf: docs.filter((d) => d.blob).length, docsTotal: docs.length });
    v.innerHTML = `${pageHead("Setup", "Subjects, test dates and your daily time. Changes save automatically.")}
    <div id="setupMsg" aria-live="polite"></div>
    <div class="card"><h2>Subjects and test dates</h2>
      ${st.subjects.map((s) => `<div class="row"><input data-sn="${s.id}" value="${esc(s.name)}" aria-label="Subject name"><input type="date" data-sd="${s.id}" value="${s.testDate || ""}" aria-label="Test date"><button class="b bad" data-sx="${s.id}">Delete</button></div>`).join("") || `<p class="mut">No subjects yet. Add your first one below.</p>`}
      <label>New subject<input id="nn" placeholder="e.g. Biology"></label>
      <label>Test date<input type="date" id="nd"></label>
      <button class="b big" id="addS">Add subject</button>
      <div class="mut">Then import its PDF in Library. Deleting a subject also deletes its PDFs and cards on this device.</div>
    </div>
    <div class="card"><h2>Daily study time</h2>
      <label>Minutes per day<input type="number" id="dm" min="25" max="480" step="5" value="${st.dailyMinutes}"></label>
      <div class="row"><label>Study from<input type="time" id="ws" value="${st.winStart}"></label><label>Until<input type="time" id="we" value="${st.winEnd}"></label></div>
      <div class="mut">Blocks are ${BLOCK} min with 5 min breaks, fitted inside this window around busy times.</div>
    </div>
    <div class="card"><h2>Busy times</h2>
      ${st.busy.map((b, i) => `<div class="list-row"><span class="grow"><b>${esc(b.label || "Busy")}</b> ${b.start}–${b.end} <span class="mut">${b.days.map((d) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d]).join(", ")}</span></span><button class="b bad" data-bx="${i}">Delete</button></div>`).join("") || `<p class="mut">None yet. Add school, work or training so the plan avoids them.</p>`}
      <label>Activity<input id="bl" placeholder="e.g. School"></label>
      <div class="days">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((n, i) => `<label><input type="checkbox" class="bd" value="${i}">${n}</label>`).join("")}</div>
      <div class="row"><label>From<input type="time" id="bs" value="08:00"></label><label>Until<input type="time" id="be" value="15:00"></label></div>
      <button class="b" id="addB">Add busy time</button>
    </div>
    <div class="card"><h2>Backup</h2>
      <div class="${bk.tone === "warn" ? "warn" : "okbox"}">${esc(bk.text)}</div>
      <button class="b big" id="exp">Export backup (with PDFs)</button>
      ${st.snapAt ? `<button class="b alt" id="undo">Undo last import</button>` : ""}
      <label>Restore from a backup file<input type="file" id="imp" accept="application/json,.json"></label>
      <div class="mut" id="impStatus">Restoring replaces everything on this device. A snapshot of current data is saved first, so you can undo. Picking a PDF here adds it to Library instead.</div>
      <hr>
      <button class="b bad" id="wipe">Erase all data on this device</button>
    </div>
    <div class="card"><h2>AI</h2><div class="mut">${ai.ready
      ? "AI is on for explanations, answer checks, AI cards/quiz and reading image slides. If it fails or hits a limit, local tools take over automatically."
      : "AI is off. Everything local still works: import, plan, cards, quiz, search and answer checking against your notes. To enable AI, add a key in Vercel Environment Variables and redeploy. Never paste keys into this app."}</div></div>`;
    const msg = (t, warn) => { $("#setupMsg").innerHTML = `<div class="${warn ? "warn" : "okbox"}">${esc(t)}</div>`; };
    const commit = async (t) => { await saveSt(); replan(); if (t) msg(t); };
    v.querySelectorAll("[data-sn]").forEach((i) => i.onchange = async () => {
      const s = st.subjects.find((x) => x.id === i.dataset.sn);
      if (!i.value.trim()) { i.value = s.name; msg("Subject name cannot be empty.", true); return; }
      s.name = i.value.trim(); await commit("Saved.");
    });
    v.querySelectorAll("[data-sd]").forEach((i) => i.onchange = async () => { st.subjects.find((x) => x.id === i.dataset.sd).testDate = i.value; await commit(i.value && parseD(i.value) < parseD(dstr(new Date())) ? "Saved, but that date is in the past. The plan needs a future date." : "Saved. Plan rebuilt."); });
    v.querySelectorAll("[data-sx]").forEach((b) => b.onclick = async () => {
      const s = st.subjects.find((x) => x.id === b.dataset.sx);
      if (!confirm(`Delete ${s.name} with its PDFs and cards on this device?`)) return;
      for (const d of docs.filter((x) => x.subjectId === s.id)) await del("docs", d.id);
      for (const c of cards.filter((x) => x.subjectId === s.id)) await del("cards", c.id);
      st.subjects = st.subjects.filter((x) => x.id !== s.id);
      await commit(); flash = `Deleted ${s.name}.`; await load(); render();
    });
    $("#addS").onclick = async () => {
      const name = $("#nn").value.trim();
      if (!name) { msg("Write the subject name first.", true); $("#nn").focus(); return; }
      st.subjects.push({ id: uid(), name, testDate: $("#nd").value });
      await commit(); flash = `${name} added. Now import its PDF in Library.`; go("library");
    };
    $("#dm").onchange = async () => { st.dailyMinutes = Math.max(25, Math.min(480, +$("#dm").value || 90)); $("#dm").value = st.dailyMinutes; await commit("Saved. Plan rebuilt."); };
    const winChange = async () => {
      if ($("#ws").value >= $("#we").value) { msg("Study window end must be after the start.", true); $("#ws").value = st.winStart; $("#we").value = st.winEnd; return; }
      st.winStart = $("#ws").value; st.winEnd = $("#we").value; await commit("Saved. Plan rebuilt.");
    };
    $("#ws").onchange = winChange; $("#we").onchange = winChange;
    $("#addB").onclick = async () => {
      const days = [...v.querySelectorAll(".bd:checked")].map((c) => +c.value);
      if (!days.length) { msg("Pick at least one day for this busy time.", true); return; }
      if ($("#bs").value >= $("#be").value) { msg("Busy end must be after the start.", true); return; }
      st.busy.push({ label: $("#bl").value.trim() || "Busy", days, start: $("#bs").value, end: $("#be").value });
      await commit(); flash = "Busy time added. Plan rebuilt around it."; render();
    };
    v.querySelectorAll("[data-bx]").forEach((b) => b.onclick = async () => { st.busy.splice(+b.dataset.bx, 1); await commit(); flash = "Busy time removed."; render(); });
    $("#exp").onclick = (e) => busy(e.currentTarget, "Preparing backup…", async () => { await exportJSON(); msg("Backup downloaded. Keep it somewhere safe, it contains your PDFs."); });
    const u = $("#undo"); if (u) u.onclick = restoreSnapshot;
    $("#imp").onchange = (e) => importJSON(e.target.files[0], e.target);
    $("#wipe").onclick = async () => {
      if (!confirm("Erase everything on this device: subjects, PDFs, cards and progress?")) return;
      if (!confirm("Last check. Export a backup first if you might want this data back. Erase now?")) return;
      for (const s of STORES) await clear(s);
      guideSel = null; sess = null;
      await load(); flash = "All data erased."; go("today");
    };
  },
};
// ---------- actions ----------
function drawGuide(v) {
  const s = secById(guideSel); const box = $("#gsec"); if (!s || !box) return;
  const doc = docs.find((d) => d.sections.some((x) => x.id === s.id));
  const highlights = marks.filter((m) => m.kind === "highlight" && m.sectionId === s.id);
  const bm = marks.find((m) => m.kind === "bookmark" && m.sectionId === s.id);
  const secs = doc ? doc.sections : [];
  const idx = secs.findIndex((x) => x.id === s.id);
  box.innerHTML = `<div class="card"><div class="mut">${esc(doc ? doc.name : "")}${s.page ? ` · p.${s.page}` : ""}${s.meta?.visionDone ? " · image read by AI" : ""}${s.meta?.tables ? ` · ${s.meta.tables} table(s)` : ""}</div>
  <h3>${esc(s.title)}</h3>
  <div class="guide-text" id="gtext">${guideBody(s, highlights)}</div>
  <div class="row">
    <button class="b alt" id="gprev" ${idx <= 0 ? "disabled" : ""}>Previous</button>
    <button class="b alt" id="gnext" ${idx < 0 || idx >= secs.length - 1 ? "disabled" : ""}>Next</button>
  </div>
  <button class="b alt" id="ghlsel">Highlight selected text</button>
  <button class="b alt" id="gbm">${bm ? "Remove bookmark" : "Bookmark"}</button>
  <button class="b alt" id="gfrom">Make cards from this</button>
  <div class="mut" id="gmsg">${highlights.length ? highlights.length + " highlight(s) saved." : "Select text above, then tap Highlight."}</div></div>`;
  const step = (n) => { const nx = secs[idx + n]; if (nx) { guideSel = nx.id; drawGuide(v); } };
  $("#gprev").onclick = () => step(-1);
  $("#gnext").onclick = () => step(1);
  $("#ghlsel").onclick = async () => {
    const sel = window.getSelection();
    const txt = sel ? sel.toString().trim() : "";
    if (!txt || txt.length < 3) { $("#gmsg").textContent = "Select some text in the section first, then tap Highlight."; return; }
    const at = s.text.indexOf(txt);
    if (at < 0) { $("#gmsg").textContent = "That selection spans formatting, so it cannot be highlighted exactly. Select a shorter piece inside one paragraph."; return; }
    const m = { id: uid(), kind: "highlight", sectionId: s.id, start: at, end: at + txt.length, text: txt, page: s.page, created: Date.now() };
    await put("marks", m); marks.push(m); drawGuide(v);
  };
  $("#gbm").onclick = async () => {
    if (bm) { await del("marks", bm.id); marks = marks.filter((m) => m.id !== bm.id); }
    else { const m = { id: uid(), kind: "bookmark", sectionId: s.id, label: s.title, page: s.page, created: Date.now() }; await put("marks", m); marks.push(m); }
    drawGuide(v);
  };
  $("#gfrom").onclick = async (e) => busy(e.currentTarget, "Making…", async () => {
    const have = new Set(liveCards().map((c) => c.q)); let n = 0;
    for (const c of makeClozeCards(s, s.subjectId || (doc && doc.subjectId), 6)) { if (have.has(c.q)) continue; have.add(c.q); await put("cards", c); cards.push(c); n++; }
    const m = $("#gmsg"); if (m) m.textContent = n ? `Added ${n} fill-in-blank cards. Review them in Cards.` : "No new cards from this section.";
  });
}
// Render section text richly (tables as tables), with highlights applied on
// raw-text offsets per block. Old code applied raw offsets to escaped HTML,
// so highlights landed in the wrong place whenever &, < or > appeared first.
function guideBody(s, highlights) {
  // Group lines into blocks: consecutive table rows stay together so they
  // render as one table; other lines group until a blank line or table.
  const lines = s.text.split("\n");
  const blocks = [];
  let offset = 0, cur = null;
  for (const line of lines) {
    const isTable = /^\s*\|/.test(line);
    if (!cur || cur.isTable !== isTable || (!isTable && line.trim() === "")) {
      if (cur && cur.text.trim()) blocks.push(cur);
      cur = { text: line, start: offset, isTable };
    } else cur.text += "\n" + line;
    offset += line.length + 1;
  }
  if (cur && cur.text.trim()) blocks.push(cur);
  return blocks.map(({ text: block, start, isTable }) => {
    if (isTable) return rich(block);
    const inBlock = highlights
      .map((m) => ({ a: m.start - start, b: m.end - start }))
      .filter((m) => m.b > 0 && m.a < block.length)
      .map((m) => ({ a: Math.max(0, m.a), b: Math.min(block.length, m.b) }))
      .sort((x, y) => x.a - y.a);
    if (!inBlock.length) return rich(block);
    let out = "", pos = 0;
    for (const m of inBlock) {
      if (m.a < pos) continue;
      out += esc(block.slice(pos, m.a)) + "<mark>" + esc(block.slice(m.a, m.b)) + "</mark>";
      pos = m.b;
    }
    out += esc(block.slice(pos));
    return `<p style="white-space:pre-wrap">${out}</p>`;
  }).join("");
}
function hline(t) { const x = $("#gout"); if (x) x.innerHTML = `<div class="warn">${esc(t)}</div>`; }

function isPdfBytes(buf) { const h = new Uint8Array(buf.slice(0, 1024)); for (let i = 0; i + 4 <= h.length; i++) if (h[i] === 37 && h[i+1] === 80 && h[i+2] === 68 && h[i+3] === 70) return true; return false; }
async function renderSlideJpeg(page) {
  const vp = page.getViewport({ scale: 1 });
  const scale = Math.min(2, 1280 / Math.max(vp.width, 1));
  const view = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(view.width); canvas.height = Math.round(view.height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: view }).promise;
  let data = canvas.toDataURL("image/jpeg", 0.72).split(",")[1];
  if (data.length > 1_800_000) data = canvas.toDataURL("image/jpeg", 0.5).split(",")[1];
  canvas.width = canvas.height = 0;
  return data;
}
async function importPdf(file, subjectId) {
  const prog = $("#prog") || $("#impStatus") || { textContent: "" };
  let cancelVision = false;
  const progress = (text, cancellable = false) => {
    prog.innerHTML = esc(text) + (cancellable ? ' <button type="button" class="b alt" id="importCancel">Stop image reading</button>' : "");
    const b = $("#importCancel"); if (b) b.onclick = () => { cancelVision = true; progress("Stopping image reading, keeping what was read so far..."); };
  };
  try {
    if (file.size > MAX_PDF_BYTES) { const m = `${file.name}: too large (${Math.round(file.size / 1048576)}MB, limit 40MB). Split it first.`; prog.textContent = m; return m; }
    progress(`Reading ${file.name}...`);
    const pdfjs = await import("/vendor/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
    const buf = await file.arrayBuffer();
    if (!isPdfBytes(buf)) { const m = `${file.name} is not a PDF.`; prog.textContent = m; return m; }
    const pdf = await pdfjs.getDocument({ data: buf.slice(0) }).promise;
    if (docs.some((d) => d.subjectId === subjectId && d.name === file.name && d.pages === pdf.numPages)) { const m = `${file.name} is already in this subject, skipped.`; prog.textContent = m; return m; }
    const OPS = pdfjs.OPS || {};
    const imageOps = new Set([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject, OPS.paintImageXObjectRepeat].filter((x) => x !== undefined));
    const pages = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const p = await pdf.getPage(i);
      const vp = p.getViewport({ scale: 1 });
      const tc = await p.getTextContent();
      const items = tc.items.filter((it) => it.str !== undefined).map((it) => ({
        str: it.str, x: it.transform[4], y: it.transform[5], w: it.width || 0, h: it.height || 0,
        fontSize: Math.hypot(it.transform[2], it.transform[3]) || it.height || 12,
      }));
      let imageCount = 0, pathOps = 0;
      try {
        const ops = await p.getOperatorList();
        for (const fn of ops.fnArray) { if (imageOps.has(fn)) imageCount++; else if (fn === OPS.constructPath) pathOps++; }
      } catch {}
      pages.push({ page: i, width: vp.width, height: vp.height, lines: itemsToLines(items), imageCount, pathOps, _page: p });
      progress(`${file.name}: slide/page ${i}/${pdf.numPages}`);
    }
    const slideDeck = isSlideDeck(pages);
    let sections = slideDeck
      ? slideSections(pages)
      : splitSections(pages.map((p) => p.lines.map((l) => l.text).join("\n")));
    if (!sections.length) { const m = `${file.name}: no readable text found. It may be a scanned PDF.`; prog.textContent = m; return m; }
    // Vision pass: image/diagram/sparse slides only, capped, sequential,
    // cancellable. Local typed text + tables are already safe if it fails.
    let visionRead = 0, visionFailed = 0, visionSkipped = 0;
    const candidates = sections.map((s, idx) => ({ s, idx })).filter(({ s }) => s.meta && s.meta.needsVision)
      .sort((a, b) => (b.s.meta.sparse - a.s.meta.sparse) || (b.s.meta.imageCount - a.s.meta.imageCount));
    if (candidates.length && ai.providers && ai.providers.gemini) {
      const todo = candidates.slice(0, VISION_PAGE_CAP);
      visionSkipped = candidates.length - todo.length;
      for (let k = 0; k < todo.length; k++) {
        if (cancelVision) { visionSkipped += todo.length - k; break; }
        const { s, idx } = todo[k];
        progress(`${file.name}: reading images/tables on slide ${s.page} (${k + 1}/${todo.length})...`, true);
        try {
          const image = await renderSlideJpeg(pages[s.page - 1]._page);
          const j = await callAI({ task: "slide", text: s.text.slice(0, 2000), image, mime: "image/jpeg" });
          sections[idx] = mergeVision(s, j.data, j.provider || "gemini");
          visionRead++;
        } catch { visionFailed++; }
      }
    } else if (candidates.length) visionSkipped = candidates.length;
    // Storage caps: no thumbnails stored, section text already capped.
    let total = 0;
    for (const s of sections) { total += s.text.length; if (total > DOC_TEXT_CAP) s.text = s.text.slice(0, Math.max(0, DOC_TEXT_CAP - (total - s.text.length))); }
    const tables = sections.reduce((a, s) => a + (s.meta?.tables || 0), 0);
    const doc = { id: uid(), subjectId, name: file.name, pages: pdf.numPages, sections, blob: new Blob([buf], { type: "application/pdf" }), added: Date.now(),
      slideMeta: { slideDeck, tables, visionRead, visionFailed, visionSkipped } };
    await put("docs", doc);
    const saved = (await all("docs")).find((x) => x.id === doc.id);
    if (!saved || !saved.blob) throw new Error("saved copy could not be read back from this browser's storage (private mode or storage full?)");
    docs.push(doc);
    await genCards(doc); replan();
    const bits = [`${pdf.numPages} pages`, `${sections.length} sections`];
    if (slideDeck) bits.push("slide deck, sparse slides kept");
    if (tables) bits.push(`${tables} table(s) turned into facts`);
    if (visionRead) bits.push(`${visionRead} image/diagram slide(s) read by Gemini`);
    if (visionFailed) bits.push(`${visionFailed} image slide(s) could not be read, typed text kept`);
    if (visionSkipped) bits.push(`${visionSkipped} image slide(s) skipped (cap/offline/no Gemini), typed text kept`);
    const m = `${file.name} saved (${bits.join(", ")}). Cards are due in Cards.`; prog.textContent = m; return m;
  } catch (e) { const m = `Could not read ${file.name}: ${e.message}`; prog.textContent = m; return m; }
}
async function genCards(doc) {
  const have = new Set(cards.map((c) => c.q)); let n = 0;
  for (const s of doc.sections) for (const c of makeCards(s, doc.subjectId)) { if (have.has(c.q)) continue; have.add(c.q); await put("cards", c); cards.push(c); n++; }
  return n;
}
async function aiCards(doc) {
  const j = await callAI({ task: "cards", text: doc.sections.map((s) => s.text).join("\n").slice(0, 28000) });
  const have = new Set(cards.map((c) => c.q.toLowerCase())); let n = 0;
  for (const x of j.data || []) { if (!x?.q || !x?.a || have.has(x.q.toLowerCase())) continue; have.add(x.q.toLowerCase()); const c = { id: uid(), subjectId: doc.subjectId, topicId: doc.sections[0]?.id || "ai", topic: doc.sections[0]?.title || doc.name, q: x.q, a: x.a, kind: "ai", ctx: x.a, src: { docId: doc.id, docName: doc.name, title: doc.sections[0]?.title || doc.name }, ease: 2.5, interval: 0, due: 0, reps: 0, lapses: 0, created: Date.now(), deleted: false }; await put("cards", c); cards.push(c); n++; }
  return n;
}
function runQuiz(qs) {
  let i = 0, score = 0; const wrong = []; const box = $("#qbox");
  const show = () => {
    if (i >= qs.length) {
      box.innerHTML = `<div class="card"><h2>Score: ${score} / ${qs.length}</h2>
      <div class="bar"><i style="width:${qs.length ? Math.round(score / qs.length * 100) : 0}%"></i></div>
      ${wrong.length ? `<p class="mut">Review what you missed:</p>${wrong.map((q) => `<div class="list-row"><span class="grow"><b>${esc(q.q)}</b><br>Correct answer: <b>${esc(q.options[q.answer])}</b>${q.explain ? `<br><span class="mut">${esc(q.explain)}</span>` : ""}</span></div>`).join("")}
      <button class="b big" id="retryWrong">Retry ${wrong.length} wrong</button>` : `<p class="mut">Perfect score. Weak topics are tracked in Progress.</p>`}
      </div>`;
      const rw = $("#retryWrong"); if (rw) rw.onclick = () => runQuiz(wrong);
      return;
    }
    const q = qs[i];
    box.innerHTML = `<div class="card"><div class="mut">Question ${i + 1} of ${qs.length}${q.topic ? ` · ${esc(q.topic)}` : ""}</div>
    <div class="qtext">${esc(q.q)}</div>
    ${q.options.map((o, k) => optHTML(o, k)).join("")}
    <div id="ex"></div></div>`;
    box.querySelectorAll(".opt").forEach((b) => b.onclick = async () => {
      if (b.disabled) return;
      const k = +b.dataset.k, ok = k === q.answer;
      if (ok) score++; else wrong.push(q);
      box.querySelectorAll(".opt").forEach((x) => { x.disabled = true; if (+x.dataset.k === q.answer) x.classList.add("ok"); });
      if (!ok) b.classList.add("no");
      const a = { id: uid(), topicId: q.topicId, topic: q.topic, subjectId: q.subjectId, correct: ok, at: Date.now() };
      await put("attempts", a); attempts.push(a);
      if (!ok) { st.weak[q.topicId] = true; await saveSt(); }
      $("#ex").innerHTML = `<div class="${ok ? "okbox" : "warn"}">${ok ? "Correct." : "Not quite. Correct answer is highlighted."}</div>${q.explain ? rich(q.explain) : ""}<button class="b big" id="nx">${i + 1 >= qs.length ? "See score" : "Next question"}</button>`;
      $("#nx").onclick = () => { i++; show(); };
      $("#nx").focus();
    });
  };
  show();
}
function shrink(file) {
  return new Promise((res, rej) => { const img = new Image(); img.onload = () => { const s = Math.min(1, 1600 / Math.max(img.width, img.height)); const c = document.createElement("canvas"); c.width = img.width * s; c.height = img.height * s; c.getContext("2d").drawImage(img, 0, 0, c.width, c.height); res(c.toDataURL("image/jpeg", 0.8).split(",")[1]); }; img.onerror = rej; img.src = URL.createObjectURL(file); });
}
async function exportJSON() {
  const pdfs = [];
  for (const d of docs) if (d.blob) pdfs.push({ docId: d.id, name: d.name, mime: d.blob.type || "application/pdf", data: await b64(d.blob) });
  const out = { app: "study-deck", version: BACKUP_VERSION, exported: new Date().toISOString(), state: st, docs: docs.map(({ blob, ...d }) => d), cards, attempts, sessions, marks, pdfs };
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: "application/json" })); a.download = `study-deck-${dstr(new Date())}.json`; a.click();
  st.lastExportAt = Date.now(); await saveSt();
}
async function snapshot() {
  const pdfs = [];
  for (const d of docs) if (d.blob) pdfs.push({ docId: d.id, name: d.name, mime: d.blob.type || "application/pdf", data: await b64(d.blob) });
  const snap = { app: "study-deck", version: BACKUP_VERSION, exported: new Date().toISOString(), state: st, docs: docs.map(({ blob, ...d }) => d), cards, attempts, sessions, marks, pdfs };
  await put("kv", { k: "snapshot", v: snap });
}
async function applyBackup(o) {
  const pdfById = Object.fromEntries((o.pdfs || []).map((p) => [p.docId, p]));
  const decoded = {};
  for (const p of o.pdfs || []) decoded[p.docId] = new Blob([blobFromB64(p.data)], { type: p.mime || "application/pdf" });
  for (const s of STORES) await clear(s);
  st = { ...DEF, ...o.state };
  await put("kv", { k: "state", v: st });
  for (const d of o.docs || []) {
    const p = pdfById[d.id];
    const nd = p ? { ...d, blob: decoded[d.id] } : d;
    await put("docs", nd);
  }
  for (const c of o.cards || []) await put("cards", c);
  for (const a of o.attempts || []) await put("attempts", a);
  for (const a of o.sessions || []) await put("sessions", a);
  for (const a of o.marks || []) await put("marks", a);
  st.lastImportAt = Date.now(); await saveSt();
}
async function importJSON(f, inputEl) {
  if (!f) return;
  const status = (t) => { const x = $("#impStatus"); if (x) x.textContent = t; };
  try {
    const buf = await f.arrayBuffer();
    if (isPdfBytes(buf)) {
      // A PDF picked in the backup box: store it as a document instead of trying to parse it as JSON.
      if (!st.subjects.length) { status(`${f.name} is a PDF, not a backup. Add a subject in Setup first, then pick it again. Nothing was changed.`); alert(`${f.name} is a PDF, not a backup. Add a subject in Setup first, then pick it again. Nothing was changed.`); return; }
      status(`${f.name} is a PDF, so it is being added to your Library (first subject), not restored as a backup.`);
      await importPdf(new File([buf], f.name, { type: "application/pdf" }), st.subjects[0].id);
      render();
      return;
    }
    let raw; try { raw = new TextDecoder("utf-8").decode(buf); } catch { raw = ""; }
    let parsed; try { parsed = JSON.parse(raw); } catch { throw new Error(`${f.name} is not a Study Deck backup (.json). To add a PDF use Library > Choose PDF. Nothing was changed.`); }
    const o = validateImport(parsed);
    if (!confirm("This replaces all data on this device. A snapshot of your current data is saved first so you can undo. Continue?")) return;
    await snapshot(); st.snapAt = Date.now(); await saveSt();
    await applyBackup(o);
    await load(); render();
  } catch (e) { status("Import failed: " + e.message); alert("Import failed: " + e.message); }
  finally { try { if (inputEl) inputEl.value = ""; } catch {} }
}
async function restoreSnapshot() {
  const kv = (await all("kv")).find((x) => x.k === "snapshot");
  if (!kv || !kv.v) return alert("No snapshot saved yet.");
  if (!confirm("Restore the snapshot from before the last import? Current data will be replaced (and a new snapshot is saved first).")) return;
  await snapshot(); await applyBackup(kv.v); await load(); render();
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
async function takeShared() {
  if (!/[?&]shared=1/.test(location.search)) return;
  history.replaceState(null, "", "/");
  try {
    const c = await caches.open("sd-share"); const ks = await c.keys(); if (!ks.length) return;
    if (!st.subjects.length) { tab = "setup"; render(); alert("PDF received. Add a subject in Setup, then share it again."); return; }
    tab = "library"; render();
    for (const k of ks) { const r = await c.match(k); const b = await r.blob(); const name = decodeURIComponent(k.url.split("/").pop()); await importPdf(new File([b], name, { type: "application/pdf" }), st.subjects[0].id); await c.delete(k); }
    render();
  } catch (e) { alert("Shared PDF import failed: " + e.message); }
}
const hashTab = location.hash.replace("#", "");
if (TABS.some(([k]) => k === hashTab)) tab = hashTab;
window.addEventListener("hashchange", () => {
  const next = location.hash.replace("#", "");
  if (TABS.some(([k]) => k === next) && next !== tab) { tab = next; render(); }
});
load().then(() => { render(); checkAI(); takeShared(); })
  .catch((e) => { $("#view").innerHTML = `<div class="warn">Could not open local storage: ${esc(e.message)}. Private browsing can block saving. Open Study Deck in a normal tab.</div>`; });
