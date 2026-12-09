import { createServer } from "node:http";
import { once } from "node:events";
import { writeFile } from "node:fs/promises";
import { fetch } from "undici";

const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      method: req.method,
      body: Buffer.concat(chunks).toString(),
    }),
  );
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const { port } = server.address();
const out = [
  `timestamp: ${new Date().toISOString()}`,
  `node: ${process.version}`,
  "client: undici@8.12.2 (apps/api/package.json)",
];
try {
  const response = await fetch(`http://127.0.0.1:${port}/echo`, {
    method: "QUERY",
    headers: { "content-type": "text/plain" },
    body: "probe query body",
  });
  out.push(`status: ${response.status}`, `response: ${await response.text()}`);
} catch (error) {
  out.push(`error: ${error.name}: ${error.message}`);
} finally {
  server.close();
}
await writeFile(
  new URL("../raw/query-echo.txt", import.meta.url),
  `${out.join("\n")}\n`,
);
console.log(out.join("\n"));
