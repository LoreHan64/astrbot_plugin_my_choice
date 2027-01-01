// Keep the saved revision and all drafts in this page, never in browser storage.
window.createSettings = function createSettings(container, { get, post }) {
  const form = document.createElement("form");
  const fields = document.createElement("fieldset");
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  const bar = document.createElement("div");
  bar.className = "settings-actions panel";
  const reload = button("重新读取", load);
  const save = button("保存设置");
  save.classList.add("primary");
  save.type = "submit";
  bar.append(status, reload, save);
  form.append(fields, bar);
  const scopeBar = element("div", "panel scope-bar");
  const target = element("select");
  target.setAttribute("aria-label", "设置范围");
  target.add(new Option("全局默认", ""));
  const source = element("select");
  source.setAttribute("aria-label", "复制来源");
  const copy = button("复制到草稿", () => request("copy"));
  const reset = button("恢复跟随默认", () => {
    if (resetPending) return request("reset");
    resetPending = true;
    reset.textContent = "确认恢复";
    show("再次点击将删除本账号的独立设置，改为跟随全局默认。");
  });
  const note = element("p", "minor");
  const tools = element("div", "scope-tools");
  tools.append(source, copy, reset);
  scopeBar.append(element("strong", "", "设置范围"), target, note, tools);
  container.replaceChildren(scopeBar, form);
  let selected = "", resetPending = false, copied = false;
  const params = key => {
    if (!key) return {};
    const [platform_id, self_id] = JSON.parse(key);
    return { platform_id, self_id };
  };
  target.onchange = () => request("load", target.value);

  function populate(bots) {
    target.length = 1;
    for (const bot of bots) {
      const key = JSON.stringify([bot.platform_id, bot.self_id]);
      target.add(new Option(bot.self_id + " · " + bot.platform_id + (bot.online ? "" : "（离线）"), key));
    }
    if (selected && !Array.from(target.options).some(o => o.value === selected)) {
      const bot = params(selected);
      target.add(new Option(bot.self_id + " · " + bot.platform_id + "（离线）", selected));
    }
    if (data) refreshScope();
  }

  function describe() {
    if (!selected) return "适用于所有跟随默认设置的账号";
    return data.independent ? "当前账号使用独立设置" : "当前账号跟随全局默认，保存后将独立生效";
  }

  function refreshScope() {
    target.value = selected;
    tools.hidden = !selected;
    reset.hidden = !data.independent;
    source.replaceChildren(...Array.from(target.options)
      .filter(option => option.value && option.value !== selected)
      .map(option => new Option("从 " + option.text + " 复制", option.value)));
    source.hidden = copy.hidden = !source.length;
    note.textContent = describe();
    save.textContent = selected ? "保存到 " + data.self_id : "保存默认设置";
  }
  let data, baseline, discardPending = false, busy = false, changed = false;
  const controls = new Map();
  const sections = new Map();
  let current = "";
  const titles = { "": "好友审批", forward_settings: "消息回执", request_history: "历史记录", list_commands: "列表指令" };
  const labels = {
    chat_provider: "审批模型", persona_id: "使用人设", enable_forward: "发送审批回执",
    forward_target_umo: "接收会话 UMO", forward_via_receiving_bot: "由收到申请的 Bot 发送",
    enabled: "保存申请记录", inject_history: "让模型参考以往申请", include_reason: "包含历史判定理由",
    enable_list_commands: "允许管理员查询列表", list_private_only: "仅限私聊",
  };
  const tips = {
    forward_target_umo: "填写接收通知的会话标识，可在目标会话发送 /sid 获取。",
    forward_via_receiving_bot: "仅适用于 OneBot 会话。关闭后固定由目标会话指定的账号发送。",
    enabled: "关闭后暂停写入和查询，已保存的数据会保留。",
    inject_history: "模型审批时会将历史申请发送给所选模型。",
    retention_days: "设为 0 永久保留。重复申请次数按保留期内的记录计算。",
    enable_list_commands: "控制 /好友列表 和 /群列表，不影响面板查询。",
    list_private_only: "避免在群聊中公开好友和群信息。",
    list_max_entries: "设为 0 表示不限制。",
    list_entries_per_node: "列表按此数量拆分为合并转发节点。",
  };

  function element(tag, cls, text) {
    const el = document.createElement(tag);
    el.className = cls;
    if (text) el.textContent = text;
    return el;
  }

  function selectSection(key) {
    current = key;
    for (const [name, { panel, tab }] of sections) {
      panel.hidden = name !== key;
      tab.setAttribute("aria-pressed", String(name === key));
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
      });
      tools.append(insert);
    }
    const variables = element("details", "tokens");
    variables.append(element("summary", "", "插入变量"), tools, element("p", "minor", spec.hint));
    const example = element("details", "example");
    example.open = !prompt;
    example.append(element("summary", "", "预览示例 · 使用虚构数据"), preview);
    el.setAttribute("aria-label", spec.description);
    el.addEventListener("input", refreshPreview);
    refreshPreview();
    details.append(summary, el, variables, example);
    row.replaceChildren(details);
  }

  function button(text, handler) {
    const el = document.createElement("button");
    el.className = "btn";
    el.type = "button";
    el.textContent = text;
    if (handler) el.addEventListener("click", handler);
    return el;
  }

  function show(message, error = false) {
    status.textContent = message;
    status.classList.toggle("error", error);
    fields.disabled = reload.disabled = busy;
    target.disabled = source.disabled = copy.disabled = reset.disabled = busy || changed || !data;
    save.disabled = busy || (!changed && !(selected && data && !data.independent));
  }

  function inputFor(key, spec, value) {
    const ids = { select_provider: data.providers, select_persona: data.personas }[spec._special];
    const multiline = spec.type === "text" || key === "forward_template";
    const el = document.createElement(spec.options || ids ? "select" : multiline ? "textarea" : "input");
    if (spec.options) {
      spec.options.forEach((id, i) => el.add(new Option(spec.labels[i], id)));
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
      if (spec._special === "umo") el.placeholder = "平台 ID:FriendMessage:QQ 号";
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
    label.textContent = labels[key] || spec.description;
    row.append(label, el);
    if (tips[key]) {
      const hint = element("p", "minor", tips[key]);
      hint.id = el.id + "-hint";
      el.setAttribute("aria-describedby", hint.id);
      row.append(hint);
    }
    if (el.type === "textarea") editor(row, el, spec);
    if (key === "handling_mode") {
      const choices = element("div", "mode-options");
      choices.setAttribute("role", "group");
      choices.setAttribute("aria-label", "审批方式");
      for (const [value, name, hint] of [
        ["llm_chat", "模型判断", "结合人设与留言"],
        ["auto_accept", "自动同意", "通过全部申请"],
        ["auto_reject", "自动拒绝", "拒绝全部申请"],
      ]) {
        const option = button("", () => {
          el.value = value;
          el.dispatchEvent(new Event("input", { bubbles: true }));
        });
        option.dataset.mode = value;
        option.append(element("strong", "", name), element("span", "", hint));
        choices.append(option);
      }
      el.hidden = label.hidden = true;
      row.append(choices, element("p", "mode-note minor"));
    }
    parent.append(row);
  }

  function render(response, draft = false) {
    data = response;
    controls.clear();
    sections.clear();
    const menu = element("div", "settings-menu panel");
    fields.replaceChildren(menu);
    const basic = Object.fromEntries(Object.entries(data.schema).filter(([, spec]) => spec.type !== "object"));
    for (const [group, title] of Object.entries(titles)) {
      const panel = element("section", "panel settings-pane");
      const tab = button("", () => selectSection(group));
      const summary = element("span", "minor");
      tab.append(element("strong", "", title), summary);
      menu.append(tab);
      sections.set(group, { panel, tab, summary });
      panel.append(element("h2", "", title));
      const specs = group ? data.schema[group].items : basic;
      const keys = group === "request_history"
        ? ["enabled", "retention_days", "inject_history", "history_limit", "include_reason"]
        : Object.keys(specs);
      for (const key of keys) addField(panel, key, specs[key], group ? data.config[group] : data.config, group);
      fields.append(panel);
    }
    selectSection(current);
    copied = draft;
    if (!draft) baseline = JSON.stringify(read());
    refreshScope();
    update();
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
    for (const option of fields.querySelectorAll("[data-mode]")) {
      const active = option.dataset.mode === config.handling_mode;
      option.setAttribute("aria-pressed", String(active));
      if (active) sections.get("").summary.textContent = option.querySelector("strong").textContent;
    }
    fields.querySelector(".mode-note").textContent = model
      ? "未指定模型或人设时，跟随当前会话的默认设置。"
      : "保存后将" + sections.get("").summary.textContent + "好友申请，不调用模型。";
    sections.get("forward_settings").summary.textContent = forward.enable_forward ? "已开启" : "已关闭";
    sections.get("request_history").summary.textContent = !history.enabled ? "已关闭"
      : history.retention_days === 0 ? "永久保留" : "保留 " + (history.retention_days ?? "—") + " 天";
    sections.get("list_commands").summary.textContent = !lists.enable_list_commands ? "已关闭"
      : lists.list_private_only ? "仅限私聊" : "私聊和群聊";
    function visible(on, ...keys) {
      for (const key of keys) controls.get(key).closest(".setting-row").hidden = !on;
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
    show(changed ? "有未保存的修改，请先保存或重新读取" : describe());
  }

  function cancelReset() {
    resetPending = false;
    reset.textContent = "恢复跟随默认";
  }

  async function request(action, key = selected) {
    if (busy) return;
    discardPending = false;
    cancelReset();
    reload.textContent = "重新读取";
    busy = true;
    const write = action === "save" || action === "reset";
    show(write ? "正在保存…" : "正在读取设置…");
    let error, message;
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
        message = "已复制 " + from.self_id + " 的设置，请核对回执目标后保存";
      } else {
        selected = key;
        render(response);
        message = (write ? "已保存，" : "") + describe();
      }
    } catch (err) {
      target.value = selected;
      error = err.message || "操作失败，请重试";
    } finally {
      busy = false;
      show(error || message, !!error);
    }
  }

  function load() {
    if (changed && !discardPending) {
      discardPending = true;
      reload.textContent = "确认舍弃";
      show("重新读取会丢弃未保存的修改");
      return;
    }
    return request("load");
  }

  form.addEventListener("input", () => {
    cancelReset();
    discardPending = false;
    reload.textContent = "重新读取";
    update();
  });
  // Reveal a hidden pane before asking the browser to focus its invalid field.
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
  return { open: load, populate, dirty: () => changed };
};
