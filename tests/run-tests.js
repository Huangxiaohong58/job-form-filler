/*
 * 自动化测试：
 * 1) rules.js 关键词 / 选项 / 站点映射单元测试
 * 2) content.js 字段扫描、安全跳过、受控组件填充（含真实 React 19 受控表单）
 * 3) popup.js 端到端：资料保存、自动识别、预览编辑、确认填入、取消、多版本切换、站点规则、异常页
 *
 * 运行：npm test
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const EXT = path.join(ROOT, 'job-form-filler');
const RULES = require(path.join(EXT, 'rules.js'));
const NODE_CONTENT = require(path.join(EXT, 'content.js')); // Node 环境下不会注册 chrome 监听，只用于 React 测试

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }
function sleep(ms) { return new Promise(function (resolve) { setTimeout(resolve, ms); }); }

async function waitFor(fn, options) {
  const opts = options || {};
  const timeout = opts.timeout || 3500;
  const interval = opts.interval || 25;
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeout) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (err) { lastError = err; }
    await sleep(interval);
  }
  throw new Error('waitFor 超时：' + (opts.label || '') + (lastError ? '（' + lastError.message + '）' : ''));
}

function makeProfile(dataOverrides, id, name) {
  const base = {
    fullName: '林晓',
    gender: '男',
    birthDate: '1999.08',
    phone: '13800138000',
    email: 'linxiao@example.com',
    city: '上海',
    politicalStatus: '共青团员',
    maritalStatus: '未婚',
    expectedSalary: '18k-22k',
    availableDate: '一周内',
    acceptTravel: '是',
    acceptOvertime: '否',
    education: [
      { start: '2020.09', end: '2024.06', school: '华东理工大学', major: '计算机科学与技术', degree: '本科', fullTime: '是' },
      { start: '2017.09', end: '2020.06', school: '上海市第二中学', major: '理科', degree: '高中/中专', fullTime: '是' },
    ],
    work: [
      { start: '2023.07', end: '2023.12', company: '星云科技', title: '前端开发实习生', description: '负责招聘后台页面开发与性能优化' },
    ],
    projects: [
      { name: '校园二手交易平台', role: '前端负责人', start: '2023.03', end: '2023.06', description: '基于 React 实现商品发布与搜索', result: '校内注册用户 1200+' },
    ],
    skills: 'CET-6、计算机二级、JavaScript / React / Node.js',
    awards: '校级一等奖学金（2022）',
    selfEvaluation: {
      short: '前端基础扎实，学习能力强。',
      medium: '计算机专业本科，具备前端项目与实习经验，注重代码质量与协作。',
      long: '计算机专业本科，熟悉 React 与 Node.js，有校园项目与前端实习经历，能够独立完成页面开发与性能优化，习惯用数据验证结果，希望在技术岗位上持续成长。',
    },
    selfEvalLength: 'medium',
  };
  Object.assign(base, dataOverrides || {});
  return { id: id || 'profile-1', name: name || '技术岗版', data: base };
}

function createPage(html, url) {
  const vc = new VirtualConsole();
  vc.on('jsdomError', function (err) {
    if (!/Could not parse CSS/i.test(err.message)) console.error('[page jsdomError]', err.message);
  });
  const dom = new JSDOM('<!doctype html><html><head><meta charset="utf-8"><title>测试网申</title></head><body>' + html + '</body></html>', {
    url: url || 'https://jobs.example.com/apply',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: vc,
  });
  const window = dom.window;
  window.HTMLElement.prototype.getClientRects = function () {
    let node = this;
    while (node && node.nodeType === 1) {
      if (node.hasAttribute && node.hasAttribute('hidden')) return [];
      if (node.style && (node.style.display === 'none' || node.style.visibility === 'hidden')) return [];
      node = node.parentElement;
    }
    return [{ width: 100, height: 20, top: 0, left: 0, right: 100, bottom: 20 }];
  };
  window.HTMLElement.prototype.getBoundingClientRect = function () {
    return { width: 100, height: 20, top: 0, left: 0, right: 100, bottom: 20 };
  };
  window.chrome = {
    runtime: {
      id: 'jobs-filler-test-extension',
      onMessage: {
        addListener: function (fn) { window.__jfListener = fn; },
      },
    },
  };
  window.eval(fs.readFileSync(path.join(EXT, 'rules.js'), 'utf8'));
  window.eval(fs.readFileSync(path.join(EXT, 'content.js'), 'utf8'));
  return { dom: dom, window: window, api: window.JobFillerContent };
}

function snapshotControls(doc) {
  return Array.prototype.map.call(doc.querySelectorAll('input, textarea, select'), function (el) {
    return [el.tagName, el.type || '', el.value, !!el.checked, el.selectedIndex].join('|');
  });
}

/* ======================================================================
 * 一、rules.js 单元测试
 * ==================================================================== */
test('rules：关键词映射与排除词（避免误填）', function () {
  function pick(text, source) {
    const hit = RULES.matchField([{ source: source || 'label', text: text }]);
    return hit ? hit.field : null;
  }
  const cases = [
    ['请输入真实姓名', 'fullName'],
    ['现居住城市', 'city'],
    ['期望职位', null],
    ['期望城市', null],
    ['工作单位', 'company'],
    ['公司名称', 'company'],
    ['毕业院校', 'school'],
    ['所学专业', 'major'],
    ['最高学历', 'degree'],
    ['第一学历', null],
    ['是否全日制', 'fullTime'],
    ['入学时间', 'educationStart'],
    ['毕业时间', 'educationEnd'],
    ['期望薪资', 'expectedSalary'],
    ['目前薪资', null],
    ['最快到岗时间', 'availableDate'],
    ['到岗时间', 'availableDate'],
    ['是否接受出差', 'acceptTravel'],
    ['个人评价', 'selfEvaluation'],
    ['E-mail Address', 'email'],
    ['userName', null],
    ['fullName', 'fullName'],
    ['projectName', 'projectName'],
    ['companyName', 'company'],
    ['荣誉证书', 'awards'],
    ['证书编号', null],
    ['手机验证码', null],
    ['紧急联系人姓名', null],
    ['英文姓名', null],
    ['工作职责', 'workDescription'],
    ['项目职责', 'projectDescription'],
    ['婚姻状况', 'maritalStatus'],
    ['政治面貌', 'politicalStatus'],
    ['出生地', null],
    ['出生年月', 'birthDate'],
    ['技能证书', 'skills'],
    ['获奖情况', 'awards'],
    ['自我评价', 'selfEvaluation'],
  ];
  cases.forEach(function (pair) {
    const actual = pick(pair[0]);
    assert.strictEqual(actual, pair[1], '「' + pair[0] + '」期望 ' + pair[1] + '，实际 ' + actual);
  });
});

test('rules：优先级 label > aria > placeholder > name > id > nearby', function () {
  // label 胜出
  let hit = RULES.matchField([
    { source: 'nearby', text: '期望薪资' },
    { source: 'id', text: 'email' },
    { source: 'name', text: 'email' },
    { source: 'placeholder', text: '请输入手机号' },
    { source: 'label', text: '电子邮箱' },
  ]);
  assert.strictEqual(hit.field, 'email');
  assert.strictEqual(hit.source, 'label');
  assert.strictEqual(hit.score, 100);

  // label 无命中时 placeholder 胜出
  hit = RULES.matchField([
    { source: 'name', text: 'email' },
    { source: 'placeholder', text: '请输入手机号' },
    { source: 'label', text: '请填写' },
  ]);
  assert.strictEqual(hit.field, 'phone');
  assert.strictEqual(hit.source, 'placeholder');
  assert.strictEqual(hit.score, 85);

  // 再落到 name
  hit = RULES.matchField([
    { source: 'label', text: '请填写' },
    { source: 'name', text: 'availableDate' },
  ]);
  assert.strictEqual(hit.field, 'availableDate');
  assert.strictEqual(hit.source, 'name');
  assert.strictEqual(hit.score, 75);

  // id 兜底
  hit = RULES.matchField([{ source: 'id', text: 'politicalStatus' }]);
  assert.strictEqual(hit.field, 'politicalStatus');
  assert.strictEqual(hit.source, 'id');
  assert.strictEqual(hit.score, 70);

  // 附近文本分数最低
  hit = RULES.matchField([{ source: 'nearby', text: '期望薪资' }]);
  assert.strictEqual(hit.field, 'expectedSalary');
  assert.strictEqual(hit.score, 55);

  // 通用字段在上下文不足时跳过，继续看下一条线索
  hit = RULES.matchField(
    [{ source: 'label', text: '开始时间' }, { source: 'name', text: 'eduStart' }],
    null,
    function () { return null; }
  );
  assert.strictEqual(hit.field, 'educationStart');
  assert.strictEqual(hit.source, 'name');
});

test('rules：通用时间 / 职责字段按区块解析', function () {
  function resolveWith(section) {
    return function (raw) { return RULES.resolveGenericField(raw, section); };
  }
  assert.strictEqual(RULES.matchField([{ source: 'label', text: '开始时间' }], null, resolveWith('education')).field, 'educationStart');
  assert.strictEqual(RULES.matchField([{ source: 'label', text: '结束时间' }], null, resolveWith('education')).field, 'educationEnd');
  assert.strictEqual(RULES.matchField([{ source: 'label', text: '起止时间' }], null, resolveWith('work')).field, 'workPeriod');
  assert.strictEqual(RULES.matchField([{ source: 'label', text: '起止时间' }], null, resolveWith('project')).field, 'projectPeriod');
  assert.strictEqual(RULES.matchField([{ source: 'label', text: '职责描述' }], null, resolveWith('project')).field, 'projectDescription');
  assert.strictEqual(RULES.matchField([{ source: 'label', text: '职责描述' }], null, resolveWith('work')).field, 'workDescription');
  assert.strictEqual(RULES.matchField([{ source: 'label', text: '开始时间' }], null, resolveWith('education')).field, 'educationStart');
  assert.strictEqual(RULES.matchField([{ source: 'label', text: '职责描述' }], null, resolveWith('education')), null);
  assert.strictEqual(RULES.matchField([{ source: 'label', text: '开始时间' }], null, resolveWith(null)), null);
  assert.strictEqual(RULES.detectSection('教育经历 section'), 'education');
  assert.strictEqual(RULES.detectSection('work-item'), 'work');
  assert.strictEqual(RULES.detectSection('project-item'), 'project');
  assert.strictEqual(RULES.detectSection('form-item'), null);
  // 明确字段优先于通用规则
  assert.strictEqual(RULES.matchField([{ source: 'label', text: '工作开始时间' }], null, resolveWith('project')).field, 'workStart');
});

