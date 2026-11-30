# Global Link 物流系统：数字化架构与业务总览

> 本文档为《Global Link 国际物流系统》全新重构的标准业务与技术设计规范，作为全局唯一事实依据 (Single Source of Truth)。

---

## 🎯 1. 核心定位与设计哲学

系统旨在将原本分散在 Excel 表格中的海运拼柜、空运快递、海运整柜业务进行**标准化、数字化、中心化管理**，解决数据孤岛、费用对账混乱、单据丢失等问题。

### 核心设计原则：
1. **“统一运单头 (Waybill) + 物理载具/货柜 (ContainerMaster)”解耦架构**：
   - 订单逻辑全系统统一（统一单号、统一客户关联、统一地址簿、统一凭证池、统一状态流转）。
   - 物理计量与计费模型按业务场景解耦（海运拼箱按体积 CBM、空运按重量 kg、整柜按集装箱干线费用链）。
2. **增量流转与分阶段录入**：
   - 业务数据随物流节点逐步产生（客户预报 ➔ 仓库实测 ➔ 人工配柜 ➔ 开船在途 ➔ 目的港清关 ➔ 客户签收），支持全生命周期随时编辑与增量补充。
3. **统一附件凭证池**：
   - 摒弃旧系统机械割裂的凭证上传，建立按订单关联的统一凭证池，支持随时追加、替换、预览（叫车图、水单、签收单等）。
4. **灵活杂费与一口价支持**：
   - 支持标准单价计量（方/公斤），同时支持“一口价”与“附加杂费清单（报关费/车费/小费等）”。

---

## 🗺️ 2. 领域模型全景关系图 (ER Diagram)

```mermaid
erDiagram
    CUSTOMER ||--o{ CUSTOMER_ADDRESS : "拥有多个常用地址"
    CUSTOMER ||--o{ WAYBILL : "作为货主/下单人"
    
    WAYBILL ||--o{ WAYBILL_ITEM : "包含多件货物明细"
    WAYBILL ||--o{ WAYBILL_FEE : "包含多笔费用明细"
    WAYBILL ||--o{ WAYBILL_ATTACHMENT : "统一附件凭证池"
    
    CONTAINER_MASTER ||--o{ WAYBILL : "1:N 拼箱装载 (SEA_LCL)"
    WAYBILL ||--o| CONTAINER_MASTER : "1:1 整柜绑定 (SEA_FCL)"
    CONTAINER_MASTER ||--o{ CONTAINER_TRANSPORT_VERSION : "运输身份版本历史"
    CONTAINER_TRANSPORT_VERSION ||--o| WAYBILL : "运单绑定的运输身份"
    CONTAINER_TRANSPORT_VERSION ||--o| AUTO_SUBSCRIPTION_CLAIM : "后台自动订阅申请"
    CONTAINER_MASTER ||--o{ CONTAINER_FEE : "整柜干线全链路费用"
```

---

## 📦 3. 三大核心运输业务映射

| 业务类型 | 标识代码 | 计量基准 | 货柜关联方式 | 核心跟踪指标 |
| :--- | :--- | :--- | :--- | :--- |
| **海运拼柜** | `SEA_LCL` | 体积 ($m^3$ / CBM) | 多票拼箱关联同一 `containerId` | 快递单号、件数、尺寸体积、拼箱柜号、海外签收 |
| **空运快递** | `AIR` | 重量 (kg) | 无需关联集装箱 | 快递单号、空运单号 (AWB)、计费重量、起飞到达 |
| **海运整柜** | `SEA_FCL` | 集装箱 (20GP/40HQ等) | 一票最多绑定一柜，绑定后独占 `ContainerMaster`。一次委托 N 柜建 N 票，可先建未绑柜运单 | 柜号、提单号、订舱/报关/清关渠道、THC/港杂费用 |

---

## 📚 4. 知识库模块导航

