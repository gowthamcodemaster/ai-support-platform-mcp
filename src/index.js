import express from "express";
import { createMcpRouter } from "./mcp.js";

const PORT = process.env.PORT ?? 3100;

const app = express();
app.use(express.json({ limit: "1mb" }));

app.get("/health", (req, res) => {
  res.json({ status: "healthy", timestamp: new Date().toISOString() });
});

app.use("/mcp", createMcpRouter());

app.listen(PORT, () => {
  console.log(`AI Support Platform MCP server running on port ${PORT}`);
  console.log(`MCP endpoint: http://localhost:${PORT}/mcp`);
  console.log(
    `Targeting ticket API at: ${process.env.TICKETS_API_URL ?? "http://localhost:3000/api/v1"}`,
  );
});
