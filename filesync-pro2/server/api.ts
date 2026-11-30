import { najdify, speakableTownName, OWNER_PRONUNCIATIONS_AR, stripWelcome, welcomeStripper } from "./najdiStyle.ts";
import { parseTeach, teach, forget, taughtList, applyTaught, taughtRulesAr, addRule, removeRule, rulesList, loadTaught, loadRules } from "./pronMemory.ts";
import { getStore } from "./store.ts";
import { countToday } from "./visits.ts";
import { xNewsBlock } from "./xNews.ts";
import { venueMapIntent } from "./venueMap.ts";
import { Router, type Request, type Response } from "express";
import { GoogleGenAI, Modality } from "@google/genai";
import { fileContextFor } from "./qasabFile.ts";
import { keyFor } from "./geminiFallback.ts";
import {
  buildAlQasabSystemPrompt,
  getOutOfScopeMessage,
  isAlQasabTopic,
  isLocationQuestion,
  isCafeQuestion,
  isDirectionsQuestion,
  isSmallTalk,
  isWeatherQuestion,
  getLocationForQuery,
  FESTIVAL_LOCATION,
  ALL_PLACES_LOCATION,
  MOSQUES_LOCATION,
  RESTROOMS_LOCATION,
  SALT_FLAT_LOCATION,
  SABKHA_LOCATION,
  HERITAGE_VILLAGE_LOCATION,
  IBN_ZAHIM_LOCATION,
  AL_MARQAB_LOCATION,
  CAFES_LOCATION,
  BDOR_COFFEE_LOCATION,
  SHAHI_NAGEA_LOCATION,
  ART_COFFEE_LOCATION,
  DIWANIYAT_AL_MANIE_LOCATION,
  AL_QASAB_LANDMARKS,
  AL_QASAB_ROUTES,
  applyNajdiPhoneticDiacritics,
  normalizeCityName,
  cleanText,
  isPureSalamGreeting,
  isSalamMessage,
  getInstantSalamReply,
  generateLocalKnowledgeFallback,
  isFamilyOrTribalQuestion,
  isCreatorQuestion,
  todayLine,
  CREATOR_REPLY_AR,
  CREATOR_REPLY_EN,
  FORBIDDEN_FAMILY_REPLY_AR,
  FORBIDDEN_FAMILY_REPLY_EN,
} from "./alQasabScope.ts";
import { fetchAlQasabWeather, weatherSummaryEn } from "./weather.ts";
import { rateLimitMiddleware } from "./rateLimit.ts";
import { getPlaceImages, getPlaceLocation, getPlaceMapsUrl, matchPlaceTopic, GREETING_OPTIONS, SALAM_PREFIX_AR, SALAM_PREFIX_EN } from "./alQasabKnowledge.ts";
import { recordQuestion, getQuestionStats } from "./questionStats.ts";
import { getFollowUps, followUpTopic } from "./followUps.ts";
import { stopForCode, stopsWithCodes } from "./passportCodes.ts";
import { availableChatEngines, streamChatWithFallback, voiceKeys, pauseVoice, type Engine } from "./geminiFallback.ts";
import { timingSafeEqual, createHash } from "node:crypto";
import { getD1 } from "./store.ts";
import { mapContextBlock, mapLocationFor } from "./qasabMap.ts";

export const apiRouter = Router();

apiRouter.get("/maps/config", (_req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ apiKey: process.env.GOOGLE_MAPS_API_KEY?.trim() || null });
});

apiRouter.get("/weather", async (_req, res) => {
  try {
    const weather = await fetchAlQasabWeather();
    res.json(weather);
  } catch (error: any) {
    res.status(500).json({ error: error.message });
  }
});

apiRouter.get("/location", (req, res) => {
  const type = req.query.type as string;
  if (type === "bdor_coffee") return res.json(BDOR_COFFEE_LOCATION);
  if (type === "shahi_nagea") return res.json(SHAHI_NAGEA_LOCATION);
  if (type === "art_coffee") return res.json(ART_COFFEE_LOCATION);
  if (type === "diwaniyat_al_manie") return res.json(DIWANIYAT_AL_MANIE_LOCATION);
  if (type === "cafes") return res.json(CAFES_LOCATION);
  if (type === "salt_flat") return res.json(SALT_FLAT_LOCATION);
  if (type === "sabkha") return res.json(SABKHA_LOCATION);
  if (type === "heritage_village") return res.json(HERITAGE_VILLAGE_LOCATION);
  if (type === "ibn_zahim") return res.json(IBN_ZAHIM_LOCATION);
  if (type === "al_marqab") return res.json(AL_MARQAB_LOCATION);
  return res.json(FESTIVAL_LOCATION);
});

