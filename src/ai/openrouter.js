import { redactSecrets } from "../utils/format.js";

export const DEFAULT_OPENROUTER_MODEL = "google/gemini-2.5-flash";

/**
 * Optional OpenRouter adapter preserving provider switchability while keeping Gemini primary.
 * All credentials come strictly from env.OPENROUTER_API_KEY.
 */
export async function requestOpenRouter(
  { contents, systemText, temperature = 0.7, maxOutputTokens = 1200 },
  env = {},
  modelOverride = null,
  timeoutMs = 14000
) {
  if (!env.OPENROUTER_API_KEY) {
    return {
      ok: false,
      status: 400,
      latencyMs: 0,
      message: "OPENROUTER_API_KEY is not configured"
    };
  }

  const model = modelOverride || env.OPENROUTER_MODEL || DEFAULT_OPENROUTER_MODEL;
  const fetchImpl = env.__openRouterFetch || env.__fetch || fetch;

  const messages = [];
  if (systemText) {
    messages.push({ role: "system", content: systemText });
  }
  for (const item of contents || []) {
    const role = item.role === "model" ? "assistant" : "user";
    const text = (item.parts || []).map((p) => p.text || "").join("\n").trim();
    if (text) messages.push({ role, content: text });
  }

  const started = Date.now();
  try {
    const response = await fetchImpl("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        "http-referer": "https://cxrnermusic.vercel.app/",
        "x-title": "CXRNER CENTRAL 2.0"
      },
      body: JSON.stringify({
        model,
        messages,
        temperature,
        max_tokens: maxOutputTokens
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });

    const latencyMs = Date.now() - started;
    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        latencyMs,
        message: redactSecrets(data?.error?.message || `OpenRouter HTTP ${response.status}`, env)
      };
    }

    const answer = String(data?.choices?.[0]?.message?.content || "").trim();
    if (!answer) {
      return { ok: false, status: 502, latencyMs, message: "OpenRouter returned empty content" };
    }

    return { ok: true, answer, latencyMs, model: `openrouter:${model}` };
  } catch (err) {
    const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
    return {
      ok: false,
      status: 504,
      latencyMs: Date.now() - started,
      message: timedOut ? "OpenRouter timeout" : "OpenRouter network error"
    };
  }
}
