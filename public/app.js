import { uid, BLOCK, dstr, parseD, splitSections, makeCards, makeQuiz, gradeCard, dueCards, topicStats, buildPlan, searchSections, validateImport, makeClozeCards, makeQuizFromNotes, editCard, deleteCard, dueQueue, queueStats, sourceLabel, rescheduleMissed, backupStatus, BACKUP_VERSION, docSearch, checkAnswerLocal, searchCards, highlightText, navAngleForIndex, navFrontIndex, navDragAngle, navSnapAngle, navProjectedAngle, itemsToLines, slideSections, isSlideDeck, mergeVision, MAX_PDF_BYTES, VISION_PAGE_CAP, DOC_TEXT_CAP } from "/lib.js";

// ---------- IndexedDB ----------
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
let carried = [], carriedDone = {}, sess = null, sessTimer = 0, guideSel = null;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const saveSt = () => put("kv", { k: "state", v: st });
const subName = (id) => (st.subjects.find((s) => s.id === id) || {}).name || "?";
const secsBySub = () => { const m = {}; for (const d of docs) (m[d.subjectId] ||= []).push(...d.sections); return m; };
const allSecs = () => docs.flatMap((d) => d.sections.map((s) => ({ ...s, subjectId: d.subjectId })));
const secById = (id) => allSecs().find((s) => s.id === id);
const replan = () => {
  plan = buildPlan(st, secsBySub(), new Date(), st.done);
  carried = rescheduleMissed(plan.days, st.done, st, new Date());
};
const b64 = async (blob) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.readAsDataURL(blob); });
const blobFromB64 = (b64s, type) => Uint8Array.from(atob(b64s), (c) => c.charCodeAt(0));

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
  const b = $("#aiBadge"); b.textContent = ai.ready ? `AI: ${ai.primary === "agentrouter" ? "AgentRouter" : "Gemini"}` : "AI: off (local works)"; b.className = "badge" + (ai.ready ? " on" : "");
}

// ---------- views ----------
const TABS = [["today", "Today", "🏠", "Home"], ["plan", "Plan", "🗓️", "Plan"], ["session", "Focus", "⏱️", "Focus session"], ["cards", "Cards", "🃏", "Cards"], ["quiz", "Quiz", "🧪", "Quiz"], ["library", "Library", "📚", "Library"], ["ask", "Ask", "💬", "Ask"], ["progress", "Progress", "📈", "Progress"], ["setup", "Setup", "⚙️", "Setup"]];

// The entire nav strip is a 3D rotatable carousel. Each tab is a card
// on a cylinder; swipe to spin, tap a front card to go there.
const NAV_STEP = 360 / TABS.length;
// Card size is a plain constant pair (132 desktop / 200 mobile) and is read back
// from the CSS variable so the cylinder radius always matches the painted cards.
// Previously a JS vw formula disagreed with the CSS clamp, so on return the front
// card rendered at the CSS size while the cylinder used the JS size: inconsistent.
const NAV_CARD = { desktop: 132, mobile: 168 };
const navCardSize = () => (window.innerWidth || 390) <= 860 ? NAV_CARD.mobile : NAV_CARD.desktop;
const navRadius = () => {
  const size = navCardSize();
  return Math.max(140, Math.min(260, (TABS.length * (size * 0.58)) / Math.tan(Math.PI / TABS.length)));
};
const wheel = { angle: 0, target: 0, locked: false, raf: 0, moved: false };
// expanded is the carousel state. It defaults collapsed on page load so Today
// does not block scrolling; the Sections toggle expands it. Sizing stays
// consistent because NAV_CARD and the CSS radius are shared when expanded.
let expanded = false;
let expandedScrollY = 0, programmaticScrollUntil = 0, collapseTimer = 0;
const norm360 = (n) => ((n % 360) + 360) % 360;

function ensureNavDOM() {
  const nav = $("#nav");
  if (!nav || nav.querySelector(".rot")) return nav;
  nav.classList.add("wheel-nav");
  nav.innerHTML =
    '<button type="button" class="wheel-toggle" aria-expanded="' + (expanded ? "true" : "false") + '" aria-controls="rotStage">' +
    '<span class="wt-label"><span class="wt-title">Sections</span><small class="wt-sub"></small></span>' +
    '<span class="wt-chev" aria-hidden="true">&#8593;</span></button>' +
    '<div class="rot-stage" id="rotStage"><div class="rot" role="listbox" aria-label="Study sections" aria-orientation="vertical">' +
    TABS.map(([k, n, i, label], idx) =>
      `<button type="button" role="option" class="rot-card" data-t="${k}" data-index="${idx}" aria-label="${n}, ${label}">` +
      `<span class="rot-num" aria-hidden="true">&#10022;</span><span class="rot-icon" aria-hidden="true">${i}</span><span class="rot-name">${n}</span><span class="rot-sub">${label}</span></button>`
    ).join("") +
    '</div></div>' +
    '<div class="rot-count" aria-hidden="true">eight sections</div>' +
    '<p class="rot-hint">&#9679; swipe to spin &#9679;</p>';
  bindWheel(nav);
  syncNavState();
  return nav;
}


// ---- collapse / expand ----
function setExpanded(next, focusToggle) {
  expanded = !!next;
  clearTimeout(collapseTimer);
  if (expanded) {
    expandedScrollY = window.scrollY || 0;
    // Front card must be the page actually showing: angle is negative index.
    const idx = Math.max(0, TABS.findIndex(([k]) => k === tab));
    wheel.target = wheel.angle = navAngleForIndex(idx, TABS.length);
  }
  syncNavState();
  if (expanded) renderWheel(wheel.angle, true);
  if (focusToggle) {
    const t = $("#nav") && $("#nav").querySelector(".wheel-toggle");
    if (t) t.focus({ preventScroll: true });
  }
}
function syncNavState() {
  const navEl = $("#nav");
  if (!navEl) return;
  navEl.classList.toggle("collapsed", !expanded);
  document.body.classList.toggle("nav-collapsed", !expanded);
  const t = navEl.querySelector(".wheel-toggle");
  if (t) {
    t.setAttribute("aria-expanded", expanded ? "true" : "false");
    const title = t.querySelector(".wt-title");
    const sub = t.querySelector(".wt-sub");
    const cur = (TABS.find((x) => x[0] === tab) || TABS[0])[1];
    if (title) title.textContent = expanded ? "Collapse sections" : "Sections";
    if (sub) sub.textContent = expanded ? ("swipe to spin \u00b7 now on " + cur) : ("tap to expand \u00b7 on " + cur);
    const stage = navEl.querySelector("#rotStage");
    if (stage) { stage.setAttribute("aria-hidden", expanded ? "false" : "true"); stage.inert = !expanded; }
  }
}

