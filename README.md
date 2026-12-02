# Kobo 通过 Komga 同步，并避免同步阶段访问 Kobo 官方服务

> 本文是一次针对特定 Kobo 固件的实验记录和部署模板，不是 Kobo 或 Komga
> 官方文档。固件升级后，URL、返回格式和二进制字符串都可能变化，升级前应重新
> 检查并重新制作补丁。

## 快速部署流程

下面是整个方案的简要实施顺序。首次部署时建议先通读全文，再按照此流程操作。

1. **完成 Kobo 官方首次激活**
   - 让 Kobo 连接能够访问官方服务的网络；
   - 完成官方账号登录并确认书城功能可用；
   - 本方案不负责模拟首次激活和真实账号登录。

2. **备份设备和服务器配置**
   - 备份 `.kobo/Kobo/Kobo eReader.conf`；
   - 备份原始 `libnickel.so.1.0.0` 和 Kobo 数据库；
   - 备份现有 Nginx 配置；
   - 妥善保存 Komga API Key。

3. **准备域名、DNS 和 TLS 证书**
   - 为 Komga 反向代理准备 `komga.example.com`；
   - 为 Kobo 兼容服务器准备 `e.example.com`；
   - 根据固件补丁需要，同时准备
     `eeeeeeeeee.example.com` 和 `eeeeeeeeeee.example.com`；
   - 将这些域名解析到相应服务器，并配置 Kobo 能够信任的 TLS 证书。

4. **部署 Komga 反向代理**
   - 以 `nginx_komga.conf` 为模板；
   - 修改监听端口、域名、证书路径和 Komga 内网上游地址；
   - 保留 `Accept-Encoding ""`、`sub_filter_once off` 和域名替换规则；
   - 确认 Komga 初始化响应中的 Kobo 官方地址被改写到
     `e.example.com`。

5. **部署 Kobo 兼容服务器**
   - 以 `nginx_kobo.conf` 和 `nginx_kobo_locations.inc` 为模板；
   - 同时监听 HTTP 80 和 HTTPS 443；
   - 修改域名、证书路径和 `include` 路径；
   - 执行 `nginx -t`，确认无误后重新加载 Nginx。

6. **修改 Kobo 的 Komga API Endpoint**
   - 编辑 `.kobo/Kobo/Kobo eReader.conf`；
   - 将 `api_endpoint` 指向：

     ```ini
     api_endpoint=https://komga.example.com:2443/kobo/<KOMGA_API_KEY>
     ```

   - 不要公开或记录真实的 `<KOMGA_API_KEY>`。

7. **制作并安装固件补丁**
   - 使用与当前 Kobo 固件完全匹配的 `libnickel.so.1.0.0`；
   - 以 `libnickel.so.1.0.0.yaml` 为模板，将写死的联网检测和升级检查
     URL 改写到自建兼容服务器；
   - 确认每一组 `Find` 和 `Replace` 的字节长度完全一致；
   - 使用 kobopatch 生成补丁包并安装，然后重启 Kobo。

8. **验证服务器响应**
   - 检查 `/buildinf.xml` 和 `/buildinfo.xml` 是否返回合法 XML；
   - 检查 `/version`、`UpgradeCheck` 和 OAuth/OIDC 接口是否返回合法 JSON；
   - 检查 Komga 的 `/v1/initialization` 响应是否完成域名替换；
   - 确认封面、下载和书库同步 URL 仍然指向 Komga，而不是兼容服务器。

9. **在 Kobo 上执行同步并检查日志**
   - 点击“立即同步”；
   - 确认真实图书同步请求到达
     `/kobo/<KOMGA_API_KEY>/v1/library/sync`；
   - 如果出现“无法联网”，优先检查联网检测、DNS、HTTP 80、TLS 和
     `UpgradeCheck`；
   - 如果弹出登录页面，优先检查 OIDC discovery、OAuth token 响应和设备原有
     登录信息。

> 最重要的边界是：**Komga 负责真实的书库同步；`e.example.com` 只负责
> Kobo 官方辅助接口的兼容/no-op 响应。**不要把真正的 Komga
> `/kobo/<KOMGA_API_KEY>/...` 请求转发到兼容服务器。

## 1. 目标

这套方案实现以下目标：