- 📦 [01_INBOUND_LCL.md](./01_INBOUND_LCL.md) — **海运拼柜业务标准**（入库、尺寸实测、人工排柜、特殊杂费）
- ✈️ [02_AIR_FREIGHT.md](./02_AIR_FREIGHT.md) — **空运业务标准**（空运单号、重量核算、内部车费拆分）
- 🚢 [03_FCL_CUSTOMS.md](./03_FCL_CUSTOMS.md) — **海运整柜与清关跟踪标准**（集装箱主数据、各港口、渠道商链条）
- 💰 [04_FINANCE_COST.md](./04_FINANCE_COST.md) — **多币种财务结算与成本链**（CNY/PHP/USD汇率、费用子表、毛利计算）
- 📖 [05_DICTIONARY.md](./05_DICTIONARY.md) — **业务名词字典与状态枚举**（唛头规则、港口字典、渠道字典、凭证类型）
- 🗄️ [06_DATA_SCHEMA.md](./06_DATA_SCHEMA.md) — **全新 Prisma 数据表结构定义规范**
- 🔄 [07_LIFECYCLE_AND_TABLES.md](./07_LIFECYCLE_AND_TABLES.md) — **订单全生命周期 6 阶段与数据表使用指南**
- 🛠️ [08_BUSINESS_PRACTICE_AND_PITFALLS.md](./08_BUSINESS_PRACTICE_AND_PITFALLS.md) — **业务实战沉淀、调度工作台与工程避坑指南**
- 📊 [09_BATCH_IMPORT_STANDARDS.md](./09_BATCH_IMPORT_STANDARDS.md) — **批量导入业务与技术规范标准**（客户档案独立导入、专线独立模板、多行聚合与容错跳过）
- 🏢 [10_CONSIGNEE_AND_ORIGIN_WAREHOUSE.md](./10_CONSIGNEE_AND_ORIGIN_WAREHOUSE.md) — **收发件人体系与国内起运仓主数据架构**（认唛头不认发货人、起运仓主数据管理、形态2紧凑摘要与在途修改、一键复制派件指令）
- 👥 [11_USER_ROLES_AND_MARKS.md](./11_USER_ROLES_AND_MARKS.md) — **用户管理体系与多唛头关联业务规范**（四类角色定位、普通用户多唛头数组数据隔离、极简用户字段标准）
- 🛡️ [12_CUSTOMER_PORTAL_AND_DATA_ISOLATION.md](./12_CUSTOMER_PORTAL_AND_DATA_ISOLATION.md) — **客户门户权限与内部数据隔离规范**（极简菜单矩阵、内部同行成本脱敏、全流程零写安全防护）
- 🚛 [13_EMPTY_CONTAINER_RETURN.md](./13_EMPTY_CONTAINER_RETURN.md) — **空箱还柜与异常费用规范**（独立还柜状态机、完成前置条件、异常费用成本穿透）
- 🌊 [14_OCEAN_TRACKING_AND_ROUTE.md](./14_OCEAN_TRACKING_AND_ROUTE.md) — **海运订阅、详情快照与航线示意**（官方港口代码、坐标来源、地图边界与数据同步）

## 🔒 5. 当前已落地的关键业务边界

以下规则以当前后端事务校验、数据库迁移和客户路由实现为准：

1. **整柜一票一柜**：`SEA_FCL` 运单最多绑定一个集装箱；同一集装箱不能同时绑定多个整柜运单，也不能与拼箱运单混用。一次委托多个柜，必须拆成相应数量的独立整柜运单。
2. **自动订阅后置化**：员工在新建/修改货柜或绑定整柜运单时，只有在实际柜号、船司代码和提单号三项身份完整且船司代码通过官方支持清单校验后，系统才创建后台订阅申请；不会在身份不完整时盲目调用第三方。
3. **本地留存、异步同步**：订阅申请、提交结果、未知结果和第三方详情均先落库。后台进程负责提交申请、处理不确定结果、首次补查详情和后续通知同步，页面读取本地快照。
4. **客户侧最小可见范围**：普通用户不能进入员工海运订阅、运单调度或集装箱管理页面；只能从本人有权限的运单查看关联柜号和已同步的轨迹摘要，且只读、脱敏。
5. **还柜与主运输解耦**：空箱还柜状态独立于集装箱主运输状态；待还柜必须建立在集装箱主流程已完成的基础上，还柜异常费用纳入该柜的整柜履约成本。
6. **目的港与官方日期以货柜数据为准**：下单先确认目的国；绑定货柜后，目的港优先取已匹配的货柜/官方数据，无法匹配时才允许业务员补充。开船日、未到港预计抵达日和已到港实际抵达日均以官方数据回填：分别使用 `ContainerMaster.sailingDate`、`ContainerMaster.eta` 和 `ContainerMaster.actualArrivalDate`。ATA 只能来自官方详情顶层 `ata`，缺失时不清空已有 ATA；不得用 `clearanceDate` 推断或冒充 ATA。
