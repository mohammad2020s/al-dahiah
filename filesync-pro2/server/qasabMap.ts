// «خريطة القصب»: the site's own drawn map of Al-Qasab (owner, 29 Nov). The roads and their names,
// the salt pans, the fuel stations, cafés and restaurants come from OpenStreetMap (ODbL, credited on
// the map), fetched by the server once and kept in D1 for a week, then drawn by the page in the
// guide's own colours. Google Maps can't be copied or traced (its terms forbid it), so it isn't used.
// Visitors' own star ratings of the places (after they arrive) are kept here too.
import { Router, type Request, type Response } from "express";
import { getD1, getStore } from "./store.ts";
import { createLimiter, clientIp } from "./rateLimit.ts";
import { MAP_CATS, matchMapPlace, normalizeAr, wantsDirections } from "./qasabPlaces.ts";
import { isLocationQuestion } from "./alQasabScope.ts";
import { shownFamilies } from "./families.ts";

/** A /usar entry that is really a rest house or chalet (shown under «الاستراحات», never as a productive family) */
const isRestEntry = (f: { name: string; cats: string[]; products: string }) =>
  f.cats.includes("استراحات وشاليهات") || /استراح|شاليه|شالية|منتجع|بيوت ريفي|نزل/.test(f.name + " " + f.products);

const CACHE_H = "map:osm";
const CACHE_K = "v3"; // v3: rest houses and chalets too (v2: the wide area's main roads)
const MAX_AGE = 7 * 24 * 3600_000;

import { shapeOverpass, OVERPASS, QUERY, type MapData } from "./qasabMapData.ts";

async function fetchOverpass(): Promise<MapData> {
  let last: unknown = null;
  for (const url of OVERPASS) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 60_000);
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "al-dahiah.com (Al-Qasab guide map)" },
        body: "data=" + encodeURIComponent(QUERY()),
        signal: ctl.signal,
      });
      clearTimeout(timer);
      if (!r.ok) throw new Error(`overpass ${r.status}`);
      const data = shapeOverpass(await r.json());
      if (data.roads.length < 20) throw new Error("too few roads");
      return data;
    } catch (e) {
      last = e;
    }
  }
  throw last || new Error("overpass failed");
}

let memo: { at: number; body: string } | null = null;
let inflight: Promise<string> | null = null;
const CACHE_AT = "v3:at"; // when the saved copy was fetched (kept apart, so checking it needs no parsing)
const CACHE_POIS = "v3:pois"; // the stations, cafés and restaurants alone (small: the chat reads it)

