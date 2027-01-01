(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const bridge = window.AstrBotPluginView || window.AstrBotPluginPage;
  const tabs = document.querySelectorAll('[data-tab]');
  const kinds = document.querySelectorAll('[data-kind]');
  const state = {
    tab: 'overview', kind: 'friends', page: 1, query: '', bots: [], contacts: [],
  };
  const pageSize = 20;
  const modes = { auto_accept: '自动同意', auto_reject: '自动拒绝', llm_chat: '由聊天模型判断' };
  const decisions = { APPROVE: '同意', REJECT: '拒绝' };
  const status = row => row.status === 'SUCCESS' ? decisions[row.decision] || '未知'
    : row.status === 'FAILED' ? '执行失败' : '未完成';
  const time = (seconds, precise = false) => seconds ? new Date(seconds * 1000).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    hour12: false, second: precise ? '2-digit' : undefined,
  }) : '—';

  function node(tag, text, cls) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }

  function button(label, action, cls = 'btn') {
    const el = node('button', label, cls);
    el.type = 'button';
    el.onclick = action;
    return el;
  }

  function notice(parent, message, retry) {
    const box = node('div', null, 'notice');
    box.setAttribute('role', 'status');
    box.append(node('p', message));
    if (retry) box.append(button('重试', retry));
    parent.replaceChildren(box);
  }

  async function call(method, path, params) {
    if (!bridge) throw new Error('请从 AstrBot 管理面板打开本页。');
    let timer;
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(method === 'apiPost'
          ? '未收到保存结果，请重新加载配置进行核对。' : '连接超时，请检查 AstrBot 服务。')), 22000);
      });
      const response = await Promise.race([bridge[method](path, params), timeout]);
      if (!response || typeof response !== 'object' || response.status === 'error') {
        throw new Error(response?.message || '接口不可用，请确认 AstrBot 版本和插件状态。');
      }
      return response;
    } catch (error) {
      if (/未找到该路由|route not found/i.test(error.message)) {
        throw new Error('面板接口不可用。社交管理需要 AstrBot 4.26.0 或更高版本。旧版请使用原生插件设置和管理指令，已升级请重载插件。');
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  const get = (path, params = {}) => call('apiGet', path, params);
  const post = (path, body) => call('apiPost', path, body);
  let settings;
  window.addEventListener('beforeunload', event => {
    if (!settings?.dirty()) return;
    event.preventDefault();
    event.returnValue = '';
  });

  function details(title, fields, identity) {
    $('detail-title').textContent = title;
    $('fields').replaceChildren();
    for (const [key, value] of Object.entries(fields)) {
      $('fields').append(node('dt', key), node('dd', value === '' || value == null ? '—' : value));
    }
    $('related').replaceChildren();
    if (identity) {
      $('related').append(button('搜索该账号的申请', () => {
        $('detail').close();
        showRequests(String(identity));
      }));
    }
    $('detail').showModal();
    $('detail').scrollTop = 0;
  }

  function requestDetails(row) {
    details('申请详情 #' + row.id, {
      'QQ 号': row.user_id || '未知', UID: row.user_uid, '申请时间': time(row.request_time, true),
      '申请次数': '第 ' + row.ordinal + ' 次', '验证留言': row.comment,
      '处理方式': modes[row.handling_mode] || row.handling_mode,
      '审批决定': decisions[row.decision] || '未决定', '处理结果': status(row),
      '判断理由': row.reason, '处理时间': time(row.processed_at, true),
    }, row.user_id || row.user_uid);
  }

  function listHeader(parent, titles, cls = '') {
    const header = node('div', null, 'list-head ' + cls);
    header.append(...titles.map(title => node('span', title)));
    parent.append(header);
  }

  // Local identity marks keep the panel independent of external avatar services.
  function identityLabel(text, id, group = false) {
    const label = node('span', null, 'identity');
    const mark = node('span', null, 'mark');
    const key = String(id || text);
    const hue = Array.from(key).reduce((sum, ch) => (sum * 31 + ch.codePointAt(0)) % 6, 0);
    mark.classList.add('tone-' + hue);
    mark.setAttribute('aria-hidden', 'true');
    mark.append(icon(group ? 'M3 4h18v13H9l-5 4v-4H3zM8 9h8m-8 4h5'
      : 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M5 21v-1a7 6 0 0 1 14 0v1'));
    label.append(mark, node('span', text, 'truncate'));
    return label;
  }

  function icon(path) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    const shape = document.createElementNS(svg.namespaceURI, 'path');
    shape.setAttribute('d', path);
    svg.append(shape);
    return svg;
  }

  function requestList(parent, rows) {
    listHeader(parent, ['申请人', '验证留言', '申请时间', '处理结果']);
    for (const row of rows) {
      const item = button(null, () => requestDetails(row), 'record');
      const color = row.status === 'FAILED' ? 'failed'
        : row.status === 'SUCCESS' && row.decision === 'APPROVE' ? 'approved' : row.status === 'SUCCESS' ? 'rejected' : '';
      item.append(
        identityLabel(row.user_id || row.user_uid || '未知账号', row.user_id || row.user_uid),
        node('span', row.comment || '无留言', 'truncate minor'),
        node('span', time(row.request_time), 'minor'),
        node('span', status(row), 'badge ' + color),
      );
      parent.append(item);
    }
  }

  function overview(data) {
    const metrics = node('div', null, 'metrics');
    for (const [title, value, type, path] of [
      ['今日申请', data.today, 'today', 'M4 5h16v15H4zM8 3v4m8-4v4M4 10h16m-11 5h6'],
      ['累计同意', data.approved, 'approved', 'M4 12l5 5L20 6'],
      ['累计拒绝', data.rejected, 'rejected', 'M6 6l12 12M6 18L18 6'],
      ['执行失败', data.failed, 'failed', 'M12 3L2 20h20zM12 9v4m0 3v.3'],
    ]) {
      const card = node('div', null, 'metric panel ' + type);
      card.append(node('span', title), node('strong', value), icon(path));
      metrics.append(card);
    }
    const block = node('div', null, 'panel');
    const heading = node('div', null, 'line-title');
    heading.append(node('h2', '最近申请'), button('查看全部 (' + data.total + ')', () => showRequests(), 'text-link'));
    if (data.items.length) requestList(block, data.items);
    else notice(block, '该账号还没有好友申请记录。');
    block.prepend(heading);
    $('overview').replaceChildren(metrics, block);
  }

  function pagination(parent, total, render) {
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const bar = node('div', null, 'pagination');
    const controls = node('div');
    function change(delta) {
      state.page += delta;
      render();
      window.scrollTo(0, 0);
    }
    const prev = button('上一页', () => change(-1));
    const next = button('下一页', () => change(1));
    prev.disabled = state.page <= 1;
    next.disabled = state.page >= pages;
    controls.append(prev, node('span', state.page + ' / ' + pages), next);
    bar.append(node('span', '共 ' + total + ' 条'));
    if (pages > 1) bar.append(controls);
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
      notice(box, q ? '未找到匹配的联系人。' : friends ? '好友列表为空。' : '群聊列表为空。');
      return;
    }
    listHeader(box, friends ? ['昵称', 'QQ 号', '好友备注'] : ['群名称', '群号', '群人数'], 'contacts-grid');
    if (state.page > Math.ceil(filtered.length / pageSize)) state.page = 1;
    const start = (state.page - 1) * pageSize;
    for (const row of filtered.slice(start, start + pageSize)) {
      const name = friends ? row.nickname : row.group_name;
      const id = friends ? row.user_id : row.group_id;
      const count = row.member_count == null ? '—' : row.member_count + (row.max_member_count ? ' / ' + row.max_member_count : '');
      const fields = friends ? { '昵称': name, 'QQ 号': id, '好友备注': row.remark }
        : { '群名称': name, '群号': id, '群备注': row.group_remark, '群人数': count };
      const item = button(null, () => details(friends ? '好友详情' : '群聊详情', fields, friends && id),
        'record contacts-grid');
      item.append(identityLabel(name || '未命名', id, !friends), node('span', id, 'minor'),
        node('span', friends ? row.remark || '—' : count, 'truncate minor'));
      box.append(item);
    }
    pagination(box, filtered.length, contactList);
  }

  // Ignore obsolete results when the user switches accounts, tabs or filters.
  let generation = 0;
  let loadingBots = false;
  let botError = '';
  async function render() {
    const version = ++generation;
    const { tab, kind, page, query } = state;
    for (const el of tabs) {
      if (el.dataset.tab === tab) {
        el.setAttribute('aria-current', 'page');
        $('title').textContent = el.textContent.trim();
      } else el.removeAttribute('aria-current');
      $(el.dataset.tab).hidden = true;
    }
    $('account').hidden = tab === 'settings';
    $('startup').hidden = true;
    if (tab === 'settings') {
      $('settings').hidden = false;
      if (!settings) {
        settings = window.createSettings($('settings'), { get, post });
        settings.populate(state.bots);
        await settings.open();
      }
      return;
    }
    const bot = state.bots[$('bot').selectedIndex];
    if (loadingBots || !bot) {
      $('startup').hidden = false;
      notice($('startup'), loadingBots ? '正在获取账号…' : botError || '暂无账号，请连接 OneBot 或检查插件设置。',
        loadingBots ? null : refresh);
      return;
    }
    $(tab).hidden = false;
    const box = tab === 'overview' ? $(tab) : $(tab + '-list');
    const scope = { platform_id: bot.platform_id, self_id: bot.self_id };
    notice(box, '正在加载…');
    try {
      if (tab === 'contacts') {
        $('contact-search').disabled = true;
        if (!bot.online) {
          notice(box, '此账号已离线，重新连接后可查看联系人。', refresh);
          return;
        }
        const data = await get('contacts', { ...scope, kind });
        if (version !== generation) return;
        state.contacts = data.items;
        $('contact-search').disabled = false;
        contactList();
        return;
      }
      const filters = tab === 'requests' ? { page, limit: pageSize, q: query, status: $('status').value }
        : { limit: 5 };
      const data = await get('history', { ...scope, ...filters });
      if (version !== generation) return;
      if (!data.enabled) {
        notice(box, '申请历史已关闭，可在设置中启用。');
      } else if (tab === 'overview') {
        overview(data);
      } else if (!data.items.length) {
        if (page > 1) {
          state.page = 1;
          return render();
        }
        notice(box, '未找到符合条件的申请记录。');
      } else {
        box.replaceChildren();
        requestList(box, data.items);
        pagination(box, data.total, render);
      }
    } catch (error) {
      if (version === generation) notice(box, error.message, render);
    }
  }

  async function refresh() {
    if (loadingBots) return;
    loadingBots = true;
    const previous = $('bot').value;
    $('bot').disabled = $('refresh').disabled = true;
    render();
    try {
      const { bots } = await get('bots');
      state.bots = bots;
      settings?.populate(bots);
      $('bot').replaceChildren(...bots.map(bot => new Option(
        bot.self_id + ' · ' + bot.platform_id + (bot.online ? '' : '（离线）'),
        JSON.stringify([bot.platform_id, bot.self_id]),
      )));
      $('bot').value = previous;
      if ($('bot').selectedIndex < 0) {
        $('bot').selectedIndex = 0;
        resetFilters();
      }
      botError = '';
    } catch (error) {
      state.bots = [];
      botError = error.message;
    } finally {
      if (!state.bots.length) $('bot').replaceChildren(new Option('暂无账号'));
      loadingBots = false;
      $('bot').disabled = !state.bots.length;
      $('refresh').disabled = false;
      if (state.tab !== 'settings') render();
    }
  }

  function navigate(tab) {
    state.tab = tab;
    state.page = 1;
    render();
    window.scrollTo(0, 0);
  }

  function showRequests(q = '') {
    $('request-search').value = state.query = q;
    $('status').value = '';
    navigate('requests');
  }

  for (const tab of tabs) tab.onclick = () => navigate(tab.dataset.tab);
  for (const control of kinds) {
    control.onclick = () => {
      if (state.kind === control.dataset.kind) return;
      state.kind = control.dataset.kind;
      for (const el of kinds) el.setAttribute('aria-pressed', String(el === control));
      $('contact-search').value = '';
      $('contact-search').placeholder = state.kind === 'friends' ? '搜索 QQ 号、昵称或备注' : '搜索群号、群名称或备注';
      navigate('contacts');
    };
  }
  function resetFilters() {
    state.page = 1;
    state.contacts = [];
    $('contact-search').value = $('request-search').value = state.query = $('status').value = '';
  }
  $('bot').onchange = () => {
    resetFilters();
    navigate(state.tab);
  };
  $('refresh').onclick = refresh;
  $('contact-search').oninput = () => {
    state.page = 1;
    contactList();
  };
  $('filters').onsubmit = event => {
    event.preventDefault();
    state.query = $('request-search').value.trim();
    navigate('requests');
  };
  $('status').onchange = () => $('filters').requestSubmit();
  $('request-search').oninput = event => {
    if (!event.target.value && state.query) $('filters').requestSubmit();
  };
  refresh();
})();
