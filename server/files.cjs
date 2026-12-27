const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const AdmZip = require('adm-zip');

const TEXT_EXTS = new Set(['.md', '.markdown', '.txt', '.csv', '.json', '.yaml', '.yml', '.xml', '.log', '.ini', '.toml', '.css', '.js', '.ts', '.py', '.java', '.go', '.sql', '.html']);

function stripTags(xml) {
  return xml
    .replace(/<w:p[^>]*>/g, '\n')
    .replace(/<w:tab[^>]*>/g, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractPdfText(buf) {
  const raw = buf.toString('latin1');
  const chunks = [];
  const streamRe = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m;
  while ((m = streamRe.exec(raw)) !== null) {
    let data = Buffer.from(m[1], 'latin1');
    try {
      if (m[0].includes('/FlateDecode') || data[0] === 0x78) data = zlib.inflateSync(data);
    } catch { /* keep raw */ }
    const s = data.toString('latin1');
    const texts = [];
    const tjRe = /\((?:\\.|[^()\\])*\)/g;
    let t;
    while ((t = tjRe.exec(s)) !== null) {
      const val = t[0].slice(1, -1).replace(/\\([nrt()\\])/g, (_, c) => ({ n: '\n', r: '\r', t: '\t' }[c] || c));
      if (val.trim()) texts.push(val);
    }
    if (texts.length) chunks.push(texts.join(''));
  }
  return chunks.join('\n').trim();
}

function parseBuffer(filename, buf, depth = 0) {
  const ext = path.extname(filename).toLowerCase();
  if (TEXT_EXTS.has(ext)) return buf.toString('utf8').replace(/\0/g, '').trim();
  if (ext === '.docx') {
    try {
      const zip = new AdmZip(buf);
      const entry = zip.getEntry('word/document.xml');
      return entry ? stripTags(entry.getData().toString('utf8')) : '';
    } catch { return ''; }
  }
  if (ext === '.pdf') return extractPdfText(buf);
  if (ext === '.zip' && depth < 2) {
    try {
      const zip = new AdmZip(buf);
      const parts = [];
      for (const entry of zip.getEntries()) {
        if (entry.isDirectory) continue;
        const base = path.basename(entry.entryName);
        if (base.startsWith('__MACOSX') || base.startsWith('.')) continue;
        const sub = parseBuffer(base, entry.getData(), depth + 1);
        if (sub) parts.push(`\n===== ${entry.entryName} =====\n${sub}`);
      }
      return parts.join('\n').trim();
    } catch { return ''; }
  }
  return '';
}

function parseFile(filePath) {
  return parseBuffer(path.basename(filePath), fs.readFileSync(filePath));
}

function chunkText(text, size = 900, overlap = 120) {
  const clean = (text || '').replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  const paragraphs = clean.split(/\n{2,}|(?<=\n)(?=#{1,4}\s)/).filter(Boolean);
  const chunks = [];
  let current = '';
  for (const p of paragraphs) {
    if (current.length + p.length <= size) {
      current = current ? `${current}\n\n${p}` : p;
    } else {
      if (current) chunks.push(current.trim());
      if (p.length > size) {
        for (let i = 0; i < p.length; i += size - overlap) {
          chunks.push(p.slice(i, i + size).trim());
          if (i + size >= p.length) break;
        }
        current = '';
      } else {
        current = p;
      }
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks.filter(Boolean);
}

function searchChunks(chunks, query, limit = 6) {
  const tokens = String(query || '').toLowerCase().match(/[\u4e00-\u9fa5]{2,}|[a-z0-9_]{2,}/g) || [];
  if (!tokens.length) return [];
  const scored = chunks.map((c, idx) => {
    const text = (c.content || '').toLowerCase();
    let score = 0;
    for (const t of new Set(tokens)) {
      let pos = text.indexOf(t);
      while (pos !== -1) {
        score += 1 + Math.min(t.length, 10) * 0.15;
        pos = text.indexOf(t, pos + t.length);
      }
    }
    return { ...c, score };
  }).filter((c) => c.score > 0).sort((a, b) => b.score - a.score);
  return scored.slice(0, limit);
}

module.exports = { parseBuffer, parseFile, chunkText, searchChunks };
