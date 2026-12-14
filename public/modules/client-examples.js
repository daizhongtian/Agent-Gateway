// Templates never receive a credential. The caller supplies one at runtime.
export function clientExample(format, baseUrl, model) {
  const url = new URL(baseUrl);
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password ||
      url.search || url.hash || !url.pathname.endsWith("/v1") ||
      !model || /[\r\n\0]/.test(model)) throw new Error("Invalid connection settings.");
  const endpoint = url.href + "/chat/completions";
  const request = { model, messages: [{ role: "user", content: "Reply with OK only." }] };
  const ps = (value) => "'" + value.replaceAll("'", "''") + "'";
  switch (format) {
    case "powershell":
      return {
        file: "agent-gateway.ps1",
        help: "在 PowerShell 运行，按提示粘贴调用密钥。运行示例会产生模型用量。",
        text: [
          "& {",
          '  $key = [System.Net.NetworkCredential]::new("", (Read-Host "Gateway Key" -AsSecureString)).Password',
          `  $body = @{ model = ${ps(model)}; messages = @(@{ role = 'user'; content = 'Reply with OK only.' }) } | ConvertTo-Json -Depth 4`,
          `  $reply = Invoke-RestMethod -Uri ${ps(endpoint)} -Method Post -MaximumRedirection 0 -Headers @{ Authorization = "Bearer $key" } -ContentType 'application/json' -Body $body`,
          "  $reply.choices[0].message.content",
          "}",
        ].join("\r\n"),
      };
    case "python":
      return {
        file: "agent_gateway.py",
        help: "用 Python 3 运行，按提示粘贴调用密钥。无需安装依赖。运行示例会产生模型用量。",
        text: `import getpass
import json
from urllib.request import Request, urlopen

key = getpass.getpass("Gateway Key: ")
body = ${JSON.stringify(request, null, 2)}
request = Request(
    ${JSON.stringify(endpoint)},
    data=json.dumps(body).encode("utf-8"),
    headers={"Content-Type": "application/json"},
)
request.add_unredirected_header("Authorization", "Bearer " + key)
with urlopen(request, timeout=180) as response:
    print(json.load(response)["choices"][0]["message"]["content"])`,
      };
    case "node":
      return {
        file: "agent-gateway.mjs",
        help: "为当前进程设置 AGENT_GATEWAY_KEY，使用 Node.js 18 或更高版本运行。运行示例会产生模型用量。",
        text: `const key = process.env.AGENT_GATEWAY_KEY;
if (!key) throw new Error("Set AGENT_GATEWAY_KEY first.");
const response = await fetch(${JSON.stringify(endpoint)}, {
  method: "POST",
  redirect: "error",
  headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
  body: JSON.stringify(${JSON.stringify(request)}),
});
if (!response.ok) throw new Error("Gateway HTTP " + response.status);
const data = await response.json();
console.log(data.choices[0].message.content);`,
      };
    case "postman": {
      const quote = (value) => "'" + value.replaceAll("'", "'\"'\"'") + "'";
      return {
        file: "agent-gateway-curl.txt",
        help: "在 Postman 的 Import 中粘贴此命令，在本地设置 gateway_key 变量。发送请求会产生模型用量。",
        text: [
          "curl --request POST " + quote(endpoint),
          "--header 'Authorization: Bearer {{gateway_key}}'",
          "--header 'Content-Type: application/json'",
          "--data-raw " + quote(JSON.stringify(request)),
        ].join(" "),
      };
    }
    case "env":
      return {
        file: "agent-gateway.env.example",
        help: "只在目标项目中使用。填入调用密钥，保留原配置备份，不要提交到 Git。",
        text: `OPENAI_BASE_URL=${JSON.stringify(url.href)}
OPENAI_API_KEY=
OPENAI_MODEL=${JSON.stringify(model)}`,
      };
    default:
      return {
        file: "agent-gateway.json",
        help: "在支持 OpenAI 兼容接口的应用中填入以下地址和模型，单独粘贴调用密钥。分享配置文件时请另行传递密钥。",
        text: JSON.stringify({ base_url: url.href, model, api_key: "" }, null, 2),
      };
  }
}
