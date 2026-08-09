import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { api, internal } from "./_generated/api";

// Convex runtime provides process.env; the web tsconfig (which type-checks
// this folder through _generated/api) has no node types, so declare it.
declare const process: { env: Record<string, string | undefined> };

const http = httpRouter();

/**
 * Sign-up unblocking token.
 *
 * Our TEMPORARY Clerk development instance has bot protection that cannot be
 * disabled from any API, and its invisible Turnstile challenge frequently
 * never completes — leaving "Create your account" hung forever. Clerk's
 * official escape hatch for an instance owner is a short-lived testing token
 * (POST /v1/testing_tokens, dev instances only) that FAPI accepts in place of
 * a captcha token. The web client fetches one here and attaches it to the
 * sign-up request. Remove this route when the real production Clerk instance
 * (with sensible bot protection) replaces helpful-owl-39.
 */
http.route({
  path: "/signup-token",
  method: "GET",
  handler: httpAction(async () => {
    const cors = {
      "access-control-allow-origin": "*",
      "content-type": "application/json",
    };
    const key = process.env.CLERK_SECRET_KEY;
    if (!key) {
      return new Response(JSON.stringify({ token: null }), {
        status: 404,
        headers: cors,
      });
    }
    try {
      const res = await fetch("https://api.clerk.com/v1/testing_tokens", {
        method: "POST",
        headers: { Authorization: `Bearer ${key}` },
      });
      if (!res.ok) throw new Error(`clerk ${res.status}`);
      const { token } = (await res.json()) as { token: string };
      return new Response(JSON.stringify({ token }), { headers: cors });
    } catch {
      return new Response(JSON.stringify({ token: null }), {
        status: 502,
        headers: cors,
      });
    }
  }),
});

http.route({
  path: "/progress.json",
  method: "GET",
  handler: httpAction(async (ctx) => {
    const rows = await ctx.runQuery(api.progress.list, {});
    return new Response(JSON.stringify(rows), {
      headers: {
        "content-type": "application/json",
        "access-control-allow-origin": "*",
      },
    });
  }),
});

http.route({
  path: "/progress",
  method: "GET",
  handler: httpAction(async () => {
    const html = `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Spark Chat — build progress</title>
<style>
  body{font-family:-apple-system,system-ui,sans-serif;background:#0f1117;color:#e6e6e6;margin:0;padding:32px;max-width:860px;margin-inline:auto}
  h1{font-size:22px} .sub{color:#9aa0aa;margin-bottom:24px}
  .card{background:#181b23;border:1px solid #262a35;border-radius:10px;padding:14px 18px;margin-bottom:10px;display:flex;gap:14px;align-items:baseline}
  .piece{font-weight:600;min-width:220px} .round{color:#9aa0aa;font-size:12px}
  .status{font-size:12px;padding:2px 10px;border-radius:99px;text-transform:uppercase;letter-spacing:.5px}
  .building{background:#1d3a5f;color:#7fb5ff}.critiquing{background:#4a3a12;color:#ffd479}
  .won{background:#143d24;color:#5fdd8c}.blocked{background:#4a1a1a;color:#ff8a8a}.lost{background:#3a2440;color:#d79aff}
  .note{color:#b9bec8;font-size:14px;flex:1} .ts{color:#6b7280;font-size:11px;white-space:nowrap}
  a{color:#7fb5ff}
</style></head><body>
<h1>⚡ Spark Chat — live build progress</h1>
<div class="sub">Auto-refreshes every 5s. App: <a href="APP_URL_PLACEHOLDER">open Spark Chat</a></div>
<div id="list">loading…</div>
<script>
async function tick(){
  try{
    const r = await fetch('/progress.json'); const rows = await r.json();
    document.getElementById('list').innerHTML = rows.map(x =>
      '<div class="card"><span class="piece">'+x.piece+'</span>'+
      '<span class="status '+x.status+'">'+x.status+'</span>'+
      '<span class="round">r'+x.round+'</span>'+
      '<span class="note">'+x.note.replace(/</g,'&lt;')+'</span>'+
      '<span class="ts">'+new Date(x.updatedAt).toLocaleTimeString()+'</span></div>'
    ).join('') || '<div class="card">No entries yet.</div>';
  }catch(e){}
}
tick(); setInterval(tick, 5000);
</script></body></html>`;
    return new Response(html, { headers: { "content-type": "text/html" } });
  }),
});

