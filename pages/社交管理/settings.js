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
  container.replaceChildren(form);
  let data, baseline, discardPending = false, busy = false, changed = false;
  const controls = new Map();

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
    save.disabled = busy || !changed;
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
    label.textContent = spec.description;
    row.append(label, el);
    if (spec.hint) {
      const hint = document.createElement("p");
      hint.className = "minor";
      hint.id = el.id + "-hint";
      hint.textContent = spec.hint;
      el.setAttribute("aria-describedby", hint.id);
      if (el.type === "textarea") {
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = "模板变量与说明";
        details.append(summary, hint);
        row.append(details);
      } else row.append(hint);
    }
    parent.append(row);
  }

  function render(response) {
    data = response;
    controls.clear();
    fields.replaceChildren();
    const basic = {};
    const groups = [["", "好友审批", basic, data.config]];
    for (const [key, spec] of Object.entries(data.schema)) {
      if (spec.type === "object") groups.push([key, spec.description, spec.items, data.config[key]]);
      else basic[key] = spec;
    }
    for (const [group, title, specs, values] of groups) {
      const panel = document.createElement("section");
      panel.className = "panel";
      const heading = document.createElement("h2");
      heading.textContent = title;
      panel.append(heading);
      for (const [key, spec] of Object.entries(specs)) addField(panel, key, spec, values, group);
      fields.append(panel);
    }
    baseline = JSON.stringify(read());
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
    const target = controls.get("forward_target_umo");
    const valid = !forward.enable_forward || /^[^:\s]+:[^:\s]+:\S+$/.test(target.value);
    target.setCustomValidity(valid ? "" : "请填写完整的目标会话，格式为 平台 ID:消息类型:会话 ID");
    const prompt = controls.get("llm_prompt");
    prompt.required = config.handling_mode === "llm_chat";
    prompt.setCustomValidity(prompt.required && !prompt.value.trim() ? "请填写好友审批提示词" : "");
    changed = JSON.stringify(config) !== baseline;
    show(changed ? "有未保存的修改" : "设置对所有账号生效");
  }

  async function request(saveChanges) {
    if (busy) return;
    discardPending = false;
    reload.textContent = "重新读取";
    busy = true;
    show(saveChanges ? "正在保存…" : "正在读取设置…");
    let error;
    try {
      const response = saveChanges
        ? await post("settings", { config: read(), revision: data.revision })
        : await get("settings");
      render(response);
    } catch (err) {
      error = err.message || (saveChanges ? "保存失败，请重试" : "读取失败，请重试");
    } finally {
      busy = false;
      show(error || (saveChanges ? "已保存，对所有账号生效" : "设置对所有账号生效"), !!error);
    }
  }

  function load() {
    if (changed && !discardPending) {
      discardPending = true;
      reload.textContent = "确认舍弃";
      show("重新读取会丢弃未保存的修改");
      return;
    }
    return request(false);
  }

  form.addEventListener("input", () => {
    discardPending = false;
    reload.textContent = "重新读取";
    update();
  });
  form.addEventListener("submit", event => {
    event.preventDefault();
    if (changed) request(true);
  });
  return { open: load, dirty: () => changed };
};