/** Owner pages (stats, stamp signs): the request must carry STATS_KEY. Answers itself when it doesn't. */
/** True when the request carries the owner's key (no response written). */
function isOwner(req: Request): boolean {
  const expected = process.env.STATS_KEY || "";
  const given = String(req.headers["x-stats-key"] || "");
  return expected.length > 0 && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

function ownerOnly(req: Request, res: Response): boolean {
  const expected = process.env.STATS_KEY || "";
  const given = String(req.query.key || req.headers["x-stats-key"] || "");
  const ok =
    expected.length > 0 &&
    given.length === expected.length &&
    timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  if (!ok) res.status(expected ? 401 : 404).json({ error: expected ? "Wrong key" : "Owner pages are disabled" });
  return ok;
}

// «جواز الملح»: a scanned QR code → which stop it stamps (codes never reach the page's JS)
const stampLimit = rateLimitMiddleware({
  windowMs: 60_000,
  max: 20,
  messageAr: "محاولات كثيرة، انتظر دقيقة.",
  messageEn: "Too many tries, please wait a minute.",
});
apiRouter.get("/passport/stamp", stampLimit, (req, res) => {
  const stop = stopForCode(String(req.query.code || ""));
  if (!stop) return res.status(404).json({ error: "Unknown code" });
  res.json({ id: stop.id });
});

// Owner: codes for the printable QR signs at /stamps
apiRouter.get("/passport/codes", (req, res) => {
  if (!ownerOnly(req, res)) return;
  res.setHeader("Cache-Control", "no-store");
  res.json({ stops: stopsWithCodes() });
});

// Owner-only question stats. Disabled unless STATS_KEY is set on the server.
// Owner: move the saved data (question counts, taught words, rules) from one host to another
apiRouter.get("/owner/export", async (req, res) => {
  if (!ownerOnly(req, res)) return;
  res.setHeader("Cache-Control", "no-store");
  const store = getStore();
  if (!store) return res.json({ hashes: {} });
  const names = ((await store.command(["KEYS", "*"])) as string[]) || [];
  const hashes: Record<string, Record<string, string>> = {};
  for (const h of names) {
    if (!/^(qstats:|dahiah:)/.test(h)) continue;
    try {
      const flat = ((await store.command(["HGETALL", h])) as string[]) || [];
      const m: Record<string, string> = {};
      for (let i = 0; i + 1 < flat.length; i += 2) m[flat[i]] = flat[i + 1];
      hashes[h] = m;
    } catch {
      /* not a hash */
    }
  }
  res.json({ hashes });
});
apiRouter.post("/owner/import", async (req, res) => {
  if (!ownerOnly(req, res)) return;
  const store = getStore();
  const hashes = req.body?.hashes;
  if (!store || !hashes || typeof hashes !== "object") return res.status(400).json({ error: "nothing to import" });
  let n = 0;
  for (const [h, m] of Object.entries(hashes as Record<string, Record<string, string>>)) {
    if (!/^(qstats:|dahiah:)/.test(h)) continue;
    for (const [k, v] of Object.entries(m || {})) {
      await store.command(["HSET", h, k, String(v)]);
      n++;
    }
  }
  await Promise.all([loadTaught(), loadRules()]);
  res.json({ imported: n });
});

// Owner teaching page (/teach): the taught pronunciations and the owner's rules, read and changed here
apiRouter.get("/owner/pron", (req, res) => {
  if (!ownerOnly(req, res)) return;
  res.setHeader("Cache-Control", "no-store");
  res.json({ words: taughtList(), rules: rulesList() });
});
apiRouter.post("/owner/pron", async (req, res) => {
  if (!ownerOnly(req, res)) return;
  const word = String(req.body?.word || "").trim();
  const say = String(req.body?.say || "").trim();
  if (!word || !say || word.length > 60 || say.length > 80) return res.status(400).json({ error: "اكتب الكلمة وطريقة نطقها" });
  const t = await teach(word, say, String(req.body?.note || "").slice(0, 120));
  res.json({ ok: !!t, taught: t });
});
apiRouter.post("/owner/pron/forget", async (req, res) => {
  if (!ownerOnly(req, res)) return;
  await forget(String(req.body?.word || ""));
  res.json({ ok: true });
});
apiRouter.post("/owner/rule", async (req, res) => {
  if (!ownerOnly(req, res)) return;
  const text = String(req.body?.text || "").trim();
  if (!text || text.length > 400) return res.status(400).json({ error: "اكتب القاعدة" });
  res.json({ ok: true, rule: await addRule(text) });
});
apiRouter.post("/owner/rule/remove", async (req, res) => {
  if (!ownerOnly(req, res)) return;
  res.json({ ok: true, removed: await removeRule(Number(req.body?.n)) });
});

apiRouter.get("/stats", async (req, res) => {
  if (!ownerOnly(req, res)) return;
  res.setHeader("Cache-Control", "no-store");
  res.json(await getQuestionStats(Math.min(Number(req.query.limit) || 50, 200)));
});

apiRouter.get("/landmarks", (_req, res) => {
  res.json(AL_QASAB_LANDMARKS);
});

apiRouter.get("/routes", (_req, res) => {
  res.json(AL_QASAB_ROUTES);
});

// Per-visitor limits so a script can't drain the Gemini key
const chatLimit = rateLimitMiddleware({
  windowMs: 60_000,
  max: 30,
  messageAr: "شوي شوي علينا يا الغالي 😅 أرسلت رسايل كثير، انتظر دقيقة وكمّل سوالفك.",
  messageEn: "You're sending messages too quickly. Please wait a minute and try again.",
});
const speakLimit = rateLimitMiddleware({
  windowMs: 60_000,
  max: 20,
  messageAr: "طلبات الاستماع كثيرة، انتظر دقيقة.",
  messageEn: "Too many listen requests. Please wait a minute.",
});

apiRouter.post("/chat/stream", chatLimit, async (req: Request, res: Response) => {
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();

  let clientDisconnected = false;
  res.on("close", () => {
    if (!res.writableEnded) {
      clientDisconnected = true;
    }
  });

  const sendEvent = (data: Record<string, unknown>) => {
    if (res.writableEnded || res.destroyed) return;
    try {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
      if (typeof (res as any).flush === "function") {
        (res as any).flush();
      }
    } catch {
      // stream closed
    }
  };

  const requestStartTime = Date.now();
  // The owner teaches a pronunciation: «انطق X كذا: Y» → saved for every chat, call and read-aloud
  if (isOwner(req)) {
    const raw = String(req.body?.message || "").trim();
    // Standing instructions: «قاعدة: …» saves, «وش قواعدي؟» lists, «احذف قاعدة ٢» removes
    const ruleM = raw.match(/^(?:قاعدة|تعليمة|تعليمات)\s*[:：]\s*([\s\S]+)$/);
    const delRuleM = raw.match(/^(?:احذف|امسح|شيل)\s+(?:ال)?قاعدة\s*(?:رقم\s*)?([0-9٠-٩]+)$/);
    if (ruleM || delRuleM || /^(?:وش|ايش)\s+(?:قواعدي|تعليماتي)/.test(raw)) {
      let answer: string;
      if (ruleM) {
        const r = await addRule(ruleM[1]);
        answer = r ? `أبشر، حفظت القاعدة وبمشي عليها في الدردشة والمكالمة مع كل الزوار: «${r.text}»` : "ما وصلتني القاعدة، اكتبها كذا: قاعدة: …";
      } else if (delRuleM) {
        const n = Number(delRuleM[1].replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))));
        const r = await removeRule(n);
        answer = r ? `أبشر، حذفت القاعدة ${n}: «${r.text}»` : `ما فيه قاعدة رقم ${n}.`;
      } else {
        const list = rulesList();
        answer = list.length ? "قواعدك اللي حفظتها:\n" + list.map((r, i) => `${i + 1}) ${r.text}`).join("\n") : "ما حفظت لك ولا قاعدة للحين.";
      }
      sendEvent({ type: "chunk", content: answer });
      sendEvent({ type: "done", answer });
      return res.end();
    }
    const forgetM = raw.match(/^(?:انس|انسى|احذف)\s+(?:نطق\s+)?«?([^«»\n]+?)»?$/);
    const taughtM = parseTeach(raw);
    if (forgetM || taughtM || /^(?:وش|ايش)\s+(?:علمتك|علّمتك)/.test(raw)) {
      let answer: string;
      if (forgetM) {
        await forget(forgetM[1]);
        answer = `أبشر، نسيت نطق «${forgetM[1].trim()}» اللي علّمتني إياه، وبرجع لقواعدي.`;
      } else if (taughtM) {
        const t = await teach(taughtM.word, taughtM.say);
        answer = t
          ? `أبشر، حفظتها: «${t.word}» أنطقها «${t.say}» من الحين، في المحادثة والمكالمة والاستماع، مع كل الزوار.`
          : "ما فهمت الكلمة أو النطق، اكتبها كذا: انطق «الكلمة» كذا: «النطق بالحركات».";
      } else {
        const list = taughtList();
        answer = list.length ? "الكلمات اللي علّمتني نطقها:\n" + list.map((t) => `- «${t.word}» = «${t.say}»`).join("\n") : "ما علّمتني ولا كلمة للحين.";
      }
      sendEvent({ type: "chunk", content: answer });
      sendEvent({ type: "done", answer });
      return res.end();
    }
  }
  try {
    // Correct «القصيب» → «القْصَب» before anything (guards, Gemini) sees the message
    // «صوّر واسأل»: an optional photo (JPEG/PNG/WebP, base64) sent with the question
    const rawImage = req.body?.image;
    const photo =
      rawImage &&
      typeof rawImage.data === "string" &&
      /^image\/(jpeg|png|webp)$/.test(String(rawImage.mimeType)) &&
      rawImage.data.length < 6_000_000 &&
      /^[A-Za-z0-9+/=]+$/.test(rawImage.data.slice(0, 200))
        ? { mimeType: String(rawImage.mimeType), data: rawImage.data as string }
        : null;
    const requestedLang = req.body?.language || "ar";
    const userPrompt = normalizeCityName(
      (req.body?.message || "").trim() || (photo ? (requestedLang === "en" ? "What is this place?" : "وش هذا المكان؟") : "")
    );
    const rawHistory = Array.isArray(req.body?.history) ? req.body.history : [];

    if (userPrompt) countToday("chats");
    if (!userPrompt) {
      sendEvent({ type: "error", message: "Message is required" });
      res.end();
      return;
    }

    const hasArabic = /[\u0600-\u06FF]/.test(userPrompt);
    const hasEnglish = /[A-Za-z]/.test(userPrompt);
    const lang: "ar" | "en" = hasArabic ? "ar" : hasEnglish ? "en" : requestedLang;

    // Fast-path: Instant Salam greeting
    if (!photo && isPureSalamGreeting(userPrompt, lang)) {
      const instantAnswer = getInstantSalamReply(lang, userPrompt);
      recordQuestion(userPrompt, "greeting", null, lang);
      sendEvent({ type: "chunk", content: instantAnswer });
      sendEvent({
        type: "done",
        answer: instantAnswer,
        guarded: false,
        showMap: false,
        locationData: null,
        weather: null,
        // The three options from the greeting, as buttons
        followUps: GREETING_OPTIONS[lang],
      });
      res.end();
      return;
    }

    // «مين سوّى الموقع؟»: the site's maker (his name only), before any other guard
    if (isCreatorQuestion(userPrompt)) {
      const creatorAnswer = lang === "en" ? CREATOR_REPLY_EN : CREATOR_REPLY_AR;
      recordQuestion(userPrompt, "local", "creator", lang);
      sendEvent({ type: "chunk", content: creatorAnswer });
      sendEvent({ type: "done", answer: creatorAnswer, guarded: true, showMap: false, locationData: null, weather: null });
      res.end();
      return;
    }

    // Strict Red Line: حظر ذكر العوائل والقبائل نهائياً
    if (isFamilyOrTribalQuestion(userPrompt)) {
      const familyAnswer = lang === "en" ? FORBIDDEN_FAMILY_REPLY_EN : FORBIDDEN_FAMILY_REPLY_AR;
      recordQuestion(userPrompt, "family", null, lang);
      sendEvent({ type: "chunk", content: familyAnswer });
      sendEvent({
        type: "done",
        answer: familyAnswer,
        guarded: true,
        showMap: false,
        locationData: null,
        weather: null,
      });
      res.end();
      return;
    }

    // Out-of-scope check
    const recentMessages = rawHistory
      .filter((turn: { content?: string }) => turn?.content && typeof turn.content === "string")
      .slice(-8)
      .map((turn: { content: string }) => turn.content);

    if (!photo && !isSmallTalk(userPrompt) && !isAlQasabTopic(userPrompt, recentMessages)) {
      const outOfScopeAnswer = getOutOfScopeMessage(lang);
      recordQuestion(userPrompt, "out_of_scope", null, lang);
      sendEvent({ type: "chunk", content: outOfScopeAnswer });
      sendEvent({
        type: "done",
        answer: outOfScopeAnswer,
        guarded: true,
        showMap: false,
        locationData: null,
        weather: null,
      });
      res.end();
      return;
    }

    // Fast-path: Weather question
    const isWeather = !photo && isWeatherQuestion(userPrompt);
    if (isWeather) {
      recordQuestion(userPrompt, "weather", "weather", lang);
      const weatherData = await fetchAlQasabWeather();
      const weatherText = generateLocalKnowledgeFallback(
        userPrompt,
        lang,
        lang === "en" ? weatherSummaryEn(weatherData) : weatherData?.summaryText
      );
      let finalAnswer = lang === "ar" ? najdify(applyNajdiPhoneticDiacritics(weatherText)) : weatherText;
      finalAnswer = cleanText(finalAnswer);
      const words = finalAnswer.split(" ");
      for (let i = 0; i < words.length; i += 3) {
        if (clientDisconnected) break;
        const piece = words.slice(i, i + 3).join(" ") + (i + 3 < words.length ? " " : "");
        sendEvent({ type: "chunk", content: piece });
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      if (!res.writableEnded && !res.destroyed) {
        sendEvent({
          type: "done",
          answer: finalAnswer,
          guarded: false,
          showMap: false,
          locationData: null,
          weather: weatherData,
          followUps: getFollowUps(userPrompt, lang, "weather"),
        });
        res.end();
      }
      return;
    }

    // Stream from Gemini: free models first, then the paid key (see geminiFallback.ts)
    let rawAnswer = "";
    let usedFallback = false;
    let answeredBy: Engine | null = null;
    if (availableChatEngines().length > 0) {
      const contents: any[] = [];
      for (const turn of rawHistory.slice(-4)) {
        if (turn?.content) {
          contents.push({
            role: turn.role === "assistant" ? "model" : "user",
            parts: [{ text: normalizeCityName(turn.content) }],
          });
        }
      }
      contents.push({
        role: "user",
        parts: photo
          ? [
              { inlineData: { mimeType: photo.mimeType, data: photo.data } },
              {
                text:
                  (lang === "en"
                    ? "[The visitor sent this photo from Al-Qasab. Use the visual guide to Al-Qasab; name a landmark only if the signs are clear, otherwise say what you see and that you are not sure.] "
                    : "[الزائر أرسل هذي الصورة. استخدم دليل التعرف على معالم القْصَب، ولا تسمّي معلَم إلا إذا العلامات واضحة، وإذا مو متأكد قلها بصراحة.] ") + userPrompt,
              },
            ]
          : [{ text: userPrompt }],
      });

      // Not the first answer: no «يا هلا ومسهلا» again (held back from the stream too)
      const laterAnswer = rawHistory.some((t: any) => t?.role === "assistant" && String(t?.content || "").trim());
      const stream = laterAnswer ? welcomeStripper((t) => sendEvent({ type: "chunk", content: t })) : null;
      // Latest posts from the season's official X account (empty until the X key is added)
      const newsBlock = await xNewsBlock(lang).catch(() => "");
      // «خريطة القصب»: what the site's map has (and its stations / restaurants when asked)
      const mapBlock = photo ? "" : await mapContextBlock(userPrompt, lang).catch(() => "");
      const result = await streamChatWithFallback({
        contents,
        systemInstruction: withFileContext(buildAlQasabSystemPrompt(undefined, lang) + "\n\n" + todayLine(lang) + (newsBlock ? "\n\n" + newsBlock : "") + (mapBlock ? "\n\n" + mapBlock : ""), userPrompt, rawHistory),
        // A poem or a list from the season file (teachers, stations) needs more room than a short answer
        // The model thinks before it answers and that counts here too: 400 left long event questions
        // cut after a few words («يا هلا ومسهلا، فعاليات موسم»). The prompt keeps answers short.
        maxOutputTokens: /قصيد|قصايد|قصائد|ابيات|أبيات|شعر|poem|معلم|محطات|امثال|أمثال/i.test(userPrompt) ? 3000 : 2000,
        // Never leave the visitor waiting longer than this. Each model gets 7 s to start
        // (a photo takes the models longer to look at: 15 s each, 35 s in all)
        budgetMs: photo ? 35_000 : 20_000,
        firstWordMs: photo ? 15_000 : undefined,
        onChunk: (t) => (stream ? stream.push(t) : sendEvent({ type: "chunk", content: t })),
        isCancelled: () => clientDisconnected,
      });
      stream?.flush();
      rawAnswer = result.text;
      answeredBy = result.engine;
    }

    if (!rawAnswer || rawAnswer.trim().length === 0) {
      usedFallback = true;
      const fallbackText = photo
        ? lang === "en"
          ? "I couldn't look at the photo right now. Tell me the name of the place, or ask me about the salt pans, Al-Sabkha, Al-Zahim palace or the old town."
          : "اعذرني يا الغالي، ما قدرت أشوف الصورة الحين. قل لي وش اسم المكان، أو اسألني عن الممالح أو الصْبَخَة أو قصر الزاحم أو البلدة القديمة وأبشر."
        : generateLocalKnowledgeFallback(userPrompt, lang);
      rawAnswer = fallbackText;
      const words = fallbackText.split(" ");
      for (let i = 0; i < words.length; i += 3) {
        if (clientDisconnected) break;
        const piece = words.slice(i, i + 3).join(" ") + (i + 3 < words.length ? " " : "");
        sendEvent({ type: "chunk", content: piece });
        await new Promise(resolve => setTimeout(resolve, 15));
      }
    }

    // Arabic answers: the fixed Qasabi wording is enforced here, not left to the model
    let finalAnswer = lang === "ar" ? najdify(applyNajdiPhoneticDiacritics(rawAnswer)) : normalizeCityName(rawAnswer);
    finalAnswer = cleanText(finalAnswer);
    if (rawHistory.some((t: any) => t?.role === "assistant" && String(t?.content || "").trim())) finalAnswer = stripWelcome(finalAnswer);

    // Opened with «السلام عليكم»: answer the greeting first, like a host welcoming a guest
    if (isSalamMessage(userPrompt) && !/^\s*(وعليكم السلام|wa alaykum|wa alaikum)/i.test(finalAnswer)) {
      finalAnswer = `${lang === "en" ? SALAM_PREFIX_EN : SALAM_PREFIX_AR} ${finalAnswer}`;
    }

    // Stats: a local answer that fell through to the generic welcome means we had no answer
    const isGenericWelcome =
      usedFallback && /مرشدك السياحي في ديرتنا|^Welcome to Al-Qasab! I am/.test(rawAnswer);
    recordQuestion(
      photo ? `(صورة) ${userPrompt}` : userPrompt,
      isGenericWelcome ? "unanswered" : usedFallback ? "local" : "gemini",
      matchPlaceTopic(userPrompt)?.id || (isCafeQuestion(userPrompt) ? "cafes" : null),
      lang,
      answeredBy ? `${answeredBy.tier}:${answeredBy.model}` : usedFallback ? "local" : null
    );

    // Real photos of the place being asked about (e.g. the salt pans), shown as a gallery under the answer.
    // For a visitor's photo the place comes from what the guide recognised in it.
    const placeText = photo ? (usedFallback ? "" : finalAnswer) : userPrompt;
    const images = getPlaceImages(placeText, lang);
    const mapsUrl = getPlaceMapsUrl(placeText);
    // «احجز تذكرتك» button: ticket questions, the season and its map, or an answer that names the ticket site
    const ticketTopic = photo ? null : matchPlaceTopic(userPrompt)?.id;
    const ticketUrl =
      /تذكر|تذاكر|حجز|احجز|تسجيل|ticket|book/i.test(userPrompt) ||
      ticketTopic === "season" || ticketTopic === "season_map" ||
      /qasab-tickets/i.test(finalAnswer)
        ? "https://qasab-tickets.pages.dev"
        : undefined;

    const topicId = photo ? null : matchPlaceTopic(userPrompt)?.id;
    const allPlacesMap =
      topicId === "tourist_places" || (topicId === "heritage_places" && isLocationQuestion(userPrompt));
    const serviceMap = topicId === "mosques" ? MOSQUES_LOCATION : topicId === "restrooms" ? RESTROOMS_LOCATION : null;
    // «وصلني للمقحم / وين رغيف وحشوة»: the place on «خريطة القصب» (the guide's own or a shop on the map)
    const mapLoc = photo || serviceMap || allPlacesMap ? null : await mapLocationFor(userPrompt, lang).catch(() => null);
    const showMap = !!mapLoc || allPlacesMap || !!serviceMap || !photo && (
      isLocationQuestion(userPrompt) ||
      isCafeQuestion(userPrompt) ||
      isDirectionsQuestion(userPrompt) ||
      // Look at the answer text only for real Gemini answers (the canned welcome mentions cafes)
      // (not for the season / its stations: those answers list the season's own coffee stalls)
      (!usedFallback && topicId !== "season" && topicId !== "season_map" &&
        (isLocationQuestion(finalAnswer) || isCafeQuestion(finalAnswer))));

    const locationData = serviceMap
      ? serviceMap
      : mapLoc
      ? mapLoc
      : allPlacesMap
      ? ALL_PLACES_LOCATION
      : showMap
        ? getPlaceLocation(userPrompt, lang) || getLocationForQuery(userPrompt, finalAnswer)
        : null;
    const venueMap = photo ? null : venueMapIntent(userPrompt) || (topicId === "season_map" ? {} : null);
    const totalResponseTimeMs = Date.now() - requestStartTime;

    if (!res.writableEnded && !res.destroyed) {
      sendEvent({
        type: "done",
        answer: finalAnswer,
        guarded: false,
        showMap: showMap && !venueMap?.to,
        locationData: venueMap?.to ? null : locationData,
        weather: null,
        images: venueMap ? (images || []).filter((im: any) => !/season-map/.test(im?.src || "")) : images,
        mapsUrl,
        ticketUrl,
        // The season's own map (stations, «أنت هنا», directions) when the question is about it
        venueMap,
        // A button such as the official city guide, for topics that carry one
        link: (() => {
          const l = photo ? null : matchPlaceTopic(userPrompt)?.link;
          return l ? { url: l.url, label: lang === "en" ? l.labelEn : l.labelAr } : undefined;
        })(),
        followUps: getFollowUps(
          userPrompt,
          lang,
          photo ? (placeText && followUpTopic(placeText) !== "other" ? followUpTopic(placeText) : "photo") : undefined
        ),
        responseTimeMs: totalResponseTimeMs,
      });
      res.end();
    }
  } catch (err: any) {
    console.error("[Chat Stream] Error:", err?.message || err);
    if (!res.writableEnded && !res.destroyed) {
      sendEvent({ type: "error", message: "حدث خطأ غير متوقع." });
      res.end();
    }
  }
});

