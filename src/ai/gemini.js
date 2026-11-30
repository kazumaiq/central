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

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": env.GEMINI_API_KEY
    },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
      contents: [{ role: "user", parts: [{ text: prompt.slice(0, 12000) }] }],
      generationConfig: { temperature: 0.7, maxOutputTokens: 1200 }
    })
  });

  const data = await response.json();
  if (!response.ok) {
    console.error("Gemini API error", data?.error?.message || response.status);
    return "Не удалось получить ответ AI. Проверь модель, API-ключ и лимиты Gemini.";
  }

  const answer = data?.candidates?.[0]?.content?.parts
    ?.map((part) => part.text || "")
    .join("")
    .trim();

  return answer || "AI не вернул текстовый ответ. Попробуй переформулировать запрос.";
}
