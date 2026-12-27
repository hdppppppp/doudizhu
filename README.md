# 榕下牌局

面向 Android 的原创三人斗地主。可以离线练习，也可以登录好友房，由 1 至 3 名玩家和补位电脑从叫分打到结算。只计本局娱乐分。

| 部分 | 实现 |
| --- | --- |
| 牌桌 | Cocos 4.0.0-beta.4 开源引擎与 TypeScript，原生 2D 渲染、点按和滑动选牌、投弹及爆炸动画 |
| Android | Kotlin 原生注册、登录、好友房与系统触感。Android 6.0 及以上优先用 Android Keystore 加密保存会话 |
| 声音 | 17 段拟音、57 段离线普通话配音，单张、对子和三张按实际点数报牌，仅在剩 2 张、1 张时语音提示 |
| 后端 | [NestJS + TypeScript + PostgreSQL](./backend/README.md)，负责账号、房间、发牌、轮次、牌型校验、电脑出牌、超时与结算 |

## 下载安装

从 [GitHub Actions](https://github.com/hdppppppp/doudizhu/actions) 选择 `experiment/cocos-android` 分支的成功构建，下载相应制品并解压。各制品附有 `SHA256SUMS`。

| 工作流 | 制品 | 用法 |
| --- | --- | --- |
| [Cocos native Android](./.github/workflows/android.yml) | `rongxia-arm64-v8a` | 常见 ARM64 Android 手机安装其中的调试 APK |
| Cocos native Android | `rongxia-x86_64` | x86_64 Android 环境使用 |
| [NestJS and PostgreSQL](./.github/workflows/backend.yml) | `rongxia-nestjs-server` | 解压内层 ZIP，按[服务说明](./backend/README.md)配置 PostgreSQL 和 Node.js 22.17 或更高版本 |

云端构建分别缓存 Cocos SDK、导入器、按架构校验的原生库、Gradle 和后端 npm 下载内容。调试签名可能随构建变化，旧包不一定能直接覆盖安装。卸载会删除设备上的登录状态和偏好，账号与房间数据保存在服务端。

## 从练习到好友房

1. 打开应用即可做选牌、残局和自由出牌练习。牌桌下方可以分别控制配音、音效和动效。
2. 联机需先启动服务。默认测试包访问设备上的 `http://127.0.0.1:8080/v1/`，可在电脑启动后端，再对选定的测试设备执行 `adb -s <设备序列号> reverse tcp:8080 tcp:8080`。
3. 点「好友房」，注册或登录。房主创建房间并分享六位房号。其他人输入房号，预览后确认加入。房主可添加电脑，真人客人准备后即可开始。
4. 叫 3 分直接成为地主。出牌时可用「提示」，「不出」只在跟牌时可用。切到「暂离」保留座位，回到好友房可接续对局。主动离开则由电脑接手，最后一名真人离开后关闭房间。
5. 结算后点「返回好友房」。每位玩家分别确认分数，断线回来仍能看见本局结果。等待房会标出「查看结算中」的座位。三席齐备、全员确认并准备后，房主就能再开一局。也可以离开房间后退出登录。

仓库不含常驻公网服务。让不同网络的手机联机时，先部署带有效证书的 HTTPS 服务，再将 GitHub Actions 仓库变量 `RONGXIA_API_BASE` 设为公开地址，例如 `https://games.example.org/v1/`，重新构建 APK。该变量只放公开地址，数据库连接串仅配置在服务端。

## 开发与验证

- [Android 交互测试](./.github/workflows/smoke.yml) 用 Node.js 22.17 或更高版本执行 `node --experimental-strip-types --test "android/*.test.mjs"`，覆盖手势、动效、配音、联机状态与断线恢复。云端不启动模拟器。
- 后端在独立 PostgreSQL 测试库上执行 `npm test`。流水线还会解压制品、安装运行依赖并执行两账号联机验证。
- Windows 本地验收仅在已运行且名称完整匹配「MuMu安卓设备」的实例上进行。将对应 APK 和校验清单放在 `out/rongxia-<架构>/`。运行 `python android/verify.py --cards-only` 可检查离线牌桌。完整验收先编译 `backend/dist`，设置独立测试库 `DATABASE_URL`，在未登录的测试包上运行 `python android/verify.py`。脚本会临时启动服务和本机端口转发，并将游戏画面与日志写到 `out/mumu/`。
- 加上 `--recovery` 可在支持 Android Keystore 的测试设备上验证冷启动找回原座、暂离回桌、对局中重启测试服务、退出后冷启动保持未登录。此选项只重启本项目应用和脚本自身启动的后端进程。
