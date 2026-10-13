import express, { type Request, type Response } from "express";

const app = express();
const port = Number(process.env["PORT"] ?? 4000);

app.get("/health", (_req: Request, res: Response) => {
  res.json({ status: "ok", service: "datamind-mcp-host" });
});

app.listen(port, () => {
  console.log(`DataMind MCP host listening on port ${port}`);
});
