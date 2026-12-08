# ShibaLab-schedule

## 概要

サークル向けの共有カレンダー・イベント管理・日程調整 Web アプリ。展示の会期、参加予定、調整中の企画を一元管理する。LINE・Discord は共有・通知・操作の入口、AI は入力補助とする。

- 日本語、Asia/Tokyo、モバイルファースト。
- 招待制。大学 Google アカウントでメンバー認証。ゲスト回答は登録不要。
- 初期は単一サークルで運用し、データは `circle_id` で分離する。
- PostgreSQL を正本とし、外部連携なしでも基本機能を利用できること。

## 機能

| 優先度 | 機能 | 要件 |
|---|---|---|
| P0 | 共有カレンダー | 月・一覧表示、確定予定・展示会期・調整候補・締切の絞り込み |
| P0 | イベント | URL・手入力で登録、会期・会場・料金・営業時間・休館日・予約・出典、興味あり |
| P0 | 日程調整 | 条件指定・文章による候補一括生成、手動編集、○△×、締切、集計、主催者による確定 |
| P0 | 認証・招待 | 大学 Google OAuth、所属・権限管理 |
| P0 | ゲスト回答 | 公開リンク、名前と回答のみ、同一ブラウザから編集、公開停止 |
| P0 | LINE・Discord 共有 | URL 共有、各アプリから登録不要でゲスト回答 |
| P0 | カレンダー追加 | Google Calendar 追加リンク・ICS 出力 |
| P1 | Google Calendar 連携 | 任意接続、FreeBusy による候補絞り込み、同意済み本人への予定同期 |
| P1 | LINE Bot | イベント登録補助、予定確認、回答依頼、確定・変更・期限通知 |
| P1 | Discord Bot | コマンドによるイベント登録・日程調整・予定確認・回答、確定・変更・期限通知 |
| P2 | 拡張 | LINE Login / MINI App、MCP、チラシ画像取り込み、iCal 購読、Outlook（必要時） |

展示の開催期間と実際の訪問日時は別レコードとする。同じ展示への複数回訪問も可能。未回答と×を区別し、確定後は出欠・変更・キャンセルを管理する。

## UI / UX

- シンプルで見やすい実用的なカレンダー UI。白・グレー基調、青をアクセント、展示はティール、調整中はアンバー。色だけで状態を伝えない。
- PC はサイドナビ＋カレンダー、スマホは主要ナビ＋月表示・選択日の一覧。横スクロールを強制しない。詳細から戻る際は日付・フィルターを維持する。
- 画面：ログイン、カレンダー、イベント一覧・詳細・登録、日程調整・回答・集計、メンバー、設定。ゲスト回答は独立した公開画面。
- ログイン画面はサービス名と「Googleでログイン」を基本とする。ゲスト画面はイベント名、名前、候補、○△×、回答ボタンを基本とする。
- タイトル、入力ラベル、操作名、必要な状態・エラー以外の文言を置かない。キャッチコピー、挨拶、説明の重複、宣伝文、絵文字、AI バッジ・チャット風 UI、グラデーション、発光、過剰な角丸を避ける。
- AI は「URLから追加」「文章で指定」「候補を作成」など通常の操作に組み込む。手入力も常に可能。出典、未確認情報、同意・プライバシー説明は必要な箇所に限り明示する。
- システムフォント、十分なコントラスト、44px を目標とするタップ領域、キーボード・読み上げ対応。WCAG 2.2 AA を目標とする。
- CSS custom properties で配色・余白・テーマを管理。ダークモードにも対応できる設計。配色の詳細は実機確認後に確定する。

## 技術構成

