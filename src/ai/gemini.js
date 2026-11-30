import { buildGeminiContents, buildLayeredContext } from "./context.js";
import { BASE_SYSTEM_INSTRUCTION } from "./diagnostics.js";
import { requestOpenRouter } from "./openrouter.js";
import {
  getSession,
  getSettings,
  recordAiAttempt,
  recordAiSuccess,
  recordError
} from "../state/store.js";
import { redactSecrets } from "../utils/format.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function buildModelChain(env = {}, explicitModel = null) {
  const settings = getSettings(env);
  const candidates = [
    explicitModel,
    settings.activeModel,
    settings.fallbackModel,
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite"
  ].filter(Boolean);

  return Array.from(new Set(candidates)).slice(0, 3);
}

async function requestModel({ contents, systemText, temperature, maxOutputTokens }, env, model, timeoutMs) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const fetchImpl = env.__geminiFetch || env.__fetch || fetch;

  const started = Date.now();
  const response = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": env.GEMINI_API_KEY
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemText }] },
      contents,
      generationConfig: {
        temperature,
        maxOutputTokens
      }
    }),
    signal: AbortSignal.timeout(timeoutMs)
  });

  const latencyMs = Date.now() - started;

  let data;
  try {
    data = await response.json();
  } catch {
    return { ok: false, status: response.status, latencyMs, message: "Invalid JSON response" };
  }

  if (!response.ok) {
    const safeMsg = redactSecrets(data?.error?.message || "Gemini request failed", env);
    console.error("Gemini API error", {
      model,
      httpStatus: response.status,
      providerStatus: data?.error?.status || "unknown",
      message: safeMsg
    });
    return {
      ok: false,
      status: response.status,
      latencyMs,
      message: safeMsg
    };
  }

  const answer = data?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || "")
    .join("")
    .trim();

  if (!answer) {
    return { ok: false, status: 502, latencyMs, message: "Gemini returned no text" };
  }

  return { ok: true, answer, latencyMs, model };
}

export async function generateReply(prompt, env = {}, options = {}) {
  const settings = getSettings(env);
  const preferOpenRouter =
    (options.provider || settings.aiProvider) === "openrouter" && Boolean(env.OPENROUTER_API_KEY);

  if (!env.GEMINI_API_KEY && !env.OPENROUTER_API_KEY) {
    return "AI пока не подключён. Добавь GEMINI_API_KEY (или OPENROUTER_API_KEY) в Cloudflare Secrets.";
  }

  const userId = options.userId || null;

  if (userId && !options.isInternalTask) {
    const session = getSession(userId);
    session.lastPrompt = prompt;
  }

  const systemText = options.systemInstructionOverride || BASE_SYSTEM_INSTRUCTION;
  const contextBlock = options.rawPromptOnly
    ? ""
    : await buildLayeredContext(prompt, env, {
        userId,
        skipDbContext: Boolean(options.skipDbContext)
      });

  const enrichedUserMessage = contextBlock
    ? `${contextBlock}\n\n[ЗАПРОС ПОЛЬЗОВАТЕЛЯ]\n${prompt}`
    : prompt;

  const history =
    options.history !== undefined
      ? options.history
      : userId && settings.enableHistory && !options.skipHistory
        ? getSession(userId).chatHistory
        : [];

  const contents = buildGeminiContents(history, enrichedUserMessage);
  const temperature =
    typeof options.temperature === "number" ? options.temperature : settings.temperature;
  const maxOutputTokens = options.maxOutputTokens || 1350;

  recordAiAttempt();

  // Optional OpenRouter primary mode if explicitly selected by Owner
  if (preferOpenRouter || (!env.GEMINI_API_KEY && env.OPENROUTER_API_KEY)) {
    const orRes = await requestOpenRouter(
      { contents, systemText, temperature, maxOutputTokens },
      env,
      options.openRouterModel || settings.openRouterModel
    );
    if (orRes.ok) {
      recordAiSuccess(orRes.latencyMs, orRes.model);
      return orRes.answer;
    }
    recordError("openrouter", orRes.message, env, { status: orRes.status, model: settings.openRouterModel });
    if (!env.GEMINI_API_KEY) {
      return `⚠️ OpenRouter вернул ошибку (${orRes.status}). Проверь ключ или модель.`;
    }
  }

  const models = buildModelChain(env, options.model);
  let lastStatus = null;
  let lastTimedOut = false;

  for (let idx = 0; idx < models.length; idx++) {
    const model = models[idx];
    const isPrimary = idx === 0;
    const attempts = isPrimary ? 2 : 1;
    const timeoutMs = isPrimary ? 12000 : 10000;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const result = await requestModel(
          { contents, systemText, temperature, maxOutputTokens },
          env,
          model,
          timeoutMs
        );

        if (result.ok) {
          recordAiSuccess(result.latencyMs, model);
          return result.answer;
        }

        lastStatus = result.status;
        recordError("gemini", result.message, env, { status: result.status, model });

        if (result.status === 401 || result.status === 403) {
          if (env.OPENROUTER_API_KEY) break;
          return "Gemini отклонил API-ключ (401/403). Проверь ключ и доступ к Gemini API в Google AI Studio.";
        }

        if (result.status === 404 || result.status === 429 || result.status === 400) {
          break;
        }

        if ([500, 502, 503, 504].includes(result.status) && attempt < attempts) {
          await sleep(650);
          continue;
        }
        break;
      } catch (error) {
        const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
        lastTimedOut = timedOut;
        recordError("gemini", timedOut ? "Request timeout" : "Network error", env, { model });

        if (attempt < attempts && !timedOut) {
          await sleep(650);
        } else {
          break;
        }
      }
    }
  }

  // Automatic fallback to OpenRouter if Gemini is overloaded/rate-limited and OPENROUTER_API_KEY is configured
  if (env.OPENROUTER_API_KEY && !preferOpenRouter) {
    const orFallback = await requestOpenRouter(
      { contents, systemText, temperature, maxOutputTokens },
      env,
      settings.openRouterModel
    );
    if (orFallback.ok) {
      recordAiSuccess(orFallback.latencyMs, orFallback.model);
      return orFallback.answer;
    }
  }

  if (lastStatus === 429) {
    return "⏳ Достигнут минутный лимит бесплатного тарифа Gemini (429) на доступных моделях. Подожди 30–60 секунд и повтори запрос.";
  }
  if (lastStatus === 404) {
    return "⚠️ Выбранная модель недоступна этому API-ключу. Открой Панель владельца → AI Management → Выбор модели.";
  }
  if (lastTimedOut) {
    return "⏱ Серверы Gemini отвечают дольше обычного (тайм-аут). Нажми «Повторить» или попробуй чуть короче сформулировать запрос.";
  }

  return "⚠️ Сервисы AI временно перегружены. Попробуй повторить запрос через полминуты.";
}
