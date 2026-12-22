/**
 * MCP HTTP endpoint for the AI Support Platform.
 * Uses Streamable HTTP transport (MCP spec 2025-03-26) via the official SDK.
 * Exposes every ticket REST operation as a tool, plus resources and prompts.
 * Mounted at /mcp by src/index.js.
 */
import { Router } from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { readFile } from "fs/promises";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));

const TICKETS_API_URL =
  process.env.TICKETS_API_URL ?? "http://localhost:3000/api/v1";
const TICKETS_API_DIR = process.env.TICKETS_API_DIR ?? "../ai-support-platform";

const STATUSES = ["open", "in_progress", "escalated", "closed"];
const URGENCIES = ["critical", "high", "medium", "low"];
const CATEGORIES = [
  "billing",
  "technical",
  "account",
  "feature",
  "security",
  "general",
];

/** Calls the ticket platform's REST API and returns the parsed JSON envelope. */
async function apiRequest(method, path, body) {
  const options = {
    method,
    headers: { "Content-Type": "application/json" },
  };
  if (body) options.body = JSON.stringify(body);
  const res = await fetch(`${TICKETS_API_URL}${path}`, options);
  const payload = await res.json();
  return { ok: res.ok, status: res.status, payload };
}

function toolResult(payload, isError = false) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

// ── API key guard middleware ────────────────────────────────────────
const MCP_API_KEY = process.env.MCP_API_KEY ?? "";
function requireApiKey(req, res, next) {
  if (!MCP_API_KEY) return next(); // key not set = open (local dev default)
  const provided = req.headers["x-mcp-api-key"] ?? "";
  if (provided !== MCP_API_KEY) {
    return res.status(401).json({ error: "Unauthorised" });
  }
  next();
}

