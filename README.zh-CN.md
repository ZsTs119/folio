<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
</p>

![Folio — 你的创意素材库，由你掌握。夜潮主题的素材库、第 18 秒的镜头和作品交付清单](docs/showcase/zh/tide.webp)

<p align="center">
  <strong>Folio 是为个人创作者和创意团队打造的开源、自托管数字资产管理平台。</strong>
</p>

<p align="center">
  <a href="docs/showcase/README.zh-CN.md">功能演示</a> ·
  <a href="#快速开始"><strong>快速开始</strong></a> ·
  <a href="docs/guide/usage.zh-CN.md">使用手册</a> ·
  <a href="docs/guide/self-host.zh-CN.md">自托管</a> ·
  <a href="CONTRIBUTING.md">参与贡献</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="AGPL-3.0-only" src="docs/showcase/license.svg"></a>
  <a href="compose.yaml"><img alt="Docker Compose" src="docs/showcase/compose.svg"></a>
</p>

## 从灵感到交付

**71 份素材，一条 26 秒的海岸短片。** 在 Coast Studio 的演示项目里，剪辑师在找一个镜头，运营同事在等成片、横竖两张封面和发布文案。跟着这支虚构的团队走一遍，看看他们怎样用同一个素材库完成交接。

### 01 · 找到浪花拍上礁石的那一秒

选中 `Coast` 标签，范围缩小到 [27 份素材](docs/showcase/zh/find.gif)。在视频缩略图上左右移动鼠标，看到想要的镜头就双击。播放器会停在刚才看到的位置。按 `Esc` 回到原来的选区，接着挑片。

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/zh/preview.jpg">
    <img width="768" src="docs/showcase/zh/scrub.gif" alt="在缩略图上扫到第 18 秒，双击打开暂停的播放器">
  </picture>
</p>

### 02 · 把第 18 秒发给剪辑师

跨文件夹挑出三条候选素材，[拖进团队选集](docs/showcase/zh/collect.gif)。原件留在拍摄目录，选集成员可以一起挑片。

在播放器里选择 **复制当前时间链接**。有访问权限的同事登录后，就能从 `00:18` 看起。文件改名或移动后，链接仍指向同一份素材。

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/zh/share.jpg">
    <img width="800" src="docs/showcase/zh/share.gif" alt="复制当前时间链接，在有权限的另一个账号中定位同一段海浪">
  </picture>
</p>

### 03 · 把成片、封面和文案一起交给运营

打开作品文件夹里的 **作品交付**，对照成片、横版封面、竖版封面和发布文案。遇到缺件、同类文件有多份或素材受限时，先核对再交付。运营同事可以只复制文案，也可以下载整包。

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/zh/delivery.jpg">
    <img width="608" src="docs/showcase/zh/delivery.gif" alt="核对成片、横竖两张封面和文案，复制发布文案">
  </picture>
</p>

<details>
<summary>照着搭一个作品目录</summary>

```text
Coastal Escape/
└── Release/
    ├── Coastal Escape.mp4
    ├── Release Landscape Cover.png
    ├── Release Portrait Cover.png
    └── Release Caption.txt
```

把同一作品的文件放在一起。封面文件名带“封面”或 `cover`，横竖版按画幅区分。发布文案用 `.txt` 或 `.md`，文件名带“文案”、`caption` 或 `copy`。[查看交付界面](docs/showcase/zh/delivery.jpg)

</details>

## 为什么选择 Folio

一个人创作时，同一段视频可以放进多个个人选集。从选集移除视频，原件仍留在库中。和团队一起工作时，你可以分享一组候选镜头、一个具体时间点，或者一份核对过的发布包。

**禁用的素材改名重传，还能下载吗？** 管理员标记“禁止使用”后，限制会覆盖内容完全相同的副本。普通成员无法单独下载这些原件，也无法通过 ZIP 取出。

![五种使用状态。示例中，原视频与改名重传的相同内容都受下载限制](docs/showcase/zh/usage.webp)

“已采用”记录团队的选用决定。发布前还需单独确认授权。

<details>
<summary>如何在 Folio、Eagle、Immich、网盘和审片工具之间选？</summary>

