// «الأسر المنتجة في مدينة الذهب الأبيض» (owner, 30 Nov): a page of its own (/usar, usar.al-dahiah.com)
// where Al-Qasab's productive families send what they sell, how to reach them and where they are.
// Every entry is kept in D1 and shows on the owner's page /families-inbox; with Email Routing on, he
// also gets an email for each one.
import { Router, type Request, type Response } from "express";
import { timingSafeEqual, randomUUID } from "node:crypto";
import { getD1 } from "./store.ts";
import { createLimiter, clientIp } from "./rateLimit.ts";
import { mailOwnerText, ownerEmailState } from "./contact.ts";

export const FAMILY_CATS = ["أكلات شعبية", "حلويات ومعجنات", "قهوة وتمور", "بهارات وملح", "عطور وبخور", "سدو وحرف يدوية", "ملابس وخياطة", "عسل ومنتجات المزرعة", "استراحات وشاليهات", "غير ذلك"];
const ORDER_WAYS = ["توصيل", "استلام من البيت"];

const hourLimit = createLimiter({ windowMs: 60 * 60_000, max: 3 });
const dayLimit = createLimiter({ windowMs: 24 * 60 * 60_000, max: 6 });

const clean = (v: unknown, max: number) =>
  String(v ?? "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .trim()
    .slice(0, max);
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ");
const digits = (s: string) => s.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[^\d+]/g, "");
/** 05XXXXXXXX, 9665XXXXXXXX or +9665XXXXXXXX → 05XXXXXXXX */
function saudiMobile(v: string): string | null {
  const d = digits(v).replace(/^\+/, "");
  const m = d.match(/^(?:00966|966|0)?(5\d{8})$/);
  return m ? "0" + m[1] : null;
}