/** Adds the official season-file sections this question (or the previous one) is about. */
function withFileContext(system: string, question: string, history: any[]): string {
  const previous = [...history].reverse().find((t: any) => t?.role !== "assistant" && t?.content)?.content || "";
  const context = fileContextFor(question, String(previous));
  if (!context) return system;
  return `${system}

OFFICIAL SALT SEASON FILE — sections relevant to this question (from the season's verified information file; this overrides anything above that disagrees). For EVENTS (what's on, days, times, places) use ONLY the sections «من دليل الزائر»: never add an event or a time that isn't written in them. Answer from it: use its facts, names, dates, numbers, poems and proverbs exactly as written (poems word for word), in the visitor's language/dialect. When the visitor asks for a poem, verses, a list of names or the season stations, give it in full even if longer than the usual 1–3 sentences:
${context}`;
}

/**
 * Gemini TTS prompt: a SHORT director's note, then the transcript. Long notes (the old Arabic rule
 * list) were read out loud by gemini-3.8-flash-tts — one word took 3+ minutes of audio. The
 * pronunciation itself is carried by the diacritized text (القْصَبْ، الدَّاهِيِة، ديرَتْنَا…).
 */
// The read-aloud voice as it was on 20 Nov (the first ad, the owner's favourite tone): a lively, warm
// old man (the owner's ad pronunciations below; town name «الَقْصَبْ» since 21 Nov). Used for ads made from the site (/api/speak style "classic").
const CLASSIC_VOICE_NOTE = "Voice: a lively, warm old Arab man, smiling and genuinely interested in the listener, natural brisk pace, never sleepy, never Egyptian. He pronounces every ق exactly like the q in القرآن (Quran) and قطر (Qatar), including in الَقْصَبْ (a-laq-ṣab: fatha on the l, no vowel after the q) and مَرقَب. In القَرْيَة the ق is deep and heavy and the ر is light (thin, not rolled heavily). الَفْتِيتْ is said al-fteet: fatha on the l, no vowel on the f, a long ee, and a stopped t.";

