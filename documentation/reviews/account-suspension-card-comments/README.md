# 账户暂停、卡片留言和创建面板的本地验证

2026-12-16，Windows。基线（baseline）为 `952f0be`，验证内容对应 `ca4adec`。后端（backend）使用 Python 3.12.12、FastAPI 0.95.0 和 PostgreSQL 17.6。前端（frontend）使用 Node.js 22.13.1 和 React 18.2.0。

## 方法与结果

确认 `LOCAL_TEST_MODE=1`、`127.0.0.1:5433/livingatlas_test` 和 `http://localhost:8000` 后，重启本地服务。功能验证（functional verification）使用临时账户及卡片，浏览器（browser）使用独立的 Chrome 环境。Playwright 拦截外部请求，未调用真实地图、邮件、模型和云存储服务。

| 范围 | 核对结果 |
|---|---|
| 暂停和恢复 | 管理员不能暂停自己，普通用户不能暂停他人。暂停后，两次登录产生的会话（sessions）均失效，重新登录被拒绝，原留言仍在。恢复后，旧会话仍失效，新登录成功。 |
| 可见性（visibility）与删除权限（delete permissions） | 公开卡片允许访客阅读，未登录不能发布。普通用户不能读私有卡片或删除留言。拥有者和管理员能删除本卡留言。跨卡片删除失败。删除临时卡片后，其留言数为零。 |
| 输入和翻页 | 空白、超过 2,000 个字符或夹带他人身份的请求被拒绝。中文文本和按留言编号翻页均符合预期。 |
| 界面操作（interface interactions） | 在 730 × 782 下实测发布、访客阅读、拥有者确认删除、管理员暂停及恢复。创建和详情编辑均可按回车增加标签（tags）。核对位置确认、生成按钮、上传控件和标签移除，并在 375 × 760 下复查创建面板（panel）。 |
| 自动化测试（automated tests） | 前端（frontend）完整复测 45 套、323 项全部通过（111.2 秒）。后端（backend）`unittest` 103 项及 `pytest` 12 项通过。21 章手册校验与导出测试通过。 |
| 构建（build） | 使用独立输出目录执行 React 生产构建成功。原有的 `Card.css` 第 37 行 `cqw` 单位引发 `postcss-calc` 警告，在基线和本次版本均可复现。与基线相比，修改的脚本未新增 ESLint 问题。 |

## 可重复的检查

在 `LivingAtlas1-main/client` 运行以下命令。构建时使用全新的 `BUILD_PATH`，本轮关闭源映射（source maps）。

```powershell
npm.cmd test -- --watchAll=false --runInBand --silent
node --test scripts/export-manual.test.cjs
$env:CI = "false"
$env:BUILD_PATH = "../backend/.local-postgres/release-$PID"
$env:GENERATE_SOURCEMAP = "false"
node node_modules/react-scripts/scripts/build.js
```

在 `LivingAtlas1-main/backend` 的本地 Python 环境中运行以下命令。

```powershell
python -B -m unittest tests.test_local_storage tests.test_attachment_download tests.test_description_attachments tests.test_gallery_layout tests.test_image_processing tests.test_custom_layers tests.test_card_link_sharing tests.test_card_comments tests.test_user_management tests.test_gis_import
python -B -m pytest -q -p no:cacheprovider tests/test_card_description.py tests/test_card_description_links.py
```

新增的 [PostgreSQL 集成测试（integration tests）](../../../LivingAtlas1-main/backend/scripts/check_ci_postgres.py) 要求空库。本轮未在已有数据的本地库执行该脚本。通过实际运行的服务另行验证上述权限、存储、翻页和清理路径。仅限本机的检查脚本与截图位于 `LivingAtlas1-main/backend/.local-postgres/verify_1216.{py,cjs}` 和 `.local-postgres/output/playwright/`，不随代码提交。

## 首次失败与复查

