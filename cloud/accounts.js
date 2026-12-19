import { DatabaseSync } from "node:sqlite";
import { randomBytes, scrypt, createHash, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { Problem } from "../web/plan.js";

const derive = promisify(scrypt);
const digest = (text) => createHash("sha256").update(text).digest("hex");
const lifetime = 12 * 3600;
export const COOKIE = "__Host-sender";
export const setCookie = (token) =>
  COOKIE +
  "=" +
  token +
  "; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=" +
  (token ? lifetime : 0);

export function sessionToken(cookies = "") {
  const item = cookies.split(/;\s*/).find((x) => x.startsWith(COOKIE + "="));
  const value = item?.slice(COOKIE.length + 1);
  return /^[a-f0-9]{64}$/.test(value || "") ? value : "";
}

export class Accounts {
  constructor(path) {
    this.db = new DatabaseSync(path);
    this.db.exec(
      "PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, name TEXT UNIQUE NOT NULL, salt BLOB NOT NULL, password_hash BLOB NOT NULL); CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL); CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);",
    );
    this.attempts = new Map();
    this.active = 0;
  }
  close() {
    this.db.close();
  }
  session(token) {
    if (!token) return null;
    const key = digest(token);
    const user = this.db
      .prepare(
        "SELECT u.name, u.id FROM sessions s JOIN users u ON u.id=s.user_id WHERE digest=? AND expires>?",
      )
      .get(key, Date.now());
    return user ? { ...user, key } : null;
  }
  // A delete and new signup may reuse a SQLite row id while scrypt is running.
  // Recheck the original record before issuing a session or committing a delete.
  matches(row, hash) {
    return (
      row &&
      timingSafeEqual(hash, row.password_hash) &&
      !!this.db
        .prepare("SELECT 1 FROM users WHERE id=? AND name=? AND salt=?")
        .get(row.id, row.name, row.salt)
    );
  }
  async remove(user, password) {
    if (typeof password !== "string" || password.length > 128) throw new Problem("badLogin");
    this.limit("delete:" + user.id, 5);
    const row = this.db.prepare("SELECT * FROM users WHERE id=?").get(user.id);
    if (!row) throw new Problem("badLogin");
    const hash = await derive(password, row.salt, 64, {
      N: 32768,
      r: 8,
      p: 3,
      maxmem: 64 * 1024 * 1024,
    });
    if (!this.matches(row, hash)) throw new Problem("badLogin");
    const keys = this.db.prepare("SELECT digest FROM sessions WHERE user_id=?").all(user.id);
    this.db.prepare("DELETE FROM users WHERE id=?").run(user.id);
    return keys.map((row) => row.digest);
  }
  revoke(token) {
    this.db.prepare("DELETE FROM sessions WHERE digest=?").run(digest(token));
  }
  limit(key, max) {
    const now = Date.now();
    for (const [k, item] of this.attempts) if (item.until <= now) this.attempts.delete(k);
    const bucket = this.attempts.get(key) || { count: 0, until: now + 600000 };
    if (this.attempts.size > 10000 || ++bucket.count > max) throw new Problem("rateLimited");
    this.attempts.set(key, bucket);
  }
  async authenticate(action, body, ip) {
    this.limit("ip:" + ip, 25);
    const name =
      typeof body.username === "string" ? body.username.normalize("NFKC").trim().toLowerCase() : "";
    const password = body.password;
    if (!/^[\p{L}\p{N}][\p{L}\p{N}_.-]{2,39}$/u.test(name)) throw new Problem("usernameFormat");
    if (
      typeof password !== "string" ||
      password.length < 12 ||
      password.length > 128 ||
      !password.trim()
    )
      throw new Problem("passwordFormat");
    if (!["signup", "signin"].includes(action)) throw new Problem("unsupported");
    const signup = action === "signup";
    this.limit("name:" + name, 10);
    if (signup) this.limit("new:" + ip, 5);
    if (this.active >= 4) throw new Problem("rateLimited");
    this.active++;
    try {
      const row = this.db.prepare("SELECT * FROM users WHERE name=?").get(name);
      const salt = signup || !row ? randomBytes(16) : row.salt;
      const hash = await derive(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 });
      let id = row?.id;
      if (signup) {
        const insert = this.db
          .prepare("INSERT OR IGNORE INTO users(name,salt,password_hash) VALUES (?,?,?)")
          .run(name, salt, hash);
        if (!insert.changes) throw new Problem("nameTaken");
        id = insert.lastInsertRowid;
      } else if (!this.matches(row, hash)) throw new Problem("badLogin");
      this.db.prepare("DELETE FROM sessions WHERE expires<=?").run(Date.now());
      const token = randomBytes(32).toString("hex");
      this.db
        .prepare("INSERT INTO sessions VALUES(?,?,?)")
        .run(digest(token), id, Date.now() + lifetime * 1000);
      return { name, token };
    } finally {
      this.active--;
    }
  }
}