// "formal": a dignified announcer tone for official ads, reading the local dialect as written (owner, 27 Nov: «رسمي لكن باللهجة القصبية»).
const FORMAL_VOICE_NOTE = "Voice: a dignified, formal Arabic news and events announcer, a deep, clear and confident voice, measured natural pace, calm authority and quiet warmth, never sleepy, never Egyptian, never exaggerated. The transcript is in everyday spoken dialect: he keeps it exactly as written, word for word, in that same dialect, and never turns any word into formal Fusha or changes its vowels. He pronounces every ق exactly like the q in القرآن (Quran) and قطر (Qatar), including in الَقْصَبْ (a-laq-ṣab: fatha on the l, no vowel after the q). In القَرْيَة the ق is deep and heavy and the ر is light.";

// "warm": the site voice, glad and friendly but not over-excited (owner, 29 Nov: «متحمس بزيادة»)
const WARM_VOICE_NOTE = "Voice: a warm, friendly, cheerful old Arab man, smiling and glad to talk to the listener, moderately lively, never over-excited, never shouting, a natural relaxed pace with gentle rising and falling pitch, never flat, never sleepy, never Egyptian. He pronounces every ق exactly like the q in القرآن (Quran) and قطر (Qatar), including in الَقْصَبْ (a-laq-ṣab: fatha on the l, no vowel after the q) and مَرقَب.";

