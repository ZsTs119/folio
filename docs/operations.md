# Folio 测试环境

## 资源边界

| 项目 | 位置与行为 |
| --- | --- |
| 发布目录 | `/data/zhangxuetan/folio`，包含 `releases`、`current`、`staging` 和 `shared` |
| 应用 | `folio-api.service`、`folio-worker.service`，由无交互登录权限的 `folio` 用户运行 |
| 私有配置 | `shared/secrets/test.yaml`，属主 root，属组 folio，模式 0640 |
| 临时处理目录 | `shared/work`，仅限服务用户 |
| HTTP | Go 仅监听 `127.0.0.1:18674`。所有 API 都以 `/folio/api/v1` 开头 |
| PostgreSQL | 共用现有测试库与连接角色。连接的 search_path 仅含 `folio_test`，含迁移记录在内的 14 张表都带 `folio_` 前缀 |
| 对象存储 | 共用测试桶。仅使用私有路径 `folio/test/`，对象名不含用户文件名 |
| 入口 | 临时 [HTTPS 路径](https://note-test.patch-x.cn/folio/)、现有证书域名的 18673 端口、待接入的独立站点 `folio-test.patch-x.cn` |

测试环境具备逻辑隔离，数据库角色与云访问凭证仍然共享。实测该库连接未启用 PostgreSQL TLS。正式环境应独立分配最小权限的角色、对象凭据、域名和证书，并在支持的网络上启用验证服务器身份的数据库加密连接。此仓库不提供生产发布目标。

## 已建测试站的更新

在有权限的机器上把 `FOLIO_HOST` 设为原项目 `deploy2test-note` 使用的测试 SSH 目标。指向已有的受信任测试机，确保已核对 SSH 主机密钥。发布需具备服务器上的 Folio 服务管理权限。服务器用到 systemd、Caddy、FFmpeg、ffprobe、Python 3、PyYAML、curl、tar 与 flock，本机构建与传输另需 rsync、ssh 和 scp。

```bash
make test
make test-status FOLIO_HOST="$FOLIO_HOST"
make deploy2test-folio FOLIO_HOST="$FOLIO_HOST"
make test-status FOLIO_HOST="$FOLIO_HOST"
```

脚本会核对目录标记、SHA-256 和配置，迁移 Folio Schema，原子切换 `current`，依次重启 Folio API 与处理程序并检查健康。只将 `bin`、`web` 成品和部署脚本打包。常规发布不改动 Caddy、DNS、桶权限或任何 Note 服务。已初始化的测试机无需重新执行 setup 或 bootstrap。

出现故障时先查看 `make test-logs FOLIO_HOST="$FOLIO_HOST"`。回滚可用 `make test-rollback FOLIO_HOST="$FOLIO_HOST" REV=已存在的版本目录名`。回滚覆盖应用与服务定义，不回退数据库、不撤销存储配置。跨版本前先核对迁移兼容性。需要回到不认识双来源限制的历史版本时，先切换到服务端中转。

## Caddy 和域名

- `deploy/folio-test.caddy` 是 Folio 的独立配置。18673 使用已有测试站证书。只通过 Caddy 提供 HTTPS，后端端口不对公网开放。
- `deploy/connect-path.py` 在原测试站点块中添加一行 `import folio-routes.inc`，只处理 `/folio/`。前端静态路径去掉前缀，API 路径保持原样，代理仅转发 Folio 会话 Cookie。若原测试站重新生成 Caddy 配置使该入口失效，用 `make connect-path FOLIO_HOST="$FOLIO_HOST"` 检查、备份并重新加载，再验证原服务的 `/readyz`。
- 临时路径与原站共用浏览器来源。两个站点之间的信任边界弱于独立域名。独立域名由域名维护人解析到相同测试入口后，先核对解析目标，再运行 `make enable-domain FOLIO_HOST="$FOLIO_HOST"`。验证新站的 HTTPS、页面资源、健康检查、登录、上传与下载。首次从新域名访问时需要重新登录。
- 迁移完成并确认不再需要临时路径后，可经授权在测试机执行 `python3 -B /data/zhangxuetan/folio/current/deploy/connect-path.py remove`。不执行联动删除，不改动原服务路由。

## 传输方式

1. 浏览器按块计算 SHA-256。服务端检查目标目录、同名和同内容冲突。相同内容可以跳过或复用。同名不同内容保留两份并自动编号。
2. 测试桶的授权来源仅为 `https://note-test.patch-x.cn:18673` 和 `https://folio-test.patch-x.cn`，仅允许 PUT。服务同时核对请求主机和来源。共享 443 站点使用后端分片中转。浏览器端签名上传失败时，当前任务也会切换到中转。
3. 默认上限 10 GiB，按 16 MiB 分片。签名限定对象、上传 ID 和分片号，有效期 15 分钟。服务端完成合并，重新读取并校验大小和 SHA-256 后才登记。断网刷新后用同一账号向同一位置重新选择同一文件，复用已完成分片。未完成分片闲置 7 天后清理。
4. `make enable-direct FOLIO_HOST="$FOLIO_HOST"` 先回读规则、测试临时私有对象、预检与匿名拒绝，再切换 Folio 配置。恢复中转用 `make use-relay FOLIO_HOST="$FOLIO_HOST"`。两条命令均不写入桶级 CORS。桶规则已设置，不必重新初始化。一次性命令 `init-test-cors` 只在明确授权、复核目标且旧规则为空时使用，拒绝覆盖现有配置。[火山引擎的 CORS 设置说明](https://docs.volcengine.com/docs/TorchObjectStorage/CORSrules?lang=zh)列出了方法、来源和管理权限。
5. 预览和原件读取需要登录。直传入口可以生成 90 秒的私有下载签名。已签发的 URL 在到期前仍可使用，请勿转发。共享入口的单文件下载由 API 校验会话后传输。批量下载最多 100 项、总计 10 GiB，使用绑定当前会话的一次性凭条，浏览器接收 ZIP 流。记录的是下载请求，不能据此判定用户已保存文件。

## 媒体和清理

缩略图、视频代理、音频代理及波形由独立进程生成。TOS 下按 originals、thumbnails、previews、waveforms、avatars 和 temporary 分区。媒体任务一次处理一份，单任务执行时限为 40 分钟。超长、损坏、加密或不兼容的文件可能只有元数据，允许下载时可取回原件。原件不会被转码覆盖。

回收站保留 30 天，操作记录保留一年。到期检查由 worker 定期执行。物理删除需等待最后一条引用消失，仍在回收站中的引用也计算在内。对相同内容的禁用记录独立保留，重新上传后继续生效。预览权限不能代替防截屏或数字版权管理。

`scripts/check_test_release.py` 专用于空库初始化前的测试。已初始化的环境禁止运行。不要将实际配置、初始密码、原件、签名链接或会话信息复制到仓库。
