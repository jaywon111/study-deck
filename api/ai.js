// Vercel serverless function. Keys live only in Vercel env vars.
// Provider chain: AgentRouter (OpenAI-compatible) first for text tasks,
// Gemini as fallback and for photo answer checks (vision).
// Env: AGENTROUTER_API_KEY (+ optional AGENTROUTER_MODEL, AGENTROUTER_BASE_URL),
//      GEMINI_API_KEY (+ optional GEMINI_MODEL).
const hits = new Map();
const PROMPTS = {
  cards: (t) => `From the study notes below, write up to 12 high-quality flashcards. Return ONLY JSON: [{"q":"...","a":"..."}].\n\nNOTES:\n${t}`,
  quiz: (t) => `From the study notes below, write 8 multiple-choice questions with 4 options each. Return ONLY JSON: [{"q":"...","options":["..","..","..",".."],"answer":0,"explain":"..."}].\n\nNOTES:\n${t}`,
  explain: (t, q) => `Explain simply and accurately for a student. Use the notes if relevant. Question: ${q}\n\nNOTES:\n${t}`,
  check: (t, q) => `A student wrote an answer (image or text) to this question: "${q}". Reference notes:\n${t}\n\nGive: a score out of 10, what is correct, what is missing or wrong, and a model answer. Be concise.`,
  slide: (t) => `This image is one lecture slide. Extract everything a student must learn from it, including text inside images, diagrams and tables. Return ONLY JSON: {"title":"slide title or empty","bullets":["each bullet point"],"table":{"headers":["col1","col2"],"rows":[["cell","cell"]]} or null,"labels":["diagram/image labels with what they point to"],"caption":"one sentence describing any image/diagram","text":"any other readable text"}. Copy numbers and terms exactly. Do not invent content that is not visible.${t ? `\nTyped text already extracted (do not repeat it):\n${t}` : ""}`,
};
const env = (n) => (process.env[n] || "").trim();
const providers = () => ({ agentrouter: !!env("AGENTROUTER_API_KEY"), gemini: !!env("GEMINI_API_KEY") });