export function buildSpeechPrompt(transcript: string, classic: boolean | "formal" | "warm" = false): string {
  const plain = transcript.replace(/[\u064B-\u0670\u065F]/g, "");
  if (!/[\u0600-\u06FF]/.test(plain)) return transcript;
  return [
    "Read ONLY the transcript below, word for word, exactly as it is written and vowelled. Never read these notes.",
    "### DIRECTOR'S NOTES",
    // Tested 17 Nov (7 owner words, listener check): naming Najd/Najdi made the voice say every ق as
    // «گ» whatever the notes said; a neutral voice line + this positive ق line got all 7 words right.
    classic === "formal" ? FORMAL_VOICE_NOTE : classic === "warm" ? WARM_VOICE_NOTE : classic ? CLASSIC_VOICE_NOTE : "Voice: a very excited, energetic, warm old Arab man, beaming with joy and genuinely thrilled to talk to the listener, a loud full voice with lively rising and falling pitch, natural brisk pace, never flat, never sleepy, never Egyptian. He pronounces every ق exactly like the q in القرآن (Quran) and قطر (Qatar), including in الَقْصَبْ (a-laq-ṣab: fatha on the l, no vowel after the q) and مَرقَب.",
    "#### TRANSCRIPT",
    transcript,
  ].join("\n");
}

/**
 * Raw PCM from a TTS answer. gemini-3.8-flash-tts sends a WAV file whose "data" chunk is followed
 * by a C2PA (content credentials) chunk: played as audio, that metadata was a loud «تشش» after
 * every sentence. So only the bytes of the "data" chunk are kept, with a 5 ms fade at both ends.
 */
