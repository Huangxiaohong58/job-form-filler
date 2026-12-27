# 职填助手 · job-form-filler

一个**纯前端、仅存本机、不联网**的 Chrome / Edge 扩展（Manifest V3），用于求职网申时识别表单字段、按个人资料预填：先在扩展里维护自己的资料（支持 3 个版本），打开招聘网站 / 网申页面后点击扩展图标，扩展**只读扫描**页面并生成预览；你逐项核对、取消勾选或改值后，点「确认填入」才会真正写入页面；**提交按钮始终由你自己点击**。

- 不依赖后端，不调用任何外部 API，没有统计与埋点
- 不使用 `fetch / XMLHttpRequest / WebSocket / sendBeacon`，不加载远程脚本
- 密码、验证码、支付 / 银行卡、协议勾选框在扫描阶段直接跳过
- 永不自动提交表单，不点击任何提交 / 下一步按钮

## 界面预览

以下截图来自 `tests/screens/`，使用演示资料「林晓」（虚构数据）在 Edge 无头模式下渲染：

| 填充预览（确认前） | 资料编辑 |
| --- | --- |
| ![填充预览](tests/screens/fill.png) | ![资料编辑](tests/screens/profile.png) |

| 教育经历（多条） | 当前网站专属映射 |
| --- | --- |
| ![教育经历](tests/screens/education.png) | ![站点映射](tests/screens/site.png) |

| 填入完成 | 已取消 |
| --- | --- |
| ![填入完成](tests/screens/done.png) | ![已取消](tests/screens/cancelled.png) |

## 功能特性

- **资料管理**：`chrome.storage.local` 保存资料，固定 3 个版本（默认「技术岗版 / 运营岗版 / 通用版」，可改名、独立保存），输入后 450ms 防抖自动保存
- **资料字段**：姓名、性别、出生年月、手机、邮箱、现居城市、政治面貌、婚姻状况、期望薪资、到岗时间、是否接受出差、是否接受加班；教育经历 / 工作与实习经历 / 项目经历各支持多条；技能证书、获奖经历、自我评价（短 / 中 / 长三版，可选默认取用版本）
- **字段识别**：扫描 `input / textarea / select / radio / checkbox`，按来源打分并优先使用高分来源：`label`(100) > `aria-label`(95) > `placeholder`(85) > `name`(75) > `id`(70) > 附近文本(55，默认不勾选)
- **预览确认**：逐项展示「将填哪个字段、页面字段名是什么、填什么值、命中来源」，可修改值、取消勾选；只有点「确认填入」才写入页面，取消不修改页面
- **站点专属映射**：按域名保存 `关键词=字段键` 覆盖规则，支持逗号分隔多关键词、`#` 注释、按行号报错、父域名继承
- **安全边界**：跳过密码、验证码、支付 / 银行卡、协议勾选框、文件上传、只读 / 禁用 / 隐藏控件；同名 checkbox 多选组不猜；绝不调用 `.submit()` / `.requestSubmit()`
- **受控组件兼容**：通过原型 `value` setter + 派发 `input` / `change` 事件写入，单选 / 复选优先 `click()`，写后回读校验；已用真实 React 19 受控表单做自动化验证
- **零外部依赖**：扩展运行时代码无第三方库、无远程资源，图标为内联 SVG 与本地 PNG

## 目录结构

```
.
├── job-form-filler/            # 扩展本体（加载已解压扩展时选择此文件夹）
│   ├── manifest.json           # MV3 清单
│   ├── popup.html / popup.js   # 资料编辑、版本切换、预览确认、站点映射
│   ├── content.js              # 页面扫描、安全过滤、确认后填充
│   ├── rules.js                # 字段字典、关键词映射表与匹配纯函数
│   ├── icons/                  # 16 / 48 / 128 PNG 与 SVG 源文件
│   ├── test-form.html          # 本地自测表单页（不参与扩展运行）
│   ├── README.md               # 完整使用说明、已知限制、打包与排查
│   └── TEST_CHECKLIST.md       # 手动自测清单（8 组用例与预期）
├── tests/
│   ├── run-tests.js            # 自动化测试（18 项）
│   ├── pack.py                 # 打包并校验 zip
│   ├── generate_icons.py       # 纯 Python 标准库生成 PNG 图标
│   ├── preview/                # 弹窗界面预览 mock（仅用于截图）
│   └── screens/                # 界面截图
├── dist/
│   └── job-form-filler-1.0.0.zip  # 可直接分发的安装包
├── package.json
└── README.md
```

