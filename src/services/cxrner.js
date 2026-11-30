import { registerLabelContextBuilder } from "../ai/context.js";
import { checkProjectConfigured, createDataGateway } from "../db/supabase.js";
import { sanitizeForPrompt, wrapUntrustedData } from "../security/access.js";
import { clearActiveFlow, navigateTo, recordEvent, setActiveFlow } from "../state/store.js";
import { answerCallbackQuery, editMessageText } from "../telegram/api.js";
import { btn, cxrnerHubKeyboard, inlineKeyboard, navRow } from "../ui/keyboards.js";
import { consumeSectionHint } from "../ui/hints.js";
import { esc, renderCard, renderHeader, renderKeyValues, renderScreen } from "../ui/theme.js";
import { formatNumber, truncate } from "../utils/format.js";
import { FALLBACK_ARTISTS, FALLBACK_RELEASES } from "./catalog-fallback.js";

const PAGE_SIZE = 6;

export function normalizeSubmissionStatus(rawStatus) {
  const s = String(rawStatus || "").trim().toLowerCase();
  if (s === "pending" || s === "on_upload" || s === "upload") return "on_upload";
  if (s === "moderation" || s === "on_moderation" || s === "moderate") return "moderation";
  if (s === "approved" || s === "published" || s === "accept") return "approved";
  if (s === "needfix" || s === "needs_fix" || s === "fix_required" || s === "needs_changes") return "needfix";
  if (s === "rejected" || s === "reject" || s === "decline") return "rejected";
  if (s === "deleted" || s === "archive") return "deleted";
  return s || "on_upload";
}

export function statusBadgeRu(normStatus) {
  switch (normStatus) {
    case "approved":
      return "🟢 Одобрен / Выпущен";
    case "on_upload":
      return "🟣 На отгрузке";
    case "moderation":
      return "🟡 На модерации";
    case "needfix":
      return "🟠 Нужны правки";
    case "rejected":
      return "🔴 Отклонён";
    default:
      return `⚪ ${normStatus}`;
  }
}

function normalizeFormRow(row = {}) {
  const payload = row.form_payload && typeof row.form_payload === "object" ? row.form_payload : {};
  const relData = row.release_data && typeof row.release_data === "object" ? row.release_data : {};
  const status = normalizeSubmissionStatus(row.status || relData.status);
  const artist =
    row.artist_name ||
    row.artists ||
    payload.nick ||
    relData.nick ||
    "Без имени";
  const title =
    row.track_name ||
    row.title ||
    payload.name ||
    relData.name ||
    "Без названия";

  return {
    id: String(row.id || row.form_id || `${row.telegram_id || "r"}_${title}`),
    artist: String(artist).trim(),
    title: String(title).trim(),
    genre: String(row.genre || payload.genre || relData.genre || "—").trim(),
    type: String(row.release_type || payload.type || relData.type || "single").trim(),
    status,
    upc: String(row.upc || payload.upc || relData.upc || "").trim(),
    releaseDate: String(row.release_date || payload.date || relData.date || "").trim(),
    username: String(row.username || payload.tg || "").replace(/^@/, "").trim(),
    telegramId: String(row.telegram_id || ""),
    comment: String(row.moderator_comment || row.reject_reason || payload.reject_reason || "").trim(),
    userDeleted: Boolean(row.user_deleted || relData.user_deleted || status === "deleted"),
    createdAt: row.created_at || row.approved_at || row.updated_at || null
  };
}

async function safeSelect(env, table, query = {}) {
  return createDataGateway(env).cxrner.safeSelect(table, query, 5500);
}

