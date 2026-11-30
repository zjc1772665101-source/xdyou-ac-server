# XDYou 空调源码与协议

## 版本

2026-11-30 核对 `BenderBlog/traintime_pda`。默认分支 `main` 和当时最新正式版 `v1.6.8` 都指向 `98087c88207ec9c569e27ff101c64534523d3614`，提交于 2026-11-23。此版本的发布说明列出空调控制、遥控器 UI 和二维码识别。远程分支实查如下。[正式版](https://github.com/BenderBlog/traintime_pda/releases/tag/v1.6.8) · [空调功能 PR #187](https://github.com/BenderBlog/traintime_pda/pull/187) · [二维码 PR #209](https://github.com/BenderBlog/traintime_pda/pull/209) · [遥控界面 PR #203](https://github.com/BenderBlog/traintime_pda/pull/203)

| 远程分支 | 分支头 | 空调控制源码 |
| --- | --- | --- |
| `origin/main` | `98087c88` | 已发布且包含 HTTPS 控制 |
| `origin/improve-class-add` | `ff5ac989` | 较早分支包含 HTTPS 控制 |
| `origin/pda-v2.0` | `9b6ed360` | 分支头日期为 2026-11-26，清理提交 `dfe70932` 已移除空调模块 |
| `origin/A1nair-fix/borrow-list-anr` | `fb3cc845` | 源码树中未找到空调控制端点 |
| `origin/feat/font-size-settings` | `1ef7efd0` | 源码树中未找到空调控制端点 |

## 入口与调用链

| 文件与行号 | 职责 |
| --- | --- |
| [`lib/page/setting/groups/account_section.dart:64–78`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/page/setting/groups/account_section.dart#L64-L78) | 空调 IMEI 设置入口。 |
| [`lib/page/setting/aircon_imei_page.dart:44–101,136–148`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/page/setting/aircon_imei_page.dart#L44-L101) | 手填、相机或导入照片，校验后保存。 |
| [`lib/page/setting/aircon_qr_scanner_page.dart:196–221,256–265`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/page/setting/aircon_qr_scanner_page.dart#L196-L221) | 相机帧和拍摄图像交给二维码解码器。 |
| [`lib/page/setting/aircon_qr_decoder.dart:62–95,113–143,207–272`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/page/setting/aircon_qr_decoder.dart#L113-L143) | 本地 ZXing、模板及图像预处理解码。 |
| [`lib/page/setting/aircon_qr_template_reader.dart:47–73,1109`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/page/setting/aircon_qr_template_reader.dart#L47-L73) | 贴纸模板静态前缀 `https://gxkt.juhaolian.cn?imei=`，仅从图片识别数字。 |
| [`lib/repository/preference.dart:205`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/repository/preference.dart#L205) · [`lib/controller/aircon_controller.dart:38–63,272–301`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/controller/aircon_controller.dart#L272-L301) | App 从输入中取第一个连续 15 位数字，保存为本地 `aircon_imei`。更改时清理旧缓存并读新设备。 |
| [`lib/page/homepage/homepage_widget_registry.dart:65–68`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/page/homepage/homepage_widget_registry.dart#L65-L68) · [`lib/controller/homepage_controller.dart:135`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/controller/homepage_controller.dart#L135) · [`lib/page/homepage/info_widget/aircon_card.dart:35–60`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/page/homepage/info_widget/aircon_card.dart#L35-L60) | 首页注册、刷新、状态与温度展示、进入遥控页。 |
| [`lib/page/aircon/aircon_remote_page.dart:78–137,142–180`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/page/aircon/aircon_remote_page.dart#L78-L180) | 界面读取、防止旧设备结果覆盖、下发与显示确认结果。 |
| [`lib/page/aircon/aircon_remote_cards.dart:164,264–273,285–404,432–566`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/page/aircon/aircon_remote_cards.dart#L432-L566) · [`lib/page/aircon/aircon_remote_widgets.dart:113,190,333,385`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/page/aircon/aircon_remote_widgets.dart#L113) | 温度、电源、模式、风速与更多控制的交互组件。 |
| [`lib/controller/aircon_controller.dart:93–116,118–265`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/controller/aircon_controller.dart#L118-L265) | 调用网络层，构造控制报文，最多读 12 次并比较同一 IMEI 与预期字段。 |
| [`lib/repository/miscellaneous_session/aircon_session.dart:24–39,113–177,179–199`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/repository/miscellaneous_session/aircon_session.dart#L113-L177) · [`lib/repository/network_client.dart:98–139`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/repository/network_client.dart#L98-L139) | HTTPS 请求、业务结果检查、公开无状态 Dio 客户端。 |
| [`lib/model/aircon_state.dart:8–9,35–119`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/model/aircon_state.dart#L35-L119) · [`lib/model/aircon_state.g.dart:9–53`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/model/aircon_state.g.dart#L9-L53) | 控制范围、状态 JSON 字段、枚举与秒级时间戳。 |
| [`lib/model/aircon_energy.dart:8–25`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/model/aircon_energy.dart#L8-L25) · [`lib/model/aircon_energy.g.dart:9–22`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/model/aircon_energy.g.dart#L9-L22) · [`tools/aircon_meter_logger.py:19–73`](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/tools/aircon_meter_logger.py#L19-L73) | 用电量从同一状态接口提取。上游仓库另有独立 Python 抄表工具。 |

## 鉴权与接口

域名 `gxkt.juhaolian.cn`，走 HTTPS。空调 Session 使用 `NetworkClients.otherDio`，该客户端无 `CookieManager` 或认证标头。两条请求都只附设备 IMEI 与相应业务字段。当前源码中无空调登录页、会话有效期、刷新、重登、IDS 跳转、OAuth、验证码、设备指纹字段、签名或应用层加解密。`User-Agent` 声明为微信客户端。平台是否对其他客户端或具体 IP 有额外校验尚未实测。仓库通用 IDS 加密逻辑在 `network_client.dart:143` 后，空调调用链没有引用它。

| 方法 | 路径 | 请求 | 业务响应 |
| --- | --- | --- | --- |
| `GET` | `/api/device/direct/state` | Query `imei=<设备 IMEI>` | JSON 中 `success: true` 且 `result` 为状态对象。 |
| `POST` | `/api/device/direct/command` | JSON 对象为指令字段加 `imei` | 检查 JSON 中 `success: true`，源码不读取 `result`。命令是否生效另行回读。 |

源码显式发送 `Content-Type: application/json` 和以下 `User-Agent`。上游业务失败从 `message` 读取原因。`code` 和外层 `timestamp` 可见于公开入口响应，XDYou 不使用这两个字段判断成功。

```text
Mozilla/5.0 (iPhone; CPU iPhone OS 26_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.73(0x18004939) NetType/WIFI Language/zh_CN
```

### 状态字段

| 字段 | 含义 |
| --- | --- |
| `imei` | 本次设备标识，App 指令回读时要求匹配。 |
| `switchStatus` | 电源状态，`1` 开机，`0` 关机。 |
| `runMode` | 数字 `0` 送风、`1` 制热、`2` 制冷、`3` 除湿、`4` 自动。 |
| `windSpeed` | 数字 `0` 自动、`1` 静音、`2` 低、`3` 中、`4` 高。 |
| `tempSet`、`indoorTemp` | 设定温度和室温，`indoorTemp` 可为空。XDYou 调温范围 18–32 °C。 |
| `verticalSwing`、`strongMode`、`electricHeating` | 扫风、强力和辅助电热，`1` 开启，`0` 关闭。 |
| `electricAmount`、`timestamp`、`errCode` | 用电量、设备上报 Unix 秒、错误码，均可为空。 |

源码没有独立在线状态、房间号或服务端绑定/枚举接口。二维码或手填 IMEI 即为设备选择。台账绑定、查找其他空调、蓝牙或红外均未进入该调用链。独立服务分别显示上报时间、新鲜度和查询错误，断电时不以 HTTP 成功或陈旧开机状态单独确认操作。

### 控制指令

以下 JSON 片段都需加入同一个 `imei` 字段。字符串和数字类型保持上游写法。

| 动作 | 报文字段 |
| --- | --- |
| 开机 | `{"switchStatus":1}` |
| 关机 | `{"switchStatus":0,"indoorClean":0,"outdoorClean":0,"electricHeating":0}` |
| 调温 | `{"tempSet":24}` |
| 切模式 | `runMode` 用字符串数字，`indoorClean`、`outdoorClean`、`strongMode`、`electricHeating` 均为 `0`，`tempView` 与 `tempSet` 同为制热 `23`、制冷 `26`、其他 `25`，`windSpeed` 为数字，送风 `3`、其他 `0`。 |
| 调风速 | `windSpeed` 用字符串数字，`strongMode` 为 `0`，如 `{"windSpeed":"2","strongMode":0}`。 |
| 上下扫风 | `{"verticalSwing":1}` 或 `0`。 |
| 强力 | `{"strongMode":1,"windSpeed":0}`，关闭时只发 `{"strongMode":0}`。 |
| 辅助电热 | `{"electricHeating":1}` 或 `0`。 |

`indoorClean` 和 `outdoorClean` 只出现在联动清零的报文中。源码没有独立清洁控制或对应状态展示。读取和控制的上游映射来源见 [空调控制器](https://github.com/BenderBlog/traintime_pda/blob/98087c88207ec9c569e27ff101c64534523d3614/lib/controller/aircon_controller.dart#L118-L265)。

## 只读可达性实测

2026-11-30 从本机访问。以下请求未带任何 IMEI，也未调用控制接口。

| 探测 | 观察 |
| --- | --- |
| `nslookup gxkt.juhaolian.cn` | 本地解析器返回 `198.18.0.193`，该结果用于当前本机网络，不能作为公网地址。 |
| Google 公共 DNS 的 HTTPS 查询 | A 记录为 `220.243.139.184`。 |
| `HEAD https://gxkt.juhaolian.cn/` | HTTP 200，`openresty`，HTML。用 `curl --noproxy '*' --resolve` 显式指定该公网 A 记录并保留域名 TLS 验证，也返回 HTTP 200。 |
| `HEAD` 和无参数 `GET https://gxkt.juhaolian.cn/api/device/direct/state` | HTTP 200。GET 用 `curl` 和服务使用的 `httpx` 分别验证，均返回 `success=false`、`message="操作失败"`、`code=500`、`result=null` 与外层 `timestamp`。业务拒绝符合缺少设备参数的探测范围。 |

本机到公开入口的 DNS、TLS 和 HTTP 已验证，域名具备公网 A 记录。从指定海外 VPS 到业务接口、带真实 IMEI 的读写、IP 地域限制与风控规则均待现场验证。平台无明确在线信号，设备复电后的实际重新上线时间、断电前状态保留和温度上报间隔也有待对授权设备实测。
