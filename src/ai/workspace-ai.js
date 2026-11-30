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

/**
 * Builds a workspace-specific system prompt with zero cross-tenant leakage.
 */
export async function compileWorkspaceSystemPrompt(ctx, extraRoleContext = "") {
  if (!ctx?.workspace?.id || !ctx?.repo) {
    throw new Error("WORKSPACE_CONTEXT_REQUIRED");
  }

  const [profile, memories, knowledgeRes] = await Promise.all([
    ctx.repo.getAiProfile(),
    ctx.repo.listMemories(),
    ctx.repo.db
      .prepare("SELECT title, url, content FROM knowledge_sources WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 8")
      .bind(ctx.workspace.id)
      .all()
  ]);

  const knowledge = knowledgeRes?.results || [];
  const forbidden = parseJsonSafe(profile?.forbidden_expressions_json, []);
  const facts = parseJsonSafe(profile?.known_facts_json, []);
  const links = parseJsonSafe(profile?.relevant_links_json, []);

  const lines = [
    `Ты — персональный AI-ассистент и редактор проекта «${ctx.workspace.name}» на платформе NODERA.`,
    extraRoleContext || "",
    "",
    "ПРОФИЛЬ ПРОЕКТА:",
    `- Тип проекта: ${profile?.industry || ctx.workspace.project_type || "цифровой проект"}`,
    ...(profile?.project_description ? [`- Описание: ${profile.project_description}`] : []),
    ...(profile?.target_audience ? [`- Целевая аудитория: ${profile.target_audience}`] : []),
    ...(profile?.communication_style ? [`- Стиль общения: ${profile.communication_style}`] : []),
    ...(profile?.brand_voice ? [`- Голос бренда: ${profile.brand_voice}`] : []),
    ...(profile?.custom_instructions ? [`- Особые указания: ${profile.custom_instructions}`] : []),
    ...(forbidden.length ? [`- Запрещённые фразы: ${forbidden.join(", ")}`] : []),
    ...(facts.length ? [`- Проверенные факты: ${facts.join("; ")}`] : []),
    ...(links.length ? [`- Официальные ссылки: ${links.join(", ")}`] : [])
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
    "ПРАВИЛА ТОЧНОСТИ:",
    "- Отличай проверенные факты проекта от предположений.",
    "- Никогда не выдумывай статистику, финансовые результаты, даты, имена, ссылки, отзывы или достижения.",
    "- Если данных не хватает — задай уточняющий вопрос."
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
    maxOutputTokens: options.maxOutputTokens || 1400,
    skipHistory: true,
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