function renderWheel(angle, instant) {
  const navEl = $("#nav");
  const rot = navEl && navEl.querySelector ? navEl.querySelector(".rot") : null;
  if (!rot) return;
  rot.style.transform = `translateZ(-${navRadius()}px) rotateX(-14deg) rotateY(${angle}deg)`;
  const cards = [...rot.querySelectorAll(".rot-card")];
  cards.forEach((card, idx) => {
    const face = idx * NAV_STEP;
    card.style.transform = `rotateY(${face}deg) translateZ(${navRadius()}px)`;
    const rel = norm360(angle + face);
    const dist = Math.min(Math.abs(rel), 360 - Math.abs(rel));
    const front = Math.abs(norm360(angle + face + 180) - 180) < 72; // front half of viewer
    const frontish = dist < 70;
    const active = card.dataset.t === tab;
    card.classList.toggle("front", front && !reducedMotionAny());
    card.classList.toggle("active", active);
    card.setAttribute("aria-selected", active ? "true" : "false");
    card.tabIndex = active && expanded ? 0 : -1;
    // Only front + neighbours exist visually. Never force the active card
    // visible from the back of the cylinder; that caused stale overlays.
    const near = dist <= 90;
    card.style.visibility = near ? "visible" : "hidden";
    card.style.pointerEvents = near && expanded ? "auto" : "none";
    card.style.opacity = front ? "1" : "0.35";
    card.style.filter = front ? "none" : "saturate(.35)";
  });
  const frontIdx = navFrontIndex(angle, TABS.length);
  const c = (navEl && navEl.querySelector) ? navEl.querySelector(".rot-count") : null;
  if (c) c.textContent = `${String(frontIdx + 1).padStart(2, "0")} / ${String(TABS.length).padStart(2, "0")}`;
  const sub = navEl.querySelector(".wt-sub");
  if (sub && expanded) {
    const frontName = TABS[frontIdx][1];
    const curName = (TABS.find((x) => x[0] === tab) || TABS[0])[1];
    sub.textContent = frontName === curName ? `swipe to spin \u00b7 now on ${curName}` : `release to open ${frontName} \u00b7 page is ${curName}`;
  }
}
function reducedMotionAny() {
  return window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function animateWheel() {
  cancelAnimationFrame(wheel.raf);
  if (reducedMotionAny()) { wheel.angle = wheel.target; renderWheel(wheel.angle, true); return; }
  const tick = () => {
    wheel.angle += (wheel.target - wheel.angle) * 0.2;
    if (Math.abs(wheel.target - wheel.angle) < 0.15) { wheel.angle = wheel.target; renderWheel(wheel.angle); return; }
    renderWheel(wheel.angle);
    wheel.raf = requestAnimationFrame(tick);
  };
  renderWheel(wheel.angle);
  wheel.raf = requestAnimationFrame(tick);
}

function spinToIndex(idx, silent) {
  let delta = norm360(navAngleForIndex(idx, TABS.length) - wheel.target);
  if (delta > 180) delta -= 360;
  wheel.target += delta;
  if (silent) { wheel.angle = wheel.target; renderWheel(wheel.angle, true); }
  else animateWheel();
}

function openTabFromWheel(idx) {
  const next = TABS[idx] && TABS[idx][0];
  if (!next) return;
  tab = next;
  spinToIndex(idx);
  render();
  // Picker job done: collapse to the slim bar so the chosen page is visible.
  clearTimeout(collapseTimer);
  collapseTimer = setTimeout(() => setExpanded(false), reducedMotionAny() ? 0 : 320);
}
function bindWheel(nav) {
  const rot = nav.querySelector(".rot");
  const rotCards = [...rot.querySelectorAll(".rot-card")];
  const toggle = nav.querySelector(".wheel-toggle");
  if (toggle) {
    toggle.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); setExpanded(!expanded); });
    toggle.addEventListener("pointerdown", (e) => e.stopPropagation());
  }
  let dragging = false, startX = 0, startY = 0, startAngle = 0, moved = false;
  let axis = null, samples = [], suppressClickUntil = 0;
  const handle = nav.querySelector(".rot-stage") || rot;

  const onDown = (e) => {
    // Interruptible: grabbing mid-snap or before auto-collapse cancels both,
    // so the user never has to wait for a stop before spinning again.
    cancelAnimationFrame(wheel.raf);
    clearTimeout(collapseTimer);
    dragging = true; moved = false; axis = null;
    startX = e.clientX; startY = e.clientY;
    startAngle = wheel.angle; // current visual angle, even mid-animation
    samples = [{ x: e.clientX, t: performance.now() }];
    try { handle.setPointerCapture?.(e.pointerId); } catch {}
  };
  const onMove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX, dy = e.clientY - startY;
    if (!axis) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return; // tap still possible
      // Direction lock: mostly-vertical means page scroll, hands off.
      axis = Math.abs(dy) > Math.abs(dx) * 1.2 ? "y" : "x";
      if (axis === "y") { dragging = false; return; }
    }
    if (axis !== "x") return;
    e.preventDefault();
    moved = true;
    const now = performance.now();
    samples.push({ x: e.clientX, t: now });
    samples = samples.filter((pt) => now - pt.t <= 120);
    // Natural surface drag at 0.8deg/px: one swipe crosses several sections.
    wheel.angle = wheel.target = navDragAngle(startAngle, dx);
    renderWheel(wheel.angle);
  };
  const releaseVelocity = () => {
    if (samples.length < 2) return 0;
    const last = samples[samples.length - 1], first = samples[0];
    if (performance.now() - last.t > 80) return 0; // finger held still: no flick
    return (last.x - first.x) / Math.max(1, last.t - first.t); // px per ms
  };
  const onUp = (e) => {
    if (!dragging) return;
    dragging = false;
    if (e && e.pointerId !== undefined) { try { handle.releasePointerCapture?.(e.pointerId); } catch {} }
    if (!moved) {
      // Tap: side cards jump straight there; front/current card collapses.
      const tapped = rotCards.find((c) => c.dataset._tapped);
      if (tapped) {
        const idx = +tapped.dataset.index;
        if (tapped.dataset.t === tab) { spinToIndex(idx, true); setExpanded(false); }
        else openTabFromWheel(idx);
      }
      return;
    }
    suppressClickUntil = Date.now() + 350; // the drag release is not a card tap
    // Flick momentum carries up to ~4 sections; slow release snaps nearest.
    // A browser pointercancel (scroll takeover) snaps without momentum.
    wheel.target = e && e.type === "pointercancel"
      ? navSnapAngle(wheel.angle, TABS.length)
      : navProjectedAngle(wheel.angle, releaseVelocity(), TABS.length);
    const idx = navFrontIndex(wheel.target, TABS.length);
    if (TABS[idx] && TABS[idx][0] !== tab) openTabFromWheel(idx);
    else { animateWheel(); clearTimeout(collapseTimer); collapseTimer = setTimeout(() => setExpanded(false), reducedMotionAny() ? 0 : 320); }
    moved = false;
  };
  handle.addEventListener("pointerdown", onDown);
  handle.addEventListener("pointermove", onMove, { passive: false });
  handle.addEventListener("pointerup", onUp);
  handle.addEventListener("pointercancel", onUp);
  handle.style.touchAction = "pan-y"; // allow vertical page scroll, horizontal drag goes to the wheel

  rotCards.forEach((card) => {
    const go = () => {
      if (moved || Date.now() < suppressClickUntil) return;
      const idx = +card.dataset.index;
      if (card.dataset.t !== tab) openTabFromWheel(idx);
      else { spinToIndex(idx, true); setExpanded(false); }
    };
    card.addEventListener("click", (e) => { e.preventDefault(); go(); });
    card.addEventListener("pointerdown", (e) => {
      // direct hit on a card: register tap target; a drag will override in pointerup
      card.dataset._tapped = "1";
      setTimeout(() => { delete card.dataset._tapped; }, 600);
      // do not stopPropagation, so dragging starting on a card also rotates
    });
  });

  // drag is the primary control. keyboard: arrows left/right on the stage
  handle.tabIndex = 0;
  handle.setAttribute("aria-label", "Drag to rotate sections, or use arrow keys to spin");
  handle.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft" && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    clearTimeout(collapseTimer);
    // Base on the card currently at the front so held/repeated arrows keep
    // stepping instead of restarting from the showing page each time.
    const front = navFrontIndex(wheel.target, TABS.length);
    const idx = e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1
      : (front + (e.key === "ArrowRight" ? 1 : -1) + TABS.length) % TABS.length;
    openTabFromWheel(idx);
    handle.focus({ preventScroll: true }); // keep focus here for repeat arrows
  });
  // keep the radius/size in sync with the viewport after rotation/resize
  window.addEventListener("resize", () => renderWheel(wheel.angle, true));
  let scrollRaf = 0;
  window.addEventListener("scroll", () => {
    if (!expanded || scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = 0;
      // Scrolling the page means reading the page: get the picker out of
      // the way and keep its label/front card synced to the showing tab.
      if (expanded && Date.now() > programmaticScrollUntil && Math.abs((window.scrollY || 0) - expandedScrollY) > 32) setExpanded(false);
    });
  }, { passive: true });
}

function initWheel() {
  const nav = ensureNavDOM();
  const cur = TABS.findIndex(([k]) => k === tab);
  const idx = cur < 0 ? 0 : cur;
  wheel.target = wheel.angle = navAngleForIndex(idx, TABS.length);
  syncNavState();
  renderWheel(wheel.angle, true);
}

