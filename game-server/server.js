/* ============================================
   竞品认知·快速上手 - 排行榜后端
   零依赖, 纯 Node.js 内置模块, 无需 npm install

   启动: node server.js
   端口: process.env.PORT || 3000
   ============================================ */

const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const LEVEL_COUNT = 6;
const LB_DIFFS = ["advanced", "master"];
const DB_PATH = path.join(__dirname, "leaderboard_data.json");

// ---------- JSON 文件数据存储(写操作串行化) ----------
let _writeQueue = Promise.resolve();
function _dbWrite(fn) {
  _writeQueue = _writeQueue.then(() => {
    const db = _dbRead();
    fn(db);
    fs.writeFileSync(DB_PATH, JSON.stringify(db, null, 2), "utf8");
  });
  return _writeQueue;
}
function _dbRead() {
  try {
    const raw = fs.readFileSync(DB_PATH, "utf8");
    const d = JSON.parse(raw);
    return { users: d.users || {}, scores: d.scores || {} };
  } catch (e) {
    return { users: {}, scores: {} };
  }
}

// ---------- entry 构造 ----------
function buildEntry(db, userId, diff) {
  const userScores = db.scores[userId] || {};
  const diffScores = userScores[diff] || [];
  const firstScores = new Array(LEVEL_COUNT).fill(null);
  let latestTs = 0;
  diffScores.forEach(s => {
    if (s.levelIndex >= 0 && s.levelIndex < LEVEL_COUNT) firstScores[s.levelIndex] = s.score;
    if (s.recordedAt > latestTs) latestTs = s.recordedAt;
  });
  return {
    id: userId,
    firstScores,
    score: firstScores.reduce((sum, v) => sum + (v || 0), 0),
    allDone: firstScores.every(v => v != null),
    ts: latestTs || Math.floor(Date.now() / 1000)
  };
}

// ---------- 工具: 读取请求 body ----------
function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", chunk => { body += chunk; if (body.length > 1e5) reject("too large"); });
    req.on("end", () => {
      try { resolve(JSON.parse(body || "{}")); } catch (e) { resolve({}); }
    });
    req.on("error", reject);
  });
}

// ---------- JSON 响应 ----------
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
  // CORS 预检
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    });
    return res.end();
  }

  const url = new URL(req.url, "http://localhost");
  const p = url.pathname;

  try {
    // --- 健康检查 ---
    if (p === "/api/health" && req.method === "GET") {
      const db = _dbRead();
      let scoreCount = 0;
      Object.values(db.scores).forEach(u => { Object.values(u).forEach(a => { scoreCount += a.length; }); });
      return json(res, { ok: true, users: Object.keys(db.users).length, scores: scoreCount, levelCount: LEVEL_COUNT });
    }

    // --- 注册用户 ---
    if (p === "/api/register" && req.method === "POST") {
      const { userId } = await readBody(req);
      if (!userId || typeof userId !== "string" || !userId.trim())
        return json(res, { error: "需要有效的 userId" }, 400);
      const id = userId.trim();
      await _dbWrite(db => {
        if (!db.users[id]) db.users[id] = { id, createdAt: Math.floor(Date.now() / 1000) };
        if (!db.scores[id]) db.scores[id] = {};
      });
      return json(res, { ok: true, userId: id });
    }

    // --- 获取排行榜 ---
    const lbMatch = p.match(/^\/api\/leaderboard\/(advanced|master)$/);
    if (lbMatch && req.method === "GET") {
      const diff = lbMatch[1];
      const db = _dbRead();
      const entries = Object.keys(db.scores)
        .filter(uid => db.scores[uid][diff] && db.scores[uid][diff].length > 0)
        .map(uid => buildEntry(db, uid, diff))
        .sort((a, b) => (b.score - a.score) || (a.ts - b.ts));
      return json(res, { entries });
    }

    // --- 记录得分(首次锁定) ---
    if (p === "/api/score" && req.method === "POST") {
      const { userId, difficulty, levelIndex, levelScore } = await readBody(req);
      if (!userId || !difficulty || levelIndex == null || levelScore == null)
        return json(res, { error: "缺少字段" }, 400);
      if (!LB_DIFFS.includes(difficulty)) return json(res, { error: "无效的 difficulty" }, 400);
      if (levelIndex < 0 || levelIndex >= LEVEL_COUNT) return json(res, { error: "levelIndex 超出范围" }, 400);

      const entry = await _dbWrite(db => {
        if (!db.users[userId]) db.users[userId] = { id: userId, createdAt: Math.floor(Date.now() / 1000) };
        if (!db.scores[userId]) db.scores[userId] = {};
        if (!db.scores[userId][difficulty]) db.scores[userId][difficulty] = [];
        const scores = db.scores[userId][difficulty];
        if (!scores.find(s => s.levelIndex === levelIndex)) {
          scores.push({ levelIndex, score: levelScore, recordedAt: Math.floor(Date.now() / 1000) });
        }
        return buildEntry(db, userId, difficulty);
      });
      return json(res, { ok: true, entry });
    }

    // --- 重置 ---
    if (p === "/api/reset" && req.method === "POST") {
      const { userId, difficulty } = await readBody(req);
      if (!userId || !difficulty) return json(res, { error: "缺少字段" }, 400);
      if (!LB_DIFFS.includes(difficulty)) return json(res, { error: "无效的 difficulty" }, 400);
      await _dbWrite(db => { if (db.scores[userId]) db.scores[userId][difficulty] = []; });
      return json(res, { ok: true });
    }

    // 404
    json(res, { error: "not found" }, 404);
  } catch (e) {
    console.error(e);
    json(res, { error: "server error" }, 500);
  }
});

server.listen(PORT, () => {
  console.log("✅ 排行榜后端已启动: http://localhost:" + PORT);
  console.log("   数据文件: " + DB_PATH);
  console.log("   健康检查: http://localhost:" + PORT + "/api/health");
  console.log("   端点:");
  console.log("     POST /api/register       注册用户");
  console.log("     GET  /api/leaderboard/:diff  获取排行榜");
  console.log("     POST /api/score          记录分数");
  console.log("     POST /api/reset          重置分数");
});
