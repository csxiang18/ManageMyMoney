# 红利观察 · ManageMyMoney

一个以 **股息率 DY 为主指标** 的红利 ETF 指数估值网站，首期关注：

| ETF | 基金 | 对应指数 |
| --- | --- | --- |
| 513820 | 汇添富中证港股通高股息投资ETF | 中证港股通高股息投资指数，930914（港元）；另有 930915（人民币） |
| 159307 | 博时中证红利低波动100ETF | 中证红利低波动100指数，930955 |

## 功能

- DY 主指标观察表、PE-TTM / PB-LF 日度历史；两只 ETF 的真实估值快照。
- 基金现金分红：成立以来每次登记日、发放日、每份 / 每 10 份派息、单次分红率与近 12 个月现金分红率，可切换基金和年份。
- 默认易方达长期历史，可切换中证「总股本」与「计算用股本」。不同来源独立计算分位，不混用序列。
- 分位区间可选近 1、3、5、10 年，默认近 10 年，同一浏览器会记住选择。观察表同时列出两只 ETF 各自近 1、3、5、10 年的股息率反向估值分位与判断，表下可展开各区间样本数和日期。顶部选项控制卡片、PE / PB 分位和走势图。走势图的「全部」展开完整历史，估值分位仍使用所选年限。
- 抓取中证官方 XLS 与月度 PDF，按日期去重归档，失败保留最后有效数据并标记状态。
- GitHub Actions 在北京时间工作日 20:30 拉取数据；支持手动执行。GitHub 排队可能延迟，长时间无活动时也可能暂停计划任务。
- 页面显示最近成功更新日期；距离上次成功更新严格超过 24 小时才自动拉取源站，完成后自动刷新数值，无需手动操作。
- Cloudflare Worker 服务端 + R2 持久化归档，支持移动端；长期历史增量更新使用服务端私有 `INDEX_HUB_API_KEY`；中证数据不需授权。

## 数据口径与当前限制