/** Builds a fresh McpServer for every HTTP request (stateless mode). */
function buildMcpServer() {
  const server = new McpServer({
    name: "ai-support-platform-mcp",
    version: "1.0.0",
  });

  // ── Tools ──────────────────────────────────────────────────────────

  server.registerTool(
    "create_ticket",
    {
      description:
        "Create a new support ticket. Auto-triages it if the platform has " +
        "AUTO_TRIAGE_ENABLED set. Returns the created ticket.",
      inputSchema: {
        subject: z.string().min(3).max(200),
        description: z.string().min(10).max(5000),
        submitter_ref: z
          .string()
          .min(1)
          .describe("Anonymized customer reference"),
      },
    },
    async (input) => {
      const { ok, payload } = await apiRequest("POST", "/tickets", input);
      return toolResult(payload, !ok);
    },
  );

  server.registerTool(
    "get_ticket",
    {
      description: "Fetch a single ticket by its UUID ticket_id.",
      inputSchema: { id: z.string().uuid() },
    },
    async ({ id }) => {
      const { ok, payload } = await apiRequest("GET", `/tickets/${id}`);
      return toolResult(payload, !ok);
    },
  );

  server.registerTool(
    "list_tickets",
    {
      description:
        "List tickets with optional filters and pagination. Supported: " +
        "status, urgency, category, submitter_ref, search, page, limit.",
      inputSchema: {
        status: z.enum(STATUSES).optional(),
        urgency: z.enum(URGENCIES).optional(),
        category: z.enum(CATEGORIES).optional(),
        submitter_ref: z.string().optional(),
        search: z.string().optional(),
        page: z.number().int().positive().optional(),
        limit: z.number().int().min(1).max(100).optional(),
      },
    },
    async (filters) => {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (v !== undefined) qs.set(k, String(v));
      }
      const { ok, payload } = await apiRequest("GET", `/tickets?${qs}`);
      return toolResult(payload, !ok);
    },
  );

  server.registerTool(
    "update_ticket",
    {
      description:
        "Partially update an existing ticket. ticket_id, created_at, and " +
        "submitter_ref cannot be changed.",
      inputSchema: {
        id: z.string().uuid(),
        subject: z.string().min(3).max(200).optional(),
        description: z.string().min(10).max(5000).optional(),
        status: z.enum(STATUSES).optional(),
        urgency: z.enum(URGENCIES).optional(),
        category: z.enum(CATEGORIES).optional(),
        draft_response: z.string().optional(),
        confidence_score: z.number().min(0).max(1).optional(),
        escalation_reason: z.string().optional(),
      },
    },
    async ({ id, ...updates }) => {
      const { ok, payload } = await apiRequest(
        "PATCH",
        `/tickets/${id}`,
        updates,
      );
      return toolResult(payload, !ok);
    },
  );

  server.registerTool(
    "close_ticket",
    {
      description:
        "Close a ticket (the REST DELETE operation is a soft close).",
      inputSchema: { id: z.string().uuid() },
    },
    async ({ id }) => {
      const { ok, payload } = await apiRequest("DELETE", `/tickets/${id}`);
      return toolResult(payload, !ok);
    },
  );

  server.registerTool(
    "research_ticket",
    {
      description:
        "Trigger AI research for a ticket: generates a draft response and " +
        "confidence score, auto-escalating if confidence is below threshold.",
      inputSchema: { id: z.string().uuid() },
    },
    async ({ id }) => {
      const { ok, payload } = await apiRequest(
        "POST",
        `/tickets/${id}/research`,
      );
      return toolResult(payload, !ok);
    },
  );

  server.registerTool(
    "escalate_ticket",
    {
      description: "Escalate a ticket to the human review queue.",
      inputSchema: {
        id: z.string().uuid(),
        reason: z.string().optional(),
      },
    },
    async ({ id, reason }) => {
      const { ok, payload } = await apiRequest(
        "POST",
        `/tickets/${id}/escalate`,
        reason ? { reason } : undefined,
      );
      return toolResult(payload, !ok);
    },
  );

  server.registerTool(
    "get_stats",
    {
      description:
        "Get aggregate ticket statistics (counts by status/urgency).",
      inputSchema: {},
    },
    async () => {
      const { ok, payload } = await apiRequest("GET", "/tickets/stats");
      return toolResult(payload, !ok);
    },
  );

  // ── Resources ──────────────────────────────────────────────────────

  server.registerResource(
    "catalogue",
    "tickets://catalogue",
    {
      name: "Ticket Catalogue",
      description:
        "Live snapshot of the most recent tickets from the running API.",
      mimeType: "application/json",
    },
    async (uri) => {
      const { payload } = await apiRequest("GET", "/tickets?limit=100");
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(payload.data ?? payload, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    "stats",
    "tickets://stats",
    {
      name: "Ticket Statistics",
      description: "Aggregated ticket counts by status and urgency.",
      mimeType: "application/json",
    },
    async (uri) => {
      const { payload } = await apiRequest("GET", "/tickets/stats");
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "application/json",
            text: JSON.stringify(payload.data ?? payload, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    "openapi",
    "tickets://openapi",
    {
      name: "OpenAPI Specification",
      description: "The OpenAPI 3.1 specification for the ticket REST API.",
      mimeType: "application/yaml",
    },
    async (uri) => {
      const specPath = resolve(
        __dirname,
        "..",
        TICKETS_API_DIR,
        "docs/openapi.yaml",
      );
      const text = await readFile(specPath, "utf8");
      return {
        contents: [{ uri: uri.href, mimeType: "application/yaml", text }],
      };
    },
  );

  // ── Prompts ────────────────────────────────────────────────────────

  server.registerPrompt(
    "review_ticket_schema",
    {
      name: "Review Ticket Schema",
      description:
        "Ask Claude to verify the ticket model, validators, and OpenAPI spec " +
        "stay consistent with each other.",
      argsSchema: {},
    },
    async () => ({
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Review the AI Support Platform (at ${TICKETS_API_DIR}) for ticket schema consistency.`,
              "",
              "Check these three sources and report any discrepancies:",
              "1. src/models/Ticket.js — the in-memory data model and enums",
              "2. src/validators/ticketValidator.js — the express-validator rules",
              "3. docs/openapi.yaml — the OpenAPI 3.1 specification",
              "",
              "For each field (ticket_id, subject, description, submitter_ref,",
              "status, urgency, category, draft_response, confidence_score,",
              "created_at, updated_at, resolved_at, escalation_reason) verify:",
              " - The field exists in all three sources",
              " - Enum values and constraints match across sources",
              " - Required vs optional/auto is consistent",
              "",
              "Format the output as a table: Field | Model | Validator | OpenAPI | Status",
            ].join("\n"),
          },
        },
      ],
    }),
  );

  server.registerPrompt(
    "seed_test_tickets",
    {
      name: "Seed Test Tickets",
      description:
        "Ask Claude to create a realistic set of tickets covering all " +
        "categories, urgencies, and statuses for manual testing.",
      argsSchema: {
        count: z
          .string()
          .optional()
          .describe("Number of tickets to create (default 10)"),
      },
    },
    async ({ count }) => {
      const n = parseInt(count ?? "10", 10);
      return {
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                `Create ${n} realistic support tickets using the create_ticket tool.`,
                "",
                "Requirements:",
                `- Cover all categories: ${CATEGORIES.join(", ")}`,
                "- Use varied, realistic subjects and descriptions (10+ characters)",
                "- Use anonymized submitter_ref values like cust_test_001 — never real names or emails",
                "- Do not set status/urgency/category directly; let auto-triage assign them",
                "",
                "Create tickets one at a time using the create_ticket tool.",
                "Report a summary table when done: ticket_id | subject | urgency | category | status",
              ].join("\n"),
            },
          },
        ],
      };
    },
  );

  return server;
}

/** Express router exposing the MCP server over HTTP at POST /. */
export function createMcpRouter() {
  const router = Router();

  router.post("/", requireApiKey, async (req, res) => {
    try {
      const server = buildMcpServer();
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined, // stateless — correct for HTTP
      });
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      console.error("MCP error:", err);
      if (!res.headersSent) {
        res.status(500).json({ error: "Internal server error" });
      }
    }
  });

  router.all("/", (req, res) => {
    res.status(405).json({ error: "Method not allowed. Use POST." });
  });

  return router;
}
