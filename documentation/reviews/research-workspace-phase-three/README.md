# 第三阶段个人工作台与协作验证

2026-12-16，太平洋时间。基线（baseline）为 `737bc27`。本机提交（commits）包括后端（backend）`a9e2f40`、前端（frontend）`6db91ad`、图库 `5caae32`、手册与更新记录 `f67830e`、测试 `456339c`。

## 环境与通过条件

Windows、Python 3.12.12、Node.js 22.13.1、PostgreSQL 17、Chrome。核对 `LOCAL_TEST_MODE=1`、`127.0.0.1:5433/livingatlas_test`、未设置 `DATABASE_URL`。本机页面使用 `http://localhost:3001`，应用接口（application programming interface）指向 `http://localhost:8000`。检查了 `/allCards`、示例项目 20 的实际内容和数据库（database）行数。浏览器流程阻断外部网络，不调用线上地图、模型、云存储或邮件服务。

用三名临时用户和一个公开项目，按顺序模拟研究人员之间的操作。每个请求都须符合预期状态和内容，其他账户不得代读、代写或获得未授予的权限。项目转私有、重新公开以及临时数据清理后都需再次核对。

## 实测结果

| 检查 | 操作与结果 |
| --- | --- |
| 后端（backend） | 执行 `python -B -m unittest`，模块取自 `.github/workflows/ci.yml` 的 16 个测试模块。154 项通过。另运行 `python -B -m pytest -q -p no:cacheprovider tests/test_card_description.py tests/test_card_description_links.py`，12 项通过。 |
| 前端（frontend） | `CI=true`，运行 `node node_modules/react-scripts/scripts/test.js --watchAll=false --transformIgnorePatterns 'node_modules/(?!axios)/' --runInBand --testMatch '**/src/**/*.test.js' --silent`，57 组、479 项通过。对工作台、卡片协作、保存搜索及相关文件运行 `eslint --quiet`，无错误。 |
| 站内通知（in-app notifications） | 只通知对应的创建者及关注者，排除作者本人。验证新留言开关、取消关注、单条或全部已读、删除留言后清理对应通知。其他用户操作他人通知返回 `404`。 |
| 团队权限（team permissions） | 检查重复、重名、接受、拒绝及移除。接受后仅允许改研究字段，修改可见性或越权提交完整表单均失败。旧版内容保存冲突返回 `409`。创建者暂停时拒绝共同编辑，仍可取消关注。 |
| 私有项目（private projects） | 转为私有后，临时关注者和编辑者的收藏、最近浏览、留言、通知、邀请及协作列表不再显示项目，直接请求返回 `404`。重新公开后不会恢复关注、邀请或编辑权。保留创建者可编辑、其他管理员只读的规则。 |
| 浏览器端到端测试（end-to-end tests） | Playwright 分离三个用户及访客。通过邀请、共同编辑、撤销放弃修改、关注、留言、通知返回讨论、恢复关键词和研究区域、草稿恢复及打开图层。访客打开工作台转至登录页。检查 320、390、461、600、670、901、1024 像素下的导航宽度。 |
| 示例与文档 | 在 670 × 782 像素页面核对 1 像素图片边框、放大预览，以及引用下拉框和按钮上下边缘对齐。示例的 15 个研究字段、3 个坐标、图片和 234 行模拟数据保持完整。`node --test scripts/export-manual.test.cjs` 通过。使用本机 Chrome 导出 21 节、381 个内容块和 147 张手册截图。检查 12 月 16 日更新历史。 |

## 本地取样和数据核对

在后端目录运行 `python -B -m scripts.check_workspace`。独立检查样本 `ws_cf30fc3372` 共 89 次请求，均符合预期。最后一次用同一脚本的 `browser_check` 回调插入浏览器操作，样本 `ws_494d260589` 共 90 次脚本请求，90 次符合预期。预期拒绝包括 `401`、`403`、`404`、`409` 和 `422`，无意外错误或超时。

