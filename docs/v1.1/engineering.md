# 工程方案和接口边界

以下基线来自本仓库。新增数据结构、字段与路由是交接建议，开发时结合现状定稿，并在前后端共用契约测试中锁定。功能范围以 [产品约定](product.md) 为准。

## 当前代码落点

| 模块 | 前端 | 后端与约束 |
|---|---|---|
| 应用壳和会话 | [main.tsx](../../web/src/main.tsx)、[Workspace.tsx](../../web/src/Workspace.tsx)、[model.ts](../../web/src/model.ts) | [http.go](../../internal/folio/http.go)、[accounts.go](../../internal/folio/accounts.go)。Chi 注册路由和会话角色，登录态、上传人和鉴权以服务端为准。 |
| 导航与素材 | [Navigation.tsx](../../web/src/Navigation.tsx)、[Gallery.tsx](../../web/src/Gallery.tsx)、[layout.ts](../../web/src/layout.ts) | [library.go](../../internal/folio/library.go) 的 catalog、assets、目录与标签。当前目录默认只查直属素材，`deep=1` 支持递归。 |
| 整理与权限 | [Organize.tsx](../../web/src/Organize.tsx)、[drag.ts](../../web/src/drag.ts)、[Settings.tsx](../../web/src/Settings.tsx)、[ui.tsx](../../web/src/ui.tsx) | [actions.go](../../internal/folio/actions.go) 处理批量操作、回收、恢复和最终清理。沿用 `txDo` 的短事务及审计。 |
| 上传与预览 | [transfer.ts](../../web/src/transfer.ts)、[Transfers.tsx](../../web/src/Transfers.tsx)、[Viewer.tsx](../../web/src/Viewer.tsx)、[Media.tsx](../../web/src/Media.tsx) | [upload.go](../../internal/folio/upload.go)、[objects.go](../../internal/folio/objects.go)、[worker.go](../../internal/folio/worker.go) 处理分片、对象校验和队列。 |
| 原件与打包 | [model.ts](../../web/src/model.ts)、[Gallery.tsx](../../web/src/Gallery.tsx) | [delivery.go](../../internal/folio/delivery.go) 处理文件访问、签名、Range、短期打包票据及归档。 |

沿用 React、TypeScript、Vite、Motion、Radix UI、Lucide、TanStack Query / Virtual、Zustand，以及 Go、Chi、pgx、sqlc、PostgreSQL。一个二进制提供 API 和媒体处理两种运行模式。通过现有 `folio_jobs` 处理媒体，无需新增常驻服务或 AI 供应商。

## 设计决定与成本

1. **稳定标识。** 保留 `folio_assets.id` 对应业务条目，`digest` 对应内容，`folder_id` 表示唯一目录归属。选集、深链和指定封面指向条目 ID。复制原文件会破坏改名跟随、删除和同摘要限制，且难以回滚。
2. **规则动态继承，上传记录最终值。** 目录保存本级覆盖项和修订号，上传计划记录最终模板与来源。目录换父级后重算有效规则，避免历史资产被新模板改名。需要在提交时复核整条继承链的版本。
3. **查询范围与选择分离。** Query 缓存按用户、角色和检索条件隔离。目录浏览是否聚合、搜索是否全库、选集 ID 分别保存。虚拟滚动窗口不决定选中范围。预览焦点、当前选择、导航历史和滚动锚点分别保存。
4. **优先兼容既有链接前缀。** 站内链接可采用 `/folio/#/asset/<id>?t=<秒>`、`/folio/#/folder/<id>`、`/folio/#/collection/<id>`。哈希路由不要求新增 Caddy 重写。仅接收已知路由和合法 ID，登录后重查权限，时间限定在媒体有效区间。不要把临时签名、账号信息或任意跳转地址带进链接。

## 增量模型建议

