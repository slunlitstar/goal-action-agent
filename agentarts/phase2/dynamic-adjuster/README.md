# A3动态调整：独立平台配置材料

2026-11-20。状态：本地提示词、合成样例、内部候选校验已准备；用户提供的平台模型输出已通过正常可行、总容量不足、总量足但单任务放不下、剩余量未知四例检查。尚未验证正式API与业务保存。截图确认dynamic_adjuster_v1为任务型，开始节点query/context_json必填String，大模型复用lowcode_deepseek_flash_v1并引用二者。

## 页面配置

大模型context_json描述：确认保存后的最新任务、共享预算、其他目标占用与修订号JSON文本。系统/用户提示词分别粘贴同目录system_prompt.txt和user_prompt.txt全文。

短期记忆关闭；关闭流式输出，保持文本raw_output String。结束节点输入result引用大模型.raw_output，指定回复{{result}}。异常中断、不重试，不返回固定成功。首轮不需要新桥接或额外模型节点；模型接收上下文JSON文本，任务日期事实由B最终独立检查。

## 输入语义与B边界

本版内部草案增加tasks_complete=true和occupancy_scope=other_goals_only，明确任务列表完整、已有占用不含当前目标待重排任务；不是公共HTTP字段，尚未与B完成接入对齐。缺标记应澄清，不默认成功。

每个任务含goal_id并属于当前goal，remaining未知不能用estimated/spent替代。availability中的existing_occupancy_minutes仅统计其他目标，后端不能原样复用初始规划的所有目标占用构建器。按日剩余预算=max(0,总预算-其他目标占用)；缺预算日期不排任务。

A3内部候选为outcome/summary/reasons/questions/assignments，assignments完整覆盖未完成任务且只含task_id/scheduled_date。B据数据库原值构造现有kind=adjust的PlanProposal及TaskChange.before/after，决定can_accept并管理确认事务。本模块不修改公共OpenAPI、B/C代码或原A1适配器。

## 第一次只测normal

context_json粘贴examples/normal.context.json全文；query粘贴examples/normal.query.txt。该数据人工模拟反馈/预算已确认后的状态，不是从真实后端保存获得；workspace_revision=12也只是合成版本。

固定日期2026-11-20至23日：单元1done、剩余0保留；单元2partial剩15、旧日期19日；单元3todo剩30、旧日期20日。20日预算0，21日预算30且其他目标占用15，22日预算30且占用0，23日预算0。因此全部可用45分钟，唯一日期分配为单元2到21日、单元3到22日。不得包含单元1，不能减少剩余量或修改事实。examples/normal.expected.json为人工期望，不是实测输出。

检查最终输出和本次调用详情，不把思考内容充当结果；raw_output外的Token元数据不是业务字段。可用validate_candidate.py在本机核对提供的候选；它不证明模型理由语义完整或所有不可行判断，不代替后端事务和最新revision复查。

## 后续边界（先别批量运行）

- infeasible.context.json：总剩余45，可用30，必须infeasible、空assignments/questions。
- fragmented.context.json：可用总量45，但两天分别20和25，30分钟任务无法放入任何一天；必须infeasible，不拆成两个任务。
- clarification.context.json：单元2剩余未知；必须needs_clarification，不按estimated=30或旧反馈猜剩余。
- normal中done任务不得重排；所有案例只改未完成任务日期，不新增预算或延截止。

## 验证记录与后续

本机离线校验与用户提供的四例平台模型输出见验证记录.md。结束出口、A0挂接、正式API、B映射与保存仍待验证。真实协作先B保存反馈/预算、取最新context，再请求A3；拒绝调整不撤销此前确认的事实。
