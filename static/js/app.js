'use strict';

// BASE must be first — all fetch calls depend on it
const BASE = window.APP_BASE || '';
// 見るだけの公開版（GitHub Pages）。tools/build_public.py が window.MAP_READONLY を書く。学内の版では null
// { pinsUrl: ピンの JSON, boardBase: 掲示板の URL, mainUrl: 学内の版の URL }
const RO = window.MAP_READONLY || null;
// 言語（i18n.js）。読めなかったときも日本語のまま動くように
const t = window.t || ((s, p) => p ? s.replace(/\{(\w+)\}/g, (m, k) => (k in p ? String(p[k]) : m)) : s);
const LANG = window.LANG || 'ja';
if (RO) document.documentElement.classList.add('readonly');

// ── API helper ─────────────────────────────────────────
// 失敗（通信断・HTTP エラー・JSON でない応答）は、画面に出せる文言つきの例外にする
async function apiFetch(path, opts = {}) {
  let res;
  try {
    res = await fetch(BASE + path, {
      headers: { 'Content-Type': 'application/json', 'X-Lang': LANG },  // サーバーのエラー文の言語
      ...opts,
    });
  } catch (e) {
    const err = new Error(t('通信に失敗しました。接続を確認して、もう一度お試しください'));
    err.network = true;
    throw err;
  }
  let data = null;
  try { data = await res.json(); } catch (e) { /* 502 のページや認証切れなど、JSON でない応答 */ }
  if (!res.ok) {
    throw new Error((data && data.error)
      || (res.status === 401 ? t('ログインが切れました。もう一度ログインしてください') : t('サーバーでエラーが起きました（{status}）', { status: res.status })));
  }
  if (data === null) throw new Error(t('サーバーの応答を読み取れませんでした'));
  return data;
}

// ── 外部リンク（差し替えはここだけ） ──────────────────
// チャットボットはまだ無い。URL が決まったら CHATBOT_URL に入れるだけで、ボタンがそのリンクになる（空のうちは「準備中」と出る）
const CHATBOT_URL = '';
// 乗り換え検索（JAISTのりかえ の route.html）。ピンを行き先にして開く。出発地は JAIST（向こうの画面で変えられる）。
// URL の約束は dx-timetable の docs/map-integration.md（to=緯度,経度・toName・pin）。現在地はのりかえ側で端末から取る
const BUS_APP_URL = 'https://jaist-tech.github.io/dx-timetable/route.html';
// 鉄道（IR・石川線）も含むので「バス」でなく「乗り換え検索」
const BUS_LABEL = t('乗り換え検索');
function busUrl(pin) {
  const q = new URLSearchParams({ to: `${pin.lat},${pin.lng}`, toName: pin.title || '', pin: pin.id || '' });
  return `${BUS_APP_URL}?${q}`;
}
// 掲示板。ページを決めていないピンは「マップのピン/<ピンの名前>」へ飛ばす。
// そのページがまだ無ければ、掲示板の側で「このページを作る」を出す（&create=1）
// どちらもピンの ID（&pin=）を添える。掲示板はまず ID でページを探すので、
// 掲示板でページを移したり、ピンの名前を変えたりしてもリンクが切れない
const BOARD_BASE = RO ? RO.boardBase : '/board';
const BOARD_DIR_FOR_PINS = 'マップのピン';
function boardLink(pin) {
  const raw = (pin.board_path || '').trim();
  if (raw) {
    const path = raw.replace(/^[\/\s]+/, '');  // 「/」だけなら掲示板のいちばん上
    const pinQ = pin.id ? 'pin=' + encodeURIComponent(pin.id) : '';
    const q = [path ? 'path=' + encodeURIComponent(path) : '', path ? pinQ : ''].filter(Boolean).join('&');
    return { url: `${BOARD_BASE}/board${q ? '?' + q : ''}`, label: t('掲示板で見る') };
  }
  // ページ名に使えない「/」「\」は全角に、「.」「..」だけの名前は ID にする
  let name = (pin.title || '').replace(/[\/\\]/g, '／').trim();
  if (!name || /^\.+$/.test(name)) name = pin.id;
  const path = `${BOARD_DIR_FOR_PINS}/${name}`;
  return {
    url: `${BOARD_BASE}/board?path=${encodeURIComponent(path)}&pin=${encodeURIComponent(pin.id)}&create=1&title=${encodeURIComponent(pin.title || name)}`,
    label: t('掲示板で話す'),
  };
}

