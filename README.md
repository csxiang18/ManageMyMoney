# 红利观察 · ManageMyMoney

一个以 **股息率 DY 为主指标** 的红利 ETF 指数估值网站，首期关注：

| ETF | 基金 | 对应指数 |
| --- | --- | --- |
| 513820 | 汇添富中证港股通高股息投资ETF | 中证港股通高股息投资指数，930914（港元）；另有 930915（人民币） |
| 159307 | 博时中证红利低波动100ETF | 中证红利低波动100指数，930955 |

## 功能

- DY 主指标观察表、PE 与月度 PB 辅助列；两只 ETF 的真实估值快照。
- 切换中证「总股本」与「计算用股本」口径，分别计算和展示，不混用序列。
- 1 / 3 / 10 年窗口、历史趋势、键盘可操作的逐日查看和站内历史明细；没有文件下载入口。
- 抓取中证官方 XLS 与月度 PDF，按日期去重归档，失败保留最后有效数据并标记状态。
- GitHub Actions 在北京时间工作日 20:30 拉取数据；支持手动执行。GitHub 排队可能延迟，长时间无活动时也可能暂停计划任务。
- 页面集中显示最近成功更新日期和「更新数据」按钮。超过 24 小时自动拉取源站，手动更新完成后自动刷新数值。
- Cloudflare Worker 服务端 + R2 持久化归档，支持移动端；不需要券商账号或行情 API Key。

## 数据口径与当前限制

视觉结构与 DY 反向估值思想参考用户提供的[指数估值观察表](https://mp.weixin.qq.com/s/kGnqwSskoAbSL9Dlo9zYSQ)截图。**没有复制截图数值，也没有声称与原作者采用相同数据供应商或计算方法。**

1. 中证日度估值文件仅提供最近约 **20 个交易日**。本站持续归档，但当前没有完整十年 DY 历史。任何窗口都显示实际覆盖日期。
2. 分位采用中位秩：`(小于当前值的样本数 + 等于当前值的样本数 / 2) / 有效样本数 × 100%`。DY 估值分位为 `100% - DY 原始分位`，PE 为原始分位。
3. 至少有 120 个有效样本、覆盖 180 个自然日且最新值有效才展示四档判断。此门槛是本站防止短样本误导的实现选择，不来自参考文章。即便过门槛，也只代表实际样本区间，不代表完整十年。
4. 四档：`≤20%` 低估；`(20%,50%]` 合理偏低；`(50%,80%)` 合理偏高；`≥80%` 高估。标签只描述历史位置，不输出买卖建议。
5. 日度文件原始列是 P/E1、P/E2、D/P1、D/P2；不擅自将其改名为第三方的 PE-TTM 或税后股息率。PB 来自官方**月度事实表，计算用股本口径**，不随日度口径选择而改变。
6. 初次抓取时，930914 月度 PB 为 `--`，因此显示缺失；930955 PB 有数值。PB 和 PE / DY 日期可能不同，页面逐项注明。
7. 指数股息率不是 ETF 现金分红率。ETF 价格、净值、溢价率不在当前范围。
8. 「更新数据」调用本站服务端，立即拉取中证日度和月度数据；更新成功后直接刷新页面，不需要下载任何文件。最近成功更新日期与指数数据日期分开显示：节假日或源站未发布新数据时，检查时间会前进，数据日期保持不变。
9. 打开页面时服务端检查更新时间；页面开启期间每分钟检查一次。超过 24 小时自动更新，失败后的自动重试至少间隔 5 分钟。手动更新不受该重试间隔限制。同一服务进程内并发更新会合并，R2 写入使用条件更新，防止覆盖历史数据。
10. 自动更新是访问触发，并非关闭网站后仍每分钟运行。独立 GitHub Actions 继续每日归档官方数据到仓库，作为源码快照备份。

要复现截图的完整十年分位，需要另外取得授权且口径一致的长历史数据。后续接入时应建立独立 `seriesId`，不可将理杏仁、Wind 等第三方序列直接拼到当前中证序列上。

## 数据来源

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

## 自动拉取

首次推送 `main` 后，`Update official index valuations` 工作流自动运行；随后按工作日计划执行。仓库需要启用 Actions，并允许工作流写入仓库。若分支保护禁止机器人直接提交，应改成数据专用分支或经审核合入。

网页数据更新通过同源 `/api/valuations` 与 `/api/refresh` 接口完成，不依赖用户浏览器访问 GitHub，也不把访问令牌放进前端。生产历史存储于 R2，不由 GitHub 每日备份覆盖。

## 目录

```text
web/                       网站 HTML / CSS / JS
web/data/valuations.json    真实官方数据与抓取状态
scripts/update_data.py     日度估值、月度 PB 抓取与增量归档
scripts/build.mjs          Worker 构建，嵌入网页资源
scripts/dev.mjs            本地服务及文件存储适配
worker/                    在线数据拉取、更新接口、R2 存储
tests/                     分位逻辑、缺失值、故障保留与 PDF 解析测试
.github/workflows/         定时拉取、测试与构建
```
