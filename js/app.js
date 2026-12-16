import * as db from './db.js';
import * as geo from './geo.js';
import { parseCSV, rowsToRecords, templateCSV, spotsToCSV, nameKey, normalizeUrl } from './csv.js';

/* =========================================================
   小物
   ========================================================= */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const escHTML = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isHttp = (u) => /^https?:\/\//i.test(u);

function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function fmtDate(s) {
  if (!s) return '';
  const [y, m, d] = s.split('-').map(Number);
  return `${y}/${m}/${d}`;
}
function fmtPos(lat, lng) { return `${lat.toFixed(5)}, ${lng.toFixed(5)}`; }

let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, ms);
}

function download(filename, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

const store = {
  get(k, def) { try { const v = localStorage.getItem('yakei.' + k); return v == null ? def : JSON.parse(v); } catch { return def; } },
  set(k, v) { localStorage.setItem('yakei.' + k, JSON.stringify(v)); },
};

/* =========================================================
   状態
   ========================================================= */
let spots = [];
const state = {
  view: 'map',
  filter: store.get('filter', 'all'),
  sort: store.get('sort', 'created'),
  night: store.get('night', false),
  openDetailId: null,
};

async function reload() {
  spots = await db.getAll();
  renderMarkers();
  renderList();
  renderProgress();
  if (state.openDetailId) {
    const s = spots.find((x) => x.id === state.openDetailId);
    if (s) renderDetail(s);
  }
}

/* =========================================================
   画面の重なり（詳細・フォーム・位置指定）と Android の戻るボタン
   ========================================================= */
const layers = [];
history.replaceState({ depth: 0 }, '');
function pushLayer(el, onClose) {
  layers.push({ el, onClose });
  history.pushState({ depth: layers.length }, '');
  el.hidden = false;
}
function popLayerUI() {
  const top = layers.pop();
  top.el.hidden = true;
  if (top.onClose) top.onClose();
}
window.addEventListener('popstate', (e) => {
  const depth = (e.state && e.state.depth) || 0;
  while (layers.length > depth) popLayerUI();
});
function closeTop() {
  if (!layers.length) return Promise.resolve();
  return new Promise((res) => {
    window.addEventListener('popstate', () => setTimeout(res, 0), { once: true });
    history.back();
  });
}

/* =========================================================
   タブ
   ========================================================= */
function showView(name) {
  state.view = name;
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
  $$('.tabbar button').forEach((b) => b.classList.toggle('on', b.dataset.view === name));
  if (name === 'map') setTimeout(() => map.invalidateSize(), 0);
  if (name === 'settings') renderSettings();
}
$$('.tabbar button').forEach((b) => b.addEventListener('click', () => showView(b.dataset.view)));

/* =========================================================
   地図
   ========================================================= */
const CARTO_KEY = ((window.YAKEI_CONFIG && window.YAKEI_CONFIG.CARTO_KEY) || '').trim();
let mapSource = CARTO_KEY ? 'carto' : 'gsi';
let mapSourceReason = CARTO_KEY ? '' : 'APIキーが設定されていないため';

const map = L.map('map', { zoomControl: false, center: [36.2, 137.8], zoom: 5, minZoom: 3 });
map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
let baseLayer = null;

function makeBaseLayer() {
  if (mapSource === 'carto') {
    const style = state.night ? 'dark_all' : 'voyager';
    const layer = L.tileLayer(
      `https://{s}.basemaps.cartocdn.com/rastertiles/${style}/{z}/{x}/{y}{r}.png?key=${encodeURIComponent(CARTO_KEY)}`,
      { subdomains: 'abcd', maxNativeZoom: 19, maxZoom: 20, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors © <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>' },
    );
    let ok = 0, ng = 0;
    layer.on('tileload', () => { ok++; });
    layer.on('tileerror', () => {
      ng++;
      if (layer === baseLayer && ok === 0 && ng >= 4 && navigator.onLine) {
        mapSource = 'gsi';
        mapSourceReason = 'CARTOの地図が読み込めなかったため';
        toast('CARTOの地図が使えないため、国土地理院の地図に切り替えました', 4000);
        setBaseLayer();
      }
    });
    return layer;
  }
  return L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {
    minNativeZoom: 5, maxNativeZoom: 18, maxZoom: 20,
    attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">国土地理院</a>',
  });
}

function setBaseLayer() {
  if (baseLayer) map.removeLayer(baseLayer);
  baseLayer = makeBaseLayer().addTo(map);
  document.body.classList.toggle('night', state.night);
  $('#map').classList.toggle('gsi-dark', state.night && mapSource === 'gsi');
  $('#btn-night').classList.toggle('on', state.night);
}

$('#btn-night').addEventListener('click', () => {
  state.night = !state.night;
  store.set('night', state.night);
  setBaseLayer();
  toast(state.night ? '夜モード（Dark Matter）' : '通常モード（Voyager）', 1400);
});

/* ---------- ピン ---------- */
function pinIcon(visited) {
  const fill = visited ? '#f4b942' : '#3b7cf5';
  const inner = visited
    ? '<path d="M15 8.2l1.9 3.9 4.3.6-3.1 3 .7 4.3-3.8-2-3.8 2 .7-4.3-3.1-3 4.3-.6z" fill="#fff"/>'
    : '<circle cx="15" cy="14" r="4.6" fill="#fff"/>';
  return L.divIcon({
    className: '',
    html: `<div class="pin"><svg viewBox="0 0 30 40"><path d="M15 1C7.3 1 1 7.2 1 14.8 1 25 15 39 15 39s14-14 14-24.2C29 7.2 22.7 1 15 1Z" fill="${fill}" stroke="rgba(0,0,0,.35)" stroke-width="1"/>${inner}</svg></div>`,
    iconSize: [30, 40],
    iconAnchor: [15, 39],
  });
}
const ICON_TODO = pinIcon(false);
const ICON_DONE = pinIcon(true);
const markerLayer = L.layerGroup().addTo(map);

function renderMarkers() {
  markerLayer.clearLayers();
  for (const s of spots) {
    if (s.lat == null || s.lng == null) continue;
    L.marker([s.lat, s.lng], {
      icon: s.visited ? ICON_DONE : ICON_TODO,
      title: s.name,
      zIndexOffset: s.visited ? 100 : 0,
    }).on('click', () => openDetail(s.id)).addTo(markerLayer);
  }
}

function fitAll() {
  const pts = spots.filter((s) => s.lat != null).map((s) => [s.lat, s.lng]);
  if (pts.length === 1) map.setView(pts[0], 13);
  else if (pts.length > 1) map.fitBounds(pts, { padding: [40, 40], maxZoom: 13 });
}

/* ---------- 現在地 ---------- */
let meMarker = null;
let meCircle = null;
function getPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('この端末では現在地が使えません')); return; }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve(p),
      (e) => {
        const msg = e.code === 1 ? '位置情報が許可されていません（Chromeのサイト設定で許可してください）'
          : e.code === 3 ? '現在地の取得に時間がかかっています。空が開けた場所で再度お試しください'
            : '現在地を取得できませんでした';
        reject(new Error(msg));
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 },
    );
  });
}
function showMe(p) {
  const ll = [p.coords.latitude, p.coords.longitude];
  if (!meMarker) {
    meMarker = L.marker(ll, { icon: L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), interactive: false, zIndexOffset: 1000 }).addTo(map);
    meCircle = L.circle(ll, { radius: p.coords.accuracy, color: '#2f7bff', weight: 1, fillOpacity: 0.08, interactive: false }).addTo(map);
  } else {
    meMarker.setLatLng(ll);
    meCircle.setLatLng(ll).setRadius(p.coords.accuracy);
  }
  return ll;
}
$('#btn-locate').addEventListener('click', async () => {
  toast('現在地を取得中…', 1500);
  try {
    const p = await getPosition();
    const ll = showMe(p);
    map.setView(ll, Math.max(map.getZoom(), 15));
  } catch (e) { toast(e.message, 4000); }
});
$('#btn-add-here').addEventListener('click', async () => {
  toast('現在地を取得中…', 1500);
  try {
    const p = await getPosition();
    const ll = showMe(p);
    map.setView(ll, Math.max(map.getZoom(), 15));
    openForm({ preset: { lat: ll[0], lng: ll[1] }, autoAddress: true });
  } catch (e) { toast(e.message, 4000); }
});

