import { createServer } from "vite";
import { app } from "./app";

// Sign in with /login/ana or /login/bo.
app.get("/login/:user", (req, res) => { res.setHeader("set-cookie", `user=${encodeURIComponent(req.params.user)}; Path=/; HttpOnly; SameSite=Lax`); res.redirect("/"); });
app.get("/", (req, res, next) => (req.headers.cookie?.includes("user=") ? next() : res.redirect("/login/ana")));

const vite = await createServer({ server: { middlewareMode: true }, appType: "spa" });
app.use(vite.middlewares);
const port = Number(process.env.PORT ?? 3000);
app.listen(port, () => console.log(`http://localhost:${port}/login/ana sees everything, and http://localhost:${port}/login/bo sees the warehouse's part`));
