const SYSTEM_INSTRUCTION = `Ты - CXRNER CENTRAL, внутренний AI-помощник музыкального лейбла CXRNER MUSIC.
Отвечай на русском, если пользователь не попросил другой язык.
Пиши естественно, конкретно и без канцелярита.
Не выдумывай релизы, артистов, доходы, статусы заявок, даты или статистику.
Если данных из подключённых систем нет, прямо скажи об этом.
Не утверждай, что выполнил действие, если backend не подтвердил его.
Не запрашивай пароли, токены и секретные ключи.
Публикации, финансовые изменения и изменения данных требуют отдельного подтверждения владельца.`;

export async function generateReply(prompt, env) {
  const model = env.GEMINI_MODEL || "gemini-3.8-flash";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  let response;
  try {
    response = await fetch(endpoint, {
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
      signal: AbortSignal.timeout(20000)
    });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      return "Gemini отвечает слишком долго (тайм-аут 20 секунд). Попробуй ещё раз чуть позже.";
    }
    console.error("Gemini network error", error?.name || "unknown");
    return "Не удалось связаться с Gemini. Проверь соединение Worker и попробуй ещё раз.";
  }

  let data;
  try {
    data = await response.json();
  } catch {
    console.error("Gemini returned invalid JSON", response.status);
    return "Gemini вернул некорректный ответ. Попробуй ещё раз.";
  }

  if (!response.ok) {
    console.error("Gemini API error", response.status, data?.error?.status || "unknown");
    if (response.status === 429) return "У Gemini временно исчерпан лимит запросов. Подожди немного и попробуй снова.";
    if (response.status === 401 || response.status === 403) return "Gemini отклонил API-ключ. Проверь ключ и доступ к Gemini API в Google AI Studio.";
    if (response.status === 404) return `Модель Gemini "${model}" не найдена или недоступна этому API-ключу.`;
    return `Gemini вернул ошибку HTTP ${response.status}. Попробуй ещё раз позже.`;
  }

  const answer = data?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || "")
    .join("")
    .trim();

  return answer || "Gemini не вернул текстовый ответ. Попробуй переформулировать запрос.";
}
