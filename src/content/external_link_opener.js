(function () {
  const namespace = globalThis.UnipaExt || {};
  let observer = null;
  let enabled = true;
  let scheduled = false;

  function isExternalHttpLink(link) {
    const href = link.getAttribute("href") || "";
    if (!href || href.startsWith("#") || /^javascript:/i.test(href)) return false;
    try {
      const url = new URL(href, location.href);
      return ["http:", "https:"].includes(url.protocol) && url.hostname !== location.hostname;
    } catch (_) {
      return false;
    }
  }

  function scanAndApplyBlank(root = document) {
    if (!enabled) return;
    root.querySelectorAll?.("a[href]").forEach((link) => {
      if (!isExternalHttpLink(link)) return;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.dataset.unipaExternalLink = "true";
    });
  }

  function scheduleScan() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      scanAndApplyBlank();
    });
  }

  function start() {
    enabled = true;
    scanAndApplyBlank();
    if (observer) return;
    observer = new MutationObserver(scheduleScan);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  function stop() {
    enabled = false;
    observer?.disconnect();
    observer = null;
    document.querySelectorAll("a[data-unipa-external-link='true']").forEach((link) => {
      link.removeAttribute("data-unipa-external-link");
    });
  }

  function setEnabled(value) {
    enabled = Boolean(value);
  }

  namespace.externalLinkOpener = { start, stop, setEnabled };
  globalThis.UnipaExt = namespace;
})();
