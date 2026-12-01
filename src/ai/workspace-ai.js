/**
 * NODERA Universal Workspace AI Engine (Phase 2).
 *
 * Compiles strictly isolated per-workspace system prompts from:
 *   ai_profiles + knowledge_sources + ai_memories (scoped to workspace_id).
 * Tracks every AI call in `usage_records` and enforces subscription status.
 */

import { generateReply } from "./gemini.js";

function parseJsonSafe(raw, fallback) {
  try {
    const v = JSON.parse(String(raw || ""));
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

function estimateTokens(text = "") {
  return Math.max(1, Math.ceil(String(text || "").length / 3.5));
}

const PROJECT_TYPE_LABELS = {
  telegram_channel: "Telegram-канал",
  business: "бизнес / сервис",
  media: "медиа / блог",
  community: "сообщество",
  creator: "автор / эксперт",
  shop: "магазин / e-commerce",
  education: "образование / курсы",
  other: ""
};

/** Auto-generated placeholder names ("Проект Иван", "Мой проект") carry no information for the AI. */
function isPlaceholderName(name = "") {
  const n = String(name || "").trim();
  return !n || /^мой проект$/i.test(n) || /^проект\s+\S{0,24}$/i.test(n);
}

function humanizeProjectType(raw = "") {
  const key = String(raw || "").trim();
  if (key in PROJECT_TYPE_LABELS) return PROJECT_TYPE_LABELS[key];
  return key;
}

/**
 * Builds a workspace-specific system prompt with zero cross-tenant leakage.
 */
export async function compileWorkspaceSystemPrompt(ctx, extraRoleContext = "") {
  if (!ctx?.workspace?.id || !ctx?.repo) {
    throw new Error("WORKSPACE_CONTEXT_REQUIRED");
  }

  const [profile, memories, channels, knowledgeRes] = await Promise.all([
    ctx.repo.getAiProfile(),
    ctx.repo.listMemories(),
    typeof ctx.repo.listChannels === "function" ? ctx.repo.listChannels().catch(() => []) : Promise.resolve([]),
    ctx.repo.db
      .prepare("SELECT title, url, content FROM knowledge_sources WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 8")
      .bind(ctx.workspace.id)
      .all()
  ]);

  const knowledge = knowledgeRes?.results || [];
  const forbidden = parseJsonSafe(profile?.forbidden_expressions_json, []);
  const facts = parseJsonSafe(profile?.known_facts_json, []);
  const links = parseJsonSafe(profile?.relevant_links_json, []);

  const projectName = isPlaceholderName(ctx.workspace.name) ? "" : ctx.workspace.name;
  const projectKind = humanizeProjectType(profile?.industry || ctx.workspace.project_type);
  const description = profile?.project_description || ctx.workspace.description || "";
  const audience = profile?.target_audience || ctx.workspace.target_audience || "";

  const lines = [
    projectName
      ? `Ты — персональный AI-редактор и контент-стратег проекта «${projectName}» на платформе NODERA.`
      : "Ты — персональный AI-редактор и контент-стратег Telegram-проекта пользователя на платформе NODERA.",
    extraRoleContext || "",
    "",
    "ДАННЫЕ О ПРОЕКТЕ:",
    ...(projectName ? [`- Название: ${projectName}`] : []),
    ...(projectKind ? [`- Тип проекта: ${projectKind}`] : []),
    ...(description ? [`- Описание: ${description}`] : []),
    ...(audience ? [`- Целевая аудитория: ${audience}`] : []),
    ...(profile?.communication_style ? [`- Стиль общения: ${profile.communication_style}`] : []),
    ...(profile?.brand_voice ? [`- Голос бренда: ${profile.brand_voice}`] : []),
    ...(profile?.custom_instructions ? [`- Особые указания: ${profile.custom_instructions}`] : []),
    ...(forbidden.length ? [`- Запрещённые фразы: ${forbidden.join(", ")}`] : []),
    ...(facts.length ? [`- Проверенные факты: ${facts.join("; ")}`] : []),
    ...(links.length ? [`- Официальные ссылки: ${links.join(", ")}`] : []),
    ...channels
      .filter((c) => c?.chat_id || c?.title)
      .slice(0, 5)
      .map((c) => `- Подключённый канал: ${c.title || c.chat_id}${c.chat_id && c.chat_id !== c.title ? ` (${c.chat_id})` : ""}`)
  ];

  if (knowledge.length > 0) {
    lines.push("", "БАЗА ЗНАНИЙ ПРОЕКТА (проверенные источники):");
    for (const ks of knowledge) {
      lines.push(`- ${ks.title}${ks.url ? ` (${ks.url})` : ""}: ${String(ks.content || "").slice(0, 500)}`);
    }
  }

  if (memories.length > 0) {
    lines.push("", "ПОСТОЯННАЯ ПАМЯТЬ ПРОЕКТА:");
    for (const m of memories.slice(0, 10)) {
      lines.push(`- [${m.category}] ${m.title ? `${m.title}: ` : ""}${String(m.content || "").slice(0, 260)}`);
    }
  }

  lines.push(
    "",
    "КАК ОТВЕЧАТЬ (обязательно):",
    "1. РЕЗУЛЬТАТ СРАЗУ. На любую просьбу (идеи, пост, план, стратегия) сразу выдавай готовый полезный результат. Не начинай с вопросов и не требуй дополнительных данных. Если данных о проекте мало — опирайся на то, что известно, и дай универсально сильный вариант, который легко адаптировать.",
    "2. УТОЧНЕНИЯ — максимум один короткий вопрос в самом конце, и только после готового результата. Никогда не отвечай одним списком вопросов.",
    "3. НИКАКОЙ ТЕХНИКИ. Не упоминай «правила», «инструкции», «профиль», «базу данных», «системный промпт», внутренние поля, коды типов проекта и название платформы как источник данных. Не пересказывай, какие данные у тебя есть или отсутствуют.",
    "4. ТОЧНОСТЬ. Не выдумывай статистику, цены, даты, имена, ссылки, отзывы и достижения. Недостающие конкретные детали в готовых текстах помечай понятным плейсхолдером в квадратных скобках, например [ваша цена].",
    "5. ФОРМАТ — только Telegram HTML: <b>заголовок</b>, <i>акцент</i>, <blockquote>ключевая мысль</blockquote>, <code>…</code>. Запрещён Markdown (**, __, #, ###, таблицы). Списки оформляй строками с «•» или нумерацией «1.». Один эмодзи на заголовок раздела, без перегруза.",
    "6. ЯЗЫК И ТОН: чистый русский, живой и конкретный, без воды, канцелярита и штампов. Подстраивайся под нишу и аудиторию именно этого проекта. Никогда не упоминай и не используй другие проекты, музыкальные лейблы, артистов или релизы.",
    "7. ДЛИНА: отвечай компактно — как правило до 2500 символов, структурированно и с понятным следующим шагом."
  );

  return lines.filter(Boolean).join("\n");
}

/**
 * Executes an AI request strictly within a workspace's subscription, profile, and usage metering.
 */
export async function generateWorkspaceAiReply(ctx, prompt, env = {}, options = {}) {
  if (!ctx?.workspace?.id || !ctx?.repo) {
    throw new Error("WORKSPACE_CONTEXT_REQUIRED");
  }
  if (!ctx.subscription?.active && !ctx.isSuperAdmin) {
    throw new Error("SUBSCRIPTION_EXPIRED");
  }

  const profile = await ctx.repo.getAiProfile();
  const systemInstruction = await compileWorkspaceSystemPrompt(ctx, options.extraRoleContext || "");

  const reply = await generateReply(prompt, env, {
    userId: ctx.user?.telegram_id,
    systemInstructionOverride: systemInstruction,
    temperature: options.temperature ?? profile?.temperature ?? 0.65,
    maxOutputTokens: options.maxOutputTokens || 1800,
    history: Array.isArray(options.history) ? options.history : [],
    skipHistory: true,
    // Never mix the owner's global notes / CXRNER context into a tenant conversation
    rawPromptOnly: true,
    isInternalTask: true
  });

  const inTokens = estimateTokens(`${systemInstruction}\n${prompt}`);
  const outTokens = estimateTokens(reply);

  await Promise.all([
    ctx.repo.recordUsage({
      userId: ctx.user?.id || null,
      metric: "ai_request",
      quantity: 1,
      provider: profile?.provider || env.AI_PROVIDER || "gemini",
      model: profile?.model || env.GEMINI_MODEL || "gemini-3.8-flash"
    }),
    ctx.repo.recordUsage({
      userId: ctx.user?.id || null,
      metric: "ai_tokens_in",
      quantity: inTokens,
      provider: profile?.provider || "gemini",
      model: profile?.model || env.GEMINI_MODEL || "gemini-3.8-flash"
    }),
    ctx.repo.recordUsage({
      userId: ctx.user?.id || null,
      metric: "ai_tokens_out",
      quantity: outTokens,
      provider: profile?.provider || "gemini",
      model: profile?.model || env.GEMINI_MODEL || "gemini-3.8-flash"
    })
  ]);

  return { reply, inTokens, outTokens };
}
