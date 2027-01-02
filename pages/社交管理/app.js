(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const bridge = window.AstrBotPluginView || window.AstrBotPluginPage;
  const tabs = document.querySelectorAll('[data-tab]');
  const kinds = document.querySelectorAll('[data-kind]');
  const chips = document.querySelectorAll('[data-status-chip]');

  const state = {
    tab: 'overview', kind: 'friends', page: 1, query: '', statusFilter: '',
    bots: [], contacts: [], requestTotal: null, historyEnabled: true,
    handlingMode: null, retentionDays: null,
  };
  const pageSize = 20;
  const modes = { auto_accept: '自动同意', auto_reject: '自动拒绝', llm_chat: '模型判断' };
  const modeDescriptions = { auto_accept: '自动同意全部申请', auto_reject: '自动拒绝全部申请', llm_chat: '由模型判断' };
  const decisions = { APPROVE: '同意', REJECT: '拒绝' };
  const ICONS = {
    check: 'M5 12l5 5L20 7',
    spark: 'M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2zM19 3v4m2-2h-4',
    alert: 'M12 3L2.5 20h19zM12 9v5m0 3v.2',
    clock: 'M12 7.5V12l3 2',
    shield: 'M12 3L4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6zm-3 9l2 2 4-4',
    box: 'M21 8L12 3 3 8v8l9 5 9-5zM3 8l9 5 9-5M12 13v8',
    group: 'M3 4h18v13H3zM7 21h10M8 9h8m-8 4h5',
    user: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M5 21v-1a7 6 0 0 1 14 0v1',
    close: 'M6 6l12 12M18 6 6 18',
    copy: 'M9 9h11v11H9zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1',
    refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6',
    sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2m0 16v2M4.9 4.9l1.4 1.4m11.4 11.4 1.4 1.4M2 12h2m16 0h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
    moon: 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z',
  };

  function icon(path, cls = '') {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    if (cls) svg.setAttribute('class', cls);
    const shape = document.createElementNS(svg.namespaceURI, 'path');
    shape.setAttribute('d', path);
    svg.append(shape);
    return svg;
  }

  function node(tag, text, cls) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }

  function button(label, action, cls = 'btn') {
    const el = node('button', null, cls);
    el.type = 'button';
    if (label) el.append(label);
    if (action) el.onclick = action;
    return el;
  }

  const statusText = row => row.status === 'SUCCESS' ? (decisions[row.decision] ? '已' + decisions[row.decision] : '已完成')
    : row.status === 'FAILED' ? '执行失败' : '未完成';

  function time(seconds, precise = false) {
    if (!seconds) return '—';
    return new Date(seconds * 1000).toLocaleString('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      hour12: false, second: precise ? '2-digit' : undefined,
    });
  }

  function timeParts(seconds) {
    if (!seconds) return { main: '—', sub: '' };
    const d = new Date(seconds * 1000);
    const now = new Date();
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const thatDay = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const diffDays = Math.round((dayStart - thatDay) / 86400000);
    const hm = d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    if (diffDays === 0) return { main: hm, sub: '今天' };
    if (diffDays === 1) return { main: hm, sub: '昨天' };
    const md = (d.getMonth() + 1).toString().padStart(2, '0') + '/' + d.getDate().toString().padStart(2, '0');
    return { main: md, sub: d.getFullYear() === now.getFullYear() ? hm : String(d.getFullYear()) };
  }

  let toastTimer;
  function toast(message) {
    const root = $('toast-root');
    const box = node('div', null, 'toast');
    box.append(icon(ICONS.check), node('span', message));
    root.replaceChildren(box);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => root.replaceChildren(), 2800);
  }

  // ---------------- Theme ----------------
  const themeMedia = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  let bridgeTheme = null;
  let manualTheme = null;

  function applyTheme(name) {
    const dark = name === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.documentElement.style.colorScheme = dark ? 'dark' : 'light';
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) meta.setAttribute('content', dark ? 'dark' : 'light');
    const btn = $('theme-toggle');
    btn.replaceChildren(icon(dark ? ICONS.sun : ICONS.moon));
    btn.title = dark ? '切换为浅色主题' : '切换为深色主题';
    btn.setAttribute('aria-label', btn.title);
  }

  function initTheme() {
    if (bridge && typeof bridge.onContext === 'function') {
      bridge.onContext(ctx => {
        if (ctx && typeof ctx.isDark === 'boolean') {
          bridgeTheme = ctx.isDark ? 'dark' : 'light';
          applyTheme(bridgeTheme);
          manualTheme = null;
        }
      });
    } else if (themeMedia) {
      bridgeTheme = themeMedia.matches ? 'dark' : 'light';
      applyTheme(bridgeTheme);
      themeMedia.addEventListener?.('change', e => {
        bridgeTheme = e.matches ? 'dark' : 'light';
        if (!manualTheme) applyTheme(bridgeTheme);
      });
    }
    const initial = document.documentElement.dataset.theme ||
      (themeMedia && themeMedia.matches ? 'dark' : 'light');
    applyTheme(initial === 'dark' ? 'dark' : 'light');
    $('theme-toggle').onclick = () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      manualTheme = next;
      applyTheme(next);
    };
  }

  // ---------------- Unified status slot (① global/account states) ----------------
  function renderStatusSlot() {
    const slot = $('status-slot');
    slot.replaceChildren();
    if (state.tab === 'settings') return;
    const bot = currentBot();
    if (bot && !bot.online) {
      const box = node('div', null, 'banner warn');
      const left = node('div', null, 'banner-left');
      left.append(icon(ICONS.alert));
      const text = node('div');
      const b = node('b', '当前 Bot 已离线（' + bot.self_id + '）');
      text.append(b, node('span', state.tab === 'contacts'
        ? '好友与群聊列表需在线拉取，连接恢复后即可查看。'
        : '以下展示本地已保存的历史申请记录，历史数据不受影响。'));
      left.append(text);
      box.append(left, button('重新连接', refresh, 'btn sm'));
      slot.append(box);
      return;
    }
    if (!state.historyEnabled && (state.tab === 'overview' || state.tab === 'requests')) {
      const box = node('div', null, 'banner info');
      const left = node('div', null, 'banner-left');
      left.append(icon(ICONS.shield));
      const text = node('div');
      text.append(node('b', '申请记录功能已关闭'), node('span', '新申请暂不写入历史统计，已有数据仍保留。'));
      left.append(text);
      box.append(left, button('前往开启', () => {
        openSettings({ section: 'request_history' });
      }, 'btn sm'));
      slot.append(box);
    }
  }

  // ---------------- Inline error / empty / skeleton (② request load failure) ----------------
  function showInlineError(container, error, retry, opts = {}) {
    const box = node('div', null, 'inline-error');
    box.setAttribute('role', 'alert');
    const ic = node('div', null, 'ie-icon');
    ic.append(icon(ICONS.alert));
    const title = node('div', opts.title || '暂时无法加载数据', 'ie-title');
    const desc = node('div', error?.message || String(error || '网络或服务异常'), 'ie-desc');
    box.append(ic, title, desc);
    if (opts.detail) box.append(node('div', opts.detail, 'ie-detail'));
    if (retry) box.append(button('重新加载', retry, 'btn primary'));
    container.replaceChildren(box);
  }

  function showEmpty(container, opts) {
    const box = node('div', null, 'empty-box');
    const art = node('div', null, 'empty-art');
    art.append(icon(opts.icon || ICONS.box));
    box.append(art, node('div', opts.title, 'empty-t'), node('div', opts.desc, 'empty-d'));
    if (opts.actionLabel && opts.onAction) box.append(button(opts.actionLabel, opts.onAction, 'btn'));
    container.replaceChildren(box);
  }

  function showSkeleton(container, rows = 4) {
    const list = [];
    for (let i = 0; i < rows; i++) {
      const row = node('div', null, 'sk-row');
      const c1 = node('div');
      const l1 = node('div', null, 'sk l1');
      const l2 = node('div', null, 'sk l2');
      c1.append(l1, l2);
      const c2 = node('div', null, 'sk-col');
      c2.style.flex = '1';
      c2.style.marginLeft = '10px';
      c2.append(node('div', null, 'sk m1'), node('div', null, 'sk m2'));
      row.append(node('div', null, 'sk ava-sk'), c1, c2, node('div', null, 'sk p1'));
      list.push(row);
    }
    container.replaceChildren(...list);
  }

  // ---------------- Bridge API ----------------
  async function call(method, path, params) {
    if (!bridge) throw new Error('请从 AstrBot 管理面板打开本页。');
    let timer;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(method === 'apiPost'
          ? '未收到保存结果，请重新加载配置进行核对。' : '连接超时（22 秒未响应），请检查 AstrBot 服务。')), 22000);
      });
      const response = await Promise.race([bridge[method](path, params), timeout]);
      if (!response || typeof response !== 'object' || response.status === 'error') {
        throw new Error(response?.message || '接口不可用，请确认 AstrBot 版本和插件状态。');
      }
      return response;
    } catch (error) {
      if (/未找到该路由|route not found/i.test(error.message)) {
        throw new Error('面板接口不可用。社交管理需要 AstrBot 4.26.0 或更高版本，已升级请重载插件。');
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  const get = (path, params = {}) => call('apiGet', path, params);
  const post = (path, body) => call('apiPost', path, body);

  function currentBot() {
    return state.bots[$('bot').selectedIndex] || null;
  }

  // ---------------- Badges, avatars & rows ----------------
  function makeBadge(row) {
    if (row.status === 'FAILED') {
      const b = node('span', null, 'badge-st st-fail');
      b.append(node('span', null, 'st-dot'), document.createTextNode('执行失败'));
      return b;
    }
    if (row.status !== 'SUCCESS') {
      const b = node('span', null, 'badge-st st-wait');
      b.append(node('span', null, 'st-dot'), document.createTextNode('未完成'));
      return b;
    }
    if (row.decision === 'APPROVE') {
      const b = node('span', null, 'badge-st st-ok');
      b.append(icon(ICONS.check, 'st-ico'), document.createTextNode('已同意'));
      return b;
    }
    if (row.decision === 'REJECT') {
      const b = node('span', null, 'badge-st st-no');
      b.append(node('span', null, 'st-dot'), document.createTextNode('已拒绝'));
      return b;
    }
    return node('span', statusText(row), 'badge-st st-no');
  }

  function avatarNode(text, id, group = false) {
    const s = String(id || text || '?');
    const sum = Array.from(s).reduce((a, ch) => (a * 31 + ch.codePointAt(0)) >>> 0, 7);
    const palette = [
      ['#e3f4ef', '#15705a'], ['#fdece8', '#b4472c'], ['#e5eefc', '#2b5cb8'],
      ['#f1ebfc', '#6a3fc0'], ['#fbf1d9', '#946611'], ['#fce7f3', '#9d2463'],
      ['rgba(45,212,191,.18)', '#5eead4'], ['rgba(248,113,113,.18)', '#fca5a5'], ['rgba(96,165,250,.18)', '#93c5fd'],
      ['rgba(167,139,250,.18)', '#c4b5fd'], ['rgba(251,191,36,.18)', '#fcd34d'], ['rgba(244,114,182,.18)', '#f9a8d4'],
    ];
    const idx = sum % 6;
    const darkIdx = 6 + (sum % 6);
    const av = node('span', group ? '' : s.slice(0, 2), 'ava');
    av.dataset.bgLight = palette[idx][0];
    av.dataset.fgLight = palette[idx][1];
    av.dataset.bgDark = palette[darkIdx][0];
    av.dataset.fgDark = palette[darkIdx][1];
    applyAvatarTheme(av);
    if (group) {
      av.append(icon(ICONS.group));
      av.style.borderRadius = '10px';
    }
    return av;
  }

  function applyAvatarTheme(scope) {
    (scope || document).querySelectorAll('.ava[data-bg-light]').forEach(el => {
      const dark = document.documentElement.dataset.theme === 'dark';
      el.style.setProperty('--avatar-bg', dark ? el.dataset.bgDark : el.dataset.bgLight);
      el.style.setProperty('--avatar-fg', dark ? el.dataset.fgDark : el.dataset.fgLight);
    });
  }

  function requestRow(row, bot) {
    const item = button(null, () => requestDetails(row, bot), 'lrow');
    const who = node('div', null, 'who');
    const whoText = node('div');
    whoText.style.minWidth = '0';
    const qq = row.user_id || row.user_uid || '未知账号';
    whoText.append(node('div', qq, 'qq'));
    if (row.ordinal > 1) {
      whoText.append(node('span', '第 ' + row.ordinal + ' 次申请', 'ord repeat'));
    } else {
      whoText.append(node('div', '首次申请', 'ord'));
    }
    who.append(avatarNode('', qq, false), whoText);

    const msgCol = node('div', null, 'msg-col');
    msgCol.append(node('div', row.comment || '未填写验证留言', 'msg' + (row.comment ? '' : ' empty')));
    const fail = row.status === 'FAILED';
    const reasonText = fail
      ? (row.reason ? '失败原因：' + row.reason : '执行失败，未返回具体原因')
      : row.status !== 'SUCCESS' ? '申请正在处理中，尚未完成'
        : row.reason || (modes[row.handling_mode] ? modes[row.handling_mode] + ' · 未记录理由' : '未记录理由');
    const reasonLine = node('div', null, 'reason' + (fail ? ' fail-reason' : ''));
    reasonLine.title = row.reason || reasonText;
    reasonLine.append(icon(fail ? ICONS.alert : ICONS.spark), node('span', reasonText));
    msgCol.append(reasonLine);

    const tp = timeParts(row.request_time);
    const timeCol = node('div', null, 'time-col');
    timeCol.append(document.createTextNode(tp.main), node('small', tp.sub));

    const stCol = node('div', null, 'st-col');
    const chev = icon('M9 5l7 7-7 7', 'chev');
    stCol.append(makeBadge(row), chev);
    item.append(who, msgCol, timeCol, stCol);
    return item;
  }

  function listHeader(titles, cls = '') {
    const h = node('div', null, 'lhead ' + cls);
    titles.forEach(t => h.append(node('span', t)));
    return h;
  }

  // ---------------- Details dialog ----------------
  function openDialog({ avatarText, avatarId, subtitle, badgeNode, chipsList, quote, aiBox, metaPairs, footButtons, group = false }) {
    const dlg = $('detail');
    const wrap = node('div', null, 'dlg-sheet');
    const head = node('div', null, 'dlg-head');
    const av = avatarNode(avatarText, avatarId, group);
    const who = node('div', null, 'dlg-who');
    who.append(node('h3', avatarText || '未知', ), node('p', subtitle || ''));
    const status = node('div', null, 'dlg-status');
    if (badgeNode) status.append(badgeNode);
    const close = button(icon(ICONS.close), () => dlg.close(), 'dlg-close');
    close.setAttribute('aria-label', '关闭详情');
    head.append(av, who, status, close);

    const body = node('div', null, 'dlg-body');
    if (chipsList && chipsList.length) {
      const c = node('div', null, 'chips');
      chipsList.forEach(chip => c.append(chip));
      body.append(c);
    }
    if (quote) body.append(quote);
    if (aiBox) body.append(aiBox);
    if (metaPairs && metaPairs.length) {
      const grid = node('div', null, 'meta-grid');
      metaPairs.forEach(([k, v]) => {
        const cell = node('div');
        cell.append(node('div', k, 'k'), node('div', v === '' || v == null ? '—' : v, 'v'));
        grid.append(cell);
      });
      body.append(grid);
    }

    const foot = node('div', null, 'dlg-foot');
    (footButtons || []).forEach(b => foot.append(b));
    wrap.append(head, body, foot);
    dlg.replaceChildren(wrap);
    dlg.onclose = () => applyAvatarTheme();
    if (!dlg.open) dlg.showModal();
    applyAvatarTheme(dlg);
    dlg.scrollTop = 0;
    dlg.querySelector('.dlg-sheet').scrollTop = 0;
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(String(text));
      } else {
        const ta = node('textarea');
        ta.value = String(text);
        document.body.append(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      toast('已复制：' + text);
    } catch {
      toast('复制失败，请手动长按复制');
    }
  }

  function requestDetails(row, bot) {
    const qq = row.user_id || row.user_uid || '';
    const fail = row.status === 'FAILED';
    const modeName = modes[row.handling_mode] || row.handling_mode || '未知方式';
    const chipsList = [
      node('span', '记录 #' + row.id, 'chip'),
      node('span', row.ordinal > 1 ? '第 ' + row.ordinal + ' 次申请' : '首次申请', 'chip' + (row.ordinal > 1 ? ' warn' : '')),
    ];
    const modeChip = node('span', modeName, 'chip acc');
    modeChip.prepend(icon(row.handling_mode === 'llm_chat' ? ICONS.spark : ICONS.clock));
    chipsList.push(modeChip);

    const quote = node('div');
    quote.append(node('p', '验证留言', 'field-label'),
      node('div', row.comment || '对方没有填写验证留言', 'quote-box' + (row.comment ? '' : ' empty')));

    let durationText = '';
    if (row.processed_at && row.request_time && row.processed_at >= row.request_time) {
      const diff = (row.processed_at - row.request_time);
      if (diff < 3600) durationText = ' · 耗时 ' + diff.toFixed(1) + 's';
    }
    const aiBox = node('div', null, 'ai-box' + (fail ? ' is-fail' : ''));
    const aiTitle = node('div', null, 'ai-title');
    const leftTitle = node('span');
    leftTitle.append(icon(fail ? ICONS.alert : ICONS.spark),
      document.createTextNode(fail ? '执行失败详情' : row.handling_mode === 'llm_chat' ? 'AI 判断理由' : '处理说明'));
    aiTitle.append(leftTitle, node('span', modeName + durationText, 'ai-meta'));
    const reasonVal = row.reason || (fail ? '协议端未返回具体原因，请检查 AstrBot 日志或 OneBot 连接。'
      : row.status !== 'SUCCESS' ? '申请仍在处理中，尚未产生判定理由。' : '本次处理未记录理由。');
    aiBox.append(aiTitle, node('p', reasonVal));

    const foot = [];
    if (qq) {
      const copyBtn = button('复制 QQ', () => copyText(qq), 'btn');
      copyBtn.prepend(icon(ICONS.copy));
      foot.push(copyBtn);
    }
    const footRight = node('div');
    footRight.style.display = 'flex';
    footRight.style.gap = '8px';
    footRight.style.marginLeft = 'auto';
    if (qq) {
      const histBtn = button('查看该账号的申请', () => {
        $('detail').close();
        showRequests(qq);
      }, 'btn primary');
      histBtn.append(icon('M9 5l7 7-7 7'));
      footRight.append(histBtn);
    }
    foot.push(footRight);

    openDialog({
      avatarText: qq || '未',
      avatarId: qq,
      subtitle: 'QQ 好友申请 · 来自 ' + (bot?.platform_id || 'aiocqhttp'),
      badgeNode: makeBadge(row),
      chipsList, quote, aiBox,
      metaPairs: [
        ['申请时间', time(row.request_time, true)],
        ['处理完成时间', time(row.processed_at, true)],
        ['UID', row.user_uid || '—'],
        ['处理结果', statusText(row)],
      ],
      footButtons: foot,
    });
  }

  function contactDetails(fields, identity, group = false) {
    const title = fields[group ? '群名称' : '昵称'] || '未命名';
    const numId = fields[group ? '群号' : 'QQ 号'] || '';
    const chipsList = [node('span', (group ? '群号: ' : 'QQ: ') + numId, 'chip')];
    const remark = group ? fields['群备注'] : fields['好友备注'];
    if (remark) chipsList.push(node('span', '备注：' + remark, 'chip acc'));

    const gridPairs = group
      ? [['群名称', fields['群名称']], ['群号', numId], ['群备注', fields['群备注']], ['群人数', fields['群人数']]]
      : [['QQ 号', numId], ['好友备注', fields['好友备注']]];

    const foot = [];
    if (numId) {
      const cp = button(group ? '复制群号' : '复制 QQ', () => copyText(numId), 'btn');
      cp.prepend(icon(ICONS.copy));
      foot.push(cp);
    }
    const right = node('div');
    right.style.marginLeft = 'auto';
    if (!group && identity) {
      const hb = button('查看该号申请记录', () => {
        $('detail').close();
        showRequests(String(identity));
      }, 'btn primary');
      hb.append(icon('M9 5l7 7-7 7'));
      right.append(hb);
    } else {
      right.append(button('知道了', () => $('detail').close(), 'btn primary'));
    }
    foot.push(right);

    const badge = node('span', group ? '群聊' : '好友', 'badge-st st-ok');
    openDialog({
      avatarText: title,
      avatarId: numId || title,
      subtitle: group ? '群聊资料 · 仅支持查看' : '好友资料卡 · 当前 Bot 的好友',
      badgeNode: badge,
      chipsList,
      metaPairs: gridPairs,
      footButtons: foot,
      group,
    });
  }

  // ---------------- Overview ----------------
  function overviewPage(data, mode) {
    state.historyEnabled = data.enabled !== false;
    state.requestTotal = data.total || 0;
    state.handlingMode = mode || state.handlingMode;
    const navCnt = $('nav-request-count');
    if (state.requestTotal > 0) {
      navCnt.textContent = state.requestTotal > 999 ? '999+' : String(state.requestTotal);
      navCnt.hidden = false;
    } else navCnt.hidden = true;
    renderStatusSlot();

    const root = $('overview');
    if (!data.enabled) {
      // History disabled banner is in status slot; keep panel explaining empty stats
      const panel = node('div', null, 'panel');
      showEmpty(panel, {
        icon: ICONS.shield,
        title: '申请记录功能未开启',
        desc: '开启后才会统计并展示好友申请历史，可在「历史记录」设置中启用。',
        actionLabel: '前往设置开启',
        onAction: () => openSettings({ section: 'request_history' }),
      });
      root.replaceChildren(panel);
      return;
    }

    const head = node('div', null, 'page-head');
    const headLeft = node('div');
    headLeft.append(node('h1', '概览'), node('p', '掌握 Bot 的社交动态与自动审批情况', 'page-sub'));
    const modeKey = state.handlingMode || 'llm_chat';
    const modePill = node('button', null, 'mode-pill');
    modePill.type = 'button';
    modePill.onclick = () => openSettings({ section: '' });
    modePill.append(node('span', modeKey === 'llm_chat' ? '审批中' : '固定规则', 'tag'),
      icon(ICONS.spark), node('span', modeDescriptions[modeKey] || '审批规则'));
    head.append(headLeft, modePill, node('span', modes[modeKey] || '审批中', 'm-mode-tag'));

    const totalDone = (data.approved || 0) + (data.rejected || 0) + (data.failed || 0);
    const pct = v => totalDone > 0 ? Math.round(v / totalDone * 1000) / 10 + '%' : '0%';
    const jumpStatus = s => () => {
      $('status').value = s;
      state.statusFilter = s;
      syncFilterUI();
      showRequests('', true);
    };
    const kpis = node('div', null, 'kpis');
    const cards = [
      ['hero', '今日申请', data.today, '较昨日不可考 · 实时统计', 'M4 5h16v15H4zM8 3v4m8-4v4M4 10h16', () => showRequests()],
      ['ok', '累计同意', data.approved, '通过率 ' + pct(data.approved || 0), ICONS.check, jumpStatus('APPROVE')],
      ['no', '累计拒绝', data.rejected, '占比 ' + pct(data.rejected || 0), ICONS.shield, jumpStatus('REJECT')],
      ['fail', '执行失败', data.failed, '点击筛选异常 ›', ICONS.alert, jumpStatus('FAILED')],
    ];
    for (const [cls, label, val, footText, path, fn] of cards) {
      const card = node('button', null, 'kpi ' + cls);
      card.type = 'button';
      card.onclick = fn;
      const top = node('div', null, 'kpi-top');
      const ic = node('span', null, 'kpi-ico');
      ic.append(icon(path));
      top.append(node('span', label), ic);
      card.append(top, node('div', String(val ?? 0), 'kpi-val'));
      const foot = node('div', null, 'kpi-foot');
      if (cls === 'fail') foot.append(node('span', footText, 'link-danger'));
      else foot.append(node('span', cls === 'hero' ? '今日新增申请' : footText));
      card.append(foot);
      if (cls === 'ok' || cls === 'no') {
        const bar = node('div', null, 'mini-bar');
        const i = node('i');
        i.style.width = pct(val || 0);
        i.style.background = cls === 'ok' ? '#22c55e' : '#94a3b8';
        bar.append(i);
        card.append(bar);
      }
      kpis.append(card);
    }

    const block = node('div', null, 'panel');
    const pHead = node('div', null, 'panel-head');
    pHead.append(node('h2', '最近申请', 'panel-title'));
    const right = node('div', null, 'panel-head-right');
    if (totalDone > 0) {
      const dist = node('div', null, 'dist');
      const bar = node('div', null, 'dist-bar');
      const colors = ['#22c55e', '#94a3b8', '#ef4444'];
      [data.approved || 0, data.rejected || 0, data.failed || 0].forEach((v, i) => {
        const seg = node('i');
        seg.style.width = (v / totalDone * 100) + '%';
        seg.style.background = colors[i];
        bar.append(seg);
      });
      dist.append(node('span', '保留期分布'), bar, node('span', pct(data.approved || 0) + ' 通过'));
      right.append(dist);
    }
    const viewAll = node('button', '查看全部 ' + state.requestTotal + ' 条', 'text-btn');
    viewAll.type = 'button';
    viewAll.onclick = () => showRequests();
    viewAll.append(icon('M9 5l7 7-7 7'));
    right.append(viewAll);
    pHead.append(right);
    block.append(pHead);

    if (data.items && data.items.length) {
      block.append(listHeader(['申请人', '验证留言 / 判断理由', '申请时间', '处理结果']));
      const bot = currentBot();
      data.items.forEach(row => block.append(requestRow(row, bot)));
    } else {
      const emptyInner = node('div', null, 'empty-box');
      emptyInner.append(node('div', '该账号在保留期内还没有好友申请记录。', 'empty-d'));
      block.append(emptyInner);
    }
    root.replaceChildren(head, kpis, block);
  }

  // ---------------- Pagination & Contacts ----------------
  function pagination(parent, total, render) {
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const bar = node('div', null, 'pager');
    const controls = node('div', null, 'pager-ctrl');
    function change(delta) {
      state.page += delta;
      render();
      window.scrollTo(0, 0);
    }
    const prev = button('上一页', () => change(-1), 'btn sm');
    const next = button('下一页', () => change(1), 'btn sm');
    prev.disabled = state.page <= 1;
    next.disabled = state.page >= pages;
    controls.append(prev, node('span', state.page + ' / ' + pages, 'page-num'), next);
    bar.append(node('span', '共 ' + total + ' 条'), controls);
    parent.append(bar);
  }

  function contactList() {
    const box = $('contacts-list');
    const friends = state.kind === 'friends';
    const q = $('contact-search').value.trim().toLowerCase();
    const filtered = state.contacts.filter(row => {
      const fields = friends ? [row.user_id, row.nickname, row.remark]
        : [row.group_id, row.group_name, row.group_remark];
      return fields.some(value => String(value ?? '').toLowerCase().includes(q));
    });
    box.replaceChildren();
    if (!filtered.length) {
      showEmpty(box, q ? {
        icon: ICONS.clock,
        title: '未找到匹配的' + (friends ? '好友' : '群聊'),
        desc: '没有找到与当前关键词匹配的' + (friends ? '昵称、QQ 号或备注' : '群名称或群号') + '。',
        actionLabel: '清空搜索条件',
        onAction: () => { $('contact-search').value = ''; state.page = 1; contactList(); },
      } : {
        title: friends ? '好友列表为空' : '群聊列表为空',
        desc: '当前 Bot 暂无可展示的' + (friends ? '好友' : '已加入群聊') + '。',
      });
      return;
    }
    const head = node('div', null, 'lhead c-lhead');
    (friends ? ['好友昵称', 'QQ 号', '好友备注', '操作'] : ['群名称', '群号', '群备注', '成员人数'])
      .forEach(t => head.append(node('span', t)));
    box.append(head);

    if (state.page > Math.ceil(filtered.length / pageSize)) state.page = 1;
    const start = (state.page - 1) * pageSize;
    for (const row of filtered.slice(start, start + pageSize)) {
      const name = friends ? row.nickname : row.group_name;
      const id = friends ? row.user_id : row.group_id;
      const count = row.member_count == null ? '—' : row.member_count + (row.max_member_count ? ' / ' + row.max_member_count : '');
      const fields = friends ? { '昵称': name, 'QQ 号': id, '好友备注': row.remark }
        : { '群名称': name, '群号': id, '群备注': row.group_remark, '群人数': count };
      const item = button(null, () => contactDetails(fields, friends && id, !friends), 'c-lrow');
      const who = node('div', null, 'who');
      const wt = node('div');
      wt.style.minWidth = '0';
      wt.append(node('div', name || '未命名', 'c-name'), node('div', groupSub(row, friends), 'c-sub'));
      who.append(avatarNode(name, id, !friends), wt);

      const idCell = node('div', id, 'c-id');
      const rmCell = node('div', null, 'c-remark-cell');
      const remarkVal = friends ? row.remark : row.group_remark;
      rmCell.append(remarkVal ? node('span', remarkVal, 'remark-chip') : node('span', friends ? '暂无备注' : '—', 'remark-none'));

      item.append(who, idCell, rmCell);
      if (friends) {
        const act = node('div', null, 'c-action-cell');
        const link = node('span', '申请记录 ›', 'text-btn');
        act.append(link);
        item.append(act);
      } else {
        const cnt = node('div', null, 'count-pill');
        cnt.append(document.createTextNode(row.member_count == null ? '—' : String(row.member_count) + ' '));
        if (row.max_member_count) cnt.append(node('small', '/ ' + row.max_member_count + ' 人'));
        item.append(cnt);
      }
      box.append(item);
    }
    const bar = node('div', null, 'pager');
    bar.append(node('span', '共 ' + filtered.length + ' 个' + (friends ? '好友' : '群聊') + ' · 每页 ' + pageSize + ' 个'));
    const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
    if (pages > 1) {
      const controls = node('div', null, 'pager-ctrl');
      const prev = button('上一页', () => { state.page--; contactList(); window.scrollTo(0, 0); }, 'btn sm');
      const next = button('下一页', () => { state.page++; contactList(); window.scrollTo(0, 0); }, 'btn sm');
      prev.disabled = state.page <= 1;
      next.disabled = state.page >= pages;
      controls.append(prev, node('span', state.page + ' / ' + pages, 'page-num'), next);
      bar.append(controls);
    }
    box.append(bar);
  }

  function groupSub(row, friends) {
    return friends ? 'QQ 好友' : '在线群聊 · 仅查看';
  }

  // ---------------- Requests filters ----------------
  function syncFilterUI() {
    const cur = $('status').value;
    state.statusFilter = cur;
    for (const c of chips) {
      c.setAttribute('aria-pressed', String(c.dataset.statusChip === cur));
    }
    const active = $('active-filter');
    active.replaceChildren();
    const labelMap = { APPROVE: '已同意', REJECT: '已拒绝', FAILED: '执行失败', PROCESSING: '未完成' };
    if (cur) {
      active.append(filterTag('结果：' + (labelMap[cur] || cur), () => {
        $('status').value = '';
        syncFilterUI();
        navigate('requests');
      }));
    }
    if (state.query) {
      active.append(filterTag('关键词：' + state.query, () => {
        $('request-search').value = '';
        showRequests('');
      }));
    }
    active.hidden = active.children.length === 0;
  }

  function filterTag(text, onRemove) {
    const tag = node('span');
    tag.style.display = 'inline-flex';
    tag.style.alignItems = 'center';
    tag.style.gap = '5px';
    tag.style.background = 'var(--accent-soft)';
    tag.style.color = 'var(--accent)';
    tag.style.borderRadius = '8px';
    tag.style.padding = '6px 9px';
    tag.style.fontSize = '12px';
    tag.style.fontWeight = '600';
    const b = button(icon(ICONS.close), onRemove);
    b.style.display = 'inline-grid';
    b.style.placeItems = 'center';
    b.setAttribute('aria-label', '移除筛选 ' + text);
    tag.append(node('span', text), b);
    return tag;
  }

  // ---------------- Main render loop ----------------
  let generation = 0;
  let loadingBots = false;
  let botError = '';
  let settings;

  function updateHeadingForTab(tab) {
    for (const el of tabs) {
      if (el.dataset.tab === tab) el.setAttribute('aria-current', 'page');
      else el.removeAttribute('aria-current');
      $(el.dataset.tab).hidden = el.dataset.tab !== tab;
    }
    $('account').style.visibility = '';
  }

  function confirmDiscardSettings(targetTab) {
    if (state.tab !== 'settings' || targetTab === 'settings' || !settings?.dirty()) return true;
    return window.confirm('设置页有未保存的修改，确定要离开并舍弃这些修改吗？');
  }

  async function render() {
    const version = ++generation;
    const { tab, kind, page, query } = state;
    updateHeadingForTab(tab);
    renderStatusSlot();

    if (tab === 'settings') {
      if (!settings) {
        settings = window.createSettings($('settings'), {
          get, post,
          onSaved: () => { state.handlingMode = null; },
        });
      }
      settings.populate(state.bots);
      if (!settings.isLoaded()) await settings.open();
      return;
    }

    const bot = currentBot();
    if (loadingBots || !bot) {
      const box = $(tab === 'overview' ? 'overview' : tab + '-list');
      const panel = tab === 'overview' ? node('div', null, 'panel') : box;
      if (tab === 'overview') box.replaceChildren(panel);
      if (loadingBots) showSkeleton(panel, 4);
      else showInlineError(panel, new Error(botError || '暂无可用 Bot 账号，请连接 OneBot 协议端或检查插件设置。'), refresh);
      renderStatusSlot();
      return;
    }
    const box = tab === 'overview' ? $('overview') : $(tab + '-list');
    const scope = { platform_id: bot.platform_id, self_id: bot.self_id };

    if (tab === 'overview') {
      // Initial skeleton only when there is no data yet; refresh keeps layout
      if (!box.querySelector('.kpis')) showSkeleton(box, 4);
      try {
        const historyPromise = get('history', { ...scope, limit: 5 });
        const settingsPromise = get('settings', scope).catch(() => null);
        const [data, cfg] = await Promise.all([historyPromise, settingsPromise]);
        if (version !== generation) return;
        const mode = cfg?.config?.handling_mode || null;
        if (cfg?.config?.request_history) state.retentionDays = cfg.config.request_history.retention_days;
        overviewPage(data, mode);
      } catch (error) {
        if (version !== generation) return;
        const panel = node('div', null, 'panel');
        showInlineError(panel, error, () => render(), { title: '暂时无法加载概览统计', detail: 'history · ' + bot.self_id });
        $('overview').replaceChildren(node('div', null, 'page-head'), panel);
        const ph = $('overview').querySelector('.page-head');
        const hl = node('div');
        hl.append(node('h1', '概览'), node('p', '掌握 Bot 的社交动态与自动审批情况', 'page-sub'));
        ph.append(hl, node('span', '加载失败', 'm-mode-tag'));
        renderStatusSlot();
      }
      return;
    }

    if (tab === 'contacts') {
      $('contact-search').disabled = true;
      if (!bot.online) {
        // Offline account state stays in status slot ①; panel explains contacts requirement inline (not an error crash)
        showEmpty(box, {
          icon: ICONS.user,
          title: 'Bot 离线时无法拉取联系人列表',
          desc: '好友与群聊需从 OneBot 实时获取。恢复在线后点击右上角刷新按钮即可。',
          actionLabel: '刷新连接状态',
          onAction: refresh,
        });
        renderStatusSlot();
        return;
      }
      showSkeleton(box, 4);
      try {
        const data = await get('contacts', { ...scope, kind });
        if (version !== generation) return;
        state.contacts = data.items || [];
        $('contact-search').disabled = false;
        contactList();
      } catch (error) {
        if (version !== generation) return;
        $('contact-search').disabled = false;
        showInlineError(box, error, () => render(), { title: '联系人列表拉取失败', detail: 'contacts · ' + kind });
      }
      renderStatusSlot();
      return;
    }

    // requests
    showSkeleton(box, 5);
    try {
      const filters = { page, limit: pageSize, q: query, status: $('status').value };
      const data = await get('history', { ...scope, ...filters });
      if (version !== generation) return;
      state.historyEnabled = data.enabled !== false;
      if (data.enabled && data.total != null) {
        $('requests-sub').textContent = (query || $('status').value ? '筛选出 ' + data.total + ' 条记录' : '本地共保存 ' + data.total + ' 条记录') + (state.retentionDays ? ' · 保留期 ' + (state.retentionDays === 0 ? '永久' : state.retentionDays + ' 天') : '');
      }
      renderStatusSlot();
      box.replaceChildren();
      if (!data.enabled) {
        showEmpty(box, {
          icon: ICONS.shield,
          title: '申请历史功能已关闭',
          desc: '关闭期间不会写入新的申请记录。上方横幅可直接前往「历史记录」设置开启。',
          actionLabel: '前往设置开启',
          onAction: () => openSettings({ section: 'request_history' }),
        });
      } else if (!data.items.length) {
        if (page > 1) { state.page = 1; return render(); }
        showEmpty(box, (query || $('status').value) ? {
          title: '未找到符合条件的申请记录',
          desc: '试试调整处理结果筛选，或清空搜索关键词。',
          actionLabel: '重置筛选条件',
          onAction: () => resetAndShowRequests(),
        } : { title: '该账号还没有好友申请记录。', desc: '收到 QQ 好友申请后会自动记录在这里。' });
      } else {
        box.append(listHeader(['申请人', '验证留言 / 判断理由', '申请时间', '处理结果']));
        data.items.forEach(row => box.append(requestRow(row, bot)));
        pagination(box, data.total, render);
      }
    } catch (error) {
      if (version !== generation) return;
      renderStatusSlot();
      showInlineError(box, error, () => render(), { title: '申请记录加载失败', detail: 'history · ' + bot.self_id });
    }
  }

  // ---------------- Refresh & Bot menu ----------------
  function renderBotMenu() {
    const menu = $('bot-menu');
    menu.replaceChildren();
    const selectedIdx = $('bot').selectedIndex;
    const title = node('div', null, 'bot-menu-title');
    title.append(node('span', '切换当前查看的 Bot 账号'), node('span', '共 ' + state.bots.length + ' 个'));
    menu.append(title);
    state.bots.forEach((bot, i) => {
      const selected = i === selectedIdx;
      const item = node('button', null, 'bot-opt');
      item.type = 'button';
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(selected));
      const av = node('span', bot.self_id.slice(-2), 'bot-ava');
      const main = node('div', null, 'bot-opt-main');
      main.append(node('div', bot.self_id, 'bot-opt-id'), node('div', bot.platform_id + (bot.online ? ' · 在线' : ' · 离线可看历史'), 'bot-opt-sub'));
      const st = node('span', null, 'bot-state' + (bot.online ? '' : ' off'));
      if (selected) st.append(icon(ICONS.check), document.createTextNode('当前'));
      else st.append(document.createTextNode(bot.online ? '在线' : '离线'));
      item.append(av, main, st);
      item.onclick = () => {
        closeBotMenu();
        if (i !== selectedIdx) {
          $('bot').selectedIndex = i;
          $('bot').dispatchEvent(new Event('change'));
        }
      };
      menu.append(item);
    });
    const btn = $('bot-select-btn');
    const bot = currentBot();
    if (bot) {
      $('bot-label').textContent = bot.self_id;
      $('bot-platform').textContent = bot.platform_id;
      $('bot-dot').classList.toggle('off', !bot.online);
      $('bot-dot').classList.toggle('on', !!bot.online);
      btn.disabled = false;
    } else {
      $('bot-label').textContent = loadingBots ? '正在连接…' : '暂无账号';
      $('bot-platform').textContent = '';
      btn.disabled = true;
    }
  }

  function closeBotMenu() {
    $('bot-menu').hidden = true;
    $('bot-select-btn').setAttribute('aria-expanded', 'false');
  }

  $('bot-select-btn').onclick = e => {
    e.stopPropagation();
    const menu = $('bot-menu');
    const nextOpen = menu.hidden;
    if (nextOpen) renderBotMenu();
    menu.hidden = !nextOpen;
    $('bot-select-btn').setAttribute('aria-expanded', String(nextOpen));
  };
  document.addEventListener('click', e => {
    if (!$('bot-menu').hidden && !e.target.closest('.bot-select-wrap')) closeBotMenu();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeBotMenu();
  });

  let lastBotKey = '';

  async function refresh() {
    if (loadingBots) return;
    loadingBots = true;
    const btn = $('refresh');
    btn.classList.remove('spinning');
    void btn.offsetWidth;
    btn.classList.add('spinning');
    const previous = $('bot').value;
    $('bot').disabled = btn.disabled = true;
    render();
    try {
      const { bots } = await get('bots');
      state.bots = bots || [];
      settings?.populate(state.bots);
      $('bot').replaceChildren(...state.bots.map(bot => new Option(
        bot.self_id + ' · ' + bot.platform_id + (bot.online ? '' : '（离线）'),
        JSON.stringify([bot.platform_id, bot.self_id]),
      )));
      $('bot').value = previous;
      if ($('bot').selectedIndex < 0) {
        $('bot').selectedIndex = 0;
        resetFilters();
      }
      botError = '';
      lastBotKey = $('bot').value;
      renderBotMenu();
    } catch (error) {
      state.bots = [];
      botError = error.message;
    } finally {
      loadingBots = false;
      $('bot').disabled = !state.bots.length;
      btn.disabled = false;
      btn.classList.remove('spinning');
      renderBotMenu();
      if (state.tab !== 'settings') render();
    }
  }

  function navigate(tab) {
    if (tab === state.tab) {
      window.scrollTo(0, 0);
      return;
    }
    if (!confirmDiscardSettings(tab)) return;
    state.tab = tab;
    state.page = 1;
    render();
    window.scrollTo(0, 0);
  }

  function openSettings(opts = {}) {
    if (!confirmDiscardSettings('settings')) return;
    state.tab = 'settings';
    render();
    if (opts.section !== undefined && settings) {
      const applySection = () => settings.selectSection?.(opts.section);
      applySection();
      setTimeout(applySection, 50);
    }
    if (opts.botScope && settings) {
      settings.selectBotScope?.(opts.botScope);
    }
    window.scrollTo(0, 0);
  }

  function resetFilters() {
    state.page = 1;
    state.contacts = [];
    state.query = '';
    state.statusFilter = '';
    $('contact-search').value = '';
    $('request-search').value = '';
    $('status').value = '';
    syncFilterUI();
  }

  function resetAndShowRequests() {
    showRequests('', true);
  }

  function showRequests(q = '', keepStatus = false) {
    $('request-search').value = state.query = q;
    if (!keepStatus) $('status').value = '';
    syncFilterUI();
    state.page = 1;
    if (state.tab === 'requests') render();
    else navigate('requests');
  }

  for (const tab of tabs) tab.onclick = () => navigate(tab.dataset.tab);
  for (const chip of chips) {
    chip.onclick = () => {
      const s = chip.dataset.statusChip;
      $('status').value = $('status').value === s ? '' : s;
      syncFilterUI();
      showRequests(state.query, true);
    };
  }
  for (const control of kinds) {
    control.onclick = () => {
      if (state.kind === control.dataset.kind) return;
      state.kind = control.dataset.kind;
      for (const el of kinds) el.setAttribute('aria-pressed', String(el === control));
      $('contact-search').value = '';
      state.page = 1;
      $('contact-search').placeholder = state.kind === 'friends' ? '搜索 QQ 号、昵称或备注' : '搜索群号、群名称或备注';
      if (state.tab === 'contacts') render();
      else navigate('contacts');
    };
  }

  $('bot').onchange = () => {
    if (!confirmDiscardSettings(state.tab === 'settings' ? 'overview' : state.tab)) {
      const prev = currentBot();
      // restore selection by previous key if recorded
      if (lastBotKey) $('bot').value = lastBotKey;
      renderBotMenu();
      return;
    }
    lastBotKey = $('bot').value;
    resetFilters();
    renderBotMenu();
    if (state.tab === 'settings') {
      state.tab = 'overview';
    }
    state.page = 1;
    render();
    window.scrollTo(0, 0);
  };
  $('refresh').onclick = async () => {
    await refresh();
    if (state.tab === 'settings' && settings) settings.open();
  };
  $('contact-search').oninput = () => {
    state.page = 1;
    contactList();
  };
  $('filters').onsubmit = event => {
    event.preventDefault();
    state.query = $('request-search').value.trim();
    state.page = 1;
    syncFilterUI();
    if (state.tab === 'requests') render();
    else navigate('requests');
  };
  $('status').onchange = () => {
    syncFilterUI();
    showRequests(state.query, true);
  };
  $('request-search').oninput = event => {
    if (!event.target.value && state.query) $('filters').requestSubmit();
  };
  $('detail').addEventListener('click', e => {
    if (e.target === $('detail')) $('detail').close();
  });
  window.addEventListener('beforeunload', event => {
    if (!settings?.dirty()) return;
    event.preventDefault();
    event.returnValue = '';
  });

  initTheme();
  renderBotMenu();
  refresh();
})();