function nav() {
  // preserve the user's collapsed/expanded choice when switching tabs; initial
  // load stays collapsed (expanded=false above) and Sections expands it.
  const navEl = ensureNavDOM();
  if (navEl && navEl.classList.contains("wheel-nav")) {
    syncNavState();
    // sync active state after tab change without rebuilding bindings
    const idx = Math.max(0, TABS.findIndex(([k]) => k === tab));
    const targetAngle = navAngleForIndex(idx, TABS.length);
    // Expanded: animate to the showing tab (snap after a flick included).
    // Collapsed: hard-sync so reopening always fronts the showing page.
    if (expanded) spinToIndex(idx);
    else { wheel.target = wheel.angle = targetAngle; renderWheel(wheel.angle, true); }
  }
  const brand = $("#brandHome");
  if (brand) brand.onclick = (e) => { e.preventDefault(); tab = "today"; setExpanded(false); render(); };
  const tn = $("#topnav");
  const pick = (e) => { const t = e.target.closest("button"); if (t) { tab = t.dataset.t; render(); } };
  if (tn) { tn.innerHTML = TABS.map(([k, n]) => `<button data-t="${k}" class="${tab === k ? "on" : ""}">${n}</button>`).join(""); tn.onclick = pick; }
  const cta = $("#ctaSetup");
  if (cta) cta.onclick = () => { tab = "setup"; render(); };
}
function render() {
  nav();
  const v = $("#view"); v.innerHTML = ""; (views[tab] || views.today)(v);
  programmaticScrollUntil = Date.now() + 700;
  window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  expandedScrollY = 0;
  try { history.replaceState(null, "", "#" + tab); } catch {}
  syncNavState(); renderWheel(wheel.angle, true);
}
const sectionsOf = (blocks) => ["Morning", "Afternoon", "Evening"].map((p) => [p, blocks.filter((b) => b.part === p)]).filter(([, b]) => b.length);

function blockHTML(b) {
  return `<label class="blk ${b.done ? "done" : ""}"><input type="checkbox" data-b="${b.id}" ${b.done ? "checked" : ""}><div class="t"><span class="tag ${b.type}">${b.type}</span>${esc(b.subject)}: ${esc(b.label)}<div class="mut">${b.start} to ${b.end} (${BLOCK} min)</div></div></label>`;
}
function bindChecks(root) {
  root.querySelectorAll("input[data-b]").forEach((c) => c.onchange = async () => { st.done[c.dataset.b] = c.checked; if (!c.checked) delete st.done[c.dataset.b]; await saveSt(); replan(); render(); });
}
const dayHTML = (d) => d.blocks.length ? sectionsOf(d.blocks).map(([p, bl]) => `<h2>${p}</h2><div class="card">${bl.map(blockHTML).join("")}<div class="mut">5 min break after each block</div></div>`).join("") : `<div class="card mut">Nothing scheduled${d.free ? "" : " (no free time in your window)"}.</div>`;
const carriedHTML = () => {
  const open = carried.filter((b) => !b.unscheduled && !carriedDone[b.id]);
  const stuck = carried.filter((b) => b.unscheduled);
  return `<section><h2>Carried over (missed blocks)</h2>${open.length ? `<div class="card" style="display:grid;gap:8px">${open.map((b) => `<div class="row"><label class="blk ${carriedDone[b.id] ? "done" : ""}" style="flex:1"><input type="checkbox" data-carried="${b.id}" ${carriedDone[b.id] ? "checked" : ""}><div class="t"><span class="tag ${b.type}">${b.type}</span>${esc(b.subject)}: ${esc(b.label)}<div class="mut">${parseD(b.date).toDateString()} ${b.start} to ${b.end}</div></div></label><button class="b alt" data-focus="${b.id}">Focus</button></div>`).join("")}</div>` : ""}${stuck.length ? `<div class="warn">${stuck.map((b) => `${esc(b.subject)}: ${esc(b.label)}`).join("<br>")}</div>` : ""}${!open.length && !stuck.length ? `<div class="card mut">Nothing missed. Missed blocks land here, rescheduled around your busy times and test dates.</div>` : ""}</section>`;
};
function bindCarried(root) {
  root.querySelectorAll("input[data-carried]").forEach((c) => c.onchange = async () => { carriedDone[c.dataset.carried] = c.checked; if (!c.checked) delete carriedDone[c.dataset.carried]; st.done[c.dataset.carried] = c.checked; if (!c.checked) delete st.done[c.dataset.carried]; await saveSt(); replan(); render(); });
  root.querySelectorAll("[data-focus]").forEach((b) => b.onclick = () => { tab = "session"; const blk = carried.find((x) => x.id === b.dataset.focus); startSession(blk ? blk.subjectId : "", blk); render(); });
}
const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
function startSession(subId, block, opts = {}) {
  const secs = allSecs().filter((s) => !subId || s.subjectId === subId);
  const due = dueQueue(cards.filter((c) => !subId || c.subjectId === subId)).slice(0, 12);
  const quizN = Math.max(1, Math.min(10, opts.quizN || 3));
  const quiz = [...makeQuiz(due.length ? due : cards.filter((c) => !subId || c.subjectId === subId), quizN), ...makeQuizFromNotes(secs, Math.max(0, quizN - 2))].slice(0, quizN);
  sess = { started: Date.now(), subjectId: subId || null, total: (opts.minutes || 25) * 60, left: (opts.minutes || 25) * 60, endsAt: Date.now() + (opts.minutes || 25) * 60000, pausedLeft: null, reviewed: 0, minutes: opts.minutes || 25, notes: block ? `${block.label}\n` : "", cards: due, shown: false, quiz, qi: 0, quizRight: 0, done: false, block: block || null };
  clearInterval(sessTimer);
  sessTimer = setInterval(tickSession, 500);
}
function tickSession() {
  if (!sess || sess.pausedLeft !== null) return;
  sess.left = Math.max(0, Math.round((sess.endsAt - Date.now()) / 1000));
  const t = $("#sestime"); if (t) t.textContent = mmss(sess.left);
  if (sess.left <= 0) { clearInterval(sessTimer); sessTimer = 0; }
}
function drawSession(v) {
  const c = sess.cards[0];
  const q = sess.quiz[sess.qi];
  v.innerHTML = `<div class="card"><div class="row"><b>Focus: ${esc(subName(sess.subjectId))}</b><span id="sestime" style="font-weight:700;font-size:22px">${mmss(sess.left)}</span></div><div class="bar"><i style="width:${sess.total ? Math.round(sess.left / sess.total * 100) : 0}%"></i></div><div class="row"><button class="b alt" id="sepause">${sess.pausedLeft === null ? "Pause" : "Resume"}</button><button class="b" id="seend">Finish session</button></div></div>
  <div class="card"><h2>Session notes</h2><textarea id="senotes" rows="4" placeholder=" jot what you learned">${esc(sess.notes)}</textarea></div>
  ${c ? `<div class="card"><div class="mut">${sess.cards.length} cards in this session | ${esc(sourceLabel(c))}</div><h2>${esc(c.q)}</h2>${sess.shown ? `<p>${esc(c.a)}</p><div class="row"><button class="b bad" data-sq="0">Again</button><button class="b alt" data-sq="3">Hard</button><button class="b" data-sq="4">Good</button><button class="b alt" data-sq="5">Easy</button></div>` : `<button class="b" id="seshow">Show answer</button>`}</div>` : `<div class="card mut">No due cards. Quiz below still works from your notes.</div>`}
  ${q && !c ? `<div class="card"><div class="mut">Quick quiz ${sess.qi + 1}/${sess.quiz.length} (keys 1-${q.options.length})</div><h2>${esc(q.q)}</h2>${q.options.map((o, k) => `<button class="opt" data-qk="${k}">${esc(o)}</button>`).join("")}<div id="seex"></div></div>` : ""}
  ${!c && !q ? `<div class="card"><b>Session complete</b><div class="mut">Cards reviewed, quiz ${sess.quizRight} right.</div></div>` : ""}`;
  $("#senotes").oninput = (e) => { sess.notes = e.target.value; };
  $("#sepause").onclick = () => { if (sess.pausedLeft === null) { sess.pausedLeft = sess.left; clearInterval(sessTimer); sessTimer = 0; } else { sess.endsAt = Date.now() + sess.pausedLeft * 1000; sess.pausedLeft = null; sessTimer = setInterval(tickSession, 500); } drawSession(v); };
  $("#seend").onclick = async () => { clearInterval(sessTimer); const mins = Math.max(1, Math.round((sess.total - sess.left) / 60)); const rec = { id: uid(), subjectId: sess.subjectId, started: sess.started, minutes: mins, cards: sess.reviewed, quizRight: sess.quizRight, quizN: sess.quiz.length, notes: sess.notes }; await put("sessions", rec); sessions.push(rec); if (sess.block && sess.block.id) { st.done[sess.block.id] = true; await saveSt(); } sess = null; replan(); render(); };
  const sh = $("#seshow"); if (sh) sh.onclick = () => { sess.shown = true; drawSession(v); };
  v.querySelectorAll("[data-sq]").forEach((b) => b.onclick = async () => { const nd = gradeCard(c, +b.dataset.sq); await put("cards", nd); cards[cards.findIndex((x) => x.id === c.id)] = nd; sess.cards.shift(); sess.reviewed++; sess.shown = false; drawSession(v); });
  v.querySelectorAll("[data-qk]").forEach((b) => b.onclick = async () => { const ok = +b.dataset.qk === q.answer; if (ok) sess.quizRight++; const a = { id: uid(), topicId: q.topicId, topic: q.topic, subjectId: q.subjectId, correct: ok, at: Date.now() }; await put("attempts", a); attempts.push(a); $("#seex").innerHTML = `<p class="mut">${esc(q.explain || "")}</p><button class="b" id="seqn">${sess.qi + 1 >= sess.quiz.length ? "Finish" : "Next"}</button>`; $("#seqn").onclick = () => { sess.qi++; drawSession(v); }; });
}

