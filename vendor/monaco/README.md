# Monaco Editor（同梱版）

`vendor/monaco/vs/` は [monaco-editor](https://github.com/microsoft/monaco-editor) **0.52.2** の
AMD ビルドから、この拡張で使うファイルだけを残したものです。

- 元パッケージ: `monaco-editor@0.52.2` の `min/vs/`
- ライセンス: MIT（`LICENSE` を参照）
- 残しているもの
  - `loader.js`
  - `editor/editor.main.js` / `editor.main.css`
  - `basic-languages/yaml/yaml.js`（YAML のシンタックスハイライト）
  - `base/worker/workerMain.js`（エディタのワーカー）
  - `base/browser/ui/codicons/codicon/codicon.ttf`
  - `nls.messages.ja.js`（日本語 UI）
- 削除しているもの
  - `language/`（TypeScript / JSON / CSS / HTML の言語サービス）
  - YAML 以外の `basic-languages/`
  - 日本語以外の `nls.messages.*.js`

CDN やリモートコードは使わず、拡張内のファイルだけで動作します。
更新する場合は `scripts/update-monaco.sh` を実行してください。
