# Folio · 界面来源与差异

本次只改良现有浏览路径。[产品地图](../flow.html#s00) → [38 项产品要求](../product.md) → [交互分支](../interactions.md) → [验收断言](../acceptance.md)。图稿与演示服从最新用户决定及本版行为约定。外观按双主题主稿、V1.1 相关场景和既有组件依次核对。

## 范围与层次

| ID | 对象或状态 | 用户问题、操作与去向 | 现有锚点 · 6e34c8e | 本版要求 |
|---|---|---|---|---|
| P-001 | 浏览范围 | 哪条是我要的？先看封面和名称，点击读详情，双击进入快速预览。范围、焦点和选择在返回时保留 | [Gallery](../../../web/src/Gallery.tsx#L156)、[useWorkspace](../../../web/src/Workspace.tsx#L91)、[ResultsBar](../../../web/src/Search.tsx#L194) | A01–A08、B01、B04、B05、D01–D03、E01–E05 |
| M-001 | 快速预览 | 这段能用吗？先看画面和时间，再播放、切换或返回。保留预览前选区 | [Viewer](../../../web/src/Viewer.tsx#L212)、[reveal](../../../web/src/Workspace.tsx#L591)、[route](../../../web/src/links.ts#L3) | B02、C02、C03、D04–D09 |
| M-002 | 上传任务 | 哪些仍需处理？按任务状态重试或返回，不能丢本人草稿。沿用已有入口，样稿不创建任务 | [Progress](../../../web/src/Transfers.tsx#L154)、[closeSession](../../../web/src/transfer.ts#L341) | B06、B07、C04–C07 |
| C-001 | 全名浮层 | 键盘聚焦或停在截断文字，读完离开，详情是触控替代 | [旧整卡 title](../../../web/src/Gallery.tsx#L549)、[图标按钮](../../../web/src/ui.tsx#L31) | D01–D03 |
| C-002 | 新素材提示 | 查看当前范围新增，点击才接纳。回到原排序的结果 | [列表数据源](../../../web/src/Workspace.tsx#L249)、[切范围](../../../web/src/Workspace.tsx#L393) | E01–E05 |
| C-003 | 时间与扫片 | 横移、停在目标、双击接续。显式时间链接意图保持 | [scrub](../../../web/src/Gallery.tsx#L66)、[Media](../../../web/src/Media.tsx#L5) | C02、D04–D06 |
| C-004 | 图像容器 | 占位、已有图、有效清晰图，不改框尺寸 | [FileThumb](../../../web/src/ui.tsx#L223)、[Picture](../../../web/src/Viewer.tsx#L29) | A01–A07、D08 |
| C-005 | 反馈和恢复 | 当前区域内说明问题，允许的动作一次只处理一处 | [msg](../../../web/src/Gallery.tsx#L343)、[Missing](../../../web/src/Viewer.tsx#L101) | D10、B07、E05 |
| C-006 | 选择与锚点 | 选中、高亮、多选固定、恢复。通过详情与操作栏继续 | [selectAll](../../../web/src/Workspace.tsx#L302)、[landing](../../../web/src/Gallery.tsx#L249) | B03、D07、D09、E03 |
| X-001 | 空目录 | 确认无子目录和直属项后提供上传入口 | [msg](../../../web/src/Gallery.tsx#L343) | D10 |
| X-002 | 无结果 | 清除条件留在当前范围，或显式切全库 | [ResultsBar](../../../web/src/Search.tsx#L194) | B05、D10 |
| X-003 | 载入失败或断线 | 保留合法视图与输入，重试后重新核验 | [response](../../../web/src/model.ts#L307) | A08、D10 |
| X-004 | 预览失败 | 区分原件状态与预览，单项重试 | [retryPreview](../../../internal/folio/metadata.go#L65) | B07、D10 |
| X-005 | 不可用 | 清除失效内容，回到安全位置 | [follow](../../../web/src/Workspace.tsx#L611) | B02、E05 |
| X-006 | 禁止使用 | 有限预览和原因，不展示越权原件动作 | [view](../../../internal/folio/delivery.go#L72) | A08、E05 |

## 来源取舍

- [浅色](../../design/references/main/visualTargets.light.png)与[深色](../../design/references/main/visualTargets.dark.png)决定留白、蓝色选中和角标。原型图中的人物、版本和示例数量不进入产品。
- [V1.1 搜索](../../v1.1/design/06-search.light.png)提供浮层间距，[预览](../../design/references/screens/scenes.video.png)提供媒体层次，[异常](../../design/references/screens/lastRound.states.png)提供空与重试布局。用户提供的黑色文件名框只用来定位问题，不纳入交付文件。
- 原生整卡提示改为主题化的文字区提示。画面上的播放时长保留深底。扫片临时意图须区分原播放器「显式时间会尝试播放」的语义。
- 范围、数量、是否受限、媒体时间属于可见只读信息。排序、筛选、选择与预览由用户控制。哈希、凭据、查询代次和缓存预算只在内部使用。登录、管理、规则、选集编辑、上传处理与下载沿用既有流程，纳入回归，不另画完整产品。

## 图稿索引

Total planned prototype images: 10

- Common component boards: 2 images
- Page prototype images: 4 images
- State / exception images: 4 images
- Optional / deferred images: 0 images

[逐稿来源与目标路径](folio-ui-generation-manifest.md)记录两种模式、依赖、状态与采用情况。控件边界和安全恢复以[页面信息](../flow.html#s16)与[例外状态](../flow.html#s15)为准。

## 可点样稿对应关系

对应 [模块入口](prototype/index.html)、[同源单文件入口](index.html)和[维护方法](prototype/README.md)。源文件位于交接包内部。每个场景都标有产品要求和验收编号，表示需要核对的设计意图。样稿只实现下表列出的可见交互。

| 场景与稿号 | 视图及控制 | 状态与动作源 | 要在真实产品复测的部分 |
|---|---|---|---|
| [完整名称](index.html#names) · C01 | P-001、C-001、C-006 | [requestTip](prototype/src/ui.js#L75)、[fitNames](prototype/src/ui.js#L174)、[浮层](prototype/src/style.css#L447) | 样稿使用两条预设缩写。正式版实测文本宽度、字素边界、列表与被回收的锚点 |
| [有新素材](index.html#incoming) · P02 | P-001、C-002、C-006 | [change](prototype/src/story.js#L81)、[renderNotice](prototype/src/ui.js#L267)、[selection](prototype/src/ui.js#L186) | 样稿以固定批次和 ID 工作。真实鉴权、修订、异步接纳、全选令牌、范围排序与多端重连另验 |
| [视频扫片](index.html#scrub) · P03 | P-001 → M-001 → P-001、C-003 | [startScrub](prototype/src/ui.js#L120)、[addTile](prototype/src/ui.js#L203)、[openView](prototype/src/ui.js#L416)、[closeView](prototype/src/ui.js#L485) | 单一静音教学短片。正式版另测有声、长片、解码、跨页返回、显式时间与失权 |
| [图片加载](index.html#images) · S04 | C-004 | [阶段](prototype/src/story.js#L56)、[render](prototype/src/ui.js#L328)、[网格](prototype/src/style.css#L301) | 样稿手动演示画面变化，实际网络请求、档位、相邻预读、缓存与释放均由 M1/M3 测量 |
| [异常恢复](index.html#recovery) · S05 | C-005、X-001–X-006 | [六种原因](prototype/src/story.js#L21)、[恢复动作](prototype/src/ui.js#L328)、[提示样式](prototype/src/style.css#L494) | 按钮回到示例集。真实错误码、权限过滤、失败重试与旧会话失效需在独立环境验证 |

- 默认 P-001。预览 M-001 承接键盘、鼠标、触屏与返回。M-002 保留原有正式入口，按 J07 回归。快捷键、焦点和清理见 [viewer.oncancel](prototype/src/ui.js#L514) 与 [scroll / pagehide](prototype/src/ui.js#L548)。断点见 [窄屏布局](prototype/src/style.css#L670)。
- [视觉参数](folio-design-tokens.json) 与 [组件表](folio-component-spec.json) 给出目标语义，属性名只用于沟通。真实组件与服务契约仍以[工程文档](../architecture.md)和开发时的实现记录为准。
- [画板源](prototype/scripts/plates.cjs)根据[清单](manifest.json)读取同一份合成标题、失败文案、主稿路径与教学图。P03 的画面是时点示意，实际扫片使用六秒视频。演示与图稿均不载入主应用。

### 样稿外观的复核位置

| 对照项 | 精确代码范围 | 复核内容 |
|---|---|---|
| C01 | `prototype/src/ui.js:70-98`、`prototype/src/style.css:438-463` | 完整名称的锚点、可用宽度、行高与主次关系 |
| P02 | `prototype/src/ui.js:267-285`、`prototype/src/style.css:268-300` | 胶囊浮层、文字对比与独立占位 |
| P03 | `prototype/src/ui.js:120-173`、`prototype/src/style.css:383-423` | 画面交接、双时间与进度线 |
| S04 | `prototype/src/story.js:54-77`、`prototype/src/style.css:301-335` | 网格尺寸、选区与焦点 |
| S05 | `prototype/src/story.js:21-28`、`prototype/src/style.css:494-541` | 图标、主操作和受限状态 |
