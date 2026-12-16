# 第一阶段本地验证 · 私有项目、草稿与项目查找

2026-12-16，Windows。本轮起点为 `710d070`，后端（backend）为 `7dadbb8`，前端（frontend）为 `ba188ca`，测试（tests）为 `aa37014`，引导和发布说明（release notes）为 `4acd87b`。使用 Python 3.12.12、FastAPI 0.95.0、PostgreSQL 17.6、Node.js 22.13.1 和 React 18.2.0。

## 已验证的行为

私有项目仅创建者可访问。访客、其他成员、项目联系人和管理员均不能通过页面或应用接口（application programming interface）读取其内容。管理员仍可管理公开项目。新建项目沿用默认公开设置，在填写前和提交前提示可见范围。

| 操作 | 本地结果 |
|---|---|
| 并排查询一个公开和一个私有项目 | 按访客、普通成员、管理员、创建者依次检查。列表、分类、标题搜索、个人页、地图标记、范围和标签（tags）均遵循上述规则。传入其他人的邮箱不能更改身份。 |
| 读取或更改项目资料 | 核对详情、图片清单、原图、展示图、附件、留言、图层（layers）和个人图层库。其他人不能替创建者更改或删除私有资料。暂停账户后旧会话（session）读取被拒绝。 |
| 修改可见范围 | 旧版编辑省略可见范围时保留私有。创建者将项目公开再转回私有，访客同时失去详情、地图标记、图片、原图、附件和关联图层入口。管理员只能在项目重新公开后转交项目。 |
| 新建研究项目 | 新建草稿自动保存在当前浏览器标签页（browser tab）。刷新后可恢复，退出、账户切换或创建成功后清除。图片、文件和图像叠加层（image overlay）的文件内容需重新选择。 |
| 查找项目 | 显示实际结果数，区分未收藏、无项目、当前范围外、筛选无结果和加载失败。浏览器模拟一次 `503`，验证重试和清空筛选。无照片卡片显示研究地点示意图，阅读时隐藏空图库。 |

## 环境、命令与证据

运行前后均核对 `LOCAL_TEST_MODE=1`、`127.0.0.1:5433/livingatlas_test` 和 `http://localhost:8000`。真实项目查询与首页均返回 `200`，访客读取个人书签返回 `401`。使用本地磁盘保存测试文件，独立 Chrome 浏览器仅允许本地请求。未连接真实 Azure、ArcGIS、Mapbox、邮件或模型服务。

- 在 `LivingAtlas1-main/backend` 运行以下离线用例，134 项单元测试（unit tests）及 12 项描述测试全部通过。持续集成（continuous integration）另增加了空库用例，现有本地库有数据，未运行会初始化空库的 `check_ci_postgres.py`。

```text
python -B -m unittest tests.test_project_reads tests.test_project_assets tests.test_local_storage tests.test_attachment_download tests.test_description_attachments tests.test_gallery_layout tests.test_image_processing tests.test_custom_layers tests.test_card_link_sharing tests.test_card_comments tests.test_profile_writes tests.test_bookmarks tests.test_user_management tests.test_gis_import
python -B -m pytest -q -p no:cacheprovider tests/test_card_description.py tests/test_card_description_links.py
```

- 在同一目录以 `python -B -m scripts.<名称>` 顺序运行 `check_card_contact_email`、`check_public_linked_layers`、`check_custom_layer_workflow`、`check_local_upload`、`check_default_cover`、`check_gallery_selection` 和 `check_image_workflow`，7 份脚本均通过。图片用例含单张与批量上传、30 张上限、排序、删除、重复上传和原图核对。
- 自定义图层样本含 5 组、每组 4 个并发请求（concurrent requests），另含 3 个并发的同名导入。50 个预期成功请求全部成功，无超时。延迟分位数（latency percentiles）第 50、95、99 百分位分别为 19.1、33.3、35.5 毫秒。另有预期拒绝 `400` 一次、`401` 三次、`404` 一次，故意传入超长名称触发 `500` 一次并验证未留下目录。
- 本地独立样本以 `python -B .local-postgres/verify_privacy_1216.py --browser` 运行，浏览器窗口 730 × 782。最终批次 `pvt1216_aa9772b7` 创建 3 个临时账户、2 个项目、1 份附件、1 张图及其原图、1 个自定义图层及关联。122 次顺序请求的响应均符合预期，包含权限拒绝。前 104 次用时约 0.64 秒。浏览器验证创建者可看图、下载附件、恢复私有草稿，普通成员和管理员看不到私有项目。临时脚本与截图仅在本地，截图位于 `.local-postgres/output/playwright/pvt-*.png`。可复用验证见 [项目读取](../../../LivingAtlas1-main/backend/tests/test_project_reads.py)、[项目资源](../../../LivingAtlas1-main/backend/tests/test_project_assets.py)和[联系人权限](../../../LivingAtlas1-main/backend/scripts/check_card_contact_email.py)。
- 在 `LivingAtlas1-main/client` 使用 `CI=true` 执行 `npm test -- --watchAll=false --runInBand --silent`，51 套共 399 项全部通过，用时 178.029 秒。`node --test scripts/export-manual.test.cjs` 通过。使用 `GENERATE_SOURCEMAP=false`、独立输出路径和 `node node_modules/react-scripts/scripts/build.js` 完成生产构建（production build），产物在 `backend/.local-postgres/release-1216-34672`。仍有原先的 `postcss-calc` 解析警告。未运行构建后的手册截图发布步骤。
- 最终核对用户、项目、附件、图片、会话、图层、偏好、留言、标签和关联记录，临时样本均清零，3 个临时文件已清理。原有 1 个账户、5 个项目、0 条留言，图片测试前后本地文件均为 10 个、2,654,778 字节。其他数据库连接（database connections）2 个，无空闲未结束事务（idle in transaction），无孤立图片、附件或会话。未采集全程资源峰值，未开展容量或生产环境测试。

