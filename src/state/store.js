import { redactSecrets, truncate } from "../utils/format.js";

const MAX_HISTORY_MESSAGES = 12;
const MAX_HISTORY_CHARS = 8000;
const MAX_ERRORS = 15;
const MAX_EVENTS = 30;
const MAX_USERS = 200;
const MAX_DRAFTS = 50;
const MAX_GENERATIONS = 40;
const MAX_PUBLISHED = 50;

function createDefaultChannelsMap() {
  const now = new Date().toISOString();
  return new Map([
    [
      "main",
      {
        id: "main",
        title: "CXRNER MUSIC",
        chatId: "@cxrnermusic",
        type: "main",
        connectionStatus: "connected",
        lastError: "",
        enabled: true,
        isDefault: true,
        addedAt: now,
        updatedAt: now
      }
    ],
    [
      "test",
      {
        id: "test",
        title: "CXRNER TEST",
        chatId: "",
        type: "test",
        connectionStatus: "unconfigured",
        lastError: "",
        enabled: true,
        isDefault: false,
        addedAt: now,
        updatedAt: now
      }
    ]
  ]);
}

const state = {
  startedAt: new Date().toISOString(),
  webhookSyncedOrigins: new Set(),
  metrics: {
    totalUpdates: 0,
    aiRequests: 0,
    aiErrors: 0,
    dbReads: 0,
    dbWrites: 0,
    publishedPosts: 0,
    lastRequestAt: null,
    lastSuccessAt: null,
    lastAiLatencyMs: null,
    lastDbSyncAt: null
  },
  autopilot: {
    enabled: true,
    frequency: "daily", // "daily" | "twice_daily" | "3x_week"
    focus: "balanced", // "balanced" | "artists" | "subscribers"
    lastRunAt: null,
    recentSlotIds: [],
    totalSuggested: 0
  },
  settings: {
    aiProvider: "gemini", // "gemini" (primary) | "openrouter"
    activeModel: null, // falls back to env.GEMINI_MODEL
    fallbackModel: null, // falls back to env.GEMINI_FALLBACK_MODEL
    openRouterModel: null, // falls back to env.OPENROUTER_MODEL
    temperature: 0.68,
    enableDbContext: true,
    enableHistory: true,
    enableHints: true,
    enableNotifications: true,
    customContextNote: "",
    channelId: "", // falls back to env.TELEGRAM_CHANNEL_ID || "@cxrnermusic"
    guestMode: "info"
  },
  channels: createDefaultChannelsMap(),
  publishedChannelKeys: new Set(),
  recentErrors: [],
  recentEvents: [],
  users: new Map(),
  sessions: new Map(),
  drafts: new Map(),
  generationHistory: [],
  publishedHistory: [],
  linkMetadataCache: new Map(),
  channelSnapshots: [],
  calendarState: {
    startDate: null,
    completedDays: new Set(),
    customTexts: new Map()
  },
  personalFallbackItems: []
};

export function getSystemState() {
  return state;
}

export function getAutopilotConfig() {
  return { ...state.autopilot, recentSlotIds: [...(state.autopilot.recentSlotIds || [])] };
}

export function updateAutopilotConfig(patch = {}) {
  Object.assign(state.autopilot, patch);
  return getAutopilotConfig();
}

export function getSettings(env = {}) {
  const mainCh = state.channels.get("main");
  const resolvedMainChatId =
    state.settings.channelId ||
    env.TELEGRAM_CHANNEL_ID ||
    (mainCh?.chatId ?? "@cxrnermusic");

  return {
    aiProvider: state.settings.aiProvider || env.AI_PROVIDER || "gemini",
    activeModel: state.settings.activeModel || env.GEMINI_MODEL || "gemini-3.8-flash",
    fallbackModel: state.settings.fallbackModel || env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite",
    openRouterModel: state.settings.openRouterModel || env.OPENROUTER_MODEL || "google/gemini-2.5-flash",
    temperature: state.settings.temperature,
    enableDbContext: state.settings.enableDbContext,
    enableHistory: state.settings.enableHistory,
    enableHints: state.settings.enableHints !== false,
    enableNotifications: state.settings.enableNotifications !== false,
    customContextNote: state.settings.customContextNote,
    channelId: resolvedMainChatId,
    guestMode: state.settings.guestMode
  };
}

export function updateSettings(patch = {}) {
  Object.assign(state.settings, patch);
  if (patch.channelId !== undefined && state.channels.has("main")) {
    const main = state.channels.get("main");
    const nextChatId = String(patch.channelId || "").trim();
    state.channels.set("main", {
      ...main,
      chatId: nextChatId,
      connectionStatus: nextChatId ? "connected" : "unconfigured",
      updatedAt: new Date().toISOString()
    });
  }
  return state.settings;
}

