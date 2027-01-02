// Keep the saved revision and all drafts in this page, never in browser storage.
window.createSettings = function createSettings(container, { get, post, onSaved }) {
  const root = document.createElement("div");
  root.className = "settings-root";
  const head = element("div", "page-head settings-head");
  const headLeft = element("div");
  headLeft.append(element("h1", "", "设置"), element("p", "page-sub", "审批规则、模型人设与回执配置"));
  const headBadge = element("span", "chip acc settings-badge", "配置已同步");
  head.append(headLeft, headBadge);
  root.append(head);

  const form = document.createElement("form");
  const fields = document.createElement("fieldset");
  const status = element("p", "settings-status-text");
  status.setAttribute("role", "status");
  const bar = element("div", "settings-actions panel");
  const barLeft = element("div", "sb-left");
  const dirtyDot = element("span", "clean-dot");
  const statusWrap = element("div", "sb-status-wrap");
  statusWrap.append(dirtyDot, status);
  barLeft.append(statusWrap);
  const sbRight = element("div", "sb-right");
  const reload = button("重新读取", load, "btn sm");
  const save = button("保存设置", null, "btn sm primary");
  save.type = "submit";
  sbRight.append(reload, save);
  bar.append(barLeft, sbRight);
  form.append(fields);

  // Scope card with segmented control + scope tools
  const scopeBar = element("div", "panel scope-card");
  const scopeTop = element("div", "scope-top");
  const scopeTitleCol = element("div");
  const scopeTitle = element("div", "scope-title", "设置范围");
  const seg = element("div", "seg");
  const segGlobal = button("全局默认", () => switchScopeKind("global"));
  const segAccount = button("指定 Bot", () => switchScopeKind("account"));
  seg.append(segGlobal, segAccount);
  scopeTitleCol.append(scopeTitle, seg);

  const scopeControls = element("div", "scope-controls");
  const target = element("select", "scope-select");
  target.setAttribute("aria-label", "设置范围账号");
  target.add(new Option("选择 Bot 账号…", ""));
  const source = element("select", "scope-source");
  source.setAttribute("aria-label", "复制来源");
  const copy = button("复制到草稿", () => request("copy"), "btn sm");
  const reset = button("恢复跟随默认", () => {
    if (resetPending) return request("reset");
    resetPending = true;
    reset.textContent = "确认恢复";
    show("再次点击将删除本账号的独立设置，改为跟随全局默认。", false);
  }, "btn sm danger-ghost");
  scopeControls.append(target, source, copy, reset);
  scopeTop.append(scopeTitleCol, scopeControls);

  const scopeFoot = element("div", "scope-note");
  const note = element("p", "minor");
  const scopeMeta = element("span", "minor scope-meta", "草稿保护已开启");
  scopeFoot.append(note, scopeMeta);
  scopeBar.append(scopeTop, scopeFoot);
  form.append(scopeBar);

  const grid = element("div", "set-grid");
  const menu = element("div", "settings-menu panel");
  const rightCol = element("div", "set-right");
  // Keep menu, panes and save bar inside <fieldset> so fields.disabled disables all of them natively.
  fields.replaceChildren(grid);
  grid.append(menu, rightCol);
  rightCol.append(bar);
  container.replaceChildren(root);
  root.append(scopeBar, form);

  let selected = "", resetPending = false, copied = false;
  const params = key => {
    if (!key) return {};
    const [platform_id, self_id] = JSON.parse(key);
    return { platform_id, self_id };
  };
  target.onchange = () => {
    if (target.value) request("load", target.value);
    else switchScopeKind("global");
  };

  function switchScopeKind(kind) {
    cancelReset();
    discardPending = false;
    reload.textContent = "重新读取";
    if (kind === "global") {
      if (selected) request("load", "");
      return;
    }
    // account mode
    if (target.value) {
      if (target.value !== selected) request("load", target.value);
      else refreshScope();
      return;
    }
    // Pick a default bot: prefer online bot or first option
    const opts = Array.from(target.options).filter(o => o.value);
    if (opts.length) {
      target.value = opts[0].value;
      request("load", target.value);
    } else {
      refreshScope();
      show("暂无可用 Bot 账号，请先在右上角连接或刷新账号。", true);
    }
  }

  function populate(bots) {
    const prevValue = target.value;
    target.length = 0;
    target.add(new Option("选择 Bot 账号…", ""));
    for (const bot of bots || []) {
      const key = JSON.stringify([bot.platform_id, bot.self_id]);
      target.add(new Option(bot.self_id + " · " + bot.platform_id + (bot.online ? "" : "（离线）"), key));
    }
    if (selected) {
      if (!Array.from(target.options).some(o => o.value === selected)) {
        const bot = params(selected);
        target.add(new Option(bot.self_id + " · " + bot.platform_id + "（离线）", selected));
      }
      target.value = selected;
    } else if (prevValue && Array.from(target.options).some(o => o.value === prevValue)) {
      target.value = prevValue;
    }
    if (data) refreshScope();
  }

  function describe() {
    if (!selected) return "适用于所有跟随默认设置的账号";
    return data.independent ? "当前账号使用独立设置" : "当前账号跟随全局默认，保存后将独立生效";
  }

  function refreshScope() {
    const isAccount = !!selected;
    segGlobal.classList.toggle("on", !isAccount);
    segAccount.classList.toggle("on", isAccount);
    segGlobal.setAttribute("aria-pressed", String(!isAccount));
    segAccount.setAttribute("aria-pressed", String(isAccount));
    target.value = selected || target.value;
    source.replaceChildren(...Array.from(target.options)
      .filter(option => option.value && option.value !== selected)
      .map(option => new Option("从 " + option.text + " 复制", option.value)));
    const showSource = isAccount && source.options.length > 0;
    source.hidden = copy.hidden = !showSource;
    target.hidden = !isAccount;
    reset.hidden = !(isAccount && data && data.independent);
    toolsDisabledApply();
    scopeFoot.hidden = false;
    note.textContent = describe();
    save.textContent = selected && data ? "保存到 " + data.self_id : "保存默认设置";
    target.value = selected;
  }

  function toolsDisabledApply() {
    target.disabled = source.disabled = copy.disabled = reset.disabled = busy || changed || !data;
    segGlobal.disabled = segAccount.disabled = busy || changed || !data;
  }

  let data, baseline, discardPending = false, busy = false, changed = false, loaded = false, pendingSection = null;
  const controls = new Map();
  const sections = new Map();
  let current = "";
  const titles = { "": "好友审批", forward_settings: "消息回执", request_history: "历史记录", list_commands: "列表指令" };
  const sectionIcons = {
    "": "M13 2 4 14h7l-1 8 9-12h-7z",
    forward_settings: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4",
    request_history: "M12 8a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 11v4l2 2M12 3v3",
    list_commands: "m5 7 5 5-5 5m7 0h7",
  };
  const labels = {
    chat_provider: "审批模型", persona_id: "使用人设", enable_forward: "发送审批回执",
    forward_target_umo: "接收会话 UMO", forward_via_receiving_bot: "由收到申请的 Bot 发送",
    enabled: "保存申请记录", inject_history: "让模型参考以往申请", include_reason: "包含历史判定理由",
    enable_list_commands: "允许管理员查询列表", list_private_only: "仅限私聊",
  };
  const shortLabels = {
    retention_days: "历史保留时长", history_limit: "单次注入最大历史条数",
    forward_template: "回执消息模板", llm_prompt: "审批提示词",
    list_max_entries: "单次最大返回条数", list_entries_per_node: "合并转发单节点条数",
  };
  const tips = {
    chat_provider: "留空则使用当前会话默认模型。",
    persona_id: "留空则跟随当前会话生效的人设。",
    forward_target_umo: "填写接收通知的会话标识，可在目标会话发送 /sid 获取。",
    forward_via_receiving_bot: "多 Bot 环境下避免 A 收申请、B 发回执的串号问题。",
    enabled: "关闭后暂停写入和查询，已保存的数据会保留。",
    retention_days: "设为 0 永久保留。重复申请次数按保留期内的记录统计。",
    inject_history: "模型审批时会将同一申请人的历史资料发送给所选模型。",
    enable_list_commands: "控制 /好友列表 和 /群列表，不影响面板查询。",
    list_private_only: "避免在群聊中公开你的好友和群信息。",
    list_max_entries: "设为 0 表示不限制。",
    list_entries_per_node: "列表按此数量拆分为合并转发节点。",
  };

  function element(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null && text !== "") el.textContent = text;
    return el;
  }

  function svgIcon(path) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", path);
    svg.append(p);
    return svg;
  }

  function selectSection(key) {
    if (key !== "" && !titles[key]) return;
    current = key;
    for (const [name, { panel, tab }] of sections) {
      panel.hidden = name !== key;
      tab.setAttribute("aria-pressed", String(name === key));
      tab.classList.toggle("on", name === key);
    }
  }

  function editor(row, el, spec) {
    const prompt = el.id === "setting-llm_prompt";
    const details = element("details", "editor");
    const summary = element("summary", "", prompt ? "编辑审批提示词" : "编辑回执模板");
    details.open = !prompt;
    const tools = element("div", "variables");
    const preview = element("pre", "sample");
    const sample = {
      user_id: "123456789", comment: "你好，我是读书群的小林。", result: "同意", reason: "来自共同的读书群",
      request_count: "2", history_count: "1", history: "上次申请：拒绝", last_result: "拒绝",
      last_reason: "未提供验证信息", last_time: "2026-12-01 15:00:00",
    };
    function refreshPreview() {
      const template = el.value || (prompt ? "" : spec.default);
      preview.textContent = template.replace(/\{(\w+)\}/g, (token, key) => Object.prototype.hasOwnProperty.call(sample, key) ? sample[key] : token);
    }
    const tokens = spec.hint.match(/\{\w+\}/g) || [];
    for (const token of new Set(tokens)) {
      const insert = button(token, () => {
        el.setRangeText(token, el.selectionStart, el.selectionEnd, "end");
        el.focus();
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }, "token-btn");
      tools.append(insert);
    }
    const variables = element("details", "tokens");
    variables.open = prompt;
    variables.append(element("summary", "", "插入变量与可用字段"), tools, element("p", "minor", spec.hint));
    const example = element("details", "example");
    example.open = !prompt;
    example.append(element("summary", "", "预览示例 · 使用虚构数据"), preview);
    el.setAttribute("aria-label", spec.description);
    el.addEventListener("input", refreshPreview);
    refreshPreview();
    details.append(summary, el, variables, example);
    row.replaceChildren(details);
  }

  function button(text, handler, cls = "btn") {
    const el = document.createElement("button");
    el.className = cls;
    el.type = "button";
    if (text) el.textContent = text;
    if (handler) el.addEventListener("click", handler);
    return el;
  }

  function show(message, error = false) {
    status.textContent = message;
    status.classList.toggle("error", error);
    statusWrap.classList.toggle("hidden", !message);
    fields.disabled = reload.disabled = busy;
    toolsDisabledApply();
    save.disabled = busy || (!changed && !(selected && data && !data.independent));

    const dirtyNow = !!changed;
    bar.classList.toggle("sticky-float", dirtyNow);
    root.classList.toggle("has-float-bar", dirtyNow);
    dirtyDot.className = dirtyNow ? "dirty-dot" : "clean-dot";
    headBadge.className = "chip settings-badge " + (dirtyNow ? "warn" : "acc");
    headBadge.textContent = dirtyNow ? "未保存草稿" : (error ? "保存异常" : "配置已同步");
    if (!dirtyNow && !message) status.textContent = describe();
  }

  function inputFor(key, spec, value) {
    const ids = { select_provider: data.providers, select_persona: data.personas }[spec._special];
    const multiline = spec.type === "text" || key === "forward_template";
    const el = document.createElement(spec.options || ids ? "select" : multiline ? "textarea" : "input");
    if (spec.options) {
      spec.options.forEach((id, i) => el.add(new Option((spec.labels && spec.labels[i]) || id, id)));
    } else if (ids) {
      el.add(new Option("跟随会话默认设置", ""));
      if (value && !ids.includes(value)) el.add(new Option(value + "（当前不可用）", value));
      for (const id of ids) el.add(new Option(id, id));
    } else if (spec.type === "bool") {
      el.type = "checkbox";
      el.checked = value;
      el.setAttribute("role", "switch");
      return el;
    } else if (spec.type === "int") {
      el.type = "number";
      el.required = true;
      el.min = spec.slider?.min ?? 0;
      el.max = spec.slider?.max ?? 2147483647;
      el.inputMode = "numeric";
    } else {
      el.maxLength = 65536;
      if (multiline) el.rows = key === "llm_prompt" ? 7 : 4;
      if (spec._special === "umo") el.placeholder = "平台 ID:消息类型:会话 ID";
    }
    el.value = value;
    return el;
  }

  function addField(parent, key, spec, values, group) {
    const el = inputFor(key, spec, values[key]);
    el.name = group ? group + "." + key : key;
    el.id = "setting-" + key;
    controls.set(key, el);
    const row = document.createElement("div");
    row.className = "setting-row " + (el.type === "checkbox" ? "toggle" : spec.type);
    const label = document.createElement("label");
    label.htmlFor = el.id;
    label.textContent = labels[key] || shortLabels[key] || spec.description;
    const labelWrap = element("div", "setting-label-wrap");
    labelWrap.append(label);
    if (tips[key]) {
      const hint = element("p", "minor setting-hint", tips[key]);
      hint.id = el.id + "-hint";
      el.setAttribute("aria-describedby", hint.id);
      labelWrap.append(hint);
    }
    row.append(labelWrap, el);
    if (el.type === "textarea") editor(row, el, spec);
    if (spec.type === "int") {
      const unit = element("div", "num-unit");
      unit.append(el, element("span", "", key === "retention_days" ? "天" : "条"));
      row.querySelector(".num-unit") || row.insertBefore(unit, labelWrap.nextSibling);
    }
    if (key === "handling_mode") {
      const choices = element("div", "mode-options");
      choices.setAttribute("role", "group");
      choices.setAttribute("aria-label", "审批方式");
      for (const [value, name, hint] of [
        ["llm_chat", "模型判断", "结合人设与留言智能裁决"],
        ["auto_accept", "自动同意", "通过全部申请，不调用模型"],
        ["auto_reject", "自动拒绝", "拒绝全部申请"],
      ]) {
        const option = button("", () => {
          el.value = value;
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }, "mode-option");
        option.dataset.mode = value;
        option.setAttribute("aria-pressed", String(value === values[key]));
        const radio = element("span", "radio");
        const txt = element("div", "mode-text");
        txt.append(element("strong", "", name), element("span", "mode-desc", hint));
        option.append(radio, txt);
        choices.append(option);
      }
      el.hidden = label.hidden = true;
      labelWrap.hidden = true;
      row.prepend(choices);
      row.append(element("p", "mode-note minor"));
    }
    parent.append(row);
  }

  function render(response, draft = false) {
    data = response;
    loaded = true;
    controls.clear();
    sections.clear();
    fields.hidden = false;
    bar.hidden = false;
    menu.replaceChildren();
    for (const p of rightCol.querySelectorAll(".settings-pane")) p.remove();

    const basic = Object.fromEntries(Object.entries(data.schema).filter(([, spec]) => spec.type !== "object"));
    for (const [group, title] of Object.entries(titles)) {
      const panel = element("section", "panel settings-pane");
      const tab = button("", () => selectSection(group), "settings-tab");
      const summary = element("span", "minor");
      const txt = element("span", "sm-text");
      txt.append(element("strong", "", title), summary);
      tab.append(svgIcon(sectionIcons[group] || sectionIcons[""]), txt);
      menu.append(tab);
      sections.set(group, { panel, tab, summary });
      panel.append(element("h2", "", title));
      const subText = {
        "": "决定收到 QQ 好友申请时的处理方式，保存后对新的申请立即生效。",
        forward_settings: "好友申请处理完成后向指定会话发送通知，方便随时掌握 Bot 动态。",
        request_history: "本地 SQLite 保存申请历史，并向模型提供过往记录以识别反复骚扰或营销号。",
        list_commands: "控制管理员私聊查询指令的行为，不影响 WebUI 面板查询。",
      }[group];
      panel.append(element("p", "set-desc", subText));
      const specs = group ? data.schema[group].items : basic;
      const keys = group === "request_history"
        ? ["enabled", "retention_days", "inject_history", "history_limit", "include_reason"]
        : Object.keys(specs);
      for (const key of keys) addField(panel, key, specs[key], group ? data.config[group] : data.config, group);
      rightCol.insertBefore(panel, bar);
    }
    selectSection(current);
    copied = draft;
    if (!draft) baseline = JSON.stringify(read());
    refreshScope();
    update();
    if (pendingSection !== null) {
      selectSection(pendingSection);
      pendingSection = null;
    }
  }

  function read() {
    const config = {};
    for (const el of controls.values()) {
      const [group, key] = el.name.split(".");
      const target = key ? (config[group] ??= {}) : config;
      target[key || group] = el.type === "checkbox" ? el.checked :
        el.type === "number" ? el.valueAsNumber : el.value;
    }
    return config;
  }

  function update() {
    const config = read();
    const forward = config.forward_settings;
    const history = config.request_history;
    const lists = config.list_commands;
    const model = config.handling_mode === "llm_chat";
    for (const option of rightCol.querySelectorAll("[data-mode]")) {
      const active = option.dataset.mode === config.handling_mode;
      option.setAttribute("aria-pressed", String(active));
      if (active) sections.get("").summary.textContent = option.querySelector("strong").textContent;
    }
    const modeNote = rightCol.querySelector(".mode-note");
    if (modeNote) modeNote.textContent = model
      ? "未指定模型或人设时，跟随当前会话的默认设置。"
      : "保存后将" + sections.get("").summary.textContent + "好友申请，不调用模型。";
    sections.get("forward_settings").summary.textContent = forward.enable_forward ? "已开启 · 消息回执" : "已关闭";
    sections.get("request_history").summary.textContent = !history.enabled ? "已关闭"
      : history.retention_days === 0 ? "永久保留记录" : "保留 " + (history.retention_days ?? "—") + " 天";
    sections.get("list_commands").summary.textContent = !lists.enable_list_commands ? "已关闭"
      : lists.list_private_only ? "已允许 · 仅限私聊" : "私聊和群聊均可用";
    function visible(on, ...keys) {
      for (const key of keys) {
        const ctrl = controls.get(key);
        if (ctrl) ctrl.closest(".setting-row").hidden = !on;
      }
    }
    visible(model, "chat_provider", "persona_id", "llm_prompt");
    visible(forward.enable_forward, "forward_target_umo", "forward_via_receiving_bot", "forward_template");
    visible(history.enabled, "retention_days", "inject_history");
    visible(history.enabled && history.inject_history, "history_limit", "include_reason");
    visible(lists.enable_list_commands, "list_private_only", "list_max_entries", "list_entries_per_node");
    const target = controls.get("forward_target_umo");
    const valid = !forward.enable_forward || /^[^:\s]+:[^:\s]+:\S+$/.test(target.value);
    target.setCustomValidity(valid ? "" : "请填写完整的目标会话，格式为 平台 ID:消息类型:会话 ID");
    const prompt = controls.get("llm_prompt");
    prompt.required = config.handling_mode === "llm_chat";
    prompt.setCustomValidity(prompt.required && !prompt.value.trim() ? "请填写好友审批提示词" : "");
    changed = copied || JSON.stringify(config) !== baseline;
    show(changed ? "有未保存的修改" : "");
  }

  function cancelReset() {
    resetPending = false;
    reset.textContent = "恢复跟随默认";
  }

  function showLoadFailure(message) {
    loaded = false;
    fields.hidden = true;
    bar.hidden = true;
    let errBox = root.querySelector(".settings-load-error");
    if (!errBox) {
      errBox = element("div", "panel inline-error settings-load-error");
      errBox.setAttribute("role", "alert");
      root.insertBefore(errBox, form);
    }
    errBox.replaceChildren();
    const iconBox = element("div", "ie-icon");
    iconBox.append(svgIcon("M12 3 2.5 20h19zM12 9v5m0 3v.2"));
    errBox.append(iconBox, element("div", "ie-title", "暂时无法读取插件设置"),
      element("div", "ie-desc", message || "设置接口请求失败，请稍后重试。"),
      button("重新加载", () => request("load"), "btn primary"));
  }

  async function request(action, key = selected) {
    if (busy) return;
    discardPending = false;
    cancelReset();
    reload.textContent = "重新读取";
    busy = true;
    const write = action === "save" || action === "reset";
    show(write ? "正在保存…" : "正在读取设置…");
    let error, message, failedLoad = false;
    try {
      const scope = params(key);
      const from = action === "copy" ? params(source.value) : scope;
      const response = write
        ? await post("settings", { ...scope, config: read(), revision: data.revision, reset: action === "reset" })
        : await get("settings", from);
      if (response.platform_id !== from.platform_id || response.self_id !== from.self_id) {
        throw new Error("账号与返回的配置不一致，请刷新页面");
      }
      if (action === "copy") {
        render({ ...data, config: response.config }, true);
        message = "已复制 " + from.self_id + " 的设置，请核对后保存";
      } else {
        selected = key;
        render(response);
        fields.hidden = bar.hidden = false;
        const errBox = root.querySelector(".settings-load-error");
        if (errBox) errBox.remove();
        message = (write ? "已保存，" : "") + describe();
        if (write && typeof onSaved === "function") onSaved(selected ? "已保存到 " + data.self_id + " 的独立设置" : "默认设置已保存并立即生效");
      }
    } catch (err) {
      target.value = selected;
      error = err.message || "操作失败，请重试";
      if (!data) failedLoad = true;
    } finally {
      busy = false;
      if (failedLoad) showLoadFailure(error);
      else show(error || message, !!error);
    }
  }

  function load() {
    if (changed && !discardPending) {
      discardPending = true;
      reload.textContent = "确认舍弃";
      show("重新读取会丢弃未保存的修改", false);
      return Promise.resolve();
    }
    return request("load");
  }

  form.addEventListener("input", () => {
    cancelReset();
    discardPending = false;
    reload.textContent = "重新读取";
    update();
  });

  form.noValidate = true;
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (save.disabled) return;
    for (const el of controls.values()) {
      if (el.validity.valid) continue;
      selectSection(el.name.includes(".") ? el.name.split(".")[0] : "");
      el.closest(".setting-row").hidden = false;
      const details = el.closest("details");
      if (details) details.open = true;
      el.reportValidity();
      return;
    }
    request("save");
  });

  return {
    open: () => load(),
    populate,
    dirty: () => changed,
    isLoaded: () => loaded,
    selectSection: key => {
      pendingSection = null;
      selectSection(key || "");
    },
    selectBotScope: key => {
      if (!loaded) {
        target.value = key || target.value;
        return request("load", target.value || key);
      }
      return request("load", key || target.value);
    },
  };
};
