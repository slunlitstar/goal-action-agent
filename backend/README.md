# goal-action-agent backend

当前后端负责目标、任务与共享时间预算、计划候选及确认、交流反馈、日历、模型配置和复盘经验。使用 Python 3.12、FastAPI、Pydantic v2、SQLAlchemy 2、SQLite 与 Alembic；业务接口统一为 /api/v1。

默认 PLANNER_PROVIDER=mock，无需平台凭证。真实演示显式使用 lowcode：初始规划走独立 A1 调用器，普通交流、反馈理解、动态调整和复盘经验走 A0 发布 API。用户选择的自定义模型单独接入并明确标识来源。外部调用失败不会自动生成假成功结果。

## 本地 Mock 开发

从 backend/ 执行：

    uv sync --locked
    Copy-Item .env.example .env  # 仅首次创建；已有配置不要覆盖
    uv run alembic upgrade head
    uv run uvicorn app.main:app --host 127.0.0.1 --port 8000

默认库为 backend/data/app.db。升级任何已有工作区前先备份，保留完整迁移链，禁止为升级而删除原库。接口文档为 /docs，健康检查为 /api/v1/health。

## 真实低代码演示

初始规划配置格式见 ../agentarts/lowcode-initial-planner/lowcode.config.example.json；A0 配置格式见 ../agentarts/phase2/a0-api/a0.config.example.json。只在本机 .private/ 或其他私密目录填写真实值，不提交，不向浏览器传递，不打印请求头。

先备份已有演示库，使用独立联调库。从仓库根执行（python 应指向已安装后端依赖的 Python 3.12 环境）：

    python -B backend/scripts/run_demo_integration.py --initial-config .private/lowcode.config.json --a0-config .private/a0.config.json --database .private/integration.db

脚本显式选择配置及数据库、执行迁移、仅监听 127.0.0.1；启动不调用模型。允许重用选定的持久联调库，不触碰其他数据库。页面生成、交流或复盘操作可能触发计费调用，代码回归使用下述离线测试。

手机演示可额外传入 --port 8001 --access-password-file .private/phone-access.txt。口令文件由使用者私下创建，至少 8 个字符。后端仍只监听回环地址，通过前端同源代理访问；前端启动方式见其 README。端口和 Wi-Fi 地址属于本机配置，不硬编码进源码。可信局域网 HTTP 演示不等于公网部署。

通用服务也可通过 LOWCODE_CONFIG_FILE 和 A0_CONFIG_FILE 指定两个独立私密文件；A0 支持服务端环境变量 A0_INVOKE_URL、A0_API_KEY、A0_TIMEOUT_SECONDS。APP_ACCESS_PASSWORD 控制工作区解锁，APP_ENCRYPTION_KEY 用于自定义模型配置的服务端加密，均不得提交。

## 测试

从 backend/ 执行：

    uv run python -B -m pytest tests -q -p no:cacheprovider

测试夹具强制使用临时数据库、测试环境和 Mock；外部协议测试使用替身，不需要真实凭证，不操作本机演示库。低代码调用器和旧 Managed 兼容测试见各目录。测试结果、真实演示已验证范围与剩余限制见[本次发布说明](../docs/handoff-round2/integration-release-20261127.md)。

## 契约及保存边界

- 当前公共契约：../docs/handoff/contracts/openapi.json，版本 1.1.0；早期 examples.json 仍是标明日期和版本的模拟示例。
- 写操作按接口携带 base_revision 和 Idempotency-Key；版本冲突拒绝覆盖，重试不重复保存或自动重调模型。
- 模型只提出候选。后端检查任务身份、已完成状态、剩余时长、硬截止、共享容量、来源和经验引用；用户确认后才写正式记录。
- remaining_minutes 允许未知值 null，不能拿预计时长或实际投入时长伪造剩余量；未知剩余量先澄清。
- 反馈与可用时间分开确认；保存反馈不会自动重排。调整候选保存时再次校验当前版本及容量。
- 复盘区分事实、原因假设、尝试和观察。保存经验、证据程度与启用分开；补充观察不自动启用，也不证明因果。
- 草稿删除要求显式确认及版本校验，拒绝删除正式计划；共享预算保留，关联已保存经验保留并停用。

## 保留与兼容

app/adapters/agentarts.py 是旧 Managed 初始规划兼容路径，只有显式配置才选中，不代表完整 A0 业务能力；暂不删除。run_lowcode_integration.py 保留为早期独立 A1、全新联调库的诊断入口；当前完整 Demo 使用 run_demo_integration.py。历史[低代码联调记录](低代码联调记录.md)保留原日期，不再作为当前功能清单。

迁移、测试、Mock 与真实适配器都保留。数据库、密钥、原始平台响应、日志、依赖目录、构建产物和缓存只留本地；已有响应样例只保留脱敏业务结果。
