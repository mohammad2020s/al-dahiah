// The 4th Al-Qasab Salt Season ran 19–28 November 2026 (Riyadh time). After it the site says so
// and the guide talks about it in the past (owner, 29 Nov).
export const SEASON_END = Date.UTC(2026, 10, 28, 21, 0, 0); // midnight after 28 Nov, Riyadh
export const seasonOver = (now = Date.now()) => now >= SEASON_END;
