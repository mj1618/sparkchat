import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { useClerk, useSignIn, useSignUp } from "@clerk/clerk-expo";
import tw from "./theme";
import { primeSignupToken, applyCaptchaBypass } from "./clerkSignup";

/**
 * Custom email-code auth (no Clerk prebuilt widgets), mirroring the web app:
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

class StepTimeoutError extends Error {}
const STEP_TIMEOUT_MS = 15_000;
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

const inputStyle = tw`border border-line rounded-md bg-paper px-3.5 py-3 text-[16px] text-ink`;
const labelStyle = tw`text-[13px] font-semibold text-ink-2 mb-1.5`;

export default function AuthScreen() {
  const clerk = useClerk();
  const { isLoaded: siLoaded, signIn, setActive } = useSignIn();
  const { isLoaded: suLoaded, signUp } = useSignUp();
  const [step, setStep] = useState<Step>("email");
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const codeRef = useRef<TextInput | null>(null);

  const ready = siLoaded && suLoaded;

  // Warm up the captcha-bypass token so sign-up never waits on it.
  useEffect(() => {
    void primeSignupToken();
  }, []);

  function fail(err: unknown) {
    if (err instanceof StepTimeoutError) setError(TIMEOUT_MESSAGE);
    else setError(clerkError(err).message);
  }

  function toStep(next: Step) {
    setStep(next);
    setError(null);
    if (next === "code") {
      setCode("");
      setTimeout(() => codeRef.current?.focus(), 250);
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
    // Dev-instance bot protection can block sign-up; bypass it when our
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

  async function submitEmail() {
    if (!ready || busy) return;
    const addr = email.trim();
    if (!addr) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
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
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitName() {
    if (!ready || busy || !name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await startSignUp(email.trim(), name);
      toStep("code");
    } catch (err) {
      const { code: ec } = clerkError(err);
      if (ec === "form_identifier_exists") {
        try {
          if (await startSignIn(email.trim())) {
            setNotice("You already have an account — we emailed you a code.");
            toStep("code");
          }
        } catch (e2) {
          fail(e2);
        }
      } else {
        fail(err);
      }
    } finally {
      setBusy(false);
    }
  }

  async function submitCode() {
    if (!ready || busy) return;
    const digits = code.trim();
    if (digits.length < 4) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === "signin" && signIn) {
        const res = await withTimeout(
          signIn.attemptFirstFactor({ strategy: "email_code", code: digits })
        );
        if (res.status === "complete") {
          await setActive({ session: res.createdSessionId });
        } else {
          setError("Something else is needed to sign in. Try again.");
        }
      } else if (signUp) {
        const res = await withTimeout(
          signUp.attemptEmailAddressVerification({ code: digits })
        );
        if (res.status === "complete") {
          await clerk.setActive({ session: res.createdSessionId });
        } else {
          setError("Sign-up needs another step. Try again.");
        }
      }
    } catch (err) {
      fail(err);
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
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
        await signUp.prepareEmailAddressVerification({ strategy: "email_code" });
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
    setMode("signin");
    setCode("");
    setError(null);
    setNotice(null);
  }

  return (
    <KeyboardAvoidingView
      style={tw`flex-1 bg-sidebar`}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <View style={tw`flex-1 justify-center px-6`}>
        {/* Brand */}
        <View style={tw`flex-row items-center justify-center mb-8`}>
          <View
            style={tw`w-10 h-10 rounded-lg bg-accent items-center justify-center mr-3`}
          >
            <Text style={tw`text-white text-[22px] font-bold`}>⚡︎</Text>
          </View>
          <Text style={tw`text-[24px] font-bold text-ink`}>Spark Chat</Text>
        </View>

        <View
          style={tw`bg-paper rounded-xl border border-line p-6 shadow-sm`}
        >
          {!ready ? (
            <ActivityIndicator color="#E8590C" />
          ) : step === "email" ? (
            <>
              <Text style={tw`text-[20px] font-bold text-ink mb-1`}>
                Sign in to Spark Chat
              </Text>
              <Text style={tw`text-[14px] text-muted mb-5`}>
                Type your email and we'll send you a code. No password needed.
              </Text>
              <Text style={labelStyle}>Work email</Text>
              <TextInput
                style={inputStyle}
                placeholder="you@company.com"
                placeholderTextColor="#A7A399"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                autoComplete="email"
                value={email}
                onChangeText={setEmail}
                onSubmitEditing={() => void submitEmail()}
                returnKeyType="go"
              />
              {error && (
                <Text style={tw`text-danger text-[13px] mt-3`}>{error}</Text>
              )}
              <TouchableOpacity
                style={tw`bg-accent rounded-md py-3.5 items-center mt-5 ${
                  busy ? "opacity-60" : ""
                }`}
                onPress={() => void submitEmail()}
                disabled={busy}
              >
                <Text style={tw`text-white font-semibold text-[16px]`}>
                  {busy ? "Sending code…" : "Continue"}
                </Text>
              </TouchableOpacity>
            </>
          ) : step === "name" ? (
            <>
              <Text style={tw`text-[20px] font-bold text-ink mb-1`}>
                Looks like you're new here
              </Text>
              <Text style={tw`text-[14px] text-muted mb-5`}>
                There's no account for {email.trim()} yet. Add your name and
                we'll create one.
              </Text>
              <Text style={labelStyle}>Your name</Text>
              <TextInput
                style={inputStyle}
                placeholder="e.g. Priya Sharma"
                placeholderTextColor="#A7A399"
                autoComplete="name"
                value={name}
                onChangeText={setName}
                onSubmitEditing={() => void submitName()}
                returnKeyType="go"
                autoFocus
              />
              {error && (
                <Text style={tw`text-danger text-[13px] mt-3`}>{error}</Text>
              )}
              <TouchableOpacity
                style={tw`bg-accent rounded-md py-3.5 items-center mt-5 ${
                  busy ? "opacity-60" : ""
                }`}
                onPress={() => void submitName()}
                disabled={busy}
              >
                <Text style={tw`text-white font-semibold text-[16px]`}>
                  {busy ? "Creating account…" : "Create account"}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity style={tw`mt-4 items-center`} onPress={reset}>
                <Text style={tw`text-accent text-[14px]`}>
                  Use a different email
                </Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <Text style={tw`text-[20px] font-bold text-ink mb-1`}>
                Check your email
              </Text>
              <Text style={tw`text-[14px] text-muted mb-5`}>
                We sent a 6-digit code to {email.trim()}.
              </Text>
              {notice && (
                <Text style={tw`text-green text-[13px] mb-3`}>{notice}</Text>
              )}
              <Text style={labelStyle}>Code</Text>
              <TextInput
                ref={codeRef}
                style={[
                  inputStyle,
                  tw`text-[24px] tracking-[8px] text-center font-semibold`,
                ]}
                placeholder="••••••"
                placeholderTextColor="#A7A399"
                keyboardType="number-pad"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChangeText={(t) => setCode(t.replace(/\D/g, ""))}
                onSubmitEditing={() => void submitCode()}
              />
              {error && (
                <Text style={tw`text-danger text-[13px] mt-3`}>{error}</Text>
              )}
              <TouchableOpacity
                style={tw`bg-accent rounded-md py-3.5 items-center mt-5 ${
                  busy ? "opacity-60" : ""
                }`}
                onPress={() => void submitCode()}
                disabled={busy}
              >
                <Text style={tw`text-white font-semibold text-[16px]`}>
                  {busy
                    ? "Checking…"
                    : mode === "signup"
                      ? "Create account"
                      : "Sign in"}
                </Text>
              </TouchableOpacity>
              <View style={tw`flex-row justify-center mt-4`}>
                <TouchableOpacity onPress={() => void resend()}>
                  <Text style={tw`text-accent text-[14px]`}>Resend code</Text>
                </TouchableOpacity>
                <Text style={tw`text-faint mx-2`}>·</Text>
                <TouchableOpacity onPress={reset}>
                  <Text style={tw`text-accent text-[14px]`}>
                    Use a different email
                  </Text>
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>

        <Text style={tw`text-center text-faint text-[12px] mt-6`}>
          Free while in beta · No credit card needed
        </Text>
      </View>
    </KeyboardAvoidingView>
  );
}
