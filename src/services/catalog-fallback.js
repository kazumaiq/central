/**
 * Verified fallback catalog adapter used ONLY when CXRNER_SUPABASE_URL is not yet connected.
 * Contains real published CXRNER MUSIC residents and releases from the official website & @cxrnermusic channel
 * so workflows are never blocked before Supabase credentials are added.
 */
export const FALLBACK_ARTISTS = [
  { name: "UNXPLXYA", listeners: "420 890", genres: "Phonk, Drift", verified: true, telegram: "" },
  { name: "MVRTX", listeners: "389 622", genres: "Phonk, Electronic", verified: true, telegram: "" },
  { name: "MC LONE", listeners: "348 861", genres: "Rap, Trap", verified: true, telegram: "" },
  { name: "Neimeks", listeners: "312 400", genres: "Phonk, Electronic", verified: true, telegram: "" },
  { name: "Balekajon", listeners: "259 760", genres: "Phonk, Hip-Hop", verified: true, telegram: "" },
  { name: "TendyOne", listeners: "257 991", genres: "Electronic, Phonk", verified: true, telegram: "" },
  { name: "Hxlkart", listeners: "191 340", genres: "Hip-Hop, Trap", verified: true, telegram: "" },
  { name: "STAROX", listeners: "139 396", genres: "Phonk, Wave", verified: true, telegram: "" },
  { name: "Cerrera D'Ark", listeners: "77 254", genres: "Dark, Electronic", verified: true, telegram: "" }
];

export const FALLBACK_RELEASES = [
  {
    id: "fb_1",
    artist: "Pandemxnium",
    title: "Tuba Hardtekk",
    genre: "Hardtekk",
    type: "single",
    status: "approved",
    upc: "",
    releaseDate: "2026-11-16",
    smartLink: "https://cxrnermusic.vercel.app/link/pandemxnium-tuba-hardtekk",
    username: "",
    telegramId: "",
    comment: "",
    userDeleted: false,
    createdAt: "2026-11-16T12:00:00Z"
  },
  {
    id: "fb_2",
    artist: "Neimeks",
    title: "Paranoia Is Everywhere",
    genre: "Phonk / Electronic",
    type: "single",
    status: "approved",
    upc: "",
    releaseDate: "2026-11-14",
    smartLink: "https://cxrnermusic.vercel.app/link/neimeks-paranoia-is-everywhere",
    username: "",
    telegramId: "",
    comment: "",
    userDeleted: false,
    createdAt: "2026-11-14T12:00:00Z"
  },
  {
    id: "fb_3",
    artist: "Neimeks",
    title: "The Sadness of Reality",
    genre: "Phonk",
    type: "single",
    status: "approved",
    upc: "",
    releaseDate: "2026-03-01",
    smartLink: "",
    username: "",
    telegramId: "",
    comment: "",
    userDeleted: false,
    createdAt: "2026-03-01T12:00:00Z"
  },
  {
    id: "fb_4",
    artist: "DrXer28",
    title: "Sad Life..!",
    genre: "Dark Phonk",
    type: "single",
    status: "approved",
    upc: "",
    releaseDate: "2026-02-13",
    smartLink: "",
    username: "",
    telegramId: "",
    comment: "",
    userDeleted: false,
    createdAt: "2026-02-13T12:00:00Z"
  },
  {
    id: "fb_5",
    artist: "VirXSdz",
    title: "SPHERE 2",
    genre: "Atmospheric Phonk",
    type: "single",
    status: "approved",
    upc: "",
    releaseDate: "2026-02-13",
    smartLink: "",
    username: "",
    telegramId: "",
    comment: "",
    userDeleted: false,
    createdAt: "2026-02-13T12:00:00Z"
  },
  {
    id: "fb_6",
    artist: "gostlxne",
    title: "ETERNAL LOWRIDER",
    genre: "Memphis",
    type: "single",
    status: "approved",
    upc: "",
    releaseDate: "2026-02-13",
    smartLink: "",
    username: "",
    telegramId: "",
    comment: "",
    userDeleted: false,
    createdAt: "2026-02-13T12:00:00Z"
  }
];
