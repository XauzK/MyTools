const DEFAULT_TURSO_URL = "https://xoffice-xauz.aws-ap-south-1.turso.io";
const PIN_SALT = "xauz-office-pin-v1:";
const EXPECTED_PIN_HASH = "23f7decf6d0f68e1";

const SEED_ACCOUNTS = [
  ["024S221001001010001", "Direction|Salary|01"],
  ["024S221001001010024", "DIR|ORE|24"],
  ["024S221001001020001", "ADM|Salary|01"],
  ["024S221001001020024", "ADM|F&L|24"],
  ["024S221001001020149", "ADM|ORE|149"],
  ["024S221001104010029", "MSD|R&M|029"],
  ["024S221001110010001", "HOSP|Salary|01"],
  ["024S221001110010029", "HOSP|R&M|29"],
  ["024S221001110010049", "HOSP|ORE|049"],
  ["024S221001110010149", "HOSP|ORE DIET|149"],
  ["024S221003102010001", "SHC|Salary|01"],
  ["024S221003102010006", "SHC|MT/MTE|06"],
  ["024S221003102010049", "SHC|ORE|49"],
  ["024S221003103010001", "PHC|Salary|01"],
  ["024S221003103010006", "PHC|MT/MTE|06"],
  ["024S221003103010011", "PHC|TE|11"],
  ["024S221003103010049", "PHC|ORE|049"],
  ["024S221006101010001", "NLCP|Salary|01"],
  ["024S221006101030001", "TB|Salary|01"],
  ["024S221006101040001", "Control of Epidemic|Salary|01"],
  ["024S221006101080001", "NMEP|Salary|01"],
  ["024S221006104010001", "Drugs|Salary|01"],
  ["024S221006104010002", "Drugs|Wages|02"],
  ["024S221006104040002", "Drugs|Wages|02"],
  ["024S221100001020001", "ADM CSS|Salary|01"],
  ["024S221100101010001", "RFW|Salary|01"],
  ["024S221100103010001", "MCH|Salary|01"],
];

function hashPin(value) {
  const s = String(value || "");
  let h1 = 0xdeadbeef ^ PIN_SALT.length;
  let h2 = 0x41c6ce57 ^ s.length;
  const full = PIN_SALT + s;
  for (let i = 0; i < full.length; i++) {
    const ch = full.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0");
}

function normalizeTursoUrl(raw) {
  let u = String(raw || "").trim();
  if (!u) return DEFAULT_TURSO_URL;
  if (u.startsWith("libsql://")) u = "https://" + u.slice(9);
  else if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  return u.replace(/\/+$/, "");
}

function tursoArg(val) {
  if (val === null || val === undefined) return { type: "null" };
  if (typeof val === "number") {
    return Number.isInteger(val) ? { type: "integer", value: String(val) } : { type: "float", value: val };
  }
  return { type: "text", value: String(val) };
}

function decodeRows(resultObj) {
  const cols = resultObj.cols || [];
  const rows = resultObj.rows || [];
  return rows.map((cells) => {
    const obj = {};
    cols.forEach((col, i) => {
      const cell = cells[i];
      if (!cell || cell.type === "null") obj[col.name] = null;
      else if (cell.type === "integer") obj[col.name] = Number(cell.value);
      else obj[col.name] = cell.value;
    });
    return obj;
  });
}

async function runTurso(env, statements) {
  const token = String(env.TURSO_TOKEN || "").trim();
  if (!token) {
    const err = new Error("TURSO_TOKEN is not set in Cloudflare Variables and Secrets.");
    err.code = "MISSING_ENV";
    err.status = 503;
    throw err;
  }
  const baseUrl = normalizeTursoUrl(env.TURSO_URL || DEFAULT_TURSO_URL);
  const res = await fetch(`${baseUrl}/v2/pipeline`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      requests: [
        ...statements.map((s) => ({
          type: "execute",
          stmt: s.args && s.args.length ? { sql: s.sql, args: s.args.map(tursoArg) } : { sql: s.sql },
        })),
        { type: "close" },
      ],
    }),
  });
  if (res.status === 401 || res.status === 403) {
    const err = new Error("Turso token is invalid or expired.");
    err.status = 502;
    throw err;
  }
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    const err = new Error(`Turso HTTP ${res.status}${txt ? ": " + txt.slice(0, 100) : ""}`);
    err.status = 502;
    throw err;
  }
  const json = await res.json();
  const out = [];
  for (let i = 0; i < statements.length; i++) {
    const r = json.results && json.results[i];
    if (!r) throw new Error("Incomplete Turso pipeline response.");
    if (r.type === "error") {
      const msg = (r.error && r.error.message) || "Turso SQL error.";
      const err = new Error(msg);
      if (/UNIQUE constraint/i.test(msg)) err.status = 409;
      throw err;
    }
    out.push(decodeRows((r.response && r.response.result) || {}));
  }
  return out;
}