1. Kobo 已经完成官方首次激活和账号登录；
2. Kobo 的图书同步接口指向自建 Komga；
3. Komga 返回给 Kobo 的官方服务地址由 Nginx 改写到自建兼容服务器；
4. 固件中少量写死的 Kobo URL 通过 kobopatch 改写；
5. 自建兼容服务器为联网检测、升级检测、OAuth/OIDC 和若干非核心接口返回
   Kobo 能接受的最小响应；
6. 真正的书库、元数据、封面、下载和阅读进度同步仍由 Komga 负责。

该方案的重点不是完整复刻 Kobo 商店，而是让已经登录的设备在日常同步 Komga
内容时，不因为无法访问官方辅助接口而报“无法联网”或弹出登录页面。

## 2. 重要前提

### 2.1 必须先完成一次官方激活

设备首次开机时，应连接能够正常访问 Kobo 官方服务的网络，并完成官方账号登录。

部分较新的 Kobo 固件在首次联网时会检查官方服务。如果首次激活阶段无法完成，
设备可能进入仅支持本地阅读的简化模式。该模式下，自定义 `api_endpoint` 可能
无法正常工作。

本方案：

- 不模拟首次激活；
- 不模拟真实 Kobo 登录；
- 不创建真实 Kobo 账号；
- 只为已经登录的设备提供同步阶段所需的兼容响应。

### 2.2 先备份

开始前至少备份：

- `.kobo/Kobo/Kobo eReader.conf`；
- 原始 `libnickel.so.1.0.0`；
- 当前 Kobo 数据库；
- Nginx 配置；
- Komga API Key。

错误的 `libnickel` 补丁可能导致设备无法进入正常界面。应预先准备恢复方式。

## 3. 示例地址和占位符

公开版使用以下保留地址，不包含真实部署信息：

| 用途 | 文档中的示例 |
| --- | --- |
| Komga 对外地址 | `https://komga.example.com:2443` |
| Kobo 兼容服务器 | `https://e.example.com` |
| 固件补丁兼容别名 1 | `eeeeeeeeee.example.com` |
| 固件补丁兼容别名 2 | `eeeeeeeeeee.example.com` |
| Komga 内网上游 | `http://192.0.2.10:25600` |
| Komga API Key | `<KOMGA_API_KEY>` |

`example.com` 和 `192.0.2.0/24` 是文档示例用途，不能直接作为实际部署地址。

部署时必须同时修改：

1. DNS；
2. TLS 证书；
3. `libnickel.so.1.0.0.yaml`；
4. `nginx_komga.conf`；
5. `nginx_kobo.conf`；
6. Kobo 设备上的 `api_endpoint`。

所有配置中的目标域名必须完全一致。

## 4. 总体架构

```text
Kobo
 ├─ Komga 核心同步
 │    └─ https://komga.example.com:2443/kobo/<KOMGA_API_KEY>/...
 │         └─ Nginx
 │              └─ http://192.0.2.10:25600
 │
 └─ Kobo 辅助服务兼容响应
      ├─ http://e.example.com/buildinf.xml
      ├─ https://e.example.com/00001.0/UpgradeCheck/...
      ├─ https://e.example.com/.well-known/openid-configuration
      ├─ https://e.example.com/oauth/token
      └─ 其他被改写到 e.example.com 的非核心接口
```

其中：

- Komga 反向代理负责转发真实 Komga 请求；
- `sub_filter` 负责改写 Komga 初始化 JSON 中仍然指向 Kobo 官方服务的 URL；
- Kobo 兼容服务器为这些被改写的 URL 返回符合固件解析要求的最小响应；
- kobopatch 负责改写 `libnickel` 中不能通过 Komga 初始化响应改变的写死 URL。

## 5. Kobo 同步过程中的 URL 分类

### 5.1 固件中写死、需要二进制补丁的 URL

在本次研究的固件中，至少发现以下字符串：

```text
http://www.kobo.com/buildinfo.xml
http://api.ereaderupgrade.com
http://api.ereaderupgrades.com
https://api.ereaderupgrade.com
https://api.ereaderupgrades.com
https://api.kobobooks.com/1.0/UpgradeCheck/%1/%2/%3/%4/%5
```

这些 URL 不依赖 Komga 初始化响应，因此仅修改 Komga 的返回值并不能覆盖它们。
需要在当前固件对应的 `libnickel.so.1.0.0` 上使用 kobopatch。

公开版补丁将它们改写为：

