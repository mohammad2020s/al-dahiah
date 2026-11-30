// «خريطة القصب»: the guide's own places (shared by the map page, the chat's map card and the call).
// Coordinates from the guide's own data and the owner's Google Maps links; photos from visitors.
import { AL_QASAB_CAFES } from "./alQasabScope.ts";

export type Cat = "salt" | "nature" | "rest" | "family" | "cafe" | "food" | "fuel" | "sight";
export type Photo = { src: string; cap: string; capEn: string };
export type Place = {
  id: string;
  cat: Cat;
  name: string;
  nameEn: string;
  lat: number;
  lng: number;
  about?: string;
  aboutEn?: string;
  photos?: Photo[];
  featured?: boolean;
  /** How close counts as «وصلت» (metres) */
  radius?: number;
  osm?: boolean;
  /** a productive family from /usar, shown by the owner */
  family?: { key: string; owner: string; cats: string[]; products: string; phone: string; whatsapp: boolean; social: string; order: string[]; area: string; photos: number };
};

export const MAP_CATS: { id: Cat; ar: string; en: string; one: string; oneEn: string; color: string }[] = [
  { id: "salt", ar: "الممالح", en: "Salt pans", one: "مملحة", oneEn: "Salt pan", color: "#2f7f8c" },
  { id: "nature", ar: "الطبيعة", en: "Nature", one: "طبيعة ومتنزهات", oneEn: "Nature & parks", color: "#4f7a3a" },
  { id: "rest", ar: "الاستراحات", en: "Rest houses", one: "استراحة", oneEn: "Rest house", color: "#33618f" },
  { id: "family", ar: "الأسر المنتجة", en: "Local makers", one: "أسرة منتجة", oneEn: "Home business", color: "#8e4a86" },
  { id: "cafe", ar: "القهاوي", en: "Cafés", one: "مقهى", oneEn: "Café", color: "#8c4229" },
  { id: "food", ar: "المطاعم", en: "Food", one: "مطعم", oneEn: "Restaurant", color: "#c2410c" },
  { id: "fuel", ar: "المحطات", en: "Fuel", one: "محطة وقود", oneEn: "Fuel station", color: "#56636f" },
  { id: "sight", ar: "المعالم", en: "Sights", one: "معلم", oneEn: "Landmark", color: "#a5492a" },
];

