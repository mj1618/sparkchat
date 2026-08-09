import { httpRouter } from "convex/server";
import { httpAction } from "./_generated/server";
import { api } from "./_generated/api";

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

export default http;
