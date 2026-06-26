/* ============================================
   竞品认知·快速上手 - 排行榜后端 v5
   零依赖, Turso HTTP API 直连 (正确格式)
   
   部署: node server.js
   ============================================ */

const http = require("http");
const https = require("https");

const PORT = process.env.PORT || 3000;
const LEVEL_COUNT = 6;
const LB_DIFFS = ["advanced", "master"];
const VERSION = "v6-fix";

const TURSO_HOST = "leons-share-folder-leonintown-droid.aws-ap-northeast-1.turso.io";
const TURSO_TOKEN = "eyJhbGciOiJFZERTQSIsInR5cCI6IkpXVCJ9.eyJhIjoicnciLCJpYXQiOjE3ODI0NjUxOTYsImlkIjoiMDE5ZjAzMzMtZjUwMS03NTYxLWIwOGUtYTA3YWVlZGMxYjU3IiwicmlkIjoiYzEwM2Q4YzItZmIxOC00OWQ5LTlmNWEtMDZkNTI3NmVlNDE5In0.nha2SgTXmuWeiSMJMcFWXaCnPIf0R3rt4Gs7vWkChcr1f0_nKe5id46sP6EnNYGbU6HNLjRxWTBv3GpiYUSqDA";

// ---------- Turso HTTP API (正确格式: requests 字段) ----------
function tursoQuery(requests, callback) {
  var body = JSON.stringify({ requests: requests });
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
      try { callback(null, JSON.parse(data)); }
      catch(e) { callback(new Error("JSON parse fail: " + data.substring(0, 200))); }
    });
  });
  req.on("error", function(e) { callback(e); });
  req.setTimeout(15000, function() { req.destroy(); callback(new Error("Turso timeout")); });
  req.write(body);
  req.end();
}

function promTurso(requests) {
  return new Promise(function(resolve, reject) {
    tursoQuery(requests, function(err, result) {
      if (err) return reject(err);
      resolve(result);
    });
  });
}

// ---- 辅助: 构造 INSERT 请求的 args 数组 ----
function makeArgs(values) {
  return values.map(function(v) {
    if (v == null) return { type: "null", value: null };
    if (typeof v === "number") return { type: "integer", value: String(v) };
    return { type: "text", value: String(v) };
  });
}

// ---- 解析 SELECT 结果 ----
function parseResult(result) {
  var rows = [];
  if (result && result.results) {
    result.results.forEach(function(r) {
      if (r.type === "ok" && r.response && r.response.type === "execute" && r.response.result && r.response.result.rows) {
        var cols = r.response.result.cols.map(function(c) { return c.name; });
        r.response.result.rows.forEach(function(row) {
          var obj = {};
          row.forEach(function(v, i) {
            obj[cols[i]] = v && v.value != null ? v.value : null;
          });
          rows.push(obj);
        });
      }
    });
  }
  return rows;
}