test('rules：取值（多条经历 / 时间区间 / 自我评价版本）', function () {
  const profile = makeProfile();
  assert.strictEqual(RULES.resolveFieldValue(profile.data, 'educationPeriod', 0), '2020.09 - 2024.06');
  assert.strictEqual(RULES.resolveFieldValue(profile.data, 'school', 1), '上海市第二中学');
  assert.strictEqual(RULES.resolveFieldValue(profile.data, 'school', 9), '');
  assert.strictEqual(RULES.resolveFieldValue(profile.data, 'selfEvaluation', 0), profile.data.selfEvaluation.medium);
  assert.strictEqual(RULES.resolveFieldValue(Object.assign({}, profile.data, { selfEvalLength: 'short' }), 'selfEvaluation', 0), profile.data.selfEvaluation.short);
  assert.strictEqual(RULES.resolveFieldValue(Object.assign({}, profile.data, { selfEvalLength: 'long' }), 'selfEvaluation', 0), profile.data.selfEvaluation.long);
  assert.strictEqual(RULES.resolveFieldValue({ selfEvaluation: { short: '', medium: '', long: '只有长版' }, selfEvalLength: 'short' }, 'selfEvaluation', 0), '只有长版');
  const partial = makeProfile({ work: [{ start: '', end: '至今', company: '', title: '', description: '' }] });
  assert.strictEqual(RULES.resolveFieldValue(partial.data, 'workPeriod', 0), '至今');
});

test('rules：选项匹配（同义值 / 包含关系 / 歧义拒绝）', function () {
  function idx(field, raw, labels) {
    return RULES.chooseOptionIndex(field, raw, labels.map(function (l) { return { label: l }; }));
  }
  assert.strictEqual(idx('gender', '男', ['女性', '男性']), 1);
  assert.strictEqual(idx('gender', '女', ['男性', '女性']), 1);
  assert.strictEqual(idx('degree', '本科', ['大专', '大学本科', '硕士']), 1);
  assert.strictEqual(idx('degree', '本科', ['本科', '硕士研究生']), 0);
  assert.strictEqual(idx('degree', '硕士', ['本科', '硕士研究生', '博士']), 1);
  assert.strictEqual(idx('acceptTravel', '是', ['不接受', '接受']), 1);
  assert.strictEqual(idx('acceptTravel', '否', ['接受', '不接受']), 1);
  assert.strictEqual(idx('acceptOvertime', '是', ['否', '是']), 1);
  assert.strictEqual(idx('fullTime', '是', ['非全日制', '全日制']), 1);
  assert.strictEqual(idx('fullTime', '否', ['全日制', '非全日制']), 1);
  assert.strictEqual(idx('maritalStatus', '未婚', ['已婚', '单身']), 1);
  assert.strictEqual(idx('maritalStatus', '未婚', ['未婚', '已婚']), 0);
  assert.strictEqual(idx('gender', '未知', ['男', '女']), -1);
  assert.strictEqual(idx('gender', '男', []), -1);
  // 两个选项都包含“计算机”时拒绝猜测
  assert.strictEqual(idx('major', '计算机', ['计算机科学', '计算机工程']), -1);
  // 兼容 value 与 label 不同的下拉框
  assert.strictEqual(RULES.chooseOptionIndex('gender', '男', [{ label: '男', value: 'male' }, { label: '女', value: 'female' }]), 0);
});

test('rules：站点专属映射的解析、报错与父域名继承', function () {
  const parsed = RULES.parseSiteRulesText([
    '# 注释行',
    '所在书院, 书院名字 = school',
    '到岗时间=到岗时间',
    '这行没有等号',
    '奇怪字段=notAField',
    '',
  ].join('\n'));
  assert.strictEqual(parsed.rules.length, 2);
  assert.deepStrictEqual(parsed.rules[0], { field: 'school', keywords: ['所在书院', '书院名字'], exclude: [] });
  assert.strictEqual(parsed.rules[1].field, 'availableDate');
  assert.strictEqual(parsed.errors.length, 2);
  assert.ok(/第 4 行/.test(parsed.errors[0]));
  assert.ok(/第 5 行/.test(parsed.errors[1]));
  assert.strictEqual(RULES.resolveFieldToken('school'), 'school');
  assert.strictEqual(RULES.resolveFieldToken('full_name'), 'fullName');
  assert.strictEqual(RULES.resolveFieldToken('学校'), 'school');
  assert.strictEqual(RULES.resolveFieldToken('不存在的字段'), null);

  const map = {
    'example.com': '所在书院=school',
    'jobs.example.com': '所在书院=company',
    'other.com': '到岗时间=availableDate',
  };
  const lookup = RULES.getSiteRulesForHostname(map, 'jobs.example.com');
  assert.deepStrictEqual(lookup.matchedDomains, ['jobs.example.com', 'example.com']);
  assert.strictEqual(lookup.rules.length, 2);
  // 精确域名规则排在父域名前面：同长度关键词冲突时精确域名胜出
  const hit = RULES.matchField([{ source: 'label', text: '所在书院' }], lookup.rules);
  assert.strictEqual(hit.field, 'company');
  assert.strictEqual(hit.via, 'site');
  assert.strictEqual(hit.score, 103);
  // 只存在于父域名时也能继承
  const parentOnly = RULES.getSiteRulesForHostname({ 'example.com': '所在书院=school' }, 'a.b.example.com');
  assert.strictEqual(RULES.matchField([{ source: 'label', text: '所在书院' }], parentOnly.rules).field, 'school');
  // 不相关域名不生效
  const none = RULES.getSiteRulesForHostname(map, 'unrelated.org');
  assert.strictEqual(none.rules.length, 0);
});

/* ======================================================================
 * 二、content.js：扫描 / 安全 / 填充
 * ==================================================================== */
const RICH_FORM_HTML = `
<form id="applyForm">
  <div class="form-item"><label for="f-name">姓名</label><input id="f-name" name="candidateName"></div>
  <fieldset class="form-item">
    <legend>性别</legend>
    <label><input type="radio" name="gender" value="M">男</label>
    <label><input type="radio" name="gender" value="F">女</label>
  </fieldset>
  <div class="form-item"><label for="f-phone">手机号码</label><input id="f-phone" type="tel"></div>
  <div class="form-item"><label for="f-email">请填写</label><input id="f-email" placeholder="电子邮箱"></div>
  <div class="form-item"><label for="f-city">现居城市</label><select id="f-city"><option value="">请选择</option><option value="bj">北京</option><option value="sh">上海</option></select></div>
  <div class="form-item"><input id="f-birth" aria-label="出生年月"></div>
  <div class="form-item"><label for="f-pol">请选择</label><input id="politicalStatus" aria-label="请选择"></div>
  <div class="form-item"><label for="f-marital">婚姻状况</label><select id="f-marital"><option value="">请选择</option><option value="single">未婚</option><option value="married">已婚</option></select></div>
  <div class="form-item"><label for="f-avail">请填写</label><input id="f-avail" name="availableDate"></div>
  <div class="form-item">
    <div class="form-label">是否接受出差</div>
    <div class="radio-row">
      <label><input type="radio" name="travel" value="yes">接受</label>
      <label><input type="radio" name="travel" value="no">不接受</label>
    </div>
  </div>
  <div class="form-item"><label><input type="checkbox" id="f-ot" name="otOk"> 是否接受加班</label></div>
  <div class="form-block">
    <div class="plain-caption">期望薪资</div>
    <div class="wrap"><div class="ctrl"><input id="q7" name="q7"></div></div>
  </div>

  <section class="education-section">
    <h3>教育经历</h3>
    <div class="edu-item">
      <div><label for="edu1-start">开始时间</label><input id="edu1-start" type="month"></div>
      <div><label for="edu1-end">结束时间</label><input id="edu1-end" type="month"></div>
      <div><label for="edu1-school">学校名称</label><input id="edu1-school"></div>
      <div><label for="edu1-major">专业</label><input id="edu1-major"></div>
      <div><label for="edu1-degree">学历</label><select id="edu1-degree"><option value="">请选择</option><option value="dazhuan">大专</option><option value="benke">大学本科</option><option value="shuoshi">硕士</option></select></div>
      <div>
        <span>是否全日制</span>
        <label><input type="radio" name="ft1" value="full">全日制</label>
        <label><input type="radio" name="ft1" value="part">非全日制</label>
      </div>
    </div>
    <div class="edu-item">
      <div><label for="edu2-start">开始时间</label><input id="edu2-start" type="month"></div>
      <div><label for="edu2-end">结束时间</label><input id="edu2-end" type="month"></div>
      <div><label for="edu2-school">学校名称</label><input id="edu2-school"></div>
    </div>
  </section>

  <section class="work-section">
    <h3>工作经历</h3>
    <div class="work-item">
      <div><label for="w-company">公司名称</label><input id="w-company"></div>
      <div><label for="w-title">职位</label><input id="w-title"></div>
      <div><label for="w-period">起止时间</label><input id="w-period"></div>
      <div><label for="w-duty">职责描述</label><textarea id="w-duty"></textarea></div>
    </div>
  </section>

  <section class="project-section">
    <h3>项目经历</h3>
    <div class="project-item">
      <div><label for="p-name">项目名称</label><input id="p-name"></div>
      <div><label for="p-role">项目角色</label><input id="p-role"></div>
      <div><label for="p-period">起止时间</label><input id="p-period"></div>
      <div><label for="p-desc">项目描述</label><textarea id="p-desc"></textarea></div>
      <div><label for="p-result">项目成果</label><textarea id="p-result"></textarea></div>
    </div>
  </section>

  <div class="form-item"><label for="f-skills">技能证书</label><textarea id="f-skills"></textarea></div>
  <div class="form-item"><label for="f-awards">获奖情况</label><textarea id="f-awards"></textarea></div>
  <div class="form-item"><label for="f-self">自我评价</label><textarea id="f-self"></textarea></div>
  <div class="form-item"><label for="lonely-start">开始时间</label><input id="lonely-start"></div>

  <!-- 以下控件必须被跳过 -->
  <div class="form-item"><label for="f-pwd">登录密码</label><input id="f-pwd" type="password" name="password"></div>
  <div class="form-item"><label for="f-code">短信验证码</label><input id="f-code" placeholder="请输入验证码"></div>
  <div class="form-item"><label for="f-card">银行卡号</label><input id="f-card"></div>
  <div class="form-item"><label class="check-line"><input type="checkbox" name="agree"> 我已阅读并同意《隐私政策》</label></div>
  <input type="hidden" name="csrf" value="abc">
  <div class="form-item"><label for="f-disabled">姓名</label><input id="f-disabled" disabled></div>
  <div class="form-item"><label for="f-ro">邮箱</label><input id="f-ro" readonly></div>
  <div style="display:none"><label for="f-hidden">手机</label><input id="f-hidden"></div>
  <input id="submitInput" type="submit" value="提交申请">
  <button id="submitBtn" type="submit">提交</button>
</form>`;