// ── the guide's own places ──
const ph = (f: string, cap: string, capEn: string): Photo => ({ src: `/images/places/${f}.jpg`, cap, capEn });
const CAFE_EN: Record<string, string> = { bdor_coffee: "Bdor Coffee", art_coffee: "Art Coffee", shahi_nagea: "Shahi Nagea (tea)", diwaniyat_al_manie: "Diwaniyat Al-Manie" };
const CAFES: Place[] = AL_QASAB_CAFES.map((c) => ({
  id: c.id,
  cat: /ديوانية/.test(c.name) ? "sight" : "cafe",
  name: c.name,
  nameEn: CAFE_EN[c.id] || c.name,
  lat: c.coordinates.lat,
  lng: c.coordinates.lng,
  about: c.description,
  aboutEn: /ديوانية/.test(c.name) ? "A heritage diwaniya in the old village." : "A café inside the heritage village, open all year.",
  radius: 35,
}));
export const MAP_PLACES: Place[] = [
  {
    id: "muqhim_pan",
    cat: "salt",
    featured: true,
    name: "مملحة المقحم النموذجية",
    nameEn: "Al-Muqhim Model Salt Pan",
    lat: 25.260929,
    lng: 45.548462,
    radius: 160,
    about: "مملحة نموذجية مفتوحة للزوار: ممشى خشبي فوق أحواض الملح وأكواخ خوص، وكشك تشتري منه ملح القصب الطبيعي.",
    aboutEn: "A model salt pan open to visitors: a wooden walkway over the salt basins, reed huts and a kiosk selling Al-Qasab's natural salt.",
    photos: [
      ph("muqhim-visitors-walkway", "زوار على الممشى الخشبي بين أكواخ الخوص", "Visitors on the wooden walkway between reed huts"),
      ph("muqhim-wooden-bridge", "الجسر الخشبي وأحواض الملح في الفجر", "The wooden bridge over the salt basins at dawn"),
      ph("muqhim-entrance-stone", "الصخرة عند المدخل وأحواض المملحة", "The stone at the entrance, with the basins"),
      ph("muqhim-salt-booth", "كشك الملح الطبيعي", "The natural salt kiosk"),
      ph("muqhim-sign-new", "لوحة المملحة والأكواخ خلفها", "The salt pan's sign with the huts behind"),
    ],
  },
  {
    id: "salt_flat",
    cat: "salt",
    featured: true,
    name: "مملحة القصب (الجفار)",
    nameEn: "Al-Qasab salt pans (Al-Jifar)",
    lat: 25.2476596,
    lng: 45.5482554,
    radius: 320,
    about: "ممالح القصب الأصلية: أحواض يتبخّر فيها الماء المالح ويطلع منها ملح القصب من مئات السنين.",
    aboutEn: "Al-Qasab's original salt pans: basins where brine evaporates into the salt the town has made for centuries.",
    photos: [
      ph("mamlaha-harvest", "أكوام الملح الأبيض جنب الأحواض وقت الاستخراج", "White salt heaps by the basins at harvest"),
      ph("mamlaha-basins", "أحواض التبخير في الممالح", "Evaporation basins"),
      ph("mamlaha-crystal-pool", "بلورات الملح في حوض الماء المالح", "Salt crystals in a brine pool"),
      ph("mamlaha-salt-heaps", "صف أكوام الملح على امتداد الممالح", "Rows of salt heaps along the pans"),
      ph("mamlaha-green-pool", "حوض ماء مالح صافي وعلى حافته قشرة الملح", "A clear brine pool rimmed with salt"),
      ph("mamlaha-salt-hill", "تلّة ملح على طرف حوض التبخير", "A hill of salt at a basin's edge"),
    ],
  },
  ...CAFES,
  {
    id: "heritage_village",
    cat: "sight",
    featured: true,
    name: "القرية التراثية",
    nameEn: "Heritage village",
    lat: 25.2987325,
    lng: 45.5050328,
    radius: 120,
    about: "الديرة القديمة: بيوت طين وأزقة مسقوفة بالخشب والجريد، وفيها المقاهي والدكاكين.",
    aboutEn: "The old town: mud houses and lanes roofed with wood and palm fronds, with its cafés and shops.",
    photos: [
      ph("village-gate-season", "بوابة القرية التراثية بأبراجها", "The village gate and its towers"),
      ph("village-corridor", "ممر مسقوف بالخشب والجريد", "A lane roofed with wood and palm fronds"),
    ],
  },
  {
    id: "ibn_zahim_palace",
    cat: "sight",
    name: "قصر الشيخ عبدالله بن زاحم",
    nameEn: "Sheikh Abdullah bin Zahim palace",
    lat: 25.298999,
    lng: 45.5072916,
    radius: 60,
    about: "قصر طيني جنب الجامع، فيه مجالس نجدية ووثائق وصور من تاريخ الدولة.",
    aboutEn: "A mud palace by the mosque, with Najdi majlises and documents and photos from the state's history.",
    photos: [
      ph("zahim-entrance", "مدخل القصر واللوحة التعريفية", "The palace entrance and its sign"),
      ph("zahim-reception-hall", "مجلس الاستقبال بسقفه الخشبي", "The reception hall with its wooden ceiling"),
      ph("zahim-hall-columns", "القاعة بأعمدتها البيضاء", "The hall with its white columns"),
      ph("zahim-majlis-carpets", "مجلس نجدي مفروش بالسجاد", "A carpeted Najdi majlis"),
    ],
  },
  {
    id: "obaidi_souq",
    cat: "sight",
    name: "سوق العبيدي",
    nameEn: "Souq Al-Obaidi",
    lat: 25.2991872,
    lng: 45.5063997,
    radius: 60,
    about: "من أقدم أسواق نجد، دكاكين بأعمدة بيضاء وأبواب خشبية.",
    aboutEn: "One of Najd's oldest markets: shops with white pillars and wooden doors.",
    photos: [
      ph("souq-street", "دكاكين سوق العبيدي", "The shops of Souq Al-Obaidi"),
      ph("souq-mud-house", "بيت طيني بزخارفه النجدية", "A mud house with Najdi decoration"),
      ph("souq-gate", "بوابة طينية عند السوق", "A mud gate by the souq"),
    ],
  },
  {
    id: "rashid_house",
    cat: "sight",
    name: "منزل الراشد التراثي",
    nameEn: "Al-Rashid heritage house",
    lat: 25.2978335,
    lng: 45.5067437,
    radius: 50,
    about: "منزل مبني على السور القديم ويضم أحد أبراجه، دورين فيها ١٤ غرفة.",
    aboutEn: "A house built on the old town wall, taking in one of its towers: two floors, 14 rooms.",
    photos: [ph("rashid-sign", "لوحة بيت الراشد للتراث", "The Al-Rashid house sign"), ph("rashid-wall-towers", "السور الطيني وأبراجه", "The mud wall and its towers")],
  },
  {
    id: "marqab",
    cat: "sight",
    name: "مرقب القصب",
    nameEn: "Al-Qasab watchtower",
    lat: 25.303187,
    lng: 45.509456,
    radius: 50,
    about: "برج مراقبة طيني قديم كانوا يراقبون منه البلدة وما حولها.",
    aboutEn: "An old mud watchtower that once guarded the town.",
  },
  {
    id: "sabkha",
    cat: "nature",
    name: "صبخة القصب",
    nameEn: "Al-Qasab Sabkha",
    lat: 25.2664295,
    lng: 45.5109836,
    radius: 300,
    about: "أرض مفتوحة جنوب البلدة يجلسون فيها الناس بالليل للقهوة وتأمّل النجوم، وجوّها أبرد في الصيف.",
    aboutEn: "An open plain south of town where people sit at night for coffee and stars; it stays cooler in summer.",
    photos: [ph("sabkha-night", "جلسة ليلية على أرض الصبخة", "A night sitting on the Sabkha"), ph("sabkha-pink-lake", "ماء الصبخة الوردي", "The Sabkha's pink water")],
  },
  {
    id: "king_salman_park",
    cat: "nature",
    name: "حديقة الملك سلمان",
    nameEn: "King Salman Park",
    lat: 25.3037518,
    lng: 45.5331749,
    radius: 120,
    about: "حديقة البلدة الكبيرة للعوائل والأطفال.",
    aboutEn: "The town's big park for families and children.",
  },
  {
    id: "musafer",
    cat: "rest",
    name: "استراحة المسافر",
    nameEn: "Al-Musafer rest houses",
    lat: 25.3012048,
    lng: 45.529392,
    radius: 120,
    about: "استراحات وشاليهات للتأجير اليومي والشهري والسنوي، في الجهة الشرقية من القصب.",
    aboutEn: "Rest houses and chalets to rent by the day, month or year, on the east side of Al-Qasab.",
  },
  {
    id: "huzaima",
    cat: "rest",
    name: "حزيمة (بيوت ريفية)",
    nameEn: "Huzaima rural houses",
    lat: 25.2994722,
    lng: 45.5121389,
    radius: 100,
    about: "بيوت ريفية للتأجير اليومي، وعندهم عسل للبيع وجولة في المزرعة، شرق البلدة القديمة بنص كيلو.",
    aboutEn: "Rural houses to rent by the day, with honey for sale and a farm tour, half a km east of the old town.",
  },
  {
    id: "birds_museum",
    cat: "nature",
    name: "متحف ومحمية طيور الوشم",
    nameEn: "Al-Washm bird museum and reserve",
    lat: 25.2548346,
    lng: 45.4730884,
    radius: 150,
    about: "متحف ومحمية لطيور منطقة الوشم، يفتح من ٧ الصبح إلى ٨ الليل برسوم رمزية، ولازم تحجز قبل ٢٤ ساعة.",
    aboutEn: "A museum and reserve for the birds of Al-Washm, open 7 am–8 pm for a nominal fee; book 24 hours ahead.",
  },
  {
    id: "burdan_lake",
    cat: "nature",
    featured: true,
    name: "بحيرة برودان (الواحة الخضراء)",
    nameEn: "Burdan lake (the Green Oasis)",
    lat: 25.189667,
    lng: 45.62025,
    radius: 300,
    about: "واحة فيها ماء دايم، مفتوحة ٢٤ ساعة ببلاش. انتبه: آخر ٤ كيلو تقريباً طريق ترابي وعر.",
    aboutEn: "An oasis with water all year round, open 24 hours, free. The last ~4 km is a rough unpaved track.",
  },
  {
    id: "shafei_park",
    cat: "nature",
    featured: true,
    name: "منتزه الشفيعي",
    nameEn: "Al-Shafei park",
    lat: 25.4049078,
    lng: 45.5720615,
    radius: 400,
    about: "في جبال طويق، جزء من منتزه القصب الوطني، وفيه غار الشفيعي اللي تغنّى فيه الشعراء. مفتوح ٢٤ ساعة ببلاش، وطريقه ترابي.",
    aboutEn: "In the Tuwaiq mountains, part of Al-Qasab National Park, with the Al-Shafei cave poets sang of. Open 24 hours, free; the road in is unpaved.",
  },
];


