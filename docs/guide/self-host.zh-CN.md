# 自托管 Folio

[中文首页](../../README.zh-CN.md) · [English](self-host.md) · [使用手册](usage.zh-CN.md)

```mermaid
flowchart LR
    U[Browser] -->|/folio/| A[Go API + React]
    A --> P[(PostgreSQL)]
    A --> V[(Private files)]
    P --> W[Media worker]
    W --> V
    W --> P
```

## 首次启动

建议使用 Docker Engine 28 或更新版本及 Compose v2 插件，参考平台为 Linux amd64。初次构建需要联网下载依赖。预留原件、缩略图、视频代理、临时分片和备份空间。仅在新实例的项目目录中执行以下命令。

```bash
docker compose --parallel 1 up -d --build
docker compose --parallel 1 ps -a
docker compose --parallel 1 exec api setup-admin
```

数据库健康后，一次性服务 `migrate` 应以 0 退出。API 健康后媒体进程启动。最后一条命令要求在交互式终端输入两次不回显的临时密码，至少 10 个字符，最多 72 字节。访问[本机 Folio](http://127.0.0.1:18674/folio/)，以 `admin` 登录并修改密码。后续启动无需再次初始化。

保持 Compose 项目名一致。若改变目录名，请先把 `COMPOSE_PROJECT_NAME` 设为原项目名，避免生成一组新的空卷。可通过 `docker compose --parallel 1 ps -a` 核对项目。

## 存储与访问

| 资源 | 用途 |
| --- | --- |
| `postgres` | PostgreSQL 17 数据。应用使用独立的 `folio_selfhost` 和非超级用户角色。 |
| `db-auth` | 自动生成的应用数据库凭据。与数据库配套保管，限制访问。 |
| `library` | 原件、预览、头像和上传分片。API、worker 以 UID/GID 10001 访问。 |

默认在主机回环地址 `127.0.0.1:18674` 提供页面，数据库端口只在内部使用。旧版引擎的回环发布限制见 [Docker 说明](https://docs.docker.com/engine/network/port-publishing/)。不需云账号。

自定义时，在首次创建前将[示例配置](../../.env.example)复制为 `.env`。`FOLIO_STORAGE` 可填写已挂载且 UID 10001 可读写的私有绝对路径。切换挂载不会自动搬运文件。原件目录必须在网页资源目录之外。网络存储需实测掉线、空间不足、文件改名及恢复行为，当前没有宣称任何具体 NAS 机型通过验收。

给远程团队使用时，保留默认回环绑定，通过同机可信 HTTPS 反向代理转发整个 `/folio/` 及 `/folio/api/v1`。保留外部主机名，允许长时间上传和 Range 读取。将 `FOLIO_ORIGIN` 设置为完整来源，包含协议和非默认端口，不含路径、尾斜线或参数。HTTPS 模式会启用安全 Cookie。更改配置后重新创建容器。本地换端口时须同时修改 `FOLIO_PORT` 和 `FOLIO_ORIGIN`。Compose 默认单 API 实例和本地文件，原 TOS 部署继续使用独立配置。

`FOLIO_SOURCE_URL` 指向当前运行版本的对应源码及必要构建脚本，使用不含凭据或临时签名的 HTTPS 地址。成员在「设置 → 个人资料」可查看。参阅[许可证第 13 条](../../LICENSE)。

## 备份与恢复

以下示例使用 Bash。安排维护时间，等待上传结束和媒体队列清空。备份保存在仓库之外，限制访问。另记镜像标识、代码版本、Compose 项目名、挂载路径和配置。命令失败时服务可能处于停止状态，请先查明原因。

```bash
set -eu
umask 077
backup="$HOME/folio-backup-$(date +%Y%m%d-%H%M%S)"
mkdir "$backup"
mkdir "$backup/library"
docker compose --parallel 1 stop worker
docker compose --parallel 1 stop api
docker compose --parallel 1 exec -T db pg_dump -U postgres -d folio -Fc --no-owner --no-acl -n folio_selfhost > "$backup/folio.dump"
docker compose --parallel 1 cp api:/var/lib/folio/. "$backup/library"
docker compose --parallel 1 exec -T db pg_restore -l < "$backup/folio.dump" > "$backup/catalog.txt"
docker compose --parallel 1 up -d --no-build
```

恢复演练另开干净终端，设置 `backup` 为上方备份的绝对路径。使用同一代码和 PostgreSQL 主版本。确认演练项目名与目录从未使用。操作账号须能写入恢复目录。在 Linux 上，启动应用前还需确认容器内 UID 10001 可读写恢复目录，按实际挂载处理权限。

```bash
set -eu
export COMPOSE_PROJECT_NAME="folio-recovery-$(date +%Y%m%d-%H%M%S)"
export FOLIO_PORT=18675
export FOLIO_ORIGIN=http://127.0.0.1:18675
export FOLIO_STORAGE="$HOME/$COMPOSE_PROJECT_NAME"
mkdir -m 700 "$FOLIO_STORAGE"
cp -a "$backup/library/." "$FOLIO_STORAGE/"
docker compose --parallel 1 up -d --wait db
docker compose --parallel 1 exec -T db pg_restore -U postgres -d folio --no-owner --no-acl --role=folio_app --exit-on-error < "$backup/folio.dump"
docker compose --parallel 1 up -d --build
```

访问[恢复副本](http://127.0.0.1:18675/folio/)，使用旧账号登录。核对原件摘要、目录、选集、受限项、预览和续传。结束后停止演练实例。演练不得指向业务数据库或业务文件目录。

## 升级与排查

1. 先读[变更记录](../../CHANGELOG.md)，备份并实测恢复。保持项目名、挂载、数据库主版本一致。
2. 在目标版本执行 `docker compose --parallel 1 up -d --build`。检查 `docker compose --parallel 1 ps -a` 和 `curl -fsS http://127.0.0.1:18674/folio/api/v1/health`，再登录上传视频，查看预览并比对下载原件。
3. 迁移失败时停止应用写入，核对迁移版本和脏状态。保留配套的数据库和文件卷，回退到兼容的应用版本，或在独立环境恢复。禁止强清脏标记、降级共享库或重新初始化。
4. 预览停滞时检查 worker、空间、挂载权限和 FFmpeg。登录失败时核对来源及 HTTPS。使用 `docker compose --parallel 1 stop` 保留卷并停机。
