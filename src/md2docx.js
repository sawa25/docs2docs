#!/usr/bin/env node
// Markdown (ограниченное подмножество) → DOCX, через пакет `docx`.
//
// Запускать через лаунчер из любого каталога (ставится install.sh в ~/.local/bin):
//   md2docx input.md                # → input.docx рядом
//   md2docx input.md output.docx
// (напрямую `node src/md2docx.js ...` тоже работает: пакет docx берётся из node_modules репозитория)
//
// Поддерживаемый синтаксис:
//   #> текст      — строка, выровненная вправо (титул)
//   #  Заголовок  — заголовок раздела (H1)
//   ## Заголовок  — заголовок подраздела (H2)
//   | a | b |     — таблица (строка |---| игнорируется)
//   - пункт       — маркированный пункт (рендерится как «— пункт», как в исходных ТЗ)
//   [PAGEBREAK]   — разрыв страницы
//   ==текст==     — выделение синим (новое/неподтвержденное содержимое)
//   !!текст!!     — выделение красным (изменения/дополнения относительно исходника)
//   **текст**     — полужирный внутри абзаца
//   пустая строка — конец абзаца

const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
  WidthType, AlignmentType, PageBreak, BorderStyle,
} = require('docx');

const BLUE = '0070C0';
const RED = 'C00000';
const BLACK = '000000';
const FONT = 'Times New Roman';
const SZ = 24;          // 12pt
const SZ_H1 = 28;       // 14pt
const SZ_H2 = 24;       // 12pt

// ---------- inline: ==синий==, !!красный!! и **жирный** ----------
function parseInline(text, baseColor) {
  const runs = [];
  // лексер: поочерёдно выделяем ==...== (синий) и !!...!! (красный); жадность внутри одного маркера допустима
  const tokenRe = /==([^=]*(?:[^=]*==[^=]*[^=]*)?)==|!!([^!]*(?:[^!]*!![^!]*[^!]*)?)!!/g;
  let last = 0, m;
  while ((m = tokenRe.exec(text)) !== null) {
    if (m.index > last) pushPlain(runs, text.slice(last, m.index), baseColor);
    if (m[1] !== undefined) pushPlain(runs, m[1], BLUE);
    else if (m[2] !== undefined) pushPlain(runs, m[2], RED);
    last = tokenRe.lastIndex;
  }
  if (last < text.length) pushPlain(runs, text.slice(last), baseColor);
  return runs;
}

function pushPlain(runs, part, color) {
  // жирный: **...**
  const boldParts = part.split(/\*\*([^*]+)\*\*/g);
  boldParts.forEach((bp, j) => {
    if (!bp) return;
    runs.push(new TextRun({
      text: bp, bold: j % 2 === 1, color,
      font: FONT, size: color !== BLACK ? SZ : undefined,
    }));
  });
}

function fullWrap(text, mark) {
  const t = text.trim();
  return t.startsWith(mark) && t.endsWith(mark) && t.length >= mark.length * 2;
}

// ---------- paragraphs ----------
function makeHeading(text, level) {
  const t = text.trim();
  const isBlue = fullWrap(t, '==');
  const isRed = fullWrap(t, '!!');
  const clean = isBlue ? t.slice(2, -2).trim() : isRed ? t.slice(2, -2).trim() : t;
  return new Paragraph({
    alignment: AlignmentType.LEFT,
    spacing: { before: 240, after: 120 },
    children: [new TextRun({
      text: clean, bold: true,
      color: isBlue ? BLUE : isRed ? RED : BLACK,
      font: FONT, size: level === 1 ? SZ_H1 : SZ_H2,
    })],
  });
}

function makeBody(text) {
  return new Paragraph({
    alignment: AlignmentType.BOTH,
    spacing: { after: 120, line: 300 },
    indent: { left: 567 },
    children: parseInline(text.trim(), BLACK),
  });
}

function makeTitleLine(text) {
  return new Paragraph({
    alignment: AlignmentType.RIGHT,
    spacing: { after: 120 },
    children: parseInline(text.trim(), BLACK),
  });
}

function makePageBreak() {
  return new Paragraph({ children: [new PageBreak()] });
}

