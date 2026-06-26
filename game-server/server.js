/* ============================================
   竞品认知·快速上手 - 排行榜后端 v4
   零依赖, Turso HTTP API 直连 + 调试端点
   ============================================ */

const http = require("http");
const https = require("https");

const PORT = process.env.PORT || 3000;
const LEVEL_COUNT = 6;
const LB_DIFFS = ["advanced", "master"];
const VERSION = "v4-debug";

const TURSO_HOST = "leons-share-folder-leonintown-droid.aws-ap-northeast-1.turso.io";
const TURSO_TOKEN = "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJhIjoicnciLCJpYXQiOjE3ODI0NjUxOTYsImlkIjoiMDE5ZjAzMzMtZjUwMS03NTYxLWIwOGUtYTA3YWVlZGMxYjU3IiwicmlkIjoiYzEwM2Q4YzItZmIxOC00OWQ5LTlmNWEtMDZkNTI3NmVlNDE5In0.nha2SgTXmuWeiSMJMcFWXaCnPIf0R3rt4Gs7vWkChcr1f0_nKe5id46sP6EnNYGbU6HNLjRxWTBv3GpiYUSqDA";

// ---------- Turso HTTP API ----------
function tursoQuery(sql, args) {
  return new Promise((resolve, reject) => {
    var body = args
      ? JSON.stringify({ statements: [{ sql: sql, args: args }] })
      : JSON.stringify({ statements: [sql] });
    var req = https.request({
      hostname: TURSO_HOST, port: 443, path: "/v2/pipeline",
      method: "POST",
      headers: {
        "Authorization": "Bearer " + TURSO_TOKEN,
        "Content-Type": "application/json",
        "Content-Length": Buffer.byteLength(body)
      }
    }, function(res) {
      var data = "";
      res.on("data", function(c) { data += c; });
      res.on("end", function() {
        try { var j = JSON.parse(data); resolve(j); }
        catch(e) { reject(new Error("JSON parse fail: " + data.substring(0,200))); }
      });
    });
    req.on("error", reject);
    req.setTimeout && req.setTimeout(15000, function() { req.destroy(); reject(new Error("Turso timeout")); });
    req.write(body);
    req.end();
  });
}

// ---------- entry 构造 ----------
function buildEntry(rows, userId, diff) {
  var dr = rows.filter(function(r) { return r.user_id === userId && r.difficulty === diff; });
  var firstScores = new Array(LEVEL_COUNT).fill(null);
  var latestTs = 0;
  dr.forEach(function(r) {
    if (r.level_index >= 0 && r.level_index < LEVEL_COUNT) firstScores[r.level_index] = r.score;
    if (r.recorded_at > latestTs) latestTs = r.recorded_at;
  });
  return {
    id: userId, firstScores: firstScores,
    score: firstScores.reduce(function(s, v) { return s + (v || 0); }, 0),
    allDone: firstScores.every(function(v) { return v != null; }),
    ts: latestTs || Math.floor(Date.now() / 1000)
  };
}

function parseRows(raw) {
  var rows = [];
  try {
    if (raw && raw.results && raw.results[0]) {
      var r = raw.results[0];
      // Try v2 response format first
      if (r.response && r.response.result && r.response.result.cols && r.response.result.rows) {
        var cols = r.response.result.cols.map(function(c) { return c.name; });
        r.response.result.rows.forEach(function(rr) {
          var obj = {};
          rr.forEach(function(v, i) { obj[cols[i]] = v && v.value != null ? v.value : (v != null ? v : null); });
          rows.push(obj);
        });
      }
      // Fallback: v1 format
      else if (r.columns && r.rows) {
        r.rows.forEach(function(rr) {
          var obj = {};
          r.columns.forEach(function(c, i) { obj[c] = rr[i]; });
          rows.push(obj);
        });
      }
    }
  } catch(e) { console.error("parseRows error:", e); }
  return rows;
}

