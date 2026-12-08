# ShibaLab-schedule

[ShibaLab-schedule v0.9](docs/specification.md) を現行仕様として使う。実装する機能の優先度と完了条件を着手前に確認する。D1 移行の順序と公開条件は [Cloudflare への移行設計](docs/cloudflare-transition.md) を参照する。

## Web UI

- HTML、CSS、ブラウザ側 JavaScript に着手する前に、[Modern Web Guidance](.agents/skills/modern-web-guidance/SKILL.md) を読み、該当するガイドを `search` と `retrieve` で確認する。ブラウザ対応の基準は Baseline Widely available とし、必要なフォールバックを用意する。
- ゲスト回答の動作確認は、Playwright の検証と LINE・Discord 内ブラウザの実機確認を含める。実機で確認できない場合は、検証結果にその範囲を記録する。