// ---------- table ----------
function makeTable(rows) {
  const border = { style: BorderStyle.SINGLE, size: 4, color: '999999' };
  const borders = { top: border, bottom: border, left: border, right: border };
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: rows.map((cells, ri) => new TableRow({
      tableHeader: ri === 0,
      children: cells.map(c => new TableCell({
        borders,
        width: { size: 25, type: WidthType.PERCENTAGE },
        children: [new Paragraph({
          alignment: AlignmentType.LEFT,
          spacing: { after: 60 },
          children: parseInline(c.trim(), ri === 0 ? BLACK : BLACK).map(r => r),
        })].map(p => new Paragraph({
          alignment: AlignmentType.LEFT,
          spacing: { after: 60 },
          children: (() => {
            // первая строка — жирная шапка: дублируем parseInline с bold
            const runs = parseInline(c.trim(), BLACK);
            if (ri === 0) {
              // пересоздаём с bold — docx TextRun неизменяем, проще заново
              const boldRuns = [];
              const parts = c.trim().split(/(==[^=]*(?:[^=]*==[^=]*[^=]*)?==|!![^!]*(?:[^!]*!![^!]*[^!]*)?!!)/g);
              parts.forEach(part => {
                if (!part) return;
                let color = BLACK, txt = part;
                if (part.startsWith('==') && part.endsWith('==')) { color = BLUE; txt = part.slice(2, -2); }
                else if (part.startsWith('!!') && part.endsWith('!!')) { color = RED; txt = part.slice(2, -2); }
                boldRuns.push(new TextRun({ text: txt.trim(), bold: true, color, font: FONT, size: 22 }));
              });
              return boldRuns;
            }
            // ячейки данных: уменьшенный кегль — пересборка с size 22
            const dataRuns = [];
            const parts = c.trim().split(/(==[^=]*(?:[^=]*==[^=]*[^=]*)?==|!![^!]*(?:[^!]*!![^!]*[^!]*)?!!|\*\*[^*]+\*\*)/g);
            parts.forEach(part => {
              if (!part) return;
              let color = BLACK, txt = part, bold = false;
              if (part.startsWith('==') && part.endsWith('==')) { color = BLUE; txt = part.slice(2, -2); }
              else if (part.startsWith('!!') && part.endsWith('!!')) { color = RED; txt = part.slice(2, -2); }
              else if (part.startsWith('**') && part.endsWith('**')) { bold = true; txt = part.slice(2, -2); }
              dataRuns.push(new TextRun({ text: txt.trim(), bold, color, font: FONT, size: 22 }));
            });
            return dataRuns;
          })(),
        })),
      })),
    })),
  });
}

// ---------- разбор MD ----------
function convert(mdText) {
  const children = [];
  const lines = mdText.split('\n');
  let paraBuf = [];
  let tableBuf = [];
  let prevWasList = false;

  const flushPara = () => {
    if (paraBuf.length) {
      children.push(makeBody(paraBuf.join(' ')));
      paraBuf = [];
    }
  };
  const flushTable = () => {
    if (tableBuf.length) {
      children.push(makeTable(tableBuf));
      children.push(new Paragraph({ spacing: { after: 120 }, children: [] }));
      tableBuf = [];
    }
  };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');

    if (/^\s*$/.test(line)) { flushPara(); flushTable(); prevWasList = false; continue; }
    if (line.trim() === '[PAGEBREAK]') { flushPara(); flushTable(); children.push(makePageBreak()); continue; }

    // таблица
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushPara();
      const cells = line.trim().replace(/^\||\|$/g, '').split('|');
      if (cells.every(c => /^\s*:?-{2,}:?\s*$/.test(c))) continue; // разделитель
      tableBuf.push(cells);
      continue;
    } else flushTable();

    // заголовки (важен порядок: ### и #### раньше ## и #)
    if (/^#> /.test(line)) { flushPara(); children.push(makeTitleLine(line.slice(3))); continue; }
    if (/^#### /.test(line)) { flushPara(); children.push(makeHeading(line.slice(5), 3)); continue; }
    if (/^### /.test(line)) { flushPara(); children.push(makeHeading(line.slice(4), 3)); continue; }
    if (/^## /.test(line)) { flushPara(); children.push(makeHeading(line.slice(3), 2)); continue; }
    if (/^# /.test(line))  { flushPara(); children.push(makeHeading(line.slice(2), 1)); continue; }

    // маркированный пункт
    if (/^\s*- /.test(line)) {
      flushPara();
      children.push(makeBody('— ' + line.replace(/^\s*- /, '')));
      prevWasList = true;
      continue;
    }
    // продолжение пункта списка (строка без маркера сразу после пункта)
    if (prevWasList && /^\s{2,}\S/.test(line)) {
      // дописать к предыдущему — упрощенно: отдельный абзац с тем же отступом
      children.push(makeBody(line.trim()));
      continue;
    }
    prevWasList = false;

    // обычный текст: накопление многострочного абзаца
    paraBuf.push(line.trim());
  }
  flushPara(); flushTable();
  return children;
}

// ---------- main ----------
(async () => {
  let [inFile, outFile] = process.argv.slice(2);
  if (!inFile) { console.error('Usage: md2docx input.md [output.docx]'); process.exit(1); }
  if (!outFile) outFile = inFile.replace(/\.md$/i, '') + '.docx';

  const md = fs.readFileSync(inFile, 'utf8');
  const children = convert(md);

  const doc = new Document({
    styles: { default: { document: { run: { font: FONT, size: SZ, color: BLACK } } } },
    sections: [{
      properties: {
        page: {
          size: { width: 11906, height: 16838 },           // A4
          margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
        },
      },
      children,
    }],
  });

  const buf = await Packer.toBuffer(doc);
  fs.writeFileSync(outFile, buf);
  console.log(`  ✓ ${inFile} → ${outFile} (${children.length} блоков)`);
})().catch(e => { console.error(e); process.exit(1); });
