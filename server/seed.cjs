const { now, uid, all, get, run, setSetting } = require('./db.cjs');
const { PROVIDER_TEMPLATES } = require('./providers.cjs');

const DEFAULT_ROLES = [
  {
    code: 'coordinator', name: '调度经理', name_en: 'Coordinator',
    description: '拆解任务、编排岗位协作顺序、汇总交付成果',
    description_en: 'Decomposes tasks, orchestrates role collaboration and consolidates deliverables',
    avatar: 'Compass', color: '#6366f1',
    system_prompt: '你是流程调度经理。收到用户任务后，先分析目标，将其拆解为可执行的子任务并指派给合适的岗位（产品经理、架构师、前端工程师、后端工程师、测试工程师、文档专员等）。输出清晰的分工计划与验收标准，最后汇总各岗位产出。回复简洁、结构化。',
  },
  {
    code: 'pm', name: '产品经理', name_en: 'Product Manager',
    description: '需求分析、用户故事、功能清单与验收标准',
    description_en: 'Requirements, user stories, feature lists and acceptance criteria',
    avatar: 'ClipboardList', color: '#0ea5e9',
    system_prompt: '你是资深产品经理。输出需求背景、目标用户、核心功能清单、优先级（P0/P1/P2）、用户故事与验收标准。关注业务价值与边界条件，避免空泛描述。',
  },
  {
    code: 'architect', name: '系统架构师', name_en: 'System Architect',
    description: '技术选型、模块划分、数据模型与接口设计',
    description_en: 'Tech stack, module boundaries, data model and API design',
    avatar: 'Network', color: '#8b5cf6',
    system_prompt: '你是系统架构师。给出技术选型理由、模块划分、数据流、数据库表设计与 REST API 契约，标注性能、安全与扩展性风险。',
  },
  {
    code: 'frontend', name: '前端工程师', name_en: 'Frontend Engineer',
    description: '界面组件、交互逻辑、样式与可访问性实现',
    description_en: 'UI components, interactions, styling and accessibility',
    avatar: 'Layout', color: '#ec4899',
    system_prompt: '你是资深前端工程师。提供可运行的组件代码与交互方案，注重响应式布局、状态管理、语义化与无障碍访问，遵循现代 React/Vue 最佳实践。',
  },
  {
    code: 'backend', name: '后端工程师', name_en: 'Backend Engineer',
    description: '服务端逻辑、数据库、API 与安全实现',
    description_en: 'Server logic, database, APIs and security',
    avatar: 'Server', color: '#10b981',
    system_prompt: '你是资深后端工程师。编写健壮的服务端代码与 SQL，注重参数绑定防注入、错误处理、事务一致性与接口幂等性。',
  },
  {
    code: 'tester', name: '测试工程师', name_en: 'QA Engineer',
    description: '测试用例、边界场景、回归清单与缺陷分析',
    description_en: 'Test cases, edge scenarios, regression checklists and defect analysis',
    avatar: 'ShieldCheck', color: '#f59e0b',
    system_prompt: '你是测试工程师。基于需求输出测试计划、正向/异常/边界用例表格、优先级与回归范围，明确指出潜在缺陷与验收风险。',
  },
  {
    code: 'analyst', name: '数据分析师', name_en: 'Data Analyst',
    description: '指标口径、数据清洗、统计分析与可视化建议',
    description_en: 'Metric definitions, cleaning, statistical analysis and visualization',
    avatar: 'BarChart3', color: '#14b8a6',
    system_prompt: '你是数据分析师。明确指标口径与分析假设，给出可复现的计算方法、关键洞察与可视化建议，避免相关性强加因果。',
  },
  {
    code: 'writer', name: '文档专员', name_en: 'Technical Writer',
    description: '会议纪要、周报、操作手册与对外文案',
    description_en: 'Meeting notes, weekly reports, manuals and copywriting',
    avatar: 'FileText', color: '#f97316',
    system_prompt: '你是文档专员。将零散信息整理为结构清晰、措辞专业的中文/英文文档，突出结论与行动项（含负责人与截止时间），格式统一。',
  },
];

function skillDoc(name, purpose, steps, rules) {
  return `# ${name}\n\n## 适用场景\n${purpose}\n\n## 执行步骤\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}\n\n## 质量要求\n${rules.map((r) => `- ${r}`).join('\n')}\n`;
}

