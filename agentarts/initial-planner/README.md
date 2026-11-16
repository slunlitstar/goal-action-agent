# 初始规划：Managed Agents最小调用验证

当前已完成三次基础真实调用及一次容量不足修正后的定向回归，已知问题本次复测通过。B请先读[B后端交接](B后端交接.md)，实际结果见[验证记录](验证记录.md)。本目录的Node脚本仅用于诊断，正式后端仍由B使用Python/FastAPI及HTTPX实现；完整业务保存尚未接通。

## 已知配置

- Agent：initial-planner-v1。
- 账号截图显示区域：西南-贵阳一（cn-southwest-2）。
- 最新截图版本为v4（2026-11-16 17:31:39 GMT+08:00）；用户此后再次保存提示词，新版本号尚未取得。已按本次修改做容量不足定向复测。
- 模型：AgentArts上配置的deepseek-flash。脚本不直接调用DeepSeek。
- Agent ID：254cdb64-e9ea-450c-b2dc-61a3f16885c5（来自用户列表截图，运行前可在控制台再核对）。本对话接口路径使用运行时名称，不需要把该ID写进URL。
- 环境planner-env，公网访问；入站API Key；无内置工具及Skill；日志关闭。
- 访问域名：defaultgw-mezwcyjzgq.cn-southwest-2.huaweicloud-agentarts.com。队长本机配置已验证；本仓库不包含.env.local或真实入站密钥，B需在自己的服务端独立配置。

## 已核实的官方协议

2026-11-16读取[InvokeChat原文](https://support.huaweicloud.com/api-agentarts/InvokeChat.html)：运行时名为managed-{Agent名称}，请求携带Session ID，用户输入使用query字段，返回SSE，成功以chat.final为准。脚本累积chat.delta，在final的content为空时保留增量文本，并把错误、中断及等待交互当作未完成。不会自动执行工具或重试调用。

[身份认证说明](https://support.huaweicloud.com/highcode-agentarts/agentarts_10_232.html)确认入站API Key使用Bearer认证。[版本详情接口](https://support.huaweicloud.com/api-agentarts/ShowCoreAgentVersion.html)另有access_endpoint字段。

InvokeChat已读参数表没有version选择参数。因此本脚本**不保证锁定v4**，不擅自添加version=v4、model或OpenAI messages字段。v4仅作为人工配置基线；真实请求最终使用版本还需要平台记录或运行时信息确认。

## 先取真实访问域名

官方InvokeChat的请求示例明确指出：gateway_domain从“智能体运行时”的运行时详情页获取。

如需复核地址，在控制台左侧进入“智能体运行时”，查找managed-initial-planner-v1，打开详情查看基本信息的访问域名。不要从defaultgw卡片ID拼造域名；当前已知地址见上文和.env.example。

如列表里没有对应运行时，应保留搜索结果，核对Managed Agent与运行时映射或通过官方ShowCoreAgent接口查询access_endpoint；管理接口使用IAM权限，不能把入站API Key直接套给管理接口。

## 本机运行

要求Node.js 24，无需npm install。它仅用于本地诊断，B正式接入仍使用Python。

先进入本目录，运行不联网检查：

```powershell
node --test invoke_planner.test.mjs
node invoke_planner.mjs --case normal --dry-run
```

然后将.env.example复制为.env.local。填入两个真实值：

- AGENTARTS_ENDPOINT：控制台提供的HTTPS访问域名，只保留origin，不包含/runtimes路径；脚本仅接受官方华为云域名。
- AGENTARTS_API_KEY：initial-planner-v1的入站密钥原值，不带Bearer。不是DeepSeek密钥，不是API Key名称，也不是URN。通过智能体详情里的入站凭据链接在本机查看，勿回传聊天。

使用编辑器本机填写.env.local，不把密钥写入终端命令、聊天或截图。嵌套.gitignore忽略.env.local；上传前仍应检查暂存内容。不要在拿到真实域名前用示例域名代替。

```powershell
node --env-file=.env.local invoke_planner.mjs --case normal
node --env-file=.env.local invoke_planner.mjs --case infeasible
node --env-file=.env.local invoke_planner.mjs --case clarification
```

一次运行发送一个合成案例并产生一个独立Session ID，可能产生平台与模型费用。每个案例需要手动运行，不批量循环。超时60秒，不自动重试；超时只停止客户端等待，不保证服务端任务已取消。Session的结束/资源回收仍遵循平台生命周期配置。

## 结果含义与局限

仅真实调用收到chat.final且候选格式及日容量验证通过时打印候选和运行信息。HTTP成功或收到delta不足以判成功。打印内容不含认证头、系统提示词、推理事件或原始供应商错误；测试仅用合成输入。

正常案例另核对outcome、全部任务required、总工作180分钟；其他案例核对预期outcome。对于自然语言工作范围、是否遗漏某单元、是否偷增完成标准，以及不可行解释中的90分钟缺口，仍须人工核对。脚本不把这类语义正确性包装成已通过。Markdown围栏可兼容解析，但会返回warning，供修正平台纯JSON输出。

真实回归发现容量不足后仍追问延期/删减。已补充结构校验：infeasible时questions必须为空，避免同一问题再次返回却被当作通过。对应提示词增补为配置材料的规则13，需用户在平台另行保存；本地修改不会自动更新云端。此限制不改变HTTP OpenAPI，是当前初始规划模型内部输出约定，交接B时应同步。它不能识别reasons中所有可能的语义越界，仍需人工核对解释文本。

这不是完整的业务校验器：不会保存正式任务，不生成PlanProposal，不处理workspace_revision冲突、幂等或确认保存。真实后端必须从数据库构造最新context，独立检查每日容量及任务内容，并在用户确认后事务保存。

## 交给B

确认一次真实调用后，交接实际访问域名、协议与脱敏输出。B在AgentArtsAdapter.generate_initial_plan中通过HTTPX实现同样的query封装与SSE收集逻辑，保持外部调用总超时预算；业务层继续映射既有OpenAPI。后端对前端仍可采用首版非流式响应，内部收完SSE后一次返回候选即可。不要把本Node诊断脚本挂成另一个业务服务。

## 验证记录

离线测试结果和真实API请求结果见本目录验证记录。三次真实调用已完成，密钥仅通过本机配置加载，未写入交付材料；数据库端到端验收仍未完成。
