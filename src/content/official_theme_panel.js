(function () {
  "use strict";

  const namespace = globalThis.UnipaExt || {};
  const { el } = namespace.utils || {};
  const OFFICIAL_THEME_ROOT_ID = "unipa-official-theme-settings";
  let currentSettings = null;
  let officialThemeBgUrl = "";
  let officialThemeBgLoaded = false;
  let officialThemeSaveTimer = null;
  let officialThemeStatusTimer = null;

  const themeColorPatch = (c) => ({
    customThemeEnabled: true,
    customThemeBg: c.bg,
    customThemeSurface: c.surface,
    customThemeText: c.text,
    customThemeAccent: c.accent
  });

  function getOfficialProAccess() {
    if (namespace.proPreview?.getAccess) return namespace.proPreview.getAccess();
    return { proActive: true, customTheme: true, customBg: true, dashboard: true };
  }

  function detectProPreviewTargetsForPatch(patch) {
    const access = getOfficialProAccess();
    const keys = Object.keys(patch || {});
    const targets = [];
    if (!access.customTheme && keys.some((k) => k.startsWith("customTheme") || k === "customBgAutoThemeEnabled")) {
      targets.push("customTheme");
    }
    if (!access.customBg && keys.some((k) => k.startsWith("customBg"))) {
      targets.push("customBg");
    }
    return targets;
  }

  function setOfficialThemeStatus(message, tone = "info") {
    const elStatus = document.querySelector(`#${OFFICIAL_THEME_ROOT_ID} .unipa-official-theme-status`);
    if (!elStatus) return;
    clearTimeout(officialThemeStatusTimer);
    elStatus.textContent = message || "";
    elStatus.dataset.tone = tone;
    if (message && tone !== "error") {
      officialThemeStatusTimer = setTimeout(() => {
        if (elStatus.isConnected) {
          const access = getOfficialProAccess();
          elStatus.textContent = access.licensingEnabled && (!access.customTheme || !access.customBg)
            ? "Pro 限定機能はプレビューのみ反映されます"
            : "変更は自動保存されます";
          elStatus.dataset.tone = "muted";
        }
      }, 3200);
    }
  }

  function resolveEffectiveModeForOfficialAuto(modeValue) {
    const mode = String(modeValue || currentSettings?.themeMode || "system");
    const prefersDark = Boolean(window.matchMedia?.("(prefers-color-scheme: dark)")?.matches);
    return namespace.themeUtils?.resolveThemeMode?.(mode, prefersDark) || (prefersDark ? "dark" : "light");
  }

  async function extractAutoColorPatch(dataUrl, modeValue = currentSettings?.themeMode) {
    if (!dataUrl) return null;
    const effMode = resolveEffectiveModeForOfficialAuto(modeValue);
    const derived = await namespace.themeUtils?.extractThemeFromDataUrl?.(dataUrl, effMode).catch(() => null);
    return derived ? { effMode, colors: themeColorPatch(derived) } : null;
  }

  async function persistOfficialThemePatch(patch, { statusText = "保存しました", immediate = true } = {}) {
    const run = async () => {
      const previewTargets = detectProPreviewTargetsForPatch(patch);
      if (previewTargets.length && (patch.customThemeEnabled === true || patch.customBgEnabled === true || currentSettings?.customThemeEnabled === true || currentSettings?.customBgEnabled === true)) {
        namespace.proPreview?.start?.(previewTargets);
      }
      const next = await namespace.storage.setSettings(patch);
      currentSettings = next;
      namespace.storage?.sendMessage?.({ type: "UNIPA_SETTINGS_CHANGED" }).catch?.(() => {});
      if (previewTargets.length && (next.customThemeEnabled === true || next.customBgEnabled === true)) {
        namespace.proPreview?.start?.(previewTargets);
      }
      syncOfficialThemeUi(next);
      if (statusText) {
        const suffix = previewTargets.length ? "（30秒プレビュー中・常時適用は Pro 限定）" : "";
        setOfficialThemeStatus(`${statusText}${suffix}`, "saved");
      }
    };
    clearTimeout(officialThemeSaveTimer);
    if (immediate) return run().catch(() => setOfficialThemeStatus("設定の保存に失敗しました", "error"));
    officialThemeSaveTimer = setTimeout(() => {
      run().catch(() => setOfficialThemeStatus("設定の保存に失敗しました", "error"));
    }, 120);
    return Promise.resolve();
  }

  async function loadOfficialThemeBgUrl() {
    const bgKey = namespace.constants?.storageKeys?.customBgImage || "unipa.custom.bg-image";
    try {
      const bag = await namespace.storage.read(bgKey);
      const raw = typeof bag?.[bgKey] === "string" ? bag[bgKey] : "";
      officialThemeBgUrl = namespace.themeUtils?.isValidBackgroundImageDataUrl?.(raw) ? raw : "";
    } catch (_error) {
      officialThemeBgUrl = "";
    }
    officialThemeBgLoaded = true;
    syncOfficialThemeBgPreview();
  }

  function syncOfficialThemeBgPreview() {
    const root = document.getElementById(OFFICIAL_THEME_ROOT_ID);
    if (!root) return;
    const valid = Boolean(namespace.themeUtils?.isValidBackgroundImageDataUrl?.(officialThemeBgUrl));
    const wrap = root.querySelector(".unipa-official-bg-preview");
    const fillEl = root.querySelector(".unipa-official-bg-fill");
    const img = root.querySelector(".unipa-official-bg-preview img");
    const empty = root.querySelector(".unipa-official-bg-placeholder");
    const meta = root.querySelector(".unipa-official-bg-meta");
    const clearBtn = root.querySelector("[data-official-action='clear-bg']");
    const resetBtn = root.querySelector("[data-official-action='reset-bg-transform']");
    wrap?.classList.toggle("is-empty", !valid);
    if (fillEl) {
      fillEl.style.backgroundImage = valid ? `url("${officialThemeBgUrl}")` : "";
    }
    if (img) {
      img.hidden = !valid;
      if (valid) img.src = officialThemeBgUrl;
      else img.removeAttribute("src");
    }
    if (empty) empty.hidden = valid;
    if (meta) {
      meta.textContent = valid
        ? `設定済み（約 ${Math.max(1, Math.round((officialThemeBgUrl.length * 0.75) / 1024))} KB）`
        : "背景画像は未設定です";
    }
    [clearBtn, resetBtn].forEach((btn) => {
      if (!btn) return;
      btn.disabled = !valid;
      btn.classList.toggle("ui-state-disabled", !valid);
    });
  }

  function syncBg(dataUrl) {
    officialThemeBgUrl = namespace.themeUtils?.isValidBackgroundImageDataUrl?.(dataUrl) ? dataUrl : "";
    officialThemeBgLoaded = true;
    syncOfficialThemeBgPreview();
  }

  function createOfficialSwitch(key, ariaLabel, onToggle) {
    const sw = el("div", "ui-inputswitch ui-widget ui-widget-content ui-corner-all unipa-official-switch");
    sw.dataset.officialSwitch = key;
    sw.setAttribute("role", "switch");
    sw.setAttribute("aria-checked", "false");
    sw.setAttribute("aria-label", ariaLabel);
    sw.tabIndex = 0;

    const offPart = el("div", "ui-inputswitch-off");
    offPart.append(el("span", "", "いいえ"));
    const onPart = el("div", "ui-inputswitch-on ui-state-active");
    onPart.append(el("span", "", "はい"));
    sw.append(offPart, onPart, el("div", "ui-inputswitch-handle ui-state-default"));

    const trigger = (event) => {
      event.preventDefault();
      if (!sw.classList.contains("ui-state-disabled")) onToggle(sw.getAttribute("aria-checked") !== "true");
    };
    sw.addEventListener("click", trigger);
    sw.addEventListener("keydown", (event) => {
      if (event.key === " " || event.key === "Enter") trigger(event);
    });
    return sw;
  }

  function setOfficialSwitchState(sw, checked, disabled = false) {
    if (!sw) return;
    sw.classList.toggle("is-on", Boolean(checked));
    sw.classList.toggle("ui-state-disabled", Boolean(disabled));
    sw.setAttribute("aria-checked", String(Boolean(checked)));
    sw.setAttribute("aria-disabled", String(Boolean(disabled)));
  }

  function createOfficialButton(label, iconClass, actionName, onClick) {
    const cls = `ui-button ui-widget ui-state-default ui-corner-all ${iconClass ? "ui-button-text-icon-left" : "ui-button-text-only"} unipa-official-btn`;
    const btn = el("button", cls);
    btn.type = "button";
    if (actionName) btn.dataset.officialAction = actionName;
    if (iconClass) btn.append(el("span", `ui-button-icon-left ui-icon ui-c fa fa-fw ${iconClass}`));
    btn.append(el("span", "ui-button-text ui-c", label));
    btn.addEventListener("click", (event) => {
      event.preventDefault();
      if (!btn.disabled) onClick(event);
    });
    return btn;
  }

  function buildOfficialThemeSettingsPanel() {
    const wrap = el("div");
    wrap.id = OFFICIAL_THEME_ROOT_ID;
    wrap.dataset.unipaExtension = "official-theme-settings";

    const sep = el("hr", "ui-separator ui-state-default ui-corner-all dashBorder");
    const frame = el("table", "ui-panelgrid ui-widget framePanel unipa-official-theme-frame");
    frame.setAttribute("role", "grid");
    const frameBody = el("tbody");

    const introTr = el("tr", "ui-widget-content ui-panelgrid-even");
    const introTd = el("td", "ui-panelgrid-cell");
    const introHead = el("div", "unipa-official-theme-head");
    const introLabel = el("label", "ui-outputlabel ui-widget unipa-official-theme-title", "k-smappyon テーマ・背景設定");
    const status = el("span", "unipa-official-theme-status", "変更は自動保存されます");
    status.dataset.tone = "muted";
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    const previewAllBtn = createOfficialButton("30秒プレビュー", "fa-eye", "pro-preview", () => {
      const targets = ["customTheme"];
      if (officialThemeBgUrl) targets.push("customBg");
      namespace.proPreview?.start?.(targets);
      setOfficialThemeStatus("カスタムテーマを30秒間プレビュー中です（常時適用は Pro 限定）", "info");
    });
    previewAllBtn.classList.add("unipa-official-pro-preview-btn");
    introHead.append(introLabel, status, previewAllBtn);
    introTd.append(introHead);
    introTr.append(introTd);

    const bodyTr = el("tr", "ui-widget-content ui-panelgrid-odd");
    const bodyTd = el("td", "ui-panelgrid-cell");
    const grid = el("table", "ui-panelgrid ui-widget smallSingleTable unipa-official-theme-table");
    grid.setAttribute("role", "grid");
    const gridBody = el("tbody");

    const addRow = (titleText, contentNodes, rowIdx, rowKey) => {
      const tr = el("tr", `ui-widget-content ${rowIdx % 2 === 0 ? "ui-panelgrid-even" : "ui-panelgrid-odd"}`);
      if (rowKey) tr.dataset.officialRow = rowKey;
      const th = el("td", "ui-panelgrid-cell ui-widget-header unipa-official-theme-th", titleText);
      th.setAttribute("role", "gridcell");
      const td = el("td", "ui-panelgrid-cell unipa-official-theme-td");
      td.setAttribute("role", "gridcell");
      td.append(...contentNodes);
      tr.append(th, td);
      gridBody.append(tr);
    };

    // 1. ライト／ダーク
    const modeRow = el("div", "unipa-official-inline");
    const modeSeg = el("div", "ui-selectonebutton ui-buttonset ui-widget ui-corner-all unipa-official-seg");
    modeSeg.dataset.officialSeg = "themeMode";
    [
      { value: "system", label: "OS設定に合わせる", corner: "ui-corner-left" },
      { value: "light", label: "ライト", corner: "" },
      { value: "dark", label: "ダーク", corner: "ui-corner-right" }
    ].forEach((opt) => {
      const btn = el("button", `ui-button ui-widget ui-state-default ui-button-text-only ${opt.corner}`.trim());
      btn.type = "button";
      btn.dataset.officialMode = opt.value;
      btn.setAttribute("aria-pressed", "false");
      btn.append(el("span", "ui-button-text ui-c", opt.label));
      btn.addEventListener("click", async (event) => {
        event.preventDefault();
        if (btn.disabled) return;
        const patch = { themeMode: opt.value };
        const auto = currentSettings?.customBgAutoThemeEnabled === true
          ? await extractAutoColorPatch(officialThemeBgUrl, opt.value)
          : null;
        if (auto) {
          Object.assign(patch, auto.colors);
          return persistOfficialThemePatch(patch, {
            statusText: auto.effMode === "dark" ? "ダークモード準拠の配色へ自動調整しました" : "ライトモード準拠の配色へ自動調整しました"
          });
        }
        return persistOfficialThemePatch(patch, { statusText: `テーマを「${opt.label}」に変更しました` });
      });
      modeSeg.append(btn);
    });
    const modeNote = el("span", "unipa-official-note");
    modeNote.dataset.officialNote = "themeMode";
    modeRow.append(modeSeg, modeNote);
    addRow("ライト／ダーク", [modeRow], 0);

    // 2. カスタムカラー
    const colorTop = el("div", "unipa-official-inline");
    colorTop.append(
      createOfficialSwitch("customThemeEnabled", "カスタムカラーを使う", (checked) => {
        const patch = checked ? { customThemeEnabled: true } : { customThemeEnabled: false, customBgAutoThemeEnabled: false };
        persistOfficialThemePatch(patch, { statusText: checked ? "カスタムカラーをONにしました" : "カスタムカラーをOFFにしました" });
      }),
      el("span", "unipa-official-note", "プリセットや4色で自由に配色")
    );

    const presetBar = el("div", "unipa-official-presets");
    (namespace.constants?.customThemePresets || []).forEach((preset) => {
      const chip = el("button", "ui-button ui-widget ui-state-default ui-corner-all ui-button-text-only unipa-official-preset");
      chip.type = "button";
      chip.dataset.officialPreset = preset.id;
      chip.setAttribute("aria-pressed", "false");
      const inner = el("span", "ui-button-text ui-c unipa-official-preset__inner");
      const dots = el("span", "unipa-official-preset__dots");
      dots.setAttribute("aria-hidden", "true");
      [preset.bg, preset.surface, preset.accent].forEach((hex) => {
        const dot = el("i");
        dot.style.backgroundColor = hex;
        dots.append(dot);
      });
      inner.append(dots, el("span", "", preset.label));
      chip.append(inner);
      chip.addEventListener("click", (event) => {
        event.preventDefault();
        persistOfficialThemePatch({ customBgAutoThemeEnabled: false, ...themeColorPatch(preset) }, {
          statusText: `プリセット「${preset.label}」を適用しました`
        });
      });
      presetBar.append(chip);
    });

    const pickerGrid = el("div", "unipa-official-pickers");
    pickerGrid.dataset.officialGroup = "customColors";
    [
      { key: "customThemeBg", label: "背景" },
      { key: "customThemeSurface", label: "パネル" },
      { key: "customThemeText", label: "文字" },
      { key: "customThemeAccent", label: "アクセント" }
    ].forEach((spec) => {
      const box = el("label", "unipa-official-picker");
      const input = el("input");
      input.type = "color";
      input.dataset.officialColor = spec.key;
      const code = el("code", "unipa-official-picker__code");
      code.dataset.officialColorCode = spec.key;
      input.addEventListener("input", () => {
        code.textContent = String(input.value || "").toUpperCase();
        persistOfficialThemePatch({ customBgAutoThemeEnabled: false, customThemeEnabled: true, [spec.key]: input.value }, {
          statusText: "カスタムカラーを更新しました",
          immediate: false
        });
      });
      box.append(el("span", "unipa-official-picker__label", spec.label), input, code);
      pickerGrid.append(box);
    });
    addRow("カスタムカラー", [colorTop, presetBar, pickerGrid], 1);

    // 3. 背景画像
    const bgTop = el("div", "unipa-official-inline");
    bgTop.append(
      createOfficialSwitch("customBgEnabled", "背景画像を表示する", (checked) => {
        const patch = checked ? { customBgEnabled: true } : { customBgEnabled: false, customBgAutoThemeEnabled: false };
        persistOfficialThemePatch(patch, {
          statusText: checked ? "背景画像をONにしました" : "背景画像をOFFにしました"
        });
      }),
      el("span", "unipa-official-note unipa-official-bg-meta", "背景画像は未設定です")
    );

    const bgControls = el("div", "unipa-official-bg-row");
    bgControls.dataset.officialGroup = "bgControls";
    const previewWrap = el("div", "unipa-official-bg-preview is-empty");
    previewWrap.title = "ドラッグで移動・ホイールで拡縮・ダブルクリックでリセット";
    const previewFill = el("div", "unipa-official-bg-fill");
    previewFill.setAttribute("aria-hidden", "true");
    const previewImg = el("img");
    previewImg.alt = "背景画像プレビュー";
    previewImg.hidden = true;
    previewImg.draggable = false;
    previewWrap.append(previewFill, previewImg, el("span", "unipa-official-bg-placeholder", "画像なし"));

    let dragState = null;
    const clampVal = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.round(v)));
    previewWrap.addEventListener("pointerdown", (event) => {
      if (!officialThemeBgUrl || event.button !== 0) return;
      event.preventDefault();
      previewWrap.setPointerCapture?.(event.pointerId);
      previewWrap.classList.add("is-dragging");
      dragState = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        baseX: Number(currentSettings?.customBgPositionX ?? 50),
        baseY: Number(currentSettings?.customBgPositionY ?? 50)
      };
    });
    previewWrap.addEventListener("pointermove", (event) => {
      if (!dragState || event.pointerId !== dragState.pointerId) return;
      const rect = previewWrap.getBoundingClientRect();
      const nextX = clampVal(dragState.baseX + ((event.clientX - dragState.startX) / Math.max(40, rect.width || 220)) * 100, -50, 150);
      const nextY = clampVal(dragState.baseY + ((event.clientY - dragState.startY) / Math.max(40, rect.height || 124)) * 100, -50, 150);
      currentSettings = { ...(currentSettings || {}), customBgPositionX: nextX, customBgPositionY: nextY };
      syncOfficialThemeUi(currentSettings);
      persistOfficialThemePatch({ customBgPositionX: nextX, customBgPositionY: nextY }, { statusText: "背景位置を更新しました", immediate: false });
    });
    const endOfficialDrag = (event) => {
      if (!dragState || (event.pointerId !== undefined && event.pointerId !== dragState.pointerId)) return;
      previewWrap.classList.remove("is-dragging");
      dragState = null;
    };
    previewWrap.addEventListener("pointerup", endOfficialDrag);
    previewWrap.addEventListener("pointercancel", endOfficialDrag);
    previewWrap.addEventListener("wheel", (event) => {
      if (!officialThemeBgUrl) return;
      event.preventDefault();
      const nextScale = clampVal(Number(currentSettings?.customBgScale ?? 100) + (event.deltaY < 0 ? 10 : -10), 40, 250);
      currentSettings = { ...(currentSettings || {}), customBgScale: nextScale };
      syncOfficialThemeUi(currentSettings);
      persistOfficialThemePatch({ customBgScale: nextScale }, { statusText: `サイズを ${nextScale}% に更新しました`, immediate: false });
    }, { passive: false });
    previewWrap.addEventListener("dblclick", () => {
      if (!officialThemeBgUrl) return;
      persistOfficialThemePatch({ customBgPositionX: 50, customBgPositionY: 50, customBgScale: 100 }, { statusText: "背景の位置とサイズをリセットしました" });
    });

    const fileInput = el("input");
    fileInput.type = "file";
    fileInput.accept = "image/png,image/jpeg,image/webp,image/gif";
    fileInput.hidden = true;
    fileInput.dataset.officialFile = "customBg";
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (!file) return;
      try {
        setOfficialThemeStatus("背景画像を最適化中…", "info");
        const dataUrl = await namespace.themeUtils.compressImageFileToDataUrl(file);
        const bgKey = namespace.constants?.storageKeys?.customBgImage || "unipa.custom.bg-image";
        await namespace.storage.write({ [bgKey]: dataUrl });
        syncBg(dataUrl);
        namespace.earlyUx?.refreshCustomBackground?.(currentSettings, dataUrl);
        const patch = { customBgEnabled: true };
        const auto = currentSettings?.customBgAutoThemeEnabled === true ? await extractAutoColorPatch(dataUrl) : null;
        if (auto) Object.assign(patch, auto.colors);
        await persistOfficialThemePatch(patch, {
          statusText: auto
            ? (auto.effMode === "dark" ? "背景画像を設定し、ダーク準拠で自動配色しました" : "背景画像を設定し、ライト準拠で自動配色しました")
            : "背景画像を設定しました"
        });
      } catch (err) {
        setOfficialThemeStatus(err?.message || "背景画像を読み込めませんでした", "error");
      }
    });

    const bgBtns = el("div", "unipa-official-btn-group");
    bgBtns.append(
      createOfficialButton("画像を選択", "fa-upload", "select-bg", () => fileInput.click()),
      createOfficialButton("位置リセット", "fa-undo", "reset-bg-transform", () => {
        persistOfficialThemePatch({ customBgPositionX: 50, customBgPositionY: 50, customBgScale: 100 }, { statusText: "背景の位置とサイズをリセットしました" });
      }),
      createOfficialButton("画像を削除", "fa-trash", "clear-bg", async () => {
        const bgKey = namespace.constants?.storageKeys?.customBgImage || "unipa.custom.bg-image";
        await namespace.storage.remove(bgKey);
        syncBg("");
        namespace.earlyUx?.refreshCustomBackground?.(currentSettings, "");
        await persistOfficialThemePatch({ customBgEnabled: false, customBgAutoThemeEnabled: false }, { statusText: "背景画像を削除しました" });
      })
    );
    bgControls.append(previewWrap, bgBtns, fileInput);
    addRow("背景画像", [bgTop, bgControls], 2);

    // 4. 画像から自動配色
    const autoRow = el("div", "unipa-official-inline");
    autoRow.append(
      createOfficialSwitch("customBgAutoThemeEnabled", "背景画像に合わせて配色を自動調整する", async (checked) => {
        if (!checked) {
          return persistOfficialThemePatch({ customBgAutoThemeEnabled: false }, { statusText: "画像からの自動配色をOFFにしました" });
        }
        if (!officialThemeBgLoaded) await loadOfficialThemeBgUrl();
        if (!officialThemeBgUrl) {
          return persistOfficialThemePatch({ customBgAutoThemeEnabled: true }, { statusText: "背景画像を選ぶと自動で配色を調整します" });
        }
        const auto = await extractAutoColorPatch(officialThemeBgUrl);
        const patch = auto ? { customBgAutoThemeEnabled: true, ...auto.colors } : { customBgAutoThemeEnabled: true };
        return persistOfficialThemePatch(patch, {
          statusText: auto
            ? (auto.effMode === "dark" ? "背景画像からダークモード準拠で自動配色しました" : "背景画像からライトモード準拠で自動配色しました")
            : "画像からの自動配色をONにしました"
        });
      }),
      el("span", "unipa-official-note", "ライト／ダークに合わせて色を自動生成")
    );
    addRow("画像から自動配色", [autoRow], 3, "customBgAutoTheme");

    // 5. 背景の調整スライダー
    const slidersWrap = el("div", "unipa-official-sliders");
    [
      { key: "customBgScale", label: "サイズ", min: 40, max: 250, step: 5, unit: "%" },
      { key: "customBgOverlayOpacity", label: "背景の暗さ", min: 0, max: 85, step: 5, unit: "%" },
      { key: "customBgBlur", label: "ぼかし", min: 0, max: 12, step: 1, unit: "px" },
      { key: "customBgPanelOpacity", label: "パネルの不透明度", min: 65, max: 100, step: 1, unit: "%" },
      { key: "customBgPositionX", label: "横位置", min: -50, max: 150, step: 1, unit: "%" },
      { key: "customBgPositionY", label: "縦位置", min: -50, max: 150, step: 1, unit: "%" }
    ].forEach((spec) => {
      const row = el("label", "unipa-official-slider");
      const range = el("input");
      range.type = "range";
      range.min = String(spec.min);
      range.max = String(spec.max);
      range.step = String(spec.step);
      range.dataset.officialRange = spec.key;
      const val = el("span", "unipa-official-slider__val");
      val.dataset.officialRangeVal = spec.key;
      range.addEventListener("input", () => {
        const n = Number(range.value);
        val.textContent = `${n}${spec.unit}`;
        persistOfficialThemePatch({ [spec.key]: n }, { statusText: `${spec.label}を ${n}${spec.unit} に更新しました`, immediate: false });
      });
      row.append(el("span", "unipa-official-slider__label", spec.label), range, val);
      slidersWrap.append(row);
    });
    addRow("背景の調整", [slidersWrap], 4, "customBgSliders");

    // 6. 科目ごとの色分け
    const courseColorRow = el("div", "unipa-official-inline");
    courseColorRow.append(
      createOfficialSwitch("courseColorCodingEnabled", "科目ごとの色分けを表示する", (checked) => {
        persistOfficialThemePatch({ courseColorCodingEnabled: checked }, {
          statusText: checked ? "科目ごとの色分けをONにしました" : "科目ごとの色分けをOFFにしました"
        });
      }),
      el("span", "unipa-official-note", "授業カード・時間割を科目別カラー化")
    );
    addRow("科目ごとの色分け", [courseColorRow], 5);

    grid.append(gridBody);
    bodyTd.append(grid);
    bodyTr.append(bodyTd);
    frameBody.append(introTr, bodyTr);
    frame.append(frameBody);
    wrap.append(sep, frame);
    return wrap;
  }

  function syncOfficialThemeUi(settings) {
    const root = document.getElementById(OFFICIAL_THEME_ROOT_ID);
    if (!root || !settings) return;
    const defaults = namespace.constants?.defaults || {};
    const themeMode = String(settings.themeMode || defaults.themeMode || "system");
    const customOn = settings.customThemeEnabled === true;
    const autoOn = settings.customBgAutoThemeEnabled === true;
    const bgOn = settings.customBgEnabled === true;
    const modeDisabled = customOn && !autoOn;

    root.querySelectorAll("[data-official-mode]").forEach((btn) => {
      const active = btn.dataset.officialMode === themeMode;
      btn.classList.toggle("ui-state-active", active);
      btn.classList.toggle("ui-state-disabled", modeDisabled);
      btn.disabled = modeDisabled;
      btn.setAttribute("aria-pressed", String(active));
    });
    const modeNote = root.querySelector("[data-official-note='themeMode']");
    if (modeNote) {
      if (modeDisabled) {
        modeNote.textContent = "カスタムカラー手動設定中のため固定";
      } else if (bgOn && autoOn) {
        modeNote.textContent = "画像から自動配色する際の明るさ基準";
      } else {
        modeNote.textContent = "";
      }
    }

    setOfficialSwitchState(root.querySelector("[data-official-switch='customThemeEnabled']"), customOn);
    setOfficialSwitchState(root.querySelector("[data-official-switch='customBgEnabled']"), bgOn);
    setOfficialSwitchState(root.querySelector("[data-official-switch='customBgAutoThemeEnabled']"), autoOn, !bgOn);
    setOfficialSwitchState(root.querySelector("[data-official-switch='courseColorCodingEnabled']"), settings.courseColorCodingEnabled !== false);

    const presets = namespace.constants?.customThemePresets || [];
    const curColors = {
      bg: String(settings.customThemeBg || defaults.customThemeBg || "").toLowerCase(),
      surface: String(settings.customThemeSurface || defaults.customThemeSurface || "").toLowerCase(),
      text: String(settings.customThemeText || defaults.customThemeText || "").toLowerCase(),
      accent: String(settings.customThemeAccent || defaults.customThemeAccent || "").toLowerCase()
    };
    const matchedPreset = presets.find((p) =>
      p.bg.toLowerCase() === curColors.bg &&
      p.surface.toLowerCase() === curColors.surface &&
      p.text.toLowerCase() === curColors.text &&
      p.accent.toLowerCase() === curColors.accent
    )?.id || "";
    root.querySelectorAll("[data-official-preset]").forEach((chip) => {
      const selected = customOn && chip.dataset.officialPreset === matchedPreset;
      chip.classList.toggle("ui-state-active", selected);
      chip.setAttribute("aria-pressed", String(selected));
    });

    const colorGroup = root.querySelector("[data-official-group='customColors']");
    if (colorGroup) {
      colorGroup.hidden = !customOn;
      colorGroup.classList.toggle("is-dimmed", !customOn);
    }
    const bgControlsGroup = root.querySelector("[data-official-group='bgControls']");
    if (bgControlsGroup) bgControlsGroup.hidden = !bgOn;
    const autoRowEl = root.querySelector("[data-official-row='customBgAutoTheme']");
    if (autoRowEl) autoRowEl.hidden = !bgOn;
    const slidersRowEl = root.querySelector("[data-official-row='customBgSliders']");
    if (slidersRowEl) slidersRowEl.hidden = !bgOn;
    ["customThemeBg", "customThemeSurface", "customThemeText", "customThemeAccent"].forEach((key) => {
      const input = root.querySelector(`[data-official-color='${key}']`);
      const code = root.querySelector(`[data-official-color-code='${key}']`);
      const val = String(settings[key] || defaults[key] || "#ffffff").toLowerCase();
      if (input) {
        if (document.activeElement !== input) input.value = val;
        input.disabled = !customOn;
      }
      if (code) code.textContent = val.toUpperCase();
    });

    [
      { key: "customBgScale", unit: "%" },
      { key: "customBgOverlayOpacity", unit: "%" },
      { key: "customBgBlur", unit: "px" },
      { key: "customBgPanelOpacity", unit: "%" },
      { key: "customBgPositionX", unit: "%" },
      { key: "customBgPositionY", unit: "%" }
    ].forEach(({ key, unit }) => {
      const input = root.querySelector(`[data-official-range='${key}']`);
      const valEl = root.querySelector(`[data-official-range-val='${key}']`);
      const val = settings[key] ?? defaults[key] ?? 0;
      if (input) {
        if (document.activeElement !== input) input.value = String(val);
        input.disabled = !bgOn;
      }
      if (valEl) valEl.textContent = `${val}${unit}`;
    });
    const previewWrapEl = root.querySelector(".unipa-official-bg-preview");
    const previewImg = root.querySelector(".unipa-official-bg-preview img");
    const tf = namespace.themeUtils?.computeBackgroundTransform?.(settings) || {
      needsFill: Number(settings.customBgPositionX ?? 50) !== 50 || Number(settings.customBgPositionY ?? 50) !== 50 || Number(settings.customBgScale ?? 100) < 100,
      transform: `translate3d(${Number(settings.customBgPositionX ?? 50) - 50}%, ${Number(settings.customBgPositionY ?? 50) - 50}%, 0) scale(${(Number(settings.customBgScale ?? 100) / 100).toFixed(3)})`
    };
    if (previewWrapEl) {
      if (officialThemeBgUrl && tf.needsFill) previewWrapEl.dataset.needsFill = "true";
      else delete previewWrapEl.dataset.needsFill;
    }
    if (previewImg) {
      previewImg.style.transform = tf.transform;
    }
    const access = getOfficialProAccess();
    const previewBtn = root.querySelector("[data-official-action='pro-preview']");
    if (previewBtn) {
      previewBtn.hidden = !access.licensingEnabled || (access.customTheme && access.customBg);
    }
    syncOfficialThemeBgPreview();
  }

  function apply(settings) {
    currentSettings = settings || currentSettings || {};
    const sel = namespace.selectors?.DOM?.officialThemeTab || "[id='funcForm:tabArea:themeTab'], [id$=':themeTab']";
    const host = document.querySelector(sel);
    if (!host) return;
    let panel = document.getElementById(OFFICIAL_THEME_ROOT_ID);
    if (!panel || !host.contains(panel)) {
      panel?.remove();
      panel = buildOfficialThemeSettingsPanel();
      host.append(panel);
      if (!officialThemeBgLoaded) loadOfficialThemeBgUrl();
    }
    syncOfficialThemeUi(currentSettings);
  }

  function stop() {
    clearTimeout(officialThemeSaveTimer);
    officialThemeSaveTimer = null;
    clearTimeout(officialThemeStatusTimer);
    officialThemeStatusTimer = null;
    document.getElementById(OFFICIAL_THEME_ROOT_ID)?.remove();
  }

  namespace.officialThemePanel = { apply, syncBg, stop };
  globalThis.UnipaExt = namespace;
})();
