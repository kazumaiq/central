import { generateReply } from "../ai/gemini.js";
import { fetchLabelStatsSummary } from "./cxrner.js";
import { checkRateLimit } from "../security/access.js";
import {
  clearActiveFlow,
  getSettings,
  getSystemState,
  navigateTo,
  recordEvent
} from "../state/store.js";
import { answerCallbackQuery, editMessageText, sendChatAction } from "../telegram/api.js";
import { analyticsKeyboard, btn, inlineKeyboard, navRow } from "../ui/keyboards.js";
import {
  esc,
  formatLatency,
  renderCard,
  renderHeader,
  renderKeyValues
} from "../ui/theme.js";

export async function collectAnalyticsSnapshot(env = {}) {
  const sys = getSystemState();
  const settings = getSettings(env);
  const dbStats = await fetchLabelStatsSummary(env);

  return {
    dbConfigured: Boolean(dbStats.configured),
    totalArtists: dbStats.configured ? String(dbStats.artistsCount) : "Нет данных",
    totalReleases: dbStats.configured ? String(dbStats.approvedCount) : "Нет данных",
    newReleases: dbStats.configured ? `${dbStats.new30dCount} (за 30 дн.)` : "Нет данных",
    submissions: dbStats.configured
      ? `${dbStats.totalItems} (в очереди: ${dbStats.pendingCount}, правки: ${dbStats.needFixCount})`
      : "Нет данных",
    smartLinks: dbStats.configured
      ? `${dbStats.smartLinksCount} (просмотров: ${dbStats.totalLinkViews}, кликов: ${dbStats.totalLinkClicks})`
      : "Нет данных",
    aiStats: `${sys.metrics.aiRequests} запр. · ошибок: ${sys.metrics.aiErrors} · отклик: ${formatLatency(sys.metrics.lastAiLatencyMs)} (${settings.activeModel})`,
    publishedPosts: String(sys.metrics.publishedPosts),
    recentEvents: sys.recentEvents.slice(0, 6)
  };
}

export async function buildAnalyticsHomeView(env = {}) {
  const snap = await collectAnalyticsSnapshot(env);

  const eventLines =
    snap.recentEvents.length > 0
      ? snap.recentEvents.map(
          (e) => `• <code>${esc(e.at.slice(11, 19))}</code> [${esc(e.type)}] ${esc(e.summary)}`
        )
      : ["• Нет данных о недавних действиях в текущей сессии"];

  const text = [
    renderHeader("Analytics", "Сводная аналитика CXRNER MUSIC и AI-центра"),
    renderCard([
      renderKeyValues([
        ["Всего артистов", esc(snap.totalArtists)],
        ["Всего релизов", esc(snap.totalReleases)],
        ["Новые релизы", esc(snap.newReleases)],
        ["Количество заявок", esc(snap.submissions)],
        ["CXRNER LINK", esc(snap.smartLinks)]
      ])
    ]),
    renderCard([
      renderKeyValues([
        ["Статистика AI", esc(snap.aiStats)],
        ["Количество публикаций", esc(snap.publishedPosts)]
      ])
    ]),
    "<b>Последние действия:</b>",
    renderCard(eventLines),
    ...(snap.dbConfigured
      ? []
      : ["<i>Примечание: база CXRNER DB не подключена, поэтому показатели каталога отображаются как «Нет данных».</i>"])
  ].join("\n");

  return {
    text,
    replyMarkup: analyticsKeyboard()
  };
}

export async function handleAnalyticsCallback({ queryId, userId, chatId, messageId, data, env }) {
  if (data === "an:home" || data === "an:refresh") {
    clearActiveFlow(userId);
    navigateTo(userId, "an:home");
    await answerCallbackQuery(env, queryId, data === "an:refresh" ? "Метрики обновлены" : "");
    const view = await buildAnalyticsHomeView(env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "an:aireport") {
    const rl = checkRateLimit(userId, "ai");
    if (!rl.allowed) {
      await answerCallbackQuery(env, queryId, `Подожди ${rl.retryAfterSec} сек.`, true);
      return;
    }

    await answerCallbackQuery(env, queryId, "Готовлю аналитический отчёт…");
    await editMessageText(env, chatId, messageId, "📊 <b>Analytics AI</b> · Формирую управленческий отчёт по реальным показателям…");
    await sendChatAction(env, chatId, "typing");

    const snap = await collectAnalyticsSnapshot(env);
    recordEvent("analytics_ai_report", "Generated metrics report", userId);

    const prompt = [
      "Сформируй краткий управленческий отчёт владельцу лейбла CXRNER MUSIC строго по следующим реальным показателям (не придумывай отсутствующие цифры):",
      `- Всего артистов: ${snap.totalArtists}`,
      `- Одобренных релизов: ${snap.totalReleases}`,
      `- Новых релизов: ${snap.newReleases}`,
      `- Заявки и модерация: ${snap.submissions}`,
      `- Смарт-ссылки: ${snap.smartLinks}`,
      `- Статистика AI: ${snap.aiStats}`,
      `- Опубликовано постов через Content Studio: ${snap.publishedPosts}`,
      "",
      "Выдели текущее состояние, узкие места (или что подключить, если данных нет) и 3 конкретных шага роста."
    ].join("\n");

    const report = await generateReply(prompt, env, {
      userId,
      skipDbContext: true,
      skipHistory: true,
      isInternalTask: true
    });

    await editMessageText(
      env,
      chatId,
      messageId,
      [renderHeader("AI-отчёт по аналитике", "Executive Summary"), esc(report)].join("\n\n"),
      {
        replyMarkup: inlineKeyboard([
          [btn("📊 К таблице показателей", "an:home")],
          navRow("nav:home", false)
        ])
      }
    );
  }
}

handleAnalyticsCallback.renderScreen = async (_screenName, _userId, env) => buildAnalyticsHomeView(env);
