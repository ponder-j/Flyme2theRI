# Fly me to the RI (Research Institute)

一款用 Three.js 制作的校园骑行小游戏。从林荫大道出发，越过路缘石、穿过石墩，在巡逻光束扫过之前骑进研究院。

**[在线试玩](https://ponder-j.github.io/Flyme2theRI/)**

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

自行车需要达到 20 km/h 才能冲上路缘石。电瓶车限速 15 km/h，可以下车推过路缘再上车。石墩在新局开始时复原。单局击碎全部七个石墩解锁 **breaking bad!**，每通关三次可获得一次腾空机会。触屏设备可使用画面中的按钮。

## 本地运行

使用 Node.js 24，在项目目录运行：

```sh
npm ci
npm run dev
```

`npm test` 运行关卡测试。`npm run build` 生成可用浏览器离线打开的 `dist/index.html`。推送至 `main` 会触发测试、构建和 GitHub Pages 发布。

## 许可证

本项目的原创代码采用 **0BSD（零条款 BSD 许可证）**，允许使用、修改、商用和再分发，无需保留原创代码的署名或许可声明。[许可证全文](LICENSE)

Three.js 使用 MIT 许可证，其内嵌的 Earcut 使用 ISC 许可证。Lucide 图标使用 ISC 许可证，其中源自 Feather 的部分使用 MIT 许可证。Barlow Condensed 和 Space Mono 字体均使用 SIL Open Font License 1.1。在线游戏和离线 HTML 均内嵌这些第三方组件的版权声明及许可全文。
