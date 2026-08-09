import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  Authenticated,
  Unauthenticated,
  AuthLoading,
  useQuery,
  useMutation,
} from "convex/react";
import { api } from "../../convex/_generated/api";
import { Ensured } from "./App";
import { AuthForm } from "./AuthScreen";
import { FullScreenLoader, SparkMark, initials, avatarColor } from "./ui";

export default function InvitePage() {
  const { token } = useParams();
  const preview = useQuery(api.invites.preview, { token: token ?? "" });

  if (preview === undefined) return <FullScreenLoader />;

  if (preview === null) {
    // Deliberately the same page for revoked, replaced, and mistyped tokens —
    // it never confirms whether a workspace or chat exists behind the link.
    return (
      <div className="invite-screen">
        <div className="invite-card">
          <SparkMark size={44} />
          <h1>This invite link isn&rsquo;t valid</h1>
          <p className="invite-sub">
            The link may have been revoked or replaced with a new one, or it
            was copied incorrectly. Ask the person who invited you for a fresh
            link — if you already joined, your access still works.
          </p>
          <a className="btn" href={import.meta.env.BASE_URL}>
            Go to your workspace
          </a>
        </div>
      </div>
    );
  }

  const headline = preview.channelName
    ? `#${preview.channelName} in ${preview.workspaceName}`
    : preview.workspaceName;

  return (
    <>
      <AuthLoading>
        <FullScreenLoader />
      </AuthLoading>
      <Unauthenticated>
        <div className="invite-screen">
          <div className="invite-intro">
            <SparkMark size={40} />
            <p className="invite-kicker">
              {preview.invitedBy
                ? `${preview.invitedBy} invited you to join`
                : "You’ve been invited to join"}
            </p>
            <h1>{headline}</h1>
            <p className="invite-sub">
              Create your account to accept the invitation — or sign in if you
              already have one.
            </p>
          </div>
          {/* Invite joiners are almost always new here: default to sign-up so
              the first Clerk call is account creation, not a doomed sign-in
              probe (which 4xxs in the console for unknown emails). */}
          <AuthForm intent="signup" />
        </div>
      </Unauthenticated>
      <Authenticated>
        <Ensured>
          <AcceptScreen
            token={token ?? ""}
            workspaceName={preview.workspaceName}
            channelName={preview.channelName}
            invitedBy={preview.invitedBy}
            isGuestInvite={preview.role === "guest"}
          />
        </Ensured>
      </Authenticated>
    </>
  );
}

function AcceptScreen({
  token,
  workspaceName,
  channelName,
  invitedBy,
  isGuestInvite,
}: {
  token: string;
  workspaceName: string;
  channelName: string | null;
  invitedBy: string | null;
  isGuestInvite: boolean;
}) {
  const accept = useMutation(api.invites.accept);
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function join() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const { workspaceId, channelId } = await accept({ token });
      localStorage.setItem("spark:lastWorkspace", workspaceId);
      if (channelId) {
        navigate(`/w/${workspaceId}/c/${channelId}`, { replace: true });
      } else {
        navigate(`/w/${workspaceId}`, { replace: true });
      }
    } catch {
      setError("Couldn't accept this invite. It may have been revoked.");
      setBusy(false);
    }
  }

  return (
    <div className="invite-screen">
      <div className="invite-card">
        <span
          className="ws-badge"
          style={{ background: avatarColor(workspaceName) }}
        >
          {initials(workspaceName)}
        </span>
        <p className="invite-kicker">
          {invitedBy ? `${invitedBy} invited you to join` : "You’re invited to join"}
        </p>
        <h1>{workspaceName}</h1>
        <p className="invite-sub">
          {isGuestInvite && channelName
            ? `You'll join as a guest with access to #${channelName}.`
            : "You'll join as a member with access to all public channels."}
        </p>
        <button className="btn btn-lg" onClick={() => void join()} disabled={busy}>
          {busy ? "Joining…" : `Join ${workspaceName}`}
        </button>
        {error && <p className="form-error">{error}</p>}
      </div>
    </div>
  );
}
