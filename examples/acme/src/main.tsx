import { createRoot } from "react-dom/client";
import { Dashboard } from "./Dashboard";
import "./style.css";

const me: { id: string } = await (await fetch("/api/me")).json();
createRoot(document.getElementById("root")!).render(<Dashboard user={me.id} />);