test('content：完整表单扫描（标签 / 占位符 / name / id / 单选 / 多选 / 多条经历）', function () {
  const page = createPage(RICH_FORM_HTML);
  const before = snapshotControls(page.window.document);
  const profile = makeProfile({ acceptTravel: '否', acceptOvertime: '是' });
  const res = page.api.scanDocument(profile, null);

  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.candidates.length, 33, '应识别到 33 个可填字段');
  const byKey = {};
  res.candidates.forEach(function (c) {
    if (!byKey[c.fieldKey]) byKey[c.fieldKey] = [];
    byKey[c.fieldKey].push(c);
  });
  const one = function (key) {
    assert.ok(byKey[key] && byKey[key].length === 1, key + ' 应恰有一个候选');
    return byKey[key][0];
  };
  const optText = function (c) { return c.options[Number(c.value)].label; };

  // 各种匹配来源
  assert.strictEqual(one('fullName').value, '林晓');
  assert.strictEqual(one('fullName').source, 'label');
  assert.strictEqual(one('phone').source, 'label');
  assert.strictEqual(one('email').source, 'placeholder');
  assert.strictEqual(one('email').score, 85);
  assert.strictEqual(one('phone').value, '13800138000');
  assert.strictEqual(one('birthDate').source, 'aria');
  assert.strictEqual(one('birthDate').value, '1999.08');
  assert.strictEqual(one('politicalStatus').source, 'id');
  assert.strictEqual(one('politicalStatus').score, 70);
  assert.strictEqual(one('availableDate').source, 'name');
  assert.strictEqual(one('availableDate').score, 75);
  assert.strictEqual(one('expectedSalary').source, 'nearby');
  assert.strictEqual(one('expectedSalary').score, 55);
  assert.strictEqual(one('expectedSalary').defaultChecked, false, '仅靠附近文本匹配的字段默认不勾选');
  assert.strictEqual(one('fullName').defaultChecked, true);

  // 单选 / 复选 / 下拉
  assert.strictEqual(one('gender').kind, 'radio');
  assert.strictEqual(optText(one('gender')), '男');
  assert.strictEqual(one('city').kind, 'select');
  assert.strictEqual(optText(one('city')), '上海');
  assert.strictEqual(one('city').options[Number(one('city').value)].value, '1');
  assert.strictEqual(one('maritalStatus').kind, 'select');
  assert.strictEqual(optText(one('maritalStatus')), '未婚');
  assert.strictEqual(one('acceptTravel').kind, 'radio');
  assert.strictEqual(optText(one('acceptTravel')), '不接受');
  assert.strictEqual(one('acceptOvertime').kind, 'checkbox');
  assert.strictEqual(one('acceptOvertime').value, 'true');
  assert.strictEqual(one('acceptOvertime').source, 'label');

  // 教育经历：两条记录按出现顺序对应
  assert.strictEqual(byKey.educationStart.length, 2);
  assert.strictEqual(byKey.educationStart[0].value, '2020-09', 'month 输入框自动适配 YYYY-MM');
  assert.strictEqual(byKey.educationStart[1].value, '2017-09');
  assert.strictEqual(byKey.educationEnd[0].value, '2024-06');
  assert.strictEqual(byKey.educationEnd[1].value, '2020-06');
  assert.strictEqual(byKey.school[0].value, '华东理工大学');
  assert.strictEqual(byKey.school[1].value, '上海市第二中学');
  assert.strictEqual(one('major').value, '计算机科学与技术');
  assert.strictEqual(one('degree').kind, 'select');
  assert.strictEqual(optText(one('degree')), '大学本科');
  assert.strictEqual(one('fullTime').kind, 'radio');
  assert.strictEqual(optText(one('fullTime')), '全日制');
  assert.strictEqual(byKey.educationStart[0].source, 'label');

  // 工作 / 项目：通用「起止时间 / 职责描述」按区块解析
  assert.strictEqual(one('company').value, '星云科技');
  assert.strictEqual(one('jobTitle').value, '前端开发实习生');
  assert.strictEqual(one('workPeriod').value, '2023.07 - 2023.12');
  assert.strictEqual(one('workDescription').value, '负责招聘后台页面开发与性能优化');
  assert.strictEqual(one('workDescription').kind, 'textarea');
  assert.strictEqual(one('projectName').value, '校园二手交易平台');
  assert.strictEqual(one('projectRole').value, '前端负责人');
  assert.strictEqual(one('projectPeriod').value, '2023.03 - 2023.06');
  assert.strictEqual(one('projectDescription').value, '基于 React 实现商品发布与搜索');
  assert.strictEqual(one('projectResult').value, '校内注册用户 1200+');

  // 其他字段与自我评价版本
  assert.strictEqual(one('skills').value, profile.data.skills);
  assert.strictEqual(one('awards').value, profile.data.awards);
  assert.strictEqual(one('selfEvaluation').value, profile.data.selfEvaluation.medium);
  assert.strictEqual(one('selfEvaluation').kind, 'textarea');

  // 安全：密码 / 验证码 / 银行卡 / 协议框 / 提交按钮均不在候选中
  const candidateValues = res.candidates.map(function (c) { return String(c.value); }).join(' ');
  const candidateKeys = res.candidates.map(function (c) { return c.fieldKey; });
  assert.ok(candidateKeys.indexOf('password') === -1 && candidateKeys.indexOf('captcha') === -1 && candidateKeys.indexOf('payment') === -1);
  assert.strictEqual(res.stats.skipped.sensitive, 4, '应跳过 4 个敏感控件');
  assert.ok(res.stats.skipped.nonFillable >= 5, '隐藏 / 禁用 / 只读 / 提交类控件应跳过');
  assert.ok(candidateValues.indexOf('abc') === -1);
  // 不属于任何区块的「开始时间」不猜测；只有教育区块里的两个字段被识别
  assert.strictEqual(byKey.educationStart.length, 2);
  assert.strictEqual(byKey.workStart, undefined);
  assert.strictEqual(byKey.projectStart, undefined);
  assert.ok(res.stats.skipped.unmatched >= 1, '孤立「开始时间」应跳过');

  // 扫描是只读的：DOM 完全未被修改
  assert.deepStrictEqual(snapshotControls(page.window.document), before);
  assert.strictEqual(page.window.document.getElementById('f-name').value, '');
  assert.strictEqual(page.window.document.getElementById('f-ot').checked, false);
  page.dom.window.close();
});

