# K-SMAPY 通信解析サマリ (2026/10/21 23:31:04)

## 概要
- 巡回ページ数: 49 / XHR・fetch 総数: 32
- 所用: 89秒
- 機密ヘッダ・トークン、外部ドメインURLは <省略> マスク済み
- 外部ドメインへの遷移は巡回中遮断 (login.microsoftonline.com は除く)

## 上位 API エンドポイント
| method | host | path | 呼び出し回数 | status | 種別 | 発生源 |
|---|---|---|---|---|---|---|
| POST | ksmapy.kokugakuin.ac.jp | `/uprx/up/bs/bsa001/Bsa00101.xhtml` | 12 | null,200 | text/xml | ksmapy-frame,unknown |
| POST | ksmapy.kokugakuin.ac.jp | `/uprx/up/pk/pky001/Pky00102.xhtml` | 6 | null,200 | text/xml | ksmapy-frame,unknown |
| POST | ksmapy.kokugakuin.ac.jp | `/uprx/up/xu/xua003/Xua00301.xhtml` | 2 | null,200 | text/xml | ksmapy-frame,unknown |
| POST | ksmapy.kokugakuin.ac.jp | `/uprx/up/pk/pky501/Pky50102.xhtml` | 2 | null,200 | text/xml | ksmapy-frame,unknown |
| GET | ksmapy.kokugakuin.ac.jp | `/uprx/javax.faces.resource/ajaxstatus/ajaxstatus.js.xhtml` | 2 | null,200 | application/javascript | ksmapy-frame,unknown |
| POST | ksmapy.kokugakuin.ac.jp | `/uprx/up/pk/pky001/Pky00101.xhtml` | 2 | null,200 | text/xml | ksmapy-frame,unknown |
| POST | ksmapy.kokugakuin.ac.jp | `/uprx/up/km/kmh006/Kmh00601.xhtml` | 2 | null,200 | text/xml | ksmapy-frame,unknown |

## 拡張 (service worker) 発の呼び出し
(なし: 拡張(service worker)自身の呼び出しは検出されませんでした)

## 巡回ページ一覧
- 学籍情報変更申請 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsa001/Bsa00101.xhtml`
- 健康診断情報照会 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsb010/Bsb01001.xhtml`
- 学籍情報照会 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsb010/Bsb01001.xhtml`
- 奨学生情報照会 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsb004/Bsb00401.xhtml`
- アンケート回答 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pkf002/Pkf00201.xhtml`
- 掲示板 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pkf002/Pkf00201.xhtml`
- 安否確認回答 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsd007/Bsd00701.xhtml`
- シラバス照会 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bse003/Bse00301.xhtml`
- 教員スケジュール — `https://ksmapy.kokugakuin.ac.jp/uprx/up/km/kmh006/Kmh00601.xhtml`
- 学生時間割表 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pkx007/Pkx00701.xhtml`
- 教員時間割表 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/km/kmd008/Kmd00801.xhtml`
- 授業評価回答 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pkx007/Pkx00701.xhtml`
- 授業評価結果照会 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/km/kmd011/Kmd01101.xhtml`
- 成績照会 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/xu/xuk014/Xuk01401.xhtml`
- 学生出欠状況確認 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/km/kmg006/Kmg00601.xhtml`
- 進路希望登録 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/xu/xua003/Xua00301.xhtml`
- セミナー申込 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/ss/sse001/Sse00101.xhtml`
- 面談予約 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/ss/ssg002/Ssg00201.xhtml`
- OBOG・就活体験記 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/xu/xui004/Xui00401.xhtml`
- 就職活動報告 — `https://ksmapy.kokugakuin.ac.jp/uprx/up/ss/ssc006/Ssc00601.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00102.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsa001/Bsa00101.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsb010/Bsb01001.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsb007/Bsb00701.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsb004/Bsb00401.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pkf002/Pkf00201.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/xu/xuk012/Xuk01201.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsd007/Bsd00701.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bse003/Bse00301.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/km/kmh006/Kmh00601.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pkx007/Pkx00701.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/km/kmd008/Kmd00801.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/km/kmd011/Kmd01101.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/xu/xuk014/Xuk01401.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/km/kmg006/Kmg00601.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/xu/xua003/Xua00301.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/ss/sse001/Sse00101.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/ss/ssg002/Ssg00201.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/xu/xui004/Xui00401.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/ss/ssc006/Ssc00601.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/ss/ssf002/Ssf00201.xhtml`
- (no title) — `https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00102.xhtml` ⚠ Error: page.goto: net::ERR_HTTP_RESPONSE_CODE_FAILURE at https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00102.xhtml
Call log:
[2m  - navigating to "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pk
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00102.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky501/Pky50102.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00101.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky501/Pky50101.xhtml`
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky001/Pky00101.xhtml`
- (no title) — `https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky501/Pky50102.xhtml` ⚠ Error: page.goto: net::ERR_HTTP_RESPONSE_CODE_FAILURE at https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pky501/Pky50102.xhtml
Call log:
[2m  - navigating to "https://ksmapy.kokugakuin.ac.jp/uprx/up/pk/pk
- K-SMAPYII — `https://ksmapy.kokugakuin.ac.jp/uprx/up/bs/bsa501/Bsa50101.xhtml`

## pageErrors (拡張子等のエラー)
(なし)
