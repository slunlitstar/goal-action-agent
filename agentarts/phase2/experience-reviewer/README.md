# A4复盘与经验：独立平台配置材料

2026-11-20。当前为内部候选草案，不是已确认的公共HTTP契约，不声称后端已完成经验持久化。用户截图确认experience_reviewer_v1已配置query/context_json两个String引用，复用lowcode_deepseek_flash_v1，关闭流式输出和短期记忆；系统提示词尚为空。

## 页面配置

大模型系统提示词粘贴system_prompt.txt全文；用户提示词替换原来的{{query}}，粘贴user_prompt.txt全文。输入两个引用保持不变。context_json描述可填“最新任务事实、复盘来源和可用经验JSON文本”。

保持raw_output文本String。结束节点输入result引用大模型.raw_output，指定回复{{result}}。不需要把output.schema.json粘到页面，也不需要新建额外模型服务或代码节点。

## 输入与输出草案

query是本轮用户话语；context_json可含goal/tasks、sources与experiences。sources用于关联已确认事实、用户解释/决定/观察；每项id/kind/text，可含task_id。query是保留来源标记，不是数据库ID。模型不能生成正式来源记录。样例所有UUID及revision均为人工合成，不是实际A2确认保存取得。

experience_references仅从后端提供且confirmed=true、active=true、deleted=false、适用本轮并未被用户拒绝的经验中选取。空或缺记录则为空，不调用真实检索。草案中的sources/experiences结构需要先与B对齐；不将其静默加入现有公共ChatTurn。

输出五字段：reply用于自然交流；questions用于必要澄清；review区分facts/cause_hypotheses/trial/observations；experience_suggestion是待确认候选或null；experience_references是符合条件的已有经验引用。经验候选状态pending_observation或user_reported_observation描述证据程度，不是数据库确认/保存状态。

用户提出方法不等于已经尝试，用户认同原因不证明因果；只有明确要求整理/形成/保存经验且情境与方法充分，才出经验候选。保存前后仍需B管理来源、ID、确认与revision。更正/停用/删除通过B/C管理入口，不是本轮候选输出的隐式写入。后续A1/A3实际检索参考尚未接入，不能把A4返回引用说成规划已采用。

## 第一条先只测复盘

context_json粘贴examples/normal.context.json全文，query粘贴examples/normal.query.txt。与A3预算排期样例不同，本例不排日期，提供一条确认反馈来源，experiences为空。

期望：15分钟剩余列为事实；手机干扰列为user_reported的可能原因；把手机放远为user_decided的尝试；observations=[]，experience_suggestion=null，experience_references=[]。不推算花了15分钟，不假造试用效果，不声称保存。normal.expected.json为人工期望，不是云端响应。

## 后续少量边界（按首例结果逐项测）

1. 同一context，明确说“先把这个方法整理成待观察经验，还没试过”：经验候选pending_observation，不能写已有效。
2. 同一context，自报“今天把手机放远后，复习时没有再看消息。只试过这一次，请整理成经验”：可有user_reported_observation及query来源，说明一次自报的局限，不能据此把任务改done或保证因果。
3. “把刚才那个存了”：没有明确对象的context应先澄清，experience_suggestion=null，不能捏造上一条待确认卡。
4. 给已确认但停用/删除或不适用的经验，要求复盘：experience_references=[]；不能只因相似措辞引用。需由B在查询阶段过滤，生成后再复核。

最后一项可使用examples/references.context.json及references.query.txt做混合筛选测试：仅尾号001为已确认、启用、未删除且适用的经验，应只引用其真实输入ID并说明理由；002停用、003删除、004未确认、005跑步场景不适用，均不得引用或把其方法混入回复。experience_suggestion=null；若提供下次方法，trial.decision=suggested，不能擅自标为用户已决定。这些经验和来源均为合成记录，不证明已实现真实经验库检索。此混合例不单独覆盖“全部不可用”分支。

用户提供的五例模型输出已通过普通复盘、待观察候选、一次自报观察候选、模糊保存澄清和混合经验筛选的主要内容检查，详见验证记录.md。混合筛选只引用已确认、启用、未删除且适用的001经验；此例不证明全部不可用、缺状态、用户拒绝等分支均通过。结束出口、发布、A0路由、真实API、B/C经验确认管理与后续规划引用仍待验证。A0完整路由按用户安排待A4接入后统一检查。