/* ---------- 長押しで登録 ---------- */
let lastLongPress = 0;
function onLongPress(latlng) {
  if (document.body.classList.contains('picking') || layers.length) return;
  if (Date.now() - lastLongPress < 1000) return;
  lastLongPress = Date.now();
  if (navigator.vibrate) navigator.vibrate(25);
  openForm({ preset: { lat: latlng.lat, lng: latlng.lng }, autoAddress: true });
}
map.on('contextmenu', (e) => onLongPress(e.latlng)); // Android Chrome は長押しで contextmenu が来る
(() => { // 念のため自前でも長押しを判定
  const el = map.getContainer();
  let timer = null, sx = 0, sy = 0;
  const cancel = () => { clearTimeout(timer); timer = null; };
  el.addEventListener('touchstart', (e) => {
    if (e.touches.length !== 1) { cancel(); return; }
    const t = e.touches[0];
    sx = t.clientX; sy = t.clientY;
    cancel();
    timer = setTimeout(() => {
      timer = null;
      const rect = el.getBoundingClientRect();
      onLongPress(map.containerPointToLatLng([sx - rect.left, sy - rect.top]));
    }, 650);
  }, { passive: true });
  el.addEventListener('touchmove', (e) => {
    const t = e.touches[0];
    if (e.touches.length !== 1 || Math.hypot(t.clientX - sx, t.clientY - sy) > 10) cancel();
  }, { passive: true });
  el.addEventListener('touchend', cancel, { passive: true });
  el.addEventListener('touchcancel', cancel, { passive: true });
})();

