# 概率与属性：全部位置清单

> 目的：把所有"抽签/随机/属性生成"的地方集中列出来，方便把简单随机换成更高级的数学方法（分布、马尔可夫链、泊松过程等）。
> 生成时间：2026-12-02。行号以当前代码为准，改动后会漂，**用函数名搜索**最稳。

---

## 2026-12-02 实装与验收

当前源码位置见[逐文件调用索引](docs/概率调用索引.md)。下文第 0–8 节保留最初的交接思路和旧行号。原表中的 oneIn 有两种含义：直接调用 odds 时才是分母；稀有日首先经过 42% 的总开关，再在候选项之间按 1/oneIn 分配，同一项的实际发生率因此不同。

| 决策入口 | 下次抽样读取的记录 | 实际效果 |
|---|---|---|
| 一代主动开话题、私聊主动、观望触发、选择性沉默、冷场试探；二代普通冒泡、谈到她、空闲主动 | 每个会话自己的回合，一代读聊天记录并维护最近 200 条，二代读已保存的 recentMessages | 自己连发属于同一次开口。15 分钟内，私聊对方接话算正反馈，群里只认 @ 她或引用她。未回应在群内只给 0.35 倍权重。没有指向标记的旧群记录不能用于推断无人回应。 |
| 回话节奏、拍一拍与更正等反应提示、语音与自拍提示、半句表达 | 同会话的接话记录，自拍另读上次发送时间 | 聊得顺更容易接话，长停顿机会降低。语音等是提示机会，具体发言仍由模型决定。按消息或时间桶生成种子，重建相同上下文时可复现。 |
| 当日话量、回话快慢、心情、普通兴趣；日程与小屋 | 上一个活动日的快照、已排过和已完成的活动、去过的房间、实际睡眠标记 | 相邻日性格有延续，间隔越久权重越小。小屋在睡着或刚换房时停留，短期内折返同一房间的权重降低。日程沿用原本的本地日历，人物底色仍按北京时间中午换日。 |
| 采纳建议 | 疲劳、好感、当日兴趣，以及同会话、同一建议人、同类时间段过去的决定 | 采纳、改一半、拖延、拒绝重新分配权重。没有可靠来源的旧建议继续可读，同一个人的新样本从带来源的记录开始。 |
| 主动找哪个群、聊什么 | 同群记录、当前活跃度、历史发言和上次推送的话题素材 | 在原有白名单、间隔与每日额度内加权抽群，减少反复推荐同一素材。 |
| 作息、稀有日与虚拟身体 | 已记录睡眠债、醒来后困意、最近八小时内有记录的疲劳时长 | 欠觉时“容易犯困”的份额上升，“莫名来劲”的份额下降。可以熬整夜；赖床只在实际睡醒后判断。持续疲劳也会影响模拟的小毛病。 |
| 小概率事件来源 | QQ 当轮未读、身体状态、小屋的虚拟生活事件 | 群里吵架、撤回、他人发言等有外部参与的事情不能靠每日抽签写成事实。小屋自有生活事件会先抽再筛，保留没有事情可提的日子。 |

社交计算在 `src/qq-behavior-probability.js`。每次实际开口最多结算一次，样本三天权重减半、十四天退出。令 P 为正反馈权重，N 为按场合折减的无回应权重，则 e = (P − N) / (4 + P + N)。基础机会为 p 时，把其赔率乘以 exp(1.2e) 得到新概率。基础 0 和 1 保持原值。快照里的连续特征用 0.45 的活动日间隔次方混合；建议根据同时间段历史作平滑，五天权重减半。参数是角色设计值，年龄与性别没有单独的统计系数。

**隔离验证。** 基础参与概率设 20%，四轮连续接话后得到 31.1%，四轮私聊没有回应得到 12.1%。固定种子模拟两万天，在无睡眠债和高睡眠债两组中分别出现 973 和 2485 个容易犯困日，总稀有日数一致。这里测的是选择机会，最终消息量还受静默、限频、会话忙碌和模型选择影响。

