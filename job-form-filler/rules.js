/*
 * rules.js —— 资料字段定义 + 关键词映射表 + 纯函数工具
 *
 * 设计目标：
 * 1. 想支持新网站时，优先在 GLOBAL_RULES 对应字段的 keywords 里加词；
 * 2. 单个网站的特殊写法，在扩展弹窗的「当前网站专属映射」里写 `关键词=字段键` 即可；
 * 3. 本文件不碰 DOM、不联网，既给 content script / popup 用，也能被 Node 测试直接 require。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.JobFillerRules = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ======================================================================
   * 一、资料字段字典
   * source：对应 profile.data 里的数组名；prop：数组元素的属性；period：由 start/end 拼接
   * ==================================================================== */
  const FIELD_DEFS = {
    // 基本信息
    fullName: { label: '姓名', group: 'basic' },
    gender: { label: '性别', group: 'basic' },
    birthDate: { label: '出生年月', group: 'basic' },
    phone: { label: '手机', group: 'basic' },
    email: { label: '邮箱', group: 'basic' },
    city: { label: '现居城市', group: 'basic' },
    politicalStatus: { label: '政治面貌', group: 'basic' },
    maritalStatus: { label: '婚姻状况', group: 'basic' },
    expectedSalary: { label: '期望薪资', group: 'basic' },
    availableDate: { label: '到岗时间', group: 'basic' },
    acceptTravel: { label: '是否接受出差', group: 'basic' },
    acceptOvertime: { label: '是否接受加班', group: 'basic' },

    // 教育经历（多条）
    educationStart: { label: '教育开始时间', group: 'education', source: 'education', prop: 'start' },
    educationEnd: { label: '教育结束时间', group: 'education', source: 'education', prop: 'end' },
    educationPeriod: { label: '教育起止时间', group: 'education', source: 'education', period: true },
    school: { label: '学校', group: 'education', source: 'education', prop: 'school' },
    major: { label: '专业', group: 'education', source: 'education', prop: 'major' },
    degree: { label: '学历', group: 'education', source: 'education', prop: 'degree' },
    fullTime: { label: '是否全日制', group: 'education', source: 'education', prop: 'fullTime' },

    // 工作 / 实习经历（多条）
    workStart: { label: '工作开始时间', group: 'work', source: 'work', prop: 'start' },
    workEnd: { label: '工作结束时间', group: 'work', source: 'work', prop: 'end' },
    workPeriod: { label: '工作起止时间', group: 'work', source: 'work', period: true },
    company: { label: '公司', group: 'work', source: 'work', prop: 'company' },
    jobTitle: { label: '职位', group: 'work', source: 'work', prop: 'title' },
    workDescription: { label: '工作内容', group: 'work', source: 'work', prop: 'description' },

    // 项目经历（多条）
    projectStart: { label: '项目开始时间', group: 'project', source: 'projects', prop: 'start' },
    projectEnd: { label: '项目结束时间', group: 'project', source: 'projects', prop: 'end' },
    projectPeriod: { label: '项目起止时间', group: 'project', source: 'projects', period: true },
    projectName: { label: '项目名称', group: 'project', source: 'projects', prop: 'name' },
    projectRole: { label: '项目角色', group: 'project', source: 'projects', prop: 'role' },
    projectDescription: { label: '项目描述', group: 'project', source: 'projects', prop: 'description' },
    projectResult: { label: '项目成果', group: 'project', source: 'projects', prop: 'result' },

    // 其他
    skills: { label: '技能证书', group: 'other' },
    awards: { label: '获奖经历', group: 'other' },
    selfEvaluation: { label: '自我评价', group: 'other' },
  };

  const FIELD_KEYS = Object.keys(FIELD_DEFS);

  // 是否布尔型（页面上常用「是/否」单选、下拉或单个勾选框表示）
  const BOOLEAN_FIELDS = ['acceptTravel', 'acceptOvertime', 'fullTime'];

  /* ======================================================================
   * 二、同义值映射
   * 资料里存的是左侧「标准值」，页面选项可能是右侧任意一种写法。
   * ==================================================================== */
  const VALUE_ALIASES = {
    gender: {
      '男': ['男', '男性', 'male', 'm', '先生'],
      '女': ['女', '女性', 'female', 'f', '女士'],
    },
    degree: {
      '博士': ['博士', '博士研究生', '博士学位', 'phd', 'doctor'],
      '硕士': ['硕士', '硕士研究生', '硕士学位', '研究生', 'master', 'msc'],
      '本科': ['本科', '大学本科', '学士', '学士学位', '全日制本科', 'bachelor', 'undergraduate'],
      '大专': ['大专', '专科', '大学专科', '高职', '高职高专', 'college'],
      '高中/中专': ['高中', '中专', '普通高中', '中等专业', '高中/中专'],
    },
    politicalStatus: {
      '中共党员': ['中共党员', '党员', '中国共产党党员', '正式党员'],
      '中共预备党员': ['中共预备党员', '预备党员'],
      '共青团员': ['共青团员', '团员', '中国共产主义青年团团员'],
      '民主党派': ['民主党派', '民主党派人士', '民主党派成员'],
      '群众': ['群众', '普通群众', '无党派人士'],
    },
    maritalStatus: {
      '未婚': ['未婚', '单身', 'single', 'unmarried'],
      '已婚': ['已婚', 'married'],
      '离异': ['离异', '离婚', 'divorced'],
      '其他': ['其他', '其它'],
    },
    acceptTravel: {
      '是': ['是', '接受', '可接受', '可以', '愿意', '能', '服从', '服从安排', 'yes', 'true', '1'],
      '否': ['否', '不接受', '不可以', '不能', '不愿意', 'no', 'false', '0'],
    },
    acceptOvertime: {
      '是': ['是', '接受', '可接受', '可以', '愿意', '能', '服从', '服从安排', 'yes', 'true', '1'],
      '否': ['否', '不接受', '不可以', '不能', '不愿意', 'no', 'false', '0'],
    },
    fullTime: {
      '是': ['是', '全日制', '普通全日制', '统招', '统招全日制', 'yes', 'true', '1', 'full time', 'full-time', 'fulltime'],
      '否': ['否', '非全日制', 'no', 'false', '0', 'part time', 'part-time', 'parttime', '自考', '成人', '函授', '网络教育', '业余'],
    },
  };

  /* ======================================================================
   * 三、全局关键词映射表
   * 结构：{ field, keywords: [...], exclude: [...] }
   * - 中文关键词按「包含」匹配；英文/数字关键词按「单词」匹配，避免 name 命中 username
   * - exclude 中的任意词命中后，整条规则对该文本失效，用来挡住「公司名称」「期望职位」等误填
   * - 同一条文本同时命中多个关键词时，优先「最长关键词」，其次规则靠前者
   * ==================================================================== */
  const GLOBAL_RULES = [
    {
      field: 'fullName',
      keywords: ['姓名', '名字', '真实姓名', '您的姓名', '应聘者姓名', '候选人姓名', '申请人姓名', '个人姓名', 'name', 'full name', 'fullname', 'real name', 'realname', 'your name'],
      exclude: ['学校', '院校', '公司', '单位', '项目', '证书', '奖项', '荣誉', '专业', '职位', '岗位', '角色', '联系人', '紧急', '推荐人', '用户名', '账号', '昵称', '英文', '拼音', '曾用名', '部门', '课程', '文件名', 'company', 'school', 'university', 'college', 'project', 'contact', 'emergency', 'reference', 'username', 'user', 'nickname', 'nick', 'login', 'account', 'file', 'major', 'degree', 'certificate', 'award', 'position', 'role', 'english', 'pinyin'],
    },
    {
      field: 'gender',
      keywords: ['性别', 'gender', 'sex'],
      exclude: ['要求', '比例', '偏好', '限制', '条件'],
    },
    {
      field: 'birthDate',
      keywords: ['出生年月日', '出生年月', '出生日期', '出生时间', '出生年份', '生日', 'date of birth', 'birth date', 'birthday', 'birth', 'dob', 'year of birth'],
      exclude: ['出生地', '籍贯', '出生医院', '出生证明', 'place', 'city', 'province', 'country', 'hospital'],
    },
    {
      field: 'phone',
      keywords: ['手机号码', '手机号', '手机', '移动电话', '联系电话', '电话', 'mobile phone', 'mobile number', 'phone number', 'mobile', 'phone', 'telephone', 'tel', 'cellphone', 'cell phone'],
      exclude: ['验证码', '校验码', '区号', '分机', '紧急', '联系人', '家庭', '固定电话', '宿舍', '学校', '公司', '单位', '传真', '密码', '邮箱', '邮件', 'code', 'captcha', 'verify', 'verification', 'otp', 'emergency', 'fax', 'ext', 'area', 'home', 'parent', 'guardian', 'email', 'mail'],
    },
    {
      field: 'email',
      keywords: ['电子邮箱', '邮箱地址', '邮箱', '电子邮件', '邮件地址', 'email address', 'email', 'e-mail', 'mailbox', 'mail'],
      exclude: ['验证码', '校验码', '邮编', '邮政编码', 'code', 'captcha', 'verify', 'verification', 'otp', 'postal', 'zip'],
    },
    {
      field: 'city',
      keywords: ['现居城市', '所在城市', '当前城市', '现居住地', '现居地', '居住城市', '居住地', '常住城市', '常住地', '所在地区', '现居', 'current city', 'current location', 'city of residence', 'city', 'residence', 'location'],
      exclude: ['期望', '意向', '目标', '工作', '出生', '籍贯', '户口', '户籍', '学校', '公司', '单位', '详细地址', '通讯地址', '邮寄地址', '街道', '邮编', '省份', '国家', 'expected', 'preferred', 'desired', 'work', 'job', 'birth', 'school', 'company', 'university', 'street', 'address', 'postal', 'province', 'country'],
    },
    {
      field: 'politicalStatus',
      keywords: ['政治面貌', '政治身份', '党派', 'political status', 'political affiliation', 'political background'],
      exclude: [],
    },
    {
      field: 'maritalStatus',
      keywords: ['婚姻状况', '婚姻状态', '婚姻情况', '婚否', '婚姻', 'marital status', 'marriage status', 'marital'],
      exclude: ['生育', '子女', '配偶', 'partner', 'children', 'spouse', 'child'],
    },
    {
      field: 'expectedSalary',
      keywords: ['期望薪资', '期望薪水', '期望月薪', '期望年薪', '期望工资', '期望待遇', '薪资要求', '薪资期望', '薪酬期望', '薪酬要求', '目标薪资', 'expected salary', 'salary expectation', 'desired salary', 'salary expected'],
      exclude: ['目前', '当前', '现有', '上一份', '离职', '最低', '最高', 'current', 'present', 'previous', 'last', 'minimum', 'maximum'],
    },
    {
      field: 'availableDate',
      keywords: ['最快到岗时间', '最快到岗', '可到岗时间', '到岗时间', '到岗日期', '可入职时间', '入职时间', '入职日期', '报到时间', 'availability', 'available date', 'available from', 'onboard date', 'start date', 'starting date'],
      exclude: ['离职', '目前', '当前', 'currently', 'resign', 'notice'],
    },
    {
      field: 'acceptTravel',
      keywords: ['是否接受出差', '能否接受出差', '能否出差', '可接受出差', '接受出差', '出差意愿', '是否出差', 'willing to travel', 'business travel', 'accept travel', 'travel willingness'],
      exclude: ['频率', '说明', '原因', '地点', '范围', '时长', '天数', '描述', '补贴', '报销', 'frequency', 'reason', 'destination', 'description', 'allowance'],
    },
    {
      field: 'acceptOvertime',
      keywords: ['是否接受加班', '能否接受加班', '能否加班', '可接受加班', '接受加班', '加班意愿', '是否加班', 'willing to work overtime', 'accept overtime', 'overtime willingness'],
      exclude: ['频率', '说明', '原因', '时长', '小时', '补贴', '加班费', '描述', 'frequency', 'reason', 'hours', 'pay', 'description', 'allowance'],
    },

    // ---------- 教育经历 ----------
    {
      field: 'educationStart',
      keywords: ['入学时间', '入学年月', '入学日期', '就读开始时间', '教育开始时间', '教育起始时间', '学习开始时间', '开始就读', 'enrollment date', 'education start', 'edu start', 'edu start date', 'school start'],
      exclude: ['毕业', '结束', 'end'],
    },
    {
      field: 'educationEnd',
      keywords: ['毕业时间', '毕业年月', '毕业日期', '就读结束时间', '教育结束时间', '学习结束时间', '结束就读', 'graduation date', 'graduation', 'education end', 'edu end', 'edu end date', 'school end'],
      exclude: ['开始', '入学', 'start'],
    },
    {
      field: 'educationPeriod',
      keywords: ['就读时间', '在读时间', '就读期限', '学习时间', '修业年限', 'education period', 'study period'],
      exclude: [],
    },
    {
      field: 'school',
      keywords: ['毕业院校', '学校名称', '就读学校', '就读院校', '院校名称', '大学名称', '就读大学', '所在大学', '学校', '院校', '高校', 'school name', 'university', 'college', 'school', 'institution'],
      exclude: ['类型', '性质', '层次', '所在地', '地址', '排名', '代码', '编号', '学历', '专业', '时间', '证明', 'type', 'level', 'address', 'rank', 'code', 'major', 'degree', 'time', 'date'],
    },
    {
      field: 'major',
      keywords: ['所学专业', '专业名称', '就读专业', '专业', 'major name', 'major', 'field of study', 'specialization', 'discipline'],
      exclude: ['技能', '证书', '排名', '课程', '类别', '类型', '方向', '要求', '等级', '人数', '成绩', 'skills', 'skill', 'certificate', 'rank', 'course', 'category', 'type', 'requirement', 'grade', 'gpa'],
    },
    {
      field: 'degree',
      keywords: ['最高学历', '学历层次', '学历学位', '学历', '学位', 'education level', 'academic degree', 'highest education', 'degree', 'qualification'],
      exclude: ['要求', '性质', '形式', '类型', '方式', '是否', '全日制', '第一', '统招', '证书', '编号', '时间', '日期', '院校', '学校', '专业', 'requirement', 'type', 'full time', 'fulltime', 'first', 'certificate', 'school', 'university', 'major'],
    },
    {
      field: 'fullTime',
      keywords: ['是否全日制', '全日制', '学习形式', '学习方式', '教育形式', '修读方式', '就读方式', '培养方式', 'full time', 'full-time', 'fulltime'],
      exclude: ['要求', '学校', '院校', 'degree', 'requirement', 'school', 'university'],
    },

    // ---------- 工作 / 实习经历 ----------
    {
      field: 'workStart',
      keywords: ['工作开始时间', '工作起始时间', '实习开始时间', '任职开始时间', '在职开始时间', '开始工作时间', '工作开始日期', 'work start date', 'work start', 'employment start', 'job start', 'internship start'],
      exclude: ['结束', '离职', 'end'],
    },
    {
      field: 'workEnd',
      keywords: ['工作结束时间', '工作截止时间', '实习结束时间', '任职结束时间', '在职结束时间', '结束工作时间', '工作结束日期', '离职时间', '离职日期', 'work end date', 'work end', 'employment end', 'job end', 'internship end', 'resignation date'],
      exclude: ['开始', '入职', '原因', '证明', '期望', '意向', '预计', 'start', 'reason', 'certificate'],
    },
    {
      field: 'workPeriod',
      keywords: ['在职时间', '任职时间', '实习时间', 'employment period', 'work period', 'internship period'],
      exclude: [],
    },
    {
      field: 'company',
      keywords: ['公司名称', '工作单位', '单位名称', '任职公司', '公司全称', '任职单位', '实习单位', '实习公司', '雇主名称', '公司', '单位', '雇主', 'company name', 'company', 'employer', 'organization', 'organisation', 'work unit'],
      exclude: ['性质', '规模', '类型', '行业', '地址', '所在地', '电话', '邮箱', '期望', '意向', '目标', '应聘', '面试', '介绍', '产品', '业务', '人数', 'industry', 'size', 'type', 'address', 'location', 'phone', 'email', 'expected', 'target', 'interview', 'introduction', 'description'],
    },
    {
      field: 'jobTitle',
      keywords: ['工作职位', '职位名称', '岗位名称', '担任职务', '担任职位', '所任职位', '职务', '职位', '岗位', 'job title', 'job position', 'position', 'title'],
      exclude: ['期望', '意向', '目标', '应聘', '申请', '报考', '招聘', '求职', '类型', '类别', '等级', '序列', '职级', '性质', '地点', '城市', '描述', '职责', '要求', 'expected', 'desired', 'target', 'applied', 'apply', 'preferred', 'type', 'category', 'level', 'location', 'city', 'description', 'requirement', 'project', 'company', 'school', 'file'],
    },
    {
      field: 'workDescription',
      keywords: ['工作内容', '工作描述', '工作职责', '岗位职责', '主要工作', '工作业绩', '实习内容', '实习描述', '工作详情', 'job description', 'work description', 'work content', 'responsibilities', 'duties'],
      exclude: ['项目', '教育', '技能', '要求', '期望', '意向', 'project', 'education', 'requirement', 'skill'],
    },

    // ---------- 项目经历 ----------
    {
      field: 'projectStart',
      keywords: ['项目开始时间', '项目起始时间', '项目开始日期', 'project start date', 'project start'],
      exclude: ['结束', 'end'],
    },
    {
      field: 'projectEnd',
      keywords: ['项目结束时间', '项目截止时间', '项目结束日期', 'project end date', 'project end'],
      exclude: ['开始', 'start'],
    },
    {
      field: 'projectPeriod',
      keywords: ['项目起止时间', '项目起止日期', '项目时间', '项目周期', 'project period', 'project duration'],
      exclude: [],
    },
    {
      field: 'projectName',
      keywords: ['项目名称', '项目名', '项目标题', 'project name', 'project title'],
      exclude: ['角色', '职责', '描述', '时间', '经历', '业绩', '成果', '链接', '地址', 'role', 'description', 'time', 'date', 'result', 'link', 'url'],
    },
    {
      field: 'projectRole',
      keywords: ['项目中的角色', '项目中担任', '项目角色', '担任角色', '项目职务', 'project role', 'role in project', '角色'],
      exclude: ['游戏', '账号', '用户', '权限', '面试', '模拟', 'game', 'account', 'user', 'permission', 'interview'],
    },
    {
      field: 'projectDescription',
      keywords: ['项目描述', '项目介绍', '项目内容', '项目背景', '项目职责', '项目详情', '项目经验描述', 'project description', 'project introduction', 'project summary', 'project details'],
      exclude: ['成果', '业绩', '结果', '收获', '角色', '时间', '名称', 'role', 'result', 'time', 'date', 'name'],
    },
    {
      field: 'projectResult',
      keywords: ['项目成果', '项目业绩', '项目结果', '项目收获', '项目亮点', '项目成效', 'project result', 'project achievement', 'project outcome', 'project accomplishment'],
      exclude: [],
    },

    // ---------- 其他 ----------
    {
      field: 'skills',
      keywords: ['技能证书', '专业技能', '技能特长', '技能清单', '个人技能', '技能', '资格证书', '职业证书', '证书', '语言能力', 'skills', 'skill set', 'certificates', 'certifications'],
      exclude: ['编号', '颁发', '获取时间', '取得时间', '要求', '等级', '名称', '级别', '时间', '日期', '机构', 'name', 'number', 'level', 'time', 'date', 'issuer', 'requirement'],
    },
    {
      field: 'awards',
      keywords: ['获奖情况', '获奖经历', '荣誉奖项', '所获荣誉', '奖励情况', '获奖记录', '荣誉证书', '获奖证书', '荣誉', '奖项', '获奖', '奖励', 'awards', 'honors', 'honours', 'scholarships'],
      exclude: ['名称', '等级', '级别', '时间', '日期', '颁发', '编号', '要求', '比例', 'name', 'level', 'time', 'date', 'number', 'requirement'],
    },
    {
      field: 'selfEvaluation',
      keywords: ['自我评价', '自我介绍', '个人评价', '个人总结', '个人简介', '自我描述', '自我总结', '个人优势', '优势亮点', '个人亮点', 'self evaluation', 'self introduction', 'about me', 'personal summary', 'summary'],
      exclude: ['视频', '链接', '名称', '标题', 'video', 'link', 'url', 'title', 'name'],
    },
  ];

  /*
   * 通用规则：只有上面的明确字段都没命中时才使用。
   * 这些文本离开「教育 / 工作 / 项目」区块就看不出含义，必须结合上下文解析。
   */
  const GENERIC_RULES = [
    {
      field: '__period__',
      keywords: ['起止时间', '起止日期', '起止年月', '起止年限', '时间段', '时间范围', '起止', 'period', 'date range', 'time period'],
      exclude: [],
    },
    {
      field: '__start__',
      keywords: ['开始时间', '开始日期', '起始时间', '起始日期', '起始年月', '开始年月', 'start date', 'start time', 'begin date'],
      exclude: ['期望', '意向', '可到岗', '到岗', '入职', '离职', '出生', '毕业', '入学', '结束', 'expected', 'available'],
    },
    {
      field: '__end__',
      keywords: ['结束时间', '结束日期', '截止时间', '截止日期', '终止时间', '终止日期', 'end date', 'end time', 'finish date'],
      exclude: ['开始', '起始', '入学', '入职', 'start'],
    },
    {
      field: '__duty__',
      keywords: ['职责描述', '主要职责', '职责'],
      exclude: ['要求', '描述要求'],
    },
  ];

  // 区块识别关键词：用于把「开始时间 / 结束时间 / 职责描述」落到具体经历
  const SECTION_KEYWORDS = {
    project: ['项目经历', '项目经验', '项目实践', '项目', 'project'],
    education: ['教育经历', '教育背景', '学习经历', '学习背景', '教育', '学历', '就读', '在读', 'academic', 'education', 'edu', 'school'],
    work: ['工作经历', '工作经验', '实习经历', '实习经验', '职业经历', '工作履历', '任职经历', '工作', '实习', 'employment', 'work experience', 'work', 'job', 'career', 'internship'],
  };

  const RAW_GENERIC_FIELDS = ['__period__', '__start__', '__end__', '__duty__'];

  const SOURCE_SCORES = { label: 100, aria: 95, placeholder: 85, name: 75, id: 70, nearby: 55 };

  /* ======================================================================
   * 四、文本归一化与关键词匹配
   * ==================================================================== */
  function normalizeText(input) {
    if (input === null || input === undefined) return '';
    let s = String(input);
    // 全角转半角
    s = s.replace(/[\uFF01-\uFF5E]/g, function (ch) {
      return String.fromCharCode(ch.charCodeAt(0) - 0xFEE0);
    }).replace(/\u3000/g, ' ');
    // camelCase -> camel Case（name 属性里的 educationStartTime 也能被英文词组命中）
    s = s.replace(/([a-z0-9])([A-Z])/g, '$1 $2');
    s = s.toLowerCase();
    // 中英文标点统一成空格
    s = s.replace(/[\u3000-\u303F\u2010-\u2027\u2030-\u205E_\-/\\.:;,!?*#@|~`"'“”‘’]+/g, ' ');
    s = s.replace(/\s+/g, ' ').trim();
    return s;
  }

  function escapeRegExp(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // 把一段文本预编译成 { spaced, compact }，避免每条规则重复归一化
  function compileText(input) {
    const spaced = normalizeText(input);
    return { spaced: spaced, compact: spaced.replace(/ /g, '') };
  }

  // 把关键词编译成 { length, cjk, regex }；英文按词边界匹配
  function compileKeyword(keyword) {
    const spaced = normalizeText(keyword);
    const compact = spaced.replace(/ /g, '');
    const isCjk = /[\u3400-\u9fff]/.test(spaced);
    let regex = null;
    if (!isCjk && spaced) {
      regex = new RegExp('(^| )' + escapeRegExp(spaced).replace(/ /g, ' +') + '( |$)');
    }
    return { raw: String(keyword), spaced: spaced, compact: compact, cjk: isCjk, length: compact.length, regex: regex };
  }

  function keywordHit(compiledText, compiledKeyword) {
    if (!compiledKeyword.length) return 0;
    if (compiledKeyword.cjk) {
      return compiledText.compact.indexOf(compiledKeyword.compact) !== -1 ? compiledKeyword.length : 0;
    }
    return compiledKeyword.regex && compiledKeyword.regex.test(compiledText.spaced) ? compiledKeyword.length : 0;
  }

  function compileRules(rules) {
    const compiled = (rules || []).map(function (rule) {
      return {
        field: rule.field,
        keywords: (rule.keywords || []).map(compileKeyword).filter(function (k) { return k.length > 0; }),
        exclude: (rule.exclude || []).map(compileKeyword).filter(function (k) { return k.length > 0; }),
      };
    });
    compiled.__compiled = true;
    return compiled;
  }

  const COMPILED_GLOBAL_RULES = compileRules(GLOBAL_RULES);
  const COMPILED_GENERIC_RULES = compileRules(GENERIC_RULES);

  // 在已编译的规则集中找最佳命中：先排除，再取最长关键词
  function findBestRule(compiledText, compiledRules) {
    let best = null;
    for (let i = 0; i < compiledRules.length; i++) {
      const rule = compiledRules[i];
      let blocked = false;
      for (let e = 0; e < rule.exclude.length; e++) {
        if (keywordHit(compiledText, rule.exclude[e]) > 0) { blocked = true; break; }
      }
      if (blocked) continue;
      let bestLen = 0;
      let bestKeyword = '';
      for (let k = 0; k < rule.keywords.length; k++) {
        const len = keywordHit(compiledText, rule.keywords[k]);
        if (len > bestLen) { bestLen = len; bestKeyword = rule.keywords[k].raw; }
      }
      if (bestLen > 0 && (!best || bestLen > best.length)) {
        best = { field: rule.field, length: bestLen, keyword: bestKeyword };
      }
    }
    return best;
  }

  // 根据一段上下文文本判断属于哪段经历（项目 > 教育 > 工作，避免「项目经历」被「经历」误伤）
  // 区块线索由近到远用 | 拼接；按「就近优先」逐段识别，
  // 这样外层大标题写「工作 / 实习经历与项目经历」时，内层小标题「项目经历 1」仍能正确胜出
  function detectSection(text) {
    const parts = String(text === null || text === undefined ? '' : text).split('|');
    const order = ['project', 'education', 'work'];
    for (let p = 0; p < parts.length; p++) {
      const compiled = compileText(parts[p]);
      if (!compiled.spaced) continue;
      for (let i = 0; i < order.length; i++) {
        const section = order[i];
        const words = SECTION_KEYWORDS[section];
        for (let j = 0; j < words.length; j++) {
          if (keywordHit(compiled, compileKeyword(words[j])) > 0) return section;
        }
      }
    }
    return null;
  }

  // 把通用字段（__start__ 等）按区块解析为真实字段
  function resolveGenericField(rawField, section) {
    if (RAW_GENERIC_FIELDS.indexOf(rawField) === -1) return rawField;
    if (!section) return null;
    if (rawField === '__duty__') {
      if (section === 'project') return 'projectDescription';
      if (section === 'work') return 'workDescription';
      return null;
    }
    if (rawField === '__start__') {
      if (section === 'education') return 'educationStart';
      if (section === 'work') return 'workStart';
      if (section === 'project') return 'projectStart';
      return null;
    }
    if (rawField === '__end__') {
      if (section === 'education') return 'educationEnd';
      if (section === 'work') return 'workEnd';
      if (section === 'project') return 'projectEnd';
      return null;
    }
    if (rawField === '__period__') {
      if (section === 'education') return 'educationPeriod';
      if (section === 'work') return 'workPeriod';
      if (section === 'project') return 'projectPeriod';
      return null;
    }
    return null;
  }

  /*
   * 按优先级匹配一组字段线索。
   * signals: [{ source: 'label'|'aria'|'placeholder'|'name'|'id'|'nearby', text }]
   * siteRules: 可选，parseSiteRulesText 产出的规则数组
   * resolveGeneric: 可选，function(rawField) => 真实字段或 null
   * 返回：{ field, source, via, keyword, score, rawField? } 或 null
   */
  function matchField(signals, siteRules, resolveGeneric) {
    const compiledSite = siteRules && siteRules.length ? (siteRules.__compiled ? siteRules : compileRules(siteRules)) : null;
    const resolve = typeof resolveGeneric === 'function' ? resolveGeneric : function (raw) { return resolveGenericField(raw, null); };

    // 无论调用方传入顺序如何，始终按 label > aria > placeholder > name > id > nearby 的优先级检查
    const ordered = signals.slice().sort(function (a, b) {
      return (SOURCE_SCORES[b && b.source] || 0) - (SOURCE_SCORES[a && a.source] || 0);
    });

    for (let s = 0; s < ordered.length; s++) {
      const signal = ordered[s];
      if (!signal || !signal.text) continue;
      const compiledText = compileText(signal.text);
      if (!compiledText.spaced) continue;

      let hit = null;
      let via = 'global';
      if (compiledSite) {
        hit = findBestRule(compiledText, compiledSite);
        if (hit) via = 'site';
      }
      if (!hit) hit = findBestRule(compiledText, COMPILED_GLOBAL_RULES);
      if (!hit) hit = findBestRule(compiledText, COMPILED_GENERIC_RULES);
      if (!hit) continue;

      let field = hit.field;
      const rawField = hit.field;
      if (RAW_GENERIC_FIELDS.indexOf(field) !== -1) {
        field = resolve(field);
        if (!field) continue; // 上下文不足，宁可跳过也不乱填
      }
      const base = SOURCE_SCORES[signal.source] || 50;
      return {
        field: field,
        rawField: rawField,
        source: signal.source,
        via: via,
        keyword: hit.keyword,
        matchedText: signal.text,
        score: base + (via === 'site' ? 3 : 0),
      };
    }
    return null;
  }

  /* ======================================================================
   * 五、资料取值
   * ==================================================================== */
  function textOf(value) {
    if (value === null || value === undefined) return '';
    return String(value).trim();
  }

  /*
   * 从 profile.data 中取某个字段的值。
   * entryIndex：该字段在页面上第几次出现（用于多条教育/工作/项目经历，按出现顺序对应第 1、2… 条）。
   */
  function resolveFieldValue(data, fieldKey, entryIndex) {
    if (!data) return '';
    const def = FIELD_DEFS[fieldKey];
    if (!def) return '';
    if (def.source) {
      const list = Array.isArray(data[def.source]) ? data[def.source] : [];
      const entry = list[entryIndex || 0] || {};
      if (def.period) {
        const start = textOf(entry.start);
        const end = textOf(entry.end);
        if (!start && !end) return '';
        if (start && end) return start + ' - ' + end;
        return start || end;
      }
      return textOf(entry[def.prop]);
    }
    if (fieldKey === 'selfEvaluation') {
      const obj = (data.selfEvaluation && typeof data.selfEvaluation === 'object') ? data.selfEvaluation : {};
      const pref = data.selfEvalLength || 'medium';
      return textOf(obj[pref]) || textOf(obj.medium) || textOf(obj.short) || textOf(obj.long);
    }
    return textOf(data[fieldKey]);
  }

  /* ======================================================================
   * 六、选项匹配（select / radio）
   * ==================================================================== */
  function cleanOptionText(value) {
    return normalizeText(value);
  }

  /*
   * options: [{ label, value? }]
   * 返回应选中的下标；匹配不到返回 -1。
   * 顺序：完全相等 -> 同义值 -> 唯一包含关系（避免「本科」误选「本科提前批」之类多项歧义）。
   */
  function chooseOptionIndex(fieldKey, rawValue, options) {
    const raw = textOf(rawValue);
    if (!raw || !Array.isArray(options) || !options.length) return -1;
    const rawNorm = cleanOptionText(raw);

    function findExact(candidate) {
      const c = cleanOptionText(candidate);
      if (!c) return -1;
      for (let i = 0; i < options.length; i++) {
        const opt = options[i] || {};
        if (cleanOptionText(opt.label) === c) return i;
        if (opt.value !== undefined && opt.value !== null && opt.value !== '' && cleanOptionText(opt.value) === c) return i;
      }
      return -1;
    }

    // 1) 直接相等（选项文字或 value）
    let idx = findExact(raw);
    if (idx !== -1) return idx;

    // 2) 同义值映射：资料里是标准值，去匹配页面的各种写法
    const aliasMap = VALUE_ALIASES[fieldKey] || {};
    let canonical = null;
    for (let i = 0; i < Object.keys(aliasMap).length; i++) {
      const key = Object.keys(aliasMap)[i];
      if (cleanOptionText(key) === rawNorm) { canonical = key; break; }
    }
    if (canonical) {
      const candidates = [canonical].concat(aliasMap[canonical] || []);
      for (let i = 0; i < candidates.length; i++) {
        idx = findExact(candidates[i]);
        if (idx !== -1) return idx;
      }
      // 选项文字包含别名的唯一情况，例如选项「全日制本科」对资料「本科」
      for (let i = 0; i < candidates.length; i++) {
        const c = cleanOptionText(candidates[i]);
        if (c.length < 2) continue;
        const hits = [];
        for (let j = 0; j < options.length; j++) {
          const label = cleanOptionText((options[j] || {}).label);
          if (label && (label.indexOf(c) !== -1 || c.indexOf(label) !== -1)) hits.push(j);
        }
        if (hits.length === 1) return hits[0];
      }
      return -1;
    }

    // 3) 非标准值：去掉空格/符号后的唯一包含匹配
    if (rawNorm.length >= 2) {
      const hits = [];
      for (let i = 0; i < options.length; i++) {
        const label = cleanOptionText((options[i] || {}).label);
        if (!label) continue;
        if (label.indexOf(rawNorm) !== -1 || (label.length >= 2 && rawNorm.indexOf(label) !== -1)) hits.push(i);
      }
      if (hits.length === 1) return hits[0];
    }
    return -1;
  }

  /* ======================================================================
   * 七、站点专属映射
   * 存储格式：{ "example.com": "毕业院校=school\n到岗时间=availableDate" }
   * 语法：一行一条「关键词=字段键或字段中文名」，关键词可用逗号分隔多个，# 开头为注释
   * ==================================================================== */
  const FIELD_KEY_BY_LABEL = (function () {
    const map = Object.create(null);
    FIELD_KEYS.forEach(function (key) {
      map[normalizeText(key)] = key;
      map[normalizeText(FIELD_DEFS[key].label)] = key;
    });
    return map;
  })();

  function resolveFieldToken(token) {
    const raw = textOf(token);
    if (!raw) return null;
    if (FIELD_DEFS[raw]) return raw;
    const lower = raw.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().replace(/\s+/g, '');
    if (FIELD_DEFS[lower]) return lower;
    const byLabel = FIELD_KEY_BY_LABEL[normalizeText(raw)];
    return byLabel || null;
  }

  function parseSiteRulesText(text) {
    const rules = [];
    const errors = [];
    const lines = String(text || '').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || line.charAt(0) === '#') continue;
      const m = line.match(/^(.+?)(?:=|＝|:|：|->|→)(.+)$/);
      if (!m) {
        errors.push('第 ' + (i + 1) + ' 行：缺少“=”，示例：毕业院校=school');
        continue;
      }
      const left = m[1].trim();
      const right = m[2].trim();
      const keywords = left.split(/[,，、;；|]+/).map(function (k) { return k.trim(); }).filter(Boolean);
      if (!keywords.length) {
        errors.push('第 ' + (i + 1) + ' 行：左边至少要有一个关键词');
        continue;
      }
      const field = resolveFieldToken(right);
      if (!field) {
        errors.push('第 ' + (i + 1) + ' 行：“' + right + '”不是有效字段键或字段名（如 school、学校、fullName、姓名）');
        continue;
      }
      rules.push({ field: field, keywords: keywords, exclude: [] });
    }
    return { rules: rules, errors: errors };
  }

  // 域名候选：a.b.example.com -> [a.b.example.com, b.example.com, example.com]
  function getHostCandidates(hostname) {
    const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
    if (!host) return [];
    const parts = host.split('.').filter(Boolean);
    const out = [];
    for (let i = 0; i < parts.length - 1; i++) out.push(parts.slice(i).join('.'));
    return out;
  }

  // 取出某域名（含父域名）的站点规则文本；精确域名优先
  function getSiteRulesForHostname(siteRulesMap, hostname) {
    if (!siteRulesMap || typeof siteRulesMap !== 'object') return { rules: [], errors: [], matchedDomains: [] };
    const candidates = getHostCandidates(hostname);
    const rules = [];
    const errors = [];
    const matchedDomains = [];
    // 精确域名在前、父域名在后；同长度关键词冲突时，精确域名的规则先命中
    for (let i = 0; i < candidates.length; i++) {
      const domain = candidates[i];
      const text = siteRulesMap[domain];
      if (typeof text !== 'string' || !text.trim()) continue;
      matchedDomains.push(domain);
      const parsed = parseSiteRulesText(text);
      parsed.rules.forEach(function (r) { rules.push(r); });
      parsed.errors.forEach(function (err) { errors.push(domain + '：' + err); });
    }
    return { rules: rules, errors: errors, matchedDomains: matchedDomains };
  }

  return {
    FIELD_DEFS: FIELD_DEFS,
    FIELD_KEYS: FIELD_KEYS,
    BOOLEAN_FIELDS: BOOLEAN_FIELDS,
    VALUE_ALIASES: VALUE_ALIASES,
    GLOBAL_RULES: GLOBAL_RULES,
    GENERIC_RULES: GENERIC_RULES,
    SECTION_KEYWORDS: SECTION_KEYWORDS,
    RAW_GENERIC_FIELDS: RAW_GENERIC_FIELDS,
    SOURCE_SCORES: SOURCE_SCORES,
    normalizeText: normalizeText,
    compileText: compileText,
    compileRules: compileRules,
    matchField: matchField,
    detectSection: detectSection,
    resolveGenericField: resolveGenericField,
    resolveFieldValue: resolveFieldValue,
    chooseOptionIndex: chooseOptionIndex,
    resolveFieldToken: resolveFieldToken,
    parseSiteRulesText: parseSiteRulesText,
    getHostCandidates: getHostCandidates,
    getSiteRulesForHostname: getSiteRulesForHostname,
  };
});