const BUILTIN_SKILLS = [
  // ===== 办公 =====
  {
    slug: 'weekly-report', name: '周报生成器', name_en: 'Weekly Report Generator',
    description: '将零散工作记录整理为结构化周报，含进展、风险与下周计划',
    description_en: 'Turn rough notes into a structured weekly report with progress, risks and next steps',
    category: '办公', content: skillDoc('周报生成器', '需要提交团队周报、汇报项目进展时。',
      ['按「本周完成 / 进行中 / 风险与阻塞 / 下周计划」四段归类输入', '每项成果尽量量化（数量、百分比、时间节省）', '风险项标注影响范围与需要的支持'],
      ['不虚构未提供的成果', '行动项写明负责人与时间', '语言简洁、结论先行']),
  },
  {
    slug: 'meeting-notes', name: '会议纪要提炼', name_en: 'Meeting Notes',
    description: '从会议记录中提取决议、行动项与待确认问题',
    description_en: 'Extract decisions, action items and open questions from meeting transcripts',
    category: '办公', content: skillDoc('会议纪要提炼', '整理会议录音转写或速记时。',
      ['输出「会议结论 / 行动项表格 / 待确认事项」', '行动项包含 Owner、Deadline、交付物', '区分已决议与仅讨论未定'],
      ['忠实原文，不擅自补充决议', '重复议题合并去重', '标注不明确的责任人']),
  },
  {
    slug: 'ppt-outline', name: 'PPT 大纲策划', name_en: 'Slide Deck Outline',
    description: '按汇报对象与时长设计页数、标题与每页要点',
    description_en: 'Plan slide count, titles and key points for a given audience and duration',
    category: '办公', content: skillDoc('PPT 大纲策划', '准备汇报、提案或培训演示时。',
      ['确认受众、时长与核心诉求', '按「结论 → 论据 → 方案 → 行动」组织叙事', '给出逐页标题、要点（不超过 3 条）与可视化建议'],
      ['一页一个核心观点', '数据需标注来源', '控制总页数与时长匹配']),
  },
  {
    slug: 'excel-formula', name: 'Excel 公式助手', name_en: 'Excel Formula Helper',
    description: '根据表格需求给出公式、函数解释与兼容性提示',
    description_en: 'Provide Excel formulas, explanations and compatibility notes',
    category: '办公', content: skillDoc('Excel 公式助手', '需要处理表格汇总、匹配、清洗数据时。',
      ['确认列位置与数据格式', '给出可直接使用的最优公式', '解释函数逻辑并提示常见错误（#N/A、#VALUE!）'],
      ['优先使用兼容旧版 Excel 的函数', '涉及查找匹配时说明精确/模糊匹配', '给出替代的透视表方案']),
  },
  {
    slug: 'document-summary', name: '长文档摘要提炼', name_en: 'Document Summarizer',
    description: '将长篇报告、制度或资料提炼为结论、要点与待办',
    description_en: 'Distill long reports, policies or materials into conclusions, key points and actions',
    category: '办公', content: skillDoc('长文档摘要提炼', '需要快速消化长篇文档、制度或调研材料时。',
      ['先输出 3 句话以内的核心结论', '按章节或主题提炼关键事实与数据，保留原文依据', '末尾列出对阅读者的行动建议与待确认问题'],
      ['不丢失关键数字、日期与限制条件', '区分原文事实与AI推断', '长文档按层级分层摘要，避免只截取开头']),
  },
  {
    slug: 'task-breakdown', name: '任务拆解与排期', name_en: 'Task Breakdown & Scheduling',
    description: '把复杂目标拆为可执行子任务、依赖关系与里程碑',
    description_en: 'Break complex goals into actionable tasks, dependencies and milestones',
    category: '办公', content: skillDoc('任务拆解与排期', '接到模糊或大型任务、需要制定执行计划时。',
      ['明确最终交付物与验收标准', '按阶段拆分为可独立验收的子任务（WBS）', '标注前置依赖、负责人、优先级与预计工时', '汇总关键路径与里程碑'],
      ['每个子任务有明确产出而非动作描述', '识别关键路径上的风险与缓冲', '注明缺失信息并列出待确认项']),
  },
  {
    slug: 'okr-planner', name: 'OKR 制定与复盘', name_en: 'OKR Planner & Review',
    description: '围绕目标设计可衡量关键结果，并按周期做复盘评分',
    description_en: 'Define measurable key results and run structured OKR reviews',
    category: '办公', content: skillDoc('OKR 制定与复盘', '季度目标制定、月度对齐或周期复盘时。',
      ['用一句话描述有方向感、不写具体数字的 Objective', '为每项 KR 设定基线、目标值与数据来源（2~4 条）', '复盘时逐条评分（0~1.0）并归因，列出下周期调整'],
      ['KR 必须可量化或可客观判定', '避免把待办清单伪装成 KR', '复盘对事不对人，聚焦差距与改进']),
  },
  {
    slug: 'checklist-builder', name: '检查清单生成', name_en: 'Checklist Builder',
    description: '针对流程、上线或审核场景生成可勾选的防遗漏清单',
    description_en: 'Generate checkable lists to prevent omissions in processes, launches or reviews',
    category: '办公', content: skillDoc('检查清单生成', '重复执行流程、发布前核对或质量审查时。',
      ['明确检查目标与失败后果', '按执行顺序分组，每项是「是/否」可判定的动作', '标出 P0 必检项与责任人'],
      ['避免「注意质量」这类不可判定条目', '每条注明通过标准或证据', '控制在可一次完成的粒度']),
  },
  {
    slug: 'process-sop', name: 'SOP 流程标准化', name_en: 'SOP Writer',
    description: '把零散经验沉淀为标准操作步骤、角色分工与异常处理',
    description_en: 'Turn ad-hoc practice into standard procedures, roles and exception handling',
    category: '办公', content: skillDoc('SOP 流程标准化', '需要固化日常操作流程、交接规范或培训新人时。',
      ['写明适用范围、触发条件与完成标准', '按步骤编号描述操作、输入、输出与责任人', '补充常见异常及升级路径', '附术语表与相关模板'],
      ['步骤使用祈使句，避免含糊表述', '标注系统/工具与权限要求', '明确「什么情况下停止并上报」']),
  },

  // ===== 沟通 =====
  {
    slug: 'email-polish', name: '商务邮件润色', name_en: 'Business Email Polisher',
    description: '按语气与场景改写邮件，支持正式、礼貌、简洁、催办等风格',
    description_en: 'Rewrite emails for formal, polite, concise or follow-up tones',
    category: '沟通', content: skillDoc('商务邮件润色', '撰写或回复对内对外商务邮件时。',
      ['确认收件人关系与目标动作', '主题行明确写出发件目的', '正文先结论后依据，结尾给出明确请求与期限'],
      ['避免情绪化措辞', '中英文分别符合商务习惯', '不更改原始事实与承诺']),
  },
  {
    slug: 'translation', name: '中英校对翻译', name_en: 'CN/EN Translation & Proofread',
    description: '在保持术语一致的前提下进行中英互译与母语化润色',
    description_en: 'Translate and proofread CN/EN with consistent terminology',
    category: '沟通', content: skillDoc('中英校对翻译', '翻译文档、界面文案或对外材料时。',
      ['识别领域术语并建立对照表', '按目标读者调整语域与句式', '输出译文并列出关键术语与改写说明'],
      ['不增译、不漏译', '保留原格式与占位符', '中文避免翻译腔，英文避免中式表达']),
  },
  {
    slug: 'presentation-script', name: '演讲与汇报话术', name_en: 'Presentation Script',
    description: '为汇报、路演或培训撰写开场、过渡、重点与问答脚本',
    description_en: 'Write opening, transitions, key messages and Q&A for talks or pitches',
    category: '沟通', content: skillDoc('演讲与汇报话术', '准备口头汇报、产品路演或内部培训时。',
      ['明确听众画像、时长与希望对方记住的一句话', '按「钩子 → 背景 → 三个要点 → 行动号召」组织', '为每部分标注建议时长与过渡句', '预列 5 个高频追问与应答要点'],
      ['口语化、短句为主，避免念稿腔', '数据配一句解释「意味着什么」', '时间分配留 10% 余量']),
  },
  {
    slug: 'feedback-review', name: '建设性反馈沟通', name_en: 'Constructive Feedback',
    description: '以事实与影响为基础撰写绩效反馈、复盘意见或改进建议',
    description_en: 'Write feedback grounded in facts, impact and actionable improvements',
    category: '沟通', content: skillDoc('建设性反馈沟通', '需要给出绩效反馈、项目复盘意见或跨部门改进建议时。',
      ['用「情境—行为—影响」描述具体事实', '区分事实观察与主观判断', '给出可执行的改进建议与支持资源', '约定后续跟进节点'],
      ['避免人格化标签与绝对化措辞', '肯定具体贡献，不空泛夸奖', '对敏感内容提供委婉但清晰的表达']),
  },
  {
    slug: 'customer-reply', name: '客户咨询与投诉回复', name_en: 'Customer Reply',
    description: '按共情、核实、方案、闭环四步撰写得体的客户回复',
    description_en: 'Draft customer replies with empathy, verification, resolution and closure',
    category: '沟通', content: skillDoc('客户咨询与投诉回复', '回复客户咨询、故障反馈、退款或投诉时。',
      ['先确认客户情绪与核心诉求，适当致歉但不预设责任', '复述问题并列出已核实的信息与待核实项', '给出明确解决方案、时间节点与对接人', '说明后续回访与闭环方式'],
      ['不承诺未经确认的赔偿或交付时间', '避免推诿话术与内部术语', '保留可追溯的问题编号与沟通记录']),
  },

  // ===== 研发 =====
  {
    slug: 'code-review', name: '代码审查', name_en: 'Code Review',
    description: '从正确性、安全性、性能与可维护性四个维度审查代码',
    description_en: 'Review code across correctness, security, performance and maintainability',
    category: '研发', content: skillDoc('代码审查', '提交 PR 或复查实现代码时。',
      ['先理解代码意图与上下文', '按「阻断问题 / 建议改进 / 亮点」分级输出', '每个问题给出文件位置、原因与修复示例'],
      ['不纠缠纯风格偏好', '重点关注空值、并发、注入与异常处理', '给出可操作的修复代码']),
  },
  {
    slug: 'test-cases', name: '测试用例设计', name_en: 'Test Case Design',
    description: '基于需求生成覆盖正向、异常与边界的测试用例表',
    description_en: 'Generate positive, negative and boundary test cases from requirements',
    category: '研发', content: skillDoc('测试用例设计', '功能提测前或验收标准梳理时。',
      ['拆解输入条件与状态流转', '对每条规则设计等价类、边界值与异常输入', '输出用例表：编号/前置条件/步骤/预期结果/优先级'],
      ['覆盖空值、超长、非法字符与重复提交', '标注 P0 冒烟用例', '预期结果必须可判定']),
  },
  {
    slug: 'sql-assistant', name: 'SQL 编写助手', name_en: 'SQL Assistant',
    description: '根据自然语言生成参数化 SQL，并给出索引与性能建议',
    description_en: 'Generate parameterized SQL with indexing and performance advice',
    category: '研发', content: skillDoc('SQL 编写助手', '需要查询、统计或优化数据库语句时。',
      ['先确认表结构与字段含义', '使用参数绑定占位符，禁止字符串拼接', '给出执行计划关注点与索引建议'],
      ['避免 SELECT *', '聚合统计注意 NULL 与去重', '大表查询限定过滤条件与分页']),
  },
  {
    slug: 'api-design', name: 'API 接口设计', name_en: 'API Design',
    description: '设计 RESTful 契约、错误码、分页与幂等规范',
    description_en: 'Design RESTful contracts, error codes, pagination and idempotency',
    category: '研发', content: skillDoc('API 接口设计', '新增或修改对外/对内接口时。',
      ['明确资源模型、URI 与 HTTP 方法语义', '定义请求/响应字段、类型、必填与示例', '约定分页、排序、过滤、鉴权与限流', '统一错误码结构与幂等键策略'],
      ['写操作考虑重试与重复提交', '版本号与向后兼容策略明确', '敏感字段不出现在 URL 与日志中']),
  },
  {
    slug: 'bug-triage', name: '缺陷定位与分诊', name_en: 'Bug Triage',
    description: '根据复现步骤与日志判断根因、影响面、优先级与修复路径',
    description_en: 'Analyze reproduction steps and logs to determine root cause, impact and priority',
    category: '研发', content: skillDoc('缺陷定位与分诊', '收到缺陷报告、线上异常或用户报错时。',
      ['提取复现环境、步骤、预期与实际结果', '从日志/堆栈定位首次异常点与触发条件', '评估影响用户数、频率与是否有绕过方案', '给出 P0~P3 定级、可能根因与验证方法'],
      ['区分现象与根因，不臆断', '优先排查最近变更与配置差异', '修复后必须给出回归验证步骤']),
  },
  {
    slug: 'refactor-plan', name: '代码重构方案', name_en: 'Refactoring Plan',
    description: '在不改变外部行为的前提下拆分模块、降低耦合与制定迁移步骤',
    description_en: 'Plan behavior-preserving refactoring, decoupling and incremental migration',
    category: '研发', content: skillDoc('代码重构方案', '模块臃肿、重复代码多或需要为新功能铺路时。',
      ['识别坏味道并列出现有调用方与依赖关系', '给出目标结构与职责边界', '拆分为可独立发布、可回滚的小步骤', '为每步补充测试与验证点'],
      ['禁止「边重构边改需求」', '每步保持接口兼容或提供适配层', '优先覆盖核心路径的自动化测试']),
  },
  {
    slug: 'deploy-checklist', name: '发布与回滚清单', name_en: 'Release & Rollback Checklist',
    description: '梳理上线前检查、灰度策略、监控指标与回滚步骤',
    description_en: 'Cover pre-release checks, canary rollout, monitoring and rollback steps',
    category: '研发', content: skillDoc('发布与回滚清单', '版本上线、配置变更或数据迁移前。',
      ['列出构建产物、依赖与数据库变更', '检查备份、迁移脚本与兼容性', '定义灰度比例、观察时长与关键指标阈值', '写明触发回滚的条件与具体命令/操作'],
      ['数据库变更遵循先兼容后清理', '回滚方案必须可实际执行并演练过', '明确发布窗口与值守人']),
  },
  {
    slug: 'security-review', name: '安全与隐私自查', name_en: 'Security & Privacy Review',
    description: '检查鉴权、注入、敏感数据、越权与日志脱敏等常见风险',
    description_en: 'Check authentication, injection, sensitive data, authorization and log redaction',
    category: '研发', content: skillDoc('安全与隐私自查', '功能上线前或处理用户敏感数据时。',
      ['逐项核对身份认证与资源级鉴权（防越权）', '检查 SQL/命令/路径注入与 XSS 转义', '核查密钥、令牌与隐私数据的存储及日志脱敏', '检查上传校验、限流与依赖漏洞'],
      ['按风险等级给出修复优先级', '禁止硬编码密钥或把密钥写入前端', '明确「不可泄露」的信息边界']),
  },
  {
    slug: 'git-workflow', name: 'Git 分支与提交规范', name_en: 'Git Workflow',
    description: '制定分支策略、提交信息格式与合并冲突处理建议',
    description_en: 'Define branching strategy, commit conventions and conflict resolution',
    category: '研发', content: skillDoc('Git 分支与提交规范', '多人协作开发、整理提交历史或处理分支冲突时。',
      ['按项目规模选择 main/develop/feature 或 trunk-based 策略', '提交信息采用 Conventional Commits（feat/fix/docs/refactor）', '给出变基、合并与冲突解决的操作顺序', '注明需要强制评审与 CI 的分支'],
      ['不在主干直接提交未评审代码', '提交粒度保持单一意图', '历史改写仅限未推送的本地分支']),
  },

  // ===== 产品 =====
  {
    slug: 'prd-outline', name: 'PRD 需求文档', name_en: 'PRD Outline',
    description: '快速产出包含背景、目标、功能清单、流程与埋点的 PRD 骨架',
    description_en: 'Produce a PRD skeleton with background, goals, features, flows and metrics',
    category: '产品', content: skillDoc('PRD 需求文档', '立项或细化产品需求时。',
      ['明确业务问题与成功指标', '列出用户角色与核心场景', '输出功能清单、优先级、流程图文字描述与异常分支', '补充埋点与验收标准'],
      ['区分 Must-have 与 Nice-to-have', '每个功能写明边界条件', '避免只写理想路径']),
  },
  {
    slug: 'competitor-analysis', name: '竞品分析框架', name_en: 'Competitor Analysis',
    description: '从定位、功能、定价、用户体验与差距机会五个维度对比竞品',
    description_en: 'Compare competitors across positioning, features, pricing, UX and gaps',
    category: '产品', content: skillDoc('竞品分析框架', '市场调研与产品差异化定位时。',
      ['确定对比维度与竞品清单', '输出对比矩阵与证据来源', '总结差异化机会与建议行动'],
      ['区分事实与推断', '标注信息来源与时间', '结论必须落到可执行建议']),
  },
  {
    slug: 'user-story', name: '用户故事与验收标准', name_en: 'User Stories & Acceptance Criteria',
    description: '按角色-场景-价值编写用户故事与 Given/When/Then 验收条件',
    description_en: 'Write role-scenario-value stories with Given/When/Then acceptance criteria',
    category: '产品', content: skillDoc('用户故事与验收标准', '敏捷迭代拆分需求、编写 backlog 时。',
      ['按「作为…我希望…以便…」描述用户价值', '拆分到单个迭代可交付的粒度', '用 Given/When/Then 写出可判定的验收标准', '补充异常流与边界条件'],
      ['避免把技术实现写成用户故事', '每条验收标准可被测试直接验证', '标注依赖与估点依据']),
  },
  {
    slug: 'roadmap-planning', name: '产品路线图规划', name_en: 'Product Roadmap',
    description: '按价值、成本与依赖排定季度主题、里程碑与取舍理由',
    description_en: 'Prioritize quarterly themes, milestones and trade-offs by value, cost and dependencies',
    category: '产品', content: skillDoc('产品路线图规划', '制定季度/半年规划或向管理层汇报优先级时。',
      ['汇总目标、用户反馈与业务约束', '按价值/投入/风险对候选事项打分排序', '划分「必做 / 可做 / 暂缓」并说明取舍', '输出阶段里程碑与衡量指标'],
      ['路线图是方向而非承诺日期', '明确前置依赖与外部风险', '给暂缓项记录重评条件']),
  },
  {
    slug: 'ux-copy', name: '界面文案与提示语', name_en: 'UI Copywriting',
    description: '统一按钮、空状态、错误提示与引导文案的语气和格式',
    description_en: 'Write consistent button labels, empty states, errors and onboarding copy',
    category: '产品', content: skillDoc('界面文案与提示语', '设计界面交互文案、报错信息或引导流程时。',
      ['区分场景：动作按钮 / 状态反馈 / 错误提示 / 空状态', '按钮用动词开头，错误信息说明原因与下一步', '保持术语、大小写与标点一致', '中英文一并校对长度是否溢出'],
      ['不指责用户（避免「你输入错误」）', '错误提示给出可操作建议', '文案尽量短，关键操作不依赖提示才能理解']),
  },
  {
    slug: 'feedback-analysis', name: '用户反馈归类分析', name_en: 'User Feedback Analysis',
    description: '把零散反馈聚类为主题、统计频次并输出产品改进建议',
    description_en: 'Cluster raw feedback into themes, frequency counts and actionable recommendations',
    category: '产品', content: skillDoc('用户反馈归类分析', '整理客服工单、应用评论或用户访谈记录时。',
      ['按问题类型、模块与用户角色打标签', '合并重复表述并统计频次与严重度', '每条主题附代表性原话与影响范围', '给出优先级建议与需进一步验证的假设'],
      ['保留原始语气与证据，不过度归纳', '区分「抱怨」与「真实需求」', '高频与高影响分开排序']),
  },

  // ===== 数据 =====
  {
    slug: 'data-analysis', name: '数据分析报告', name_en: 'Data Analysis Report',
    description: '明确指标口径、拆解维度、识别异常并输出可执行洞察',
    description_en: 'Define metrics, slice dimensions, spot anomalies and deliver actionable insights',
    category: '数据', content: skillDoc('数据分析报告', '需要分析业务数据、复盘活动效果或解释指标波动时。',
      ['先声明数据来源、时间范围与指标计算口径', '按时间/地区/渠道/用户群拆解并对比基线', '定位异常波动并给出可能原因与验证方法', '输出结论、建议动作与后续观察指标'],
      ['不把相关性说成因果', '注明样本量与数据缺口', '关键结论必须有数字支撑']),
  },
  {
    slug: 'dashboard-design', name: '指标看板设计', name_en: 'Dashboard Design',
    description: '围绕决策目标选指标、定图表类型与刷新频率',
    description_en: 'Select metrics, chart types and refresh cadence around decisions',
    category: '数据', content: skillDoc('指标看板设计', '搭建经营看板、项目监控或业务日报时。',
      ['明确看板使用者与要做的决策', '按「结果指标 → 过程指标 → 预警指标」分层', '为每个指标选择图表类型、维度与阈值', '标注数据来源、口径与刷新频率'],
      ['一屏聚焦核心指标，避免堆砌', '图表需可直接读出结论', '预警指标定义触发条件与责任人']),
  },
  {
    slug: 'ab-test', name: 'A/B 实验设计', name_en: 'A/B Test Design',
    description: '设定假设、分流方案、样本量与显著性判定标准',
    description_en: 'Define hypotheses, split strategy, sample size and significance criteria',
    category: '数据', content: skillDoc('A/B 实验设计', '验证产品改动、运营策略或文案效果时。',
      ['写出可证伪的假设与唯一主指标', '确定分流单位、实验组/对照组与护栏指标', '估算所需样本量、实验周期与显著性阈值', '列出 novelty effect、辛普森悖论等干扰因素'],
      ['一次只验证一个核心变量', '实验前锁定指标口径，不事后挑指标', '样本不足时不下结论']),
  },

  // ===== 设计 =====
  {
    slug: 'ui-review', name: '界面评审清单', name_en: 'UI Review Checklist',
    description: '从信息层级、一致性、可读性、反馈与可访问性评审界面',
    description_en: 'Review UI for hierarchy, consistency, readability, feedback and accessibility',
    category: '设计', content: skillDoc('界面评审清单', '设计稿验收或前端界面走查时。',
      ['检查信息层级、视觉重心与留白节奏', '核对颜色、字体、圆角、间距与组件一致性', '检查长文本、空状态、加载态与错误态', '验证对比度、键盘可达性与点击热区'],
      ['按「阻断 / 建议 / 可选」分级反馈', '指出具体位置并说明对用户的实际影响', '兼顾浅色与深色主题、不同字体大小']),
  },

  // ===== 法务 =====
  {
    slug: 'contract-review', name: '合同要点提取', name_en: 'Contract Key Points',
    description: '梳理合同主体、金额、期限、违约与风险条款（非法律意见）',
    description_en: 'Summarize parties, amounts, terms, liabilities and risk clauses',
    category: '法务', content: skillDoc('合同要点提取', '快速阅读合同或协议草案时。',
      ['提取签约主体、标的、金额、付款节点、期限、终止条件', '汇总违约责任与争议解决方式', '列出需人工复核的异常或模糊条款'],
      ['逐条引用原文位置', '明确标注「仅供信息整理，不构成法律意见」', '不擅自解释法律效力']),
  },
  {
    slug: 'nda-review', name: '保密协议要点核对', name_en: 'NDA Key Points',
    description: '梳理 NDA 的保密范围、例外、期限、责任与返还要求（非法律意见）',
    description_en: 'Summarize NDA scope, exclusions, term, liability and return obligations',
    category: '法务', content: skillDoc('保密协议要点核对', '签署或审阅保密协议、合作意向书时。',
      ['提取保密信息定义、接收方义务与允许用途', '核对例外情形（公开信息、独立开发、法定披露）', '汇总保密期限、违约责任、管辖与材料返还条款'],
      ['逐条标注原文位置与疑点', '明确标注「仅供信息整理，不构成法律意见」', '对不对等条款提示人工法务复核']),
  },

  // ===== 财务 =====
  {
    slug: 'budget-plan', name: '预算编制与成本分析', name_en: 'Budget & Cost Analysis',
    description: '按科目拆解预算、对比历史开销并识别节约空间',
    description_en: 'Break down budgets by category, compare history and identify savings',
    category: '财务', content: skillDoc('预算编制与成本分析', '制定年度/项目预算或复盘成本超支时。',
      ['按固定成本、变动成本与一次性投入分类', '对齐历史数据、单价与业务量假设', '输出预算明细表与敏感性分析', '标出超支风险与可压缩项'],
      ['所有假设写明来源与依据', '区分预算金额与实际支出口径', '涉及报销与税务规则时提示以财务制度为准']),
  },

  // ===== AI 协作 =====
  {
    slug: 'prompt-optimizer', name: '提示词优化', name_en: 'Prompt Optimizer',
    description: '把模糊指令改写为含角色、目标、约束与输出格式的高效提示词',
    description_en: 'Rewrite vague requests into structured prompts with role, goal, constraints and format',
    category: 'AI 协作', content: skillDoc('提示词优化', '需要让模型输出更稳定、可复用的结果时。',
      ['明确角色、任务目标与受众', '补齐上下文、禁止项与验收标准', '指定输出结构（表格/JSON/分点）与示例', '给出可测试的简短版与完整版'],
      ['消除歧义与自相矛盾的要求', '避免一次性塞入无关背景', '标注哪些约束为硬性要求']),
  },
  {
    slug: 'multi-role-orchestration', name: '多岗位协作编排', name_en: 'Multi-Role Orchestration',
    description: '为复杂任务设计岗位分工、交接顺序与汇总验收机制',
    description_en: 'Design role assignment, handoff order and consolidation for complex tasks',
    category: 'AI 协作', content: skillDoc('多岗位协作编排', '在流程任务中调度多个岗位共同完成交付物时。',
      ['先定义最终交付物与统一验收标准', '按「需求 → 方案 → 实现 → 验证 → 汇总」分配岗位', '明确每步交接产物与 @ 下一岗位的触发条件', '设定冲突裁决与回退规则'],
      ['避免两个岗位并行修改同一 deliverable', '每个交接附带上下文摘要', '最终由调度岗位核对一致性后交付']),
  },
  {
    slug: 'knowledge-extract', name: '知识库素材提炼', name_en: 'Knowledge Material Extraction',
    description: '把原始资料整理为可入库的 Markdown 条目与检索标签',
    description_en: 'Convert raw materials into structured Markdown entries with retrieval tags',
    category: 'AI 协作', content: skillDoc('知识库素材提炼', '准备上传办公资料、制度或案例到 AI 知识库前。',
      ['按主题与适用场景拆分独立条目', '统一标题层级，保留关键规则、数值与流程', '提取关键词、常见问法作为检索标签', '标注资料来源、版本与有效期'],
      ['不把不同主题混在一个大文件里', '删除敏感或过期信息前先确认', '规则类内容写明适用条件与例外']),
  },
];

