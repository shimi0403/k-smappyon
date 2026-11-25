(function () {
  const namespace = globalThis.UnipaExt || {};
  let observer = null;
  let enabled = true;
  let scheduled = false;
  const pendingRoots = new Set();
  const checkedHref = new WeakMap();

  function isExternalHttpLink(link) {
    const href = link.getAttribute("href") || "";
    if (!href || href.startsWith("#") || /^javascript:/i.test(href)) return false;
    if (checkedHref.get(link) === href) return false;
    try {
      const url = new URL(href, location.href);
      const external = ["http:", "https:"].includes(url.protocol) && url.hostname !== location.hostname;
      if (!external) checkedHref.set(link, href);
      return external;
    } catch (_) {
      checkedHref.set(link, href);
      return false;
    }
  }

  function applyLink(link) {
    if (!link || link.dataset?.unipaExternalLink === "true") return;
    if (!isExternalHttpLink(link)) return;
    if (!("unipaOrigTarget" in link.dataset)) {
      link.dataset.unipaOrigTarget = link.getAttribute("target") ?? "";
      link.dataset.unipaOrigRel = link.getAttribute("rel") ?? "";
    }
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.dataset.unipaExternalLink = "true";
  }

  function scanAndApplyBlank(root = document) {
    if (!enabled || !root) return;
    if (root.matches?.("a[href]")) applyLink(root);
    root.querySelectorAll?.("a[href]:not([data-unipa-external-link='true'])").forEach(applyLink);
  }

  function flushPending() {
    scheduled = false;
    if (!enabled) {
      pendingRoots.clear();
      return;
    }
    const roots = Array.from(pendingRoots);
    pendingRoots.clear();
    if (!roots.length) {
      scanAndApplyBlank(document);
      return;
    }
    roots.forEach((root) => {
      if (root === document || root.isConnected) scanAndApplyBlank(root);
    });
  }

  function scheduleScan(mutations) {
    if (Array.isArray(mutations)) {
      if (namespace.utils?.isExtensionMutationOnly?.(mutations)) return;
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes || []) {
          if (node.nodeType === 1 && !namespace.utils?.isExtensionNode?.(node)) pendingRoots.add(node);
        }
      }
      if (!pendingRoots.size) return;
    } else {
      pendingRoots.add(document);
    }
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(flushPending);
  }

  function start() {
    enabled = true;
    scanAndApplyBlank();
    if (observer) return;
    const watchRoot = namespace.utils?.getObserveBodyRoot?.() || document.documentElement;
    if (!watchRoot) return;
    observer = new MutationObserver(scheduleScan);
    observer.observe(watchRoot, { childList: true, subtree: true });
  }

  function stop() {
    enabled = false;
    scheduled = false;
    pendingRoots.clear();
    observer?.disconnect();
    observer = null;
    document.querySelectorAll("a[data-unipa-external-link='true']").forEach((link) => {
      if ("unipaOrigTarget" in link.dataset) {
        if (link.dataset.unipaOrigTarget) link.setAttribute("target", link.dataset.unipaOrigTarget);
        else link.removeAttribute("target");
        delete link.dataset.unipaOrigTarget;
      }
      if ("unipaOrigRel" in link.dataset) {
        if (link.dataset.unipaOrigRel) link.setAttribute("rel", link.dataset.unipaOrigRel);
        else link.removeAttribute("rel");
        delete link.dataset.unipaOrigRel;
      }
      link.removeAttribute("data-unipa-external-link");
    });
  }

  function setEnabled(value) {
    enabled = Boolean(value);
  }

  namespace.externalLinkOpener = { start, stop, setEnabled };
  globalThis.UnipaExt = namespace;
})();
