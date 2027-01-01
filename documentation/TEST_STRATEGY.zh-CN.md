# Living Atlas 工程化测试总览

[en-US](TEST_STRATEGY.md) · [es-ES](TEST_STRATEGY.es-ES.md) · [zh-CN](TEST_STRATEGY.zh-CN.md)

版本：2026-09-26 初版。适用范围：本仓库的 React 前端、FastAPI 后端、PostgreSQL 数据库及其 Netlify/Render 部署。此文档是测试策略与覆盖清单，不代表列出的未来测试已经完成。每轮具体结果记录于 [本地测试报告](../LivingAtlas1-main/backend/load_tests/TEST_REPORT.zh-CN.md)。

## 1. 目标、边界和质量判据

目标是持续验证：关键用户流程正确、注册与数据保持一致、变化可安全发布、故障后可恢复，并在可代表真实负载的环境中测量性能。测试优先级按用户影响、数据损失风险、变更范围和历史故障排序。当前高优先级路径为注册、地图/卡片读取与筛选、数据上传/删除、数据库连接、前后端配置与启动迁移。

测试分为**测试级别**（单元、组件、API/数据库集成、系统 E2E、验收）和**测试类型**（功能、非功能）。同一个用例可以跨类别，例如并发注册同时验证业务正确性、并发安全与数据完整性。测试结果应给出环境、版本、工作负载、判定依据和限制，避免仅写“通过”。

目前没有经项目所有者确认的生产 SLO、目标并发用户数、峰值时长或代表性数据分布。因此本地 p95 和吞吐量是比较基线，**不是线上容量承诺**。未来应先定义用户可感知的成功率、延迟、数据新鲜度和可用性指标，再设定发布门槛。

## 2. 测试与发布循环

```mermaid
flowchart TD
    A[变更或风险输入] --> B[计划: 范围、风险、判据、数据]
    B --> C[隔离环境及配置校验]
    C --> D[快速检查: 静态、单元、构建]
    D --> E[功能与 API/数据库集成]
    E --> F[浏览器 E2E 与兼容性]
    F --> G[非功能: 基线、突增、数据量、持续、恢复]
    G --> H[核对响应、数据库、日志、资源与清理]
    H --> I{符合判据?}
    I -- 否 --> J[记录缺陷、最小修复、针对性复测]
    J --> D
    I -- 是 --> K[报告、残余风险、PR 复核]
    K --> L[部署后冒烟与监控]
    L --> M[反馈基线和下轮风险]
    M --> A
```

执行原则：一项脚本完成后即运行、核对与修正，再进入下一项；每个缺陷保留失败证据与修复后的回归结果。脚本、产品修复、测试报告按逻辑步骤分别提交。报告、风险与代码一同进入 PR；合并后核对实际部署，不以绿色 GitHub 状态代替线上验证。

| 阶段 | 主要产物 | 进入下一阶段的判据 |
|---|---|---|
| 计划 | 风险清单、测试矩阵、环境/数据/阈值、预计耗时 | 范围与不测项清楚，破坏性操作限定在测试库 |
| 环境 | Git SHA、依赖版本、前后端地址、数据库名、健康查询 | 前端指向本地 API；后端连接隔离测试库；无生产凭据进入测试日志 |
| 实现与执行 | 可重跑脚本、唯一数据前缀、原始结果、应用/数据库日志 | 无意外失败，响应与持久化状态一致；失败被保留并分级 |
| 修复与回归 | 根因、代码提交、重现用例及邻近回归 | 缺陷不再复现；相关路径未回退；间歇性问题有风险记录 |
| 完成与发布 | 报告、残余风险、PR 检查、回滚办法 | 关键数据无残留，部署配置与迁移已复核，发布后有冒烟证据 |

## 3. 环境与数据策略

| 环境 | 用途 | 准入与限制 |
|---|---|---|
| 本地隔离环境 | 开发回归、脚本调试、故障注入、可控数据量 | React `localhost:3000`、FastAPI `127.0.0.1:8000`、PostgreSQL `livingatlas_test`；按 [本地环境指南](../LivingAtlas1-main/backend/LOCAL_TESTING.zh-CN.md) 建立。不可用生产数据库做写入或压力测试。 |
| CI/PR 预览（待建设） | 自动静态、单元、集成、构建与只读 E2E 冒烟 | 独立短命数据库和测试数据；绿色状态需能对应实际执行的检查，不把中性/取消部署视为通过。 |
| 代表性预发布环境（待建设） | 容量、真实数据分布、故障恢复、回滚演练 | 与生产相近的 Render 资源、数据库规格、索引与匿名化数据；定义负载模型与 SLO 后才判定容量。 |
| 生产 | 部署后只读/低影响冒烟、监控 | 不执行高并发、清库或故障注入；检查 Netlify/Render 部署、迁移日志和用户路径。 |

