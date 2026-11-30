import { redactSecrets, truncate } from "../utils/format.js";

const MAX_HISTORY_MESSAGES = 12;
const MAX_HISTORY_CHARS = 8000;
const MAX_ERRORS = 15;
const MAX_EVENTS = 30;
const MAX_USERS = 200;
const MAX_DRAFTS = 40;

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
  settings: {
    activeModel: null, // falls back to env.GEMINI_MODEL
    fallbackModel: null, // falls back to env.GEMINI_FALLBACK_MODEL
    temperature: 0.65,
    enableDbContext: true,
    enableHistory: true,
    customContextNote: "",
    channelId: "", // fallback to env.TELEGRAM_CHANNEL_ID
    guestMode: "info" // "info" (branded card + FAQ) | "strict" (closed message)
  },
  recentErrors: [],
  recentEvents: [],
  users: new Map(),
  sessions: new Map(),
  drafts: new Map(),
  personalFallbackItems: []
};

export function getSystemState() {
  return state;
}

export function getSettings(env = {}) {
  return {
    activeModel: state.settings.activeModel || env.GEMINI_MODEL || "gemini-3.8-flash",
    fallbackModel: state.settings.fallbackModel || env.GEMINI_FALLBACK_MODEL || "gemini-3.5-flash-lite",
    temperature: state.settings.temperature,
    enableDbContext: state.settings.enableDbContext,
    enableHistory: state.settings.enableHistory,
    customContextNote: state.settings.customContextNote,
    channelId: state.settings.channelId || env.TELEGRAM_CHANNEL_ID || "",
    guestMode: state.settings.guestMode
  };
}

export function updateSettings(patch = {}) {
  Object.assign(state.settings, patch);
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
      activeFlow: null, // { type, meta, updatedAt }
      chatHistory: [],
      lastPrompt: "",
      activeDraftId: null,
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
  // Expire stale input flows after 30 minutes so users never get stuck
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
  state.metrics.aiErrors += source === "gemini" ? 1 : 0;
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
    activeModel: null,
    fallbackModel: null,
    temperature: 0.65,
    enableDbContext: true,
    enableHistory: true,
    customContextNote: "",
    channelId: "",
    guestMode: "info"
  };
  state.recentErrors = [];
  state.recentEvents = [];
  state.users.clear();
  state.sessions.clear();
  state.drafts.clear();
  state.personalFallbackItems = [];
}