export async function fetchLabelArtists(env = {}) {
  if (!(await checkProjectConfigured(env, "cxrner"))) {
    return { configured: false, mode: "fallback", artists: FALLBACK_ARTISTS };
  }

  const [cfgRows, artistProfiles, tgProfiles, genericProfiles, cabinetUsers, cxUsers] = await Promise.all([
    safeSelect(env, "artists_config", { select: "items", id: "eq.current", limit: "1" }),
    safeSelect(env, "cxrner_artist_profiles", { select: "*", order: "monthly_listeners.desc", limit: "150" }),
    safeSelect(env, "cxrner_telegram_profiles", { select: "*", order: "created_at.desc", limit: "150" }),
    safeSelect(env, "cxrner_profiles", { select: "*", limit: "150" }),
    safeSelect(env, "cxrner_cabinet_users", { select: "*", limit: "150" }),
    safeSelect(env, "cxrner_users", { select: "*", limit: "150" })
  ]);

  const map = new Map();

  const cfgItems = Array.isArray(cfgRows?.[0]?.items) ? cfgRows[0].items : [];
  for (const item of cfgItems) {
    if (!item?.name) continue;
    const key = String(item.name).trim().toLowerCase();
    map.set(key, {
      name: String(item.name).trim(),
      listeners: String(item.listeners || "").trim() || null,
      genres: Array.isArray(item.genres) ? item.genres.join(", ") : "",
      verified: true,
      telegram: ""
    });
  }

  for (const p of artistProfiles || []) {
    const name = String(p.stage_name || p.display_name || "").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    const prev = map.get(key) || {};
    map.set(key, {
      name,
      listeners:
        prev.listeners ||
        (p.monthly_listeners ? formatNumber(p.monthly_listeners) : null),
      genres: prev.genres || "",
      verified: prev.verified || p.verification_status === "verified",
      telegram: prev.telegram || (p.telegram_id ? `ID ${p.telegram_id}` : "")
    });
  }

  for (const tp of [...(tgProfiles || []), ...(genericProfiles || []), ...(cabinetUsers || []), ...(cxUsers || [])]) {
    const name = String(
      tp.stage_name || tp.artist_name || tp.display_name || tp.full_name || tp.name || tp.first_name || tp.username || ""
    ).trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (!map.has(key)) {
      map.set(key, {
        name,
        listeners: tp.monthly_listeners ? formatNumber(tp.monthly_listeners) : null,
        genres: Array.isArray(tp.genres) ? tp.genres.join(", ") : String(tp.genres || tp.genre || "").trim(),
        verified: Boolean(tp.is_verified || tp.verification_status === "verified"),
        telegram: tp.username ? `@${tp.username}` : ""
      });
    }
  }

  return {
    configured: true,
    artists: Array.from(map.values())
  };
}

export async function fetchUnifiedReleases(env = {}) {
  if (!(await checkProjectConfigured(env, "cxrner"))) {
    return { configured: false, mode: "fallback", items: FALLBACK_RELEASES };
  }

  const [formsRows, publicRows, cxReleasesRows, coldRushRows, cfgRows] = await Promise.all([
    safeSelect(env, "cxrner_forms", { select: "*", order: "created_at.desc", limit: "250" }),
    safeSelect(env, "cxrner_public_releases", { select: "*", limit: "250" }),
    safeSelect(env, "cxrner_releases", { select: "*", limit: "250" }),
    safeSelect(env, "cxrner_cold_rush_submissions", { select: "*", limit: "150" }),
    safeSelect(env, "releases_config", { select: "items", id: "eq.current", limit: "1" })
  ]);

  const map = new Map();

  for (const pub of [...(publicRows || []), ...(cxReleasesRows || []), ...(coldRushRows || [])]) {
    const norm = normalizeFormRow(pub);
    if (!norm.userDeleted) map.set(norm.id, norm);
  }

  for (const f of formsRows || []) {
    const norm = normalizeFormRow(f);
    if (!norm.userDeleted) map.set(norm.id, norm);
  }

  const cfgItems = Array.isArray(cfgRows?.[0]?.items) ? cfgRows[0].items : [];
  for (const c of cfgItems) {
    if (!c?.title || !c?.artist) continue;
    const key = `cfg_${c.artist}_${c.title}`.toLowerCase();
    const duplicate = Array.from(map.values()).some(
      (r) =>
        r.title.toLowerCase() === String(c.title).trim().toLowerCase() &&
        r.artist.toLowerCase() === String(c.artist).trim().toLowerCase()
    );
    if (!duplicate) {
      map.set(key, {
        id: key,
        artist: String(c.artist).trim(),
        title: String(c.title).trim(),
        genre: "—",
        type: "release",
        status: "approved",
        upc: "",
        releaseDate: "",
        username: "",
        telegramId: "",
        comment: "",
        userDeleted: false,
        createdAt: null
      });
    }
  }

  const items = Array.from(map.values()).sort((a, b) =>
    String(b.createdAt || "").localeCompare(String(a.createdAt || ""))
  );

  return { configured: true, items };
}