/* ---------- 検索 ---------- */
let tempMarker = null;
function clearTemp() { if (tempMarker) { map.removeLayer(tempMarker); tempMarker = null; } }
const resultsEl = $('#search-results');
function hideResults() { resultsEl.hidden = true; }

$('#search-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('#search-input').value.trim();
  if (!q) { hideResults(); return; }
  $('#search-input').blur();
  const key = nameKey(q);
  const local = spots.filter((s) => nameKey(s.name).includes(key) || nameKey(s.address).includes(key)).slice(0, 5);
  resultsEl.innerHTML = '';
  if (local.length) {
    resultsEl.insertAdjacentHTML('beforeend', '<div class="group">登録済み</div>');
    for (const s of local) {
      const b = document.createElement('button');
      b.innerHTML = `<div class="r-name">${s.visited ? '★ ' : ''}${escHTML(s.name)}</div><div class="r-sub">${escHTML(s.address || '')}</div>`;
      b.addEventListener('click', () => {
        hideResults();
        map.setView([s.lat, s.lng], Math.max(map.getZoom(), 15));
        if (!document.body.classList.contains('picking')) openDetail(s.id);
      });
      resultsEl.appendChild(b);
    }
  }
  resultsEl.insertAdjacentHTML('beforeend', '<div class="group">地図の検索結果</div><div class="msg" id="search-wait">検索中…</div>');
  resultsEl.hidden = false;
  try {
    const list = await geo.search(q);
    $('#search-wait')?.remove();
    if (!list.length) resultsEl.insertAdjacentHTML('beforeend', '<div class="msg">見つかりませんでした。別の言い方や、市区町村名を付けて試してください</div>');
    for (const r of list) {
      const b = document.createElement('button');
      b.innerHTML = `<div class="r-name">${escHTML(r.name)}</div><div class="r-sub">${escHTML(r.address)}</div>`;
      b.addEventListener('click', () => pickResult(r));
      resultsEl.appendChild(b);
    }
  } catch (err) {
    const w = $('#search-wait');
    if (w) w.textContent = '検索できませんでした（' + (navigator.onLine ? err.message : 'オフラインです') + '）';
  }
});
$('#search-input').addEventListener('input', (e) => { if (!e.target.value) hideResults(); });
map.on('click', hideResults);

function pickResult(r) {
  hideResults();
  map.setView([r.lat, r.lng], 16);
  if (document.body.classList.contains('picking')) return; // 位置指定中は移動だけ
  clearTemp();
  const box = document.createElement('div');
  box.innerHTML = `<div class="t-name">${escHTML(r.name)}</div><div class="t-sub">${escHTML(r.address)}</div>`;
  const btn = document.createElement('button');
  btn.className = 'btn btn-gold btn-sm';
  btn.textContent = 'この場所を登録';
  btn.addEventListener('click', () => {
    map.closePopup();
    openForm({ preset: { name: r.name, address: r.address, lat: r.lat, lng: r.lng } });
  });
  box.appendChild(btn);
  tempMarker = L.marker([r.lat, r.lng], { icon: ICON_TODO, opacity: 0.75 }).addTo(map)
    .bindPopup(box, { className: 'temp-pop', offset: [0, -34] }).openPopup();
  tempMarker.on('popupclose', () => setTimeout(clearTemp, 0));
}

/* =========================================================
   詳細
   ========================================================= */
const ICON_LINK = '<svg viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24"><path d="M5 12.5 10 17 19 7"/></svg>';

function openDetail(id) {
  const s = spots.find((x) => x.id === id);
  if (!s) return;
  hideResults();
  state.openDetailId = id;
  renderDetail(s);
  pushLayer($('#detail'), () => { state.openDetailId = null; });
}
$('#detail').addEventListener('click', (e) => { if (e.target.id === 'detail') closeTop(); });

