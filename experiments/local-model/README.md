# Android 本机模型探索任务

目标是让 Android 上的 DeepSeek Harness 在不调用远端推理服务的情况下，读工作区文件并把结果带回对话。这里的 DeepSeek 指 DSH 任务执行器。模型在设备本地推理，不会自动切换到 DeepSeek 云端。工具、联网插件和会话标题等其他功能仍遵循用户自己的配置。测试用的只读限制不改变应用的默认授权。

## 预览包

在设置中打开「本地模型」，选择 MiniCPM5-2B，下载并启动。等到显示「运行中」，在新对话的模型选择器里选 Android Local。第一次建议只开放读权限，指定一个不含敏感信息的工作区。可先写入只包含八位随机编号的 ticket.txt，然后要求「读取当前工作区 ticket.txt，只回复文件中的八位编号，不要行号或解释」。只要模型返回行号、复述提示里的示例或反复读取，就不算严格通过。

| 参数 | 值 |
| --- | --- |
| 安装包 | dsh-mobile-apk-v0.15.0-local-001-arm64.apk |
| SHA-256 | ef3886e54c0892341560dff3a0b1525342b6d113ed28d38d13b37e1adae08eed |
| 身份 | com.dsharnessmobile.shell，versionCode 96，arm64-v8a |
| 签名证书 SHA-256 | 1dde9d980f62b715f29c20b421063f1d3d796085adf7de7e9907dd16d845bcbd |
| 快照 SHA-256 | 2f96ee804f89422e0f7c155a4c5fee19ec0f7a9bc31755b0a0a18e1d57ae44af |
| 运行时 | Android Node 24.24.0-1、DSH 0.4.0-rc.2、llama.cpp b13880，CPU，16,384 tokens，单槽 |
| 路由 | ondevice / android-local，127.0.0.1，端口 18088，每次启动时随机生成接口密钥 |

安装号高于旧测试包 71 和上游预览包 95。保留包名和原测试证书，目标是原位升级。仓库的历史调试密钥公开，证书不能单独证明来源，请另核对 APK 的 SHA-256。升级前备份，不要卸载或清数据。设备提示签名冲突时停止。降级可能受系统限制。

## 权重与网络

权重不随包分发。设置页比较 ModelScope、HF Mirror 和 Hugging Face 的 128 KiB 首段耗时，优先尝试最快的可用源。单源最多 12 个并发分段，分段不足时减少并发。收到整文件响应时可串行下载。按区间核对长度，SHA-256 通过后才替换旧文件。取消或失败不会发布半成品。未接入需要分享链接或登录的网盘。每项模型的文件名、大小和校验值见 [下载实现](../../plugins/dsh-android-linux-env/src/model-download.ts)。