**维护与上线。** `node --test scripts/test-qq-behavior-probability.mjs` 可复现六项专项测试。另跑过日程、聊天、情绪、关系、睡眠、生理和桥接回归。线上桥接需重启，当前活动日已有快照会继续使用，下一个活动日自然采用新底色。后续校准可按会话观察“发起了几次、多少次有人明确接、无人回应后多久再开口”；单看一天总发言数不足以区分限流和行为偏好。

**覆盖说明。** 接入历史反馈的入口列在上表。标识符、前端粒子或动画、技术重试抖动、纯台词和素材池仍使用各自的随机源；成人专属逻辑沿用现有实现。静态扫描的候选行包括定义与调用，数量不能直接当作行为数。当前没有线上 A/B 数据。

---

## 2026-12-03 实装与验收

这一批都是「生理/作息先算，行为再决定」，没有一处手填数值。

| 入口 | 触发条件（全是算出来的） | 结果 |
|---|---|---|
| `mealTick`（4 分钟一次） | 饭点饿 ≥ 0.40、非饭点饿 ≥ 0.62；两顿至少隔 2.5 小时，一天最多 4 顿；渴 ≥ 0.50 去喝（水/咖啡/茶） | 真改 `her-body.json` 的 hunger/thirst/sleep/tension，每样吃的效果不同 |
| 今天想吃什么（`cravingOf`） | 按活动日字符串取种子：72% 抽得到一种口味，28% 抽不到 | 抽到时吃饭 75% 优先匹配；另有 30% 概率这顿挑不出来 → 翻冰箱/泡面 |
| `napTick`（15 分钟一次） | 13:00–16:00、困 ≥ 0.55、醒着、不在做事、45% 概率、20–45 分钟 | 浅睡，恢复困意；电脑不睡 |
| `groupNapTick`（10 分钟一次） | 所有白名单群静默 ≥ 45 分钟 + 困 ≥ 0.50 + 他 15 分钟没说话；一天 ≤ 2 次、隔 3 小时 | 同上，浅睡 |
| 睡着时被叫（`sendWakePromptV2`） | 深睡：任何群消息都不唤醒。浅睡：群里非 @/非叫名/非提问/非拍一拍 → `recordWakeReplay(key, reason, 'napping')` 后直接 return | 硬拦截，不花 token；睡着期间的消息她醒来一次看到 |
| `friendDm`（20 分钟一次） | 白天 8–23 点、醒着、关系 bond = 好感 + 喜爱×1.2 ≥ 100、六小时内没聊过、从没单独说过话的不算；一天 ≤ 2 次、隔 2.5 小时；概率 p = clamp((bond−100)/80 + 0.12, 0.05, 0.5) | 过了闸才 `notifyAiInSession` 让她自己想一句发过去；没想起来就不发 |
| `screenTick`（30 秒一次） | 北京时间 00:00 / 06:00 | 往 `state/display-cmd.txt` 写 `BLK 0` / `BLK 1`，`serial-env.ps1` 一秒内转成串口命令 |
| `promptSizeTick`（10 分钟一次，9 点后当天第一次） | 当天还没记录过 | 早报一行：私聊区间 + 群区间 + 是否超阈值 |

**提示词板块化**（不是概率，但同样是"按状态给"）：唤起度 < 0.15 且五分钟内没有过程记录、亲密阶段为 0 时，亲密细节整块不展开，只留约 120 字索引；一旦有过程或阶段 ≥ 1 就全量展开。首次（完全没有时间戳）仍然全量，因为要解释规则。

**可复现命令。** `node --test scripts/test-qq-*.mjs`（460 项）。`POST /api/debug/friend-dm {dry:true}` 只看会选谁、概率多少，不发消息；`POST /api/debug/group-topic {dry:true}` 同理。`state/prompt-size.json` 里 `days[]` 是每天的早报行。

## 0. 先分清两类随机（改法完全不同）