function renderDetail(s) {
  const urls = (s.urls || []).map((u) => isHttp(u)
    ? `<li><a href="${escHTML(u)}" target="_blank" rel="noopener noreferrer">${ICON_LINK}<span>${escHTML(u)}</span></a></li>`
    : `<li><a>${ICON_LINK}<span>${escHTML(u)}</span></a></li>`).join('');
  $('#detail-body').innerHTML = `
    <div class="grabber"></div>
    <div class="d-title">
      <h2>${escHTML(s.name)}</h2>
      <button class="icon-btn" data-act="close" aria-label="閉じる"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    </div>
    <div class="d-addr">${escHTML(s.address || '')}${s.address ? '<br>' : ''}<span style="font-size:12px">${fmtPos(s.lat, s.lng)}</span></div>
    <div class="visit-box">
      <button class="visit-toggle ${s.visited ? 'on' : ''}" data-act="toggle">${ICON_CHECK}${s.visited ? '行った' : 'まだ行ってない'}</button>
      ${s.visited ? `<label style="font-size:13px;color:var(--muted)">行った日 <input type="date" class="date-input" data-act="date" value="${escHTML(s.visitedDate || '')}" max="${today()}"></label>` : '<span style="font-size:12.5px;color:var(--muted)">タップで「行った」にする</span>'}
    </div>
    ${urls ? `<div class="d-sec">関連サイト</div><ul class="d-links">${urls}</ul>` : ''}
    ${s.memo ? `<div class="d-sec">メモ</div><p class="d-memo">${escHTML(s.memo)}</p>` : ''}
    <div class="d-actions">
      <button class="btn d-wide" data-act="map">地図で見る</button>
      <button class="btn" data-act="edit">編集</button>
      <button class="btn btn-danger" data-act="delete">削除</button>
    </div>`;
}

$('#detail-body').addEventListener('click', async (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  const s = spots.find((x) => x.id === state.openDetailId);
  if (!act || !s) return;
  if (act === 'close') closeTop();
  else if (act === 'toggle') {
    if (s.visited) {
      if (!confirm('「まだ行ってない」に戻しますか？（行った日は消えます）')) return;
      s.visited = false; s.visitedDate = '';
    } else {
      s.visited = true; s.visitedDate = today();
      toast('おつかれさまでした！ 行った日は変更できます', 2200);
    }
    await db.put(s);
    await reload();
  } else if (act === 'map') {
    await closeTop();
    showView('map');
    map.setView([s.lat, s.lng], Math.max(map.getZoom(), 15));
  } else if (act === 'edit') openForm({ spot: s });
  else if (act === 'delete') {
    if (!confirm(`「${s.name}」を削除しますか？\n元に戻せません。`)) return;
    await db.remove(s.id);
    await closeTop();
    await reload();
    toast('削除しました');
  }
});
$('#detail-body').addEventListener('change', async (e) => {
  if (e.target.dataset.act !== 'date') return;
  const s = spots.find((x) => x.id === state.openDetailId);
  if (!s) return;
  s.visitedDate = e.target.value || today();
  await db.put(s);
  await reload();
  toast('行った日を保存しました', 1400);
});

/* =========================================================
   登録・編集フォーム
   ========================================================= */
const form = $('#spot-form');
let draft = null; // { id?, lat, lng, reviewId? }

