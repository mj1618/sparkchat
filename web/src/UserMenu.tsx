import { useEffect, useRef, useState, type FormEvent } from "react";
import { useClerk, useUser } from "@clerk/clerk-react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Avatar, Modal, SignOutIcon, UserIcon } from "./ui";

/**
 * Custom account menu in the workspace rail — replaces Clerk's prebuilt
 * UserButton (which clashed with the shell and leaked a "Development mode"
 * banner). Name, email, manage account, sign out. Nothing else.
 */
export default function UserMenu({
  name,
  email,
  imageUrl,
}: {
  name: string;
  email?: string | null;
  imageUrl?: string | null;
}) {
  const { signOut } = useClerk();
  const [open, setOpen] = useState(false);
  const [account, setAccount] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node))
        setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="user-menu-wrap" ref={wrapRef}>
      <button
        className="rail-user-btn"
        title={name}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Avatar name={name} imageUrl={imageUrl} size={30} />
      </button>

      {open && (
        <div className="user-menu" role="menu">
          <div className="user-menu-head">
            <Avatar name={name} imageUrl={imageUrl} size={36} />
            <div className="user-menu-id">
              <span className="user-menu-name">{name}</span>
              {email && <span className="user-menu-email">{email}</span>}
            </div>
          </div>
          <button
            className="user-menu-item"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              setAccount(true);
            }}
          >
            <UserIcon />
            <span>Manage account</span>
          </button>
          <button
            className="user-menu-item"
            role="menuitem"
            onClick={() => {
              void signOut();
            }}
          >
            <SignOutIcon />
            <span>Sign out</span>
          </button>
        </div>
      )}

      {account && (
        <AccountModal
          currentName={name}
          email={email}
          onClose={() => setAccount(false)}
        />
      )}
    </div>
  );
}

function AccountModal({
  currentName,
  email,
  onClose,
}: {
  currentName: string;
  email?: string | null;
  onClose: () => void;
}) {
  const { user } = useUser();
  const updateName = useMutation(api.users.updateName);
  const [name, setName] = useState(currentName);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const clean = name.trim();
    if (!clean || busy) return;
    if (clean === currentName) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      // Convex first (drives the whole UI), then Clerk for the next session.
      await updateName({ name: clean });
      if (user) {
        const parts = clean.split(/\s+/).filter(Boolean);
        await user.update({
          firstName: parts[0] ?? clean,
          lastName: parts.slice(1).join(" ") || ".",
        });
      }
      onClose();
    } catch {
      setError("Couldn't save your name. Try again.");
      setBusy(false);
    }
  }

  return (
    <Modal title="Manage account" onClose={onClose}>
      <form className="stack" onSubmit={(e) => void submit(e)}>
        <label className="field-label" htmlFor="acct-name">
          Display name
        </label>
        <input
          id="acct-name"
          className="input"
          value={name}
          maxLength={60}
          autoFocus
          onChange={(e) => setName(e.target.value)}
        />
        <label className="field-label">Email</label>
        <input className="input" value={email ?? ""} readOnly disabled />
        {error && <p className="form-error">{error}</p>}
        <button className="btn" type="submit" disabled={!name.trim() || busy}>
          {busy ? "Saving…" : "Save changes"}
        </button>
      </form>
    </Modal>
  );
}