export function touchUser(from = {}) {
  if (!from?.id) return;
  const id = String(from.id);
  const existing = state.users.get(id) || {
    id,
    username: from.username || "",
    firstName: from.first_name || "",
    firstSeenAt: new Date().toISOString(),
    interactions: 0
  };
  existing.username = from.username || existing.username;
  existing.firstName = from.first_name || existing.firstName;
  existing.lastSeenAt = new Date().toISOString();
  existing.interactions += 1;

  state.users.set(id, existing);
  if (state.users.size > MAX_USERS) {
    const oldestKey = state.users.keys().next().value;
    if (oldestKey) state.users.delete(oldestKey);
  }
}

export function getSession(userId) {
  const key = String(userId);
  let session = state.sessions.get(key);
  if (!session) {
    session = {
      userId: key,
      screen: "home",
      navStack: [],
      activeFlow: null,
      chatHistory: [],
      lastPrompt: "",
      activeDraftId: null,
      fridayDropBasket: [], // Multi-link collector for Friday Drop
      seenHints: new Set(),
      updatedAt: Date.now()
    };
    state.sessions.set(key, session);
  }
  session.updatedAt = Date.now();
  return session;
}

export function navigateTo(userId, screen) {
  const session = getSession(userId);
  if (screen === "home") {
    session.screen = "home";
    session.navStack = [];
    return session;
  }
  if (session.screen && session.screen !== screen) {
    const last = session.navStack[session.navStack.length - 1];
    if (last !== session.screen) {
      session.navStack.push(session.screen);
      if (session.navStack.length > 10) session.navStack.shift();
    }
  }
  session.screen = screen;
  return session;
}

export function markSectionVisited(userId, sectionKey) {
  const session = getSession(userId);
  if (!(session.seenHints instanceof Set)) {
    session.seenHints = new Set();
  }
  const key = String(sectionKey || "").trim();
  if (!key || session.seenHints.has(key)) return false;
  session.seenHints.add(key);
  return true;
}

export function resetSectionHints(userId) {
  const session = getSession(userId);
  session.seenHints = new Set();
}

export function popNavigation(userId) {
  const session = getSession(userId);
  const prev = session.navStack.pop() || "home";
  session.screen = prev;
  return prev;
}

export function setActiveFlow(userId, flow) {
  const session = getSession(userId);
  session.activeFlow = flow ? { ...flow, updatedAt: Date.now() } : null;
  return session.activeFlow;
}

export function getActiveFlow(userId) {
  const session = getSession(userId);
  if (!session.activeFlow) return null;
  if (Date.now() - (session.activeFlow.updatedAt || 0) > 30 * 60_000) {
    session.activeFlow = null;
    return null;
  }
  return session.activeFlow;
}

export function clearActiveFlow(userId) {
  const session = getSession(userId);
  session.activeFlow = null;
}

export function appendChatTurn(userId, role, text) {
  const session = getSession(userId);
  const cleanText = truncate(String(text || "").trim(), 2500);
  if (!cleanText) return session.chatHistory;

  session.chatHistory.push({
    role: role === "model" ? "model" : "user",
    text: cleanText,
    at: new Date().toISOString()
  });

  while (session.chatHistory.length > MAX_HISTORY_MESSAGES) {
    session.chatHistory.shift();
  }

  let totalChars = session.chatHistory.reduce((acc, item) => acc + item.text.length, 0);
  while (totalChars > MAX_HISTORY_CHARS && session.chatHistory.length > 2) {
    const removed = session.chatHistory.shift();
    totalChars -= removed ? removed.text.length : 0;
  }

  return session.chatHistory;
}

export function clearChatHistory(userId) {
  const session = getSession(userId);
  session.chatHistory = [];
}

export function recordEvent(type, summary, actorId = null) {
  state.recentEvents.unshift({
    type,
    summary: truncate(summary, 180),
    actorId: actorId ? String(actorId) : null,
    at: new Date().toISOString()
  });
  if (state.recentEvents.length > MAX_EVENTS) {
    state.recentEvents.length = MAX_EVENTS;
  }
}

export function recordError(source, message, env = {}, meta = {}) {
  state.metrics.aiErrors += source === "gemini" || source === "openrouter" ? 1 : 0;
  state.recentErrors.unshift({
    source,
    message: truncate(redactSecrets(message, env), 220),
    status: meta.status || null,
    model: meta.model || null,
    at: new Date().toISOString()
  });
  if (state.recentErrors.length > MAX_ERRORS) {
    state.recentErrors.length = MAX_ERRORS;
  }
}

