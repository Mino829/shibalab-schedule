# ShibaLab Schedule

サークル向け共有カレンダーです。v0.9 の P0 は React Router、Cloudflare Workers、D1、Google OpenID Connect で動作します。[現行仕様 v0.9](docs/specification.md) · [Cloudflare への移行設計](docs/cloudflare-transition.md) · [無料枠と将来拡張](docs/free-tier-and-scaling.md)

[技術・システム構成図](docs/architecture.md)で、画面から D1 への処理の流れ、認証、ゲスト回答、データの関係、運用環境を確認できます。

## フォルダ構成

| フォルダ | 内容 |
|---|---|
| `app/` | 画面、ルート、サーバー側の認証と DB 操作 |
| `workers/` | Workers のエントリーポイントと定期処理の起動 |
| `db/` | D1 のマイグレーション |
| `tests/` | 単体、D1 統合、ブラウザ検証とテスト用環境 |
| `scripts/` | リリース用のローカル検証 |
| `docs/` | 現行仕様、リリース手順、旧仕様 |

## ローカルで検証する

Node.js 24 と pnpm 10.34.9 を使います。

```sh
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm exec playwright install chromium
pnpm test:e2e
```

統合テストとブラウザテストは、Miniflare の D1 に本番と同じマイグレーションを適用します。ブラウザテストは Google の認可コード交換、ID トークンの署名検証とドメイン確認、招待、承認、イベント登録、30候補の作成、ゲスト回答と再編集、確定、ICS 出力を検証します。Google と Turnstile の外部応答はテスト環境で再現します。

実際の OAuth でローカル起動する場合は `.dev.vars.example` を `.dev.vars` にコピーし、大学ドメインと Google OAuth クライアントを設定します。`pnpm db:migrate:local` を実行してから `pnpm dev` で起動します。`APP_ORIGIN` の記入例は `http://127.0.0.1:5173` です。初回オーナーの登録は [リリースと運用](docs/operations.md) を参照してください。

## リリース前の検証

`pnpm release:check staging` と `pnpm release:check production` は、それぞれの構成でビルドし、Wrangler のドライランを実行します。v0.9 の公開と復旧は [Cloudflare 版のリリースと運用](docs/operations.md) を参照してください。
