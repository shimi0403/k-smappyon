(function () {
  const namespace = globalThis.UnipaExt || {};

  const CUSTOM_THEME_DEFAULTS = Object.freeze({
    bg: "#f3f6f1",
    surface: "#ffffff",
    text: "#1c261d",
    accent: "#2f6f4e"
  });

  const CUSTOM_THEME_VAR_NAMES = [
    "--unipa-surface",
    "--unipa-surface-soft",
    "--unipa-surface-raised",
    "--unipa-surface-high",
    "--unipa-text",
    "--unipa-text-muted",
    "--unipa-line",
    "--unipa-line-strong",
    "--unipa-primary",
    "--unipa-primary-hover",
    "--unipa-on-primary",
    "--unipa-primary-soft",
    "--unipa-on-primary-soft",
    "--unipa-info",
    "--unipa-info-soft",
    "--unipa-state-hover",
    "--unipa-accent",
    "--unipa-on-accent",
    "--unipa-accent-soft",
    "--unipa-link",
    "--unipa-link-visited",
    "--unipa-inverse-bg",
    "--unipa-inverse-text",
    "--unipa-focus-ring",
    "--unipa-focus-gap",
    "--unipa-success",
    "--unipa-success-soft",
    "--unipa-on-success-soft",
    "--unipa-warning",
    "--unipa-warning-soft",
    "--unipa-on-warning-soft",
    "--unipa-danger",
    "--unipa-danger-soft",
    "--unipa-on-danger-soft",
    "--unipa-badge-danger-bg",
    "--unipa-badge-danger-fg"
  ];

  const POPUP_CUSTOM_VAR_NAMES = [
    "--bg",
    "--surface",
    "--surface-head",
    "--surface-soft",
    "--surface-high",
    "--text",
    "--muted",
    "--line",
    "--line-strong",
    "--primary",
    "--on-primary",
    "--primary-soft",
    "--on-primary-soft",
    "--focus-ring",
    "--focus-gap"
  ];

  const CUSTOM_BG_VAR_NAMES = [
    "--unipa-bg-overlay",
    "--unipa-bg-blur",
    "--unipa-panel-alpha",
    "--unipa-bg-pos-x",
    "--unipa-bg-pos-y",
    "--unipa-bg-offset-x",
    "--unipa-bg-offset-y",
    "--unipa-bg-scale",
    "--unipa-bg-mask-x",
    "--unipa-bg-mask-y"
  ];

  const SAFE_BG_DATA_URL_RE = /^data:image\/(?:webp|jpeg|png|gif);base64,[A-Za-z0-9+/=]+$/;
  const MAX_BG_DATA_URL_LENGTH = 2_600_000;

  function sanitizeHexColor(value, fallback = "#ffffff") {
    const raw = String(value || "").trim();
    if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.toLowerCase();
    if (/^#[0-9a-f]{3}$/i.test(raw)) {
      return `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`.toLowerCase();
    }
    return fallback;
  }

  function hexToRgb(hex) {
    const clean = sanitizeHexColor(hex, "#000000").slice(1);
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16)
    ];
  }

  function rgbToHex(r, g, b) {
    const toHex = (n) => Math.min(255, Math.max(0, Math.round(n))).toString(16).padStart(2, "0");
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }

  function rgbToHsl(r, g, b) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    if (max === min) return [0, 0, l];
    const d = max - min;
    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    return [h * 60, s, l];
  }

  function hslToHex(h, s, l) {
    const hue = ((Number(h) % 360) + 360) % 360;
    const sat = Math.min(1, Math.max(0, Number(s)));
    const lig = Math.min(1, Math.max(0, Number(l)));
    const c = (1 - Math.abs(2 * lig - 1)) * sat;
    const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
    const m = lig - c / 2;
    let r = 0, g = 0, b = 0;
    if (hue < 60) [r, g, b] = [c, x, 0];
    else if (hue < 120) [r, g, b] = [x, c, 0];
    else if (hue < 180) [r, g, b] = [0, c, x];
    else if (hue < 240) [r, g, b] = [0, x, c];
    else if (hue < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return rgbToHex((r + m) * 255, (g + m) * 255, (b + m) * 255);
  }

  // ---- OKLCH 知覚均等色空間変換（ゼロ依存・Björn Ottosson OKLab 標準行列） ----
  function srgbToLinear(c) {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }

  function linearToSrgb(c) {
    const v = c <= 0.0031308 ? 12.92 * c : 1.055 * (c ** (1 / 2.4)) - 0.055;
    return Math.round(v * 255);
  }

  function rgbToOklch(r, g, b) {
    const lr = srgbToLinear(r);
    const lg = srgbToLinear(g);
    const lb = srgbToLinear(b);
    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
    const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    const bv = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;
    const C = Math.hypot(a, bv);
    const H = ((Math.atan2(bv, a) * 180) / Math.PI + 360) % 360;
    return [L, C, H];
  }

  function oklchToLinearRgb(L, C, H) {
    const rad = (H * Math.PI) / 180;
    const a = C * Math.cos(rad);
    const bv = C * Math.sin(rad);
    const l_ = L + 0.3963377774 * a + 0.2158037573 * bv;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * bv;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * bv;
    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s
    ];
  }

  function isInSrgbGamut(rgb) {
    return rgb[0] >= -0.0005 && rgb[0] <= 1.0005
      && rgb[1] >= -0.0005 && rgb[1] <= 1.0005
      && rgb[2] >= -0.0005 && rgb[2] <= 1.0005;
  }

  function oklchToHex(L, C, H) {
    const clampedL = Math.min(1, Math.max(0, Number(L)));
    let targetC = Math.max(0, Number(C));
    const hue = ((Number(H) % 360) + 360) % 360;
    let rgb = oklchToLinearRgb(clampedL, targetC, hue);
    if (!isInSrgbGamut(rgb)) {
      let lo = 0;
      let hi = targetC;
      for (let i = 0; i < 10; i += 1) {
        const mid = (lo + hi) / 2;
        const candidate = oklchToLinearRgb(clampedL, mid, hue);
        if (isInSrgbGamut(candidate)) {
          lo = mid;
          rgb = candidate;
        } else {
          hi = mid;
        }
      }
      if (!isInSrgbGamut(rgb)) rgb = oklchToLinearRgb(clampedL, lo, hue);
    }
    return rgbToHex(linearToSrgb(Math.min(1, Math.max(0, rgb[0]))), linearToSrgb(Math.min(1, Math.max(0, rgb[1]))), linearToSrgb(Math.min(1, Math.max(0, rgb[2]))));
  }

  function solveOklchAccentForContrast(hue, targetC, bgHex, dark, minRatio = 5.0) {
    const clampedC = Math.min(0.24, Math.max(0.08, Number(targetC) || 0.14));
    const startL = dark ? 0.72 : 0.48;
    const step = dark ? 0.025 : -0.025;
    let bestHex = oklchToHex(startL, clampedC, hue);
    let bestRatio = contrastRatio(bestHex, bgHex);
    if (bestRatio >= minRatio) return bestHex;
    for (let i = 1; i <= 18; i += 1) {
      const L = Math.min(0.95, Math.max(0.18, startL + step * i));
      const candidate = oklchToHex(L, clampedC, hue);
      const ratio = contrastRatio(candidate, bgHex);
      if (ratio > bestRatio) {
        bestHex = candidate;
        bestRatio = ratio;
      }
      if (ratio >= minRatio) return candidate;
    }
    return ensureReadableColor(bestHex, bgHex, dark ? "#ffffff" : "#111318", minRatio);
  }

  function buildDerivedColorsFromOklch({ baseHue, baseC, vividHue, vividC, isGrayscale, dark }) {
    const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    if (dark) {
      const bg = isGrayscale
        ? "#12141a"
        : oklchToHex(0.16, clamp(baseC * 0.22, 0.012, 0.032), baseHue);
      const surface = isGrayscale
        ? "#1d212b"
        : oklchToHex(0.215, clamp(baseC * 0.24, 0.014, 0.036), baseHue);
      const text = isGrayscale
        ? "#e6e8ef"
        : oklchToHex(0.935, Math.min(0.018, baseC * 0.12), baseHue);
      const accent = isGrayscale
        ? "#6ab4ff"
        : solveOklchAccentForContrast(vividHue, clamp(vividC * 1.15, 0.12, 0.20), surface, true, 5.2);
      return { dark: true, bg, surface, text, accent };
    }

    const bg = isGrayscale
      ? "#f2f5fa"
      : oklchToHex(0.955, clamp(baseC * 0.18, 0.008, 0.026), baseHue);
    const surface = isGrayscale
      ? "#ffffff"
      : oklchToHex(0.988, clamp(baseC * 0.07, 0.003, 0.010), baseHue);
    const text = isGrayscale
      ? "#181b20"
      : oklchToHex(0.21, clamp(baseC * 0.18, 0.012, 0.030), baseHue);
    const accent = isGrayscale
      ? "#1f58a8"
      : solveOklchAccentForContrast(vividHue, clamp(vividC * 1.12, 0.13, 0.21), surface, false, 5.0);
    return { dark: false, bg, surface, text, accent };
  }

  // 画像の RGBA ピクセル配列から OKLCH 知覚均等色空間で支配色・アクセント色を抽出し、
  // mode ("dark" / "light" / "auto") に準拠した WCAG コントラスト保証の 4 色テーマを生成する。
  function deriveThemeFromImagePixels(rgbaData, options = {}) {
    const requestedMode = options?.mode === "dark" || options?.mode === "light" ? options.mode : "auto";
    if (!rgbaData || rgbaData.length < 4) {
      if (requestedMode === "dark") {
        return buildDerivedColorsFromOklch({ baseHue: 250, baseC: 0, vividHue: 250, vividC: 0, isGrayscale: true, dark: true });
      }
      return {
        dark: false,
        bg: CUSTOM_THEME_DEFAULTS.bg,
        surface: CUSTOM_THEME_DEFAULTS.surface,
        text: CUSTOM_THEME_DEFAULTS.text,
        accent: CUSTOM_THEME_DEFAULTS.accent
      };
    }

    const pixelCount = Math.floor(rgbaData.length / 4);
    const sideFloat = Math.sqrt(pixelCount);
    const isSquare = Number.isInteger(sideFloat) && sideFloat >= 4;
    const side = isSquare ? sideFloat : 0;
    const half = side / 2;

    const BUCKETS = 36;
    const makeBuckets = () => Array.from({ length: BUCKETS }, () => ({ weight: 0, count: 0, hSin: 0, hCos: 0, cSum: 0 }));
    const accentBuckets = makeBuckets();
    const baseBuckets = makeBuckets();
    let lumSum = 0;
    let chromaSum = 0;
    let chromaticCount = 0;
    let count = 0;

    for (let p = 0; p < pixelCount; p += 1) {
      const i = p * 4;
      const a = rgbaData[i + 3];
      if (a < 128) continue;
      const r = rgbaData[i];
      const g = rgbaData[i + 1];
      const b = rgbaData[i + 2];
      const [L, C, H] = rgbToOklch(r, g, b);
      lumSum += L;
      chromaSum += C;
      if (C >= 0.035) chromaticCount += 1;
      count += 1;

      const idx = Math.floor(((H % 360) / 360) * BUCKETS) % BUCKETS;
      const rad = (H * Math.PI) / 180;
      const extremeFactor = L > 0.96 || L < 0.08 ? 0.35 : 1.0;
      const baseW = (0.25 + Math.min(C, 0.20) * 3.5) * extremeFactor;
      baseBuckets[idx].weight += baseW;
      baseBuckets[idx].count += 1;
      baseBuckets[idx].hSin += Math.sin(rad) * baseW;
      baseBuckets[idx].hCos += Math.cos(rad) * baseW;
      baseBuckets[idx].cSum += C * baseW;

      if (C >= 0.045 && L >= 0.18 && L <= 0.90) {
        let centerWeight = 1;
        if (isSquare) {
          const x = p % side;
          const y = Math.floor(p / side);
          const normDist = Math.min(1, Math.hypot(x - half + 0.5, y - half + 0.5) / (half * Math.SQRT2));
          centerWeight = 1 + 0.35 * (1 - normDist);
        }
        const midBonus = Math.max(0.25, 1 - Math.abs(L - 0.58) * 0.9);
        const w = (C ** 1.8) * midBonus * centerWeight;
        accentBuckets[idx].weight += w;
        accentBuckets[idx].count += 1;
        accentBuckets[idx].hSin += Math.sin(rad) * w;
        accentBuckets[idx].hCos += Math.cos(rad) * w;
        accentBuckets[idx].cSum += C * w;
      }
    }

    if (!count) {
      return requestedMode === "dark"
        ? buildDerivedColorsFromOklch({ baseHue: 250, baseC: 0, vividHue: 250, vividC: 0, isGrayscale: true, dark: true })
        : { dark: false, ...CUSTOM_THEME_DEFAULTS };
    }

    const avgL = lumSum / count;
    const avgC = chromaSum / count;
    const dark = requestedMode === "dark" ? true : requestedMode === "light" ? false : avgL < 0.46;

    const pickTopBucket = (buckets, fallbackHue, minShareCount = 0) => {
      let best = null;
      for (const bucket of buckets) {
        if (bucket.count < minShareCount || bucket.weight <= 0) continue;
        if (!best || bucket.weight > best.weight) best = bucket;
      }
      if (!best && minShareCount > 0) {
        for (const bucket of buckets) {
          if (bucket.weight > 0 && (!best || bucket.weight > best.weight)) best = bucket;
        }
      }
      if (!best || best.weight <= 0.00001) return { hue: fallbackHue, chroma: 0 };
      const deg = (Math.atan2(best.hSin, best.hCos) * 180) / Math.PI;
      return { hue: ((deg % 360) + 360) % 360, chroma: best.cSum / best.weight };
    };

    const isGrayscale = (chromaticCount / count) < 0.08 && avgC < 0.025;
    const minAccentCount = count >= 256 ? Math.max(2, Math.floor(count * 0.004)) : 1;
    const base = pickTopBucket(baseBuckets, 250, 0);
    const vivid = pickTopBucket(accentBuckets, base.hue, minAccentCount);

    return buildDerivedColorsFromOklch({
      baseHue: base.hue,
      baseC: base.chroma,
      vividHue: vivid.hue,
      vividC: vivid.chroma > 0 ? vivid.chroma : base.chroma,
      isGrayscale,
      dark
    });
  }

  function adaptCustomSettingsToMode(settings, targetDark) {
    const bg = sanitizeHexColor(settings?.customThemeBg, CUSTOM_THEME_DEFAULTS.bg);
    if (isDarkHexColor(bg) === targetDark) return settings;
    const accent = sanitizeHexColor(settings?.customThemeAccent, CUSTOM_THEME_DEFAULTS.accent);
    const [, baseC, baseHue] = rgbToOklch(...hexToRgb(bg));
    const [, vividC, vividHue] = rgbToOklch(...hexToRgb(accent));
    const isGrayscale = baseC < 0.020 && vividC < 0.035;
    const derived = buildDerivedColorsFromOklch({
      baseHue: baseC >= 0.015 ? baseHue : vividHue,
      baseC: Math.max(baseC, vividC * 0.45),
      vividHue: vividC >= 0.03 ? vividHue : baseHue,
      vividC: Math.max(vividC, baseC),
      isGrayscale,
      dark: targetDark
    });
    return {
      ...settings,
      customThemeBg: derived.bg,
      customThemeSurface: derived.surface,
      customThemeText: derived.text,
      customThemeAccent: derived.accent
    };
  }

  function mixHex(hexA, hexB, weightA = 0.5) {
    const w = Math.min(1, Math.max(0, Number(weightA)));
    const [r1, g1, b1] = hexToRgb(hexA);
    const [r2, g2, b2] = hexToRgb(hexB);
    return rgbToHex(
      r1 * w + r2 * (1 - w),
      g1 * w + g2 * (1 - w),
      b1 * w + b2 * (1 - w)
    );
  }

  function relativeLuminance(hex) {
    const [r, g, b] = hexToRgb(hex).map((c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function contrastRatio(hexA, hexB) {
    const l1 = relativeLuminance(hexA);
    const l2 = relativeLuminance(hexB);
    const hi = Math.max(l1, l2);
    const lo = Math.min(l1, l2);
    return (hi + 0.05) / (lo + 0.05);
  }

  function isDarkHexColor(hex) {
    return relativeLuminance(hex) < 0.28;
  }

  function pickOnColor(bgHex, darkInk = "#111318", lightInk = "#ffffff") {
    return contrastRatio(bgHex, lightInk) >= contrastRatio(bgHex, darkInk) ? lightInk : darkInk;
  }

  function ensureReadableColor(fgHex, bgHex, fallbackInk, minRatio = 4.5) {
    if (contrastRatio(fgHex, bgHex) >= minRatio) return fgHex;
    const [fgL, fgC, fgH] = rgbToOklch(...hexToRgb(fgHex));
    const bgDark = isDarkHexColor(bgHex);
    if (fgC >= 0.03) {
      const dir = bgDark ? 0.04 : -0.04;
      for (let step = 1; step <= 14; step += 1) {
        const nextL = Math.min(0.96, Math.max(0.16, fgL + dir * step));
        const candidate = oklchToHex(nextL, fgC, fgH);
        if (contrastRatio(candidate, bgHex) >= minRatio) return candidate;
      }
    }
    for (let step = 1; step <= 8; step += 1) {
      const candidate = mixHex(fallbackInk, fgHex, step / 8);
      if (contrastRatio(candidate, bgHex) >= minRatio) return candidate;
    }
    return fallbackInk;
  }

  function buildCustomThemePalette(settings) {
    const bg = sanitizeHexColor(settings?.customThemeBg, CUSTOM_THEME_DEFAULTS.bg);
    const surface = sanitizeHexColor(settings?.customThemeSurface, CUSTOM_THEME_DEFAULTS.surface);
    const text = sanitizeHexColor(settings?.customThemeText, CUSTOM_THEME_DEFAULTS.text);
    const accent = sanitizeHexColor(settings?.customThemeAccent, CUSTOM_THEME_DEFAULTS.accent);
    const dark = isDarkHexColor(bg);

    const surfaceSoft = mixHex(surface, bg, 0.52);
    const surfaceHigh = dark ? mixHex(surface, "#ffffff", 0.88) : mixHex(bg, text, 0.91);
    const textMuted = ensureReadableColor(mixHex(text, bg, 0.72), surface, text, 4.5);
    const line = mixHex(text, bg, dark ? 0.22 : 0.18);
    const lineStrong = mixHex(text, bg, dark ? 0.45 : 0.40);
    const onPrimary = pickOnColor(accent);
    const primaryHover = dark ? mixHex(accent, "#ffffff", 0.78) : mixHex(accent, "#000000", 0.84);
    const primarySoft = mixHex(accent, surface, dark ? 0.28 : 0.17);
    const onPrimarySoft = ensureReadableColor(
      dark ? mixHex(accent, "#ffffff", 0.35) : mixHex(accent, text, 0.55),
      primarySoft,
      pickOnColor(primarySoft),
      4.5
    );
    const accentBand = dark ? mixHex(accent, surface, 0.36) : mixHex(accent, surface, 0.82);
    const onAccent = pickOnColor(accentBand);
    const accentSoft = mixHex(accent, bg, dark ? 0.24 : 0.15);
    const link = ensureReadableColor(accent, surface, dark ? "#9ecbff" : text, 4.5);
    const linkVisited = ensureReadableColor(mixHex(link, text, 0.72), surface, text, 4.2);
    const [ar, ag, ab] = hexToRgb(accent);
    const stateHover = `rgba(${ar}, ${ag}, ${ab}, ${dark ? 0.15 : 0.09})`;

    const semantic = dark
      ? {
          "--unipa-success": "#7fd894",
          "--unipa-success-soft": "#16351f",
          "--unipa-on-success-soft": "#c6eed1",
          "--unipa-warning": "#e2b96a",
          "--unipa-warning-soft": "#3a2f12",
          "--unipa-on-warning-soft": "#ffdf9a",
          "--unipa-danger": "#ffb4ab",
          "--unipa-danger-soft": "#3d1a17",
          "--unipa-on-danger-soft": "#ffd9d4",
          "--unipa-badge-danger-bg": "#ffb4ab",
          "--unipa-badge-danger-fg": "#410e0b"
        }
      : {
          "--unipa-success": "#166e34",
          "--unipa-success-soft": "#c6eed1",
          "--unipa-on-success-soft": "#0a3818",
          "--unipa-warning": "#7a5717",
          "--unipa-warning-soft": "#fff0c7",
          "--unipa-on-warning-soft": "#4a3204",
          "--unipa-danger": "#b3261e",
          "--unipa-danger-soft": "#f9dedc",
          "--unipa-on-danger-soft": "#410e0b",
          "--unipa-badge-danger-bg": "#b3261e",
          "--unipa-badge-danger-fg": "#ffffff"
        };

    const vars = {
      "--unipa-surface": bg,
      "--unipa-surface-soft": surfaceSoft,
      "--unipa-surface-raised": surface,
      "--unipa-surface-high": surfaceHigh,
      "--unipa-text": text,
      "--unipa-text-muted": textMuted,
      "--unipa-line": line,
      "--unipa-line-strong": lineStrong,
      "--unipa-primary": accent,
      "--unipa-primary-hover": primaryHover,
      "--unipa-on-primary": onPrimary,
      "--unipa-primary-soft": primarySoft,
      "--unipa-on-primary-soft": onPrimarySoft,
      "--unipa-info": link,
      "--unipa-info-soft": primarySoft,
      "--unipa-state-hover": stateHover,
      "--unipa-accent": accentBand,
      "--unipa-on-accent": onAccent,
      "--unipa-accent-soft": accentSoft,
      "--unipa-link": link,
      "--unipa-link-visited": linkVisited,
      "--unipa-inverse-bg": dark ? text : "#24272f",
      "--unipa-inverse-text": dark ? bg : "#ffffff",
      "--unipa-focus-ring": dark ? "#ffd43d" : accent,
      "--unipa-focus-gap": bg,
      ...semantic
    };

    const popupVars = {
      "--bg": bg,
      "--surface": surface,
      "--surface-head": surfaceSoft,
      "--surface-soft": surfaceSoft,
      "--surface-high": surfaceHigh,
      "--text": text,
      "--muted": textMuted,
      "--line": line,
      "--line-strong": lineStrong,
      "--primary": accent,
      "--on-primary": onPrimary,
      "--primary-soft": primarySoft,
      "--on-primary-soft": onPrimarySoft,
      "--focus-ring": dark ? "#ffd43d" : accent,
      "--focus-gap": bg
    };

    return { dark, vars, popupVars };
  }

  function clearCustomThemeVariables(element, { popup = false } = {}) {
    if (!element?.style?.removeProperty) return;
    CUSTOM_THEME_VAR_NAMES.forEach((name) => element.style.removeProperty(name));
    if (popup) POPUP_CUSTOM_VAR_NAMES.forEach((name) => element.style.removeProperty(name));
    element.style.removeProperty("color-scheme");
  }

  // 配色モード (light/dark/system) とカスタムテーマ・等幅フォント設定を data 属性および CSS 変数で反映する。
  // Dark Reader 等の外部ダーク拡張が有効なときは Dark Reader 側に任せる
  // (CSS側で :not([data-unipa-darkreader="true"]) を付けて自前テーマを効かせない)。
  function resolveThemeMode(mode, prefersDark) {
    if (mode === "dark") return "dark";
    if (mode === "light") return "light";
    return prefersDark ? "dark" : "light";
  }

  function applyThemeAttributes(htmlElement, settings, prefersDark, options = {}) {
    if (!htmlElement?.dataset) return;
    delete htmlElement.dataset.unipaTheme;
    const isPopup = options?.popup === true;
    // 拡張が無効のときはダーク・カスタムテーマ・等幅にしない (popupなど拡張画面がサイトと背景を揃える)
    const enabled = settings?.extensionEnabled !== false;
    const customEnabled = enabled && settings?.customThemeEnabled === true;

    if (customEnabled) {
      const autoMode = settings?.customBgEnabled !== false && settings?.customBgAutoThemeEnabled === true;
      const effectiveSettings = autoMode
        ? adaptCustomSettingsToMode(settings, resolveThemeMode(String(settings?.themeMode || "system"), Boolean(prefersDark)) === "dark")
        : settings;
      const palette = buildCustomThemePalette(effectiveSettings);
      htmlElement.dataset.unipaThemeMode = palette.dark ? "dark" : "light";
      htmlElement.dataset.unipaCustomTheme = "true";
      if (htmlElement.style?.setProperty) {
        Object.entries(palette.vars).forEach(([name, value]) => htmlElement.style.setProperty(name, value));
        if (isPopup) {
          Object.entries(palette.popupVars).forEach(([name, value]) => htmlElement.style.setProperty(name, value));
        }
        htmlElement.style.setProperty("color-scheme", palette.dark ? "dark" : "light");
      }
    } else {
      delete htmlElement.dataset.unipaCustomTheme;
      clearCustomThemeVariables(htmlElement, { popup: isPopup });
      htmlElement.dataset.unipaThemeMode = enabled
        ? resolveThemeMode(String(settings?.themeMode || "system"), Boolean(prefersDark))
        : "light";
    }

    if (enabled && settings?.monospaceFontEnabled === true) htmlElement.dataset.unipaMonospace = "true";
    else delete htmlElement.dataset.unipaMonospace;
  }

  function clampInt(value, min, max, fallback) {
    if (value === null || value === "" || typeof value === "boolean") return fallback;
    const number = Math.round(Number(value));
    if (!Number.isFinite(number)) return fallback;
    return Math.min(max, Math.max(min, number));
  }

  function isValidBackgroundImageDataUrl(value) {
    return typeof value === "string"
      && value.length > 0
      && value.length <= MAX_BG_DATA_URL_LENGTH
      && SAFE_BG_DATA_URL_RE.test(value);
  }

  function extractThemeFromDataUrl(dataUrl, mode = "auto") {
    return new Promise((resolve, reject) => {
      if (!isValidBackgroundImageDataUrl(dataUrl) || typeof Image !== "function" || typeof document === "undefined") {
        resolve(null);
        return;
      }
      const img = new Image();
      img.onload = () => {
        try {
          const sampleSize = 48;
          const canvas = document.createElement("canvas");
          canvas.width = sampleSize;
          canvas.height = sampleSize;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          if (!ctx) { resolve(null); return; }
          ctx.drawImage(img, 0, 0, sampleSize, sampleSize);
          const pixels = ctx.getImageData(0, 0, sampleSize, sampleSize).data;
          resolve(deriveThemeFromImagePixels(pixels, { mode }) || null);
        } catch (err) {
          reject(err);
        }
      };
      img.onerror = () => resolve(null);
      img.src = dataUrl;
    });
  }

  function compressImageFileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const MAX_BYTES = 20 * 1024 * 1024;
      if (!file || !/^image\/(?:png|jpeg|webp|gif)$/i.test(file.type || "")) {
        reject(new Error("PNG・JPEG・WebP・GIF画像を選択してください。"));
        return;
      }
      if (file.size > MAX_BYTES) {
        reject(new Error("画像サイズが大きすぎます（20MB以下にしてください）。"));
        return;
      }
      const objectUrl = URL.createObjectURL(file);
      const image = new Image();
      image.onload = () => {
        try {
          const encode = (maxSide, quality) => {
            const width = image.naturalWidth || image.width;
            const height = image.naturalHeight || image.height;
            if (!width || !height) throw new Error("画像を読み込めませんでした。");
            const scale = Math.min(1, maxSide / Math.max(width, height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(width * scale));
            canvas.height = Math.max(1, Math.round(height * scale));
            const ctx = canvas.getContext("2d");
            if (!ctx) throw new Error("画像の処理に失敗しました。");
            ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
            let url = canvas.toDataURL("image/webp", quality);
            if (!url.startsWith("data:image/webp")) {
              url = canvas.toDataURL("image/jpeg", quality);
            }
            return url;
          };
          const attempts = [
            [1920, 0.82],
            [1920, 0.68],
            [1280, 0.72],
            [1024, 0.62]
          ];
          let dataUrl = "";
          for (const [maxSide, quality] of attempts) {
            dataUrl = encode(maxSide, quality);
            if (dataUrl.length <= 1_600_000) break;
          }
          if (!isValidBackgroundImageDataUrl(dataUrl)) {
            throw new Error("画像を圧縮してもサイズ上限を超えました。別の画像をお試しください。");
          }
          resolve(dataUrl);
        } catch (err) {
          reject(err);
        } finally {
          URL.revokeObjectURL(objectUrl);
        }
      };
      image.onerror = () => {
        URL.revokeObjectURL(objectUrl);
        reject(new Error("画像ファイルを読み込めませんでした。"));
      };
      image.src = objectUrl;
    });
  }

  function computeBackgroundTransform(settings) {
    const posX = clampInt(settings?.customBgPositionX, -50, 150, 50);
    const posY = clampInt(settings?.customBgPositionY, -50, 150, 50);
    const scale = clampInt(settings?.customBgScale, 40, 250, 100);
    const offsetX = posX - 50;
    const offsetY = posY - 50;
    const scaleRatio = scale / 100;
    const needsFill = posX !== 50 || posY !== 50 || scale < 100;
    const transform = `translate3d(${offsetX}%, ${offsetY}%, 0) scale(${scaleRatio.toFixed(3)})`;
    return { posX, posY, scale, offsetX, offsetY, scaleRatio, needsFill, transform };
  }

  function applyCustomBackgroundAttributes(htmlElement, settings, { hasImage = true } = {}) {
    if (!htmlElement?.dataset) return false;
    const active = settings?.extensionEnabled !== false
      && settings?.customBgEnabled === true
      && hasImage === true;
    if (!active) {
      delete htmlElement.dataset.unipaCustomBg;
      delete htmlElement.dataset.unipaCustomBgFill;
      if (htmlElement.style?.removeProperty) {
        CUSTOM_BG_VAR_NAMES.forEach((name) => htmlElement.style.removeProperty(name));
      }
      return false;
    }
    const overlay = clampInt(settings?.customBgOverlayOpacity, 0, 85, 35);
    const blur = clampInt(settings?.customBgBlur, 0, 12, 0);
    const panelAlpha = clampInt(settings?.customBgPanelOpacity, 65, 100, 88);
    const { posX, posY, offsetX, offsetY, scaleRatio, needsFill } = computeBackgroundTransform(settings);
    const maskX = (scaleRatio < 1 || offsetX !== 0) ? "28px" : "0px";
    const maskY = (scaleRatio < 1 || offsetY !== 0) ? "28px" : "0px";
    htmlElement.dataset.unipaCustomBg = "true";
    if (needsFill) htmlElement.dataset.unipaCustomBgFill = "true";
    else delete htmlElement.dataset.unipaCustomBgFill;
    htmlElement.style?.setProperty?.("--unipa-bg-overlay", (overlay / 100).toFixed(2));
    htmlElement.style?.setProperty?.("--unipa-bg-blur", `${blur}px`);
    htmlElement.style?.setProperty?.("--unipa-panel-alpha", `${panelAlpha}%`);
    htmlElement.style?.setProperty?.("--unipa-bg-pos-x", `${posX}%`);
    htmlElement.style?.setProperty?.("--unipa-bg-pos-y", `${posY}%`);
    htmlElement.style?.setProperty?.("--unipa-bg-offset-x", `${offsetX}%`);
    htmlElement.style?.setProperty?.("--unipa-bg-offset-y", `${offsetY}%`);
    htmlElement.style?.setProperty?.("--unipa-bg-scale", scaleRatio.toFixed(3));
    htmlElement.style?.setProperty?.("--unipa-bg-mask-x", maskX);
    htmlElement.style?.setProperty?.("--unipa-bg-mask-y", maskY);
    return true;
  }

  function clampLessonColumns(value, fallback = 3) {
    return clampInt(value, 1, 10, fallback);
  }

  function applyLessonBoxAttributes(htmlElement, settings, { active = true } = {}) {
    if (!htmlElement?.dataset) return;
    const extActive = Boolean(active) && settings?.extensionEnabled !== false;
    const iconButtons = extActive && settings?.portalLessonButtonIconsEnabled !== false;
    if (iconButtons) htmlElement.dataset.unipaLessonIconButtons = "true";
    else delete htmlElement.dataset.unipaLessonIconButtons;

    const enabled = extActive && settings?.portalLessonBoxEnabled !== false;
    if (!enabled) {
      delete htmlElement.dataset.unipaLessonBox;
      delete htmlElement.dataset.unipaLessonColsTier;
      htmlElement.style?.removeProperty?.("--unipa-lesson-cols");
      return;
    }
    const cols = clampLessonColumns(settings?.portalLessonColumns, 3);
    htmlElement.dataset.unipaLessonBox = "true";
    htmlElement.dataset.unipaLessonColsTier = cols >= 8 ? "ultra" : cols >= 5 ? "dense" : "normal";
    htmlElement.style?.setProperty?.("--unipa-lesson-cols", String(cols));
  }

  namespace.themeUtils = {
    resolveThemeMode,
    applyThemeAttributes,
    sanitizeHexColor,
    relativeLuminance,
    isDarkHexColor,
    pickOnColor,
    deriveThemeFromImagePixels,
    extractThemeFromDataUrl,
    compressImageFileToDataUrl,
    buildCustomThemePalette,
    isValidBackgroundImageDataUrl,
    computeBackgroundTransform,
    applyCustomBackgroundAttributes,
    contrastRatio,
    clampLessonColumns,
    applyLessonBoxAttributes
  };
  globalThis.UnipaExt = namespace;
})();
