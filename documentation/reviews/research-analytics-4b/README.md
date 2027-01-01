# 4B 研究时间轴与统计面板的本地验证

2026-12-31 在 Windows 独立工作树（worktree）验证。基线（baseline）为 `46349d8`，功能、测试与使用说明的提交（commits）依次为 `8cb237c`、`e7312a8`、`87147d0`。本轮只修改前端（frontend）和文档，不含 4C 项目对比。

## 环境与判定

- 使用 Node.js 22.13.1、Chrome 159、PostgreSQL 17.6。前端 `http://localhost:3003` 调用本机后端（backend）`http://localhost:8000`。核对 `LOCAL_TEST_MODE=1` 和测试库（test database）`127.0.0.1:5433/livingatlas_test`，直接查询并与访客读取 `/allCards` 的数量比对。
- 同一组合筛选下，统计和列表的项目数量应相同，地图只能使用当前账户可读且符合条件的项目。多点研究在项目数中只计一次，每个项目在热力图（heatmap）中总权重为 1，分配到有效点位。面和图片用一个中心点表示。没有有效位置的项目不绘制热度。
- 研究时段（research period）包含起止年。只有结束年的项目计入该年研究期，无法推断开始年。只有开始年且状态为进行中的项目延续到当年。年份缺失单列，不用上传日期补齐。年度图保留其他条件下的全时段，便于切换年份。汇总、地图和列表响应选中的年份。
- 单个独立的无头浏览器（headless browser）会话使用 Playwright 驱动实际 Mapbox 地图，样式使用本地替身（test double）。阻止外部请求与本机后端写入。三条合成项目只在浏览器响应中使用，另用本机六条真实记录复查。未发起云端请求、真实账号写入或负载测试（load test）。

## 复查命令与结果

在 `LivingAtlas1-main/client` 运行下列命令。构建（build）输出与截图均保存在本地忽略目录中。

```powershell
$env:CI='true'
node ./node_modules/react-scripts/scripts/test.js --watchAll=false --transformIgnorePatterns 'node_modules/(?!axios)/' --runInBand --testMatch '**/src/**/*.test.js' --silent
node --test scripts/export-manual.test.cjs scripts/builtin-layers/data.test.cjs
$env:REACT_APP_API_URL='http://localhost:8000'
$env:GENERATE_SOURCEMAP='false'
$env:CI='false'
$env:BUILD_PATH='../backend/.local-postgres/research-4b-build'
node node_modules/react-scripts/scripts/build.js
git diff --check 46349d8..HEAD
```

| 检查 | 结果 |
| --- | --- |
| 前端回归测试（regression tests） | Jest 全套 66 组 566 项全部通过，耗时 302.219 秒。单独复测项目结果和保存搜索 2 组 19 项也通过，耗时 47.96 秒，已计入全套数量 |
| 手册导出、内置图层（built-in layers） | 10 项全部通过，含手册示例引用与边界数据校验 |
| 流域（watershed）统计 | 226 个美国地质调查局（United States Geological Survey, USGS）八位水文单元（Hydrologic Unit Code, HUC8）边界覆盖华盛顿州、俄勒冈州、爱达荷州及相邻部分区域。10,000 个合成点中 1,734 个未命中，224 个子流域命中。逐流域计数与直接执行 4A 相交判断一致。同一项目可计入多个相交流域。每个流域的开放比例以该流域全部匹配项目为分母 |
| 访问范围（access scope） | 模拟切换账户、同一账户失去管理员身份，在等待新结果时清空旧统计和地图选中项目。保存搜索（saved search）仅保存条件，忽略传入的项目编号和聚合数，跳过损坏的条件。未进行真实账户跨设备验证 |
| 静态检查（static analysis） | ESLint 对照基线复查 26 个脚本，均为原有的 8 项测试代码错误和 20 项警告。产品代码 0 项错误。新增错误和警告均为 0 |
| 优化构建（optimized build） | 构建成功。保留原有脚本警告和 `postcss-calc` 对样式尺寸单位的解析警告，生成 `index.html` 及主脚本。 |

## 浏览器复查与首次失败

1. 1320 × 830，三条合成记录分别为 2019–2022 年已完成、2021 年起进行中、无年份。首次点击统计按钮未打开面板，已修正点击处理并从侧栏入口复测。拖动起始年份后仅余一项，勾选未填写年份后两项，重置后三项。播放从 2019 走到 2020 后暂停。开启热力图时普通标记和聚合隐藏。按主题筛选后列表仅有一项，关闭热力图恢复一个标记。清除条件后选择首个流域，区域内有两个项目。另模拟一次流域文件请求返回 503。点击 `Try again` 后恢复流域表。组合首年与机构条件后剩一个项目，清除后恢复三个。
2. 730 × 782，本机六个访客可见项目，五个未填写年份，一个已完成并标为开放数据。开启热力图后取消勾选 `Include undated`，总数和列表均为一，显示 2019–2024 年的溪流水温示例，地图仅剩该处热度。重置后恢复六项，流域表共五行。
3. 390 × 810，首次发现统计面板侧边残留过窄的地图。调整为填满侧栏以外的宽度后，实测面板宽 346 像素。点击 `Open research timeline` 返回地图并展开时间轴。播放期间切到统计面板，返回时播放已暂停。原有站点顶栏在此宽度仍超出可用空间。
4. 编写样式期间开发服务器曾报告缺失样式文件，补齐后恢复。首次相关测试 55 项中有一项查询同时命中两个加载提示。将断言限定为统计面板后，九组定向测试 74 项通过。随后补充同一账户角色变化的用例并运行全套检查。

## 数据与限制

- 测试前后直接查询均为项目 6、用户 1、留言 0、项目草稿 0、仅团队可见的项目 0、协作成员记录 0，测试库连接数均为 3。两次均与访客返回的 6 个项目相符。无测试写入或残留，无需清理。未测试数据库故障恢复，全量测试期间一次采样显示 Node.js 测试进程当时占用 845 MiB，未采集资源峰值、延迟百分位（p50、p95、p99）或生产容量。
- 本地证据位于 `LivingAtlas1-main/backend/.local-postgres/output/playwright/4b-*.png`，包含 `local-heat`、`local-dated`、`mobile-analytics` 和 `selected-basin`。测试和构建结果见本轮命令输出。未验证线上底图、真实多账户切换或生产部署（production deployment）。
- 默认 Render 地址及 `DATABASE_URL` 优先级未改。无需数据库迁移（database migration）。回退时可恢复 4A 前端。旧版无法应用新增的年份与分组条件，回退后使用这类保存搜索需重新核对筛选范围。
