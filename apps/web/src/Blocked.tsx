// Blocked players, with Unblock, in the account panel. iOS: BlockedPlayersView in ChatView.swift (chat's Safety menu).
// The list is the server's (GET /blocks), so a block made on any device shows here and updates live ("blocks" event).
import { useCallback, useEffect, useId, useState } from "react";
import { watchUser } from "./live";
import { COPY, listBlocked, safetyFailure, unblockPlayer, type BlockedPlayer } from "./safety";
import "./safety.css";

export function BlockedPlayers() {
  const [list, setList] = useState<BlockedPlayer[] | null>(null);
  const [msg, setMsg] = useState("");
  const head = useId();
  const load = useCallback(() => listBlocked().then(setList).catch(() => setList((l) => l ?? [])), []);
  useEffect(() => { void load(); return watchUser((what) => { if (what === "blocks") void load(); }); }, [load]);
  const unblock = async (p: BlockedPlayer) => {
    setMsg("");
    try { await unblockPlayer(p.id); setMsg(`@${p.handle} unblocked.`); }
    catch (e) { setMsg(safetyFailure(e, "unblock").message); }
    void load();
  };
  return <section className="blocked" aria-labelledby={head}>
    <h3 className="sect" id={head}>Blocked players{list?.length ? ` (${list.length})` : ""}</h3>
    {list === null ? <div className="note" role="status">Loading…</div>
      : !list.length ? <div className="note">You haven't blocked anyone.</div>
      : list.map((p) => <div key={p.id} className="brow">
        <span>{p.name} <small>@{p.handle}</small></span>
        <button onClick={() => unblock(p)} aria-label={`Unblock @${p.handle}`}>Unblock</button>
      </div>)}
    <div className="note">{COPY.blockedListNote}</div>
    <div className="note" role="status">{msg}</div>
  </section>;
}
