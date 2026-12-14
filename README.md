# Agent Gateway

Agent Gateway is a Windows desktop gateway, debugging tool, and control console for AI coding agents.

[Platform](https://platform.agentgatewayplatform.cc/) · [Download](https://github.com/daizhongtian/Agent-Gateway/releases/latest) · [API contract](docs/openapi.yaml) · [简体中文](README.zh-CN.md)

Agent Gateway is an independent open-source project. It is not an OpenAI product and is not developed, endorsed, or supported by OpenAI.

## Overview

The V4 desktop app integrates the Codex SDK and Claude Agent SDK. It discovers models for each account and exposes an OpenAI-compatible API. Each Gateway key binds one provider and model, with optional cumulative token and expiration limits.

## Use cases

- **Develop and debug AI-agent products:** test agents, automations, IDE extensions, and internal applications through a simulated OpenAI-compatible API.
- **Call agents across devices and applications:** let local programs, other computers, phones, and internal tools call the coding agent running on the Host computer.
- **Manage access:** create a separate Gateway key for each person or application, then restrict, expire, or revoke it independently.
- **Monitor usage:** track calls, tokens, latency, status, and model usage per Gateway key, with optional cumulative token limits.
- **Lower calling costs:** use a unified provider subscription to reduce costs compared with per-token APIs.

### Gateway key management

Create model-bound Gateway keys and control their model, reasoning effort, speed, file permissions, token limit, and expiration.

![Model API key creation and management](docs/images/use-cases-model-api-keys.png)

![Gateway key token limits and automatic deletion settings](docs/images/use-cases-api-key-advanced-settings.png)

## Quick start

### Windows desktop

1. Use the V4 installer or portable executable. If [GitHub Releases](https://github.com/daizhongtian/Agent-Gateway/releases/latest) still lists an earlier version, run the `main` branch from source as described below.
2. The app starts in English. You can switch to Simplified Chinese on the welcome screen or in Settings. The app remembers your choice.
3. Open **Setup guide**. For Codex, sign in to ChatGPT in your browser. For Claude, enter a Claude Console API key. Choose either provider to start.
4. Choose a model, enable the local Host if prompted and select **Create read-only key**. Use a separate Gateway key for each client.
5. In **Quick connect**, select **Check connection** to verify the local key and model without using tokens. Copy the address, model and key, or download a sample. Files and examples omit your key.

Sending a message in **Test chat** uses model quota. Claude supports text and read-only project access. Attachments are currently unavailable for Claude. For another computer, first enable **Share API**, then test connectivity from that computer.

For applications running on the Host computer:

```text
base_url = http://127.0.0.1:4310/v1
api_key  = ccc_live_GatewayKeyGeneratedByThisApp
```

### Share API

Open **Share API**, choose a scope and enable it. Desktop sharing works without Docker. One sharing mode can be active at a time.

| Scope | Requirements |
| --- | --- |
| This computer only (default) | Use the local address. Other computers cannot use your loopback address. |
| Local network | Use a trusted, mutually reachable private subnet. Select the adapter and copy the displayed HTTP address. |
| Private Tailscale network | Connect both devices to Tailscale. Allow the caller to reach the host, enable MagicDNS, HTTPS and Serve, and keep port 8443 available. Copy the private HTTPS address. |
| Public or self-hosted Relay | Sign in to the platform, enable sharing and wait for verification. For self-hosting, enter the HTTPS platform origin in advanced settings and configure a WSS Relay. See the [platform guide](platform/README.md). |

Keep Agent Gateway running. Send the displayed API address and a dedicated Gateway key securely and separately. On a second Windows computer, paste the copied test command into PowerShell and enter the key when prompted. Verify the response, stop sharing, and check that the original address no longer accepts calls. Sharing exposes only the three model routes below.

Resetting the dashboard preserves each key's lifetime quota. The last accepted request may exceed the cumulative limit. New statistics group by provider and model ID. Historical rows without IDs retain their labels. Non-null `temperature`, `top_p`, and per-request output token limits return HTTP 400.

## API example

Install the official OpenAI Python client and point it at Agent Gateway:

```python
from openai import OpenAI

client = OpenAI(
    base_url="http://127.0.0.1:4310/v1",
    api_key="ccc_live_...",
)

model = client.models.list().data[0].id
response = client.responses.create(
    model=model,
    input="Reply with exactly: connected",
)

print(response.output_text)
```

Main compatibility endpoints:

```text
GET  /v1/models
POST /v1/responses
POST /v1/chat/completions
```

Normal responses, SSE streaming, compatible errors, `X-Request-Id`, and Base64 PNG, JPEG, or WebP image input for Codex are supported. For polling, cancellation, project directories, file uploads, and native task events, use the `/api/v1/external` API documented in the [OpenAPI contract](docs/openapi.yaml).

## Core features

- Windows desktop task console with live status and logs.
- Model, reasoning effort, speed, project, and file-permission controls.
- Gateway key creation, encrypted local recovery, independent usage tracking, token limits, expiration, and permanent deletion.
- OpenAI-compatible Responses and Chat Completions, including SSE streaming, image input, and caller-defined function tools with automatic tool selection.
- Native asynchronous tasks, attachments, cancellation, SSE events, and an optional WebSocket channel.
- Local API, LAN, Tailscale Serve, and optional Platform Relay sharing.
- Platform accounts with optional recovery email, persistent sign-in, and automatic device pairing.
- Performance tests with an isolated Fake AI Provider and regression baselines.

## Privacy and security

`ccc_live_...` Gateway keys are generated by Agent Gateway; they are not OpenAI API keys. Keep them secret, use separate least-privilege keys, and configure token limits or expiration for shared access.

Online Host uses HTTPS/WSS in transit, but it is not end-to-end encrypted against the Platform operator: the public Edge or Relay can process request bodies, attachments, streams, and errors. The selected model provider also processes submitted content. Review [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md) before exposing a Host publicly.

## Run from source

```powershell
npm ci
npm start
```

Run only the headless HTTP service:

```powershell
npm run server
```

At startup the headless service discovers models through the installed Codex
runtime. Set `ANTHROPIC_API_KEY` to discover the Claude models that key can use.

Platform development has separate Java, Node.js, PostgreSQL, and Docker instructions in [platform/README.md](platform/README.md).

## Documentation

- [HTTP API contract](docs/openapi.yaml)
- [Platform and Relay](platform/README.md)
- [Performance tests](performance-tests/README.md)
- [Security](SECURITY.md)
- [Privacy](PRIVACY.md)
- [Contributing](CONTRIBUTING.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)
- [MIT License](LICENSE)