export async function fetchLabelStatsSummary(env = {}) {
  if (!(await checkProjectConfigured(env, "cxrner"))) {
    return { configured: false };
  }

  const [{ artists }, { items: releases }, smartLinks, cxLinks, verifications] = await Promise.all([
    fetchLabelArtists(env),
    fetchUnifiedReleases(env),
    safeSelect(env, "smart_links", { select: "*", limit: "300" }),
    safeSelect(env, "cxrner_links", { select: "*", limit: "300" }),
    safeSelect(env, "cxrner_artist_verifications", { select: "*", limit: "200" })
  ]);

  const nowMs = Date.now();
  const thirtyDaysAgo = nowMs - 30 * 24 * 3600 * 1000;

  const approvedReleases = releases.filter((r) => r.status === "approved");
  const newReleases30d = releases.filter((r) => {
    if (!r.createdAt) return false;
    const t = new Date(r.createdAt).getTime();
    return !Number.isNaN(t) && t >= thirtyDaysAgo;
  });
  const withUpc = releases.filter((r) => Boolean(r.upc));
  const pendingQueue = releases.filter((r) => r.status === "on_upload" || r.status === "moderation");
  const needFix = releases.filter((r) => r.status === "needfix");
  const rejected = releases.filter((r) => r.status === "rejected");

  const activeSmart = (smartLinks || []).filter((s) => !s.deleted_at);
  const totalLinkViews =
    activeSmart.reduce((acc, s) => acc + Number(s.views_count || 0), 0) +
    (cxLinks || []).reduce((acc, l) => acc + Number(l.views || 0), 0);
  const totalLinkClicks =
    activeSmart.reduce((acc, s) => acc + Number(s.clicks_count || 0), 0) +
    (cxLinks || []).reduce((acc, l) => acc + Number(l.clicks || 0), 0);
  const pendingVerif = (verifications || []).filter((v) => v.status === "pending_review").length;

  return {
    configured: true,
    artistsCount: artists.length,
    totalItems: releases.length,
    approvedCount: approvedReleases.length,
    new30dCount: newReleases30d.length,
    withUpcCount: withUpc.length,
    pendingCount: pendingQueue.length,
    needFixCount: needFix.length,
    rejectedCount: rejected.length,
    smartLinksCount: activeSmart.length + (cxLinks || []).length,
    totalLinkViews,
    totalLinkClicks,
    pendingVerifications: pendingVerif,
    allReadsEmpty:
      artists.length === 0 &&
      releases.length === 0 &&
      activeSmart.length === 0 &&
      (cxLinks || []).length === 0
  };
}

/**
 * Deterministic 70% Artist / 30% Label split calculation per confirmed CXRNER MUSIC contract terms.
 */
