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
    trialDays: 3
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
