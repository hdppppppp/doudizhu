# HyperDou-Net CPU Docker 交付

后续云端牌力与并发实测已完成，见 [HyperDou云端实测.md](HyperDou云端实测.md)。
主测对现有规则机器人 1,000 局胜率 76.2%；HTTP 重放和忙时拒绝策略需要在多桌部署前优化。

交付日期：2026-12-29。公开 fork 已创建，首个 Docker 发布包已由 GitHub Actions 构建并通过验证。
本地只克隆和编辑源码、使用已有 Python 做语法解析；没有安装推理依赖、下载权重或训练模型。
原游戏后端尚未接入此独立服务。

- 公开仓库：https://github.com/hdppppppp/HyperDou
- 发布页面：https://github.com/hdppppppp/HyperDou/releases/tag/cpu-337572362aaf-1-1
- 成功流水线：https://github.com/hdppppppp/HyperDou/actions/runs/52543654894
- 源码提交：337572362aaf86179eeb8f75b7c3b1553361afe3
- 交付包：hyperdou-cpu-linux-amd64.tar.gz，411,173,421 字节，约 392.1 MiB。
- 完整部署说明和 compose.yaml 在同一次 Release 中。

## 部署

在 Linux x86-64 服务器下载同次发布的所有附件，放入一个目录；服务器需已有 Docker / Compose。

```sh
sha256sum -c SHA256SUMS
gzip -dc hyperdou-cpu-linux-amd64.tar.gz | docker load
docker compose up -d
curl http://127.0.0.1:8000/healthz
```

Python 3.11 / CPU PyTorch / 已编译 Rust 扩展 / 固定 SHA-256 权重全部包含在镜像内，启动无需联网下载。
默认只映射服务器本机 127.0.0.1:8000，由可信后端调用；GET /docs 查看接口。
POST /v1/decide 使用原始发牌、完整历史及目标座位，返回完整动作和原样回传的状态版本。
业务后端要在房间事务之外请求，并在提交动作前重新检查版本。

## 这次 CI 的实际结果

硬件：GitHub Hosted Runner，AMD EPYC 9V74。容器限制 2 CPU / 2 GiB，禁用 swap；
单进程、单推理线程。数据来自 Release 的 performance.json。

| 指标 | CI 结果 |
| --- | --- |
| HTTP 完整自对弈 | 6 局，pure / bid123 / full 各 2 局 |
| 计时请求 | 178 次 |
| HTTP 总耗时均值 | 85.099 ms |
| HTTP 总耗时 P95 / P99 | 178.881 / 203.845 ms |
| 最大总耗时 | 213.839 ms |
| 首次行动均值 | 18.008 ms |
| 历史重放均值 | 72.393 ms |
| 服务进程历史峰值 RSS | 338.51 MiB |

所有计时包括历史重放及本机 HTTP 通信。P95 未达到研究文档中最初拟定的 100 ms 目标；
无状态重放占主要耗时，可在后续接入时考虑容量受控的按座位缓存。
这次结果不等于整台 2 GB 服务器的并发承载结论，也不包含其他业务进程的内存。
没有测量相对其他模型的牌力，也没有完成长期并发压力测试。

验证通过：Rust 单元测试、7 项 Python 行为测试、三种规则完整合法对局、
上游隐藏手牌/叫分底牌替换检查，以及 1 局 26 个中盘决策点的隐藏牌重洗检查。
镜像测试中禁用网络，验证权重和依赖完整包含。

## 本版范围

已提供独立 CPU 模型服务、HTTP 接口、过载拒绝、请求体限制、可选 Bearer token、
固定模型校验、预热、Docker 健康检查、Compose 资源限制和自动 Release。
请求采用无状态重放以便重试和恢复，共享一套权重，忙时拒绝排队。
内部决策截止为 5 秒测试预算；业务后端仍需自己设更短截止并回退现有规则 AI。
动态发牌、难度调节、原游戏后端适配尚未包含。

工作副本位于 .work/HyperDou，已推送且干净；主游戏仓库其他改动没有纳入本次提交。
