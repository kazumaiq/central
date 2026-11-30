import { handleTelegramUpdate } from "./telegram.js";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" }
  });

const setupPage = () => new Response(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>CXRNER CENTRAL Setup</title>
<style>
body{margin:0;padding:24px;background:#100d16;color:#f7f2ff;font:16px system-ui;display:grid;place-items:center;min-height:100vh}
main{width:min(100%,440px);box-sizing:border-box;padding:24px;border:1px solid #49365e;border-radius:20px;background:#1c1625}
h1{margin:0 0 8px;font-size:24px}p{color:#c5b8d1;line-height:1.5}
input,button{box-sizing:border-box;width:100%;padding:14px;border-radius:12px;font:inherit}
input{margin:12px 0;background:#100d16;border:1px solid #5c476d;color:white}
button{background:#9561c7;color:white;border:0;font-weight:700}
#result{white-space:pre-wrap;overflow-wrap:anywhere;margin-top:16px}
small{color:#a99bb5}
</style></head>
<body><main>
<h1>CXRNER CENTRAL</h1>
<p>Secure one-time setup: register this Cloudflare Worker as your Telegram bot webhook.</p>
<form id="setup">
<label for="secret">Setup secret</label>
<input id="secret" type="password" autocomplete="off" required placeholder="Paste SETUP_SECRET">
<button type="submit">Register Telegram webhook</button>
</form>
<div id="result" role="status"></div>
<p><small>The bot token and webhook secret remain on the server. Do not share this setup secret.</small></p>
</main>
<script>
document.getElementById("setup").addEventListener("submit",async(e)=>{
 e.preventDefault();
 const result=document.getElementById("result");
 const secret=document.getElementById("secret").value;
 result.textContent="Registering…";
 try{
  const response=await fetch("/admin/register-webhook",{method:"POST",headers:{"Authorization":"Bearer "+secret}});
  const data=await response.json();
  result.textContent=response.ok&&data.ok?"Success: "+data.message:"Error: "+(data.error||"Request failed");
  if(response.ok&&data.ok)document.getElementById("secret").value="";
 }catch{result.textContent="Network error. Try again."}
});
</script></body></html>`, {
  headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
});

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return json({ ok: true, service: "cxrner-central", environment: env.APP_ENV || "development" });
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
        const telegramResponse = await fetch(
          `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/setWebhook`,
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              url: webhookUrl,
              secret_token: env.TELEGRAM_WEBHOOK_SECRET,
              allowed_updates: ["message"],
              drop_pending_updates: false
            })
          }
        );
        const result = await telegramResponse.json();
        if (!telegramResponse.ok || !result.ok) {
          console.error("Telegram setWebhook failed", result?.description || telegramResponse.status);
          return json({ ok: false, error: "Telegram rejected webhook registration. Check bot token and try again." }, 502);
        }
        return json({ ok: true, message: "Telegram webhook registered", webhook_url: webhookUrl });
      } catch (error) {
        console.error("Webhook registration failed", error?.message || error);
        return json({ ok: false, error: "Could not reach Telegram API" }, 502);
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

    // Acknowledge Telegram immediately, then process the update in the background.
    // This prevents slow AI generation from making Telegram retry the webhook.
    ctx.waitUntil(
      handleTelegramUpdate(update, env).catch((error) => {
        console.error("Telegram update failed", error?.message || error);
      })
    );
    return json({ ok: true, queued: true });
  }
};
