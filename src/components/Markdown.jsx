import React from 'react';

function inline(text) {
  const parts = [];
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g;
  let last = 0, m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const s = m[0];
    if (s.startsWith('**')) parts.push(<strong key={m.index}>{s.slice(2, -2)}</strong>);
    else if (s.startsWith('`')) parts.push(<code key={m.index}>{s.slice(1, -1)}</code>);
    else parts.push(<em key={m.index}>{s.slice(1, -1)}</em>);
    last = m.index + s.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

// 块级语法判断：所有分支必须共用同一组判断函数，保证主循环每轮都能推进 i，
// 否则遇到不规则行（如单独的 ">"、未成表的 "|" 行、缺少内容的 "#" 行）会死循环耗尽内存。
const isFence = (l) => l.startsWith('```');
const isTableStart = (l, next) => /^\|.*\|$/.test(l.trim()) && typeof next === 'string' && /^\|[\s:|-]+\|$/.test(next.trim());
const isHeading = (l) => /^(#{1,4})\s+(.+)$/.test(l);
const isQuote = (l) => /^>/.test(l);
const isUl = (l) => /^\s*[-*]\s+/.test(l);
const isOl = (l) => /^\s*\d+\.\s+/.test(l);
const isHr = (l) => l.trim() === '---';
const isBlockStart = (l, next) => isFence(l) || isHeading(l) || isQuote(l) || isUl(l) || isOl(l) || isHr(l) || isTableStart(l, next);

export default function Markdown({ text = '' }) {
  const lines = String(text ?? '').split('\n');
  const out = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const startIndex = i;
    const line = lines[i];

    if (isFence(line)) {
      const lang = line.slice(3).trim();
      const code = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) { code.push(lines[i]); i++; }
      if (i < lines.length) i++; // 跳过结束围栏
      out.push(<pre key={key++}><code data-lang={lang}>{code.join('\n')}</code></pre>);
    } else if (isTableStart(line, lines[i + 1])) {
      const header = line.trim().slice(1, -1).split('|').map((x) => x.trim());
      i += 2;
      const rows = [];
      while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) {
        rows.push(lines[i].trim().slice(1, -1).split('|').map((x) => x.trim()));
        i++;
      }
      out.push(
        <table key={key++}>
          <thead><tr>{header.map((h, j) => <th key={j}>{inline(h)}</th>)}</tr></thead>
          <tbody>{rows.map((r, j) => <tr key={j}>{r.map((c, k) => <td key={k}>{inline(c)}</td>)}</tr>)}</tbody>
        </table>
      );
    } else if (isHeading(line)) {
      const h = line.match(/^(#{1,4})\s+(.+)$/);
      const Tag = `h${h[1].length}`;
      out.push(<Tag key={key++}>{inline(h[2])}</Tag>);
      i++;
    } else if (isQuote(line)) {
      const quote = [];
      while (i < lines.length && isQuote(lines[i])) {
        quote.push(lines[i].replace(/^>\s?/, ''));
        i++;
      }
      out.push(
        <blockquote key={key++}>
          {quote.map((q, j) => (q.trim() ? <div key={j}>{inline(q)}</div> : <div key={j}>&nbsp;</div>))}
        </blockquote>
      );
    } else if (isUl(line)) {
      const items = [];
      while (i < lines.length && isUl(lines[i])) { items.push(lines[i].replace(/^\s*[-*]\s+/, '')); i++; }
      out.push(<ul key={key++}>{items.map((x, j) => <li key={j}>{inline(x)}</li>)}</ul>);
    } else if (isOl(line)) {
      const items = [];
      while (i < lines.length && isOl(lines[i])) { items.push(lines[i].replace(/^\s*\d+\.\s+/, '')); i++; }
      out.push(<ol key={key++}>{items.map((x, j) => <li key={j}>{inline(x)}</li>)}</ol>);
    } else if (isHr(line)) {
      out.push(<hr key={key++} />);
      i++;
    } else if (!line.trim()) {
      i++;
    } else {
      const para = [];
      while (i < lines.length && lines[i].trim() && !isBlockStart(lines[i], lines[i + 1])) {
        para.push(lines[i]);
        i++;
      }
      if (i === startIndex) { para.push(line); i++; } // 兜底：无论如何都消费当前行，防止死循环
      out.push(<p key={key++}>{inline(para.join(' '))}</p>);
    }

    // 最终保护：任何分支若意外未推进，也强制前进一行
    if (i === startIndex) i++;
  }
  return <div className="md">{out}</div>;
}
