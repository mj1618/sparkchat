import { useEffect, useRef, useState, type FormEvent } from "react";
import { useClerk, useSignIn, useSignUp } from "@clerk/clerk-react";
import { SparkMark, HashIcon } from "./ui";
import { primeSignupToken, applyCaptchaBypass } from "./clerkSignup";

/**
 * Custom email-code auth (no Clerk prebuilt widgets).
 * One flow for both directions:
 *   email → (name, only if the account is new) → 6-digit code.
 * No passwords, no phone numbers.
 */

type Step = "email" | "name" | "code";

function clerkError(err: unknown): { code: string; message: string } {
  const e = err as {
    errors?: Array<{ code?: string; longMessage?: string; message?: string }>;
  };
  const first = e?.errors?.[0];
  return {
    code: first?.code ?? "unknown",
    message:
      first?.longMessage ?? first?.message ?? "Something went wrong. Try again.",
  };
}

/** Auth steps must never hang silently (e.g. a captcha that won't finish). */
class StepTimeoutError extends Error {}

const STEP_TIMEOUT_MS = 10_000;
const TIMEOUT_MESSAGE =
  "That took too long — our sign-in service didn't respond. " +
  "Check your connection and try again.";

function withTimeout<T>(p: Promise<T>, ms = STEP_TIMEOUT_MS): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new StepTimeoutError()), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      }
    );
  });
}

/** Split a full name for Clerk (instance requires first + last). */
function splitName(full: string): { firstName: string; lastName: string } {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  const firstName = parts[0] ?? "";
  // Fall back to "." when only one word — the backend strips it back off.
  const lastName = parts.slice(1).join(" ") || ".";
  return { firstName, lastName };
}