async function loadMap(): Promise<string> {
  if (memo && Date.now() - memo.at < 3600_000) return memo.body;
  const store = getStore();
  let savedAt = 0;
  try { savedAt = Date.parse(String((await store?.command(["HGET", CACHE_H, CACHE_AT])) || "")) || 0; } catch {}
  const fresh = savedAt && Date.now() - savedAt < MAX_AGE;
  let cachedBody = "";
  if (savedAt) {
    try { cachedBody = String((await store?.command(["HGET", CACHE_H, CACHE_K])) || ""); } catch {}
  }
  if (fresh && cachedBody) {
    memo = { at: Date.now(), body: cachedBody };
    return cachedBody;
  }
  inflight ||= (async () => {
    try {
      const data = await fetchOverpass();
      const body = JSON.stringify(data);
      try {
        await store?.command(["HSET", CACHE_H, CACHE_K, body]);
        await store?.command(["HSET", CACHE_H, CACHE_POIS, JSON.stringify(data.pois)]);
        await store?.command(["HSET", CACHE_H, CACHE_AT, data.at]);
      } catch {}
      memo = { at: Date.now(), body };
      return body;
    } catch (e) {
      if (cachedBody) return cachedBody; // an old copy beats no map
      try {
        for (const old of ["v2", "v1"]) {
          const prev = String((await store?.command(["HGET", CACHE_H, old])) || ""); // an older copy
          if (prev) return prev;
        }
      } catch {}
      throw e;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** The stations, cafés and restaurants on the map (for the chat and the call), cached per isolate */
let poisMemo: { at: number; pois: MapData["pois"] } | null = null;
export async function mapPois(): Promise<MapData["pois"]> {
  if (poisMemo && Date.now() - poisMemo.at < 3600_000) return poisMemo.pois;
  try {
    const raw = String((await getStore()?.command(["HGET", CACHE_H, CACHE_POIS])) || "");
    const pois = raw ? (JSON.parse(raw) as MapData["pois"]) : [];
    poisMemo = { at: Date.now(), pois };
    return pois;
  } catch {
    return poisMemo?.pois || [];
  }
}

/** The half-hourly cron keeps the saved copy fresh, so a visitor never waits for OpenStreetMap */
export const warmQasabMap = () => loadMap().then(() => undefined);

export const qasabMapRouter = Router();

// «قمر صناعي» in the map (owner, 29 Nov: «التضاريس الجبال وكل شيء اشوفه مثل المباني»). By default the
// open Sentinel-2 cloudless 2016 mosaic (EOX, CC BY 4.0: mountains, farms, the town, ~10 m a pixel); with
// MAP_SATELLITE_URL set (a provider's tile URL with its key, e.g. MapTiler / Esri / Mapbox) the sharp kind.
qasabMapRouter.get("/map-config", (_req: Request, res: Response) => {
  const url = (process.env.MAP_SATELLITE_URL || "").trim();
  const satellite = /^https:\/\/[^\s]+\{z\}[^\s]*$/.test(url)
    ? { url, attribution: (process.env.MAP_SATELLITE_ATTR || "Satellite imagery").slice(0, 300), maxNativeZoom: 19, sharp: true }
    : {
        url: "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg",
        attribution: 'Sentinel-2 cloudless – <a href="https://s2maps.eu" target="_blank" rel="noreferrer">s2maps.eu</a> by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016 &amp; 2017)',
        maxNativeZoom: 15,
        sharp: false,
      };
  res.set("Cache-Control", "public, max-age=600").json({ satellite });
});

qasabMapRouter.get("/qasab-map", async (_req: Request, res: Response) => {
  try {
    const body = await loadMap();
    res.set({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=3600" }).send(body);
  } catch (e) {
    console.warn("[qasab-map]", e);
    res.status(503).json({ error: "map unavailable" });
  }
});

// ───────── visitors' star ratings of the places on the map ─────────
const rateLimit = createLimiter({ windowMs: 60 * 60_000, max: 20 });
const PLACE_ID = /^[a-z0-9_:]{2,40}$/;
let ready: Promise<unknown> | null = null;
function db() {
  const d = getD1();
  if (!d) return null;
  ready ||= d.prepare("CREATE TABLE IF NOT EXISTS place_ratings (id TEXT PRIMARY KEY, n INTEGER NOT NULL, sum INTEGER NOT NULL)").run();
  return d;
}

qasabMapRouter.get("/place-ratings", async (_req: Request, res: Response) => {
  const d = db();
  if (!d) return res.json({});
  await ready;
  const { results } = await d.prepare("SELECT id, n, sum FROM place_ratings").all();
  const out: Record<string, [number, number]> = {};
  for (const r of results || []) if (r.n > 0) out[r.id] = [Math.round((r.sum / r.n) * 10) / 10, r.n];
  res.set("Cache-Control", "public, max-age=60").json(out);
});

qasabMapRouter.post("/place-rating", async (req: Request, res: Response) => {
  const id = String(req.body?.id || "");
  const stars = Math.round(Number(req.body?.stars));
  if (!PLACE_ID.test(id) || !(stars >= 1 && stars <= 5)) return res.status(400).json({ error: "bad rating" });
  if (!rateLimit(clientIp(req)).ok) return res.status(429).json({ error: "too many" });
  const d = db();
  if (!d) return res.status(503).json({ error: "no db" });
  await ready;
  await d
    .prepare("INSERT INTO place_ratings (id, n, sum) VALUES (?1, 1, ?2) ON CONFLICT (id) DO UPDATE SET n = n + 1, sum = sum + ?2")
    .bind(id, stars)
    .run();
  res.json({ ok: true });
});

// ───────── the chat and the call know the map ─────────

const STATION_Q = /محط|بنزين|وقود|بترول|بنزينه|fuel|gas station|petrol/i;
const FAMILY_Q = /اسر|أسر|منتجه|منتجة|بيتي|بيتيه|حلا|حلو|حلى|كيك|بهار|شعبي|شعبيه|معجنات|فطاير|فطائر|كليجا|قهوه|تمر|عطور|بخور|سدو|خياط|family|home ?made|local makers/i;
const REST_Q = /استراح|شاليه|منتجع|مبيت|ابات|أبات|انام|أنام|سكن|فندق|فنادق|نزل|chalet|rest house|hotel|stay/i;
const FOOD_Q = /مطعم|مطاعم|اكل|أكل|غدا|عشا|فطور|مخبز|بوفيه|restaurant|food|bakery/i;

/** The one place a «where is / take me to» question is about: the guide's own or one on the map */
export async function mapLocationFor(text: string, lang: "ar" | "en") {
  if (!wantsDirections(text) && !isLocationQuestion(text)) return null;
  const p = matchMapPlace(text);
  if (p) return { type: "place" as const, mapId: p.id, name: lang === "en" ? p.nameEn : p.name, coordinates: { lat: p.lat, lng: p.lng } };
  const t = normalizeAr(text);
  const pois = await mapPois();
  let best: MapData["pois"][number] | null = null;
  for (const poi of pois) {
    const n = normalizeAr(poi.n).replace(/^(محطه|مطعم|مقهى|كوفي|قهوه|مخبز)\s+/, "");
    if (n.length >= 4 && t.includes(n) && (!best || poi.n.length > best.n.length)) best = poi;
  }
  if (best) return { type: "place" as const, mapId: best.id, name: lang === "en" && best.ne ? best.ne : best.n, coordinates: { lat: best.lat, lng: best.lng } };
  // a productive family on the map, by its name
  const fams = await shownFamilies().catch(() => []);
  let fam: (typeof fams)[number] | null = null;
  for (const f of fams) {
    const n = normalizeAr(f.name);
    if (n.length >= 4 && t.includes(n) && (!fam || f.name.length > fam.name.length)) fam = f;
  }
  if (fam) return { type: "place" as const, mapId: fam.id, name: fam.name, coordinates: { lat: fam.lat, lng: fam.lng } };
  return null;
}

/** A few lines for the guide: what the map has, and the stations / restaurants when asked */
export async function mapContextBlock(text: string, lang: "ar" | "en"): Promise<string> {
  const lines: string[] = [];
  lines.push(
    lang === "en"
      ? "AL-QASAB MAP (in the site): a «Map» button shows the guide's own map of Al-Qasab: salt pans, nature and parks, cafés, restaurants, every fuel station and the landmarks, with photos and visitors' star ratings. When the visitor asks you to take them somewhere or how to get there, say the map with the way is right under your answer: tapping «Take me there» draws the route from where they are and the Dahiah's voice guides them turn by turn. Don't list the turns yourself."
      : "خريطة القصب (داخل الموقع): زر «الخريطة» يفتح خريطة الداهية للقصب: الممالح، والطبيعة والمتنزهات، والقهاوي، والمطاعم، وكل محطات الوقود، والمعالم، مع صورها وتقييم الزوار بالنجوم. إذا طلب الزائر توصله لمكان أو سأل كيف يروح له: قل له إن الخريطة والطريق تحت ردّك، يضغط «وصّلني» ويرسم له الطريق من مكانه وصوت الداهية يوجهه لفّة لفّة. لا تسرد اللفّات بنفسك."
  );
  const pois = await mapPois().catch(() => []);
  const names = (t: string) => [...new Set(pois.filter((p) => p.t === t).map((p) => (lang === "en" && p.ne ? p.ne : p.n)))].slice(0, 12);
  if (STATION_Q.test(text) && names("fuel").length) {
    lines.push((lang === "en" ? "Fuel stations in Al-Qasab on the map: " : "محطات الوقود في القصب حسب الخريطة: ") + names("fuel").join("، ") + ".");
  }
  if (FOOD_Q.test(text) && names("food").length) {
    lines.push((lang === "en" ? "Restaurants and bakeries in Al-Qasab on the map: " : "المطاعم والمخابز في القصب حسب الخريطة: ") + names("food").join("، ") + ".");
  }
  // The productive families on the map (from /usar): what they sell and how to reach them
  if (FAMILY_Q.test(text)) {
    // rest houses / chalets that registered through /usar are rest houses, not productive families
    const fams = (await shownFamilies().catch(() => [])).filter((f) => !isRestEntry(f));
    if (fams.length) {
      lines.push(
        (lang === "en" ? "Productive families and home businesses in Al-Qasab on the map (they agreed to be shown; give their WhatsApp/phone when asked): " : "الأسر المنتجة في القصب على الخريطة (موافقين على العرض، أعطِ رقمهم إذا طُلب): ") +
          fams
            .slice(0, 25)
            .map((f) => `${f.name}: ${[f.cats.join("، "), f.products].filter(Boolean).join(" — ").slice(0, 140)} (${f.phone}${f.whatsapp ? (lang === "en" ? ", WhatsApp" : "، واتساب") : ""}${f.area ? `، ${f.area}` : ""})`)
            .join(" | ")
      );
    }
  }
  if (REST_Q.test(text)) {
    const fams = await shownFamilies().catch(() => []);
    const rests = [
      ...fams
        .filter(isRestEntry)
        .map((f) => `${f.name}${f.area ? ` (${f.area})` : ""}: ${f.phone}${f.whatsapp ? (lang === "en" ? ", WhatsApp" : "، واتساب") : ""}`),
      ...pois.filter((p) => p.t === "rest").map((p) => (lang === "en" && p.ne ? p.ne : p.n)),
    ];
    if (rests.length)
      lines.push((lang === "en" ? "Rest houses and chalets in Al-Qasab on the map (besides Huzaima and Al-Musafer): " : "الاستراحات والشاليهات في القصب على الخريطة (غير حزيمة والمسافر): ") + [...new Set(rests)].slice(0, 15).join(" | "));
  }
  const loc = await mapLocationFor(text, lang).catch(() => null);
  if (loc && loc.mapId.startsWith("osm:")) {
    const poi = pois.find((p) => p.id === loc.mapId);
    const kind = MAP_CATS.find((c) => c.id === poi?.t);
    lines.push(lang === "en" ? `On the map: ${loc.name} (${kind?.oneEn || "place"}), its spot and the way there are under your answer.` : `في الخريطة: ${loc.name} (${kind?.one || "مكان"})، موقعه والطريق له تحت ردّك.`);
  }
  return lines.join("\n");
}