function parseAiJson(text) {
  const clean = String(text || "").replace(/```json|```/g, "").trim();
  try { return JSON.parse(clean); } catch {}
  const start = clean.search(/[[{]/);
  if (start < 0) throw new Error("no JSON in AI output");
  const open = clean[start], close = open === "[" ? "]" : "}";
  const end = clean.lastIndexOf(close);
  if (end <= start) throw new Error("truncated AI JSON");
  return JSON.parse(clean.slice(start, end + 1));
}
function validate(task, data) {
  if (task === "cards") {
    if (!Array.isArray(data)) throw new Error("cards not a list");
    const out = data.filter((x) => x && typeof x.q === "string" && typeof x.a === "string" && x.q.trim() && x.a.trim())
      .map((x) => ({ q: x.q.trim().slice(0, 500), a: x.a.trim().slice(0, 1000) })).slice(0, 12);
    if (!out.length) throw new Error("no valid cards");
    return out;
  }
  if (task === "quiz") {
    if (!Array.isArray(data)) throw new Error("quiz not a list");
    const out = data.filter((x) => x && typeof x.q === "string" && Array.isArray(x.options) && x.options.length >= 3 &&
      x.options.every((o) => typeof o === "string" && o.trim()) && Number.isInteger(x.answer) && x.answer >= 0 && x.answer < x.options.length)
      .map((x) => ({ q: x.q.trim().slice(0, 600), options: x.options.map((o) => o.trim().slice(0, 300)), answer: x.answer, explain: String(x.explain || "").slice(0, 800) })).slice(0, 10);
    if (out.length < 3) throw new Error("no valid quiz");
    return out;
  }
  if (task === "slide") {
    if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("slide not an object");
    const str = (x, n) => String(x || "").replace(/\s+/g, " ").trim().slice(0, n);
    const list = (x, n, len) => (Array.isArray(x) ? x.map((v) => str(v, len)).filter(Boolean).slice(0, n) : []);
    const cell = (x) => str(x, 160).replace(/\|/g, "/");
    let table = null;
    if (data.table && typeof data.table === "object" && Array.isArray(data.table.headers) && Array.isArray(data.table.rows)) {
      const headers = data.table.headers.map(cell).filter(Boolean).slice(0, 8);
      const rows = data.table.rows.filter(Array.isArray).slice(0, 40)
        .map((r) => headers.map((_, i) => cell(r[i] || ""))).filter((r) => r.some(Boolean));
      if (headers.length >= 2 && rows.length) table = { headers, rows };
    }
    const out = { title: str(data.title, 90), bullets: list(data.bullets, 20, 300), labels: list(data.labels, 30, 120), caption: str(data.caption, 500), text: str(data.text, 4000), table };
    if (!out.title && !out.bullets.length && !out.labels.length && !out.caption && !out.text && !out.table) throw new Error("slide extraction empty");
    return out;
  }
  return data;
}
async function fetchJson(url, opts, timeoutMs = 25000) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
  const text = await r.text();
  if (!r.ok) {
    const detail = text.replace(/sk-[A-Za-z0-9_-]+/g, "sk-…").replace(/\s+/g, " ").slice(0, 160);
    const e = new Error(`${r.status} ${detail}`.trim()); e.status = r.status; throw e;
  }
  try { return JSON.parse(text); } catch { throw new Error("provider returned non-JSON"); }
}
async function askAgentRouter(prompt, wantJson) {
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${env("AGENTROUTER_API_KEY")}`, "User-Agent": "claude-cli/2.0.0 (external, cli)" };
  const base = (env("AGENTROUTER_BASE_URL") || "https://agentrouter.org/v1").replace(/\/$/, "");
  const urls = [...new Set([
    // co host first: clean JSON errors; main host often returns WAF HTML.
    "https://co.agentrouter.org/v1/chat/completions",
    base.endsWith("/chat/completions") ? base : `${base}/chat/completions`,
    "https://agentrouter.org/v1/chat/completions",
  ])];
  const errors = [];
  const tryModel = async (model) => {
    for (const url of urls) {
      try {
        const j = await fetchJson(url, {
          method: "POST", headers,
          body: JSON.stringify({ model, max_tokens: 4096, messages: [
            { role: "system", content: wantJson ? "Return ONLY valid JSON. No markdown, no commentary." : "Be concise and accurate." },
            { role: "user", content: prompt },
          ] }),
        });
        const msg = j.choices?.[0]?.message || {};
        const out = msg.content || msg.reasoning_content || msg.reasoning || "";
        if (!String(out).trim()) throw new Error("empty");
        return String(out);
      } catch (e) {
        errors.push(`${model}@${new URL(url).host}: ${e.message.slice(0, 180)}`);
        // 401 = key invalid, 402 = quota pool empty, 429 = rate limit: other models/hosts won't help.
        if ([401, 402, 429].includes(e.status)) throw new Error(errors.join(" | "));
      }
    }
    return null;
  };
  const models = [...new Set([env("AGENTROUTER_MODEL"), "glm-5.3-flash", "deepseek-v4.1-flash", "glm-5.3", "deepseek-v4-flash", "glm-5.2", "deepseek-v3.2"].filter(Boolean))];
  for (const model of models) { const out = await tryModel(model); if (out) return out; }
  // Last resort: ask the gateway which models this key can actually use.
  try {
    const j = await fetchJson(urls[0].replace(/\/chat\/completions$/, "/models"), { headers }, 15000);
    const ids = (j.data || j.models || []).map((m) => m.id || m.name).filter(Boolean)
      .filter((id) => /(glm|deepseek|claude|gpt|qwen|llama)/i.test(id))
      .filter((id) => !/(whisper|tts|embed|image|audio|guard|rerank)/i.test(id))
      .filter((id) => !models.includes(id)).slice(0, 3);
    for (const model of ids) { const out = await tryModel(model); if (out) return out; }
    if (ids.length) errors.push(`discovered models tried: ${ids.join(",")}`);
  } catch (e) { errors.push(`model discovery: ${e.message.slice(0, 180)}`); }
  throw new Error(errors.join(" | ") || "agentrouter failed");
}
async function askGemini(prompt, wantJson, image, mime) {
  const models = [...new Set([env("GEMINI_MODEL"), "gemini-3.5-flash-lite", "gemini-2.5-flash"].filter(Boolean))];
  const parts = [{ text: prompt }];
  if (image) parts.push({ inline_data: { mime_type: mime || "image/jpeg", data: image } });
  let lastErr;
  for (const model of models) {
    try {
      const j = await fetchJson(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": env("GEMINI_API_KEY") },
        body: JSON.stringify({ contents: [{ parts }], generationConfig: wantJson ? { responseMimeType: "application/json" } : {} }),
      });
      const out = j.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || "";
      if (!out.trim()) throw new Error("empty");
      return out;
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error("gemini failed");
}
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const origin = req.headers.origin;
  if (origin) { try { if (new URL(origin).host !== req.headers.host) return res.status(403).json({ error: "bad origin" }); } catch { return res.status(403).json({ error: "bad origin" }); } }
  let body = req.body;
  if (typeof body === "string") { try { body = JSON.parse(body); } catch { body = {}; } }
  body = body || {};
  const prov = providers();
  if (body.task === "status") return res.json({ ready: prov.agentrouter || prov.gemini, providers: prov, primary: prov.agentrouter ? "agentrouter" : prov.gemini ? "gemini" : null });
  if (!prov.agentrouter && !prov.gemini) return res.status(503).json({ error: "no_key", message: "AI is not enabled. Add AGENTROUTER_API_KEY or GEMINI_API_KEY in Vercel. Local tools still work." });
  const ip = String(req.headers["x-forwarded-for"] || "x").split(",")[0];
  const now = Date.now(), arr = (hits.get(ip) || []).filter((t) => now - t < 60000);
  // Slide imports read up to 20 image pages sequentially; other tasks stay tight.
  const limit = body.task === "slide" ? 30 : 10;
  if (arr.length >= limit) return res.status(429).json({ error: "slow down, try again in a minute" });
  arr.push(now); hits.set(ip, arr);
  const { task, text = "", question = "", image, mime } = body;
  if (!PROMPTS[task]) return res.status(400).json({ error: "unknown task" });
  if (task === "slide" && !image) return res.status(400).json({ error: "slide task needs an image" });
  if (task === "slide" && !prov.gemini) return res.status(503).json({ error: "no_key", message: "Slide image reading needs Gemini. Typed slide text and tables still import locally." });
  if (String(text).length > 30000 || String(question).length > 2000 || (image && image.length > 4_000_000)) return res.status(413).json({ error: "input too large" });
  if (image && !/^image\/(jpeg|png|webp)$/.test(mime || "image/jpeg")) return res.status(400).json({ error: "unsupported image type" });
  const prompt = PROMPTS[task](String(text), String(question));
  const wantJson = task === "cards" || task === "quiz" || task === "slide";
  const chain = image ? ["gemini"] : ["agentrouter", "gemini"];
  const errors = [];
  for (const name of chain) {
    if (!prov[name]) { errors.push(`${name}: not configured`); continue; }
    try {
      const out = name === "agentrouter" ? await askAgentRouter(prompt, wantJson) : await askGemini(prompt, wantJson, image, mime);
      const diag = errors.length ? { provider_errors: errors } : {};
      if (wantJson) return res.json({ data: validate(task, parseAiJson(out)), provider: name, ...diag });
      return res.json({ text: out, provider: name, ...diag });
    } catch (e) { errors.push(`${name}: ${e.status || e.message}`); }
  }
  const quota = errors.some((e) => e.includes("429"));
  return res.status(quota ? 429 : 502).json({
    error: quota ? "AI quota/rate limit hit on every provider. Local cards, quiz and search still work, try AI later." : "AI providers failed. Local tools still work.",
    providers: prov, provider_errors: errors,
  });
}