export function calculateRoyaltySplit(rawAmount) {
  const cleaned = String(rawAmount ?? "")
    .replace(/\s+/g, "")
    .replace(",", ".");
  const match = cleaned.match(/(\d+(?:\.\d{1,2})?)/);
  if (!match) return null;

  const gross = Number(match[1]);
  if (!Number.isFinite(gross) || gross <= 0 || gross > 1_000_000_000) return null;

  // Deterministic integer-cent math to prevent floating-point drift
  const totalCents = Math.round(gross * 100);
  const artistCents = Math.round(totalCents * 0.7);
  const labelCents = totalCents - artistCents;

  const fmt = (cents) =>
    new Intl.NumberFormat("ru-RU", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(cents / 100);

  return {
    gross,
    grossFormatted: fmt(totalCents),
    artistShare: artistCents / 100,
    artistFormatted: fmt(artistCents),
    labelShare: labelCents / 100,
    labelFormatted: fmt(labelCents)
  };
}

export async function searchCxrnerCatalog(queryText, env = {}) {
  const q = String(queryText || "").trim().toLowerCase();
  if (!q) return { configured: false, artists: [], releases: [] };

  const configured = await checkProjectConfigured(env, "cxrner");
  if (!configured) return { configured: false, artists: [], releases: [] };

  const [{ artists }, { items: releases }] = await Promise.all([
    fetchLabelArtists(env),
    fetchUnifiedReleases(env)
  ]);

  const matchedArtists = artists
    .filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.genres.toLowerCase().includes(q) ||
        a.telegram.toLowerCase().includes(q)
    )
    .slice(0, 8);

  const matchedReleases = releases
    .filter(
      (r) =>
        r.title.toLowerCase().includes(q) ||
        r.artist.toLowerCase().includes(q) ||
        r.upc.toLowerCase().includes(q) ||
        r.username.toLowerCase().includes(q) ||
        r.genre.toLowerCase().includes(q)
    )
    .slice(0, 10);

  return { configured: true, artists: matchedArtists, releases: matchedReleases };
}

// Register selective label context provider for AI Assistant
registerLabelContextBuilder(async (query, env) => {
  if (!(await checkProjectConfigured(env, "cxrner"))) return "";

  const stats = await fetchLabelStatsSummary(env);
  const search = await searchCxrnerCatalog(query, env);

  const parts = [];
  if (stats.configured) {
    parts.push(
      `Агрегированная сводка CXRNER DB: резидентов/артистов=${stats.artistsCount}, всего релизов и заявок=${stats.totalItems}, одобрено=${stats.approvedCount}, новых за 30 дней=${stats.new30dCount}, с кодом UPC=${stats.withUpcCount}, в очереди модерации/отгрузки=${stats.pendingCount}, требуют правок=${stats.needFixCount}, смарт-ссылок=${stats.smartLinksCount} (просмотров=${stats.totalLinkViews}, кликов=${stats.totalLinkClicks}). Финансовая модель: 70% артисту / 30% лейблу.`
    );
  }

  if (search.artists.length > 0) {
    parts.push(
      "Найденные артисты по запросу:\n" +
        search.artists
          .map(
            (a) =>
              `- ${sanitizeForPrompt(a.name, 60)} | слушателей: ${sanitizeForPrompt(a.listeners || "нет данных", 30)} | жанры: ${sanitizeForPrompt(a.genres || "—", 50)}`
          )
          .join("\n")
    );
  }

  if (search.releases.length > 0) {
    parts.push(
      "Найденные релизы/заявки по запросу:\n" +
        search.releases
          .map(
            (r) =>
              `- ${sanitizeForPrompt(r.artist, 50)} — "${sanitizeForPrompt(r.title, 70)}" | статус: ${r.status} | UPC: ${sanitizeForPrompt(r.upc || "нет", 20)} | дата: ${sanitizeForPrompt(r.releaseDate || "—", 20)}`
          )
          .join("\n")
    );
  } else {
    const { items } = await fetchUnifiedReleases(env);
    if (items.length > 0) {
      parts.push(
        "Последние записи в каталоге/заявках:\n" +
          items
            .slice(0, 8)
            .map(
              (r) =>
                `- ${sanitizeForPrompt(r.artist, 50)} — "${sanitizeForPrompt(r.title, 70)}" | статус: ${r.status} | UPC: ${sanitizeForPrompt(r.upc || "нет", 20)}`
            )
            .join("\n")
      );
    }
  }

  return parts.length > 0 ? wrapUntrustedData("cxrner_db", parts.join("\n\n")) : "";
});

