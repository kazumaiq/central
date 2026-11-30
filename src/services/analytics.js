import { buildBrandVoiceSystemPrompt } from "../ai/brand-voice.js";
import { generateReply } from "../ai/gemini.js";
import { fetchLiveChannelSnapshot, HISTORICAL_AUDIT_BASELINE } from "./channel-audit.js";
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

function computeGrowthDelta(snapshots = [], currentSubs = null, daysWindow = 7) {
  if (typeof currentSubs !== "number" || snapshots.length < 2) {
    return "Накопление динамики (требуется история замеров)";
  }
  const cutoff = Date.now() - daysWindow * 24 * 3600 * 1000;
  const older = [...snapshots].reverse().find((s) => new Date(s.at).getTime() >= cutoff) || snapshots[snapshots.length - 1];
  if (!older || typeof older.subscribers !== "number") {
    return "Накопление динамики";
  }
  const diff = currentSubs - older.subscribers;
  const sign = diff > 0 ? `+${diff}` : String(diff);
  return `${sign} подп.`;
}

export async function collectAnalyticsSnapshot(env = {}, options = {}) {
  const sys = getSystemState();
  const settings = getSettings(env);
  const dbStats = await fetchLabelStatsSummary(env);

  let channelLive = null;
  if (options.includeLiveChannel) {
    channelLive = await fetchLiveChannelSnapshot(env, settings.channelId || "cxrnermusic");
  }

  const subs = channelLive?.ok
    ? channelLive.subscribers
    : sys.channelSnapshots[0]?.subscribers ?? null;

  const recentViews = channelLive?.ok
    ? channelLive.recentAvgViews
    : sys.channelSnapshots[0]?.recentAvgViews ?? null;

  const recentReacts = channelLive?.ok
    ? channelLive.recentReactionsSum
    : sys.channelSnapshots[0]?.recentReactionsSum ?? null;

  // Conversion from recent channel posts -> 30d artist submissions (strictly when real DB is connected)
  let conversionText = "Нет данных (требуется подключение Supabase)";
  if (dbStats.configured && typeof dbStats.new30dCount === "number") {
    const basePosts = Math.max(1, channelLive?.recentPostsCount || 12);
    const ratio = ((dbStats.new30dCount / basePosts) * 100).toFixed(1);
    conversionText = `${dbStats.new30dCount} заявок / ${basePosts} постов (~${ratio}%)`;
  }

  return {
    dbConfigured: Boolean(dbStats.configured),
    channelLiveOk: Boolean(channelLive?.ok),
    subscribers: subs !== null ? `${subs} (live Telegram)` : `${HISTORICAL_AUDIT_BASELINE.subscribersBaseline} (базовый срез аудита)`,
    growth7d: computeGrowthDelta(sys.channelSnapshots, subs, 7),
    growth30d: computeGrowthDelta(sys.channelSnapshots, subs, 30),
    postViews:
      recentViews !== null
        ? `Ср. последние: ${recentViews} · Историч. (546 постов): ${HISTORICAL_AUDIT_BASELINE.avgViewsAllTime}`
        : `Историч. срез (546 постов): ${HISTORICAL_AUDIT_BASELINE.avgViewsAllTime} просм.`,
    reactions:
      recentReacts !== null
        ? `${recentReacts} на последних постах (активны на ${HISTORICAL_AUDIT_BASELINE.postsWithReactions} постах)`
        : `Активны на ${HISTORICAL_AUDIT_BASELINE.postsWithReactions} постах канала`,
    comments: `Обсуждения на ${HISTORICAL_AUDIT_BASELINE.postsWithComments} постах (точное число скрыто публичным API)`,
    reposts: "Скрыто публичным API Telegram (доступно во внутренней статистике канала)",
    channelPostsTotal: `${HISTORICAL_AUDIT_BASELINE.baselinePostsAnalyzed} в архиве · ${sys.metrics.publishedPosts} через CXRNER CENTRAL`,
    totalArtists: dbStats.configured ? String(dbStats.artistsCount) : "Нет данных",
    totalReleases: dbStats.configured ? String(dbStats.approvedCount) : "Нет данных",
    newReleases: dbStats.configured ? `${dbStats.new30dCount} (за 30 дн.)` : "Нет данных",
    submissions: dbStats.configured
      ? `${dbStats.totalItems} (очередь: ${dbStats.pendingCount}, правки: ${dbStats.needFixCount})`
      : "Нет данных",
    conversionRate: conversionText,
    smartLinks: dbStats.configured
      ? `${dbStats.smartLinksCount} (кликов: ${dbStats.totalLinkClicks})`
      : "Нет данных",
    aiStats: `${sys.metrics.aiRequests} запр. · отклик ${formatLatency(sys.metrics.lastAiLatencyMs)}`,
    publishedPosts: String(sys.metrics.publishedPosts),
    recentEvents: sys.recentEvents.slice(0, 5)
  };
}