| 类型 | 特征 | 在哪 | 该怎么改 |
|---|---|---|---|
| **A. 有种子（确定性）** | 同一天/同一人，结果固定，重启不变 | `qq-chance.js` 的 `roll*` 系列、`qq-intimacy.js` 的 `rollOutfit/rollTastes` | 换成分布/马尔可夫链，**必须保留 seed 机制**，否则她会每次刷新都变一个样 |
| **B. 无种子（一次性）** | 每次调用都不同 | 大量 `Math.random()`：延迟、出图、抽台词、意外事件 | 换成泊松过程/指数分布（更真实的"间隔"） |

搜索全部 B 类：

```powershell
Select-String -Path src\*.js -Pattern "Math\.random\(\)"
```

统计：`bridge.js` 61 处、`qq-intimacy.js` 6 处、`qq-chance.js` 2 处，其余零星。

---

## 1. 随机原语与种子（**改这里等于改全部**）

文件：`src/qq-chance.js`

| 函数 | 行 | 作用 |
|---|---|---|
| `activityDayKey(now)` | 10 | "活动日"边界：**北京时间中午 12 点换日**（不是零点） |
| `mulberry32(seed)` | 28 | 种子化 PRNG（32 位） |
| `seedOf(...parts)` | 39 | 字符串/日期 → 稳定种子（FNV-1a） |
| `randInt / randFloat` | 49 / 55 | 均匀整数 / 均匀浮点 |
| `gauss(mean, sd)` | 60 | **高斯**（Box-Muller） |
| `odds(oneIn)` | 69 | 1/N 概率 |
| `pickWeighted(items, rng)` | 74 | **按权重抽**（权重表形式） |
| `longTail({min,max,rareIn,rareMin,rareMax})` | 87 | **长尾分布**（小概率来一次大的） |

**种子的实际形态**（决定了"同一天同一个她"）：

```
mulberry32(seedOf('day',   activityDayKey(now), key))
mulberry32(seedOf('tastes', capDay, day))
mulberry32(seedOf('outfit', now.toDateString()))
```

> 想换成马尔可夫链时，把 `seedOf(...)` 的输出当"状态机 id"，用前一天的抽样结果当转移起点，就能做出**有惯性的日子**（今天累 → 明天更可能累），而不是每天独立重抽。

---

## 2. 每天抽一次的"底子"（属性层）

文件：`src/qq-chance.js`，入口在 `rollDay`。

| 属性 | 生成函数 | 行 | 当前算法 | 参数 |
|---|---|---|---|---|
| **当日总抽** | `rollDay({seed, now, bias})` | 227 | 汇总下面各项 | `bias` 可按昨日状态偏置 |
| 性致底子 `drive` | 同上 | 227 | 均匀/正态混合 | 0.1~1.6 |
| 困意 `sleepiness` | 同上 | 227 | 均匀 | 0~1 |
| 心情底色 `moodBase` | `MOOD_BASES` + `rollDay` | 351 | 加权抽 | — |
| 兴趣排行 `interests` | `rollInterests` | 147 | `pickWeighted` | 6 个维度：read/video/sex/idle/tidy/chat |
| 手感 `tastes` | `rollTastes` | 368 | 每个动作独立抽"吃不吃这套" | 传 `acts` 列表；`periodSeverity` 也从这里出 |
| 语气 `voice` | `rollVoice` | 428 | 加权 | — |
| 习惯 `habits` | `rollHabits` + `pickHabit` | 450 / 461 | 权重表 | `pool` 可注入 |
| 说话量 `reply` | `rollReply` | 616 | 正态偏置 | `chattiness` |
| 坐标轴 `axes` | `rollAxes` + `alignAxesWithDrive` | 335 / 567 | 按 drive 对齐 | — |
| 叙事 `narrative` | `alignNarrative` | 587 | 按 drive/mood/风格对齐 | — |
| **稀有日** | `rollRareDay` | 128 | `odds` | 见 `RARE_EVENTS` 94 |
| 场面小事件 | `rollSceneEvents` | 497 | `longTail` | 分早/中/晚三段 |
| 生活事件 | `rollLifeEvents` | 735 | 权重 | `LIFE_EVENTS` 706 |
| 聊天事件 | `rollChatEvents` | 749 | 权重 | `CHAT_EVENTS` 724 |
| 身体小状况 | `rollBodyTwist` | 781 | 均匀 | `BODY_TWISTS` 771 |