```text
http://e.example.com/buildinf.xml
http://eeeeeeeeee.example.com
http://eeeeeeeeeee.example.com
https://eeeeeeeeee.example.com
https://eeeeeeeeeee.example.com
https://e.example.com/00001.0/UpgradeCheck/%1/%2/%3/%4/%5
```

#### 为什么出现 `buildinf.xml` 和 `00001.0`

kobopatch 的 `FindReplaceString` 是原地替换，替换前后的字节数必须完全相等。

- `buildinfo.xml` 被缩短为 `buildinf.xml`；
- `1.0` 前增加了四个 `0`；
- 两个升级域名使用不同长度的子域名。

这些变化没有业务含义，只是用于补齐字符串长度。Nginx 必须监听补丁中最终写入的
准确路径。

#### 等长检查

使用自己的域名时，不要只做普通文本替换。应逐项检查：

```bash
python3 - <<'PY'
pairs = [
    ("原字符串", "替换字符串"),
]
for old, new in pairs:
    print(len(old), len(new), old, new)
    assert len(old) == len(new)
PY
```

公开模板使用 `example.com`，是因为它与原部署中使用的基础域名长度一致，模板内的
每一组替换仍然保持等长。换成其他长度的域名后，需要重新设计子域名或路径填充。

### 5.2 通过 Komga 初始化响应下发的 URL

Kobo 请求 Komga 的初始化接口后，会获得一个包含 `Resources` 的 JSON。里面可能
包含以下服务地址：

- `storeapi.kobo.com`；
- `oauth.kobo.com`；
- `auth.kobo.com`；
- `auth.kobobooks.com`；
- `authorize.kobo.com`；
- `readingservices.kobo.com`；
- `discovery.kobobooks.com`；
- `ereaderfiles.kobo.com`；
- `cdn.kobo.com`；
- `purchasing.kobo.com`；
- `api.kobobooks.com`；
- 图片、网页认证、社交授权和其他 Kobo/Rakuten 相关地址。

这些 URL 不需要写入 `libnickel` 补丁。可以在 Komga 反向代理中使用
`sub_filter`，把初始化响应正文中的域名改写为自建兼容服务器。

需要特别注意：

1. 上游响应必须是未压缩正文，否则 `sub_filter` 不能可靠工作；
2. 使用 `proxy_set_header Accept-Encoding "";` 要求 Komga 不返回 gzip/br；
3. 使用 `sub_filter_once off;` 替换同一个响应中的全部匹配项；
4. `sub_filter_types` 至少包含 `application/json`；
5. 不要裸替换 `kobo.com`，否则可能误伤 `oauth.kobo.com`、
   `storeapi.kobo.com` 等更长域名；
6. `auth.kobo.com` 是 `oauth.kobo.com` 的子串，替换顺序和匹配形式必须谨慎。

### 5.3 真正由 Komga 处理的 URL

Kobo 设备配置中的 `api_endpoint` 指向：

```text
https://komga.example.com:2443/kobo/<KOMGA_API_KEY>
```

设备对该 API 根地址发出的请求由 Komga 处理，典型路径包括：

```text
/kobo/<KOMGA_API_KEY>/v1/initialization
/kobo/<KOMGA_API_KEY>/v1/library/sync
/kobo/<KOMGA_API_KEY>/v1/auth/device
/kobo/<KOMGA_API_KEY>/v1/books/<BOOK_ID>/thumbnail/...
/kobo/<KOMGA_API_KEY>/v1/books/<BOOK_ID>/file/...
```

真正的 Komga 书库同步不应被代理到兼容服务器。兼容服务器上的
`/v1/library/sync` 只是针对意外落到该主机的请求返回空数组，避免 Kobo 因
HTML、404 或格式错误中止整个同步流程。

## 6. 各兼容接口的作用和返回要求

### 6.1 `buildinfo.xml`

固件会使用：

```text
http://www.kobo.com/buildinfo.xml
```

进行联网或服务可达性判断。补丁将它改写为：

```text
http://e.example.com/buildinf.xml
```

兼容服务器应返回：

- HTTP `200`；
- XML Content-Type；
- 格式正确、可解析的 XML；
- 根节点为 `BuildInfo`。

建议同时提供：

```text
/buildinf.xml
/buildinfo.xml
```

前者匹配等长补丁后的路径，后者用于兼容未补丁成功、其他固件版本或测试工具。

