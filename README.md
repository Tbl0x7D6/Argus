<p align="center">
  <img src="assets/icon.png" width="88" alt="Argus">
</p>

<h1 align="center">Argus</h1>

<p align="center">
  <a href="https://github.com/Tbl0x7D6/Argus/actions/workflows/ci.yml"><img src="https://github.com/Tbl0x7D6/Argus/actions/workflows/ci.yml/badge.svg?branch=main" alt="主分支构建状态"></a>
  <a href="https://github.com/Tbl0x7D6/Argus/releases/latest"><img src="https://img.shields.io/github/v/release/Tbl0x7D6/Argus?label=Release&color=555" alt="最新正式版本"></a>
</p>

<p align="center">在 iPhone、iPad 和 Android 上，接着服务器的 Codex 会话工作。</p>

<p align="center">
  <a href="#连接远端">连接远端</a> ·
  <a href="#从源码运行">从源码运行</a> ·
  <a href="docs/development.md">开发指南</a> ·
  <a href="LICENSE">MIT</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/workspace-dark.png">
  <img src="docs/images/workspace-light.png" width="100%" alt="Argus 的 iPad 界面，左侧是两台 SSH 主机的置顶会话与工作区，右侧是包含公式和代码的对话">
</picture>

Argus 通过 SSH 连接远端已有的 Codex App Server。打开运行中的会话即可跟随输出，空闲后自动释放。回到电脑上，可以继续原来的工作。

- **工作区**　同时连接多台主机，按项目路径分组。跨主机置顶、排序、搜索和归档会话。
- **对话**　流式显示 Markdown、LaTeX、图片和交互图表。支持侧聊、Plan 提问、斜杠命令和 `@` 引用。
- **远端工具**　预览与下载文件，查看网页，打开可收起的交互式终端。
- **独立配置**　为每台主机选择模型目录、推理强度和主会话、侧聊的默认权限。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-sessions-dark.png">
    <img src="docs/images/phone-sessions-light.png" width="32%" alt="iPhone 上按工作区分组的会话列表，两台主机的会话置顶在一起">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-chat-dark.png">
    <img src="docs/images/phone-chat-light.png" width="32%" alt="iPhone 对话中的延迟曲线、交互滑块和指数移动平均公式">
  </picture>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/phone-plan-dark.png">
    <img src="docs/images/phone-plan-light.png" width="32%" alt="iPhone 上的离线阅读计划，可选择继续讨论或开始实施">
  </picture>
</p>

## 连接远端

1. 用与桌面端相同的账号登录 SSH 主机。若共享服务尚未运行，可在远端执行 `codex app-server daemon start`。
2. 在「连接」里添加 `user@host` 或 `user@host:port`，选择密码或私钥，核对主机指纹。
3. 从侧栏选择会话，或点工作区旁的加号新建。长按会话可置顶或归档。

在「设置」里停用主机会断开并隐藏它，保留本机配置。

**引用消息**　长按选中文字，点「添加到对话」或「在侧聊中提问」。点开代码块可以选取其中几行。引用会保留在草稿中，点引用可查看全文，引用当前对话的回复还可单独写备注。点发送后才会提交。

**添加图片**　主会话和侧聊都能直接粘贴图片。点「＋」可从相册多选、粘贴图片或从文件选取，`/image` 直接打开相册。发送前可点缩略图预览。每条消息最多 12 项附件，图片合计不超过 8 MB。

Android 默认开启「设置 → 后台保持 SSH 连接」。切换应用时保留终端，继续跟随正在运行的主会话和侧聊，空闲后各自释放。断开最后一台主机后，后台服务停止。网络切换、系统省电或进程被终止仍可能断开连接。

**可以离开手机吗？** 共享服务可以继续处理普通对话和已获授权的远端命令。审批和同步提问仍需你本人回答。跨会话工具需要兼容的客户端在线。详见[离线执行与重新接入](docs/app-server.md)。

## 语音输入

在「设置 → 语音输入」保存自己的 DeepSeek API Key。主会话和侧聊的消息、引用备注、问题回答和计划反馈都支持语音输入。保密回答只能手动填写。

点输入框旁的麦克风，录完确认转写。文字会插入光标所在位置，长内容可以分段录入。检查后再保存备注或发送。

「转写后润色」默认关闭。开启后默认使用 Flash、Max 推理强度和「清晰结构」。可以切换模型、补充要求，或复制预设改成自己的提示词。每次录音也可以临时开关润色。润色失败时保留转写原文。

密钥和自定义提示词保存在本机安全存储中。[语音识别](https://api-docs.deepseek.com/zh-cn/guides/asr/)按时长计费。确认后录音直传 DeepSeek，开启润色会再发送本次转写和提示词，按 [Token 另行计费](https://api-docs.deepseek.com/zh-cn/quick_start/pricing/)。两步都不经过 SSH 主机或 Codex。

## 从源码运行

准备 Node.js 24.3+（24.x）、npm 和 Rust 工具链。iOS 需要 Xcode 与 CocoaPods，Android 需要 JDK 17、Android SDK 和 NDK。

```sh
npm ci
npm run ios
```

构建 Android 时使用 `npm run android`。原生 SSH 模块需要本地构建，Expo Go 无法加载。测试、打包和目录结构见[开发指南](docs/development.md)。

---

Argus 是独立的开源项目。采用 [MIT 许可](LICENSE)。四种语音润色预设来自 [OpenLess 1.3.18](https://github.com/Open-Less/openless/tree/v1.3.18-tauri)，[许可声明](src/core/openless.ts)也可在「关于 Argus」中查看。
