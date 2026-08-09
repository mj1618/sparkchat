import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { FullScreenLoader, SparkMark } from "./ui";

export default function Home() {
  const workspaces = useQuery(api.workspaces.listMine);
  const navigate = useNavigate();

  useEffect(() => {
    if (!workspaces || workspaces.length === 0) return;
    const last = localStorage.getItem("spark:lastWorkspace");
    const target = workspaces.find((w) => w._id === last) ?? workspaces[0];
    navigate(`/w/${target._id}`, { replace: true });
  }, [workspaces, navigate]);

  if (workspaces === undefined) return <FullScreenLoader />;
  if (workspaces.length > 0) return <FullScreenLoader />;
  return <CreateWorkspace />;
}

export function CreateWorkspaceForm({
  onDone,
  autoFocus,
}: {
  onDone?: () => void;
  autoFocus?: boolean;
}) {
  const create = useMutation(api.workspaces.create);
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      const { workspaceId, generalChannelId } = await create({ name: trimmed });
      localStorage.setItem("spark:lastWorkspace", workspaceId);
      onDone?.();
      navigate(`/w/${workspaceId}/c/${generalChannelId}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <label className="field-label" htmlFor="ws-name">
        Workspace name
      </label>
      <input
        id="ws-name"
        className="input"
        placeholder="e.g. Acme Landscaping"
        value={name}
        maxLength={60}
        autoFocus={autoFocus}
        onChange={(e) => setName(e.target.value)}
      />
      <button className="btn" type="submit" disabled={!name.trim() || busy}>
        {busy ? "Creating…" : "Create workspace"}
      </button>
    </form>
  );
}

function CreateWorkspace() {
  return (
    <div className="onboard-screen">
      <div className="onboard-card">
        <SparkMark size={48} />
        <h1>Create your workspace</h1>
        <p className="onboard-sub">
          A workspace is where your team talks — channels, direct messages and
          files, all in one place.
        </p>
        <CreateWorkspaceForm autoFocus />
        <p className="onboard-hint">
          Joining an existing team? Ask a teammate for an invite link instead.
        </p>
      </div>
    </div>
  );
}
