# Folio · 候选稿清单

以[范围](../product.md)、[交互](../interactions.md)、[流程](../flow.html)与[来源映射](folio-ui-source-map.md)为依据。用户已选沿用 Folio。基线为 1586 × 992 浅深主稿，场景稿补充控件。应用源码只说明现状。旧截图里的文件名原生提示属于待纠正现象。示例使用仓库内的教学海岸素材，绘制控件和示意画板，不嵌整页截图。

Total planned prototype images: 10

- C Common component boards: 2
- P Page prototype images: 4
- S State / exception images: 4
- Deferred / out of scope: 0

每组一浅一深，L 为浅、D 为深。先校对 C01 的字体、控件与文字层，再依次出 P02、P03、S04 和 S05。逐行复核来源、状态与输出名后绘制。候选存入 `ui-generation/generated/`，用户明确确认后才可按新记录晋升到 `ui-generation/confirmed/`，已采用稿以 _LOCKED 标识。历史候选保留。无新品牌设计、Figma 文件或生产图片需求。

| 状态 | 稿号 | 场景及要求 | 源码与控件 | 参考图 | 必须表达 | 依赖 | 候选路径 | 采用状态与目标路径 |
|---|---|---|---|---|---|---|---|---|
| [generated v01] | C01L | 完整名称 · D01 D02 D03 | [Gallery.tsx](../../../web/src/Gallery.tsx) · C-001 | [主稿](../../design/references/main/visualTargets.light.png) · [场景](../../v1.1/design/06-search.light.png) | 文字截断、双区悬停、单行与双行提示、键盘焦点 | 无 | [查看](ui-generation/generated/C01-names.light_v01.png) | 待用户确认 · `ui-generation/confirmed/C01-names.light_v01_LOCKED.png` |
| [generated v01] | C01D | 完整名称 · D01 D02 D03 | [Gallery.tsx](../../../web/src/Gallery.tsx) · C-001 | [主稿](../../design/references/main/visualTargets.dark.png) · [场景](../../v1.1/design/06-search.dark.png) | 文字截断、双区悬停、单行与双行提示、键盘焦点 | 无 | [查看](ui-generation/generated/C01-names.dark_v01.png) | 待用户确认 · `ui-generation/confirmed/C01-names.dark_v01_LOCKED.png` |
| [generated v01] | P02L | 有新素材 · E01 E02 E03 E04 E05 B03 | [Workspace.tsx](../../../web/src/Workspace.tsx) · C-002、C-006 | [主稿](../../design/references/main/visualTargets.light.png) · [场景](../../v1.1/design/06-search.light.png) | 12 份合并、选区保持、点击后接纳、失败重试 | C01 | [查看](ui-generation/generated/P02-incoming.light_v01.png) | 待用户确认 · `ui-generation/confirmed/P02-incoming.light_v01_LOCKED.png` |
| [generated v01] | P02D | 有新素材 · E01 E02 E03 E04 E05 B03 | [Workspace.tsx](../../../web/src/Workspace.tsx) · C-002、C-006 | [主稿](../../design/references/main/visualTargets.dark.png) · [场景](../../v1.1/design/06-search.dark.png) | 12 份合并、选区保持、点击后接纳、失败重试 | C01 | [查看](ui-generation/generated/P02-incoming.dark_v01.png) | 待用户确认 · `ui-generation/confirmed/P02-incoming.dark_v01_LOCKED.png` |
| [generated v01] | P03L | 扫片接续 · D04 D05 D06 D09 C02 | [Media.tsx](../../../web/src/Media.tsx) · C-003、M-001 | [主稿](../../design/references/main/visualTargets.light.png) · [场景](../../design/references/screens/scenes.video.png) | 封面、扫至 3 秒、放大后暂停、返回 | C01 | [查看](ui-generation/generated/P03-scrub.light_v01.png) | 待用户确认 · `ui-generation/confirmed/P03-scrub.light_v01_LOCKED.png` |
| [generated v01] | P03D | 扫片接续 · D04 D05 D06 D09 C02 | [Media.tsx](../../../web/src/Media.tsx) · C-003、M-001 | [主稿](../../design/references/main/visualTargets.dark.png) · [场景](../../design/references/screens/scenes.video.png) | 封面、扫至 3 秒、放大后暂停、返回 | C01 | [查看](ui-generation/generated/P03-scrub.dark_v01.png) | 待用户确认 · `ui-generation/confirmed/P03-scrub.dark_v01_LOCKED.png` |
| [generated v01] | S04L | 逐步清晰 · A01 A02 A03 A04 A05 A07 D08 | [ui.tsx](../../../web/src/ui.tsx) · C-004 | [主稿](../../design/references/main/visualTargets.light.png) · [场景](../../design/references/screens/lastRound.states.png) | 同尺寸占位、已有预览、清晰图、缓存命中 | C01 | [查看](ui-generation/generated/S04-images.light_v01.png) | 待用户确认 · `ui-generation/confirmed/S04-images.light_v01_LOCKED.png` |
| [generated v01] | S04D | 逐步清晰 · A01 A02 A03 A04 A05 A07 D08 | [ui.tsx](../../../web/src/ui.tsx) · C-004 | [主稿](../../design/references/main/visualTargets.dark.png) · [场景](../../design/references/screens/lastRound.states.png) | 同尺寸占位、已有预览、清晰图、缓存命中 | C01 | [查看](ui-generation/generated/S04-images.dark_v01.png) | 待用户确认 · `ui-generation/confirmed/S04-images.dark_v01_LOCKED.png` |
| [generated v01] | S05L | 异常与恢复 · D10 E05 A08 B07 | [Viewer.tsx](../../../web/src/Viewer.tsx) · C-005、X-001–X-006 | [主稿](../../design/references/main/visualTargets.light.png) · [场景](../../design/references/screens/lastRound.states.png) | 空、无结果、离线、预览失败、不可用、禁止使用 | C01 | [查看](ui-generation/generated/S05-recovery.light_v01.png) | 待用户确认 · `ui-generation/confirmed/S05-recovery.light_v01_LOCKED.png` |
| [generated v01] | S05D | 异常与恢复 · D10 E05 A08 B07 | [Viewer.tsx](../../../web/src/Viewer.tsx) · C-005、X-001–X-006 | [主稿](../../design/references/main/visualTargets.dark.png) · [场景](../../design/references/screens/lastRound.states.png) | 空、无结果、离线、预览失败、不可用、禁止使用 | C01 | [查看](ui-generation/generated/S05-recovery.dark_v01.png) | 待用户确认 · `ui-generation/confirmed/S05-recovery.dark_v01_LOCKED.png` |

图号只为交接索引。整页参考以既有主稿为准，本轮画板展示局部控件在不同状态下的关系。两组页面图中只呈现与本次动作有关的区域。图内注释、序号和演示切换不进入正式界面。清单与像素校验见 `manifest.json`。
