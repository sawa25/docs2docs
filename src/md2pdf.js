#!/usr/bin/env node
// Markdown (GFM tables + mermaid diagrams) → PDF, via headless Chrome.
// Вынесен из rt-expo/totalmap/build.js в docs2docs 18.11.2026 (логика без изменений,
// добавлен только автопоиск Chrome).
//
//   md2pdf file.md              # один документ → file.pdf рядом
//   md2pdf a.md b.md            # несколько
//   md2pdf                      # все *.md в текущей папке
//
// Другой Chrome:  CHROME_BIN=/path/to/chrome md2pdf file.md

const fs = require('fs');
const path = require('path');
const os = require('os');
const MarkdownIt = require('markdown-it');
const puppeteer = require('puppeteer-core');

// Chrome: CHROME_BIN, затем типовые системные пути (первый существующий).
const CHROME_BIN = process.env.CHROME_BIN
  || ['/usr/bin/google-chrome-stable', '/usr/bin/google-chrome', '/usr/bin/chromium']
    .find(p => fs.existsSync(p));
const PAGE_MARGIN = { top: '18mm', bottom: '18mm', left: '16mm', right: '16mm' };

const CSS = `
  @page { size: A4; margin: ${PAGE_MARGIN.top} ${PAGE_MARGIN.right}; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Color Emoji",
         "DejaVu Sans", sans-serif; color:#24292f; line-height:1.55; font-size:13px; }
  h1 { font-size:1.9em; border-bottom:1px solid #d0d7de; padding-bottom:.3em; page-break-after:avoid; }
  h2 { font-size:1.4em; border-bottom:1px solid #d0d7de; padding-bottom:.3em; margin-top:1.7em; page-break-after:avoid; }
  h3 { font-size:1.15em; margin-top:1.3em; page-break-after:avoid; }
  p, li { orphans:3; widows:3; }
  code { font-family:"SFMono-Regular",Consolas,"DejaVu Sans Mono",monospace;
         background:#eff1f3; padding:.15em .35em; border-radius:5px; font-size:.88em; }
  pre { background:#f6f8fa; padding:14px; border-radius:8px; overflow:auto; page-break-inside:avoid; }
  pre code { background:none; padding:0; font-size:.85em; }
  table { border-collapse:collapse; width:100%; margin:1em 0; page-break-inside:avoid; font-size:.9em; }
  th, td { border:1px solid #d0d7de; padding:6px 13px; text-align:left; vertical-align:top; }
  th { background:#f6f8fa; font-weight:600; }
  blockquote { border-left:4px solid #d0d7de; padding:0 14px; color:#57606a; margin:1em 0; }
  hr { border:none; border-top:2px solid #d0d7de; margin:1.6em 0; }
  img { max-width:100%; max-height:240mm; height:auto; border-radius:6px; margin:.8em 0; }
  .mermaid { text-align:center; margin:1.2em 0; page-break-inside:avoid; }
  .mermaid svg { max-width:100%; height:auto; }
`;

