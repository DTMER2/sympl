# Sympl

YAML でノートを書く Chrome 拡張です。ツールバーのアイコンを押すと、サイドパネルでノートが開きます。

![Sympl](store/screenshot-1-light.png)

- アイコンでサイドパネルに開く。アイコンを右クリックして「タブで開く」を選ぶと、タブでも開く
- ショートカット Alt+S でもサイドパネルを開ける（`chrome://extensions/shortcuts` で変えられる）
- 同時に編集できるのは 1 か所だけ。ほかの場所には案内が出て、「ここで編集する」を押すとそちらに切り替わる
- ドキュメントごとに複数のタブを持てるノート
- VS Code と同じエディタ（Monaco）による入力と、YAML の構文チェック
- 空の `- ` で Enter / Backspace を押すと、1 段上の階層に戻る入力補助
- 画像の貼り付け、ライト／ダーク表示、入力が止まって 10 秒後の自動保存

ノートはブラウザの中に保存され、外部には送りません（[プライバシーポリシー](PRIVACY.md)）。

## 入れ方

Chrome ウェブストアから入れます（限定公開。リンクは公開後にここへ載せます）。

ソースから試す場合は、`chrome://extensions` で「デベロッパー モード」をオンにし、「パッケージ化されていない拡張機能を読み込む」でこのフォルダを選びます。

## AI との連携

[sympl-mcp](https://github.com/lactam6/sympl-mcp) を入れると、ノートを PC のフォルダに YAML ファイルとして保存し、Claude Code などの AI から MCP で読み書きできます（macOS / Linux）。

## 開発

ビルド工程も依存パッケージもありません。テストは Node.js 20 以上で動きます。

```sh
npm test             # テスト
npm run package      # ストアに出すのと同じ構成の zip を作る
```

| パス | 内容 |
| --- | --- |
| `manifest.json`, `background.js` | 拡張の設定と、アイコン・右クリックメニュー・サイドパネルまわりの処理 |
| `editor.*`, `tokens.css` | ノートのページ |
| `vault-client.js` | sympl-mcp との通信（Native Messaging） |
| `lib/`, `ui/` | 保存形式、編集の排他、エラー処理、表示の部品 |
| `vendor/` | Monaco Editor、js-yaml（各ライセンスを同梱） |
| `store/` | ストアの掲載文と画像 |

## ライセンス

MIT
