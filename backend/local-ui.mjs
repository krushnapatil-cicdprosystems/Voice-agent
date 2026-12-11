import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
const ids = [];
for (const folder of await readdir("ingestion/data")) {
  if (!/^[a-f0-9]{64}$/.test(folder)) continue;
  const manifest = JSON.parse(
    await readFile("ingestion/data/" + folder + "/manifest.json", "utf8"),
  );
  ids.push(manifest.document_id);
}
if (!ids.length) throw Error("No indexed report manifests");
process.env.CHAT_DOCUMENT_IDS = process.env.CHAT_DOCUMENT_IDS || ids.join(",");
process.env.CHAT_API_TOKEN = randomBytes(32).toString("hex");
process.env.LOCAL_UI = "1";
process.env.PORT = "5199";
await import("./dist/server.js");
