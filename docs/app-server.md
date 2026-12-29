# 离线执行与重新接入

在同一台 SSH 主机、同一个共享 Codex App Server 上，**手机可以在消息被服务端接收后离开**。远端继续推理和执行获准的工作。遇到必须由客户端回答的请求时，才需要有相应能力的客户端订阅这个会话。侧聊与主会话分别订阅。

这个结论适用于仍在运行的共享服务。重启服务、结束进程、断开服务本身依赖的网络，或关闭承载独立服务的 SSH 会话，都可能中断工作。手机直连的交互终端、文件下载、网页预览和语音输入也需要各自的连接。

## 哪些步骤需要客户端

| 工作 | 手机离开后 |
| --- | --- |
| 模型输出、读写工作区、命令、Code Mode | 远端按现有权限执行。代码如果又调用客户端工具或触发审批，相应步骤仍需等待。 |
| 由远端启动的 MCP 工具 | 无交互的调用可以完成。授权、表单、浏览器登录或本地设备操作需要相应的客户端。 |
| Plan 的最终计划、异步提问 | 已完成的计划可稍后选择实施或追问。异步问题可以随消息写入历史，模型可以继续工作。模型目录必须支持 `request_user_input_async` 或旧名称 `send_user_message_async`，服务端还需允许提问。 |
| `send_message_to_user_async` | 启用此功能时，服务端可以直接把提示写入当前会话。离线时无法保证手机即时收到通知。 |
| 同步提问、普通审批 | 等待回复。重新打开对应会话通常能收到仍有效的请求。 |
| 侧聊读主会话、列举会话、向主会话发送消息 | 这些是 `codex_app` 动态工具。执行到这里需要客户端接收请求、调用协议接口并回传结果。仅继承父会话已有上下文无需这一步。 |

遇到会话长时间显示「运行中」，先打开**发出请求的那条会话**。`waitingOnUserInput` 和 `waitingOnApproval` 能提示部分等待状态。实测动态工具等待时 `activeFlags` 可以为空。若工具只在桌面端实现，请在桌面端打开它。

想让长任务在手机离开后尽量独立完成，可以先把输入文件放到远端，说明任务范围和验收方式，让模型把结果写在当前会话或工作区。例如侧聊可以基于已继承的上下文做审查，回来后再要求它把结论发给主会话。提高工作区权限无法让服务端执行客户端工具。

## 接入与释放

- `thread/read`、`thread/turns/list` 和 `thread/items/list` 可以读历史。只浏览历史、保持 SSH 在线或打开父会话，都不会代替对侧聊的订阅。
- Argus 发现当前会话在运行时通过 `thread/resume` 跟随。服务端可向新订阅者重放仍待处理的请求。进行中的输出按服务端能力补齐，恢复连接不会自动重发原消息。
- 离开会话或会话进入空闲后，Argus 解除自己的订阅。`thread/unsubscribe` 不会对其他客户端发出中断命令。
- 对 Argus 启动、分支或冷恢复的会话，将 `thread_unload_delay_secs` 设为 1。设为 0 时，最后一个订阅者离开后，服务端可能在队列切换轮次的空隙卸载会话，导致下一轮中断。该延迟由服务端处理，手机无需多等一秒。已加载的远端会话保留原有配置。

### 切换应用

