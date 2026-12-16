// CSV の読み書きと、取り込み用の行の解釈

export const COLUMNS = ['名前', '住所', '緯度', '経度', '関連URL', '行った', '行った日', 'メモ'];

// RFC 4180 形式（"" で囲む・"" で " を表す・セル内改行あり）を読む
export function parseCSV(text) {
  text = text.replace(/^﻿/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else q = false;
      } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

function esc(v) {
  const s = v == null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

// Excel でも文字化けしないよう先頭に BOM を付ける（UTF-8 のまま）
export function toCSV(rows) {
  return '﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
}

export function templateCSV() {
  return toCSV([
    COLUMNS,
    ['函館山', '北海道函館市', '41.7590', '140.7044', 'https://ja.wikipedia.org/wiki/函館山|https://ja.wikipedia.org/wiki/夜景', '1', '2025-08-14', 'ロープウェイで山頂へ。日没30分後がきれい'],
    ['摩耶山 掬星台', '兵庫県神戸市灘区摩耶山町', '', '', '', '', '', '緯度経度が空なら住所から位置を検索します'],
    ['稲佐山', '', '', '', '', '', '', '名前だけでもOK（名前で位置を検索）'],
  ]);
}

export function spotsToCSV(spots) {
  return toCSV([
    COLUMNS,
    ...spots.map((s) => [
      s.name, s.address, s.lat ?? '', s.lng ?? '', (s.urls || []).join('|'),
      s.visited ? '1' : '', s.visitedDate || '', s.memo,
    ]),
  ]);
}

const YES = new Set(['1', 'true', 'yes', 'y', 'o', '○', '〇', '◯', '●', '済', '済み', '行った', 'はい', 'x', '✓', '✔', 'done']);

export function normalizeDate(s) {
  s = (s || '').trim().normalize('NFKC');
  if (!s) return '';
  const m = s.match(/^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?/);
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const dt = new Date(y, mo - 1, d);
  if (dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function normalizeUrl(u) {
  u = (u || '').trim();
  if (!u) return '';
  if (/^www\./i.test(u)) u = 'https://' + u;
  return u;
}

export function splitUrls(s) {
  const out = [];
  for (const u of (s || '').split('|').map(normalizeUrl)) if (u && !out.includes(u)) out.push(u);
  return out;
}

export function nameKey(name) {
  return (name || '').normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

function num(s) {
  s = (s || '').trim().normalize('NFKC');
  if (s === '') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
}

// CSV の行（配列）→ 取り込み用のデータ。ヘッダー行があれば列名で対応付ける
export function rowsToRecords(rows) {
  if (!rows.length) return [];
  let idx = COLUMNS.map((_, i) => i);
  const head = rows[0].map((c) => c.trim().normalize('NFKC'));
  const hasHeader = head.includes('名前');
  if (hasHeader) {
    idx = COLUMNS.map((col) => head.indexOf(col.normalize('NFKC')));
    rows = rows.slice(1);
  }
  const get = (r, i) => (idx[i] >= 0 && r[idx[i]] != null ? String(r[idx[i]]).trim() : '');
  return rows.map((r, n) => {
    const lat = num(get(r, 2));
    const lng = num(get(r, 3));
    const date = normalizeDate(get(r, 6));
    const visitedFlag = YES.has(get(r, 5).normalize('NFKC').toLowerCase());
    const coordOk = lat != null && lng != null && !Number.isNaN(lat) && !Number.isNaN(lng)
      && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    return {
      line: n + (hasHeader ? 2 : 1),
      name: get(r, 0),
      address: get(r, 1),
      lat: coordOk ? lat : null,
      lng: coordOk ? lng : null,
      coordWarn: !coordOk && (get(r, 2) !== '' || get(r, 3) !== ''),
      urls: splitUrls(get(r, 4)),
      visited: visitedFlag || !!date,
      visitedDate: date || '',
      dateWarn: date === null,
      memo: get(r, 7),
    };
  });
}
