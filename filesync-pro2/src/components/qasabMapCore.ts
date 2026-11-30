// Shared by «خريطة القصب» (the full map) and the small map card under chat answers and in calls:
// the pins' icons, OpenStreetMap data loading, the road drawing in the guide's colours, the terrain.
import L from "leaflet";
import { OVERPASS, QUERY, shapeOverpass, type LL, type MapData } from "../../server/qasabMapData.ts";
import { MAP_CATS, MAP_PLACES, type Cat, type Place } from "../../server/qasabPlaces.ts";
export type { Cat, Place, Photo } from "../../server/qasabPlaces.ts";
export type { LL, MapData } from "../../server/qasabMapData.ts";

// ── icons drawn inside the pins (24×24, stroke) ──
const SVG = (d: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICON: Record<Cat, string> = {
  salt: SVG('<path d="M6 3h12l3 6-9 12L3 9z"/><path d="M3 9h18"/><path d="M12 21 8.5 9 12 3l3.5 6z"/>'),
  nature: SVG('<path d="M12 22v-6"/><path d="M12 16c-4 0-7-2.5-7-6 0-2.5 1.6-4 3-4.6C8.6 3 10.2 2 12 2s3.4 1 4 3.4c1.4.6 3 2.1 3 4.6 0 3.5-3 6-7 6z"/><path d="M9 11l3 2 3-3"/>'),
  rest: SVG('<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10h13V10"/><path d="M10 20v-5h4v5"/><path d="M2 20h20"/>'),
  family: SVG('<path d="M5 10h14l-1.2 9.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8z"/><path d="M8.5 10 11 4M15.5 10 13 4"/><path d="M3.5 10h17"/><path d="M10 14v3M14 14v3"/>'),
  cafe: SVG('<path d="M4 9h12v5a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5z"/><path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16"/><path d="M8 2.5c-.8 1 .8 2 0 3M12 2.5c-.8 1 .8 2 0 3"/>'),
  food: SVG('<path d="M4 2v6a3 3 0 0 0 3 3v11"/><path d="M10 2v6a3 3 0 0 1-3 3"/><path d="M7 2v5"/><path d="M19 15V2a4 4 0 0 0-4 4v7c0 1.1.9 2 2 2h2zm0 0v7"/>'),
  fuel: SVG('<path d="M4 22V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v17"/><path d="M3 22h12"/><path d="M4 10h10"/><path d="M14 13h2a2 2 0 0 1 2 2v2.5a1.5 1.5 0 0 0 3 0V9l-3-3"/>'),
  sight: SVG('<path d="M4 21h16"/><path d="M6 21V10h12v11"/><path d="m5 10 1.75-3.5L8.5 10l1.75-3.5L12 10l1.75-3.5L15.5 10l1.75-3.5L19 10"/><path d="M10.5 21v-4a1.5 1.5 0 0 1 3 0v4"/>'),
};
export const CATS = MAP_CATS;
export const CAT = Object.fromEntries(CATS.map((c) => [c.id, c])) as Record<Cat, (typeof CATS)[number]>;
export const CURATED: Place[] = MAP_PLACES;
export type Mode = "car" | "foot";

export const TOWN: L.LatLngBoundsExpression = [
  [25.2455, 45.5015],
  [25.3055, 45.5525],
];
export const CENTER: L.LatLngExpression = [25.2775, 45.524];
export const ROUTER = (m: Mode) => `https://routing.openstreetmap.de/routed-${m}/route/v1/${m === "car" ? "driving" : "foot"}`;
export const OSM_CREDIT = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a>';
export const RATED_KEY = "dahiah:map-rated";

// ── small helpers ──
export function meters(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
export const KX = 111320 * Math.cos((25.28 * Math.PI) / 180);
export const KY = 110540;
export const xy = (p: LL) => [p[1] * KX, p[0] * KY] as const;
export function distToSeg(p: LL, a: LL, b: LL) {
  const [px, py] = xy(p), [ax, ay] = xy(a), [bx, by] = xy(b);
  const dx = bx - ax, dy = by - ay;
  const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
/** Distance (m) from p to the segment a–b, and how far along it (0…1) the nearest point is */
export function projectOnSeg(p: LL, a: LL, b: LL): [number, number] {
  const [px, py] = xy(p), [ax, ay] = xy(a), [bx, by] = xy(b);
  const dx = bx - ax, dy = by - ay;
  const t = dx || dy ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))) : 0;
  return [Math.hypot(px - (ax + t * dx), py - (ay + t * dy)), t];
}
export const bearing = (a: LL, b: LL) => {
  const [ax, ay] = xy(a), [bx, by] = xy(b);
  return ((Math.atan2(bx - ax, by - ay) * 180) / Math.PI + 360) % 360;
};
export const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
export const num = (n: number, en: boolean, d = 0) => n.toLocaleString(en ? "en-US" : "ar-SA", { maximumFractionDigits: d, minimumFractionDigits: d });
export function fmtDist(m: number, en: boolean) {
  if (m < 950) return en ? `${num(Math.max(10, Math.round(m / 10) * 10), en)} m` : `${num(Math.max(10, Math.round(m / 10) * 10), en)} م`;
  const km = m / 1000;
  return en ? `${num(km, en, km < 10 ? 1 : 0)} km` : `${num(km, en, km < 10 ? 1 : 0)} كم`;
}
export function fmtMin(s: number, en: boolean) {
  const m = Math.max(1, Math.round(s / 60));
  if (m < 60) return en ? `${num(m, en)} min` : m === 1 ? "دقيقة" : m === 2 ? "دقيقتين" : `${num(m, en)} ${m <= 10 ? "دقايق" : "دقيقة"}`;
  const h = Math.floor(m / 60), r = m % 60;
  return en ? `${h} h ${r ? `${r} min` : ""}` : `${num(h, en)} ساعة${r ? ` و${num(r, en)} د` : ""}`;
}
export async function fetchT(url: string, init: RequestInit, ms: number) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}
export const readRated = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(RATED_KEY) || "{}") || {};
  } catch {
    return {};
  }
};

