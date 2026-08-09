import { Component, useEffect, useState, type ReactNode } from "react";
import { Routes, Route, Navigate, useSearchParams } from "react-router-dom";
import {
  Authenticated,
  Unauthenticated,
  AuthLoading,
  useMutation,
} from "convex/react";
import { SignIn, SignUp } from "@clerk/clerk-react";
import { api } from "../../convex/_generated/api";
import { FullScreenLoader, SparkMark } from "./ui";
import Home from "./Home";
import WorkspacePage from "./WorkspacePage";
import InvitePage from "./InvitePage";

export default function App() {
  return (
    <ErrorBoundary>
      <Routes>
        <Route path="/invite/:token" element={<InvitePage />} />
        <Route path="/signup" element={<SignUpScreen />} />
        <Route path="/*" element={<MainApp />} />
      </Routes>
    </ErrorBoundary>
  );
}

function MainApp() {
  return (
    <>
      <AuthLoading>
        <FullScreenLoader />
      </AuthLoading>
      <Unauthenticated>
        <SignInScreen />
      </Unauthenticated>
      <Authenticated>
        <Ensured>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/w/:workspaceId" element={<WorkspacePage />} />
            <Route
              path="/w/:workspaceId/c/:channelId"
              element={<WorkspacePage />}
            />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Ensured>
      </Authenticated>
    </>
  );
}

export function signUpPath(next?: string): string {
  const base = `${import.meta.env.BASE_URL}signup`;
  return next ? `${base}?next=${encodeURIComponent(next)}` : base;
}

export function AuthBrand() {
  return (
    <div className="auth-brand">
      <SparkMark size={44} />
      <div>
        <div className="auth-title">Spark Chat</div>
        <div className="auth-tagline">Team chat that just works</div>
      </div>
    </div>
  );
}

function SignInScreen() {
  return (
    <div className="auth-screen">
      <AuthBrand />
      <SignIn routing="hash" signUpUrl={signUpPath()} />
    </div>
  );
}

function SignUpScreen() {
  const [params] = useSearchParams();
  const raw = params.get("next") ?? "/";
  const next = raw.startsWith("/") && !raw.startsWith("//") ? raw : "/";
  return (
    <>
      <AuthLoading>
        <FullScreenLoader />
      </AuthLoading>
      <Unauthenticated>
        <div className="auth-screen">
          <AuthBrand />
          <SignUp
            routing="hash"
            signInUrl={import.meta.env.BASE_URL + next.slice(1)}
            forceRedirectUrl={import.meta.env.BASE_URL + next.slice(1)}
          />
        </div>
      </Unauthenticated>
      <Authenticated>
        <Navigate to={next} replace />
      </Authenticated>
    </>
  );
}

/**
 * Runs users.ensureUser once after auth, then keeps a presence heartbeat.
 * Children render only after the user row exists, so member-gated queries
 * never fire early.
 */
export function Ensured({ children }: { children: ReactNode }) {
  const ensureUser = useMutation(api.users.ensureUser);
  const heartbeat = useMutation(api.users.heartbeat);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    ensureUser()
      .then(() => {
        if (!cancelled) setReady(true);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [ensureUser]);

  useEffect(() => {
    if (!ready) return;
    heartbeat().catch(() => {});
    const id = setInterval(() => heartbeat().catch(() => {}), 30_000);
    return () => clearInterval(id);
  }, [ready, heartbeat]);

  if (!ready) return <FullScreenLoader />;
  return <>{children}</>;
}

class ErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="screen-center">
          <div className="error-card">
            <SparkMark size={36} />
            <h1>Something went sideways</h1>
            <p>
              You may not have access to that page anymore, or the link is out
              of date.
            </p>
            <button
              className="btn"
              onClick={() => {
                window.location.href = import.meta.env.BASE_URL;
              }}
            >
              Back to Spark Chat
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
