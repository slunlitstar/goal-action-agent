# DeepSeek官网模型接入诊断

范围：只针对本次新建的低代码专用供应商与模型服务，不排查或修改旧Managed Agents。

最新进展：2026-11-18助手已发布该模型服务，并将原工作流改选为该服务；三个样例均通过云端完整流程和本地候选校验。工作流版本lowcode_v0_2_deepseek提交时未同步部署，后由用户单独完成部署，三个真实API分支也已通过。详情见验证记录.md；下文保留排错过程。

## 当前证据

- 用户已创建供应商「低代码专用DeepSeek」，显示已配置鉴权；这不等于Key已验证。
- 模型服务名称lowcode_deepseek_flash_v1，用户按官网文档配置model=deepseek-flash、文本对话、标准OpenAI协议、完整地址https://api.deepseek.com/chat/completions。
- 第一次提供的模型调测错误为Authentication Fails / api key invalid。
- 用户随后提供Not Found，展开“查看错误码及错误信息”没有内容。该平台提示未包含上游HTTP状态码、实际出站URL或请求体，不能直接认定为HTTP404或模型名错误。
- 不删除供应商，不改旧凭据，不凭猜测切换URL或model；以下为经过限量请求取得的新证据。

## 2026-11-18实际诊断

- 用户在本地独立私密文件中填写本次Key后，直连GET https://api.deepseek.com/models返回HTTP 200，模型列表包含deepseek-flash和deepseek-v4-pro。生成请求数为0。
- 随后直连POST https://api.deepseek.com/chat/completions一次，model=deepseek-flash、thinking关闭、stream=false、max_tokens=16，提示仅回复OK。返回HTTP 200且正文为OK，用量为输入8、输出1、合计9 Tokens。未回显密钥、请求头或原始服务端错误。
- 该结果证明本地独立Key与官网聊天接口、模型在该次请求中可用；不证明华为存储的Key与本地相同，也不证明华为转发可用。
- 通过浏览器查看专用模型服务，确认类型为文本对话、标准OpenAI协议、模型名deepseek-flash、流控10次/秒、状态未发布。
- 在服务详情及编辑框的实际值中确认，接口地址末尾多出U+2060（WORD JOINER，十进制8288）不可见字符。只将地址替换为纯ASCII的https://api.deepseek.com/chat/completions并保存，平台显示“编辑模型服务成功”，更新时间2026-11-18 12:56:13。
- 保存后立即进行一次平台调测，最大回复长度100，提示仅回复OK，仍返回Not Found。等待超过5分钟后，刷新模型调测页面，保持同一模型服务、流式输出、最大回复长度100，再发送一次相同提示，平台显示“完成深度思考”并回复OK。此次模型接入调测通过。立即失败而延迟成功与配置同步延迟相符，但未取得网关日志，不能确定内部缓存机制。
- 成功页面截图仅保存在本地.private/deepseek-platform-success-20261118.png，未复制到公开仓库。实际共进行一次官网最小生成请求和两次华为平台调测，无自动重试或批量切换模型/地址。
- 未发布模型服务、未部署工作流、未调用工作流API、未修改旧Managed Agents或业务数据。

## 直接读取官网模型列表

官方文档：https://api-docs.deepseek.com/zh-cn/api/list-models/ 。GET https://api.deepseek.com/models列出可用模型，id用于请求model字段。网页文档的示例不是本账号实际列表。

probe_deepseek.py只发送一次固定官网地址的GET请求，无生成请求、无自动重试、不跟随重定向。读取独立私密文件.private/deepseek-model-check.json中的api_key；不读取旧方案配置、通用环境变量或平台上存储的Key。
这里填写的是与本次新供应商相同的DeepSeek官网Key，用于隔离诊断，并非第三把Key；用户本机填入，不发送聊天。

```powershell
.\run.ps1 --init-deepseek-config
# 用户在本机填写.private/deepseek-model-check.json后
.\run.ps1 --check-deepseek-models
```

输出仅为HTTP状态、模型ID列表、deepseek-flash是否在列表、generation_requests=0，不打印Key、请求头或原始错误正文。不会调用工作流API，不读取运行时Key，不写业务数据。

若列表成功，只能证明该次官网/models鉴权及发现可用；不能证明/chat/completions或华为平台转发已经成功。届时再依据结果决定是否需要一次最小生成请求或检查平台保存的URL/参数，不能自动批量试不同地址或模型。

## 离线测试

新增4项模拟测试覆盖固定GET地址、仅输出模型ID、401/404不回显凭据、无旧配置回退、空值或错误格式Key在发请求前失败。连同调用适配测试共24项通过；真实官网诊断结果见上方记录。

## 后续若复发，可用于技术支持的说明（尚未发送）

西南-贵阳一区域，AgentArts开发配置中的自定义模型调测持续提示Model request error: Not Found。供应商使用Api-key鉴权；模型服务为lowcode_deepseek_flash_v1，model=deepseek-flash，文本对话，标准OpenAI协议，地址https://api.deepseek.com/chat/completions，尚未发布。

相同本地Key直连官网/models返回200且列出deepseek-flash；直连/chat/completions返回200及OK。已清理华为保存的接口地址末尾U+2060不可见字符，并确认保存成功；清理后的立即调测仍失败，等待超过5分钟刷新后调测回复OK。如后续再次出现同样错误，请核对模型网关实际生效的配置、实际出站URL（包括编码后的路径）、上游HTTP状态码及脱敏错误正文，并确认该区域服务配置同步是否正常。页面“查看错误码及错误信息”未提供进一步内容。

提交时可在私人工单补充最新request_id和测试时间；无需附API Key或Authorization。不要把request_id、账号或模型资源ID写入公开仓库。本说明不代表已提交工单，也不代表已确认华为平台故障。

文档依据：
- 华为自定义模型服务配置：https://support.huaweicloud.com/lowcode-agentarts/agentarts_05_0191.html
- 华为标准OpenAI接入实践：https://support.huaweicloud.com/bestpractice-agentarts/agentarts_06_0096.html
- DeepSeek官方请求示例：https://api-docs.deepseek.com/zh-cn/
