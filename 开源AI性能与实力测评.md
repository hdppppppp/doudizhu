# 开源斗地主 AI：CPU 性能与牌力测评核查

核查日期：2026-12-29。目标：使用已经训练好的模型，在 CPU 服务器上兼顾牌力、推理延迟、内存与接入成本。本文整理上游公开实验和模型文件信息，未在本机运行模型，不将作者数据视为本项目实测。

## 当前建议

**优先对 HyperDou-Net v1.0 做同机 CPU 验证，以 PerfectDou 和原版 DouZero 作为对照。** 搜索增强版 HyperDou-Max 暂不进入首版候选。这个顺序代表验证优先级，最终选择取决于目标 CPU 上的完整出牌耗时和对战结果。

- HyperDou-Net 的作者同时发布了 CPU 耗时、对战成绩和可下载权重，具备进入实测的条件。[B3][B8]
- PerfectDou 有论文中同硬件对照的 CPU 数据，证据较完整；接入需要处理旧 Python 特征扩展的兼容性。[B1][B2]
- 原版 DouZero 继续作为轻量基线，便于确认更大模型带来的收益是否值得增加资源开销。[B1]

## 已找到的测评证据

| 模型 | 公开 CPU 耗时 | 对战证据 | 对本项目的意义 |
| --- | --- | --- | --- |
| 原版 DouZero | PerfectDou 论文复测约 2 ms/步；单核 Intel Xeon 2.1 GHz，包含 Python 处理与推理 | 同一论文中作为比较基线 | CPU 轻量对照。 |
| PerfectDou | 同一论文、同一 CPU 口径约 6 ms/步 | 论文 Table 2 对 DouZero 胜率 54.3%；10,000 副牌换边测试 | 同硬件下增加耗时换取牌力的证据较明确。[B1] |
| HyperDou-Net v1.0 | 作者报告约 3.82 ms/步；Ryzen 7 9800X3D、单线程、batch=1 | 作者换边测试：对 PerfectDou 54.1%（1,000 副牌）；对 DouZero-ADP 57.7%（2,000 副牌） | 现成权重且 CPU 数据较有吸引力，优先独立验证。[B3] |
| AlphaDou | 本轮未找到可与上表对齐的 CPU 单步延迟 | 论文 Table 1 随机地主规则下对 DouZero-ADP 为 59.7%，叫分规则下为 61.67% | 有牌力研究价值，但不能凭论文胜率判断 CPU 性价比。[B6] |
| FPDou | 论文强调模型较小，本轮未确认可直接复现的 CPU 延迟与公开权重入口 | 论文报告对 PerfectDou 等基线的优势 | 作为后续跟踪对象，暂不满足直接使用现成权重的确认条件。[B7] |

这些胜率的对手、权重、规则和样本量并不完全相同，不能横向比较百分比来给所有模型排总榜。只有同一个实验内部的对照能直接用于评估相应差异。

## 需要保留的判断边界

### CPU 硬件不同，耗时不能直接排名

HyperDou-Net 的现代桌面 CPU 与 PerfectDou 论文中的 Xeon 不同，因此不能根据 3.82 与 6 直接得出前者在普通云服务器上更快。公开数字主要是平均值，本轮没有取得覆盖这些模型的统一 CPU P95/P99、并发和常驻内存结果。

最终应在同一机器、相同 CPU 线程和负载限制下，对完整出牌决策计时；特征编码、候选生成或微动作循环、通信与排队都计入。

### AlphaDou 的 `best` 权重不是论文成绩的自动保证

AlphaDou README 明确把 `baselines/test` 列为 DouZero-ADP、`baselines/best` 列为 DouZero-ResNet 预训练基线。因此下载 `best` 不能直接宣称取得论文中 AlphaDou 自身的成绩。[B5]

HyperDou 测试表中的对手标签为 `AlphaDou-best`，也应按这个具体标签理解，不能直接写成已经击败 AlphaDou 论文的全部模型和规则设置。[B3][B5]

### HyperDou-Max 的 GPU 数据不作为 CPU 选型依据

作者的同机 GPU 实验中，Net 与 Max 的平均耗时分别约 6.63 与 38 ms/步；另一个 600 副牌的比较中，Max 的收益较小。这足以说明需要单独衡量搜索开销，无法证明 Max 在 CPU 上满足我们的预算。[B3]