单客户端（single client）逐次发起请求，单次超时 12 秒。按 `requests.Response.elapsed` 统计，取最近秩百分位数（nearest-rank percentiles）。最后一轮第 50、95、99 百分位耗时分别为 4.54、6.02、9.44 毫秒。浏览器请求不在计时内。按操作序列执行，无固定持续时间，未采集处理器或内存峰值，不能据此推算线上容量。

原始检查输出保留在本机会话（session）。测试脚本见 [check_workspace.py](../../../LivingAtlas1-main/backend/scripts/check_workspace.py)。本机浏览器脚本及截图在已忽略的 `backend/.local-postgres/ui.cjs` 和 `backend/.local-postgres/output/playwright/p3-*.png`，未提交凭证（credentials）或浏览器数据。

每轮仅清理临时样本。核对九张表中对应测试记录均为零。前后均为 6 个项目、1 名用户、0 条留言、4 个文件、12 张图片、1 条账户凭证记录及 2 个自定义图层。最后关注、协作者和通知三张表均为零行。取样时同库共 3 个连接，事务内空闲（idle in transaction）为零。

## 初次失败与复测

- 测试替身（test double）曾错误要求释放未成功取得的连接，修正断言后重跑。邀请成功状态为 `201`，初版脚本预期为 `200`，修正后通过。
- 首轮前端测试环境缺少 `window.crypto`，3 项失败。为测试提供独立的编号生成函数，并补测同名关键词和筛选条件，全部通过。
- 浏览器检查曾因同名链接、带用户名的按钮及字段标签匹配不准中止。调整定位后发现 390 像素时导航挤出头像。修复布局后复测七种宽度通过。
- 本机构建（build）成功。仍有原有的 `postcss-calc` 对 `Card.css` 中 `cqw` 的解析警告和浏览器兼容数据过期提示。未更改原有字号公式。

## 合并前复测（2026-12-16）

以 `ad8b1e2` 为起点，检查 12 月 15 日和 16 日的说明、工作台入口和个人通知。首次浏览器检查因定位器（locator）把日期当作折叠标题的直接文本而误报，改为按日期匹配整个分组。随后在 670 像素宽度重现实际缺陷，引导框按 340 像素定位，却渲染成接近屏幕全宽，导致 Next 无法点击。修复后，显示和定位共用一个宽度。

使用上文相同的本机环境复测。运行手册、手册来源、更新记录和助手引用相关的 5 组测试，24 项通过。内置图层和手册导出测试 10 项通过。后端（backend）154 项及另 12 项通过。浏览器检查确认两处日期各出现一次，18 条内容一致。320、670 和 1180 像素下引导按钮均在屏幕内，切换宽度时保持工作台步骤。已从窄屏头像菜单打开手册。

临时样本 `ws_8a2ee0b17a` 的 90 次请求均符合预期，单客户端（single client）第 50、95、99 百分位耗时分别为 4.50、16.33、30.89 毫秒，无超时，九张表中无临时数据残留。失败和复测截图保存在本机 `backend/.local-postgres/output/playwright/release-*.png`。远程检查结果见[拉取请求（pull request）#49](https://github.com/YaruG1022/RWC-Living-Atlas/pull/49/checks)。

### 补记迁移准备

上述 18 条为补记前的结果。根据迁移演练记录，在 12 月 16 日增加一条从 Azure 迁往亚马逊云服务（Amazon Web Services，AWS）的准备说明。更新弹窗与历史页共享 12 月 15 日的 10 条及 16 日的 9 条内容。`Changelog.test.js` 已通过，核对了迁移说明只有一条，并明确未迁移线上数据。本次没有合入迁移分支（branch）的实现。

## 发布范围与回退

仅验证本机预览。未执行线上部署、空数据库初始化任务、负载测试或外部地图验证。默认 Render 地址与 `DATABASE_URL` 优先级保持不变。新表、索引和触发器（triggers）由启动过程安装，未重写已有项目。正式发布前仍需核对目标库的旧数据和建表权限。

如需回退（rollback），先停用新入口，再切回原应用版本，保留新增表及处理项目隐私和转交的 `atlas_workspace_on_project`。旧版本不设置 `living_atlas.actor_id`，不会生成项目编辑通知。若需同时停止留言通知，应单独停用 `atlas_workspace_on_comment`。
