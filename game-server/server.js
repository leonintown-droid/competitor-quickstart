/* ============================================
   竞品认知·快速上手 - 排行榜后端
   Turso 云端 SQLite, 数据永久保存不丢失

   部署: node server.js
   ============================================ */

const http = require("http");

const PORT = process.env.PORT || 3000;
const LEVEL_COUNT = 6;
const LB_DIFFS = ["advanced", "master"];

// ---- 懒加载 Turso, 用 connection string 重试确保建表 ----
const TURSO_URL = process.env.TURSO_URL || "libsql://leons-share-folder-leonintown-droid.aws-ap-northeast-1.turso.io";
const TURSO_TOKEN = process.env.TURSO_TOKEN || "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJhIjoicnciLCJpYXQiOjE3ODI0NjUxOTYsImlkIjoiMDE5ZjAzMzMtZjUwMS03NTYxLWIwOGUtYTA3YWVlZGMxYjU3IiwicmlkIjoiYzEwM2Q4YzItZmIxOC00OWQ5LTlmNWEtMDZkNTI3NmVlNDE5In0.nha2SgTXmuWeiSMJMcFWXaCnPIf0R3rt4Gs7vWkChcr1f0_nKe5id46sP6EnNYGbU6HNLjRxWTBv3GpiYUSqDA";
let _db = null;
async function getDb() {
  if (_db) return _db;
  const { createClient } = require("@libsql/client");
  _db = createClient({ url: TURSO_URL, authToken: TURSO_TOKEN });
  await _db.execute(`
    CREATE TABLE IF NOT EXISTS scores (
      user_id     TEXT NOT NULL,
      difficulty  TEXT NOT NULL,
      level_index INTEGER NOT NULL,
      score       INTEGER NOT NULL,
      recorded_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, difficulty, level_index)
    )
  `);
  return _db;
}

// ---------- entry 构造 ----------
function buildEntry(rows, userId, diff) {
  const diffRows = rows.filter(r => r.user_id === userId && r.difficulty === diff);
  const firstScores = new Array(LEVEL_COUNT).fill(null);
  let latestTs = 0;
  diffRows.forEach(r => {
    if (r.level_index >= 0 && r.level_index < LEVEL_COUNT) firstScores[r.level_index] = r.score;
    if (r.recorded_at > latestTs) latestTs = r.recorded_at;
  });
  return {
    id: userId,
    firstScores,
    score: firstScores.reduce((s, v) => s + (v || 0), 0),
    allDone: firstScores.every(v => v != null),
    ts: latestTs || Math.floor(Date.now() / 1000)
  };
}

// ---------- 工具 ----------
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", c => { body += c; if (body.length > 1e5) reject("too large"); });
    req.on("end", () => { try { resolve(JSON.parse(body || "{}")); } catch (e) { resolve({}); } });
    req.on("error", reject);
  });
}
function json(res, data, status = 200) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type"
  });
  res.end(JSON.stringify(data));
}

// ---------- 路由 ----------
const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" });
    return res.end();
  }
  const url = new URL(req.url, "http://localhost");
  const p = url.pathname;

  try {
    // --- 健康检查 ---
    if (p === "/api/health" && req.method === "GET") {
      const db = await getDb();
      const r = await db.execute("SELECT COUNT(*) AS c FROM scores");
      const cnt = r.rows[0] ? Number(r.rows[0].c) : 0;
      return json(res, { ok: true, scores: cnt, levelCount: LEVEL_COUNT, storage: "turso" });
    }

    // --- 注册(兼容前端调用, 不需新建任何记录) ---
    if (p === "/api/register" && req.method === "POST") {
      const { userId } = await readBody(req);
      if (!userId) return json(res, { error: "需要 userId" }, 400);
      return json(res, { ok: true, userId: userId.trim() });
    }

    // --- 获取排行榜 ---
    const lbMatch = p.match(/^\/api\/leaderboard\/(advanced|master)$/);
    if (lbMatch && req.method === "GET") {
      const diff = lbMatch[1];
      const db = await getDb();
      const r = await db.execute("SELECT user_id, difficulty, level_index, score, recorded_at FROM scores WHERE difficulty=? ORDER BY user_id, level_index", [diff]);
      const allRows = r.rows.map(r => ({ user_id: r[0], difficulty: r[1], level_index: r[2], score: r[3], recorded_at: r[4] }));
      const userIds = [...new Set(allRows.map(r => r.user_id))];
      const entries = userIds.map(uid => buildEntry(allRows, uid, diff))
        .filter(e => e.firstScores.some(v => v != null))
        .sort((a, b) => (b.score - a.score) || (a.ts - b.ts));
      return json(res, { entries });
    }

    // --- 记录得分(首次锁定) ---
    if (p === "/api/score" && req.method === "POST") {
      const { userId, difficulty, levelIndex, levelScore } = await readBody(req);
      if (!userId || !difficulty || levelIndex == null || levelScore == null) return json(res, { error: "缺少字段" }, 400);
      if (!LB_DIFFS.includes(difficulty)) return json(res, { error: "无效 difficulty" }, 400);
      if (levelIndex < 0 || levelIndex >= LEVEL_COUNT) return json(res, { error: "levelIndex 超出范围" }, 400);
      const db = await getDb();
      const now = Math.floor(Date.now() / 1000);
      await db.execute(
        "INSERT OR IGNORE INTO scores(user_id,difficulty,level_index,score,recorded_at) VALUES(?,?,?,?,?)",
        [userId, difficulty, levelIndex, levelScore, now]
      );
      return json(res, { ok: true });
    }

    // --- 重置 ---
    if (p === "/api/reset" && req.method === "POST") {
      const { userId, difficulty } = await readBody(req);
      if (!userId || !difficulty) return json(res, { error: "缺少字段" }, 400);
      if (!LB_DIFFS.includes(difficulty)) return json(res, { error: "无效 difficulty" }, 400);
      const db = await getDb();
      await db.execute("DELETE FROM scores WHERE user_id=? AND difficulty=?", [userId, difficulty]);
      return json(res, { ok: true });
    }

    json(res, { error: "not found" }, 404);
  } catch (e) {
    console.error(e);
    json(res, { error: String(e) }, 500);
  }
});

getDb().then(() => {
  server.listen(PORT, () => {
    console.log("✅ 排行榜后端(Turso版)已启动: http://localhost:" + PORT);
    console.log("   数据永久保存在 Turso 云端, 不丢失!");
  });
});
