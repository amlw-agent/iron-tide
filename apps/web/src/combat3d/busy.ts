// Tiny flag (no three.js import) so the bot loop can wait while a battle cinematic is on screen.
let busy = false;
export const setCinematicBusy = (v: boolean) => { busy = v; };
export const isCinematicBusy = () => busy;
