// «تحت الصيانة» (owner, 30 Nov 2026: «بوقف الموقع … اذا دخل اي احد الداهية يطلع له نص مكتوب (تحت الصيانه)
// ومايقدر يسوي اي شي»). While on, every page, address and API answers with the notice (503), on
// al-dahiah.com, usar.al-dahiah.com and the Render copy alike. Only the owner keeps his pages
// (التسجيلات، الرسائل، الإحصائيات…) and their data, with his key. To reopen the site: set it to false.
export const MAINTENANCE = false;

/** The owner's own pages (each asks for his key) */
const OWNER_PAGES = new Set(["/stats", "/stamps", "/teach", "/inbox", "/visitors", "/shots", "/survey", "/families-inbox"]);

/** What still opens during maintenance: the owner's pages, his key-carrying requests, the notice's logo */
export function maintenanceLets(pathname: string, ownerKeyGiven: string, ownerKey: string): boolean {
  if (OWNER_PAGES.has(pathname)) return true;
  if (pathname.startsWith("/images/dahiah-") || pathname === "/favicon.ico") return true;
  return !!ownerKey && ownerKeyGiven === ownerKey;
}

export const MAINTENANCE_JSON = JSON.stringify({ error: "الداهية تحت الصيانة.", errorEn: "Al-Dahiah is under maintenance." });

export const MAINTENANCE_HTML = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="robots" content="noindex" />
<title>الداهية — تحت الصيانة</title>
<meta name="theme-color" content="#5e2c19" />
<link rel="icon" type="image/png" href="/images/dahiah-logo-32.png" />
<link rel="apple-touch-icon" href="/images/dahiah-logo-180.png" />
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Reem+Kufi:wght@700&family=IBM+Plex+Sans+Arabic:wght@500&display=swap" rel="stylesheet" />
<style>
  * { box-sizing: border-box; }
  html, body { height: 100%; margin: 0; }
  body {
    display: grid;
    place-items: center;
    padding: 24px;
    color: #3f2a22;
    font-family: "IBM Plex Sans Arabic", system-ui, -apple-system, "Segoe UI", Tahoma, sans-serif;
    background: radial-gradient(circle at 50% 30%, #fdf9f3 0%, #f1e7da 70%);
  }
  main { text-align: center; max-width: 460px; animation: up 700ms cubic-bezier(0.2, 0.8, 0.2, 1) both; }
  img { width: 128px; height: 128px; object-fit: contain; filter: drop-shadow(0 10px 20px rgba(94, 44, 25, 0.25)); }
  h1 { margin: 18px 0 6px; font-family: "Reem Kufi", "IBM Plex Sans Arabic", sans-serif; font-size: clamp(34px, 9vw, 52px); font-weight: 700; color: #7d3a22; line-height: 1.2; }
  .sadu { width: 180px; height: 8px; margin: 14px auto 0; border-radius: 3px; background: repeating-linear-gradient(90deg, #e8a33d 0 10px, #7d3a22 10px 14px, #fdf9f3 14px 18px, #7d3a22 18px 22px); }
  p { margin: 14px 0 0; font-size: 14px; color: #85695a; }
  @keyframes up { from { opacity: 0; transform: translateY(14px); } }
</style>
</head>
<body>
<main>
  <img src="/images/dahiah-logo-512.png" alt="الداهية" />
  <h1>تحت الصيانة</h1>
  <div class="sadu" aria-hidden="true"></div>
  <p lang="en" dir="ltr">Under maintenance</p>
</main>
</body>
</html>`;