export async function buildCxrnerHomeView(env = {}, userId = null) {
  const configured = await checkProjectConfigured(env, "cxrner");
  const hint = userId ? consumeSectionHint(userId, "releases", env) : "";
  let summaryBlock;

  if (configured) {
    const stats = await fetchLabelStatsSummary(env);
    summaryBlock = renderKeyValues([
      ["База лейбла", "подключена"],
      ["Артистов", String(stats.artistsCount)],
      ["Релизов (одобрено / всего)", `${stats.approvedCount} / ${stats.totalItems}`],
      ["В очереди модерации", String(stats.pendingCount)],
      ["Роялти", "70% артисту / 30% лейблу"]
    ]);
  } else {
    summaryBlock = renderKeyValues([
      ["База лейбла", "ожидает подключения (показан каталог)"],
      ["Артистов в каталоге", String(FALLBACK_ARTISTS.length)],
      ["Релизов в каталоге", String(FALLBACK_RELEASES.length)],
      ["Роялти", "70% артисту / 30% лейблу"]
    ]);
  }

  return {
    text: renderScreen({
      title: "Релизы",
      subtitle: "Артисты, релизы, заявки, модерация и роялти",
      hint,
      sections: [renderCard([summaryBlock])],
      action: "Выберите подраздел:"
    }),
    replyMarkup: cxrnerHubKeyboard()
  };
}

