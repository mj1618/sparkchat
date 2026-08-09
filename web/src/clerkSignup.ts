/**
 * Sign-up unblocker for the TEMPORARY Clerk development instance.
 *
 * The dev instance ships with bot protection that has no off switch, and its
 * invisible Turnstile challenge often never completes (headless browsers,
 * strict privacy settings…), which used to leave "Create your account" stuck
 * on "Sending code…" forever. Clerk's official escape hatch for an instance
 * owner is a short-lived *testing token* that the Frontend API accepts in
 * place of a captcha token. Our Convex backend mints one (it holds the
 * secret key); we attach it to Clerk Frontend-API requests and tell clerk-js
 * to skip the client-side challenge.
 *
 * Everything degrades gracefully: if the token endpoint is unavailable (e.g.
 * after moving to a production Clerk instance, where testing tokens do not
 * exist), the normal captcha flow runs, rendered into the visible
 * #clerk-captcha element — and AuthScreen adds a timeout + retry around it.
 *
 * Remove this file when the real production Clerk instance replaces
 * helpful-owl-39.
 */

const SITE_URL = (import.meta.env.VITE_CONVEX_URL as string).replace(
  ".convex.cloud",
  ".convex.site"
);

let token: string | null = null;
let fetchedAt = 0;
let patched = false;

/**
 * Append the testing token to Clerk sign-up requests only. The token exists
 * purely to stand in for the captcha, and captcha only guards sign-up
 * creation — attaching a (possibly stale) token to every Frontend-API call
 * made Clerk's own session/client probes fail with 4xx noise in the console
 * after sign-in.
 */
function installFetchPatch() {
  if (patched) return;
  patched = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const urlStr =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      if (token && /\.clerk\.accounts\.dev\/v1\/client\/sign_ups/.test(urlStr)) {
        const url = new URL(urlStr);
        url.searchParams.set("__clerk_testing_token", token);
        if (typeof input === "string" || input instanceof URL) {
          return original(url.toString(), init);
        }
        return original(new Request(url.toString(), input), init);
      }
    } catch {
      // fall through to the untouched request
    }
    return original(input, init);
  };
}

/**
 * Ensure we hold a fresh testing token (they live ~1h; refresh after 20min).
 * Returns true when sign-ups can bypass the captcha.
 */
export async function primeSignupToken(): Promise<boolean> {
  installFetchPatch();
  if (token && Date.now() - fetchedAt < 20 * 60 * 1000) return true;
  try {
    const controller = new AbortController();
    const t = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(`${SITE_URL}/signup-token`, {
      signal: controller.signal,
    });
    clearTimeout(t);
    if (!res.ok) return token !== null;
    const body = (await res.json()) as { token: string | null };
    if (body.token) {
      token = body.token;
      fetchedAt = Date.now();
    }
  } catch {
    // keep whatever we had
  }
  return token !== null;
}

/**
 * Tell clerk-js to skip the client-side Turnstile challenge. clerk-js checks
 * `clerk.client.captchaBypass` before running the widget; the server side is
 * satisfied by the testing token the fetch patch attaches.
 */
export function applyCaptchaBypass(clerk: unknown) {
  const c = clerk as { client?: { captchaBypass?: boolean } };
  if (c?.client) c.client.captchaBypass = true;
}
