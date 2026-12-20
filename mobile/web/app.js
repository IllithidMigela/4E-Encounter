/* 4E 怪物图鉴 · 手机版页面逻辑（无依赖，file:// 与 WebView 均可直接运行） */
(function () {
  'use strict';

  var DATA = Array.isArray(window.MONSTER_DATA) ? window.MONSTER_DATA : [];
  var $ = function (s) { return document.querySelector(s); };
  var collator = new Intl.Collator('zh-Hans-CN');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ---------- 属性块渲染 ---------- */

  var ICON_PATHS = {
    melee: '<path d="M4 3l4 1 8 8-3 3-8-8zM20 3l-4 1-8 8 3 3 8-8z"/><path d="M5 15l4 4M19 15l-4 4"/>',
    meleebasic: '<path d="M18 3l3 3-9 9-4 1 1-4zM7 14l3 3M5 19l3-3"/>',
    range: '<circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
    rangebasic: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2.5"/>',
    close: '<path d="M12 2l2 6 6-2-4 5 5 4-6 1 1 6-4-4-4 4 1-6-6-1 5-4-4-5 6 2z"/>',
    area: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z"/>',
    aura: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="10"/>'
  };
  var ICON_TITLES = {
    melee: '近战', meleebasic: '近战基础攻击', range: '远程', rangebasic: '远程基础攻击',
    close: '近程', area: '区域', aura: '灵气'
  };
  var DICE = { three: '\u2682', four: '\u2683', five: '\u2684', six: '\u2685' };

  function iconFor(k) {
    if (DICE[k]) return '<span class="ico" style="font-size:15px">' + DICE[k] + '</span>';
    var p = ICON_PATHS[k] || '<circle cx="12" cy="12" r="3"/>';
    var title = ICON_TITLES[k] ? ' title="' + ICON_TITLES[k] + '"' : '';
    return '<span class="ico"' + title + '><svg viewBox="0 0 24 24" aria-hidden="true">' + p + '</svg></span>';
  }

  function inline(html) {
    if (!html) return '';
    var s = html;
    s = s.replace(/\{\{\$:\/dnd\/images\/([a-z0-9_]+)\}\}/gi, function (m, k) { return iconFor(k); });
    s = s.replace(/\{\{!![^}]*\}\}/g, '');
    s = s.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1');
    s = s.replace(/''([\s\S]+?)''/g, '<strong>$1</strong>');
    return s;
  }

  var LABELS = /(^|[；;。\s>])(第二次命中|次命中|攻击|命中|未命中|失手|效果|触发|维持|目标|区域|持续|前提条件|前提|先决条件|需求|特殊|充能|豁免|附加效果)([：:])/g;
  function emphasize(html) {
    return html.replace(LABELS, function (m, pre, word, colon) {
      return pre + '<b class="lbl">' + word + colon + '</b>';
    });
  }

  function descNode(html) {
    var box = document.createElement('div');
    box.className = 'desc';
    var src = inline(html);
    if (/<(?:table|ul|ol|li)\b/i.test(src)) {
      box.innerHTML = emphasize(src);
      return box;
    }
    var lines = src.split(/<br\s*\/?>/i);
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (!t) continue;
      var p = document.createElement('p');
      p.innerHTML = emphasize(t);
      box.appendChild(p);
    }
    return box;
  }

  function statRow(spanEls) {
    var row = document.createElement('div');
    row.className = 'statrow';
    for (var i = 0; i < spanEls.length; i++) {
      var sp = spanEls[i];
      if (!sp.textContent || !sp.textContent.trim()) continue;
      var cell = document.createElement('span');
      cell.className = 'cell';
      cell.innerHTML = inline(sp.innerHTML);
      row.appendChild(cell);
    }
    return row.children.length ? row : null;
  }

  function powerNode(el) {
    var html = inline(el.innerHTML);
    var idx = html.indexOf('\u2726');
    var nameHtml = html, freqHtml = '';
    if (idx >= 0) {
      nameHtml = html.slice(0, idx);
      freqHtml = html.slice(idx + 1).trim();
    }
    var wrap = document.createElement('div');
    wrap.className = 'power';
    var name = document.createElement('div');
    name.className = 'pw-name';
    name.innerHTML = nameHtml.trim();
    wrap.appendChild(name);
    if (freqHtml) {
      var text = freqHtml.replace(/<[^>]+>/g, '').trim();
      var m = text.match(/^(随意|遭遇|每日|充能)/);
      var label, cls = 'other', note = '';
      if (m) {
        label = m[1];
        cls = { '随意': 'std', '遭遇': 'enc', '每日': 'daily', '充能': 'charge' }[label];
        var at = freqHtml.indexOf(label) + label.length;
        note = freqHtml.slice(at).trim();
      } else {
        label = text;
      }
      var chip = document.createElement('span');
      chip.className = 'freq ' + cls;
      chip.textContent = label;
      wrap.appendChild(chip);
      if (note) {
        var n = document.createElement('span');
        n.className = 'pw-note';
        n.innerHTML = note;
        wrap.appendChild(n);
      }
    }
    return wrap;
  }

  function buildStatblock(it) {
    var card = document.createElement('div');
    card.className = 'statblock';

    var blocks = [];
    try {
      var tmp = document.createElement('div');
      tmp.innerHTML = it.txt || '';
      var root = tmp.firstElementChild;
      if (root && root.classList.contains('creature')) blocks = Array.prototype.slice.call(root.children);
      else if (tmp.children.length) blocks = Array.prototype.slice.call(tmp.children);
    } catch (e) { blocks = []; }

    var titleRight = '', subLeft = '', subRight = '';
    for (var b = 0; b < blocks.length; b++) {
      var el0 = blocks[b];
      if (!el0.classList.contains('bg-title')) continue;
      var spans0 = el0.querySelectorAll(':scope > span');
      var texts = [];
      for (var s0 = 0; s0 < spans0.length; s0++) {
        texts.push(inline(spans0[s0].innerHTML).replace(/<[^>]+>/g, '').replace(/\{\{!![^}]*\}\}/g, '').trim());
      }
      if (el0.classList.contains('font-size-h4')) titleRight = texts[1] || '';
      else if (texts.length) { subLeft = texts[0] || ''; subRight = texts[1] || ''; }
    }

    var lvShow = it.lv ? it.lv + '级' : '';
    if (!lvShow) {
      var lm = titleRight.match(/^(\d+)\s*级/);
      if (lm) lvShow = lm[1] + '级';
    }
    var pos = [it.specText, it.roleText].filter(Boolean).join(' ');
    if (!pos && titleRight) pos = titleRight.replace(/^\d+\s*级\s*/, '').trim();

    var head = document.createElement('div');
    head.className = 'sb-head';
    head.innerHTML =
      '<div class="sb-name"><span class="sb-zh">' + esc(it.name) + '</span>' +
      (it.en ? '<span class="sb-en">' + esc(it.en) + '</span>' : '') + '</div>' +
      '<div class="sb-right">' +
      (lvShow ? '<span class="sb-lv">' + esc(lvShow) + '</span>' : '') +
      (pos ? '<span class="sb-pos">' + esc(pos) + '</span>' : '') +
      '</div>';
    card.appendChild(head);

    var typeText = [it.size, it.origin, it.type].filter(Boolean).join(' ') || subLeft;
    var xpText = it.xp ? 'XP ' + it.xp : (subRight || '');
    if (typeText || xpText) {
      var sub = document.createElement('div');
      sub.className = 'sb-sub';
      sub.innerHTML = '<span class="type">' + esc(typeText) + '</span>' +
        (xpText ? '<span class="xp">' + esc(xpText) + '</span>' : '');
      card.appendChild(sub);
    }

    for (var i = 0; i < blocks.length; i++) {
      var el = blocks[i];
      var cls = el.classList;
      if (cls.contains('bg-title')) continue;
      if (cls.contains('bg-flavortext')) {
        var fl = document.createElement('div');
        fl.className = 'flavor';
        fl.innerHTML = inline(el.innerHTML);
        if (fl.textContent.trim()) card.appendChild(fl);
        continue;
      }
      if (cls.contains('bg-category')) {
        var cat = document.createElement('div');
        cat.className = 'sb-cat';
        cat.textContent = el.textContent.trim();
        if (cat.textContent) card.appendChild(cat);
        continue;
      }
      var ability = el.querySelector('.ability');
      if (cls.contains('bg-power') && ability) {
        var sps = ability.querySelectorAll('span');
        var row0 = statRow(sps);
        if (row0) card.appendChild(row0);
        continue;
      }
      if (cls.contains('bg-power')) {
        card.appendChild(powerNode(el));
        continue;
      }
      if (cls.contains('description')) {
        var d = descNode(el.innerHTML);
        if (d.textContent.trim()) card.appendChild(d);
        continue;
      }
      var directSpans = el.querySelectorAll(':scope > span');
      if (directSpans.length) {
        var row = statRow(directSpans);
        if (row) card.appendChild(row);
        continue;
      }
      var naked = inline(el.innerHTML).trim();
      if (naked && el.textContent.trim()) {
        var d2 = document.createElement('div');
        d2.className = 'desc';
        d2.innerHTML = emphasize(naked);
        card.appendChild(d2);
      }
    }

    var foot = document.createElement('div');
    foot.className = 'sb-foot';
    foot.innerHTML = '<span class="from">出处：' + esc(it.src || '未标注') +
      (it.ddi ? ' · DDI 扩展' : ' · 基础库') + '</span>' +
      '<button id="copyBtn" type="button">复制文本</button>';
    card.appendChild(foot);

    return card;
  }

  /* ---------- 状态与筛选 ---------- */

  var state = {
    q: '', tiers: new Set(), spec: new Set(), role: new Set(), size: new Set(), src: new Set(),
    sort: 'lv-asc', limit: 40
  };
  var matched = [];
  var current = -1;
  var recent = [];
  var composing = false;
  var draft = null;

  var SPEC_LABEL = { normal: '普通', elite: '精英', solo: '强者', minion: '杂兵', other: '其他' };
  var SPEC_ORDER = ['normal', 'elite', 'solo', 'minion', 'other'];
  var ROLE_ORDER = ['控制', '护卫', '蛮战', '游击', '远程', '伏兵', 'other'];
  var ROLE_LABEL = { other: '其他' };
  var TIER_ORDER = [['hero', '英雄 1–10'], ['paragon', '典范 11–20'], ['epic', '史诗 21+'], ['none', '无等级']];
  var SORT_LABEL = { 'lv-asc': '等级 · 低 → 高', 'lv-desc': '等级 · 高 → 低', 'name': '按名称', 'source': '按出处' };

  function countBy(key) {
    var m = new Map();
    for (var i = 0; i < DATA.length; i++) {
      var k = DATA[i][key];
      m.set(k, (m.get(k) || 0) + 1);
    }
    return m;
  }
  var CNT = {};

  function sorter(kind) {
    if (kind === 'lv-desc') return function (a, b) { return (b.lv || 999) - (a.lv || 999) || collator.compare(a.name, b.name); };
    if (kind === 'name') return function (a, b) { return collator.compare(a.name, b.name) || a.lv - b.lv; };
    if (kind === 'source') return function (a, b) { return collator.compare(a.src || '', b.src || '') || a.lv - b.lv || collator.compare(a.name, b.name); };
    return function (a, b) { return (a.lv || 999) - (b.lv || 999) || collator.compare(a.name, b.name); };
  }

  function filterItems(st) {
    var qs = String(st.q || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    var out = [];
    for (var i = 0; i < DATA.length; i++) {
      var it = DATA[i];
      if (st.tiers.size && !st.tiers.has(it.tier)) continue;
      if (st.spec.size && !st.spec.has(it.spec)) continue;
      if (st.role.size && !st.role.has(it.role)) continue;
      if (st.size.size && !st.size.has(it.sizeKey)) continue;
      if (st.src.size && !st.src.has(it.src)) continue;
      if (qs.length) {
        var ok = true;
        for (var j = 0; j < qs.length; j++) {
          if (it._h.indexOf(qs[j]) === -1) { ok = false; break; }
        }
        if (!ok) continue;
      }
      out.push(it);
    }
    out.sort(sorter(st.sort));
    return out;
  }

  /* ---------- 列表渲染 ---------- */

  function posText(it) {
    return [it.specText, it.roleText].filter(Boolean).join(' ');
  }

  function recHTML(it) {
    var meta = [it.size, it.origin, it.type].filter(Boolean).join(' · ');
    var sub = [it.src, it.ddi ? 'DDI 扩展' : '基础库', it.xp ? 'XP ' + it.xp : ''].filter(Boolean).join(' · ');
    var pos = posText(it);
    return '<button type="button" class="record spec-' + esc(it.spec) + '" data-i="' + it.i + '">' +
      '<span class="r-top"><strong class="r-name">' + esc(it.name) + '</strong><span class="r-lv">' + (it.lv ? esc(it.lv) + '级' : '') + '</span></span>' +
      '<span class="r-mid"><small class="r-en">' + esc(it.en || '') + '</small><span class="r-pos">' + esc(pos) + '</span></span>' +
      (meta ? '<span class="r-meta">' + esc(meta) + '</span>' : '') +
      '<span class="r-src">' + esc(sub) + '</span>' +
      '</button>';
  }

  function renderBatch(from, to) {
    var buf = [];
    for (var i = from; i < to; i++) buf.push(recHTML(matched[i]));
    return buf.join('');
  }

  function updateMore() {
    var more = $('#more');
    if (state.limit < matched.length) {
      more.hidden = false;
      more.disabled = false;
      more.textContent = '加载更多（还有 ' + (matched.length - state.limit) + ' 条）';
    } else {
      more.hidden = true;
    }
  }

  function activeGroups() {
    var n = 0;
    if (state.tiers.size) n++;
    if (state.spec.size) n++;
    if (state.role.size) n++;
    if (state.size.size) n++;
    if (state.src.size) n++;
    return n;
  }

  function updateActiveUI() {
    var t = state.tiers.size === 0 ? '' : (state.tiers.size === 1 ? Array.from(state.tiers)[0] : null);
    var btns = document.querySelectorAll('#quick button');
    for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('on', btns[i].dataset.tier === t);
    var n = activeGroups();
    var badge = $('#badge');
    badge.hidden = n === 0;
    badge.textContent = n;
    $('#filterBtn').classList.toggle('on', n > 0);
    $('#resetBtn').hidden = !(n > 0 || state.q.trim() || state.sort !== 'lv-asc');
  }

  function draw() {
    matched = filterItems(state);
    var n = matched.length;
    $('#count').textContent = state.q.trim() ? '找到 ' + n + ' 条' : '共 ' + n + ' 条';
    updateActiveUI();
    $('#list').innerHTML = renderBatch(0, Math.min(state.limit, n));
    $('#list').hidden = n === 0;
    $('#empty').hidden = n > 0;
    updateMore();
  }

  function resetAll() {
    var q = $('#q');
    q.value = '';
    state.q = '';
    state.tiers.clear();
    state.spec.clear();
    state.role.clear();
    state.size.clear();
    state.src.clear();
    state.sort = 'lv-asc';
    state.limit = 40;
    $('#qClear').hidden = true;
    draw();
    window.scrollTo(0, 0);
  }

  /* ---------- 详情与底栏 ---------- */

  function toast(msg) {
    var el = $('#toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { el.classList.remove('show'); }, 2000);
  }

  function copyText(text) {
    if (window.AndroidClip && window.AndroidClip.copy) {
      try { window.AndroidClip.copy(text); toast('已复制属性块纯文本'); return; } catch (e) { /* 继续走网页复制 */ }
    }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;font-size:16px';
      ($('#detail') || document.body).appendChild(ta);
      ta.focus();
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) {}
      ta.remove();
      toast(ok ? '已复制属性块纯文本' : '复制失败，请长按文本手动复制');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('已复制属性块纯文本'); }, fallback);
    } else {
      fallback();
    }
  }

  function renderDock() {
    var dock = $('#dock');
    var html = '';
    for (var i = 0; i < recent.length; i++) {
      var idx = recent[i];
      var it = DATA[idx];
      if (!it) continue;
      var sub = [it.lv ? it.lv + '级' : '', posText(it)].filter(Boolean).join(' ');
      html += '<div class="dock-chip' + (idx === current ? ' on' : '') + '" data-i="' + idx + '">' +
        '<button class="dock-open" type="button"><b>' + esc(it.name) + '</b><small>' + esc(sub) + '</small></button>' +
        '<button class="dock-x" type="button" aria-label="移除 ' + esc(it.name) + '">×</button>' +
        '</div>';
    }
    dock.innerHTML = html;
  }

  function pushRecent(idx) {
    var at = recent.indexOf(idx);
    if (at >= 0) recent.splice(at, 1);
    recent.unshift(idx);
    renderDock();
  }

  function removeRecent(idx) {
    var at = recent.indexOf(idx);
    if (at >= 0) {
      recent.splice(at, 1);
      renderDock();
    }
  }

  function openDetail(idx, opts) {
    var it = DATA[idx];
    if (!it) return;
    var wasOpen = current !== -1;
    current = idx;
    $('#detailTitle').textContent = it.name;
    var body = $('#detailBody');
    while (body.firstChild) body.removeChild(body.firstChild);
    body.appendChild(buildStatblock(it));
    var detail = $('#detail');
    detail.hidden = false;
    detail.scrollTop = 0;
    document.body.classList.add('locked');
    pushRecent(idx);
    $('#dock').hidden = false;
    if (!opts || opts.hash !== false) {
      var want = '#m=' + idx;
      if (location.hash !== want) {
        try {
          // 从列表打开时记一条历史，底栏切换怪物只替换当前条，避免「返回」在怪物之间倒退
          if (wasOpen) history.replaceState(null, '', want);
          else location.hash = 'm=' + idx;
        } catch (e) {
          try { location.hash = 'm=' + idx; } catch (e2) {}
        }
      }
    }
  }

  function clearHash() {
    if (!location.hash) return;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {
      try { location.hash = ''; } catch (e2) {}
    }
  }

  function closeDetail() {
    if ($('#detail').hidden) return;
    $('#detail').hidden = true;
    document.body.classList.remove('locked');
    $('#dock').hidden = true;
    current = -1;
    clearHash();
  }

  function syncRoute() {
    var m = location.hash.match(/^#m=(\d+)$/);
    if (m) {
      var idx = parseInt(m[1], 10);
      if (!DATA[idx]) return;
      if (!$('#detail').hidden && current === idx) return;
      openDetail(idx, { hash: false });
    } else if (!$('#detail').hidden) {
      closeDetail();
    }
  }

  /* ---------- 筛选面板 ---------- */

  var sheet, sheetBody, applyBtn;

  function draftCount(st) {
    return filterItems(st).length;
  }

  function secHTML(key, title, rows, open) {
    var count = draft[key].size;
    var labels = '';
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      labels += '<label><input type="checkbox" value="' + esc(r[0]) + '"' + (draft[key].has(r[0]) ? ' checked' : '') +
        '><span>' + esc(r[1]) + '<small>' + r[2] + '</small></span></label>';
    }
    return '<details class="sec" data-key="' + key + '"' + (open ? ' open' : '') + '>' +
      '<summary>' + title + '<small>' + (count ? count + ' 项' : '未筛选') + '</small></summary>' +
      '<div class="opts">' + labels + '</div></details>';
  }

  function srcSecHTML() {
    var count = draft.src.size;
    var labels = '';
    for (var i = 0; i < SOURCES.length; i++) {
      var s = SOURCES[i][0], c = SOURCES[i][1];
      labels += '<label><input type="checkbox" value="' + esc(s) + '"' + (draft.src.has(s) ? ' checked' : '') +
        '><span>' + esc(s) + '<small>' + c + '</small></span></label>';
    }
    return '<details class="sec" data-key="src">' +
      '<summary>出处<small>' + (count ? count + ' 项' : '未筛选') + '</small></summary>' +
      '<input class="src-search" type="search" placeholder="搜索出处名称…" aria-label="搜索出处" autocomplete="off">' +
      '<div class="opts">' + labels + '</div></details>';
  }

  function sortHTML() {
    var opts = '';
    var keys = ['lv-asc', 'lv-desc', 'name', 'source'];
    for (var i = 0; i < keys.length; i++) {
      opts += '<option value="' + keys[i] + '"' + (draft.sort === keys[i] ? ' selected' : '') + '>' + SORT_LABEL[keys[i]] + '</option>';
    }
    return '<div class="sec"><div class="sort-row">' +
      '<div style="font-weight:700;min-height:44px;display:flex;align-items:center">排序</div>' +
      '<select id="sortSel" aria-label="排序方式">' + opts + '</select></div></div>';
  }

  var SIZES = [];

  function sheetHTML() {
    var tierRows = [];
    for (var i = 0; i < TIER_ORDER.length; i++) {
      var k = TIER_ORDER[i][0];
      if (CNT.tiers.has(k)) tierRows.push([k, TIER_ORDER[i][1], CNT.tiers.get(k)]);
    }
    var specRows = [];
    for (var j = 0; j < SPEC_ORDER.length; j++) {
      var sp = SPEC_ORDER[j];
      if (CNT.spec.has(sp)) specRows.push([sp, SPEC_LABEL[sp], CNT.spec.get(sp)]);
    }
    var roleRows = [];
    for (var r = 0; r < ROLE_ORDER.length; r++) {
      var ro = ROLE_ORDER[r];
      if (CNT.role.has(ro)) roleRows.push([ro, ROLE_LABEL[ro] || ro, CNT.role.get(ro)]);
    }
    var sizeRows = [];
    for (var z = 0; z < SIZES.length; z++) {
      sizeRows.push([SIZES[z], SIZES[z], CNT.size.get(SIZES[z])]);
    }
    return secHTML('tiers', '等级段', tierRows, true) +
      secHTML('spec', '定位', specRows, true) +
      secHTML('role', '职位', roleRows, false) +
      secHTML('size', '体型', sizeRows, false) +
      srcSecHTML() +
      sortHTML();
  }

  function updateApply() {
    var n = draftCount({ tiers: draft.tiers, spec: draft.spec, role: draft.role, size: draft.size, src: draft.src, sort: draft.sort, q: state.q });
    applyBtn.textContent = '查看结果（' + n + ' 条）';
  }

  function renderSheet() {
    sheetBody.innerHTML = sheetHTML();
    updateApply();
  }

  function openSheet() {
    draft = {
      tiers: new Set(state.tiers), spec: new Set(state.spec), role: new Set(state.role),
      size: new Set(state.size), src: new Set(state.src), sort: state.sort
    };
    renderSheet();
    sheetBody.scrollTop = 0;
    sheet.showModal();
  }

  var SOURCES = [];

  /* ---------- 初始化 ---------- */

  function init() {
    var heroSub = $('#heroSub');
    if (!DATA.length) {
      heroSub.textContent = '4E 怪物库';
      $('#count').textContent = '共 0 条';
      $('#empty').hidden = false;
      $('#empty').innerHTML = '没有找到怪物数据<br>请确认 data.js 与页面放在同一目录';
      return;
    }

    heroSub.textContent = '4E 怪物库 · 共 ' + DATA.length + ' 只';
    for (var i = 0; i < DATA.length; i++) {
      var it = DATA[i];
      it.i = i;
      it._h = [it.name, it.en, it.src, it.type, it.size, it.origin, it.roleText, it.specText, it.xp]
        .join(' ').toLowerCase();
    }

    CNT.tiers = countBy('tier');
    CNT.spec = countBy('spec');
    CNT.role = countBy('role');
    CNT.size = countBy('sizeKey');
    CNT.src = countBy('src');

    var predefined = ['超小型', '小型', '中型', '大型', '超大型', '巨型', '超巨型', '未标注'];
    SIZES = [];
    for (var p = 0; p < predefined.length; p++) if (CNT.size.has(predefined[p])) SIZES.push(predefined[p]);
    CNT.size.forEach(function (v, k) { if (SIZES.indexOf(k) === -1) SIZES.push(k); });

    SOURCES = Array.from(CNT.src.entries()).sort(function (a, b) {
      return b[1] - a[1] || collator.compare(a[0], b[0]);
    });

    var q = $('#q');
    var timer;
    function queueDraw() {
      clearTimeout(timer);
      timer = setTimeout(function () {
        state.q = q.value;
        state.limit = 40;
        draw();
      }, 140);
    }
    q.addEventListener('input', function () {
      $('#qClear').hidden = !q.value;
      if (composing) return;
      queueDraw();
    });
    q.addEventListener('compositionstart', function () { composing = true; });
    q.addEventListener('compositionend', function () { composing = false; queueDraw(); });
    $('#qClear').addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      q.value = '';
      state.q = '';
      state.limit = 40;
      $('#qClear').hidden = true;
      draw();
      q.focus();
    });

    $('#quick').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-tier]');
      if (!b) return;
      var tier = b.dataset.tier;
      state.tiers = tier ? new Set([tier]) : new Set();
      state.limit = 40;
      draw();
      window.scrollTo(0, 0);
    });

    $('#list').addEventListener('click', function (e) {
      var b = e.target.closest('.record');
      if (b) openDetail(parseInt(b.dataset.i, 10));
    });

    $('#more').addEventListener('click', function () {
      state.limit += 40;
      var from = $('#list').children.length;
      var to = Math.min(state.limit, matched.length);
      if (from < to) $('#list').insertAdjacentHTML('beforeend', renderBatch(from, to));
      updateMore();
    });

    $('#resetBtn').addEventListener('click', resetAll);
    $('#emptyReset').addEventListener('click', resetAll);

    $('#filterBtn').addEventListener('click', openSheet);
    sheet = $('#filterSheet');
    sheetBody = $('#sheetBody');
    applyBtn = $('#applyFilters');
    $('#closeFilters').addEventListener('click', function () { sheet.close(); });
    sheet.addEventListener('click', function (e) { if (e.target === sheet) sheet.close(); });

    sheetBody.addEventListener('change', function (e) {
      var t = e.target;
      if (t.id === 'sortSel') { draft.sort = t.value; return; }
      if (t.type !== 'checkbox') return;
      var sec = t.closest('.sec');
      if (!sec) return;
      var key = sec.dataset.key;
      if (!draft[key]) return;
      if (t.checked) draft[key].add(t.value); else draft[key].delete(t.value);
      var small = sec.querySelector('summary small');
      if (small) small.textContent = draft[key].size ? draft[key].size + ' 项' : '未筛选';
      updateApply();
    });

    sheetBody.addEventListener('input', function (e) {
      var t = e.target;
      if (!t.classList || !t.classList.contains('src-search')) return;
      var qs = t.value.trim().toLowerCase();
      var opts = t.parentElement.querySelectorAll('.opts label');
      for (var i = 0; i < opts.length; i++) {
        opts[i].hidden = !!qs && opts[i].textContent.toLowerCase().indexOf(qs) === -1;
      }
    });

    $('#clearFilters').addEventListener('click', function () {
      draft.tiers.clear();
      draft.spec.clear();
      draft.role.clear();
      draft.size.clear();
      draft.src.clear();
      draft.sort = 'lv-asc';
      renderSheet();
    });

    applyBtn.addEventListener('click', function () {
      state.tiers = new Set(draft.tiers);
      state.spec = new Set(draft.spec);
      state.role = new Set(draft.role);
      state.size = new Set(draft.size);
      state.src = new Set(draft.src);
      state.sort = draft.sort;
      state.limit = 40;
      sheet.close();
      draw();
      window.scrollTo(0, 0);
    });

    $('#back').addEventListener('click', closeDetail);
    $('#topHome').addEventListener('click', closeDetail);

    $('#dock').addEventListener('click', function (e) {
      var chip = e.target.closest('.dock-chip');
      if (!chip) return;
      var idx = parseInt(chip.dataset.i, 10);
      if (e.target.closest('.dock-x')) { removeRecent(idx); return; }
      if (idx !== current) openDetail(idx);
    });

    $('#detailBody').addEventListener('click', function (e) {
      if (e.target.closest('#copyBtn')) {
        var card = $('#detailBody .statblock');
        if (card) copyText(card.innerText.replace(/\n{3,}/g, '\n\n').trim());
      }
    });

    window.addEventListener('hashchange', syncRoute);

    window.__handleBack = function () {
      if (sheet && sheet.open) { sheet.close(); return true; }
      if (!$('#detail').hidden) { closeDetail(); return true; }
      return false;
    };
    // 供构建自检脚本调用
    window.__mwBuild = buildStatblock;

    draw();
    syncRoute();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
