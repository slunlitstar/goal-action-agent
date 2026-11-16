# 初始规划Agent：给B的接入交接

日期：2026-11-16。范围：仅初始规划。平台创建、人工试运行及代码真实调用已验证；不是完整业务验收报告。请与此前团队Demo交接包共同使用，以其中contracts/openapi.json为对外HTTP字段规范。本次仅提交平台侧接入材料，不另行复制或修改共享业务契约。

## 1. 当前可交接的内容

- Managed Agent：initial-planner-v1。
- 运行时名称：managed-initial-planner-v1。
- 真实访问origin：https://defaultgw-mezwcyjzgq.cn-southwest-2.huaweicloud-agentarts.com 。
- 区域：cn-southwest-2（西南-贵阳一）。
- 调用方法：POST /runtimes/managed-initial-planner-v1/invocations/v1/chat/completions。
- 入站认证：Authorization: Bearer {AgentArts入站API Key}。
- 必需会话头：X-Hw-Agentarts-Session-Id。当前初始规划每次新生成使用独立UUID会话，不能让不同目标或用户混用历史。
- Content-Type：application/json；Accept：text/event-stream。
- 模型在平台中配置为deepseek-flash，B不用为这条路径直接调用DeepSeek或传其密钥。
- 用户本轮回传的完整提示词原文：system_prompt.txt。此文件是交接基线；其他历史稿保留用于追溯。

此前截图显示v4。用户本次又保存了容量不足修正规则，但没有提供新的版本列表，因此本次保存后的版本号未知，不能继续把v4当已确认最新版本。InvokeChat已读参数表未列出调用版本选择参数，本包不自行增加version参数，也未验证版本锁定。

## 2. 请求与响应映射

generate_initial_plan(context)是项目内部方法名，不是官方方法。后端从最新数据库构建context，再把整个{"context": context}序列化为字符串放在query中：

```json
{"query": "{\"context\":{...}}"}
```

examples/*.input.json是query内待序列化的业务对象，不能直接把其作为InvokeChat的顶层请求体。当前日期来自后端Asia/Shanghai日期；固定测试日期仅为回放案例。每日existing_occupancy_minutes应由后端按当前工作区任务占用计算；每天可用预算共享，缺预算按0。

平台使用SSE返回。累积chat.delta.content；收到chat.final后，若其content非空则采用本轮完整最终文本，否则保留累计delta。忽略chat.reasoning，不把推理拼进候选或对外返回。流断开但没有chat.final不算成功。chat.error、中断或ask_user_question等平台交互事件均不能当候选成功；本版应用澄清应以JSON的needs_clarification返回。未知工具事件不能自动批准执行。

Node脚本仅为已验证的本机诊断参考，B在Python/HTTPX中实现SSE读取和60秒总超时。不能仅设置“每次读超时60秒”却让持续心跳无限延长请求。遵循原交接约定不静默换供应商，不自动重试可能产生副作用的业务请求，不在等待模型时持有数据库写事务。

内部结果是outcome、summary、reasons、questions、tasks。planner-output.schema.json供内部格式检查；不是新HTTP契约。

- feasible：有候选任务、questions为空；后端重算容量并构造PlanProposal，生成任务ID、before/after和版本数据。模型无权决定can_accept。
- infeasible：tasks和questions均为空。后端提供不可接受的候选/缺口展示，不能创建正式任务。
- needs_clarification：tasks为空、questions非空。初始方案接口本身返回PlanProposal时，按现有outcome=needs_clarification表达，questions可保留为内部诊断并映射到reasons供前端显示；不要为此无讨论修改共享HTTP契约。聊天路径由interpret_message负责ChatTurn.clarification，初始规划不能伪造proposal_id或保存状态。具体交互映射由B与C在原契约内确认。

## 3. B仍须完成的业务规则

后端校验结构、日期范围、每日共享容量、其他目标占用、必需内容、估时及允许字段。自然语言是否新增工作或漏掉单元，不能靠本脚本基础校验完全保证。

生成仅创建候选。接受时重新检查workspace_revision、字段和容量，并在同一事务提交Task、ChangeRecord、方案状态及幂等记录。旧方案冲突、重复接受、拒绝不改计划、保存后重新读取等按原Demo交接验收。前端密钥不可见。

## 4. 已有验证证据

具体request_id与耗时见验证记录.md。

- normal：真实API成功；6个必需单元共180分钟，日负担30分钟，截止前完成，无新增必需步骤。
- clarification：真实API成功；tasks为空，3组必要问题，未追问截止后预算。
- infeasible首次：核心缺口判断正确，但追问延期/删减，故未通过语义边界；历史失败不作合格样例。
- infeasible修正后：再次真实调用成功；300分钟工作对210分钟容量，缺90分钟，tasks=[]、questions=[]，解释未提出延期/删减，允许明确说明尚未获得的90分钟预算需求。合格原始脚本输出见examples/infeasible.corrected.api.json。
- 10项离线测试通过，包括真实错误回归；它们不代替业务服务测试。

normal和clarification的真实成功发生在最后这次提示词增补之前，infeasible在增补之后复测。本次为定向回归，不是声称最新同一平台版本已完整重跑全部案例。B接入时应在其使用的配置上完整重跑三案例。

平台实际有chat.usage_metadata事件，脚本当前没有提取其Token统计，usage=null不能当零费用；未获取实际账单。

## 5. 密钥与交付边界

密钥由队长通过团队约定的秘密配置方式提供。不能把API Key名称、URN或DeepSeek Key当作入站密钥。.env.example的API Key留空，真实.env.local和本机results目录不提交仓库。examples内仅保留选定的合成输入及脱敏实际输出；本目录不包含压缩包或调研归档。

## 6. 接收后验收顺序

1. 配置B服务端密钥，正常、不可行、澄清三个真实调用均可正确处理。
2. 对照既有OpenAPI实现生成候选接口及前端预览。
3. 用户确认后落库，刷新首页、目标详情和日历仍一致。
4. 验证超量拒绝、版本冲突、重复接受、拒绝方案、服务失败等真实业务路径。
5. 把模拟部分和实测范围写清楚，再将初始规划标记为业务闭环通过。

## 官方协议来源

- https://support.huaweicloud.com/api-agentarts/InvokeChat.html
- https://support.huaweicloud.com/highcode-agentarts/agentarts_10_232.html
- https://support.huaweicloud.com/api-agentarts/ShowCoreAgentVersion.html

核验日2026-11-16。通过读取官方InvokeChat网页原文确认，不能与低代码InvokeRuntime或通用ExecuteRuntime请求体混用。
