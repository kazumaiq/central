import { cacheLinkMetadata, getCachedLinkMetadata } from "../state/store.js";
import { truncate } from "../utils/format.js";

const URL_REGEX = /https?:\/\/[^\s<>()[\]"']+/gi;

const GENERIC_BLOCKED_TITLES = [
  /^яндекс\s*музыка/i,
  /^вы\s+не\s+робот/i,
  /^ошибка/i,
  /^вконтакте$/i,
  /^vk\s*\|\s*вконтакте/i,
  /^музыка\s+вконтакте$/i,
  /^spotify\s*[-–—]\s*web\s+player/i,
  /^soundcloud\s*[-–—]/i,
  /^youtube$/i,
  /^youtube\s+music$/i,
  /^just\s+a\s+moment/i,
  /^attention\s+required/i,
  /^access\s+denied/i,
  /^403\s+forbidden/i,
  /^404\s+not\s+found/i
];

export function extractUrls(text = "") {
  const matches = String(text || "").match(URL_REGEX) || [];
  const cleaned = matches
    .map((u) => u.replace(/[.,!;?]+$/, "").trim())
    .filter((u) => {
      try {
        const parsed = new URL(u);
        return parsed.protocol === "http:" || parsed.protocol === "https:";
      } catch {
        return false;
      }
    });
  return Array.from(new Set(cleaned));
}

export function validateHttpUrl(rawUrl = "") {
  try {
    const parsed = new URL(String(rawUrl).trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function detectPlatformAndType(rawUrl = "") {
  let u;
  try {
    u = new URL(rawUrl);
  } catch {
    return { platform: "Неизвестная ссылка", platformKey: "unknown", materialType: "unknown" };
  }

  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const path = u.pathname.toLowerCase();

  if (host.includes("soundcloud.com")) {
    const segs = path.split("/").filter(Boolean);
    const materialType =
      segs.length === 1 ? "artist" : path.includes("/sets/") ? "album" : "track";
    return { platform: "SoundCloud", platformKey: "soundcloud", materialType };
  }

  if (host === "music.youtube.com") {
    const materialType = path.includes("/channel/") ? "artist" : path.includes("/playlist") ? "album" : "track";
    return { platform: "YouTube Music", platformKey: "youtube_music", materialType };
  }

  if (host === "youtube.com" || host === "m.youtube.com" || host === "youtu.be") {
    const materialType = path.startsWith("/@") || path.includes("/channel/") ? "artist" : "video";
    return { platform: "YouTube", platformKey: "youtube", materialType };
  }

  if (host.includes("spotify.com") || host === "spotify.link") {
    const materialType = path.includes("/artist/")
      ? "artist"
      : path.includes("/album/")
        ? "album"
        : path.includes("/playlist/")
          ? "playlist"
          : "track";
    return { platform: "Spotify", platformKey: "spotify", materialType };
  }

  if (host.startsWith("music.yandex.")) {
    const materialType = path.includes("/artist/")
      ? "artist"
      : path.includes("/track/")
        ? "track"
        : path.includes("/album/")
          ? "album"
          : "track";
    return { platform: "Яндекс Музыка", platformKey: "yandex", materialType };
  }

  if (host === "vk.com" || host === "m.vk.com" || host === "vk.ru" || host === "boom.ru") {
    const materialType = path.includes("/artist/")
      ? "artist"
      : path.includes("playlist") || path.includes("album")
        ? "album"
        : "track";
    return { platform: "VK Music", platformKey: "vk", materialType };
  }

  if (host === "music.apple.com") {
    const materialType = path.includes("/artist/")
      ? "artist"
      : u.searchParams.has("i")
        ? "track"
        : path.includes("/album/")
          ? "album"
          : "track";
    return { platform: "Apple Music", platformKey: "apple", materialType };
  }

  if (host.includes("deezer.com") || host.includes("dzr.page.link") || host.includes("deezer.page.link")) {
    const materialType = path.includes("/artist/")
      ? "artist"
      : path.includes("/album/")
        ? "album"
        : "track";
    return { platform: "Deezer", platformKey: "deezer", materialType };
  }

  if (host.includes("cxrnermusic")) {
    return { platform: "CXRNER LINK", platformKey: "cxrner_link", materialType: "smart_link" };
  }

  if (
    host.includes("band.link") ||
    host.includes("bnd.lc") ||
    host.includes("onerpm.link") ||
    host.includes("bfan.link") ||
    host.includes("ffm.to")
  ) {
    return { platform: "Smart Link", platformKey: "smart_link", materialType: "smart_link" };
  }

  return { platform: host, platformKey: "other", materialType: "track" };
}

function decodeHtmlEntities(str = "") {
  return String(str)
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#039;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/\s+/g, " ")
    .trim();
}

function isBlockedGenericTitle(title = "") {
  const t = String(title || "").trim();
  if (!t || t.length < 2) return true;
  return GENERIC_BLOCKED_TITLES.some((re) => re.test(t));
}

function splitArtistAndTitle(rawTitle = "", fallbackAuthor = "") {
  let cleaned = String(rawTitle || "")
    .replace(/\s*\|\s*(Spotify|Яндекс Музыка|VK Музыка|Apple Music|SoundCloud|Deezer|BandLink).*$/i, "")
    .replace(/\s*[-–—]\s*слушать\s+онлайн.*$/i, "")
    .replace(/\s+on\s+Apple\s+Music$/i, "")
    .replace(/^Stream\s+/i, "")
    .replace(/\s+by\s+([^|]+?)(\s*\|\s*Listen.*)?$/i, (_, author) => ` — ${author.trim()}`)
    .trim();

  const cleanAuthor = String(fallbackAuthor || "")
    .replace(/\s*-\s*Topic$/i, "")
    .trim();

  // Pattern: "Artist — Track" or "Artist - Track"
  const dashMatch = cleaned.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (dashMatch) {
    const left = dashMatch[1].trim();
    const right = dashMatch[2].trim();
    if (cleanAuthor && right.toLowerCase() === cleanAuthor.toLowerCase()) {
      return { artist: right, title: left };
    }
    return { artist: left, title: right };
  }

  return {
    artist: cleanAuthor || "",
    title: cleaned
  };
}

function parseOpenGraphTags(html = "") {
  const getMeta = (prop) => {
    const re1 = new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, "i");
    const re2 = new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, "i");
    return decodeHtmlEntities(html.match(re1)?.[1] || html.match(re2)?.[1] || "");
  };

  const ogTitle = getMeta("og:title") || getMeta("twitter:title");
  const pageTitle = decodeHtmlEntities(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "");
  const ogDescription = getMeta("og:description") || getMeta("description");
  const ogImage = getMeta("og:image") || getMeta("twitter:image");
  const musician = getMeta("music:musician_description") || getMeta("author");

  return {
    rawTitle: ogTitle || pageTitle,
    description: ogDescription,
    coverUrl: validateHttpUrl(ogImage) || "",
    musician
  };
}

async function tryAppleMusicLookup(rawUrl, fetchImpl) {
  const u = new URL(rawUrl);
  const trackId = u.searchParams.get("i");
  const pathIds = u.pathname.match(/\/(\d{6,15})(?:$|\?)/);
  const lookupId = trackId || pathIds?.[1];
  if (!lookupId) return null;

  const countryMatch = u.pathname.match(/^\/([a-z]{2})\//i);
  const country = countryMatch ? countryMatch[1].toLowerCase() : "ru";

  const res = await fetchImpl(
    `https://itunes.apple.com/lookup?id=${encodeURIComponent(lookupId)}&country=${country}`,
    { signal: AbortSignal.timeout(5000) }
  );
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  const item = data?.results?.[0];
  if (!item) return null;

  const cover = item.artworkUrl100
    ? String(item.artworkUrl100).replace(/\/\d+x\d+bb\./, "/1000x1000bb.")
    : "";

  if (item.wrapperType === "artist") {
    return {
      artist: item.artistName || "",
      title: item.artistName || "",
      genre: item.primaryGenreName || "",
      coverUrl: cover,
      materialType: "artist"
    };
  }

  return {
    artist: item.artistName || "",
    title: item.trackName || item.collectionName || "",
    genre: item.primaryGenreName || "",
    releaseDate: item.releaseDate ? String(item.releaseDate).slice(0, 10) : "",
    coverUrl: cover,
    materialType: item.wrapperType === "track" ? "track" : "album"
  };
}

async function tryDeezerLookup(rawUrl, fetchImpl) {
  const u = new URL(rawUrl);
  const match = u.pathname.match(/\/(track|album|artist)\/(\d+)/i);
  if (!match) return null;

  const [, kind, id] = match;
  const res = await fetchImpl(`https://api.deezer.com/${kind.toLowerCase()}/${id}`, {
    signal: AbortSignal.timeout(5000)
  });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  if (!data || data.error) return null;

  if (kind.toLowerCase() === "artist") {
    return {
      artist: data.name || "",
      title: data.name || "",
      coverUrl: data.picture_xl || data.picture_big || "",
      materialType: "artist"
    };
  }

  return {
    artist: data.artist?.name || "",
    title: data.title || "",
    coverUrl: data.album?.cover_xl || data.cover_xl || data.album?.cover_big || "",
    releaseDate: data.release_date || "",
    materialType: kind.toLowerCase()
  };
}

async function tryOEmbedLookup(rawUrl, platformKey, fetchImpl) {
  let endpoint = null;
  if (platformKey === "spotify") {
    endpoint = `https://open.spotify.com/oembed?url=${encodeURIComponent(rawUrl)}`;
  } else if (platformKey === "soundcloud") {
    endpoint = `https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(rawUrl)}`;
  } else if (platformKey === "youtube" || platformKey === "youtube_music") {
    endpoint = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(rawUrl)}`;
  }
  if (!endpoint) return null;

  const res = await fetchImpl(endpoint, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  if (!data?.title) return null;

  const { artist, title } = splitArtistAndTitle(data.title, data.author_name || "");
  return {
    artist,
    title,
    coverUrl: validateHttpUrl(data.thumbnail_url || "") || "",
    description: truncate(data.description || "", 240)
  };
}

async function tryHtmlOpenGraphLookup(rawUrl, fetchImpl) {
  const res = await fetchImpl(rawUrl, {
    method: "GET",
    redirect: "follow",
    headers: {
      "user-agent": "Mozilla/5.0 (compatible; TelegramBot/1.0; +https://core.telegram.org/bots/webhooks)",
      "accept-language": "ru-RU,ru;q=0.9,en;q=0.8"
    },
    signal: AbortSignal.timeout(5500)
  });

  if (!res.ok) return null;
  const html = (await res.text()).slice(0, 120_000);
  const og = parseOpenGraphTags(html);

  if (isBlockedGenericTitle(og.rawTitle)) {
    return null;
  }

  // Extract Spotify / Yandex description hints like "Artist · Song · 2026"
  let artistHint = og.musician || "";
  if (!artistHint && og.description) {
    const dotParts = og.description.split(/\s*[·•]\s*/);
    if (dotParts.length >= 2 && dotParts[0].length < 50) {
      artistHint = dotParts[0].trim();
    }
  }

  const { artist, title } = splitArtistAndTitle(og.rawTitle, artistHint);
  return {
    artist,
    title,
    coverUrl: og.coverUrl,
    description: truncate(og.description, 260),
    resolvedUrl: res.url || rawUrl
  };
}

/**
 * Analyzes a music link without ever inventing artist, title, genre, or stats.
 * Explicitly flags missingFields when metadata is blocked or unavailable.
 */
export async function analyzeMusicLink(rawUrl, env = {}) {
  const validUrl = validateHttpUrl(rawUrl);
  if (!validUrl) {
    return {
      ok: false,
      url: rawUrl,
      platform: "Некорректный URL",
      platformKey: "invalid",
      materialType: "unknown",
      isComplete: false,
      missingFields: ["url", "artist", "title"]
    };
  }

  const cached = getCachedLinkMetadata(validUrl);
  if (cached) return cached;

  const fetchImpl = env.__linkFetch || fetch;
  const detected = detectPlatformAndType(validUrl);

  let extracted = null;

  try {
    if (detected.platformKey === "apple") {
      extracted = await tryAppleMusicLookup(validUrl, fetchImpl);
    } else if (detected.platformKey === "deezer") {
      extracted = await tryDeezerLookup(validUrl, fetchImpl);
    } else if (["spotify", "soundcloud", "youtube", "youtube_music"].includes(detected.platformKey)) {
      extracted = await tryOEmbedLookup(validUrl, detected.platformKey, fetchImpl);
    }
  } catch {
    // Proceed to HTML OpenGraph fallback
  }

  // Enrich missing artist/cover via HTML OpenGraph if needed
  if (!extracted || !extracted.title || (!extracted.artist && detected.materialType !== "artist")) {
    try {
      const ogData = await tryHtmlOpenGraphLookup(validUrl, fetchImpl);
      if (ogData) {
        extracted = {
          ...ogData,
          ...extracted,
          artist: extracted?.artist || ogData.artist || "",
          title: extracted?.title || ogData.title || "",
          coverUrl: extracted?.coverUrl || ogData.coverUrl || "",
          description: extracted?.description || ogData.description || ""
        };
      }
    } catch {
      // Network or anti-bot block — handled safely below without hallucination
    }
  }

  const materialType = extracted?.materialType || detected.materialType;
  const artist = String(extracted?.artist || "").trim();
  const title = String(extracted?.title || "").trim();
  const genre = String(extracted?.genre || "").trim();
  const coverUrl = String(extracted?.coverUrl || "").trim();
  const description = String(extracted?.description || "").trim();

  const missingFields = [];
  if (materialType === "artist") {
    if (!artist && !title) missingFields.push("имя артиста");
  } else {
    if (!title) missingFields.push("название релиза");
    if (!artist) missingFields.push("имя артиста");
  }

  const result = {
    ok: true,
    url: validUrl,
    platform: detected.platform,
    platformKey: detected.platformKey,
    materialType,
    artist: artist || (materialType === "artist" ? title : ""),
    title,
    genre,
    releaseDate: extracted?.releaseDate || "",
    coverUrl,
    description,
    isComplete: missingFields.length === 0,
    missingFields
  };

  if (result.isComplete) {
    cacheLinkMetadata(validUrl, result);
  }

  return result;
}

export function recommendFormatForLink(meta, totalLinksCount = 1) {
  if (totalLinksCount >= 2) return "friday_drop";
  if (!meta) return "release";
  if (meta.materialType === "artist") return "artist_intro";
  if (meta.materialType === "playlist") return "best_comp";
  return "release";
}
