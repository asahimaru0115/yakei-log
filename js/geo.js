// Nominatim（OpenStreetMap の無料検索）
// 利用規約：1秒に1回まで・入力中の自動検索（オートコンプリート）は禁止 → 送信ボタン/Enter のときだけ呼ぶ

const BASE = 'https://nominatim.openstreetmap.org';
let last = 0;
let chain = Promise.resolve();

function throttled(url) {
  const run = async () => {
    const wait = last + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    const res = await fetch(url, { headers: { 'Accept-Language': 'ja' } });
    if (!res.ok) throw new Error('検索サーバーのエラー（' + res.status + '）');
    return res.json();
  };
  const p = chain.then(run, run);
  chain = p.catch(() => {});
  return p;
}

// address オブジェクト → 日本式の住所（都道府県→市区町村→町名）
export function formatAddress(a, displayName) {
  if (a) {
    const parts = [a.province, a.state, a.county, a.city, a.town, a.village, a.city_district,
      a.suburb, a.quarter, a.neighbourhood, a.hamlet];
    const out = [];
    for (const p of parts) if (p && !out.includes(p)) out.push(p);
    if (out.length) {
      const jp = a.country_code === 'jp';
      return jp ? out.join('') : out.reverse().join(', ') + (a.country ? ', ' + a.country : '');
    }
  }
  return (displayName || '').replace(/, \d{3}-?\d{4}/, '').replace(/, 日本$/, '');
}

function toResult(r) {
  const nameFromDisplay = (r.display_name || '').split(',')[0].trim();
  return {
    name: (r.namedetails && (r.namedetails['name:ja'] || r.namedetails.name)) || r.name || nameFromDisplay,
    address: formatAddress(r.address, r.display_name),
    lat: Number(r.lat),
    lng: Number(r.lon),
    type: r.type,
  };
}

export async function search(q, limit = 8) {
  const url = `${BASE}/search?format=jsonv2&addressdetails=1&namedetails=1&accept-language=ja&limit=${limit}&q=${encodeURIComponent(q)}`;
  const list = await throttled(url);
  return list.map(toResult);
}

export async function reverse(lat, lng) {
  const url = `${BASE}/reverse?format=jsonv2&addressdetails=1&namedetails=1&accept-language=ja&zoom=18&lat=${lat}&lon=${lng}`;
  const r = await throttled(url);
  if (!r || r.error) return null;
  return toResult(r);
}

// CSV 取り込み用：住所 → 番地を削った住所 → 名前 の順に試す
export async function locate(address, name) {
  const tries = [];
  if (address) {
    tries.push(address);
    const short = address.normalize('NFKC').replace(/[\d\-－ー‐丁目番地号の\s]+$/u, '');
    if (short && short !== address) tries.push(short);
  }
  if (name) tries.push(name);
  for (const q of tries) {
    const r = await search(q, 1);
    if (r.length) return r[0];
  }
  return null;
}
