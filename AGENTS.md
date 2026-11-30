# Global Link Logistics - Agent Guidelines

## 项目导航

客户门户与内部工作台共用 `frontend/customer/`（React、TypeScript、Vite）；API 位于 `backend/`（Fastify、TypeScript、Prisma、PostgreSQL）。当前没有 README 旧规划中的独立 `frontend/admin` 应用。

| 任务 | 入口 |
| --- | --- |
| 后端模块、接口和测试 | [后端指南](backend/AGENTS.md)；启动入口 `backend/src/app.ts` |
| 路由、页面和 API 客户端 | [前端指南](frontend/customer/AGENTS.md)；路由入口 `frontend/customer/src/App.tsx` |
| 业务规范 | [知识库索引](docs/knowledge/AGENTS.md)；总览 `docs/knowledge/00_OVERVIEW.md` |
| 容器部署 | `docker-compose.yml`、`docker-compose.prod.yml`、`nginx/` |

从仓库根目录分别运行 `npm run dev:backend` 和 `npm run dev:frontend`。默认端口分别为 3000、5173。Windows 的 `start-dev.bat` 会另起嵌入式 PostgreSQL，仅用于数据库还未运行时启动整套环境。

构建分别执行 `npm --prefix backend run build` 和 `npm --prefix frontend/customer run build`；前端 lint 使用 `npm --prefix frontend/customer run lint`。配置参考对应目录的 `.env.example`，不要把真实凭据写入文档或日志。

## 核心行为与交互准则 (Behavioral Guidelines)

### 1. 严格遵守讨论与提问模式 (Discussion & Q&A Mode)
- **禁止提前直接修改代码**：当用户提出“讨论”、“我们目前是在讨论”、“探讨一下”、“分析一下”或纯提问疑点时，**绝对不得主动修改任何源代码或执行写操作**。
- **职责范围**：在讨论/提问模式下，只能深入分析业务逻辑、梳理技术架构、比对数据字段并给出明确的对比方案与优缺点；
- **执行触发条件**：只有在用户明确确认并下达执行指令（例如“按照方案1”、“开始修改”、“提交”）后，方可对代码进行实际修改。

### 2. 知识库与业务规范准则 (Knowledge Base Standards)
- **业务知识库唯一事实来源**：所有业务模型、计费公式、全生命周期流转、渠道及港口字典等业务规范，一律存放于 `docs/knowledge/` 目录下，严禁在 `AGENTS.md` 中堆砌业务规则；
- **开发前查阅知识库**：执行任何涉及业务逻辑的任务时，必须优先查阅 `docs/knowledge/` 对应的业务模块文档，严格遵循业务标准。

### 3. 工程与后端红线规范 (Engineering Standards)
- **Prisma 分页与数值强转**：从 URL Query 接收的 `page` 和 `limit` 必须显式强制转换为整型（如 `Math.max(1, Number(query.limit) || 10)`），严禁将字符串直接传给 Prisma 的 `take` / `skip`；
- **前端除零容错保护**：核算体积/重量偏差比时，必须做好除零保护（如 `estVol > 0.00001`），严禁渲染 `undefined%` 或 `Infinity%`；
- **Git 分支管理准则**：严禁擅自合并至 `main` 主分支，所有重构和新特性必须保留在指定功能/重构分支（如 `refactor`）；
- **服务重启与数据库保护红线 (Database Protection Standard)**：当收到“重启服务”、“重新启动”指令时，**绝对严禁终止或重启 PostgreSQL 数据库常驻进程（`start-embedded-pg.js`）**。只能重启 Fastify 后端业务进程（`src/app.ts`）和 Vite 前端进程（`npm run dev`），严禁强杀数据库导致 WAL 缓冲区数据在异常恢复中丢失。

### 4. 代码提交与预检修改授权红线 (Pre-Commit Modification Consent Rule)
- **提交前预检严禁擅自改动代码**：在执行 Git 提交指令（如“提交git”、“提交代码”、“push”）时，若在编译、构建（`npm run build`）或类型检查（`tsc`）中发现任何错误（包括类型缺失、枚举不匹配、未使用的变量等），**绝对严禁直接/擅自修改任何源代码**；
- **必须先告知并获得用户同意**：必须立刻停下，向用户详细汇报发现的具体错误文件、错误行号、报错原因以及拟修改的代码方案，**只有在用户明确确认并同意修改方案后，方可执行修改与后续提交**。

## 部署与上线运维准则 (Deployment & Production Ops)

### 5. 当前环境定位 (Environment Status) — 长期记忆
- 执行部署前，先核对目标环境和当前发布基线。正式部署配置见 `docker-compose.prod.yml`；实际生产地址、账号和运行环境信息仅存放在受控的运维记录中。

### 6. 上线部署标准流程 (Deployment Playbook)
1. **拉取前先备份数据库**：`docker exec globallink-db-prod pg_dump -U logistics -d globallink --format=custom > /tmp/opencode/globallink-before-<ts>.dump`。
2. **处理本地未提交改动**：本仓库常驻两类本地改动——(a) 方案C（见下）与 (b) 本地生成的 Prisma migration 目录。拉取前 `git stash` 已跟踪改动（未跟踪的 migration 目录会原地保留），拉取后 `git stash pop` 恢复。
3. **方案C — 跨平台构建修复（必须保留，不提交 git）**：`backend/package.json` 删除顶层 `@embedded-postgres/windows-x64` 依赖（该包声明 `os: win32`，会导致 Linux/Docker 构建 `npm ci` 报 `EBADPLATFORM`）。删除后跑 `npm install --package-lock-only` 同步 `package-lock.json`，并用 `npm ci --dry-run` 校验一致性。`embedded-postgres` 本体保留，其平台变体为 optionalDependencies，Linux 下自动跳过。
4. **Schema 无迁移必须手动补齐**：拉取的新提交常只改 `schema.prisma` 而**不附带 migration 文件**，直接部署会因数据库缺列在运行时报 Prisma `P2022`（曾导致登录 500）。标准做法：将最新 `schema.prisma` 复制进 backend 容器，用 `npx prisma migrate diff --from-url "$DATABASE_URL" --to-schema-datamodel prisma/schema.prisma --script` 生成补齐迁移，**先在临时库（`globallink_migration_test`）演练** `migrate deploy` + `migrate diff --exit-code`（须 `No difference detected`）再上生产。审查生成 SQL，避免 Prisma 默认的“DROP+重建列”丢数据（如枚举转文本应改用 `ALTER COLUMN ... TYPE TEXT USING ...`）。
5. **重建**：`docker compose -f docker-compose.prod.yml down`（**严禁带 `-v`**，否则删除 pgdata 卷丢数据）后 `up -d --build`。backend 的 `Dockerfile.prod` entrypoint 会自动 `prisma migrate deploy` 应用新迁移。
6. **验收清单**：5 容器 `running` 且 db/cache/backend `healthy`、`restartCount=0`；`prisma migrate status` 为 up-to-date 且 `migrate diff` 无 drift；前端 `http://127.0.0.1:8080/` 返回 200；管理员登录 `POST /api/auth/login` 返回 200 且角色 ADMIN。

### 7. 生产运维红线 (Production Red-Lines)
- **数据库保护**：任何“重启/重新部署”都**严禁**删除 `pgdata` 卷、严禁 `down -v`、严禁强杀 PostgreSQL 进程；迁移一律非破坏性、先临时库演练。
- **Stripe 变量**：`docker-compose.prod.yml` 声明的 `STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET / STRIPE_PUBLISHABLE_KEY` 当前代码未使用，缺失仅产生 Compose warning，不影响运行，暂无需配置。