export async function handleCxrnerCallback({ queryId, userId, chatId, messageId, data, env }) {
  if (data === "cx:home") {
    clearActiveFlow(userId);
    navigateTo(userId, "cx:home");
    await answerCallbackQuery(env, queryId);
    const view = await buildCxrnerHomeView(env, userId);
    await editMessageText(env, chatId, messageId, view.text, { replyMarkup: view.replyMarkup });
    return;
  }

  if (data.startsWith("cx:art:")) {
    const page = Math.max(0, Number(data.slice("cx:art:".length)) || 0);
    await answerCallbackQuery(env, queryId, "Загружаю артистов…");
    const { configured, artists } = await fetchLabelArtists(env);

    const totalPages = Math.max(1, Math.ceil(artists.length / PAGE_SIZE));
    const slice = artists.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    const lines =
      slice.length > 0
        ? slice.map(
            (a, i) =>
              `<b>${page * PAGE_SIZE + i + 1}. ${esc(a.name)}</b> ${a.verified ? "☑️" : ""}\n   ▫️ Слушатели: ${esc(a.listeners || "Нет данных")}${a.genres ? ` · ${esc(a.genres)}` : ""}`
          )
        : ["Нет данных об артистах."];

    const pagRow = [];
    if (page > 0) pagRow.push(btn("⬅️ Пред.", `cx:art:${page - 1}`));
    if (page + 1 < totalPages) pagRow.push(btn("След. ➡️", `cx:art:${page + 1}`));

    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader(
          "Артисты CXRNER MUSIC",
          `${configured ? "Supabase DB" : "Каталог-адаптер"} · Всего: ${artists.length} (Стр. ${page + 1}/${totalPages})`
        ),
        renderCard(lines)
      ].join("\n"),
      { replyMarkup: inlineKeyboard([pagRow, [btn("🔎 Найти артиста", "cx:search")], navRow("cx:home")]) }
    );
    return;
  }

  if (data.startsWith("cx:rel:")) {
    const page = Math.max(0, Number(data.slice("cx:rel:".length)) || 0);
    await answerCallbackQuery(env, queryId, "Загружаю релизы…");
    const { configured, items } = await fetchUnifiedReleases(env);
    const approved = items.filter((r) => r.status === "approved");

    const totalPages = Math.max(1, Math.ceil(approved.length / PAGE_SIZE));
    const slice = approved.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    const lines =
      slice.length > 0
        ? slice.map(
            (r, i) =>
              `<b>${page * PAGE_SIZE + i + 1}. ${esc(r.artist)} — ${esc(r.title)}</b>\n   ▫️ Жанр: ${esc(r.genre)}${r.upc ? ` · UPC: <code>${esc(r.upc)}</code>` : ""}`
          )
        : ["В каталоге пока нет записей."];

    const pagRow = [];
    if (page > 0) pagRow.push(btn("⬅️ Пред.", `cx:rel:${page - 1}`));
    if (page + 1 < totalPages) pagRow.push(btn("След. ➡️", `cx:rel:${page + 1}`));

    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader(
          "Каталог релизов",
          `${configured ? "Supabase DB" : "Каталог-адаптер"} · Одобрено: ${approved.length} (Стр. ${page + 1}/${totalPages})`
        ),
        renderCard(lines)
      ].join("\n"),
      {
        replyMarkup: inlineKeyboard([
          pagRow,
          [btn("🔎 Поиск", "cx:search"), btn("✍️ Пост к релизу", "cs:new:release")],
          navRow("cx:home")
        ])
      }
    );
    return;
  }

  if (data === "cx:stats") {
    await answerCallbackQuery(env, queryId, "Считаю показатели…");
    const stats = await fetchLabelStatsSummary(env);
    if (!stats.configured) {
      await editMessageText(
        env,
        chatId,
        messageId,
        [renderHeader("Статистика лейбла", "CXRNER DB"), "⚪ <b>Нет данных:</b> база не настроена."].join("\n"),
        { replyMarkup: inlineKeyboard([navRow("cx:home")]) }
      );
      return;
    }

    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("Статистика CXRNER MUSIC", "Реальные показатели базы данных"),
        renderCard([
          renderKeyValues([
            ["Всего артистов", String(stats.artistsCount)],
            ["Всего релизов и заявок", String(stats.totalItems)],
            ["Одобрено / В каталоге", String(stats.approvedCount)],
            ["Новые за 30 дней", String(stats.new30dCount)],
            ["Релизы с UPC", String(stats.withUpcCount)],
            ["На отгрузке / модерации", String(stats.pendingCount)],
            ["Требуют правок", String(stats.needFixCount)],
            ["Отклонено", String(stats.rejectedCount)]
          ])
        ]),
        renderCard([
          renderKeyValues([
            ["Смарт-ссылки CXRNER LINK", String(stats.smartLinksCount)],
            ["Просмотры смарт-ссылок", formatNumber(stats.totalLinkViews)],
            ["Клики по площадкам", formatNumber(stats.totalLinkClicks)],
            ["Заявки на верификацию", String(stats.pendingVerifications)]
          ])
        ]),
        ...(stats.allReadsEmpty
          ? [
              "",
              (() => {
                const lastDbErr = getSystemState().recentErrors.find((e) => e.scope === "cxrner_db");
                return lastDbErr
                  ? `⚠️ <b>БД ответила ошибкой:</b> <code>${esc(lastDbErr.message.slice(0, 140))}</code>\n<i>Проверь, что в CXRNER_SUPABASE_SERVICE_ROLE_KEY указан service_role / sb_secret ключ, и открой Администрирование → Базы данных → Инспекция таблиц.</i>`
                  : "⚠️ <b>Все таблицы вернули 0 записей.</b> Проверь в Администрирование → Базы данных → Инспекция таблиц, что указан ключ с правами чтения (service_role / sb_secret) и правильный URL проекта.";
              })()
            ]
          : [])
      ].join("\n"),
      {
        replyMarkup: inlineKeyboard([
          [btn("🔄 Обновить", "cx:stats"), btn("📥 Открыть заявки", "cx:sub:all:0")],
          navRow("cx:home")
        ])
      }
    );
    return;
  }

  if (data === "cx:fin") {
    await answerCallbackQuery(env, queryId);
    const configured = await checkProjectConfigured(env, "cxrner");
    let dbPayoutInfo = "Таблица финансовых отчётов: Нет данных (база не подключена)";

    if (configured) {
      const payouts = await safeSelect(env, "cxrner_payouts", { select: "*", limit: "10" });
      if (Array.isArray(payouts) && payouts.length > 0) {
        dbPayoutInfo = `Найдено записей выплат в БД: <b>${payouts.length}</b>`;
      } else {
        dbPayoutInfo = "Записи выплат в БД: Нет данных (используется расчётный модуль 70/30)";
      }
    }

    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("Финансы и Роялти", "Распределение доходов CXRNER MUSIC"),
        renderCard([
          "💰 <b>Действующая модель:</b> <b>70% Артисту / 30% Лейблу</b>",
          "📅 <b>Квартальные даты выплат:</b> 15 марта · 15 июня · 15 сентября · 15 декабря",
          `🗄 <b>Статус реестра:</b> ${dbPayoutInfo}`
        ]),
        "Используй точный калькулятор роялти для расчёта долей по любому отчёту дистрибьютора:"
      ].join("\n"),
      {
        replyMarkup: inlineKeyboard([
          [btn("🧮 Рассчитать сплит 70/30", "cx:fin:calc")],
          navRow("cx:home")
        ])
      }
    );
    return;
  }

  if (data === "cx:fin:calc") {
    setActiveFlow(userId, { type: "royalty_calc" });
    await answerCallbackQuery(env, queryId, "Введи сумму");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("Калькулятор роялти 70/30", "Детерминированный расчёт выплаты"),
        "Отправь валовую сумму дохода от дистрибьютора (и при желании имя артиста), например:",
        "<code>84500 ₽ — Neimeks (Q4)</code>"
      ].join("\n"),
      { replyMarkup: inlineKeyboard([navRow("cx:fin")]) }
    );
    return;
  }

  if (data.startsWith("cx:sub:")) {
    const parts = data.split(":");
    const filter = parts[2] || "all";
    const page = Math.max(0, Number(parts[3]) || 0);
    await answerCallbackQuery(env, queryId, "Загружаю заявки…");

    const { configured, items } = await fetchUnifiedReleases(env);
    if (!configured) {
      await editMessageText(
        env,
        chatId,
        messageId,
        [renderHeader("Заявки и модерация", "CXRNER DB"), "⚪ <b>Нет данных:</b> CXRNER DB не настроена."].join("\n"),
        { replyMarkup: inlineKeyboard([navRow("cx:home")]) }
      );
      return;
    }

    const filtered = items.filter((item) => {
      if (filter === "pending") return item.status === "on_upload" || item.status === "moderation";
      if (filter === "needfix") return item.status === "needfix";
      if (filter === "approved") return item.status === "approved";
      return true;
    });

    const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const slice = filtered.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    const lines =
      slice.length > 0
        ? slice.map(
            (item, i) =>
              `<b>${page * PAGE_SIZE + i + 1}. ${esc(item.artist)} — ${esc(item.title)}</b>\n   ${statusBadgeRu(item.status)}${item.upc ? ` · UPC <code>${esc(item.upc)}</code>` : ""}${item.username ? ` · @${esc(item.username)}` : ""}`
          )
        : ["В выбранной категории заявок нет."];

    const pagRow = [];
    if (page > 0) pagRow.push(btn("⬅️ Пред.", `cx:sub:${filter}:${page - 1}`));
    if (page + 1 < totalPages) pagRow.push(btn("След. ➡️", `cx:sub:${filter}:${page + 1}`));

    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("Заявки и модерация", `Фильтр: ${filter} · Найдено: ${filtered.length} (Стр. ${page + 1}/${totalPages})`),
        renderCard(lines)
      ].join("\n"),
      {
        replyMarkup: inlineKeyboard([
          [
            btn(filter === "all" ? "• Все" : "Все", "cx:sub:all:0"),
            btn(filter === "pending" ? "• Очередь" : "Очередь", "cx:sub:pending:0"),
            btn(filter === "needfix" ? "• Правки" : "Правки", "cx:sub:needfix:0")
          ],
          pagRow,
          navRow("cx:home")
        ])
      }
    );
    return;
  }

  if (data === "cx:search") {
    setActiveFlow(userId, { type: "cxrner_search" });
    await answerCallbackQuery(env, queryId, "Введи поисковый запрос");
    await editMessageText(
      env,
      chatId,
      messageId,
      [
        renderHeader("Поиск по CXRNER DB", "Артисты · Релизы · UPC · Telegram"),
        "Отправь ник артиста, название трека, 12/13-значный <b>UPC</b> или <code>@username</code>:"
      ].join("\n"),
      { replyMarkup: inlineKeyboard([navRow("cx:home")]) }
    );
  }
}

