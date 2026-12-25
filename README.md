# orca-newapi-quota · New API 余额

Orca 桌面端底部按站显示钱包余额，启用时查询一次，之后每 5 分钟重新发现站点并刷新。最多同时显示 8 站，超过时第 8 项汇总其余站点，悬停可查看明细（最多 256 字符）。

## 从本地路径安装

1. 在 Orca 桌面端打开「设置 → 插件 → 安装 → 本地路径」。
2. 选择独立仓库根目录 `E:\workspace\orca-newapi-quota`。打开该目录就能看到 `orca-plugin.json`，无需构建或安装依赖。
3. 核对插件名称「New API 余额」和 ID `newapi-quota`，确认信任后自行批准并启用。插件以 `trusted-worker` 模式运行，可按当前用户权限执行本地 Node 代码，未申请额外 Orca 能力。

需要 Orca 1.4.248 或更高版本，工作进程须支持 Node 内置的 `node:sqlite`。安装前可在仓库根目录运行 `orca plugin inspect . --json` 查看权限。

## 站点和隐私

只读打开 `~/.cc-switch/cc-switch.db`，从每条供应商记录的 `settings_config.env` 读取同一组 tqm 配置。新增站点（包括 ikun）只需在 CC Switch 配好 HTTPS 的 `ANTHROPIC_BASE_URL`、`TQM_USER_ID` 和该站的 `TQM_TOKEN`。可选 `TQM_ACCOUNT_NAME` 为短显示名，默认用供应商名称。`TQM_PROVIDER` 留空或设为 `newapi`。请核对每组地址和凭据的归属，勿把令牌放进显示名、源码或命令行。

本机 tqm 仅支持单组环境变量，刷新会写缓存，因此插件复用它的认证方式。只向各站发 GET 请求，`/api/user/self` 携带该站的管理令牌与用户 ID，`/api/status` 不带凭据。禁止重定向，不调用模型、不保存响应或凭据。余额只含钱包，不含订阅。按站点声明的单位和倍率显示，无法确认时显示原始 `quota`。

「认证失败」请核对该站管理令牌和用户 ID。「证书异常」请核对域名及站点证书。「不可用」表示配置、网络或响应异常，10 秒超时，下一轮自动重试。

离线验证可在本目录运行 `orca plugin validate . --json`、`orca plugin test . --json` 和 `orca plugin check . --json`。测试使用内存数据库和模拟请求。