export async function buildAnalyticsHomeView(env = {}) {
  const snap = await collectAnalyticsSnapshot(env, { includeLiveChannel: true });

  const text = [
    renderHeader("📊 Аналитика", "Реальные показатели @cxrnermusic, заявок и контента"),
    "<b>1. Показатели Telegram-канала (реальные данные):</b>",
    renderCard([
      renderKeyValues([
        ["Подписчики", esc(snap.subscribers)],
        ["Прирост (7 дн. / 30 дн.)", `${esc(snap.growth7d)} / ${esc(snap.growth30d)}`],
        ["Просмотры публикаций", esc(snap.postViews)],
        ["Реакции", esc(snap.reactions)],
        ["Комментарии", esc(snap.comments)],
        ["Репосты", esc(snap.reposts)],
        ["Публикации", esc(snap.channelPostsTotal)]
      ])
    ]),
    "<b>2. Воронка лейбла и база CXRNER DB:</b>",
    renderCard([
      renderKeyValues([
        ["Заявки артистов", esc(snap.submissions)],
        ["Конверсия постов в заявки", esc(snap.conversionRate)],
        ["Артисты / Релизы в БД", `${esc(snap.totalArtists)} / ${esc(snap.totalReleases)}`],
        ["AI-запросы / Посты из бота", `${esc(snap.aiStats)} · опубл.: ${esc(snap.publishedPosts)}`]
      ])
    ]),
    "<i>Реальные метрики Telegram строго отделены от закрытых показателей и неподключённой БД.</i>"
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
    await answerCallbackQuery(env, queryId, data === "an:refresh" ? "Срез обновлён" : "");
    const view = await buildAnalyticsHomeView(env);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data === "an:aireport" || data === "an:weekly") {
    const rl = checkRateLimit(userId, "ai");
    if (!rl.allowed) {
      await answerCallbackQuery(env, queryId, `Подожди ${rl.retryAfterSec} сек.`, true);
      return;
    }

    await answerCallbackQuery(env, queryId, "Формирую еженедельный отчёт…");
    await editMessageText(
      env,
      chatId,
      messageId,
      "📊 <b>AI Marketing Director</b> · Формирую еженедельный отчёт эффективности…"
    );
    await sendChatAction(env, chatId, "typing");

    const snap = await collectAnalyticsSnapshot(env, { includeLiveChannel: true });
    recordEvent("analytics_weekly_report", "Generated weekly marketing report", userId);

    const prompt = [
      "Сформируй еженедельный отчёт маркетингового директора для владельца CXRNER MUSIC (@kazumaiq) строго на базе реальных цифр (не выдумывай скрытые показатели):",
      `- Подписчики @cxrnermusic: ${snap.subscribers} (динамика 7д: ${snap.growth7d})`,
      `- Просмотры публикаций: ${snap.postViews}`,
      `- Реакции: ${snap.reactions}`,
      `- Публикации: ${snap.channelPostsTotal}`,
      `- Рейтинг форматов по аудиту канала: Конкурсы (573), DEMO BATTLE (398), Sample Battle (372), Достижения (335), Пятничный дроп (311), Одиночные релизы (261), Мелкие заметки/сырые ссылки (55–97).`,
      `- Заявки артистов (БД): ${snap.submissions} | Конверсия: ${snap.conversionRate}`,
      "",
      "Ответь чётко по 5 обязательным пунктам:",
      "1. Что сработало?",
      "2. Что не сработало?",
      "3. Какие публикации повторить?",
      "4. Какие темы протестировать на этой неделе?",
      "5. Какой главный следующий шаг?"
    ].join("\n");

    const report = await generateReply(prompt, env, {
      userId,
      systemInstructionOverride: buildBrandVoiceSystemPrompt(),
      skipDbContext: true,
      skipHistory: true,
      isInternalTask: true
    });

    await editMessageText(
      env,
      chatId,
      messageId,
      [renderHeader("📑 Еженедельный отчёт директора", "Что сработало · Что протестировать · Следующий шаг"), report].join("\n\n"),
      {
        replyMarkup: inlineKeyboard([
          [btn("📅 Открыть план на 30 дней", "cal:home"), btn("📝 Создать пост", "cs:home")],
          [btn("⬅️ К показателям", "an:home"), btn("🏠 Главное меню", "nav:home")]
        ])
      }
    );
  }
}

handleAnalyticsCallback.renderScreen = async (_screenName, _userId, env) => buildAnalyticsHomeView(env);
