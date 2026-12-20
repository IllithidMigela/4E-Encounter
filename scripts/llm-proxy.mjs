/**
 * 开发服务器内置的 AI 代理（仅 npm run dev 生效）。
 * - 配置保存在工程根目录 flow.llm.json（已加入 .gitignore，不进入存档、不进入版本库）
 * - 前端只请求 /api/llm/*，不直接访问模型服务，避免跨域与 key 暴露在页面代码里
 * - 走 OpenAI 兼容协议：baseURL + apiKey + model，云端与本地（Ollama/LM Studio/vLLM）通用
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const configPath = join(dirname(fileURLToPath(import.meta.url)), "..", "flow.llm.json");
const DEFAULTS = { baseURL: "http://localhost:11434/v1", apiKey: "", model: "" };

export function readLlmConfig() {
  try {
    return { ...DEFAULTS, ...JSON.parse(readFileSync(configPath, "utf8")) };
  } catch {
    return { ...DEFAULTS };
  }
}

function send(res, status, data) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(data));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch (e) { reject(e); }
    });
    req.on("error", reject);
  });
}

export function llmProxy() {
  return {
    name: "fightflow-llm-proxy",
    configureServer(server) {
      server.middlewares.use("/api/llm/config", async (req, res) => {
        try {
          if (req.method === "GET") return send(res, 200, readLlmConfig());
          if (req.method === "POST") {
            const body = await readBody(req);
            const next = { ...readLlmConfig(), ...body };
            writeFileSync(configPath, JSON.stringify(next, null, 2), "utf8");
            return send(res, 200, { ok: true, baseURL: next.baseURL, model: next.model, hasKey: Boolean(next.apiKey) });
          }
          return send(res, 405, { error: "method not allowed" });
        } catch (e) {
          return send(res, 500, { error: String(e?.message ?? e) });
        }
      });

      server.middlewares.use("/api/llm/chat", async (req, res) => {
        if (req.method !== "POST") return send(res, 405, { error: "method not allowed" });
        const cfg = readLlmConfig();
        if (!cfg.baseURL || !cfg.model) return send(res, 400, { error: "尚未配置模型：请填写 baseURL 与 model（本地 Ollama 默认 http://localhost:11434/v1）" });
        try {
          const body = await readBody(req);
          const upstream = await fetch(`${cfg.baseURL.replace(/\/+$/, "")}/chat/completions`, {
            method: "POST",
            headers: { "Content-Type": "application/json", ...(cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {}) },
            body: JSON.stringify({
              model: cfg.model,
              messages: body.messages ?? [],
              temperature: body.temperature ?? 0,
              ...(body.json ? { response_format: { type: "json_object" } } : {}),
            }),
          });
          const text = await upstream.text();
          if (!upstream.ok) return send(res, upstream.status, { error: `模型服务返回 ${upstream.status}：${text.slice(0, 500)}` });
          return send(res, 200, JSON.parse(text));
        } catch (e) {
          return send(res, 502, { error: `无法连接模型服务（${cfg.baseURL}）：${String(e?.message ?? e)}` });
        }
      });
    },
  };
}
