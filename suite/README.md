# 完整 CPU AI 包

一个镜像、一个容器，包含 HyperDou-Net v1.0 权重、Python CPU 推理、Rust 规则扩展、Node.js 发牌和策略服务、SQLite 持久化，以及 93 副演示候选牌。部署后无需下载模型、安装 Python 或运行训练。

## 安装

要求 Linux x86-64，已安装 Docker、Docker Compose 插件、curl 和 gzip。从同一个 Release 下载以下四个文件到同一目录：

- `rongxia-ai-full-linux-amd64.tar.gz`
- `compose.yaml`
- `install.sh`
- `SHA256SUMS`

运行：

```bash
bash install.sh
docker compose exec -T ai cat /data/api-key
```

第二条命令显示自动生成的 API 密钥。密钥与发牌记录保存在 `ai-data` 卷；重启会保留。请求使用 `Authorization: Bearer <密钥>`。启动脚本会校验已下载的文件、载入镜像并启动服务。

默认仅监听宿主机 `127.0.0.1:8000`。Python 推理端口 8001 仅在容器内部监听。宿主机的业务后端可调用 8000；容器内的业务后端需要配置共享网络并使用服务名 `ai:8000`。

## 接口

| 接口 | 用途 |
| --- | --- |
| `GET /healthz` | 模型与牌库健康状态，无需鉴权 |
| `POST /v1/deals` | 按用户难度分配牌组，按 gameId 幂等 |
| `POST /v1/policies` | 固定本局各座位的 human/net/rules 策略 |
| `POST /v1/play` | 根据发出的牌与历史，执行模型或规则策略，返回物理牌 ID |
| `POST /v1/decide` | 兼容原 HyperDou 原始点数接口 |
| `POST /v1/results` | 幂等结算与难度更新 |

发牌请求示例：

```json
{
  "gameId": "test-game-1",
  "userId": "test-user-1",
  "humanSeat": 0,
  "computers": [false, true, true],
  "mode": "quick",
  "rulesVersion": 3,
  "profile": "standard"
}
```

`profile` 可选 `casual`、`standard`、`expert`，对手采用模型的概率为 25%、60%、100%。真人的农民队友固定使用模型。本局策略一旦分配即固定。

确定地主后调用 `/v1/play`，`seat` 为当前行动的人机座位，`landlordSeat` 为地主座位，均取 0、1、2。服务自动把实际座位映射到模型座位，地主加上底牌。

```json
{
  "gameId": "test-game-1",
  "request_id": "test-game-1-turn-0",
  "state_version": 5,
  "seat": 1,
  "landlordSeat": 1,
  "history": []
}
```

`history` 只包含本轮出牌阶段的完整历史，每项形如 `{"seat":1,"action":["3S"]}`；过牌用 `[]`。不含叫抢地主、加倍或道具事件。返回 `action` 也采用物理牌 ID，例如 `3S`、`AH`、`小B`、`大R`。返回空数组表示过牌。请求的 `state_version` 原样返回，调用方必须在提交动作时原子校验版本。

`/v1/play` 使用第一轮已分配的牌。如果全不叫导致重发，`dealRound: 2/3` 会被拒绝；应使用 `/v1/decide` 传入实际重发牌组，结算时上报实际 `dealRound`。该接口使用点数：3..14、17 表示 2、20/30 表示小王/大王，`pure` 模式中地主固定为模型座位 0。原始格式及结算格式见 `dealer/README.md` 与 HyperDou `service/schema.py`。

## 运行与边界

Compose 默认限制整个容器为 2 CPU、1 GiB、无 swap，并采用只读根文件系统。完整包的实际云端测试结果见本 Release 的 `suite-smoke.json`，不能据此承诺真实业务牌桌并发。模型单次只执行一个决策，额外最多排队 4 个请求，总等待与执行截止时间为 5 秒；超载返回 503/504。单桌的两个人机按回合依次决策，共享一份模型权重。

演示库仅有 93 副，质量状态仍为 `experimental`，并非生产胜率已校准。库存用尽或不适配时使用随机发牌。默认开启按结算记录调整难度；自动切换 profile 默认关闭。牌库只选择开局牌，不在对局中替换手牌。

生产环境应换为私密生产牌库并关闭 `AI_ALLOW_DEMO_POOL`。可挂载私密牌库文件及密钥，然后在同一镜像中导入：

```bash
node dealer/dist/cli.js import --file /private/deal-pool.enc --key-file /private/pool.key --database /data/dealer.sqlite
```

游戏业务后端已通过 [AI 接入层](../backend/AI_INTEGRATION.md) 调用本包的发牌、策略、出牌和结算接口。业务后端继续负责明牌、道具、金豆和云端战绩回放，不包含不洗牌、癞子、组合连炸规则。保留上游 HyperDou 的许可证要求；原始模型与服务位于 `hdppppppp/HyperDou`。