### 每场/每次的抽（不是每天）

| 项 | 函数 | 行 | 算法 |
|---|---|---|---|
| 今晚能来几次 `capacity` | `rollCapacity` | 261 | 由 drive + rare 决定 |
| 今晚配额 `dayQuota` | `rollNightQuota` | 273 | 同上 |
| 赖床 | `rollLieIn` | 281 | 由 sleepiness 决定 |
| 午睡 | `rollNap` | 289 | 同上 |
| 穿哪套 | `qq-intimacy.js rollOutfit` | 538 | `pickWeighted` + seed |
| 他开口要 → 答不答应 | `qq-intimacy.js:627` | 627 | **打分 + 噪声**：`score += (rng()-0.5)*0.12` |
| 意外（套破/被打断） | `qq-intimacy.js accidentText` 340/349 | 340 | `odds` + 池抽 |
| 打断 | `qq-intimacy.js interruptFor` | 1730 | 均匀 |

---

## 3. 小概率大事件（稀有日）

文件：`src/qq-chance.js`

| 表 | 行 | 内容 |
|---|---|---|
| `RARE_EVENTS` | 94 | 稀有日类型表（含 insatiable「停不下来」） |
| `rollRareDay` | 128 | 按 `odds` 抽 |
| `LIFE_EVENTS` | 706 | 生活里的小事 |
| `CHAT_EVENTS` | 724 | 聊天里的小事 |
| `BODY_TWISTS` | 771 | 身体小状况 |
| `SCENE_EVENTS` | 473 | 场面事件（早/中/晚） |
| `AFTER_MOODS` | 608 | 事后心情 |

**insatiable 日的硬参数**：`drive ≥ 1.05`、`sleepiness ≤ 0.35` —— 在 `rollDay/rollRareDay` 里。

---

## 4. 关系与社交

| 项 | 文件:行 | 算法 | 参数 |
|---|---|---|---|
| 他建议/你采纳 | `qq-agenda-adopt.js rollAdopt` 69 | 加权四选一 | 主人 70/13/11/6%；主人很累 47/13/35/5%；别人 45/16/17/21% |
| 好感度 | `state/social-v2.json` → `affinity` | 事件加减，非随机 | 0~100 |
| 印象/画像 | `qq_impression` 工具 | 无随机 | — |
| 群冒泡 / 参与群聊 | `bridge.js` 多处 `Math.random()` | 概率开关 | 搜 `coldCooldown`、`participate` |
| 唤醒触发 | `qq_set_wake_config` → `probability` | 每次消息按概率唤醒 | 0~1 |
| 等待/失望 | `qq-waiting.js waitingOf` | **确定性**（纯时间函数） | 10/30/120/480 分钟 |

---

## 5. 身体与生理（我这轮加的，**全是确定性**，没有随机）

| 项 | 文件 | 说明 |
|---|---|---|
| 周期位置 | `qq-cycle-body.js bornCycle` | 从出生时间整除推，**完全可复现** |
| 体温基线 | `cycleCurve` | 双相硬编码：36.45 / 36.6 / 36.85（第18天 36.9） |
| 经期强度 | `periodSeverity(seedNum)` | 用 `sin(x)*43758` 哈希，**伪随机但确定** |
| 生病 | `qq-bind-sex.js maybeGetSick` | 同样 sin 哈希，一天只摇一次；风险 = 经期 0.22 + 冷 0.16 + 累 0.14 |
| 久没做 | `abstinenceOf` | 纯时间函数，无随机 |
| 疼痛 0–5 | `qq-cycle-body.js painOf` | 纯算，无随机 |
| 注意力 | `qq-rhythm-body.js attentionOf` | 纯算，无随机 |
| 睡眠债 | `sleepDebtOf` + `observedSleepNights` | 纯算，无随机 |
| 房间温度 | `state/environment.json`（传感器） | 真实读数，无随机 |