视觉结构与 DY 反向估值思想参考用户提供的[指数估值观察表](https://mp.weixin.qq.com/s/kGnqwSskoAbSL9Dlo9zYSQ)截图。**没有复制截图数值，也没有声称与原作者采用相同数据供应商或计算方法。**

1. 已分段回填易方达指数直通车历史：930914 从 **2016-11-25** 开始，930955 从 **2017-05-26** 开始；首次回填截至 2026-12-01，分别 2,471 / 2,311 日，股息率、PE-TTM、PB-LF 均完整。接口每次最多 500 条，按返回的最早日期继续向前回溯，最后按日期去重。中证日度文件仍只有最近约 20 日，两类数据分别保存。
2. 分位采用中位秩：`(小于当前值的样本数 + 等于当前值的样本数 / 2) / 有效样本数 × 100%`。DY 估值分位为 `100% - DY 原始分位`，PE / PB 为原始分位。页面分位按所选区间内的同源有效样本重新计算，可能与供应商自带分位略有差异。
3. 至少有 120 个有效样本、覆盖 180 个自然日且最新值有效才展示四档判断。此门槛是本站防止短样本误导的实现选择，不来自参考文章。即便过门槛，也只代表实际样本区间，不代表完整十年。
4. 四档：`≤20%` 低估；`(20%,50%]` 合理偏低；`(50%,80%)` 合理偏高；`≥80%` 高估。标签只描述历史位置，不输出买卖建议。
5. 日度文件原始列是 P/E1、P/E2、D/P1、D/P2；不擅自将其改名为第三方的 PE-TTM 或税后股息率。PB 来自官方**月度事实表，计算用股本口径**，不随日度口径选择而改变。
6. 初次抓取时，930914 月度 PB 为 `--`，因此显示缺失；930955 PB 有数值。PB 和 PE / DY 日期可能不同，页面逐项注明。
7. 指数股息率与 ETF 现金分红率分开展示。单次分红率 = 每份现金派息 / 权益登记日未复权收盘价；TTM = 截至所示收盘日、过去 12 个日历月已发放的现金红利 / 该日未复权收盘价。未发放红利不计入，单月金额不直接年化；不等于含价格涨跌的总回报。基金不足一年、分红历史不完整或缺发放日时不展示 TTM 率。
8. 页面调用本站服务端检查更新时间，超过 24 小时自动拉取易方达历史增量以及中证日度和月度数据；更新成功后直接刷新页面，不需要下载任何文件。最近成功更新日期与指数数据日期分开显示：节假日或源站未发布新数据时，检查时间会前进，数据日期保持不变。
9. 打开页面时服务端检查更新时间；页面开启期间每分钟检查一次。超过 24 小时自动更新，失败后的自动重试至少间隔 5 分钟。同一服务进程内并发更新会合并，R2 写入使用条件更新，防止覆盖历史数据。
10. 自动更新是访问触发，并非关闭网站后仍每分钟运行。独立 GitHub Actions 继续每日归档官方数据到仓库，作为源码快照备份。

易方达序列保存于每只基金的 `indexHub` 中，`seriesId=efunds-index-hub-v3`，不拼接到中证 `csi-indicator-v1` 序列。网站保留每个来源的成功更新时间。刷新失败保留历史及成功日期；源站无新交易日时只更新检查时间。发布新回填数据时会与 R2 旧缓存合并，不会覆盖已积累的新数据。

基金分红保存于独立的 `distributions` 中，自动更新沿用超过 24 小时的规则。分红明细查至今天和基金最新公告登记日中较晚的一天，校验详情中的累计次数与累计金额。未来登记日须与该基金最新权益登记日字段 currBonusDt 一致，行情只查至今天。已公告的分红在登记日收盘后计算单次分红率，发放前不计入已发放金额或 TTM。日行情接口限制最近 500 个自然日，不拆段绕过；较早记录保留金额，缺少登记日收盘价则分红率显示「—」。已经核验过的登记日价格在窗口滚动后继续保留。北京时间 15:15 前忽略当天未完成的日 K 线。当前首批记录截至 2026-12-04：513820 共 29 次，159307 共 9 次。两只基金分别有 12 / 4 次早期记录缺少登记日价格。

本地分红导入使用已安装的官方 ETF 查询技能客户端：

```sh
python3 scripts/update_dividends.py
# 复用已查询响应，不再次访问服务：
python3 scripts/update_dividends.py --from-cache /path/to/responses
```

该目录需包含 `detail.json`、`dividends.json`、`price-513820.json`、`price-159307.json` 及真实查询时间与区间的 `metadata.json`。原始响应与凭据不提交到 Git；网页运行时按同一文档协议更新。

## 数据来源

- [易方达指数直通车](https://www.etf.com.cn)：历史股息率、PE-TTM、PB-LF；与中证不同的独立供应商口径。

- [513820 基金管理人产品页](https://www.99fund.com/main/products/pofund/513820/fundinfo.shtml)
- [159307 基金定期报告](https://static.cninfo.com.cn/finalpage/2026-08-31/1225527472.PDF)
- [930914 指数编制方案](https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/indices/detail/files/zh_CN/930914_Index_Methodology_cn.pdf)
- [930955 指数编制方案](https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/indices/detail/files/zh_CN/20231208180204-930955_Index_Methodology_cn.pdf)
- 日度 XLS：`https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/file/autofile/indicator/{code}indicator.xls`
- 月度 PDF：`https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/indices/detail/files/zh_CN/{code}factsheet.pdf`

上游公开文件的格式、可用性和发布频率可能变动。解析器校验字段、指数代码和日期，缺失数值保留为 `null`。

## 本地运行

需要 Node.js 24+。

```sh
npm ci
npm run dev
```

开发服务读取 `INDEX_HUB_API_KEY` 环境变量，或已安装技能的 `~/.config/index-hub/api_key`，不会将凭据发送给浏览器。生产环境应通过托管平台的私有运行时变量配置同名密钥，不要把密钥写入 Git。

打开 `http://127.0.0.1:4173`。必须通过 HTTP 服务打开，直接双击 HTML 文件无法使用服务端更新。开发服务使用 `.local-data/` 保存数据，生产环境使用 R2。

```sh
npm test
npm run build
```

构建产物为 `dist/server/index.js`，是内嵌网页资源的 Worker ESM。`.openai/hosting.json` 声明 R2 绑定 `BUCKET`，由 Sites 托管平台创建。此版本需要后端，不能直接用 GitHub Pages 托管全部功能。

可选 Python 归档工具：

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
npm run data
.venv/bin/python -m unittest discover -s tests -p 'test_*.py'
```

## 长期历史回填

安装并初始化官方 Index Hub v3 的 `index-query` 后运行：

```sh
python3 scripts/update_index_hub.py
# 自定义安装位置：
python3 scripts/update_index_hub.py --client /path/to/index-query/scripts/api_client.py
```

回填工具仅通过已安装的官方客户端请求数据，保存每批响应后本地合并；不把凭据或原始响应提交到仓库。网页服务端以相同文档协议每次增量检查最近一周，跨年缺口按不超过 365 天分段，检测截断、代码和日期异常。上游失败时整批保留旧序列。

## 自动拉取

首次推送 `main` 后，`Update official index valuations` 工作流自动运行；随后按工作日计划执行。仓库需要启用 Actions，并允许工作流写入仓库。若分支保护禁止机器人直接提交，应改成数据专用分支或经审核合入。

网页数据更新通过同源 `/api/valuations` 接口完成，不依赖用户浏览器访问 GitHub，也不把访问令牌放进前端。线上更新完成后写入 R2。浏览器还会在当前站点的 IndexedDB 中保存一份最新快照，再次打开时先展示快照并向服务器核对。浏览器未启用存储时直接读取服务器。仅在线上读取失败且本地没有快照时，才显示发布时的备份并标注来源。开发服务器使用独立的 `.local-data/valuations.json`，线上访问不会改写开发目录或 GitHub 仓库。

## 目录

```text
web/                       网站 HTML / CSS / JS
web/data/valuations.json    真实官方数据与抓取状态
scripts/update_data.py     中证日度估值、月度 PB 抓取与增量归档
scripts/update_index_hub.py 易方达长期历史回填，使用官方技能客户端
scripts/build.mjs          Worker 构建，嵌入网页资源
scripts/dev.mjs            本地服务及文件存储适配
worker/                    在线数据拉取、更新接口、R2 存储
tests/                     分位逻辑、缺失值、故障保留与 PDF 解析测试
.github/workflows/         定时拉取、测试与构建
```