## 首次失败与复测

- 权限改动期间，早期后端组合运行 129 项时有 36 个错误、24 个失败，包括旧测试替身（test doubles）和查询匹配。后续 130 项组合还发现管理员私有访问的旧预期与重复参数。已对齐身份校验和查询参数，最终组合全部通过。
- 创建表单早期 17 项中 14 项失败，涉及跨用例保留的草稿和旧预期。另一次界面组合 122 项中有 1 项继续检查已移除的图库。隔离草稿状态并改为检查当前画面后通过。
- 浏览器批次 `pvt1216_1dfdadec` 与 `pvt1216_3f92bb2c` 在 104 次接口检查后，等待恢复草稿后的退出确认超时。恢复焦点并阻止同一次 `Esc` 继续关闭新确认框，后续 `pvt1216_7210ca8d` 及扩展批次均通过。失败批次也执行了清理。
- 已处理新增静态检查（static analysis）问题。除两份保留既有规则问题的测试文件外，本轮改动的 JavaScript 文件通过 `eslint --quiet`。对照原版，`Card.gallery.test.js` 的问题由 97 处降至 96 处，`Content2.preview.test.js` 保持 15 处。

## 上线前的文件检查

1. Azure 文件容器（storage container）必须禁止匿名访问。可用 `AZURE_PRIVATE_CONTAINER` 指定，未指定时检查 `AZURE_CONTAINER`。无法验证或允许匿名读取时，私有文件上传会返回 `503`。本轮只模拟了云端检查。
2. 审核现存的缩略图、原图、展示图和附件存放位置。已发布的旧直链不会随应用更新自行失效。转私有前，需经授权迁移已有文件并更新引用，核对旧地址已不能匿名读取。发现未迁移引用时拒绝转私有。单独关联到其他公开项目的同一图层仍可经该公开项目查看。
3. 本次未改表结构、未迁移线上文件、未部署。需要回退时保持文件私有并限制旧服务访问，避免旧版读取规则重新暴露项目。前后端应配套验证，保留现有线上服务地址及数据库配置优先级。

## 合并前复核（2026-12-16）

- 以 `98f502d` 为首轮送审版本。按要求将更新弹窗（changelog modal）和更新历史（update history）归到 `12/12/2026`。手册、来源、助手和更新记录共 5 套 15 项测试通过，手册导出和本轮涉及的 JavaScript 静态检查（static analysis）通过。
- 首次持续集成（continuous integration）在邮箱双因素认证（email two-factor authentication）用例中失败。通用响应处理改写了原本精确返回的 `Cache-Control: no-store`。保留已有值后，原断言无需修改。本地执行 `python -B -m scripts.check_email_two_factor` 和 `python -B -m scripts.check_card_contact_email` 均通过，邮件发送使用替身。重启本地后端后，`pvt1216_6896af4c` 的 122 次权限检查通过，十类临时记录及三个文件均清零。
- 首次浏览器（browser）核对更新弹窗时，新用户引导遮住了入口。第二次使用已看过引导的独立访客环境，核对两处 8 个分组、13 条内容完全一致。检查截图时发现 730 像素宽的手册侧栏覆盖示例，调整正文起点、窄屏排列及底部目录高度后，复核 390、730 和 1440 像素三种宽度的描述、图片定位和图层示例。另核对了项目详情、账户管理和收藏说明。本地截图位于 `.local-postgres/output/playwright/dec12-*.png`。