function toHtml(mdText, srcDir) {
  const md = new MarkdownIt({ html: true, linkify: true, breaks: false });
  const defaultFence = md.renderer.rules.fence.bind(md.renderer.rules);
  // ```mermaid fenced blocks → <div class="mermaid">…</div> for mermaid.js to render.
  md.renderer.rules.fence = (tokens, idx, options, env, self) => {
    const t = tokens[idx];
    if (t.info.trim() === 'mermaid') {
      return `<div class="mermaid">${md.utils.escapeHtml(t.content)}</div>`;
    }
    return defaultFence(tokens, idx, options, env, self);
  };
  const body = md.render(mdText);
  // CDN-скрипт нужен ТОЛЬКО если в документе есть mermaid-диаграммы.
  // Лишний <script src> блокирует событие load (page.pdf ждёт его) — на машинах
  // без доступа к CDN конвертация зависала на 30–60 c или падала по таймауту.
  const hasMermaid = body.includes('class="mermaid"');
  let mermaidTag = '';
  if (hasMermaid) {
    const local = path.join(__dirname, '..', 'vendor', 'mermaid.min.js');
    if (fs.existsSync(local)) {
      // onload/onerror обязательны и здесь: без onload __mmdReady не выставится
      // и конвертация будет 40 с ждать в tryMermaid, отдав PDF без диаграмм (баг
      // унаследован из rt-expo/totalmap, проявился при выносе 18.11.2026).
      mermaidTag = `<script src="file://${local}" onload="window.__mmdReady=true" onerror="window.__mmdFailed=true"></script>`;
    } else {
      mermaidTag = `<script async src="https://cdn.jsdelivr.net/npm/mermaid@10/dist/mermaid.min.js"
        onload="window.__mmdReady=true" onerror="window.__mmdFailed=true"
        onabort="window.__mmdFailed=true"></script>`;
    }
  }
  // Сброс флагов — ДО тега mermaid (см. комментарий в инлайн-скрипте).
  const resetTag = `<script>window.__mmdReady=false;window.__mmdFailed=false;</script>`;
  // <base> + tmp-файл рядом с исходником: относительные пути картинок
  // разрешаются относительно папки markdown-файла, а не os.tmpdir().
  const baseTag = srcDir ? `<base href="file://${srcDir.replace(/([^/])$/, '$1/')}">` : '';
  return `<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
${baseTag}
<style>${CSS}</style>
${resetTag}
${mermaidTag}
</head><body>
${body}
<script>
  // mermaid — по возможности; PDF не должен зависеть от доступности CDN:
  // если скрипт не загрузился или диаграмм нет — просто ставим __done.
  // ВАЖНО: флаги сбрасываются в <head> ДО тега mermaid (resetTag выше):
  // у синхронного локального script onload срабатывает до этого инлайн-скрипта,
  // и сброс здесь затирал уже выставленный ready → 40 с пустого ожидания и PDF
  // без диаграмм (баг унаследован из rt-expo/totalmap, выявлен при выносе 18.11.2026).
  setTimeout(function () { window.__done = true; }, 45000); // страховочный таймер
  function tryMermaid(left) {
    var hasDiagrams = !!document.querySelector('.mermaid');
    if (window.__mmdReady && hasDiagrams) {
      try {
        mermaid.initialize({ startOnLoad:false, theme:'default', securityLevel:'loose',
          flowchart:{useMaxWidth:true,htmlLabels:true}, sequence:{useMaxWidth:true} });
        mermaid.run().then(function(){ window.__done=true; })
                    .catch(function(e){ window.__err=String(e); window.__done=true; });
      } catch (e) { window.__err=String(e); window.__done=true; }
    } else if (window.__mmdFailed || !hasDiagrams || left <= 0) {
      window.__done = true; // без диаграмм — но PDF соберётся
    } else {
      setTimeout(function () { tryMermaid(left - 1); }, 500);
    }
  }
  tryMermaid(80); // ~40 c ожидания mermaid, дальше — без него
</script>
</body></html>`;
}

async function convert(browser, inFile) {
  const outFile = inFile.replace(/\.md$/i, '') + '.pdf';
  const srcDir = path.dirname(path.resolve(inFile));
  const html = toHtml(fs.readFileSync(inFile, 'utf8'), srcDir);
  const tmp = path.join(srcDir, `.md2pdf-${process.pid}.html`);
  fs.writeFileSync(tmp, html);
  try {
    const page = await browser.newPage();
    await page.goto('file://' + tmp, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForFunction('window.__done === true', { timeout: 120000 });
    const err = await page.evaluate(() => window.__err);
    await page.pdf({ path: outFile, format: 'A4', printBackground: true, margin: PAGE_MARGIN });
    await page.close();
    console.log(`  ✓ ${inFile} → ${outFile}${err ? `  (mermaid: ${err})` : ''}`);
    return err ? 1 : 0;
  } finally {
    fs.unlinkSync(tmp);
  }
}

(async () => {
  let files = process.argv.slice(2);
  if (!files.length) {
    files = fs.readdirSync('.').filter(f => f.toLowerCase().endsWith('.md')).sort();
    if (!files.length) { console.error('No .md files in current directory.'); process.exit(1); }
    console.log(`No files given — converting all ${files.length} *.md in ${process.cwd()}`);
  }
  const missing = files.filter(f => !fs.existsSync(f));
  if (missing.length) { console.error('Not found:', missing.join(', ')); process.exit(1); }

  const browser = await puppeteer.launch({
    executablePath: CHROME_BIN, headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--font-render-hinting=none'],
  });
  let problems = 0;
  try {
    for (const f of files) {
      try { problems += await convert(browser, f); }
      catch (e) { console.error(`  ✗ ${f}: ${e.message}`); problems++; }
    }
  } finally {
    await browser.close();
  }
  console.log(`Done: ${files.length} file(s)${problems ? `, ${problems} issue(s)` : ', all ok'}.`);
  process.exit(problems ? 1 : 0);
})();