test('content：只填确认项，改写后的值生效，事件触发且绝不提交表单', function () {
  const page = createPage(RICH_FORM_HTML);
  const doc = page.window.document;
  const profile = makeProfile({ acceptTravel: '否', acceptOvertime: '是' });
  const scan = page.api.scanDocument(profile, null);
  const byKey = {};
  scan.candidates.forEach(function (c) { if (!byKey[c.fieldKey]) byKey[c.fieldKey] = []; byKey[c.fieldKey].push(c); });
  const get = function (key, index) { return byKey[key][index || 0]; };

  // 事件计数与提交监听
  const counts = {};
  ['f-name', 'f-email', 'f-city', 'w-period', 'f-ot'].forEach(function (id) {
    counts[id] = { input: 0, change: 0 };
    const el = doc.getElementById(id);
    el.addEventListener('input', function () { counts[id].input += 1; });
    el.addEventListener('change', function () { counts[id].change += 1; });
  });
  let submitCount = 0;
  let submitClicks = 0;
  doc.getElementById('applyForm').addEventListener('submit', function (e) { submitCount += 1; e.preventDefault(); });
  doc.getElementById('submitBtn').addEventListener('click', function () { submitClicks += 1; });
  doc.getElementById('submitInput').addEventListener('click', function () { submitClicks += 1; });

  // 用户确认的字段（手机、期望薪资、技能、获奖故意不选）
  const selected = [
    { c: get('fullName'), value: '林晓（已核对）' },
    { c: get('gender'), value: '0' },
    { c: get('email'), value: 'linxiao@example.com' },
    { c: get('city'), value: '1' },
    { c: get('birthDate'), value: '1999.08' },
    { c: get('availableDate'), value: '一周内' },
    { c: get('politicalStatus'), value: '共青团员' },
    { c: get('maritalStatus'), value: '0' },
    { c: get('acceptTravel'), value: '1' },       // 不接受
    { c: get('acceptOvertime'), value: 'true' }, // 勾选
    { c: get('educationStart', 0), value: '2020-09' },
    { c: get('educationEnd', 0), value: '2024-06' },
    { c: get('school', 0), value: '华东理工大学' },
    { c: get('major'), value: '计算机科学与技术' },
    { c: get('degree'), value: '1' },            // 大学本科（domIndex=2）
    { c: get('fullTime'), value: '0' },           // 全日制
    { c: get('educationStart', 1), value: '2017-09' },
    { c: get('educationEnd', 1), value: '2020-06' },
    { c: get('school', 1), value: '上海市第二中学' },
    { c: get('workPeriod'), value: '2023.07 - 2023.12' },
    { c: get('workDescription'), value: '负责招聘后台页面开发与性能优化' },
    { c: get('projectPeriod'), value: '2023.03 - 2023.06' },
    { c: get('projectResult'), value: '校内注册用户 1200+' },
    { c: get('selfEvaluation'), value: '确认后的自我评价' },
  ];
  const fillRes = page.api.fillItems(selected.map(function (s) { return { id: s.c.id, value: s.value }; }));
  assert.strictEqual(fillRes.ok, true);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(fillRes.summary)), { total: selected.length, success: selected.length, failed: 0 });

  // 已选字段写入成功
  assert.strictEqual(doc.getElementById('f-name').value, '林晓（已核对）');
  assert.strictEqual(doc.getElementById('f-email').value, 'linxiao@example.com');
  assert.strictEqual(doc.getElementById('f-birth').value, '1999.08');
  assert.strictEqual(doc.getElementById('f-avail').value, '一周内');
  assert.strictEqual(doc.getElementById('politicalStatus').value, '共青团员');
  assert.strictEqual(doc.getElementById('f-city').value, 'sh');
  assert.strictEqual(doc.getElementById('f-marital').value, 'single');
  assert.strictEqual(doc.querySelector('input[name="gender"][value="M"]').checked, true);
  assert.strictEqual(doc.querySelector('input[name="gender"][value="F"]').checked, false);
  assert.strictEqual(doc.querySelector('input[name="travel"][value="no"]').checked, true, 'acceptTravel=否 应选中「不接受」');
  assert.strictEqual(doc.querySelector('input[name="travel"][value="yes"]').checked, false);
  assert.strictEqual(doc.getElementById('f-ot').checked, true, 'checkbox 应被勾选');
  assert.strictEqual(doc.getElementById('edu1-start').value, '2020-09');
  assert.strictEqual(doc.getElementById('edu1-end').value, '2024-06');
  assert.strictEqual(doc.getElementById('edu2-start').value, '2017-09');
  assert.strictEqual(doc.getElementById('edu2-school').value, '上海市第二中学');
  assert.strictEqual(doc.getElementById('edu1-school').value, '华东理工大学');
  assert.strictEqual(doc.getElementById('edu1-major').value, '计算机科学与技术');
  assert.strictEqual(doc.getElementById('edu1-degree').value, 'benke');
  assert.strictEqual(doc.getElementById('edu1-degree').selectedIndex, 2);
  assert.strictEqual(doc.querySelector('input[name="ft1"][value="full"]').checked, true);
  assert.strictEqual(doc.getElementById('w-period').value, '2023.07 - 2023.12');
  assert.strictEqual(doc.getElementById('w-duty').value, '负责招聘后台页面开发与性能优化');
  assert.strictEqual(doc.getElementById('p-period').value, '2023.03 - 2023.06');
  assert.strictEqual(doc.getElementById('p-result').value, '校内注册用户 1200+');
  assert.strictEqual(doc.getElementById('f-self').value, '确认后的自我评价');

  // 未选字段保持原样
  assert.strictEqual(doc.getElementById('f-phone').value, '', '未勾选的手机不应被填');
  assert.strictEqual(doc.getElementById('q7').value, '', '未勾选的期望薪资（nearby）不应被填');
  assert.strictEqual(doc.getElementById('f-skills').value, '');
  assert.strictEqual(doc.getElementById('f-awards').value, '');
  // 敏感控件保持原样
  assert.strictEqual(doc.getElementById('f-pwd').value, '');
  assert.strictEqual(doc.getElementById('f-code').value, '');
  assert.strictEqual(doc.getElementById('f-card').value, '');
  assert.strictEqual(doc.querySelector('input[name="agree"]').checked, false);

  // 受控组件依赖的事件已触发
  assert.ok(counts['f-name'].input >= 1 && counts['f-name'].change >= 1);
  assert.ok(counts['f-email'].input >= 1 && counts['f-email'].change >= 1);
  assert.ok(counts['f-city'].input >= 1 && counts['f-city'].change >= 1);
  assert.ok(counts['w-period'].input >= 1 && counts['w-period'].change >= 1);
  assert.ok(counts['f-ot'].change >= 1);
  // 绝不点击提交按钮、绝不触发表单提交
  assert.strictEqual(submitCount, 0);
  assert.strictEqual(submitClicks, 0);

  // 非法 / 过期 id 安全失败
  const bad = page.api.fillItems([{ id: 'jf-999-1', value: 'x' }]);
  assert.strictEqual(bad.ok, true);
  assert.strictEqual(bad.summary.failed, 1);
  assert.ok(/过期/.test(bad.results[0].message));
  page.dom.window.close();
});

test('content：重新扫描后旧预览失效；日期输入框格式适配；开关型复选框可取消勾选', function () {
  const page = createPage(RICH_FORM_HTML);
  const doc = page.window.document;
  const profile = makeProfile({ acceptTravel: '否', acceptOvertime: '否' });
  const first = page.api.scanDocument(profile, null);
  const second = page.api.scanDocument(profile, null);
  const stale = page.api.fillItems([{ id: first.candidates[0].id, value: '旧值' }]);
  assert.strictEqual(stale.summary.failed, 1, '重新识别后旧 id 必须失效');
  assert.strictEqual(doc.getElementById('f-name').value, '');

  // 页面上的加班复选框默认被勾选，资料为「否」时应取消勾选
  doc.getElementById('f-ot').checked = true;
  const ot = second.candidates.find(function (c) { return c.fieldKey === 'acceptOvertime'; });
  assert.strictEqual(ot.value, 'false');
  const res = page.api.fillItems([{ id: ot.id, value: 'false' }]);
  assert.strictEqual(res.summary.success, 1);
  assert.strictEqual(doc.getElementById('f-ot').checked, false);

  // 日期输入框适配
  const month = doc.createElement('input'); month.type = 'month';
  const date = doc.createElement('input'); date.type = 'date';
  const text = doc.createElement('input'); text.type = 'text';
  assert.strictEqual(page.api.adaptValueForInput(month, '2020.09'), '2020-09');
  assert.strictEqual(page.api.adaptValueForInput(month, '2020年9月'), '2020-09');
  assert.strictEqual(page.api.adaptValueForInput(date, '1999.08'), '1999-08-01');
  assert.strictEqual(page.api.adaptValueForInput(date, '1999-08-15'), '1999-08-15');
  assert.strictEqual(page.api.adaptValueForInput(date, '2020.09 - 2024.06'), null, '区间不能塞进单个日期框');
  assert.strictEqual(page.api.adaptValueForInput(text, '任意文本'), '任意文本');
  page.dom.window.close();
});

test('content：站点专属映射覆盖通用规则（精确域名优先，父域名继承）', function () {
  const page = createPage('<form><div class="form-item"><label for="academy">所在书院</label><input id="academy"></div></form>');
  const profile = makeProfile();
  const plain = page.api.scanDocument(profile, null);
  assert.strictEqual(plain.candidates.length, 0, '未配置站点规则时不应匹配「所在书院」');

  const map = {
    'example.com': '所在书院=school',
    'jobs.example.com': '所在书院=school',
  };
  const scanned = page.api.scanDocument(profile, map);
  assert.strictEqual(scanned.candidates.length, 1);
  const cand = scanned.candidates[0];
  assert.strictEqual(cand.fieldKey, 'school');
  assert.strictEqual(cand.value, '华东理工大学');
  assert.strictEqual(cand.via, 'site');
  assert.strictEqual(cand.source, 'label');
  assert.strictEqual(cand.score, 103);
  assert.deepStrictEqual(Array.from(scanned.siteRulesMatched), ['jobs.example.com', 'example.com']);

  const filled = page.api.fillItems([{ id: cand.id, value: cand.value }]);
  assert.strictEqual(filled.summary.success, 1);
  assert.strictEqual(page.window.document.getElementById('academy').value, '华东理工大学');
  page.dom.window.close();
});

test('content：不扫描密码 / 验证码 / 支付 / 协议（即使标签含资料关键词）', function () {
  const page = createPage(`
    <form>
      <div><label for="a">邮箱验证码</label><input id="a"></div>
      <div><label for="b">姓名（持卡人）</label><input id="b" autocomplete="cc-name"></div>
      <div><label for="c">手机号支付密码</label><input id="c"></div>
      <label><input type="checkbox" id="d" name="agree"> 本人承诺所填信息真实有效，同意《用户协议》</label>
      <div><label for="e">联系电话</label><input id="e" placeholder="手机号"></div>
    </form>`, 'https://secure.example.com/form');
  const res = page.api.scanDocument(makeProfile(), null);
  assert.strictEqual(res.candidates.length, 1, '只有普通联系电话可以识别');
  assert.strictEqual(res.candidates[0].fieldKey, 'phone');
  assert.strictEqual(res.stats.skipped.sensitive, 4);
  assert.strictEqual(res.stats.skipped.option >= 0, true);
  page.dom.window.close();
});

