# 本地性能样本与量测

仅供 Folio 开发者在全新回环实验环境复现 [M0](../../docs/v1.1.1/baseline.md)。脚本不接收任意服务器、库名、素材目录或 URL。使用专属临时目录及独立随机凭据，禁止连接共享库、TOS 和真实用户。所有命令串行，样本与密钥不进入源码目录。

## 初始化

1. 选择足够空间。实测 1 万个独立媒体及代理占 6.15 GB，另留数据库、构建和 10 GiB 余量。在系统临时目录下创建只允许本人的全新普通目录，命名为 `folio-v111-` 加随机标识，下文以 `$LAB` 指代。写入标记文件 `folio-m0.scope`，仅含 M0 提交全长 `6e34c8ecda1c2310b670c8f4d1b6255b33aa7234`，无换行。新建私有子目录 `private`。不得复用其他工作目录或软链接。
2. 确认三个端口未占用。在 `$LAB/pg` 以 UTF-8、C 排序、SCRAM 认证初始化专用 PostgreSQL 16，角色 `folio_ci`，仅监听 127.0.0.1 的 55487 端口。仅向当前进程提供 `PGPASSWORD` 与不同的临时合成登录密码 `FOLIO_BENCH_PASSWORD`。不要把口令写入历史、脚本或控制台。禁用所有业务环境配置。运行前检查实例目录、监听、身份与数据库清单。运行时只允许数据库、单个 Folio API 及做上传时的单个 Folio worker 共存。
3. 从干净基线与候选源分别复制构建输入到临时目录 `base` 和 `candidate`，逐文件核验。Go 使用 GOMAXPROCS=1、-p 1、CGO_ENABLED=0。按 Makefile 构建本机版本，产物为临时根下的 `folio-base` 或 `folio-candidate`（Windows 加 .exe）和各自的 `web/dist`。前端使用锁文件、生产构建，限制并行度。系统命令需要 psql、ffmpeg、Python 3、Pillow、requests。基线版本见报告。
4. 在仓库根执行下列命令。只需要部分档位时选取相应子集。造数脚本按 100 项一批生成，已有批次不覆盖。完整生成后用 verify 逐个核对原件 SHA-256、大小和变体大小。每个档位都新建独立库，拒绝清空或覆盖已有库。库内只使用 folio_dev，建立前先运行当前 Folio 的 migrate 和 bootstrap。

```bash
python3 -B scripts/perf/fixtures.py "$LAB" 10000
python3 -B scripts/perf/fixtures.py "$LAB" 10000 --verify
python3 -B scripts/perf/lab.py "$LAB" base create flat1000 tree1000 media1000 flat10000 tree10000 media10000 flat50000 flat100000 batch10000
python3 -B scripts/perf/lab.py "$LAB" base verify flat10000
python3 -B scripts/perf/upload_samples.py "$LAB"
```

## 分开运行