function addUrlInput(value = '') {
  const row = document.createElement('div');
  row.className = 'input-with-btn';
  row.innerHTML = `<input type="url" inputmode="url" placeholder="https://..." value="${escHTML(value)}">
    <button type="button" class="icon-btn" aria-label="このURLを消す"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
  row.querySelector('button').addEventListener('click', () => {
    row.remove();
    if (!$('#form-urls').children.length) addUrlInput();
  });
  $('#form-urls').appendChild(row);
  return row.querySelector('input');
}
$('#form-add-url').addEventListener('click', () => addUrlInput().focus());

function updatePosText() {
  const el = $('#form-pos');
  if (draft.lat == null) { el.textContent = '未設定（「地図で指定」で決めてください）'; el.classList.add('unset'); }
  else { el.textContent = fmtPos(draft.lat, draft.lng); el.classList.remove('unset'); }
}
function syncVisitedDate() {
  const on = form.visited.checked;
  form.visitedDate.hidden = !on;
  if (on && !form.visitedDate.value) form.visitedDate.value = today();
}
form.visited.addEventListener('change', syncVisitedDate);

async function fillAddress(force) {
  if (draft.lat == null) { toast('先に位置を指定してください'); return; }
  const btn = $('#form-revgeo');
  btn.disabled = true;
  try {
    const r = await geo.reverse(draft.lat, draft.lng);
    if (r && r.address && (force || !form.address.value)) form.address.value = r.address;
    else if (!r && force) toast('住所が見つかりませんでした');
  } catch {
    if (force) toast('住所を取得できませんでした（通信を確認してください）');
  } finally { btn.disabled = false; }
}
$('#form-revgeo').addEventListener('click', () => fillAddress(true));

function openForm({ spot = null, preset = {}, autoAddress = false, reviewId = null } = {}) {
  hideResults();
  clearTemp();
  const src = spot || preset;
  draft = { id: spot?.id || null, lat: src.lat ?? null, lng: src.lng ?? null, reviewId };
  $('#form-title').textContent = spot ? '夜景地を編集' : '夜景地を登録';
  form.reset();
  form.name.value = src.name || '';
  form.address.value = src.address || '';
  form.memo.value = src.memo || '';
  form.visited.checked = !!src.visited;
  form.visitedDate.value = src.visitedDate || '';
  form.visitedDate.max = today();
  syncVisitedDate();
  $('#form-urls').innerHTML = '';
  (src.urls && src.urls.length ? src.urls : ['']).forEach((u) => addUrlInput(u));
  updatePosText();
  pushLayer($('#form-modal'), () => { draft = null; });
  $('#form-modal .form').scrollTop = 0;
  if (autoAddress && draft.lat != null && !form.address.value) fillAddress(false);
  if (!spot && !form.name.value) setTimeout(() => form.name.focus(), 250);
}
$('#form-modal [data-close]').addEventListener('click', () => closeTop());

$('#form-pick').addEventListener('click', async () => {
  const ll = await startPick(draft.lat != null ? [draft.lat, draft.lng] : null);
  if (ll && draft) {
    const moved = draft.lat == null || Math.abs(ll.lat - draft.lat) + Math.abs(ll.lng - draft.lng) > 0.0005;
    draft.lat = ll.lat; draft.lng = ll.lng;
    updatePosText();
    if (moved && !form.address.value) fillAddress(false);
  }
});

async function saveForm() {
  const name = form.name.value.trim();
  if (!name) { toast('名前を入れてください'); form.name.focus(); return; }
  if (draft.lat == null) { toast('位置を指定してください（「地図で指定」）'); return; }
  const urls = [];
  for (const inp of $$('#form-urls input')) {
    let u = normalizeUrl(inp.value);
    if (u && !isHttp(u) && !/^[a-z]+:/i.test(u)) u = 'https://' + u;
    if (u && !urls.includes(u)) urls.push(u);
  }
  const old = draft.id ? spots.find((x) => x.id === draft.id) : null;
  const visited = form.visited.checked;
  const spot = {
    ...(old || {}),
    id: draft.id || db.newId(),
    name,
    address: form.address.value.trim(),
    lat: draft.lat,
    lng: draft.lng,
    urls,
    visited,
    visitedDate: visited ? (form.visitedDate.value || today()) : '',
    memo: form.memo.value.trim(),
  };
  const isNew = !old;
  const reviewId = draft.reviewId;
  await db.put(spot);
  db.requestPersist();
  if (reviewId) {
    store.set('review', store.get('review', []).filter((r) => r.rid !== reviewId));
    renderReview();
    $('#search-input').value = '';
  }
  await closeTop();
  await reload();
  toast(isNew ? `「${name}」を登録しました` : '保存しました');
  if (isNew && state.view === 'map') map.setView([spot.lat, spot.lng], Math.max(map.getZoom(), 13));
  $('#map-hint').hidden = true;
}
$('#form-save').addEventListener('click', saveForm);
form.addEventListener('submit', (e) => { e.preventDefault(); saveForm(); });

/* =========================================================
   位置を指定するモード（地図の中心にピン）
   ========================================================= */
let pickResolve = null;
function startPick(center) {
  return new Promise((resolve) => {
    pickResolve = resolve;
    const prevView = state.view;
    showView('map');
    document.body.classList.add('picking');
    setTimeout(() => {
      map.invalidateSize();
      if (center) map.setView(center, Math.max(map.getZoom(), 16));
    }, 0);
    pushLayer($('#picker'), () => {
      document.body.classList.remove('picking');
      hideResults();
      if (pickResolve) { pickResolve(null); pickResolve = null; }
      showView(prevView);
    });
  });
}
$('#picker-ok').addEventListener('click', () => {
  const c = map.getCenter();
  if (pickResolve) { pickResolve({ lat: c.lat, lng: c.lng }); pickResolve = null; }
  closeTop();
});
$('#picker-cancel').addEventListener('click', () => closeTop());

/* =========================================================
   一覧
   ========================================================= */
function progressNumbers() {
  const n = spots.length;
  const v = spots.filter((s) => s.visited).length;
  return { n, v, pct: n ? Math.round((v / n) * 100) : 0 };
}
function renderProgress() {
  const { n, v, pct } = progressNumbers();
  $('#map-progress').innerHTML = `<b>${v}</b> / ${n} か所（${pct}%）`;
  $('#list-progress').innerHTML = `<b>${v}</b> / ${n} か所（${pct}%）`;
  $('#list-bar').style.width = pct + '%';
  $('#about-count').textContent = n;
}

function sortedFiltered() {
  let list = spots.slice();
  if (state.filter === 'visited') list = list.filter((s) => s.visited);
  if (state.filter === 'todo') list = list.filter((s) => !s.visited);
  const byName = (a, b) => a.name.localeCompare(b.name, 'ja');
  if (state.sort === 'name') list.sort(byName);
  else if (state.sort === 'visited') {
    list.sort((a, b) => {
      if (a.visited !== b.visited) return a.visited ? -1 : 1;
      if (a.visited) return (b.visitedDate || '').localeCompare(a.visitedDate || '') || byName(a, b);
      return byName(a, b);
    });
  } else list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  return list;
}

function renderList() {
  const list = sortedFiltered();
  const ul = $('#spot-list');
  ul.innerHTML = list.map((s) => `
    <li data-id="${s.id}">
      <span class="dot ${s.visited ? 'v' : ''}"></span>
      <div class="li-main">
        <div class="li-name">${escHTML(s.name)}</div>
        <div class="li-sub">${escHTML(s.address || fmtPos(s.lat, s.lng))}${s.urls?.length ? ` ・ 🔗${s.urls.length}` : ''}</div>
      </div>
      ${s.visited ? `<span class="li-badge">${s.visitedDate ? fmtDate(s.visitedDate) : '行った'}</span>` : ''}
    </li>`).join('');
  const empty = $('#list-empty');
  empty.hidden = list.length > 0;
  empty.textContent = spots.length
    ? '該当する夜景地はありません'
    : 'まだ夜景地がありません。マップを長押しするか、検索して登録しましょう';
}
$('#spot-list').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-id]');
  if (li) openDetail(li.dataset.id);
});
$$('#filter-seg button').forEach((b) => {
  b.classList.toggle('on', b.dataset.filter === state.filter);
  b.addEventListener('click', () => {
    state.filter = b.dataset.filter;
    store.set('filter', state.filter);
    $$('#filter-seg button').forEach((x) => x.classList.toggle('on', x === b));
    renderList();
  });
});
$('#sort-select').value = state.sort;
$('#sort-select').addEventListener('change', (e) => {
  state.sort = e.target.value;
  store.set('sort', state.sort);
  renderList();
});

/* =========================================================
   設定：CSV 取り込み・書き出し・要確認
   ========================================================= */
function renderSettings() {
  $('#map-source-info').textContent = mapSource === 'carto'
    ? '表示中：CARTO（通常＝Voyager／夜モード＝Dark Matter）。APIキーを使用しています。'
    : `表示中：国土地理院の淡色地図（${mapSourceReason}）。夜モードでは色を反転して暗くします。`;
  $('#btn-retry-carto').hidden = !CARTO_KEY || mapSource === 'carto';
  renderReview();
}
$('#btn-retry-carto').addEventListener('click', () => {
  mapSource = 'carto';
  mapSourceReason = '';
  setBaseLayer();
  renderSettings();
  toast('CARTOの地図に戻しました。読み込めない場合は自動で国土地理院に切り替わります', 3500);
});

function renderReview() {
  const items = store.get('review', []);
  $('#review-card').hidden = !items.length;
  $('#review-list').innerHTML = items.map((r) => `
    <li data-rid="${r.rid}">
      <div class="li-main"><div class="li-name">${escHTML(r.name)}</div><div class="li-sub">${escHTML(r.address || '（住所なし）')}</div></div>
      <button class="btn btn-sm btn-gold" data-act="pick">地図で指定</button>
      <button class="icon-btn" data-act="drop" aria-label="この行を捨てる"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
    </li>`).join('');
}
$('#review-list').addEventListener('click', async (e) => {
  const act = e.target.closest('[data-act]')?.dataset.act;
  const rid = e.target.closest('li')?.dataset.rid;
  if (!act || !rid) return;
  const items = store.get('review', []);
  const r = items.find((x) => x.rid === rid);
  if (!r) return;
  if (act === 'drop') {
    if (!confirm(`「${r.name}」を取り込まずに捨てますか？`)) return;
    store.set('review', items.filter((x) => x.rid !== rid));
    renderReview();
  } else {
    openForm({ preset: { ...r, lat: null, lng: null }, reviewId: rid });
    toast('地図を動かして場所を合わせてください（上の検索も使えます）', 3500);
    $('#search-input').value = r.address || r.name;
    $('#form-pick').click();
  }
});

$('#btn-template').addEventListener('click', () => download('夜景ログ_ひな形.csv', templateCSV()));
$('#btn-export').addEventListener('click', () => {
  if (!spots.length) { toast('まだデータがありません'); return; }
  const d = today().replace(/-/g, '');
  const list = spots.slice().sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  download(`夜景ログ_${d}.csv`, spotsToCSV(list));
});

const importArea = $('#import-area');
let importCancel = false;

$('#csv-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const text = await file.text();
  const broken = (text.match(/�/g) || []).length;
  const records = rowsToRecords(parseCSV(text));
  const plan = makePlan(records, spots);
  const warns = [];
  if (broken > 0) warns.push('文字化けしている可能性があります。CSVを「UTF-8」で保存し直してください。');
  for (const r of records) {
    if (r.coordWarn) warns.push(`${r.line}行目「${r.name}」：緯度経度が読めないので、住所・名前から検索します`);
    if (r.dateWarn) warns.push(`${r.line}行目「${r.name}」：行った日が読めません（例：2025-08-14）。日付なしで登録します`);
  }
  const total = plan.ready.length + plan.geo.length;
  importArea.innerHTML = `
    <div class="import-box">
      <b>${escHTML(file.name)}</b>
      <div class="stat">
        <span>追加する</span><b>${total} 件</b>
        <span>　うち位置を検索する</span><b>${plan.geo.length} 件</b>
        <span>重複でスキップ</span><b>${plan.dup.length} 件</b>
        ${plan.geo.length ? '<span class="small" style="grid-column:1/-1;margin:0">※ 位置を検索する行の重複は、検索のあとで判定します</span>' : ''}
        ${plan.noName.length ? `<span>名前が空でスキップ</span><b>${plan.noName.length} 件</b>` : ''}
      </div>
      ${plan.geo.length ? `<p class="small">位置の検索は1件あたり1〜3秒かかります（目安：約${Math.ceil(plan.geo.length * 2)}秒）。</p>` : ''}
      ${warns.length ? `<ul class="skipped">${warns.slice(0, 30).map((w) => `<li>${escHTML(w)}</li>`).join('')}</ul>` : ''}
      ${plan.dup.length ? `<div class="skipped">重複：${plan.dup.map((r) => escHTML(r.name)).join('、')}</div>` : ''}
      <div class="btn-row" style="margin-top:10px">
        <button class="btn btn-gold" id="imp-go" ${total ? '' : 'disabled'}>取り込む</button>
        <button class="btn" id="imp-cancel">やめる</button>
      </div>
    </div>`;
  $('#imp-cancel').addEventListener('click', () => { importArea.innerHTML = ''; });
  $('#imp-go').addEventListener('click', () => runImport(plan));
});

// 重複＝同じ名前（空白・全角半角・大小文字の違いは無視） かつ 約100m以内
const DUP_METERS = 100;
function distM(lat1, lng1, lat2, lng2) {
  const R = 6371000, rad = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * rad) / 2) ** 2
    + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(((lng2 - lng1) * rad) / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}
function dupPool(list) {
  return list.filter((s) => s.lat != null).map((s) => ({ k: nameKey(s.name), lat: s.lat, lng: s.lng }));
}
function isDup(pool, name, lat, lng) {
  const k = nameKey(name);
  return pool.some((p) => p.k === k && distM(p.lat, p.lng, lat, lng) <= DUP_METERS);
}

function recToSpot(r, lat, lng, address) {
  return {
    id: db.newId(), name: r.name, address: address ?? r.address, lat, lng,
    urls: r.urls, visited: r.visited, visitedDate: r.visitedDate, memo: r.memo,
  };
}

// 取り込み計画：位置ありで重複でない行＝ready、位置なし＝geo（検索後に重複判定）
function makePlan(records, current) {
  const pool = dupPool(current);
  const plan = { ready: [], geo: [], dup: [], noName: [] };
  for (const r of records) {
    if (!r.name) { plan.noName.push(r); continue; }
    if (r.lat == null) { plan.geo.push(r); continue; }
    if (isDup(pool, r.name, r.lat, r.lng)) { plan.dup.push(r); continue; }
    pool.push({ k: nameKey(r.name), lat: r.lat, lng: r.lng });
    plan.ready.push(r);
  }
  return plan;
}

// 取り込みは同時に1つだけ（手動の取り込みと起動時の自動追加がぶつからないように）
let importChain = Promise.resolve();
function withImportLock(fn) {
  const p = importChain.then(fn, fn);
  importChain = p.catch(() => {});
  return p;
}

// 計画を実行する。既存の夜景地は一切書き換えない（追加のみ）
// onRowDone(r)：1行の処理（追加・重複・要確認）が終わるたびに呼ぶ
async function executePlan(plan, { onProgress = () => {}, isCancelled = () => false, onRowDone = () => {} } = {}) {
  // 計画を作ってから実行までにデータが変わっていてもよいよう、位置ありの行も実行時にもう一度判定する
  const pool = dupPool(await db.getAll());
  const ready = [];
  const dupAfter = [];
  for (const r of plan.ready) {
    if (isDup(pool, r.name, r.lat, r.lng)) dupAfter.push(r);
    else { ready.push(r); pool.push({ k: nameKey(r.name), lat: r.lat, lng: r.lng }); }
  }
  await db.putMany(ready.map((r) => recToSpot(r, r.lat, r.lng)));
  plan.ready.forEach(onRowDone);
  plan.dup.forEach(onRowDone);
  plan.noName.forEach(onRowDone);
  let added = ready.length;
  const review = [];
  const notTried = [];
  for (let i = 0; i < plan.geo.length; i++) {
    const r = plan.geo[i];
    if (isCancelled()) { notTried.push(...plan.geo.slice(i)); break; }
    onProgress(i, plan.geo.length, r);
    let hit = null;
    let failed = false;
    try { hit = await geo.locate(r.address, r.name); } catch { failed = true; }
    if (failed) { notTried.push(r); continue; } // 通信エラーは次の機会に
    if (!hit) review.push(r);
    else if (isDup(pool, r.name, hit.lat, hit.lng)) dupAfter.push(r);
    else {
      await db.put(recToSpot(r, hit.lat, hit.lng, r.address || hit.address));
      pool.push({ k: nameKey(r.name), lat: hit.lat, lng: hit.lng });
      added++;
    }
    onRowDone(r);
  }
  if (added) db.requestPersist();
  if (review.length) {
    const items = store.get('review', []);
    for (const r of review) items.push({ ...r, rid: db.newId() });
    store.set('review', items);
  }
  return { added, dup: [...plan.dup, ...dupAfter], review, notTried };
}

function runImport(plan) {
  importCancel = false;
  const box = $('.import-box', importArea);
  box.innerHTML = '<b>取り込み中…</b><p class="small" id="imp-prog">順番待ち…</p><button class="btn btn-sm" id="imp-stop">中止</button>';
  $('#imp-stop').addEventListener('click', () => { importCancel = true; });
  return withImportLock(async () => {
    const res = await executePlan(plan, {
      isCancelled: () => importCancel,
      onProgress: (i, n, r) => { $('#imp-prog').textContent = `位置を検索中 ${i + 1} / ${n}：${r.name}`; },
    });
    // 手動取り込みでは、中止・通信エラーの行も要確認に回す
    if (res.notTried.length) {
      const items = store.get('review', []);
      for (const r of res.notTried) items.push({ ...r, rid: db.newId() });
      store.set('review', items);
      res.review.push(...res.notTried);
    }
    await reload();
    renderReview();
    box.innerHTML = `
      <b>取り込み完了</b>
      <div class="stat">
        <span>追加しました</span><b>${res.added} 件</b>
        <span>重複でスキップ</span><b>${res.dup.length} 件</b>
        ${plan.noName.length ? `<span>名前が空でスキップ</span><b>${plan.noName.length} 件</b>` : ''}
        <span>要確認（位置が見つからない）</span><b>${res.review.length} 件</b>
      </div>
      ${res.dup.length ? `<div class="skipped">重複：${res.dup.map((r) => escHTML(r.name)).join('、')}</div>` : ''}
      ${res.review.length ? '<p class="small">要確認の行は、このページ上の「要確認」から地図で位置を指定して登録できます。</p>' : ''}
      <button class="btn btn-sm" id="imp-close">閉じる</button>`;
    $('#imp-close').addEventListener('click', () => { importArea.innerHTML = ''; });
    if (res.review.length) $('#review-card').scrollIntoView({ behavior: 'smooth' });
    if (res.added) fitAll();
  });
}

/* =========================================================
   起動時の自動追加：data/spots.csv
   - 未登録の夜景地だけ追加（重複判定は手動取り込みと同じ）。既存の夜景地・行ったチェックは書き換えない
   - 一度処理した行は覚えておき、次回からは見ない
     （アプリで削除した夜景地が復活したり、要確認が毎回増えたりしないように）
   - CSV の行を書き換えると（座標を直す等）別の行として、もう一度処理される
   ========================================================= */
const AUTO_CSV = 'data/spots.csv';
function autoRowKey(r) {
  return [nameKey(r.name), r.lat ?? '', r.lng ?? '', nameKey(r.address)].join('|');
}
async function autoImport() {
  let text;
  try {
    const res = await fetch(AUTO_CSV, { cache: 'no-store' });
    if (!res.ok || /html/i.test(res.headers.get('content-type') || '')) return;
    text = await res.text();
  } catch { return; } // オフライン・ファイルなし
  const done = new Set(store.get('autoDone', []));
  const records = rowsToRecords(parseCSV(text)).filter((r) => r.name && !done.has(autoRowKey(r)));
  store.set('autoChecked', Date.now());
  if (!records.length) return;
  await withImportLock(async () => {
    const plan = makePlan(records, await db.getAll());
    if (plan.geo.length) toast(`${AUTO_CSV} の夜景地を追加しています（位置検索 ${plan.geo.length} 件）`, 3000);
    const res = await executePlan(plan, {
      onRowDone: (r) => { done.add(autoRowKey(r)); store.set('autoDone', [...done]); },
    });
    if (res.added) {
      await reload();
      toast(`${AUTO_CSV} から ${res.added} 件追加しました` + (res.review.length ? `（要確認 ${res.review.length} 件は設定画面へ）` : ''), 4000);
    } else if (res.review.length) toast(`${AUTO_CSV}：位置が見つからない行が ${res.review.length} 件あります（設定画面の要確認）`, 4000);
    renderReview();
  });
}

/* =========================================================
   起動
   ========================================================= */
(async () => {
  setBaseLayer();
  await reload();
  if (spots.length) {
    fitAll();
    setTimeout(() => { $('#map-hint').style.opacity = 0; }, 4000);
    setTimeout(() => { $('#map-hint').hidden = true; }, 4700);
  }
  renderSettings();
  autoImport();
})();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
