(() => {
  "use strict";

  /*
   * Original site styles are always preserved (visual restyling removed).
   * This module only maintains the html state class used by extension CSS.
   */
  let modeResolved = false;
  let originalUiEnabled = false;

  function applyDocumentMode() {
    const html = document.documentElement;
    if (!html) return;
    html.classList.toggle("unipa-ext-active", modeResolved && !originalUiEnabled);
  }

  function resolveModeFromDataset() {
    const value = document.documentElement?.dataset?.unipaOriginalUi;
    if (value !== "true" && value !== "false") return;
    modeResolved = true;
    originalUiEnabled = value === "true";
    applyDocumentMode();
  }

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes" && record.target === document.documentElement) {
        resolveModeFromDataset();
      }
    }
  });

  observer.observe(document, {
    attributes: true,
    attributeFilter: ["data-unipa-original-ui"]
  });

  resolveModeFromDataset();
  document.addEventListener("DOMContentLoaded", () => {
    resolveModeFromDataset();
  }, { once: true });
})();
