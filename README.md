# 智能课表 · smart-timetable

一款基于微信原生框架 + WorkBuddy 云服务的课表小程序：**上课提醒防迟到**、**空教室找自习位**、**课表文件智能导入**。

课表不用一条条手敲——把教务系统导出的 Excel、CSV，或者一张课表截图丢进去，自动识别成结构化课程。

---

## 功能特性

### 1. 上课提醒不迟到（今日页）

- 顶部大卡片实时显示「正在上课 / 下一节课」，每秒刷新倒计时（如「距上课还有 1 小时 20 分钟」）
- 到点前按你设置的时间自动**震动 + 提示音 + 弹窗**，同一节课只提醒一次
- 「我的」里可设提前 **5 / 10 / 15 / 20 / 30 分钟**，也可单独关掉震动或提示音
- 可把本周课程一键写入手机**系统日历**，由系统负责提醒——这是唯一能在小程序关闭后仍然通知你的方式

### 2. 空教室自习（空教室页）

- 选「星期 + 起止节次」，立刻列出这段时间没课的教室，按楼栋分组
- 教室清单支持**从课表一键同步**（自动收集课表里出现过的教室），也可手动增删
- 判定口径如实标注：依据是你自己课表里登记的占用，可手动补充常有课的教室

### 3. 课表智能导入（导入页）

- 四种来源：课表截图 / 拍照、Excel（`.xlsx` / `.xls`）、CSV / TXT 文件、直接粘贴文字
- 先由**本地规则解析器**还原课表（合并单元格、跨行列都能拆开），规则认不出时才调用**大模型**兜底
- 返回逐条预览让你勾选，识别出的作息时间和开学日期也会一并保存
- 疑似重复的课程自动取消勾选；导入后可随时在课表里点开修改

### 4. 周课表（课表页）

- **网格视图**（含当前时间红线）+ **列表视图**双模式，左右切换周次
- 按开学日期自动处理单双周

## 技术栈

- **前端**：微信原生小程序（无 npm 构建流程，第三方库以单文件形式内置）
- **后端**：WorkBuddy 云服务（PostgreSQL + 行级权限 RLS），应用 ID `wbapp_eQ6q6HlRYCvd2RFN650MYU`
- **表格解析**：SheetJS 0.18.5 完整构建（`packageImport/libs/xlsx.full.js`）
- **智能识别**：WorkBuddy 云服务内置大模型（流式调用，要求返回 JSON）
- **分包**：`packageImport` 分包承载导入页与解析库，主包体积保持在 1MB 以内

## 目录结构

```text
smart-timetable/
├── app.js / app.json / app.wxss        # 全局入口、页面与分包注册、全局样式
├── project.config.json                 # 开发者工具项目配置
├── sitemap.json
├── .wbapp_*.privacy.json               # 隐私接口声明清单
├── assets/chime.wav                    # 上课提示音
├── libs/
│   └── workbuddy-cloud-sdk.miniprogram.js   # 内置云服务 SDK
├── utils/
│   ├── cloud.js                        # 云服务初始化（读取 public-config）
│   ├── public-config.js                # 云服务 endpoint / publishableKey
│   ├── workbuddy-cloud-diagnostics.js  # 官方 wx 诊断适配器
│   ├── store.js                        # 数据访问层 + 大模型调用 + 错误文案
│   ├── timetable.js                    # 时间/周次计算与展示常量
│   ├── defaults.js                     # 默认作息、配色等常量定义
│   └── ui.js                           # toast / loading 封装
├── pages/
│   ├── index/                          # 今日课程与提醒
│   ├── timetable/                      # 周课表
│   ├── empty/                          # 空教室查询
│   ├── me/                             # 设置、日历同步、导入记录
│   ├── login/                          # 邮箱验证码登录
│   └── course-edit/                    # 单门课程增改
└── packageImport/                      # 分包：课表导入
    ├── pages/import/
    ├── utils/sheet.js                  # 文件解析入口（类型嗅探 + 编码识别）
    ├── utils/timetable-rules.js        # 本地规则解析器（纯函数、可离线）
    └── libs/xlsx.full.js               # SheetJS 完整构建
```

## 快速开始

### 1. 克隆仓库

```bash
git clone https://gitee.com/lu-mingbo/smart-timetable.git
```

### 2. 导入微信开发者工具

1. 打开微信开发者工具 → 导入项目
2. 目录选择仓库根目录（`project.config.json` 所在层级）
3. AppID 填你自己的小程序 AppID（仓库中 `project.config.json` 的 `appid` 留空）
4. 若使用自己的云服务，修改 `utils/public-config.js` 中的 `endpoint` 与 `publishableKey`

### 3. 云服务数据表

