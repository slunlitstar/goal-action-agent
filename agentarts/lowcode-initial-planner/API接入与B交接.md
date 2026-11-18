# 独立低代码初始规划API接入

状态：2026-11-18，工作流已部署、API Key 认证，三个分支独立真实 API 验证通过。新地址和入站 Key 仅在本机独立私密配置。后续 `integration/lowcode-backend-v1` 已完成 B 集成、正常分支真实页面生成→确认保存→刷新读回；25 项后端、24 项调用器测试通过。具体配置和仍未实现的范围见[后端联调记录](../../backend/低代码联调记录.md)。多 Agent 协作未验证；下面保留接入前分析，当前状态以本段和联调记录为准。

## 已通过真实调用核对的协议

依据当前官方低代码API，而非旧Managed Agents调用代码：

- 请求方法/路径：POST /runtimes/{runtime_name}/invocations。
- 请求体：{"inputs":{"context":本轮对象}}。本工作流开始节点的query可选且不被后续节点引用，所以不发送query。context不编码成字符串。
- 认证：本版仅实现API Key入站认证，Authorization: Bearer <新低代码运行时的Key>。不实现或猜测IAM签名/OAuth配置；若部署选择其他认证，先调整适配再调用。
- 模式：X-Invoke-Mode: published；每次请求生成独立x-hw-agentarts-session-id和X-Request-Id。该会话ID不是业务任务ID或幂等键。
- 接收SSE。仅从workflow_finished事件中，status为{code:1,desc:"succeeded"}时，读取data.outputs.responseContent并严格JSON解析一次；随后必须收到end事件。只接受本工作流已验证的完整候选文本，不从message、思考、中间节点、诊断字段中搜JSON。
- 不支持未经实测的JSON整体响应、其他最终字段、缺失结束事件、多次workflow_finished；遇到差异先停下核对，而不是静默改为成功。

上述实现最初依据官方文档，现已由三分支真实调用通过验证：inputs.context对象输入、Bearer入站Key、published模式、SSE最终workflow_finished/end事件和最终JSON文本解析均被当前适配器接受。未添加回退解析或双重反转义。平台“非流式模型节点”与HTTP API的SSE外层是不同层；前者关闭不代表后者不再使用SSE。

部署地址与入站认证已取得并实测；模型来源为已发布的专用DeepSeek官网服务lowcode_deepseek_flash_v1，model=deepseek-flash，工作流提交版本为lowcode_v0_2_deepseek。模型Key由用户在平台配置，本地调用器只需要新运行时入站Key，两种Key用途不同。排错与接入记录见DeepSeek模型诊断.md。

真实调用归档examples/{normal,infeasible,clarification}.api.candidate.json仅包含适配器解析和校验后的五字段候选，不是原始SSE录制。第一次正常请求曾返回HTTP 500；在读取新实例配置和启动日志后，另一次人工决定的诊断调用成功，随后两个边界分支也成功。没有自动重试。首次失败原因未查明，不能据此声称冷启动、配置延迟或日志中的moderation模块警告是根因；需在生产接入时保留显式失败处理。

## 用户本机操作入口

文件均在当前独立目录，不读取任何旧.env、旧脚本或通用AGENTARTS_*环境变量。Python标准库实现，不需要pip安装依赖。

PowerShell进入本目录后：

```powershell
# 默认离线：只显示按官方文档构造的请求体，不读凭据，不发网络请求
.\run.ps1

# 初始化独立空配置；已存在时保持原样，不覆盖
.\run.ps1 --init-config

# 离线解析已归档的规范化控制台返回，不调用平台
.\run.ps1 --replay .\examples\normal.e2e.normalized-response.json

# 只有部署、费用与凭据准备完成后才运行；每次仅一个案例、一个请求
.\run.ps1 --case normal --live --confirm-billable-call
```

run.ps1仅寻找已有Python，包括本机现有的Codex运行依赖；不下载、不安装、不更改执行策略。标准Python入口为python invoke_lowcode.py，推荐Python 3.10+。可用LOWCODE_PYTHON指定已有解释器路径，该变量不用于存放任何云端凭据。

本机 .private/lowcode.config.json 的invoke_url和api_key已为本次新部署填写。模板中auth_type保持api_key；api_key仅填原始Key，不加Bearer前缀。该目录已被Git忽略，不发到聊天、不粘贴进源码、不覆盖旧配置。迁移到其他环境时由用户在独立私密配置填写，不复制进入公开仓库。

真实调用可能产生MaaS推理、运行算力与关联服务费用；API Key凭据托管可能涉及DEW费用，以实际部署与控制台为准。平台试运行的200万体验Token不能直接视为正式API免费额度。当前代码不会开通资源、修改权限、创建密钥或部署应用。

不提供一次运行全部真实案例的命令。首次正常案例成功后才逐个确认另外两分支；无自动重试。取消、网络错误或流截断后，如需重试必须重新决定，不能假定原请求未消耗费用。

## B的后端适配

### 2026-11-18远端分支回读

只读fetch后确认：origin/main=b9540bc，新增提交为前端UI改动，没有backend/；B已将后端推到origin/feature/backend-v1=7ade0a5，尚未合并main。当前独立低代码工作分支未切换、未合并、未提交或推送。main中的旧agentarts/initial-planner材料存在，不代表前端会自动执行该方案；当前前端默认仍使用Mock。