// ── 表示モード（設定の中で切り替える。配色はバスアプリ JAISTのりかえ に合わせた 1 つだけ） ──
function currentMode() {
  const m = document.documentElement.getAttribute('data-mode');
  return m === 'light' || m === 'dark' ? m : 'auto';
}
function setMode(v) {
  if (v === 'light' || v === 'dark') document.documentElement.setAttribute('data-mode', v);
  else document.documentElement.removeAttribute('data-mode');
  try { localStorage.setItem('map-mode2', v); } catch (e) { /* 保存できなくても切り替わる */ }
  renderDisplaySettings();
}
function renderDisplaySettings() {
  [['seg-mode', currentMode()], ['seg-lang', LANG]].forEach(([id, cur]) => {
    document.querySelectorAll(`#${id} button`).forEach(b => {
      const on = b.dataset.v === cur;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  });
  document.querySelectorAll('#mode-menu .mode-option:not(.palette-option)').forEach(b => b.classList.toggle('on', b.dataset.v === currentMode()));
}

// ── State ──────────────────────────────────────────────
let currentUser = null;
let allPins = [];
let allTags = [];
let activeTags = new Set();
let modalTags = [];
let tagSearchText = '';
let pinSearchText = '';
let editingPinId = null;   // null = 新規追加モード、pin_id = 編集モード
const markers = {};

// ── Map ────────────────────────────────────────────────
// 初期位置：URL の #map=ズーム/緯度/経度 があればそこ、なければ JAIST 周辺
function initialView() {
  const m = /^#map=(\d{1,2})\/(-?\d+(?:\.\d+)?)\/(-?\d+(?:\.\d+)?)$/.exec(location.hash);
  if (m) {
    const zoom = +m[1], lat = +m[2], lng = +m[3];
    if (zoom <= 20 && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { center: [lat, lng], zoom };
  }
  return { center: [36.4442, 136.5924], zoom: 14 };
}
const startView = initialView();
const map = L.map('map', { zoomControl: true }).setView(startView.center, startView.zoom);

// 地図の種類。選んだものは localStorage に覚える（OS がダークで未選択ならダーク地図）
const OSM_ATTR = '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
const GSI_ATTR = `<a href="https://maps.gsi.go.jp/development/ichiran.html">${t('国土地理院')}</a>`;
// 「やわらか」：オープンフリーマップのベクトル地図（キー・回数制限なし）。地名は画面の言語を優先する
const OFM_ATTR = '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> ' + OSM_ATTR;
function canUseWebGL() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; }
}
function vectorBasemap(style) {
  // 出典は customAttribution で固定する。部品の既定（スタイルから集める）だと、地図を切り替えたときに出典が消えずに残る
  const layer = L.maplibreGL({ style: `https://tiles.openfreemap.org/styles/${style}`, attributionControl: { customAttribution: OFM_ATTR }, maxZoom: 19 });
  layer.once('add', () => {
    const gl = layer.getMaplibreMap();
    gl.on('style.load', () => {
      for (const l of gl.getStyle().layers) {
        if (l.type === 'symbol' && gl.getLayoutProperty(l.id, 'text-field') !== undefined) {
          gl.setLayoutProperty(l.id, 'text-field', LANG === 'en'
            ? ['coalesce', ['get', 'name:en'], ['get', 'name:latin'], ['get', 'name']]
            : ['coalesce', ['get', 'name:ja'], ['get', 'name']]);
        }
      }
    });
  });
  return layer;
}
const HAS_VECTOR = typeof L.maplibreGL === 'function' && canUseWebGL();  // 使えない端末では航空写真だけ出す
// 地図は「やわらか」と「航空写真」（地理院）の 2 つだけ（2026-12-07 オーナー）。ライト／ダークどちらでも同じ地図
const BASEMAPS = {
  ...(HAS_VECTOR ? { 'やわらか': vectorBasemap('liberty') } : {}),
  '航空写真': L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/{z}/{x}/{y}.jpg', {
    maxNativeZoom: 18, maxZoom: 19, attribution: GSI_ATTR,
  }),
};
function savedBasemap() {
  try { return localStorage.getItem('map-basemap'); } catch (e) { return null; }
}
// 選んだ地図は覚える。前の版で選んだ名前（OSM 淡色など）は無いので既定に戻る
// 覚えるのは日本語の名前（言語を変えても同じ地図のまま）。切り替えのボタンには訳した名前を出す
let currentBase = BASEMAPS[savedBasemap()] ? savedBasemap() : Object.keys(BASEMAPS)[0];
BASEMAPS[currentBase].addTo(map);
L.control.layers(Object.fromEntries(Object.entries(BASEMAPS).map(([k, v]) => [t(k), v])), null, { position: 'topright', collapsed: true }).addTo(map);
map.on('baselayerchange', e => {
  currentBase = Object.keys(BASEMAPS).find(k => t(k) === e.name) || e.name;
  try { localStorage.setItem('map-basemap', currentBase); } catch (err) { /* 保存できなくても動く */ }
});
L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

// 拡大率 16 以上のときだけ、ピンの横に名前を出す（CSS が .labels-on を見て出し分ける）
function updateLabels() { map.getContainer().classList.toggle('labels-on', map.getZoom() >= 16); }
map.on('zoomend', updateLabels);
updateLabels();

// ── トースト（alert の代わり） ─────────────────────────
let toastTimer = null;
function toast(msg, ms = 4000) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

// ── タグの色（タグ名から決める。同じタグはいつも同じ色） ──
// JAIST色・JAISTデザインのときは、ガイドラインのカラーパレットから選ぶ（白い字の頭文字が読める濃さに寄せた版）
const JAIST_TAG_COLORS = ['#005BAD', '#0083BF', '#2D8C97', '#8A5D92', '#53627A'];
function tagColor(tag) {
  let h = 0;
  for (const ch of tag) h = (h * 31 + ch.codePointAt(0)) % 360;
  if (document.documentElement.getAttribute('data-palette')) return JAIST_TAG_COLORS[h % JAIST_TAG_COLORS.length];
  return `hsl(${h} 62% 46%)`;
}
function pinColor(pin) {
  return pin.tags && pin.tags.length ? tagColor(pin.tags[0]) : '#5F6368';
}
// 配色を切り替えたら、ピン・一覧・タグの色を描き直す
document.addEventListener('palettechange', () => {
  try { renderAllMarkers(); renderPinList(); renderTagSidebar(); renderFilterBar(); } catch (e) { /* まだ読み込み前 */ }
});
// 色だけで区別しないよう、先頭タグの頭文字をピンの中にも入れる
function pinGlyph(pin) {
  return pin.tags && pin.tags.length ? Array.from(pin.tags[0])[0] : '';
}
// ピンの形：丸い頭と、離して置いた小さい正三角形の脚（JAIST の三角形。2026-12-07 オーナーが比較ページの案 B から選んだ）
function pinIcon(color, glyph) {
  const center = glyph
    ? `<circle cx="17" cy="15" r="8.6" fill="#fff"/><text x="17" y="15.3" text-anchor="middle" dominant-baseline="central" font-size="12" font-weight="700" fill="${color}" font-family="sans-serif">${escHtml(glyph)}</text>`
    : `<circle cx="17" cy="15" r="4.5" fill="#fff"/>`;
  return L.divIcon({
    className: 'pin-icon',
    html: `<svg viewBox="0 0 34 46" width="34" height="46" aria-hidden="true"><circle cx="17" cy="15" r="13" fill="${color}" stroke="#fff" stroke-width="2.5"/>${center}<path d="M11 32 L23 32 L17 42.4 Z" fill="${color}" stroke="#fff" stroke-width="2" stroke-linejoin="round"/></svg>`,
    iconSize: [34, 46], iconAnchor: [17, 44], popupAnchor: [0, -38], tooltipAnchor: [16, -28],
  });
}

// ── 現在地 ─────────────────────────────────────────────
let locDot = null, locCircle = null;
const LocateControl = L.Control.extend({
  options: { position: 'topleft' },
  onAdd() {
    const bar = L.DomUtil.create('div', 'leaflet-bar');
    const a = L.DomUtil.create('a', 'locate-btn', bar);
    a.href = '#'; a.title = t('現在地'); a.setAttribute('role', 'button'); a.setAttribute('aria-label', t('現在地'));
    a.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 1v4M12 19v4M1 12h4M19 12h4" stroke="currentColor" stroke-width="2"/></svg>';
    L.DomEvent.on(a, 'click', e => { L.DomEvent.stop(e); map.locate({ enableHighAccuracy: true }); });
    return bar;
  },
});
new LocateControl().addTo(map);

map.on('locationfound', e => {
  if (!locDot) {
    locCircle = L.circle(e.latlng, { radius: e.accuracy, weight: 1, color: '#1a73e8', fillOpacity: 0.1, interactive: false }).addTo(map);
    locDot = L.circleMarker(e.latlng, { radius: 7, weight: 2, color: '#fff', fillColor: '#1a73e8', fillOpacity: 1, interactive: false }).addTo(map);
  } else {
    locCircle.setLatLng(e.latlng).setRadius(e.accuracy);
    locDot.setLatLng(e.latlng);
  }
  map.setView(e.latlng, Math.max(map.getZoom(), 16));
});
map.on('locationerror', () => toast(t('現在地を取得できませんでした。ブラウザの位置情報の許可を確認してください。')));

