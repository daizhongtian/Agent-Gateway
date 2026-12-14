# Agent Gateway（简体中文）

Agent Gateway 是面向 AI Coding Agent 的 Windows 桌面网关、调试工具和控制台。

[正式平台](https://platform.agentgatewayplatform.cc/) · [下载](https://github.com/daizhongtian/Agent-Gateway/releases/latest) · [API 契约](docs/openapi.yaml) · [English](README.md)

Agent Gateway 是独立的开源项目，不是 OpenAI 产品，也未得到 OpenAI 的开发、认可或支持。

## 项目简介

V4 在 Windows 上集成 Codex SDK 和 Claude Agent SDK。应用按账号同步模型，让其他程序通过同一个 OpenAI 兼容接口调用。每枚 Gateway Key 绑定一个服务商和模型，可以单独设置累计 Token 上限与有效期。

## 使用场景

- **开发和调试 AI Agent 产品**：通过模拟 OpenAI API 的兼容接口测试 Agent、自动化工具、IDE 插件和内部应用。
- **跨设备和跨应用调用**：让本机程序、其他电脑、手机或内部工具调用 Host 电脑上的 Coding Agent。
- **管理访问权限**：为不同人员或应用创建独立 Gateway Key，并分别限制、设置到期时间或撤销访问。
- **监控用量**：按 Gateway Key 查看调用次数、Token、延迟、状态和模型用量，并可设置累计 Token 上限。
- **降低调用成本**：利用统一订阅降低相比按 Token API 的成本。

### Gateway Key 管理

创建绑定模型的 Gateway Key，并控制模型、推理强度、速度、文件权限、Token 上限和到期时间。

![Model API Key 创建与管理](docs/images/use-cases-model-api-keys.png)

![Gateway Key Token 上限与自动删除设置](docs/images/use-cases-api-key-advanced-settings.png)

## 快速开始

### Windows 桌面端

1. 使用 V4 安装版或便携版。若 [GitHub Releases](https://github.com/daizhongtian/Agent-Gateway/releases/latest) 仍为旧版本，请按下文从 `main` 分支运行。
2. 首次启动默认使用英文。可在确认页或设置中切换为简体中文，程序会记住选择。
3. 打开 **设置向导**，选择 Codex 并通过浏览器登录 ChatGPT，或选择 Claude 并输入 Claude Console API Key。任选一家即可。
4. 选择模型，按提示开启本机 Host，点击 **创建只读密钥**。为每台调用设备分配独立的 Gateway Key。
5. 在 **快速接入** 点击 **检查连接**，核对本机密钥与模型，不消耗 Token。复制地址、模型和密钥，或下载示例。配置文件和示例不含密钥。

**测试对话** 会在确认发送后调用模型并产生实际用量。Claude 暂支持文本和只读项目访问，不支持附件。其他电脑需先开启 **共享 API**，再从那台电脑验证网络连接。

Host 电脑上的应用使用：

```text
base_url = http://127.0.0.1:4310/v1
api_key  = ccc_live_由本程序生成的GatewayKey
```

### 共享 API

打开 **共享 API**，选择范围，再点击对应的启用按钮。桌面共享无需 Docker，同一时间只启用一种共享方式。

| 共享范围 | 调用条件 |
| --- | --- |
| 仅本机（默认） | 使用本机地址。其他电脑无法使用你的 `127.0.0.1`。 |
| 局域网 | 两台设备在同一可互访的私有子网内。选择网卡并启用，复制实际显示的 HTTP 地址。请只在可信网络使用。 |
| Tailscale 私有网络 | 两台设备登录 Tailscale，调用方获准访问此设备。启用 MagicDNS、HTTPS 和 Serve，确保 8443 端口可用。复制应用给出的私有 HTTPS 地址。 |
| 公网或自建中继 | 登录平台后启用共享，等 Relay 验证通过。自建平台在高级设置填写 HTTPS 首页地址，并配置 WSS Relay。部署见 [平台说明](platform/README.md)。 |

共享端保持运行。将 **API 地址** 和为调用方创建的 **Gateway Key** 分开安全传递。另一台 Windows 电脑粘贴 **复制测试命令** 生成的命令，在 PowerShell 提示时输入 Key。确认收到回复，再点击 **停止共享**，验证原地址无法继续调用。共享只开放下方三条模型 API。

重置仪表盘不会重置 Key 的累计额度。最后一个已接受请求可能超过累计上限。模型统计按服务商和模型 ID 汇总，缺少 ID 的旧记录保留原标签。非空的 `temperature`、`top_p` 和单次输出 Token 限制参数会返回 HTTP 400。

## API 示例

安装 OpenAI 官方 Python 客户端，并将其连接到 Agent Gateway：

```python
from openai import OpenAI

client = OpenAI(
    base_url="http://127.0.0.1:4310/v1",
    api_key="ccc_live_...",
)

model = client.models.list().data[0].id
response = client.responses.create(
    model=model,
    input="只回复：连接成功",
)

print(response.output_text)
```

主要兼容接口：

```text
GET  /v1/models
POST /v1/responses
POST /v1/chat/completions
```

支持普通响应、SSE 流式响应、兼容错误、`X-Request-Id`，以及 Codex 的 Base64 PNG、JPEG、WebP 图片输入。任务轮询、取消、项目目录、文件上传和原生任务事件请使用 [OpenAPI 契约](docs/openapi.yaml)中的 `/api/v1/external` API。

## 核心功能

- Windows 桌面任务控制台、实时状态和日志。
- 模型、推理强度、速度、项目和文件权限控制。
- Gateway Key 创建、本地加密恢复、独立用量统计、Token 上限、到期和永久删除。
- OpenAI 兼容的 Responses 与 Chat Completions，包括 SSE 流式响应和图片输入。
- 原生异步任务、附件、取消、SSE 事件和可选 WebSocket 通道。
- 本机 API、局域网、Tailscale Serve 和可选的 Platform Relay。
- 平台账号、可选找回邮箱、持久登录和自动设备配对。
- 使用隔离 Fake AI Provider 和回归基线的性能测试。

## 隐私与安全

`ccc_live_...` Gateway Key 由 Agent Gateway 生成，不是 OpenAI API Key。请将其作为密钥保管；对外共享时应使用独立的最小权限 Key，并设置 Token 上限或到期时间。

Online Host 使用 HTTPS/WSS 保护传输，但它并未对平台运营者实现端到端加密：公网 Edge 或 Relay 可以处理请求正文、附件、流式数据和错误，所选模型 Provider 也会处理提交的内容。公开 Host 前请阅读 [PRIVACY.md](PRIVACY.md) 和 [SECURITY.md](SECURITY.md)。

## 从源码运行

```powershell
npm ci
npm start
```

只运行无界面 HTTP 服务：

```powershell
npm run server
```

独立服务启动时会通过已安装的 Codex 运行时同步模型。配置了 `ANTHROPIC_API_KEY` 时，也会同步该 Key 可用的 Claude 模型。

平台开发需要单独配置 Java、Node.js、PostgreSQL 或 Docker，具体请查看 [platform/README.md](platform/README.md)。

## 文档

- [HTTP API 契约](docs/openapi.yaml)
- [平台与 Relay](platform/README.md)
- [性能测试](performance-tests/README.md)
- [安全说明](SECURITY.md)
- [隐私说明](PRIVACY.md)
- [参与贡献](CONTRIBUTING.md)
- [第三方软件声明](THIRD_PARTY_NOTICES.md)
- [MIT License](LICENSE)
