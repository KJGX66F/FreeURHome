# FreeURHome · 免费 UR 家宽（Cloudflare 版）

一个 Cloudflare Worker 搞定：CF 边缘当前置，出口走 URnetwork 真家宽 IP。
**不用 GitHub Actions、不用 Fork、不用服务器。** 巡逻探活是 CF 自己的 Cron 定时器。

```
客户端 ──VLESS+WS+TLS──▶ CF Worker（你的域名）
                            ├─ 🚀速度优先：直出（CF 机房 IP，快）
                            ├─ 🔐账号优选：UR 家宽主备切换，账号域名自动走这组
                            └─ 🏠全部家宽：多账号多线，手动选国家
```

多 UR 账号 = 多条家宽线：账号组主备轮换（第一条活的用，死了自动切下一条，出口 IP 稳定，注册账号更稳），全部家宽组手动挑国家。

> 家宽 ≠ 零风控，只是注册账号更稳。不要登录银行、支付和重要账号。
> URnetwork 账号消不掉：一账号一条出口，自己注册、把上游填进配置。

## 准备

1. Cloudflare 账号 + 一个托管在 Cloudflare 的自有域名（`workers.dev` 国内连不上，必须绑自有域名，一个子域名就够，如 `ur.你的域名`）。
2. URnetwork 账号，拿到上游代理主机名（含令牌，视同密码，不要外发、不要截图）。
3. 客户端：Clash Verge（电脑）/ FlClash（安卓），订阅是 Mihomo 格式。

## 手动部署（推荐小白走这条，不用一键按钮）

一键按钮要连 GitHub 授权，网络不好、账号连接老失败就卡死。手动版全程在 Cloudflare 控制台复制粘贴，哪步错看得见。

1. 打开代码链接，全选复制（单文件，16KB）：https://raw.githubusercontent.com/KJGX66F/FreeURHome/main/_worker.copy.js
2. CF 控制台 → **Workers 和 Pages → 创建 → 创建 Worker** → 名字随便起（别带 proxy 等词）→ 部署。
3. 进 Worker → **编辑代码** → 删掉默认全部内容 → 粘贴 → **部署**。
4. 加变量：**设置 → 变量和机密 → 添加**：
   - `ADMIN_TOKEN`：你自己的面板/订阅令牌，设一串长的。**不设面板和订阅直接拒绝访问**（防裸奔）。
   - `UUID`：速度线节点 UUID，自己生成一个。
   - `LINES_JSON`：UR 家宽线，一行 JSON：`{"lines":{"us":{"name":"US-住宅-01","uuid":"自己生成的UUID","ur_host":"你的UR上游主机名","ur_port":443}}}` 多账号多线就在 `lines` 里加键（us/jp/kr…）。上游主机名只存在这里，订阅里不会出现。
5. 绑 KV：**设置 → 绑定 → 添加 → KV 命名空间**，变量名填 `LINES_KV`，新建一个命名空间保存（存巡逻状态，换线不用重部署）。
6. 加巡逻触发器：**设置 → 触发器 → Cron 触发器 → 添加**，填 `*/30 * * * *`（每 30 分钟探活，CF 自己的定时）。
7. 绑域名：**设置 → 域和路由 → 添加 → 自定义域名**，填 `ur.你的域名` 保存，等证书生效。
8. 打开面板 `https://ur.你的域名/panel?token=你的ADMIN_TOKEN`，复制订阅链接（遮挡显示，点眼睛看）导入客户端更新。
9. 验证：🏠全部家宽 选 UR 节点查出口是家宽 IP；日常网页走 🚀速度优先；claude.ai 应自动走 🔐账号优选。

卡住对照：面板 403 = `ADMIN_TOKEN` 没设或 token 写错；订阅没家宽节点 = `LINES_JSON` 格式错或上游抄错；家宽连不上速度组能用 = UR 上游那条出口掉了，换线；域名打不开 = 证书没生效，等几分钟。

## 一键部署（捷径）

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/KJGX66F/FreeURHome)

部署页填 `ADMIN_TOKEN`、`UUID`、`LINES_JSON`，KV 自动创建绑定，Cron 自动带上。部署后绑自定义域名，其余同手动版第 8、9 步。

## 说明与边界

- 只转 TCP，UDP 不通（客户端拒绝 UDP 443 自动回落 TCP）。
- 不做信誉筛选：线路纯净度自己查（IPPure 等），死了靠账号组自动切换 + 面板标红，换线改 `LINES_JSON` 或 KV 里的 `lines`。
- 免费档规则会变，CF 账号有暂停风险，建议用小号部署，Worker 名称避开代理相关词。
- 改源码后单文件复制版要重新打包同步：`npx wrangler deploy --dry-run --outdir /tmp/bundle`，产物覆盖 `_worker.copy.js`。

## 致谢

思路源自 [Jonnyhlkw/free-home-line](https://github.com/Jonnyhlkw/free-home-line)（MIT）：中转入口 + URnetwork 家宽出口 + 三组分流 + 巡逻探活。本项目是独立实现，入口换成 Cloudflare Worker。

## 许可证

MIT