- 跟随 [现有迁移](../../migrations/000001_folio.up.sql) 新增有序的 up/down 文件。`migrations/files.go` 已嵌入 SQL，检查 [sqlc.yaml](../../sqlc.yaml) 仍只列出首次 up 文件的问题，生成时按顺序覆盖新增 up 结构。用 [查询源](../../db/queries.sql) 及 `make generate` 维护 `internal/store`。不要手改生成文件或重写已应用迁移。
- 目录补说明、可空封面引用，新增规则与其默认标签、推荐标签关联。标签支持组、排序、未分组，保留现有 ID 与颜色。历史未分类和待整理目录可通过查询合并，不删除原目录。不可把中文路径或 Freenote 编号硬编码成所有产品适用的逻辑。
- 素材补充展示名、首次上传名、来源编号、结构化说明、推荐区间、编辑修订。原名缺失时展示已知字段，旧备注原文不动。已有规范文件名继续使用 `name`。未知字段允许为空。处理横竖版要考虑方向元数据。
- 选集、成员权限、选集条目分别表达归属、角色与顺序。约束同一选集内素材唯一。回收站内引用暂不可用，恢复后按权限重现。彻底删除时安全清理引用，检查指定封面是否失效。选集删除不得触发素材回收。
- 给上传批次、每项和可重试操作分配稳定标识。草稿仅保存恢复所需的输入和文件匹配信息，按账号隔离。服务端保存任务与命名计划，碰撞时重新分配序号并返回最终名称。事务以数据库唯一约束兜底，避免并发覆盖、失败重试重复建条目。

## 接口实施草案

统一在现有 `/folio/api/v1` 下实现，延续同源会话、`X-Folio` 请求约定和 JSON 错误字段 `error`。浏览器可用的 `/folio/` 页面链接与 API 地址、对象签名地址分开。以下为可调整的接口设计。

| 现有边界或拟新增能力 | 输入与返回 | 关键规则 |
|---|---|---|
| `GET /catalog`、`GET /assets` | 目录、分组、当前查询、分页，返回直接子目录、本层数、递归素材数、匹配素材总数、可见条目 | 目录只出现一次，分页按素材算。避免逐目录请求。计数与列表共用过滤、权限及回收条件。全库提示只改变查询范围。 |
| 目录规则、标签分组、素材说明 | 按 ID 读取与修改。返回本级值、有效值、继承来源和修订号 | 规则写入和分组维护仅管理员。并发覆盖用冲突响应，保留编辑内容。 |
| 上传预检与 `POST /uploads`、`POST /uploads/{id}/finish` | 预检输入目标、相对目录、内容摘要、原名、描述、标签和规则修订，逐项返回命名预览、冲突、缺项与最终结果 | 预检不建正式素材或幽灵子目录。新建、同内容复用与断点重试都校验规则。提交标签和说明与正式资产登记保持一致。 |
| 选集和链接 | 选集增改查删、协作权限、条目增减及排序，返回可用操作和修订。按 ID 单独定位素材 | 不依赖首页前 100 条。普通文件原有权限照常生效。复制链接不产生公开授权。 |
| `POST /batch` 与批量改名 | 明确 ID 或固定的一批查询结果、排除项、动作和预期修订。先返回影响数、命名预览与不可操作项 | 现有上限 300 项。超限用明确的批次计划，报告逐批成功与失败。撤销记录每项原目录与名称，重放前校验权限和当前值。 |
| `POST /bundles` 与整包计划 | 先解析文件夹、选集或显式选择，返回可下载文件、跳过原因、字节数、分包数和清单 | 当前每包最多 100 项且总量不超过 10 GiB。领取每包时再发短期会话票据，取包时复查。浏览器未确认落盘时只显示已发起。 |

传输过程保留摘要校验、逐片签名 PUT、失败中转、暂停、取消及续传。内容相同默认跳过，显式复用也应用禁用限制。同名异内容不能覆盖。原件完成后异步生成预览。必要时扩展现有工作队列，重试必须幂等。客户端区分输入问题、需重新登录、权限变化、目标失效、并发冲突、可重试网络故障。使用既有请求错误格式，不回显数据库、对象地址或签名细节。
