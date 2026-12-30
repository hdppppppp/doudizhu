# 榕下牌局 · 好友房服务

NestJS 11 + TypeScript + PostgreSQL，支持注册、登录、三人好友房、电脑补位、完整对局和断线回桌。服务端负责发牌、校验、超时操作与结算，并提供 AI 接入和云端战绩回放。GitHub Actions 在 `main` 和相关 PR 上执行云端构建、PostgreSQL 集成测试与真实模型联测。

## 运行准备

需要 Node.js 22.17 或更新版本和可连接的 PostgreSQL。CI 使用 Node.js 22 与 PostgreSQL 18。使用构建制品可以省去本机编译。以下命令在源码的 `backend/` 或制品解压后的 `package.json` 所在目录执行。

### 创建数据库

已有独立数据库时可跳过建库步骤。以管理员身份运行 `psql -h 127.0.0.1 -U postgres -d postgres`，逐行执行以下命令。`\password` 会交互式提示输入应用数据库口令。

```sql
CREATE ROLE rongxia LOGIN;
\password rongxia
CREATE DATABASE rongxia OWNER rongxia;
\q
```

应用角色需能连接目标库并在默认 schema 中创建表、索引和外键。升级已有库时，启动程序会为 `rooms` 补充 `pending` 列，应用角色需有权限修改该表。数据库应支持 UTF-8。无需授予集群超级用户权限。

将 `.env.example` 复制为 `.env`，例如在 PowerShell 执行 `Copy-Item .env.example .env`。将 `REPLACE_WITH_URL_ENCODED_PASSWORD` 替换为实际口令，特殊字符需进行 URL 百分号编码。也可直接注入环境变量，进程已有变量优先。

| 变量 | 说明 |
| --- | --- |
| `DATABASE_URL` | 必填，形如 `postgresql://rongxia:REPLACE_WITH_URL_ENCODED_PASSWORD@127.0.0.1:5432/rongxia` |
| `HOST` | 默认 `127.0.0.1`，仅本机可访问 |
| `PORT` | 默认 `8080`，取值 1 至 65535 |
| `AI_BASE_URL` | 默认 `http://127.0.0.1:8000`，由业务后端访问 |
| `AI_API_KEY` / `AI_API_KEY_FILE` | AI 密钥或后端可读的密钥文件路径；未配置时使用原规则策略 |
| `AI_PROFILE` | `casual`、`standard`（默认）或 `expert`，对局开始时固定 |
| `AI_TIMEOUT_MS` | 单次 AI 请求超时，默认 1500 ms |
| `AI_ENABLED` | 设为 `0` 关闭远程 AI |

AI 服务接入及部署说明见 [AI_INTEGRATION.md](AI_INTEGRATION.md)。填写真实密钥并重启后，新对局将接入 AI 发牌、出牌和异步结算。

### 选一种启动方式

**从 GitHub Actions 制品启动**。下载 **NestJS and PostgreSQL** 工作流生成的 `rongxia-nestjs-server`，其中包含 `rongxia-nestjs.zip`、校验清单 `SHA256SUMS` 和测试报告 `tests.txt`。核对 SHA-256 后解压内层 ZIP，按上文配置 `.env`，执行以下命令。

```sh
npm ci --omit=dev --ignore-scripts --no-audit --no-fund
npm start
```

