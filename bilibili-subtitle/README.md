# Bilibili 字幕列表

适用于 B 站桌面端普通视频页（`www.bilibili.com/video/*`）。选择一种安装方式即可。

| 运行环境 | 安装文件 | 操作 |
| --- | --- | --- |
| Tampermonkey | [Bilibili Subtitle Browser.user.js](../other/Bilibili%20Subtitle%20Browser.user.js) | 新建脚本，粘贴文件内容并保存。已有独立版可直接替换。 |
| Bilibili Evolved v2 | [Bilibili Subtitle Browser.be.js](../other/Bilibili%20Subtitle%20Browser.be.js) | 打开设置 → 功能库 → 本地浏览，选择该文件。安装或更新后刷新视频页。 |

如果从独立版切到 BE，请先停用独立脚本，保持 Bilibili Evolved 开启。新版两种入口同时启用时，由先挂载的版本管理本页，另一个版本不会接管开关。旧独立版没有去重保护。

BE 的「链接添加」需要能直接获取组件源码的 URL。链接到油猴版、仓库文件预览页或已停止的临时服务器都不能安装本组件。使用「本地浏览」无需运行本地服务，也无需为 BE 添加本机网络权限。重新选择同名组件文件即可更新。

## 使用

展开原生弹幕列表下方的「字幕列表」，可搜索、切换字幕语言或双击任意行跳转。跳转保留暂停或播放状态。手动滚动暂停自动跟随，点击「恢复跟随」重新定位。

首次展开时才请求稿件、分 P 字幕轨和所选语言的正文。收起会停止进度同步，保留本页已加载的字幕，切换视频或分 P 后清空。没有可用字幕时可重试。脚本只读取 B 站提供的字幕轨，不能识别压在画面里的文字。

## 维护

独立版是共享源码。只改 `other/Bilibili Subtitle Browser.user.js` 中的功能和版本号，BE 元数据与生命周期适配在 `build.mjs` 中。保持具名入口 `createSubtitleBrowser`，从仓库根目录运行以下命令（也可用 Bun 替代 Node）。

```sh
node bilibili-subtitle/build.mjs
node bilibili-subtitle/build.mjs --check
```

生成的 BE 文件独立运行，无需加载油猴版。检查命令验证组件可解析、具有启停方法、安装阶段不依赖页面 DOM，且产物与源码一致。

## 发布

将源码、生成的组件和构建脚本一起提交。推送形如 `bilibili-subtitle-v0.2.0` 的标签到 GitHub 会触发发布，标签中的版本必须与 `@version` 一致。工作流会检查并重新构建组件，发布两个安装文件，Release 正文留空。

从 [GitHub Releases](https://github.com/863056768/user-script/releases) 对应版本下载 `Bilibili-Subtitle-Browser.user.js`，或将 `Bilibili-Subtitle-Browser.be.js` 的下载链接粘贴到 BE 的「链接添加」。
