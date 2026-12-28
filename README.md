# 榕下牌局

面向 Android 的原创三人斗地主。「经典斗地主」可离线和两名电脑从叫分打到结算。好友房支持 1 至 3 名真人，不满三人可由电脑补位。只计本局娱乐分。

| 部分 | 实现 |
| --- | --- |
| 牌桌 | Cocos 4.0.0-beta.4 开源引擎与 TypeScript，原生 2D 渲染、点按和智能滑选、投弹及爆炸动画 |
| Android | Kotlin 原生横屏大厅、图解玩法、游戏设置、注册登录和好友房。Android 6.0 及以上优先用 Android Keystore 加密保存会话 |
| 声音 | 17 段拟音、57 段离线普通话配音，单张、对子和三张按实际点数报牌，仅在剩 2 张、1 张时语音提示 |
| 后端 | [NestJS + TypeScript + PostgreSQL](./backend/README.md)，负责账号、房间、发牌、轮次、牌型校验、电脑出牌、超时与结算 |

## 下载安装

从 [GitHub Releases](https://github.com/hdppppppp/doudizhu/releases/latest) 下载签名 APK，无需本机编译。常见 64 位 Android 手机选文件名末尾为 `arm64-v8a.apk` 的版本，x86_64 模拟器选 `x86_64.apk`。可用 `Get-FileHash -Algorithm SHA256 <文件>` 对照发布页的 `SHA256SUMS`。

调试包与正式包使用不同证书。若系统提示签名冲突，请先确认已记下账号信息再决定是否卸载旧调试包。卸载会清除本机登录状态和偏好。后续同签名的新正式版本可直接升级。

## 从练习到好友房

1. 在大厅选「经典斗地主」开始离线对局，或进「残局挑战」「牌型练习」「自由出牌」。右上角「玩法说明」可查看示例牌和计分。大厅右上角与牌桌右下角的「设置」共用配音、音效和动效偏好。切到设置时对局计时仍会继续。
2. 好友房需先启动 [NestJS 和 PostgreSQL 服务](./backend/README.md)。v1.0.0 默认访问设备上的 `http://127.0.0.1:8080/v1/`，可在电脑启动后端，再对选定的测试设备执行 `adb -s <设备序列号> reverse tcp:8080 tcp:8080`。
3. 点「好友房」，注册或登录。房主创建房间并分享六位房号。其他人输入房号，预览后确认加入。房主可添加电脑，真人客人准备后即可开始。
4. 叫 3 分直接成为地主。出牌时可用「提示」，「不出」只在跟牌时可用。切到「暂离」保留座位，回到好友房可接续对局。主动离开则由电脑接手，最后一名真人离开后关闭房间。
5. 结算后点「返回好友房」。每位玩家分别确认分数，断线回来仍能看见本局结果。等待房会标出「查看结算中」的座位。三席齐备、全员确认并准备后，房主就能再开一局。也可以离开房间后退出登录。

仓库不含常驻公网服务。让不同网络的手机联机时，先部署带有效证书的 HTTPS 服务，再将 GitHub Actions 仓库变量 `RONGXIA_API_BASE` 设为公开地址，例如 `https://games.example.org/v1/`，重新构建 APK。该变量只放公开地址，数据库连接串仅配置在服务端。

## 智能滑选

在「牌型练习」第一题，从 8 向右滑到 5，松手会补上一张 4。滑到第二张 4，松手会收回多选的那张。若滑到 4 再退回 5，就会保留手动选的四张。最终都要点「出牌」才会打出。

经典局和好友房只在轮到自己跟顺子或连对时纠正。每次最多改一张，须能压过上家且不拆炸弹。手动点选、已有选区、反向拖回和等待其他玩家时不会触发。

## 构建与签名

- [Android 工作流](./.github/workflows/android.yml) 在 GitHub Actions 分别构建 ARM64 和 x86_64，缓存 Cocos SDK、导入器、按架构校验的原生库和 Gradle。[后端工作流](./.github/workflows/backend.yml) 缓存 npm 下载内容，产出 `rongxia-nestjs-server`。
- 常规推送生成调试 APK。发布前先更新 [version.json](./client/version.json) 里的版本号并递增版本代码。手动运行工作流选择 `release`，或在触发 Android 构建的提交信息中加上 `[android-release]`。云端只生成未签名正式包，不能直接安装。
- 在维护者的 Windows 电脑上核对构建提交与制品摘要。将两份 `rongxia-<架构>-release-unsigned` 解压至同名的 `out/` 子目录。在 PowerShell 7.2 或更高版本设置 `JAVA_HOME`、`ANDROID_HOME` 后运行 `./android/sign-release.ps1`。脚本核对包名、架构、版本、对齐与[证书指纹](./android/release-cert.sha256)，验证 v1、v2 和 v3 签名，输出到 `out/release/v<版本号>/`，不会覆盖已有目录。
- 正式签名依赖维护者私下保管的 PKCS#12 密钥库与 Windows DPAPI 加密口令。换机前应将密钥库及可恢复的口令分别安全备份，单独复制 DPAPI 文件无法在另一账号或电脑上解密。不要上传密钥库、口令、数据库配置或整个工作目录。

## 开发与验证

- [Android 交互测试](./.github/workflows/smoke.yml) 用 Node.js 22.17 或更高版本执行 `node --experimental-strip-types --test "android/*.test.mjs"`，覆盖手势、动效、配音、联机状态与断线恢复。云端不启动模拟器。
- 后端在独立 PostgreSQL 测试库上执行 `npm test`。流水线还会解压制品、安装运行依赖并执行两账号联机验证。
- Windows 本地验收仅在已运行且名称完整匹配「MuMu安卓设备」的实例上进行。将签名 APK 和校验清单放在 `out/release/v<版本号>/`。运行 `python android/verify.py --release --cards-only --rules --settings --classic` 可检查玩法说明、设置、五组练习与离线结算。开始时需开启三项偏好与系统动画。调试包放到 `out/rongxia-<架构>/` 并省略 `--release`。
- 联机测试会创建试玩账号，请使用独立测试库并先退出游戏账号。如果本机测试服务和设备的 8080 转发已就绪，将 `--cards-only` 换为 `--existing-server`。否则先编译 `backend/dist`、设置测试库 `DATABASE_URL` 并去掉这两个参数，让脚本临时启动服务和转发。游戏截图与日志会写入 `out/mumu/`。
- 加上 `--recovery` 可在支持 Android Keystore 的测试设备上验证冷启动找回原座、暂离回桌、对局中重启测试服务、退出后冷启动保持未登录。此选项只重启本项目应用和脚本自身启动的后端进程。
