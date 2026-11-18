# goal-action-agent backend

动态目标与行动管理应用的后端服务，由成员 B（后端）负责。
本版目标：在不依赖真实平台密钥的前提下，先按交接协议预留 AgentArts 适配器边界，
用 MockAdapter 跑通「创建目标 → 生成初始计划草案 → 接受确认」首条链路。

2026-11-18 联调更新：独立分支已新增低代码适配器、页面必要查询与请求保护，完成一次真实页面生成→确认→刷新读回。后端 25 项、调用器 24 项测试通过。默认仍为 Mock，旧适配器保留；详情、启动方法和未实现范围见[低代码联调记录](低代码联调记录.md)。下文 Mock 骨架说明保留作背景，当前能力以联调记录为准。

- 语言/运行时：Python 3.12（要求 `>=3.12,<3.13`）
- 框架：FastAPI + Pydantic v2
- 存储：SQLite + SQLAlchemy 2 + Alembic 迁移
- 模型调用：统一走 `PlannerAdapter` 抽象，当前默认 `MockAdapter`
- 所有业务接口统一前缀：`/api/v1`

## 目录结构

```
backend/
├─ app/
│  ├─ main.py              # 应用入口（create_app，模块级 app）
│  ├─ core/                # 配置、错误处理、元信息、日期感知 JSON 工具
│  ├─ db/                  # 引擎、会话、ORM 模型
│  ├─ schemas/             # Pydantic 请求/响应模型（对齐 openapi.json）
│  ├─ adapters/            # 模型适配器：base / mock / agentarts / factory
│  ├─ services/            # 业务逻辑：目标、草案、工作区版本、序列化
│  └─ api/v1/              # 路由：health、goals、proposals
├─ migrations/             # Alembic 迁移脚本
├─ tests/                  # pytest 端到端用例
├─ pyproject.toml
├─ alembic.ini
└─ .env.example            # 无密钥环境变量示例（复制为 .env 后使用）
```

## 快速开始

以下命令均在 `backend/` 目录下执行。

```powershell
# 1. 安装依赖并创建虚拟环境（uv 会自动锁定 Python 3.12）
uv sync

# 2. 复制环境变量示例（默认 mock，无需任何密钥）
Copy-Item .env.example .env

# 3. 执行数据库迁移，生成 data/app.db
uv run alembic upgrade head

# 4. 启动开发服务
uv run uvicorn app.main:app --reload --port 8000
```

启动后：

- 接口文档（Swagger UI）：<http://127.0.0.1:8000/docs>
- 健康检查：<http://127.0.0.1:8000/api/v1/health>

## 运行测试

```powershell
uv run pytest -v
```

测试使用独立临时库（通过 `DATABASE_URL` + `PLANNER_PROVIDER=mock` 注入），
与本地 `data/app.db` 完全隔离。当前 6 个用例全部通过，覆盖：

- 健康检查
- 完整首条链路（创建目标 → 草案 feasible → 接受落库）
- 拒绝草案不改变计划
- 容量不足时返回 infeasible 且缺口大于 0
- 过期 `base_revision` 返回 409
- 重复接受同一草案返回冲突

## 环境变量

见 `.env.example`。要点：

- `PLANNER_PROVIDER`：`mock`（默认）、`agentarts`（旧 Managed）或 `lowcode`（新工作流）。`lowcode` 仅读取独立 `LOWCODE_CONFIG_FILE`。
- `AGENTARTS_ENDPOINT`：只填 HTTPS 域名，不含路径/端口，调用路径由后端拼接。
- 真实密钥仅通过环境变量或本地 `.env` 注入，`.env` 已被忽略，绝不写入仓库。

## 关键业务约定

- 全局 `revision` 由 `workspace_state` 单行维护，写事务内 `+1`；
  草案生成、拒绝、聊天不提升版本。
- 写操作携带 `base_revision`，过期返回 409；幂等键检查先于版本冲突检查。
- 时间取整到分钟，日期为 `YYYY-MM-DD`，时区固定 `Asia/Shanghai`。
- `can_accept` 由后端按共享容量重算，客户端传入的 `can_accept` 无授权效力。
- 接口字段以 `contracts/openapi.json` 为唯一规范，字段变更必须先改契约再同步代码。

## 适配器边界与当前阻塞项

- `AgentArtsAdapter` 已按 `agentarts/initial-planner/B后端交接.md` 实现
  （Bearer 入站密钥、独立会话头、SSE 帧解析、60 秒总超时、主机后缀围栏），
  但真实入站 API Key 尚未交接，**当前未实际连通，默认走 mock，不伪称已接通**。
- 拿到密钥后：切换 `PLANNER_PROVIDER=agentarts`，重跑 normal / infeasible /
  clarification 三类案例，再通知队长联调。
- 初始链路幂等与演示会话门禁已在联调分支补充；设置与隐私、日历、聊天、反馈与调整等后续范围见联调记录，不代表整个后端已完成。