const views = {
  today(v) {
    if (!st.subjects.length) { v.innerHTML = `<section class="hero">
      <p class="eyebrow" style="justify-content:center">Local first study planner</p>
      <h1>Turn PDFs into a <em>plan</em> that <span class="thin">actually</span> fits your week</h1>
      <p class="lede">Study Deck reads your PDFs on this device, builds a daily plan around your busy times, and turns notes into flashcards and quizzes. Everything works offline and stays on this device.</p>
      <div class="hero-cta"><button class="b" id="go">Get started in Setup</button><button class="b alt" id="goLib">How it works</button></div>
      <div class="fan-wrap"><div class="fan-hint">YOUR STUDY DECK, SPREAD OUT</div><div class="fan" aria-hidden="true">
        <div class="fcard white f1"><span class="fk">Daily plan</span><span class="ft">Small blocks,<br>every day</span><span class="fs">25 min focus / 5 min break</span></div>
        <div class="fcard peach f2"><span class="fk">Flashcards</span><span class="ft">Made from<br>your PDFs</span><span class="fs">Spaced repetition built in</span></div>
        <div class="fcard front"><span class="fk">Study Deck</span><span class="ft">PDFs in.<br>Plan out.</span><span class="fs">Offline &amp; private, on this device</span></div>
        <div class="fcard ink f3"><span class="fk">Quizzes</span><span class="ft">Practice<br>tests</span><span class="fs">Weak topics surface automatically</span></div>
        <div class="fcard cream f4"><span class="fk">AI optional</span><span class="ft">AI<br>helps</span><span class="fs">Explanations &amp; answer checks</span></div>
      </div></div>
      <div class="stats">
        <div class="stat"><b>25<i>min</i></b><span>focused blocks, 5 min breaks</span></div>
        <div class="stat"><b>100<i>%</i></b><span>offline, on-device storage</span></div>
        <div class="stat"><b>PDF</b><span>import in Library</span></div>
        <div class="stat"><b>AI</b><span>optional Gemini help</span></div>
      </div>
    </section>
    <section class="section"><div class="sec-head center"><p class="eyebrow" style="justify-content:center">How it works</p><h2>Three moves, then the plan runs itself</h2></div>
      <div class="layer-stack">
        <div class="lcard"><span class="l-tag t-butter">Set up</span><div><h3>Subjects first</h3><p>Add a subject with its test date, your daily minutes and busy times in Setup.</p></div><div class="pill-arrow">&#8594;</div></div>
        <div class="lcard"><span class="l-tag t-cobalt">Drop in</span><div><h3>Then a PDF</h3><p>Drop a PDF in Library. Text is extracted in your browser and stored on this device only.</p></div><div class="pill-arrow">&#8594;</div></div>
        <div class="lcard"><span class="l-tag t-vermilion">Plan out</span><div><h3>Then study the plan</h3><p>Short Learn, Practice and Review blocks, with a practice test on the last day. Tick them off as you go.</p></div><div class="pill-arrow">&#8594;</div></div>
      </div>
    </section>
    <section class="section"><div class="sec-head"><p class="eyebrow">What you get</p><h2>Built for exam season</h2></div>
      <div class="svc-rows">
        <div class="svc"><span class="mono m-cobalt" aria-hidden="true">P</span><div><h3>Daily plan</h3><p>Blocks scheduled around your busy times, not over them.</p></div><div class="pill-arrow">&#8594;</div></div>
        <div class="svc"><span class="mono m-butter" aria-hidden="true">R</span><div><h3>Flashcards &amp; quizzes</h3><p>Auto-made from your PDFs with spaced repetition. Weak topics surface in Progress.</p></div><div class="pill-arrow">&#8594;</div></div>
        <div class="svc"><span class="mono m-vermilion" aria-hidden="true">A</span><div><h3>Ask &amp; AI help</h3><p>Search your notes, or use AI for explanations and answer checking.</p></div><div class="pill-arrow">&#8594;</div></div>
      </div>
    </section>
    <section class="section"><div class="accent-panel"><p class="eyebrow">Why it stays local</p><h2>Your PDFs never leave this device</h2><p class="mut">No uploads, no account, no cloud copy. IndexedDB stores everything in this browser, on this phone or laptop, and keeps working in airplane mode.</p>
      <div class="accent-grid">
        <div class="accent-tile"><b>0</b><span>PDFs uploaded anywhere</span></div>
        <div class="accent-tile"><b>100%</b><span>of data stored on-device</span></div>
        <div class="accent-tile"><b>JSON</b><span>backup you can export anytime</span></div>
      </div></div>
    </section>`; $("#go").onclick = () => { tab = "setup"; render(); }; $("#goLib").onclick = () => { tab = "library"; render(); }; return; }
    const key = dstr(new Date()); const d = plan.days.find((x) => x.date === key);
    const due = dueCards(cards).length;
    const tests = st.subjects.filter((s) => s.testDate).map((s) => { const n = Math.round((parseD(s.testDate) - parseD(key)) / 86400000); return `${esc(s.name)}: ${n < 0 ? "passed" : n === 0 ? "TODAY" : n + " days"}`; });
    v.innerHTML = `<div class="card"><b>Countdown</b><div class="mut">${tests.join(" | ")}</div></div>${plan.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join("")}<div class="card row"><div>Cards due: <b>${due}</b></div><button class="b alt" id="rev">Review cards</button><button class="b" id="focusNow">Start focus</button></div><h2 style="margin-bottom:0">Today</h2>${d ? dayHTML(d) : '<div class="card mut">No study days left. Add a future test date in Setup.</div>'}${carriedHTML()}`;
    $("#rev").onclick = () => { tab = "cards"; render(); }; $("#focusNow").onclick = () => { tab = "session"; render(); }; bindChecks(v); bindCarried(v);
  },
  plan(v) {
    v.innerHTML = `<div class="row"><button class="b alt" id="rp">Rebuild plan</button></div>` + plan.warnings.map((w) => `<div class="warn">${esc(w)}</div>`).join("") + carriedHTML() + plan.days.map((d) => `<h2>${parseD(d.date).toDateString()}</h2>${dayHTML(d)}`).join("");
    $("#rp").onclick = () => { replan(); render(); }; bindChecks(v); bindCarried(v);
  },

  session(v) {
    if (sess) { drawSession(v); return; }
    const todayKey = dstr(new Date()); const todayBlk = (plan.days.find((x) => x.date === todayKey) || { blocks: [] }).blocks.find((b) => !b.done) || carried.find((b) => !b.unscheduled);
    v.innerHTML = `<div class="card"><h2>Focus session (offline)</h2><p class="mut">Timer, notes, due cards and a short quiz. Works with no AI and no network.</p>
    ${st.subjects.length ? `<label>Subject<select id="fesub"><option value="">Any due cards, else next planned</option>${st.subjects.map((s) => `<option value="${s.id}" ${todayBlk && todayBlk.subjectId === s.id ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></label><div class="row"><label>Minutes<input type="number" id="femin" min="5" step="5" value="${Math.max(5, st.dailyMinutes || 25)}"></label><label>Quiz questions<input type="number" id="fequiz" min="1" max="10" value="3"></label></div>
    ${todayBlk ? `<div class="mut">Up next: ${esc(todayBlk.subject)} ${esc(todayBlk.label)} ${todayBlk.start} to ${todayBlk.end}</div>` : ""}
    <button class="b" id="fgo">Start session</button>` : `<div class="mut">Add a subject in Setup first.</div>`}
    </div>${sessions.length ? `<div class="card"><b>Recent sessions</b>${sessions.slice(-6).reverse().map((s) => `<div class="mut">${new Date(s.started).toLocaleDateString()} ${esc(subName(s.subjectId))} ${s.minutes} min, ${s.cards} cards, quiz ${s.quizRight}/${s.quizN}</div>`).join("")}</div>` : ""}`;
    if (!st.subjects.length) return;
    $("#fgo").onclick = () => { startSession($("#fesub").value, todayBlk && $("#fesub").value === todayBlk.subjectId ? todayBlk : null, { minutes: +$("#femin").value || 25, quizN: +$("#fequiz").value || 3 }); render(); };
  },
  library(v) {
    if (!st.subjects.length) { v.innerHTML = `<div class="card">Add a subject in Setup first.</div>`; return; }
    const bm = marks.filter((m) => m.kind === "bookmark");
    v.innerHTML = `<div class="card"><h2>Import PDF</h2><select id="sub">${st.subjects.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select><div class="row"><button type="button" class="b" id="pickBtn">Choose PDF</button><button type="button" class="b alt" id="pickBtnM">Choose several</button></div><label class="mut" for="pdfv">Or tap the box below (plain system picker, any file type):</label><input type="file" id="pdfv" multiple><input type="file" id="pdf" hidden><input type="file" id="pdfm" multiple hidden><div class="mut">Drive picker greyed out? Open the PDF in the Google Drive app, tap Share (or Open in), pick Study Deck. It lands in your first subject. Needs the app installed to the home screen.</div><div id="prog" class="mut">Slide PDFs work: each slide is kept (even sparse ones), bullets and tables become searchable facts, and image/diagram slides are read by Gemini vision when online (up to 20 per PDF, stoppable). Typed text and tables import locally with no AI. PDFs stay on this device; only slide images go to Gemini for reading.</div></div>
    ${bm.length ? `<div class="card"><b>Bookmarks</b>${bm.map((m) => `<div class="row"><span>${esc(m.label)} <span class="mut">${esc(m.page ? "p." + m.page : "")}</span></span><button class="b alt" data-open-guide="${m.sectionId}">Open</button></div>`).join("")}</div>` : ""}
    ${docs.map((d) => `<div class="card"><b>${esc(d.name)}</b> <span class="mut">${esc(subName(d.subjectId))}, ${d.pages} pages, ${d.sections.length} sections${d.blob ? ", original PDF kept" : ""}${d.slideMeta?.slideDeck ? ", slides" : ""}${d.slideMeta?.tables ? `, ${d.slideMeta.tables} table(s)` : ""}${d.slideMeta?.visionRead ? `, ${d.slideMeta.visionRead} image slide(s) read` : ""}</span><div class="mut">${d.sections.slice(0, 6).map((s) => esc(s.title)).join(" | ")}</div><button class="b alt" data-gen="${d.id}">Make cards</button><button class="b alt" data-cloze="${d.id}">Fill-in blanks</button>${ai.ready ? `<button class="b alt" data-aigen="${d.id}">AI cards</button>` : ""}<button class="b alt" data-guide="${d.id}">Study guide</button><button class="b bad" data-del="${d.id}">Delete</button></div>`).join("") || '<div class="card mut">No PDFs yet.</div>'}
    <div class="card" id="guideCard"><h2>Study guide (searchable text)</h2><div class="row"><input id="gq" placeholder="Search your PDFs for a phrase"><button class="b" id="gsearch">Search</button></div><div id="gout"></div><div id="gsec"></div></div>`;
    const onPick = async (e) => { const el = e.target; const fs = Array.from(el.files || []); const sub = $("#sub").value; const pg = $("#prog"); if (!fs.length) { pg.textContent = "Picker closed with no file selected."; return; } pg.textContent = `Selected ${fs.length} file(s): ${fs.map((f) => f.name).join(", ")}`; /* read bytes BEFORE clearing the input: Android content URIs can go stale */ const loaded = []; for (const f of fs) { try { loaded.push(new File([await f.arrayBuffer()], f.name, { type: f.type || "application/pdf" })); } catch (err) { pg.textContent = `Could not read ${f.name}: ${err.message}. Re-pick the file from Downloads or Files instead of Drive.`; alert(pg.textContent); } } try { el.value = ""; } catch {} for (const f of loaded) await importPdf(f, sub); render(); };
    ["#pdf", "#pdfm", "#pdfv"].forEach((id) => { $(id).onchange = onPick; $(id).oncancel = () => { $("#prog").textContent = "Picker closed with no file selected."; }; });
    $("#pickBtn").onclick = () => $("#pdf").click();
    $("#pickBtnM").onclick = () => $("#pdfm").click();
    v.querySelectorAll("[data-gen]").forEach((b) => b.onclick = async () => { const d = docs.find((x) => x.id === b.dataset.gen); const n = await genCards(d); b.textContent = `+${n} cards`; });
    v.querySelectorAll("[data-cloze]").forEach((b) => b.onclick = async () => { const d = docs.find((x) => x.id === b.dataset.cloze); const have = new Set(cards.map((c) => c.q)); let n = 0; for (const s of d.sections) for (const c of makeClozeCards(s, d.subjectId)) { if (have.has(c.q)) continue; have.add(c.q); await put("cards", c); cards.push(c); n++; } b.textContent = `+${n} blanks`; });
    v.querySelectorAll("[data-aigen]").forEach((b) => b.onclick = async () => { const d = docs.find((x) => x.id === b.dataset.aigen); b.textContent = "working..."; try { const n = await aiCards(d); b.textContent = `+${n} AI cards`; } catch (e) { b.textContent = e.message; } });
    v.querySelectorAll("[data-guide]").forEach((b) => b.onclick = () => { const d = docs.find((x) => x.id === b.dataset.guide); if (!d?.sections?.length) return alert("This PDF has no readable sections."); guideSel = d.sections[0].id; drawGuide(v); });
    v.querySelectorAll("[data-open-guide]").forEach((b) => b.onclick = () => { guideSel = b.dataset.openGuide; drawGuide(v); });
    $("#gsearch").onclick = () => {
      const q = $("#gq").value; const hits = docSearch(q, allSecs());
      $("#gout").innerHTML = hits.length ? hits.map(({ section, hits: hs }) => `<div class="card"><div class="row"><div class="mut">${esc(section.title)}${section.page ? ` | p.${section.page}` : ""}</div><button class="b alt" data-gopen="${section.id}">Open section</button></div>${hs.map((h) => `<div class="mut">${esc(h.snippet)}</div>`).join("<hr>")}</div>`).join("") : '<div class="mut">Nothing found.</div>';
      $("#gout").querySelectorAll("[data-gopen]").forEach((x) => x.onclick = () => { guideSel = x.dataset.gopen; drawGuide(v); });
    };

    if (guideSel) drawGuide(v);
    v.querySelectorAll("[data-del]").forEach((b) => b.onclick = async () => { if (!confirm("Delete this PDF and its cards?")) return; const d = docs.find((x) => x.id === b.dataset.del); for (const c of cards.filter((c) => d.sections.some((s) => s.id === c.topicId))) await del("cards", c.id); for (const m of marks.filter((m) => d.sections.some((s) => s.id === m.sectionId))) await del("marks", m.id); await del("docs", d.id); await load(); render(); });
  },

  cards(v) {
    const qs = queueStats(cards);
    v.innerHTML = `<div class="card"><b>Due queue</b><div class="mut">${qs.due} due now, ${qs.overdue} overdue, ${qs.newCards} new, ${qs.future} saved for later. Total ${qs.total} cards.</div><div class="bar"><i style="width:${qs.total ? Math.round((qs.due / qs.total) * 100) : 0}%"></i></div></div>`;
    const due = dueQueue(cards);
    v.innerHTML += `<div class="card"><h2>All cards</h2><div class="row"><input id="cardq" placeholder="Search cards"><select id="cardsub"><option value="">All subjects</option>${st.subjects.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select><button class="b alt" id="cardshuffle">Shuffle review</button></div><div id="cardlist" class="mut"></div>
    <h2>Add your own card</h2><div class="row"><input id="mq" placeholder="Question"><input id="ma" placeholder="Answer"><select id="msub">${st.subjects.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("")}</select><button class="b" id="madd">Add card</button></div>
    <div class="mut">Keyboard: Space shows answer, 1 Again, 2 Hard, 3 Good, 4 Easy.</div></div>`;
    const drawList = () => {
      const found = searchCards(cards, $("#cardq").value, $("#cardsub").value).slice(0, 30);
      $("#cardlist").innerHTML = found.length ? found.map((x) => `<div class="row"><span><b>${esc(x.q)}</b><br>${esc(x.a)} <span class="mut">${esc(subName(x.subjectId))} | ${esc(x.topic || "")}</span></span><button class="b bad" data-carddel="${x.id}">Delete</button></div>`).join("") : "No cards match.";
      $("#cardlist").querySelectorAll("[data-carddel]").forEach((b) => b.onclick = async () => { const x = cards.find((y) => y.id === b.dataset.carddel); const n = deleteCard(x); await put("cards", n); cards[cards.findIndex((y) => y.id === x.id)] = n; render(); });
    };
    $("#cardq").oninput = drawList; $("#cardsub").onchange = drawList; drawList();
    $("#cardshuffle").onclick = () => {
      const pool = searchCards(cards, $("#cardq").value, $("#cardsub").value);
      if (!pool.length) return;
      const x = pool[Math.floor(Math.random() * pool.length)];
      $("#cardlist").innerHTML = `<div class="card"><h2>${esc(x.q)}</h2><button class="b" id="shufshow">Show answer</button><div id="shufa"></div></div>`;
      $("#shufshow").onclick = () => { $("#shufa").innerHTML = `<p>${esc(x.a)}</p><div class="mut">${esc(sourceLabel(x))}</div>`; };
    };
    $("#madd").onclick = async () => {
      const q = $("#mq").value.trim(), a = $("#ma").value.trim();
      if (!q || !a || !$("#msub").value) return alert("Add a subject, question and answer first.");
      const c = { id: uid(), subjectId: $("#msub").value, topicId: "manual", topic: "My cards", q, a, kind: "manual", ctx: a, src: { title: "My cards" }, ease: 2.5, interval: 0, due: 0, reps: 0, lapses: 0, created: Date.now(), edited: false, deleted: false };
      await put("cards", c); cards.push(c); render();
    };
    if (!cards.filter((x) => !x.deleted).length) { v.innerHTML += `<div class="card">No cards yet. Import a PDF in Library and tap Make cards, or add your own above.</div>`; return; }
    if (!due.length) { v.innerHTML += `<div class="card">All caught up. ${qs.total} cards total.</div>`; return; }
    const c = due[0]; let shown = false, editing = false;
    const draw = () => {
      v.querySelector("#dueCard")?.remove();
      const wrap = document.createElement("div");
      wrap.id = "dueCard";
      wrap.innerHTML = `<div class="mut">${due.length} due | ${esc(sourceLabel(c))}</div><div class="card"><h2>${esc(c.q)}</h2>${shown ? `<p>${esc(c.a)}</p><div class="row"><button class="b bad" data-q="0">Again</button><button class="b alt" data-q="3">Hard</button><button class="b" data-q="4">Good</button><button class="b alt" data-q="5">Easy</button></div><div class="row"><button class="b alt" id="cedit">Edit card</button><button class="b bad" id="cdel">Delete</button></div>` : `<button class="b" id="show">Show answer</button>`}
      ${editing ? `<div class="row"><input id="cq" value="${esc(c.q)}"><input id="ca" value="${esc(c.a)}"><button class="b" id="csave">Save</button></div>` : ""}</div>`;
      v.appendChild(wrap);
      if (!shown) wrap.querySelector("#show").onclick = () => { shown = true; draw(); };
      else {
        wrap.querySelectorAll("[data-q]").forEach((b) => b.onclick = async () => { const q = +b.dataset.q; const n = gradeCard(c, q); await put("cards", n); Object.assign(c, n); cards[cards.findIndex((x) => x.id === c.id)] = n; if (q === 0) st.weak[c.topicId] = true; await saveSt(); render(); });
        wrap.querySelector("#cedit").onclick = () => { editing = !editing; draw(); };
        wrap.querySelector("#cdel").onclick = async () => { if (!confirm("Delete this card?")) return; const n = deleteCard(c); await put("cards", n); cards[cards.findIndex((x) => x.id === c.id)] = n; render(); };
        if (editing) wrap.querySelector("#csave").onclick = async () => { const n = editCard(c, { q: wrap.querySelector("#cq").value, a: wrap.querySelector("#ca").value }); await put("cards", n); cards[cards.findIndex((x) => x.id === c.id)] = n; editing = false; shown = false; draw(); };
      }
    };
    draw();
    v.tabIndex = 0;
    v.onkeydown = (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "")) return;
      if (e.code === "Space" && !shown) { e.preventDefault(); shown = true; draw(); }
      const grades = { Digit1: 0, Digit2: 3, Digit3: 4, Digit4: 5 };
      if (shown && e.code in grades) v.querySelector(`[data-q="${grades[e.code]}"]`)?.click();
    };
  },
  quiz(v) {
    v.innerHTML = `<div class="card"><h2>Practice test</h2><select id="qs"><option value="">All subjects</option>${st.subjects.map((s) => `<option value="${s.id}">${esc(s.name)}</option>`).join("")}</select><select id="qn"><option>5</option><option selected>10</option><option>20</option></select><label class="blk"><input type="checkbox" id="qnotes" checked><div class="t">Build some questions from my notes too</div></label><button class="b" id="start">Start</button>${ai.ready ? '<button class="b alt" id="aiq">AI quiz</button>' : ""}<div id="qerr" class="warn"></div></div><div id="qbox"></div>`;
    const pick = () => cards.filter((c) => !$("#qs").value || c.subjectId === $("#qs").value);
    $("#start").onclick = () => { const n = +$("#qn").value; const fromNotes = $("#qnotes").checked ? makeQuizFromNotes(allSecs().filter((x) => !$("#qs").value || x.subjectId === $("#qs").value), Math.max(0, n - 2)) : []; const q = [...makeQuiz(pick(), n), ...fromNotes].slice(0, n); if (q.length < 2) { $("#qerr").textContent = "Not enough cards or note sentences. Make cards from a PDF first."; return; } runQuiz(q); };
    if (ai.ready) $("#aiq").onclick = async () => { const sid = $("#qs").value; const txt = allSecs().filter((s) => !sid || s.subjectId === sid).map((s) => s.text).join("\n").slice(0, 28000); if (!txt) { $("#qerr").textContent = "No PDF text yet."; return; } $("#aiq").textContent = "working..."; try { const j = await callAI({ task: "quiz", text: txt }); runQuiz(j.data.map((x) => ({ id: uid(), topicId: sid || "ai", topic: "AI quiz", subjectId: sid, q: x.q, options: x.options, answer: x.answer, explain: x.explain }))); } catch (e) { $("#qerr").textContent = e.message; } $("#aiq").textContent = "AI quiz"; };
  },
  ask(v) {
    v.innerHTML = `<div class="card"><h2>Explain / look up</h2><textarea id="q" rows="2" placeholder="e.g. where does glycolysis occur?"></textarea><button class="b" id="find">Search my notes</button>${ai.ready ? '<button class="b alt" id="exp">Explain with AI</button>' : ""}<div id="out"></div></div>
    <div class="card"><h2>Check my written answer</h2><textarea id="ans" rows="3" placeholder="Type your answer (or attach a photo of it)"></textarea><input type="file" id="img" accept="image/*" capture="environment"><button class="b" id="chklocal">Check against my notes (no AI)</button>${ai.ready ? '<button class="b alt" id="chk">Check with AI / photo</button>' : '<div class="warn">AI off: typed answers still check locally against your notes. Photo checking needs Gemini.</div>'}<div id="out2"></div></div>`;
    const ctx = () => allSecs().slice(0, 40).map((s) => s.text).join("\n").slice(0, 28000);
    $("#find").onclick = () => { const r = searchSections($("#q").value, allSecs()); $("#out").innerHTML = r.length ? r.map((x) => `<div class="card"><div class="mut">${esc(x.title)}</div>${esc(x.sentence)}</div>`).join("") : '<div class="mut">Nothing found in your PDFs.</div>'; };
    $("#chklocal").onclick = () => {
      const r = checkAnswerLocal($("#q").value, $("#ans").value, allSecs());
      $("#out2").innerHTML = r.found ? `<div class="card"><b>Local check: about ${r.score}/10</b><div class="mut">Keyword coverage against your notes, not a teacher mark.</div><p>Covered: ${esc(r.covered.join(", ") || "none yet")}</p><p>Missing: ${esc(r.missing.join(", ") || "nothing major")}</p><p class="mut">From your notes: ${esc(r.model.join(" "))}</p></div>` : '<div class="mut">No matching notes found. Import a PDF or reword the question.</div>';
    };
    if (ai.ready) {
      $("#exp").onclick = async () => { const q = $("#q").value; const hits = searchSections(q, allSecs()).map((x) => x.sentence).join(" "); $("#out").textContent = "thinking..."; try { const j = await callAI({ task: "explain", text: hits || ctx().slice(0, 8000), question: q }); $("#out").innerHTML = `<div class="card" style="white-space:pre-wrap">${esc(j.text)}</div>`; } catch (e) { const r = searchSections(q, allSecs()); $("#out").innerHTML = `<div class="warn">${esc(e.message)}</div>` + (r.length ? r.map((x) => `<div class="card"><div class="mut">${esc(x.title)}</div>${esc(x.sentence)}</div>`).join("") : ""); } };
      $("#chk").onclick = async () => { const q = $("#q").value || "the question"; const f = $("#img").files[0]; let image, mime; if (f) { image = await shrink(f); mime = "image/jpeg"; } $("#out2").textContent = "checking..."; try { const j = await callAI({ task: "check", text: (image ? "" : "Student answer: " + $("#ans").value + "\n") + searchSections(q, allSecs()).map((x) => x.sentence).join(" "), question: q, image, mime }); $("#out2").innerHTML = `<div class="card" style="white-space:pre-wrap">${esc(j.text)}</div>`; } catch (e) { $("#out2").textContent = e.message; } };
    }
  },
  progress(v) {
    const ts = topicStats(attempts, cards); const planIds = new Set(plan.days.flatMap((d) => d.blocks.map((b) => b.id))); const done = Object.keys(st.done).filter((id) => planIds.has(id)).length; const total = plan.days.reduce((a, d) => a + d.blocks.length, 0);
    v.innerHTML = `<div class="card"><b>Plan progress</b><div class="bar"><i style="width:${total ? Math.round((done / total) * 100) : 0}%"></i></div><div class="mut">${done} of ${total} blocks done | ${cards.length} cards | ${attempts.length} quiz answers</div></div><h2>Weak topics</h2>${ts.filter((t) => t.acc < 0.7).map((t) => `<div class="card">${esc(t.topic)} <span class="mut">${esc(subName(t.subjectId))}</span><div class="bar"><i style="width:${Math.round(t.acc * 100)}%;background:var(--bad)"></i></div><div class="mut">${Math.round(t.acc * 100)}% over ${t.n} answers</div></div>`).join("") || '<div class="card mut">No weak topics yet. Take quizzes and review cards to see them.</div>'}`;
  },
  setup(v) {
    v.innerHTML = `<div class="card"><h2>Subjects and test dates</h2>${st.subjects.map((s) => `<div class="row"><input data-sn="${s.id}" value="${esc(s.name)}"><input type="date" data-sd="${s.id}" value="${s.testDate || ""}"><button class="b bad" data-sx="${s.id}" style="flex:none">x</button></div>`).join("")}<div class="row"><input id="nn" placeholder="New subject"><input type="date" id="nd"><button class="b" id="addS" style="flex:none">Add</button></div></div>
    <div class="card"><h2>Daily time</h2><div class="row"><label>Minutes per day<input type="number" id="dm" min="25" step="5" value="${st.dailyMinutes}"></label><label>From<input type="time" id="ws" value="${st.winStart}"></label><label>Until<input type="time" id="we" value="${st.winEnd}"></label></div><div class="mut">Blocks are ${BLOCK} min with 5 min breaks.</div></div>
    <div class="card"><h2>Busy times</h2>${st.busy.map((b, i) => `<div class="row"><span>${esc(b.label || "Busy")} ${b.start}-${b.end} (${b.days.map((d) => "SMTWTFS"[d]).join("")})</span><button class="b bad" data-bx="${i}" style="flex:none">x</button></div>`).join("")}<input id="bl" placeholder="Activity (school, football...)"><div class="days">${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((n, i) => `<label><input type="checkbox" class="bd" value="${i}">${n}</label>`).join("")}</div><div class="row"><input type="time" id="bs" value="08:00"><input type="time" id="be" value="15:00"><button class="b" id="addB" style="flex:none">Add</button></div></div>
    <div class="card"><h2>Check-in for my agent</h2><p class="mut">What did I actually finish, where did I get stuck, and what do I want to try next.</p>
    <div class="row" id="ckinRow"><button class="b bad" data-ck="in">Missed today</button><button class="b alt" data-ck="bad">Studied badly</button><button class="b" data-ck="good">Did well</button><button class="b alt" data-ck="early">Finished early</button><button class="b alt" data-ck="more">Need more time</button></div>
    <div id="ckinOut" class="mut"></div>
    <div class="mut">Saying "missed it" or "studied badly" counts as not-done and the planner carries that block forward. "Did well" marks it done.</div></div>
    <div class="card"><h2>Backup</h2><div class="${backupStatus({lastExportAt: st.lastExportAt, lastImportAt: st.lastImportAt, docsWithPdf: docs.filter((d) => d.blob).length, docsTotal: docs.length}).tone === "warn" ? "warn" : "mut"}" id="bkStatus">${esc(backupStatus({lastExportAt: st.lastExportAt, lastImportAt: st.lastImportAt, docsWithPdf: docs.filter((d) => d.blob).length, docsTotal: docs.length}).text)}</div><button class="b" id="exp">Export JSON (with original PDFs)</button>${st.lastExportAt || st.snapAt ? '<button class="b alt" id="undo">Undo last import (restore snapshot)</button>' : ""}<input type="file" id="imp" accept="application/json,.json"><div class="mut" id="impStatus">Backup restore takes a Study Deck .json file. A PDF picked here is added to your Library instead.</div><div class="mut">Includes settings, extracted text, cards and progress, plus the original PDF files for every doc. Before any import, the app saves a snapshot of your current data so a bad import can be undone.</div><button class="b bad" id="wipe">Erase all data</button></div>
    <div class="card"><h2>AI</h2><div class="mut">${ai.ready ? `On: ${ai.providers?.agentrouter ? "AgentRouter first" : ""}${ai.providers?.agentrouter && ai.providers?.gemini ? ", " : ""}${ai.providers?.gemini ? "Gemini fallback + photo checks" : ""}. Local tools never need AI.` : "Off. Add AGENTROUTER_API_KEY (preferred) or GEMINI_API_KEY in Vercel Environment Variables, then redeploy. Never paste keys into this app. Everything local still works."}</div></div>`;
    const commit = async () => { await saveSt(); replan(); };
    v.querySelectorAll("[data-sn]").forEach((i) => i.onchange = async () => { st.subjects.find((s) => s.id === i.dataset.sn).name = i.value; await commit(); });
    v.querySelectorAll("[data-sd]").forEach((i) => i.onchange = async () => { st.subjects.find((s) => s.id === i.dataset.sd).testDate = i.value; await commit(); });
    v.querySelectorAll("[data-sx]").forEach((b) => b.onclick = async () => { if (!confirm("Delete this subject with its PDFs and cards on this device?")) return; const id = b.dataset.sx; for (const d of docs.filter((x) => x.subjectId === id)) await del("docs", d.id); for (const c of cards.filter((x) => x.subjectId === id)) await del("cards", c.id); st.subjects = st.subjects.filter((s) => s.id !== id); await commit(); await load(); render(); });
    $("#addS").onclick = async () => { if (!$("#nn").value.trim()) return; st.subjects.push({ id: uid(), name: $("#nn").value.trim(), testDate: $("#nd").value }); await commit(); render(); };
    $("#dm").onchange = async () => { st.dailyMinutes = Math.max(25, +$("#dm").value || 90); await commit(); };
    $("#ws").onchange = async () => { st.winStart = $("#ws").value; await commit(); };
    $("#we").onchange = async () => { st.winEnd = $("#we").value; await commit(); };
    $("#addB").onclick = async () => { const days = [...v.querySelectorAll(".bd:checked")].map((c) => +c.value); if (!days.length || $("#bs").value >= $("#be").value) return alert("Pick days and a valid start/end"); st.busy.push({ label: $("#bl").value, days, start: $("#bs").value, end: $("#be").value }); await commit(); render(); };
    v.querySelectorAll("[data-bx]").forEach((b) => b.onclick = async () => { st.busy.splice(+b.dataset.bx, 1); await commit(); render(); });
    $("#exp").onclick = exportJSON;
    const u = $("#undo"); if (u) u.onclick = restoreSnapshot;
    v.querySelectorAll("[data-ck]").forEach((b) => b.onclick = async () => {
      const k = b.dataset.ck;
      const todayKey = dstr(new Date());
      const todayBlk = (plan.days.find((x) => x.date === todayKey) || { blocks: [] }).blocks.find((x) => !x.done) || carried.find((x) => !x.unscheduled);
      if (!todayBlk) { $("#ckinOut").textContent = "Nothing open to check in for today. See you tomorrow, or finish a Focus session."; return; }
      if (k === "good") { st.done[todayBlk.id] = true; $("#ckinOut").textContent = "Nice. Marked done."; }
      if (k === "early" || k === "more") { st.dailyMinutes = Math.max(25, Math.min(240, (st.dailyMinutes || 90) + (k === "more" ? 25 : -25))); $("#ckinOut").textContent = `Daily time is now ${st.dailyMinutes} minutes.`; }
      if (k === "in" || k === "bad") { $("#ckinOut").textContent = "That block stays undone and will be carried over around your busy times and test dates."; }
      await saveSt(); replan(); render();
    });
    $("#imp").onchange = (e) => importJSON(e.target.files[0], e.target);
    $("#wipe").onclick = async () => { if (!confirm("Erase everything on this device?")) return; for (const s of STORES) await clear(s); await load(); render(); };
  },
};

// ---------- actions ----------
function drawGuide(v) {
  const s = secById(guideSel); const box = $("#gsec"); if (!s || !box) return;
  const doc = docs.find((d) => d.sections.some((x) => x.id === s.id));
  const highlights = marks.filter((m) => m.kind === "highlight" && m.sectionId === s.id);
  const bm = marks.find((m) => m.kind === "bookmark" && m.sectionId === s.id);
  const hls = highlights.reduce((a, m) => a + [m.start, m.end], []).join(", ");
  box.innerHTML = `<div class="card"><div class="row"><b>${esc(s.title)}</b><span class="mut">From: ${esc(doc ? doc.name : "")}${s.page ? ` | p.${s.page}` : ""}${s.meta?.visionDone ? " | image read by Gemini" : ""}${s.meta?.tables ? ` | ${s.meta.tables} table(s)` : ""}</span></div>
  <div style="white-space:pre-wrap;line-height:1.6">${hl(s.text)}</div>
  <div class="row"><button class="b alt" id="ghlsel">Mark selected text</button><button class="b alt" id="gbm">${bm ? "Remove bookmark" : "Bookmark"}</button><button class="b alt" id="gfrom">Make question from this</button></div>
  <div class="mut">${highlights.length} highlight(s) saved on this device.</div></div>`;
  function hl(text) {
    let t = esc(text);
    for (const m of marks.filter((m) => m.kind === "highlight" && m.sectionId === s.id).sort((a, b) => b.start - a.start)) {
      const before = t.slice(0, m.start), mid = t.slice(m.start, m.end), after = t.slice(m.end);
      t = before + `<mark>${mid}</mark>` + after;
    }
    return t;
  }
  $("#ghlsel").onclick = async () => {
    const sel = window.getSelection(); const range = sel && sel.getRangeAt && sel.rangeCount ? sel.getRangeAt(0) : null;
    const txt = sel ? sel.toString().trim() : ""; if (!txt || txt.length < 3) return alert("Select some text in the section first, then tap Mark.");
    const idx = s.text.indexOf(txt); if (idx < 0) return alert("Could not locate that selection in extracted text.");
    const m = { id: uid(), kind: "highlight", sectionId: s.id, start: idx, end: idx + txt.length, text: txt, page: s.page, created: Date.now() };
    await put("marks", m); marks.push(m); drawGuide(v);
  };
  $("#gbm").onclick = async () => { if (bm) { await del("marks", bm.id); marks = marks.filter((m) => m.id !== bm.id); } else { const m = { id: uid(), kind: "bookmark", sectionId: s.id, label: s.title, page: s.page, created: Date.now() }; await put("marks", m); marks.push(m); } drawGuide(v); };
  $("#gfrom").onclick = async () => { const have = new Set(cards.map((c) => c.q)); let n = 0; for (const c of makeClozeCards(s, s.subjectId || (doc && doc.subjectId), 6)) { if (have.has(c.q)) continue; have.add(c.q); await put("cards", c); cards.push(c); n++; } hline(`+${n} fill-in cards in Cards tab`); };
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
    if (file.size > MAX_PDF_BYTES) { prog.textContent = `${file.name}: too large (${Math.round(file.size / 1048576)}MB, limit 40MB). Split it first.`; alert(prog.textContent); return; }
    progress(`Reading ${file.name}...`);
    const pdfjs = await import("/vendor/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdf.worker.min.mjs";
    const buf = await file.arrayBuffer();
    if (!isPdfBytes(buf)) { prog.textContent = `${file.name}: not a PDF file.`; alert(`${file.name} is not a PDF.`); return; }
    const pdf = await pdfjs.getDocument({ data: buf.slice(0) }).promise;
    if (docs.some((d) => d.subjectId === subjectId && d.name === file.name && d.pages === pdf.numPages)) { prog.textContent = `${file.name}: already in this subject, skipped duplicate.`; return; }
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
    if (!sections.length) { prog.textContent = `${file.name}: no readable text (scanned PDF?).`; alert("No text found. This looks like a scanned PDF."); return; }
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
    prog.textContent = `${file.name}: saved on this device (${bits.join(", ")}).`;
  } catch (e) { prog.textContent = "Failed: " + e.message; alert("Could not read PDF: " + e.message); }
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
    if (i >= qs.length) { box.innerHTML = `<div class="card"><h2>Score: ${score}/${qs.length}</h2><div class="mut">Wrong topics are now tracked under Progress.</div>${wrong.length ? `<button class="b" id="retryWrong">Retry ${wrong.length} wrong</button>` : ""}</div>`; const rw = $("#retryWrong"); if (rw) rw.onclick = () => runQuiz(wrong); return; }
    const q = qs[i];
    box.innerHTML = `<div class="card"><div class="mut">Question ${i + 1}/${qs.length}</div><h2>${esc(q.q)}</h2>${q.options.map((o, k) => `<button class="opt" data-k="${k}">${esc(o)}</button>`).join("")}<div id="ex"></div></div>`;
    box.querySelectorAll(".opt").forEach((b) => b.onclick = async () => {
      const k = +b.dataset.k, ok = k === q.answer; if (ok) score++; else wrong.push(q);
      box.querySelectorAll(".opt").forEach((x) => { x.disabled = true; if (+x.dataset.k === q.answer) x.classList.add("ok"); });
      if (!ok) b.classList.add("no");
      const a = { id: uid(), topicId: q.topicId, topic: q.topic, subjectId: q.subjectId, correct: ok, at: Date.now() };
      await put("attempts", a); attempts.push(a); if (!ok) { st.weak[q.topicId] = true; await saveSt(); }
      $("#ex").innerHTML = `<p class="mut">${esc(q.explain || "")}</p><button class="b" id="nx">${i + 1 >= qs.length ? "Finish" : "Next"}</button>`; $("#nx").onclick = () => { i++; show(); };
    });
  };
  box.tabIndex = 0;
  box.onkeydown = (e) => {
    const n = { Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3 }[e.code];
    if (n !== undefined) box.querySelector(`.opt[data-k="${n}"]:not(:disabled)`)?.click();
    if (e.code === "Enter") $("#nx")?.click();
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
  if (TABS.some(([k]) => k === next) && next !== tab) { tab = next; setExpanded(false); render(); }
});
load().then(() => { const fy = $("#footYear"); if (fy) fy.textContent = "\u00a9 " + new Date().getFullYear() + " Study Deck. Local first."; initWheel(); render(); checkAI(); takeShared(); });