Android 默认通过一个[前台服务](https://developer.android.com/develop/background-work/services/fgs/service-types#special-use)维持所有已连接主机，包括只使用终端的主机。允许通知后可点 SSH 状态通知返回应用。通知不含主机名和消息内容。断开最后一台主机或关闭「后台保持 SSH 连接」会停止该服务。

每台主机上已打开、正在运行的主会话和侧聊会继续接收事件并处理支持的动态工具。审批和同步提问会等你回来决定。各会话完成后独立取消订阅，后台不轮询闲置会话，也不遍历其他侧聊。回到前台时补读历史。这个过程不改变远端权限。

若远端只支持临时侧聊，后台完成并释放后无法再次接续。仍可在当前界面复制已经收到的内容。可保存的侧聊不受影响。

后台服务不能保证网络一直可用。[深度休眠](https://developer.android.com/training/monitoring-device-state/doze-standby)、网络变化或系统结束进程都可能中断 SSH。后台断线不会反复登录。应用仍在运行时，返回前台会尝试恢复连接。已断开的交互式终端无法通过重连恢复。

iOS 或关闭此选项时，切到后台会释放会话订阅。两端切后台都会取消语音输入、文件下载和网页预览。

## 服务端向客户端发起的请求

以下是 Codex CLI 0.177.1、0.178.0 与 0.180.0 的实验协议中全部十种 `ServerRequest` 方法。审批和交互请求按 JSON-RPC 请求 ID 关联，不能只用工具条目 ID。

| 方法 | 处理方式 |
| --- | --- |
| `item/commandExecution/requestApproval` | 命令、标准输入、网络等审批。Argus 展示请求供用户决定。`humanCommand` 要求当时已有支持强制人工审批的订阅者，否则命令被拒绝。待处理的人工审批可向兼容连接重放。 |
| `item/fileChange/requestApproval` | 文件变更审批。Argus 可展示并答复。 |
| `item/permissions/requestApproval` | 增加权限。Argus 的授权范围限于本轮。 |
| `item/tool/requestUserInput` | 同步问题需等待。以 `isBlocking` 判断是否阻塞。部分连接器也会用它请求确认。 |
| `item/tool/call` | 调用客户端注册的动态工具。Argus 处理同一主机上的 `read_thread`、`list_threads`、`send_message_to_thread`。 |
| `mcpServer/elicitation/request` | MCP 表单、URL 流程等，需要支持该交互的客户端。原生用户验证还绑定特定连接和身份，不能靠别的设备接管。Argus 不代答。 |
| `account/chatgptAuthTokens/refresh` | 由外部客户端管理登录令牌时可能触发，有超时限制。Argus 使用远端已有登录。 |
| `attestation/generate` | 由显式声明设备证明能力的客户端处理。Argus 未声明此能力。 |
| `execCommandApproval`、`applyPatchApproval` | 旧协议的两种审批。Argus 使用上面的 v2 接口。 |

## 侧聊与多设备

`thread/start` 注册工具定义。原生侧聊使用 `thread/fork` 和 `attachToSource` 继承关系与工具，恢复时沿用保存的定义。旧会话缺少工具时，Argus 不尝试补写历史或调用其他程序。`isolatedDynamicTools` 适用于新建的隔离临时会话，无法把工具实现搬到服务端。

当模型获取最新上下文时，Argus 用只读协议查询。只有用户在侧聊中明确要求发送时，模型才应调用发送工具。客户端还会核对主机、父子关系、来源轮次和目标状态。主会话运行中使用带 `expectedTurnId` 的 `turn/steer`，空闲时用 `turn/start`。

协议中的 `thread/inject_items` 供客户端向模型历史追加原始条目。实测在 0.180.0 的空闲会话中调用后，时间线里没有新增用户消息，也没有启动新一轮推理。手动发送下一条消息后，模型才看得到注入的内容。它无法代替上述跨会话发送流程。

同一请求可以送到多个订阅端。服务端只采纳先到的有效答复，但两个客户端可能在回复之前就各自执行了写入。实测相同的 `clientUserMessageId` 也不能保证去重。

Argus 仅为本机发起的侧聊轮次执行向父会话的写入。已保存的连接在系统安全存储中保留近期输入和工具调用的 ID，方便应用重启后识别排队消息和重复请求。记录不含消息正文。临时连接只记录在内存中。缺少发起记录时只跟随，回执丢失时请先核对主会话。其他客户端可能有自己的处理方式，协议不保证跨客户端只写一次。

## 验证范围

在隔离的 `CODEX_HOME` 下运行实际 App Server 和 SSH 传输，使用可控模型响应。先断开全部 SSH 会话，再让模型返回工具调用。分别检查只读历史、重新订阅、两个订阅端同时收到请求及回执丢失。可用 `ARGUS_TEST_CODEX` 指定 CLI 并运行 `npm run test:integration`。

- 三个版本均验证了普通输出、命令、Code Mode、队列、异步问题、同步提问和动态工具。另在 0.180.0 验证了命令、文件变更和附加权限三类审批、异步提示、远端 MCP 调用和表单重放。强制人工审批、身份验证、令牌刷新及设备证明的边界依据官方说明和源码。
- 用 `codex app-server generate-ts --experimental` 比较这三个版本。十种服务端请求和 90 种通知的方法名集合未变。0.178.0 相比 0.177.1 增加客户端请求 `thread/images/read` 和 `accountSession/add`，0.180.0 相比 0.178.0 增加 `account/organizationMessages/dismiss`。0.177.1 的历史直接返回图片数据。
- 工具可用性还取决于模型目录和配置。用同一模型名时，0.177.1 的内置目录未提供异步提问，0.178.0 提供了。测试用的隔离目录显式声明此能力，详见 [工具注册条件](https://github.com/openai/codex/blob/rust-v0.177.1/codex-rs/core/src/tools/spec_plan.rs#L1526-L1599)。Argus 不会改写远端目录。

参考 [OpenAI App Server 协议](https://learn.chatgpt.com/docs/app-server)、[0.180.0 服务端说明](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/app-server/README.md)、[请求分发与重放源码](https://github.com/openai/codex/blob/rust-v0.180.0/codex-rs/app-server/src/outgoing_message.rs#L506-L752)。