| 模型 | 文件大小 | 量化文件 |
| --- | ---: | --- |
| MiniCPM5-2B | 1.56 GB | [openbmb](https://huggingface.co/openbmb/MiniCPM5-2B-GGUF) |
| LFM3-1.7B | 1.10 GB | [LiquidAI](https://huggingface.co/LiquidAI/LFM3-1.7B-GGUF) |
| Qwen3.5-2B | 1.28 GB | [unsloth](https://huggingface.co/unsloth/Qwen3.5-2B-GGUF) |
| Qwen3.5-0.8B | 0.53 GB | [unsloth](https://huggingface.co/unsloth/Qwen3.5-0.8B-GGUF) |

均为 Q4_K_M，大小按十进制换算，运行时还需预留内存。模型许可与适用限制见相应模型卡。四种模型和三个地址的组合均在云端通过 206 首段请求，不能据此推断用户网络的最快源。测速有 8.5 秒时限，慢网络可能需要重试。

## 2027-01-01 云端结果

[逐轮记录](cloud-results.json)包含合成编号、用时、工具次数、返回长度、评分和 12 次首段网络请求。一次任务要求只调用一次 read，并且最终答复仅含随机八位编号。多次读文件或返回多余文字都会失败。

| 条件 | 严格通过 | 观察 |
| --- | ---: | --- |
| MiniCPM5-2B，最终插件 | 3/3 | 115.615、7.798、7.585 秒。三次都只读一次。 |
| MiniCPM5-2B，早期别名 | 2/3 | 第三次读了六遍，答案含编号及多余说明。 |
| LFM3-1.7B，独立进程 | 0/2 | 第一次读到编号但附有其他文字，第二次 DSH 退出码为 1，后续一轮未启动。 |
| Qwen3.5-2B，带字段和示例的对照 | 0/3 | 三次都读取文件，第一次附有解释，后两次复述示例编号。这组改变了提示，不能直接用于原题排名。 |

另有一次 Qwen3.5-2B 原题复查，绝对路径读取成功，最终只返回行号。原评分器只接受相对路径，已补同一工作区绝对路径正例和跨目录反例。另一次并发试验因两个客户端共用同一实例而排除。早期 Qwen3-0.6B 三次都能取到编号，均未满足仅返回编号的要求。

以上是合成文件任务的小样本。首次耗时包含提示预填充和 DSH 启动，不含加载权重，机器同时有其他任务。未测真实设备温升、内存、推理速度、长对话及写代码的准确率。优先试 MiniCPM5-2B 的依据限于此任务。

## 云端复跑

使用 Node 24、已按锁文件构建的 Android bridge、shell-termux、linux-bootstrap 和 linux-env，以及独立安装的 DSH。将同版本 Linux llama-server 与配套动态库放到 WORK/usr/lib/dsh-llama，把校验过的 GGUF 放到 WORK/ondevice 下，文件名为 MiniCPM5-2B.gguf、LFM3-1.7B.gguf、2B.gguf 或 0.8B.gguf。一次只运行一个进程，避免共用端口。

```sh
npm install --prefix "$WORK/host" @deepseek-ai/dsh@0.4.0-rc.2
export DSH_BIN="$WORK/host/node_modules/.bin/dsh"
node --test plugins/dsh-android-linux-env/test/model-download.test.mjs
STRICT_OUTPUT=1 node experiments/local-model/cloud.mjs "$WORK" MiniCPM5-2B 3
```

cloud.mjs 使用相同的插件进程管理器，将 Android linker64 换成原生 Linux 启动，要求无密钥请求返回 401。probe.mjs 使用独立临时 HOME，关闭 Bash、标题和 DeepSeek 云端模型。每轮写入新的八位随机数，检查一次 read 的路径和 callId、实际工具结果、结束原因及全文。TAGGED_TICKET=1 是有字段名和示例的独立对照组，不应与原始任务混算。TRACE_TICKET=1 仅在合成任务中记录事件。

## 构建边界

预览包沿用 [上游 preview-3](https://github.com/kelai141/dsh-mobile-apk/releases/tag/v0.15.0-preview-3) 的已编译 Android 壳、Dex 和原生库。本分支同步的后续 Kotlin 源码不计入这个 APK。正式构建仍走仓库发布流程。实验脚本不参与普通发版，不要把上游默认工作流的产物当成本机推理包。

1. 核对原 APK 的 SHA-256 与 preview.py 相符。单独解出其 assets/snapshot.tar.xz，在空目录 ROOT 中解包。仅使用已验证的预览包和受信任的构建缓存。
2. 准备 engine-overlay 锁定的 npm 包，按仓库插件清单构建 lib，使用 cua-rc2/stage.mjs --managed --screen virtual-1 生成并编译 MANAGED 中的手机控制插件。
3. 获取 [llama.cpp Android arm64](https://github.com/ggml-org/llama.cpp/releases/download/b13880/llama-b13880-bin-android-arm64.tar.gz)，核对 SHA-256 为 7172860a4a9f2f7d5e772272e0b29af5fad69ed107e869f4c36cebf06c34dd20，解包到 BIN，保留 LICENSE。
4. 执行下列命令。用 Android build-tools 36 的 zipalign -P 16 -f 4 对齐，再用原测试证书签名。重新运行 apksigner verify --print-certs、aapt2 dump badging 和 check-snapshot-pin.py --apk 验证最终产物。

```sh
set -eo pipefail
python experiments/local-model/refresh.py "$ROOT" "$MANAGED" "$BIN"
python experiments/local-model/archive.py "$ROOT" | xz -T3 -1 > snapshot.tar.xz
node scripts/build-hard-manifest.mjs --snapshot snapshot.tar.xz --abi arm64 --out hard.json
python scripts/source-build/check-snapshot-pin.py --snapshot snapshot.tar.xz --abi arm64 --managed-cua
node scripts/check-snapshot-packages.mjs --snapshot snapshot.tar.xz
node scripts/check-snapshot-file-modes.mjs snapshot.tar.xz
node scripts/check-snapshot-secrets.mjs snapshot.tar.xz --require
python experiments/local-model/preview.py preview-3.apk snapshot.tar.xz hard.json unsigned.apk
```

## 外部插件与待验收项

2027-01-01 核对 npm 的 latest 和 next 都指向 0.4.0-rc.2，alpha 为 0.4.1-alpha.2。后者在 8K 对照中未完成任务，不能把该结果单独归因于版本。仓库目前只接受 RC 版本作为基线。

两款外部插件的最新版可用独立脚本验证。将 npm pack 生成的 dsh-plugin-subscriptions-0.11.1.tgz 与 dshmarketplace-plugin-0.3.1.tgz 放入 ARCHIVES。执行 python experiments/local-model/upstream-plugins.py "$ARCHIVES" "$WORK/host"。脚本验证包摘要，在临时目录对齐 peer 并实测市场命令、工具、路由和八种订阅提供方的挂载与卸载。未登录真实账号。市场的九个移动补丁未匹配新版，包括鉴权、分页及移动布局。订阅插件有 Android OAuth、代理及事件流处理改动，仍需逐项迁移。安装包保留市场 0.1.7 与订阅 0.9.12 的移动适配代码。

- [x] 独立云端模型、实际 DSH 只读任务、签名和快照检查。
- [ ] 在 vivo 平板和小米手机分别从旧版保留数据升级，确认原工作区、历史、设置及模型列表。
- [ ] 在真机验证横竖屏、首次下载、断网重试、撤销、后台恢复、停止与重新启动。记录首字等待、峰值内存、发热及失败样本。
- [ ] 真机断网执行只读任务，核实 Android 进程与 WebView 完整路径。验证另一 ABI 和正式发布门禁。未完成前保持预览状态。