- 第一次核对清理结果时，临时脚本使用了错误的偏好表列名，导致事务回滚（transaction rollback）。改用 `user_email`，按本轮唯一标记清理，复查后再运行两轮。三轮各使用 3 个临时账户、2 张临时卡片。最终保留原有 1 个账户和 5 张卡片，留言数和暂停账户数均为零。临时会话和偏好记录无残留。
- 直接调用测试程序时未带项目的 Axios 转换配置，两套测试未能加载。使用项目的 `npm.cmd test` 命令后通过。
- 首次完整前端测试通过 321/323 项。新增留言用例误将输入框内的草稿识别为已发布内容，改成等待输入清空并检查列表第一项。与构建同时执行时，位置转换用例 `polygon to Image` 超过 5 秒。保留原超时限制，分开执行后，相关三套 23 项通过。未确定首次超时的原因。

## 追加核验个人资料、偏好和书签

2026-12-16，基线（baseline）为 `c3bfe42`，本次功能、测试与手册分别对应 `01585e7`、`8d2a751` 和 `246fc72`。沿用上述本地环境，未更改数据库结构（database schema）。旧版个人资料写入、保存偏好、书签增删和列表读取均改为验证登录会话（session）。个人简介及头像的公开读取规则保留。

使用 `.local-postgres/verify_personal_1216.py --browser` 和同名 `.cjs` 脚本在本地验证。每轮使用 3 个临时账户、2 张临时卡片及一张 24 × 24 像素的头像。每次只运行一个场景，浏览器（browser）限制为本地地址。原有 1 个账户、5 张卡片和 0 条留言保留，三轮分别使用 `own1216_2dbcc138`、`own1216_b465be1f`、`own1216_e374d4a7`。逐轮复查临时用户、卡片、留言、令牌（tokens）、偏好及书签记录均为零，临时头像的原图和显示文件均已清理。

- 最后一轮逐项验证用户名、简介、头像、偏好读写和书签增删查。未登录、暂停期间及恢复后使用旧会话的 24 次请求均返回 `401`。另一名普通用户和管理员代替他人操作的 16 次请求均返回 `403`。另有 1 次收藏他人私有卡片的请求返回 `404`。未出现意外拒绝、服务错误或超时。
- 核对数据库（database）中的用户名、简介、头像和书签归属。重复收藏仅有一行，改名后仍可访问。恢复账户后重新登录能取回原偏好，取消收藏后列表为空。浏览器实测编辑、刷新、网格添加书签和列表移除书签。
- 首次启动检查被旧服务遗留的空闲事务（idle in transaction）阻塞。资料查询改用每次请求独立的连接，重启后通过。复查时另有 2 个连接，未结束的空闲事务为 0。第一次增加浏览器头像检查时，前端（frontend）从端口（port）`3000` 取图，解码宽度为 0。修复后个人资料页和导航栏均从 `8000` 加载，刷新后宽度均为 24。初次统计 `/allCards` 时误计外层字段数，改为读取 `data` 后与库内 5 张卡片一致。
- 在前述 `unittest` 命令中增加 `tests.test_profile_writes tests.test_bookmarks`，122 项通过，另有 12 项 `pytest` 通过。首次检查发现书签测试存在 3 处条件断言（conditional assertions），拆分后对本次修改的 15 个脚本运行 `eslint --quiet` 通过。手册导出测试通过。
- 按前述命令复测前端（frontend），47 套、349 项全部通过（110.535 秒）。生产构建（production build）成功，输出目录为 `.local-postgres/release-1216-2240`，仍有前述 `postcss-calc` 警告。

新增的持续集成（continuous integration）用例需要空库，本轮未在已有数据的库运行。头像使用本地文件存储，未测试真实云服务。回退后端（backend）会重新开放旧版写入入口，应保留登录校验。

## 验证边界

暂停会阻止登录并撤销需要登录的访问权限。未运行线上部署（deployment）、完整手册截图发布或负载测试（load testing），未采集延迟分位数（latency percentiles）、资源峰值和连接峰值，不据此推断生产容量（production capacity）。

启动时会添加 `Users.Is_Suspended` 和 `card_comments`。保留新增结构可避免丢失留言。回退到旧版后端将不再执行暂停检查，恢复旧版前应核对暂停账户并安排访问控制（access control）。