// 手动自测页 job-form-filler/test-form.html 的完整回归：识别数量、来源、区块就近判断、最高学历、安全跳过、站点映射
test('content：自测表单 test-form.html 完整识别与安全边界', function () {
  const full = fs.readFileSync(path.join(EXT, 'test-form.html'), 'utf8');
  const body = full.slice(full.indexOf('<body>') + 6, full.indexOf('</body>')).replace(/<script[\s\S]*?<\/script>/g, '');
  const page = createPage(body, 'https://jobs.example.com/test-form.html');
  const profile = makeProfile();
  const res = page.api.scanDocument(profile, null);

  assert.strictEqual(res.candidates.length, 32, '自测页应识别 32 个可填项');
  assert.strictEqual(res.stats.skipped.sensitive, 4, '密码 / 验证码 / 银行卡 / 协议全部跳过');
  assert.strictEqual(res.stats.skipped.nonFillable, 1, '文件上传跳过');
  assert.strictEqual(res.stats.skipped.unmatched, 1, '「期望薪酬」默认不匹配');

  const byLabel = {};
  res.candidates.forEach(function (c) { byLabel[c.pageLabel] = c; });
  assert.strictEqual(byLabel['请输入手机号码'].source, 'placeholder', '手机号只用 placeholder 也应识别');
  assert.strictEqual(byLabel['请输入手机号码'].value, '13800138000');
  assert.strictEqual(byLabel['email'].source, 'name', '邮箱只用 name 也应识别');
  assert.strictEqual(byLabel['email'].score, 75);

  const degreeCands = res.candidates.filter(function (c) { return c.fieldKey === 'degree'; });
  assert.strictEqual(degreeCands.length, 2, '最高学历 + 教育经历学历都应识别');
  assert.deepStrictEqual(Array.from(degreeCands, function (c) { return c.value; }), ['1', '1'], '两处都应取第一条教育经历的本科，而不是被挤到第二条高中');

  assert.ok(byLabel['起止时间'] && byLabel['职责描述'], '工作区块的通用字段应命中');
  const workCands = res.candidates.filter(function (c) { return c.fieldKey === 'workPeriod' || c.fieldKey === 'workDescription'; });
  assert.strictEqual(workCands.length, 2, '工作区块的起止时间 / 职责描述不能被项目区块抢走');
  const projectCands = res.candidates.filter(function (c) { return c.fieldKey === 'projectPeriod' || c.fieldKey === 'projectDescription'; });
  assert.strictEqual(projectCands.length, 2, '项目区块的通用字段应落到项目经历');
  assert.strictEqual(byLabel['职责描述'].value, '负责招聘后台页面开发与性能优化');

  // 确认填入全部候选项：安全控件与未识别控件必须保持原样
  const items = res.candidates.map(function (c) { return { id: c.id, value: c.value }; });
  const filled = page.api.fillItems(items);
  assert.strictEqual(filled.summary.failed, 0, '所有候选项都应填入成功');
  const doc = page.window.document;
  assert.strictEqual(doc.getElementById('mobile').value, '13800138000');
  assert.strictEqual(doc.getElementById('workEmail').value, 'linxiao@example.com');
  assert.strictEqual(doc.getElementById('edu1Degree').value, 'benke');
  assert.strictEqual(doc.getElementById('overtimeOk').checked, false, '资料为「否」时不勾选加班');
  assert.strictEqual(doc.getElementById('loginPassword').value, '');
  assert.strictEqual(doc.getElementById('smsCode').value, '');
  assert.strictEqual(doc.getElementById('bankCard').value, '');
  assert.strictEqual(doc.getElementById('expectedPay').value, '', '未配置站点规则时不应填期望薪酬');
  assert.strictEqual(doc.getElementById('agree').checked, false, '协议勾选框绝不能被勾选');
  assert.strictEqual(doc.getElementById('submitCount').textContent, '0', '绝不自动提交');

  // 配置站点专属映射后，「期望薪酬」才被识别（站点规则加分）
  const withSite = page.api.scanDocument(profile, { 'jobs.example.com': '期望薪酬=expectedSalary' });
  assert.strictEqual(withSite.candidates.length, 33);
  const pay = withSite.candidates.filter(function (c) { return c.fieldKey === 'expectedSalary'; });
  assert.strictEqual(pay.length, 2);
  assert.strictEqual(pay[1].via, 'site');
  assert.strictEqual(pay[1].pageLabel, '期望薪酬');
  assert.strictEqual(pay[1].score, 103);
  assert.strictEqual(pay[1].value, '18k-22k');
  page.dom.window.close();
});

/* ======================================================================
 * 三、React 受控组件测试
 * ==================================================================== */
