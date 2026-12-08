# v0.8 Supabase 版のリリースと運用

| 環境 | Worker | ビルド結果 |
|---|---|---|
| ローカル | `pnpm dev` | `build/local` |
| ステージング | `shibalab-schedule-staging` | `build/staging` |
| 本番 | `shibalab-schedule` | `build/production` |

ステージングと本番には別のホスト名、Supabase プロジェクト、Google OAuth クライアント、Turnstile ウィジェットを用意します。公開先は各 Worker のカスタムドメインです。`workers.dev` とプレビュー URL は無効です。国内運用では Supabase の東京リージョンを候補にします。

## データベースと認証を準備する

1. Supabase CLI で環境ごとのプロジェクトをリンクします。適用先を確認して `supabase db push --dry-run` で差分を確認し、`supabase db push` で [`supabase/migrations`](supabase/migrations) を適用します。適用後の変更は新しいマイグレーションに記録します。
2. 各環境で Google OAuth のリダイレクト URI に `APP_ORIGIN` と `/auth/google/callback` を連結した URL を登録します。同じ環境の OAuth クライアントを Supabase Auth の Google プロバイダーにも設定し、大学側の許可を確認します。
3. 次のバインディングを対象の Worker に登録します。ローカルで同じ認証を試す場合は `.dev.vars` を使い、ステージングと本番では対象 Worker の Secrets を使います。

| バインディング | 設定値 |
|---|---|
| `APP_ORIGIN` | 公開ホスト名の HTTPS オリジン。`/` 以外のパスは付けない |
| `SUPABASE_URL` | 対象プロジェクトの HTTPS API オリジン |
| `SUPABASE_PUBLISHABLE_KEY` | 対象プロジェクトの `sb_publishable_` キー |
| `SUPABASE_SECRET_KEY` | 対象プロジェクトの `sb_secret_` キー |
| `ALLOWED_GOOGLE_HOSTED_DOMAINS` | 大学の Google Workspace ドメイン。複数はカンマ区切り |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | 同じ環境用の OAuth クライアント |
| `AUTH_PROOF_KEY` | 環境専用にランダムな32バイトを生成して base64url で表した値 |
| `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | 対象ホスト名用の Turnstile ウィジェット |

`APP_ENV` は Wrangler の環境設定で決まります。ホスト名の不一致は HTTP 421、設定不足や無効な認証設定は HTTP 503 を返します。`GET /healthz` は Worker のローカル設定のみを確認します。DB と認証の疎通は公開前の動作確認に含めます。

## 初回リリース

1. `pnpm release:check staging` を実行します。確認したステージングの Worker へ `pnpm exec wrangler deploy --config build/staging/server/wrangler.json` で適用し、カスタムドメインを関連付けます。生成設定にはビルド時点で環境が反映されているため、デプロイコマンドには `--env` を付けません。
2. 大学 Google アカウントでログインしてから Supabase の `auth.users` で UUID を確認し、次の SQL の UUID を置き換えて初回オーナーを登録します。以後の追加は管理画面の招待と承認で行います。

   ```sql
   with created_circle as (
     insert into shibalab.circles (name) values ('ShibaLab') returning id
   )
   insert into shibalab.memberships (circle_id, user_id, display_name, role, status)
   select id, '<auth.users の UUID>'::uuid, '管理者', 'owner', 'active' from created_circle;
   ```

3. 下記の公開前確認をステージングで実施します。本番も同じ手順で、`pnpm release:check production` と `pnpm exec wrangler deploy --config build/production/server/wrangler.json` を使います。
4. DB 所有者として [ゲスト回答の定期削除 SQL](supabase/operations/schedule-guest-retention.sql) を適用し、ジョブの実行を確認します。開催後90日を過ぎたゲスト回答を削除します。

ドライランで確認できるのは環境設定とビルド成果物です。Cloudflare 上の Secrets、カスタムドメイン、DB の適用状況は公開前にそれぞれ確認します。

## 公開前の確認

- 大学アカウントでのログイン、個人 Google アカウントでの拒否、未招待ユーザーの閲覧制限を実アカウントで確認する。
- iOS・Android の LINE・Discord 内ブラウザで、Turnstile、30候補の初回回答と再編集、文字拡大、読み上げ、キーボード操作、リンクのコピーを確認する。
- テスト用の招待と公開リンクで、承認、回答、公開停止、集計、確定、ICS 出力を通す。Workers Logs にはルート名とリクエスト ID を使い、トークン・URL・入力内容が残っていないことを確認する。
- ステージングの `/healthz` が応答し、ログイン後に表示月のカレンダーが取得できることを確認する。日本からカレンダー表示と回答の応答時間を測る。

## 復旧

- Worker の変更が原因なら、Cloudflare で直前の正常なバージョンへ戻します。Worker を戻した後も DB の適用済みマイグレーションは保持されます。
- データの破損が疑われる場合は書き込みを止め、バックアップを検証用プロジェクトへ復元し、対象データを確認します。バックアップの利用可否と復元手順は採用プランで確認します。
- Workers Logs は画面や DB から取得したリクエスト ID で照合します。ゲスト回答に含まれる名前と投票は主催者が早期に削除できます。