- 每次只对一个档位运行本机 API。先确认配置中的数据库、Schema、工作路径、前端目录、无云端配置和绑定端口，再用 `serve -config` 读取私有配置 `$LAB/private/base-flat10000.json` 等。确认监听进程来自本次构建。基线用 18771，候选用 18772。样本对照均为独立配置、同批只读原件。切换前先注销并停当前服务。
- 接口执行 `python3 -B scripts/perf/http_probe.py "$LAB" base flat10000 --count 20 --walk`。walk 是额外的旧版逐页对照。每种请求一次预热，按独立清单核对后记录请求到读完响应的时间、载荷及另计的客户端解析时间。用 `--label` 区分复测。单独执行 `python3 -B scripts/perf/plans.py "$LAB" flat1000 flat10000 tree10000 media10000 flat50000 flat100000` 在本轮合成库提取只读执行计划。只保留耗时、块、节点类型、表名、行数、循环与排序。检查异常后再继续。
- 浏览器只使用指定 Chrome 扩展。在临时构建副本的 index.html 末尾、body 结束前加入 `<meta name="folio-lab" content="read-only"><script src="/folio/lab-observe.js"></script>`，复制 `observe.js` 为该副本中的 lab-observe.js。右上角展开显示数值。它仅在这两个回环端口、带标记页面上工作。按[计时路径](../../docs/v1.1.1/performance.md)复测。使用模拟成员 bench2，批传用 bench4，按测试需要手动选定入口。计时和诊断分轮，禁止在真实构建或正常登录页加载探针。
- 单独的诊断页在相同副本追加 `retention.js` 的同源 script，记录弱引用，不据此单独认定泄漏。上传页改为追加 `transfers.js`，测 File 和对象地址。只在 batch10000 档位启动同一配置的 Folio worker，经文件选择器输入 batch 下的 500 个文件到「接收目录」，保留原名，完成后执行 `python3 -B scripts/perf/events.py "$LAB" base verify`。随后替换末尾参数，依次用 five、seven 作为第二个会话的真实提交，再核对 verify。该档有意新增，不能重复调用 create 或当作空档复用。
- 候选命令中的 base 换成 candidate。实验后先退出临时网页、还原标签页网络及视口、关闭自建页，再停专属 worker 和 API，核对样本与会话。核实集群绝对路径、回环与身份后只关闭本次实例。仅清理经核实的专用临时目录。不要保存私有配置、浏览器数据、请求明细或媒体。

## 混合运行诊断

只在隔离浏览器样本给上述弱引用页另加同源脚本 resources.js，生成 run.html。表头「资源」记录进入工作区、实际点击、搜索输入、已呈现扫片、媒体就绪、已访问不同序号、任务和可用释放计数。仅计文件名含合成前缀 HYB- 和六位序号的条目，至少三成可见高度、图片已解码或真实类型可见。用位图去重，切账号仍只累计同一页面中的独立序号。计数不含原始名字或会话。对象地址计创建和撤销调用，Worker 计创建和 terminate，fetch 未结只计到响应头。媒体就绪事件与实际打开、播放次数分列。时间线、网络和图形内存有各自限制。仅作诊断，不能加入普通版或正式计时页面。

固定流程按[短循环和长跑](../../docs/v1.1.1/performance.md)执行。每轮在相同目录空闲超过 150 秒再采样，不强制回收。指定 Chrome 的性能计数先读，最后再分开做离屏树诊断。诊断本身能改变回收时机，不允许用事后值覆盖空闲样本。临时构建也可在 useWorkspaceSession 中读取当前 MediaPool.inspect 和对应工作区查询页重量，仅把数字显示在本地面板中，关闭后不保存。

## 本次补充量测

- 参考 [M5 回归](../../docs/v1.1.1/delivery.md)。生产构建副本只在临时目录添加计时脚本。在页面标记 folio-lab 之前加入 `<meta name="folio-detail">` 可分开记录首屏全量就绪、标签点击、选择详情、视频帧回调、退出时的 DOM 和绘制边界，以及滚动逐帧值。若另加 `<meta name="folio-phases">`，读取时汇总同源文档、脚本、样式、鉴权、目录、列表和图片资源时序。不要记录完整 URL 或鉴权信息。
- 计时在应用页内完成，控制端只读页面已展示的数值。焦点模拟可使被遮挡的标签仍显示为可见，因此需保留每次操作的实际帧间隔、观察期间的中断与迟到样本。若使用静态对照页或重新测量，另行列出，不能用正常值覆盖受扰值。
- flow、retry、repeat、normal、final、review 各对应一套独立的 10000 份写入样本。compat1000 为单独兼容性副本。批传校验时通过 events.py 的 --profile 显式传完整名称。flow10000 有计划内的改名、移动及回收，不适用未修改数据的普通校验。禁止使用已写入的库作为下一轮空白副本。
- 时段计数只随实际交互和页面采样更新，不做定时模拟。用户明确取消本轮 8 小时长稳，只执行短期回收检查，未在预留长稳样本上启动该流程。
