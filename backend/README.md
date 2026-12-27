# 榕下牌局 · Go 好友房服务

当前版本可以验证三席好友房的等候流程。电脑只占位，`canStart` 表示已满三人且全员准备。发牌、出牌、计分和断线恢复仍在计划中。

## 直接运行

解压适合系统的 amd64 压缩包。在解压目录打开终端，无需本机安装 Go、Java、数据库或容器。

- Windows PowerShell 运行 `.\rongxia.exe`。
- Linux 运行 `./rongxia`。若解压工具丢失执行位，先运行 `chmod +x ./rongxia`。
- 浏览器访问 [本机健康检查](http://127.0.0.1:8080/health) 应看到 `{"status":"ok"}`。按 Ctrl+C 停止。

服务默认仅监听本机。端口冲突时可设置环境变量 `PORT`。环境变量 `HOST` 可以调整监听地址。此技术验证使用内存，重启会清空全部会话和房间，每个进程最多创建 10,000 个游客。尚未提供会话过期、限流、持久化或 TLS 入口，请限制在测试环境内。手机的 127.0.0.1 指向手机自身。

## 用 PowerShell 验证一桌两人一机

在第二个终端运行以下片段。凭证只留在本次终端变量和请求头中，不要粘贴到日志或分享链接里。

```powershell
$api = 'http://127.0.0.1:8080/v1'
$hostToken = (Invoke-RestMethod -Method Post "$api/guests").token
$friendToken = (Invoke-RestMethod -Method Post "$api/guests").token
$owner = @{ Authorization = "Bearer $hostToken" }
$friend = @{ Authorization = "Bearer $friendToken" }
$room = Invoke-RestMethod -Method Post "$api/rooms" -Headers $owner
$preview = Invoke-RestMethod "$api/rooms/$($room.code)" -Headers $friend
$table = "$api/rooms/$($preview.roomId)"
Invoke-RestMethod -Method Post "$table/join" -Headers $friend
Invoke-RestMethod -Method Post "$table/add-bot" -Headers $owner
$result = Invoke-RestMethod -Method Post "$table/ready" -Headers $friend
$result | ConvertTo-Json -Depth 4
```

最后应看到 `mySeat = 1`、`canStart = true` 和三席，其中第 2 号座位为电脑。座位编号从 0 开始。

## 当前接口

除健康检查和创建游客外，均要求请求头 `Authorization: Bearer <token>`。所有 POST 接口使用空请求体。成功返回 JSON。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/health` | 健康检查 |
| POST | `/v1/guests` | 201 并返回一次性展示的游客凭证 |
| POST | `/v1/rooms` | 创建房间，房主重复请求返回原房间 |
| GET | `/v1/rooms/{code}` | 用六位字符串预览，保留前导零 |
| POST | `/v1/rooms/{roomId}/join` | 按预览中的房间 ID 入座，重复加入同桌返回原座位 |
| POST | `/v1/rooms/{roomId}/add-bot`、`remove-bot` | 房主添加或移除一名电脑，每次成功改变一席 |
| POST | `/v1/rooms/{roomId}/ready`、`unready` | 非房主真人准备或取消 |
| POST | `/v1/rooms/{roomId}/leave` | 离开，必要时转让房主或销毁空房 |

房间响应包含 `roomId`、`code`、`seats`、`mySeat` 和 `canStart`。其他玩家无法看到游客凭证。未入座时 `mySeat` 为空。房主固定在 0 号位，房主和电脑自动准备。阵容改变会清除其他真人的准备状态。最后一名真人退出时房间立即销毁。房号可重用，写操作只接受原房间 ID。

常见错误有 401 `LOGIN_REQUIRED`、403 `OWNER_ONLY` 或 `NOT_SEATED`、404 `ROOM_NOT_FOUND`、409 `ROOM_FULL`、`NO_BOT` 或 `ALREADY_SEATED`，以及 503 `DEMO_FULL`。添加和移除电脑暂未实现请求去重。超时后应先按房号刷新状态并确认房间 ID。

## 测试与构建

改动 `backend/` 会触发 GitHub Actions 的 **Go room server**。流水线按 `go.mod` 选择 Go 版本，恢复模块与编译缓存，每次都重新跑格式检查、静态分析、竞态检测和 HTTP 测试。Linux、Windows 制品及校验清单在 `rongxia-go-server` 中，测试报告为 `tests.txt`。