本次优先纯网络版；GPU 数据仅用于说明不同版本的计算成本，未混入 CPU 耗时排序。

## 权重可用性与接入工作

### HyperDou-Net

已查询公开模型仓库的文件元数据：[B8]

| 项目 | 已确认值 |
| --- | --- |
| 权重文件 | `hyperdou_net_v1.0_bf16.pt` |
| 文件大小 | 23,267,045 字节，约 22.19 MiB |
| Hugging Face 仓库版本 | `df1e16ebd09de7054aa8a0fac233fa84932fc71f` |
| 文件 SHA-256 元数据 | `1d83b2e712c660ac5bacb5602fb879327f90e38f343d007ed433382817e7a672` |

这里确认的是公开文件元数据，尚未下载文件并进行本地校验。运行时还包括 PyTorch、Rust 扩展、张量和每桌状态缓存，文件大小不能代替进程内存。

官方包装可指定 `device='cpu'`，但需要编译 Rust 扩展。接口按微动作生成整手出牌，并维护座位缓存；它不是 DouZero 的整手候选估值接口。`return_first_logits` 返回首个微动作的分数，不能当成所有完整出牌的估值。[B4]

难度调节和断线恢复需要针对该接口适配；还要将状态缓存按牌局、座位和模型版本隔离。现成包装的 `reset` 接收完整牌局，因此接入时必须重新验证本人可见信息的输入边界，不能把现有包装直接视为已完成的后端接口。

### PerfectDou

仓库包含三种身份的 ONNX 模型和评估代码；特征编码依赖预编译扩展，README 要求 Python 3.7。[B2] 需要先验证目标 Linux 环境下完整特征与推理链路可运行，再评价维护成本。

若 HyperDou-Net 的 CPU 长尾、状态适配或资源成本不合适，PerfectDou 是值得继续验证的替代候选。

## CPU 环境的最终验证条件

1. **相同资源**：先以单工作进程、单推理线程建立基线，明确禁用 CUDA；然后逐级增加进程与桌数，记录完整机器配置及 CPU 限制。
2. **相同牌局**：使用相同固定牌谱、规则和换边方式，对照现有机器人、原版 DouZero 和可运行的候选模型；分别统计地主、农民及混合队友组合。无需人工采集训练数据。
3. **完整决策耗时**：分别记录预热后与冷启动、完整出牌与内部微动作、短历史与长历史的耗时；检查 20 张手牌及复杂飞机，不只测神经网络一次前向。
4. **延迟和资源**：沿用首轮 P95 ≤ 100 ms、P99 ≤ 250 ms、总截止 300 ms 的待验证预算；同时记录每进程 RSS、每桌缓存、CPU、吞吐和超时回退率。
5. **可恢复与可降级**：在模型崩溃、服务重启、历史重放、版本过期和过载下，仍能完成真人操作及正常结算；迟到决策不得覆盖新状态。
6. **牌局池另计成本**：动态发牌的模拟消耗单独统计并限制资源，避免后台筛牌挤占在线出牌 CPU。

通过这些条件后，再决定实际服务采用 HyperDou-Net、PerfectDou 或较轻的基线。本轮完成公开测评与可用性核查，尚未产生本项目的模型性能或牌力实测。

## 一手依据

- B1：PerfectDou，NeurIPS 2022 论文；Table 2 与附录 B.6：`https://proceedings.neurips.cc/paper_files/paper/2022/file/e26f31de8b13ec569bf507e6ae2cd952-Paper-Conference.pdf`
- B2：PerfectDou 官方仓库：`https://github.com/Netease-Games-AI-Lab-Guangzhou/PerfectDou`
- B3：HyperDou 作者模型卡，含对战与硬件口径：`https://huggingface.co/ysyms/HyperDou/blob/df1e16ebd09de7054aa8a0fac233fa84932fc71f/README.md`
- B4：HyperDou 推理包装：`https://github.com/ysyms/HyperDou/blob/3fb4eb91e401f375e9550fdd7de6428371aa7f7e/hyperdou/player.py`
- B5：AlphaDou 官方 README，含预训练基线说明：`https://github.com/RuBP17/AlphaDou`
- B6：AlphaDou 论文 Table 1：`https://arxiv.org/html/2407.10279v2`
- B7：FPDou 论文：`https://arxiv.org/html/2612.39450v1`
- B8：公开模型文件元数据：`https://huggingface.co/api/models/ysyms/HyperDou?blobs=true`