function isOwner(req: Request): boolean {
  const expected = process.env.STATS_KEY || "";
  const given = String(req.headers["x-stats-key"] || "");
  return expected.length > 0 && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

let ready: Promise<unknown> | null = null;
function db() {
  const d = getD1();
  if (!d) return null;
  ready ||= d.prepare("CREATE TABLE IF NOT EXISTS families (id TEXT PRIMARY KEY, at TEXT NOT NULL, data TEXT NOT NULL, photos TEXT, status TEXT NOT NULL DEFAULT 'new')").run();
  return d;
}

export const familiesRouter = Router();

familiesRouter.post("/families", async (req: Request, res: Response) => {
  const b = req.body || {};
  if (clean(b.website, 100)) return res.json({ ok: true }); // the hidden field: bots only
  const family = oneLine(clean(b.family, 80));
  const owner = oneLine(clean(b.owner, 60));
  const products = clean(b.products, 800);
  const phone = saudiMobile(clean(b.phone, 30));
  const social = oneLine(clean(b.social, 140));
  const area = oneLine(clean(b.area, 140));
  const cats = (Array.isArray(b.cats) ? b.cats : []).map((c: unknown) => String(c)).filter((c: string) => FAMILY_CATS.includes(c)).slice(0, 9);
  const order = (Array.isArray(b.order) ? b.order : []).map((c: unknown) => String(c)).filter((c: string) => ORDER_WAYS.includes(c));
  const lat = Number(b.lat), lng = Number(b.lng);
  const errors: string[] = [];
  if (family.length < 2) errors.push("اكتب اسم الأسرة أو المشروع.");
  if (products.length < 3 && !cats.length) errors.push("اكتب وش تبيعون.");
  if (!phone) errors.push("رقم الجوال لازم يكون سعودي، مثل 05xxxxxxxx.");
  if (!(lat > 16 && lat < 33 && lng > 34 && lng < 56)) errors.push("حدد مكانكم على الخريطة.");
  if (!b.consent) errors.push("لازم توافقون على عرض مشروعكم في خريطة الداهية.");
  if (errors.length) return res.status(400).json({ error: errors.join(" ") });
  const ip = clientIp(req);
  if (!hourLimit(ip).ok || !dayLimit(ip).ok) return res.status(429).json({ error: "أرسلتوا كذا مرة، جرّبوا بعد شوي." });

  // Up to 3 product photos, already made small by the page (JPEG/WebP, under ~450 KB each)
  const photos: string[] = [];
  for (const p of Array.isArray(b.photos) ? b.photos.slice(0, 3) : []) {
    const v = String(p || "");
    if (/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(v) && v.length < 620_000) photos.push(v);
  }
  const entry = {
    family,
    owner,
    cats,
    products,
    phone,
    whatsapp: !!b.whatsapp,
    social,
    order,
    area,
    lat: Math.round(lat * 1e6) / 1e6,
    lng: Math.round(lng * 1e6) / 1e6,
    consent: !!b.consent,
    photos: photos.length,
    mail: "pending",
  };
  const at = new Date().toISOString();
  const id = `${Date.now()}-${randomUUID().slice(0, 8)}`;
  const body = [
    "أسرة منتجة جديدة سجّلت في صفحة «الأسر المنتجة في مدينة الذهب الأبيض»:",
    "",
    `الأسرة / المشروع: ${family}`,
    owner ? `صاحب المشروع: ${owner}` : "",
    `وش يبيعون: ${[cats.join("، "), products].filter(Boolean).join(" — ")}`,
    `الجوال: ${phone}${entry.whatsapp ? " (واتساب)" : ""}`,
    social ? `حساباتهم: ${social}` : "",
    order.length ? `طريقة الطلب: ${order.join("، ")}` : "",
    area ? `المكان: ${area}` : "",
    `على الخريطة: https://www.google.com/maps?q=${entry.lat},${entry.lng}`,
    `موافقين على عرضهم في خريطة القصب: ${entry.consent ? "نعم" : "لا"}`,
    photos.length ? `صور المنتجات: ${photos.length} (تشوفها في صفحة الأسر)` : "",
    "",
    "كل التسجيلات: https://al-dahiah.com/families-inbox",
  ]
    .filter((l) => l !== "")
    .join("\n");
  try {
    entry.mail = await mailOwnerText(`أسرة منتجة جديدة — ${family}`, body);
  } catch (e: any) {
    entry.mail = `failed: ${String(e?.message || e).slice(0, 120)}`;
  }
  const d = db();
  if (!d) return res.status(503).json({ error: "التسجيل مو متاح الحين، جرّبوا بعد شوي." });
  try {
    await ready;
    await d.prepare("INSERT INTO families (id, at, data, photos) VALUES (?1, ?2, ?3, ?4)").bind(id, at, JSON.stringify(entry), JSON.stringify(photos)).run();
  } catch (e: any) {
    console.warn("[families] save:", String(e?.message || e).slice(0, 160));
    if (entry.mail !== "sent") return res.status(500).json({ error: "ما قدرنا نحفظ التسجيل، جرّبوا مرة ثانية." });
  }
  res.json({ ok: true });
});

// ── owner ──
familiesRouter.get("/owner/families", async (req: Request, res: Response) => {
  if (!isOwner(req)) return res.status(403).json({ error: "forbidden" });
  const d = db();
  if (!d) return res.json({ items: [], email: ownerEmailState() });
  await ready;
  const { results } = await d.prepare("SELECT id, at, data, status FROM families ORDER BY at DESC LIMIT 500").all();
  const items = (results || []).map((r: any) => {
    try {
      return { id: r.id, at: r.at, status: r.status, ...JSON.parse(r.data) };
    } catch {
      return { id: r.id, at: r.at, status: r.status };
    }
  });
  res.set("Cache-Control", "no-store").json({ items, email: ownerEmailState() });
});
familiesRouter.get("/owner/families/photos", async (req: Request, res: Response) => {
  if (!isOwner(req)) return res.status(403).json({ error: "forbidden" });
  const d = db();
  if (!d) return res.json({ photos: [] });
  await ready;
  const row: any = await d.prepare("SELECT photos FROM families WHERE id = ?1").bind(String(req.query.id || "")).first();
  res.set("Cache-Control", "no-store").json({ photos: row?.photos ? JSON.parse(row.photos) : [] });
});
familiesRouter.post("/owner/families/delete", async (req: Request, res: Response) => {
  if (!isOwner(req)) return res.status(403).json({ error: "forbidden" });
  const d = db();
  const id = clean(req.body?.id, 60);
  if (!d || !id) return res.status(400).json({ error: "bad id" });
  await ready;
  await d.prepare("DELETE FROM families WHERE id = ?1").bind(id).run();
  res.json({ ok: true });
});

// ── on «خريطة القصب» (owner, 30 Nov: «ابغاك تضيف هذولي»): the families the owner shows there ──
familiesRouter.post("/owner/families/status", async (req: Request, res: Response) => {
  if (!isOwner(req)) return res.status(403).json({ error: "forbidden" });
  const d = db();
  const id = clean(req.body?.id, 60);
  const status = req.body?.status === "shown" ? "shown" : "new";
  if (!d || !id) return res.status(400).json({ error: "bad id" });
  await ready;
  await d.prepare("UPDATE families SET status = ?2 WHERE id = ?1").bind(id, status).run();
  shownMemo = null;
  res.json({ ok: true, status });
});

export type PublicFamily = {
  id: string; // fam:… (a place id on the map)
  key: string; // the row's id (for its photos)
  name: string;
  owner: string;
  cats: string[];
  products: string;
  phone: string;
  whatsapp: boolean;
  social: string;
  order: string[];
  area: string;
  lat: number;
  lng: number;
  photos: number;
};
let shownMemo: { at: number; list: PublicFamily[] } | null = null;
/** The families shown on the map (they agreed, and the owner pressed «اعرض في الخريطة») */
export async function shownFamilies(): Promise<PublicFamily[]> {
  if (shownMemo && Date.now() - shownMemo.at < 120_000) return shownMemo.list;
  const d = db();
  if (!d) return [];
  try {
    await ready;
    const { results } = await d.prepare("SELECT id, data FROM families WHERE status = 'shown' ORDER BY at ASC LIMIT 300").all();
    const list: PublicFamily[] = [];
    for (const r of (results || []) as any[]) {
      try {
        const m = JSON.parse(r.data);
        if (!m.consent || !(m.lat && m.lng)) continue;
        list.push({
          id: "fam:" + String(r.id).replace(/[^a-z0-9]/gi, "_").toLowerCase().slice(0, 36),
          key: r.id,
          name: m.family,
          owner: m.owner || "",
          cats: m.cats || [],
          products: m.products || "",
          phone: m.phone,
          whatsapp: !!m.whatsapp,
          social: m.social || "",
          order: m.order || [],
          area: m.area || "",
          lat: m.lat,
          lng: m.lng,
          photos: m.photos || 0,
        });
      } catch {
        /* a broken row */
      }
    }
    shownMemo = { at: Date.now(), list };
    return list;
  } catch (e: any) {
    console.warn("[families] shown:", String(e?.message || e).slice(0, 120));
    return shownMemo?.list || [];
  }
}
familiesRouter.get("/families-public", async (_req: Request, res: Response) => {
  res.set("Cache-Control", "public, max-age=120").json({ families: await shownFamilies() });
});
// A shown family's product photo, as an image
familiesRouter.get("/families-photo", async (req: Request, res: Response) => {
  const key = clean(req.query.id, 60);
  const i = Math.max(0, Math.min(2, Number(req.query.i) || 0));
  const d = db();
  if (!d || !key) return res.status(404).end();
  await ready;
  const row: any = await d.prepare("SELECT photos, status FROM families WHERE id = ?1").bind(key).first();
  if (!row || row.status !== "shown") return res.status(404).end();
  const src = (JSON.parse(row.photos || "[]") as string[])[i];
  const m = src?.match(/^data:(image\/(?:jpeg|webp|png));base64,(.+)$/);
  if (!m) return res.status(404).end();
  res.set("Content-Type", m[1]).set("Cache-Control", "public, max-age=86400").send(Buffer.from(m[2], "base64"));
});

export const FAMILIES_PAGE_HTML = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>الأسر المنتجة — التسجيلات</title>
<link rel="icon" type="image/png" href="/images/dahiah-logo-32.png" />
<style>
  :root { --brand:#a5492a; --ink:#3f2a22; --muted:#85695a; --line:#e2d5c6; --bg:#f1e7da; --card:#fffdf9; }
  * { box-sizing: border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font:15px/1.7 "IBM Plex Sans Arabic", system-ui, "Segoe UI", Tahoma, sans-serif; }
  .wrap { max-width:820px; margin:0 auto; padding:20px 16px 48px; }
  h1 { font-size:22px; margin:0 0 4px; }
  .sub { color:var(--muted); font-size:13px; margin:0 0 16px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:18px; padding:14px 16px; margin-bottom:12px; }
  .meta { color:var(--muted); font-size:13px; }
  .row { display:flex; gap:8px; margin-top:10px; flex-wrap:wrap; align-items:center; }
  button, input, a.btn { font:inherit; }
  button, a.btn { border:1px solid var(--line); background:#fff; color:var(--ink); border-radius:12px; padding:6px 12px; cursor:pointer; text-decoration:none; font-size:14px; }
  button.main { background:var(--brand); border-color:var(--brand); color:#fff; font-weight:700; }
  input { flex:1; min-width:0; border:1px solid var(--line); border-radius:12px; padding:8px 12px; background:#fff; }
  .tag { display:inline-block; background:#f6eee3; border:1px solid var(--line); border-radius:999px; padding:1px 10px; font-size:12px; margin:2px 0 2px 4px; }
  .ok { color:#15803d; } .no { color:#b42318; }
  .tag.shown { background:#e8f4ea; border-color:#9fd0a8; color:#15803d; font-weight:700; }
  .photos img { width:110px; height:110px; object-fit:cover; border-radius:12px; margin:6px 0 0 6px; border:1px solid var(--line); }
  .note { font-size:13px; border-radius:12px; padding:8px 12px; margin-bottom:12px; background:#fbf6ee; border:1px solid var(--line); }
  .empty { color:var(--muted); text-align:center; padding:24px 0; }
  .err { color:#b42318; font-size:13px; min-height:1.2em; }
  .hidden { display:none; }
  dl { margin:8px 0 0; display:grid; grid-template-columns:max-content 1fr; gap:2px 12px; }
  dt { color:var(--muted); font-size:13px; } dd { margin:0; overflow-wrap:anywhere; }
</style>
</head>
<body>
<div class="wrap">
  <h1>الأسر المنتجة — التسجيلات</h1>
  <p class="sub">اللي سجّلوا من صفحة «الأسر المنتجة في مدينة الذهب الأبيض» (al-dahiah.com/usar).</p>
  <div id="login" class="card hidden">
    <div>اكتب رمز صاحب الموقع:</div>
    <div class="row"><input id="key" type="password" autocomplete="off" /><button class="main" id="go">دخول</button></div>
    <div class="err" id="err"></div>
  </div>
  <div id="data" class="hidden">
    <div class="note" id="mailNote"></div>
    <div class="row" style="margin:0 0 12px"><button id="reload">تحديث</button><button id="csv">تنزيل Excel (CSV)</button><button id="logout">خروج</button></div>
    <div id="list"></div>
  </div>
</div>
<script>
(function () {
  var K = "dahiah:ownerKey", items = [];
  function $(id) { return document.getElementById(id); }
  function key() { try { return localStorage.getItem(K) || ""; } catch (e) { return ""; } }
  function setKey(v) { try { v ? localStorage.setItem(K, v) : localStorage.removeItem(K); } catch (e) {} }
  function when(iso) { try { return new Date(iso).toLocaleString("ar-SA", { timeZone: "Asia/Riyadh", dateStyle: "medium", timeStyle: "short" }); } catch (e) { return iso; } }
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function showLogin(msg) { $("login").classList.remove("hidden"); $("data").classList.add("hidden"); $("err").textContent = msg || ""; }
  function row(dl, k, v) { if (!v) return; dl.appendChild(el("dt", "", k)); var dd = el("dd"); if (v.nodeType) dd.appendChild(v); else dd.textContent = v; dl.appendChild(dd); }
  function load(k) {
    fetch("/api/owner/families", { headers: { "x-stats-key": k } })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (res) {
        if (!res.ok) { setKey(""); return showLogin("الرمز غلط."); }
        setKey(k); items = res.j.items || [];
        $("login").classList.add("hidden"); $("data").classList.remove("hidden");
        $("mailNote").textContent = (res.j.email === "on" ? "✅ كل تسجيل يوصلك على إيميلك بعد، وينحفظ هنا." : "📥 التسجيلات تنحفظ هنا (توصيلها لإيميلك يشتغل بعد تفعيل Email Routing في Cloudflare).") + " العدد: " + items.length;
        var list = $("list"); list.innerHTML = "";
        if (!items.length) { list.innerHTML = '<div class="empty">ما فيه تسجيلات للحين.</div>'; return; }
        items.forEach(function (m) {
          var c = el("div", "card");
          var h = el("div", "row"); h.style.marginTop = "0";
          h.appendChild(el("b", "", m.family || "(بدون اسم)"));
          h.appendChild(el("span", "meta", when(m.at)));
          h.appendChild(el("span", m.consent ? "ok" : "no", m.consent ? "✔ موافقين على العرض في الخريطة" : "✖ ما وافقوا على العرض"));
          if (m.status === "shown") h.appendChild(el("span", "tag shown", "🗺 ظاهرين في خريطة القصب"));
          c.appendChild(h);
          var tags = el("div"); (m.cats || []).forEach(function (t) { tags.appendChild(el("span", "tag", t)); }); c.appendChild(tags);
          var dl = el("dl");
          row(dl, "صاحب المشروع", m.owner);
          row(dl, "وش يبيعون", m.products);
          var tel = el("span"); var a = el("a", "", m.phone); a.href = "tel:" + m.phone; tel.appendChild(a);
          if (m.whatsapp) { tel.appendChild(document.createTextNode(" · ")); var w = el("a", "", "واتساب"); w.href = "https://wa.me/966" + String(m.phone).slice(1); w.target = "_blank"; tel.appendChild(w); }
          row(dl, "الجوال", tel);
          row(dl, "حساباتهم", m.social);
          row(dl, "طريقة الطلب", (m.order || []).join("، "));
          row(dl, "المكان", m.area);
          var map = el("a", "", "افتح الموقع على الخريطة"); map.href = "https://www.google.com/maps?q=" + m.lat + "," + m.lng; map.target = "_blank";
          row(dl, "الخريطة", map);
          c.appendChild(dl);
          var ph = el("div", "photos"); c.appendChild(ph);
          var r = el("div", "row");
          if (m.photos) {
            var sp = el("button", "", "اعرض الصور (" + m.photos + ")");
            sp.onclick = function () {
              sp.disabled = true;
              fetch("/api/owner/families/photos?id=" + encodeURIComponent(m.id), { headers: { "x-stats-key": key() } })
                .then(function (x) { return x.json(); })
                .then(function (j) { (j.photos || []).forEach(function (src) { var i = el("img"); i.src = src; i.alt = ""; ph.appendChild(i); }); sp.remove(); });
            };
            r.appendChild(sp);
          }
          if (m.consent) {
            var shown = m.status === "shown";
            var tog = el("button", shown ? "" : "main", shown ? "أخفهم من الخريطة" : "اعرضهم في خريطة القصب");
            tog.onclick = function () {
              tog.disabled = true;
              fetch("/api/owner/families/status", { method: "POST", headers: { "content-type": "application/json", "x-stats-key": key() }, body: JSON.stringify({ id: m.id, status: shown ? "new" : "shown" }) })
                .then(function (x) { return x.json(); })
                .then(function () { load(key()); });
            };
            r.appendChild(tog);
          }
          var del = el("button", "", "حذف");
          del.onclick = function () {
            if (!window.confirm("أحذف تسجيل «" + (m.family || "") + "»؟ ما يرجع بعد الحذف.")) return;
            del.disabled = true;
            fetch("/api/owner/families/delete", { method: "POST", headers: { "content-type": "application/json", "x-stats-key": key() }, body: JSON.stringify({ id: m.id }) })
              .then(function () { c.remove(); });
          };
          r.appendChild(del);
          c.appendChild(r);
          list.appendChild(c);
        });
      })
      .catch(function () { showLogin("ما قدرت أفتح التسجيلات، جرّب مرة ثانية."); });
  }
  $("csv").onclick = function () {
    var head = ["التاريخ", "الأسرة/المشروع", "صاحب المشروع", "الأصناف", "المنتجات", "الجوال", "واتساب", "الحسابات", "طريقة الطلب", "المكان", "خط العرض", "خط الطول", "موافقة العرض"];
    var q = function (v) { return '"' + String(v == null ? "" : v).replace(/"/g, '""') + '"'; };
    var lines = [head.map(q).join(",")].concat(items.map(function (m) {
      return [when(m.at), m.family, m.owner, (m.cats || []).join(" / "), m.products, m.phone, m.whatsapp ? "نعم" : "", m.social, (m.order || []).join(" / "), m.area, m.lat, m.lng, m.consent ? "نعم" : "لا"].map(q).join(",");
    }));
    var blob = new Blob(["\\ufeff" + lines.join("\\r\\n")], { type: "text/csv;charset=utf-8" });
    var a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = "الأسر-المنتجة.csv"; a.click();
  };
  $("go").onclick = function () { var v = $("key").value.trim(); if (v) load(v); };
  $("key").onkeydown = function (e) { if (e.key === "Enter") $("go").onclick(); };
  $("reload").onclick = function () { load(key()); };
  $("logout").onclick = function () { setKey(""); showLogin(""); };
  if (key()) load(key()); else showLogin("");
})();
</script>
</body>
</html>`;
