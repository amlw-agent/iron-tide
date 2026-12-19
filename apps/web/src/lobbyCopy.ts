// P1 (candidate 2): what a lobby says after a block between two players already in it. iOS: ServerLobbyView.blockedNote
// and OnlineService.removedFromLobby, word for word.
/** For the player who blocked someone in this lobby: what they can do (only they see it). */
export const blockedInLobbyNote = (isHost: boolean, who: string) => isHost
  ? `You've blocked ${who}. They stay in this lobby unless you remove them; if you do, they're only told they were removed.`
  : `You've blocked ${who}. You can leave this lobby; leaving costs you nothing.`;
/** For a player the host removed: nothing about why. */
export const REMOVED_FROM_LOBBY = "You were removed from the lobby.";