handleCxrnerCallback.renderScreen = async (_screenName, _userId, env) => buildCxrnerHomeView(env);

export async function handleCxrnerSearchFlow({ userId, chatId, text, env, sendMessageFn }) {
  clearActiveFlow(userId);
  recordEvent("cxrner_search", text, userId);

  const res = await searchCxrnerCatalog(text, env);
  if (!res.configured) {
    await sendMessageFn(env, chatId, "⚪ <b>Нет данных:</b> CXRNER DB ещё не подключена в Cloudflare Secrets.", {
      replyMarkup: inlineKeyboard([navRow("cx:home")])
    });
    return;
  }

  const sections = [renderHeader("Результаты поиска", `Запрос: «${truncate(text, 40)}»`)];

  if (res.artists.length === 0 && res.releases.length === 0) {
    sections.push("По этому запросу совпадений в базе не найдено.");
  } else {
    if (res.artists.length > 0) {
      sections.push(
        "<b>🎤 Артисты:</b>\n" +
          renderCard(
            res.artists.map(
              (a) => `• <b>${esc(a.name)}</b> — слушателей: ${esc(a.listeners || "Нет данных")}`
            )
          )
      );
    }
    if (res.releases.length > 0) {
      sections.push(
        "<b>💿 Релизы и заявки:</b>\n" +
          renderCard(
            res.releases.map(
              (r) =>
                `• <b>${esc(r.artist)} — ${esc(r.title)}</b>\n  ${statusBadgeRu(r.status)} · UPC: <code>${esc(r.upc || "нет")}</code>`
            )
          )
      );
    }
  }

  await sendMessageFn(env, chatId, sections.join("\n\n"), {
    replyMarkup: inlineKeyboard([[btn("🔎 Новый поиск", "cx:search")], navRow("cx:home")])
  });
}