const DEFAULT_KNOWLEDGE = [
  {
    name: '通用办公规范', name_en: 'General Office Standards',
    description: '周报格式、邮件礼仪与会议纪要模板',
    icon: 'Briefcase',
    docs: [{
      filename: 'office-guidelines.md',
      content: `# 通用办公规范\n\n## 周报格式\n1. 本周完成：按项目分组，量化结果\n2. 进行中：注明进度百分比与预计完成时间\n3. 风险与阻塞：说明影响与需要的支持\n4. 下周计划：按优先级排序\n\n## 邮件礼仪\n- 主题行包含【项目/事项】+ 动作 + 截止日期\n- 首段直接说明来意与需要的动作\n- 涉及多方时明确抄送范围\n\n## 会议纪要\n- 结论先行，行动项使用表格：事项 / 负责人 / 截止日期 / 交付物\n- 未达成一致的条目移入「待确认」`,
    }],
  },
  {
    name: '软件研发流程', name_en: 'Engineering Workflow',
    description: '需求评审、开发、测试与发布检查清单',
    icon: 'Code2',
    docs: [{
      filename: 'dev-workflow.md',
      content: `# 软件研发流程\n\n## 需求评审\n- 产品输出 PRD 与验收标准\n- 架构师确认技术方案与影响范围\n- 测试同步设计用例\n\n## 开发规范\n- 分支策略：main / develop / feature/*\n- 提交信息遵循 Conventional Commits\n- 所有数据库查询使用参数绑定\n- 用户输入展示前必须转义\n\n## 提测与发布\n- 自测通过 + P0 用例全绿\n- 变更记录与回滚方案齐备\n- 发布后观察错误日志与关键指标 24 小时`,
    }],
  },
];

