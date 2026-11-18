# 低代码初始规划：第一阶段

更新：2026-11-18。状态：专用DeepSeek官网模型服务已发布并接入原工作流；版本lowcode_v0_2_deepseek已部署，三个分支均完成独立真实API验证。独立联调分支现已完成一次真实页面调用、后端确认保存与刷新读回；25 项后端测试、24 项调用器测试通过。详见[后端联调记录](../../backend/低代码联调记录.md)。首次API的500根因及多Agent协作仍未验证。
基线：origin/main 525a462；独立分支 feature/agentarts-lowcode-v1。旧方案完整保留，不切换默认提供方。

## 本地API调用材料

独立Python调用器与B交接见[API接入与B交接](API接入与B交接.md)。run.ps1默认离线预览，invoke_lowcode.py仅在显式--live --confirm-billable-call时发送一次请求，不自动重试。lowcode_client.py使用inputs.context、独立API Key与工作流最终SSE事件，不导入旧代码或读取旧环境变量。B集成与正常分支真实保存闭环已在独立联调分支验证；仓库默认提供方仍为 Mock。

## 最小方案

从空白创建任务型工作流，只用 开始 → 大模型 → 结束。
初始三节点配置只返回摘要。当前已补充内置代码节点做确定性序列化，并完成一次代码节点单测（40.00ms）及正常案例完整出口验证，详见完整返回配置.md。最终为四节点；不把三节点原生结构化返回描述为已成功。
任务型是本项目针对一次输入、一次返回的选型；needs_clarification 的 questions 是返回数据，不使用提问器节点。
不添加知识库、MCP、Skill、插件、外部工具或调度，不代表已完成多智能体协作。

开始节点已通过实际页面定义必填 context 对象，goal 为 Object、availability 为 Array<Object>。系统预置 query 保留且不必填；本轮日志中平台填入 default，不将其引入模型提示词。
大模型节点输入 context 引用开始节点；用户提示词使用 user_prompt.txt，系统提示词使用 system_prompt.txt。
不注入平台 current_time、聊天历史、记忆或默认预算覆盖本轮事实。
输出选择 JSON，按 planner-output.schema.json 的五个字段配置类型；tasks 为对象数组。
原三节点结束配置的输入参数可逐项引用大模型解析后的字段，但输出参数引用列表没有大模型选项。此配置已被下述序列化出口替代，不再保留旧的五项结束节点输入。
结束节点现仅通过result引用代码节点candidate_json，指定回复为{{result}}，结构化信息关闭。三个分支的页面和真实API均已返回可解析为五字段对象的完整JSON文本；API从最终SSE事件读取。未验证原生对象返回或子工作流输出，不把页面证据当作API录制。
JSON模式不等于业务校验通过，完整Schema和容量规则仍由后端校验。

## 第一个平台操作

1. 打开 https://console.huaweicloud.com/agentarts/ ，进入有低代码入口的空间。
2. 进入「开发中心 → 智能体管理 → 工作流 → 创建工作流」。
3. 选择「任务型工作流」和从空白创建（若有该选项）。
4. 名称填 lowcode_initial_planner_v1；若另有展示名称，填「低代码初始规划V1」。
5. 描述填「根据本轮结构化context生成初始规划候选；后端独立校验，用户确认后保存。仅验证单项能力。」图标保留默认。
6. 先核对创建页和模型选项，再创建一个草稿。DeepSeek是否可选以当前账号和空间的实际列表为准；无可选模型时先记录，不新购模型、不修改旧连接。

## 验证顺序与边界

三个输入样例使用固定测试日期，不是从系统时钟取值。examples/*.input.json 是内部context测试数据，不是官方API请求体。

- normal：已知工作90分钟；17日预算60、占用30，18日预算90、占用30，可用90；应 feasible。
- infeasible：相同范围工作120分钟，可用90；应 infeasible，缺口30，tasks=[]、questions=[]。
- clarification：未给必要范围和工作量；应 needs_clarification，tasks=[]，只问必要范围/计算信息。

先逐个页面试运行，每例一次并人工检查逐日占用、工作总量、范围、完成标准及五字段结构。失败先分析结果，不自动重试。
三分支通过后才准备发布部署：先列明控制台实际实例规格、计费模式和关联收费资源，再由用户操作。
随后根据该部署的官方API文档和控制台调用示例实现独立适配器；重新验证路径、鉴权、请求参数、同步/异步/流式协议和响应封装，不复用旧路径、query封装或SSE解析。
真实调用通过后再交B联调 generate_initial_plan(context)。页面成功、API成功、保存闭环成功分别记录。

模型仅返回内部候选。内部五字段不等于共享 PlanProposal；B负责映射、独立校验、容量计算、正式ID、revision、幂等和确认保存。共享 contracts/openapi.json 保持原样。
不在前端配置低代码密钥，不修改默认方案或旧方案凭据；后续独立本机配置放 .private/，该目录已被本目录的 .gitignore 忽略。

## 费用与待核对项

不承诺免费，也不保证绕过旧故障。模型试运行消耗Token；套餐额度、超额CU和关联MaaS/LTS/APM/AOM等费用，以当前资源、订阅和账单页为准。
先前采用预置DeepSeek-V4.1-Flash-1017完成页面验证；2026-11-18已改选lowcode_deepseek_flash_v1（DeepSeek官网deepseek-flash），三个分支各执行一次完整工作流。短期记忆关闭，JSON输出、非流式，最大回复长度4096。用户随后单独部署，三个真实API分支已通过。未推送或创建PR。
版本历史已独立回读lowcode_v0_1和lowcode_v0_2_deepseek；提交新版本时同步部署复选框为false，后由用户另行部署，API已发布状态和新实例认证均已回读。不能仅凭版本已发布认定API已部署。当前本地保存的是人工整理的配置材料、代码和验证证据，平台原始工作流导出文件尚未归档。

本阶段产物是有模型调用的初始规划工作流，未创建/验证独立单智能体或多Agent协作；不把工作流与自主智能体视为同义。后续路线、验收边界见 下一步与协作边界.md。

已确认：西南-贵阳一、任务型工作流、专用DeepSeek官网模型已发布、context对象输入、模型JSON输出、代码序列化、三个分支的页面及真实API完整候选JSON文本返回。
新部署URL、API Key认证、inputs.context输入与最终SSE候选输出已实测；地址和Key仅保存于本地.private/。费用及资源使用需持续依实际套餐/账单核对；超时、取消及并发稳定性未做云端覆盖测试。下方保留配置过程，当前阶段以本页顶部及验证记录最新节为准。

## 官方依据（2026-11-17核对）

- [创建工作流](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0047.html)
- [对话型和任务型差异](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0042.html)
- [开始节点](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0060.html)
- [大模型与JSON输出](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0062.html)
- [结束节点](https://support.huaweicloud.com/lowcode-agentarts/end_node.html)
- [计费概述](https://support.huaweicloud.com/price-agentarts/agentarts_08_0002.html)

仅借鉴旧初始规划的业务规则和内部候选Schema；不引用或复用其平台配置、调用脚本和凭据。
