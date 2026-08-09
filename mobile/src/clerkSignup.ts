/**
 * Sign-up unblocker for the TEMPORARY Clerk development instance
 * (helpful-owl-39) — React Native port of web/src/clerkSignup.ts.
 *
 * The dev instance's bot protection can block signUp.create. Clerk's escape
 * hatch is a short-lived *testing token* minted by our Convex backend
 * (GET <convex.site>/signup-token); the Frontend API accepts it in place of a
 * captcha token. We attach it to Clerk FAPI requests via a global fetch patch
 * and tell clerk-js to skip any client-side challenge.
 *
 * Degrades gracefully: if the endpoint is unavailable, requests go out
 * unmodified. Remove when a production Clerk instance replaces the dev one.
 */

const SITE_URL = (process.env.EXPO_PUBLIC_CONVEX_URL ?? "").replace(
  ".convex.cloud",
  ".convex.site"
);

let token: string | null = null;
let fetchedAt = 0;
let patched = false;

/** Append the testing token to Clerk Frontend-API requests. */
function installFetchPatch() {
  if (patched) return;
  patched = true;
  const original = globalThis.fetch.bind(globalThis);
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const urlStr =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : (input as Request).url;
      if (token && /\.clerk\.accounts\.dev\/v1\//.test(urlStr)) {
        const url = new URL(urlStr);
        url.searchParams.set("__clerk_testing_token", token);
        if (typeof input === "string" || input instanceof URL) {
          return original(url.toString(), init);
        }
        return original(new Request(url.toString(), input as Request), init);
      }
    } catch {
      // fall through to the untouched request
    }
    return original(input as any, init);
  }) as typeof fetch;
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

/** Tell clerk-js to skip the client-side bot challenge. */
export function applyCaptchaBypass(clerk: unknown) {
  const c = clerk as { client?: { captchaBypass?: boolean } };
  if (c?.client) c.client.captchaBypass = true;
}
