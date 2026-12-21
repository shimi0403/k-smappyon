// theme_utils.js (純関数) のオフラインテスト。node実行のみで動く。
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));

globalThis.UnipaExt = {};

const code = readFileSync(path.join(root, "..", "src", "shared", "theme_utils.js"), "utf8");
new Function(code)();

const {
  resolveThemeMode,
  applyThemeAttributes,
  sanitizeHexColor,
  isDarkHexColor,
  pickOnColor,
  deriveThemeFromImagePixels,
  isValidBackgroundImageDataUrl,
  applyCustomBackgroundAttributes,
  computeBackgroundTransform,
  contrastRatio,
  clampLessonColumns,
  applyLessonBoxAttributes
} = globalThis.UnipaExt.themeUtils;

let failures = 0;
function check(name, actual, expected) {
  const ok = actual === expected;
  if (!ok) failures += 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` (actual=${String(actual)} / expected=${String(expected)})`}`);
}

function fakeHtml() {
  return { dataset: {} };
}

// --- 配色モードの解決 ---
check("dark指定はdark", resolveThemeMode("dark", false), "dark");
check("light指定はlight", resolveThemeMode("light", true), "light");
check("system+OS darkはdark", resolveThemeMode("system", true), "dark");
check("system+OS lightはlight", resolveThemeMode("system", false), "light");
check("未収載値はsystem扱い+OS dark", resolveThemeMode("unknown", true), "dark");
check("null はsystem扱い", resolveThemeMode(null, true), "dark");

// --- 属性付与 ---
{
  const html = fakeHtml();
  applyThemeAttributes(html, {});
  check("既定では unipaTheme 属性を付けない", html.dataset.unipaTheme, undefined);
  check("既定では unipaMonospace 属性を付けない", html.dataset.unipaMonospace, undefined);
  check("既定(system)+OS light=light", html.dataset.unipaThemeMode, "light");
}

{
  const html = fakeHtml();
  applyThemeAttributes(html, { monospaceFontEnabled: true, themeMode: "dark" }, false);
  check("monospaceFontEnabled=true で unipaMonospace=true", html.dataset.unipaMonospace, "true");
  check("themeMode=darkはdark", html.dataset.unipaThemeMode, "dark");
}

{
  const html = fakeHtml();
  applyThemeAttributes(html, { extensionEnabled: false, monospaceFontEnabled: true, themeMode: "dark" }, true);
  check("拡張OFF時は unipaMonospace を外す", html.dataset.unipaMonospace, undefined);
  check("拡張OFF時は light へ戻す", html.dataset.unipaThemeMode, "light");
}

{
  const html = fakeHtml();
  applyThemeAttributes(html, { themeMode: "system" }, true);
  check("themeMode=system+OS dark=dark", html.dataset.unipaThemeMode, "dark");
}

{
  const html = fakeHtml();
  // 旧バージョンの残留属性を掃除する
  html.dataset.unipaTheme = "modern";
  html.dataset.unipaThemeMode = "dark";
  html.dataset.unipaMonospace = "true";
  applyThemeAttributes(html, {});
  check("残留unipaTheme属性は削除される", html.dataset.unipaTheme, undefined);
  check("残留mode属性は上書きされる", html.dataset.unipaThemeMode, "light");
  check("残留monospace属性は削除される", html.dataset.unipaMonospace, undefined);
}

{
  const html = null;
  let threw = false;
  try {
    applyThemeAttributes(html, {});
  } catch (_error) {
    threw = true;
  }
  check("htmlElementなしは例外を出さない", threw, false);
}

// --- 時間別授業ボックス属性と列数クランプ ---
{
  check("clampLessonColumns: 下限1へ丸める", clampLessonColumns(0, 3), 1);
  check("clampLessonColumns: 上限10へ丸める", clampLessonColumns(15, 3), 10);
  check("clampLessonColumns: 6はそのまま6", clampLessonColumns(6, 3), 6);
  check("clampLessonColumns: 非数はfallback 3", clampLessonColumns("abc", 3), 3);

  const props = new Map();
  const html = {
    dataset: {},
    style: {
      setProperty: (k, v) => props.set(k, v),
      removeProperty: (k) => props.delete(k)
    }
  };
  applyLessonBoxAttributes(html, { portalLessonBoxEnabled: true, portalLessonColumns: 3 }, { active: true });
  check("既定3列は normal tier", html.dataset.unipaLessonColsTier, "normal");
  check("既定3列のCSS変数", props.get("--unipa-lesson-cols"), "3");

  applyLessonBoxAttributes(html, { portalLessonBoxEnabled: true, portalLessonColumns: 6 }, { active: true });
  check("6列は dense tier", html.dataset.unipaLessonColsTier, "dense");
  check("6列のCSS変数", props.get("--unipa-lesson-cols"), "6");

  applyLessonBoxAttributes(html, { portalLessonBoxEnabled: true, portalLessonColumns: 10 }, { active: true });
  check("10列は ultra tier", html.dataset.unipaLessonColsTier, "ultra");
  check("10列のCSS変数", props.get("--unipa-lesson-cols"), "10");

  applyLessonBoxAttributes(html, { portalLessonBoxEnabled: false, portalLessonColumns: 5 }, { active: true });
  check("ボックスOFFで属性削除", html.dataset.unipaLessonBox, undefined);
  check("ボックスOFFでCSS変数削除", props.get("--unipa-lesson-cols"), undefined);
  check("ボックスOFFでもボタンアイコン化設定が有効なら属性維持", html.dataset.unipaLessonIconButtons, "true");

  applyLessonBoxAttributes(html, { portalLessonBoxEnabled: true, portalLessonColumns: 3, portalLessonButtonIconsEnabled: false }, { active: true });
  check("アイコン化OFFで属性削除", html.dataset.unipaLessonIconButtons, undefined);

  applyLessonBoxAttributes(html, { portalLessonBoxEnabled: true, portalLessonColumns: 3, portalLessonButtonIconsEnabled: true }, { active: false });
  check("拡張停止時は全属性削除", html.dataset.unipaLessonIconButtons, undefined);
}

// --- C レベル2: カスタムテーマ 4色計算・明暗自動判定・復元 ---
{
  check("sanitizeHexColor: 6桁小文字正規化", sanitizeHexColor("#2F6F4E", "#000000"), "#2f6f4e");
  check("sanitizeHexColor: 3桁展開", sanitizeHexColor("#abc", "#000000"), "#aabbcc");
  check("sanitizeHexColor: 不正値はfallback", sanitizeHexColor("javascript:alert(1)", "#ffffff"), "#ffffff");
  check("isDarkHexColor: ネイビー背景は暗", isDarkHexColor("#0e1525"), true);
  check("isDarkHexColor: 抹茶背景は明", isDarkHexColor("#f3f6f1"), false);
  check("pickOnColor: 濃い緑には白文字", pickOnColor("#2f6f4e"), "#ffffff");
  check("pickOnColor: 明るい水色には黒文字", pickOnColor("#a6d8ff"), "#111318");

  const props = new Map();
  const html = {
    dataset: {},
    style: {
      setProperty: (k, v) => props.set(k, v),
      removeProperty: (k) => props.delete(k)
    }
  };
  applyThemeAttributes(html, {
    extensionEnabled: true,
    customThemeEnabled: true,
    customThemeBg: "#f3f6f1",
    customThemeSurface: "#ffffff",
    customThemeText: "#1c261d",
    customThemeAccent: "#2f6f4e"
  }, true);
  check("明カスタムテーマは OS dark でも light 判定", html.dataset.unipaThemeMode, "light");
  check("カスタムテーマ有効時は data-unipa-custom-theme=true", html.dataset.unipaCustomTheme, "true");
  check("カスタムテーマ変数が注入される (--unipa-surface)", props.get("--unipa-surface"), "#f3f6f1");
  check("カスタムテーマ変数が注入される (--unipa-primary)", props.get("--unipa-primary"), "#2f6f4e");

  applyThemeAttributes(html, {
    extensionEnabled: true,
    customThemeEnabled: true,
    customThemeBg: "#0e1525",
    customThemeSurface: "#182238",
    customThemeText: "#e6ecf8",
    customThemeAccent: "#5aa9ff"
  }, false, { popup: true });
  check("暗カスタムテーマは dark 自動判定", html.dataset.unipaThemeMode, "dark");
  check("popup=true で --bg も注入される", props.get("--bg"), "#0e1525");

  applyThemeAttributes(html, { extensionEnabled: true, customThemeEnabled: false, themeMode: "light" }, false, { popup: true });
  check("カスタムテーマOFFで属性削除", html.dataset.unipaCustomTheme, undefined);
  check("カスタムテーマOFFで --unipa-surface 削除", props.get("--unipa-surface"), undefined);
  check("カスタムテーマOFFで --bg 削除", props.get("--bg"), undefined);
}

// --- B: 背景画像データURL検証・透過属性 ---
{
  const validPng = "data:image/png;base64,iVBORw0KGgo=";
  check("有効なPNG dataURLを許可", isValidBackgroundImageDataUrl(validPng), true);
  check("SVG dataURLはXSS防止で拒否", isValidBackgroundImageDataUrl("data:image/svg+xml;base64,PHN2Zz4="), false);
  check("外部URLは拒否", isValidBackgroundImageDataUrl("https://example.com/bg.png"), false);
  check("CSSインジェクション混入は拒否", isValidBackgroundImageDataUrl("data:image/png;base64,AA\") } body { color: red"), false);

  const props = new Map();
  const html = {
    dataset: {},
    style: {
      setProperty: (k, v) => props.set(k, v),
      removeProperty: (k) => props.delete(k)
    }
  };
  applyCustomBackgroundAttributes(html, {
    extensionEnabled: true,
    customBgEnabled: true,
    customBgOverlayOpacity: 40,
    customBgBlur: 6,
    customBgPanelOpacity: 82
  }, { hasImage: true });
  check("背景画像ONで data-unipa-custom-bg=true", html.dataset.unipaCustomBg, "true");
  check("オーバーレイ濃度 CSS変数", props.get("--unipa-bg-overlay"), "0.40");
  check("ぼかし CSS変数", props.get("--unipa-bg-blur"), "6px");
  check("パネル不透明度 CSS変数", props.get("--unipa-panel-alpha"), "82%");

  applyCustomBackgroundAttributes(html, { extensionEnabled: true, customBgEnabled: true }, { hasImage: false });
  check("画像なしのときは背景属性を付けない", html.dataset.unipaCustomBg, undefined);
  check("画像なしのときはCSS変数も削除", props.get("--unipa-panel-alpha"), undefined);
  check("画像なしのときは unipaCustomBgFill も削除", html.dataset.unipaCustomBgFill, undefined);

  // サイズ超えオフセット & 縮小時のぼかし補完フラグ・transform 変数
  applyCustomBackgroundAttributes(html, {
    extensionEnabled: true,
    customBgEnabled: true,
    customBgPositionX: 120,
    customBgPositionY: -30,
    customBgScale: 75
  }, { hasImage: true });
  check("サイズ超え移動時に unipaCustomBgFill=true", html.dataset.unipaCustomBgFill, "true");
  check("offset-x は posX-50", props.get("--unipa-bg-offset-x"), "70%");
  check("offset-y は posY-50", props.get("--unipa-bg-offset-y"), "-80%");
  check("scale は 0.750", props.get("--unipa-bg-scale"), "0.750");
  check("縮小時 mask-x は 28px", props.get("--unipa-bg-mask-x"), "28px");
  check("縮小時 mask-y は 28px", props.get("--unipa-bg-mask-y"), "28px");
  applyCustomBackgroundAttributes(html, {
    extensionEnabled: true,
    customBgEnabled: true,
    customBgPositionX: 50,
    customBgPositionY: 45,
    customBgScale: 100
  }, { hasImage: true });
  check("縦のみずらした時 mask-x は 0px", props.get("--unipa-bg-mask-x"), "0px");
  check("縦のみずらした時 mask-y は 28px", props.get("--unipa-bg-mask-y"), "28px");
  check("既定位置・倍率は needsFill=false", computeBackgroundTransform({ customBgPositionX: 50, customBgPositionY: 50, customBgScale: 100 }).needsFill, false);
  applyCustomBackgroundAttributes(html, {
    extensionEnabled: true,
    customBgEnabled: true,
    customBgPositionX: 50,
    customBgPositionY: 50,
    customBgScale: 100
  }, { hasImage: true });
  check("既定位置・倍率で unipaCustomBgFill が外れる", html.dataset.unipaCustomBgFill, undefined);

  // 画像ピクセルからの自動配色抽出
  const makeSolidPixels = (r, g, b, count = 64) => {
    const arr = new Uint8ClampedArray(count * 4);
    for (let i = 0; i < count; i += 1) {
      arr[i * 4] = r; arr[i * 4 + 1] = g; arr[i * 4 + 2] = b; arr[i * 4 + 3] = 255;
    }
    return arr;
  };
  const darkBlueTheme = deriveThemeFromImagePixels(makeSolidPixels(20, 45, 95));
  check("暗い青画像は dark テーマを自動生成", darkBlueTheme.dark, true);
  check("暗い青画像の背景は暗色判定", isDarkHexColor(darkBlueTheme.bg), true);
  check("暗い青画像の文字色は明色判定", isDarkHexColor(darkBlueTheme.text), false);

  const brightSakuraTheme = deriveThemeFromImagePixels(makeSolidPixels(248, 205, 224));
  check("明るい桜画像は light テーマを自動生成", brightSakuraTheme.dark, false);
  check("明るい桜画像の背景は明色判定", isDarkHexColor(brightSakuraTheme.bg), false);
  check("明るい桜画像の文字色は暗色判定", isDarkHexColor(brightSakuraTheme.text), true);

  const grayTheme = deriveThemeFromImagePixels(makeSolidPixels(180, 180, 180));
  check("明るい無彩色画像は light フォールバック", grayTheme.dark, false);
  const emptyTheme = deriveThemeFromImagePixels(new Uint8ClampedArray(0));
  check("空ピクセルでも安全に既定色を返す", emptyTheme.bg, "#f3f6f1");

  // ダーク/ライト明示準拠モード（明るい画像でもダークモードならダーク準拠）
  const sakuraDark = deriveThemeFromImagePixels(makeSolidPixels(248, 205, 224), { mode: "dark" });
  check("明るい桜画像 + mode:dark はダークモード準拠", sakuraDark.dark, true);
  check("明るい桜画像 + mode:dark の背景は暗色", isDarkHexColor(sakuraDark.bg), true);
  check("明るい桜画像 + mode:dark の文字は明色", isDarkHexColor(sakuraDark.text), false);

  const blueLight = deriveThemeFromImagePixels(makeSolidPixels(20, 45, 95), { mode: "light" });
  check("暗い青画像 + mode:light はライトモード準拠", blueLight.dark, false);
  check("暗い青画像 + mode:light の背景は明色", isDarkHexColor(blueLight.bg), false);

  // system + OSダーク切替時に auto テーマが即座にダーク準拠へ自動変換される
  const autoProps = new Map();
  const autoHtml = {
    dataset: {},
    style: {
      setProperty: (k, v) => autoProps.set(k, v),
      removeProperty: (k) => autoProps.delete(k)
    }
  };
  applyThemeAttributes(autoHtml, {
    extensionEnabled: true,
    themeMode: "system",
    customThemeEnabled: true,
    customBgAutoThemeEnabled: true,
    customThemeBg: "#f4ebef",
    customThemeSurface: "#fcfafb",
    customThemeText: "#2e1a22",
    customThemeAccent: "#a91e57"
  }, true);
  check("自動調整ON + system + OSダーク時は dark モードへ追従", autoHtml.dataset.unipaThemeMode, "dark");
  check("自動調整ON + system + OSダーク時の --unipa-surface は暗色", isDarkHexColor(autoProps.get("--unipa-surface")), true);

  // OKLCH 品質保証: 黄色系（コントラスト難色相）でもライト/ダーク両方 WCAG AA >= 4.5
  const yellowLight = deriveThemeFromImagePixels(makeSolidPixels(245, 215, 45), { mode: "light" });
  const yellowDark = deriveThemeFromImagePixels(makeSolidPixels(245, 215, 45), { mode: "dark" });
  check("黄色画像(light)のアクセントコントラスト>=4.5", contrastRatio(yellowLight.accent, yellowLight.surface) >= 4.5, true);
  check("黄色画像(dark)のアクセントコントラスト>=4.5", contrastRatio(yellowDark.accent, yellowDark.surface) >= 4.5, true);
  check("黄色画像(light)の本文コントラスト>=7.0", contrastRatio(yellowLight.text, yellowLight.surface) >= 7.0, true);
  check("黄色画像(dark)の本文コントラスト>=7.0", contrastRatio(yellowDark.text, yellowDark.surface) >= 7.0, true);

  // 2色構成（暗い背景80% + 鮮やかな差し色20%）で差し色の存在感を維持しつつコントラスト保証
  const makeTwoTone = (bgRgb, accentRgb, side = 48) => {
    const arr = new Uint8ClampedArray(side * side * 4);
    for (let y = 0; y < side; y += 1) {
      for (let x = 0; x < side; x += 1) {
        const i = (y * side + x) * 4;
        const isCenterAccent = x >= side * 0.3 && x < side * 0.7 && y >= side * 0.3 && y < side * 0.7;
        const c = isCenterAccent ? accentRgb : bgRgb;
        arr[i] = c[0]; arr[i + 1] = c[1]; arr[i + 2] = c[2]; arr[i + 3] = 255;
      }
    }
    return arr;
  };
  const twoTone = deriveThemeFromImagePixels(makeTwoTone([24, 30, 42], [230, 68, 128]), { mode: "dark" });
  check("2色画像(dark)で背景は暗色", isDarkHexColor(twoTone.bg), true);
  check("2色画像(dark)の本文コントラスト>=7.0", contrastRatio(twoTone.text, twoTone.surface) >= 7.0, true);
  check("2色画像(dark)のアクセントコントラスト>=4.5", contrastRatio(twoTone.accent, twoTone.surface) >= 4.5, true);
  const twoTonePalette = globalThis.UnipaExt.themeUtils.buildCustomThemePalette({
    customThemeBg: twoTone.bg,
    customThemeSurface: twoTone.surface,
    customThemeText: twoTone.text,
    customThemeAccent: twoTone.accent
  });
  check("muted文字色もWCAG AA(>=4.5)保証", contrastRatio(twoTonePalette.vars["--unipa-text-muted"], twoTone.surface) >= 4.5, true);
  check("darkカスタムテーマの --unipa-primary-hover はテーマ色ベースで既定青でない", Boolean(twoTonePalette.vars["--unipa-primary-hover"]) && twoTonePalette.vars["--unipa-primary-hover"] !== "#7abaff", true);
  const lightHoverPalette = globalThis.UnipaExt.themeUtils.buildCustomThemePalette({
    customThemeBg: "#f3f6f1",
    customThemeSurface: "#ffffff",
    customThemeText: "#1c261d",
    customThemeAccent: "#2f6f4e"
  });
  check("lightカスタムテーマの --unipa-primary-hover はアクセントより暗く既定青でない", Boolean(lightHoverPalette.vars["--unipa-primary-hover"]) && lightHoverPalette.vars["--unipa-primary-hover"] !== "#2f6f4e" && lightHoverPalette.vars["--unipa-primary-hover"] !== "#7abaff", true);
}

console.log(failures ? `${failures} failed` : "all passed");
process.exitCode = failures ? 1 : 0;
