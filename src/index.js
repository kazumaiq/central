import { runAutopilotTick } from "./services/autopilot.js";
import { handleTelegramUpdate } from "./telegram.js";
import { ALLOWED_WEBHOOK_UPDATES, registerWebhook } from "./telegram/api.js";
import { redactSecrets } from "./utils/format.js";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });

const setupPage = () => new Response(`<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CXRNER CENTRAL · Setup</title>
<style>
body{margin:0;padding:24px;background:radial-gradient(circle at top,#24123d 0%,#0b0812 65%);color:#f7f2ff;font:16px system-ui,-apple-system,sans-serif;display:grid;place-items:center;min-height:100vh}
main{width:min(100%,460px);box-sizing:border-box;padding:28px;border:1px solid #4c2f78;border-radius:22px;background:rgba(20,14,32,0.94);box-shadow:0 24px 60px rgba(0,0,0,0.55)}
.badge{display:inline-block;padding:4px 10px;border-radius:999px;background:#2a1947;border:1px solid #7c3aed;color:#d8b4fe;font-size:12px;font-weight:700;letter-spacing:.08em;margin-bottom:12px}
h1{margin:0 0 8px;font-size:24px;letter-spacing:.02em}p{color:#c5b8d1;line-height:1.55;margin:8px 0}
input,button{box-sizing:border-box;width:100%;padding:14px;border-radius:12px;font:inherit}
input{margin:12px 0;background:#0c0914;border:1px solid #5c476d;color:white}
input:focus{outline:none;border-color:#8b5cf6}
button{background:linear-gradient(135deg,#7c3aed,#2563eb);color:white;border:0;font-weight:700;cursor:pointer}
#result{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:16px;font-size:14px}
small{color:#9f8fb0}
</style></head>
<body><main>
<span class="badge">CXRNER CENTRAL 2.0</span>
<h1>CXRNER CENTRAL</h1>
<p>Защищённая регистрация Telegram Webhook (message + callback_query) для Cloudflare Worker.</p>
<form id="setup">
<label for="secret">Setup Secret</label>
<input id="secret" type="password" autocomplete="off" required placeholder="Вставь SETUP_SECRET">
<button type="submit">Подключить / Обновить Webhook</button>
</form>
<div id="result" role="status"></div>
<p><small>Токен бота и секрет вебхука остаются на сервере Cloudflare. Не передавай SETUP_SECRET третьим лицам.</small></p>
</main>
<script>
document.getElementById("setup").addEventListener("submit",async(e)=>{
 e.preventDefault();
 const result=document.getElementById("result");
 const secret=document.getElementById("secret").value;
 result.textContent="Регистрация вебхука…";
 try{
  const response=await fetch("/admin/register-webhook",{method:"POST",headers:{"Authorization":"Bearer "+secret}});
  const data=await response.json();
  result.textContent=response.ok&&data.ok?"Успешно: "+data.message:"Ошибка: "+(data.error||"Запрос отклонён");
  if(response.ok&&data.ok)document.getElementById("secret").value="";
 }catch{result.textContent="Сетевая ошибка. Попробуй ещё раз."}
});
</script></body></html>`, {
  headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
});

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && (url.pathname === "/health" || url.pathname === "/")) {
      return json({
        ok: true,
        service: "cxrner-central",
        version: "2.0.0",
        environment: env.APP_ENV || "development"
      });
    }

    if (request.method === "GET" && url.pathname === "/setup") {
      return setupPage();
    }

    if (request.method === "POST" && url.pathname === "/admin/register-webhook") {
      const expectedSetupSecret = env.SETUP_SECRET;
      const authorization = request.headers.get("authorization") || "";
      if (!expectedSetupSecret || authorization !== `Bearer ${expectedSetupSecret}`) {
        return json({ ok: false, error: "Unauthorized" }, 401);
      }

      if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
        return json({ ok: false, error: "Telegram bot token or webhook secret is not configured" }, 400);
      }

      const webhookUrl = `${url.origin}/telegram/webhook`;
      try {
        await registerWebhook(env, webhookUrl);
        return json({
          ok: true,
          message: "Telegram webhook registered",
          webhook_url: webhookUrl,
          allowed_updates: ALLOWED_WEBHOOK_UPDATES
        });
      } catch (error) {
        console.error("Webhook registration failed", redactSecrets(error?.message || error, env));
        return json({ ok: false, error: "Telegram rejected webhook registration or could not be reached." }, 502);
      }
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

    const runPromise = handleTelegramUpdate(update, env, { origin: url.origin }).catch((error) => {
      console.error("Telegram update failed", redactSecrets(error?.message || error, env));
    });

    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(runPromise);
    } else {
      await runPromise;
    }

    return json({ ok: true, queued: true });
  },

  async scheduled(controller, env, ctx) {
    const job = runAutopilotTick(env, {
      scheduledTime: controller?.scheduledTime || Date.now()
    }).catch((error) => {
      console.error("Autopilot cron failed", redactSecrets(error?.message || error, env));
    });

    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(job);
    } else {
      await job;
    }
  }
};