// The drawn map: from the site (saved copy of OpenStreetMap), else straight from OpenStreetMap
let DATA: MapData | null = null;
export async function loadData(): Promise<MapData | null> {
  if (DATA) return DATA;
  try {
    const r = await fetchT("/api/qasab-map", {}, 20000);
    if (r.ok) {
      const d = (await r.json()) as MapData;
      if (d?.roads?.length > 20) return (DATA = d);
    }
  } catch {
    /* next */
  }
  for (const url of OVERPASS.slice(0, 1)) {
    try {
      const r = await fetchT(url, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "data=" + encodeURIComponent(QUERY()) }, 20000);
      if (!r.ok) continue;
      const d = shapeOverpass(await r.json());
      if (d.roads.length > 20) return (DATA = d);
    } catch {
      /* next */
    }
  }
  return null;
}

export function withOsm(pois: MapData["pois"]): Place[] {
  const out = [...CURATED];
  for (const p of pois) {
    if (CURATED.some((c) => (c.cat === p.t || c.name === p.n) && meters(c, p) < 60)) continue;
    out.push({
      id: p.id,
      cat: p.t,
      name: p.n,
      nameEn: p.ne || (p.t === "fuel" ? "Fuel station" : p.n),
      lat: p.lat,
      lng: p.lng,
      osm: true,
      featured: /رغيف/.test(p.n),
      radius: p.t === "fuel" ? 45 : 35,
    });
  }
  return out;
}

// ── road drawing (canvas) ──
export const ROAD = {
  day: { fill: ["#f7d3a6", "#fffaf2", "#fffdf9"], edge: ["#c99263", "#d8bd9b", "#e3d1bc"] },
  night: { fill: ["#a26a43", "#5d4031", "#4a3329"], edge: ["#2e1c13", "#2b1a12", "#29180f"] },
};
export const roadW = (k: number, z: number) => Math.max([1.8, 1.1, 0.5][k], Math.min([6.5, 4.6, 2.8][k] * Math.pow(1.5, z - 15), [30, 24, 18][k]));
export const edgeW = (k: number, z: number) => roadW(k, z) + (z >= 14 ? (k === 0 ? 2.6 : 2) : 1);

export type Label = { name: string; k: number; at: LL; a: LL; b: LL; deg: number; w: number; m: L.Marker };
export function bestRun(lines: LL[][]) {
  let best: { a: LL; b: LL; len: number } | null = null;
  for (const c of lines) {
    let i0 = 0;
    for (let i = 1; i < c.length; i++) {
      const next = c[i + 1];
      const bend = next ? Math.abs(((bearing(c[i], next) - bearing(c[i0], c[i]) + 540) % 360) - 180) : 999;
      if (bend > 22) {
        const [ax, ay] = xy(c[i0]), [bx, by] = xy(c[i]);
        const len = Math.hypot(bx - ax, by - ay);
        if (!best || len > best.len) best = { a: c[i0], b: c[i], len };
        i0 = i;
      }
    }
  }
  return best;
}


/** A pin's HTML (drawn by CSS in qasabMap.css) */
export function pinHtml(p: Place, en: boolean, delayMs = 0) {
  const c = CAT[p.cat];
  return `<div class="qm-pin${p.featured ? " qm-feat" : ""}" style="--c:${c.color};--d:${delayMs}ms"><span class="qm-pin-shadow"></span><span class="qm-pin-head">${ICON[p.cat]}</span><span class="qm-pin-label">${esc(en ? p.nameEn : p.name)}</span></div>`;
}