function jsonResp(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Office-Pin",
    },
  });
}

function isPinAuthorized(request, env) {
  const supplied = String(request.headers.get("X-Office-Pin") || "").trim();
  if (!supplied) return false;
  if (env.OFFICE_PIN) return supplied === String(env.OFFICE_PIN).trim();
  return hashPin(supplied) === EXPECTED_PIN_HASH;
}

const CREATE_TABLE_SQL =
  "CREATE TABLE IF NOT EXISTS accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))";
const SELECT_ALL_SQL = "SELECT id, code, name, created_at FROM accounts ORDER BY code ASC, id ASC";

async function ensureSeededAndList(env) {
  const initial = await runTurso(env, [{ sql: CREATE_TABLE_SQL }, { sql: SELECT_ALL_SQL }]);
  const rows = initial[1] || [];
  if (rows.length > 0) return rows;

  const placeholders = SEED_ACCOUNTS.map(() => "(?, ?)").join(", ");
  const args = SEED_ACCOUNTS.flat();
  const seeded = await runTurso(env, [
    { sql: `INSERT OR IGNORE INTO accounts (code, name) VALUES ${placeholders}`, args },
    { sql: SELECT_ALL_SQL },
  ]);
  return seeded[1] || [];
}

export async function onRequest(context) {
  const { request, env } = context;
  const method = request.method.toUpperCase();

  if (method === "OPTIONS") return jsonResp({ ok: true }, 204);

  try {
    if (method === "GET") {
      const accounts = await ensureSeededAndList(env);
      return jsonResp({ ok: true, accounts });
    }

    if (!isPinAuthorized(request, env)) {
      return jsonResp({ ok: false, error: "Valid Office PIN required.", code: "UNAUTHORIZED" }, 401);
    }

    if (method === "POST") {
      const body = await request.json().catch(() => ({}));
      const code = String(body.code || "").trim().toUpperCase().slice(0, 64);
      const name = String(body.name || "").trim().slice(0, 180);
      if (!code || !name) {
        return jsonResp({ ok: false, error: "Account Code and Account Name are required." }, 400);
      }
      await ensureSeededAndList(env);
      const results = await runTurso(env, [
        { sql: "INSERT INTO accounts (code, name) VALUES (?, ?)", args: [code, name] },
        { sql: SELECT_ALL_SQL },
      ]);
      return jsonResp({ ok: true, accounts: results[1] || [] }, 201);
    }

    if (method === "PATCH") {
      const body = await request.json().catch(() => ({}));
      const id = Number(body.id);
      const code = String(body.code || "").trim().toUpperCase().slice(0, 64);
      const name = String(body.name || "").trim().slice(0, 180);
      if (!Number.isInteger(id) || id <= 0 || !code || !name) {
        return jsonResp({ ok: false, error: "Valid account id, code, and name are required." }, 400);
      }
      const results = await runTurso(env, [
        { sql: "UPDATE accounts SET code = ?, name = ? WHERE id = ?", args: [code, name, id] },
        { sql: SELECT_ALL_SQL },
      ]);
      return jsonResp({ ok: true, accounts: results[1] || [] });
    }

    if (method === "DELETE") {
      const url = new URL(request.url);
      let id = Number(url.searchParams.get("id"));
      if (!id) {
        const body = await request.json().catch(() => ({}));
        id = Number(body.id);
      }
      if (!Number.isInteger(id) || id <= 0) {
        return jsonResp({ ok: false, error: "Valid account id is required." }, 400);
      }
      const results = await runTurso(env, [
        { sql: "DELETE FROM accounts WHERE id = ?", args: [id] },
        { sql: SELECT_ALL_SQL },
      ]);
      return jsonResp({ ok: true, accounts: results[1] || [] });
    }

    return jsonResp({ ok: false, error: "Method not allowed" }, 405);
  } catch (err) {
    return jsonResp(
      { ok: false, error: err.message || "Database error", code: err.code || "DB_ERROR" },
      err.status || 500
    );
  }
}
