# 竞品认知·快速上手 — 部署指南

## 项目结构

```
game-server/
├── server.js              ← 后端(零依赖, 纯Node.js, 不需要 npm install)
├── leaderboard_data.json  ← 数据库文件(自动创建)
└── DEPLOY.md              ← 本文件

快速上手.html              ← 游戏前端(单文件, 双击即可运行)
```

## 一、本地测试

```bash
# 1. 启动后端
cd game-server
node server.js
# => ✅ 排行榜后端已启动: http://localhost:3000

# 2. 打开游戏
# 双击 快速上手.html 即可(默认连接 localhost:3000)
```

## 二、部署到 Render.com (免费, 推荐)

### 步骤 1: 注册
打开 https://render.com → Sign Up (支持 GitHub 登录, 免费, 不需要信用卡)

### 步骤 2: 创建 Web Service
1. 点击 Dashboard → New → Web Service
2. 连接 GitHub 仓库(或选择 "Deploy from Git Repository")
3. 填入以下配置:

   | 字段 | 值 |
   |------|-----|
   | Name | competitor-quickstart |
   | Region | Singapore (新加坡, 亚洲延迟最低) |
   | Branch | main |
   | Root Directory | game-server |
   | Runtime | Node |
   | Build Command | (留空) |
   | Start Command | node server.js |

4. 点击 "Create Web Service"
5. 等待约 30 秒, 你会得到一个 URL 例如:
   `https://competitor-quickstart.onrender.com`

### 步骤 3: 更新游戏前端
打开 `快速上手.html`, 找到第 50 行左右:
```
const API_BASE="http://localhost:3000";
```
改为:
```
const API_BASE="https://competitor-quickstart.onrender.com";
```

### 步骤 4: 托管游戏前端
将修改后的 `快速上手.html` 放到任何静态托管服务:

**选项 A: GitHub Pages (免费)**
1. 新建 GitHub 仓库
2. 上传 快速上手.html
3. Settings → Pages → 选择分支 → Save
4. 获得 URL: `https://你的用户名.github.io/仓库名/快速上手.html`

**选项 B: Netlify Drop (免费, 最简单)**
1. 打开 https://app.netlify.com/drop
2. 拖拽 快速上手.html 进去
3. 3 秒获得公开 URL

**选项 C: 飞书云空间 (企业内部分享)**
1. 上传到飞书云空间
2. 右键 → 分享 → 复制链接
3. 企业内部直接打开

## 三、部署到自己的服务器

```bash
# 1. 上传 game-server/ 整个目录到服务器
scp -r game-server/ user@your-server:/opt/

# 2. 安装 Node.js (如果还没装)
# Ubuntu: sudo apt install nodejs
# CentOS: sudo yum install nodejs

# 3. 启动
cd /opt/game-server
nohup node server.js > server.log 2>&1 &

# 4. 配置 Nginx 反向代理(可选, 生产环境推荐)
# 添加 location /api/ { proxy_pass http://127.0.0.1:3000/api/; }
```

## 四、API 端点说明

| 方法 | 路径 | 用途 | 请求体 |
|------|------|------|--------|
| POST | /api/register | 注册用户 | `{userId: "名字"}` |
| GET | /api/leaderboard/:diff | 获取排行榜 | - (diff = advanced 或 master) |
| POST | /api/score | 记录分数 | `{userId, difficulty, levelIndex, levelScore}` |
| POST | /api/reset | 重置分数 | `{userId, difficulty}` |
| GET | /api/health | 健康检查 | - |

## 五、数据持久化

- 数据存储在 `leaderboard_data.json`
- Render 免费版: 数据在每次部署后会重置(如需持久化, 升级到 $7/月 的 Starter 计划, 或挂载磁盘)
- 自己的服务器: 数据永久保存

## 六、注意事项

- 默认排行榜难度: advanced(进阶版) + master(大师版)
- 每关只记首次得分, 重答不覆盖
- 全部关卡完成后可重置重新计分
- 用户 ID 由玩家自行输入, 无密码验证(适合内部使用)
- 如果后端不可达, 游戏自动降级到 localStorage 本地模式
