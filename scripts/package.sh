#!/bin/sh
# Chrome ウェブストアに出すのと同じ構成の zip を作る（拡張に要るファイルだけ）。
set -eu
cd "$(dirname "$0")/.."
version="$(node -p 'require("./manifest.json").version')"
out="sympl-$version.zip"
rm -f "$out"
zip -qrX "$out" manifest.json background.js editor.html editor.css editor.js \
  tokens.css vault-client.js lib ui vendor \
  icons/sympl.svg icons/icon-16.png icons/icon-32.png icons/icon-48.png icons/icon-128.png \
  -x '*.DS_Store'
echo "$out"
