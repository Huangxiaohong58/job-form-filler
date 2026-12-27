/*
 * content.js —— 页面字段扫描、匹配、预览登记、确认后填充
 *
 * 安全承诺：
 * - 扫描阶段只读 DOM，不修改任何输入框
 * - 只有 popup 在用户点击「确认填入」后发来 JF_FILL 消息，才写入被勾选的元素
 * - 永不上传数据、永不点击提交按钮、密码/验证码/支付/协议类控件在扫描阶段直接跳过
 */
(function () {
  'use strict';

  const RULES = globalThis.JobFillerRules;
  if (!RULES) return;
  if (globalThis.__JOB_FILLER_CONTENT_READY__) return;

  const TEXT_INPUT_TYPES = ['text', 'email', 'tel', 'number', 'search', 'date', 'month'];
  const SKIP_INPUT_TYPES = ['hidden', 'file', 'submit', 'button', 'reset', 'image', 'color', 'range', 'time', 'week', 'datetime-local', 'url'];
  const UI_TEXT_RE = /^(必填|选填|required|optional|\*|：|:)$/i;

  /* ------------------------------ 安全规则 ------------------------------ */
  const PASSWORD_RE = /密码|password|passcode|passwd|\bpwd\b|pin码/i;
  const CAPTCHA_RE = /验证码|校验码|动态码|短信码|语音码|图形码|图片码|人机验证|滑块验证|captcha|verification code|verify code|\bverification\b|\bverify\b|one[-\s]?time code|\botp\b|\bsms code\b|\bauth code\b|\bsecurity code\b/i;
  const PAYMENT_RE = /银行卡|银行账号|银行帐号|银行账户|卡号|信用卡|储蓄卡|借记卡|开户行|开户银行|开户名|收款人|收款账号|付款|支付|快捷支付|云闪付|信用卡有效期|安全码|cvv|cvc|credit card|debit card|card number|card no|bank account|bank card|account number|routing number|iban|swift|payment|paypal|alipay|billing/i;
  const AGREEMENT_RE = /协议|隐私政策|隐私条款|用户条款|服务条款|条款|声明|授权书|授权|同意书|我已阅读|已阅读|阅读并同意|同意以上|知悉|须知|诚信承诺|承诺书|承诺|本人保证|保证以上|agree|agreement|terms|privacy|consent|i have read|authorize|authorization|certify|declaration/i;

  /* ------------------------------ 扫描状态 ------------------------------ */
  let scanSequence = 0;
  let registry = new Map(); // id -> { kind, el, options? }
  let activeSiteRules = null;

  /* ------------------------------ 基础工具 ------------------------------ */
  function cleanText(value) {
    return String(value === null || value === undefined ? '' : value).replace(/\s+/g, ' ').trim();
  }

  function truncate(text, max) {
    const s = String(text || '');
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }

  function hasMeaningfulChars(text) {
    return /[A-Za-z0-9\u3400-\u9fff]/.test(text);
  }

  function getWindow(el) {
    return (el && el.ownerDocument && el.ownerDocument.defaultView) || globalThis;
  }

  function getComputedStyleSafe(el) {
    const win = getWindow(el);
    try {
      return win.getComputedStyle ? win.getComputedStyle(el) : null;
    } catch (e) {
      return null;
    }
  }

  // 可见 + 未禁用；布局信息用 getClientRects 判断，display:none / 折叠容器里的控件会被排除
  function isInteractable(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.disabled) return false;
    if (el.hidden) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
    if (typeof el.closest === 'function' && el.closest('[hidden]')) return false;
    const style = getComputedStyleSafe(el);
    if (style && (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse')) return false;
    if (typeof el.getClientRects === 'function') {
      let rects = null;
      try { rects = el.getClientRects(); } catch (e) { rects = null; }
      if (rects && rects.length === 0) return false;
    }
    return true;
  }

  function pushSignal(signals, source, text) {
    let t = cleanText(text);
    if (!t) return;
    if (t.length > 160) t = t.slice(0, 160);
    for (let i = 0; i < signals.length; i++) {
      if (signals[i].source === source && signals[i].text === t) return;
    }
    signals.push({ source: source, text: t });
  }

  /* ------------------------------ 文本与标签提取 ------------------------------ */
  function getOwnLabels(el) {
    const doc = el.ownerDocument;
    const out = [];
    function add(text) {
      const t = cleanText(text);
      if (t && t.length <= 120 && out.indexOf(t) === -1) out.push(t);
    }
    // 1) aria-labelledby 指向的元素
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      labelledBy.split(/\s+/).forEach(function (id) {
        if (!id) return;
        const target = doc.getElementById(id);
        if (target) add(target.textContent);
      });
    }
    // 2) 原生 labels（label[for] 与包裹式 label 都包含在内）
    if (el.labels && el.labels.length) {
      for (let i = 0; i < el.labels.length; i++) add(el.labels[i].textContent);
    }
    return out;
  }

  // 说明 / 提示类元素（如 .hint、.help-text、错误提示）不应被当成字段标签
  function isHintLike(el) {
    const text = (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '');
    return /(^|[^a-z])(hint|help|tips?|desc(ription)?|note|msg|message|error|explain|assist|tooltip)([^a-z]|$)/i.test(text);
  }

  function isLabelLike(el) {
    const tag = el.tagName;
    if (tag === 'LABEL' || tag === 'LEGEND' || tag === 'DT' || tag === 'TH') return true;
    const role = el.getAttribute('role') || '';
    if (role === 'heading' || role === 'term') return true;
    const text = (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '');
    return /label|title|heading|field-name|item-name/i.test(text);
  }

  function isHeadingLike(el) {
    const tag = el.tagName;
    if (tag === 'H1' || tag === 'H2' || tag === 'H3' || tag === 'H4' || tag === 'H5' || tag === 'H6' || tag === 'LEGEND' || tag === 'CAPTION') return true;
    if ((el.getAttribute('role') || '') === 'heading') return true;
    const text = (el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '');
    return /title|header|heading|caption/i.test(text);
  }

  // 视觉上紧挨着输入框的 label（没有 for、也不是包裹式 label 的常见写法）
  function getSiblingLabelText(el) {
    const doc = el.ownerDocument;
    let node = el.parentElement;
    for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
      if (node === doc.body || node === doc.documentElement) break;
      if (depth === 0) {
        let direct = '';
        for (let i = 0; i < node.childNodes.length; i++) {
          if (node.childNodes[i].nodeType === 3) direct += ' ' + node.childNodes[i].nodeValue;
        }
        direct = cleanText(direct);
        if (direct && direct.length <= 50 && hasMeaningfulChars(direct)) return direct;
      }
      const children = node.children || [];
      for (let i = 0; i < children.length; i++) {
        const child = children[i];
        if (child === el || child.contains(el)) continue;
        if (child.querySelector && child.querySelector('input, select, textarea')) continue;
        const labelLike = isLabelLike(child);
        if (!labelLike && isHintLike(child)) continue;
        if (!labelLike && depth > 1) continue;
        const text = cleanText(child.textContent);
        if (text && text.length <= 50 && hasMeaningfulChars(text)) return text;
      }
    }
    return '';
  }

  // 附近文本：只在包含控件很少的小容器里取，避免抓到整段页面文字造成误匹配
  function getNearbyText(el) {
    const doc = el.ownerDocument;
    let node = el.parentElement;
    for (let depth = 0; node && depth < 3; depth++, node = node.parentElement) {
      if (node === doc.body || node === doc.documentElement) break;
      const controls = node.querySelectorAll('input:not([type="hidden"]), select, textarea');
      if (controls.length <= 2) {
        const text = cleanText(node.textContent);
        if (text && text.length <= 120) return text;
      }
    }
    return '';
  }

  // 采集「教育 / 工作 / 项目」区块线索：最近的 class/id、标题、fieldset legend 等
  function getSectionContext(el) {
    const doc = el.ownerDocument;
    const parts = [];
    function add(value) {
      const t = cleanText(value);
      if (t && t.length <= 80 && parts.indexOf(t) === -1) parts.push(t);
    }
    const fieldset = el.closest ? el.closest('fieldset') : null;
    if (fieldset) {
      for (let i = 0; i < fieldset.children.length; i++) {
        if (fieldset.children[i].tagName === 'LEGEND') add(fieldset.children[i].textContent);
      }
    }
    let node = el.parentElement;
    for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
      if (node === doc.body || node === doc.documentElement) break;
      add(node.getAttribute('aria-label') || '');
      add(node.getAttribute('data-section') || '');
      add((node.id || '') + ' ' + (typeof node.className === 'string' ? node.className : ''));
      // 上方紧邻的标题（最多回看 2 个兄弟）
      let prev = node.previousElementSibling;
      for (let step = 0; prev && step < 2; step++, prev = prev.previousElementSibling) {
        if (isHeadingLike(prev)) { add(prev.textContent); break; }
      }
      // 同一容器内、不包含当前控件的标题（如 section > h3 + .row）
      for (let i = 0; i < node.children.length; i++) {
        const child = node.children[i];
        if (child.contains(el)) continue;
        if (isHeadingLike(child)) add(child.textContent);
        if (parts.length > 12) break;
      }
      if (parts.length > 12) break;
    }
    return parts.join(' | ');
  }

  function getSelectPlaceholder(el) {
    if (!el.options || !el.options.length) return '';
    const first = el.options[0];
    if (el.value === '' || first.disabled || first.hidden) {
      const text = cleanText(first.textContent || first.label || '');
      if (text && (first.value === '' || first.disabled || /请选择|选择|select/i.test(text))) return text;
    }
    return '';
  }

  function getTextSignals(el) {
    const tag = el.tagName;
    const signals = [];
    const ownLabels = getOwnLabels(el);
    ownLabels.forEach(function (t) { pushSignal(signals, 'label', t); });
    const sibling = getSiblingLabelText(el);
    if (sibling) pushSignal(signals, 'label', sibling);
    const aria = cleanText(el.getAttribute('aria-label'));
    if (aria) pushSignal(signals, 'aria', aria);
    let placeholder = '';
    if (tag === 'SELECT') placeholder = getSelectPlaceholder(el);
    else placeholder = cleanText(el.getAttribute('placeholder') || el.getAttribute('aria-placeholder') || '');
    if (placeholder) pushSignal(signals, 'placeholder', placeholder);
    const name = cleanText(el.getAttribute('name'));
    if (name) pushSignal(signals, 'name', name);
    if (el.id) pushSignal(signals, 'id', el.id);
    const nearby = getNearbyText(el);
    if (nearby) pushSignal(signals, 'nearby', nearby);
    return signals;
  }

  /* ------------------------------ 单选框 / 复选框 ------------------------------ */
  function getRadioOptionLabel(radio) {
    const labels = getOwnLabels(radio);
    if (labels.length) return truncate(labels[0], 60);
    const aria = cleanText(radio.getAttribute('aria-label'));
    if (aria) return truncate(aria, 60);
    // 紧跟其后的文本节点：<input type="radio"> 男
    let text = '';
    let n = radio.nextSibling;
    while (n && (n.nodeType === 3 || (n.nodeType === 1 && !n.matches('input, select, textarea, button')))) {
      if (n.nodeType === 3) text += ' ' + n.nodeValue;
      else if (n.nodeType === 1) text += ' ' + n.textContent;
      n = n.nextSibling;
      if (text.length > 60) break;
    }
    text = cleanText(text);
    if (text && hasMeaningfulChars(text)) return truncate(text, 60);
    const value = cleanText(radio.value);
    if (value && value !== 'on') return truncate(value, 40);
    return '';
  }

  // 判断候选文本是否位于某个「选项容器」里：从候选元素向上找到 node 的直接子分支，
  // 如果该分支包含任一 radio，说明它是某个选项的包装层（如 <label><input>男</label>）
  function isInOptionBranch(candidate, node, radios) {
    let child = candidate;
    while (child.parentElement && child.parentElement !== node) child = child.parentElement;
    if (child.parentElement !== node) return false;
    for (let i = 0; i < radios.length; i++) {
      if (child.contains(radios[i])) return true;
    }
    return false;
  }

  // 取单选组的题干（如「性别」「是否全日制」），排除各个选项自身的文字
  function getRadioGroupPrompt(radios, optionLabelsNorm) {
    const first = radios[0];
    const doc = first.ownerDocument;
    const fieldset = first.closest ? first.closest('fieldset') : null;
    if (fieldset) {
      for (let i = 0; i < fieldset.children.length; i++) {
        if (fieldset.children[i].tagName === 'LEGEND') {
          const t = cleanText(fieldset.children[i].textContent);
          if (t && hasMeaningfulChars(t)) return truncate(t, 60);
        }
      }
    }
    function acceptable(text) {
      const t = cleanText(text);
      if (!t || t.length > 70 || !hasMeaningfulChars(t) || UI_TEXT_RE.test(t)) return '';
      if (optionLabelsNorm.has(RULES.normalizeText(t))) return '';
      return truncate(t, 60);
    }

    let node = first.parentElement;
    for (let depth = 0; node && depth < 6; depth++, node = node.parentElement) {
      if (node === doc.body || node === doc.documentElement) break;
      // 1) aria-label / aria-labelledby
      const aria = acceptable(node.getAttribute('aria-label'));
      if (aria) return aria;
      const labelledBy = node.getAttribute('aria-labelledby');
      if (labelledBy) {
        const texts = labelledBy.split(/\s+/).map(function (id) {
          const target = doc.getElementById(id);
          return target ? cleanText(target.textContent) : '';
        }).filter(Boolean);
        const joined = acceptable(texts.join(' '));
        if (joined) return joined;
      }
      // 2) 直接文本节点，如 <div class="form-item">性别：<label>...</label></div>
      let direct = '';
      for (let i = 0; i < node.childNodes.length; i++) {
        if (node.childNodes[i].nodeType === 3) direct += ' ' + node.childNodes[i].nodeValue;
      }
      const directOk = acceptable(direct);
      if (directOk) return directOk;

      // 3) 容器内不属于任何选项的 label/title 元素
      const nodeIsOptionLabel = node.tagName === 'LABEL' && radios.some(function (r) { return node.contains(r); });
      if (!nodeIsOptionLabel) {
        const candidates = node.querySelectorAll('legend, label, dt, th, [class*="label"], [class*="title"], [class*="question"], [class*="prompt"], [class*="name"], span, div, p');
        for (let i = 0; i < candidates.length; i++) {
          const c = candidates[i];
          if (c.contains(first)) continue;
          if (radios.some(function (r) { return c.contains(r); })) continue;
          if (c.querySelector && c.querySelector('input')) continue;
          if (isInOptionBranch(c, node, radios)) continue;
          const text = acceptable(c.textContent);
          if (text) return text;
        }
      }
    }
    return '';
  }

  /* ------------------------------ 控件值适配 ------------------------------ */
  function extractDateParts(value) {
    const text = String(value || '').trim();
    const re = /(\d{4})\s*[.\-/年]\s*(\d{1,2})(?:\s*[.\-/月]\s*(\d{1,2}))?/g;
    const matches = [];
    let m;
    while ((m = re.exec(text)) !== null) matches.push(m);
    if (matches.length !== 1) return null;
    m = matches[0];
    const month = Math.min(12, Math.max(1, parseInt(m[2], 10)));
    const day = m[3] ? Math.min(31, Math.max(1, parseInt(m[3], 10))) : 1;
    return {
      year: m[1],
      month: String(month).padStart(2, '0'),
      day: String(day).padStart(2, '0'),
    };
  }

  // 返回 null 表示该控件（如日期框）放不下这段文本，应该跳过而不是乱填
  function adaptValueForInput(el, value) {
    const raw = String(value === null || value === undefined ? '' : value).trim();
    const tag = el.tagName;
    if (tag !== 'INPUT') return raw;
    const type = (el.getAttribute('type') || 'text').toLowerCase();
    if (type === 'date' || type === 'month') {
      // 只允许单个月份/日期，区间字符串（如 2020.09 - 2024.06）放不进去
      if (/\d{4}\s*[.\-/年]\s*\d{1,2}[\s\S]*\d{4}\s*[.\-/年]\s*\d{1,2}/.test(raw)) return null;
      const parts = extractDateParts(raw);
      if (!parts) return null;
      return type === 'month' ? parts.year + '-' + parts.month : parts.year + '-' + parts.month + '-' + parts.day;
    }
    return raw;
  }

  /* ------------------------------ 匹配 ------------------------------ */
  function resolveGenericFor(el) {
    const section = RULES.detectSection(getSectionContext(el));
    return {
      section: section,
      resolve: function (rawField) {
        if (rawField === '__duty__') {
          // 职责/描述：优先看最近的 class 区块，其次看上下文中的标题
          if (section === 'project') return 'projectDescription';
          if (section === 'work') return 'workDescription';
          return null;
        }
        return RULES.resolveGenericField(rawField, section);
      },
    };
  }

  function matchForControl(el, signals) {
    const generic = resolveGenericFor(el);
    return RULES.matchField(signals, activeSiteRules, generic.resolve);
  }

  /* ------------------------------ 候选构造 ------------------------------ */
  function makeBaseCandidate(id, kind, match) {
    return {
      id: id,
      kind: kind,
      fieldKey: match.field,
      fieldLabel: RULES.FIELD_DEFS[match.field].label,
      pageLabel: truncate(cleanText(match.matchedText), 48),
      source: match.source,
      via: match.via,
      keyword: match.keyword,
      score: match.score,
      defaultChecked: match.score >= 70,
    };
  }

  /* ------------------------------ 主扫描流程 ------------------------------ */
  function scanDocument(profile, siteRulesMap, doc, win) {
    doc = doc || document;
    win = win || (doc.defaultView || globalThis);
    const hostname = (win.location && win.location.hostname) || '';
    const siteInfo = RULES.getSiteRulesForHostname(siteRulesMap, hostname);
    activeSiteRules = siteInfo.rules.length ? RULES.compileRules(siteInfo.rules) : null;

    const data = profile && profile.data ? profile.data : (profile || {});
    const stats = {
      controls: 0,
      candidates: 0,
      skipped: { sensitive: 0, nonFillable: 0, unmatched: 0, empty: 0, option: 0, ambiguous: 0, unsupported: 0 },
    };

    scanSequence += 1;
    registry = new Map();
    const candidates = [];
    let candidateSeq = 0;
    const elements = Array.prototype.slice.call(doc.querySelectorAll('input, textarea, select'));
    stats.controls = elements.length;

    function addCandidate(el, entry, match, kind, value, options) {
      candidateSeq += 1;
      const id = 'jf-' + scanSequence + '-' + candidateSeq;
      registry.set(id, entry);
      const base = makeBaseCandidate(id, kind, match);
      base.value = value;
      if (options) {
        base.options = options.map(function (opt, index) {
          return { value: String(index), label: opt.label };
        });
      }
      candidates.push(base);
      stats.candidates += 1;
    }

    // 表单作用域：同名单选/复选只在同一个 form 内成组
    const scopeIds = new Map();
    let scopeSeq = 0;
    function scopeKey(el) {
      const form = el.form || null;
      if (!form) return 'doc';
      if (!scopeIds.has(form)) { scopeSeq += 1; scopeIds.set(form, 'form' + scopeSeq); }
      return scopeIds.get(form);
    }

    function inputType(el) {
      if (el.tagName !== 'INPUT') return '';
      return (el.getAttribute('type') || 'text').toLowerCase();
    }

    // 第一遍：单选分组 + 复选重名计数
    const radioGroupByKey = new Map();
    const radioGroupKeyByEl = new Map();
    const checkboxCounts = new Map();
    elements.forEach(function (el, index) {
      const tag = el.tagName;
      const type = inputType(el);
      if (type === 'radio' && isInteractable(el)) {
        const name = el.getAttribute('name') || '';
        const key = name ? scopeKey(el) + '|' + name : scopeKey(el) + '|__unnamed_' + index;
        let group = radioGroupByKey.get(key);
        if (!group) { group = { key: key, radios: [] }; radioGroupByKey.set(key, group); }
        group.radios.push(el);
        radioGroupKeyByEl.set(el, key);
      } else if (type === 'checkbox' && isInteractable(el)) {
        const name = el.getAttribute('name') || '';
        if (name) {
          const key = scopeKey(el) + '|' + name;
          checkboxCounts.set(key, (checkboxCounts.get(key) || 0) + 1);
        }
      }
    });

    const counters = Object.create(null);
    function allocateIndex(fieldKey) {
      const def = RULES.FIELD_DEFS[fieldKey];
      if (!def || !def.source) return 0;
      const index = counters[fieldKey] || 0;
      counters[fieldKey] = index + 1;
      return index;
    }

    // 取「第几条经历」：多条字段按出现顺序递增；
    // 「最高学历 / 最高学位」是汇总字段，固定取第一条教育经历，且不占用多条计数
    function resolveEntryIndex(match) {
      const def = RULES.FIELD_DEFS[match.field];
      if (!def || !def.source) return 0;
      if (match.field === 'degree' && /最高学历|最高学位|highest education|highest degree|highest qualification/i.test(match.matchedText || '')) {
        return 0;
      }
      return allocateIndex(match.field);
    }

    function finishText(el, entryKind, kind, baseSignals) {
      const signals = baseSignals || getTextSignals(el);
      const sensitive = detectSensitive(el, signals.map(function (s) { return s.text; }).join(' '));
      if (sensitive) { stats.skipped.sensitive += 1; return; }
      const match = matchForControl(el, signals);
      if (!match) { stats.skipped.unmatched += 1; return; }
      const index = resolveEntryIndex(match);
      const rawValue = RULES.resolveFieldValue(data, match.field, index);
      if (!rawValue) { stats.skipped.empty += 1; return; }
      const value = adaptValueForInput(el, rawValue);
      if (value === null) { stats.skipped.unsupported += 1; return; }
      if (el.tagName === 'INPUT' && inputType(el) === 'number' && !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(value)) {
        stats.skipped.option += 1;
        return;
      }
      addCandidate(el, { kind: 'text', el: el }, match, kind, value, null);
    }

    function processRadioGroup(group) {
      const first = group.radios[0];
      const options = [];
      for (let i = 0; i < group.radios.length; i++) {
        const r = group.radios[i];
        if (!isInteractable(r)) continue;
        const label = getRadioOptionLabel(r);
        if (!label) continue;
        options.push({ el: r, label: label, value: cleanText(r.value) });
      }
      if (!options.length) { stats.skipped.unsupported += 1; return; }

      const optionLabelsNorm = new Set(options.map(function (o) { return RULES.normalizeText(o.label); }));
      const prompt = getRadioGroupPrompt(group.radios, optionLabelsNorm);
      const signals = [];
      if (prompt) pushSignal(signals, 'label', prompt);
      else {
        const groupAria = cleanText(first.getAttribute('aria-label'));
        if (groupAria && !optionLabelsNorm.has(RULES.normalizeText(groupAria))) pushSignal(signals, 'label', groupAria);
      }
      const name = cleanText(first.getAttribute('name'));
      if (name) pushSignal(signals, 'name', name);
      const groupId = cleanText(first.getAttribute('id'));
      if (groupId) pushSignal(signals, 'id', groupId);
      const nearby = getNearbyText(first);
      if (nearby) pushSignal(signals, 'nearby', nearby);

      const allText = signals.map(function (s) { return s.text; }).join(' ') + ' ' + options.map(function (o) { return o.label; }).join(' ');
      const sensitive = detectSensitive(first, allText);
      if (sensitive) { stats.skipped.sensitive += 1; return; }

      const match = matchForControl(first, signals);
      if (!match) { stats.skipped.unmatched += 1; return; }
      const index = resolveEntryIndex(match);
      const rawValue = RULES.resolveFieldValue(data, match.field, index);
      if (!rawValue) { stats.skipped.empty += 1; return; }
      const optionIndex = RULES.chooseOptionIndex(match.field, rawValue, options);
      if (optionIndex < 0) { stats.skipped.option += 1; return; }
      addCandidate(
        first,
        { kind: 'radio', options: options.map(function (o) { return o.el; }) },
        match,
        'radio',
        String(optionIndex),
        options
      );
    }

    function processCheckbox(el) {
      const signals = getTextSignals(el);
      const allText = signals.map(function (s) { return s.text; }).join(' ');
      const sensitive = detectSensitive(el, allText);
      if (sensitive) { stats.skipped.sensitive += 1; return; }
      const name = cleanText(el.getAttribute('name'));
      if (name && checkboxCounts.get(scopeKey(el) + '|' + name) > 1) {
        // 一组同名复选框通常是多选（如技能标签），不猜、不碰
        stats.skipped.unsupported += 1;
        return;
      }
      const match = matchForControl(el, signals);
      if (!match) { stats.skipped.unmatched += 1; return; }
      if (RULES.BOOLEAN_FIELDS.indexOf(match.field) === -1) {
        // 普通文本字段却对应到复选框，多半是误匹配或特殊组件，直接跳过
        stats.skipped.unsupported += 1;
        return;
      }
      const index = resolveEntryIndex(match);
      const rawValue = RULES.resolveFieldValue(data, match.field, index);
      if (!rawValue) { stats.skipped.empty += 1; return; }
      let wanted;
      if (rawValue === '是' || rawValue === 'true' || rawValue === 'yes' || rawValue === '1') wanted = true;
      else if (rawValue === '否' || rawValue === 'false' || rawValue === 'no' || rawValue === '0') wanted = false;
      else { stats.skipped.option += 1; return; }
      addCandidate(el, { kind: 'checkbox', el: el }, match, 'checkbox', wanted ? 'true' : 'false', [
        { label: '勾选' },
        { label: '不勾选' },
      ]);
    }

    function processSelect(el) {
      const signals = getTextSignals(el);
      const sensitive = detectSensitive(el, signals.map(function (s) { return s.text; }).join(' '));
      if (sensitive) { stats.skipped.sensitive += 1; return; }
      const match = matchForControl(el, signals);
      if (!match) { stats.skipped.unmatched += 1; return; }

      const options = [];
      for (let i = 0; i < el.options.length; i++) {
        const opt = el.options[i];
        if (opt.disabled) continue;
        const value = opt.value;
        const isPlaceholder = i === 0 && (value === '' || opt.hidden === true);
        if (isPlaceholder) continue;
        const label = cleanText(opt.textContent || opt.label || value);
        if (!label) continue;
        options.push({ domIndex: i, domValue: value, label: label, value: value });
      }
      if (!options.length) { stats.skipped.unsupported += 1; return; }

      const index = resolveEntryIndex(match);
      const rawValue = RULES.resolveFieldValue(data, match.field, index);
      if (!rawValue) { stats.skipped.empty += 1; return; }
      const optionIndex = RULES.chooseOptionIndex(match.field, rawValue, options);
      if (optionIndex < 0) { stats.skipped.option += 1; return; }
      addCandidate(
        el,
        { kind: 'select', el: el, options: options.map(function (o) { return { domIndex: o.domIndex, domValue: o.domValue }; }) },
        match,
        'select',
        String(optionIndex),
        options
      );
    }

    const consumedRadioGroups = new Set();

    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      const tag = el.tagName;
      const type = inputType(el);

      if (tag === 'INPUT' && type === 'password') { stats.skipped.sensitive += 1; continue; }
      if (tag === 'INPUT' && SKIP_INPUT_TYPES.indexOf(type) !== -1) { stats.skipped.nonFillable += 1; continue; }
      if (!isInteractable(el)) { stats.skipped.nonFillable += 1; continue; }

      if (tag === 'INPUT' && type === 'radio') {
        const key = radioGroupKeyByEl.get(el);
        if (!key || consumedRadioGroups.has(key)) continue;
        consumedRadioGroups.add(key);
        processRadioGroup(radioGroupByKey.get(key));
        continue;
      }
      if (tag === 'INPUT' && type === 'checkbox') { processCheckbox(el); continue; }
      if (tag === 'SELECT') {
        if (el.readOnly) { stats.skipped.nonFillable += 1; continue; }
        processSelect(el);
        continue;
      }
      if (tag === 'TEXTAREA') {
        if (el.readOnly) { stats.skipped.nonFillable += 1; continue; }
        finishText(el, 'text', 'textarea', null);
        continue;
      }
      if (tag === 'INPUT' && TEXT_INPUT_TYPES.indexOf(type) !== -1) {
        if (el.readOnly) { stats.skipped.nonFillable += 1; continue; }
        finishText(el, 'text', 'text', null);
        continue;
      }
      stats.skipped.unsupported += 1;
    }

    return {
      ok: true,
      page: {
        hostname: hostname,
        title: cleanText(doc.title),
        url: String((win.location && win.location.href) || ''),
      },
      profileId: (profile && profile.id) || '',
      profileName: (profile && profile.name) || '',
      candidates: candidates,
      stats: stats,
      siteRulesMatched: siteInfo.matchedDomains || [],
      siteRuleErrors: siteInfo.errors || [],
    };
  }

  /* ------------------------------ 安全检测 ------------------------------ */
  function detectSensitive(el, text) {
    const type = el.tagName === 'INPUT' ? (el.getAttribute('type') || 'text').toLowerCase() : '';
    if (type === 'password') return 'password';
    const autocomplete = (el.getAttribute('autocomplete') || '').toLowerCase();
    if (/current-password|new-password|one-time-code/.test(autocomplete)) {
      return /password/.test(autocomplete) ? 'password' : 'captcha';
    }
    if (/cc-number|cc-csc|cc-exp|cc-name|cc-type/.test(autocomplete)) return 'payment';

    const full = String(text || '');
    if (PASSWORD_RE.test(full)) return 'password';
    if (CAPTCHA_RE.test(full)) return 'captcha';
    if (PAYMENT_RE.test(full)) return 'payment';
    if ((type === 'checkbox' || type === 'radio') && AGREEMENT_RE.test(full)) return 'agreement';
    // 提交 / 重置类控件永远不进入填充流程
    if (el.tagName === 'BUTTON' || (type === 'submit') || (type === 'reset') || (type === 'button')) return 'submit';
    return null;
  }

  /* ------------------------------ 填充 ------------------------------ */
  function getPrototype(el) {
    const win = getWindow(el);
    if (el.tagName === 'TEXTAREA') return win.HTMLTextAreaElement.prototype;
    if (el.tagName === 'SELECT') return win.HTMLSelectElement.prototype;
    return win.HTMLInputElement.prototype;
  }

  // 使用原型上的原生 setter：绕过 React 在实例上改写的 value，再派发事件让 React/Vue 同步状态
  function setNativeValue(el, value) {
    const win = getWindow(el);
    const proto = getPrototype(el);
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && typeof desc.set === 'function') desc.set.call(el, value);
    else el.value = value;
    return win;
  }

  function setNativeChecked(el, checked) {
    const proto = getPrototype(el);
    const desc = Object.getOwnPropertyDescriptor(proto, 'checked');
    if (desc && typeof desc.set === 'function') desc.set.call(el, checked);
    else el.checked = checked;
  }

  function fireInputEvents(el) {
    const win = getWindow(el);
    const EventCtor = win.Event || Event;
    el.dispatchEvent(new EventCtor('input', { bubbles: true, cancelable: false }));
    el.dispatchEvent(new EventCtor('change', { bubbles: true, cancelable: false }));
  }

  function fillTextEntry(entry, value) {
    const el = entry.el;
    if (!el.isConnected) return { ok: false, message: '页面元素已被移除，请重新识别' };
    if (el.disabled) return { ok: false, message: '输入框已被禁用' };
    if (el.readOnly) return { ok: false, message: '输入框为只读' };
    const adapted = adaptValueForInput(el, String(value === null || value === undefined ? '' : value));
    if (adapted === null) return { ok: false, message: '该输入框无法容纳此格式的值（例如日期框放不下时间区间）' };
    if (el.tagName === 'INPUT' && (el.getAttribute('type') || '').toLowerCase() === 'number' && !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(adapted)) {
      return { ok: false, message: '数字输入框只接受数字' };
    }
    setNativeValue(el, adapted);
    fireInputEvents(el);
    if (el.value !== adapted) {
      return { ok: false, message: '页面控件没有接受这个值（可能格式不符）' };
    }
    return { ok: true, message: '已填入' };
  }

  function fillSelectEntry(entry, value) {
    const el = entry.el;
    if (!el.isConnected) return { ok: false, message: '页面元素已被移除，请重新识别' };
    if (el.disabled) return { ok: false, message: '下拉框已被禁用' };
    const option = entry.options[Number(value)];
    if (!option) return { ok: false, message: '选项无效，请重新识别' };
    setNativeValue(el, option.domValue);
    if (el.selectedIndex !== option.domIndex) {
      // 选项 value 重复等极端情况：直接按原生下标兜底，再派发事件
      el.selectedIndex = option.domIndex;
    }
    fireInputEvents(el);
    return el.selectedIndex === option.domIndex
      ? { ok: true, message: '已选择' }
      : { ok: false, message: '下拉框没有接受所选值' };
  }

  function fillRadioEntry(entry, value) {
    const target = entry.options[Number(value)];
    if (!target || !target.isConnected) return { ok: false, message: '页面元素已被移除，请重新识别' };
    if (target.disabled) return { ok: false, message: '单选项已被禁用' };
    if (target.checked) return { ok: true, message: '已选中' };
    // 真实点击最接近用户操作，React/Vue 的受控单选都能感知
    target.click();
    if (!target.checked) {
      setNativeChecked(target, true);
      fireInputEvents(target);
    }
    return target.checked ? { ok: true, message: '已选中' } : { ok: false, message: '单选项没有选中成功' };
  }

  function fillCheckboxEntry(entry, value) {
    const el = entry.el;
    if (!el.isConnected) return { ok: false, message: '页面元素已被移除，请重新识别' };
    if (el.disabled) return { ok: false, message: '勾选框已被禁用' };
    const want = value === true || value === 'true';
    if (el.checked === want) return { ok: true, message: want ? '保持勾选' : '保持不勾选' };
    el.click();
    if (el.checked !== want) {
      setNativeChecked(el, want);
      fireInputEvents(el);
    }
    return el.checked === want ? { ok: true, message: want ? '已勾选' : '已取消勾选' } : { ok: false, message: '勾选框状态没有改变' };
  }

  function fillItems(items) {
    if (!Array.isArray(items)) return { ok: false, error: '参数错误：items 必须是数组' };
    const results = [];
    let success = 0;
    let failed = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i] || {};
      const entry = registry.get(item.id);
      let result;
      if (!entry) {
        result = { ok: false, message: '预览已过期，请重新识别页面' };
      } else {
        try {
          if (entry.kind === 'text') result = fillTextEntry(entry, item.value);
          else if (entry.kind === 'select') result = fillSelectEntry(entry, item.value);
          else if (entry.kind === 'radio') result = fillRadioEntry(entry, item.value);
          else if (entry.kind === 'checkbox') result = fillCheckboxEntry(entry, item.value);
          else result = { ok: false, message: '不支持的控件类型' };
        } catch (err) {
          result = { ok: false, message: '填充异常：' + (err && err.message ? err.message : String(err)) };
        }
      }
      if (result.ok) success += 1; else failed += 1;
      results.push({ id: item.id, ok: !!result.ok, message: result.message || '' });
    }
    return { ok: true, results: results, summary: { total: items.length, success: success, failed: failed } };
  }

  /* ------------------------------ 消息入口 ------------------------------ */
  function handleMessage(message, sender, sendResponse) {
    if (!message || typeof message.type !== 'string') return;
    // 只接受本扩展自己的页面（popup）发来的消息
    try {
      const runtimeId = (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) || '';
      if (sender && sender.id && runtimeId && sender.id !== runtimeId) return;
    } catch (e) { return; }

    if (message.type === 'JF_PING') {
      sendResponse({ ok: true, version: 1 });
      return;
    }
    if (message.type === 'JF_SCAN') {
      try {
        sendResponse(scanDocument(message.profile || null, message.siteRules || null));
      } catch (err) {
        sendResponse({ ok: false, error: '扫描失败：' + (err && err.message ? err.message : String(err)) });
      }
      return;
    }
    if (message.type === 'JF_FILL') {
      try {
        sendResponse(fillItems(message.items));
      } catch (err) {
        sendResponse({ ok: false, error: '填充失败：' + (err && err.message ? err.message : String(err)) });
      }
    }
  }

  // 暴露给自动化测试 / 调试；页面脚本在隔离世界外，访问不到这里
  globalThis.JobFillerContent = {
    scanDocument: scanDocument,
    fillItems: fillItems,
    handleMessage: handleMessage,
    detectSensitive: detectSensitive,
    adaptValueForInput: adaptValueForInput,
  };
  if (typeof module === 'object' && module.exports) module.exports = globalThis.JobFillerContent;

  globalThis.__JOB_FILLER_CONTENT_READY__ = true;

  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(handleMessage);
  }
})();
