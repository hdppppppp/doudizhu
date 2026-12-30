# 独立 AI 发牌模块

本目录实现发牌功能，尚未接入 NestJS 房间、钱包或客户端。运行时只需要 Node.js 24 的内置模块；没有 npm 运行依赖，也不加载神经网络。现成 HyperDou-Net 权重只在云端生成、评估牌局时运行。

已实现：完整牌组校验、循环座位映射、随机花色 ID、加密牌库导入、SQLite 持久化、全局点数布局去重与单次消费、幂等开局、三档机器人策略选择、固定队友能力、结算幂等与下一局自适应、内部 HTTP 接口和 Docker。当前没有调用游戏后端的运行接口。

SQLite 是独立模块的存储适配器，采用 WAL 和短事务；将来接入现有后端时再把同一语义接到 PostgreSQL 房间事务。不能把两个独立数据库的写入误称为已经具备跨库原子性。

## 服务器测试

以下命令在服务器执行，本地无需安装 Python、Rust、PyTorch 或 npm 依赖。将同一 Release 的文件放在一个空目录。

```sh
sha256sum -c SHA256SUMS
gzip -dc rongxia-dealer-linux-amd64.tar.gz | docker load
mkdir -p pool secrets
unzip demo-pool.zip -d pool
docker run --rm --entrypoint node rongxia-dealer:latest -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))" > secrets/dealer_api_key
docker compose run --rm dealer node dist/cli.js import --file /packs/deal-pool.enc --key-file /packs/DEMO_ONLY.key --allow-demo
docker compose up -d
curl --fail http://127.0.0.1:8010/healthz
```

为方便容器读取测试密钥，挂载文件须对容器 UID 1000 可读；生产使用受限的所有权/组权限。Compose 仅绑定宿主机回环地址，数据保存在命名卷中。测试包中的 `DEMO_ONLY.key` 是公开演示密钥，配套牌库也仅供试跑；导入演示库必须显式加 `--allow-demo`，生产牌库导入默认拒绝演示标记。

使用服务器上的 curl 验证一次开局：

```sh
curl --fail http://127.0.0.1:8010/v1/deals \
  -H "Authorization: Bearer $(cat secrets/dealer_api_key)" \
  -H 'Content-Type: application/json' \
  -d '{"gameId":"server-test-1","userId":"tester","humanSeat":0,"mode":"quick","rulesVersion":3,"computers":[false,true,true]}'
```

相同请求再次执行返回同一副牌，不重复消费。返回值包含三家完整手牌，是仅供受信任游戏服务器使用的内部接口，不能让客户端直接访问或记录到公共日志。

## 接口

除 `GET /healthz` 外，所有接口均要求 Bearer 密钥，JSON 请求上限 8 KiB。密钥由 `DEALER_API_KEY_FILE` 指向的文件提供，最少 24 字符。没有该文件时服务拒绝启动。

| 接口 | 请求 | 结果 |
| --- | --- | --- |
| `POST /v1/deals` | `gameId,userId,humanSeat,mode,rulesVersion,computers,profile?` | 起手牌、底牌、首叫座位与服务器内部元数据 |
| `POST /v1/policies` | `gameId,landlordSeat` | `human/rules/net` 三席策略；确定一次后固定 |
| `POST /v1/results` | `gameId,userId,landlordSeat,winnerSeat,status,compatible,dealRound?` | 是否纳入统计、下一局挑战及冷却 |

`profile` 可为 `casual/standard/expert`，每个机器人对手在角色确定后分别以 25%/60%/100% 概率采用完整 Net，其余采用现有规则策略。这个接口输出策略指令；实际调用出牌模型由后续后端适配完成。真人为农民时，电脑农民队友固定 Net。地主身份冲突、游戏 ID 对应不同请求、结算对应不同结果均返回 409。

`status` 为 `completed/aborted/fault`。只有正常、兼容、适用房间的结果更新统计；玩家作为农民时队友获胜也记为获胜。重复结算返回原结果。角色与机器人档位不匹配的旧局不污染新窗口。

