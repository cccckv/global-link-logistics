# 后端开发导航

`src/app.ts` 注册 Fastify 插件、业务路由与 `GET /health`；监听参数以 `BACKEND_HOST`、`BACKEND_PORT` 为准。

| 任务 | 入口 |
| --- | --- |
| JWT 与角色授权 | `src/lib/jwt.ts` 的 `authenticate`、`src/lib/auth.ts` 的 `authorize` |
| 旧快速下单 | `src/modules/order/quick-order.routes.ts` 和 `quick-order.service.ts` |
| V2 运单、集装箱、客户与财务 | `src/modules/v2/` 下相应目录的 `.routes.ts` 和 `.service.ts` |
| V2 运单及客户表格导入 | `src/modules/v2/import/` |
| 海运订阅、跟踪和船期 | `src/modules/ocean-tracking/`：`routes.ts` 提供 HTTP API，`service.ts` 处理持久化，`provider.ts` 对接官方协议 |
| 海运订阅表格和客户查柜 | 海运模块的 `import-workbook.ts`、`import-service.ts`、`customer-lookup.ts` |
| 独立船位查询 | `src/modules/vessel/`，与海运订阅分开 |
| 数据模型和迁移 | `prisma/schema.prisma`、`prisma/migrations/` |

V2 多数模块在 `app.ts` 注册时加前缀，海运模块在插件内声明完整路径。第三方接口字段以用户指定的官方文档为准；客户数据归属必须在后端查询层校验。

从 `backend/` 执行 `npm run build`，编译范围包括 `src/` 内测试。海运离线测试可用 `npx --no-install tsx --test src/modules/ocean-tracking/provider.test.ts src/modules/ocean-tracking/import-workbook.test.ts`。路由集成测试另需 `OCEAN_TRACKING_TEST_DATABASE_URL` 指向已迁移的隔离 PostgreSQL，schema 名含 `qa` 或 `test`，不得指向日常开发或生产库。
