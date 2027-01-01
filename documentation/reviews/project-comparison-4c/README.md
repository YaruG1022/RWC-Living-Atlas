# 4C 项目对比（Project Comparison）本地验证

2026-12-31。基线（baseline）为合入 4B 后的 `fee670c`。功能、测试、手册与更新记录的提交（commits）分别为 `7a40346`、`1dd3d10`、`27ca583`。

## 范围与环境

- 验证 2 至 4 项研究的并排比较、差异和缺失值、组合保存、编号定位、逗号分隔值（comma-separated values，CSV）下载，以及切换账户与失去权限的处理。选择、表格与下载应保持相同项目顺序。打开表格、切换地图、保存和导出均重新请求当前有权查看的项目。任何一项不可读都应中止操作。
- Windows，Node.js 22.13.1，Chrome 159，PostgreSQL 17.6。前端（frontend）`http://localhost:3003`，后端（backend）`http://localhost:8000`。核对 `LOCAL_TEST_MODE=1`、测试库（test database）`127.0.0.1:5433/livingatlas_test`，直接查询数据库并读取访客 `/allCards`。
- 本地 Playwright 使用独立无头浏览器（headless browser）单次执行各场景。使用实际 Mapbox 渲染及离线底图样式，阻止向外部服务发出请求和对本机后端的写入。只读场景使用六条本机记录。三条合成记录和账户偏好写入均在浏览器内模拟，无真实用户数据写入。

## 命令与结果

在 `LivingAtlas1-main/client` 执行。

```powershell
$env:CI='true'
node ./node_modules/react-scripts/scripts/test.js --watchAll=false --transformIgnorePatterns 'node_modules/(?!axios)/' --testMatch '**/src/**/*.test.js' --silent --maxWorkers=3
node --test scripts/export-manual.test.cjs scripts/builtin-layers/data.test.cjs
$env:REACT_APP_API_URL='http://localhost:8000'
$env:GENERATE_SOURCEMAP='false'
$env:CI='false'
$env:BUILD_PATH='../backend/.local-postgres/comparison-4c-build'
node node_modules/react-scripts/scripts/build.js
git diff --check fee670c..HEAD
```

| 验证 | 结果 |
| --- | --- |
| Jest 回归测试（regression tests） | 70 组 593 项通过，76.837 秒。相比 4B 新增 27 项，含比较数据读取与保存 7 项、表格与下载 6 项、地图 6 项、交互 6 项、账户切换和手册各 1 项 |
| 手册与内置图层（built-in layers） | 10 项通过。另在 Jest 中核对更新弹窗及更新历史两处标题所属日期。团队与草稿补充、区域搜索与标记聚合归入 12 月 25 日，研究时间轴、统计、热力图和项目对比归入 12 月 31 日 |
| 静态检查（static analysis） | 对照 4B 检查 18 个变更脚本，原有测试代码 8 项错误和 13 项警告总数不变，产品代码没有错误。初次定向检查指出测试中嵌套断言、直接访问页面节点及导出规则的控制字符问题，调整后对比模块无新增错误或警告 |
| 优化构建（optimized build） | 成功。保留既有脚本警告与 `postcss-calc` 尺寸单位解析提示 |

## 浏览器检查

1. 730 × 782，用本机示例研究与另一项目进行对比。核查研究期、缺失值、筛选差异、下载文件、项目标题与研究字段。下载不含示例联系邮箱。开启 4B 热力图和时间轴再进入对比地图，普通标记、热力图和时间轴均隐藏。两个项目共显示三个位置，返回后保留差异开关。首次截图显示标题误用了全站灰底，改用白底后复测。
2. 1320 × 830，在同一选择中增加到四项，第五项不能再选。核对四列表头、项目地图及退出后的时间轴和热力图。模拟登录后保存一组，重复保存没有多写一条。保存对象只有组合编号与项目编号数组。退出选择、重新打开、确认移除后，模拟列表为空。
3. 390 × 810，三项模拟研究。横向滚动时字段列固定，邻近位置共用标记并分别显示编号。模拟第二项读取返回 404 后点击导出，产生 0 个下载文件。报告项目不可用，保留两项可用选择。单元测试（unit tests）另覆盖 401、403、响应编号不符、网络错误、切换账户、取消请求、公式前缀及日期变更线。
4. 数据库核对前后均为项目 6、用户 1、项目留言 0、草稿 0、仅团队可见项目 0、协作关系 0、连接数 3。访客查询均为 6 条，无新增记录或清理操作。原始截图保存在忽略目录 `LivingAtlas1-main/backend/.local-postgres/output/playwright/4c-*.png`，其余结果见本轮命令输出。

## 限制与回退

未测真实跨设备并发编辑、线上多账户权限变更和外部底图。一个标签页内的保存和移除依次执行。不同设备同时修改同一账户的组合列表时，较晚一次写入仍可能覆盖先前的改动。未进行负载测试（load test），未采集延迟百分位、资源峰值或生产容量。

未改默认 Render 地址、`DATABASE_URL` 优先级、后端权限或数据库结构。回退到 4B 前端后，现有用户偏好中的 `workspaceComparisons` 会被旧版忽略，其他已保存内容继续使用原有字段。