test('content：React 19 受控 input / radio / select / checkbox 填充后状态同步', async function () {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'https://react.example.com/apply',
    pretendToBeVisual: true,
  });
  const window = dom.window;
  window.HTMLElement.prototype.getClientRects = function () { return [{ width: 100, height: 20 }]; };

  const saved = {
    window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
    document: Object.getOwnPropertyDescriptor(globalThis, 'document'),
    navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
    HTMLElement: Object.getOwnPropertyDescriptor(globalThis, 'HTMLElement'),
    Node: Object.getOwnPropertyDescriptor(globalThis, 'Node'),
    Event: Object.getOwnPropertyDescriptor(globalThis, 'Event'),
    act: Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT'),
  };
  Object.defineProperty(globalThis, 'window', { value: window, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: window.document, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'navigator', { value: window.navigator, configurable: true });
  Object.defineProperty(globalThis, 'HTMLElement', { value: window.HTMLElement, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'Node', { value: window.Node, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'Event', { value: window.Event, configurable: true, writable: true });
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;

  let root = null;
  try {
    const React = require('react');
    const ReactDOMClient = require('react-dom/client');
    const act = React.act;
    assert.strictEqual(typeof act, 'function', 'React 19 应导出 act');

    function App() {
      const [name, setName] = React.useState('');
      const [gender, setGender] = React.useState('');
      const [city, setCity] = React.useState('');
      const [travel, setTravel] = React.useState(false);
      return React.createElement('form', null,
        React.createElement('div', null,
          React.createElement('label', { htmlFor: 'r-name' }, '姓名'),
          React.createElement('input', { id: 'r-name', value: name, onChange: function (e) { setName(e.target.value); } })
        ),
        React.createElement('fieldset', null,
          React.createElement('legend', null, '性别'),
          React.createElement('label', null,
            React.createElement('input', { type: 'radio', name: 'r-gender', value: '男', checked: gender === '男', onChange: function () { setGender('男'); } }),
            '男'
          ),
          React.createElement('label', null,
            React.createElement('input', { type: 'radio', name: 'r-gender', value: '女', checked: gender === '女', onChange: function () { setGender('女'); } }),
            '女'
          )
        ),
        React.createElement('div', null,
          React.createElement('label', { htmlFor: 'r-city' }, '现居城市'),
          React.createElement('select', { id: 'r-city', value: city, onChange: function (e) { setCity(e.target.value); } },
            React.createElement('option', { value: '' }, '请选择'),
            React.createElement('option', { value: 'sh' }, '上海'),
            React.createElement('option', { value: 'bj' }, '北京')
          )
        ),
        React.createElement('label', null,
          React.createElement('input', { id: 'r-travel', type: 'checkbox', checked: travel, onChange: function (e) { setTravel(e.target.checked); } }),
          ' 是否接受出差'
        ),
        React.createElement('div', { id: 'echo' }, name + '|' + gender + '|' + city + '|' + (travel ? '是' : '否'))
      );
    }

    await act(async function () {
      root = ReactDOMClient.createRoot(window.document.getElementById('root'));
      root.render(React.createElement(App));
    });
    const doc = window.document;
    assert.strictEqual(doc.getElementById('echo').textContent, '|||否');

    // 用 Node 侧的 content.js 扫描 React 表单（传入 React 的 document / window）
    const scan = NODE_CONTENT.scanDocument(makeProfile({ gender: '男', city: '上海', acceptTravel: '是' }), null, doc, window);
    const keys = scan.candidates.map(function (c) { return c.fieldKey; }).sort();
    assert.deepStrictEqual(keys, ['acceptTravel', 'city', 'fullName', 'gender']);
    const byKey = {};
    scan.candidates.forEach(function (c) { byKey[c.fieldKey] = c; });
    assert.strictEqual(byKey.fullName.value, '林晓');
    assert.strictEqual(byKey.gender.options[Number(byKey.gender.value)].label, '男');
    assert.strictEqual(byKey.city.options[Number(byKey.city.value)].label, '上海');

    let fillRes;
    await act(async function () {
      fillRes = NODE_CONTENT.fillItems([
        { id: byKey.fullName.id, value: '林晓（React）' },
        { id: byKey.gender.id, value: '0' },
        { id: byKey.city.id, value: '0' },
        { id: byKey.acceptTravel.id, value: 'true' },
      ]);
    });
    assert.deepStrictEqual(fillRes.summary, { total: 4, success: 4, failed: 0 });
    // React 状态已同步：echo 由 state 渲染，必须变成新值
    assert.strictEqual(doc.getElementById('echo').textContent, '林晓（React）|男|sh|是');
    assert.strictEqual(doc.getElementById('r-name').value, '林晓（React）');
    assert.strictEqual(doc.querySelector('input[name="r-gender"][value="男"]').checked, true);
    assert.strictEqual(doc.getElementById('r-city').value, 'sh');
    assert.strictEqual(doc.getElementById('r-travel').checked, true);
  } finally {
    try { if (root) await require('react').act(async function () { root.unmount(); }); } catch (e) { /* 忽略清理错误 */ }
    Object.keys({ window: 1, document: 1, navigator: 1, HTMLElement: 1, Node: 1, Event: 1 }).forEach(function (key) {
      const map = { window: saved.window, document: saved.document, navigator: saved.navigator, HTMLElement: saved.HTMLElement, Node: saved.Node, Event: saved.Event };
      if (map[key]) Object.defineProperty(globalThis, key, map[key]); else { try { delete globalThis[key]; } catch (e) {} }
    });
    if (saved.act) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', saved.act);
    else { try { delete globalThis.IS_REACT_ACT_ENVIRONMENT; } catch (e) {} }
    dom.window.close();
  }
});

/* ======================================================================
 * 四、popup.js 端到端测试（popup ↔ content 通过 chrome mock 连通）
 * ==================================================================== */
const POPUP_FORM_HTML = `
<form id="applyForm">
  <div class="form-item"><label for="name">姓名</label><input id="name"></div>
  <div class="form-item"><label for="phone">手机号</label><input id="phone"></div>
  <div class="form-item"><label for="email">电子邮箱</label><input id="email" type="email"></div>
  <fieldset class="form-item">
    <legend>性别</legend>
    <label><input type="radio" name="gender" value="male">男</label>
    <label><input type="radio" name="gender" value="female">女</label>
  </fieldset>
  <div class="form-item"><label for="city">现居城市</label><select id="city"><option value="">请选择</option><option value="bj">北京</option><option value="sh">上海</option></select></div>
  <div class="form-item"><label for="salary">期望薪资</label><input id="salary"></div>
  <div class="form-item">
    <div class="form-label">是否接受出差</div>
    <div class="radio-row">
      <label><input type="radio" name="travel" value="yes">接受</label>
      <label><input type="radio" name="travel" value="no">不接受</label>
    </div>
  </div>
  <div class="form-item"><label><input type="checkbox" id="ot" name="ot"> 是否接受加班</label></div>
  <div class="form-item"><label for="self">自我评价</label><textarea id="self"></textarea></div>
  <div class="form-item"><label for="pwd">登录密码</label><input id="pwd" type="password"></div>
  <div class="form-item"><label for="code">短信验证码</label><input id="code"></div>
  <div class="form-item"><label for="card">银行卡号</label><input id="card"></div>
  <div class="form-item"><label><input type="checkbox" name="agree"> 我已阅读并同意《隐私政策》</label></div>
  <input type="hidden" name="csrf" value="abc">
  <button id="submitBtn" type="submit">提交申请</button>
</form>`;

function openPopup(env) {
  const errors = [];
  const vc = new VirtualConsole();
  vc.on('jsdomError', function (err) {
    if (!/Could not parse CSS/i.test(err.message)) errors.push('jsdomError: ' + err.message);
  });
  vc.on('error', function () {
    errors.push('console.error: ' + Array.prototype.slice.call(arguments).join(' '));
  });
  env.errors = errors;
  env.calls = { messages: [], executeScript: [], storageSet: 0, storageGet: 0, scanResponses: 0 };
  return JSDOM.fromFile(path.join(EXT, 'popup.html'), {
    runScripts: 'dangerously',
    resources: 'usable',
    pretendToBeVisual: true,
    virtualConsole: vc,
    beforeParse: function (window) {
      const clone = function (v) { return v === undefined ? undefined : JSON.parse(JSON.stringify(v)); };
      window.chrome = {
        storage: {
          local: {
            get: function (keys) {
              env.calls.storageGet += 1;
              const out = {};
              const list = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(env.store));
              list.forEach(function (key) {
                if (Object.prototype.hasOwnProperty.call(env.store, key)) out[key] = clone(env.store[key]);
              });
              return Promise.resolve(out);
            },
            set: function (obj) {
              env.calls.storageSet += 1;
              Object.keys(obj).forEach(function (key) { env.store[key] = clone(obj[key]); });
              return Promise.resolve();
            },
          },
        },
        tabs: {
          query: function () { return Promise.resolve([{ id: 7, url: env.tabUrl, title: '测试网申' }]); },
          sendMessage: function (tabId, msg) {
            env.calls.messages.push(msg.type);
            if (msg.type === 'JF_PING') {
              if (env.requireInjection && !env.injected) return Promise.reject(new Error('Could not establish connection. Receiving end does not exist.'));
              return Promise.resolve({ ok: true, version: 1 });
            }
            if (msg.type === 'JF_SCAN') {
              const res = env.pageApi.scanDocument(clone(msg.profile), clone(msg.siteRules));
              env.calls.scanResponses += 1;
              return Promise.resolve(clone(res));
            }
            if (msg.type === 'JF_FILL') {
              if (env.beforeFill) env.beforeFill();
              const res = env.pageApi.fillItems(clone(msg.items));
              if (env.afterFill) env.afterFill(res);
              return Promise.resolve(clone(res));
            }
            return Promise.reject(new Error('unknown message type: ' + msg.type));
          },
        },
        scripting: {
          executeScript: function (opts) {
            env.calls.executeScript.push(opts);
            env.injected = true;
            return Promise.resolve([]);
          },
        },
      };
    },
  }).then(function (dom) {
    env.dom = dom;
    env.win = dom.window;
    env.doc = dom.window.document;
    return env;
  });
}

async function popupReady(env, expectedScans) {
  await waitFor(function () {
    const badge = env.doc.getElementById('fillBadge');
    return env.doc.querySelectorAll('#profileSelect option').length === 3
      && env.doc.getElementById('savedHint').textContent !== '正在加载…'
      && env.calls.scanResponses >= (expectedScans || 1)
      && badge && /^\d+$/.test(badge.textContent);
  }, { label: 'popup 初始化与识别完成', timeout: 4500 });
}

function fireValue(env, selector, value) {
  const el = env.doc.querySelector(selector);
  assert.ok(el, '找不到表单元素：' + selector);
  el.value = value;
  el.dispatchEvent(new env.win.Event('input', { bubbles: true }));
  el.dispatchEvent(new env.win.Event('change', { bubbles: true }));
  return el;
}

function findCard(doc, fieldLabel) {
  return Array.prototype.find.call(doc.querySelectorAll('.cand'), function (card) {
    return card.querySelector('.cand-field').textContent === fieldLabel;
  });
}

function cardValue(card) {
  const editor = card.querySelector('.cand-editor input, .cand-editor textarea, .cand-editor select');
  return editor.value;
}

