# 素材和第三方组件说明

本页记录实验分支的构建工具、随包资源及来源。下列许可证分别适用于对应组件。

## Android 运行时

- [Cocos 4 引擎 4.0.0-beta.4](https://github.com/cocos/cocos4/blob/4.0.0-beta.4/LICENSE) 的根文件为 MIT License，版权声明为 Copyright (c) 2025 SUD。分发时保留版权和许可正文。
- Android 模板、V8 等组件有单独的许可声明。导出脚本将引擎正文复制到 APK 的 `assets/LICENSE-Cocos.txt`，将引擎提供的许可文件和模板版权头复制到 `assets/licenses/`。检查脚本验证引擎、V8 和模板声明存在。
- [Cocos 原生依赖 v4.0.0-10](https://github.com/cocos/cocos-engine-external/tree/v4.0.0-10) 随引擎构建。发布前须按实际链接内容核查第三方清单与各项分发义务。当前自动检查覆盖部分声明，不能替代完整审查。
- 屏幕文字由 Android 系统字体绘制。项目没有另行分发系统字库。

## 制作与构建工具

- [Cocos CLI 0.2.0-beta.4](https://github.com/cocos/cocos-cli/tree/0.2.0-beta.4) 的 [LICENSE](https://github.com/cocos/cocos-cli/blob/0.2.0-beta.4/LICENSE) 和自述标为 MIT，[package.json](https://github.com/cocos/cocos-cli/blob/0.2.0-beta.4/package.json) 的 license 字段标为 ISC。这里使用它在构建机上导出工程。若分发 CLI 自身，需向上游确认标注差异。
- 安装包由 GitHub Actions 调用 Android SDK、NDK、Gradle 及 Kotlin 工具链生成。云构建无需登录 Cocos 桌面编辑器或激活商业席位。各工具和托管服务仍受各自条款约束。
- [TypeScript 5.9](https://github.com/microsoft/TypeScript/blob/main/LICENSE.txt) 使用 Apache-2.0 许可，用于编译服务端代码。

## 服务端运行依赖

- [Node.js 22](https://github.com/nodejs/node/blob/v22.x/LICENSE) 运行编译后的服务。项目的主要许可为 MIT，内含组件各有声明。[PostgreSQL 18](https://www.postgresql.org/about/licence/) 使用 PostgreSQL License。部署环境分别提供运行时和数据库。
- [NestJS 11](https://github.com/nestjs/nest/blob/master/LICENSE) 的 `@nestjs/common`、`@nestjs/core` 和 `@nestjs/platform-express` 以及 [pg](https://github.com/brianc/node-postgres/blob/master/LICENSE) 在当前锁文件中均标注为 MIT。
- [reflect-metadata](https://github.com/rbuckton/reflect-metadata) 和 [RxJS](https://github.com/ReactiveX/rxjs) 在当前锁文件中均标注为 Apache-2.0。
- 实际版本和传递依赖见 [服务端锁文件](./backend/package-lock.json)。服务压缩包提供编译输出及依赖清单，部署时单独安装运行依赖。若另行分发运行时、镜像或已安装的依赖目录，需按实际分发内容保留各组件的版权和许可声明。

## 牌桌画面与声音

背景、动物头像、游戏图标、牌面、投弹和爆炸图集为本项目制作。牌桌视觉、台词和音效独立设计。没有从商业游戏提取人物、音轨或画面。

- 纸牌、引线、火箭、爆炸等 17 段拟音由 [ci/sounds.py](./ci/sounds.py) 合成。
- [57 段普通话台词](./client/android/voice/lines.json) 通过 [ci/voices.py](./ci/voices.py) 使用 [Kokoro-82M-v1.1-zh](https://huggingface.co/hexgrad/Kokoro-82M-v1.1-zh) 和 [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx) 在素材制作阶段合成。两个项目均标注 Apache-2.0。取该导出版本中的通用音色 zf_001 和 zm_010。没有克隆真人或游戏人物的声音。
- 使用的 [Kokoro 模型归档](https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-multi-lang-v1_1.tar.bz2) SHA-256 为 `6875844c082121da6e448dcb1e7f22f579042589e48611907a7d4913e88bed62`。生成工具为 Python、NumPy 和 sherpa-onnx 2.0.4。用 `python ci/voices.py <解压的模型目录>` 可重新制作，也可以在目录之后追加一个或多个声音编号，只生成相应单句。模型推理可能存在采样差异，以仓库内 WAV 为发布输入。
- APK 仅打入离线 PCM，不包含合成模型、语音识别库或远程语音服务。正常调用打包流程无需下载语音模型或输入 API 密钥。
- 联机牌桌也使用上述离线录音。[客户端报牌逻辑](./client/assets/Effects.ts) 根据牌型和余牌数安排播放，[服务端计时](./backend/src/game/index.ts) 为电脑跟牌预留间隔。当前两句余牌提示的 WAV 时长分别约为 1.29 秒和 1.37 秒。文件时长可用于安排播放顺序，端到端效果还需结合网络和设备实测。
