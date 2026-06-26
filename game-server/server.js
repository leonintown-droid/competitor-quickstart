/* ============================================
   竞品认知·快速上手 - 排行榜后端
   零依赖, Turso HTTP API 直连, 数据永久保存

   部署: node server.js (无需 npm install)
   ============================================ */

const http = require("http");
const https = require("https");

const PORT = process.env.PORT || 3000;
const LEVEL_COUNT = 6;
const LB_DIFFS = ["advanced", "master"];

const TURSO_HOST = "leons-share-folder-leonintown-droid.aws-ap-northeast-1.turso.io";
const TURSO_TOKEN = "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJhIjoicnciLCJpYXQiOjE3ODI0NjUxOTYsImlkIjoiMDE5ZjAzMzMtZjUwMS03NTYxLWIwOGUtYTA3YWVlZGMxYjU3IiwicmlkIjoiYzEwM2Q4YzItZmIxOC00OWQ5LTlmNWEtMDZkNTI3NmVlNDE5In0.nha2SgTXmuWeiSMJMcFWXaCnPIf0R3rt4Gs7vWkChcr1f0_nKe5id46sP6EnNYGbU6HNLjRxWTBv3GpiYUSqDA";

// ---------- 建表(启动时执行一次) ----------
function tursoQuery(sql, args) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(args
      ? { statements: [{ sql, args }] }
      : { statements: [sql] });
    const req = https.request({
      hostname: TURSO_HOST, port: 443, path: "/v2/pipeline",
      method: "POST",
      headers: { "Authorization": "Bearer " + TURSO_TOKEN, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
    }, res => {
      let data = "";
      res.on("data", c => data += c);
      res.on("end", () => {
        try { resolve(JSON.parse(data)); }
        catch(e) { reject(e); }
      });
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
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
function json(res, data, status) {
  res.writeHead(status || 200, {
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
  var url = new URL(req.url, "http://localhost");
  var p = url.pathname;

  try {
    // --- 健康检查 ---
    if (p === "/api/health" && req.method === "GET") {
      var r = await tursoQuery("SELECT COUNT(*) AS c FROM scores");
      var cnt = 0;
      if (r.results && r.results[0] && r.results[0].rows) cnt = Number(r.results[0].rows[0][0].value || 0);
      return json(res, { ok: true, scores: cnt, levelCount: LEVEL_COUNT, storage: "turso" });
    }

    // --- 注册 ---
    if (p === "/api/register" && req.method === "POST") {
      var body = await readBody(req);
      if (!body.userId) return json(res, { error: "需要 userId" }, 400);
      return json(res, { ok: true, userId: body.userId.trim() });
    }

    // --- 获取排行榜 ---
    var lbMatch = p.match(/^\/api\/leaderboard\/(advanced|master)$/);
    if (lbMatch && req.method === "GET") {
      var diff = lbMatch[1];
      var r = await tursoQuery(
        "SELECT user_id, difficulty, level_index, score, recorded_at FROM scores WHERE difficulty=? ORDER BY user_id, level_index",
        [diff]
      );
      var allRows = [];
      if (r.results && r.results[0] && r.results[0].rows) {
        allRows = r.results[0].rows.map(function(row) {
          return { user_id: row[0].value, difficulty: row[1].value, level_index: row[2].value, score: row[3].value, recorded_at: row[4].value };
        });
      }
      var userIds = [];
      allRows.forEach(function(row) { if (userIds.indexOf(row.user_id) === -1) userIds.push(row.user_id); });
      var entries = userIds.map(function(uid) { return buildEntry(allRows, uid, diff); })
        .filter(function(e) { return e.firstScores.some(function(v) { return v != null; }); })
        .sort(function(a, b) { return (b.score - a.score) || (a.ts - b.ts); });
      return json(res, { entries: entries });
    }

    // --- 记录得分(首次锁定) ---
    if (p === "/api/score" && req.method === "POST") {
      var body = await readBody(req);
      var userId = body.userId, difficulty = body.difficulty, levelIndex = body.levelIndex, levelScore = body.levelScore;
      if (!userId || !difficulty || levelIndex == null || levelScore == null) return json(res, { error: "缺少字段" }, 400);
      if (LB_DIFFS.indexOf(difficulty) === -1) return json(res, { error: "无效 difficulty" }, 400);
      if (levelIndex < 0 || levelIndex >= LEVEL_COUNT) return json(res, { error: "levelIndex 超出范围" }, 400);
      var now = Math.floor(Date.now() / 1000);
      await tursoQuery(
        "INSERT OR IGNORE INTO scores(user_id,difficulty,level_index,score,recorded_at) VALUES(?,?,?,?,?)",
        [userId, difficulty, levelIndex, levelScore, now]
      );
      return json(res, { ok: true });
    }

    // --- 重置 ---
    if (p === "/api/reset" && req.method === "POST") {
      var body = await readBody(req);
      var userId = body.userId, difficulty = body.difficulty;
      if (!userId || !difficulty) return json(res, { error: "缺少字段" }, 400);
      if (LB_DIFFS.indexOf(difficulty) === -1) return json(res, { error: "无效 difficulty" }, 400);
      await tursoQuery("DELETE FROM scores WHERE user_id=? AND difficulty=?", [userId, difficulty]);
      return json(res, { ok: true });
    }

    json(res, { error: "not found" }, 404);
  } catch (e) {
    console.error(e);
    json(res, { error: String(e) }, 500);
  }
});

// ---------- 启动 ----------
tursoQuery("CREATE TABLE IF NOT EXISTS scores(user_id TEXT NOT NULL, difficulty TEXT NOT NULL, level_index INTEGER NOT NULL, score INTEGER NOT NULL, recorded_at INTEGER NOT NULL, PRIMARY KEY(user_id,difficulty,level_index))")
  .then(function(initResult) {
    console.log("Turso 建表完成, 启动服务...");
    server.listen(PORT, function() {
      console.log("✅ 排行榜后端(Turso直连版)已启动: http://localhost:" + PORT);
      console.log("   零依赖, 数据永久保存在 Turso 云端");
    });
  })
  .catch(function(e) {
    console.error("Turso 建表失败:", e);
    server.listen(PORT, function() {
      console.log("⚠️  排行榜后端已启动(建表失败): http://localhost:" + PORT);
    });
  });
