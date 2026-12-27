/* 仅用于界面预览/截图：模拟 chrome API 与 content 返回，不参与扩展打包 */
(function () {
  var demoData = {
    fullName: '林晓', gender: '男', birthDate: '1999.08', phone: '13800138000', email: 'linxiao@example.com', city: '上海',
    politicalStatus: '共青团员', maritalStatus: '未婚', expectedSalary: '18k-22k', availableDate: '一周内',
    acceptTravel: '是', acceptOvertime: '否',
    skills: 'CET-6、计算机二级、熟悉 JavaScript / React / Node.js，了解 MySQL 与 Git 协作流程。',
    awards: '校级一等奖学金（2022）、优秀学生干部（2023）、全国大学生数学建模竞赛省二等奖',
    selfEvaluation: {
      short: '计算机专业本科，前端基础扎实，学习能力强。',
      medium: '计算机专业本科，具备前端项目与实习经验，熟悉 React 与 Node.js，注重代码质量与团队协作。',
      long: '计算机专业本科，熟悉 React 与 Node.js，有校园项目与前端实习经历，能够独立完成页面开发与性能优化；习惯用数据验证结果，沟通主动，希望在技术岗位上持续成长。'
    },
    selfEvalLength: 'medium',
    education: [
      { start: '2020.09', end: '2024.06', school: '华东理工大学', major: '计算机科学与技术', degree: '本科', fullTime: '是' },
      { start: '2017.09', end: '2020.06', school: '上海市第二中学', major: '理科', degree: '高中/中专', fullTime: '是' }
    ],
    work: [{ start: '2023.07', end: '2023.12', company: '星云科技', title: '前端开发实习生', description: '负责招聘后台页面开发与性能优化，参与组件库建设。' }],
    projects: [{ name: '校园二手交易平台', role: '前端负责人', start: '2023.03', end: '2023.06', description: '基于 React 实现商品发布、搜索与站内沟通。', result: '校内注册用户 1200+，周活约 300。' }]
  };
  function clone(v) { return JSON.parse(JSON.stringify(v)); }
  var store = {
    jf_profiles: [
      { id: 'profile-1', name: '技术岗版', data: clone(demoData) },
      { id: 'profile-2', name: '运营岗版', data: Object.assign(clone(demoData), { fullName: '林晓', city: '杭州', expectedSalary: '12k-16k', acceptTravel: '是', acceptOvertime: '是' }) },
      { id: 'profile-3', name: '通用版', data: Object.assign(clone(demoData), { expectedSalary: '面议' }) }
    ],
    jf_active_profile: 'profile-1',
    jf_site_rules: {}
  };
  var seq = 0;
  function getProfile() {
    var id = store.jf_active_profile;
    return store.jf_profiles.find(function (p) { return p.id === id; }) || store.jf_profiles[0];
  }
  function buildScan() {
    var p = getProfile();
    var d = p.data;
    var n = ++seq;
    var defs = [
      ['姓名', 'fullName', 'text', d.fullName, 'label', 'label 命中', 100, true, '姓名', '姓名'],
      ['手机', 'phone', 'text', d.phone, 'label', 'label 命中', 100, true, '手机号码', '手机号码'],
      ['邮箱', 'email', 'text', d.email, 'label', 'label 命中', 100, true, '电子邮箱', '电子邮箱'],
      ['性别', 'gender', 'radio', '0', 'label', 'label 命中', 100, true, '性别', '性别', [{ value: '0', label: '男' }, { value: '1', label: '女' }]],
      ['现居城市', 'city', 'select', '1', 'label', 'label 命中', 100, true, '现居城市', '现居城市', [{ value: '0', label: '北京' }, { value: '1', label: '上海' }, { value: '2', label: '深圳' }]],
      ['最高学历', 'degree', 'radio', '1', 'label', 'label 命中', 100, true, '最高学历', '最高学历', [{ value: '0', label: '大专' }, { value: '1', label: '本科' }, { value: '2', label: '硕士' }, { value: '3', label: '博士' }]],
      ['期望薪资', 'expectedSalary', 'text', d.expectedSalary, 'placeholder', 'placeholder 命中', 85, true, '期望薪资（如 18k-22k）', '请输入期望薪资'],
      ['是否接受出差', 'acceptTravel', 'radio', d.acceptTravel === '是' ? '0' : '1', 'label', 'label 命中', 100, true, '是否接受出差', '是否接受出差', [{ value: '0', label: '接受' }, { value: '1', label: '不接受' }]],
      ['是否接受加班', 'acceptOvertime', 'checkbox', d.acceptOvertime === '是' ? 'true' : 'false', 'label', 'label 命中', 100, true, '是否接受加班', '是否接受加班', [{ value: 'true', label: '勾选' }, { value: 'false', label: '不勾选' }]],
      ['到岗时间', 'availableDate', 'text', d.availableDate, 'nearby', '附近文本 · 请核对', 55, false, '到岗时间', '预计到岗时间'],
      ['自我评价', 'selfEvaluation', 'textarea', d.selfEvaluation[d.selfEvalLength || 'medium'], 'label', 'label 命中', 100, true, '自我评价', '自我评价']
    ];
    var candidates = defs.map(function (x, i) {
      var c = {
        id: 'jf-' + n + '-' + (i + 1), kind: x[2], fieldKey: x[1], fieldLabel: x[0], value: x[3],
        source: x[4], via: 'global', score: x[6], defaultChecked: x[7], pageLabel: x[8], keyword: x[9], matchedText: x[8]
      };
      if (x[10]) c.options = x[10];
      return c;
    });
    return {
      ok: true,
      page: { hostname: 'jobs.example.com', title: '前端开发工程师 · 网申', url: 'https://jobs.example.com/apply' },
      profileId: p.id, profileName: p.name, candidates: candidates,
      stats: { controls: 21, candidates: candidates.length, skipped: { sensitive: 4, nonFillable: 2, unmatched: 3, empty: 0, option: 1, ambiguous: 0, unsupported: 0 } },
      siteRulesMatched: [], siteRuleErrors: []
    };
  }
  window.chrome = {
    storage: {
      local: {
        get: function (keys) {
          var out = {};
          (Array.isArray(keys) ? keys : [keys]).forEach(function (k) { if (k in store) out[k] = clone(store[k]); });
          return Promise.resolve(out);
        },
        set: function (obj) { Object.keys(obj).forEach(function (k) { store[k] = clone(obj[k]); }); return Promise.resolve(); }
      }
    },
    tabs: {
      query: function () { return Promise.resolve([{ id: 7, url: 'https://jobs.example.com/apply', title: '前端开发工程师 · 网申' }]); },
      sendMessage: function (tabId, msg) {
        if (msg.type === 'JF_PING') return Promise.resolve({ ok: true, version: 1 });
        if (msg.type === 'JF_SCAN') return Promise.resolve(buildScan());
        if (msg.type === 'JF_FILL') {
          return new Promise(function (resolve) {
            setTimeout(function () {
              var results = msg.items.map(function (it) { return { id: it.id, ok: true, message: '已填入' }; });
              resolve({ ok: true, results: results, summary: { total: results.length, success: results.length, failed: 0 } });
            }, 260);
          });
        }
        return Promise.reject(new Error('unknown'));
      }
    },
    scripting: { executeScript: function () { return Promise.resolve([]); } }
  };

  // 截图时关闭过渡动画，避免无头浏览器在过渡中被截到旧帧
  var style = document.createElement('style');
  style.textContent = '.tab,.btn,.cand,.empty-state,.scan-summary,.chev,.spinner{transition:none!important;animation:none!important}'; document.head.appendChild(style);

  // 根据 ?view= 自动切换界面，仅用于截图
  document.addEventListener('DOMContentLoaded', function () {
    var view = new URLSearchParams(location.search).get('view') || 'fill';
    function waitFor(fn, cb) {
      var start = Date.now();
      (function loop() {
        if (fn()) return cb();
        if (Date.now() - start > 2600) return;
        setTimeout(loop, 30);
      })();
    }
    if (view === 'profile') {
      setTimeout(function () { document.getElementById('tabProfile').click(); var panel = document.getElementById('panelProfile'); if (panel) panel.scrollTop = 0; }, 300);
    } else if (view === 'education') {
      setTimeout(function () {
        document.getElementById('tabProfile').click();
        var accs = document.querySelectorAll('#panelProfile details.acc');
        if (accs[0]) accs[0].open = false;
        if (accs[1]) accs[1].open = true;
        if (accs[2]) accs[2].open = true;
        var panel = document.getElementById('panelProfile');
        if (accs[1] && panel) panel.scrollTop = accs[1].offsetTop - 12;
      }, 300);
    } else if (view === 'site') {
      setTimeout(function () {
        document.getElementById('tabProfile').click();
        document.getElementById('siteRulesAcc').open = true;
        document.querySelectorAll('#panelProfile details.acc').forEach(function (d) { if (d.id !== 'siteRulesAcc') d.open = false; });
        document.getElementById('siteRulesText').value = '# 示例：给当前网站补充专属写法\n毕业院校=school\n到岗时间=availableDate';
        document.getElementById('siteRulesAcc').scrollIntoView({ block: 'start' });
      }, 180);
    } else if (view === 'done') {
      waitFor(function () { return document.querySelectorAll('.cand').length > 0 && !document.getElementById('footerFill').classList.contains('hidden'); }, function () {
        var card = Array.prototype.find.call(document.querySelectorAll('.cand'), function (c) { return c.querySelector('.cand-field').textContent === '姓名'; });
        if (card) {
          var input = card.querySelector('.cand-editor input');
          input.value = '林晓（已核对）';
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
        document.getElementById('fillBtnRight').click();
      });
    } else if (view === 'scroll') {
      waitFor(function () { return document.querySelectorAll('.cand').length > 0; }, function () {
        setTimeout(function () { var panel = document.getElementById('panelFill'); if (panel) panel.scrollTop = 520; }, 80);
      });
    } else if (view === 'cancelled') {
      waitFor(function () { return document.querySelectorAll('.cand').length > 0 && !document.getElementById('footerFill').classList.contains('hidden'); }, function () {
        document.getElementById('fillBtnLeft').click();
      });
    }
  });
})();
