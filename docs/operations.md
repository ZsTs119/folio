# Folio 测试环境

## V1.1.1 本地候选与回退

本版不增加表、索引、迁移、服务或配置键。变更依据和边界见[本机记录](v1.1.1/delivery.md)与[协议](v1.1.1/architecture.md)。不把本地结果写成已部署版本。

1. 按锁文件构建前端，发布时保留 web/dist 内原始 JS、MJS、CSS 和同名 .gz。由 Folio 根据 Accept-Encoding 选择，Range 返回原始表示。代理避免二次压缩，区分 Vary。API、原件、媒体分片与临时票据不启用此公共缓存策略。实验页与脚本不进发布包。
2. 有测试发布授权后，先按[数据保护约定](v1.1.1/safety.md)完成现有站点的范围、备份与恢复检查。前端、API 和 worker 配套切换。浏览和选择引用在本进程内，跨实例需固定路由。重启使旧引用失效，客户端应重新定位或提示重选。原有操作记录和上传会话保留。
3. 观察首次列表和按 ID 定位的尾延迟、变更查询的频率和体积、410 过期、409 冲突、预览任务积压、出错重试、媒体池与离屏节点变化。验证目录、权限、原件与对象前缀，抽查浅深主题、分享、上传、撤权、下载和视频 Range。只用脱敏统计。
4. 出现错位、失权后仍可访问、批次重复执行、原件摘要不符或队列持续增长时停止推广并核对合法增量。回到上一个兼容的应用包，重新加载前端，核查未完成批次及已有回执，不盲目重放写入。保留当前数据库与对象，不执行 down 或覆盖已有业务数据。

## V1.1 升级前

以下站点信息沿用 V1.0 记录。V1.1 的验证结果见[本地交付记录](v1.1/delivery.md)。本手册不授予共享环境的操作权限。

1. 先按[数据保护约定](v1.1/safety.md)核对站点、服务、目标 Schema、私有对象前缀与当前迁移版本。共享站已有数据，禁止运行初始化、样本填充、历史导入或重复处理原件。
2. 取得对应环境的操作授权后，先按 Folio 范围备份并验证可恢复，分开记录迁移前后的增量。对同一批 ID 脱敏比对目录关系、名称、摘要与字节数、禁用、回收、标签、收藏、说明、账号状态和进行中的任务。发现无法解释的差异先停止写入。避免在团队仍在上传时切换应用。
3. `000002_workspace.up.sql` 新增 4 张表、1 个编号序列、索引、修订触发器和兼容列，不重写旧文件。升级通过后 `folio_schema_migrations` 应为版本 2、`dirty=false`。新 API 与 worker 拒绝连接旧版本和脏库。迁移失败先核对版本、实际结构和事务回滚结果，不强制改版本。
4. 应用回退保留升级后的库与对象。旧版只识别原有功能，不能执行新批次规则或正确提交带新计划的任务。回退期间应暂停上传、规则与选集编辑，恢复 V1.1 后再核对未完成任务。禁止对共享库运行 down，`000002_workspace.down.sql` 会丢弃新增数据，只允许一次性开发与 CI 库演练。
5. 本版不新增凭据、部署目标、常驻服务或后台识别任务。已获发布授权时须再验证浏览器登录、路由、按角色访问、API、worker、队列和合成文件传输。真实 TOS 与 Caddy 验证不由本地测试代替。

## 资源边界