export const mapPlaceById = (id: string) => MAP_PLACES.find((p) => p.id === id) || null;

// What people call each place (normalised: no diacritics, ة→ه, أ/إ/آ→ا, ى→ي)
const KEYS: Record<string, string[]> = {
  muqhim_pan: ["المقحم", "ابو سهيل", "المملحه النموذجيه"],
  salt_flat: ["الجفار", "مملحه القصب", "ممالح القصب", "الممالح", "المملحه"],
  heritage_village: ["القريه التراثيه", "القريه", "الديره القديمه", "البلده القديمه"],
  ibn_zahim_palace: ["زاحم", "الزاحم"],
  obaidi_souq: ["العبيدي", "السوق الشعبي", "السوق القديم"],
  rashid_house: ["الراشد"],
  marqab: ["المرقب", "مرقب"],
  sabkha: ["صبخه", "الصبخه", "سبخه", "السبخه"],
  king_salman_park: ["حديقه الملك سلمان", "الحديقه"],
  birds_museum: ["الطيور", "طيور الوشم", "محميه الطيور"],
  burdan_lake: ["برودان", "الواحه الخضراء", "البحيره"],
  shafei_park: ["الشفيعي", "غار الشفيعي"],
  musafer: ["المسافر", "استراحه المسافر", "شاليهات المسافر"],
  huzaima: ["حزيمه", "بيوت ريفيه"],
  bdor_coffee: ["بدور"],
  art_coffee: ["قهوه ارت", "ارت كوفي", "art coffee"],
  shahi_nagea: ["ناقع", "شاهي ناقع"],
  diwaniyat_al_manie: ["المنيع"],
};
export const normalizeAr = (s: string) =>
  String(s || "")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ");
/** The place a message talks about (longest name wins), or null */
export function matchMapPlace(text: string): Place | null {
  const t = normalizeAr(text);
  let best: Place | null = null;
  let bestLen = 0;
  for (const p of MAP_PLACES) {
    for (const k of KEYS[p.id] || [normalizeAr(p.name)]) {
      if (k.length > bestLen && t.includes(k)) {
        best = p;
        bestLen = k.length;
      }
    }
  }
  return best;
}
/** «وصلني / ودني / كيف أروح…»: the visitor wants to be taken somewhere */
export const wantsDirections = (text: string) =>
  /وصلني|وصلنا|وصّلني|ودني|ودنا|ودّني|خذني|خذنا|دلني|دليني|كيف اروح|كيف أروح|كيف اوصل|كيف أوصل|كيف اجي|كيف أجي|ابي اروح|أبي أروح|ابغى اروح|ابغا اروح|ابغي اروح|ابي اوصل|طريق|take me|directions|how do i get|how to get|navigate/i.test(text);
