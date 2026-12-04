import { DurableObject } from "cloudflare:workers";

// ---- helpers --------------------------------------------------------------
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const unhex = (s) => new Uint8Array(s.match(/../g).map((h) => parseInt(h, 16)));
const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...headers } });

async function hashPassword(password, saltHex) {
  const salt = saltHex ? unhex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" }, key, 256);
  return { salt: hex(salt), hash: hex(bits) };
}
const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));

// ---- database (Durable Object with SQLite) --------------------------------
export class Database extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'todo', created_at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS tasks_user ON tasks(user_id);
    `);
  }
  async signup(email, password) {
    if (this.sql.exec("SELECT 1 FROM users WHERE email=?", email).toArray().length) return { error: "Email already registered", status: 409 };
    const { salt, hash } = await hashPassword(password);
    const id = this.sql.exec("INSERT INTO users(email,salt,hash,created_at) VALUES(?,?,?,?) RETURNING id", email, salt, hash, Date.now()).one().id;
    return this.#session(id, email);
  }
  async login(email, password) {
    const u = this.sql.exec("SELECT * FROM users WHERE email=?", email).toArray()[0];
    const { hash } = await hashPassword(password, u?.salt || "00".repeat(16));
    if (!u || hash !== u.hash) return { error: "Wrong email or password", status: 401 };
    return this.#session(u.id, u.email);
  }
  async #session(userId, email) {
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    this.sql.exec("INSERT INTO sessions VALUES(?,?,?)", await sha256(token), userId, Date.now() + 7 * 864e5);
    return { token, email };
  }
  async whoami(token) {
    const th = await sha256(token);
    const r = this.sql.exec("SELECT u.id,u.email FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?", th, Date.now()).toArray()[0];
    return r || null;
  }
  async logout(token) { this.sql.exec("DELETE FROM sessions WHERE token_hash=?", await sha256(token)); }
  list(uid) { return this.sql.exec("SELECT id,title,status FROM tasks WHERE user_id=? ORDER BY id DESC", uid).toArray(); }
  add(uid, title) { return this.sql.exec("INSERT INTO tasks(user_id,title,created_at) VALUES(?,?,?) RETURNING id,title,status", uid, title, Date.now()).one(); }
  update(uid, id, status) { this.sql.exec("UPDATE tasks SET status=? WHERE id=? AND user_id=?", status, id, uid); }
  remove(uid, id) { this.sql.exec("DELETE FROM tasks WHERE id=? AND user_id=?", id, uid); }
  stats(uid) { return this.sql.exec("SELECT status, COUNT(*) AS n FROM tasks WHERE user_id=? GROUP BY status", uid).toArray(); }
}

// ---- HTTP layer -----------------------------------------------------------
const cookie = (req) => (req.headers.get("cookie") || "").match(/(?:^|; )sid=([a-f0-9]+)/)?.[1];
const setCookie = (token, age) => `sid=${token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${age}`;
const validEmail = (e) => typeof e === "string" && e.length < 255 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e);

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(req);
    const db = env.DB.get(env.DB.idFromName("main"));
    const route = `${req.method} ${url.pathname}`;
    let body = {};
    if (req.method !== "GET") { try { body = await req.json(); } catch { return json({ error: "Invalid JSON" }, 400); } }

    if (route === "POST /api/signup" || route === "POST /api/login") {
      const email = String(body.email || "").trim().toLowerCase(), password = String(body.password || "");
      if (!validEmail(email)) return json({ error: "Enter a valid email" }, 400);
      if (route.endsWith("signup") && (password.length < 8 || password.length > 200)) return json({ error: "Password must be 8+ characters" }, 400);
      const r = route.endsWith("signup") ? await db.signup(email, password) : await db.login(email, password);
      if (r.error) return json({ error: r.error }, r.status);
      return json({ email: r.email }, 200, { "set-cookie": setCookie(r.token, 7 * 86400) });
    }

    const token = cookie(req);
    const me = token ? await db.whoami(token) : null;
    if (route === "GET /api/me") return me ? json({ email: me.email }) : json({ error: "Not signed in" }, 401);
    if (route === "POST /api/logout") { if (token) await db.logout(token); return json({ ok: true }, 200, { "set-cookie": setCookie("", 0) }); }
    if (!me) return json({ error: "Not signed in" }, 401);

    if (route === "GET /api/tasks") return json({ tasks: await db.list(me.id), stats: await db.stats(me.id) });
    if (route === "POST /api/tasks") {
      const title = String(body.title || "").trim().slice(0, 200);
      if (!title) return json({ error: "Title required" }, 400);
      return json(await db.add(me.id, title), 201);
    }
    const m = url.pathname.match(/^\/api\/tasks\/(\d+)$/);
    if (m && req.method === "PATCH") {
      if (!["todo", "doing", "done"].includes(body.status)) return json({ error: "Bad status" }, 400);
      await db.update(me.id, +m[1], body.status); return json({ ok: true });
    }
    if (m && req.method === "DELETE") { await db.remove(me.id, +m[1]); return json({ ok: true }); }
    return json({ error: "Not found" }, 404);
  },
};