// ---- entry 构造 ----
function buildEntry(rows, userId, diff) {
  var dr = rows.filter(function(r) { return r.user_id === userId && r.difficulty === diff; });
  var firstScores = new Array(LEVEL_COUNT).fill(null);
  var latestTs = 0;
  dr.forEach(function(r) {
    if (r.level_index >= 0 && r.level_index < LEVEL_COUNT) firstScores[r.level_index] = Number(r.score);
    if (r.recorded_at > latestTs) latestTs = Number(r.recorded_at);
  });
  return {
    id: userId, firstScores: firstScores,
    score: firstScores.reduce(function(s, v) { return s + (v || 0); }, 0),
    allDone: firstScores.every(function(v) { return v != null; }),
    ts: latestTs || Math.floor(Date.now() / 1000)
  };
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
var server = http.createServer(function(req, res) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    });
    return res.end();
  }

  var url = new URL(req.url, "http://localhost");
  var p = url.pathname;

  // 用简单的 if-else 链代替 async/await, 避免复杂 Promise 链
  function handle() {
    if (p === "/api/health" && req.method === "GET") {
      return promTurso([
        { type: "execute", stmt: { sql: "SELECT COUNT(*) AS cnt FROM scores" } },
        { type: "close" }
      ]).then(function(r) {
        var rows = parseResult(r);
        var cnt = rows.length > 0 ? Number(rows[0].cnt) : 0;
        json(res, { ok: true, scores: cnt, levelCount: LEVEL_COUNT, storage: "turso", version: VERSION });
      });
    }

    if (p === "/api/register" && req.method === "POST") {
      return readBody(req).then(function(body) {
        json(res, { ok: true, userId: (body.userId || "").trim() });
      });
    }

    var lbMatch = p.match(/^\/api\/leaderboard\/(advanced|master)$/);
    if (lbMatch && req.method === "GET") {
      var diff = lbMatch[1];
      return promTurso([
        { type: "execute", stmt: { sql: "SELECT user_id, difficulty, level_index, score, recorded_at FROM scores WHERE difficulty=? ORDER BY user_id",
          args: makeArgs([diff]) } },
        { type: "close" }
      ]).then(function(r) {
        var allRows = parseResult(r);
        var userIds = [];
        allRows.forEach(function(row) { if (userIds.indexOf(row.user_id) === -1) userIds.push(row.user_id); });
        var entries = userIds.map(function(uid) { return buildEntry(allRows, uid, diff); })
          .filter(function(e) { return e.firstScores.some(function(v) { return v != null; }); })
          .sort(function(a, b) { return (b.score - a.score) || (a.ts - b.ts); });
        json(res, { entries: entries });
      });
    }

    if (p === "/api/score" && req.method === "POST") {
      return readBody(req).then(function(body) {
        var userId = body.userId, difficulty = body.difficulty, levelIndex = body.levelIndex, levelScore = body.levelScore;
        if (!userId || !difficulty || levelIndex == null || levelScore == null) return json(res, { error: "缺少字段" }, 400);
        if (LB_DIFFS.indexOf(difficulty) === -1) return json(res, { error: "无效 difficulty" }, 400);
        if (levelIndex < 0 || levelIndex >= LEVEL_COUNT) return json(res, { error: "levelIndex 超出范围" }, 400);
        var now = Math.floor(Date.now() / 1000);
        return promTurso([
          { type: "execute", stmt: { sql: "INSERT OR IGNORE INTO scores(user_id,difficulty,level_index,score,recorded_at) VALUES(?,?,?,?,?)",
            args: makeArgs([userId, difficulty, levelIndex, levelScore, now]) } },
          { type: "close" }
        ]).then(function(r) {
          json(res, { ok: true, version: VERSION });
        });
      });
    }

    if (p === "/api/reset" && req.method === "POST") {
      return readBody(req).then(function(body) {
        if (!body.userId || !body.difficulty) return json(res, { error: "缺少字段" }, 400);
        return promTurso([
          { type: "execute", stmt: { sql: "DELETE FROM scores WHERE user_id=? AND difficulty=?",
            args: makeArgs([body.userId, body.difficulty]) } },
          { type: "close" }
        ]).then(function(r) {
          json(res, { ok: true });
        });
      });
    }

    json(res, { error: "not found" }, 404);
  }

  handle().catch(function(e) {
    console.error("ERROR:", e.message || e);
    json(res, { error: String(e.message || e) }, 500);
  });
});

// ---------- 启动: 建表后开始监听 ----------
promTurso([
  { type: "execute", stmt: { sql: "CREATE TABLE IF NOT EXISTS scores(user_id TEXT NOT NULL, difficulty TEXT NOT NULL, level_index INTEGER NOT NULL, score INTEGER NOT NULL, recorded_at INTEGER NOT NULL, PRIMARY KEY(user_id,difficulty,level_index))" } },
  { type: "close" }
]).then(function(r) {
  console.log("Turso 建表完成");
  server.listen(PORT, function() {
    console.log("✅ 排行榜后端 " + VERSION + " 已启动: http://localhost:" + PORT);
    console.log("   零依赖, 数据永久保存在 Turso 云端");
  });
}).catch(function(e) {
  console.error("启动失败:", e);
  server.listen(PORT, function() {
    console.log("⚠️  启动(fallback) " + VERSION + ": " + PORT);
  });
});