## 快速开始

### 1. 获取代码

```bash
git clone https://github.com/Huangxiaohong58/job-form-filler.git
cd job-form-filler
```

或者直接下载 [`dist/job-form-filler-1.0.0.zip`](dist/job-form-filler-1.0.0.zip) 并解压。

### 2. 加载到浏览器

- **Chrome**：打开 `chrome://extensions/` → 开启右上角「开发者模式」→「加载已解压的扩展程序」→ 选择 `job-form-filler` 文件夹（直接包含 `manifest.json` 的那一层）
- **Edge**：打开 `edge://extensions/` → 开启「开发人员模式」→「加载解压缩的扩展」→ 选择同一个文件夹

要求 Chrome / Edge 102 及以上。

### 3. 使用

1. 点工具栏的「职填助手」图标 → 在「资料编辑」填好资料并等待自动保存（或点「保存资料」）
2. 打开网申页面（`http://` / `https://`）→ 点扩展图标 → 扩展只读扫描并自动切到「填充预览」
3. 核对卡片，取消不想填的项、按需修改值 → 点「确认填入 N 项」
4. 回到页面核对结果 → **自己手动点击提交 / 下一步**

更详细的图文步骤、字段优先级、站点映射语法、已知限制与排查见 [`job-form-filler/README.md`](job-form-filler/README.md)。

### 4. 本地自测

`test-form.html` 不能直接以 `file://` 打开（扩展只对 http/https 生效），需要本地 HTTP 服务：

```bash
cd job-form-filler
python -m http.server 8080
# 浏览器访问 http://localhost:8080/test-form.html
```

按 [`job-form-filler/TEST_CHECKLIST.md`](job-form-filler/TEST_CHECKLIST.md) 逐项验证。预期首轮识别 **32** 个可填字段、自动跳过 **4** 个敏感控件与 **1** 个文件控件；在「当前网站专属映射」保存 `期望薪酬=expectedSalary` 后重新识别变为 **33** 项。

## 自动化测试与打包

需要 Node.js 20 或更高（开发时使用 Node 22）：

```bash
npm install     # 仅安装测试依赖：jsdom、react、react-dom
npm test        # 18 项自动化测试
npm run pack    # 生成并校验 dist/job-form-filler-1.0.0.zip（需要 Python 3）
```

测试覆盖：`rules.js` 匹配与排除词、优先级、区块解析、选项同义值、站点映射；`content.js` 整页扫描、多条经历、安全跳过、只填确认项、不提交表单、日期适配、React 19 受控组件状态同步；`popup.js` 端到端流程（自动保存、识别、编辑、确认、多版本切换、取消、站点映射、不支持页面、空资料引导）；以及 MV3 清单、最小权限、无网络 API、无外部网址的静态检查。

## 安全与隐私

- 资料仅保存在本机浏览器 `chrome.storage.local`（键：`jf_profiles`、`jf_active_profile`、`jf_site_rules`），不使用 `storage.sync`
- 扩展运行时不发起任何网络请求，不上传资料
- 扫描阶段只读 DOM；只有点击「确认填入」后才写入已勾选控件
- 页面里不扫描、不填充、不点击：密码、验证码、支付 / 银行卡、协议勾选框、文件上传、提交 / 按钮控件

## 已知限制（摘要）

- **iframe 内的表单不扫描**（`all_frames: false`）
- 验证码 / 滑块、文件上传、富文本编辑器、基于 `div` 的自定义下拉（远程搜索、级联、树选择）需要手动处理
- 日期区间与单个 `date / month` 输入框不匹配时会跳过；`month` 只接受 `YYYY-MM`，`date` 只接受 `YYYY-MM-DD`
- 单选组缺少可读题干、受控组件回写拦截、SPA 动态加载等场景可能漏识别或填入失败，可点「重新识别」或手动补填
- 浏览器内置页、扩展商店、PDF 阅读器、`file://` 页面不支持

完整列表与对应处理方式见 [`job-form-filler/README.md`](job-form-filler/README.md)。

## 说明

- 仓库内演示资料（林晓、手机号、邮箱、学校、公司等）均为虚构，仅用于测试与截图
- 本项目与任何招聘平台无关；扩展只做表单识别与预填辅助，**填入内容请务必自行核对后再提交**
- 各网站的表单结构可能随时调整，遇到识别不准时可通过「当前网站专属映射」或修改 `rules.js` 自行扩展