这里的响应不是 Komga 图书数据，也不是固件下载地址。它主要用于避免设备把当前
网络判定为不可用。不要返回登录 HTML、Nginx 默认页或 30x 跳转链。

### 6.2 `/version`

返回一个最小 JSON：

```json
{"version":"1"}
```

响应要求：

- HTTP `200`；
- `Content-Type: application/json`；
- 正文是合法 JSON。

### 6.3 `UpgradeCheck`

补丁后的路径形如：

```text
/00001.0/UpgradeCheck/<参数 1>/<参数 2>/<参数 3>/<参数 4>/<参数 5>
```

如果目标是禁用官方固件升级，可返回：

```json
{
  "UpgradeType": 0,
  "UpgradeURL": "",
  "ReleaseNoteURL": "",
  "Data": ""
}
```

其中 `UpgradeType: 0` 表示没有可用升级。不要返回空正文、HTML 或 XML。

### 6.4 OAuth/OIDC

Komga 初始化响应中可能包含：

```text
https://oauth.kobo.com
```

改写后，固件可能访问：

```text
https://e.example.com/.well-known/openid-configuration
```

这种访问通常不是每次同步都会出现。设备可能缓存 OAuth 元数据或访问令牌，所以：

- 短时间内连续同步，可能只有第一次访问；
- 经过较长时间、缓存失效或令牌过期后，可能再次访问；
- 如果 discovery 或 token 接口返回 404、HTML 或无法解析的 JSON，设备可能弹出
  登录页面或把同步失败表现为网络问题。

兼容服务器提供：

```text
/.well-known/openid-configuration
/oauth/authorize
/oauth/token
/oauth/userinfo
```

其中 token 响应字段使用固件解析器需要的小写名称：

```json
{
  "access_token": "dummy-kobo-access-token",
  "refresh_token": "dummy-kobo-refresh-token",
  "expires_in": 31536000,
  "token_type": "Bearer"
}
```

这只是维持已经登录设备的本地流程，不是真实登录实现。

### 6.5 被改写的 Store API

被改写到兼容服务器的 Store API 需要按接口类型返回合法 JSON：

- 集合类接口：`[]`；
- 对象类接口：`{}`；
- 成功状态接口：`{"Result":"Success"}`；
- 阅读状态写入：包含 `RequestResult` 和 `UpdateResults`；
- 同步接口：HTTP `200`、`x-kobo-synctoken` 响应头和 `[]`；
- 初始化接口：合法 `Resources` 对象和 `x-kobo-apitoken` 响应头。

这些返回值的作用是“空操作兼容”，不是复刻 Kobo 商店。

## 7. 部署步骤

### 7.1 准备 DNS 和证书

至少准备：

```text
komga.example.com
e.example.com
eeeeeeeeee.example.com
eeeeeeeeeee.example.com
```

后三个名称可使用包含相应 SAN 的证书，或使用能够覆盖一级子域名的通配符证书。

设备必须信任签发这些证书的 CA。不要对 Kobo 使用只有服务器自己信任的自签名
证书，除非你已经把相应根证书正确安装到设备。

### 7.2 配置 Komga 反向代理

复制本目录中的：

```text
nginx_komga.conf
```

修改：

- `listen` 端口；
- `server_name`；
- 证书路径；
- `proxy_pass` 内网地址；
- 所有 `e.example.com`；
- 日志位置。

如果 Komga 对外使用非标准 HTTPS 端口，必须让以下信息保持一致：

- Kobo 的 `api_endpoint`；
- Nginx 的监听端口；
- `Host`、`X-Forwarded-Host` 和 `X-Forwarded-Port`；
- Komga 生成的封面、下载等绝对 URL。

### 7.3 配置 Kobo 兼容服务器

复制：

```text
nginx_kobo.conf
nginx_kobo_locations.inc
```

将 `nginx_kobo_locations.inc` 放到配置中 `include` 指定的位置，修改域名和证书
路径，然后执行：

```bash
nginx -t
systemctl reload nginx
```

### 7.4 修改 Kobo API Endpoint

连接 Kobo USB 存储，编辑：

```text
.kobo/Kobo/Kobo eReader.conf
```

在对应的服务配置段中，把 `api_endpoint` 设置为：

```ini
api_endpoint=https://komga.example.com:2443/kobo/<KOMGA_API_KEY>
```

不同固件或已有配置的节名可能不同。不要删除设备自动生成的其他账号信息。

API Key 是认证凭据，不应提交到 Git、截图、论坛帖子或公开日志中。

