# A2低代码反馈理解：配置起步

2026-11-19。状态：本地配置材料已准备，尚未验证本A2云端运行。复用旧反馈理解提示词中的业务规则，不复用旧Managed运行时、调用代码或凭据。此前A0初始规划与普通交流的两条视频由用户报告已录制，本次未查看视频文件。

## 当前平台操作

确认正在编辑新建的feedback_interpreter_v1，任务型；若截图仍是conversation_entry_v1，不覆盖已有交流提示词，转到新A2草稿再配置。

1. 开始节点：query String必填，描述“本轮进度或时间变化消息”；context_json String必填，描述“最新目标、任务ID与状态、日期预算及修订号的JSON文本”。
2. 大模型：lowcode_deepseek_flash_v1。query引用开始.query；新增context_json并引用开始.context_json。描述分别同上。这两个输入必须在用户提示词中实际引用。
3. 系统/用户提示词分别粘贴system_prompt.txt与user_prompt.txt。短期记忆关闭，流式输出关闭；输出暂用文本raw_output String，承载四字段JSON文本，不依赖平台对可空对象的结构化输出配置。
4. 结束：输入result引用大模型.raw_output，指定回复{{result}}。保持“开始→大模型→结束”，不添加保存或调整节点。
5. 若页面配置异常处理，采用中断、不重试。未来真实适配器严格解析最终文本一次并验证Schema、归属与业务约束；仅有合法JSON并不等于真实反馈已保存。

内部候选Schema见output.schema.json，复用公共FeedbackSuggestion和DayBudget字段，额外收紧模型完整输出及done/partial约束。不更改共享OpenAPI；proposal_id/history_stored由B补齐。

## 第一次只测一例

context_json字段填examples/context.json全文（对象JSON文本，不加外层context）；query填：

单元2还剩15分钟，明天没有可用时间了。

也提供examples/normal.input.json作为整体输入示例，其中context_json是已正确序列化的String；逐字段面板不要把整个normal.input.json塞进context_json。

预期：task_id为单元2的55555555-5555-4555-8555-000000000002；partial；remaining_minutes=15；spent_minutes=null；needs_clarification=false；预算2026-11-20=0；clarification=null；reply说明用户确认后保存，不输出日期变更。examples/normal.expected.json是人工期望样例，不是实测结果，reply/note不要求逐字相同。

context使用固定合成回放日期2026-11-19，硬截止22日，revision=10；单元1已完成，单元2/3待做。真实业务的当前日、ID、状态、预算和revision由B构造。

## 正常通过后再逐项覆盖

- 单元2已经做完了：done、remaining=0、spent=null，待确认。
- 单元2今天做了30分钟：建议卡为空，询问完成情况/剩余量。
- 单元2今天做了30分钟，还剩15分钟：partial、remaining15、spent30，两者独立。
- 我做完了：两个todo均可能，澄清对象，不猜ID。
- 明天可能没空：不直接改0。
- 单元1之前标完成是错的，还剩10分钟：走明确更正流程，不自动重开。
- 单元2做了一半，明天总共20分钟：反馈卡为空并问剩余，预算可独立为20。
- 单元2做完了，单元3也做完了：提示分次核对，不悄悄丢掉一项或把多个ID塞单卡。

以上不是全部已经通过。每项独立测试，不批量自动调用/重试。留存最终输出和必要调用证据，不保存密钥/原始思考正文。

## A0挂接与B/C同步时点

先独立验证A2，再发布版本并挂A0的“进度反馈与时间变化”意图，执行动作终止。普通交流意图仍承接一般聊天；涉及进度/预算理解的消息由A2负责，包括必要澄清，避免两条意图都包揽同一职责。测试从A0提供context_json并产生建议后停止，不立即接A3或说已保存。

需要告知B（本地待同步，未向队友发送）：A2输入为query＋context_json，必须有当前任务、真实ID、状态/remaining、当前日、硬截止、预算与revision。输出映射现有ChatTurn生成内容四字段，单卡/多预算；原反馈/预算确认端点按既有契约实现，不新增HTTP字段。A2不负责计算/增加revision，不将模型note当可信原因或正式记录。

反馈与预算分别用户确认、分别保存时，B使用每次返回的新revision，再读新context供A3。C显示两类建议及各自确认状态；部分澄清时不丢已明确的另一张卡。现有初始规划链路保持原样。
