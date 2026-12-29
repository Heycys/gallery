// Run before the fonts, stills or live window start. The unprefixed URL is the
// entry point. A link to /zh/ always means Chinese, even on an English phone.
{
  const key = "gallery-site-language";
  const { zh, manual } = document.currentScript.dataset;
  // The two manuals have different heading IDs. Keep deep links in their original language.
  if (zh && !(manual && location.hash)) {
    let choice;
    try { choice = localStorage.getItem(key); } catch { /* private browsing */ }
    const languages = navigator.languages?.length ? navigator.languages : [navigator.language];
    const first = languages.find((tag) => /^(zh|en)(-|$)/i.test(tag));
    const english = new URLSearchParams(location.search).get("lang") === "en";
    if (!english && (choice === "zh" || (choice !== "en" && /^zh/i.test(first)))) {
      location.replace(zh + location.search + location.hash);
    }
  }

  // Remember only a deliberate switch. The page sets the section on the link
  // first, so a browser without storage can still follow it to English.
  addEventListener("click", (event) => {
    const link = event.target.closest?.("a[hreflang]");
    if (!link || event.defaultPrevented) return;
    const language = link.hreflang === "en" ? "en" : "zh";
    try { localStorage.setItem(key, language); }
    catch { if (language === "en") link.search = "?lang=en"; }
  });
}
