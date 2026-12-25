# orca-newapi-quota · New API 余额

插件启动时读取 `~/.claude/cc-switch.toml`，在 Orca 底部按站显示钱包余额。每 5 分钟重读文件并查询全部 New API 分组，包括未选中的分组。最多同时显示 8 站，超过时第 8 项改为汇总，悬停查看其余站点（最多 256 字符）。

## 本地安装或升级

需要 Orca 1.4.248 或更高版本，以及 Orca 能从 PATH 启动的 Python 3.11+（Windows 为 `python.exe`，其他平台为 `python3`）。Python 仅使用标准库 `tomllib` 解析 TOML，无需安装第三方包。

- **已经从此目录安装**时，在插件列表对「New API 余额」执行更新，确认版本为 `0.2.0`。也可在 PowerShell 运行 `orca plugin update local.newapi-quota --environment local --json`，从原路径重新复制。仅重启插件仍会运行旧副本。
- **首次安装**时，打开「设置 → 插件 → 安装 → 本地路径」，选择包含 `orca-plugin.json` 的根目录 `E:\workspace\orca-newapi-quota`。

插件 ID 为 `newapi-quota`。在根目录运行 `orca plugin inspect . --json` 可查看权限。插件以 `trusted-worker` 模式运行，具备当前用户的本机权限。仅在确认信任后批准和启用。

## 配置和隐私

每个顶层分组单独配置 HTTPS 地址 `ANTHROPIC_BASE_URL`、管理令牌 `TQM_TOKEN` 和用户编号 `TQM_USER_ID`。可选 `TQM_ACCOUNT_NAME` 用作短显示名，默认用组名。`TQM_PROVIDER` 可省略、留空或设为 `newapi`。其他提供商及没有查额设置的普通分组会跳过。增删站点只需修改 TOML，无需切换当前组。

插件只读这一份文件，不读桌面数据库、Claude 设置或缓存，也不运行 tqm。每组凭据仅用于该组原站的 `GET /api/user/self`，请核对地址和凭据的归属。`GET /api/status` 不带凭据，用于读取显示单位和倍率。插件校验 TLS、拒绝重定向，不调用模型，不保存令牌或原始响应。余额只含钱包，不含套餐，单位不明确时显示原始 `quota`。

## 排查

文件缺失或 TOML 语法错误时，状态栏清除上次的余额并提示原因。修复后下一轮自动重读。单组配置不全、请求超时（10 秒）或响应异常时只标记该站不可用。「认证失败」请核对本组管理令牌和用户编号，「证书异常」请核对域名及站点证书。

在仓库根目录运行 `orca plugin validate . --json`、`orca plugin test . --json` 和 `orca plugin check . --json` 可离线验证。测试使用模拟 TOML 和网络响应，不查询实际站点。
