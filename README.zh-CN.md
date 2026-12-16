<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/svg/folio-horizontal-white.svg">
    <img src="docs/brand/svg/folio-horizontal.svg" width="228" alt="Folio">
  </picture>
</p>

<h3 align="center">给创意团队的自托管素材库</h3>

<p align="center">找到镜头，分享那一秒，把成片、封面和文案一起交付。</p>

<p align="center">
  <a href="README.md">English</a> · <b>简体中文</b>　 /　<a href="#快速开始">快速开始</a> · <a href="docs/showcase/README.zh-CN.md">功能演示</a> · <a href="docs/guide/self-host.zh-CN.md">自托管</a> · <a href="CONTRIBUTING.md">参与贡献</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/showcase/zh/library-dark.jpg">
    <img src="docs/showcase/zh/library.jpg" width="100%" alt="Folio 三栏工作区，左侧项目目录，中间视频和图片网格，右侧展示选中视频的预览和信息">
  </picture>
</p>

## “就用第 18 秒，浪花打上礁石的那个镜头。”

在缩略图上横移鼠标扫片，看到合适的画面，双击就能停在这里。复制当前时间链接，剪辑师登录后可以直接从这一秒看起。按 `Esc` 返回，继续从刚才的选区挑片。

<p align="center"><img src="docs/showcase/zh/scrub.gif" width="768" alt="扫到第 18 秒后双击，播放器在同一画面暂停"></p>

## 快速开始

新建本地素材库只需要 Docker 和 Compose v2。首次启动从源码构建，默认把文件保存在本机，无需云存储账号。

```bash
git clone https://github.com/ZsTs119/patchx-note-matter.git folio
cd folio
docker compose --parallel 1 up -d --build
docker compose --parallel 1 exec api setup-admin
```

在终端设置临时密码，打开[本机 Folio](http://127.0.0.1:18674/folio/)，以 `admin` 登录并修改密码。管理员可在「设置 → 成员管理」为同事创建账号。默认不开放注册。

已有素材库请先[备份和核对升级路径](docs/guide/self-host.zh-CN.md#备份与恢复)，保持 Compose 项目名与存储路径一致。`setup-admin` 仅用于空实例。

## 一次拍摄，从挑片到交付

| [找到需要的镜头](docs/showcase/zh/find.gif) | [把候选镜头放在一起](docs/showcase/zh/collect.gif) |
| --- | --- |
| [![搜索与筛选](docs/showcase/zh/filter.jpg)](docs/showcase/zh/find.gif) | [![跨目录挑选多项](docs/showcase/zh/picks.jpg)](docs/showcase/zh/collect.gif) |
| 查名称、备注和标签，按目录、拍摄素材类型、上传日期和使用状态缩小范围。 | 拖到个人选集或团队选集，原件仍在原来的目录。同事可以查看或共同编辑。 |
| **[分享时间点](docs/showcase/zh/share.gif)** | **[核对发布包](docs/showcase/zh/delivery.gif)** |
| [![复制当前时间链接](docs/showcase/zh/share.jpg)](docs/showcase/zh/share.gif) | [![核对视频、两种封面和文案](docs/showcase/zh/delivery.jpg)](docs/showcase/zh/delivery.gif) |
| 文件改名、移动后仍能定位。链接沿用接收者的访问权限。 | 对照成片、横版封面、竖版封面和文案。可单独领取，也能整包下载。 |

### 保护原件

- **断点续传**　重新登录后选择同一份源文件，名称、大小和摘要匹配后沿用已上传的分片。
- **禁止使用**　限制按内容生效，同一文件重新上传仍受限。普通成员无法下载原件，也无法通过 ZIP 取出。
- **中英文与外观**　每个成员可独立选择语言、主题，预览[海岸四时动态壁纸](docs/showcase/zh/wallpaper.gif)或切换静态背景。

## 技术架构

工作区采用 React 和 TypeScript。Go API 提供网页和权限校验，独立媒体进程调用 FFmpeg 生成预览。PostgreSQL 保存目录及素材信息。默认 Compose 安装把原件和预览保存在私有卷里。

[使用与快捷键](docs/guide/usage.zh-CN.md) · [存储与恢复](docs/guide/self-host.zh-CN.md) · [开发与贡献](CONTRIBUTING.md) · [更新记录](CHANGELOG.md) · [安全反馈](SECURITY.md)

## 许可与署名

Copyright © 2026 ZsTs119。Folio 代码采用 [AGPL-3.0-only](LICENSE)。依赖与媒体分别参见[第三方声明](THIRD_PARTY_NOTICES.md)和[演示署名](docs/showcase/README.zh-CN.md#演示署名)。截图来自隔离素材库，工作室与账号均为演示用途。
