// «خريطة القصب»: the site's own drawn map of Al-Qasab (owner, 29 Nov). The roads and their names,
// the salt pans, the fuel stations, cafés and restaurants come from OpenStreetMap (ODbL, credited on
// the map), fetched by the server once and kept in D1 for a week, then drawn by the page in the
// guide's own colours. Google Maps can't be copied or traced (its terms forbid it), so it isn't used.
// Visitors' own star ratings of the places (after they arrive) are kept here too.
import { Router, type Request, type Response } from "express";
import { getD1, getStore } from "./store.ts";
import { createLimiter, clientIp } from "./rateLimit.ts";

const CACHE_H = "map:osm";
const CACHE_K = "v1";
const MAX_AGE = 7 * 24 * 3600_000;

import { shapeOverpass, OVERPASS, QUERY, type MapData } from "./qasabMapData.ts";

async function fetchOverpass(): Promise<MapData> {
  let last: unknown = null;
  for (const url of OVERPASS) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 40_000);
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
const CACHE_AT = "v1:at"; // when the saved copy was fetched (kept apart, so checking it needs no parsing)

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
        await store?.command(["HSET", CACHE_H, CACHE_AT, data.at]);
      } catch {}
      memo = { at: Date.now(), body };
      return body;
    } catch (e) {
      if (cachedBody) return cachedBody; // an old copy beats no map
      throw e;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/** The half-hourly cron keeps the saved copy fresh, so a visitor never waits for OpenStreetMap */
export const warmQasabMap = () => loadMap().then(() => undefined);

export const qasabMapRouter = Router();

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