/** The road network in the guide's colours (canvas), widths following the zoom */
export function drawRoads(map: L.Map, data: MapData, night: boolean, pane = "qm-roads") {
  const pal = night ? ROAD.night : ROAD.day;
  const renderer = L.canvas({ pane, padding: 0.5 });
  const z = map.getZoom();
  const edges: [L.Polyline, number][] = [];
  const fills: [L.Polyline, number][] = [];
  const order = [...data.roads].sort((a, b) => b.k - a.k); // streets under the main roads
  const opts = (color: string, weight: number) => ({ renderer, color, weight, opacity: 1, lineCap: "round" as const, lineJoin: "round" as const, interactive: false, smoothFactor: 0.6 });
  for (const r of order) edges.push([L.polyline(r.c, opts(pal.edge[r.k], edgeW(r.k, z))).addTo(map), r.k]);
  for (const r of order) fills.push([L.polyline(r.c, opts(pal.fill[r.k], roadW(r.k, z))).addTo(map), r.k]);
  (renderer as unknown as { _container?: HTMLElement })._container?.classList.add("qm-fade-in");
  const restyle = () => {
    const zz = map.getZoom();
    for (const [pl, k] of edges) pl.setStyle({ weight: edgeW(k, zz) });
    for (const [pl, k] of fills) pl.setStyle({ weight: roadW(k, zz) });
  };
  return { edges, fills, restyle };
}

// ── terrain: hillshading computed from open elevation tiles (Terrain Tiles on AWS, «terrarium») ──
const TERRAIN = (z: number, x: number, y: number) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
export const TERRAIN_CREDIT = 'Terrain: <a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noreferrer">Terrain Tiles</a> (SRTM, NASA)';
export function terrainLayer(night: boolean, pane = "qm-terrain") {
  const Layer = L.GridLayer.extend({
    createTile(coords: L.Coords, done: (err: Error | null, tile: HTMLElement) => void) {
      const tile = document.createElement("canvas");
      tile.width = tile.height = 256;
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          shade(img, tile, coords, night);
        } catch {
          /* tainted or broken tile: leave it clear */
        }
        done(null, tile);
      };
      img.onerror = () => done(null, tile);
      img.src = TERRAIN(coords.z, coords.x, coords.y);
      return tile;
    },
  });
  return new (Layer as unknown as new (o: L.GridLayerOptions) => L.GridLayer)({ pane, maxNativeZoom: 14, minZoom: 8, maxZoom: 19, opacity: 1, attribution: TERRAIN_CREDIT, className: "qm-terrain" });
}
function shade(img: HTMLImageElement, out: HTMLCanvasElement, c: L.Coords, night: boolean) {
  const cv = document.createElement("canvas");
  cv.width = cv.height = 256;
  const cx = cv.getContext("2d", { willReadFrequently: true })!;
  cx.drawImage(img, 0, 0);
  const src = cx.getImageData(0, 0, 256, 256).data;
  const h = new Float32Array(256 * 256);
  for (let i = 0; i < h.length; i++) h[i] = src[i * 4] * 256 + src[i * 4 + 1] + src[i * 4 + 2] / 256 - 32768;
  // metres per pixel at this tile's latitude
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (c.y + 0.5)) / 2 ** c.z))) * 180) / Math.PI;
  const mpp = (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (256 * 2 ** c.z);
  // Najd is flat: lift the relief more when zoomed out
  const ex = c.z <= 11 ? 6 : c.z <= 12 ? 4.5 : c.z <= 13 ? 3.2 : 2.4;
  // light from the north-west (315°), as maps are lit; in the maths' convention that is 135°
  const az = (135 * Math.PI) / 180, alt = (40 * Math.PI) / 180;
  const zen = Math.PI / 2 - alt;
  const flat = Math.cos(zen);
  const o = out.getContext("2d")!;
  const res = o.createImageData(256, 256);
  const d = res.data;
  const at = (x: number, y: number) => h[Math.min(255, Math.max(0, y)) * 256 + Math.min(255, Math.max(0, x))];
  for (let y = 0; y < 256; y++) {
    for (let x = 0; x < 256; x++) {
      const dzdx = ((at(x + 1, y - 1) + 2 * at(x + 1, y) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x - 1, y) + at(x - 1, y + 1))) / (8 * mpp);
      const dzdy = ((at(x - 1, y + 1) + 2 * at(x, y + 1) + at(x + 1, y + 1)) - (at(x - 1, y - 1) + 2 * at(x, y - 1) + at(x + 1, y - 1))) / (8 * mpp);
      const slope = Math.atan(ex * Math.hypot(dzdx, dzdy));
      const aspect = Math.atan2(dzdy, -dzdx);
      const s = Math.cos(zen) * Math.cos(slope) + Math.sin(zen) * Math.sin(slope) * Math.cos(az - aspect);
      const k = (y * 256 + x) * 4;
      const diff = s - flat;
      if (diff < 0) {
        // the side away from the light: warm brown shadow
        d[k] = night ? 0 : 92; d[k + 1] = night ? 0 : 54; d[k + 2] = night ? 0 : 32;
        d[k + 3] = Math.min(160, -diff * (night ? 380 : 270));
      } else {
        // facing the light: a soft sand highlight
        d[k] = 255; d[k + 1] = night ? 214 : 248; d[k + 2] = night ? 170 : 232;
        d[k + 3] = Math.min(110, diff * (night ? 80 : 190));
      }
    }
  }
  o.putImageData(res, 0, 0);
}