export function toPcm(buf: Buffer): Buffer {
  let pcm = buf;
  if (buf.length > 12 && buf.toString("ascii", 0, 4) === "RIFF") {
    pcm = Buffer.alloc(0);
    for (let o = 12; o + 8 <= buf.length; ) {
      const id = buf.toString("ascii", o, o + 4);
      const size = buf.readUInt32LE(o + 4);
      if (id === "data") {
        const end = size === 0xffffffff ? buf.length : Math.min(buf.length, o + 8 + size);
        pcm = Buffer.from(buf.subarray(o + 8, end));
        break;
      }
      o += 8 + size + (size % 2);
    }
  } else pcm = Buffer.from(buf);
  if (pcm.length % 2) pcm = pcm.subarray(0, pcm.length - 1);
  const n = pcm.length / 2, fade = Math.min(120, Math.floor(n / 2));
  for (let i = 0; i < fade; i++) {
    const g = i / fade;
    pcm.writeInt16LE(Math.round(pcm.readInt16LE(i * 2) * g), i * 2);
    const j = (n - 1 - i) * 2;
    pcm.writeInt16LE(Math.round(pcm.readInt16LE(j) * g), j);
  }
  return pcm;
}
/** Seconds of 24 kHz 16-bit mono speech in a TTS answer. */
export const pcmSeconds = (buf: Buffer) => toPcm(buf).length / 48000;
/**
 * The last step before text goes to the TTS voice. The town name is left as speakableTownName wrote
 * it: «الَقْصَبْ» (fatha on the lam, sukun on ق), the owner's pronunciation since 21 Nov. Only what
 * the voice reads changes; the written name stays «القْصَب».
 */
export const ttsSpelling = (text: string) => {
  const M = "[\\u064B-\\u0652\\u0670]*";
  return text
    // «الصْبَخَة» was read «الصَّبْخة» (doubled ص); «إصبَخَة» came out «إصْ-بَ-خَة» 4 times out of 4
    .replace(new RegExp(`(?<![\\p{L}\\p{M}])([وفبكل]${M})?(?:ا${M})?ل${M}ص${M}ب${M}خ${M}[ةه]${M}(?![\\p{L}\\p{M}])`, "gu"), (_m, pre?: string) => `${pre ? pre.replace(/[\u064B-\u0652]/g, "") : ""}إصبَخَة`)
    // «مَرْقَب» was read «مرگب»; «مَرقَب» (no sukun on ر) kept the deep ق
    .replace(new RegExp(`(?<![\\p{L}\\p{M}])((?:[وفبكل]${M})?(?:ا${M}ل${M})?)م${M}ر${M}ق${M}ب${M}(?![\\p{L}\\p{M}])`, "gu"), (_m, pre: string) => `${pre}مَرقَب`);
};

/** Longest believable reading of `text` (anything longer = the model read the notes too). */
export const maxSpeechSeconds = (text: string) => 4 + text.replace(/[\u064B-\u0670\s]/g, "").length * 0.35;

// Owner-only pronunciation lab: speaks each candidate spelling with the site's TTS, then has a
// Gemini model write down what it HEARS (phonetically, long vowels and doubled consonants marked),
// so spellings can be compared by evidence instead of by ear.
function pcmToWav(pcm: Buffer, rate = 24000): Buffer {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36);
  h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
apiRouter.post("/pron-test", async (req: Request, res: Response) => {
  if (!ownerOnly(req, res)) return;
  const texts: string[] = (Array.isArray(req.body?.texts) ? req.body.texts : []).slice(0, 6).map(String);
  const raw = !!req.body?.raw; // raw = send the text as is (no diacritics pass, no notes)
  const voice = String(req.body?.voice || process.env.LIVE_VOICE || "Algenib");
  const ttsModel = String(req.body?.model || "gemini-3.8-flash-tts");
  const keys = voiceKeys("tts");
  if (!keys.length) return res.status(503).json({ error: "no key" });
  const ai = new GoogleGenAI({ apiKey: keys[0].key, httpOptions: { headers: { "User-Agent": "aistudio-build" } } });
  const out: any[] = [];
  for (const text of texts) {
    try {
      // The same text the call voice reads (owner spellings + taught words), unless raw
      const spoken = raw ? text : ttsSpelling(speakableTownName(applyTaught(applyNajdiPhoneticDiacritics(najdify(text)))));
      const prompt = raw ? text : buildSpeechPrompt(spoken);
      const r = await ai.models.generateContent({
        model: ttsModel,
        contents: [{ parts: [{ text: prompt }] }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
          ...(typeof req.body?.temperature === "number" ? { temperature: req.body.temperature } : {}),
          ...(typeof req.body?.seed === "number" ? { seed: req.body.seed } : {}),
        },
      });
      const part: any = r.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data);
      if (!part) { out.push({ text, error: "no audio" }); continue; }
      const wav = pcmToWav(toPcm(Buffer.from(part.inlineData.data, "base64")));
      const t = await ai.models.generateContent({
        model: String(req.body?.listener || "gemini-3.8-flash"),
        contents: [{ parts: [
          { inlineData: { mimeType: "audio/wav", data: wav.toString("base64") } },
          { text: "Transcribe EXACTLY how this Arabic speech sounds, as a strict phonetic Latin transcription, word by word. Do NOT correct or normalize to any known word or name. Mark every long vowel by doubling it (aa, ii, uu), every doubled (shadda) consonant by doubling it (ss, bb), and write q for ق, g for a G sound, s for س, S for ص, kh for خ. Then on a new line, write the same speech in fully vowelled Arabic script (with fatha, kasra, damma, sukoon and shadda exactly as heard). Output only those two lines." },
        ] }],
      });
      out.push({ text, spoken, heard: t.text?.trim(), seconds: Math.round((wav.length - 44) / 48000 * 10) / 10, audio: req.body?.audio ? wav.toString("base64") : undefined });
    } catch (e: any) {
      out.push({ text, error: String(e?.message || e).slice(0, 200) });
    }
  }
  res.json({ raw, voice, model: ttsModel, results: out });
});

// Owner-only: does the TTS voice stream? Times the first and last audio chunk of one sentence.
apiRouter.post("/tts-timing", async (req: Request, res: Response) => {
  if (!ownerOnly(req, res)) return;
  const keys = voiceKeys("tts");
  if (!keys.length) return res.status(503).json({ error: "no key" });
  const ai = new GoogleGenAI({ apiKey: keys[0].key, httpOptions: { headers: { "User-Agent": "aistudio-build" } } });
  const text = String(req.body?.text || "يا هلا والله يالغالي، حيّاك الله.");
  const model = String(req.body?.model || "gemini-3.8-flash-tts");
  const config: any = { responseModalities: [Modality.AUDIO], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: process.env.LIVE_VOICE || "Algenib" } } } };
  const out: any = { model };
  try {
    let t0 = Date.now();
    await ai.models.generateContent({ model, contents: [{ parts: [{ text: buildSpeechPrompt(text) }] }], config });
    out.wholeMs = Date.now() - t0;
    t0 = Date.now();
    const chunks: number[] = [];
    let bytes = 0;
    const stream = await ai.models.generateContentStream({ model, contents: [{ parts: [{ text: buildSpeechPrompt(text) }] }], config });
    for await (const c of stream) {
      const d = (c as any).candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data)?.inlineData?.data;
      if (d) { chunks.push(Date.now() - t0); bytes += Buffer.from(d, "base64").length; }
    }
    out.stream = { chunks: chunks.length, firstMs: chunks[0], lastMs: chunks[chunks.length - 1], seconds: Math.round(bytes / 4800) / 10 };
  } catch (e: any) {
    out.error = String(e?.message || e).slice(0, 200);
  }
  res.json(out);
});