// ── Header ─────────────────────────────────────────────
function updateHeader() {
  const isGuest = !currentUser || currentUser.role === 'guest';
  const role = currentUser ? currentUser.role : 'guest';
  const username = currentUser ? currentUser.username : '';

  document.getElementById('btn-login').style.display = isGuest ? '' : 'none';
}

function doLogout() { location.href = BASE + '/logout'; }
function doLogin()  { location.href = BASE + '/auth/login'; }

// 右下の「＋」。ゲストにも出して、押したらログインが必要なことを伝える
function addPinClicked() {
  if (!currentUser || currentUser.role === 'guest') {
    toast(t('ピンの追加にはログインが必要です。右上の人のマークからどうぞ'));
    return;
  }
  showModal();
}
window.addPinClicked = addPinClicked;

// ── モーダルのフォーカス管理（開く前の場所を覚えて、閉じたら戻す） ──
let lastFocus = null;
function rememberFocus() { lastFocus = document.activeElement; }
function restoreFocus() {
  // 元のボタンが消えている場合（「編集」から開いたとき）は、地図にフォーカスを戻す
  const target = lastFocus && document.contains(lastFocus) && lastFocus.focus ? lastFocus : map.getContainer();
  target.focus({ preventScroll: true });
  lastFocus = null;
}

