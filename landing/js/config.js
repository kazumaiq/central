/**
 * Centralized external links & analytics hook for NODERA Landing.
 * Update telegramBotUrl when finalizing the public @username in @BotFather.
 */
export const NODERA_CONFIG = {
  brandName: "NODERA",
  telegramBotUrl: "https://t.me/cxrner_central_bot?start=nodera_web",
  ownerContactUrl: "https://t.me/kazumaiq",
  pricing: {
    planName: "NODERA ACCESS",
    priceRub: 999,
    durationDays: 90,
    trialDays: 3,
    promo: {
      code: "NY2027",
      discountPercent: 20,
      promoPriceRub: 799,
      startsAt: "2026-12-03T00:00:00+03:00",
      endsAt: "2026-12-10T23:59:59+03:00",
      endsLabel: "до 10 декабря"
    }
  },
  trackCta(label, location) {
    // Ready for Plausible / Yandex Metrika / PostHog integration
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("nodera:cta_click", {
          detail: { label, location, at: Date.now() }
        })
      );
    }
  }
};
