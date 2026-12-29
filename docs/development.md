# 开发指南

Argus 使用 React Native、Expo UI 和 TypeScript。SSH 由 Rust 实现，通过本地 Expo 模块接入 Swift 和 Kotlin。

## 本地构建

在项目根目录运行 `npm ci`。安装时会打包 xterm.js，并下载 Markdown 原生公式渲染所需的 RaTeX 资源。需要联网完成这一步。Node.js 的版本范围见 [package.json](../package.json)。

安装脚本也会在 Android WebView 的原生权限回调中拒绝网页录音。升级 `react-native-webview` 时请核对 [WebView 安装脚本](../scripts/webview.mjs)。修改终端页面或触摸逻辑后运行 `node scripts/terminal.mjs`，再重新加载应用。

| 目标 | 工具 | 运行 |
| --- | --- | --- |
| iOS | Apple 芯片的 Mac、Xcode、CocoaPods、rustup | `npm run ios` |
| Android | JDK 17、Android SDK、NDK、CMake、rustup | `npm run android` |

Android 构建会读取 `ANDROID_HOME` 或 `ANDROID_SDK_ROOT`。多版本 NDK 可用 `ANDROID_NDK_HOME` 指定。原生脚本需要 Bash。运行脚本会安装对应的 Rust 编译目标并生成原生库。修改 Rust 后，重新运行对应平台命令。

## 代码结构

| 目录 | 职责 |
| --- | --- |
| [src/core](../src/core) | 连接与会话生命周期、App Server 协议、数据解析 |
| [src/ui](../src/ui) | 对话、消息、侧栏、设置和工具界面 |
| [src/platform](../src/platform) | 本机凭据、语音录制、加密图片缓存、文件导出 |
| [src/terminal](../src/terminal) | 交互终端及键盘控制 |
| [modules/argus-ssh](../modules/argus-ssh) | SSH、远端代理、PTY 和原生桥接 |
| [modules/argus-images](../modules/argus-images) | 输入框图片粘贴、相册照片缩放和转码 |
| [plugins](../plugins) · [scripts](../scripts) | Expo 工程配置、资源生成和构建脚本 |

`Sessions` 管理多个连接的焦点与生命周期。每个 `Workspace` 维护一台主机的传输、主会话、侧聊和草稿。打开历史记录使用只读查询。发送、跟随或回应远端交互时才按需订阅。协议边界和断线验证见[离线执行与重新接入](app-server.md)。

## 验证

- `npm run check` 运行类型检查和单元测试。
- `npm run test:all` 另跑 Rust 与 SSH 集成测试，需要能运行支持共享服务的 Codex CLI。可通过 `ARGUS_TEST_CODEX` 指定可执行文件。
- `npm run test:host` 启动两台只监听回环地址的演示主机。使用终端打印的临时凭据登录，按 `Ctrl+C` 关闭。

测试使用独立的 `CODEX_HOME`、临时 SSH 密钥和固定的模型回复。演示终端仅回显输入。Android 模拟器可通过 `10.0.2.2` 访问开发机的回环地址。

移动端改动还可按以下步骤复查。

- 在主会话和侧聊里分别粘贴文字和截图，从系统相册按相反顺序选两张照片，核对草稿、缩略图和发送顺序。取消选择或超出总大小时应保留原草稿。相册和剪贴板图片在本机转为长边最多 3072 像素的静态图，从文件选取则保留原始字节。
- 在真实 SSH 终端输出带行号的长文本，例如 `seq 1 1000`。上下滑动正文，再拖动右侧滑块来回定位。浏览历史时不应唤起键盘或向远端输入字符。轻点正文后应能继续输入。
- Android 同时连接两台主机，开启终端和侧聊后按 Home。确认 SSH 无需重新登录，运行中的侧聊可按明确指令读取主会话，空闲后双方都取消订阅。断开一台后仍应保留服务，全部断开后应停止。用 `adb shell dumpsys activity services app.argus.mobile` 检查 `SshSessionService`。
- 在草稿中间放置光标，打开语音输入。取消或切到后台时应停止录音并保留草稿。明确选择转写后，识别结果应插入光标位置，等待手动发送。使用实际 DeepSeek 凭据会产生费用。
- 开启润色后复制预设、修改并保存，重启后确认长提示词完整。临时关闭润色应只发起转写。润色时点「直接使用原文」，迟到的回复不应覆盖草稿。自动化测试使用模拟响应，无需真实密钥。

## 本地预览包