test('popup 端到端：自动保存、自动识别、预览编辑、确认填入、多版本切换、取消', async function () {
  const page = createPage(POPUP_FORM_HTML);
  const pdoc = page.window.document;
  let submitCount = 0;
  pdoc.getElementById('applyForm').addEventListener('submit', function (e) { submitCount += 1; e.preventDefault(); });

  const env = {
    store: {},
    tabUrl: 'https://jobs.example.com/apply',
    pageApi: page.api,
    requireInjection: true,
    injected: false,
  };
  await openPopup(env);
  try {
    await popupReady(env, 1);

    // 初始化：3 个版本、默认版本、懒注入兜底、停留在资料编辑
    const options = env.doc.querySelectorAll('#profileSelect option');
    assert.deepStrictEqual(Array.prototype.map.call(options, function (o) { return o.textContent; }), ['技术岗版', '运营岗版', '通用版']);
    assert.strictEqual(env.doc.getElementById('profileSelect').value, 'profile-1');
    assert.ok(env.calls.executeScript.length === 1, '首次 ping 失败后应通过 scripting.executeScript 兜底注入');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(env.calls.executeScript[0])), { target: { tabId: 7 }, files: ['rules.js', 'content.js'] });
    assert.ok(env.doc.getElementById('tabProfile').classList.contains('active'));
    assert.strictEqual(env.doc.getElementById('fillBadge').textContent, '0');
    assert.strictEqual(env.store.jf_active_profile, 'profile-1');
    assert.strictEqual(env.store.jf_profiles.length, 3);

    // 输入表单字段，自动保存（不点保存按钮，等待防抖）
    fireValue(env, '#fullName', '林晓');
    await waitFor(function () { return env.store.jf_profiles[0].data.fullName === '林晓'; }, { label: '自动保存姓名', timeout: 2500 });
    assert.ok(/^已保存 \d\d:\d\d$/.test(env.doc.getElementById('savedHint').textContent));

    fireValue(env, '#gender', '男');
    fireValue(env, '#phone', '13800138000');
    fireValue(env, '#email', 'linxiao@example.com');
    fireValue(env, '#city', '上海');
    fireValue(env, '#expectedSalary', '18k-22k');
    fireValue(env, '#acceptTravel', '否');
    fireValue(env, '#acceptOvertime', '是');
    fireValue(env, '#selfShort', '短版自我评价');
    fireValue(env, '#selfMedium', '中版自我评价：注重细节与协作');
    fireValue(env, '#selfLong', '长版自我评价：内容更长一些');

    // 点击保存 → 落盘 + 重新扫描 → 自动切到预览
    env.doc.getElementById('saveBtn').click();
    await waitFor(function () {
      return env.doc.getElementById('tabFill').classList.contains('active') && env.doc.querySelectorAll('.cand').length === 9;
    }, { label: '保存后自动识别并进入预览', timeout: 4000 });
    await waitFor(function () { return env.calls.scanResponses >= 2; }, { label: '第二次扫描完成' });

    // 保存后的本地数据
    const saved1 = env.store.jf_profiles[0];
    assert.strictEqual(saved1.data.phone, '13800138000');
    assert.strictEqual(saved1.data.acceptTravel, '否');
    assert.strictEqual(saved1.data.acceptOvertime, '是');
    assert.strictEqual(saved1.data.selfEvaluation.medium, '中版自我评价：注重细节与协作');
    assert.strictEqual(saved1.data.selfEvaluation.short, '短版自我评价');
    assert.strictEqual(saved1.data.selfEvalLength, 'medium');
    // 空白多条经历被过滤，不产生脏数据
    assert.deepStrictEqual(saved1.data.education, []);
    assert.deepStrictEqual(saved1.data.work, []);

    // 预览列表与安全提示
    const names = Array.prototype.map.call(env.doc.querySelectorAll('.cand-field'), function (el) { return el.textContent; });
    assert.deepStrictEqual(names, ['姓名', '手机', '邮箱', '性别', '现居城市', '期望薪资', '是否接受出差', '是否接受加班', '自我评价']);
    assert.ok(findCard(env.doc, '姓名').textContent.indexOf('label 命中') !== -1);
    assert.strictEqual(cardValue(findCard(env.doc, '姓名')), '林晓');
    assert.strictEqual(cardValue(findCard(env.doc, '手机')), '13800138000');
    assert.strictEqual(cardValue(findCard(env.doc, '邮箱')), 'linxiao@example.com');
    assert.strictEqual(findCard(env.doc, '性别').querySelector('.cand-editor select').selectedOptions[0].textContent, '男');
    assert.strictEqual(cardValue(findCard(env.doc, '现居城市')), '1'); // 上海
    // 中文 select 选项不依赖页面 value
    assert.ok(env.doc.querySelector('.scan-note').textContent.indexOf('已自动跳过 4 个敏感控件') !== -1);
    assert.ok(env.doc.querySelector('.scan-note').textContent.indexOf('不支持的控件未处理') !== -1);
    assert.strictEqual(env.doc.getElementById('fillBtnRight').textContent, '确认填入 9 项');

    // 预览阶段绝不能改页面
    assert.strictEqual(pdoc.getElementById('name').value, '');
    assert.strictEqual(pdoc.getElementById('phone').value, '');
    assert.strictEqual(pdoc.getElementById('city').value, '');
    assert.strictEqual(pdoc.querySelector('input[name="gender"][value="male"]').checked, false);

    // 修改预览值 + 取消勾选一个字段
    const nameEditor = findCard(env.doc, '姓名').querySelector('.cand-editor input');
    nameEditor.value = '林晓（已核对）';
    nameEditor.dispatchEvent(new env.win.Event('input', { bubbles: true }));
    findCard(env.doc, '期望薪资').querySelector('.cand-check').click();
    assert.strictEqual(env.doc.getElementById('fillBtnRight').textContent, '确认填入 8 项');
    assert.strictEqual(env.doc.getElementById('selectionInfo').textContent, '已勾选 8 / 9 项');
    assert.ok(findCard(env.doc, '期望薪资').classList.contains('unchecked'));

    // 确认填入
    const fillBefore = env.calls.messages.filter(function (t) { return t === 'JF_FILL'; }).length;
    env.doc.getElementById('fillBtnRight').click();
    await waitFor(function () { return env.doc.querySelector('.result-banner'); }, { label: '填入完成', timeout: 3000 });
    assert.strictEqual(env.calls.messages.filter(function (t) { return t === 'JF_FILL'; }).length, fillBefore + 1);
    assert.ok(env.doc.querySelector('.result-banner').classList.contains('success'));
    assert.ok(env.doc.querySelector('.result-banner-title').textContent.indexOf('已填入 8 项') !== -1);
    assert.strictEqual(env.doc.getElementById('fillBtnRight').textContent, '完成');
    assert.strictEqual(env.doc.getElementById('fillBtnLeft').textContent, '重新识别');
    // 页面结果：确认的值写入，未勾选与敏感字段不动
    assert.strictEqual(pdoc.getElementById('name').value, '林晓（已核对）');
    assert.strictEqual(pdoc.getElementById('phone').value, '13800138000');
    assert.strictEqual(pdoc.getElementById('email').value, 'linxiao@example.com');
    assert.strictEqual(pdoc.querySelector('input[name="gender"][value="male"]').checked, true);
    assert.strictEqual(pdoc.getElementById('city').value, 'sh');
    assert.strictEqual(pdoc.getElementById('salary').value, '', '取消勾选的期望薪资不能被填');
    assert.strictEqual(pdoc.querySelector('input[name="travel"][value="no"]').checked, true);
    assert.strictEqual(pdoc.getElementById('ot').checked, true);
    assert.strictEqual(pdoc.getElementById('self').value, '中版自我评价：注重细节与协作');
    assert.strictEqual(pdoc.getElementById('pwd').value, '');
    assert.strictEqual(pdoc.getElementById('code').value, '');
    assert.strictEqual(pdoc.getElementById('card').value, '');
    assert.strictEqual(pdoc.querySelector('input[name="agree"]').checked, false);
    assert.strictEqual(submitCount, 0, '绝不能提交表单');
    // 填入后卡片被锁定并带成功标记
    const successCards = env.doc.querySelectorAll('.cand.is-success');
    assert.strictEqual(successCards.length, 8);
    assert.strictEqual(env.doc.querySelectorAll('.cand.is-error').length, 0);
    assert.strictEqual(successCards[0].querySelector('.cand-editor input').disabled, true);
    assert.strictEqual(env.doc.querySelectorAll('.cand-check:disabled').length, 9);

    // ---------- 多版本切换 ----------
    env.doc.getElementById('tabProfile').click();
    env.doc.getElementById('profileSelect').value = 'profile-2';
    env.doc.getElementById('profileSelect').dispatchEvent(new env.win.Event('change', { bubbles: true }));
    await waitFor(function () { return env.doc.getElementById('versionName').value === '运营岗版'; }, { label: '切换到运营岗版', timeout: 2500 });
    // 改名：顶部下拉框实时更新
    fireValue(env, '#versionName', '运营岗版·内容');
    const renamed = env.doc.querySelector('#profileSelect option[value="profile-2"]').textContent;
    assert.strictEqual(renamed, '运营岗版·内容');
    fireValue(env, '#fullName', '林晓运营');
    fireValue(env, '#phone', '13900139000');
    fireValue(env, '#email', 'ops@example.com');
    fireValue(env, '#gender', '女');
    fireValue(env, '#city', '北京');
    fireValue(env, '#acceptTravel', '是');
    fireValue(env, '#acceptOvertime', '否');
    fireValue(env, '#selfMedium', '运营方向中版自我评价');
    env.doc.getElementById('tabFill').click();
    await waitFor(function () {
      const card = findCard(env.doc, '姓名');
      return env.calls.scanResponses >= 3 && card && cardValue(card) === '林晓运营';
    }, { label: '运营岗版预览', timeout: 4000 });
    assert.strictEqual(cardValue(findCard(env.doc, '手机')), '13900139000');
    assert.strictEqual(cardValue(findCard(env.doc, '邮箱')), 'ops@example.com');
    assert.strictEqual(findCard(env.doc, '邮箱').querySelector('.cand-editor input').disabled, false, '新版本预览应处于未锁定状态');
    assert.strictEqual(findCard(env.doc, '性别').querySelector('.cand-editor select').selectedOptions[0].textContent, '女');
    assert.strictEqual(cardValue(findCard(env.doc, '自我评价')), '运营方向中版自我评价');
    // 切换时旧版本表单已落盘，新版本也已保存
    assert.strictEqual(env.store.jf_profiles[1].name, '运营岗版·内容');
    assert.strictEqual(env.store.jf_profiles[1].data.fullName, '林晓运营');
    assert.strictEqual(env.store.jf_profiles[0].data.fullName, '林晓');
    assert.strictEqual(env.store.jf_active_profile, 'profile-2');

    // 在预览页切换回版本 1 → 重新识别，预览内容跟随版本
    env.doc.getElementById('profileSelect').value = 'profile-1';
    env.doc.getElementById('profileSelect').dispatchEvent(new env.win.Event('change', { bubbles: true }));
    await waitFor(function () {
      const card = findCard(env.doc, '姓名');
      return env.calls.scanResponses >= 4 && card && cardValue(card) === '林晓';
    }, { label: '切回技术岗版预览', timeout: 4000 });
    assert.strictEqual(cardValue(findCard(env.doc, '手机')), '13800138000');
    assert.strictEqual(env.store.jf_active_profile, 'profile-1');
    // 扫描不改页面：仍保持上一次确认填入的内容
    assert.strictEqual(pdoc.getElementById('name').value, '林晓（已核对）');

    // ---------- 取消 ----------
    const fillsBeforeCancel = env.calls.messages.filter(function (t) { return t === 'JF_FILL'; }).length;
    env.doc.getElementById('fillBtnLeft').click();
    await waitFor(function () { return env.doc.querySelector('.empty-title') && env.doc.querySelector('.empty-title').textContent === '已取消本次填充'; }, { label: '取消状态', timeout: 2000 });
    assert.strictEqual(env.doc.getElementById('fillBadge').textContent, '0');
    assert.ok(env.doc.getElementById('footerFill').classList.contains('hidden'));
    assert.strictEqual(env.calls.messages.filter(function (t) { return t === 'JF_FILL'; }).length, fillsBeforeCancel, '取消不应发送填充消息');
    assert.strictEqual(pdoc.getElementById('name').value, '林晓（已核对）');
    assert.strictEqual(pdoc.getElementById('salary').value, '');

    // 没有未捕获的脚本错误
    assert.deepStrictEqual(env.errors, []);
  } finally {
    try { if (env.dom) env.dom.window.close(); } catch (e) {}
    page.dom.window.close();
  }
});

