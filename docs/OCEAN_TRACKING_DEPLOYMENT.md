# 海运订阅与港口字典部署须知

适用于使用 `docker-compose.prod.yml` 部署海运订阅详情、静态航线地图和港口坐标字典的环境。业务规则见[海运订阅与航线规范](./knowledge/14_OCEAN_TRACKING_AND_ROUTE.md)，联调见[验收清单](./OCEAN_TRACKING_ACCEPTANCE.md)。

## 1. 发布前确认

- 核对目标环境、发布提交和可回滚的应用镜像。生产配置和凭据通过受控渠道管理，不写入仓库或部署日志。
- 拉取发布版本前先备份 PostgreSQL，将备份保存到访问受限的位置，并验证备份可读取。已有生产库如曾手工应用迁移，先核对迁移记录和实际结构；有差异时在隔离库验证，勿在生产库重置迁移或盲目重跑 SQL。
- 仅更新本次变更的应用服务；不要为了导入字典停止 PostgreSQL 或 Redis，不执行 `docker compose down -v`。

## 2. 部署新版并确认迁移

以下命令从已检出的发布版本根目录执行，前提是现有数据库和缓存服务正常：

```bash
docker compose -f docker-compose.prod.yml up -d --build --no-deps backend customer-portal
docker compose -f docker-compose.prod.yml ps
docker compose -f docker-compose.prod.yml exec -T backend npx --no-install prisma migrate status
```

等待后端健康检查通过，并确认迁移状态为最新，再执行导入。后端启动入口会执行 `prisma migrate deploy`；这一步只创建或更新结构，不会填充 `OceanPort` 字典和坐标。

## 3. 导入港口字典和坐标

在**新版后端容器**中执行以下任一命令，使用容器已配置的目标数据库连接：

```bash
# 中国及东南亚优先范围
docker compose -f docker-compose.prod.yml exec -T backend npm run prisma:import-ocean-ports -- --priority-region

# 或全量字典及已核实坐标
docker compose -f docker-compose.prod.yml exec -T backend npm run prisma:import-ocean-ports
```

导入可重复执行：新增缺少的字典项，只为经纬度均为空的记录补值，不覆盖已有坐标或猜测未核实坐标。已完成同范围导入且验收通过的环境无需重跑；需要扩大范围时可再执行全量命令。范围和数据来源见[字典规范](./knowledge/05_DICTIONARY.md) §2。

## 4. 上线验收与回滚

- 核对导入输出的范围、新增字典项和补填坐标数。已导入环境重跑时新增为零属于正常情况。
- 验证门户可访问、员工可打开订阅详情。抽查有权限且起讫港已核实的样例，确认港口方向与官方 `polCd` / `podCd` 一致；未核实的坐标不能用同名港替代。地图须明确标注为非实时、非实际航路。
- 如需验证批量导入，使用获授权的测试记录：订阅回执应先返回，详情在后台并发同步，不能因详情尚未完成而重复发起订阅。
- 遇到迁移失败先停止发布并保留日志。回滚应用前确认旧镜像兼容当前数据库结构；不要通过删除数据库卷、删表或直接恢复备份来回滚应用。涉及数据恢复时另走生产恢复流程。