| 最常做的事 | 可以先看 |
| --- | --- |
| 收集设计参考、管理字体和灵感图片 | [Eagle](https://cn.eagle.cool/) |
| 把手机相册自动备份到自己的服务器 | [Immich](https://docs.immich.app/overview/quick-start/) |
| 共享通用文件、发送视频时间链接 | [Google Drive](https://support.google.com/drive/answer/2423694?hl=zh-Hans&co=GENIE.Platform%3DDesktop) |
| 邀请客户逐帧批注、比较版本和审批 | [FreeFrame](https://github.com/Techiebutler/freeframe#readme) |
| 在自托管素材库里挑片，管理使用状态，交付成片、封面和文案 | [Folio 功能演示](docs/showcase/README.zh-CN.md) |

Eagle 也支持悬停预览，Google Drive 也能分享视频时间点。如果你想在自己的服务器上把挑片、团队选集和作品交付串起来，可以从 Folio 开始。

</details>

## 工作区与功能

电脑上用空格键预览、方向键切换、`Esc` 返回。窄屏浏览器也能查找、预览、上传和下载。每位成员可以分别选择语言、明暗主题和登录壁纸。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/showcase/zh/workspace-dark.webp">
  <img src="docs/showcase/zh/workspace.webp" width="100%" alt="同一个海岸项目的桌面三栏工作区和窄屏网格">
</picture>

[浅色工作区](docs/showcase/zh/library.jpg) · [深色工作区](docs/showcase/zh/library-dark.jpg) · [窄屏布局](docs/showcase/zh/mobile.jpg) · [四时海岸动态壁纸](docs/showcase/zh/wallpaper.gif)

![图片缩放、视频扫片、音频波形、PDF 翻页、文本阅读与 ZIP 目录示意](docs/showcase/zh/formats.webp)

| 任务 | 在 Folio 中可以做什么 |
| --- | --- |
| 收集素材 | 拖入文件或文件夹、粘贴上传，预览批量命名。同名但内容不同的文件可分别保留。 |
| 续传大文件 | 在同一浏览器用原账号重选源文件，名称、大小和摘要匹配后复用已传分片。 |
| 检索 | 按原文件名、编号、备注和标签搜索，叠加目录、上传人、日期、格式和使用状态筛选。 |
| 组织 | 框选、批量改名、移动和撤销移动。用收藏和个人选集保留自己的选择。 |
| 预览 | 缩放图片、扫片与倍速播放、查看音频波形、翻阅 PDF、阅读文本和浏览 ZIP 目录。 |
| 协作 | 指定团队选集的查看者和编辑者，分享文件、目录、选集和视频时间点。 |
| 交付 | 核对发布包、单独取件、复制文案，按清单分包下载。 |
| 管理 | 管理员可维护成员和标签，查看操作记录，在误删后 30 天内从回收站恢复内容。 |

[使用手册与快捷键](docs/guide/usage.zh-CN.md) · [完整演示与静态截图](docs/showcase/README.zh-CN.md)

## 快速开始

新建本地素材库需要 Git、Docker 和 Compose v2 插件。建议使用 Docker Engine 28 或更新版本。首次构建需要联网下载依赖，无需云存储账号。已有实例请先看[备份、恢复与升级](docs/guide/self-host.zh-CN.md#备份与恢复)。

```bash
git clone https://github.com/ZsTs119/folio.git folio
cd folio
docker compose --parallel 1 up -d --build
docker compose --parallel 1 ps -a
```

等到 `migrate` 以状态码 0 退出、`api` 健康且 `worker` 运行后，在空实例中初始化管理员。

```bash
docker compose --parallel 1 exec api setup-admin
```

在终端设置临时密码，打开 [本机 Folio](http://127.0.0.1:18674/folio/)，以 `admin` 登录并修改密码。

**第一次试用**　从左下角账号菜单打开「探索 Folio」，用内置示例练习扫片和分享。练习不会向素材库写入文件。也可以上传一条自己的视频，试试双击停在刚看到的镜头上。

## 存储与架构

默认 Compose 部署将原件和预览放在私有的 `library` 卷里。PostgreSQL 保存素材信息、目录关系和任务。Go API 校验访问权限，独立的媒体进程调用 FFmpeg 生成预览，浏览器使用 React 和 TypeScript。

```mermaid
flowchart LR
    browser["浏览器 · React"] --> api["Go API"]
    api --> db[(PostgreSQL)]
    api --> files[("私有文件存储")]
    worker["Media worker · FFmpeg"] --> db
    worker --> files
```

备份时请同时保存数据库和文件。默认端口只绑定本机，远程使用前请配置 HTTPS 反向代理和外部来源。[自托管指南](docs/guide/self-host.zh-CN.md) · [开发环境](docs/guide/usage.zh-CN.md#开发)

## 常见问题

<details>
<summary>一个人能用吗？以后怎么加入团队成员？</summary>

可以从一个账号和个人选集开始。管理员在「设置 → 成员管理」中创建其他账号。成员共享同一个素材库，个人选集只对本人可见。

</details>

<details>
<summary>客户拿到链接就能直接看吗？</summary>

访问者需要登录并具备相应权限。站内链接用于定位素材，不会额外授予权限。Folio 默认不开放公开注册。

</details>

<details>
<summary>能把原件放在 NAS 上吗？</summary>

可将已挂载的私有目录配置为 `FOLIO_STORAGE`。先验证写入权限、改名、掉线和备份恢复。更换挂载不会自动搬迁已有文件，目前没有针对具体 NAS 机型的验收结论。[存储与访问](docs/guide/self-host.zh-CN.md#存储与访问)

</details>

<details>
<summary>可以预览 Office 文件吗？</summary>

Office 文档可以存储和下载。需要在线阅读时，可另存为 PDF 后上传。

</details>

## 参与项目

欢迎带着实际创作场景来[提需求](https://github.com/ZsTs119/folio/issues/new?template=feature.yml)，或用虚构素材[报告问题](https://github.com/ZsTs119/folio/issues/new?template=bug.yml)。安全问题请按[安全反馈说明](SECURITY.md)私下联系。

[贡献指南](CONTRIBUTING.md) · [更新记录](CHANGELOG.md) · [演示素材与署名](docs/showcase/README.zh-CN.md#演示署名) · [第三方声明](THIRD_PARTY_NOTICES.md)

Copyright © 2026 ZsTs119。Folio 代码采用 [AGPL-3.0-only](LICENSE)。部署修改版时，请将 `FOLIO_SOURCE_URL` 指向对应版本的完整源码。
