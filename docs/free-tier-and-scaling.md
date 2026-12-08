# 無料枠での開始と将来拡張の設計方針

ShibaLab Schedule は **Cloudflare の無料枠で P0 の運用を開始し、利用規模や P1・P2 機能の追加に合わせてコードの作り直しなしに拡張できる** 構成を前提としている。現行仕様は [v0.9 仕様](specification.md)、デプロイ手順は [リリースと運用](operations.md) を参照する。

## 1. 無料枠での運用範囲（Phase 0 / P0）

| コンポーネント | 初期運用（無料枠） | 備考 |
|---|---|---|
| Cloudflare Workers | Workers Free（10 万 req/日、CPU 10 ms/req） | 単一サークルの予定閲覧・回答なら枠内に収まりやすい |
| Cloudflare D1 | D1 Free（500 万読取/日、10 万書込/日、1 DB 500 MB / アカウント合計 5 GB、Time Travel 7 日） | 環境ごとに D1 を 1 つ配置 |
| Static Assets / Turnstile / Rate Limiting / Cron / Queues | 無料枠（Queues は 1 万操作/日まで無料） | ゲスト回答保護と定期削除を P0 から利用。P1 の軽量非同期も無料枠で開始可能 |
| Google OpenID Connect | 無料 | 大学 Google アカウントの本人確認のみに使用 |
| 公開 URL | 初期はステージングの `workers.dev` で検証。本番公開時にカスタムドメインを接続 | 独自ドメイン取得までは追加費用ゼロで検証・試用可能 |

### 無料枠の制約（特に CPU 10 ms）を守る前提設計

すでに以下の最適化を現行実装へ組み込んでおり、今後の変更でも維持する。

- **静的アセットの長期キャッシュ**: [`public/_headers`](../public/_headers) で `/assets/*` に `immutable` キャッシュを設定し、JS/CSS の再取得で Worker を起動しない。
- **軽量なヘルスチェック**: `/healthz` は D1 へアクセスせず即答するため、死活監視で D1 読取枠と CPU を消費しない（[`workers/app.ts`](../workers/app.ts)）。
- **D1 往復の最小化**: 認可・読み込み・複数書き込みは `db.batch()` にまとめ、30 候補の一括保存・投票は `json_each()` で単一バッチ化する。
- **Cron の件数制限と頻度分離**: [`app/lib/retention.server.ts`](../app/lib/retention.server.ts) は期限切れセッション削除を毎時、90 日保持のゲスト回答削除を日次（03:17 JST）に分け、それぞれ最大 500 件に区切ることで D1 読取行数を抑える。
- **クライアント負荷の抑制**: FullCalendar は PC 月表示でのみ遅延読み込みし、スマホ・ゲスト画面は SSR HTML と最小限の JS で返す。

無料枠のまま本番運用に入る前に、ステージングの Workers Logs で **ログインコールバック** と **30 候補のゲスト回答** の CPU 時間と応答時間を確認する。

## 2. 有料プラン（Workers Paid）へ切り替える判断基準

次のいずれかに該当した段階で Cloudflare Workers Paid（月 $5〜）へ切り替える。**アプリ本体の書き換えは不要**で、プラン変更と [`wrangler.jsonc`](../wrangler.jsonc) の設定追加のみで移行できる。

1. 実測または運用で Workers の CPU 10 ms 上限に抵触した（ログイン・30 候補投稿など）。
2. P1 の **Cloudflare Queues**（LINE / Discord 通知の非同期配信、AI 抽出ジョブ）が無料枠（1 万操作/日）を超える、またはコンシューマー処理に 10 ms 超の CPU 時間が必要になった。
3. D1 Time Travel の復旧可能期間を 7 日から 30 日へ延ばしたい。
4. サークル数・利用者の増加で D1 の無料枠（1 DB 500 MB・書込 10 万行/日）に近づいた。

## 3. 将来拡張（P1・P2）の実装境界

無料運用の間も、将来機能を追加しやすい境界を維持する。

### API・Webhook・MCP の入口分離

- [`workers/app.ts`](../workers/app.ts) では `/api` 配下を HTML フォーム用の CSRF・`application/x-www-form-urlencoded` 検証から分離し、構造化ログのルート分類も `api` として切り分けている。
- P1 の `/api/v1/webhooks/line`、`/api/v1/webhooks/discord`、`/api/v1/jobs/:id`、P2 の `/api/mcp` は React Router の resource routes として追加し、各エンドポイントで署名検証（HMAC-SHA256 / Ed25519）または OAuth 検証を行う。

### D1 スキーマ拡張と Outbox パターン

- 業務データのテーブルはすべて `circle_id` で分離済みであり、複数サークル運用への拡張時もスキーマ構造を変更せずに済む。
- P1 の非同期処理は [`db/migrations/0001_initial.sql`](../db/migrations/0001_initial.sql) に互換追加する新マイグレーション（例: `0002_p1_async_and_integrations.sql`）で `jobs`、`external_identities`、`line_groups`、`discord_channels`、`calendar_connections`、`calendar_syncs` を追加する。
- 既存の `guardedBatch`（[`app/lib/db.server.ts`](../app/lib/db.server.ts)）に `insert into jobs (...)` を 1 文足すだけで、業務更新と Outbox 記録を同一トランザクションにできる。
- 無料枠のまま軽量な通知・定期処理を先に試す場合は Cron で `jobs` を回収する方式から始め、3 秒応答制限のある Discord / LINE Bot や AI 抽出を本格運用する段階で Queues へ切り替える。

### 認証の代替手段（大学 Google OAuth 変更への備え）

- 業務テーブル（`memberships`、`events`、`polls`、`activities` 等）は Google の `sub` やメールアドレスを直接持たず、内部 UUID の `profiles.id` を参照する。
- 大学側ポリシー変更で Google OAuth が制限された場合は、認証テーブル側（`profiles.google_sub` の `NOT NULL` 緩和や外部認証 ID テーブル追加、`sessions.hosted_domain` 判定の調整）の小規模マイグレーションのみで、業務データを無修正のまま引き継げる。

### 長期保守のルール

- `write_guards` と `db.batch()` を使う SQL を追加・変更するときは、必ず [`tests/integration/database.test.ts`](../tests/integration/database.test.ts)（Miniflare + 実マイグレーション）に競合・認可・ロールバックのテストを追加する。
- 本番デプロイ前は `pnpm release:check production --strict` で `database_id` と公開ルートの設定漏れを機械検証する（[`scripts/check-release.mjs`](../scripts/check-release.mjs)）。