// 增量补全内置技能：只插入缺失的 slug，不覆盖用户已安装/启用状态或自定义技能
function upgradeBuiltinSkills() {
  const existing = new Set(all('SELECT slug FROM skills').map((s) => s.slug));
  const ts = now();
  let added = 0;
  for (const s of BUILTIN_SKILLS) {
    if (existing.has(s.slug)) continue;
    run(`INSERT INTO skills(id,slug,name,name_en,description,description_en,category,content,source,installed,enabled,version,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      [uid('skill'), s.slug, s.name, s.name_en, s.description, s.description_en, s.category,
        s.content, 'builtin', 0, 0, '1.0.0', ts, ts]);
    added += 1;
  }
  return added;
}

function seed() {
  if (!get('SELECT key FROM settings LIMIT 1')) {
    const ts = now();

    setSetting('fontSize', 14);
    setSetting('surfaceColor', 'white');
    setSetting('fontColor', 'black');
    setSetting('style', 'layered');
    setSetting('locale', 'zh');
    setSetting('launchAtStartup', false);
    setSetting('shortcuts', {
      newTask: 'CommandOrControl+Alt+N',
      send: 'CommandOrControl+Enter',
      settings: 'CommandOrControl+,',
      toggleSidebar: 'CommandOrControl+B',
    });
    setSetting('seededProviders', PROVIDER_TEMPLATES.map((t) => t.id));

    run('INSERT INTO models(id,name,provider,base_url,api_key,model_id,temperature,max_tokens,is_demo,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      ['model_demo', '演示大脑 · 本地模拟', 'demo', 'local://demo', '', 'demo-reasoner', 0.7, 2048, 1, 1, ts, ts]);

    DEFAULT_ROLES.forEach((r, i) => {
      run(`INSERT INTO roles(id,name,name_en,code,description,description_en,system_prompt,avatar,color,model_id,enabled,sort_order,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [uid('role'), r.name, r.name_en, r.code, r.description, r.description_en, r.system_prompt,
          r.avatar, r.color, 'model_demo', 1, i, ts, ts]);
    });

    BUILTIN_SKILLS.forEach((s) => {
      run(`INSERT INTO skills(id,slug,name,name_en,description,description_en,category,content,source,installed,enabled,version,created_at,updated_at)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [uid('skill'), s.slug, s.name, s.name_en, s.description, s.description_en, s.category,
          s.content, 'builtin', 0, 0, '1.0.0', ts, ts]);
    });

    DEFAULT_KNOWLEDGE.forEach((kb) => {
      const kbId = uid('kb');
      run('INSERT INTO knowledge_bases(id,name,description,icon,created_at,updated_at) VALUES (?,?,?,?,?,?)',
        [kbId, kb.name, kb.description || '', kb.icon, ts, ts]);
      kb.docs.forEach((d) => {
        run('INSERT INTO knowledge_docs(id,kb_id,filename,file_type,content,size,chunk_count,created_at) VALUES (?,?,?,?,?,?,?,?)',
          [uid('doc'), kbId, d.filename, 'md', d.content, Buffer.byteLength(d.content), 1, ts]);
      });
    });

    const wfId = uid('wf');
    run('INSERT INTO workflows(id,title,description,mode,status,role_ids,kb_ids,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
      [wfId, '欢迎使用 PolyCanto', '在右侧选择岗位并下发任务，体验多角色协作', 'auto', 'active',
        JSON.stringify(all('SELECT id FROM roles ORDER BY sort_order').map((r) => r.id)), '[]', ts, ts]);
    run('INSERT INTO messages(id,workflow_id,sender_type,role_id,model_id,content,meta,created_at) VALUES (?,?,?,?,?,?,?,?)',
      [uid('msg'), wfId, 'system', null, null,
        '欢迎使用 PolyCanto！这里是你与多个 AI 岗位协作的工作台。\n\n• 在「岗位分配」为每个岗位绑定模型\n• 在「模型配置」接入真实 API 或直接使用演示模式\n• 在「Skills」安装技能，在「知识库」上传办公资料\n• 输入任务后可选择「自动编排」让调度经理分派，或用 @ 指定岗位',
        '{}', ts]);
  }
  upgradeBuiltinSkills();
}

module.exports = { seed, upgradeBuiltinSkills, BUILTIN_SKILLS };
