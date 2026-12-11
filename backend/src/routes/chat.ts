import { Router } from "express";
import { timingSafeEqual } from "node:crypto";
import { Pool } from "pg";
import { rateLimit } from "express-rate-limit";
import { createClient } from "@supabase/supabase-js";
import { feedback, rate, learnedAnswer } from "../services/ai/memory.js";
import { request } from "../services/ai/orchestrator.js";

export const chat = Router();
const db = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  statement_timeout: 15000,
  connectionTimeoutMillis: 5000,
});
const ids = (process.env.CHAT_DOCUMENT_IDS ?? "").split(",").filter(Boolean);
chat.use("/chat", rateLimit({ windowMs: 60000, limit: 20 }));
chat.use("/feedback", rateLimit({ windowMs: 60000, limit: 40 }));
chat.use("/reports", rateLimit({ windowMs: 60000, limit: 60 }));
chat.use((req, res, next) => {
  const key = process.env.CHAT_API_TOKEN;
  if (!key || key.length < 32 || !ids.length || !process.env.DATABASE_URL) {
    res.sendStatus(503);
    return;
  }
  const actual = Buffer.from(req.get("authorization") ?? "");
  const expected = Buffer.from("Bearer " + key);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    res.sendStatus(401);
    return;
  }
  res.set("Cache-Control", "private, no-store");
  next();
});
chat.get("/reports", async (_req, res) => {
  try {
    const { rows } = await db.query(
      "select id,report_year as year,page_count as pages from documents where id=any($1::uuid[]) and status in ('ready','partial_success') order by report_year desc",
      [ids],
    );
    if (new Set(rows.map((r) => r.year)).size !== rows.length) {
      res.status(409).json({ error: "Choose one version per year" });
      return;
    }
    res.json(rows);
  } catch {
    res.sendStatus(503);
  }
});
chat.get("/reports/:id/cover", async (req, res) => {
  if (!ids.includes(req.params.id)) {
    res.sendStatus(404);
    return;
  }
  try {
    const {
      rows: [doc],
    } = await db.query("select content_hash from documents where id=$1", [
      req.params.id,
    ]);
    if (!doc || !/^[a-f0-9]{64}$/.test(doc.content_hash)) {
      res.sendStatus(404);
      return;
    }
    res.sendFile(
      doc.content_hash + "/cover.png",
      { root: "ingestion/data" },
      (error) => {
        if (error && !res.headersSent) res.sendStatus(404);
      },
    );
  } catch {
    res.sendStatus(503);
  }
});
chat.post("/feedback", async (req, res) => {
  const parsed = feedback.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid rating" });
    return;
  }
  try {
    if (!(await rate(db, ids, parsed.data))) {
      res.sendStatus(404);
      return;
    }
    res.json({ vote: parsed.data.vote });
  } catch {
    res.sendStatus(503);
  }
});
chat.post("/chat", async (req, res) => {
  const parsed = request.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid chat request" });
    return;
  }
  const abort = new AbortController();
  res.once("close", () => abort.abort());
  const signal = AbortSignal.any([abort.signal, AbortSignal.timeout(240000)]);
  try {
    res.json(await learnedAnswer(db, parsed.data, ids, signal));
  } catch {
    if (!res.destroyed)
      res
        .status(signal.aborted ? 504 : 503)
        .json({ error: "Answer generation unavailable" });
  }
});
chat.get("/reports/:id/pdf", async (req, res) => {
  if (!ids.includes(req.params.id)) {
    res.sendStatus(404);
    return;
  }
  try {
    const {
      rows: [doc],
    } = await db.query("select storage_path from documents where id=$1", [
      req.params.id,
    ]);
    if (!doc) {
      res.sendStatus(404);
      return;
    }
    const storage = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    ).storage;
    const { data, error } = await storage
      .from("annual-reports")
      .download(doc.storage_path);
    if (error) throw error;
    res.type("application/pdf").send(Buffer.from(await data.arrayBuffer()));
  } catch {
    res.sendStatus(503);
  }
});
