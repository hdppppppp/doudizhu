完整 CPU AI Docker 包：HyperDou-Net v1.0 权重、出牌推理、发牌、可调强度、结算与持久化在同一镜像中，通过一个 HTTP 端口调用。

同目录下载 `rongxia-ai-full-linux-amd64.tar.gz`、`compose.yaml`、`install.sh` 和 `SHA256SUMS`，在已有 Docker Compose 的 Linux x86-64 服务器运行 `bash install.sh`。部署无需训练或额外下载模型。

提供自动生成的持久化 API 密钥、只读容器配置，以及 2 CPU / 1 GiB / 无 swap 限制下的云端联测报告 `suite-smoke.json`。演示牌库 93 副，仍为 experimental。当前为独立服务，尚未接入游戏业务后端；重发使用原始 decide 接口。