### 7.5 制作并安装 libnickel 补丁

1. 使用与设备固件版本完全匹配的 KoboRoot/Kobo 固件文件；
2. 把公开模板中的示例域名替换为自己的域名；
3. 检查所有 `Find`/`Replace` 字符串等长；
4. 使用 kobopatch 生成补丁包；
5. 按 kobopatch 的正常流程安装；
6. 重启 Kobo。

不要把一个固件版本生成的 `libnickel` 补丁直接用于另一个版本。

## 8. 验证方法

### 8.1 在服务器上验证响应

```bash
curl -i http://e.example.com/buildinf.xml
curl -i http://e.example.com/buildinfo.xml
curl -i https://e.example.com/version
curl -i https://e.example.com/.well-known/openid-configuration
curl -i https://e.example.com/oauth/token
curl -i "https://e.example.com/00001.0/UpgradeCheck/a/b/c/d/e"
```

重点检查：

- 状态码；
- Content-Type；
- JSON/XML 是否可解析；
- 是否出现 Nginx 默认 HTML；
- 是否发生意外 301/302；
- TLS 证书链和域名是否正确。

### 8.2 验证 Komga 初始化响应是否完成替换

使用一个临时 API Key 测试，并避免把命令历史或输出公开：

```bash
curl --compressed -i \
  "https://komga.example.com:2443/kobo/<KOMGA_API_KEY>/v1/initialization"
```

检查：

1. 响应状态为 `200`；
2. 有 `x-kobo-apitoken`；
3. 正文为合法 JSON；
4. 应替换的官方域名已改为兼容服务器；
5. Komga 的封面和下载 URL 仍指向 Komga 反向代理；
6. URL 中包含正确的外部端口；
7. 没有压缩正文导致的乱码或未替换内容。

### 8.3 查看日志

建议为两个虚拟主机设置独立日志，并观察一次完整同步中的请求顺序。

由于 Komga API Key 位于 URL 路径中，默认的 `$request` 和 `$request_uri`
会把 API Key 写入 access log。公开日志前必须脱敏。

可进一步使用 Nginx `map` 生成脱敏 URI，或仅在排障期间开启详细日志。

## 9. 常见故障

### 9.1 Kobo 提示无法联网

优先检查：

- `buildinf.xml` 是否返回 `200` 和合法 XML；
- DNS 是否解析到正确服务器；
- HTTP 80 和 HTTPS 443 是否都可达；
- 证书是否被设备信任；
- `UpgradeCheck` 是否返回 JSON；
- 是否有接口返回了 Nginx 默认 HTML。

### 9.2 Kobo 弹出登录页面

优先检查：

- `oauth.kobo.com` 是否已经在初始化响应中改写；
- `/.well-known/openid-configuration` 是否返回合法 JSON；
- `authorization_endpoint`、`token_endpoint` 是否指向自建服务器；
- `/oauth/token` 字段名是否为小写；
- `/oauth/authorize` 是否原样带回 `state`；
- 设备原有登录信息是否被误删。

### 9.3 能连接，但没有同步 Komga 图书

优先检查：

- `api_endpoint` 是否包含正确 Komga API Key；
- Kobo 实际请求是否到达 `/kobo/<API_KEY>/v1/library/sync`；
- 是否错误地把真正的 Komga 同步请求发送到了兼容服务器的
  `/v1/library/sync`；
- Komga 初始化返回的封面和下载 URL 是否带有正确域名、协议和端口；
- `X-Forwarded-*` 请求头是否正确；
- Komga 是否返回了压缩响应，导致 `sub_filter` 没有生效。

### 9.4 第一次同步失败，紧接着重试又正常

可能是周期性的 OAuth/OIDC discovery 或 token 刷新失败。短时间内再次同步时，
设备使用缓存，所以不再访问该接口。这种情况下应对照兼容服务器日志检查：

```text
/.well-known/openid-configuration
/oauth/authorize
/oauth/token
/oauth/userinfo
```

### 9.5 替换后出现类似 `oe.example.com` 的错误域名

通常是因为先对 `auth.kobo.com` 做了裸字符串替换，而该字符串同时出现在
`oauth.kobo.com` 中。

应：

- 先替换完整的 `oauth.kobo.com`；
- 对 `auth.kobo.com` 使用带协议、`//` 或 JSON 引号边界的匹配；
- 不要使用没有边界的泛化替换。