// ---------- 工具 ----------
function readBody(req) {
  return new Promise(function(resolve) {
    var body = "";
    req.on("data", function(c) { body += c; });
    req.on("end", function() { try { resolve(JSON.parse(body || "{}")); } catch(e) { resolve({}); } });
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
var server = http.createServer(async function(req, res) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" });
    return res.end();
  }
  var url = new URL(req.url, "http://localhost");
  var p = url.pathname;

  try {
    // --- 健康检查 ---
    if (p === "/api/health" && req.method === "GET") {
      return json(res, { ok: true, version: VERSION, levelCount: LEVEL_COUNT, storage: "turso" });
    }

    // --- 调试: 原始 Turso 操作 ---
    if (p === "/api/debug" && req.method === "GET") {
      // 先 TRUNCATE 清空旧数据(调试用, 你可以在 Render 日志看结果)
      console.log("=== DEBUG: 清空旧数据 ===");
      var del = await tursoQuery("DELETE FROM scores");
      console.log("DELETE 响应:", JSON.stringify(del).substring(0, 300));

      // 重新建表
      console.log("=== DEBUG: 建表 ===");
      var ct = await tursoQuery("CREATE TABLE IF NOT EXISTS scores(user_id TEXT NOT NULL, difficulty TEXT NOT NULL, level_index INTEGER NOT NULL, score INTEGER NOT NULL, recorded_at INTEGER NOT NULL, PRIMARY KEY(user_id,difficulty,level_index))");
      console.log("CREATE TABLE 响应:", JSON.stringify(ct).substring(0, 300));

      // 插入数据
      console.log("=== DEBUG: INSERT ===");
      var ins = await tursoQuery(
        "INSERT INTO scores(user_id,difficulty,level_index,score,recorded_at) VALUES(?,?,?,?,?)",
        ["debug_user", "advanced", 0, 99, Math.floor(Date.now()/1000)]
      );
      console.log("INSERT 响应:", JSON.stringify(ins).substring(0, 500));

      // 查询
      console.log("=== DEBUG: SELECT ===");
      var sel = await tursoQuery("SELECT * FROM scores");
      console.log("SELECT 响应:", JSON.stringify(sel).substring(0, 500));

      return json(res, {
        version: VERSION,
        create_table: JSON.stringify(ct).substring(0, 300),
        insert: JSON.stringify(ins).substring(0, 300),
        select: JSON.stringify(sel).substring(0, 500)
      });
    }

    // --- 注册 ---
    if (p === "/api/register" && req.method === "POST") {
      var body = await readBody(req);
      return json(res, { ok: true, userId: (body.userId || "").trim() });
    }

    // --- 获取排行榜 ---
    var lbMatch = p.match(/^\/api\/leaderboard\/(advanced|master)$/);
    if (lbMatch && req.method === "GET") {
      var diff = lbMatch[1];
      var r = await tursoQuery(
        "SELECT user_id, difficulty, level_index, score, recorded_at FROM scores WHERE difficulty=? ORDER BY user_id",
        [diff]
      );
      var allRows = parseRows(r);
      var userIds = [];
      allRows.forEach(function(row) { if (userIds.indexOf(row.user_id) === -1) userIds.push(row.user_id); });
      var entries = userIds.map(function(uid) { return buildEntry(allRows, uid, diff); })
        .filter(function(e) { return e.firstScores.some(function(v) { return v != null; }); })
        .sort(function(a, b) { return (b.score - a.score) || (a.ts - b.ts); });
      return json(res, { entries: entries });
    }

    // --- 记分 ---
    if (p === "/api/score" && req.method === "POST") {
      var body = await readBody(req);
      var userId = body.userId, difficulty = body.difficulty, levelIndex = body.levelIndex, levelScore = body.levelScore;
      if (!userId || !difficulty || levelIndex == null || levelScore == null) return json(res, { error: "缺少字段" }, 400);
      if (LB_DIFFS.indexOf(difficulty) === -1) return json(res, { error: "无效 difficulty" }, 400);
      if (levelIndex < 0 || levelIndex >= LEVEL_COUNT) return json(res, { error: "levelIndex 超出范围" }, 400);
      var now = Math.floor(Date.now() / 1000);
      var r = await tursoQuery(
        "INSERT OR IGNORE INTO scores(user_id,difficulty,level_index,score,recorded_at) VALUES(?,?,?,?,?)",
        [userId, difficulty, levelIndex, levelScore, now]
      );
      // 立即验证
      var sel = await tursoQuery("SELECT user_id, difficulty, level_index, score FROM scores WHERE user_id=? AND difficulty=?", [userId, difficulty]);
      var verifyRows = parseRows(sel);
      return json(res, {
        ok: true,
        version: VERSION,
        raw_insert: JSON.stringify(r).substring(0, 200),
        verify_count: verifyRows.length,
        verify_rows: verifyRows.map(function(r) { return [r.user_id, r.level_index, r.score]; })
      });
    }

    // --- 重置 ---
    if (p === "/api/reset" && req.method === "POST") {
      var body = await readBody(req);
      if (!body.userId || !body.difficulty) return json(res, { error: "缺少字段" }, 400);
      await tursoQuery("DELETE FROM scores WHERE user_id=? AND difficulty=?", [body.userId, body.difficulty]);
      return json(res, { ok: true });
    }

    json(res, { error: "not found" }, 404);
  } catch (e) {
    console.error("ERROR:", e.message || e);
    json(res, { error: String(e.message || e), version: VERSION }, 500);
  }
});

// ---------- 启动 ----------
tursoQuery("CREATE TABLE IF NOT EXISTS scores(user_id TEXT NOT NULL, difficulty TEXT NOT NULL, level_index INTEGER NOT NULL, score INTEGER NOT NULL, recorded_at INTEGER NOT NULL, PRIMARY KEY(user_id,difficulty,level_index))")
  .then(function() {
    server.listen(PORT, function() {
      console.log("✅ 排行榜后端 " + VERSION + " 已启动: http://localhost:" + PORT);
    });
  })
  .catch(function(e) {
    console.error("启动失败:", e);
    server.listen(PORT, function() {
      console.log("⚠️  启动(fallback) " + VERSION + ": " + PORT);
    });
  });
