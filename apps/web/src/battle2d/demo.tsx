// Standalone preview of the 2D battle board. Open /demo2d.html?kind=land|sea|air|amphib|real|navy&seed=7&loc=<region>&east=1 while running `pnpm dev`.
// In dev, window.__b2dSeek(seconds) paints the board at that moment (used for screenshots).
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { Battle2D } from "./Battle2D";
import { demo } from "../combat3d/demo";
import { RULES } from "@game/engine";

function App() {
  const q = new URLSearchParams(location.search);
  const [kind, setKind] = useState(q.get("kind") ?? "land"); const [seed, setSeed] = useState(+(q.get("seed") ?? 7)); const [open, setOpen] = useState(true); const [n, setN] = useState(0);
  const rp = () => { const r = demo(kind, seed); const loc = q.get("loc"); if (loc) { r.loc = loc; r.terrain = RULES.regions[loc]?.terrain ?? r.terrain; r.name = RULES.regions[loc]?.name ?? loc; } return r; };
  return <>
    <div className="bar">{["land", "sea", "air", "amphib", "real", "navy"].map((k) => <button key={k} onClick={() => { setKind(k); setOpen(true); setN(n + 1); }}>{k}</button>)}<button onClick={() => { setSeed(seed + 1); setOpen(true); setN(n + 1); }}>seed {seed}+</button></div>
    {open && <Battle2D key={`${kind}${seed}${n}`} replay={rp()} outcome="Victory" onClose={() => setOpen(false)} />}
  </>;
}
createRoot(document.getElementById("root")!).render(<App />);
