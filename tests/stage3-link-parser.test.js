import test from "node:test";
import assert from "node:assert/strict";

import {
  analyzeMusicLink,
  detectPlatformAndType,
  extractUrls,
  recommendFormatForLink
} from "../src/services/link-parser.js";
import { resetStoreForTests } from "../src/state/store.js";

test("Stage 3: Platform detection recognizes all 8+ required streaming platforms and material types", () => {
  assert.equal(detectPlatformAndType("https://soundcloud.com/neimeks/paranoia").platformKey, "soundcloud");
  assert.equal(detectPlatformAndType("https://youtu.be/dQw4w9WgXcQ").platformKey, "youtube");
  assert.equal(detectPlatformAndType("https://music.youtube.com/watch?v=abc123").platformKey, "youtube_music");
  assert.equal(detectPlatformAndType("https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC").platformKey, "spotify");
  assert.equal(detectPlatformAndType("https://open.spotify.com/artist/12345").materialType, "artist");
  assert.equal(detectPlatformAndType("https://music.yandex.ru/album/12345/track/67890").platformKey, "yandex");
  assert.equal(detectPlatformAndType("https://vk.com/music/album/-2000123_456").platformKey, "vk");
  assert.equal(detectPlatformAndType("https://music.apple.com/ru/album/sadness/1234567?i=1234568").platformKey, "apple");
  assert.equal(detectPlatformAndType("https://www.deezer.com/track/3135556").platformKey, "deezer");
  assert.equal(detectPlatformAndType("https://cxrnermusic.vercel.app/link/neimeks-paranoia").platformKey, "cxrner_link");

  const extracted = extractUrls("Зацени https://open.spotify.com/track/111, и https://music.yandex.ru/album/222!");
  assert.deepEqual(extracted, [
    "https://open.spotify.com/track/111",
    "https://music.yandex.ru/album/222"
  ]);
  assert.equal(recommendFormatForLink({ materialType: "track" }, 2), "friday_drop");
  assert.equal(recommendFormatForLink({ materialType: "artist" }, 1), "artist_intro");
});

test("Stage 3: Link analyzer extracts real metadata via oEmbed/API and refuses to hallucinate when anti-bot blocks metadata", async () => {
  resetStoreForTests();

  // Case A: Spotify oEmbed + OG returns artist, title, and cover image
  const spotifyMeta = await analyzeMusicLink("https://open.spotify.com/track/test123", {
    __linkFetch: async (url) => {
      if (String(url).includes("/oembed")) {
        return new Response(
          JSON.stringify({
            title: "Neimeks — Paranoia Is Everywhere",
            thumbnail_url: "https://i.scdn.co/image/cover123.jpg"
          }),
          { status: 200 }
        );
      }
      return new Response("<html></html>", { status: 200 });
    }
  });

  assert.equal(spotifyMeta.isComplete, true);
  assert.equal(spotifyMeta.artist, "Neimeks");
  assert.equal(spotifyMeta.title, "Paranoia Is Everywhere");
  assert.equal(spotifyMeta.coverUrl, "https://i.scdn.co/image/cover123.jpg");

  // Case B: Yandex anti-bot returns "Вы не робот?" -> MUST NOT hallucinate; marks missingFields!
  const blockedMeta = await analyzeMusicLink("https://music.yandex.ru/album/99999/track/88888", {
    __linkFetch: async () =>
      new Response("<html><head><title>Вы не робот?</title></head><body>Captcha</body></html>", {
        status: 200
      })
  });

  assert.equal(blockedMeta.platform, "Яндекс Музыка");
  assert.equal(blockedMeta.isComplete, false);
  assert.equal(blockedMeta.title, "");
  assert.equal(blockedMeta.artist, "");
  assert.ok(blockedMeta.missingFields.includes("название релиза"));
  assert.ok(blockedMeta.missingFields.includes("имя артиста"));
});