export function recordAiSuccess(latencyMs, model) {
  const now = new Date().toISOString();
  state.metrics.aiRequests += 1;
  state.metrics.lastRequestAt = now;
  state.metrics.lastSuccessAt = now;
  state.metrics.lastAiLatencyMs = Math.round(latencyMs);
  state.metrics.lastModelUsed = model;
}

export function recordAiAttempt() {
  state.metrics.lastRequestAt = new Date().toISOString();
}

export function recordDbOperation(kind = "read") {
  if (kind === "write") state.metrics.dbWrites += 1;
  else state.metrics.dbReads += 1;
  state.metrics.lastDbSyncAt = new Date().toISOString();
}

export function saveDraft(draft) {
  state.drafts.set(draft.id, {
    ...draft,
    updatedAt: new Date().toISOString()
  });
  if (state.drafts.size > MAX_DRAFTS) {
    const oldest = state.drafts.keys().next().value;
    if (oldest) state.drafts.delete(oldest);
  }
  return state.drafts.get(draft.id);
}

export function getDraft(draftId) {
  return state.drafts.get(draftId) || null;
}

export function deleteDraft(draftId) {
  return state.drafts.delete(draftId);
}

export function listDraftsForUser(userId) {
  const uid = String(userId);
  return Array.from(state.drafts.values())
    .filter((d) => String(d.ownerId) === uid)
    .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));
}

export function recordGeneration(entry) {
  state.generationHistory.unshift({
    ...entry,
    at: new Date().toISOString()
  });
  if (state.generationHistory.length > MAX_GENERATIONS) {
    state.generationHistory.length = MAX_GENERATIONS;
  }
}

export function recordPublishedPost(entry) {
  state.publishedHistory.unshift({
    ...entry,
    publishedAt: new Date().toISOString()
  });
  if (state.publishedHistory.length > MAX_PUBLISHED) {
    state.publishedHistory.length = MAX_PUBLISHED;
  }
}

export function listPublishedPosts() {
  return state.publishedHistory;
}

export function cacheLinkMetadata(url, meta) {
  state.linkMetadataCache.set(url, { ...meta, cachedAt: Date.now() });
  if (state.linkMetadataCache.size > 120) {
    const oldest = state.linkMetadataCache.keys().next().value;
    if (oldest) state.linkMetadataCache.delete(oldest);
  }
}

export function getCachedLinkMetadata(url) {
  const item = state.linkMetadataCache.get(url);
  if (!item) return null;
  if (Date.now() - item.cachedAt > 6 * 3600_000) {
    state.linkMetadataCache.delete(url);
    return null;
  }
  return item;
}

export function recordChannelSnapshot(snapshot) {
  if (!snapshot || typeof snapshot.subscribers !== "number") return;
  const last = state.channelSnapshots[0];
  // Deduplicate snapshots within the same hour
  if (last && Date.now() - new Date(last.at).getTime() < 3600_000) {
    state.channelSnapshots[0] = { ...snapshot, at: last.at };
    return;
  }
  state.channelSnapshots.unshift({ ...snapshot, at: new Date().toISOString() });
  if (state.channelSnapshots.length > 60) state.channelSnapshots.length = 60;
}

export function resetStoreForTests() {
  state.webhookSyncedOrigins.clear();
  state.metrics = {
    totalUpdates: 0,
    aiRequests: 0,
    aiErrors: 0,
    dbReads: 0,
    dbWrites: 0,
    publishedPosts: 0,
    lastRequestAt: null,
    lastSuccessAt: null,
    lastAiLatencyMs: null,
    lastDbSyncAt: null
  };
  state.settings = {
    aiProvider: "gemini",
    activeModel: null,
    fallbackModel: null,
    openRouterModel: null,
    temperature: 0.68,
    enableDbContext: true,
    enableHistory: true,
    customContextNote: "",
    channelId: "",
    guestMode: "info"
  };
  state.channels = createDefaultChannelsMap();
  state.publishedChannelKeys = new Set();
  state.recentErrors = [];
  state.recentEvents = [];
  state.users.clear();
  state.sessions.clear();
  state.drafts.clear();
  state.generationHistory = [];
  state.publishedHistory = [];
  state.linkMetadataCache.clear();
  state.channelSnapshots = [];
  state.calendarState = {
    startDate: null,
    completedDays: new Set(),
    customTexts: new Map()
  };
  state.personalFallbackItems = [];
}
