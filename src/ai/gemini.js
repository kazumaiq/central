const SYSTEM_INSTRUCTION = `Ты - CXRNER CENTRAL, внутренний AI-помощник музыкального лейбла CXRNER MUSIC.
Отвечай на русском, если пользователь не попросил другой язык.
Пиши естественно, конкретно и без канцелярита.
Не выдумывай релизы, артистов, доходы, статусы заявок, даты или статистику.
Если данных из подключённых систем нет, прямо скажи об этом.
Не утверждай, что выполнил действие, если backend не подтвердил его.
Не запрашивай пароли, токены и секретные ключи.
Публикации, финансовые изменения и изменения данных требуют отдельного подтверждения владельца.`;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function requestModel(prompt, env, model, timeoutMs) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": env.GEMINI_API_KEY
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
      contents: [{ role: "user", parts: [{ text: prompt.slice(0, 12000) }] }],
      generationConfig: { temperature: 0.7, maxOutputTokens: 900 }
    }),
    signal: AbortSignal.timeout(timeoutMs)
  });

  let data;
  try {
    data = await response.json();
  } catch {
    return { ok: false, status: response.status, message: "Invalid JSON response" };
  }

  if (!response.ok) {
    // Log only the provider's error message/status. Never log API keys or request headers.
    console.error("Gemini API error", {
      model,
      httpStatus: response.status,
      providerStatus: data?.error?.status || "unknown",
      message: data?.error?.message || "No provider message"
    });
    return {
      ok: false,
      status: response.status,
      message: data?.error?.message || "Gemini request failed"
    };
  }

  const answer = data?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || "")
    .join("")
    .trim();

  if (!answer) {
    return { ok: false, status: 502, message: "Gemini returned no text" };
  }

  return { ok: true, answer };
}

export async function generateReply(prompt, env) {
  if (!env.GEMINI_API_KEY) {
    return "AI пока не подключён. Добавь GEMINI_API_KEY в Cloudflare Secrets.";
  }

  const primaryModel = env.GEMINI_MODEL || "gemini-3.8-flash";
  // Gemini lists 3.5 Flash-Lite as its low-latency, high-throughput option.
  const fallbackModel = env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite";

  const models = primaryModel === fallbackModel
    ? [primaryModel]
    : [primaryModel, fallbackModel];

  for (const model of models) {
    const attempts = model === primaryModel ? 2 : 1;

    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const result = await requestModel(prompt, env, model, model === primaryModel ? 18000 : 22000);
        if (result.ok) return result.answer;

        // Retry only temporary provider overload / server errors.
        if (![500, 502, 503, 504].includes(result.status)) {
          if (model === primaryModel && models.length > 1) break;
          if (result.status === 429) {
            return "Gemini временно ограничил частоту запросов (429). Проверь лимиты проекта в AI Studio и попробуй позже.";
          }
          if (result.status === 401 || result.status === 403) {
            return "Gemini отклонил API-ключ (401/403). Проверь ключ и доступ к Gemini API в Google AI Studio.";
          }
          if (result.status === 404) {
            return `Модель "${model}" не найдена или недоступна этому API-ключу.`;
          }
          break;
        }

        if (attempt < attempts) await sleep(1200 * attempt);
      } catch (error) {
        const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError";
        console.error("Gemini request transport error", {
          model,
          attempt,
          type: timedOut ? "timeout" : "network"
        });
        if (attempt < attempts) {
          await sleep(1200 * attempt);
        } else if (model === fallbackModel) {
          return timedOut
            ? "Обе модели Gemini не успели ответить. Попробуй ещё раз позже."
            : "Не удалось связаться с Gemini API. Проверь Cloudflare Worker и попробуй ещё раз.";
        }
      }
    }
  }

  return "Основная модель Gemini временно перегружена, резервная модель тоже не ответила. Попробуй ещё раз через минуту.";
}
