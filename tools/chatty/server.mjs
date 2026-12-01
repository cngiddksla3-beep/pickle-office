import { createServer } from "node:http";
import { readFile } from "node:fs/promises";

const port = Number(process.env.PICKLE_CHATTY_PORT || 8765);
const host = "localhost:" + port;
const origin = "http://" + host;
const key = process.env.OPENAI_API_KEY;
const model = process.env.OPENAI_MODEL;
const files = {
  "/": ["index.html", "text/html"],
  "/browser.mjs": ["browser.mjs", "text/javascript"],
  "/messages.mjs": ["messages.mjs", "text/javascript"],
  "/firebase-config.js": ["firebase-config.js", "text/javascript"]
};

const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  if (req.headers.host !== host) return res.writeHead(403).end();

  if (req.method === "GET" && Object.hasOwn(files, req.url)) {
    const [file, type] = files[req.url];
    try {
      const content = await readFile(new URL(file, import.meta.url));
      return res.writeHead(200, { "Content-Type": type + "; charset=utf-8" }).end(content);
    } catch {
      return res.writeHead(500).end();
    }
  }

  if (req.method !== "POST" || req.url !== "/answer") return res.writeHead(404).end();
  if (req.headers.origin !== origin || req.headers["content-type"] !== "application/json") {
    return res.writeHead(403).end();
  }
  if (!key || !model) return res.writeHead(503).end();

  let text;
  try {
    let bytes = 0;
    const chunks = [];
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > 32_000) return res.writeHead(413).end();
      chunks.push(chunk);
    }
    ({ text } = JSON.parse(Buffer.concat(chunks).toString("utf8")));
    if (typeof text !== "string" || !text.trim() || text.length > 5000) {
      return res.writeHead(400).end();
    }
  } catch {
    return res.writeHead(400).end();
  }

  const abort = new AbortController();
  res.once("close", () => abort.abort());
  try {
    const answer = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        store: false,
        instructions: "당신은 픽클 오피스의 채티입니다. 사용자의 업무 지시에 한국어로 답하세요. 외부 작업을 수행했다고 주장하지 마세요.",
        input: text,
        max_output_tokens: 2048
      }),
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(60_000)])
    });
    if (!answer.ok) return res.writeHead(answer.status === 429 ? 429 : 502).end();
    const result = await answer.json();
    const reply = result.output?.filter((item) => item.type === "message")
      .flatMap((item) => item.content.filter((part) => part.type === "output_text"))
      .map((part) => part.text).join("\n").trim();
    if (result.status !== "completed" || !reply) return res.writeHead(502).end();
    return res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" })
      .end(JSON.stringify({ text: reply.length > 5000 ? reply.slice(0, 4999) + "…" : reply }));
  } catch {
    if (!res.destroyed) res.writeHead(502).end();
  }
});

server.listen(port, "localhost", () => {
  console.log(origin);
  if (!key || !model) console.log("Firebase 읽기 테스트 모드 · OPENAI_API_KEY 및 OPENAI_MODEL 설정 필요");
});
