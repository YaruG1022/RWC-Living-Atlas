# 第三阶段补充验证（2026-12-31）

## 范围与环境

从 `main` 的 `638cbcb` 开始。后端（backend）为 `18dddd6`，前端（frontend）为 `d3f6459`，测试为 `18bbfa2`，手册与更新记录为 `d51929b`。本轮只验证账户草稿、分级协作和团队项目及其现有入口。第四阶段未开始。

在 Windows 上使用 Python 3.12.12、Node.js 22.13.1、PostgreSQL 17.6。启动前检查 `LOCAL_TEST_MODE=1`，确认没有设置 `DATABASE_URL`，数据库（database）为 `127.0.0.1:5433/livingatlas_test`。前端为 `http://localhost:3001`，接口（application programming interface, API）为 `http://localhost:8000`。后台启动两次，新增表和列可重复初始化。实际请求 `/allCards` 返回 6 个原有项目。

## 核验结果

| 项目 | 结果 |
| --- | --- |
| 账户草稿（account drafts） | 同一用户可保存多份草稿。其他账户无法读取、更新或删除。旧版本更新、删除、发布及重复发布均返回 `409`。坐标无效时创建失败，原稿保留。创建成功只消耗指定版本。 |
| 团队权限（team permissions） | 验证待接受、接受、拒绝、角色变更、移除、主动退出和创建者暂停。查看者只能阅读团队讨论，研究编辑者可改研究字段，项目编辑者还可改六项资料。成员不能修改可见性、管理成员或越权调用完整编辑。普通管理员可查看受限项目，不能凭管理员身份修改。 |
| 可见性（visibility） | 新建团队项目首读即受限。验证单个项目、列表、搜索、地图、图库、留言和关联图层。转为仅团队可见时取消关注并保留团队，转为私有时清除成员和邀请。重新公开不恢复已清除的关系。 |
| 浏览器端到端测试（end-to-end tests） | 通过 Playwright 在独立 Chrome 窗口中隔离登录状态，检查 390、670、980 和 1050 像素宽度。完成跨窗口恢复、旧版本冲突、另存副本、搜索与删除、邀请、查看者升为项目编辑者、编辑两类内容、切换公开与团队、受限邀请、留言权限和离队。模拟窄屏，未用实体手机。 |
| 内容与引导 | 12 月 31 日更新弹窗（changelog modal）和历史页（update history）共用同一组记录。手册（user manual）及引导（onboarding）涵盖草稿入口、保留范围、邀请、角色和可见性。没有触发线上手册同步。 |

## 命令与样本

- 在 `backend` 执行 `python -B -m unittest`，模块取自 `.github/workflows/ci.yml` 的 17 项，166 项通过。另执行 `python -B -m pytest -q -p no:cacheprovider tests/test_card_description.py tests/test_card_description_links.py`，12 项通过。
- 在 `client` 设置 `CI=true`，执行 `node node_modules/react-scripts/scripts/test.js --watchAll=false --transformIgnorePatterns 'node_modules/(?!axios)/' --runInBand --testMatch '**/src/**/*.test.js' --silent`，58 组 507 项通过。执行 `node --test scripts/export-manual.test.cjs scripts/builtin-layers/data.test.cjs`，10 项通过。
- 在 `client` 设置本地接口地址，关闭源码映射（source maps），执行 `node node_modules/react-scripts/scripts/build.js` 构建成功。保留原有未使用变量等警告，以及 `postcss-calc` 对容器宽度单位（container query width, cqw）的解析警告。静态检查（ESLint）对照基线，`Card.close.test.js` 原有 23 个规则错误，本轮未新增。
- 在 `backend` 运行 [check_workspace.py](../../../LivingAtlas1-main/backend/scripts/check_workspace.py)。可在本地后端运行时执行 `python -B -m scripts.check_workspace` 复测。最后一轮用 `browser_check` 回调插入浏览器操作。样本 `ws_2ed6b71b9d` 使用 3 个临时账户和 2 个项目，216 次串行请求全部符合预期，含预期的 `401`、`403`、`404`、`409` 和 `422`。单次超时限制 12 秒，无意外错误或接口超时。按 `requests.Response.elapsed` 最近秩百分位（nearest-rank percentiles），第 50、95、99 百分位分别为 4.71、7.79、21.46 毫秒。浏览器流量另计，无固定持续时间。
- 清理后核对 11 项关联记录均无临时数据。复查原库仍有 6 个项目、1 个账户、0 条留言、0 份草稿、0 条协作关系。复查时数据库连接数为 3，包含检查连接。未采集处理器、内存或连接峰值，未推算生产容量。
- 原始输出保存在本次会话（session）。本地辅助脚本和截图位于忽略目录 `backend/.local-postgres/ui.py`、`ui.cjs` 和 `output/playwright/p3-*.png`。外部网络请求在浏览器检查中被拦截。未连接真实云存储、地图供应商或生产环境，也未验证云端附件字节传输。

## 首轮失败与修正

1. 沙盒（sandbox）内连接本机测试库超时，经授权在本机复核隔离配置后连接成功。
2. 后端首轮有 26 项旧查询文字断言失败，另有 1 项未隔离云存储的模拟测试错误。改为同时检查原有边界、接受状态和创建者状态，并在模拟测试中指定本地模式。后端全套复测通过。
3. 工作台组件的两项模拟导出错误修正后通过。前端全套初次通过 506/507，更新旧可见性文案断言并验证团队选项，复测 507/507。
4. 浏览器脚本首次多等了无附件时不会出现的确认框，扩展检查时遗漏了保存成功提示框。修正两处交互后重跑。窄屏长选项被截断，缩短为 Team only 并在下方解释，390 像素复查通过。

## 数据变化与回退

新增 `project_drafts` 表、`Cards.team_only` 和 `project_collaborators.role`。既有项目默认非团队模式，原成员保留研究编辑权限。团队项目必须同时满足 `is_public=false`。草稿仅保存表单数据，恢复时需重新选择本地附件和图片。项目内容创建成功即清除对应版本，后续图片重试使用已创建的项目。

如需回退（rollback），先保留数据库备份及成员关系，暂停团队写入并统一切换前后端。旧版将团队项目视为私有，旧触发器（triggers）可能在保存时清理团队关系。保留新增表和列，恢复本版后复核角色和草稿。未对生产数据库执行迁移或回退。
