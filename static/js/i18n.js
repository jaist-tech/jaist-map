'use strict';
// 画面の言語（日本語／英語）。学内の版も公開版（静的なページ）も同じ仕組みで、ブラウザ側で訳す。
// - 決め方: URL の ?lang=ja|en（覚える）→ 前に選んだ言語 → ブラウザの言語に日本語があれば日本語、なければ英語
// - 覚える名前（localStorage の jaist-lang、クッキーの jaist_lang）は地図と掲示板で同じ。同じサイトなら片方で選べば両方に効く
// - 訳は日本語の文言をそのままキーにする。辞書に無い文言は日本語のまま出る（訳し忘れても壊れない）
// - HTML: data-i18n を付けた要素は、直下の文字（子要素の外の文字）を訳す。
//         data-i18n-attr="aria-label placeholder" は、その属性の値を訳す
//         長い文は data-only="ja" / data-only="en" で両方書き、合わない方を隠す（style.css）
// - JS:   t('ほか {n} 件', { n: 3 })
// ピンの名前・説明・タグなど、利用者が書いた中身は訳さない
(function () {
  const EN = {
    // ── 見出し・タブ・ヘッダー ──
    'ログイン - JAIST MAP': 'Log in - JAIST MAP',
    '表示モード': 'Appearance',
    '自動': 'Auto',
    '端末に合わせる': 'Follow device',
    'ライト': 'Light',
    'ダーク': 'Dark',
    'ログイン': 'Log in',
    'ログアウト': 'Log out',
    'マップ': 'Map',
    '一覧': 'List',
    '設定': 'Settings',
    '画面の切り替え': 'Switch screens',
    // ── 地図の上 ──
    'ピンを検索（名前・説明・タグ）': 'Search pins (name, description, tag)',
    'ピンを検索': 'Search pins',
    '解除': 'Clear',
    'ピンを読み込めませんでした。': 'Could not load the pins.',
    '再読み込み': 'Reload',
    'チャットボットを開く': 'Open the chatbot',
    'チャット': 'Chat',
    '準備中': 'Soon',
    'ピンを追加': 'Add a pin',
    '地図をタップするかピンを動かして場所を決める': 'Tap the map or drag the pin to choose a spot',
    'ここにする': 'Use this spot',
    'やめる': 'Cancel',
    '現在地': 'My location',
    'やわらか': 'Map',
    '航空写真': 'Aerial photo',
    '国土地理院': 'GSI Japan',
    // ── 一覧 ──
    'タグで絞り込む': 'Filter by tag',
    'すべて外す': 'Clear all',
    'タグを探す': 'Find a tag',
    'ピン': 'Pins',
    'タグなし': 'No tags',
    '該当するピンなし': 'No matching pins',
    'タグ: {tags}': 'Tags: {tags}',
    '検索: 「{q}」': 'Search: "{q}"',
    '絞り込み中　{parts}（{n} / {all} 件）': 'Filtered: {parts} ({n} / {all})',
    'ほか {n} 件（言葉を足して絞り込んでください）': '{n} more (type more to narrow down)',
    // ── 設定 ──
    'この地図について': 'About this map',
    'アカウント': 'Account',
    'ユーザー名': 'User name',
    '権限': 'Permissions',
    '表示': 'Display',
    '操作': 'Action',
    'ゲスト': 'Guest',
    'ログイン中': 'Logged in',
    '管理者': 'Admin',
    '地図・ピン閲覧': 'View the map and pins',
    'URL・Plus Code から場所を取得': 'Get a location from a URL or Plus Code',
    'ピン追加・編集': 'Add or edit pins',
    'ピン削除': 'Delete pins',
    '自分のみ': 'Own only',
    '（未ログイン）': '(not logged in)',
    // ── ピンの詳細 ──
    'ピンの詳細': 'Pin details',
    '閉じる': 'Close',
    '登録者 {by}・{date}': 'Added by {by} · {date}',
    '登録 {date}': 'Added {date}',
    'リンクをコピー': 'Copy link',
    'リンクをコピーしました': 'Link copied',
    'リンクをコピーしてください': 'Copy this link',
    '乗り換え検索': 'Transit search',
    '掲示板で見る': 'See on the board',
    '掲示板で話す': 'Talk on the board',
    '学内のみ': 'Campus only',
    '掲示板は JAIST の学内ネットワークからだけ開けます': 'The board opens only from the JAIST campus network',
    '編集履歴 ({n})': 'Edit history ({n})',
    '編集': 'Edit',
    '削除': 'Delete',
    'このピンを削除しますか？': 'Delete this pin?',
    '削除に失敗しました': 'Could not delete the pin',
    // ── ピンの追加・編集 ──
    'ピンを編集': 'Edit pin',
    '追加': 'Add',
    '保存': 'Save',
    '保存中…': 'Saving…',
    'キャンセル': 'Cancel',
    '場所': 'Location',
    '地図で場所を選ぶ': 'Choose on the map',
    'または Google Maps の URL から取得': 'or get it from a Google Maps URL',
    '座標を取得': 'Get coordinates',
    '取得中…': 'Getting…',
    '例: CJVH+77 白山市、石川県': 'e.g. CJVH+77 白山市、石川県',
    'Google Mapsアプリの場所詳細に表示される Plus Code をタップするとコピーできます': 'In the Google Maps app, tap the Plus Code shown in the place details to copy it',
    'タイトル': 'Title',
    '場所の名前': 'Name of the place',
    '説明': 'Description',
    'メモや説明（任意）': 'Notes or description (optional)',
    'タグ': 'Tags',
    'タグを入力して Enter': 'Type a tag and press Enter',
    '掲示板のページ': 'Board page',
    '(任意)': '(optional)',
    '例: お役立ち情報/学外情報/食事処/定食/北野食堂': 'e.g. お役立ち情報/学外情報/食事処/定食/北野食堂',
    '掲示板のページの場所を入れると、このピンから口コミのページへ飛べます。空のままなら、ピンの「掲示板で話す」から掲示板でページを作るときに、置くフォルダを選べます': 'Enter a board page path to link this pin to its discussion page. If you leave it empty, you can choose the folder when you create the page from the pin’s “Talk on the board”',
    '今あるタグから選ぶ': 'Pick from existing tags',
    '緯度 {lat}、経度 {lng}': 'Lat {lat}, Lng {lng}',
    '座標を取得してください': 'Get the coordinates first',
    'タイトルを入力してください': 'Enter a title',
    'タグは {n} 個までです': 'Up to {n} tags',
    'タグ {tag} を削除': 'Remove tag {tag}',
    '座標を取得できませんでした': 'Could not get the coordinates',
    '座標を取得できませんでした。URLを確認してください。': 'Could not get the coordinates. Check the URL.',
    '{msg}。もしくは Google Maps アプリから Plus Code を打ち込んでください': '{msg}. Or enter the Plus Code from the Google Maps app.',
    // ── お知らせ ──
    '通信に失敗しました。接続を確認して、もう一度お試しください': 'Network error. Check your connection and try again.',
    'ログインが切れました。もう一度ログインしてください': 'Your login expired. Please log in again.',
    'サーバーでエラーが起きました（{status}）': 'Server error ({status})',
    'サーバーの応答を読み取れませんでした': 'Could not read the server response',
    'ピンを読み込めませんでした（{status}）': 'Could not load the pins ({status})',
    '現在地を取得できませんでした。ブラウザの位置情報の許可を確認してください。': 'Could not get your location. Check the browser’s location permission.',
    'ピンの追加にはログインが必要です。右上の人のマークからどうぞ': 'Log in to add pins (the person icon at the top right).',
    'このピンが見えるよう、タグの絞り込みを解除しました': 'Cleared the tag filter to show this pin',
    '保存したピンが見えるよう、絞り込みを解除しました': 'Cleared the filter to show the saved pin',
    'チャットボットは準備中です': 'The chatbot is coming soon',
    'このピンは見つかりません（削除された可能性があります）': 'Pin not found (it may have been deleted)',
    '地図を長押しするか、「＋」ボタンから、ピンを追加できます': 'Long-press the map or use the “+” button to add a pin',
    '地図を右クリックするか、「＋」ボタンから、ピンを追加できます': 'Right-click the map or use the “+” button to add a pin',
    // ── ログイン画面 ──
    'ピンの追加にはログインが必要です': 'Log in to add pins',
    'ゲストとして閲覧': 'Browse as a guest',
  };

  function pick() {
    const ok = v => v === 'ja' || v === 'en';
    try {
      const q = new URLSearchParams(location.search).get('lang');
      if (ok(q)) { try { localStorage.setItem('jaist-lang', q); } catch (e) { /* 覚えられなくても今回は効く */ } return q; }
    } catch (e) { /* 古いブラウザ */ }
    try { const s = localStorage.getItem('jaist-lang'); if (ok(s)) return s; } catch (e) { /* 保存が使えない */ }
    const langs = navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language || 'ja'];
    return langs.some(l => /^ja\b/i.test(l)) ? 'ja' : 'en';
  }
  const LANG = pick();
  document.documentElement.lang = LANG;
  // サーバーがエラー文の言語を決めるのに使う（掲示板）。地図は X-Lang ヘッダーでも渡している
  try { document.cookie = `jaist_lang=${LANG}; path=/; max-age=31536000; samesite=lax`; } catch (e) { /* クッキーが使えなくても画面は訳せる */ }

  function t(ja, params) {
    let s = (LANG === 'en' && EN[ja]) || ja;
    if (params) s = s.replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
    return s;
  }

  // HTML の文言を訳す（日本語のときは何もしない）
  function translateDom(root) {
    if (LANG === 'ja') return;
    root.querySelectorAll('[data-i18n]').forEach(el => {
      el.childNodes.forEach(n => {
        if (n.nodeType !== 3) return;
        const s = n.nodeValue.trim();
        if (s && EN[s]) n.nodeValue = n.nodeValue.replace(s, EN[s]);
      });
    });
    root.querySelectorAll('[data-i18n-attr]').forEach(el => {
      el.getAttribute('data-i18n-attr').split(/\s+/).forEach(a => {
        const v = el.getAttribute(a);
        if (v && EN[v]) el.setAttribute(a, EN[v]);
      });
    });
  }

  // 言語を変える。表示中の文言があちこちにあるので、覚えてから読み込み直す（URL のピン・地図の位置はそのまま）
  function setLang(v) {
    if (v === LANG) return;
    try { localStorage.setItem('jaist-lang', v); } catch (e) { /* 覚えられなければ ?lang= で渡す */ }
    const u = new URL(location.href);
    u.searchParams.set('lang', v);
    location.replace(u.href);
  }

  window.LANG = LANG;
  window.t = t;
  window.setLang = setLang;
  // <head> で読むので、訳すのは HTML を読み終えてから（app.js より前に走る）
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => translateDom(document));
  else translateDom(document);
})();
