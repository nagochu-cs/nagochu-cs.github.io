// a4b.jp 共通の動き: GAS から公開済みの記事を読んで並べる
(function () {
  var C = window.A4B_CONFIG || {};

  // ─── GAS を読む（fetch がだめなら JSONP） ───
  var jsonpSeq = 0;
  function jsonp(url) {
    return new Promise(function (resolve, reject) {
      var name = '__a4b_cb' + (++jsonpSeq);
      var s = document.createElement('script');
      var timer = setTimeout(function () { done(); reject(new Error('timeout')); }, 15000);
      function done() { clearTimeout(timer); delete window[name]; s.remove(); }
      window[name] = function (data) { done(); resolve(data); };
      s.onerror = function () { done(); reject(new Error('jsonp error')); };
      s.src = url + (url.indexOf('?') < 0 ? '?' : '&') + 'callback=' + name;
      document.head.appendChild(s);
    });
  }
  var mode = null; // 'fetch' か 'jsonp'。一度決まったら使い回す
  function api(params) {
    if (!C.GAS_URL) return Promise.reject(new Error('no_url'));
    var q = Object.keys(params).map(function (k) { return k + '=' + encodeURIComponent(params[k]); }).join('&');
    var url = C.GAS_URL + (q ? '?' + q : '');
    if (mode === 'jsonp') return jsonp(url);
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    }).then(function (d) { mode = 'fetch'; return d; }, function () {
      mode = 'jsonp';
      return jsonp(url);
    });
  }

  // GAS の一覧には、CS の活動の記事と「学校のようす」（教頭先生の投稿。2026-11-10）の両方が入っている。活動名（項目）で分ける
  var SCHOOL = C.SCHOOL_TOPICS || [];
  function isSchool(a) { return SCHOOL.some(function (x) { return x.name === a.activity; }); }
  var listPromise = null;
  function getAll() {
    if (!listPromise) listPromise = api({}).then(function (d) {
      if (!d.ok) throw new Error(d.error);
      return d.articles;
    });
    return listPromise;
  }
  function getArticles() { return getAll().then(function (list) { return list.filter(function (a) { return !isSchool(a); }); }); }
  // 学校のようす: GAS の新しい記事と、閉じている学校HPから移した過去の記事（assets/gakkou/kako.js）を合わせて新しい順に。
  // GAS が読めなくても、過去の記事だけは出す
  var KAKO = window.A4B_GAKKOU_KAKO || [];
  function getSchool() {
    return getAll().then(function (list) { return list.filter(isSchool); }, function () { return []; }).then(function (list) {
      return list.concat(KAKO).sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : (a.id < b.id ? 1 : -1); });
    });
  }

  // ─── 表示 ───
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  // 本文の URL（http:// か https:// で始まるもの）は、押すと別のタブで開くリンクにする（2026-11-25）
  // 終わりの句読点・かっこは URL に含めない。全角の文字が来たらそこで切る
  var URL_RE = /https?:\/\/[A-Za-z0-9\-._~:\/?#\[\]@!$&'*+,;=%]+/g;
  function linkify(s) {
    s = String(s == null ? '' : s);
    var out = '', last = 0, m;
    URL_RE.lastIndex = 0;
    while ((m = URL_RE.exec(s))) {
      var url = m[0].replace(/[.,;:!?'\]]+$/, '');
      out += esc(s.slice(last, m.index)) +
        '<a href="' + esc(url) + '" target="_blank" rel="noopener" style="overflow-wrap:anywhere">' + esc(url) + '</a>';
      last = m.index + url.length;
      URL_RE.lastIndex = last;
    }
    return out + esc(s.slice(last));
  }
  function para(s) { return linkify(s).replace(/\r?\n/g, '<br>'); }
  function jpDate(d) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(d || '');
    return m ? m[1] + '年' + Number(m[2]) + '月' + Number(m[3]) + '日' : '';
  }
  // 本文の中の「【写真1】」だけの行は、その場所に写真を出す印（2026-11-03）。［写真1］・[写真1]・全角数字も通す
  // 学校HPから移した過去の記事は写真が4枚より多いので、2けたまで通す（2026-11-10）
  var PHOTO_MARK = /^\s*[【\[［]\s*写真\s*([0-9０-９]{1,2})\s*[】\]］]\s*$/;
  function markNo(line) {
    var m = PHOTO_MARK.exec(line);
    return m ? Number(m[1].replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })) : 0;
  }
  function stripMarks(s) { return String(s || '').split(/\r?\n/).filter(function (l) { return !markNo(l); }).join('\n'); }
  function figureOf(p) {
    return '<figure><div class="ph-box"><img data-photo="' + esc(p.id) + '" alt="' + esc(p.caption || '') + '">' + WAIT + '</div>' + (p.caption ? '<figcaption>' + esc(p.caption) + '</figcaption>' : '') + '</figure>';
  }
  // 本文と写真を並べる。印のある写真はその場所に、印のない写真はこれまでどおり最後に出す
  function articleBody(body, photos) {
    var used = {}, out = '', lines = [];
    function flush() {
      var t = lines.join('\n').replace(/^\n+|\n+$/g, '');
      if (t) out += '<div class="article-body"><p>' + para(t) + '</p></div>';
      lines = [];
    }
    String(body || '').split(/\r?\n/).forEach(function (l) {
      var n = markNo(l);
      if (!n) { lines.push(l); return; }
      flush();
      if (photos[n - 1] && !used[n]) { used[n] = true; out += figureOf(photos[n - 1]); }
    });
    flush();
    return out + photos.filter(function (p, i) { return !used[i + 1]; }).map(figureOf).join('');
  }
  function excerpt(s, n) { s = stripMarks(s).replace(/\s+/g, ' '); return s.length > n ? s.slice(0, n) + '…' : s; }
  function slugOf(name) {
    var a = (C.ACTIVITIES || []).concat(SCHOOL).filter(function (x) { return x.name === name; })[0];
    return a ? a.slug : '';
  }

  // 写真は1枚ずつ GAS から受け取る（ドライブでは公開していない）
  // 公開した記事の写真は、Claude が tools/kiji-photos.py で assets/kiji/ に置く。置いてあればそちらを使う（2026-10-18 社長決定: 案A）
  var photoCache = {};
  var localPhotos = window.A4B_KIJI_PHOTOS || [];
  function loadPhoto(img) {
    var id = img.getAttribute('data-photo');
    // 学校HPから移した過去の記事の写真（ID は hp記事番号-何枚目）は assets/gakkou/ に置いてある。GAS にはない
    var kako = /^hp\d+-\d+$/.test(id);
    if (kako && img.getAttribute('data-local-failed')) {
      var w0 = img.parentNode.querySelector('.ph-wait');
      if (w0) w0.textContent = '写真を表示できませんでした';
      return;
    }
    if (kako || (localPhotos.indexOf(id) >= 0 && !img.getAttribute('data-local-failed'))) {
      // スマホの幅と記事一覧のカードでは幅640px の小さい版（-s.jpg）を使う。なければ今の版、それもなければ GAS（2026-11-03）
      var small = !img.getAttribute('data-small-failed') && (window.innerWidth <= 760 || img.closest('.card-photo'));
      img.onload = function () { img.classList.add('loaded'); var w = img.parentNode.querySelector('.ph-wait'); if (w) w.remove(); };
      img.onerror = function () {
        img.onload = img.onerror = null;
        img.setAttribute(small ? 'data-small-failed' : 'data-local-failed', '1');
        img.removeAttribute('src'); loadPhoto(img);
      };
      img.src = (kako ? 'assets/gakkou/' + id.slice(2) : 'assets/kiji/' + encodeURIComponent(id)) + (small ? '-s' : '') + '.jpg';
      return;
    }
    if (!photoCache[id]) photoCache[id] = api({ photo: id }).then(function (d) {
      if (!d.ok) throw new Error(d.error);
      return 'data:' + d.mime + ';base64,' + d.data;
    });
    // 待つ間は「写真を読み込み中…」を出す（1枚1.5〜2.5秒かかるため。2026-10-18）
    var box = img.parentNode, wait = box.querySelector('.ph-wait');
    photoCache[id].then(function (src) { img.src = src; img.classList.add('loaded'); if (wait) wait.remove(); },
      function () {
        if (wait) wait.textContent = '写真を表示できませんでした';
        img.closest('figure') && img.closest('figure').classList.add('photo-error');
      });
  }
  var io = 'IntersectionObserver' in window ? new IntersectionObserver(function (es) {
    es.forEach(function (e) { if (e.isIntersecting) { io.unobserve(e.target); loadPhoto(e.target); } });
  }, { rootMargin: '200px' }) : null;
  function watchPhotos(root) {
    root.querySelectorAll('img[data-photo]').forEach(function (img) { io ? io.observe(img) : loadPhoto(img); });
  }

  var WAIT = '<span class="ph-wait" aria-hidden="true">写真を読み込み中…</span>';
  // 記事ごとのページ（k/ID.html）。GitHub Actions が記事の写真と一緒に作る（tools/kiji-photos.py --pages）。
  // LINE などで URL を送ったとき、記事ごとの写真と題名が出る。まだできていない記事は kiji.html?id= で開く（2026-11-18）
  var kijiPages = window.A4B_KIJI_PAGES || [];
  function articleUrl(id) {
    return kijiPages.indexOf(id) >= 0 ? 'k/' + encodeURIComponent(id) + '.html' : 'kiji.html?id=' + encodeURIComponent(id);
  }
  // ─── 学校のようすの いいね（2026-12-02） ───
  // 数は GAS（シート「いいね」）。押したかどうかは、この端末のブラウザにだけ覚えさせる（1台1記事1回、もう一度押すと取り消し）。
  // 数が0のときは数字を出さない。CS の活動の記事には付けない
  var LIKED_KEY = 'a4b_liked';
  function likedSet() {
    try { var v = JSON.parse(localStorage.getItem(LIKED_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }
  function setLiked(id, on) {
    try {
      var list = likedSet().filter(function (x) { return x !== id; });
      if (on) list.push(id);
      localStorage.setItem(LIKED_KEY, JSON.stringify(list.slice(-500)));
    } catch (e) { /* 覚えられない端末では、その場の表示だけ変える */ }
  }
  var likeCounts = {};
  var likePromise = null;
  function getLikes() {
    if (!likePromise) likePromise = api({ likes: 1 }).then(function (d) {
      if (d && d.ok && d.counts) likeCounts = d.counts;
      return likeCounts;
    }, function () { return likeCounts; });
    return likePromise;
  }
  function likeButton(id) {
    return '<button type="button" class="like" data-like="' + esc(id) + '" aria-pressed="false">' +
      '<span class="like-heart" aria-hidden="true">♡</span><span class="like-label">いいね！</span><span class="like-n"></span></button>';
  }
  function paintLike(b, count) {
    var id = b.getAttribute('data-like');
    var on = likedSet().indexOf(id) >= 0;
    if (count == null) count = likeCounts[id] || 0;
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.querySelector('.like-heart').textContent = on ? '♥' : '♡';
    b.querySelector('.like-n').textContent = count > 0 ? String(count) : '';
    b.setAttribute('aria-label', 'いいね！' + (count > 0 ? '（' + count + '）' : '') + (on ? '　押しました。もう一度押すと取り消します' : ''));
  }
  function fillLikes(root) {
    var btns = (root || document).querySelectorAll('button[data-like]');
    if (!btns.length) return;
    btns.forEach(function (b) { paintLike(b); });
    getLikes().then(function () { btns.forEach(function (b) { paintLike(b); }); });
  }
  function setupLikes() {
    document.addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('button[data-like]');
      if (!b || b.disabled || !C.GAS_URL) return;
      var id = b.getAttribute('data-like');
      var on = likedSet().indexOf(id) < 0;
      var before = likeCounts[id] || 0;
      // 先に見た目を変え、GAS の答えで数を合わせる。だめなら元に戻す
      var same = document.querySelectorAll('button[data-like="' + id.replace(/"/g, '') + '"]');
      setLiked(id, on);
      likeCounts[id] = Math.max(0, before + (on ? 1 : -1));
      same.forEach(function (x) { x.disabled = true; paintLike(x); });
      fetch(C.GAS_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'like', id: id, on: on }) })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d || !d.ok) throw new Error((d && d.error) || 'error');
          likeCounts[id] = d.count;
        })
        .catch(function () { setLiked(id, !on); likeCounts[id] = before; })
        .then(function () { same.forEach(function (x) { x.disabled = false; paintLike(x); }); });
    });
  }

  function card(a) {
    var ph = a.photos && a.photos[0];
    if (isSchool(a)) {
      // 学校のようすのカードは、記事へのリンクの下に いいね を置く（リンクの中にボタンは置けないため）
      return '<article class="card card-has-like">' + cardLink(a, ph) + '<div class="card-like">' + likeButton(a.id) + '</div></article>';
    }
    return '<article class="card">' + cardLink(a, ph) + '</article>';
  }
  function cardLink(a, ph) {
    return '' +
      '<a href="' + articleUrl(a.id) + '">' +
      '<div class="card-photo">' + (ph ? '<img data-photo="' + esc(ph.id) + '" alt="' + esc(ph.caption || a.title) + '">' + WAIT : '<span class="no-photo">' + esc(a.activity) + '</span>') + '</div>' +
      '<div class="card-body">' +
      '<p class="meta"><span class="tag tag-' + slugOf(a.activity) + '">' + esc(a.activity) + '</span><time>' + jpDate(a.date) + '</time></p>' +
      '<h3>' + esc(a.title) + '</h3>' +
      '<p>' + esc(excerpt(a.body, 60)) + '</p>' +
      '</div></a>';
  }

  function showList(el, list, emptyText) {
    el.innerHTML = list.length ? list.map(card).join('') : '<p class="empty">' + esc(emptyText || 'まだ記事がありません。') + '</p>';
    watchPhotos(el);
    fillLikes(el);
  }
  function showError(el, err) {
    el.innerHTML = '<p class="empty">' + (err && err.message === 'no_url'
      ? '記事の読み込みは準備中です。'
      : '記事を読み込めませんでした。時間をおいて、もう一度ひらいてください。') + '</p>';
  }

  // data-articles="latest:4" / "all" / "activity:朝ごはんPJ:3" のついた箱に記事を入れる
  // data-gakkou="latest:3" の箱には「学校のようす」を入れる（2026-11-10）
  function fillBoxes(attr, getter) {
    var boxes = document.querySelectorAll('[' + attr + ']');
    if (!boxes.length) return;
    boxes.forEach(function (el) { el.innerHTML = '<p class="empty">読み込み中…</p>'; });
    getter().then(function (list) {
      boxes.forEach(function (el) {
        var spec = el.getAttribute(attr).split(':');
        var items = list;
        if (spec[0] === 'activity') items = list.filter(function (a) { return a.activity === spec[1]; });
        var n = Number(spec[spec.length - 1]);
        if (n) items = items.slice(0, n);
        showList(el, items, el.getAttribute('data-empty'));
      });
    }, function (err) { boxes.forEach(function (el) { showError(el, err); }); });
  }

  // 活動の紹介: data-count="活動名" のリンクに記事の本数を添える。0本なら「まだありません」にする（2026-10-18）
  function fillCounts() {
    var links = document.querySelectorAll('[data-count]');
    if (!links.length) return;
    getArticles().then(function (list) {
      links.forEach(function (a) {
        var name = a.getAttribute('data-count');
        var n = list.filter(function (x) { return x.activity === name; }).length;
        if (n) { a.textContent = 'この活動の記事を見る（' + n + '本）→'; return; }
        var p = document.createElement('span');
        p.className = 'note';
        p.textContent = 'この活動の記事は、まだありません。';
        a.replaceWith(p);
      });
    }, function () { /* 読めないときはリンクのまま */ });
  }

  // 記事一覧ページ: 活動名で絞り込む
  // 学校のようす（gakkou.html。箱に data-kind="gakkou"）は項目で絞り込み、12本ずつ出す（毎日増えるため。2026-11-10）
  function setupFilter() {
    var bar = document.getElementById('filter');
    var box = document.getElementById('all-articles');
    if (!bar || !box) return;
    var school = box.getAttribute('data-kind') === 'gakkou';
    var step = school ? 12 : 0, shown = step;
    var more = document.getElementById('more-articles');
    var getter = school ? getSchool : getArticles;
    var current = new URLSearchParams(location.search).get('a') || '';
    var btns = [{ name: '', label: 'すべて' }].concat((school ? SCHOOL : C.ACTIVITIES || []).map(function (x) { return { name: x.name, label: x.name }; }));
    bar.innerHTML = btns.map(function (b) {
      return '<button type="button" data-a="' + esc(b.name) + '"' + (b.name === current ? ' aria-pressed="true"' : ' aria-pressed="false"') + '>' + esc(b.label) + '</button>';
    }).join('');
    box.innerHTML = '<p class="empty">読み込み中…</p>';
    getter().then(function (list) {
      function render() {
        var items = current ? list.filter(function (a) { return a.activity === current; }) : list;
        showList(box, step ? items.slice(0, shown) : items, current ? (school ? 'この項目の記事は、まだありません。' : 'この活動の記事は、まだありません。') : '');
        if (more) {
          more.hidden = !step || items.length <= shown;
          more.textContent = 'もっと見る（残り' + (items.length - shown) + '本）';
        }
      }
      if (more) more.addEventListener('click', function () { shown += step; render(); });
      bar.addEventListener('click', function (ev) {
        var b = ev.target.closest('button'); if (!b) return;
        current = b.getAttribute('data-a');
        shown = step;
        bar.querySelectorAll('button').forEach(function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
        history.replaceState(null, '', current ? '?a=' + encodeURIComponent(current) : location.pathname);
        render();
      });
      render();
    }, function (err) { showError(box, err); });
  }

  // 記事ページ
  function setupArticle() {
    var box = document.getElementById('article');
    if (!box) return;
    // 記事ごとのページ（k/ID.html）では、ページに書いてある ID を使う（2026-11-18）
    var id = window.A4B_ARTICLE_ID || new URLSearchParams(location.search).get('id');
    box.innerHTML = '<p class="empty">読み込み中…</p>';
    // 学校HPから移した過去の記事（ID が hp…）は GAS を待たずに出す
    var old = KAKO.filter(function (x) { return x.id === id; })[0];
    (old ? Promise.resolve([old]) : getAll()).then(function (list) {
      var a = list.filter(function (x) { return x.id === id; })[0];
      if (!a) { box.innerHTML = '<p class="empty">この記事は見つかりませんでした。</p>'; return; }
      var school = isSchool(a);
      document.title = a.title + '｜名護中学校コミュニティスクール';
      box.innerHTML =
        '<p class="meta"><a class="tag tag-' + slugOf(a.activity) + '" href="' + (school ? 'gakkou' : 'katsudo') + '.html?a=' + encodeURIComponent(a.activity) + '">' + esc(a.activity) + '</a><time>' + jpDate(a.date) + '</time></p>' +
        '<h1>' + esc(a.title) + '</h1>' +
        articleBody(a.body, a.photos || []) +
        (school ? '<div class="article-like">' + likeButton(a.id) + '</div>' : '') +
        (a.files && a.files.length ? '<p class="article-note">添付の文書（' + a.files.map(esc).join('、') + '）は、移していません。</p>' : '') +
        (old ? '<p class="article-note">この記事は、名護中学校のホームページ（いまは閉じています）に載っていたものを移しました。</p>' : '');
      watchPhotos(box);
      fillLikes(box);
      if (school) {
        // メニューと「戻る」を、活動ではなく学校のようすに合わせる
        document.querySelectorAll('.site-nav a').forEach(function (l) { l.toggleAttribute('aria-current', l.getAttribute('href') === 'gakkou.html'); });
        document.querySelectorAll('[data-back]').forEach(function (l) { l.href = 'gakkou.html'; l.textContent = '← 学校のようすの一覧へ'; });
      }
    }, function (err) { showError(box, err); });
  }

  // data-school="5" / "all" のついた箱に学校のホームページの CS 記事を、
  // data-insta="5" / "all" の箱に学生ボランティアの Instagram の投稿を、リンクで並べる（なければ節ごと隠す）
  // "3+" は3件だけ出し、残りは「すべて見る」で開く（2026-10-18）
  function fillLinks(attr, param) {
    var boxes = document.querySelectorAll('[' + attr + ']');
    if (!boxes.length) return;
    var q = {}; q[param] = 1;
    // config.js の EXTRA_LINKS（合言葉なしで足したリンク）もシートの分と混ぜ、同じ URL は1つにして新しい順に（2026-10-22）
    var extra = ((C.EXTRA_LINKS || {})[param] || []).slice();
    function merge(items) {
      var seen = {};
      return items.concat(extra).filter(function (x) {
        var k = String(x.url || '').replace(/^https?:\/\//, '').replace(/[?#].*$/, '').replace(/\/$/, '');
        if (seen[k]) return false; seen[k] = 1; return true;
      }).sort(function (a, b) { return String(b.date).localeCompare(String(a.date)); });
    }
    api(q).then(function (d) {
      if (!d.ok) throw new Error(d.error);
      return { ok: true, items: merge(d.items || []) };
    }, function (err) {
      if (extra.length) return { ok: true, items: merge([]) };
      throw err;
    }).then(function (d) {
      boxes.forEach(function (el) {
        var n = el.getAttribute(attr);
        var fold = /\+$/.test(n) ? parseInt(n, 10) : 0;
        var items = n === 'all' || fold ? d.items : d.items.slice(0, Number(n) || 5);
        var section = el.closest('section');
        if (!items.length) { if (section) section.hidden = true; return; }
        el.innerHTML = items.map(function (x, i) {
          return '<li' + (fold && i >= fold ? ' hidden' : '') + '><time>' + jpDate(x.date) + '</time><a href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.title) + '</a></li>';
        }).join('');
        if (fold && items.length > fold) {
          var p = document.createElement('p');
          p.className = 'more';
          p.innerHTML = '<button type="button" class="link-button">すべて見る（' + items.length + '件）</button>';
          p.firstChild.addEventListener('click', function () {
            el.querySelectorAll('li[hidden]').forEach(function (li) { li.hidden = false; });
            p.remove();
          });
          el.after(p);
        }
      });
    }).catch(function () {
      boxes.forEach(function (el) { var s = el.closest('section'); if (s) s.hidden = true; });
    });
  }

  function setupContact() {
    document.querySelectorAll('[data-contact-form]').forEach(function (a) {
      if (C.CONTACT_FORM_URL) { a.href = C.CONTACT_FORM_URL; } else { a.classList.add('disabled'); a.textContent = 'フォームは準備中です'; a.removeAttribute('href'); }
    });
  }

  function setupNav() {
    // 記事ごとのページ（k/ID.html）は、記事（kiji.html）と同じ扱い（2026-11-18）
    // お知らせごとのページ（n/ID.html）は、お知らせ（oshirase.html）と同じ扱い（2026-12-09）
    var here = window.A4B_ARTICLE_ID ? 'kiji.html' : window.A4B_NEWS_ID ? 'oshirase.html' : (location.pathname.split('/').pop() || 'index.html');
    document.querySelectorAll('.site-nav a').forEach(function (a) {
      // 記事の一覧（katsudo）と記事（kiji）は、メニューでは「活動」の中
      if (a.getAttribute('href') === here || ((here === 'kiji.html' || here === 'katsudo.html') && a.getAttribute('href') === 'shokai.html')) a.setAttribute('aria-current', 'page');
    });
    var t = document.querySelector('.nav-toggle');
    if (t) t.addEventListener('click', function () {
      var open = document.body.classList.toggle('nav-open');
      t.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // ─── 今後の予定とお知らせ（2026-10-18） ───
  // data-news="upcoming:3"（これからの予定・近い順）、"news:3"（お知らせ・新しい順）、"past:10"（終わった予定・新しい順）
  // 中身がない箱は data-empty の文を出す（data-empty がなければ箱の親 .news-col を隠す）。[data-news-section] の中が全部空なら節ごと隠す
  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  // 一覧は日付・見出し・時間と場所・小さな画像だけ。押すと oshirase.html の詳細（ひとこと・大きな画像・リンク）が開く（2026-10-18）
  // 画像はシートではなく config.js の NEWS_IMAGES（ID ごと）
  var newsById = {};
  // お知らせごとのページ（n/ID.html）。GitHub Actions が作る（tools/kiji-photos.py --pages）。LINE などで送ったとき、
  // お知らせごとの画像と題名が出る。まだできていないものは oshirase.html#ID で開く（2026-12-09）
  var newsPages = window.A4B_NEWS_PAGES || [];
  function newsHref(id) {
    return newsPages.indexOf(id) >= 0 ? 'n/' + encodeURIComponent(id) + '.html' : 'oshirase.html#' + encodeURIComponent(id);
  }
  function onNewsPage() { return !!window.A4B_NEWS_ID || /oshirase\.html$/.test(location.pathname); }
  function newsImages(x) { return ((window.A4B_CONFIG || {}).NEWS_IMAGES || {})[x.id] || []; }
  function newsDate(x) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(x.date) || [];
    var w = m.length ? '日月火水木金土'.charAt(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay()) : '';
    return '<p class="news-date"><span class="y">' + (m[1] || '') + '</span><span class="md">' + Number(m[2]) + '/' + Number(m[3]) + '</span><span class="w">(' + w + ')</span></p>';
  }
  function newsMeta(x) { return [x.time, x.place].filter(Boolean).map(esc).join('　'); }
  function newsItem(x) {
    var meta = newsMeta(x), img = newsImages(x)[0];
    return '<li class="news-item k-' + (x.kind === '予定' ? 'yotei' : 'oshirase') + '">' +
      '<a class="news-open" href="' + newsHref(x.id) + '" data-news-id="' + esc(x.id) + '">' + newsDate(x) +
      '<div class="news-main"><span class="news-kind">' + esc(x.kind) + '</span><h3>' + esc(x.title) + '</h3>' +
      (meta ? '<p class="news-meta">' + meta + '</p>' : '') + '<span class="news-more">くわしく見る</span></div>' +
      (img ? '<img class="news-thumb" src="' + esc(img.src) + '" alt="" loading="lazy">' : '') + '</a></li>';
  }
  // これまでの一覧の1行（日付・種類・見出しだけ。押すと oshirase.html の詳細が開く。2026-11-05）
  function newsRow(x) {
    var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(x.date) || [];
    var w = m.length ? '日月火水木金土'.charAt(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay()) : '';
    return '<li class="news-item news-row k-' + (x.kind === '予定' ? 'yotei' : 'oshirase') + '">' +
      '<a href="' + newsHref(x.id) + '"><span class="r-date">' + (m.length ? m[1] + '年' + Number(m[2]) + '月' + Number(m[3]) + '日（' + w + '）' : esc(x.date)) + '</span>' +
      '<span class="news-kind">' + esc(x.kind) + '</span><span class="r-title">' + esc(x.title) + '</span></a></li>';
  }
  function newsDialog() {
    var dlg = document.querySelector('.news-dialog');
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.className = 'news-dialog';
    dlg.setAttribute('aria-labelledby', 'news-dialog-title');
    document.body.appendChild(dlg);
    dlg.addEventListener('click', function (e) {
      if (e.target === dlg || e.target.closest('.news-close')) dlg.close(); // 外側か「閉じる」を押したら閉じる
    });
    dlg.addEventListener('close', function () {
      if (location.hash && !window.A4B_NEWS_ID) history.replaceState(null, '', location.pathname + location.search);
    });
    return dlg;
  }
  // 詳細（ひとこと）の下、画像の前には、いつも同じ形で「関心のある方」への入り口を出す（集合時間などを読んだ人が、そのまま申し込めるように。2026-10-18）
  var HELP = '<div class="news-help"><p>手伝いたい方・参加したい方は、「関心のある方」のフォームからご連絡ください。</p>' +
    '<a class="button" href="kakawaru.html">手伝いたい方はこちら</a></div>';
  function openNews(id) {
    var x = newsById[id];
    if (!x || typeof HTMLDialogElement === 'undefined') return false;
    var meta = newsMeta(x), imgs = newsImages(x);
    var link = x.url ? '<p class="news-link"><a class="button" href="' + esc(x.url) + '"' + (/^https?:\/\/nagochu-cs\.github\.io\//.test(x.url) ? '' : ' target="_blank" rel="noopener"') + '>関連するページを開く</a></p>' : '';
    var dlg = newsDialog();
    dlg.innerHTML = '<div class="news-dialog-in k-' + (x.kind === '予定' ? 'yotei' : 'oshirase') + '">' +
      '<button type="button" class="news-close" aria-label="閉じる">×</button>' +
      '<div class="news-dialog-head">' + newsDate(x) + '<div><span class="news-kind">' + esc(x.kind) + '</span><h2 id="news-dialog-title">' + esc(x.title) + '</h2>' +
      (meta ? '<p class="news-meta">' + meta + '</p>' : '') + '</div></div>' +
      (x.body ? '<p class="news-body">' + para(x.body) + '</p>' : '') + link +
      (((window.A4B_CONFIG || {}).NEWS_NO_HELP || []).indexOf(x.id) >= 0 ? '' : HELP) +
      imgs.map(function (im) {
        return '<figure><a href="' + esc(im.src) + '" target="_blank" rel="noopener"><img src="' + esc(im.src) + '" alt="' + esc(im.alt || '') + '" loading="lazy"></a>' +
          (im.alt ? '<figcaption>' + esc(im.alt) + '（押すと原寸で開きます）</figcaption>' : '') + '</figure>';
      }).join('') + '</div>';
    dlg.showModal();
    dlg.scrollTop = 0;
    return true;
  }
  // お知らせのページの中では、押したらその場で詳細を開く（ほかのページからは oshirase.html#ID へ移ってから開く）
  function setupNewsOpen() {
    if (!onNewsPage()) return;
    document.addEventListener('click', function (e) {
      var a = e.target.closest && e.target.closest('a.news-open');
      if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
      // お知らせごとのページ（n/ID.html）があるもの、または n/ID.html の中からは、ふつうにページを移る。
      // アドレス欄がそのお知らせの URL になり、そのままコピーして LINE などに送れる（2026-12-09）
      var nid = a.getAttribute('data-news-id');
      if (window.A4B_NEWS_ID || newsPages.indexOf(nid) >= 0) return;
      if (openNews(nid)) {
        e.preventDefault();
        history.replaceState(null, '', '#' + encodeURIComponent(nid));
      }
    });
  }
  function fillNews() {
    var boxes = document.querySelectorAll('[data-news]');
    if (!boxes.length) return;
    function hideEmpty() {
      document.querySelectorAll('[data-news-section]').forEach(function (sec) {
        sec.hidden = !sec.querySelector('.news-item');
      });
    }
    // トップの節は、読み込む間も高さをとっておく（あとから下の記事を押し下げないように。2026-10-18）
    function ready() { document.querySelectorAll('.news-top.is-loading').forEach(function (sec) { sec.classList.remove('is-loading'); }); }
    api({ news: 1 }).then(function (d) {
      if (!d.ok) throw new Error(d.error);
      var t = today();
      d.items.forEach(function (x) { newsById[x.id] = x; });
      boxes.forEach(function (el) {
        var spec = el.getAttribute('data-news').split(':');
        var n = Number(spec[1]) || 0;
        var pick = function (k) {
          return d.items.filter(function (x) {
            if (k === 'news') return x.kind === 'お知らせ';
            if (x.kind !== '予定') return false;
            return k === 'past' ? x.date < t : x.date >= t;
          });
        };
        var items;
        if (spec[0] === 'archive') {
          // これまでの一覧（2026-11-05）: お知らせのページに出す新しい3件より前の、終わった予定とお知らせ。新しい順
          var keep = n || 3;
          items = pick('past').slice(keep).concat(pick('news').slice(keep));
          items.sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : 0; });
        } else {
          items = pick(spec[0]);
          if (spec[0] === 'upcoming') items = items.slice().reverse(); // 近い順
          if (n) items = items.slice(0, n);
        }
        if (items.length) { el.innerHTML = items.map(spec[0] === 'archive' ? newsRow : newsItem).join(''); return; }
        var empty = el.getAttribute('data-empty');
        if (empty) { el.innerHTML = '<li class="empty">' + esc(empty) + '</li>'; return; }
        var col = el.closest('.news-col');
        if (col) col.hidden = true;
      });
      // 予定かお知らせの片方だけなら、横いっぱいに並べる
      document.querySelectorAll('.news-cols').forEach(function (c) {
        c.classList.toggle('one', c.querySelectorAll('.news-col:not([hidden])').length === 1);
      });
      hideEmpty();
      ready();
      if (window.A4B_NEWS_ID) openNews(window.A4B_NEWS_ID);
      else if (location.hash.length > 1 && onNewsPage()) openNews(decodeURIComponent(location.hash.slice(1)));
    }).catch(function () {
      ready();
      document.querySelectorAll('[data-news-section]').forEach(function (sec) { sec.hidden = true; });
      boxes.forEach(function (el) { if (el.getAttribute('data-empty')) el.innerHTML = '<li class="empty">読み込めませんでした。時間をおいて開き直してください。</li>'; });
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    setupNav(); setupContact(); fillBoxes('data-articles', getArticles); fillBoxes('data-gakkou', getSchool); fillCounts(); setupFilter(); setupArticle(); fillLinks('data-school', 'school'); fillLinks('data-insta', 'insta'); fillNews(); setupNewsOpen(); setupLikes();
  });
})();