// ---------------------------------------------------------------------------
// Bot HTTP API (Bearer apiToken) — see bots.ts for the backing functions.
// ---------------------------------------------------------------------------

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers":
    "authorization, content-type, mcp-protocol-version, mcp-session-id",
  "access-control-max-age": "86400",
};
const JSON_CORS = { ...CORS, "content-type": "application/json" };

const preflight = httpAction(async () => new Response(null, { headers: CORS }));

function bearerToken(req: Request): string {
  const h = req.headers.get("authorization") ?? "";
  const m = h.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : "";
}

function apiResponse(
  result: { ok: boolean; status?: number } & Record<string, unknown>
) {
  const status = result.ok ? 200 : (result.status ?? 400);
  const body: Record<string, unknown> = { ...result };
  delete body.status;
  return new Response(JSON.stringify(body), { status, headers: JSON_CORS });
}

/** POST /bot/message {channelId, text} — post into a channel as the bot. */
http.route({
  path: "/bot/message",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    let body: { channelId?: string; text?: string };
    try {
      body = await req.json();
    } catch {
      return apiResponse({ ok: false, status: 400, error: "Invalid JSON body" });
    }
    const result = await ctx.runMutation(internal.bots.apiSend, {
      apiToken: bearerToken(req),
      channelId: String(body.channelId ?? ""),
      text: String(body.text ?? ""),
    });
    return apiResponse(result);
  }),
});
http.route({ path: "/bot/message", method: "OPTIONS", handler: preflight });

/** GET /bot/channels — channels the bot is installed in. */
http.route({
  path: "/bot/channels",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const result = await ctx.runQuery(internal.bots.apiChannels, {
      apiToken: bearerToken(req),
    });
    return apiResponse(result);
  }),
});
http.route({ path: "/bot/channels", method: "OPTIONS", handler: preflight });

/** GET /bot/messages?channelId=&limit= — recent messages, oldest first. */
http.route({
  path: "/bot/messages",
  method: "GET",
  handler: httpAction(async (ctx, req) => {
    const url = new URL(req.url);
    const limitRaw = url.searchParams.get("limit");
    const result = await ctx.runQuery(internal.bots.apiMessages, {
      apiToken: bearerToken(req),
      channelId: url.searchParams.get("channelId") ?? "",
      limit: limitRaw ? Number(limitRaw) : undefined,
    });
    return apiResponse(result);
  }),
});
http.route({ path: "/bot/messages", method: "OPTIONS", handler: preflight });

/**
 * POST /bot/echo?token=<apiToken> — demo/test webhook receiver: echoes any
 * inbound webhook payload back into the same channel as the bot that owns
 * the token. Lets a bot with webhookUrl pointed here reply automatically.
 */
http.route({
  path: "/bot/echo",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    let body: { channelId?: string; text?: string; author?: string };
    try {
      body = await req.json();
    } catch {
      return apiResponse({ ok: false, status: 400, error: "Invalid JSON body" });
    }
    const token = new URL(req.url).searchParams.get("token") ?? "";
    const result = await ctx.runMutation(internal.bots.apiSend, {
      apiToken: token,
      channelId: String(body.channelId ?? ""),
      text: `echo from ${body.author ?? "someone"}: ${body.text ?? ""}`,
    });
    return apiResponse(result);
  }),
});

/**
 * POST /webhook-sink — internal test receiver for outbound bot webhooks.
 * Records the received payload (progress table, piece "webhook-test") so an
 * end-to-end test can point a bot's webhookUrl here and verify delivery.
 */
http.route({
  path: "/webhook-sink",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    const payload = await req.text();
    await ctx.runMutation(internal.bots.sinkRecord, { payload });
    return new Response(JSON.stringify({ ok: true }), { headers: JSON_CORS });
  }),
});

// ---------------------------------------------------------------------------
// MCP server (streamable HTTP, JSON-RPC 2.0 over single POST responses).
// Connect with: claude mcp add --transport http spark-chat \
//   https://<deployment>.convex.site/mcp \
//   --header "Authorization: Bearer <apiToken>"
// ---------------------------------------------------------------------------

const MCP_PROTOCOL_VERSION = "2025-06-18";

