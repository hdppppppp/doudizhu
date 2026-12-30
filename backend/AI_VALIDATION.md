# 后端 AI 接入验证

实现分支：`feature/backend-ai-integration`。测试提交：`59afaa2f50d317007a80e3bbec46a88046d440a0`。

2026-12-30 云端工作流成功：`https://github.com/hdppppppp/doudizhu/actions/runs/52726555101`。

发布地址：`https://github.com/hdppppppp/doudizhu/releases/tag/backend-ai-59afaa2-2`。

- 后端编译成功，106 项单元与 PostgreSQL 集成测试全部通过，失败与跳过均为 0；规则模拟数量配置为 10000。
- 使用先前发布的完整 AI 镜像，在 GitHub Actions 启动真实 NestJS、PostgreSQL 与限制为 2 CPU / 1 GiB 的 AI 容器。
- 通过业务 HTTP 接口跑完一局，19 次模型动作，健康对局规则回退为 0；人类席由现有规则策略代理。
- 模型回合的业务 HTTP 请求平均 84.72 ms，P95 148.40 ms。这是短时功能联测，不是承载能力测试。
- 两个并发刷新请求只推进一次行动；验证了明牌和记牌器事件历史过滤、结果异步投递和下一局 AI 发牌。
- 停止 AI 容器后，出牌回退和随机发牌继续可用；未向客户端输出 AI 元数据或完整暗牌。
- 重发和地主座位转换、延迟结果的版本校验、超时回退、结果事务回滚与重复投递由定向测试覆盖。

安装包 `rongxia-nestjs-ai.zip` 为 83,761 字节，SHA256：

```text
1d0bc6ff3ac10590eeb53b8c56c6efd4e68196c1edb8d407b0654f0fe64417d1
```

实现改动已同步回主工作区，保留原有未提交修改。所有依赖安装、编译、模型运行和对局在云端完成。本机没有配置 AI 密钥，且检查时本机 8000 端口未启动；尚未对用户部署的 AI 实例联调。补充真实密钥并重启后端后，新对局生效。
