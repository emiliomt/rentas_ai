import http from "node:http";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const USERS = {
  "admin@demo.anzu.test": { id: "u-admin", pass: "demo-anzu-2026", perfil: { rol: "admin", propietario_id: null, nombre: "Operador" } },
  "maria.garza@demo.anzu.test": { id: "u-maria", pass: "demo-anzu-2026", perfil: { rol: "propietario", propietario_id: "p1", nombre: "María Garza" } },
  "huerfano@demo.anzu.test": { id: "u-orfan", pass: "demo-anzu-2026", perfil: null },
};
const byId = (id) => Object.entries(USERS).find(([, u]) => u.id === id);
const userOf = (req) => { const t = (req.headers.authorization || "").replace("Bearer ", ""); try { return byId(JSON.parse(Buffer.from(t.split(".")[1], "base64url")).sub); } catch { return null; } };
const send = (res, code, body) => { res.writeHead(code, { "content-type": "application/json" }); res.end(body === undefined ? "" : JSON.stringify(body)); };
http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  let raw = ""; req.on("data", (d) => (raw += d)).on("end", () => {
    if (url.pathname === "/auth/v1/token") {
      const { email, password } = JSON.parse(raw); const u = USERS[email];
      if (!u || u.pass !== password) return send(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials" });
      const now = Math.floor(Date.now() / 1000);
      const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: u.id, role: "authenticated", exp: now + 3600, aud: "authenticated" })}.sig`;
      return send(res, 200, { access_token: jwt, token_type: "bearer", expires_in: 3600, expires_at: now + 3600, refresh_token: "r-" + u.id,
        user: { id: u.id, aud: "authenticated", email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } });
    }
    if (url.pathname === "/auth/v1/user") { const e = userOf(req); return e ? send(res, 200, { id: e[1].id, aud: "authenticated", email: e[0], app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() }) : send(res, 401, { msg: "bad jwt" }); }
    if (url.pathname === "/auth/v1/logout") return send(res, 204);
    if (url.pathname === "/rest/v1/profiles") {
      const id = (url.searchParams.get("id") || "").replace("eq.", ""); const e = byId(id);
      return e && e[1].perfil ? send(res, 200, e[1].perfil) : send(res, 406, { code: "PGRST116", message: "no rows" });
    }
    if (url.pathname === "/rest/v1/propiedades") return send(res, 200, [{ id: "pp1", nombre: "[FICTICIO] Colotlán", ciudad: "Colotlán", unidades: [{ id: "u1", identificador: "Casa 1", estado: "rentada" }, { id: "u2", identificador: "Casa 3", estado: "vacia" }] }]);
    send(res, 404, {});
  });
}).listen(54321, () => console.log("mock listo"));