`dealRound` 默认 1；全不叫重发后，适配器必须提交实际的 2 或 3。模块会将这类结算的实际牌源记为随机洗牌，不能把被弃用首轮候选的标签当成最终手牌难度。

`DEALER_AUTOMATIC_DIFFICULTY=1` 开启下一局调节。窗口最多 40 局，至少 12 局且两种角色各至少 4 局后才调节，每次 0.05、冷却 6 局。默认初始挑战 0.5，目标区间 45%–60% 是工程初值，不保证真人胜率达到这个区间。单独使用库时自动调节默认关闭，测试 Compose 显式开启。

可选 `DEALER_AUTOMATIC_PROFILES=1` 允许挑战达到边界后、额外积累 12 局有效证据，再改变一个机器人档位。变档保留 challenge 数值，清空观察窗口，不在同一次更新中额外改变 challenge。测试 Compose 默认关闭自动变档，需完成联合难度校准后再启用。

第一轮发牌保留 20% 普通洗牌；牌库缺货或领取失败退回随机洗牌。全不叫后的重发仍由将来的游戏适配器按原规则随机处理，本模块不会在局中换牌。两真人或三真人房间不参与自适应。

## 云端构建与评估

`.github/workflows/dealer.yml` 完成 TypeScript 编译、内置测试、真实规则桥接验证。带 `[dealer-eval]` 的提交或手动触发还会：

1. 校验并加载已发布的 HyperDou CPU 镜像，不在本地下载模型。
2. 使用两片各 1 CPU / 1 GiB 的容器生成 100 个候选；每个候选覆盖基础、规划、Net、独立保守验证策略及不同对手组合。
3. 运行本项目真实叫抢、最终抢回、全不叫重发、加倍与出牌，Node 裁判判定每个动作。
4. 用布局哈希划分 70% 校准、30% 验证；分档只读取前三类策略，保守验证策略的结果不参与阈值计算。
5. 输出加密测试牌库、汇总评估；在受限 Docker 中用结构测试库执行并发、重启与导入检查，再发布测试镜像归档。

模型评估的胜率是固定代理策略的结果。小样本会明确标记 `experimental`；每档至少 500 副独立验证布局、最易/最难差异达到门槛前，不允许将评估库标成生产可用。出现同分或空档时不伪造档位差异。

性能报告 `benchmark.json` 使用明确标记的合成牌库，只测独立发牌服务；它不代表真人游戏桌数，也不代表与模型、PostgreSQL 同机后的容量。真实模型生成成本单独保存在 `evaluation.json`。所有数字以同一 Release 的报告为准。

## 加密和持久化

牌库格式为 `RDDP1`：冻结 JSON 头、随机 12 字节 IV、AES-256-GCM 密文、16 字节认证标签。原始头字节参与认证；密文摘要放在外层清单中。导入先验证认证标签，再流式解析至不可消费的临时批次，完整校验后原子启用。坏记录导致整批撤销，已有牌库和已消费摘要保留。

生产必须使用私有随机密钥，受信任生成任务读取密钥文件，公开产物中不含明文牌谱、生产密钥或生成种子。公开示例牌库与生产用途有显式区分，不能仅删掉文件名中的 DEMO 就当成生产库。

保留 `/data` 卷才能保证重启后的幂等和去重。恢复过时备份后，废弃可能已被消费的旧库存。异常中断的 staging 批次不会被领取；暂停导入后，可用 `node dist/cli.js discard-staging --pool-version <批次ID>` 清理，再重新导入；不能在活动导入过程中清理。相同数据库绑定首个活跃牌库的完整后端版本，后续版本不符会拒绝导入，更新规则时需显式迁移，而非混用旧标签。

## 后续接入边界

后续才会改造 `newGame` 的首轮发牌注入、接通真实模型出牌、将消费和结算接到现有 PostgreSQL 事务，并按版本核验异步决策。目前这些应用接入均未执行。不洗牌、癞子、组合连炸和明牌信息编码仍不在本次验证范围。
