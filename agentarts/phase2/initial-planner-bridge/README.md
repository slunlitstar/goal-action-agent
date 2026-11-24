# 初始规划参数桥接（待平台验证）

2026-11-19。用途：多智能体全局String context_json → 确定性代码解析 → 既有初始规划Object context。新增桥接，不修改原初始规划输入、发布版本、调用器或B/C代码。

## 平台配置

工作流initial_planner_bridge_v1，任务型。开始节点context_json为必填String，预置query保持可选。

去掉本桥接草稿模板自带的大模型节点及其旧连线，保留开始和结束，最终连接：

开始 → 代码（解析上下文）→ 工作流（既有初始规划的已验证发布版本）→ 结束。

代码节点选择Python，粘贴parse_context.py全文。输入仅context_json（String），引用开始.context_json。输出仅context（Object），其子结构照既有A1开始节点定义：timezone/current_date为String，workspace_revision为Integer，goal为Object（title/description/deadline为String），availability为Array<Object>（date为String、available_minutes/existing_occupancy_minutes为Integer）。界面如要求显式声明全部子字段，不只声明空Object就假定能传递；以节点测试的实际输出为准。

代码不补日期、预算、字段默认值，不解析两次，不取外层{context: ...}包装。解析不代替完整Schema、工作量、容量、范围或后端确认校验。异常中断，不重试，不返回空context伪装成功。

工作流节点的context引用代码.context（整个对象）；query在必须配置时引用开始.query。按现有已发布版本核对并记录实际版本ID，不自行假定“最新”即已验证版本。输出使用固定response_content。

结束节点输入result引用工作流节点.response_content，指定回复{{result}}；不增加大模型总结，不改原始候选五字段，不添加转义修复。首次仅验证JSON文本完整透传，不预先宣称跨角色结构化结果共享通过。

## 验证顺序

1. 只测试代码节点：粘贴code-node-test.input.json（若表单逐字段填值则只取其context_json字符串值，不含展示用外层引号）。输出应为Object context，日期为固定合成回放2026-11-19/20，三个必需单元共90分钟、可用容量90分钟。此文件不是真实后端数据。
2. 空串、坏JSON、重复键、非对象或缺必需顶层数据必须明确失败。输出与原context深度相等，数字、布尔值、数组不转为字符串。
3. 代码节点通过后，再检查子工作流Object映射和结束出口；最后决定一次完整平台调用。未自动发起付费调用。
4. 验证发布桥接后，A0将直接A1子项替换为桥接子项，复用初始规划意图，动作终止；不重复保留两个相同意图路由。再验证A0 context_json→桥接→A1→候选。

官方依据：[代码节点](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0067.html)、[工作流节点](https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0063.html)。平台沙箱是否接受本解析代码及Object输出映射待实际单测，不把本机通过当平台通过。

后端协作：未来A0入口由B将最新context序列化为context_json；原A1接口保持不变。桥接真实协议验证前不要求B改现有适配器，不增加公共HTTP字段。
