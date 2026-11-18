#!/usr/bin/env bash
# Установка docs2docs на этой машине. Идемпотентно. Репозиторий — единственный источник истины:
# всё, что ставится в $HOME, — симлинки на файлы отсюда.
#
#   bash install.sh           зависимость docx (npm) + команды md2docx, docxcheck в ~/.local/bin
#                             + скилл для Cursor (~/.cursor/skills) и Claude Code (~/.claude/skills)
#   bash install.sh --check   только показать состояние, ничего не менять
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STAMP="$(date +%Y%m%d_%H%M%S)"
CHECK=0
for a in "$@"; do
    case "$a" in
        --check) CHECK=1 ;;
        -h|--help) sed -n '2,8p' "${BASH_SOURCE[0]}"; exit 0 ;;
        *) echo "неизвестный аргумент: $a" >&2; exit 2 ;;
    esac
done

say() { printf '%s\n' "$*"; }

# link SRC DST — симлинк DST -> SRC; существующий не-наш объект уходит в бэкап.
link() {
    local src="$1" dst="$2"
    if [[ -L "$dst" && "$(readlink -f "$dst")" == "$(readlink -f "$src")" ]]; then
        say "ok      $dst"
        return
    fi
    if (( CHECK )); then say "TODO    $dst -> $src"; return; fi
    mkdir -p "$(dirname "$dst")"
    if [[ -e "$dst" || -L "$dst" ]]; then
        mv "$dst" "$dst.bak-$STAMP"
        say "backup  $dst.bak-$STAMP"
    fi
    ln -s "$src" "$dst"
    say "linked  $dst -> $src"
}

# 1) зависимости (docx; markdown-it + puppeteer-core для md2pdf)
if [[ -d "$ROOT/node_modules/docx" && -d "$ROOT/node_modules/markdown-it" && -d "$ROOT/node_modules/puppeteer-core" ]]; then
    say "ok      node_modules (docx, markdown-it, puppeteer-core)"
elif (( CHECK )); then
    say "TODO    npm install (нет node_modules/docx|markdown-it|puppeteer-core)"
else
    command -v npm >/dev/null || { echo "нужен npm (Node.js)" >&2; exit 1; }
    say "npm     установка зависимостей в $ROOT ..."
    if [[ -f "$ROOT/package-lock.json" ]]; then
        (cd "$ROOT" && npm ci --no-audit --no-fund)
    else
        (cd "$ROOT" && npm install --no-audit --no-fund)
    fi
fi

# 2) команды и скилл
chmod +x "$ROOT/bin/md2docx" "$ROOT/bin/md2pdf" "$ROOT/bin/docxcheck" 2>/dev/null || true
link "$ROOT/bin/md2docx"   "$HOME/.local/bin/md2docx"
link "$ROOT/bin/md2pdf"    "$HOME/.local/bin/md2pdf"
link "$ROOT/bin/docxcheck" "$HOME/.local/bin/docxcheck"
link "$ROOT/skill"         "$HOME/.cursor/skills/docs2docs"
link "$ROOT/skill"         "$HOME/.claude/skills/docs2docs"

# 3) предпосылки (только отчёт)
say ""
say "предпосылки:"
for t in node python3 pdftotext pdfimages pdf2docx; do
    if command -v "$t" >/dev/null 2>&1; then say "ok      $t"; else say "НЕТ     $t"; fi
done
# Chrome нужен md2pdf (headless); node может лежать только в nvm — лаунчер сам найдёт
if [[ -n "${CHROME_BIN:-}" || -x /usr/bin/google-chrome-stable || -x /usr/bin/google-chrome || -x /usr/bin/chromium ]]; then
    say "ok      chrome (для md2pdf)"
else
    say "НЕТ     chrome (md2pdf не соберёт PDF; поставьте google-chrome-stable)"
fi
case ":$PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *) say "ВНИМАНИЕ ~/.local/bin отсутствует в PATH — команды не будут находиться" ;;
esac
say "подсказки: pdftotext/pdfimages — пакет poppler-utils; pdf2docx — pip3 install --user pdf2docx"
