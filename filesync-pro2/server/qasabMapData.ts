// Shapes OpenStreetMap (Overpass) data into the small form the site's Al-Qasab map draws.
export type LL = [number, number];
export type MapData = {
  at: string;
  roads: { n?: string; k: number; c: LL[] }[]; // k: 0 main, 1 secondary, 2 street
  salt: LL[][];
  water: LL[][];
  pois: { id: string; t: "fuel" | "cafe" | "food" | "rest"; n: string; ne?: string; lat: number; lng: number }[];
};

// The town, its salt pans (Al-Jifar, Al-Muqhim) and the Sabkha
export const BBOX = { s: 25.235, w: 45.47, n: 25.322, e: 45.565 };
export const OVERPASS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
];
const ROAD_CLASSES = "motorway|trunk|primary|secondary|tertiary|unclassified|residential|living_street|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link";
// Around it, out to Burdan lake, Al-Shafei and the bird reserve: the main roads only
export const WIDE = { s: 25.17, w: 45.4, n: 25.43, e: 45.66 };
const MAIN_CLASSES = "motorway|trunk|primary|secondary|tertiary|unclassified|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link";
export const QUERY = (b = BBOX, w = WIDE) => `[out:json][timeout:120];
(
  way["highway"~"^(${ROAD_CLASSES})$"](${b.s},${b.w},${b.n},${b.e});
  way["highway"~"^(${MAIN_CLASSES})$"](${w.s},${w.w},${w.n},${w.e});
  way["landuse"="salt_pond"](${b.s},${b.w},${b.n},${b.e});
  relation["landuse"="salt_pond"](${b.s},${b.w},${b.n},${b.e});
  way["natural"="water"](${b.s},${b.w},${b.n},${b.e});
  node["amenity"~"^(fuel|cafe|restaurant|fast_food)$"](${b.s},${b.w},${b.n},${b.e});
  way["amenity"~"^(fuel|cafe|restaurant|fast_food)$"](${b.s},${b.w},${b.n},${b.e});
  node["shop"~"^(bakery|coffee)$"](${b.s},${b.w},${b.n},${b.e});
  nwr["tourism"~"^(chalet|guest_house|hotel|motel|apartment|camp_site|caravan_site)$"](${w.s},${w.w},${w.n},${w.e});
  nwr["leisure"="resort"](${w.s},${w.w},${w.n},${w.e});
  nwr["name"~"استراحة|استراحه|شاليه|منتجع"](${w.s},${w.w},${w.n},${w.e});
);
out tags geom;`;

const r5 = (v: number) => Math.round(v * 1e5) / 1e5;
// Drops points that don't change the line's shape by more than ~3 m (smaller data, same look)
function simplify(c: LL[], tol = 0.00003): LL[] {
  if (c.length < 3) return c;
  const last = c.length - 1;
  if (c.length > 3 && c[0][0] === c[last][0] && c[0][1] === c[last][1]) {
    // A closed loop (roundabout): simplify each half so it doesn't collapse to a point
    const mid = Math.floor(last / 2);
    return [...simplify(c.slice(0, mid + 1), tol), ...simplify(c.slice(mid), tol).slice(1)];
  }
  const keep = new Uint8Array(c.length);
  keep[0] = keep[c.length - 1] = 1;
  const stack: [number, number][] = [[0, c.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let best = -1, far = tol;
    const [ay, ax] = c[a], [by, bx] = c[b];
    const dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1e-12;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * (c[i][1] - ax) - dx * (c[i][0] - ay)) / len;
      if (d > far) { far = d; best = i; }
    }
    if (best > 0) { keep[best] = 1; stack.push([a, best], [best, b]); }
  }
  return c.filter((_, i) => keep[i]);
}
const roadClass = (h: string) =>
  /^(motorway|trunk|primary)/.test(h) ? 0 : /^(secondary|tertiary)/.test(h) ? 1 : 2;

export function shapeOverpass(json: any): MapData {
  const roads: MapData["roads"] = [];
  const salt: LL[][] = [];
  const water: LL[][] = [];
  const pois: MapData["pois"] = [];
  const raw = (g: any[]): LL[] => (g || []).filter((p) => p && typeof p.lat === "number").map((p) => [r5(p.lat), r5(p.lon)] as LL);
  const geom = (g: any[]): LL[] => simplify((g || []).filter((p) => p && typeof p.lat === "number").map((p) => [r5(p.lat), r5(p.lon)] as LL));
  for (const el of json?.elements || []) {
    const t = el.tags || {};
    if (el.type === "way" && t.highway) {
      const c = geom(el.geometry);
      if (c.length >= 2) roads.push({ ...(t["name:ar"] || t.name ? { n: String(t["name:ar"] || t.name).slice(0, 60) } : {}), k: roadClass(t.highway), c });
      continue;
    }
    if (t.landuse === "salt_pond" || t.natural === "water") {
      const rings: LL[][] = el.type === "way" ? [raw(el.geometry)] : (el.members || []).filter((m: any) => m.role !== "inner").map((m: any) => raw(m.geometry));
      for (const ring of rings) if (ring.length >= 3) (t.landuse === "salt_pond" ? salt : water).push(ring);
      continue;
    }
    const restName = /استراحة|استراحه|شاليه|منتجع/.test(String(t.name || t["name:ar"] || ""));
    const kind =
      t.amenity === "fuel" ? "fuel"
      : t.amenity === "cafe" || t.shop === "coffee" ? "cafe"
      : t.amenity === "restaurant" || t.amenity === "fast_food" || t.shop === "bakery" ? "food"
      : /^(chalet|guest_house|hotel|motel|apartment|camp_site|caravan_site)$/.test(t.tourism || "") || t.leisure === "resort" || restName ? "rest"
      : null;
    // Every fuel station is kept, named or not (the owner asked for «جميع المحطات»)
    const name = t["name:ar"] || t.name || t["brand:ar"] || t.brand || (kind === "fuel" ? "محطة وقود" : "");
    if (!kind || !name) continue;
    let lat = el.lat, lng = el.lon;
    if (el.type === "relation" && el.bounds) {
      lat = (el.bounds.minlat + el.bounds.maxlat) / 2;
      lng = (el.bounds.minlon + el.bounds.maxlon) / 2;
    } else if (el.type === "way") {
      const c = raw(el.geometry);
      if (!c.length) continue;
      lat = c.reduce((a, p) => a + p[0], 0) / c.length;
      lng = c.reduce((a, p) => a + p[1], 0) / c.length;
    }
    if (typeof lat !== "number" || typeof lng !== "number") continue;
    pois.push({ id: `osm:${el.type[0]}${el.id}`, t: kind, n: String(name).slice(0, 60), ...(t["name:en"] || t["brand:en"] || (kind === "fuel" && !t.name && !t["name:ar"]) ? { ne: String(t["name:en"] || t["brand:en"] || "Fuel station").slice(0, 60) } : {}), lat: r5(lat), lng: r5(lng) });
  }
  return { at: new Date().toISOString(), roads, salt, water, pois };
}

