// Friends and game invites for online play (server: apps/server/src/lobby.ts). Updates arrive live over the socket.
import { useCallback, useEffect, useState } from "react";
import { api } from "./api";
import { watchUser } from "./live";
import { AVATARS } from "./Account";

export interface Friend { id: string; handle: string; name: string; avatar: string; online: boolean }
interface FriendLists { friends: Friend[]; incoming: Friend[]; outgoing: Friend[] }
export interface Invite { id: number; gameId: string; name: string; status: string; group: number; groupLabel: string; from: { handle: string; name: string } }

export function useFriends() {
  const [lists, setLists] = useState<FriendLists>({ friends: [], incoming: [], outgoing: [] });
  const [invites, setInvites] = useState<Invite[]>([]);
  const load = useCallback(async () => {
    const [f, i] = await Promise.all([api<FriendLists>("GET", "/friends").catch(() => null), api<{ invites: Invite[] }>("GET", "/invites").catch(() => null)]);
    if (f) setLists(f);
    if (i) setInvites(i.invites);
  }, []);
  useEffect(() => {
    void load();
    const stop = watchUser(() => void load());
    const t = setInterval(load, 60000);
    return () => { stop(); clearInterval(t); };
  }, [load]);
  return { ...lists, invites, reload: load };
}

const who = (f: Friend) => <span><span className="avatar">{AVATARS[f.avatar] ?? ""}</span> {f.name} <small>@{f.handle}</small>{f.online && <small className="online"> · online</small>}</span>;

export function FriendsPanel({ data, open }: { data: ReturnType<typeof useFriends>; open: (id: string) => void }) {
  const [handle, setHandle] = useState("");
  const [msg, setMsg] = useState("");
  /** The handle a "Request sent" message is about: the message follows the request once the lists change. */
  const [sent, setSent] = useState<{ handle: string; seen: boolean } | null>(null);
  const add = async () => {
    setMsg(""); setSent(null);
    const h = handle.trim().replace(/^@/, "");
    try {
      const r = await api<{ status: string }>("POST", "/friends", { handle: h });
      setMsg(r.status === "accepted" ? `You and @${h} are now friends.` : `Request sent to @${h}.`);
      if (r.status !== "accepted") setSent({ handle: h.toLowerCase(), seen: false });
      setHandle(""); void data.reload();
    } catch (e: any) { setMsg(e.message); }
  };
  // accepted (live update or the next refresh): say so; declined or cancelled: drop the stale "Request sent"
  useEffect(() => {
    if (!sent) return;
    const is = (f: Friend) => f.handle.toLowerCase() === sent.handle;
    if (data.friends.some(is)) { setMsg(`You and @${sent.handle} are now friends.`); setSent(null); }
    else if (data.outgoing.some(is)) { if (!sent.seen) setSent({ ...sent, seen: true }); }
    else if (sent.seen) { setMsg(""); setSent(null); }
  }, [data.friends, data.outgoing, sent]);
  const act = async (method: string, path: string) => { setMsg(""); try { await api(method, path); } catch (e: any) { setMsg(e.message); } void data.reload(); };
  return <>
    {data.invites.length > 0 && <>
      <h3 className="sect">Invitations</h3>
      <div className="glist">{data.invites.map((i) => (
        <div key={i.id} className="grow mine">
          <b>{i.name}</b><span>@{i.from.handle} invited you to play {i.groupLabel}</span>
          <div className="row">
            <button className="primary" onClick={async () => { try { const r = await api<{ id: string }>("POST", `/invites/${i.id}/accept`); open(r.id); } catch (e: any) { setMsg(e.message); void data.reload(); } }}>Accept</button>
            <button onClick={() => act("POST", `/invites/${i.id}/decline`)}>Decline</button>
          </div>
        </div>))}</div>
    </>}
    <h3 className="sect">Friends</h3>
    {data.incoming.map((f) => <div key={f.id} className="row">{who(f)}
      <button className="primary" onClick={() => act("POST", `/friends/${f.id}/accept`)}>Accept</button>
      <button onClick={() => act("DELETE", `/friends/${f.id}`)}>Decline</button></div>)}
    {!data.friends.length && !data.incoming.length && <p className="note">No friends yet. Add someone by their handle.</p>}
    {data.friends.map((f) => <div key={f.id} className="row">{who(f)}
      <button className="linkish" onClick={() => act("DELETE", `/friends/${f.id}`)}>Remove</button></div>)}
    {data.outgoing.map((f) => <div key={f.id} className="row">{who(f)}<small className="note">request sent</small>
      <button className="linkish" onClick={() => act("DELETE", `/friends/${f.id}`)}>Cancel</button></div>)}
    <div className="row"><input placeholder="Friend's handle, e.g. @ann_1234" value={handle} onChange={(e) => setHandle(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && handle.trim()) void add(); }} />
      <button onClick={add} disabled={!handle.trim()}>Add friend</button></div>
    {msg && <div className="note">{msg}</div>}
  </>;
}
