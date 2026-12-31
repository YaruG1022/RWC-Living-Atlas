# 4A 区域搜索与地图标记聚合的本地验证

2026-12-31 在 Windows 的独立工作树（worktree）中执行，基线（baseline）为 `18dd2c3`。功能、测试、说明与更新记录的提交（commits）分别为 `ed07eff`、`14c9f75`、`7dff49b`。本轮仅涉及前端（frontend），未修改服务端授权、数据库结构或默认服务地址。4B、4C 未纳入本轮。

## 环境与范围

- Node.js 22.13.1、Chrome 159.0.8154.113、PostgreSQL 17.6。前端 `http://localhost:3002`，开发环境设置 `REACT_APP_API_URL=http://localhost:8000`。已核对 `LOCAL_TEST_MODE=1`、`127.0.0.1:5433/livingatlas_test` 和实际查询结果。沿用已有本地后端（backend）。
- 浏览器（browser）使用独立无头会话（headless session）。只允许访问本机服务，阻止写入后端，用离线样式驱动实际 Mapbox 地图。流域服务 StreamStats 用合成响应，ArcGIS 图层查询使用测试替身（test double）。未连接外部地图、云存储或生产服务。
- 测试前后均为 6 个项目、1 个用户，留言、草稿、团队项目、协作者记录均为 0。两次数据库连接快照（connection snapshots）均为 3，包含检查连接。完成后 `/allCards` 和 `/getMarkers` 均返回 6 条可见项目记录。未写入测试数据，无新增记录需清理。

## 复现与结果

在 `LivingAtlas1-main/client` 中执行，沿用项目现有依赖（dependencies）。

```powershell
$env:CI='true'
node node_modules/react-scripts/scripts/test.js --watchAll=false --transformIgnorePatterns 'node_modules/(?!axios)/' --runInBand --testMatch '**/src/**/*.test.js' --silent
node --test scripts/export-manual.test.cjs scripts/builtin-layers/data.test.cjs
$env:REACT_APP_API_URL='http://localhost:8000'
$env:GENERATE_SOURCEMAP='false'
$env:CI='false'
$env:BUILD_PATH='../backend/.local-postgres/spatial-final-build'
node node_modules/react-scripts/scripts/build.js
git diff --check 18dd2c3..HEAD
```

| 检查 | 结果 |
| --- | --- |
| Jest 前端回归测试（regression tests） | 首次全量运行时仍在补充用例，62 组 538 项通过。最终版本 62 组 539 项全部通过，耗时 118.197 秒。其中 8 组定向测试 74 项通过，覆盖收起面板和恢复保存搜索。 |
| 手册导出及内置图层（built-in layers） | 10 项通过，含手册内容、示例引用、校验和及边界数据 |
| 区域相交（spatial intersection） | 12 项几何测试，覆盖多点、面、图片范围、接触、交叉、包含、孔洞、相切、跨日期变更线与无效输入。单独合成样本以 20,000 个顶点和 10,201 个格网点核对，3,945 个命中，符合预期 |
| 访问权限（access control） | 核对现有项目、标记及偏好设置的服务端授权。使用测试替身检查保存与恢复，保存边界和筛选条件，忽略旧项目编号及图层属性。重新查询后仅按当前返回的项目编号显示结果。未用真实账户跨设备写入或开展多账户线上验证 |
| 静态检查（static analysis） | 对照基线检查 34 个变更脚本。ESLint 仍报告既有测试代码的 24 项错误，产品代码 0 项错误。警告从 28 项降到 26 项。未新增检查错误 |
| 构建（build） | 两次构建成功。保留已有的未使用变量、依赖项、浏览器兼容数据及 `postcss-calc` 解析尺寸单位的警告。未修改 Render 默认地址或 `DATABASE_URL` 优先级 |

## 浏览器路径与首次失败

1. 1320 × 830，三个合成项目。点击聚合数字核对两个不同项目，放大、关闭和恢复聚合。点击矩形两个对角得到两个项目，输入关键词后剩一个。移除区域保留关键词，清除全部恢复三个。收起面板后可从区域提示重新打开或清除。模拟流域返回后，访客选择 `Find projects in this watershed`，地图与列表均只保留范围内的两个项目。
2. 730 × 782，本机六个项目。首次输入半径时，收起的 Atlas Helper 透明容器拦截点击，7.5 秒超时。改为只让可见把手接收点击，并为窄屏底部留出空间。复测矩形工具入口、精确坐标、20 公里空结果、多边形及切换至流域面板成功。在北纬 46°、西经 120° 将半径调到 220 公里后命中 3 个项目，地图显示 4 个点标记及一个面。多点项目在列表中只计一次。
3. 点击合成项目的标题时，真实详情接口找不到模拟编号，显示不可用，等待详情 7.5 秒超时。改用本机真实记录，缩小地图后点击聚合列表的项目，成功打开并核对详情标题。没有绕过访问控制。
4. 区域绘制组件测试（component tests）首次有 4 项因地图替身对尚未订阅的事件执行移除而报错，修复替身后通过。首轮联合测试 71/72 通过，未打开 `Root` 文件夹导致找不到图层搜索按钮。补齐打开文件夹步骤后 72/72 通过。新增两项后的结果见上表。
5. 开发服务器启动 12 秒后的首次探测被拒绝，等待编译完成后访问成功。自动化截图保留在本机忽略目录 `LivingAtlas1-main/backend/.local-postgres/output/playwright/4a-*.png`，包括 `4a-results.png`、`4a-list.png`、`4a-basin-results.png`。截图未提交。

本轮为单浏览器功能验证，未做负载测试（load testing）。没有延迟百分位数（latency percentiles）、峰值资源占用或生产容量结论。现有接口仍返回完整可见项目数据，大型图层和大规模项目的实际响应时间未测。外部服务若报告只返回部分图层，界面将拒绝据此筛选。回退时按相反顺序撤销本轮提交，无数据库迁移。旧版不识别已保存的区域条件，回退后应避免使用这类搜索，直至恢复对应前端。
