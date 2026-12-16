# Folio v1.2.0 · Release draft

**A self-hosted media library for creative teams.** This release brings English and Simplified Chinese to the same workspace and adds a local Docker Compose install. Keep your files on your own disk, scrub through footage, and share a timestamp with a teammate.

## Try the workflow

1. Upload a clip. Move across its thumbnail, then double-click to inspect the frame you just saw.
2. Choose **Copy link at current time**. A teammate with access can open the video at that timestamp.
3. Drag picks into a shared collection. In a project folder, choose **Delivery** to check the film, covers and caption before downloading.

## Install or update

Start with the [English guide](../guide/self-host.md) or [简体中文指南](../guide/self-host.zh-CN.md). New instances can run the following commands from the extracted source directory with Docker and Compose v2.

```bash
docker compose --parallel 1 up -d --build
docker compose --parallel 1 exec api setup-admin
```

Existing users should make a verified backup, keep the same volumes and Compose project, and skip admin setup. The current migration version remains 2. The self-host profile keeps its own namespace. There is no automatic import of files from an existing cloud deployment.

## Compatibility

The release candidate was exercised with Linux amd64 containers on Docker Desktop, a local volume and a host directory, and desktop Chrome. Other architectures, physical phones, NAS devices, remote TLS proxies and a production TOS environment have not been certified. See the [review record](delivery.md).

[License](../../LICENSE) · [Notices](../../THIRD_PARTY_NOTICES.md) · [Tour and credits](../showcase/README.md)

---

## 简体中文

Folio 可以在自己的磁盘上管理团队素材。这个版本提供中英文界面与 Docker Compose 安装方式。打开一个视频，在缩略图上扫到想要的画面，双击预览，再复制当前时间链接。已获权限的同事打开后直接从这里观看。

拖入选集即可跨目录挑片，原文件仍留在各自目录。进入作品文件夹，核对视频、两种封面和文案后，可以分别领取或整包下载。

首次安装在源码目录中执行上面的命令。既有实例先做恢复演练，再保持项目名和挂载升级，不重复初始化。当前数据库版本仍为 2。详见[升级与恢复](../guide/self-host.zh-CN.md)和[演示与署名](../showcase/README.zh-CN.md)。
