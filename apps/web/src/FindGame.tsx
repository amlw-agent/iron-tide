// Find a game, and what it tells the player before they press it: matchmaking always uses public games, so their game
// and their handle are listed under Open games. Also the line under New online game's Public switch. The same words
// are on iOS (OnlineLobbyView.findDisclosure and its Public footer) and in docs/PRIVACY.md, "Finding players".
import { useState } from "react";

/**
 * The handle the disclosure names: the one other players will see. That is the stored handle, unless the name filter
 * stars it out for everyone else (the server's handleShown, in the 0.3.0 candidate); then the starred form, since
 * that is what Open games will show. The account screen still shows the owner their stored handle.
 */
export const shownHandle = (me: { handle: string; handleShown?: string }) => me.handleShown ?? me.handle;

/** Said next to Find a game, before it is pressed. */
export const findDisclosure = (handle: string) =>
  `Your game and your handle (@${handle}) will appear in Open games, where any signed-in player can see and join it. ` +
  "To play only with people you invite, use New online game instead.";

/** Under New online game's Public switch. */
export const visibilityNote = (isPublic: boolean) => isPublic
  ? "Public: listed in Open games with your handle, where any signed-in player can see and join it."
  : "Invite only: only players you invite or give the link to can join. Switch Public on to list it in Open games.";

export function FindGame({ handle, onFind }: { handle: string; onFind: (players: number) => void }) {
  const [n, setN] = useState(2);
  return <div className="find-game">
    <div className="row"><span className="note">Find a game with other players:</span>
      <select aria-label="Players" value={n} onChange={(e) => setN(Number(e.target.value))}>{[2, 3, 4, 5].map((k) => <option key={k} value={k}>{k} players</option>)}</select>
      <button aria-describedby="find-game-note" onClick={() => onFind(n)}>Find a game</button></div>
    <p className="note" id="find-game-note">{findDisclosure(handle)}</p>
  </div>;
}

export function VisibilityNote({ isPublic }: { isPublic: boolean }) {
  return <p className="note" id="create-visibility-note">{visibilityNote(isPublic)}</p>;
}
