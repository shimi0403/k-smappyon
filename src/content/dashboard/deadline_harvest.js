(function () {
  const namespace = globalThis.UnipaExt || {};

  // 期限行テキストから課題/アンケート候補を抽出する純パーサ。
  // signPortal badge が取れない構造変化 (PrimeFaces側のclass変更等) への fallback 用。
  // lesson はテキストから推定しない (科目名と誤認誘発を防ぐ)。DOM文脈の hint のみ受け付ける。
  const FULL_DATE_RE = /(\d{4})[\/\-年](\d{1,2})[\/\-月](\d{1,2})日?(?:\([^)]*\)|（[^）]*）)?(?:\s*(\d{1,2}):(\d{2}))?/g;
  const SHORT_DATE_RE = /(?<![\d\/:])(\d{1,2})[\/](\d{1,2})(?:\([^)]*\)|（[^）]*）)?(?:\s*(\d{1,2}):(\d{2}))?/;
  const DEADLINE_LABEL_RE = /(?:提出|申込|回答)?期限(?:日|時刻|を含む)?[：:]?\s*/g;
  const TRAILING_NOISE_RE = /(?:まで|以下同様)\s*[。.]?\s*$/;

  function collapseSpaces(value) {
    return String(value || "").replace(/[\s\u3000]+/g, " ").trim();
  }

  function findDateText(raw) {
    const text = String(raw || "");
    const full = Array.from(text.matchAll(FULL_DATE_RE));
    if (full.length) return full[full.length - 1][0].trim();
    const partial = text.match(SHORT_DATE_RE);
    return partial ? partial[0].trim() : null;
  }

  function cleanTitle(raw, dateText) {
    let value = String(raw || "");
    if (dateText) value = value.split(dateText).join(" ");
    value = value
      .replace(/【[^】]*】/g, " ")
      .replace(DEADLINE_LABEL_RE, " ")
      .replace(TRAILING_NOISE_RE, "");
    value = collapseSpaces(value)
      // 先頭の飾り記号・区切りを落とす
      .replace(/^[・*※■◆●○▶►▸>＞:\s]+/, "")
      .replace(/[\s\u3000]*[／/|｜、,，:\s]*[-–ー]*\s*$/, "");
    return value;
  }

  // hints: { title, lesson } は DOM 側の特定 (textTitle要素 / 科目列) を優先させる。
  function parseCandidate(rawText, hints = {}) {
    const raw = String(rawText || "");
    if (!raw.trim()) return null;

    const classification = namespace.classificationUtils?.classify?.(raw) || null;
    if (!classification) return null;

    const dateText = findDateText(raw);
    if (!dateText) return null;

    const title = collapseSpaces(hints.title) || cleanTitle(raw, dateText);
    if (!title) return null;

    const lesson = collapseSpaces(hints.lesson) || null;

    return { type: classification, title, date: dateText, lesson };
  }

  namespace.deadlineHarvest = { parseCandidate, cleanTitle, findDateText };
  globalThis.UnipaExt = namespace;
})();