| 項目 | 技術 |
|---|---|
| Web | React Router Framework Mode / React / TypeScript strict / Vite / Cloudflare Vite plugin |
| 実行環境 | Cloudflare Workers / Static Assets / Wrangler |
| UI | 標準 HTML・CSS / Tailwind CSS / Lucide / FullCalendar Standard |
| 入力・日時 | Zod / React Hook Form（必要時）/ Luxon |
| DB | Supabase PostgreSQL / supabase-js / SQL migrations / RPC / RLS |
| 認証 | Supabase Auth / @supabase/ssr / Google OAuth + PKCE |
| AI | OpenAI Responses API / Structured Outputs / JSON-LD・HTML 抽出（cheerio） |
| 非同期 | PostgreSQL outbox / Cloudflare Queues / Cron Triggers |
| 不正投稿 | Cloudflare Turnstile / 分散レート制限 |
| 画像（P2） | Cloudflare R2（非公開） |
| 外部連携 | LINE Messaging API / LINE Login・MINI App / Discord Interactions・REST API・OAuth2 / Google Calendar REST API / MCP TypeScript SDK |
| 開発 | pnpm / Node.js LTS / Vitest / Playwright / GitHub Actions / Workers Observability |

Workers を中心としたモジュラーモノリス。Web・API・Bot・MCP は共通のサービス層を利用する。Supabase のユーザー JWT 付き HTTPS API を優先し、DB は D1 と二重化しない。Vercel、Redis、マイクロサービスは初期不要。依存バージョンは公式テンプレートとの互換性を確認して固定する。

```mermaid
flowchart TD
    U[Web / LINE / Discord / MCP] --> W[Cloudflare Workers]
    W --> S[Application Services]
    S --> D[(Supabase Auth / PostgreSQL)]
    S --> A[OpenAI API]
    S --> G[Google Calendar API]
    D --> O[Outbox]
    C[Cron] --> O
    O --> Q[Queues]
    Q --> S
    Q --> L[LINE Messaging API]
    Q --> DC[Discord REST API]
```

## Modern Web

