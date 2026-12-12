import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Root } from "./Online";
import { App } from "./App";
import { ErrorBoundary } from "./ErrorBoundary";
import "@fontsource/inter/400.css";
import "@fontsource/inter/500.css";
import "@fontsource/inter/600.css";
import "./styles.css";
import "./design.css";

// Online play is shelved: it only appears with VITE_ONLINE=1 or ?online / ?join / ?game in the URL.
const q = new URLSearchParams(location.search);
const online = import.meta.env.VITE_ONLINE === "1" || q.has("online") || q.has("join") || q.has("game");
createRoot(document.getElementById("root")!).render(<StrictMode><ErrorBoundary label="the game" fullScreen>{online ? <Root /> : <App />}</ErrorBoundary></StrictMode>);