| 项目 | 位置与行为 |
| --- | --- |
| 发布目录 | `/data/zhangxuetan/folio`，包含 `releases`、`current`、`staging` 和 `shared` |
| 应用 | `folio-api.service`、`folio-worker.service`，由无交互登录权限的 `folio` 用户运行 |
| 私有配置 | `shared/secrets/test.yaml`，属主 root，属组 folio，模式 0640 |
| 临时处理目录 | `shared/work`，仅限服务用户 |
| HTTP | Go 仅监听 `127.0.0.1:18674`。所有 API 都以 `/folio/api/v1` 开头 |
| PostgreSQL | 共用现有测试库与连接角色。连接的 search_path 仅含 `folio_test`，含迁移记录在内 V1.0 有 14 张表，V1.1 完成迁移后为 18 张，均带 `folio_` 前缀 |
| 对象存储 | 共用测试桶。仅使用私有路径 `folio/test/`，对象名不含用户文件名 |
| 入口 | [https://note-test.patch-x.cn/folio/](https://note-test.patch-x.cn/folio/)，标准 HTTPS 端口 443 |

测试环境具备逻辑隔离，数据库角色与云访问凭证仍然共享。实测该库连接未启用 PostgreSQL TLS。正式环境应独立分配最小权限的角色、对象凭据、域名和证书，并在支持的网络上启用验证服务器身份的数据库加密连接。此仓库不提供生产发布目标。

## 已建测试站的更新

在已获授权的机器上把 `FOLIO_HOST` 设为已核验的 Folio 测试 SSH 目标，确保已核对 SSH 主机密钥。发布需具备服务器上的 Folio 服务管理权限。服务器用到 systemd、Caddy、FFmpeg、ffprobe、Python 3、PyYAML、curl、tar 与 flock，本机构建与传输另需 rsync、ssh 和 scp。

```bash
make test
make test-status FOLIO_HOST="$FOLIO_HOST"
make deploy2test-folio FOLIO_HOST="$FOLIO_HOST"
make test-status FOLIO_HOST="$FOLIO_HOST"
```

脚本会核对目录标记、SHA-256 和配置，迁移 Folio Schema，原子切换 `current`，依次重启 Folio API 与处理程序并检查健康。只将 `bin`、`web` 成品和部署脚本打包。常规发布不改动 Caddy、DNS、桶权限或任何 Note 服务。已初始化的测试机无需重新执行 setup 或 bootstrap。

出现故障时先查看 `make test-logs FOLIO_HOST="$FOLIO_HOST"`。回滚可用 `make test-rollback FOLIO_HOST="$FOLIO_HOST" REV=已存在的版本目录名`。回滚覆盖应用与服务定义，不回退数据库、不撤销存储配置。跨版本前先核对迁移兼容性。回滚到不支持当前共享来源直传的旧版本时，先切换到服务端中转。

## 共用 HTTPS 站点

- 测试站复用现有域名与证书。`/folio` 返回 308 并转到 `/folio/`。Caddy 仅对页面和静态资源去掉 `/folio` 前缀，API 保留完整路径。代理移除原站的 Authorization，只转发 Folio 的会话 Cookie。
- `deploy/connect-path.py` 在原测试站点块内维护一行 `import folio-routes.inc`。更新规则或原站重新生成配置后，可运行 `make connect-path FOLIO_HOST="$FOLIO_HOST"`。已有配置一致时只核验。需要修改时脚本先备份，再验证配置、平滑重载并检查两个站点，失败时恢复本次修改。
- 用 `/readyz` 检查原站，用 `/folio/api/v1/health` 检查 Folio。两者应返回 200。未登录访问 `/folio/api/v1/me` 应为 401。
- 旧版专用端口 18673 已停用。`make retire-port FOLIO_HOST="$FOLIO_HOST"` 仅用于从旧版迁移，须先验证浏览器直传。它核对旧站点文件指纹、备份并移除对应导入，检查 18673 不再监听。正常发布无需重复执行。
- 两个应用共用同一浏览器来源，需信任同域页面。CORS 只能按来源授权，无法细分到路径。Folio 会话使用独立名称，Cookie 的路径为 `/folio/api/v1`，带 Secure、HttpOnly、SameSite=Strict 标记。同域脚本仍有可能向该接口发起请求。

## 上传、校验与下载

1. 浏览器按块计算 SHA-256。预检只读，提交和登记都复核目录、规则和冲突。同内容默认跳过，明确复用仍受内容限制。同名异内容自动编号。若合并时才发现重复，先等待确认，保留可复用的已校验分片。
2. 仅允许 `https://note-test.patch-x.cn` 的跨域 PUT。请求头限 `content-type`，暴露 `ETag`，预检缓存 600 秒。服务端核对会话、请求主机和来源，签名只授权指定对象、上传 ID 和分片号，有效期 15 分钟。CORS 规则本身不提供写权限。
3. 默认单文件上限 10 GiB，每片 16 MiB。直传失败后从当前片开始切换到服务端中转。上传任务区分直传、中转、部分中转、断点续传和复用原件。重新选择同一文件时，账号和目标目录应与原任务一致。未完成分片闲置 7 天后清理。
4. 服务端合并后重新读取完整内容，校验文件大小和 SHA-256，成功才登记素材。两个测试服务均设置 `FOLIO_TOS_INTERNAL_READ=1`。使用标准地域公网地址且 Schema 为 `folio_test` 时，服务端读取优先走[同地域内网地址](https://docs.volcengine.com/docs/torch-object-storage/regions-and-endpoints?lang=zh)。浏览器上传和下载签名仍使用公网地址。
5. 内网读在收到数据流之前遇到网络故障、HTTP 408、429 或 5xx 时，当前进程改走公网，约 60 秒后再尝试内网。请求取消、权限拒绝和对象不存在时不重试。流已打开后不拼接其他来源的字节。
6. 预览与下载需要登录。直传开启时，原件下载签名有效期 90 秒。已签发链接在到期前仍可使用，请勿转发。中转模式通过 API 传输原件。整目录、选集与多选按每包最多 100 项、总计不超过 10 GiB 分包。每包领取绑定当前会话的 90 秒一次性凭条，取包再核对权限，失败只重领该包。小型同源文件在浏览器校验响应类型和字节数，超过桌面 256 MiB 或窄屏 32 MiB 时优先使用可用的流式文件选择器，其余走浏览器原生下载。操作记录只能确认发起过下载请求。

### 存储检查与回退

- `make enable-direct FOLIO_HOST="$FOLIO_HOST"` 先核对唯一授权规则、签名上传、旧来源拒绝、匿名拒绝、读回摘要与 Range，再启用直传。`make use-relay FOLIO_HOST="$FOLIO_HOST"` 可临时改用中转。两者都不修改桶级 CORS。
- 服务器端可在 `current` 目录内执行下列命令。第一条只读，第二条在 `folio/test/temporary/` 创建一个临时对象并清理。看到 `internal GET SHA-256 verified` 才能确认内网读回通过。

```bash
runuser -u folio -- bin/folio check-storage -config /data/zhangxuetan/folio/shared/secrets/test.yaml
runuser -u folio -- env FOLIO_TOS_INTERNAL_READ=1 bin/folio verify-private -config /data/zhangxuetan/folio/shared/secrets/test.yaml
```

- 测试桶的规则已配置。仅在明确授权的初始化或迁移中使用写入命令。`init-test-cors` 仅在规则不存在时创建，`switch-test-cors` 仅替换完全匹配旧版的双来源规则。目标已满足时保持原状，遇到额外规则或未知修改时拒绝覆盖。可参阅[火山引擎 CORS 设置说明](https://docs.volcengine.com/docs/TorchObjectStorage/CORSrules?lang=zh)。

## 媒体和清理

缩略图、视频代理、音频代理及波形由独立进程生成。TOS 下按 originals、thumbnails、previews、waveforms、avatars 和 temporary 分区。媒体任务一次处理一份，单任务执行时限为 40 分钟。超长、损坏、加密或不兼容的文件可能只有元数据，允许下载时可取回原件。原件不会被转码覆盖。

回收站保留 30 天，操作记录保留一年。到期检查由 worker 定期执行。物理删除需等待最后一条引用消失，仍在回收站中的引用也计算在内。对相同内容的禁用记录独立保留，重新上传后继续生效。预览权限不能代替防截屏或数字版权管理。

`scripts/check_test_release.py` 专用于空库初始化前的测试。已初始化的环境禁止运行。不要将实际配置、初始密码、原件、签名链接或会话信息复制到仓库。