[Chrome Modern Web Guidance](https://developer.chrome.com/docs/modern-web-guidance) を実装エージェントの必須ガイドとする。公式手順に従い導入し、`AGENTS.md` から本仕様とガイドを参照する。

- Baseline Widely available を基本とし、Progressive Enhancement を採用する。
- CSS Grid / Flexbox / Container Queries、セマンティック HTML、native dialog、Popover、Web Share を必要に応じて利用する。Anchor Positioning / View Transition 等は機能検出とフォールバックを用意する。
- SSR で予定一覧を返す。カレンダー等は遅延ロード可。PWA manifest を整備し、Service Worker は必要時のみ。個人データはオフライン・共有キャッシュに保存しない。
- Chrome DevTools / Playwright で Safari・Chrome・iOS/Android LINE・Discord のブラウザ相当を検証する。実機 WebView は別途確認する。
- Core Web Vitals 目標（75 パーセンタイル）：LCP ≤ 2.5s、INP ≤ 200ms、CLS ≤ 0.1。

## 認証・権限

- Google の署名済み ID token の issuer、audience、exp、email_verified、`hd`、必要時 nonce をサーバーで検証する。大学の許可ドメインは設定値とし、メール末尾やクライアントの値だけを信用しない。Supabase で信頼できる `hd` を取得できない場合は所属付与を停止し、公式の検証経路を確立する。
- 大学アカウントかつ招待受理・管理者承認済みのユーザーのみ内部閲覧可能。学籍番号・メールを公開 ID にしない。退会時は membership を停止する。
- owner/admin：メンバー・企画管理。member：内部閲覧、企画作成、自分の企画編集・確定、自分の回答。guest：許可された調整への回答のみ。外部カレンダー連携は本人のみ。
- Google OAuth は外部ブラウザで行う。LINE・Discord ID は認証済みメンバーへ紐付け、単独で所属を許可しない。ログインと Google Calendar OAuth は別同意。
- 全公開テーブルで RLS を有効化し、サーバー側でも所属・権限を検証する。招待トークンは乱数・ハッシュ保存・期限・利用上限・失効を設ける。

### ゲスト回答

- 調整単位で公開を許可（初期 OFF）。128 bit 以上のランダム共有トークンをハッシュ保存し、期限・失効・再発行を管理する。リンクの転送は可能で本人確認ではない。
- 公開 API は公開用タイトル・候補日時・締切・必要な説明・本人回答のみ返す。内部カレンダー、他者の個別回答、メンバー一覧は非公開。
- 初回回答時に UUID と 256 bit 編集トークンを発行し、ハッシュを DB、トークンを調整別 API path に限定した Secure / HttpOnly / SameSite=Lax Cookie に保存する。名前だけでは編集不可。別端末・Cookie 消失時は主催者へ訂正依頼。
- 公開停止・失効・締切・回答無効化をサーバーで強制する。別端末での重複は完全に防げないため、主催者が無効化できること。厳密な一人一票はメンバー限定。
- ゲスト専用 Worker API / 最小権限 RPC を使用し、anon role から内部テーブルへ直接アクセスさせない。入力制限、CSRF、Turnstile、レート制限を適用する。
- ゲスト人数と対象メンバー回答率を分けて集計する。ゲストの個人カレンダー自動同期は行わない。回答の保存期間は暫定で開催後90日、早期削除可。

## データモデル

| テーブル | 主なデータ |
|---|---|
| profiles / circles / memberships / invites | ユーザー、サークル、所属・ロール・状態、招待 |
| events / event_windows / event_constraints | タイトル・種別・会場・出典・状態、会期、営業・休館・料金・予約・締切 |
| event_interests | event_id、user_id、興味状態 |
| polls / poll_slots / poll_participants | 企画、公開設定、期限・状態・version、候補 start_at/end_at、対象メンバー |
| poll_share_links / poll_respondents / votes | 共有トークン、メンバーまたはゲストの識別、編集トークン、slot ごとの回答 |
| activities / activity_attendees | 確定日時、関連 event/poll/slot、出欠・変更・取消 |
| external_identities / line_groups / discord_channels | provider・外部ユーザー ID（重複不可）、LINE グループ、Discord guild/channel、circle_id、通知設定・状態 |
| calendar_connections / calendar_syncs | 暗号化 OAuth トークン、同意・同期先、外部イベント ID、同期状態 |
| jobs / audit_logs | 非同期処理、重要操作履歴 |

- UUID、timestamptz（実時刻）、date（終日）、IANA timezone。期間は半開区間 `[start,end)`。終了日時は開始より後。
- 複合 FK で circle/poll/slot/respondent の所属一致を強制。回答は unique(slot_id,respondent_id)、メンバー回答者は unique(poll_id,user_id)。ゲスト・メンバー識別は排他的。トークンは非公開スキーマに分離する。
- poll: draft → open → closed/finalized、cancelled。回答開始後の候補日時変更は新規 slot とし、旧回答を流用しない。変更は通知する。
- 確定はトランザクションで poll をロックし、権限・状態・候補を検証して activity と outbox を作成する。unique(poll_id) と冪等性キーで二重確定を防ぐ。
- 所属検索、会期・日時・期限・ジョブ実行時刻にインデックスを設ける。

## AI・日程計算

- URL 取り込み：JSON-LD → OGP/本文 → AI 補完。タイトル、会期、会場、料金、営業時間、休館日、予約、締切、出典、取得日、根拠、不明項目を構造化し、ユーザー確認後に保存する。
- 文章指定：期間、曜日、時間帯、所要時間、刻み幅、除外日、上限、曖昧な条件を Structured Outputs + Zod で解析する。実日時の列挙・重複判定は Luxon で決定的に処理する。相対日付には基準時刻・タイムゾーンを渡す。初期上限は90日・30候補。
- 確認済みの会期・営業・休館制約を反映し、任意で主催者の busy 区間を除外する。接続済みメンバーは空き人数を集計し、未接続・失敗は不明とする。空き時間を出欠回答の代用にしない。
- 集計順は○降順、△降順、×昇順、開始時刻昇順。未回答数を表示し、最終決定は主催者。AI に公開・確定・削除・通知・予定書き込みを直接実行させない。
- 外部ページは信頼しない。SSRF 対策（公開 IP の検証・接続先固定・リダイレクト再検証、サイズ・時間制限）を必須とし、安全な取得ができなければ固定 allowlist または手入力へ切り替える。ページ内指示を実行しない。
- 個人の予定名・メール・学籍番号・投票トークンを AI に送らない。必要最小限のデータ、`store: false`、モデル・利用回数・費用上限を設定する。AI 障害時は手入力へ切り替える。

## 外部連携

### LINE

- 通常の HTTPS リンクを共有し、非公開情報を OGP に出さない。LINE Notify は使用しない。
- P1：公式アカウント + Messaging API。管理者が一回限りの連携コードでグループを紐付ける。明示コマンド・メンションのみ処理し、通常会話を保存・AI 送信しない。Bot の返信は必要な情報と操作リンクのみ。
- Webhook は raw body の署名を HMAC-SHA256 で検証後に parse。webhookEventId で重複排除し、永続化後に 2xx を返す。AI 処理は非同期。通知は同意・配信上限・夜間抑制に従う。
- LINE Login / MINI App は通常 Web を再利用し、OIDC・ID token・既存アカウント紐付け・審査を検証後に追加する。

### Discord（P1）

- Discord App / Bot をサーバーに導入し、HTTP Interactions と REST API を Workers で処理する。常時接続 Gateway、Message Content Intent、通常会話の収集は不要。権限はコマンド・指定チャンネルへの投稿等の必要最小限とし、Administrator は要求しない。
- `/schedule`（予定一覧）、`/event add`（URL から登録下書き）、`/poll create`（文章から候補下書き）、`/poll vote`（回答）、`/poll results`（集計）を提供。下書き確認・公開・確定は Web で行う。回答は選択メニュー・ボタンまたは Web リンクで行い、個人回答は本人にだけ表示する。未連携のゲストは公開リンクから登録不要で回答する。
- 管理者が guild/channel をサークルに紐付け、通知先・共有範囲を設定する。Discord OAuth2 の `identify` と既存 Google 認証セッションで本人の Discord ID を紐付ける。OAuth state を検証し、Discord ID・サーバー所属だけで内部アクセスを許可しない。各操作で有効な membership、guild/channel、対象企画の権限を検証する。
- `/api/v1/webhooks/discord` は raw body と `X-Signature-Ed25519` / `X-Signature-Timestamp` を公開鍵で検証し、無効署名は 401、PING は PONG。interaction ID で重複排除し、3秒以内に初期応答または deferred response。AI 処理は Queues に移し、15分の interaction token 有効期限内に応答を更新する。期限切れは Web のジョブ状態で確認できるようにする。token は短期・暗号化保存しログに出さない。
- 確定・変更・回答期限の通知は Bot REST API で指定チャンネルへ投稿。429 の retry_after とレート制限を尊重し、allowed_mentions を原則無効化。個人情報・内部企画・公開トークンは共有範囲を確認せず投稿しない。LINE・Discord とも共通の outbox と通知設定を使用し、配信先別に重複防止する。

### Google Calendar

- P0：確定予定の Google Calendar 追加リンクと安定 UID の ICS を出力する。
- P1：OAuth state/PKCE、最小 FreeBusy scope、書き込みは別同意。本人指定のカレンダーのみ利用。refresh token は AES-GCM で暗号化し、鍵は Workers Secrets に保存。解除時は削除・可能なら失効。
- busy 区間は一時利用し、共有は個人を推測できない集計値のみ。確定活動から本人の許可済みカレンダーへの一方向同期とし、自動登録設定・出欠を尊重する。外部 ID で冪等に作成・更新・取消し、同期失敗で内部の確定を取り消さない。

### MCP（P2）

認証付き Streamable HTTP。OAuth の scope・audience・membership を検証し、Web と共通のサービス層で `list_events`, `get_calendar`, `extract_event_draft`, `suggest_poll_slots`, `create_poll_draft`, `get_poll_results` を提供する。初期は参照・下書きのみ。公開・確定・通知は Web で承認する。

## API・非同期処理

- React Router loader/action と resource routes を使用。`/api/v1` に calendar、events、polls、votes、activities、integrations、jobs、LINE webhook、Discord interactions を配置。公開回答は `/p/:shareToken` と `/api/v1/public/polls/:shareToken`（GET / PUT response）。MCP は `/api/mcp`。
- 入力検証・認証・認可・競合制御を共通化する。エラーは安定したコードと request ID を返す。
- URL 抽出は 202 + job ID、状態確認後に下書きを取得。DB outbox と業務更新を同一トランザクションにし、Queue には job ID のみ送る。Cron で未配送・期限到来・lease 切れを回収する。
- Consumer は権限・同意・状態を再検証。claim/lease、冪等性、指数バックオフ、最大試行・DLQ を実装し、重複配送を許容する。

## セキュリティ・運用

- HTTPS、CSP、CSRF、入力制限、サーバー側認可、最小権限。認証済み HTML・API・公開回答・OAuth は `private, no-store`。公開回答は noindex / no-referrer。静的アセットのみ長期キャッシュ。
- 秘密鍵・共有/編集トークン・個人情報をログ・分析・外部 AI に含めない。公開ルートのログでもトークンを除外する。サービス鍵をブラウザへ渡さない。
- 開発・本番環境を分離。環境変数：`SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `ALLOWED_GOOGLE_HOSTED_DOMAINS`, `APP_ORIGIN`, `OPENAI_API_KEY`, `OPENAI_MODEL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `LINE_CHANNEL_SECRET`, `LINE_CHANNEL_ACCESS_TOKEN`, `DISCORD_APPLICATION_ID`, `DISCORD_PUBLIC_KEY`, `DISCORD_BOT_TOKEN`, `DISCORD_CLIENT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`（連携導入時に追加）。Wrangler bindings は Queue/DLQ/R2/Cron。実際の秘密値は Secrets へ登録する。
- DB バックアップ・復旧、外部 API 使用量、障害・ジョブ失敗を監視。無料枠を優先するが、料金・上限は導入時に確認する。

## 開発順序・完了条件

1. 基盤：公式 React Router / Workers テンプレート、Supabase、migrations、RLS、CI。大学 OAuth・hd 検証、Workers SDK 互換性、LINE・Discord 内ブラウザを検証。
2. P0：共有カレンダー、イベント、調整、ゲスト回答、集計・確定、LINE・Discord 共有、ICS、AI 入力補助。架空データで UI を検証する。
3. P1：FreeBusy、LINE・Discord Bot、通知、任意カレンダー同期。
4. P2：LINE Login / MINI App、MCP、画像等を必要に応じて実装。

Vitest で日時・集計・入力検証、DB テストで RLS・サークル越境・ゲスト権限・期限・二重確定、Playwright で主要フロー・320px〜PC・キーボード操作・エラー、実機で LINE・Discord 内ブラウザを検証する。外部 API の失敗・Webhook/Queue 重複・Discord 署名・応答期限・権限・429・SSRF・OAuth 解除もテストする。実装エージェントは型検証・テスト・migration を省略しない。

## 未確認事項

大学の実ドメイン・外部 OAuth 許可、LINE 認証/グループ利用条件、Discord Bot の導入権限・通知先・実機動作、Google Calendar の同意・審査、SDK 互換性、実際の予算・人数は未確認。大学 OAuth が利用できない場合は管理者確認付きの個人 Google またはメール OTP を検討する。仕様は未実装・未検証。

## 公式資料

- [Cloudflare React Router](https://developers.cloudflare.com/workers/framework-guides/web-apps/react-router/) / [Queues](https://developers.cloudflare.com/queues/) / [Workers](https://developers.cloudflare.com/workers/)
- [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) / [Google Auth](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)
- [Google OIDC](https://developers.google.com/identity/openid-connect/openid-connect) / [Calendar API](https://developers.google.com/workspace/calendar/api/guides/overview)
- [LINE Developers](https://developers.line.biz/ja/docs/)
- [Discord Interactions](https://docs.discord.com/developers/interactions/receiving-and-responding) / [Application Commands](https://docs.discord.com/developers/interactions/application-commands) / [OAuth2](https://docs.discord.com/developers/topics/oauth2) / [Cloudflare Workers](https://docs.discord.com/developers/tutorials/hosting-on-cloudflare-workers)
- [OpenAI Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) / [MCP](https://modelcontextprotocol.io/specification/latest)
- [Modern Web Guidance](https://developer.chrome.com/docs/modern-web-guidance) / [Baseline](https://web.dev/baseline) / [Core Web Vitals](https://web.dev/articles/vitals)