// ── 下のタブ（バスアプリと同じ。マップ・一覧・設定） ──────────
let currentTab = 'map';
function switchTab(tab) {
  if (tab === currentTab) return;
  currentTab = tab;
  document.querySelectorAll('#bottom-nav button').forEach(b => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  document.getElementById('tab-list').hidden = tab !== 'list';
  document.getElementById('tab-settings').hidden = tab !== 'settings';
  if (tab === 'settings') fillSettings();
  if (tab !== 'map') { closeSheet(); map.closePopup(); hideSearchResults(); }
}
document.getElementById('bottom-nav').addEventListener('click', e => {
  const b = e.target.closest('button'); if (b) switchTab(b.dataset.tab);
});

const ROLE_LABEL = { guest: t('ゲスト'), auth: t('ログイン中'), admin: t('管理者') };
function fillSettings() {
  const role = currentUser ? currentUser.role : 'guest';
  const isGuest = role === 'guest';
  const username = currentUser && !isGuest ? currentUser.username : t('（未ログイン）');
  document.getElementById('set-username').textContent = username;
  document.getElementById('set-role').textContent = ROLE_LABEL[role] || role;
  document.getElementById('set-login').style.display = isGuest ? '' : 'none';
  document.getElementById('set-logout').style.display = isGuest ? 'none' : '';
  renderDisplaySettings();
}

// ── ヘッダーの表示モード（バスアプリの設定ボタンと同じ、押すと小さいメニュー） ──
const modeBtn = document.getElementById('mode-btn');
const modeMenu = document.getElementById('mode-menu');
function setModeMenu(open) {
  modeMenu.hidden = !open;
  modeBtn.setAttribute('aria-expanded', String(open));
  if (open) renderDisplaySettings();
}
modeBtn.addEventListener('click', e => { e.stopPropagation(); setModeMenu(modeMenu.hidden); });
modeMenu.addEventListener('click', e => {
  const b = e.target.closest('.mode-option:not(.palette-option)'); if (!b) return;
  setMode(b.dataset.v); setModeMenu(false); modeBtn.focus();
});
document.addEventListener('click', e => {
  if (!modeMenu.hidden && !document.getElementById('mode-dropdown').contains(e.target)) setModeMenu(false);
});

// Esc でモーダル・場所選び・シートを閉じる。モーダルの中では Tab を外に出さない
document.addEventListener('keydown', e => {
  const modal = [document.getElementById('modal-overlay')].find(m => m.style.display === 'flex');
  if (e.key === 'Escape') {
    if (e.target === searchInput) return;  // 検索欄の Esc は検索側で処理する
    if (!modeMenu.hidden) { setModeMenu(false); modeBtn.focus(); }
    else if (modal) { e.preventDefault(); hideModal(); }
    else if (pickMarker) finishPick(false);
    else if (sheetPinId) closeSheet();
    else if (currentTab !== 'map') switchTab('map');
    return;
  }
  if (e.key === 'Tab' && modal) {
    const items = [...modal.querySelectorAll('button, input, textarea, select, a[href]')]
      .filter(el => !el.disabled && el.offsetParent !== null);
    if (!items.length) return;
    const first = items[0], last = items[items.length - 1];
    if (!modal.contains(document.activeElement)) { e.preventDefault(); first.focus(); }
    else if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }
});


// ── Sidebar ────────────────────────────────────────────
function renderTagSidebar() {
  const container = document.getElementById('tag-list');
  container.innerHTML = '';

  const filtered = tagSearchText
    ? allTags.filter(t => t.toLowerCase().includes(tagSearchText))
    : allTags;

  if (!filtered.length) {
    const p = document.createElement('p');
    p.className = 'pin-list-empty';
    p.textContent = t('タグなし');
    container.appendChild(p);
    document.getElementById('btn-clear-tags').style.display = 'none';
    return;
  }

  const counts = {};
  allPins.forEach(p => p.tags.forEach(t => { counts[t] = (counts[t] || 0) + 1; }));

  filtered.forEach(tag => {
    const btn = document.createElement('button');
    btn.className = 'tag-filter-btn' + (activeTags.has(tag) ? ' active' : '');
    btn.setAttribute('aria-pressed', String(activeTags.has(tag)));
    btn.innerHTML = `<span class="dot" style="--c:${tagColor(tag)}"></span><span>${escHtml(tag)}</span><span class="tag-count">${counts[tag] || 0}</span>`;
    btn.addEventListener('click', () => toggleTagFilter(tag));
    container.appendChild(btn);
  });

  document.getElementById('btn-clear-tags').style.display = activeTags.size ? '' : 'none';
}

function toggleTagFilter(tag) {
  if (activeTags.has(tag)) activeTags.delete(tag);
  else activeTags.add(tag);
  renderTagSidebar();
  renderAllMarkers();
}

// ── Markers ────────────────────────────────────────────
function matchesText(p, text) {
  return !text || [p.title, p.description, ...p.tags].join(' ').toLowerCase().includes(text);
}
function visiblePins() {
  return allPins.filter(p =>
    (activeTags.size === 0 || p.tags.some(t => activeTags.has(t))) && matchesText(p, pinSearchText));
}
function clearFilters() {
  activeTags.clear();
  pinSearchText = '';
  searchInput.value = '';
}

function renderAllMarkers() {
  const openId = urlPinId;  // PC で開いているポップアップは、マーカーを作り直すと閉じてしまうので、あとで開き直す
  Object.values(markers).forEach(m => m.remove());
  Object.keys(markers).forEach(k => delete markers[k]);
  visiblePins().forEach(addMarker);
  renderPinList();
  renderFilterBar();
  if (openId && !isNarrow() && markers[openId] && !markers[openId].isPopupOpen()) markers[openId].openPopup();
}

// 絞り込み中は、サイドバーを閉じていても分かるよう、地図の上に帯を出す
function renderFilterBar() {
  const bar = document.getElementById('filter-bar');
  if (!activeTags.size && !pinSearchText) { bar.hidden = true; return; }
  const parts = [];
  if (activeTags.size) parts.push(t('タグ: {tags}', { tags: [...activeTags].join(LANG === 'en' ? ', ' : '・') }));
  if (pinSearchText) parts.push(t('検索: 「{q}」', { q: pinSearchText }));
  document.getElementById('filter-text').textContent =
    t('絞り込み中　{parts}（{n} / {all} 件）', { parts: parts.join(LANG === 'en' ? ' · ' : '　'), n: visiblePins().length, all: allPins.length });
  bar.hidden = false;
}

function renderPinList() {
  const c = document.getElementById('pin-list');
  c.innerHTML = '';
  const pins = visiblePins().sort((a, b) => a.title.localeCompare(b.title, 'ja'));
  document.getElementById('pin-count').textContent = pins.length === allPins.length
    ? `${pins.length}` : `${pins.length} / ${allPins.length}`;
  if (!pins.length) {
    const p = document.createElement('p');
    p.className = 'pin-list-empty';
    p.textContent = t('該当するピンなし');
    c.appendChild(p);
    return;
  }
  pins.forEach(pin => {
    const btn = document.createElement('button');
    btn.className = 'pin-list-item';
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.setProperty('--c', pinColor(pin));
    const label = document.createElement('span');
    label.className = 'pin-list-title';
    label.textContent = pin.title;
    btn.append(dot, label);
    if (pin.tags && pin.tags.length) {
      const sub = document.createElement('span');
      sub.className = 'pin-list-sub';
      sub.textContent = pin.tags[0];
      btn.appendChild(sub);
    }
    btn.addEventListener('click', () => focusPin(pin.id));
    c.appendChild(btn);
  });
}

// ── ピンの詳細の出し方：PC はポップアップ、スマホ（幅 600px 以下）はボトムシート ──
const narrowMq = window.matchMedia('(max-width: 600px)');
const isNarrow = () => narrowMq.matches;
// 幅をまたいだら、ポップアップ / シートの付け方が変わるのでマーカーを作り直す
// 開いていたピンは、切り替わったあとの形（シート ⇄ ポップアップ）で開き直す
narrowMq.addEventListener('change', () => {
  const openId = urlPinId;
  closeSheet();
  map.closePopup();
  renderAllMarkers();
  if (openId) openPin(openId);
});

function focusPin(pinId) {
  if (!markers[pinId]) return;
  switchTab('map');
  openPin(pinId);
}

function openPin(pinId) {
  const m = markers[pinId];
  const pin = allPins.find(p => p.id === pinId);
  if (!m || !pin) return;
  if (isNarrow()) {
    openSheet(pin);
  } else {
    map.setView(m.getLatLng(), Math.max(map.getZoom(), 16));
    m.openPopup();
  }
}

const sheet = document.getElementById('sheet');
const sheetBody = document.getElementById('sheet-body');
let sheetPinId = null;

let sheetOpener = null;  // シートを開く前にフォーカスがあった要素（閉じたら戻す）
function openSheet(pin) {
  if (!sheetPinId) sheetOpener = document.activeElement;
  sheetPinId = pin.id;
  sheetBody.replaceChildren(buildPopup(pin));
  sheet.classList.add('open');
  sheet.scrollTop = 0;
  sheet.focus({ preventScroll: true });  // キーボード・読み上げの人がシートに入れるように
  // ピンがシートに隠れないよう、地図をシートの高さの半分だけずらす
  map.setView(markers[pin.id].getLatLng(), Math.max(map.getZoom(), 16), { animate: false });
  map.panBy([0, sheet.offsetHeight / 2], { animate: false });
  setPinUrl(pin.id);
}
function closeSheet() {
  if (!sheetPinId) return;
  sheet.classList.remove('open');
  sheetPinId = null;
  setPinUrl(null);
  if (sheetOpener && sheetOpener !== document.body && document.contains(sheetOpener)) sheetOpener.focus({ preventScroll: true });
  sheetOpener = null;
}
document.getElementById('sheet-close').addEventListener('click', closeSheet);
map.on('click', closeSheet);
// ハンドルを下へ払うと閉じる
let sheetTouchY = null;
const sheetHandle = document.getElementById('sheet-handle');
sheetHandle.addEventListener('touchstart', e => { sheetTouchY = e.touches[0].clientY; }, { passive: true });
sheetHandle.addEventListener('touchend', e => {
  if (sheetTouchY !== null && e.changedTouches[0].clientY - sheetTouchY > 50) closeSheet();
  sheetTouchY = null;
});

// ── ピンの共有リンク（?pin=ID） ─────────────────────────
function pinUrl(id) { return `${location.origin}${location.pathname}?pin=${encodeURIComponent(id)}`; }
// いま開いているピンと地図の位置を、URL（?pin=ID#map=ズーム/緯度/経度）に反映する
let urlPinId = null;
function syncUrl() {
  const c = map.getCenter();
  const hash = `#map=${map.getZoom()}/${c.lat.toFixed(5)}/${c.lng.toFixed(5)}`;
  const query = urlPinId ? `?pin=${encodeURIComponent(urlPinId)}` : '';
  try { history.replaceState(null, '', location.pathname + query + hash); } catch (e) { /* URL を変えられなくても動く */ }
}
function setPinUrl(id) {
  urlPinId = id;
  setSelected(id);
  syncUrl();
}
map.on('moveend', syncUrl);
map.on('popupopen', e => {
  const id = e.popup._source && e.popup._source.pinId;
  if (id) setPinUrl(id);
});
map.on('popupclose', () => setPinUrl(null));

async function copyPinLink(pin) {
  const url = pinUrl(pin.id);
  try {
    await navigator.clipboard.writeText(url);
    toast(t('リンクをコピーしました'));
  } catch (e) {
    window.prompt(t('リンクをコピーしてください'), url);
  }
}

// ── 地図の上の検索 ─────────────────────────────────────
const searchInput = document.getElementById('pin-search');
const searchResults = document.getElementById('search-results');
let searchActive = -1;   // 矢印キーで選んでいる候補の番号
let searchShown = [];    // いま表示している候補
let searchTimer = null;  // 地図のピンの絞り込みを遅らせるタイマー（1 打鍵ごとに作り直さないため）
// 検索はタグの絞り込みに関係なく全ピンから探す（選んだときに、隠れていれば絞り込みを解く）
function searchHits() {
  return allPins.filter(p => matchesText(p, pinSearchText)).sort((a, b) => a.title.localeCompare(b.title, 'ja'));
}
function hideSearchResults() {
  searchResults.hidden = true;
  searchInput.setAttribute('aria-expanded', 'false');
}
function setSearchActive(i) {
  searchActive = i;
  searchResults.querySelectorAll('.search-item').forEach((el, k) => {
    el.classList.toggle('is-active', k === i);
    el.setAttribute('aria-selected', String(k === i));
  });
  if (i >= 0) searchInput.setAttribute('aria-activedescendant', `search-item-${i}`);
  else searchInput.removeAttribute('aria-activedescendant');
}
function renderSearchResults() {
  searchResults.innerHTML = '';
  searchShown = [];
  setSearchActive(-1);
  if (!pinSearchText || document.activeElement !== searchInput) { hideSearchResults(); return; }
  const hits = searchHits();
  if (!hits.length) {
    const d = document.createElement('div');
    d.className = 'search-empty';
    d.setAttribute('role', 'presentation');
    d.textContent = t('該当するピンなし');
    searchResults.appendChild(d);
  }
  searchShown = hits.slice(0, 6);
  searchShown.forEach((pin, i) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'search-item';
    btn.id = `search-item-${i}`;
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', 'false');
    btn.tabIndex = -1;
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.setProperty('--c', pinColor(pin));
    const title = document.createElement('span');
    title.className = 'pin-list-title';
    title.textContent = pin.title;
    btn.append(dot, title);
    if (pin.tags && pin.tags.length) {
      const sub = document.createElement('span');
      sub.className = 'pin-list-sub';
      sub.textContent = pin.tags[0];
      btn.appendChild(sub);
    }
    btn.addEventListener('click', () => chooseSearchHit(pin));
    searchResults.appendChild(btn);
  });
  if (hits.length > searchShown.length) {
    const more = document.createElement('div');
    more.className = 'search-empty';
    more.setAttribute('role', 'presentation');
    more.textContent = t('ほか {n} 件（言葉を足して絞り込んでください）', { n: hits.length - searchShown.length });
    searchResults.appendChild(more);
  }
  searchResults.hidden = false;
  searchInput.setAttribute('aria-expanded', 'true');
}
function chooseSearchHit(pin) {
  clearTimeout(searchTimer);
  hideSearchResults();
  // 選んだら検索を空に戻す（残すと他のピンが消えたままになる）
  searchInput.value = '';
  pinSearchText = '';
  searchInput.blur();
  // タグの絞り込みで隠れているピンなら、絞り込みを解く
  if (activeTags.size && !pin.tags.some(t => activeTags.has(t))) {
    activeTags.clear();
    renderTagSidebar();
    toast(t('このピンが見えるよう、タグの絞り込みを解除しました'));
  }
  renderAllMarkers();
  focusPin(pin.id);
}
searchResults.addEventListener('mousedown', e => e.preventDefault());  // 押しても入力欄のフォーカスを外さない
searchInput.addEventListener('focus', renderSearchResults);
searchInput.addEventListener('blur', hideSearchResults);
searchInput.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return;  // 日本語の変換中・確定の Enter は、候補の選択にしない
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const n = searchShown.length;
    if (!n) return;
    e.preventDefault();
    if (e.key === 'ArrowDown') setSearchActive(searchActive < 0 ? 0 : (searchActive + 1) % n);
    else setSearchActive(searchActive <= 0 ? n - 1 : searchActive - 1);
  } else if (e.key === 'Enter') {
    const pick = searchShown[searchActive >= 0 ? searchActive : 0];
    if (pick && pinSearchText) chooseSearchHit(pick);
  } else if (e.key === 'Escape') {
    clearTimeout(searchTimer);
    hideSearchResults();
    searchInput.value = '';
    pinSearchText = '';
    searchInput.blur();
    renderAllMarkers();
  }
});

