// Executed on active tab ONLY when the user clicks "Audit This Tab".
// STRICT PRIVACY: NEVER reads or transmits document.cookie, localStorage auth tokens, or headers.

(() => {
  const canonical =
    document.querySelector('link[rel="canonical"]')?.getAttribute('href') ||
    window.location.href;
  const title =
    document.querySelector('meta[property="og:title"]')?.getAttribute('content') ||
    document.title ||
    '';
  const description =
    document.querySelector('meta[property="og:description"]')?.getAttribute('content') ||
    document.querySelector('meta[name="description"]')?.getAttribute('content') ||
    '';
  const creatorHandle =
    document.querySelector('meta[name="author"]')?.getAttribute('content') ||
    document.querySelector('link[itemprop="name"]')?.getAttribute('content') ||
    '';
  const captionNodes = Array.from(
    document.querySelectorAll('ytd-transcript-segment-renderer, article, main p')
  ).slice(0, 60);
  const visibleText = captionNodes
    .map((el) => (el.textContent || '').trim())
    .filter(Boolean)
    .join('\n')
    .slice(0, 12000);

  return {
    canonical_url: canonical,
    title: title.slice(0, 300),
    description: description.slice(0, 2000),
    creator_handle: creatorHandle.slice(0, 120),
    visible_text: visibleText,
  };
})();
