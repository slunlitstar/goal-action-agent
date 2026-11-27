# A0实际API：部署资料与单次检查准备

当前集成更新（2026-11-27）：后端已接入 A0 普通交流、反馈、调整及复盘；见[当前后端说明](../../../backend/README.md)和[发布说明](../../../docs/handoff-round2/integration-release-20261127.md)。下文保留 2026-11-24 初次探测时的范围；探测脚本仍仅供诊断，不作为正式适配器，也不要为验证代码重复触发付费调用。

2026-11-24。用户截图确认goal_action_coordinator_v1的v20261124170826版本部署成功，运行时及调用URL见a0.config.example.json。A4子工作流截图版本ID为1795141477588，其他可见引用版本延续已有记录。此后已用用户填写的私密配置发起一次真实普通聊天请求，HTTP200，实际进入conversation_entry_v1并取得正确最终回复；详见真实API验证记录_2026-11-24.md及API接入与B交接.md。其余角色API路径和后台业务写入尚未验证，不把本例当成全链验收。

## 当前证据和请求体

用户提供了平台API详情截图。Header包括Content-Type、Authorization: Bearer及x-hw-agentarts-session-id。Python示例使用inputs.query，Curl示例却显示顶层query；目前先按Python示例构建待验证的inputs包装，同时补齐本项目的inputs.context_json String，不根据截图示例预先认定真实协议已经通过。

首个最小请求为普通聊天，context_json="{}"；不排计划、不存业务，不使用过期回放日期。最终事件/返回结构需要实际响应核对，不能直接套A1的五字段tasks校验或把某个子工作流结束当成整个A0结束。

## 凭证与本机配置

截图中完整Authorization值已经露出，本目录不抄录该值。原图不要进入Git、队友交接包或演示视频；建议更换该入站凭证，再将新值保存在独立本机配置。平台入站调用凭证与底层模型服务Key不同，不复用旧Managed凭据。

仓库.private/a0.config.json是私密配置位置，已确认被根.gitignore排除。用户只需在其中填写api_key，使用原始值，不含Bearer前缀。模板只含公开调用地址和空密钥，不从截图自动提取密钥，也不覆盖已存在的私密文件。

## 检查脚本

probe_a0.py默认离线检查请求形状，不发网络请求；只有传入--invoke才发起一次可能计费的请求。没有重试，不改B/C实现、数据库或全局提供方。先用替换后的新凭证再运行真实检查；此准备步骤没有调用模型。

响应仅保存到.private随机名称文件，终端不打印原文、密钥或思考。摘要最多报告HTTP状态、类型、字节数与SSE事件计数，business_result_verified始终为false；拿到实际协议后再独立核对业务结果。这不是正式生产适配器，也不是“HTTP200即成功”的验收。

运行时需使用本机可用Python，并加-B避免产生新的字节码缓存。离线模式：python -B probe_a0.py --config 仓库.private/a0.config.json。真实单次检查额外加--invoke。从仓库根执行时须给出本脚本完整或相对路径。

当前实测已核对Bearer认证、inputs请求体、SSE事件以及普通交流最终输出；仍待核对凭据轮换状态、运维开关最终选择、其余角色的SSE输出和模型API能力。仅本次成功不能证明所有发布路径均通过。