function addMarker(pin) {
  const marker = L.marker([pin.lat, pin.lng], { icon: pinIcon(pinColor(pin), pinGlyph(pin)), title: pin.title });
  marker.pinId = pin.id;
  // 名前のラベル。タイトルはユーザー入力なので、HTML としてではなくテキストとして渡す
  const label = document.createElement('span');
  label.textContent = pin.title;
  marker.bindTooltip(label, { permanent: true, direction: 'right', className: 'pin-label' });
  if (isNarrow()) marker.on('click', () => openSheet(pin));
  else marker.bindPopup(() => buildPopup(pin), { maxWidth: 280, autoPanPaddingTopLeft: [16, 72] });  // 上の検索窓にポップアップが隠れないように
  marker.addTo(map);
  markers[pin.id] = marker;
  if (urlPinId === pin.id) setSelected(pin.id);
}

// 開いているピンを大きくして上に出し、ほかのピンは薄くする
let selectedMarker = null;
function setSelected(id) {
  if (selectedMarker) {
    selectedMarker.getElement()?.classList.remove('pin-selected');
    selectedMarker.setZIndexOffset(0);
    selectedMarker = null;
  }
  const m = id ? markers[id] : null;
  if (m) {
    m.getElement()?.classList.add('pin-selected');
    m.setZIndexOffset(1000);
    selectedMarker = m;
  }
  map.getContainer().classList.toggle('has-selection', !!m);
}

