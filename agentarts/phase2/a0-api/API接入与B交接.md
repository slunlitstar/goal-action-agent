# 给B：A0实际API接入资料

2026-11-24。A0发布API已完成一次真实普通聊天调用；[验证记录](真实API验证记录_2026-11-24.md)与[实测业务结果](examples/chat.observed.final.json)说明通过范围。不是全部角色和业务持久化验收。

## 已核实的请求方式

- POST地址见a0.config.example.json的invoke_url。这是A0的运行时，不能直接改写已有A1私密配置。
- Header：Content-Type: application/json; charset=utf-8；Authorization: Bearer加原始A0入站Key；x-hw-agentarts-session-id；本次还传X-Request-Id与X-Invoke-Mode: published。
- Key与底层模型服务Key不同，仅服务端私密配置，不能进前端、文档、Git或日志。示例里的空api_key不是可用凭证；由队长单独安全交接。不要复制原截图中的值。
- 最小实测请求体如下。context_json为JSON序列化后的字符串；真实业务每轮由B从最新状态构建，不能固定写"{}"。

```json
{
  "inputs": {
    "query": "你好，今天有点累，想先聊聊，不用安排计划。",
    "context_json": "{}"
  }
}
```

平台Curl和Python截图的包装有差异，本次实际成功的是上面的inputs包装，不采用截图Curl的顶层query。UTF-8发送；会话标识不能固定复制平台示例，按实际会话范围管理，独立验证使用新会话。

## A0的SSE与原A1不同

本次实测事件为task_start/workflow_start/message/workflow_end/task_terminated/task_end/end。业务结果在workflow_end.data.answer，是交流四字段JSON字符串。message可能为增量/过程内容，不读取其中思考或summary充当最终结果。完整读到任务终结和end，失败/中断不返回半份成功。

task_terminated在本次“子工作流执行后终止”的正常配置下出现，不应仅凭事件名称当异常。它与task_end/end及选中工作流身份一起核对；不能忽略实际错误或未终结的流。

已有A1调用器只接受workflow_finished.data.outputs.responseContent再加end，并校验初始tasks五字段；不能直接套到A0。可以复用其严格JSON、SSE分帧和禁止重定向/自动重试等辅助逻辑，A0外层事件解析与角色Schema必须独立适配。

当前只实测了一次终止型普通交流路径。桥接/嵌套、多个workflow_end或其他路径首次接入时要结合选中的工作流身份和外层任务终结取结果，不能取流里第一个工作流输出，也不能假定所有路径只有一个workflow_end。身份/事件不明确时明确报未支持，保留脱敏诊断，不从中间message补答案。

## 业务输出如何承接

交流与A2有四字段，但交流feedback_suggestion为空；A3为含assignments的五字段；A4为含review与experience_suggestion的五字段。分别校验，不能统一当作A1 tasks。

由B补proposal_id/history_stored、正式ID、版本与确认事务。模型结果和平台会话不直接更新数据库。A3使用确认后的最新状态和其他目标占用；A4来源与经验资格由服务端过滤/复核。

原有A1真实初始路径保持可用；A0接入是新增适配，不因切换而让未接角色静默变成Mock或假保存。接口失败无自动付费重试，外部调用在事务外，生成返回和接受时复核最新版本。

## 接下来只做新的接入验证

入口和普通交流目前已经有真实API证据，B可开始对应适配。其余角色跟随真实反馈/调整/复盘业务联调核对，不要求队长重新批量跑独立平台样例。对尚未实际接通的角色和经验保存/检索，继续标待联调。

本机probe_a0.py仅作一次请求的私有协议采集，不是生产客户端。它不输出响应原文、凭证或思考，不能凭HTTP200摘要当全部业务通过。后端继续提供明确的超时、失败和幂等处理，并将来源真实/模拟写入meta。