// Owner-only: what does a recorded answer (24 kHz PCM from the voice call) actually sound like?
apiRouter.post("/pron-listen", async (req: Request, res: Response) => {
  if (!ownerOnly(req, res)) return;
  const pcm = Buffer.from(String(req.body?.pcm || ""), "base64");
  if (pcm.length < 4800) return res.status(400).json({ error: "audio too short" });
  const key = keyFor("paid") || keyFor("free"); // owner tests: the free quota runs out fast
  const ai = new GoogleGenAI({ apiKey: key, httpOptions: { headers: { "User-Agent": "aistudio-build" } } });
  try {
    const t = await ai.models.generateContent({
      model: String(req.body?.listener || "gemini-3.5-flash-lite"),
      contents: [{ parts: [
        { inlineData: { mimeType: "audio/wav", data: pcmToWav(pcm).toString("base64") } },
        { text: typeof req.body?.question === "string" && req.body.question.trim() ? String(req.body.question).slice(0, 1500) : "Transcribe EXACTLY how this Arabic speech sounds, as a strict phonetic Latin transcription. Do NOT correct or normalize to any known word or name. Mark every long vowel by doubling it (aa, ii, uu), every doubled (shadda) consonant by doubling it (ss, bb), write q for ق, g for a G sound, S for ص, s for س, kh for خ. Then on a new line write it in fully vowelled Arabic script (fatha, kasra, damma, sukoon, shadda) exactly as heard. Then on a third line, focusing ONLY on the town name (al-qasab) and the word for the flat (as-sbakha): describe precisely how each was pronounced (syllables, vowel lengths, any doubled consonant)." },
      ] }],
    });
    res.json({ heard: t.text?.trim(), seconds: Math.round(pcm.length / 4800) / 10 });
  } catch (e: any) {
    res.status(500).json({ error: String(e?.message || e).slice(0, 200) });
  }
});

// Owner-only image studio (character art for the call). GET lists image-capable models;
// POST generates/edits with one, returning base64 images.
apiRouter.get("/image-lab/models", async (req: Request, res: Response) => {
  if (!ownerOnly(req, res)) return;
  const out: Record<string, string[]> = {};
  for (const tier of ["free", "paid"] as const) {
    const key = keyFor(tier);
    if (!key) continue;
    try {
      const ai = new GoogleGenAI({ apiKey: key });
      const names: string[] = [];
      const pager = await ai.models.list({ config: { pageSize: 200 } });
      for await (const m of pager as any) {
        const n = String(m.name || "");
        if (/image|imagen/i.test(n)) names.push(n.replace("models/", ""));
      }
      out[tier] = names;
    } catch (e: any) {
      out[tier] = ["ERR " + String(e?.message || e).slice(0, 120)];
    }
  }
  res.json(out);
});
apiRouter.post("/image-lab", async (req: Request, res: Response) => {
  if (!ownerOnly(req, res)) return;
  const tier = req.body?.tier === "paid" ? "paid" : "free";
  const key = keyFor(tier);
  if (!key) return res.status(400).json({ error: "no key for " + tier });
  const ai = new GoogleGenAI({ apiKey: key });
  const parts: any[] = [];
  for (const img of Array.isArray(req.body?.images) ? req.body.images.slice(0, 3) : []) {
    parts.push({ inlineData: { mimeType: "image/png", data: String(img) } });
  }
  parts.push({ text: String(req.body?.prompt || "") });
  try {
    const r = await ai.models.generateContent({
      model: String(req.body?.model),
      contents: [{ role: "user", parts }],
      config: { responseModalities: ["IMAGE", "TEXT"] as any, ...(req.body?.aspectRatio ? { imageConfig: { aspectRatio: String(req.body.aspectRatio) } } : {}) } as any,
    });
    const outParts: any[] = r.candidates?.[0]?.content?.parts || [];
    res.json({
      images: outParts.filter((p) => p.inlineData?.data).map((p) => p.inlineData.data),
      text: outParts.filter((p) => p.text).map((p) => p.text).join(" ").slice(0, 300),
    });
  } catch (e: any) {
    res.status(500).json({ error: String(e?.message || e).slice(0, 300) });
  }
});

