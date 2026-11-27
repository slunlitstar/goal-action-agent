# goal-action-agent
华为ICT创新赛赛题二：基于AgentArts的动态目标与行动管理应用。

当前 Demo 包含初始规划、任务进度与时间预算反馈、调整候选、日历、复盘经验、观察回填及经验启停。模型只生成候选，正式数据由后端校验、经用户确认后保存。

- [本次集成发布说明](docs/handoff-round2/integration-release-20261127.md)：新旧取舍、契约变化、验证范围及队友同步事项。
- [前端](frontend/README.md)与[后端](backend/README.md)：当前启动和测试方式。未配置时保留明确标识的 Mock；真实接入需在后端显式配置，失败不会静默回退到模拟结果。
- [低代码初始规划](agentarts/lowcode-initial-planner/README.md)：当前初始规划实际依赖的独立调用器。
- [A0 接入](agentarts/phase2/a0-api/README.md)：普通交流、反馈理解、动态调整和复盘经验的发布 API；与初始规划配置分离。
- [公共 OpenAPI](docs/handoff/contracts/openapi.json)：当前业务契约。原交接示例是带日期的模拟样例，不能替代最新契约。
- [第二轮交接](docs/handoff-round2/README.md)、[早期联调记录](backend/低代码联调记录.md)和[旧 Managed Agents 材料](agentarts/initial-planner/README.md)：保留作为历史依据，其中的待办与测试数量只代表记录当时。

真实密钥、访问口令、数据库、原始响应和日志仅保存在各自本机，不提交仓库。现有数据库升级前应备份，并保留全部迁移脚本；拉取代码不会自动带来演示数据或凭证。
