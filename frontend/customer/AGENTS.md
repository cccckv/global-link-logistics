# 客户门户与运营工作台

`src/main.tsx` 挂载 React 应用，`src/App.tsx` 装配路由，`src/layouts/` 管理页面外壳。

| 任务 | 入口 |
| --- | --- |
| 登录态、路由守卫和菜单 | `src/components/` 的 `ProtectedRoute.tsx`、`InternalRoute.tsx`、`AdminRoute.tsx`、`Sidebar.tsx` |
| 员工运单和集装箱工作台 | `src/pages/v2/WaybillDetailView.tsx`、`ContainerTracking.tsx` |
| 员工海运订阅、批量导入和船期 | `src/pages/v2/OceanTracking.tsx`、`src/pages/v2/ocean-tracking/` |
| 客户查柜和运单页面 | `src/pages/customer/` |
| 旧订单、V2 请求与海运响应解析 | `src/lib/api.ts`、`src/lib/v2-api.ts`、`src/lib/ocean-tracking-api.ts` |
| 全局样式 | `src/index.css`、`tailwind.config.js` |

调整入口时，同时核对路由守卫、侧边栏和对应后端权限。旧订单页、V2 运单详情、海运订阅详情是不同入口；先核对路由与 API，避免改错页面。

`vite.config.ts` 将 `/api` 代理到 `VITE_BACKEND_TARGET`（默认本机 3000）。排查请求时核对前端地址和实际代理目标。此目录执行 `npm run build` 或 `npm run lint`；权限改动分别用员工和客户身份验证。