// «خريطة القصب»: the Dahiah's voice guiding the way («بعد ميتين متر، لف يمين»). The phrases repeat from
// trip to trip, so each one's audio is kept in D1 and the next visitor gets it at once, at no cost.
const navSpeakLimit = rateLimitMiddleware({
  windowMs: 60_000,
  max: 40,
  messageAr: "طلبات الصوت كثيرة، انتظر دقيقة.",
  messageEn: "Too many voice requests. Please wait a minute.",
});
let navAudioReady: Promise<unknown> | null = null;
// How the map's voice must say a few words (owner's corrections)
const NAV_SAY: [RegExp, string][] = [
  [/(^|[\s،.!؟])وص[َُِّْ]*ل[َُِّْ]*ت[َُِّْ]*(?=$|[\s،.!؟])/g, "$1وصَلْتْ"],
  [/ب[َُِّْ]*ي[َُِّْ]*ت[َُِّْ]*\s+ال[َُِّْ]*ن[َُِّْ]*و[َُِّْ]*ر[َُِّْ]*ي(?![\u0600-\u06FF])/g, "بَيِتْ الْنُوْرِي"],
  [/ال[َُِّْ]*ن[َُِّْ]*و[َُِّْ]*ر[َُِّْ]*ي(?![\u0600-\u06FF])/g, "الْنُوْرِي"],
];
const navSpelling = (s: string) => NAV_SAY.reduce((t, [re, to]) => t.replace(re, to), s);
apiRouter.post("/nav-speak", navSpeakLimit, async (req: Request, res: Response) => {
  const text = String(req.body?.text || "").replace(/\s+/g, " ").trim().slice(0, 160);
  if (!text) return res.status(400).json({ error: "Text is required" });
  // nav2: «وصَلْتْ» and «الْنُوْرِي» (light ر) spelled for the voice (owner, 30 Nov); older sounds are left behind
  const id = createHash("sha256").update("nav2|" + text).digest("hex").slice(0, 40);
  const d = getD1();
  if (d) {
    try {
      navAudioReady ||= d.prepare("CREATE TABLE IF NOT EXISTS nav_audio (id TEXT PRIMARY KEY, mime TEXT NOT NULL, audio TEXT NOT NULL, text TEXT, n INTEGER NOT NULL DEFAULT 1)").run();
      await navAudioReady;
      const row: any = await d.prepare("SELECT mime, audio FROM nav_audio WHERE id = ?1").bind(id).first();
      if (row?.audio) {
        d.prepare("UPDATE nav_audio SET n = n + 1 WHERE id = ?1").bind(id).run().catch(() => {});
        return res.set("Cache-Control", "public, max-age=86400").json({ audio: row.audio, mimeType: row.mime });
      }
    } catch (e: any) {
      console.warn("[nav-speak] cache:", String(e?.message || e).slice(0, 120));
    }
  }
  const keys = voiceKeys("tts");
  if (keys.length === 0) return res.status(503).json({ error: "Speech is unavailable right now" });
  const spoken = navSpelling(ttsSpelling(speakableTownName(applyTaught(applyNajdiPhoneticDiacritics(text))))).slice(0, 220);
  const limit = maxSpeechSeconds(spoken) + 2;
  let lastError = "TTS error";
  for (const { tier, key } of keys) {
    try {
      const ai = new GoogleGenAI({ apiKey: key, httpOptions: { headers: { "User-Agent": "aistudio-build" } } });
      const audioOf = (r: any) => r?.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.mimeType?.startsWith("audio/"))?.inlineData;
      let audio: any = null;
      for (const model of ["gemini-3.8-flash-tts", "gemini-3.1-flash-tts-preview"]) {
        try {
          const call = (prompt: string) =>
            ai.models.generateContent({
              model,
              contents: [{ parts: [{ text: prompt }] }],
              config: { responseModalities: [Modality.AUDIO], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: "Charon" } } } },
            });
          audio = audioOf(await call(buildSpeechPrompt(spoken, "warm")));
          if (audio?.data && pcmSeconds(Buffer.from(audio.data, "base64")) > limit) audio = audioOf(await call(spoken));
          if (audio?.data && pcmSeconds(Buffer.from(audio.data, "base64")) > limit) audio = null;
          if (audio?.data) break;
        } catch (e: any) {
          lastError = String(e?.message || e);
        }
      }
      if (audio?.data) {
        const raw = Buffer.from(audio.data, "base64");
        // Always a WAV the phone can play as is
        const wav = (raw.toString("ascii", 0, 4) === "RIFF" ? pcmToWav(toPcm(raw)) : pcmToWav(raw)).toString("base64");
        if (d) d.prepare("INSERT OR REPLACE INTO nav_audio (id, mime, audio, text, n) VALUES (?1, ?2, ?3, ?4, 1)").bind(id, "audio/wav", wav, text).run().catch(() => {});
        return res.json({ audio: wav, mimeType: "audio/wav" });
      }
      if (/429|quota|exhaust|permission|api key/i.test(lastError)) pauseVoice("tts", tier, lastError);
    } catch (err: any) {
      lastError = String(err?.message || err);
      pauseVoice("tts", tier, lastError);
    }
  }
  return res.status(500).json({ error: lastError.slice(0, 200) });
});

apiRouter.post("/speak", speakLimit, async (req: Request, res: Response) => {
  const text = req.body?.text;
  if (!text) return res.status(400).json({ error: "Text is required" });
  const keys = voiceKeys("tts");
  if (keys.length === 0) return res.status(503).json({ error: "Speech is unavailable right now" });

  let lastError = "TTS error";
  // Owner's «اسمع» on the teaching page: his spelling exactly as typed, in the call's voice
  const expected = process.env.STATS_KEY || "";
  const given = String(req.headers["x-stats-key"] || "");
  const asOwner = !!req.body?.asIs && expected.length > 0 && given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  // "classic": the 20 Nov voice (the tone the owner liked best), for ads
  const classic: boolean | "formal" | "warm" = req.body?.style === "formal" ? "formal" : req.body?.style === "warm" ? "warm" : req.body?.style === "classic";
  const spoken = (asOwner ? String(text) : ttsSpelling(speakableTownName(applyTaught(applyNajdiPhoneticDiacritics(String(text)))))).slice(0, classic ? 700 : 400);
  const limit = maxSpeechSeconds(spoken);
  // Paid key first when there is one (the free speech quota is gone after a few answers a day)
  for (const { tier, key } of keys) {
    try {
      const ai = new GoogleGenAI({ apiKey: key, httpOptions: { headers: { "User-Agent": "aistudio-build" } } });
      const ttsCall = (model: string, prompt: string) => ai.models.generateContent({
        model,
        contents: [{ parts: [{ text: prompt }] }],
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: asOwner ? process.env.LIVE_VOICE || "Algenib" : "Charon" } } },
        },
      });
      const audioOf = (r: any) => r?.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.mimeType?.startsWith("audio/"))?.inlineData;
      // The newest TTS model first; the old preview (retiring 17 Nov 2026) only if it refuses
      let audio: any = null;
      for (const model of ["gemini-3.8-flash-tts", "gemini-3.1-flash-tts-preview"]) {
        try {
          audio = audioOf(await ttsCall(model, buildSpeechPrompt(spoken, classic)));
          // Read the notes too (far too long)? Once more with the bare text
          if (audio?.data && pcmSeconds(Buffer.from(audio.data, "base64")) > limit) {
            console.warn(`[TTS] ${model} answer too long, retrying with the bare text`);
            audio = audioOf(await ttsCall(model, spoken));
            if (audio?.data && pcmSeconds(Buffer.from(audio.data, "base64")) > limit) audio = null;
          }
          if (audio?.data) break;
        } catch (e: any) {
          lastError = String(e?.message || e);
          console.warn(`[TTS] ${model} failed:`, lastError.slice(0, 120));
        }
      }
      if (audio?.data) {
        const raw = Buffer.from(audio.data, "base64");
        // A clean WAV (no trailing metadata chunk) for the chat voice
        if (raw.toString("ascii", 0, 4) === "RIFF") return res.json({ audio: pcmToWav(toPcm(raw)).toString("base64"), mimeType: "audio/wav" });
        return res.json({ audio: audio.data, mimeType: audio.mimeType });
      }
      if (/429|quota|exhaust|permission|api key/i.test(lastError)) pauseVoice("tts", tier, lastError);
      else lastError = lastError || "Failed to generate audio";
    } catch (err: any) {
      lastError = String(err?.message || err);
      pauseVoice("tts", tier, lastError);
    }
  }
  return res.status(500).json({ error: lastError.slice(0, 200) });
});