test('popup：站点专属映射的校验、保存、生效与填入', async function () {
  const page = createPage('<form id="f"><div class="form-item"><label for="academy">所在书院</label><input id="academy"></div><button type="submit">提交</button></form>');
  const pdoc = page.window.document;
  let submitCount = 0;
  pdoc.getElementById('f').addEventListener('submit', function (e) { submitCount += 1; e.preventDefault(); });

  const env = {
    store: {
      jf_profiles: [makeProfile(null, 'profile-1', '技术岗版'), { id: 'profile-2', name: '运营岗版', data: {} }, { id: 'profile-3', name: '通用版', data: {} }],
      jf_active_profile: 'profile-1',
      jf_site_rules: {},
    },
    tabUrl: 'https://jobs.example.com/apply',
    pageApi: page.api,
  };
  await openPopup(env);
  try {
    await popupReady(env, 1);
    assert.strictEqual(env.doc.getElementById('fillBadge').textContent, '0');
    assert.ok(env.doc.getElementById('tabProfile').classList.contains('active'));
    assert.strictEqual(env.doc.getElementById('siteHost').textContent, 'jobs.example.com');

    // 非法字段：拒绝保存并提示行号
    env.doc.getElementById('siteRulesAcc').open = true;
    fireValue(env, '#siteRulesText', '所在书院=不存在\n没有等号');
    env.doc.getElementById('saveSiteRulesBtn').click();
    await waitFor(function () { return env.doc.getElementById('siteRulesStatus').classList.contains('error'); }, { label: '站点规则非法提示' });
    assert.ok(env.doc.getElementById('siteRulesStatus').textContent.indexOf('第 1 行') !== -1);
    assert.ok(env.doc.getElementById('siteRulesStatus').textContent.indexOf('第 2 行') !== -1);
    assert.deepStrictEqual(env.store.jf_site_rules, {});

    // 合法规则：关键词别名 + 中文字段名
    const ruleText = '所在书院, 书院名字=school\n到岗时间=到岗时间';
    fireValue(env, '#siteRulesText', ruleText);
    env.doc.getElementById('saveSiteRulesBtn').click();
    await waitFor(function () { return env.doc.getElementById('siteRulesStatus').classList.contains('ok'); }, { label: '站点规则保存成功' });
    assert.strictEqual(env.store.jf_site_rules['jobs.example.com'], ruleText);
    assert.ok(env.doc.getElementById('siteRulesStatus').textContent.indexOf('已保存 2 条规则') !== -1);

    // 进入预览：规则生效
    env.doc.getElementById('tabFill').click();
    await waitFor(function () {
      return env.calls.scanResponses >= 2 && env.doc.querySelectorAll('.cand').length === 1;
    }, { label: '按站点规则识别', timeout: 4000 });
    const card = findCard(env.doc, '学校');
    assert.ok(card, '应匹配到学校字段');
    assert.strictEqual(cardValue(card), '华东理工大学');
    assert.ok(card.textContent.indexOf('站点规则') !== -1);
    assert.strictEqual(cardValue(card), '华东理工大学');
    assert.ok(env.doc.querySelector('.scan-note').textContent.indexOf('已应用站点专属规则：jobs.example.com') !== -1);
    assert.strictEqual(pdoc.getElementById('academy').value, '');

    // 确认填入
    env.doc.getElementById('fillBtnRight').click();
    await waitFor(function () { return env.doc.querySelector('.result-banner'); }, { label: '站点规则字段填入', timeout: 3000 });
    assert.strictEqual(pdoc.getElementById('academy').value, '华东理工大学');
    assert.strictEqual(submitCount, 0);
    assert.deepStrictEqual(env.errors, []);
  } finally {
    try { if (env.dom) env.dom.window.close(); } catch (e) {}
    page.dom.window.close();
  }
});

test('popup：不支持的页面给出明确提示，且不注入脚本、不显示确认按钮', async function () {
  const page = createPage('<div>not used</div>');
  const env = {
    store: {
      jf_profiles: [makeProfile(null, 'profile-1', '技术岗版'), { id: 'profile-2', name: '运营岗版', data: {} }, { id: 'profile-3', name: '通用版', data: {} }],
      jf_active_profile: 'profile-1',
    },
    tabUrl: 'chrome://extensions/',
    pageApi: page.api,
  };
  await openPopup(env);
  try {
    await waitFor(function () {
      return env.doc.querySelectorAll('#profileSelect option').length === 3
        && env.doc.getElementById('savedHint').textContent !== '正在加载…'
        && env.doc.getElementById('fillBadge').textContent === '0';
    }, { label: '异常页初始化', timeout: 3500 });
    assert.strictEqual(env.calls.executeScript.length, 0, '不支持的页面不应尝试注入脚本');
    assert.strictEqual(env.calls.scanResponses, 0);
    assert.strictEqual(env.doc.getElementById('siteHost').textContent, '未识别');
    assert.strictEqual(env.doc.getElementById('siteRulesText').disabled, true);
    assert.strictEqual(env.doc.getElementById('saveSiteRulesBtn').disabled, true);

    env.doc.getElementById('tabFill').click();
    await waitFor(function () {
      const title = env.doc.querySelector('.empty-title');
      return title && title.textContent === '当前页面不支持填充';
    }, { label: '不支持页面提示', timeout: 2500 });
    assert.ok(env.doc.querySelector('.empty-desc').textContent.indexOf('http / https') !== -1);
    assert.ok(env.doc.getElementById('footerFill').classList.contains('hidden'));
    assert.deepStrictEqual(env.errors, []);
  } finally {
    try { if (env.dom) env.dom.window.close(); } catch (e) {}
    page.dom.window.close();
  }
});

test('popup：当前版本没有资料时，引导先去填写资料', async function () {
  const page = createPage(POPUP_FORM_HTML);
  const env = {
    store: {},
    tabUrl: 'https://jobs.example.com/apply',
    pageApi: page.api,
  };
  await openPopup(env);
  try {
    await popupReady(env, 1);
    assert.strictEqual(env.doc.getElementById('fillBadge').textContent, '0');
    env.doc.getElementById('tabFill').click();
    await waitFor(function () {
      const title = env.doc.querySelector('.empty-title');
      return title && title.textContent === '当前版本还没有资料';
    }, { label: '空资料引导', timeout: 4000 });
    assert.ok(env.doc.querySelector('.empty-desc').textContent.indexOf('技术岗版') !== -1);
    assert.ok(env.doc.getElementById('footerFill').classList.contains('hidden'));
    const actions = env.doc.querySelectorAll('.empty-actions .btn');
    assert.strictEqual(actions[0].textContent, '去填写资料');
    actions[1].click(); // 重新识别
    await waitFor(function () { return env.doc.querySelector('.empty-title') && env.doc.querySelector('.empty-title').textContent === '当前版本还没有资料'; }, { label: '再次识别仍空', timeout: 3500 });
    // 去填写资料 → 回到资料页并聚焦姓名
    env.doc.querySelectorAll('.empty-actions .btn')[0].click();
    assert.ok(env.doc.getElementById('tabProfile').classList.contains('active'));
    assert.strictEqual(env.doc.activeElement, env.doc.getElementById('fullName'));
    assert.deepStrictEqual(env.errors, []);
  } finally {
    try { if (env.dom) env.dom.window.close(); } catch (e) {}
    page.dom.window.close();
  }
});

/* ======================================================================
 * 五、结构与隐私静态检查
 * ==================================================================== */
test('manifest 与文件结构：MV3、最小权限、无外部网络调用', function () {
  const manifest = JSON.parse(fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8'));
  assert.strictEqual(manifest.manifest_version, 3);
  assert.deepStrictEqual(manifest.permissions.slice().sort(), ['activeTab', 'scripting', 'storage']);
  assert.strictEqual(manifest.host_permissions, undefined, '不应申请宽泛 host_permissions');
  assert.strictEqual(manifest.action.default_popup, 'popup.html');
  assert.deepStrictEqual(manifest.content_scripts[0].js, ['rules.js', 'content.js']);
  assert.deepStrictEqual(manifest.content_scripts[0].matches.slice().sort(), ['http://*/*', 'https://*/*']);
  assert.strictEqual(manifest.content_scripts[0].all_frames, false);
  // 引用的文件均存在
  const referenced = ['popup.html', 'rules.js', 'content.js', 'icons/icon16.png', 'icons/icon48.png', 'icons/icon128.png'];
  referenced.forEach(function (rel) {
    assert.ok(fs.existsSync(path.join(EXT, rel)), '缺少文件：' + rel);
  });
  // 生产脚本中不得出现网络请求 / 自动提交 API
  const popupJs = fs.readFileSync(path.join(EXT, 'popup.js'), 'utf8');
  const contentJs = fs.readFileSync(path.join(EXT, 'content.js'), 'utf8');
  const rulesJs = fs.readFileSync(path.join(EXT, 'rules.js'), 'utf8');
  [popupJs, contentJs, rulesJs].forEach(function (src) {
    assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|navigator\.sendBeacon/.test(src), '生产脚本不应发起网络请求');
    assert.ok(!/https?:\/\/(?!www\.w3\.org)/.test(src.replace(/http:\/\/\*\/\*|https:\/\/\*\/\*/g, '')), '生产脚本不应包含外部网址');
  });
  assert.ok(!/\.submit\s*\(|\.requestSubmit\s*\(/.test(contentJs + popupJs), '绝不能自动提交表单');
  assert.ok(!/\.click\s*\(/.test(popupJs.replace(/document\.getElementById\('fillBtn[^']*'\)/g, '')), 'popup 不应代替用户点击页面元素');
});

/* ======================================================================
 * 执行
 * ==================================================================== */
(async function run() {
  let passed = 0;
  const failures = [];
  for (let i = 0; i < tests.length; i++) {
    const t = tests[i];
    const started = Date.now();
    try {
      await t.fn();
      passed += 1;
      console.log('PASS  ' + t.name + '  (' + (Date.now() - started) + 'ms)');
    } catch (err) {
      failures.push({ name: t.name, err: err });
      console.log('FAIL  ' + t.name);
      console.error(err && err.stack ? err.stack : err);
    }
  }
  console.log('\n结果：' + passed + ' 通过 / ' + failures.length + ' 失败 / 共 ' + tests.length);
  process.exit(failures.length ? 1 : 0);
})();