export async function handleRoyaltyCalcFlow({ userId, chatId, text, env, sendMessageFn }) {
  const calc = calculateRoyaltySplit(text);
  if (!calc) {
    await sendMessageFn(
      env,
      chatId,
      "⚠️ Не удалось распознать сумму. Введи положительное число, например: <code>125000</code>.",
      { replyMarkup: inlineKeyboard([navRow("cx:fin")]) }
    );
    return;
  }

  clearActiveFlow(userId);
  recordEvent("royalty_calc", `${calc.grossFormatted} (70/30)`, userId);

  const note = text.replace(/[\d.,\s₽$€]+/g, " ").trim();
  await sendMessageFn(
    env,
    chatId,
    [
      renderHeader("Расчёт роялти 70/30", note || "CXRNER MUSIC Royalty Statement"),
      renderCard([
        renderKeyValues([
          ["Валовой доход (100%)", `<b>${esc(calc.grossFormatted)}</b>`],
          ["Выплата артисту (70%)", `🟢 <b>${esc(calc.artistFormatted)}</b>`],
          ["Доля лейбла CXRNER (30%)", `🟣 <b>${esc(calc.labelFormatted)}</b>`]
        ])
      ])
    ].join("\n"),
    {
      replyMarkup: inlineKeyboard([
        [btn("🧮 Новый расчёт", "cx:fin:calc")],
        navRow("cx:fin")
      ])
    }
  );
}