function buildPopup(pin) {
  const el = document.createElement('div');
  el.className = 'pin-popup';

  const h3 = document.createElement('h3');
  h3.textContent = pin.title;
  el.appendChild(h3);

  if (pin.description) {
    const d = document.createElement('div');
    d.className = 'popup-desc';
    d.textContent = pin.description;
    el.appendChild(d);
  }

  if (pin.tags && pin.tags.length) {
    const td = document.createElement('div');
    td.className = 'popup-tags';
    pin.tags.forEach(t => {
      const s = document.createElement('span');
      s.className = 'popup-tag';
      s.style.setProperty('--c', tagColor(t));
      s.textContent = t;
      td.appendChild(s);
    });
    el.appendChild(td);
  }

  const meta = document.createElement('div');
  meta.className = 'popup-meta';
  const date = (pin.created_at || '').slice(0, 10);
  meta.textContent = pin.created_by ? t('登録者 {by}・{date}', { by: pin.created_by, date }) : t('登録 {date}', { date });  // 公開版は登録者を出さない
  el.appendChild(meta);

  const links = document.createElement('div');
  links.className = 'popup-links';
  const gmUrl = safeHttpUrl(pin.google_maps_url);  // javascript: などは出さない
  if (gmUrl) {
    const a = document.createElement('a');
    a.href = gmUrl;
    a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = 'Google Maps ↗';
    links.appendChild(a);
  }
  const share = document.createElement('button');
  share.type = 'button';
  share.className = 'popup-link-btn';
  share.textContent = t('リンクをコピー');
  share.addEventListener('click', () => copyPinLink(pin));
  links.appendChild(share);
  el.appendChild(links);

  const bus = document.createElement('a');
  bus.className = 'popup-btn-bus';
  bus.href = busUrl(pin);
  bus.target = '_blank'; bus.rel = 'noopener noreferrer';
  bus.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M5 3h14a2 2 0 0 1 2 2v11a2 2 0 0 1-1 1.7V20a1 1 0 0 1-1 1h-1a1 1 0 0 1-1-1v-1H7v1a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-2.3A2 2 0 0 1 3 16V5a2 2 0 0 1 2-2zm0 2v5h14V5H5zm2.5 8.2a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6zm9 0a1.3 1.3 0 1 0 0 2.6 1.3 1.3 0 0 0 0-2.6z" fill="currentColor"/></svg><span></span>';
  bus.querySelector('span').textContent = BUS_LABEL;

  // 掲示板へ（全部のピンに出す）。公開版では学内からしか開けないことを書き添える
  const bl = boardLink(pin);
  const board = document.createElement('a');
  board.className = 'popup-btn-board';
  board.href = bl.url;
  board.target = '_blank'; board.rel = 'noopener noreferrer';
  board.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-4 3.5V17H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm1 2v9h2v1.6L8.3 15H19V6H5z" fill="currentColor"/></svg><span></span>';
  board.querySelector('span').textContent = bl.label;
  if (RO) {
    const note = document.createElement('small');
    note.textContent = t('学内のみ');
    board.appendChild(note);
    board.title = t('掲示板は JAIST の学内ネットワークからだけ開けます');
  }

  const btns = document.createElement('div');
  btns.className = 'popup-btns';
  btns.append(bus, board);
  el.appendChild(btns);

  // 編集ログ
  if (pin.edit_log && pin.edit_log.length) {
    const details = document.createElement('details');
    details.className = 'popup-edit-log';
    const summary = document.createElement('summary');
    summary.textContent = t('編集履歴 ({n})', { n: pin.edit_log.length });
    details.appendChild(summary);
    pin.edit_log.forEach(e => {
      const d = document.createElement('div');
      d.className = 'edit-log-entry';
      d.textContent = `${e.edited_by}  ${e.edited_at.slice(0, 16).replace('T', ' ')}`;
      details.appendChild(d);
    });
    el.appendChild(details);
  }

  const isAuth = currentUser && currentUser.role !== 'guest';
  const canDelete = currentUser &&
    (currentUser.role === 'admin' || currentUser.username === pin.created_by);

  if (isAuth || canDelete) {
    const actions = document.createElement('div');
    actions.className = 'popup-actions';
    if (isAuth) {
      const editBtn = document.createElement('button');
      editBtn.className = 'popup-btn-edit';
      editBtn.textContent = t('編集');
      editBtn.addEventListener('click', () => { markers[pin.id]?.closePopup(); closeSheet(); showEditModal(pin); });
      actions.appendChild(editBtn);
    }
    if (canDelete) {
      const delBtn = document.createElement('button');
      delBtn.className = 'popup-btn-delete';
      delBtn.textContent = t('削除');
      delBtn.addEventListener('click', () => deletePin(pin.id));
      actions.appendChild(delBtn);
    }
    el.appendChild(actions);
  }

  return el;
}

// http / https の URL だけ通す（それ以外は null）
function safeHttpUrl(u) {
  if (!u) return null;
  try {
    const url = new URL(u, location.href);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch (e) { return null; }
}

// ── Delete ─────────────────────────────────────────────
let deleting = false;
async function deletePin(pinId) {
  if (deleting || !confirm(t('このピンを削除しますか？'))) return;
  deleting = true;
  try {
    await apiFetch(`/api/pins/${pinId}`, { method: 'DELETE' });
    allPins = allPins.filter(p => p.id !== pinId);
    closeSheet();
    allTags = [...new Set(allPins.flatMap(p => p.tags))].sort();
    renderTagSidebar();
    renderAllMarkers();
  } catch (e) {
    toast(e.message || t('削除に失敗しました'));
  } finally {
    deleting = false;
  }
}

// ── Add Pin Modal ──────────────────────────────────────
function showModal() {
  if (pickMarker) return;  // 場所を選んでいる最中は、追加モーダルを重ねて開かない
  editingPinId = null;
  document.getElementById('modal-title').textContent = t('ピンを追加');
  document.getElementById('modal-submit-btn').textContent = t('追加');
  modalTags = [];
  ['input-url','input-lat','input-lng','input-title','input-description','input-tag','input-board-path','input-pluscode']
    .forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('coord-display').style.display = 'none';
  document.getElementById('pluscode-row').style.display = 'none';
  document.getElementById('modal-error').style.display = 'none';
  document.getElementById('tag-suggestions').style.display = 'none';
  renderModalChips();
  rememberFocus();
  document.getElementById('modal-overlay').style.display = 'flex';
  document.getElementById('input-url').focus();
}
window.showModal = showModal;

function showEditModal(pin) {
  editingPinId = pin.id;
  document.getElementById('modal-title').textContent = t('ピンを編集');
  document.getElementById('modal-submit-btn').textContent = t('保存');
  modalTags = [...(pin.tags || [])];
  document.getElementById('input-url').value = pin.google_maps_url || '';
  document.getElementById('input-lat').value = pin.lat;
  document.getElementById('input-lng').value = pin.lng;
  document.getElementById('input-title').value = pin.title || '';
  document.getElementById('input-description').value = pin.description || '';
  document.getElementById('input-tag').value = '';
  document.getElementById('input-board-path').value = pin.board_path || '';
  document.getElementById('input-pluscode').value = '';
  document.getElementById('pluscode-row').style.display = 'none';
  const disp = document.getElementById('coord-display');
  disp.textContent = t('緯度 {lat}、経度 {lng}', { lat: pin.lat, lng: pin.lng });
  disp.style.display = '';
  document.getElementById('modal-error').style.display = 'none';
  document.getElementById('tag-suggestions').style.display = 'none';
  renderModalChips();
  rememberFocus();
  document.getElementById('modal-overlay').style.display = 'flex';
  document.getElementById('input-title').focus();
}

function hideModal() {
  document.getElementById('modal-overlay').style.display = 'none';
  restoreFocus();
}
window.hideModal = hideModal;

document.getElementById('modal-overlay').addEventListener('click', e => {
  if (e.target === document.getElementById('modal-overlay')) hideModal();
});

async function resolveUrl() {
  const url = document.getElementById('input-url').value.trim();
  if (!url) return;
  const btns = document.querySelectorAll('.url-row button');
  btns.forEach(b => { b.textContent = t('取得中…'); b.disabled = true; });
  try {
    const data = await apiFetch('/api/resolve-url', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });
    if (data.lat != null) {
      setResolvedCoords(data.lat, data.lng);
    } else {
      throw new Error(t('座標を取得できませんでした。URLを確認してください。'));
    }
  } catch (e) {
    if (e.network) {
      showModalError(e.message);  // 通信の失敗には、Plus Code の案内は付けない
    } else {
      showModalError(t('{msg}。もしくは Google Maps アプリから Plus Code を打ち込んでください', { msg: e.message.replace(/[。.]$/, '') }));
      document.getElementById('pluscode-row').style.display = '';
      document.getElementById('input-pluscode').focus();
    }
  } finally {
    btns.forEach(b => { b.textContent = t('座標を取得'); b.disabled = false; });
  }
}
window.resolveUrl = resolveUrl;

