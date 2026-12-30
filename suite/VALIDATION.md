# 完整 AI 包交付记录

构建代码：`b504fe33d255f742d6337260a500e5f2809e4673`。

GitHub Actions：`https://github.com/hdppppppp/doudizhu/actions/runs/52717222286`，2026-12-30 全部通过。所有编译、依赖安装、模型运行、对局和镜像构建均在云端完成。

Release：`https://github.com/hdppppppp/doudizhu/releases/tag/ai-full-b504fe3-1`。

镜像归档 `rongxia-ai-full-linux-amd64.tar.gz`，461,387,858 字节。发布资产 SHA256：

```text
04d31b05085daedb21e93115307e3c09875398df4ce25f453aad0633c8b052b4
```

## 已验证

- 原发牌与新增整合测试共 26 项通过。
- 整个容器限制为 2 CPU、1 GiB、无 swap。
- 使用镜像内真实 HyperDou-Net v1.0，三个地主座位各跑一局，共 131 回合、89 次模型动作，非法动作 0 次。真人座位在测试中使用现有规则策略代理。
- 三次原始点数接口与物理牌接口结果一致，4 请求突发全部成功。
- 89 次模型动作完整 HTTP 延迟：平均 106.73 ms、P95 201.22 ms、P99 212.17 ms。
- cgroup 记录的容器峰值内存为 299.60 MiB。该值为首次启动及三局短测期间采样范围，不能作为长时间运行的内存上界。
- 重启后 API 密钥、三笔发牌记录和四次决策结果一致。
- 正常停止退出码为 0，未触发 OOM。

以上是功能联测与短时延迟记录，不是满载压力测试或真实业务牌桌容量承诺。公开报告 `suite-smoke.json` 不包含完整暗牌、历史或密钥。

本版本尚未接入业务后端。发牌演示库为 93 副 experimental 候选；库存耗尽后使用随机发牌。首轮支持统一 `/v1/play`，全不叫重发使用实际牌组调用 `/v1/decide`。