`npm run preview:ios -- simulator` 构建 Apple 芯片模拟器应用。把 `simulator` 换成 `device` 可生成未签名的设备包。`npm run preview:android` 构建 ARM64 APK，使用独立的本地预览签名。可用 `ARGUS_SIGNING_DIR` 指定项目外的签名目录。

预览产物位于 `dist/`。根目录的 `ios/`、`android/` 和编译生成的原生库由构建流程生成。提交前请检查暂存内容，排除密钥、签名资料、真实主机配置、会话内容和构建产物。

## 自动构建

在 [GitHub Actions](https://github.com/Tbl0x7D6/Argus/actions/workflows/ci.yml) 里打开 **CI → Run workflow**，选择分支和 `both`、`android`、`ios` 或 `checks`。所有选项都会跑格式、类型、单元、Rust 和 SSH 集成测试。测试使用固定版本的 Codex CLI 和本地模拟回复，无需模型密钥。

| 触发方式 | 检查以外的产物 |
| --- | --- |
| 推送到 `dev` | Android 预览包。提交消息带 `[ios]` 时，额外构建 iOS 设备和模拟器包 |
| 向 `main` 或 `dev` 提交 PR | 编译 Android 和 iOS 设备包，不分发、不读取签名密钥 |
| 推送到 `main` | Android 预览包和未签名 IPA |
| 手动构建 | 按平台选择，选中 iOS 时包含模拟器包 |
| 推送版本标签 | 双端正式构建、源码、第三方许可、SHA256 校验清单和 Release 草稿 |

构建完成后，在运行页底部下载 `dist-android` 或 `dist-ios`，保留 7 天。`signing-input` 是未签名的中间文件，只保留 1 天。Android 预览版显示为 Argus Dev，包名和本地数据与正式版分开。`main` 和 `dev` 的预览包可相互覆盖。其他分支手动构建的 `android-ephemeral` 使用一次性密钥。

### 配置 Android 签名

编译任务只生成待签名 APK。独立签名任务使用 GitHub 托管的干净环境，只下载 APK，不检出仓库。两套密钥分别放在不同的 GitHub Environment 中。

| 环境 | 允许部署的来源 | 用途 |
| --- | --- | --- |
| `android-preview` | 仅 `dev`、`main` 分支 | 给 `app.argus.mobile.dev` 签名 |
| `android-release` | 仅匹配 `v[0-9]*.[0-9]*.[0-9]*` 的标签 | 给 `app.argus.mobile` 签名 |

各环境分别设置加密项 `ANDROID_KEYSTORE_BASE64`（单密钥 PKCS#12 文件的 Base64）和 `ANDROID_KEYSTORE_PASSWORD`，以及变量 `ANDROID_CERT_SHA256`（签名证书的 SHA256 十六进制摘要，去掉冒号）。签名前核对包名与版本，签名后核对证书。正式版缺少配置就停止。请妥善备份正式密钥。

在仓库变量中设置 `ARGUS_SIGN_PREVIEWS=true` 启用稳定的预览签名。未启用时可在自己的仓库直接构建临时预览包。GitHub Actions 不需要 Apple 账号，设备 IPA 仍由使用者自行签名。

### 准备 Release

1. 同步更新 `package.json`、`package-lock.json`、`app.json` 和 Rust 的 `Cargo.toml`、`Cargo.lock` 版本。递增 Android `versionCode` 和 iOS `buildNumber`。运行 `node scripts/version.mjs` 核对版本。
2. 在 `docs/releases/vX.Y.Z.md` 写更新说明，缺少该文件时使用 GitHub 自动生成的说明。合入 `main` 并等待 CI 通过。
3. 对已验证的提交打 `vX.Y.Z` 标签并推送。工作流会核对版本、提交所属分支和签名，验证压缩包，计算各附件的 SHA256，再创建草稿。
4. 在 [Releases](https://github.com/Tbl0x7D6/Argus/releases) 核对说明、六项附件和旧版覆盖升级结果。确认后手动发布。

更新 Android 依赖时，请核对 `scripts/licenses/` 中随包附带的 [LLVM libc++](https://android.googlesource.com/toolchain/llvm-project/+/d8003a456d14a3deb8054cdaa529ffbf02d9b262/libcxx/LICENSE.TXT) 和 [Brotli](https://github.com/google/brotli/blob/v1.0.9/LICENSE) 许可。这两个组件的安装包没有内嵌完整声明。OkHttp 的公共后缀表声明由 Gradle 从实际使用的 JAR 中提取。