async function resolvePlusCode() {
  const code = document.getElementById('input-pluscode').value.trim();
  if (!code) return;
  const btns = document.querySelectorAll('.url-row button');
  btns.forEach(b => { b.textContent = t('取得中…'); b.disabled = true; });
  try {
    const data = await apiFetch('/api/resolve-pluscode', {
      method: 'POST',
      body: JSON.stringify({ code }),
    });
    if (data.lat != null) {
      setResolvedCoords(data.lat, data.lng);
    } else {
      showModalError(t('座標を取得できませんでした'));
    }
  } catch (e) {
    showModalError(e.message);
  } finally {
    btns.forEach(b => { b.textContent = t('座標を取得'); b.disabled = false; });
  }
}
window.resolvePlusCode = resolvePlusCode;

// ── 地図で場所を選ぶ ───────────────────────────────────
let pickMarker = null;

function startPick() {
  const lat = document.getElementById('input-lat').value;
  const lng = document.getElementById('input-lng').value;
  const start = lat && lng ? L.latLng(+lat, +lng) : map.getCenter();
  document.getElementById('modal-overlay').style.display = 'none';
  document.body.classList.add('picking');  // 場所を選んでいる間は「＋」を隠す
  pickMarker = L.marker(start, { draggable: true, zIndexOffset: 1000 }).addTo(map);
  pickMarker.getElement().classList.add('pick-marker');
  map.setView(start, Math.max(map.getZoom(), 16));
  map.on('click', movePick);
  document.getElementById('pick-bar').style.display = '';
}
window.startPick = startPick;

function movePick(e) { pickMarker.setLatLng(e.latlng); }

function finishPick(ok) {
  if (ok) {
    const ll = pickMarker.getLatLng();
    setResolvedCoords(+ll.lat.toFixed(6), +ll.lng.toFixed(6));
  }
  pickMarker.remove(); pickMarker = null;
  map.off('click', movePick);
  document.getElementById('pick-bar').style.display = 'none';
  document.body.classList.remove('picking');
  document.getElementById('modal-overlay').style.display = 'flex';
  document.getElementById('input-title').focus();  // フォーカスが body に落ちたままにならないように
}
window.finishPick = finishPick;

// 長押し（PC は右クリック）でその場所にピンを追加
map.on('contextmenu', e => {
  if (pickMarker || !currentUser || currentUser.role === 'guest') return;
  showModal();
  setResolvedCoords(+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6));
  document.getElementById('input-title').focus();
});

function setResolvedCoords(lat, lng) {
  document.getElementById('input-lat').value = lat;
  document.getElementById('input-lng').value = lng;
  const d = document.getElementById('coord-display');
  d.textContent = t('緯度 {lat}、経度 {lng}', { lat, lng });
  d.style.display = '';
  showModalError('');
}

let submitting = false;
async function submitPin() {
  if (submitting) return;  // 送信中の二重押しで同じピンが 2 件できないように
  const lat = document.getElementById('input-lat').value;
  const lng = document.getElementById('input-lng').value;
  const title = document.getElementById('input-title').value.trim();
  if (!lat || !lng) { showModalError(t('座標を取得してください')); return; }
  if (!title)       { showModalError(t('タイトルを入力してください')); return; }

  const body = {
    lat: parseFloat(lat), lng: parseFloat(lng), title,
    description: document.getElementById('input-description').value.trim(),
    google_maps_url: document.getElementById('input-url').value.trim(),
    tags: modalTags,
    board_path: document.getElementById('input-board-path').value.trim(),
  };

  const btn = document.getElementById('modal-submit-btn');
  const label = btn.textContent;
  submitting = true;
  btn.disabled = true;
  btn.textContent = t('保存中…');
  try {
    let data;
    if (editingPinId) {
      data = await apiFetch(`/api/pins/${editingPinId}`, { method: 'PUT', body: JSON.stringify(body) });
      const idx = allPins.findIndex(p => p.id === data.id);
      if (idx !== -1) allPins[idx] = data; else allPins.push(data);
    } else {
      data = await apiFetch('/api/pins', { method: 'POST', body: JSON.stringify(body) });
      allPins.push(data);
    }
    allTags = [...new Set(allPins.flatMap(p => p.tags))].sort();
    // 絞り込みで隠れてしまうなら、絞り込みを解いて見えるようにする
    if (!visiblePins().some(p => p.id === data.id)) {
      clearFilters();
      toast(t('保存したピンが見えるよう、絞り込みを解除しました'));
    }
    renderTagSidebar();
    renderAllMarkers();
    hideModal();
    openPin(data.id);
  } catch (e) {
    showModalError(e.message);
  } finally {
    submitting = false;
    btn.disabled = false;
    btn.textContent = label;
  }
}
window.submitPin = submitPin;
document.getElementById('input-title').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); submitPin(); }  // 日本語の変換確定の Enter は除く
});

function showModalError(msg) {
  const el = document.getElementById('modal-error');
  el.textContent = msg;
  el.style.display = msg ? '' : 'none';
}

// ── Tag chip input ─────────────────────────────────────
const inputTag = document.getElementById('input-tag');
const suggestionsEl = document.getElementById('tag-suggestions');

inputTag.addEventListener('keydown', e => {
  if (e.isComposing || e.keyCode === 229) return;  // 日本語の変換確定の Enter は、タグの確定にしない
  if (e.key === 'Enter' || e.key === ',') {
    e.preventDefault();
    addModalTag(inputTag.value.trim());
  } else if (e.key === 'Backspace' && !inputTag.value && modalTags.length) {
    modalTags.pop(); renderModalChips();
  }
});

