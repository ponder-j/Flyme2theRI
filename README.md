# Fly me to the RI (Research Institute)

一款用 Three.js 制作的校园骑行小游戏。从林荫大道出发，越过路缘石、穿过石墩，在巡逻光束扫过之前骑进研究院。

**[进入联网赛道](https://154.94.237.139/ri/)** · [查看排行榜](https://154.94.237.139/ri/#leaderboard) · [单机版](https://ponder-j.github.io/Flyme2theRI/solo/)

联网赛道首页直接展示最快的 20 位骑手，按个人最短用时排名，精确到毫秒。第一、二、三名分别标为金、银、铜牌，同用时并列。榜外成绩仍会保存，刷新个人纪录后可以进入前 20。

在车库或首次出发时可设置公开昵称，也可以游客试玩。改名后保留已有成绩。骑手身份由当前浏览器的 Cookie 保存；清除站点数据或换浏览器后会使用新身份。单机版和以前保存在浏览器里的成绩仅用于个人记录。

## 骑行操作

| 操作 | 键位 |
| --- | --- |
| 转动车头、掉头 | ← / → 或 A / D |
| 自行车蹬车、撞击路障 | 连按空格 |
| 电瓶车加油 | ↑ 或拖动油门推子 |
| 电瓶车下车推行、重新上车 | E |
| 刹车 | ↓ 或 S |
| 使用腾空奖励 | F |
| 暂停、继续 | Esc |

手机横竖屏均可游玩。出发后用左手按住方向键转向，也可以滑到另一侧换向。右手连点「蹬车」给自行车加速，或按住「加油」驱动电瓶车，松开收油。碰到石墩或告示牌时，右手的主按钮会变为「撞击」。按住「刹车」可减速，点左上角的暂停键可暂停或返回车库。

自行车需要达到 20 km/h 才能冲上路缘石。电瓶车限速 15 km/h，可以点「下车推行」推过路缘，再点「重新上车」。石墩在新局开始时复原。单局击碎全部七个石墩解锁 **breaking bad!**，每通关三次可获得一次腾空机会。

## 本地运行

使用 Node.js 24，在项目目录运行：

```sh
npm ci
npm run dev
```

`npm test` 运行关卡和触控测试。`npm run build` 生成可用浏览器离线打开的 `dist/index.html`。本地调试排行榜时，另一个终端执行 `python -m server.dev`（Python 3.10+）；Vite 将同源的 `/api/` 请求转发到本地的 8765 端口。`python -m unittest discover -s server` 运行排行榜测试。

生产环境由 Nginx 提供 HTTPS 和游戏文件，Gunicorn 运行排行榜服务。部署配置位于 `deploy/`。程序从 `/srv/flyme-ri/current/` 运行，SQLite 数据独立保存在 `/var/lib/flyme-ri/scores.sqlite3`，由 `RI_DB_PATH` 指定。推送至 `main` 会测试并更新 GitHub Pages 的联网入口和单机版。

## 许可证

本项目的原创代码采用 **0BSD（零条款 BSD 许可证）**，允许使用、修改、商用和再分发，无需保留原创代码的署名或许可声明。[许可证全文](LICENSE)

Three.js 使用 MIT 许可证，其内嵌的 Earcut 使用 ISC 许可证。Lucide 图标使用 ISC 许可证，其中源自 Feather 的部分使用 MIT 许可证。Barlow Condensed 和 Space Mono 字体均使用 SIL Open Font License 1.1。在线游戏和离线 HTML 均内嵌这些第三方组件的版权声明及许可全文。
