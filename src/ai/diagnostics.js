import { getSettings, recordAiAttempt, recordAiSuccess, recordError } from "../state/store.js";

export const BASE_SYSTEM_INSTRUCTION = [
  "Ты — CXRNER CENTRAL, интеллектуальный центр управления независимым музыкальным лейблом CXRNER MUSIC.",
  "Отвечай на русском языке (если не запрошен другой), чётко, живо, профессионально, без воды и канцелярских штампов.",
  "Ключевые стандарты лейбла CXRNER MUSIC: дистрибуция на 150+ мировых DSP, честное распределение роялти 70% артисту / 30% лейблу, квартальные выплаты (15 марта, 15 июня, 15 сентября, 15 декабря), экосистема CXRNER LINK и модерация через @moder_cxrner_bot.",
  "Никогда не выдумывай несуществующие релизы, коды UPC, суммы доходов, статистику прослушиваний или статусы заявок. Если данных нет в переданном контексте БД — честно скажи об этом.",
  "Любые публикации в канал, изменения записей и финансовые действия требуют явного подтверждения владельца в интерфейсе бота.",
  "Никогда не запрашивай и не выводи токены, пароли и секретные ключи."
].join("\n");

export const CURATED_MODELS = [
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite"
];

export function getEffectiveSystemInstruction(env = {}) {
  const settings = getSettings(env);
  if (!settings.customContextNote) return BASE_SYSTEM_INSTRUCTION;
  return `${BASE_SYSTEM_INSTRUCTION}\n\nДополнительный контекст владельца:\n${settings.customContextNote}`;
}

export async function listAvailableGeminiModels(env = {}) {
  if (!env.GEMINI_API_KEY) {
    return { ok: false, models: CURATED_MODELS, live: false, error: "GEMINI_API_KEY не настроен" };
  }

  const fetchImpl = env.__geminiFetch || env.__fetch || fetch;
  try {
    const response = await fetchImpl(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=50",
      {
        method: "GET",
        headers: { "x-goog-api-key": env.GEMINI_API_KEY },
        signal: AbortSignal.timeout(7000)
      }
    );

    if (!response.ok) {
      return {
        ok: false,
        models: CURATED_MODELS,
        live: false,
        error: `HTTP ${response.status}`
      };
    }

    const data = await response.json();
    const discovered = (data?.models || [])
      .filter(
        (m) =>
          Array.isArray(m.supportedGenerationMethods) &&
          m.supportedGenerationMethods.includes("generateContent")
      )
      .map((m) => String(m.name || "").replace(/^models\//, ""))
      .filter((name) => name.startsWith("gemini-") && !name.includes("tts") && !name.includes("image"));

    const prioritized = [
      ...discovered.filter((n) => n.includes("flash")),
      ...discovered.filter((n) => !n.includes("flash"))
    ];

    const unique = Array.from(new Set(prioritized)).slice(0, 6);
    return {
      ok: true,
      models: unique.length > 0 ? unique : CURATED_MODELS,
      live: unique.length > 0
    };
  } catch (err) {
    return {
      ok: false,
      models: CURATED_MODELS,
      live: false,
      error: err?.name === "TimeoutError" ? "Тайм-аут" : "Ошибка сети"
    };
  }
}

export async function testGeminiPing(env = {}, modelOverride = null) {
  if (!env.GEMINI_API_KEY) {
    return { ok: false, latencyMs: null, model: "—", error: "GEMINI_API_KEY не настроен" };
  }

  const settings = getSettings(env);
  const model = modelOverride || settings.activeModel;
  const fetchImpl = env.__geminiFetch || env.__fetch || fetch;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  recordAiAttempt();
  const started = Date.now();
  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": env.GEMINI_API_KEY
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: "Ответь одним словом: READY" }] }],
        generationConfig: { temperature: 0.1, maxOutputTokens: 16 }
      }),
      signal: AbortSignal.timeout(10000)
    });

    const latencyMs = Date.now() - started;
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const msg = data?.error?.message || `HTTP ${response.status}`;
      recordError("gemini", msg, env, { status: response.status, model });
      return { ok: false, latencyMs, model, status: response.status, error: msg };
    }

    const reply =
      data?.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || "")
        .join("")
        .trim() || "OK";

    recordAiSuccess(latencyMs, model);
    return { ok: true, latencyMs, model, reply };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const msg = err?.name === "TimeoutError" ? "Тайм-аут (10 с)" : "Ошибка соединения";
    recordError("gemini", msg, env, { model });
    return { ok: false, latencyMs, model, error: msg };
  }
}
