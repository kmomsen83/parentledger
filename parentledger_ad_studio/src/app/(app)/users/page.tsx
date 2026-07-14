"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";

type UserRow = {
  id: string;
  email: string;
  name: string | null;
  role: string;
  active: boolean;
  twoFactorEnabled: boolean;
  lockedUntil: string | null;
};

type InviteRow = {
  id: string;
  email: string;
  role: string;
  expiresAt: string;
  invitedBy: { email: string };
};

export default function UsersPage() {
  const queryClient = useQueryClient();
  const usersQuery = useQuery({
    queryKey: ["users"],
    queryFn: async () => {
      const res = await fetch("/api/users");
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Unable to load users");
      return json as { users: UserRow[]; invites: InviteRow[]; actorRole: string };
    },
  });
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("EDITOR");
  const [inviteUrl, setInviteUrl] = useState("");
  const [loading, setLoading] = useState(false);

  const users = usersQuery.data?.users || [];
  const invites = usersQuery.data?.invites || [];
  const actorRole = usersQuery.data?.actorRole || "";

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: ["users"] });
  }

  async function sendInvite() {
    setLoading(true);
    setInviteUrl("");
    const res = await fetch("/api/users", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, role }),
    });
    const json = await res.json();
    setLoading(false);
    if (!res.ok) {
      toast.error(json.error || "Invite failed");
      return;
    }
    setInviteUrl(json.inviteUrl);
    setEmail("");
    toast.success("Invitation created");
    refresh();
  }

  async function revokeInvite(inviteId: string) {
    const res = await fetch("/api/users", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ inviteId }),
    });
    if (!res.ok) {
      toast.error("Could not revoke invite");
      return;
    }
    toast.success("Invite revoked");
    refresh();
  }

  async function updateUser(userId: string, patch: Record<string, unknown>) {
    const res = await fetch("/api/users", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, ...patch }),
    });
    if (!res.ok) {
      const json = await res.json();
      toast.error(json.error || "Update failed");
      return;
    }
    toast.success("User updated");
    refresh();
  }

  const inviteRoleOptions =
    actorRole === "OWNER" ? ["ADMIN", "EDITOR", "VIEWER"] : ["EDITOR", "VIEWER"];

  if (usersQuery.isLoading) {
    return <div className="p-8 text-[#5D6D7E]">Loading users…</div>;
  }

  if (usersQuery.isError) {
    return (
      <div className="p-8 text-red-600">
        {(usersQuery.error as Error).message || "Unable to load users"}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[#148F77]">Administration</p>
        <h1 className="h-display text-4xl">Users & invitations</h1>
        <p className="mt-2 text-[#5D6D7E]">
          ParentLedger team access only. Invitations expire, are single-use, and are revocable.
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Invite teammate</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-[1fr_180px_auto]">
            <div className="space-y-2">
              <Label>Work email</Label>
              <Input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@parentledger.org"
              />
            </div>
            <div className="space-y-2">
              <Label>Role</Label>
              <select
                className="flex h-11 w-full rounded-xl border border-[#D6E3EE] bg-white px-3 text-sm"
                value={role}
                onChange={(e) => setRole(e.target.value)}
              >
                {inviteRoleOptions.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <Button disabled={loading || !email} onClick={sendInvite}>
                Send invite
              </Button>
            </div>
          </div>
          {inviteUrl ? (
            <p className="break-all rounded-xl bg-[#F8FBFD] p-3 text-xs text-[#5D6D7E]">
              Share this single-use link securely:{" "}
              <a className="text-[#1B4F72] underline" href={inviteUrl}>
                {inviteUrl}
              </a>
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Pending invitations</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {invites.length === 0 ? (
            <p className="text-sm text-[#5D6D7E]">No open invitations.</p>
          ) : (
            invites.map((invite) => (
              <div
                key={invite.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5EEF5] px-4 py-3"
              >
                <div>
                  <div className="font-medium">{invite.email}</div>
                  <div className="text-xs text-[#5D6D7E]">
                    {invite.role} · expires {new Date(invite.expiresAt).toLocaleString()} · by{" "}
                    {invite.invitedBy.email}
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => revokeInvite(invite.id)}>
                  Revoke
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Team members</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {users.map((user) => (
            <div
              key={user.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5EEF5] px-4 py-3"
            >
              <div>
                <div className="font-medium">
                  {user.name || user.email}{" "}
                  <Badge className="ml-2">{user.role}</Badge>
                  {!user.active ? <Badge variant="danger">Inactive</Badge> : null}
                  {user.twoFactorEnabled ? <Badge variant="success">2FA</Badge> : null}
                </div>
                <div className="text-xs text-[#5D6D7E]">{user.email}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                {user.role !== "OWNER" ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        updateUser(user.id, { active: !user.active, revokeSessions: true })
                      }
                    >
                      {user.active ? "Deactivate" : "Activate"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => updateUser(user.id, { revokeSessions: true })}
                    >
                      Revoke sessions
                    </Button>
                  </>
                ) : (
                  <span className="text-xs text-[#5D6D7E]">Protected owner account</span>
                )}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
