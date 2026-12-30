独立 AI 发牌模块的服务器测试包，尚未接入游戏后端。

- 现成 HyperDou-Net 仅在云端评估候选牌局，运行时无模型和 npm 依赖。
- 包含持久化选牌、三档机器人策略指令、结算幂等、下一局自适应、加密牌库和 Docker。
- demo-pool.zip 是小样本演示库，密钥公开，只能用 --allow-demo 显式导入；不代表已校准真人胜率。
- 模型生成成本、分档验证和独立服务性能分别见 evaluation.json、manifest.json 和 benchmark.json。
- 部署步骤见 README.md；实际承载牌桌数需后续接入后再测。
