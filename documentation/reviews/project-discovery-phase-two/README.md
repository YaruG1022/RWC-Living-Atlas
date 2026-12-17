# 第二阶段本地验证

更新记录归入 2026-12-15。实际验证日期为 2026-12-16，太平洋时间。基线（baseline）为 `229adf3`。本轮提交（commits）包括后端（backend）`bd0d73c`、前端（frontend）`7d48303`、手册与更新记录 `6b54b17`、测试 `a0b371f`。

## 环境与范围

Windows、Python 3.12.12、Node.js 22.13.1、PostgreSQL 17、Chrome。运行前核对 `LOCAL_TEST_MODE=1`、本机 `127.0.0.1:5433/livingatlas_test`，页面使用 `http://localhost:3000` 和 `http://localhost:8000`。已查询 `/allCards` 和实际数据库（database）。未调用线上地图、模型或云存储。浏览器阻断外部请求，复制时用替身（test double）读取写入内容。

## 结果与复核入口

| 操作 | 观察结果 |
| --- | --- |
| 在 `LivingAtlas1-main/client` 运行 `node node_modules/react-scripts/scripts/test.js --transformIgnorePatterns 'node_modules/(?!axios)/' --watchAll=false --runInBand --silent` | 54 组，453 项通过。包括草稿恢复、研究年份校验、组合筛选与移除、项目直达、登录返回、引用、手册和两处更新记录 |
| 在 `LivingAtlas1-main/backend` 按 [持续集成（continuous integration）配置](../../../.github/workflows/ci.yml) 的 15 个离线模块运行 `python -B -m unittest`，再运行 `python -B -m pytest -q -p no:cacheprovider tests/test_card_description.py tests/test_card_description_links.py` | 140 项和 12 项通过 |
| 同目录运行 `python -B -m scripts.check_card_contact_email` 和 `python -B -m scripts.check_card_deletion` | 研究字段保存、清空及旧版表单保留，跨字段搜索，撤销管理员身份，删除后新编号不复用，文件隔离及下载内容复核均通过 |
| 本机 `python -B .local-postgres/verify_phase2.py --browser`，一次只用一个身份 | 最后一轮 `phase2_d71a951a` 的 125 次独立请求全部符合预期，含预期拒绝，零超时。另用 Playwright 检查 730 × 782 和 390 × 844 的页面 |
| 在前端目录运行 `node --test scripts/export-manual.test.cjs`、`node node_modules/react-scripts/scripts/build.js` 和手册导出、截图工具 | 导出测试 1 项通过，构建（build）通过，生成 21 章、367 个内容块和 147 张示例截图。使用本机 Chrome 和缓存的 playwright-core 替代部署时的浏览器启动包 |

四种身份包括访客、普通成员、创建者和另一位管理员。三名临时用户对应一个公开项目和一个私有项目，样本包含图片、原图、附件、标签、留言和关联图层（layers）。检查项目列表、搜索、地图范围、个人页、标签和资源读取。另一位管理员可查看私有项目，不能编辑、删除、上传、调整图片顺序、解除图层关联或增删留言。普通成员和访客无法打开。改为公开再转回私有后，访客的详情、地图、图片、文件和图层访问均随之收回。

浏览器验证还覆盖跨字段关键词、研究区和年份重叠筛选、列表切换、返回和前进、刷新直达、错误年份提示、编辑后重载、地图定位入口、复制永久链接（permalink）、两种引用以及下载的元数据（metadata）。导出不含账户邮箱、用户名、文件地址或留言。研究年份和平台发布日期分别展示。引用按作者原文生成，使用前需要核对姓名。

## 数据核对与限制

- 最后一轮顺序请求以 `requests.Response.elapsed` 计时，按最近秩法（nearest-rank method）计算第 50、95、99 百分位数（percentiles），分别为 4.34、6.73、13.80 毫秒。每次请求超时上限为 10 秒。这些数字不含浏览器耗时，不用于推断线上容量。未采集峰值资源或并发连接数。
- 样本结束后核查十张相关表，匹配行均为零，移除本轮三个文件。既有项目、用户、留言、附件、图片、账户令牌（account tokens）及自定义图层分别为 5、1、0、3、11、1、2，空闲未结束事务（idle in transaction）为零。本地上传目录恢复为 10 个文件，共 2,654,778 字节。
- 本机辅助脚本和五张页面截图分别位于后端的 `.local-postgres/verify_phase2.*`、`.local-postgres/output/playwright/phase2-*.png`，手册产物位于 `.local-postgres/phase2-build/manual`。这些目录不随代码提交。可重复的检查见上述测试和 [空库集成脚本](../../../LivingAtlas1-main/backend/scripts/check_ci_postgres.py)。该脚本要求一次性空库，本机已有数据，未执行该脚本。未执行线上部署（deployment）、压力测试或真实外部服务验证。

## 发现与复测

- 首次删除测试仍预期静态附件路径返回 `200`。改为断言直接访问被拒绝、已删除文件无法下载、保留文件通过 `/downloadFile` 下载并能读出原内容。修正清理路径，核实早期样本无引用后清理遗留文件，复测通过。
- 走查发现标题继承全站页眉背景，窄屏下侧栏遮挡标题，受保护的图片获取期间短暂出现破图。调整局部样式后复测，确认两种身份下图片已加载且窄屏控件可见。
- 本机开发服务在无页面请求头时曾对 `/projects/123` 返回 `404`。使用浏览器页面请求头 `Accept: text/html` 和 `*/*` 均返回 `200`，实际项目链接已验证。数据请求走 `/card/{id}`。两份 Netlify 配置和 `_redirects` 已设置页面回退（fallback）。
- 构建仍报告已有的代码检查（lint）警告以及 `Card.css` 第 37 行 `postcss-calc` 无法识别 `cqw` 的警告。已与基线对照。改动文件的 ESLint 错误级别检查通过。

## 兼容与回退

保留前端默认 Render 地址和后端 `DATABASE_URL` 优先级。旧项目新增的研究字段默认为空，原先未知的更新时间留空。项目编号序列（sequence）从现有最大值之后开始，重启时不会倒退。回退（rollback）时保留数据列和序列，停写后切换版本，保留序列分配逻辑，避免与旧的最大编号加一写法并行，防止链接被分配给其他项目。旧版本会恢复仅创建者可查看私有项目的规则。

## 2026-12-16 引用区对齐复测

从 `8b53f38` 到 `e27be76`，仅调整引用区样式和 12 月 15 日更新文字。在本机 `localhost:3001/projects/20` 打开 Cite，测量下拉框与 Copy citation 的上下边缘。修正前按钮顶部偏高 13.4 像素，底部偏高 14.2 像素。修正后在 670 × 782 和 390 × 844 下分别选择 APA 与 BibTeX，四组结果均为高度 36 像素，上下边缘偏差为零。

本机预览构建（build）通过，仍有警告。首次执行测试时目录参数缺失，改正后 Jest 的默认匹配规则又未匹配含点号的预览目录。核对源文件与预览副本一致后，在预览目录运行下列命令，三组共 37 项全部通过。仅检查展示与切换，未写入项目数据，未执行负载测试。

```powershell
node node_modules/react-scripts/scripts/test.js --transformIgnorePatterns 'node_modules/(?!axios)/' --watchAll=false --runInBand --silent --testMatch '**/src/**/*.test.js' --runTestsByPath src/Card.close.test.js src/Changelog.test.js src/projectResearch.test.js
```
