# Folio

Folio 是团队共用的素材库。用多级文件夹区分产品、项目和拍摄批次，用标签串联同一主题。账号由管理员创建，不提供公开注册。

[测试站](https://note-test.patch-x.cn/folio/) · [产品与权限](docs/product.md) · [双主题主稿](docs/design/README.md) · [验收记录](docs/delivery.md) · [部署与回滚](docs/operations.md)

## 第一次使用

1. 输入团队账号，按回车后输入密码。首次登录需要修改初始密码。勾选“在此设备记住账号”后，锁屏页会显示头像与姓名。它不会保存密码。
2. 在文件夹标题右侧点加号，或右键已有目录新建子文件夹。选中目录后点工具栏的云朵上箭头，选择文件或整个文件夹。也可以从电脑把文件拖进中间区域或左侧目标文件夹。
3. 在搜索框输入文件名、标签或备注。点左侧标签后继续输入可缩小范围。筛选面板还支持包含子目录、多标签全部或任意满足、上传人、日期、状态和类型。
4. 点按素材查看详情，双击或按空格打开快速查看，方向键切换，Esc 返回。视频上悬停后左右移动可浏览片段。底部滑块可调整缩略图大小。
5. 从左下角账号菜单进入设置，切换浅色、深色或跟随系统，设置四时壁纸、头像和密码。管理员还可以管理成员、查看操作记录和恢复误删内容。

在工具栏的上传菜单里打开“上传任务”，可以查看每个文件的传输方式。分片全部直达 TOS 且校验通过后显示“已完成 · 直传”。如果网络不通，失败的分片会改由服务器中转。刷新页面后，用同一账号在原目录重新选择同一文件即可续传。

| 常用操作 | Windows / macOS |
| --- | --- |
| 搜索 | Ctrl / ⌘ + F |
| 逐项增减选择 | Ctrl / ⌘ + 单击 |
| 选择连续范围 | Shift + 单击或方向键 |
| 多选 | 从素材之间的空白处框选，或 Ctrl / ⌘ + A 选择已载入的前 300 项 |
| 移动 | 将库内素材拖到左侧文件夹，或使用右键菜单 |
| 重命名 | F2 或右键菜单，保留文件扩展名 |
| 移到回收站 | 管理员可按 Delete 或使用右键菜单 |

## 开发

前端使用 React、TypeScript、Vite、Motion、TanStack Query 和 Virtual。后端使用 Go、Chi、pgx、sqlc 和 PostgreSQL。一个二进制分别运行 API 与媒体处理服务。浏览器和服务只访问 Folio 自己的接口、表和对象路径。测试站固定使用现有 HTTPS 站点的 `/folio/` 路径。浏览器向 TOS 直传，测试服务器优先通过同地域内网读取并校验。仓库不包含实际环境配置、账号口令或团队素材原件。

本地需要 Go 1.26、Node.js 22（本次实测使用 22 系列）、npm、GNU Make、PostgreSQL、Python 3、FFmpeg 和 ffprobe。需要重新生成数据库代码时使用 sqlc 1.31.1。可选安装 vipsthumbnail。以下命令在项目根目录的 Bash 执行。

```bash
make deps
mkdir -p .local
cp -n config/example.yaml .local/folio.yaml
chmod 600 .local/folio.yaml
```

将本地独立数据库的连接信息填入 `.local/folio.yaml`。开发实例只绑定回环地址，使用 `folio_dev`。未配置 TOS 时，开发文件存放在该配置的工作目录下。数据库账号须能在指定的本地库创建这个 Schema。

```bash
make migrate
make bootstrap
make web
make serve
```

`bootstrap` 只在空实例中创建初始管理员，口令通过终端交互输入。用另一个终端运行 `make worker` 启动处理预览的必要服务。默认地址为 <http://127.0.0.1:18674/>。前端开发时可以运行 `make dev`，从 <http://127.0.0.1:5173/> 访问。若使用其他端口，同步修改本地配置中的来源列表与开发代理。

## 检查

- `make test` 校验 27 张确认稿、Go 测试、前端类型和 Vitest。使用 `go vet -p 1 ./...` 检查 Go 代码。
- PostgreSQL 集成测试仅连接回环地址端口 55487 上的独立测试集群，用户为 `folio_ci`，须能在该集群创建临时数据库。提供本地环境变量 `FOLIO_CI_KEY` 后运行 `make test-db`。未提供时，普通测试中的数据库用例会跳过。
- `make generate` 从 `db/queries.sql` 和迁移生成 `internal/store`。检查生成结果再提交。用 `make build` 生成 Linux amd64 二进制和前端成品。
- [验收清单](docs/acceptance.md) 区分代码、接口、浏览器和实际环境。浏览器验收按项目规则使用指定的 Google Chrome 扩展。
