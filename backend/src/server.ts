import "dotenv/config";
import { chat } from "./routes/chat.js";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import { pinoHttp } from "pino-http";

const app = express();
const port = Number(process.env.PORT ?? 5000);
app.disable("x-powered-by");
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        upgradeInsecureRequests: null,
        workerSrc: ["'self'", "blob:"],
        imgSrc: ["'self'", "data:", "blob:"],
      },
    },
  }),
);
const local = process.env.LOCAL_UI === "1";
if (local) {
  const host = "127.0.0.1:" + port;
  app.use((req, res, next) => {
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== "http://" + host)
    ) {
      res.sendStatus(403);
      return;
    }
    if (req.path.startsWith("/api/")) {
      if (
        req.headers["sec-fetch-site"] !== "same-origin" ||
        (req.method === "POST" && req.headers.origin !== "http://" + host)
      ) {
        res.sendStatus(403);
        return;
      }
      req.headers.authorization = "Bearer " + process.env.CHAT_API_TOKEN;
    }
    next();
  });
  app.use(express.static("frontend/dist"));
} else {
  app.use(
    cors({ origin: process.env.FRONTEND_URL ?? "http://localhost:5173" }),
  );
}
app.use(express.json({ limit: "1mb" }));
app.use(
  pinoHttp({ redact: ["req.headers.authorization", "req.headers.cookie"] }),
);

app.get("/api/health", (_req, res) =>
  res.json({ status: "ok", service: "indianoil-copilot-api" }),
);
app.use("/api", chat);
app.use((_req, res) =>
  res
    .status(404)
    .json({ error: { code: "NOT_FOUND", message: "Route not found" } }),
);

app.listen(
  port,
  local ? "127.0.0.1" : (process.env.HOST ?? "127.0.0.1"),
  () => {
    console.info(`IndianOil Copilot API listening on port ${port}`);
  },
);