## 10. 安全注意事项

1. Komga API Key 位于 URL 中，等同于密码；
2. 不要公开包含完整请求 URI 的 Nginx access log；
3. 不要公开真实域名、家庭公网 IP、内网 IP、端口映射和证书私钥路径；
4. 兼容服务器的静态 token 只是无权限占位符，不应被其他业务信任；
5. 建议通过防火墙只允许必要来源访问兼容服务器；
6. 不要把兼容服务器当作真实 OAuth 服务；
7. 不要在兼容服务器上存放 Kobo 账号密码；
8. 固件升级后重新审计 URL 和解析格式；
9. 修改设备文件和二进制文件存在变砖风险，操作责任由部署者承担。

## 11. 文件说明

```text
公开版/
├── README.md
├── libnickel.so.1.0.0.yaml
├── nginx_komga.conf
├── nginx_kobo.conf
├── nginx_kobo_locations.inc
└── cf-worker/
```

- `libnickel.so.1.0.0.yaml`：固件写死 URL 的等长替换模板；
- `nginx_komga.conf`：Komga 反向代理及初始化响应 URL 改写；
- `nginx_kobo.conf`：HTTP/HTTPS 虚拟主机；
- `nginx_kobo_locations.inc`：Kobo 兼容接口的最小响应。
- [`cf-worker/`](cf-worker/README.md) 包含 Cloudflare Worker、部署配置示例、等长固件补丁模板和测试。

## 12. 适用范围

本方案是根据一次具体固件和一次实际部署验证得到的。以下变化都可能要求重新分析：

- Kobo 固件版本；
- Kobo 设备型号；
- Komga 版本；
- Komga Kobo API 实现；
- Kobo 初始化 JSON；
- OAuth/OIDC 行为；
- Nginx 版本和模块；
- TLS 支持情况。

发布或复用时，建议把“已在某一具体环境验证”与“对所有 Kobo 固件都适用”明确
区分开来。

## 13. Cloudflare Workers 托管方式与 `malpha.cc` 公共兼容域名

> [!CAUTION]
> `malpha.cc` 补丁模板和 Cloudflare Worker 端点处于实验阶段。修改固件二进制可能导致
> Kobo 变砖或数据丢失。尝试前必须完成完整备份，并确认掌握设备型号对应的救砖方法，
> 能够恢复原厂固件和设备数据。

Cloudflare Worker 可托管联网检测、升级检查、OAuth/OIDC 和同步辅助接口。Komga 继续
负责书库同步、封面、下载和阅读进度。自托管步骤、Cloudflare 设置与本地验证命令见
[Worker 部署指南](cf-worker/README.md)。

公共兼容域名为 `kb.malpha.cc`、`koboapi.malpha.cc`、`kobo-upgrade.malpha.cc` 和
`kobo-upgrades.malpha.cc`。[malpha.cc 固件补丁模板](cf-worker/libnickel.malpha.cc.yaml)
默认设置为 `Enabled: no`。下表中的六组替换只改主机名，保留协议、路径和参数占位符。
请在与设备匹配的原厂固件中核对原字符串，再核对每组替换的 UTF‑8 字节数。

| 原字符串 | 替换字符串 | 两侧字节数 |
| --- | --- | ---: |
| `http://www.kobo.com/buildinfo.xml` | `http://kb.malpha.cc/buildinfo.xml` | 33 |
| `http://api.ereaderupgrade.com` | `http://kobo-upgrade.malpha.cc` | 29 |
| `http://api.ereaderupgrades.com` | `http://kobo-upgrades.malpha.cc` | 30 |
| `https://api.ereaderupgrade.com` | `https://kobo-upgrade.malpha.cc` | 30 |
| `https://api.ereaderupgrades.com` | `https://kobo-upgrades.malpha.cc` | 31 |
| `https://api.kobobooks.com/1.0/UpgradeCheck/%1/%2/%3/%4/%5` | `https://koboapi.malpha.cc/1.0/UpgradeCheck/%1/%2/%3/%4/%5` | 57 |

**Cloudflare 必须保留 HTTP 80。** 在区域设置中关闭 **Always Use HTTPS**，确保
`http://kb.malpha.cc/buildinfo.xml` 或自托管域名上的对应路径直接返回 `200` 和 XML。
为其他主机名配置 **Single Redirect** 时，排除所有 Kobo 兼容域名。