> **这一层没有随机**，是刻意的——身体要可验证。你要是想让它有"偶发的身体波动"，建议加**高斯噪声**（`gauss(0, 0.02)`）而不是均匀随机。

---

## 6. 我提议的替换方法（按性价比）

> ⚠️ 本节是「改造前」的建议清单，逐条标了状态。
> ✅ = 已于 2026-12-02 实装（见开头「实装与验收」）；⬜ = 仍是待做。

| 状态 | 现在 | 换什么 | 位置 | 效果 |
|---|---|---|---|---|
| ✅ 已做 | 相邻日性格无关联 | ~~AR(1)~~ → 实际用了**指数惯性**：`0.45^间隔天数` 混合 | `continueTrait` + `priorDayWeight`（`qq-behavior-probability.js`，桥接 17237~17243 行） | 今天累 → 明天更可能累（隔 1 天 45%、2 天 20%、3 天 9%） |
| ✅ 已做 | 主动开口概率不管他回没回 | ~~logistic 回归~~ → **反馈证据 + 赔率**：`e=(P−N)/(4+P+N)`，`p×exp(1.2e)` | `conversationEvidence` / `participationChance`（桥接 14378~14379、16046、16944 行） | 连着接话更容易主动，连着没人理就少开口（实测 20% → 31.1% / 12.1%） |
| ✅ 已做 | 采纳四档硬编码 | 混合加权 + 同源历史平滑 | `rollAdopt` + 新节所述平滑 | 采纳率连续变化，不再跳档 |
| ⬜ 待做 | 稀有日 `odds(1/N)` | **泊松过程**（事件间隔指数分布） | `rollRareDay`（`qq-chance.js:128`，已先过 `rng() > 0.42` 总开关，见第 140 行） | 稀有事件会"扎堆"出现，更像真实 |
| ⬜ 待做 | 心情 `pickWeighted` | **马尔可夫链**（8 种心情的转移矩阵） | `MOOD_BASES` / `rollDay` | 生气后不会立刻开心，有过渡 |
| ⬜ 待做 | 兴趣 `pickWeighted` | **Dirichlet 分布**（6 维单纯形） | `rollInterests` | 兴趣天生有强弱组合，不是独立抽 |
| ⬜ 待做 | 性致 `uniform` | **Beta 分布**（α,β 可调） | `rollDay` | 能做出"多数日子中等、少数极端"的形状 |
| ⬜ 待做 | 生病 sin 哈希 | **风险累积模型**（暴露量 × 易感性，含恢复） | `maybeGetSick` | 有"快到生病"的预警状态 |
| 🚫 不做 | 台词池抽签 | 保留（这是文案，不需要数学） | 各处 | — |

---

## 7. 改的时候注意三条

1. **必须保留 seed**：A 类换成分布后，仍要 `mulberry32(seedOf(...))` 喂给分布采样，否则她会"刷新一次变一个人"。
2. **活动日边界是中午 12 点**（`activityDayKey`），不是零点——改日期逻辑别动它。
3. **别在提示词里报数字**：概率只影响行为，不要让她说"我今天性致 0.73"。

---

## 8. 快速定位命令

```powershell
# 所有 roll* 函数
Select-String -Path src\qq-chance.js -Pattern "^export function roll"

# 所有无种子随机（B 类）
Select-String -Path src\*.js -Pattern "Math\.random\(\)" | Group-Object Filename

# 亲密度里的概率
Select-String -Path src\qq-intimacy.js -Pattern "rng\(\)|odds\(|probRaise"

# 看某个属性的实际抽样（把 seed 换掉就能复现）
node -e "import('./src/qq-chance.js').then(m=>console.log(m.rollDay({seed:m.seedOf('day',m.activityDayKey(Date.now()),'private:2524034412')})))"
```

> `rollDay` 实际返回：`{ day, drive, sleepiness, clingy, rare, madeAt }`。
> `interests / tastes / voice / habits / axes / reply` 是**分别调用**各自 `roll*` 得到的，不在 `rollDay` 里——
> 例如 `rollTastes({seed: seedOf('tastes', capDay, day)})`、`rollInterests({seed: seedOf('interests', day, key)})`。
