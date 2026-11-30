import { handleTelegramUpdate } from "./telegram.js";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" }
  });

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "cxrner-central", environment: env.APP_ENV || "development" });
    }

    if (request.method !== "POST" || url.pathname !== "/telegram/webhook") {
      return json({ ok: false, error: "Not found" }, 404);
    }

    const expectedSecret = env.TELEGRAM_WEBHOOK_SECRET;
    const receivedSecret = request.headers.get("x-telegram-bot-api-secret-token");

    if (!expectedSecret || !receivedSecret || receivedSecret !== expectedSecret) {
      return json({ ok: false, error: "Unauthorized" }, 401);
    }

    let update;
    try {
      update = await request.json();
    } catch {
      return json({ ok: false, error: "Invalid JSON" }, 400);
    }

    // Acknowledge Telegram quickly; process the update in the same request.
    try {
      await handleTelegramUpdate(update, env);
      return json({ ok: true });
    } catch (error) {
      console.error("Telegram update failed", error?.message || error);
      return json({ ok: false, error: "Update processing failed" }, 500);
    }
  }
};