**从源码启动**。在仓库的 `backend/` 目录配置 `.env`，执行以下命令。

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm run build
npm start
```

首次启动自动在事务中建表和索引，重启保留数据。访问 [本机健康检查](http://127.0.0.1:8080/health)，返回 `{"status":"ok"}` 表示服务可查询数据库。使用 Ctrl+C 停止。安卓设备上的 `127.0.0.1` 指向设备自身，本地联调需让设备能访问这台电脑，例如通过指定设备的 ADB 端口反向转发。

## HTTP 接口

请求体使用 `Content-Type: application/json`，上限 8 KiB。除健康检查、注册和登录外，均要求 `Authorization: Bearer <token>`。成功默认返回 200 和 JSON。响应禁止缓存。

### 账号

| 方法与路径 | 请求与结果 |
| --- | --- |
| `GET /health` | 查询数据库，正常返回 `{"status":"ok"}` |
| `POST /v1/auth/register` | 传 `username`、`password`，成功返回 201 并自动登录 |
| `POST /v1/auth/login` | 传相同字段，每次成功创建独立会话 |
| `GET /v1/auth/me` | 恢复会话，返回 `user` 和 `expiresAt` |
| `POST /v1/auth/logout` | 仅撤销当前令牌，返回 `{"ok":true}`，保留账号、其他会话和房间座位 |

用户名去掉首尾空白后为 3 至 20 个汉字、英文字母、数字或下划线，英文大小写不敏感。密码为 8 至 128 个 Unicode 字符，不能全为空白，首尾空格会保留。注册和登录返回 `{token, user: {id, username}, expiresAt}`。`id` 为 UUID，`expiresAt` 为 ISO 8601 UTC 时间，会话有效期固定 30 天。客户端重启时先调用 `me`，再调用 `/v1/rooms/current` 恢复所在房间。大厅不自动开局，只有玩家选择「经典斗地主」后才调用 `quick`。

### 建房与加入

| 方法与路径 | 用途 |
| --- | --- |
| `POST /v1/rooms/quick` | 需登录。经典斗地主直接开局，自动补两名电脑，重复请求返回同一局，已在好友房则返回 `ALREADY_SEATED` |
| `POST /v1/rooms` | 创建好友房，房主重复请求返回当前好友房 |
| `GET /v1/rooms/current` | 按登录账号找回所在房间，未入座返回 404 |
| `GET /v1/rooms/{code}` | 通过六位字符串预览房间，保留前导零 |
| `POST /v1/rooms/{roomId}/{action}` | 用预览返回的 UUID 执行下列操作，避免旧请求误入复用房号的新房间 |

房间响应含 `roomId`、`code`、`quick`、`seats`、`mySeat`、`canStart`、`game`。座位从 0 编号，包含 `index`、`username`、`computer`、`ready` 和 `settling`。等待房中 `settling: true` 表示该玩家还没确认上一局的结果，安卓端显示「查看结算中」。未入座时 `mySeat` 为 `null`，进行中的对局仅显示阶段。每个账号只能同时坐一桌，多个设备共享同一座位。`quick: true` 表示经典斗地主，其他账号无法预览或加入。切换模式前需主动结束当前对局或离开房间。单机斗地主完全在本地运行。

| `action` | 用途，以下操作无需请求体 |
| --- | --- |
| `join` | 确认加入，重复加入同桌保留原座位 |
| `add-bot` / `remove-bot` | 房主每次增加或移除一名电脑 |
| `ready` / `unready` | 非房主真人准备或取消准备 |
| `start` | 三席已满、全员准备且无人待确认结算时，由房主开局。以 `canStart` 为准 |
| `leave` | 主动退房，局中由电脑接替，最后一名真人离开后销毁房间 |

等待阶段 0 号位是房主。房主和电脑自动准备，阵容变化后其他真人需重新准备。等待阶段房主退出会转让房主。主动退房会失去原座位，网络中断或退出登录则保留座位。添加、移除电脑等操作遇到网络超时时，应先查询当前房间确认结果。

### 对局

`game` 在等待阶段为 `null`。新版对局使用 `rulesVersion: 3`，依次经历 `bid`、`double`、`play`、`settled`。每人先发 17 张，确定地主后公开 3 张底牌并交给地主。玩家只收到自己的 `hand`、各席余牌数 `counts`、公开底牌 `kitty`、行动席 `turn`、当前需压过的牌 `target`、历史动作 `events` 等。轮到本人出牌时 `hint` 给出建议牌组。请使用 1.0.5 或更新的客户端参与新规则对局。原先已保存的版本 1 和 2 牌局分别按叫分和单轮叫抢规则完成。

继续使用 `POST /v1/rooms/{roomId}/{action}`。以下操作要提交快照中的 `gameId` 和 `version`。除了同一次加倍阶段的并发选择，服务端只接受当前版本。过期时刷新快照再决定操作。

| `action` | JSON 请求体示例 | 规则 |
| --- | --- | --- |
| `bid` | `{"gameId":"<uuid>","version":1,"bid":1}` | 首轮按座位顺序，每人一次。0 表示不叫或不抢，1 表示叫地主或抢地主。有人抢过，首叫者有一次最终抢回机会 |
| `double` | `{"gameId":"<uuid>","version":4,"factor":4}` | 三家同时选择，1 表示不加倍，2 表示加倍，4 表示使用超级加倍卡。每席一次，成功选 4 倍时消耗一张 |
| `use-prop` | `{"gameId":"<uuid>","version":7,"prop":"recorder"}` | 兼容旧试用存档；新局自动检查账号权益，不能通过此接口免费开启 |
| `reveal` | `{"gameId":"<uuid>","version":7}` | 刚发牌、无人叫地主且本人未叫或不叫时 ×3；确定地主后、本人确认加倍前 ×2。公开手牌，每席一轮发牌一次，不改变轮次或截止时间 |
| `play` | `{"gameId":"<uuid>","version":7,"cards":["2S","2H"]}` | 必须使用手牌中的实际牌 ID，如黑桃 2 与红桃 2 |
| `pass` | `{"gameId":"<uuid>","version":8}` | 跟牌时过牌，首出不能过牌 |
| `next` | `{"gameId":"<uuid>","version":40}` | 仅在结算后可用。经典斗地主同桌开新局，好友房确认本局分数并返回等待房 |

普通牌的 ID 为点数 `3` 至 `10`、`J`、`Q`、`K`、`A`、`2` 加花色 `S/H/C/D`，大小王为 `大R` 和 `小B`。支持单张、对子、三张与带牌、顺子、连对、飞机及带牌、四带二、炸弹和王炸。三人全不叫时重新发牌，第三次发牌仍全不叫时由该轮首家以 1 分当地主。

第一次叫地主不翻倍。首叫之后的叫抢事件带有 `rob: true`，每次 `bid: 1` 的抢地主都会立即使 `multiplier` 翻倍。`finalRob: true` 表示轮到首叫者做最后决定，此时底牌仍隐藏。选择抢回即成为地主，不抢或超时由最后抢的人当地主。`bids` 只记录首轮，最后一次决定保存在 `events`。

新局的 `game.props` 仅包含本席的 `{recorder:0,superDouble:1,recorderActive,recorderSource}`。服务端在新牌局保存的同一事务内检查账号库存，先用 `day`（有效期严格大于服务端开局时间），再用 `round` 并扣 1 局，没有则为 `none` 且不启用。电脑不使用账号权益。使用状态随牌局持久化，天数在局中到期不撤销或补扣；重发牌、刷新与重连不重扣，下一局重新检查。启用后 `recorder` 为 15 个数字，顺序是大王、小王、2、A、K、Q、J、10 至 3。计算只读取本席手牌及本轮公开出牌；叫牌阶段将未分配底牌计入外部余牌。其他席的手牌和道具库存不会返回。收起记牌器仅是客户端显示操作。

### 商城

- `GET /v1/wallet` 和激活响应保留 `products`（旧客户端使用的记牌器目录）及 `recorder: {rounds,expiresAt,dayActive}`。时间单位为 Unix 毫秒。局数不过期。新增 `avatarFrames: {products,owned,equipped}`，包含头像框目录、已拥有的商品 ID 列表和当前佩戴的 ID 或 `null`。迁移 `005-avatar-frames` 在钱包中保存归属和佩戴状态。
- `POST /v1/wallet/purchases` 只接受 `{requestId,productId,quantity}`。记牌器 `recorder-round`（50 金豆 / 局）和 `recorder-day`（1,000 金豆 / 24 小时）可购买 1–999 份。按天购买从 `max(服务端当前时间,原到期时间)` 续加，批量价格等于单价乘数量。额外字段、未知商品、非整数、超限数量均拒绝。
- 永久头像框 `frame-lotus`、`frame-neon`、`frame-bunny` 走同一购买接口，数量只能为 1。购买后自动佩戴。重复购买返回 `FRAME_ALREADY_OWNED`。调用 `POST /v1/wallet/avatar-frame`，传 `{productId}` 免费切换或传 `{productId:null}` 卸下。未拥有时返回 `FRAME_NOT_OWNED`。切换只更新钱包版本并推送，不写金豆流水。商城每日赠豆复用 `POST /v1/wallet/claims/daily`。
- 购买在同一事务锁定钱包、检查可用余额、记双边流水并入库；不花费锁定金豆。请求编号按账号跨动作唯一，相同商品数量的重试返回原结果，改参数重用编号返回 `REQUEST_CONFLICT`。错误包括 `INVALID_SHOP_PURCHASE`、`INSUFFICIENT_BEANS`、`INVENTORY_LIMIT`。流水类型为 `purchase`，记录商品、数量、单价。
- `POST /v1/wallet/recorder/start` 只接受 `{requestId}`，供单机开局确认权益。服务端仅使用鉴权账号，给本地局号加 `offline:` 命名空间并幂等记录使用来源，不接受客户端库存、使用来源、他人账号或到期时间。响应为 `{source,wallet}`，与在线开局共享库存锁。此接口不创建金豆对局、不认可单机输赢；离线客户端本身不是可信裁判。
- 迁移 `004-recorder-shop` 增加钱包库存字段和 `recorder_uses`，后者按账号和局号唯一。现有库存默认 0，已保存的旧局保留原状态。

用道具增加牌局 `version` 并保存一条 `use-prop` 事件；调用需携带当前版本。超级加倍通过 `double` 原子扣减次数，普通加倍与真人超时不消耗卡。`PROP_EMPTY` 表示次数不足，`PROP_ALREADY_USED` 表示记牌器已启用，`PROP_UNAVAILABLE` 表示旧存档不支持道具，`INVALID_PROP` 表示道具无效。旧存档缺少 `props` 时保留原来的超级加倍规则。

新局的 `revealed` 为三个席位的明牌标记，`revealedHands` 对应实时余牌，未明牌席位为 `null`。`canReveal` 表示本席能否明牌，`revealFactor` 为服务端确定的当前档位：无人叫地主且本席尚未叫或不叫时为 3，地主确定后且本席尚未确认加倍时为 2，其余为 0。确认加倍后锁定，`play` 阶段始终禁止明牌。成功增加 `version`、保存带实际 `factor` 的 `reveal` 事件，总倍率乘以对应档位，不重置倒计时。多个玩家各自明牌时倍率累乘，金豆局按各家开局余额结算。早期明牌的地主获得底牌后，其底牌也进入公开手牌。重连与电脑接管保留状态；全不叫重发、新局均重置明牌与倍率。`ALREADY_REVEALED`、`REVEAL_CLOSED`、`REVEAL_UNAVAILABLE` 分别表示已明牌、选择已锁定、旧存档不支持。未入座的预览不返回手牌。

### WebSocket 通信

Android 1.0.9 起，房间与牌局通过同源的 /v1/live WebSocket 长连接通信。HTTPS 配置自动使用 WSS；注册、登录、恢复账号和退出登录仍使用 HTTP。原有 HTTP 房间接口继续兼容旧客户端。

握手必须携带 Authorization: Bearer <token> 请求头，不接受 URL 查询参数中的令牌。连接成功收到 ready 消息，其中 room 为当前账号的房间快照或 null。客户端请求包含唯一 id、action，以及按需提供的 roomId、code、body。动作与 HTTP 接口一致，例如：

~~~json
{"id":"r1","action":"play","roomId":"<uuid>","body":{"gameId":"<uuid>","version":7,"cards":["3S"]}}
~~~

服务端回执为 {type:"reply",id,action,room} 或带 error 的同类消息。主动推送为 {type:"snapshot",room}，room 为 null 表示已无座位。每条消息有递增 seq，房间有持久化递增 revision。客户端拒收旧连接及旧快照。每位玩家仅收到自己的手牌和提示；预览只返回公开信息。

连接每 15 秒使用 WebSocket ping/pong 检查，Android 断线按 1、2、4、8 秒重连，最长保持 8 秒；重连首先恢复最新快照。失败和回执超时只重新读取快照，不重发出牌、叫抢、准备、离开等动作。正常状态保留 30 秒一次的 WS 快照校准，不再每 350/900/1800 毫秒发起 HTTP 轮询。HTTP 退出登录通过 PostgreSQL 通知关闭对应会话的连接；每个 WS 命令也重新校验会话。

房间提交事务后通过 PostgreSQL LISTEN/NOTIFY 通知所有服务实例，通知载荷仅包含房间 ID 或已撤销会话的摘要。每个实例向自己连接的在座玩家分别投影快照。数据库通知重连后主动校准已订阅的房间。连接所在房间按服务端内部最早 deadline 安排计时器，自动推进电脑及真人超时动作，无需客户端轮询触发。没有连接的房间仍在下次访问时按原截止时间补算。

部署代理需将 /v1/live 转发到同一服务，并支持 HTTP Upgrade / Connection 头，空闲超时应超过 45 秒。多个实例共享同一 PostgreSQL；通知连接需支持会话级 LISTEN，不能经过仅支持事务的连接池代理。每个 WS 帧最多 8 KiB，连接内待处理消息最多 8 条，每秒最多 30 条，每账号最多 4 条连接，慢消费者会断开后重新获取快照。

### 战绩查询

`GET /v1/rooms/history?mode=quick` 查看经典局，`mode=friends` 查看好友房。需要登录，只能读取本人战绩。返回 `records`（每页最多 5 局）、`next`（下一页游标或 `null`）和 `summary`（对应模式的 `total`、`wins`、`score`）。翻页传 `before=<next>`。记录含 `gameId`、`completedAt`（Unix 毫秒）、`mySeat`、公开玩家名称、`landlord`、`winner`、三家 `scores`、`baseScore`、`multiplier`、`bombs`、`spring` 和好友房 `roomCode`，不含手牌、出牌明细或账号 ID。

金豆局的记录另含 `economy`：场次、底注、实际倍率、三席开局金豆和实际变化、结算原因、实际金豆 `delta` 与 `balanceAfter`。对应模式有金豆战绩时，汇总另含 `coinGames` 和 `beans`；`score` 仍为娱乐分。历史认输记录保留，作废局不计入。

启动时自动创建 `match_history` 表；每局结算与房间状态、金豆记账在同一事务提交，按账号和对局 ID 去重。新局保存原参与者，即使真人中途由电脑接管，最终结算仍记入原账号；免费局全员退出且尚未结算的对局不记。房间删除不影响历史，账号删除会清理所属战绩。旧版本未归档的已结束对局无法恢复。

战绩和回放均以云端数据库为准，不接受客户端上传战绩。`GET /v1/rooms/history/{gameId}/replay` 返回本人的 `{record,replay}`，只有已经归档的参与账号能读取；进行中、无权限、不存在或旧局未采集回放统一返回 `404 REPLAY_NOT_FOUND`。摘要的 `replayAvailable` 表示是否可回看，列表不返回暗牌或回放正文。

回放格式 `version: 1`：`deals` 保存每次发牌的三家初始手牌、底牌和时间，`steps` 保存每次原始操作，以及该步完成后的 `deal`、`phase`、`landlord`、`multiplier`。操作包含 `takeover` 以标明电脑接管；其他操作保留 `auto` 与时间。客户端按记录重建各步手牌，不重新调用电脑策略。新开对局才开始采集，旧局继续按原规则完成且标为无回放；作废局不归档。`003-match-replays` 迁移增加独立 JSONB 列，和个人战绩在同一事务中写入、按账号和对局去重，并随所属账号删除；房间删除不影响回放。

上述两个 GET 接口返回 `Cache-Control: private, no-cache` 和以响应原始 UTF-8 JSON 字节计算的 SHA-256 强 `ETag`。客户端缓存原始正文及该标签，下次发送 `If-None-Match`；一致时返回无正文的 `304`，变化时返回 `200` 和新内容。两种响应都会先鉴权。Android 缓存以服务地址、账号 ID、完整查询路径为键，读盘及下载时校验哈希；只保留最近使用的 64 个下载资源，缓存缺失、损坏或淘汰后重新从云端获取，不改变云端记录的留存。离线网络错误显示重试，401 要求重新登录，不把旧缓存冒充云端确认结果。

### 计时与同步

新客户端通过 WebSocket 接收快照；旧客户端继续查询房间。服务端按连接房间的计时器、查询和操作推进对局。`serverTime` 与 `deadline` 使用 Unix 毫秒时间戳。真人叫抢限时 10 秒，加倍共用 10 秒倒计时，出牌限时 20 秒。超时自动不叫、不抢、不加倍、过牌或领出最小单张。没有任何 WS 连接订阅的房间不运行后台计时任务，下次访问会按原截止时间依次补算超时和电脑动作。服务重启后仍沿用原截止时间。

加倍时 `turn` 为 -1，`doubles` 按座位列出已选倍数，未选为 `null`。此阶段用 `doubles[mySeat] === null` 判断是否可选。三个选择都确定后，地主获得首出权。出牌阶段根据同一轮 `deal` 里地主的 `play` 事件，按完整牌 ID 匹配底牌，重连也可恢复灰色标记。

电脑通常在轮到后 1 秒行动。为给上一手的报牌和动效留出时间，上一手是单张时等 1.15 秒，三张、三带一、三带一对、飞机带单或带对、四带两对时等 1.35 秒，炸弹或王炸后等 1.7 秒。上一位刚出牌后只剩 1 张或 2 张时，优先等 3 秒。以上是服务端安排的间隔，WS 客户端在动作提交后收到主动推送。

### 电脑策略

经典斗地主、好友房补位和退房接管使用同一套策略。叫地主时只评估本人的手牌，叫、抢、最后抢回使用不同门槛。确定地主后，加倍会结合身份、公开底牌和抢地主次数。发牌、计分和真人超时规则独立于电脑策略。

出牌时电脑只接收自己的手牌、身份与座位、各家余牌数、公开底牌、本轮已出的牌和需要跟的牌。它按点数枚举可出的组合，比较出完后手中还能组成哪些顺子、连对和飞机，尽量留下能夺回出牌权的牌。农民会考虑给下家队友送小牌，或在地主只剩一张或两张时拦住能让地主走完的牌型。余牌推算采用保守估计，无法确定暗牌归属。

每次决策在内存中复用同一组余牌的估分，最多检查 6,000 个递归拆牌分支。到达上限后按剩余点数组合估分。出牌仍经过和真人相同的规则校验。玩家反复查看牌桌时，提示使用独立的轻量算法。两种策略都不会在数据库中保存搜索结果。

旧版安卓等待房约每 1.8 秒刷新。对局中，轮到自己时约每 900 毫秒查询一次，等待其他人时约每 350 毫秒查询一次。正常收到结算后停止轮询。网络中断、服务暂不可用或请求过频时，牌桌按 1.3、2.6、5.2、8 秒逐步延长重试间隔，最长保持 8 秒，成功后恢复正常。**失败时只重试读取快照**，不自动重发叫分、出牌或离开等操作。回到前台先同步最新状态，避免重播后台已发生的动作。

### 结算与再开一局

`winner` 是先出完手牌的座位。若其为农民，两名农民一起获胜。新版底分 `highBid` 为 1，三家选择的倍数相乘计入全桌 `multiplier`。每位农民的得分绝对值为 `highBid × multiplier`，地主为两倍，按胜负决定正负。`scores` 按本局座位排列，合计为零。炸弹、王炸每次翻倍，春天或反春天再翻倍，`spring` 分别为 `"spring"`、`"reverse"`，未触发时为 `null`。

例如，小林先点「返回好友房」，阿南断网还没看到最后一手。小林回到等待房，看到阿南的座位标记为 `settling: true`。阿南重新登录并查询 `GET /v1/rooms/current`，仍能看到本局的 `settled` 快照、原座位和分数，即使房主已离开或座位已调整。阿南用这份快照的 `gameId`、`version` 提交 `next` 后，会拿到当前等待房的座次。

每位真人各自确认。主动 `leave` 会清除本人的待确认结果并放弃座位。只要还有人待确认，`canStart` 就是 `false`，强行开局会返回 `NOT_READY`。断线不会代为确认。人员确认或离开后，凑齐三席并准备好即可开始下一局。

### 常见错误

失败响应形如 `{"error":"STALE_GAME"}`。

| HTTP | 错误码及处理 |
| --- | --- |
| 400 / 413 | `INVALID_USERNAME`、`INVALID_PASSWORD`、`BAD_REQUEST`、`BODY_TOO_LARGE`，检查请求格式和大小 |
| 401 | `INVALID_CREDENTIALS` 为账号或密码错误，`LOGIN_REQUIRED` 需重新登录 |
| 403 | `OWNER_ONLY` 仅房主可操作，`NOT_SEATED` 需先入座 |
| 404 | `ROOM_NOT_FOUND` 未找到房间或没有当前房间，`UNKNOWN_ACTION` 未知操作 |
| 409 | `USERNAME_TAKEN`、`ALREADY_SEATED`、`ROOM_FULL`、`NO_BOT`、`NOT_READY`，检查账号或房间状态 |
| 409 | `STALE_GAME`、`NOT_YOUR_TURN`、`NO_GAME`、`GAME_IN_PROGRESS`、`GAME_OVER`，刷新当前房间 |
| 409 | `INVALID_DOUBLE` 需使用 1、2 或 4，`ALREADY_DOUBLED` 表示该席已选，请刷新房间 |
| 409 | `INVALID_BID`、`INVALID_CARDS`、`CARDS_NOT_OWNED`、`INVALID_COMBO`、`CANNOT_BEAT`、`CANNOT_PASS`、`INVALID_ACTION`，检查出牌和阶段 |
| 429 | `TOO_MANY_REQUESTS`，稍后再试 |
| 500 / 503 | `INTERNAL_ERROR`、`DATABASE_UNAVAILABLE`、`LOBBY_FULL`，检查服务及数据库状态 |

## 金豆钱包与经典场次

HTTP 请求及 WS 握手使用 X-Rongxia-Economy 版本 2。旧客户端操作金豆局会收到 CLIENT_UPDATE_REQUIRED。升级后旧局仍按已保存的版本 1 配置结算，新开局使用版本 2。免费经典局、好友房和单机沿用原规则。

| 接口 | 说明 |
| --- | --- |
| `POST /v1/wallet/activate` | 幂等启用钱包，终身一次发放 10,000 金豆 |
| `GET /v1/wallet` | `balance`、`reserved`、`available`、`version`、补给资格和两档场次 |
| `GET /v1/wallet/entries?cursor=...` | 本人流水，每页最多 30 条，使用返回的 `nextCursor` 继续 |
| `POST /v1/wallet/claims/daily` | 每日领取 2,000，请求体带稳定 `requestId` |
| `POST /v1/wallet/claims/relief` | 总余额低于 2,000、无活动金豆局时补到 3,000，每日最多两次，带稳定 `requestId` |

每日按服务端 UTC+8 的 00:00 重置。钱包金额是安全整数，`available = balance - reserved`。休闲场底注 10、2,000 起，电脑随机携带 2,000～20,000。标准场底注 100、20,000 起，电脑随机携带 20,000～200,000。金额均为整数，包含两个端点。玩家和两名电脑的开局金豆固定在 economy.openingBalances，锁定额取玩家余额和两名电脑余额之和中较小者。

牌局倍率保留原值，每位农民与地主单独按底注乘倍率结算，输赢最多为各自的开局金豆。地主的金额不足时优先均分，一方封顶后剩余部分分给另一方，仍受其自身余额和应结金额限制。均分多出的 1 豆由地主下家结算。结果与战绩按座位保存 deltas，三席合计为零。规则分数独立保存。

金豆 `quick` 与 `next` 带 `economyVersion: 2`、`tierId` 和稳定 `requestId`。例如 WS 命令：

~~~json
{"id":"start1","action":"quick","body":{"economyVersion":2,"tierId":"casual","requestId":"new-deal-1"}}
~~~

房间快照增加 `economy` 和本人 `wallet`，`economy.settlement` 含唯一 `settlementId`、原因、实际 `delta` 与记账后的 `balanceAfter`。原房间编号和规则动作继续使用。结算后的 `next` 仍需 `gameId`、`version`。同一 `requestId` 重试返回原结果，更换动作或参数返回 `REQUEST_CONFLICT`。

金豆局只支持暂离和超时代出。服务端先推进对局，若仍未结算，离桌请求返回 GAME_IN_PROGRESS，旧认输参数无效。结算后离开需要 gameId、version 与 requestId，不再扣款。

余额变动通过 WS `type: wallet` 消息同步，不包含他人的钱包。钱包、独立对局记录与流水在同一事务落库，每个余额事件都有对应系统账户分录。后台每 30 秒分批补算无人在线的金豆局，按上次扫描时间轮换；确认丢失房间的孤立对局作废释放锁定。已有免费牌局不会追溯扣豆。

启动时在事务和迁移锁中应用 `schema_migrations` 的版本化迁移，应用角色仍需创建表、索引和修改表权限。钱包表、业务幂等请求、独立金豆局记录与账本不会随房间删除。启用金豆前需升级全部后端实例，旧服务进程不能与金豆版本混跑；回滚前先停开新局并处理未结算金豆局，不能让旧服务直接读写金豆局。常见业务错误包括 `WALLET_NOT_ACTIVE`、`INSUFFICIENT_BEANS`、`DAILY_ALREADY_CLAIMED`、`RELIEF_NOT_ELIGIBLE`、`RELIEF_EXHAUSTED`、`GAME_IN_PROGRESS`、`REQUEST_CONFLICT`。

## 数据与部署

- `users` 保存 UUID、用户名和每人独立随机盐的 scrypt 密码摘要。`sessions` 仅保存随机令牌的 SHA-256 摘要、用户关联及时间信息。签发新会话时分批清理过期记录。
- `rooms.game` 保存完整牌局。结算后第一位真人回到等待房或离开时，服务端把其他真人各自的结算快照写入 `rooms.pending`，随后清空 `game`。`pending` 中的结果按账号分别清除。两列均使用 JSONB；独立的 match_history 长期保存个人战绩。`room_seats` 保存座位和准备状态。事务锁定房间行，唯一约束限制账号同时只占一个座位。
- 注册与登录的限流在单进程内生效。同一来源 IP 每分钟最多 60 次有效格式的尝试，同一来源和用户名连续失败 6 次后需等待窗口重置。同时处理的认证任务上限为 8。反向代理环境需在可信入口按真实来源另做限流，多个实例间的内存计数独立。
- 对外提供服务前配置 HTTPS、受限的数据库网络访问和备份。远程数据库使用校验证书的 TLS 连接。不要提交 `.env` 或记录密码、令牌、完整连接串、其他玩家手牌。六位房号用于查找房间，知道房号的已登录玩家可在有空位时加入。

## 测试和构建

使用独立测试库，避免在正式数据库运行测试。源码安装开发依赖后，设置测试用 `DATABASE_URL`，执行 `npm test`。测试会编译到 `dist-test/`，覆盖账号、并发入座、重启回桌、完整三人对局、牌型、电脑计时和个人结算保留。

只测规则、电脑和内存房间逻辑时，可以在源码的 `backend/` 目录运行以下命令，无需启动数据库。默认模拟 100 局，设置环境变量 `GAME_SIMULATIONS=10000` 可增加到 10,000 局。

```sh
npm exec -- tsc -p tsconfig.test.json
node --test "dist-test/test/game*.test.js" dist-test/test/room-retry.test.js
node dist-test/test/strategy-match.js 200 1
```

最后一行用 200 副固定牌（从种子 1 开始）比较新策略与原来的贪心策略。每副牌固定地主和底牌，全桌不加倍。第一局新策略当地主，第二局新策略控制两名农民，统计分阵营胜场、两局全胜与全负的副数，以及双方每步计算耗时。不包含网络、数据库或报牌等待时间。该胜率只反映出牌策略在此对手下的表现，无法预测真人胜率。

云端每次验证 10,000 局含叫抢和加倍的完整对局，另用 5,000 副不同种子的牌做 10,000 局双向对照，结果写入制品中的 `strategy-match.json`。

GitHub Actions 使用 `package-lock.json` 作为 npm 缓存依据。每次重新安装锁定依赖、编译并运行测试。流水线还会解压实际制品，仅安装运行依赖，启动服务后从源码目录执行 `node smoke.mjs`。脚本仅访问 `127.0.0.1:8080`，创建两个测试账号，验证建房、补位、发牌隔离、退出登录后回桌及离开。冒烟测试会保留这两个测试账号，请使用可丢弃的数据库。
