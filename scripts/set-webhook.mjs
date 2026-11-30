const token = process.env.TELEGRAM_BOT_TOKEN;
const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
const workerUrl = process.env.WORKER_URL?.replace(/\/$/, "");

if (!token || !secret || !workerUrl) {
  console.error("Set TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET and WORKER_URL.");
  process.exit(1);
}

const url = `${workerUrl}/telegram/webhook`;
const response = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({
    url,
    secret_token: secret,
    allowed_updates: ["message", "callback_query", "edited_message"],
    drop_pending_updates: false
  })
});

const result = await response.json();
if (!response.ok || !result.ok) {
  console.error("Telegram setWebhook failed:", result.description || response.status);
  process.exit(1);
}

console.log(`Webhook registered: ${url} (message, callback_query, edited_message)`);