应用需具备以下数据表，且每张表都有 `owner_id TEXT NOT NULL DEFAULT auth.uid()` 与 RLS 策略（只允许用户读写自己的行）：

| 表名 | 用途 |
| --- | --- |
| `courses` | 课程（名称、星期、节次、周次、单双周、教室、教师） |
| `classrooms` | 教室清单，用于空教室计算 |
| `profiles` | 用户作息设置、提醒与提示音开关 |
| `import_records` | 导入历史与来源文件信息 |

前端**永不发送** `owner_id`，由数据库默认值填充。

### 4. 运行

开发者工具中直接编译即可；真机调试需在「详情 → 本地设置」确认已勾选「增强编译」与 ES6 转 ES5。

## 课表导入说明

### 支持格式

| 格式 | 说明 |
| --- | --- |
| `.xlsx` / `.xls` | 教务系统导出文件，含「HTML 表格伪装的 .xls」 |
| `.csv` / `.txt` | 自动识别 UTF-8 / GBK 编码 |
| 图片 | 课表截图或拍照，走大模型视觉识别 |
| 粘贴文本 | 直接粘贴课表文字内容 |

### 识别流程

```text
文件 → 类型嗅探 → 解码（UTF-8 → 声明编码 → GBK 兜底）
     → 本地规则解析（timetable-rules.js）
         ├─ 成功 → 直接生成课程预览
         └─ 失败 → 大模型识别（JSON 输出）→ 预览
                              ↓
                        用户确认 → 批量写入 courses
```

本地规则解析器专门适配教务系统常见的网格课表：表头找星期、左侧列找节次、单元格按 `◇` 拆成「课程名◇周次(节次)◇教室◇教师」。它是纯函数、不联网，绝大多数标准教务导出文件无需调用大模型，又快又不花额度。

## 数据与隐私

- 所有用户数据按 `owner_id` 行级隔离，云端 RLS 强制校验
- 隐私声明见 `.wbapp_eQ6q6HlRYCvd2RFN650MYU.privacy.json`：邮箱（登录）、相册（拍照导入）、选择文件（课表文件）、写入日历（上课提醒）
- 只读取用户主动选择的文件，不做后台扫描

## 工程约定

改代码前请先读这一节，几条规矩都是踩坑换来的：

1. **不引入 npm 依赖**。本项目没有「构建 npm」流程，第三方库必须作为单文件放进 `libs/`，用相对路径 `require`。
2. **分包边界**：主包不得引用分包资源，分包之间不得互相引用；`packageImport/` 可以引用主包 `utils/`。
3. **`utils/timetable.js` 必须原样转出 `defaults.js` 的常量**（`WEEKDAY_LABELS`、`WEEK_TYPE_LABELS`、`DEFAULT_SECTIONS` 等）。漏转出会导致页面取到 `undefined`，而报错表现却是「课表识别失败」，极难定位。
4. **解析顺序不可颠倒**：先本地规则，再大模型。`timetable-rules.js` 必须保持纯函数、可离线。
5. **大模型只走流式**，且要带 `response_format: {type: 'json_object'}`；选模型时避开 `onlyReasoning` 的思考模型，否则正文可能被思维链挤空。
6. **作息表自洽**：1–4 节上午、5–8 节下午、9–10 节晚上，时间换算全靠这张表，排错会直接导致提醒时间错。

## 回归测试

工作区内附带了四个验证脚本（位于小程序目录**之外**的 `../tools/`，不参与打包），改完代码请全部跑一遍：

```bash
node tools/audit-exports.js              # require 引用与 module.exports 交叉审计
node tools/sim-pages.js                  # 页面生命周期仿真，抓「一进去就崩」
node tools/sim-import.js "课表.xlsx"      # 真实文件跑完整导入流程
python tools/verify-structure.py         # 页面/事件绑定/require/分包/跳转地址校验
```

只跑语法检查是不够的——上述第 3 条的问题语法完全合法，只有仿真才抓得到。

## 常见问题

**导入后提示「识别失败」？**
先在开发者工具 Console 看是否有 JS 异常；若是常量缺失类错误，按工程约定第 3 条检查 `utils/timetable.js` 的导出。

**`.xls` 文件读不出内容？**
请确认 `packageImport/libs/xlsx.full.js` 是 **full** 构建而非 mini 版——mini 版裁掉了 `parse_xlscfb` / `parse_xlml`，读不了老式 xls 和「HTML 伪装的 xls」。

**提醒不响？**
检查「我的 → 提醒开关」与「提示音」是否开启，以及小程序是否在前台（微信后台运行时不保证播报）。

## 参与贡献

1. Fork 本仓库
2. 新建 `feature/xxx` 分支
3. 提交前跑完上面四个回归脚本
4. 发起 Pull Request，说明改动点与影响页面

## 许可证

MIT