B分支为FastAPI/Pydantic v2/SQLAlchemy后端，已有PlannerAdapter抽象，默认PLANNER_PROVIDER=mock。应保留数据库、草案、版本及用户确认保存逻辑，新增独立低代码适配实现，不覆盖旧AgentArtsAdapter，不复用旧AGENTARTS_*配置，也不直接将当前默认提供方切到真实平台。

具体接入点：

- backend/app/adapters/base.py：generate_initial_plan为异步接口，返回InternalPlanCandidate。独立调用器是同步I/O，需要通过线程池包装或实现经过测试的异步适配，避免阻塞事件循环。
- backend/app/adapters/agentarts.py：当前是旧Managed协议，使用managed-*聊天路径、query字符串和chat.final；与本次已验证的inputs.context及workflow_finished/end不同，不能只改地址或密钥。
- backend/app/adapters/factory.py及core/config.py：新增明确的低代码选项和独立配置；当前工厂对所有非mock选项都返回旧适配器，需增加精确分支并拒绝未知值。对外provider枚举以共享契约为准，不能擅自增加前端枚举。
- backend/app/services/proposals.py：_build_context的数据形状已与本工作流相符；模型结果转换为共享PlanProposal时仍需业务校验和确认保存联调。

特别需要验证的字段差异：

1. InternalPlanCandidate有questions，但当前_assemble_payload未传出questions。needs_clarification的必要问题必须按实际共享契约传递，不能只在模型结果中存在；先核对接口契约和前端消费方式，不擅自增加公共字段。
2. B内部另有total_required_minutes，默认0；当前_assemble_payload在缺失时用tasks求和。真实infeasible候选按约定tasks=[]，因此会得到总需求0、缺口0，与已知工作量超过容量的结果不符。五字段模型输出不可临时添第六字段，也不能用不可信自然语言原因当确定性容量数据。需要从可信业务工作量获得数值，或按契约明确表达未知并禁止接受。

建议在单独联调分支整合最新main、B后端和本次独立调用器，保持旧目录和默认行为，使用隔离临时数据库验证“创建目标→真实候选→可接受判断→用户确认→事务落库”，覆盖三个分支及revision/容量冲突。通过后再创建供审查的PR；此记录不是已经完成后端集成或授权合并main。

在后端的独立低代码提供方中使用模块（示意代码不修改现有默认提供方）：

```python
from lowcode_client import LowcodeConfig, LowcodeInitialPlanner

# config_path为后端秘密配置约定的独立路径，不从前端传入。
planner = LowcodeInitialPlanner(LowcodeConfig.from_file(config_path))
candidate = planner.generate_initial_plan(context)
```

该调用是同步阻塞I/O；FastAPI等异步路由应在服务自己的线程池/同步依赖中执行，不直接阻塞事件循环。实例不保存用户对话历史，每次从B提供的最新context生成单次候选；异常为LowcodeError，不返回伪造候选或降级为mock。

模块检查内部五字段Schema、分支约束、日期、整数/布尔值、当日预算加现有占用等确定性条件。它不从自然语言description推算或抽取可信必需工作量，因此不能独立证明范围完整、估时合理或所有依赖已满足；B必须根据自己的目标/任务数据独立检查。这一限制不得被“校验通过”或模型feasible掩盖。

返回值只有outcome、summary、reasons、questions、tasks，不直接充当共享PlanProposal。B负责映射、正式ID、revision、幂等、capacity、can_accept、provider/simulated真实标记、用户确认后的事务保存。本模块不写库、不生成业务ID、不切换默认方案。未验证真实接口前，不把default_provider_ready设为true。

错误信息不回显原始响应、HTTP错误正文、密钥和思考内容。默认不开debug，不保存原始SSE日志。若出现协议差异，再单独收集脱敏证据；不打印请求头或整个私密配置。

## 离线验证范围

```powershell
python -m unittest -v test_lowcode_client.py
```

测试使用既有控制台候选和按官方文档构造的合成SSE、模拟HTTP对象，未访问华为云。覆盖三分支、空数组、ASCII双引号/反斜杠/换行、中文与UTF-8拆包、SSE多行/CRLF/BOM、只读最终事件、失败/等待/截断、大小限制、类型/日期/逐日容量、HTTP错误不重试与凭据不回显、默认离线、独立配置不覆盖。

合成SSE不是实测API录制。normal.e2e.normalized-response.json是从聊天展示内容规范化的页面返回证据，也不是API原始抓包。2026-11-18另外三个*.api.candidate.json为真实API调用解析后的候选，见本文件开头及验证记录.md。

## 官方来源（2026-11-17核对）

- [调用工作流/智能体](https://support.huaweicloud.com/api-agentarts/InvokeRuntime.html)：URL、inputs、请求头与流式响应。
- [工作流事件说明](https://support.huaweicloud.com/api-agentarts/agentarts_07_0056.html)：workflow_finished、status、outputs.responseContent、end。
- [认证鉴权](https://support.huaweicloud.com/api-agentarts/agentarts_07_0005.html)：工作流API Key认证与Bearer请求头。
- [发布部署](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0053.html)：提交版本、部署与相关费用。
- [接入预置付费模型](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0185.html)：正式API调用的MaaS鉴权与计费。