export function AuthForm({
  intent = "signin",
  onSignedIn,
}: {
  intent?: "signin" | "signup";
  onSignedIn?: () => void;
}) {
  const clerk = useClerk();
  const { isLoaded: siLoaded, signIn, setActive } = useSignIn();
  const { isLoaded: suLoaded, signUp } = useSignUp();
  const [step, setStep] = useState<Step>("email");
  const [mode, setMode] = useState<"signin" | "signup">(intent);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const codeRef = useRef<HTMLInputElement | null>(null);

  const ready = siLoaded && suLoaded;

  // Warm up the captcha-bypass token so sign-up never waits on it.
  useEffect(() => {
    void primeSignupToken();
  }, []);

  function fail(err: unknown) {
    if (err instanceof StepTimeoutError) {
      setError(TIMEOUT_MESSAGE);
      setTimedOut(true);
    } else {
      setError(clerkError(err).message);
    }
  }

  function toStep(next: Step) {
    setStep(next);
    setError(null);
    if (next === "code") {
      setCode("");
      setTimeout(() => codeRef.current?.focus(), 50);
    }
  }

  async function startSignIn(emailAddr: string): Promise<boolean> {
    if (!signIn) return false;
    const attempt = await withTimeout(signIn.create({ identifier: emailAddr }));
    const factor = attempt.supportedFirstFactors?.find(
      (f) => f.strategy === "email_code"
    );
    if (!factor || factor.strategy !== "email_code") {
      setError("This account can't sign in with an email code.");
      return false;
    }
    await withTimeout(
      signIn.prepareFirstFactor({
        strategy: "email_code",
        emailAddressId: factor.emailAddressId,
      })
    );
    setMode("signin");
    return true;
  }

  async function startSignUp(emailAddr: string, fullName: string) {
    if (!signUp) return;
    const { firstName, lastName } = splitName(fullName);
    // Dev-instance bot protection can hang forever; bypass it when our
    // backend can vouch for the request (see clerkSignup.ts).
    if (await primeSignupToken()) applyCaptchaBypass(clerk);
    await withTimeout(
      signUp.create({ emailAddress: emailAddr, firstName, lastName })
    );
    await withTimeout(
      signUp.prepareEmailAddressVerification({ strategy: "email_code" })
    );
    setMode("signup");
  }

  async function submitEmail(e: FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    const addr = email.trim();
    if (!addr) return;
    setBusy(true);
    setError(null);
    setTimedOut(false);
    setNotice(null);
    try {
      if (mode === "signup" && name.trim()) {
        // Sign-up form: name + email together.
        try {
          await startSignUp(addr, name);
          toStep("code");
        } catch (err) {
          const { code: ec } = clerkError(err);
          if (ec === "form_identifier_exists") {
            // Existing account — quietly switch to sign-in.
            if (await startSignIn(addr)) {
              setNotice("You already have an account — we emailed you a code.");
              toStep("code");
            }
          } else {
            throw err;
          }
        }
      } else {
        // Sign-in form: email first.
        try {
          if (await startSignIn(addr)) toStep("code");
        } catch (err) {
          const { code: ec } = clerkError(err);
          if (ec === "form_identifier_not_found") {
            setMode("signup");
            toStep("name");
          } else {
            throw err;
          }
        }
      }
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitName(e: FormEvent) {
    e.preventDefault();
    if (!ready || busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    setTimedOut(false);
    try {
      await startSignUp(email.trim(), name);
      toStep("code");
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    if (!ready || busy) return;
    const digits = code.trim();
    if (digits.length < 4) return;
    setBusy(true);
    setError(null);
    setTimedOut(false);
    try {
      if (mode === "signin" && signIn) {
        const res = await withTimeout(
          signIn.attemptFirstFactor({
            strategy: "email_code",
            code: digits,
          })
        );
        if (res.status === "complete") {
          await setActive({ session: res.createdSessionId });
          onSignedIn?.();
        } else {
          setError("Something else is needed to sign in. Try again.");
        }
      } else if (signUp) {
        const res = await withTimeout(
          signUp.attemptEmailAddressVerification({
            code: digits,
          })
        );
        if (res.status === "complete") {
          await setActive({ session: res.createdSessionId });
          onSignedIn?.();
        } else {
          setError("Sign-up needs another step. Try again.");
        }
      }
    } catch (err) {
      fail(err);
      setBusy(false);
      return;
    }
    setBusy(false);
  }

  async function resend() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    setTimedOut(false);
    try {
      if (mode === "signin" && signIn) {
        const factor = signIn.supportedFirstFactors?.find(
          (f) => f.strategy === "email_code"
        );
        if (factor && factor.strategy === "email_code") {
          await signIn.prepareFirstFactor({
            strategy: "email_code",
            emailAddressId: factor.emailAddressId,
          });
        }
      } else if (signUp) {
        await signUp.prepareEmailAddressVerification({
          strategy: "email_code",
        });
      }
      setNotice("A fresh code is on its way.");
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setStep("email");
    setMode(intent);
    setCode("");
    setError(null);
    setNotice(null);
  }

  if (!ready) {
    return (
      <div className="auth-card">
        <div className="spinner" aria-label="Loading" />
      </div>
    );
  }

  return (
    <div className="auth-card">
      {step === "email" && (
        <form className="auth-form" onSubmit={(e) => void submitEmail(e)}>
          <h1>
            {mode === "signup" ? "Create your account" : "Sign in to Spark Chat"}
          </h1>
          <p className="auth-sub">
            {mode === "signup"
              ? "No password to invent — we'll email you a code."
              : "Type your email and we'll send you a code. No password needed."}
          </p>
          {mode === "signup" && (
            <label className="auth-field">
              <span className="field-label">Your name</span>
              <input
                className="input"
                type="text"
                autoComplete="name"
                placeholder="e.g. Priya Sharma"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                autoFocus
              />
            </label>
          )}
          <label className="auth-field">
            <span className="field-label">Work email</span>
            <input
              className="input"
              type="email"
              autoComplete="email"
              placeholder="you@company.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoFocus={mode !== "signup"}
            />
          </label>
          {/* Clerk mounts its bot-check here if it ever needs one. */}
          <div id="clerk-captcha" />
          {error && (
            <div className="form-error">
              <span>{error}</span>
              {timedOut && (
                <button type="submit" className="btn btn-sm btn-retry">
                  Try again
                </button>
              )}
            </div>
          )}
          <button className="btn btn-lg auth-submit" disabled={busy}>
            {busy ? "Sending code…" : "Continue"}
          </button>
          <p className="auth-switch">
            {mode === "signup" ? (
              <>
                Already using Spark Chat?{" "}
                <button
                  type="button"
                  className="linklike"
                  onClick={() => {
                    setMode("signin");
                    setError(null);
                  }}
                >
                  Sign in
                </button>
              </>
            ) : (
              <>
                New here?{" "}
                <button
                  type="button"
                  className="linklike"
                  onClick={() => {
                    setMode("signup");
                    setError(null);
                  }}
                >
                  Create an account
                </button>
              </>
            )}
          </p>
        </form>
      )}

      {step === "name" && (
        <form className="auth-form" onSubmit={(e) => void submitName(e)}>
          <h1>Looks like you're new here</h1>
          <p className="auth-sub">
            There's no account for <strong>{email.trim()}</strong> yet. Add your
            name and we'll create one.
          </p>
          <label className="auth-field">
            <span className="field-label">Your name</span>
            <input
              className="input"
              type="text"
              autoComplete="name"
              placeholder="e.g. Priya Sharma"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus
            />
          </label>
          <div id="clerk-captcha" />
          {error && (
            <div className="form-error">
              <span>{error}</span>
              {timedOut && (
                <button type="submit" className="btn btn-sm btn-retry">
                  Try again
                </button>
              )}
            </div>
          )}
          <button className="btn btn-lg auth-submit" disabled={busy}>
            {busy ? "Creating account…" : "Create account"}
          </button>
          <p className="auth-switch">
            <button type="button" className="linklike" onClick={reset}>
              Use a different email
            </button>
          </p>
        </form>
      )}

      {step === "code" && (
        <form className="auth-form" onSubmit={(e) => void submitCode(e)}>
          <h1>Check your email</h1>
          <p className="auth-sub">
            We sent a 6-digit code to <strong>{email.trim()}</strong>.
          </p>
          {notice && <p className="auth-notice">{notice}</p>}
          <label className="auth-field">
            <span className="field-label">Code</span>
            <input
              ref={codeRef}
              className="input input-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={6}
              placeholder="••••••"
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
              required
            />
          </label>
          {error && (
            <div className="form-error">
              <span>{error}</span>
              {timedOut && (
                <button type="submit" className="btn btn-sm btn-retry">
                  Try again
                </button>
              )}
            </div>
          )}
          <button className="btn btn-lg auth-submit" disabled={busy}>
            {busy ? "Checking…" : mode === "signup" ? "Create account" : "Sign in"}
          </button>
          <p className="auth-switch">
            <button type="button" className="linklike" onClick={() => void resend()}>
              Resend code
            </button>
            {" · "}
            <button type="button" className="linklike" onClick={reset}>
              Use a different email
            </button>
          </p>
        </form>
      )}
    </div>
  );
}

/** Full-page auth: product context on the left, form on the right. */
export default function AuthScreen({
  intent = "signin",
}: {
  intent?: "signin" | "signup";
}) {
  return (
    <div className="auth-page">
      <div className="auth-side">
        <div className="auth-side-brand">
          <SparkMark size={40} />
          <span>Spark Chat</span>
        </div>
        <h2 className="auth-side-headline">
          Team chat for small businesses.
          <br />
          One link to invite anyone — even clients.
        </h2>
        <ul className="auth-points">
          <li>Channels, DMs and threads that feel instant</li>
          <li>Invite your whole team — or a client — with one link</li>
          <li>Bots plug in with a single screen, no app store</li>
        </ul>
        <div className="auth-preview" aria-hidden="true">
          <div className="auth-preview-head">
            <HashIcon size={13} />
            <span>launch-day</span>
          </div>
          <div className="auth-preview-msg">
            <span className="auth-preview-avatar" style={{ background: "#41707E" }}>
              R
            </span>
            <div>
              <div className="auth-preview-name">
                Rosa <em>9:14 AM</em>
              </div>
              <div className="auth-preview-text">
                Doors open at 10 — signage is up, till is counted.
              </div>
            </div>
          </div>
          <div className="auth-preview-msg">
            <span className="auth-preview-avatar" style={{ background: "#6B5E8C" }}>
              D
            </span>
            <div>
              <div className="auth-preview-name">
                Dev <em>9:15 AM</em>
              </div>
              <div className="auth-preview-text">
                Card reader tested, we're good ✅
              </div>
            </div>
          </div>
          <div className="auth-preview-typing">
            <span className="auth-preview-dots">
              <i />
              <i />
              <i />
            </span>
            Maya is typing…
          </div>
        </div>
      </div>
      <div className="auth-main">
        <AuthForm intent={intent} />
        <p className="auth-foot">Free while in beta · No credit card, no app to install</p>
      </div>
    </div>
  );
}