const MCP_TOOLS = [
  {
    name: "send_message",
    description:
      "Send a chat message to a Spark Chat channel the bot is installed in.",
    inputSchema: {
      type: "object",
      properties: {
        channelId: {
          type: "string",
          description: "Channel id (from list_channels)",
        },
        text: { type: "string", description: "Message text to send" },
      },
      required: ["channelId", "text"],
    },
  },
  {
    name: "list_channels",
    description: "List the channels this bot is installed in.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "read_messages",
    description:
      "Read recent messages from a channel the bot is installed in (oldest first).",
    inputSchema: {
      type: "object",
      properties: {
        channelId: {
          type: "string",
          description: "Channel id (from list_channels)",
        },
        limit: {
          type: "number",
          description: "Max messages to return (default 25, max 100)",
        },
      },
      required: ["channelId"],
    },
  },
];

type JsonRpcRequest = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
};

function rpcResult(id: string | number | null, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}
function rpcError(id: string | number | null, code: number, message: string) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}
function toolText(id: string | number | null, text: string, isError = false) {
  return rpcResult(id, { content: [{ type: "text", text }], isError });
}

http.route({
  path: "/mcp",
  method: "POST",
  handler: httpAction(async (ctx, req) => {
    let msg: JsonRpcRequest;
    try {
      msg = await req.json();
    } catch {
      return new Response(
        JSON.stringify(rpcError(null, -32700, "Parse error")),
        { status: 400, headers: JSON_CORS }
      );
    }
    // Notifications (no id) get a 202 with no body per streamable HTTP.
    if (msg.id === undefined || msg.id === null) {
      return new Response(null, { status: 202, headers: CORS });
    }
    const id = msg.id;
    const respond = (payload: unknown, status = 200) =>
      new Response(JSON.stringify(payload), { status, headers: JSON_CORS });

    switch (msg.method) {
      case "initialize": {
        const requested = (msg.params?.protocolVersion as string) ?? "";
        return respond(
          rpcResult(id, {
            protocolVersion: requested || MCP_PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false } },
            serverInfo: {
              name: "spark-chat-bots",
              title: "Spark Chat bot tools",
              version: "1.0.0",
            },
            instructions:
              "Tools act as a Spark Chat bot. Use list_channels to find channel ids, then send_message / read_messages.",
          })
        );
      }
      case "ping":
        return respond(rpcResult(id, {}));
      case "tools/list":
        return respond(rpcResult(id, { tools: MCP_TOOLS }));
      case "tools/call": {
        const apiToken = bearerToken(req);
        if (!apiToken) {
          return respond(
            rpcError(id, -32001, "Missing Authorization: Bearer <apiToken>"),
            401
          );
        }
        const name = msg.params?.name as string;
        const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
        if (name === "send_message") {
          const result = await ctx.runMutation(internal.bots.apiSend, {
            apiToken,
            channelId: String(args.channelId ?? ""),
            text: String(args.text ?? ""),
          });
          return respond(
            result.ok
              ? toolText(id, `Message sent. id: ${result.messageId}`)
              : toolText(id, `Error: ${result.error}`, true)
          );
        }
        if (name === "list_channels") {
          const result = await ctx.runQuery(internal.bots.apiChannels, {
            apiToken,
          });
          return respond(
            result.ok
              ? toolText(id, JSON.stringify(result.channels, null, 2))
              : toolText(id, `Error: ${result.error}`, true)
          );
        }
        if (name === "read_messages") {
          const result = await ctx.runQuery(internal.bots.apiMessages, {
            apiToken,
            channelId: String(args.channelId ?? ""),
            limit:
              args.limit === undefined ? undefined : Number(args.limit),
          });
          return respond(
            result.ok
              ? toolText(id, JSON.stringify(result.messages, null, 2))
              : toolText(id, `Error: ${result.error}`, true)
          );
        }
        return respond(rpcError(id, -32602, `Unknown tool: ${name}`));
      }
      default:
        return respond(
          rpcError(id, -32601, `Method not found: ${msg.method}`)
        );
    }
  }),
});
http.route({ path: "/mcp", method: "OPTIONS", handler: preflight });

// Some MCP clients probe GET /mcp for an SSE stream; we don't offer one.
http.route({
  path: "/mcp",
  method: "GET",
  handler: httpAction(async () =>
    new Response("Method Not Allowed", { status: 405, headers: CORS })
  ),
});

export default http;
