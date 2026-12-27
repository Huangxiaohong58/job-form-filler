/*
 * popup.js —— 资料管理 + 多版本切换 + 填充预览/确认/取消
 *
 * 数据只读写 chrome.storage.local；与页面之间只通过 chrome.tabs.sendMessage 通信；
 * 不发送任何网络请求，也不会替用户点击提交。
 */
(function () {
  'use strict';

  const RULES = globalThis.JobFillerRules;

  const KEYS = {
    PROFILES: 'jf_profiles',
    ACTIVE: 'jf_active_profile',
    SITE_RULES: 'jf_site_rules',
  };

  const DEFAULT_NAMES = ['技术岗版', '运营岗版', '通用版'];
  const SCALAR_FIELDS = [
    'fullName', 'gender', 'birthDate', 'phone', 'email', 'city', 'politicalStatus', 'maritalStatus',
    'expectedSalary', 'availableDate', 'acceptTravel', 'acceptOvertime', 'skills', 'awards',
  ];
  const DEGREE_OPTIONS = [['', '请选择'], ['博士', '博士'], ['硕士', '硕士'], ['本科', '本科'], ['大专', '大专'], ['高中/中专', '高中/中专'], ['其他', '其他']];
  const YES_NO_OPTIONS = [['是', '是'], ['否', '否']];
  const LONG_TEXT_KEYS = new Set(['selfEvaluation', 'skills', 'awards', 'workDescription', 'projectDescription', 'projectResult']);

  const REPEATERS = {
    education: {
      listId: 'educationList',
      title: '教育经历',
      fields: [
        { prop: 'start', label: '开始时间', type: 'text', placeholder: '如 2018.09' },
        { prop: 'end', label: '结束时间', type: 'text', placeholder: '如 2022.06' },
        { prop: 'school', label: '学校', type: 'text', placeholder: '学校全称' },
        { prop: 'major', label: '专业', type: 'text', placeholder: '专业名称' },
        { prop: 'degree', label: '学历', type: 'select', options: DEGREE_OPTIONS },
        { prop: 'fullTime', label: '是否全日制', type: 'select', options: YES_NO_OPTIONS },
      ],
      blank: function () { return { start: '', end: '', school: '', major: '', degree: '', fullTime: '是' }; },
      nonEmptyKeys: ['start', 'end', 'school', 'major', 'degree'],
    },
    work: {
      listId: 'workList',
      title: '工作 / 实习经历',
      fields: [
        { prop: 'start', label: '开始时间', type: 'text', placeholder: '如 2023.07' },
        { prop: 'end', label: '结束时间', type: 'text', placeholder: '如 2023.12 / 至今' },
        { prop: 'company', label: '公司 / 单位', type: 'text', placeholder: '公司或实习单位名称' },
        { prop: 'title', label: '职位', type: 'text', placeholder: '如 前端开发实习生' },
        { prop: 'description', label: '工作内容', type: 'textarea', placeholder: '负责的工作、使用的工具、产出与数据…', span2: true },
      ],
      blank: function () { return { start: '', end: '', company: '', title: '', description: '' }; },
      nonEmptyKeys: ['start', 'end', 'company', 'title', 'description'],
    },
    projects: {
      listId: 'projectList',
      title: '项目经历',
      fields: [
        { prop: 'name', label: '项目名称', type: 'text', placeholder: '项目名称' },
        { prop: 'role', label: '项目角色', type: 'text', placeholder: '如 核心开发 / 负责人' },
        { prop: 'start', label: '开始时间', type: 'text', placeholder: '如 2024.03' },
        { prop: 'end', label: '结束时间', type: 'text', placeholder: '如 2024.08 / 至今' },
        { prop: 'description', label: '项目描述', type: 'textarea', placeholder: '项目背景、你的职责、技术方案…', span2: true },
        { prop: 'result', label: '项目成果', type: 'textarea', placeholder: '上线效果、量化指标、获得的认可…', span2: true },
      ],
      blank: function () { return { name: '', role: '', start: '', end: '', description: '', result: '' }; },
      nonEmptyKeys: ['name', 'role', 'start', 'end', 'description', 'result'],
    },
  };

  const SOURCE_META = {
    label: { text: 'label 命中', tone: 'good' },
    aria: { text: 'aria-label 命中', tone: 'good' },
    placeholder: { text: 'placeholder 命中', tone: 'good' },
    name: { text: 'name 命中', tone: 'fair' },
    id: { text: 'id 命中', tone: 'fair' },
    nearby: { text: '附近文本 · 请核对', tone: 'warn' },
  };

  // 全部是固定 SVG 字符串，不包含任何外部数据
  const ICONS = {
    inbox: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 13.5V18a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4.5"/><path d="M4 13.5l2.2-7.2A2 2 0 0 1 8.1 5h7.8a2 2 0 0 1 1.9 1.3L20 13.5"/><path d="M4 13.5h4.2l1.2 2h5.2l1.2-2H20"/></svg>',
    lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="10.5" width="14" height="9.5" rx="2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/><circle cx="12" cy="15.2" r="1" fill="currentColor" stroke="none"/></svg>',
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="6.2"/><path d="M20 20l-4.2-4.2"/><path d="M8.4 11h5.2M11 8.4v5.2"/></svg>',
    alert: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4.5 3.8 18.5h16.4L12 4.5Z"/><path d="M12 9v4.2"/><circle cx="12" cy="15.8" r=".7" fill="currentColor" stroke="none"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.2 4.2L19 7"/></svg>',
    refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 11a7 7 0 1 0 .4 3.2"/><path d="M19 5.5V11h-5.5"/></svg>',
    doc: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3.8h7.2L18.5 8v12.2h-11.5z"/><path d="M14 3.8V8h4.5M9.5 12.2h5.5M9.5 15.4h3.6"/></svg>',
    shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3.8l7 2.7v5.3c0 4.2-2.7 7.2-7 8.5-4.3-1.3-7-4.3-7-8.5V6.5l7-2.7Z"/><path d="M9 12l2.1 2.1L15.2 10"/></svg>',
  };

  const state = {
    loaded: false,
    profiles: [],
    activeId: '',
    siteRules: {},
    activeTab: null,
    tab: 'profile',
    scanState: 'idle', // idle | scanning | ready | unsupported | error
    scanError: '',
    scan: null,
    previewItems: [],
    fillStatus: 'preview', // preview | filling | done
    cancelled: false,
    scanToken: 0,
    saveTimer: null,
    lastContentError: '',
  };

  /* ======================================================================
   * 基础工具
   * ==================================================================== */
  function $(id) { return document.getElementById(id); }

  function mk(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function makeButton(className, text, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = text;
    if (onClick) btn.addEventListener('click', onClick);
    return btn;
  }

  function textOf(value) {
    if (value === null || value === undefined) return '';
    return String(value).trim();
  }

  function formatTime(date) {
    const h = String(date.getHours()).padStart(2, '0');
    const m = String(date.getMinutes()).padStart(2, '0');
    return h + ':' + m;
  }

  function setSavedHint(text, isError) {
    const el = $('savedHint');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('error', !!isError);
  }

  let toastTimer = null;
  function showToast(text, tone) {
    const el = $('toast');
    if (!el) return;
    el.textContent = text;
    el.className = 'toast show' + (tone ? ' ' + tone : '');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast' + (tone ? ' ' + tone : ''); }, tone === 'error' ? 3600 : 2400);
  }

  function setSelectValue(select, value) {
    const val = value === null || value === undefined ? '' : String(value);
    let exists = false;
    for (let i = 0; i < select.options.length; i++) {
      if (select.options[i].value === val) { exists = true; break; }
    }
    if (!exists && val !== '') {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = val;
      select.appendChild(opt);
    }
    select.value = val;
  }

  /* ======================================================================
   * 资料数据：空数据结构 / 规范化 / 默认三版本
   * ==================================================================== */
  function blankData() {
    const data = {};
    SCALAR_FIELDS.forEach(function (key) { data[key] = ''; });
    data.selfEvaluation = { short: '', medium: '', long: '' };
    data.selfEvalLength = 'medium';
    data.education = [];
    data.work = [];
    data.projects = [];
    return data;
  }

  function normalizeRows(list, cfg) {
    if (!Array.isArray(list)) return [];
    const out = [];
    list.forEach(function (raw) {
      if (!raw || typeof raw !== 'object') return;
      const row = cfg.blank();
      cfg.fields.forEach(function (field) {
        const v = textOf(raw[field.prop]);
        if (field.prop === 'fullTime') row.fullTime = (v === '是' || v === '否') ? v : '是';
        else row[field.prop] = v;
      });
      if (cfg.nonEmptyKeys.some(function (k) { return textOf(row[k]) !== ''; })) out.push(row);
    });
    return out;
  }

  function normalizeData(raw) {
    const data = blankData();
    if (!raw || typeof raw !== 'object') return data;
    SCALAR_FIELDS.forEach(function (key) { data[key] = textOf(raw[key]); });
    if (typeof raw.selfEvaluation === 'string') {
      data.selfEvaluation.medium = textOf(raw.selfEvaluation);
    } else if (raw.selfEvaluation && typeof raw.selfEvaluation === 'object') {
      data.selfEvaluation.short = textOf(raw.selfEvaluation.short);
      data.selfEvaluation.medium = textOf(raw.selfEvaluation.medium);
      data.selfEvaluation.long = textOf(raw.selfEvaluation.long);
    }
    data.selfEvalLength = ['short', 'medium', 'long'].indexOf(raw.selfEvalLength) !== -1 ? raw.selfEvalLength : 'medium';
    data.education = normalizeRows(raw.education, REPEATERS.education);
    data.work = normalizeRows(raw.work, REPEATERS.work);
    data.projects = normalizeRows(raw.projects, REPEATERS.projects);
    return data;
  }

  function createDefaultProfiles() {
    return DEFAULT_NAMES.map(function (name, index) {
      return { id: 'profile-' + (index + 1), name: name, data: blankData() };
    });
  }

  // 固定 3 个版本槽位：旧数据缺字段会补齐，多出的截断，重复 id 重新分配
  function normalizeProfiles(raw) {
    const defaults = createDefaultProfiles();
    if (!Array.isArray(raw) || !raw.length) return defaults;
    const usedIds = new Set();
    const out = raw.slice(0, 3).map(function (item, index) {
      const entry = item && typeof item === 'object' ? item : {};
      let id = textOf(entry.id) || ('profile-' + (index + 1));
      let candidate = id;
      let n = 1;
      while (usedIds.has(candidate)) { n += 1; candidate = id + '-' + n; }
      usedIds.add(candidate);
      return {
        id: candidate,
        name: textOf(entry.name) || DEFAULT_NAMES[index] || ('版本 ' + (index + 1)),
        data: normalizeData(entry.data),
      };
    });
    // 不足 3 个时用默认版本补齐（不是“2 个也能用”的限制，而是始终保留 3 个可切换槽位）
    while (out.length < 3) {
      const fallback = defaults[out.length];
      let id = fallback.id;
      let n = 1;
      while (usedIds.has(id)) { n += 1; id = fallback.id + '-' + n; }
      usedIds.add(id);
      out.push({ id: id, name: fallback.name, data: blankData() });
    }
    return out;
  }

  function normalizeSiteRules(raw) {
    const out = {};
    if (!raw || typeof raw !== 'object') return out;
    Object.keys(raw).forEach(function (key) {
      if (typeof raw[key] === 'string') out[key] = raw[key];
    });
    return out;
  }

  function getActiveProfile() {
    if (!state.profiles.length) return null;
    let found = state.profiles.find(function (p) { return p.id === state.activeId; });
    if (!found) { found = state.profiles[0]; state.activeId = found.id; }
    return found;
  }

  function isProfileDataEmpty(profile) {
    if (!profile || !profile.data) return true;
    const d = profile.data;
    if (SCALAR_FIELDS.some(function (k) { return textOf(d[k]) !== ''; })) return false;
    if (d.selfEvaluation && ['short', 'medium', 'long'].some(function (k) { return textOf(d.selfEvaluation[k]) !== ''; })) return false;
    return !['education', 'work', 'projects'].some(function (k) { return Array.isArray(d[k]) && d[k].length > 0; });
  }

  /* ======================================================================
   * 版本下拉框与资料表单
   * ==================================================================== */
  function renderVersionSelect() {
    const select = $('profileSelect');
    if (!select) return;
    select.textContent = '';
    state.profiles.forEach(function (profile) {
      const opt = document.createElement('option');
      opt.value = profile.id;
      opt.textContent = profile.name || '未命名版本';
      select.appendChild(opt);
    });
    select.value = state.activeId;
  }

  function renderRepeater(entryKey, rows) {
    const cfg = REPEATERS[entryKey];
    const list = $(cfg.listId);
    if (!list) return;
    list.dataset.entry = entryKey;
    list.textContent = '';
    rows.forEach(function (row, index) {
      const item = mk('div', 'repeat-item');
      item.dataset.entry = entryKey;
      const head = mk('div', 'repeat-head');
      const title = mk('span', 'repeat-title');
      title.appendChild(mk('span', 'repeat-dot'));
      title.appendChild(document.createTextNode(cfg.title + ' ' + (index + 1)));
      head.appendChild(title);
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'link-btn';
      removeBtn.dataset.action = 'remove-row';
      removeBtn.dataset.entry = entryKey;
      removeBtn.dataset.index = String(index);
      removeBtn.textContent = '删除';
      removeBtn.setAttribute('aria-label', '删除' + cfg.title + ' ' + (index + 1));
      head.appendChild(removeBtn);
      item.appendChild(head);

      const grid = mk('div', 'grid-2');
      cfg.fields.forEach(function (field) {
        const wrap = mk('div', 'row-field' + (field.span2 ? ' span-2' : ''));
        wrap.appendChild(mk('span', '', field.label));
        let control;
        if (field.type === 'select') {
          control = document.createElement('select');
          field.options.forEach(function (pair) {
            const opt = document.createElement('option');
            opt.value = pair[0];
            opt.textContent = pair[1];
            control.appendChild(opt);
          });
          setSelectValue(control, row[field.prop]);
        } else if (field.type === 'textarea') {
          control = document.createElement('textarea');
          control.rows = 3;
          control.placeholder = field.placeholder || '';
          control.value = row[field.prop] === undefined ? '' : String(row[field.prop]);
        } else {
          control = document.createElement('input');
          control.type = 'text';
          control.autocomplete = 'off';
          control.placeholder = field.placeholder || '';
          control.value = row[field.prop] === undefined ? '' : String(row[field.prop]);
        }
        control.dataset.prop = field.prop;
        control.setAttribute('aria-label', cfg.title + ' ' + (index + 1) + ' ' + field.label);
        wrap.appendChild(control);
        grid.appendChild(wrap);
      });
      item.appendChild(grid);
      list.appendChild(item);
    });
  }

  function renderProfileForm() {
    const profile = getActiveProfile();
    if (!profile) return;
    const data = profile.data;
    $('versionName').value = profile.name || '';
    // 静态字段（data-field）
    document.querySelectorAll('#panelProfile [data-field]').forEach(function (el) {
      const key = el.getAttribute('data-field');
      const value = data[key];
      if (el.tagName === 'SELECT') setSelectValue(el, value === undefined || value === null ? '' : value);
      else el.value = value === undefined || value === null ? '' : String(value);
    });
    $('selfShort').value = (data.selfEvaluation && data.selfEvaluation.short) || '';
    $('selfMedium').value = (data.selfEvaluation && data.selfEvaluation.medium) || '';
    $('selfLong').value = (data.selfEvaluation && data.selfEvaluation.long) || '';
    // 多条经历：为空时保留一条空白行方便直接填写
    Object.keys(REPEATERS).forEach(function (entryKey) {
      const rows = Array.isArray(data[entryKey]) && data[entryKey].length ? data[entryKey] : [REPEATERS[entryKey].blank()];
      renderRepeater(entryKey, rows);
    });
    renderVersionSelect();
  }

  function readRepeaterRowsFromDom(entryKey) {
    const cfg = REPEATERS[entryKey];
    const rows = [];
    document.querySelectorAll('#' + cfg.listId + ' .repeat-item').forEach(function (item) {
      const row = cfg.blank();
      item.querySelectorAll('[data-prop]').forEach(function (ctrl) {
        row[ctrl.dataset.prop] = String(ctrl.value || '');
      });
      rows.push(row);
    });
    return rows;
  }

  function collectProfileFromForm() {
    const current = getActiveProfile();
    const data = blankData();
    document.querySelectorAll('#panelProfile [data-field]').forEach(function (el) {
      const key = el.getAttribute('data-field');
      data[key] = String(el.value || '').trim();
    });
    data.selfEvaluation = {
      short: String($('selfShort').value || '').trim(),
      medium: String($('selfMedium').value || '').trim(),
      long: String($('selfLong').value || '').trim(),
    };
    if (['short', 'medium', 'long'].indexOf(data.selfEvalLength) === -1) data.selfEvalLength = 'medium';
    Object.keys(REPEATERS).forEach(function (entryKey) {
      const cfg = REPEATERS[entryKey];
      const rows = readRepeaterRowsFromDom(entryKey).map(function (row) {
        const clean = cfg.blank();
        cfg.fields.forEach(function (field) { clean[field.prop] = String(row[field.prop] || '').trim(); });
        if (clean.fullTime !== '是' && clean.fullTime !== '否') clean.fullTime = '是';
        return clean;
      }).filter(function (row) {
        return cfg.nonEmptyKeys.some(function (k) { return textOf(row[k]) !== ''; });
      });
      data[entryKey] = rows;
    });
    const name = String($('versionName').value || '').trim() || '未命名版本';
    return { id: current ? current.id : state.activeId, name: name, data: data };
  }

  /* ======================================================================
   * 自动保存
   * ==================================================================== */
  function scheduleAutoSave() {
    if (!state.loaded) return;
    setSavedHint('正在保存…');
    if (state.saveTimer) clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(function () {
      state.saveTimer = null;
      saveProfileToStorage();
    }, 450);
  }

  async function saveProfileToStorage() {
    if (!state.loaded) return false;
    try {
      const profile = collectProfileFromForm();
      const index = state.profiles.findIndex(function (p) { return p.id === profile.id; });
      if (index === -1) return false;
      state.profiles[index] = profile;
      await chrome.storage.local.set({
        [KEYS.PROFILES]: state.profiles,
        [KEYS.ACTIVE]: state.activeId,
      });
      setSavedHint('已保存 ' + formatTime(new Date()));
      return true;
    } catch (err) {
      console.error('[职填助手] 保存失败', err);
      setSavedHint('保存失败', true);
      return false;
    }
  }

  async function flushSave() {
    if (state.saveTimer) {
      clearTimeout(state.saveTimer);
      state.saveTimer = null;
      return saveProfileToStorage();
    }
    // 即使没有待执行定时器，也落盘一次，保证切版本/切标签/识别前是最新表单内容
    return saveProfileToStorage();
  }

  function handleProfileInput(event) {
    const target = event.target;
    if (!state.loaded || !target) return;
    if (target.id === 'siteRulesText') return;
    if (!target.matches || !target.matches('input, textarea, select')) return;
    if (target.id === 'versionName') {
      const profile = getActiveProfile();
      if (profile) profile.name = String(target.value || '').trim() || '未命名版本';
      renderVersionSelect();
    }
    scheduleAutoSave();
  }

  function handleProfileClick(event) {
    const target = event.target;
    if (!target || !target.closest) return;
    const addBtn = target.closest('[data-action="add-row"]');
    if (addBtn) {
      const entryKey = addBtn.dataset.entry;
      const rows = readRepeaterRowsFromDom(entryKey);
      rows.push(REPEATERS[entryKey].blank());
      renderRepeater(entryKey, rows);
      scheduleAutoSave();
      const list = $(REPEATERS[entryKey].listId);
      const last = list.lastElementChild;
      if (last) {
        const firstControl = last.querySelector('input, select, textarea');
        if (firstControl) firstControl.focus();
        if (last.scrollIntoView) last.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
    const removeBtn = target.closest('[data-action="remove-row"]');
    if (removeBtn) {
      const entryKey = removeBtn.dataset.entry;
      const index = Number(removeBtn.dataset.index);
      const rows = readRepeaterRowsFromDom(entryKey);
      if (index >= 0 && index < rows.length) rows.splice(index, 1);
      if (!rows.length) rows.push(REPEATERS[entryKey].blank());
      renderRepeater(entryKey, rows);
      scheduleAutoSave();
    }
  }

  async function onSaveClick() {
    const ok = await flushSave();
    if (!ok) { showToast('保存失败，请重试', 'error'); return; }
    showToast('资料已保存', 'success');
    await scanPage({ autoSwitch: true });
  }

  async function onVersionChange() {
    const select = $('profileSelect');
    const newId = select.value;
    if (!newId || newId === state.activeId) return;
    // 先把旧版本表单内容按旧 activeId 落盘
    await flushSave();
    if (!state.profiles.some(function (p) { return p.id === newId; })) { renderVersionSelect(); return; }
    state.activeId = newId;
    try {
      await chrome.storage.local.set({ [KEYS.ACTIVE]: newId });
    } catch (err) {
      showToast('切换版本时写入存储失败', 'error');
    }
    renderProfileForm();
    // 旧版本的预览作废
    state.scanToken += 1;
    state.scan = null;
    state.previewItems = [];
    state.scanState = 'idle';
    state.cancelled = false;
    state.fillStatus = 'preview';
    state.scanError = '';
    updateFillBadge(0);
    const active = getActiveProfile();
    if (state.tab === 'fill') {
      await scanPage({ autoSwitch: false });
    } else {
      renderFillPanel();
      showToast('已切换到「' + active.name + '」', 'success');
    }
  }

  /* ======================================================================
   * 当前网站 & 站点专属映射
   * ==================================================================== */
  function isScannableUrl(url) {
    if (!/^https?:\/\//i.test(String(url || ''))) return false;
    try {
      const u = new URL(url);
      const host = u.hostname.toLowerCase();
      // 浏览器扩展商店页面禁止扩展注入脚本
      if (host === 'chromewebstore.google.com') return false;
      if (host === 'chrome.google.com' && /webstore/i.test(u.pathname)) return false;
      if (host === 'microsoftedge.microsoft.com' && /addons/i.test(u.pathname)) return false;
      return true;
    } catch (e) {
      return false;
    }
  }

  function currentHostname() {
    const tab = state.activeTab;
    if (!tab || !tab.url || !/^https?:\/\//i.test(tab.url)) return '';
    try { return new URL(tab.url).hostname.toLowerCase(); } catch (e) { return ''; }
  }

  function setSiteStatus(text, tone) {
    const el = $('siteRulesStatus');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'site-status' + (tone ? ' ' + tone : '');
  }

  function renderSiteRulesUI() {
    const host = currentHostname();
    const scannable = !!(state.activeTab && isScannableUrl(state.activeTab.url));
    const hostEl = $('siteHost');
    hostEl.textContent = host || '未识别';
    hostEl.title = host || '';
    const textarea = $('siteRulesText');
    const btn = $('saveSiteRulesBtn');
    textarea.disabled = !scannable;
    btn.disabled = !scannable;
    if (scannable) {
      textarea.value = typeof state.siteRules[host] === 'string' ? state.siteRules[host] : '';
      textarea.placeholder = '每行一条：关键词=字段键\n例如：\n毕业院校=school\n到岗时间=availableDate\n期望城市,意向城市=city';
      setSiteStatus(typeof state.siteRules[host] === 'string' && state.siteRules[host].trim() ? '当前域名已保存专属规则' : '', '');
    } else {
      textarea.value = '';
      textarea.placeholder = '当前页面不支持配置站点映射，请打开招聘网站或网申页面后再试';
      setSiteStatus('仅支持 http / https 普通网页', '');
    }
  }

  async function onSaveSiteRules() {
    const host = currentHostname();
    if (!host || !isScannableUrl(state.activeTab && state.activeTab.url)) {
      setSiteStatus('当前页面不支持保存站点映射', 'error');
      return;
    }
    const text = $('siteRulesText').value;
    const parsed = RULES.parseSiteRulesText(text);
    if (parsed.errors.length) {
      setSiteStatus('未保存：' + parsed.errors.join('；'), 'error');
      return;
    }
    const next = Object.assign({}, state.siteRules);
    if (text.trim()) next[host] = text.trim(); else delete next[host];
    try {
      await chrome.storage.local.set({ [KEYS.SITE_RULES]: next });
      state.siteRules = next;
      setSiteStatus(
        text.trim()
          ? '已保存 ' + parsed.rules.length + ' 条规则，用于 ' + host + ' 及其子域名；进入「填充预览」会按新规则重新识别'
          : '已清空当前域名的专属规则',
        'ok'
      );
    } catch (err) {
      setSiteStatus('保存失败：' + (err && err.message ? err.message : String(err)), 'error');
    }
  }

  function buildFieldKeyList() {
    const wrap = $('fieldKeyList');
    if (!wrap || wrap.dataset.built === '1') return;
    wrap.dataset.built = '1';
    RULES.FIELD_KEYS.forEach(function (key) {
      const def = RULES.FIELD_DEFS[key];
      const chip = mk('span', 'key-chip');
      chip.appendChild(mk('code', '', key));
      chip.appendChild(document.createTextNode(def.label));
      wrap.appendChild(chip);
    });
  }

  function jumpToSiteRules() {
    state.tab = 'profile';
    updateTabUI();
    const acc = $('siteRulesAcc');
    if (acc) acc.open = true;
    window.requestAnimationFrame(function () {
      if (acc && acc.scrollIntoView) acc.scrollIntoView({ block: 'start', behavior: 'smooth' });
      const textarea = $('siteRulesText');
      if (textarea && !textarea.disabled) textarea.focus({ preventScroll: true });
    });
  }

  /* ======================================================================
   * 与页面通信 & 识别流程
   * ==================================================================== */
  async function ensureContentScript(tabId) {
    state.lastContentError = '';
    try {
      const pong = await chrome.tabs.sendMessage(tabId, { type: 'JF_PING' });
      if (pong && pong.ok) return true;
    } catch (err) { /* 页面脚本尚未注入，继续走注入兜底 */ }
    try {
      await chrome.scripting.executeScript({ target: { tabId: tabId }, files: ['rules.js', 'content.js'] });
    } catch (err) {
      state.lastContentError = '浏览器禁止在此页面注入脚本（' + (err && err.message ? err.message : '未知原因') + '）';
      return false;
    }
    try {
      const pong = await chrome.tabs.sendMessage(tabId, { type: 'JF_PING' });
      if (pong && pong.ok) return true;
      state.lastContentError = '页面脚本没有响应，请刷新页面后重试';
    } catch (err) {
      state.lastContentError = '页面脚本没有响应，请刷新页面后重试';
    }
    return false;
  }

  function updateFillBadge(value) {
    const badge = $('fillBadge');
    if (!badge) return;
    const isNumber = typeof value === 'number';
    badge.textContent = isNumber ? String(value) : String(value || '…');
    badge.classList.toggle('zero', !isNumber || value <= 0);
  }

  async function scanPage(options) {
    const opts = options || {};
    const token = ++state.scanToken;
    state.cancelled = false;
    state.fillStatus = 'preview';
    state.previewItems = [];
    state.scan = null;
    state.scanError = '';

    const tab = state.activeTab;
    if (!tab || typeof tab.id !== 'number') {
      state.scanState = 'unsupported';
      state.scanError = '没有找到当前标签页';
      updateFillBadge(0);
      renderFillPanel();
      return;
    }
    if (!isScannableUrl(tab.url)) {
      state.scanState = 'unsupported';
      state.scanError = tab.url ? '当前页面不是 http / https 普通网页' : '无法读取当前标签页地址';
      updateFillBadge(0);
      renderFillPanel();
      return;
    }

    state.scanState = 'scanning';
    updateFillBadge('…');
    renderFillPanel();

    const ready = await ensureContentScript(tab.id);
    if (token !== state.scanToken) return;
    if (!ready) {
      state.scanState = 'error';
      state.scanError = state.lastContentError || '无法连接页面脚本';
      updateFillBadge(0);
      renderFillPanel();
      return;
    }

    const profile = getActiveProfile();
    let res;
    try {
      res = await chrome.tabs.sendMessage(tab.id, {
        type: 'JF_SCAN',
        profile: profile,
        siteRules: state.siteRules,
      });
    } catch (err) {
      if (token !== state.scanToken) return;
      state.scanState = 'error';
      state.scanError = '读取页面失败：' + (err && err.message ? err.message : String(err));
      updateFillBadge(0);
      renderFillPanel();
      return;
    }
    if (token !== state.scanToken) return;
    if (!res || !res.ok) {
      state.scanState = 'error';
      state.scanError = (res && res.error) || '页面没有返回识别结果';
      updateFillBadge(0);
      renderFillPanel();
      return;
    }

    state.scan = res;
    state.previewItems = (res.candidates || []).map(function (cand) {
      return Object.assign({}, cand, { checked: !!cand.defaultChecked, status: 'idle', message: '' });
    });
    state.scanState = 'ready';
    state.fillStatus = 'preview';
    updateFillBadge(state.previewItems.length);
    renderFillPanel();

    if (opts.autoSwitch && state.previewItems.length > 0 && state.tab === 'profile') {
      await switchTab('fill', { skipScan: true });
    }
  }

  /* ======================================================================
   * 标签页与底栏
   * ==================================================================== */
  function updateTabUI() {
    const isProfile = state.tab === 'profile';
    const tabProfile = $('tabProfile');
    const tabFill = $('tabFill');
    tabProfile.classList.toggle('active', isProfile);
    tabFill.classList.toggle('active', !isProfile);
    tabProfile.setAttribute('aria-selected', isProfile ? 'true' : 'false');
    tabFill.setAttribute('aria-selected', isProfile ? 'false' : 'true');
    $('panelProfile').classList.toggle('hidden', !isProfile);
    $('panelFill').classList.toggle('hidden', isProfile);
    $('footerProfile').classList.toggle('hidden', !isProfile);
    if (isProfile) $('footerFill').classList.add('hidden');
    else updateFillFooter();
  }

  function checkedCount() {
    return state.previewItems.filter(function (i) { return i.checked; }).length;
  }

  function updateFillFooter() {
    const footer = $('footerFill');
    if (!footer) return;
    const shouldShow = state.tab === 'fill' && !state.cancelled && state.previewItems.length > 0;
    if (!shouldShow) { footer.classList.add('hidden'); return; }
    footer.classList.remove('hidden');
    const left = $('fillBtnLeft');
    const right = $('fillBtnRight');
    if (state.fillStatus === 'done') {
      left.disabled = false;
      right.disabled = false;
      left.textContent = '重新识别';
      right.textContent = '完成';
      return;
    }
    const count = checkedCount();
    if (state.fillStatus === 'filling') {
      left.disabled = true;
      right.disabled = true;
      left.textContent = '取消';
      right.textContent = '正在填入…';
      return;
    }
    left.disabled = false;
    left.textContent = '取消';
    right.disabled = count === 0;
    right.textContent = count === 0 ? '请先勾选字段' : '确认填入 ' + count + ' 项';
  }

  async function switchTab(tab, options) {
    const opts = options || {};
    if (tab === state.tab && !opts.force) return;
    if (tab === 'fill') {
      if (!opts.skipScan) {
        await flushSave();
        state.tab = 'fill';
        updateTabUI();
        await scanPage({ autoSwitch: false });
        return;
      }
      await flushSave();
      state.tab = 'fill';
      updateTabUI();
      renderFillPanel();
      return;
    }
    state.tab = 'profile';
    updateTabUI();
  }

  /* ======================================================================
   * 填充预览渲染
   * ==================================================================== */
  function emptyState(config) {
    const wrap = mk('div', 'empty-state');
    const icon = mk('div', 'empty-icon' + (config.tone ? ' ' + config.tone : ''));
    icon.innerHTML = ICONS[config.icon] || ICONS.inbox;
    wrap.appendChild(icon);
    wrap.appendChild(mk('h3', 'empty-title', config.title || ''));
    if (config.desc) wrap.appendChild(mk('p', 'empty-desc', config.desc));
    if (config.actions && config.actions.length) {
      const actions = mk('div', 'empty-actions');
      config.actions.forEach(function (action, index) {
        const btn = makeButton('btn ' + (index === 0 ? (action.primary === false ? 'soft' : 'primary') : 'soft'), action.label, action.onClick);
        actions.appendChild(btn);
      });
      wrap.appendChild(actions);
    }
    return wrap;
  }

  function selectedCountText() {
    const info = $('selectionInfo');
    if (!info) return;
    const count = checkedCount();
    info.textContent = '';
    info.appendChild(document.createTextNode('已勾选 '));
    const strong = document.createElement('b');
    strong.textContent = String(count);
    info.appendChild(strong);
    info.appendChild(document.createTextNode(' / ' + state.previewItems.length + ' 项'));
  }

  function setAllChecked(checked) {
    if (state.fillStatus !== 'preview') return;
    state.previewItems.forEach(function (item) { item.checked = checked; });
    renderFillPanel();
  }

  function createCandidateCard(item, locked) {
    const card = mk('div', 'cand');
    card.dataset.id = item.id;
    if (!item.checked) card.classList.add('unchecked');
    if (item.status === 'success') card.classList.add('is-success');
    if (item.status === 'error') card.classList.add('is-error');

    const head = mk('div', 'cand-head');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'cand-check';
    checkbox.checked = !!item.checked;
    checkbox.disabled = locked;
    checkbox.setAttribute('aria-label', '填入「' + item.fieldLabel + '」');
    head.appendChild(checkbox);
    head.appendChild(mk('span', 'cand-field', item.fieldLabel));
    const meta = SOURCE_META[item.source] || { text: '已匹配', tone: 'fair' };
    head.appendChild(mk('span', 'tag ' + meta.tone, meta.text));
    if (item.via === 'site') head.appendChild(mk('span', 'tag site', '站点规则'));
    if (item.status === 'success') head.appendChild(mk('span', 'cand-status success', '已填入'));
    else if (item.status === 'error') head.appendChild(mk('span', 'cand-status error', '未填入'));
    card.appendChild(head);

    const main = mk('div', 'cand-main');
    const pageRow = mk('div', 'cand-page');
    pageRow.appendChild(mk('span', 'cand-page-label', '页面字段'));
    const pageText = mk('span', 'cand-page-text', item.pageLabel || '未提供标签');
    pageText.title = item.pageLabel || '';
    pageRow.appendChild(pageText);
    main.appendChild(pageRow);

    const editorWrap = mk('div', 'cand-editor');
    let editor;
    const hasOptions = Array.isArray(item.options) && item.options.length > 0;
    if (hasOptions) {
      editor = document.createElement('select');
      item.options.forEach(function (opt) {
        const optionEl = document.createElement('option');
        optionEl.value = opt.value;
        optionEl.textContent = opt.label;
        editor.appendChild(optionEl);
      });
      editor.value = item.value;
    } else {
      const valueText = item.value === undefined || item.value === null ? '' : String(item.value);
      const useTextarea = item.kind === 'textarea' || valueText.length > 48 || LONG_TEXT_KEYS.has(item.fieldKey);
      editor = document.createElement(useTextarea ? 'textarea' : 'input');
      if (useTextarea) {
        editor.rows = Math.min(5, Math.max(2, Math.ceil(valueText.length / 34)));
      } else {
        editor.type = 'text';
        editor.autocomplete = 'off';
      }
      editor.value = valueText;
    }
    editor.disabled = locked || !item.checked;
    editor.setAttribute('aria-label', item.fieldLabel + ' 的填入内容');
    function onEdit() {
      if (locked) return;
      item.value = editor.value;
      editor.classList.remove('invalid');
    }
    editor.addEventListener('input', onEdit);
    editor.addEventListener('change', onEdit);
    editorWrap.appendChild(editor);
    main.appendChild(editorWrap);

    if (item.status === 'error' && item.message) {
      main.appendChild(mk('div', 'cand-error', '未填入：' + item.message));
    }
    card.appendChild(main);

    checkbox.addEventListener('change', function () {
      if (locked) return;
      item.checked = checkbox.checked;
      card.classList.toggle('unchecked', !item.checked);
      editor.disabled = !item.checked;
      selectedCountText();
      updateFillFooter();
    });
    return card;
  }

  function renderFillPanel() {
    const body = $('fillBody');
    if (!body) return;
    body.textContent = '';

    if (state.scanState === 'scanning') {
      const wrap = mk('div', 'scan-loading');
      wrap.appendChild(mk('div', 'spinner'));
      wrap.appendChild(mk('div', 'scan-loading-title', '正在识别当前页面的表单字段'));
      wrap.appendChild(mk('div', 'scan-loading-desc', '只读扫描，不会修改页面；识别完成后先给你预览确认'));
      const skeleton = mk('div', 'skeleton-list');
      for (let i = 0; i < 3; i++) skeleton.appendChild(mk('div', 'skeleton'));
      wrap.appendChild(skeleton);
      body.appendChild(wrap);
      if (state.tab === 'fill') updateFillFooter();
      return;
    }

    if (state.cancelled) {
      body.appendChild(emptyState({
        icon: 'shield',
        tone: 'good',
        title: '已取消本次填充',
        desc: '页面没有被修改，未勾选或取消的字段都不会写入。需要时可以重新识别，或关闭弹窗。',
        actions: [{ label: '重新识别', onClick: onRescanClick }],
      }));
      if (state.tab === 'fill') updateFillFooter();
      return;
    }

    if (state.scanState === 'unsupported') {
      body.appendChild(emptyState({
        icon: 'lock',
        tone: 'muted',
        title: '当前页面不支持填充',
        desc: '扩展只能读取普通网页（http / https）。浏览器内置页、扩展商店、PDF 阅读器和本地文件页面无法注入脚本，请打开招聘网站或网申页面后再点击扩展图标。',
        actions: [{ label: '重新检测', onClick: onRescanClick }],
      }));
      if (state.tab === 'fill') updateFillFooter();
      return;
    }

    if (state.scanState === 'error') {
      body.appendChild(emptyState({
        icon: 'alert',
        tone: 'warn',
        title: '没有读到页面表单',
        desc: (state.scanError || '无法连接当前页面。') + '\n\n可以刷新页面后重试；如果仍然失败，请确认当前页面是招聘网站或网申表单。',
        actions: [{ label: '重新识别', onClick: onRescanClick }],
      }));
      if (state.tab === 'fill') updateFillFooter();
      return;
    }

    if (state.scanState === 'idle') {
      body.appendChild(emptyState({
        icon: 'search',
        title: '准备识别当前页面',
        desc: '点击按钮扫描当前页面的表单字段，生成预览后再由你决定填入哪些内容。',
        actions: [{ label: '开始识别', onClick: onRescanClick }],
      }));
      if (state.tab === 'fill') updateFillFooter();
      return;
    }

    // scanState === 'ready'
    const profile = getActiveProfile();
    if (!state.previewItems.length) {
      const profileEmpty = isProfileDataEmpty(profile);
      const stats = (state.scan && state.scan.stats) || { controls: 0, skipped: {} };
      const skipped = stats.skipped || {};
      let title;
      let desc;
      let actions;
      if (profileEmpty) {
        title = '当前版本还没有资料';
        desc = '「' + (profile ? profile.name : '当前版本') + '」还是空的。先到「资料编辑」填写并保存，再回来识别页面，扩展才知道每个字段该填什么。';
        actions = [
          { label: '去填写资料', onClick: onGoProfileClick },
          { label: '重新识别', onClick: onRescanClick, primary: false },
        ];
      } else {
        title = '没有匹配到可填字段';
        desc = stats.controls === 0
          ? '当前页面没有找到 input、textarea、select 等表单控件。\n如果表单在 iframe 或弹窗里，扩展暂时读不到，需要手动填写。'
          : '页面共有 ' + stats.controls + ' 个控件，但没有字段匹配到当前版本「' + (profile ? profile.name : '') + '」里的资料。\n常见原因是表单在 iframe / 弹窗中、字段藏在自定义组件里，或字段写法比较特殊。可以为当前网站补充专属关键词后再试。';
        if (skipped.sensitive > 0) desc += '\n已自动跳过 ' + skipped.sensitive + ' 个敏感控件（密码 / 验证码 / 支付 / 协议等）。';
        actions = [
          { label: '重新识别', onClick: onRescanClick },
          { label: '配置本站关键词', onClick: jumpToSiteRules },
        ];
      }
      body.appendChild(emptyState({
        icon: 'search',
        tone: profileEmpty ? 'warn' : 'muted',
        title: title,
        desc: desc,
        actions: actions,
      }));
      if (state.tab === 'fill') updateFillFooter();
      return;
    }

    const items = state.previewItems;
    const locked = state.fillStatus !== 'preview';
    const stats = (state.scan && state.scan.stats) || { skipped: {} };
    const skipped = stats.skipped || {};
    const profileName = (state.scan && state.scan.profileName) || (profile ? profile.name : '');
    const host = (state.scan && state.scan.page && state.scan.page.hostname) || currentHostname() || '当前页面';

    // 摘要
    const summary = mk('div', 'scan-summary');
    const summaryMain = mk('div', 'scan-summary-main');
    const summaryTitle = mk('div', 'scan-summary-title');
    summaryTitle.appendChild(document.createTextNode('识别到'));
    summaryTitle.appendChild(mk('span', 'count-pill', String(items.length)));
    summaryTitle.appendChild(document.createTextNode('个可填字段'));
    summaryMain.appendChild(summaryTitle);
    summaryMain.appendChild(mk('div', 'scan-summary-sub', '当前版本「' + profileName + '」 · ' + host));
    summary.appendChild(summaryMain);
    const rescanBtn = makeButton('rescan-btn', '重新识别', onRescanClick);
    rescanBtn.insertAdjacentHTML('afterbegin', ICONS.refresh);
    rescanBtn.disabled = state.fillStatus === 'filling';
    rescanBtn.title = '重新读取当前页面并生成预览';
    summary.appendChild(rescanBtn);
    body.appendChild(summary);

    // 安全提示 / 站点规则提示
    const notes = [];
    if (skipped.sensitive > 0) notes.push('已自动跳过 ' + skipped.sensitive + ' 个敏感控件（密码 / 验证码 / 支付 / 协议等）');
    if (skipped.nonFillable > 0) notes.push(skipped.nonFillable + ' 个隐藏、禁用或不支持的控件未处理');
    if (skipped.option > 0) notes.push(skipped.option + ' 个字段因页面选项与资料不一致未生成');
    if (state.scan && state.scan.siteRulesMatched && state.scan.siteRulesMatched.length) {
      notes.push('已应用站点专属规则：' + state.scan.siteRulesMatched.join('、'));
    }
    if (notes.length) body.appendChild(mk('div', 'scan-note', notes.join('；') + '。'));

    // 结果横幅
    if (state.fillStatus === 'done') {
      const successCount = items.filter(function (i) { return i.status === 'success'; }).length;
      const errorCount = items.filter(function (i) { return i.status === 'error'; }).length;
      const banner = mk('div', 'result-banner ' + (errorCount > 0 ? 'warn' : 'success'));
      const icon = mk('div', 'result-banner-icon');
      icon.innerHTML = errorCount > 0 ? ICONS.alert : ICONS.check;
      banner.appendChild(icon);
      const bannerText = mk('div');
      bannerText.appendChild(mk('div', 'result-banner-title',
        errorCount > 0 ? '已填入 ' + successCount + ' 项，' + errorCount + ' 项未成功' : '已填入 ' + successCount + ' 项'));
      bannerText.appendChild(mk('div', 'result-banner-desc',
        errorCount > 0
          ? '未成功的字段见下方红色提示，可重新识别后重试或手动补填。请回到页面核对内容，并手动点击提交；扩展不会自动提交。'
          : '请回到页面核对已填内容，确认无误后手动点击提交。扩展不会自动提交，也不会修改未勾选的字段。'));
      banner.appendChild(bannerText);
      body.appendChild(banner);
    }

    // 工具栏
    const toolbar = mk('div', 'list-toolbar');
    const info = mk('span', '');
    info.id = 'selectionInfo';
    toolbar.appendChild(info);
    const tools = mk('div', 'toolbar-actions');
    const allBtn = makeButton('text-btn', '全选', function () { setAllChecked(true); });
    const noneBtn = makeButton('text-btn', '全不选', function () { setAllChecked(false); });
    allBtn.disabled = locked;
    noneBtn.disabled = locked;
    tools.appendChild(allBtn);
    tools.appendChild(noneBtn);
    toolbar.appendChild(tools);
    body.appendChild(toolbar);

    const list = mk('div', 'candidate-list');
    items.forEach(function (item) { list.appendChild(createCandidateCard(item, locked)); });
    body.appendChild(list);

    selectedCountText();
    if (state.tab === 'fill') updateFillFooter();
  }

  async function onRescanClick() {
    if (state.fillStatus === 'filling') return;
    await flushSave();
    await scanPage({ autoSwitch: false });
  }

  function onGoProfileClick() {
    state.tab = 'profile';
    updateTabUI();
    const panel = $('panelProfile');
    if (panel) panel.scrollTop = 0;
    const nameInput = $('fullName');
    if (nameInput) nameInput.focus();
  }

  /* ======================================================================
   * 确认 / 取消 / 填入
   * ==================================================================== */
  function cancelPreview() {
    if (state.fillStatus !== 'preview') return;
    state.cancelled = true;
    state.previewItems = [];
    state.fillStatus = 'preview';
    updateFillBadge(0);
    renderFillPanel();
    showToast('已取消，页面未做任何修改');
  }

  async function confirmFill() {
    if (state.fillStatus !== 'preview') return;
    const checked = state.previewItems.filter(function (i) { return i.checked; });
    if (!checked.length) {
      showToast('请至少勾选一个要填入的字段', 'warn');
      return;
    }
    // 校验 + 归一化
    let invalid = null;
    checked.forEach(function (item) {
      if (Array.isArray(item.options) && item.options.length) {
        if (item.value === '' || item.value === null || item.value === undefined) invalid = invalid || item;
      } else {
        const trimmed = String(item.value === null || item.value === undefined ? '' : item.value).trim();
        item.value = trimmed;
        if (!trimmed) invalid = invalid || item;
      }
    });
    if (invalid) {
      renderFillPanel();
      const card = document.querySelector('.cand[data-id="' + invalid.id + '"]');
      if (card) {
        if (card.scrollIntoView) card.scrollIntoView({ block: 'center' });
        const editor = card.querySelector('.cand-editor input, .cand-editor textarea, .cand-editor select');
        if (editor) {
          editor.classList.add('invalid');
          editor.focus();
        }
      }
      showToast('「' + invalid.fieldLabel + '」的内容不能为空，请填写或取消勾选', 'warn');
      return;
    }
    const tab = state.activeTab;
    if (!tab || typeof tab.id !== 'number') {
      showToast('当前标签页不可用', 'error');
      return;
    }

    state.fillStatus = 'filling';
    renderFillPanel();
    try {
      const res = await chrome.tabs.sendMessage(tab.id, {
        type: 'JF_FILL',
        items: checked.map(function (item) { return { id: item.id, value: item.value }; }),
      });
      if (!res || !res.ok) throw new Error((res && res.error) || '页面没有响应');
      const resultMap = new Map();
      (res.results || []).forEach(function (r) { resultMap.set(r.id, r); });
      state.previewItems.forEach(function (item) {
        const r = resultMap.get(item.id);
        if (r) {
          item.status = r.ok ? 'success' : 'error';
          item.message = r.message || '';
        }
      });
      state.fillStatus = 'done';
      renderFillPanel();
      const failed = state.previewItems.filter(function (i) { return i.status === 'error'; }).length;
      const ok = state.previewItems.filter(function (i) { return i.status === 'success'; }).length;
      showToast(failed > 0 ? '已填入 ' + ok + ' 项，' + failed + ' 项未成功' : '已填入页面，请核对后手动提交', failed > 0 ? 'warn' : 'success');
    } catch (err) {
      state.fillStatus = 'preview';
      renderFillPanel();
      showToast('填入失败：' + (err && err.message ? err.message : String(err)) + '。可点「重新识别」后重试', 'error');
    }
  }

  function onFillLeftClick() {
    if (state.fillStatus === 'done') { onRescanClick(); return; }
    if (state.fillStatus === 'preview') { cancelPreview(); return; }
    // filling 状态下按钮已禁用，这里不处理
  }

  function onFillRightClick() {
    if (state.fillStatus === 'done') { window.close(); return; }
    if (state.fillStatus === 'preview') { confirmFill(); return; }
  }

  /* ======================================================================
   * 初始化
   * ==================================================================== */
  function bindEvents() {
    $('tabProfile').addEventListener('click', function () { switchTab('profile'); });
    $('tabFill').addEventListener('click', function () { switchTab('fill'); });
    $('profileSelect').addEventListener('change', onVersionChange);
    const panelProfile = $('panelProfile');
    panelProfile.addEventListener('input', handleProfileInput);
    panelProfile.addEventListener('change', handleProfileInput);
    panelProfile.addEventListener('click', handleProfileClick);
    $('saveBtn').addEventListener('click', onSaveClick);
    $('saveSiteRulesBtn').addEventListener('click', onSaveSiteRules);
    $('fillBtnLeft').addEventListener('click', onFillLeftClick);
    $('fillBtnRight').addEventListener('click', onFillRightClick);
  }

  async function init() {
    bindEvents();
    try {
      const results = await Promise.all([
        chrome.storage.local.get([KEYS.PROFILES, KEYS.ACTIVE, KEYS.SITE_RULES]),
        chrome.tabs.query({ active: true, currentWindow: true }),
      ]);
      const stored = results[0] || {};
      const tabs = results[1] || [];

      state.siteRules = normalizeSiteRules(stored[KEYS.SITE_RULES]);
      state.profiles = normalizeProfiles(stored[KEYS.PROFILES]);
      const storedActive = stored[KEYS.ACTIVE];
      state.activeId = state.profiles.some(function (p) { return p.id === storedActive; })
        ? storedActive
        : state.profiles[0].id;
      state.activeTab = tabs[0] || null;

      buildFieldKeyList();
      renderVersionSelect();
      renderProfileForm();
      renderSiteRulesUI();
      state.loaded = true;

      // 首次打开或旧数据不完整时，把默认的三版本结构和当前版本写回本地
      if (!Array.isArray(stored[KEYS.PROFILES]) || !stored[KEYS.PROFILES].length || stored[KEYS.ACTIVE] !== state.activeId) {
        try {
          await chrome.storage.local.set({ [KEYS.PROFILES]: state.profiles, [KEYS.ACTIVE]: state.activeId });
        } catch (err) { /* 保存失败不影响当前会话使用 */ }
      }

      setSavedHint('已载入本地资料');
      updateTabUI();
      renderFillPanel();
      // 打开弹窗即自动识别当前页面；有匹配字段时自动切到预览
      await scanPage({ autoSwitch: true });
    } catch (err) {
      console.error('[职填助手] 初始化失败', err);
      state.scanState = 'error';
      state.scanError = '初始化失败：' + (err && err.message ? err.message : String(err));
      setSavedHint('加载失败', true);
      state.tab = 'fill';
      try { updateTabUI(); renderFillPanel(); } catch (e2) { /* 忽略二次渲染错误 */ }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