测试数据应合成或去标识化；每轮使用唯一前缀和可审计 ID，执行前后核对行数及约束，最后按前缀清理。故障注入限定在专用测试环境。对外部 ArcGIS、Mapbox、Azure 等服务要注明真实调用还是替身；不可把第三方波动误报为本应用容量。

## 4. 已执行测试与可追溯证据

下表“已执行”仅指 2026-09-26 的本地运行；详细命令、数字、首次失败、修复及局限见 [TEST_REPORT.zh-CN.md](../LivingAtlas1-main/backend/load_tests/TEST_REPORT.zh-CN.md)，运行说明见 [load_tests/README.zh-CN.md](../LivingAtlas1-main/backend/load_tests/README.zh-CN.md)。

| 编号 | 类型 / 级别 | 场景及判定重点 | 状态与证据 | 暴露问题 / 后续 |
|---|---|---|---|---|
| 1 | 功能：注册、数据完整性；非功能：并发；API+DB 集成 | 不同/相同邮箱并发注册；HTTP 结果、行数、`SignupID` 与邮箱唯一性 | 已执行：[脚本](../LivingAtlas1-main/backend/load_tests/01_registration_concurrency.py)、[报告 §1 与注册约束回归](../LivingAtlas1-main/backend/load_tests/TEST_REPORT.zh-CN.md#1-注册正确性与并发) | `MAX+1` ID 竞态；改为 sequence，并在历史数据允许时建立唯一索引。需审计生产历史重复值。 |
| 2 | 非功能：基础负载；功能：读接口回归；API+DB 系统 | 5/10/20 用户混合注册和四个读接口；响应、延迟、数据一致性 | 已执行：[脚本](../LivingAtlas1-main/backend/load_tests/02_baseline_load.py)、[报告 §2](../LivingAtlas1-main/backend/load_tests/TEST_REPORT.zh-CN.md#2-基础负载) | 请求时 DDL 锁等待、共享游标冲突和一次未稳定复现的超时；核心路径已改造。 |
| 3 | 非功能：突增与恢复；API+DB 系统 | 5→50→5 用户短时变化；错误率、p95/p99、恢复 | 已执行：[脚本](../LivingAtlas1-main/backend/load_tests/03_spike.py)、[报告 §3](../LivingAtlas1-main/backend/load_tests/TEST_REPORT.zh-CN.md#3-流量突增) | 后续回归出现偶发 15 秒超时，原因未定位；短突增不能证明持续峰值容量。 |
| 4 | 非功能：数据量/性能；功能：分页正确性；API+DB 系统 | 100/1,000/5,000 卡片，全量与前两页响应；条数与重复 ID | 已执行：[脚本](../LivingAtlas1-main/backend/load_tests/04_data_volume.py)、[报告 §4](../LivingAtlas1-main/backend/load_tests/TEST_REPORT.zh-CN.md#4-大量数据) | 全量响应成本随规模上升；API 已加可选分页，前端仍使用全量数据，浏览器渲染未测。 |
| 5a | 非功能：稳定性/持续运行；API+DB 系统 | 五分钟混合请求，成功率、延迟、连接数与数据清理 | 已执行：[脚本](../LivingAtlas1-main/backend/load_tests/05a_soak.py)、[报告 §5](../LivingAtlas1-main/backend/load_tests/TEST_REPORT.zh-CN.md#5-持续运行与故障恢复) | 原版完成 300 秒；后续改动只做 60 秒综合回归，需重跑完整持续测试。 |
| 5b | 非功能：可靠性/故障恢复；功能：事务正确性；API+DB 系统 | 终止专用 DB 会话后连续读取和注册，检查自动恢复 | 已执行：[脚本](../LivingAtlas1-main/backend/load_tests/05b_connection_recovery.py)、[报告 §5 与连接隔离回归](../LivingAtlas1-main/backend/load_tests/TEST_REPORT.zh-CN.md#5-持续运行与故障恢复) | 修复前首次请求失败；核心读/注册路径使用池并复测。旧模块级连接路径、整库停机与事务中断仍未覆盖。 |

已存在的其他测试资产包括 [前端 `main.test.js`](../LivingAtlas1-main/client/src/__tests__/main.test.js) 与 [后端 Azure 上传/删除测试](../LivingAtlas1-main/backend/tests/test_azure_upload_delete.py)；本轮未执行或评估其覆盖率，不能将它们标为本轮通过。

### 手册共享知识回归（2026-10-14）

第 2～11 步已增加内容/引用验证、React 手册与来源组件测试、发布门槛 unittest、机器人导入/版本切换/故障/来源 API 测试。当前离线回归通过；Pinecone、模型和实时外部服务为替身，未进行生产索引切换、部署或真实模型评估。文字迁移历史见 [第 2～8 步报告](MANUAL_KNOWLEDGE_TEST_REPORT.zh-CN.md)。本轮增加真实 Playwright 截图与图库状态、图像版本/校验/缺失/模型失败回退、视觉调用预算、中文请求、成本未知判定和发布评估；实际部署状态见 [第 9～11 步报告](MANUAL_VISUAL_RELEASE_TEST_REPORT.zh-CN.md)。

本地界面验证（UI verification）：2026-11-16 完成内置图层（built-in layer）样式统一和应用内弹窗（in-app dialog）检查，覆盖取消、名称校验（validation）、消息队列（message queue）、嵌套弹窗（nested dialog）、键盘隔离（keyboard isolation）与焦点恢复（focus restoration）。相关组件测试（component test）共 99 项通过，详情及首次失败记录见[本轮证据](reviews/layer-style-app-dialogs/README.md)。

### 账户与卡片功能验证（2026-12-31）

| 场景 | 判定依据 | 本地证据 |
|---|---|---|
| 暂停和恢复 | 两个旧会话（sessions）均失效，恢复后重新登录，内容保留 | [账户与留言验证](reviews/account-suspension-card-comments/README.md) |
| 个人资料、偏好和书签 | 仅本人能保存，偏好与书签仅本人可读。访客和失效会话（sessions）收到 `401`，冒用他人身份收到 `403`。改名后书签保留 | [本地核验](reviews/account-suspension-card-comments/README.md) · [个人资料](../LivingAtlas1-main/backend/tests/test_profile_writes.py) · [书签](../LivingAtlas1-main/backend/tests/test_bookmarks.py) |
| 卡片留言 | 访客可读公开留言，登录后可发，公开卡片由拥有者和管理员管理。私有卡片的留言仅创建者可管理，其他管理员只读 | [留言权限测试（permission tests）](../LivingAtlas1-main/backend/tests/test_card_comments.py) |
| 创建和编辑卡片 | 标签（tags）支持回车、逗号、移除和保存。位置提示在窄屏可读 | [界面验证（interface verification）](reviews/account-suspension-card-comments/README.md) |
| 私有项目 | 创建者可读写，其他管理员只读。搜索、地图、个人页、永久链接（permalinks）、图片、文件、留言和关联图层（layers）均检查身份。撤销管理员身份后再次请求应被拒绝 | [第二阶段验证](reviews/project-discovery-phase-two/README.md) |
| 研究信息与分享 | 研究年份按区间重叠筛选，旧表单保留新字段。直接打开、刷新、改名后链接仍有效，删除后编号不复用。检查引用和导出范围 | [研究字段测试（research field tests）](../LivingAtlas1-main/client/src/projectResearch.test.js) · [筛选测试（filter tests）](../LivingAtlas1-main/client/src/projectFilters.test.js) · [链接测试（link tests）](../LivingAtlas1-main/client/src/ProjectRoute.test.js) |
| 工作台、关注与协作 | 邀请需本人接受。分别核对查看者（Viewer）、研究编辑者（Research editor）和项目编辑者（Project editor）的可写范围。复查角色修改、留言、已读隔离和旧版本保存冲突 | [第三阶段验证](reviews/research-workspace-phase-three/README.md) · [三账户检查](../LivingAtlas1-main/backend/scripts/check_workspace.py) |
| 仅团队可见（Team only） | 待接受邀请不开放项目内容。核对成员加入、退出、移除、创建者暂停，以及公开、团队与私有之间的切换对关注和权限的影响 | [权限验证](reviews/workspace-team-drafts/README.md) |
| 草稿与发布 | 账户可保存多份并跨设备继续。切换账户及退出后清除本标签页（tab）的临时内容，文件需重选。检查版本冲突、另存副本、发布失败回滚及成功后仅清除对应草稿 | [草稿验证](reviews/workspace-team-drafts/README.md) · [创建表单测试（form tests）](../LivingAtlas1-main/client/src/FormModal.drafts.test.js) |
| 项目查找与预览 | 显示筛选后的数量，区分范围外、零匹配与请求失败。无图卡片使用研究区示意图 | [结果测试（results tests）](../LivingAtlas1-main/client/src/Content2.results.test.js) · [浏览器验证（browser verification）](reviews/project-privacy-phase-one/README.md) |
| 区域搜索（spatial search）与标记聚合（marker clustering） | 流域与自定义图层、多种手绘区域、孔洞和相交、保存搜索及权限、地图与列表联动、分组和项目详情 | [4A 本地验证](reviews/spatial-search-4a/README.md) · [几何测试（geometry tests）](../LivingAtlas1-main/client/src/spatialSearch.test.js) · [聚合测试（cluster tests）](../LivingAtlas1-main/client/src/projectClusters.test.js) |
| 研究时间轴（research timeline）与统计（analytics） | 核对研究期和起始年、缺失年份、逐年播放、账户切换、跨流域计数、开放数据比例、多点项目权重及地图与列表联动 | [4B 本地验证](reviews/research-analytics-4b/README.md) · [时间轴测试（timeline tests）](../LivingAtlas1-main/client/src/ResearchTimeline.test.js) · [热力图测试（heatmap tests）](../LivingAtlas1-main/client/src/projectHeatmap.test.js) · [流域统计测试（watershed tests）](../LivingAtlas1-main/client/src/watershedStats.test.js) |
| 项目对比（project comparison） | 核对 2 至 4 项的选择、差异、保存与恢复、撤销访问后停止导出、地图编号和视图复原 | [4C 本地验证](reviews/project-comparison-4c/README.md) · [对比交互（interaction tests）](../LivingAtlas1-main/client/src/ProjectComparison.test.js) · [组合与权限（access tests）](../LivingAtlas1-main/client/src/comparisonStore.test.js) · [表格与导出（export tests）](../LivingAtlas1-main/client/src/ComparisonTable.test.js) · [地图（map tests）](../LivingAtlas1-main/client/src/ComparisonMap.test.js) |
| 手册与更新记录 | 复核手册示例和引导，确认 12/31 弹窗和历史页的分组与正文一致，保留 12/16 和此前历史 | [手册验证](reviews/workspace-team-drafts/README.md) · [两处更新记录测试](../LivingAtlas1-main/client/src/Changelog.test.js) |

## 5. 下一阶段测试矩阵

| 类型 | 优先级 | 候选场景与可判定结果 | 推荐自动化层 |
|---|---|---|---|
| 功能：注册/认证/授权 | 高 | 输入边界、重复/大小写邮箱、权限提升、会话失效、未授权访问；核对状态码和数据库不变量 | 单元 + API 集成 + 少量 E2E |
| 功能：邮箱双因素认证（email two-factor authentication, 2FA） | 高 | 默认关闭、开启确认、切换账号、验证码有效期与并发重复提交、密码重置和关闭 | `scripts/check_email_two_factor.py`、`emailTwoFactor.test.js` 和浏览器验证；[本地证据](../LivingAtlas1-main/backend/load_tests/EMAIL_TWO_FACTOR_REPORT.zh-CN.md) |
| 功能：卡片与地图 | 高 | 创建/编辑/删除卡片，筛选组合、排序/分页、空结果、地图点位与列表一致、并发更新 | API/DB 集成 + 浏览器 E2E |
| 功能：卡片描述草稿（card description draft） | 中 | 按当前链接与附件生成，检查编辑权限、跳过提示、草稿预览和原有文字保护 | `CardDescriptionEditor.test.js`、`test_card_description.py` 和浏览器检查，[本地证据](reviews/ai-card-description/README.md) |
| 功能：文件与外部集成 | 高 | 上传大小/格式、删除回滚、Azure 故障、ArcGIS 响应异常、Mapbox 超时；无孤儿文件/记录 | 合约测试 + 集成测试 |
| 功能：卡片创建与删除 | 高 | 同一有效会话创建后直接删除，缺少或过期令牌时拒绝写入，管理员与所有者权限、同名卡片、保存前改名、重复提交、附件与收藏清理 | `scripts/check_card_deletion.py` 和 `Card.gallery.test.js`，[本地证据](../LivingAtlas1-main/backend/load_tests/CARD_DELETION_REPORT.zh-CN.md) |
| 功能：Custom Layers 保存 | 高 | 保存/读取并发、文件夹/排序/GeoJSON 保留、当前路径新建和 ZIP 导入、删除文件夹后隐藏图层、同名隔离、重试、事务回滚（transaction rollback）、旧表迁移、测试数据清理 | `CustomLayersPanel.test.js`、`CustomLayersPanel.upload.test.js`、`tests.test_custom_layers`、`scripts/check_custom_layer_workflow.py`。[本地证据](../LivingAtlas1-main/backend/load_tests/CUSTOM_LAYERS_REPORT.zh-CN.md) |
| 功能：位置类型转换 | 高 | Point/Polygon/Image 双向转换、当前类型禁用、地图隐藏/弹窗关闭、保存/取消、几何与图片保留 | `Card.location.test.js`、`cardLocationEditing.test.js`、`scripts/check_location_conversion.py`；[本地证据](../LivingAtlas1-main/backend/load_tests/LOCATION_CONVERSION_REPORT.zh-CN.md) |
| 功能：未保存草稿关闭保护 | 高 | Close/遮罩/Esc 统一确认、取消保留、确认丢弃、元数据/文件变化、无更改直接关闭、教程草稿 | 真实 ReactModal 的 `Card.close.test.js`；[本地证据](LEARN_MORE_CLOSE_REPORT.zh-CN.md) |
| 功能：关联图层个人显示设置 | 高 | 同一卡片多账号相反状态、访客隔离、刷新恢复、私有访问、同名来源/每关联隔离、迁移不覆盖个人设置 | `tests.test_card_link_sharing`、`linkedLayerVisibility.test.js`、`Card.gallery.test.js`、`scripts/check_public_linked_layers.py`；[本地证据](PERSONAL_LINKED_LAYERS_REPORT.zh-CN.md) |
| 功能：更新说明与用户引导同步 | 中 | 更新弹窗/历史同源、手册章节与布局一一对应、联系邮箱说明、图片取景示例不写真实项目、截图无丢失段落 | `Changelog.test.js`、`UserManual.test.js`、手册导出合约与离线截图；[本地证据](SESSION_GUIDES_SYNC_REPORT.zh-CN.md) |
| 功能：用户管理筛选（filtering）与排序（sorting） | 中 | 组合筛选、日期边界、缺失时间、窄屏布局（narrow-screen layout）、角色变更后的焦点恢复（focus restoration） | `Administration.test.js` 与浏览器验证，[本地证据](reviews/admin-user-management/README.md#filter-and-sort-verification) |
| 功能：用户在线状态（user presence） | 中 | 会话心跳（session heartbeat）、有效期、多设备退出、状态筛选与刷新失败恢复 | `check_ci_postgres.py`、`useSessionHeartbeat.test.js`、`Administration.test.js` 与浏览器验证，[本地证据](reviews/admin-user-management/README.md#online-status-verification) |
| 功能：端到端用户旅程 | 高 | 注册→登录→浏览地图→筛选→卡片详情→上传/编辑；校验前后端环境连接 | Playwright 等浏览器自动化；生产只做低影响冒烟 |
| 非功能：安全 | 高 | 按 [OWASP ASVS](https://owasp.org/projects/asvs) 建需求清单；认证授权、SQL 注入、XSS、上传、密钥、依赖扫描 | 静态/依赖扫描 + API 安全测试 + 人工复核 |
| 非功能：迁移与数据完整性 | 高 | 带历史重复 ID/邮箱和大表的迁移、幂等重启、并发 worker 启动、备份与回滚 | 隔离 DB 集成 + 预发布演练 |
| 非功能：性能/容量 | 高 | 代表性数据和读写比例下的阶梯负载、峰值保持、极限压力、瓶颈与连接池观测 | 预发布环境专用负载工具 |
| 非功能：可靠性 | 高 | 长时间 soak、数据库整体短停、事务中断、第三方故障、重试与恢复时间 | 预发布故障注入 + 监控 |
| 非功能：可访问性 | 中 | 键盘、焦点、表单提示、颜色对比、地图替代信息；按 [WCAG 2.2](https://www.w3.org/TR/WCAG22/) 选目标级别 | 自动扫描 + 人工辅助技术检查 |
| 非功能：兼容性/响应式 | 中 | 主流浏览器、移动视口、慢网与地图交互 | 浏览器矩阵 E2E + 视觉抽查 |
| 非功能：可用性/可观察性 | 中 | 真实任务完成率、前端错误、API 日志关联、SLO 仪表盘与告警 | 人工任务测试 + 监控验证 |

优先实施顺序：先补稳定、快速的注册和数据库集成回归，再做关键浏览器 E2E 与迁移演练；其后建立代表性预发布负载模型，最后扩展长时间与故障组合测试。每项新增自动化先小样本运行，记录真实结果后才纳入 CI 门槛。

## 6. 判定、缺陷与报告规范

- **功能正确性门槛：** 关键流程无意外失败；预期业务拒绝单独计数；HTTP 响应、数据库状态及副作用一致；测试数据零残留。安全或数据损坏类缺陷优先阻断发布。
- **性能门槛：** 先由产品和运维批准 SLI/SLO、用户模型、目标环境、峰值持续时间及资源预算；再设成功率、p95/p99、吞吐、数据库连接/CPU/内存阈值。未批准前只作趋势比较，不以任意数字宣称“达标”。
- **缺陷分级：** 记录复现步骤、环境/SHA、请求样本、预期/实际、日志、影响范围、频率和证据链接。间歇性超时保持开放风险；重新运行通过不等于根因已解决。
- **报告字段：** 测试目的与版本、范围/不测项、环境、依赖、数据、脚本命令、负载曲线、样本量、分位数与错误数、数据库核对、清理、失败/修复/回归、风险、结论和复核人。不要只写总请求成功率。
- **发布检查：** 复核 Git 差异与秘密文件、Netlify 前端 API 默认地址、Render `DATABASE_URL`、生产历史数据迁移、PR 检查和回滚。合并后以实际 Netlify/Render 部署及用户路径冒烟为准；取消的预览部署不算预览测试通过。

## 7. 建议执行频率与责任

下表是后续工程化目标，并非当前已经启用的 CI 规则。测试负责人应在每轮计划中按变更风险调整范围；发布负责人决定风险是否可接受。

| 触发点 | 建议执行 | 主要责任与留存证据 |
|---|---|---|
| 每次相关代码改动 | 静态检查、受影响单元/组件测试、快速 API/DB 集成用例 | 实施者保存命令、Git SHA 与失败日志；缺陷修复后重跑相关回归。 |
| 每个 PR | 前端构建、关键注册/读取回归、迁移兼容性检查、秘密文件扫描 | PR 作者附测试结果与残余风险；审查者核对代码、数据影响及报告。 |
| 定期或重大性能改动 | 代表性数据量、阶梯负载、突增、持续运行和连接/资源曲线 | 测试负责人比较基线和波动，并保留原始采样；超出约定阈值时调查。 |
| 发布前 | 关键浏览器 E2E、预发布迁移/回滚演练、容量与安全检查 | 发布负责人确认版本、环境、SLO 和回滚准备。 |
| 发布后 | 低影响冒烟、Netlify/Render 部署与日志、用户指标与告警 | 运维/发布负责人记录实际部署版本及异常，并将新风险加入下一轮计划。 |

为建立需求到证据的追溯，新增用例建议使用稳定编号（如 `REG-01`、`CARD-01`、`REL-01`），在 PR/报告中关联需求或缺陷、脚本路径、运行 SHA、结果和后续任务。对未执行、被跳过或环境不具代表性的用例明确标注，不能计入通过率。

## 8. 方法依据

本策略以 [ISTQB CTFL v4.0.1](https://www.istqb.org/certifications/certified-tester-foundation-level-ctfl-v4-0/) 的计划、分析设计、实施执行、监控控制与完成活动组织循环；用 [ISO/IEC 25010:2023](https://www.iso.org/standard/78176.html) 的产品质量模型提示非功能覆盖面。安全与可访问性分别参考 [OWASP ASVS](https://owasp.org/projects/asvs) 和 [W3C WCAG 2.2](https://www.w3.org/TR/WCAG22/)；生产可靠性目标可参考 [Google SRE 的 SLO 方法](https://sre.google/workbook/implementing-slos/)。这些是测试设计依据，并不表示本应用已获得对应标准认证。