inputTag.addEventListener('input', () => {
  const q = inputTag.value.trim().toLowerCase();
  if (!q) { suggestionsEl.style.display = 'none'; return; }
  const matches = allTags.filter(t => t.toLowerCase().includes(q) && !modalTags.includes(t));
  if (!matches.length) { suggestionsEl.style.display = 'none'; return; }
  suggestionsEl.innerHTML = '';
  matches.forEach(t => {
    const d = document.createElement('div');
    d.className = 'tag-suggestion-item';
    d.textContent = t;
    d.addEventListener('mousedown', e => { e.preventDefault(); addModalTag(t); });
    suggestionsEl.appendChild(d);
  });
  suggestionsEl.style.display = '';
});

inputTag.addEventListener('blur', () => { setTimeout(() => { suggestionsEl.style.display = 'none'; }, 150); });

const MAX_TAGS = 10;  // サーバーの上限（backend/app.py の MAX_TAGS）と同じ
function addModalTag(tag) {
  if (!tag || modalTags.includes(tag)) { inputTag.value = ''; return; }
  if (modalTags.length >= MAX_TAGS) { showModalError(t('タグは {n} 個までです', { n: MAX_TAGS })); return; }
  modalTags.push(tag);
  inputTag.value = '';
  suggestionsEl.style.display = 'none';
  renderModalChips();
}
function removeModalTag(tag) { modalTags = modalTags.filter(t => t !== tag); renderModalChips(); }
function renderModalChips() {
  const c = document.getElementById('tag-chips');
  c.innerHTML = '';
  modalTags.forEach(tag => {
    // タグ名はユーザー入力。HTML 文字列に埋め込まず、DOM で組み立てる
    const chip = document.createElement('span');
    chip.className = 'chip';
    chip.append(document.createTextNode(tag));
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'chip-remove';
    rm.textContent = '×';
    rm.setAttribute('aria-label', t('タグ {tag} を削除', { tag }));
    rm.addEventListener('click', () => removeModalTag(tag));
    chip.appendChild(rm);
    c.appendChild(chip);
  });
  renderExistingTags();
}
// 今あるタグを並べて、押すだけで付けられるようにする（打たなくても選べる）
function renderExistingTags() {
  const box = document.getElementById('tag-existing');
  box.innerHTML = '';
  const rest = allTags.filter(tag => !modalTags.includes(tag));
  rest.forEach(tag => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tag-existing-item';
    b.textContent = '+ ' + tag;
    b.addEventListener('click', () => addModalTag(tag));
    box.appendChild(b);
  });
  box.style.display = rest.length ? '' : 'none';
}

// ── Utility ────────────────────────────────────────────
function escHtml(s) {
  return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
}

// ── Event listeners ────────────────────────────────────
document.getElementById('btn-clear-tags').addEventListener('click', () => {
  activeTags.clear(); renderTagSidebar(); renderAllMarkers();
});
searchInput.addEventListener('input', e => {
  pinSearchText = e.target.value.trim().toLowerCase();
  renderSearchResults();
  // 地図のピンの絞り込みは、打鍵が止まってから（1 打鍵ごとに全部作り直さない）
  clearTimeout(searchTimer);
  searchTimer = setTimeout(renderAllMarkers, 120);
});
document.getElementById('tag-search').addEventListener('input', e => {
  tagSearchText = e.target.value.trim().toLowerCase();
  renderTagSidebar();
});
document.getElementById('filter-clear').addEventListener('click', () => {
  clearTimeout(searchTimer);
  hideSearchResults();
  clearFilters();
  renderTagSidebar();
  renderAllMarkers();
});
document.getElementById('seg-mode').addEventListener('click', e => {
  const b = e.target.closest('button'); if (b) setMode(b.dataset.v);
});
document.getElementById('seg-lang').addEventListener('click', e => {
  const b = e.target.closest('button'); if (b && window.setLang) window.setLang(b.dataset.v);
});

const chatbotFab = document.getElementById('chatbot-fab');
if (CHATBOT_URL) {
  chatbotFab.href = CHATBOT_URL;
} else {
  // まだ無いので、見た目だけ出して、押したら「準備中」と伝える
  chatbotFab.href = '#';
  chatbotFab.removeAttribute('target');
  chatbotFab.classList.add('is-preview');
  chatbotFab.addEventListener('click', e => { e.preventDefault(); toast(t('チャットボットは準備中です')); });
}

// ── Init (must be last) ────────────────────────────────
// 公開版：ピンは静的な JSON から読む。ログインは無く、だれでもゲスト（見るだけ）
async function loadReadonly() {
  let res;
  try { res = await fetch(`${RO.pinsUrl}?t=${Date.now()}`, { cache: 'no-store' }); }
  catch (e) { throw new Error(t('通信に失敗しました。接続を確認して、もう一度お試しください')); }
  if (!res.ok) throw new Error(t('ピンを読み込めませんでした（{status}）', { status: res.status }));
  const pins = await res.json();
  const tags = [...new Set(pins.flatMap(p => p.tags || []))].sort();
  return [{ role: 'guest', username: '' }, pins, tags];
}

async function init() {
  let loaded = false;
  try {
    const [user, pins, tags] = RO ? await loadReadonly() : await Promise.all([
      apiFetch('/api/current-user'),
      apiFetch('/api/pins'),
      apiFetch('/api/tags'),
    ]);
    currentUser = user;
    allPins = pins || [];
    allTags = tags || [];
    loaded = true;
  } catch (e) {
    console.error('初期化エラー:', e);
    document.getElementById('load-error').hidden = false;  // 空の地図と区別できるよう、再読み込みを案内する
  }
  updateHeader();
  renderTagSidebar();
  renderAllMarkers();
  if (!loaded) return;  // 読み込めていないときは、「見つかりません」の通知も出さず、共有リンク（?pin=）も消さない
  // 共有リンク（?pin=ID）で開いたら、そのピンを出す。無ければ知らせる
  const wanted = new URLSearchParams(location.search).get('pin');
  if (wanted) {
    if (markers[wanted]) openPin(wanted);
    else { toast(t('このピンは見つかりません（削除された可能性があります）')); syncUrl(); }
  } else {
    showAddPinHint();
  }
}

// ログイン済みの人に、ピンの追加方法を初回だけ知らせる（見えない機能なので）
function showAddPinHint() {
  if (!currentUser || currentUser.role === 'guest') return;
  try {
    if (localStorage.getItem('map-hint-addpin')) return;
    localStorage.setItem('map-hint-addpin', '1');
  } catch (e) { return; }  // 覚えておけないと毎回出てしまうので出さない
  const touch = window.matchMedia('(pointer: coarse)').matches;
  toast(touch ? t('地図を長押しするか、「＋」ボタンから、ピンを追加できます') : t('地図を右クリックするか、「＋」ボタンから、ピンを追加できます'), 10000);
}

init();
