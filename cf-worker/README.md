# Kobo 兼容接口 Cloudflare Worker

此 Worker 为已完成官方激活的 Kobo 提供联网检测、升级检查和同步辅助接口。真实书库、
封面、下载和阅读进度同步由 Komga 处理。Worker 的 OIDC 和初始化响应使用请求域名
生成 HTTPS 地址。

> [!CAUTION]
> `malpha.cc` 模板与 Worker 端点均为实验性方案。修改固件二进制可能导致设备变砖或丢失数据。
> 尝试前请完成完整备份，并确认有适用于设备型号的救砖方法和原厂固件恢复能力。
> [libnickel 模板](libnickel.malpha.cc.yaml)默认禁用。

## 自托管

1. 在此目录将 `wrangler.jsonc.example` 复制为 `wrangler.jsonc`。取消注释 `routes`，
   将示例主机名替换为自己管理的 Cloudflare 区域内的主机名，保留 `custom_domain: true`。
   通过 Wrangler 部署（`npx wrangler deploy`），Cloudflare 会为自定义域名创建 DNS 记录并签发证书。
   [Cloudflare 自定义域名](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
2. 将 Komga 反向代理中 Kobo 辅助接口的目标改为 Worker 的兼容域名。若使用自己的域名
   制作固件补丁，重新检查每组 `Find` 和 `Replace` 的 UTF‑8 字节数。示例映射见
   [根目录指南](../README.md#13-cloudflare-workers-托管方式与-malphacc-公共兼容域名)。

## Cloudflare 边缘设置

- 在 **SSL/TLS → Edge Certificates** 将 **Always Use HTTPS** 设为 **Off**。
  `http://<兼容域名>/buildinfo.xml` 和 `/buildinf.xml` 必须在 HTTP 80 直接返回 XML 和
  `200`。如其他主机名仍需要跳转，创建 **Single Redirect**，匹配 HTTP 请求并排除所有
  Kobo 兼容主机名。将动态目标设为 `concat("https://", http.host, http.request.uri.path)`，
  并启用保留查询字符串。 [Cloudflare HTTPS 设置](https://developers.cloudflare.com/ssl/edge-certificates/additional-options/always-use-https/)
- 将 **Minimum TLS Version** 设为 **1.2**。 [Cloudflare 最低 TLS 版本](https://developers.cloudflare.com/ssl/edge-certificates/additional-options/minimum-tls/)
- 创建只匹配 Kobo 兼容主机名的 **Configuration Rule**，关闭 **Browser Integrity Check**
  和 **Automatic HTTPS Rewrites**。 [Cloudflare 配置规则选项](https://developers.cloudflare.com/rules/configuration-rules/settings/)

## 本地验证

在 `cf-worker/` 下使用 Node.js 运行测试，再使用 Wrangler 启动本地 Worker。若尚未复制配置，
先将 `wrangler.jsonc.example` 复制为 `wrangler.jsonc`。

```sh
npm test
npx wrangler dev --port 8787
```

在另一个终端检查 HTTP 返回、缓存和兼容接口头部。

```sh
curl -i http://localhost:8787/buildinfo.xml
curl -i http://localhost:8787/buildinf.xml
curl -I http://localhost:8787/version
curl -i http://localhost:8787/.well-known/openid-configuration
curl -i http://localhost:8787/v1/initialization
curl -i http://localhost:8787/v1/library/sync
curl -i http://localhost:8787/1.0/UpgradeCheck/a/b/c/d/e
```

部署后，用自己的自定义域名复查 HTTP 80 和 HTTPS 443。两个 XML 路径在两种协议下
均应直接返回 `200`，且没有 `Location` 响应头。
