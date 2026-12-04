/**
 * 她的作息：几点睡、几点起，由她的身体和今天发生的事决定 —— 然后交给她自己定。
 *
 * 这个模块只算"顺着身体的答案"，不下命令：
 *   · 输出的是倾向 + 理由，不是"你必须 23:20 睡"。
 *   · 她可以顺着，也可以反着（熬夜看番、正看到一半、还想再来一次）。
 *   · 反着会有代价，代价不在这里写，在明天（欠觉 → 困 → 白天没精神）。
 *
 * 为什么用北京时间而不是机器时间：机器在别处（时区可能不是 +8），
 * 她的作息必须锚在 Asia/Shanghai，否则"十一点睡"会变成"十二点睡"。
 */

const DAY_MS = 86_400_000;

// ── 北京时间 ─────────────────────────────────────────────────────────────
/** 现在北京几点（含小数分钟），不依赖机器时区 */
export function shanghaiNow(now = Date.now()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hour12: false
  });
  const p = {};
  for (const x of fmt.formatToParts(new Date(now))) p[x.type] = x.value;
  const y = Number(p.year);
  const mo = Number(p.month);
  const d = Number(p.day);
  const hh = Number(p.hour === '24' ? '0' : p.hour);
  const mm = Number(p.minute);
  const ss = Number(p.second === '60' ? '0' : p.second);
  return {
    y, mo, d, hh, mm, ss,
    hour: hh + mm / 60,
    // 北京这个钟点对应的绝对时间（用来做时间加减，绕开机器时区）
    base: Date.UTC(y, mo - 1, d, hh - 8, mm, ss),
    weekday: new Date(Date.UTC(y, mo - 1, d)).getUTCDay() // 0=周日
  };
}

/** 北京时间某个绝对时刻 + 分钟 */
export function minusMinutes(now, minutes) { return now - Number(minutes) * 60_000; }
export function addMinutes(now, minutes) { return now + Number(minutes) * 60_000; }

const pad2 = (n) => String(n).padStart(2, '0');
/** 某个绝对时刻在北京是几点几分 */
export function bjClock(t) {
  const s = shanghaiNow(t);
  return `${pad2(s.hh)}:${pad2(s.mm)}`;
}

/** 北京时间的"今天 HH:MM" → 绝对时间（minuteOfDay 可以是小数） */
export function bjAt(now, dayOffset, minuteOfDay) {
  const s = shanghaiNow(now);
  const totalMin = Math.round(Number(minuteOfDay) || 0);
  const hh = Math.floor(totalMin / 60) % 24;
  const mm = totalMin % 60;
  const dayShift = Math.floor(totalMin / 1440);
  return Date.UTC(s.y, s.mo - 1, s.d + dayOffset + dayShift, hh - 8, mm, 0);
}

const hhmmOfMinute = (m) => {
  const t = ((Math.round(m) % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(t / 60))}:${pad2(t % 60)}`;
};

// ── 默认值 ───────────────────────────────────────────────────────────────
export function rhythmDefaults(conf) {
  const c = conf?.socialV2?.rhythm ?? {};
  const n = (v, d) => (Number.isFinite(Number(v)) ? Number(v) : d);
  return {
    // 平日/周末的底子（分钟，从 0 点算；23:00 = 1380）
    bedWeekday: n(c.bedWeekday, 23 * 60),
    bedWeekend: n(c.bedWeekend, 24 * 60 + 20),   // 周六/周五夜熬一点（00:20）
    // 睡够多久（小时）
    sleepH: n(c.sleepH, 7.6),
    sleepMinH: n(c.sleepMinH, 6),
    sleepMaxH: n(c.sleepMaxH, 9.6),
    // 允许她定的范围（醒来时间，分钟）
    wakeFrom: n(c.wakeFrom, 5 * 60),        // 05:00
    wakeTo: n(c.wakeTo, 11 * 60 + 30),      // 11:30
    // 睡前多久不能定（留一点缓冲）
    minLeadMin: n(c.minLeadMin, 15)
  };
}

// ── 核心：顺着身体的答案 ─────────────────────────────────────────────────
/**
 * 返回今晚该几点睡、明早几点起，以及每一条"为什么"。
 * 所有输入都可以缺省：缺什么就当今天没有那件事。
 */
export function nightRhythmOf({
  now = Date.now(),
  drive = 0.8,            // 今天的性致底子（day roll 的 d.drive）
  sleepiness = 0.35,      // 今天的困劲儿（0-1）
  tolerance = 0,          // 长期忍受度（做多了更容易晚睡也更容易要）
  libido = 0,             // 现在被点着几分（0-1，ignite 出来的）
  todaySessions = 0,      // 今天做了几场
  fatigue = 0,            // 身上有多乏（0-1）
  stimUntil = 0,          // 提神效果到几点（绝对时间）
  stimName = '',
  cycle = null,           // cycleOf() 的结果
  mood = '',
  topInterest = '',       // 今天最想干的（INTEREST_KEYS 之一）
  tomorrowEarly = [],     // 明天上午的事 [{at:10, what:'…'}]
  lateTonight = [],       // 今晚还没做完的事 [{at:22, what:'…'}]
  conf = {}
} = {}) {
  const c = rhythmDefaults(conf);
  const s = shanghaiNow(now);
  const reasons = [];
  // 周五/周六夜（0=周日）算"明天不用早起"的那种夜
  const weekendNight = s.weekday === 5 || s.weekday === 6;
  let bedMin = weekendNight ? c.bedWeekend : c.bedWeekday;
  if (weekendNight) reasons.push('周末夜，本来就可以晚一点');

  const bump = (mins, why) => {
    if (!mins) return;
    bedMin += mins;
    reasons.push(`${why} ${mins > 0 ? '+' : '−'}${Math.abs(Math.round(mins))} 分钟`);
  };
  let hours = c.sleepH;
  const addHours = (h, why) => {
    if (!h) return;
    hours += h;
    reasons.push(`${why} 多睡 ${Math.round(h * 60)} 分钟`);
  };

  // ① 今天做过几次：身体是散的就早睡；但常年做多了会越来越难满足（想更晚）
  const n = Math.max(0, Number(todaySessions) || 0);
  if (n === 1) bump(-15, '今天做过一场，身上有点乏');
  else if (n === 2) bump(-30, '今天两场，腰是酸的');
  else if (n >= 3) { bump(-50, `今天 ${n} 场，人是散的`); addHours(0.5, '做得太多，要补回来'); }

  // ② 身上乏（睡眠意愿之外的硬疲）
  const f = Math.max(0, Math.min(1, Number(fatigue) || 0));
  if (f >= 0.75) bump(-45, '乏透了');
  else if (f >= 0.5) bump(-30, '身上乏');
  else if (f >= 0.3) bump(-12, '有点乏');

  // ③ 长期忍受度：做多了的人更难"就睡"，会想再要一会儿
  const tol = Math.max(0, Math.min(1, Number(tolerance) || 0));
  if (tol >= 0.5) { bump(20, '已经不是新手了，简单的东西不够劲，会想多磨一会儿'); addHours(0.3, '折腾到比较晚'); }
  else if (tol >= 0.25) bump(8, '慢慢摸着门道，睡前会有点想');

  // ④ 现在正被点着（刷到/s看了 / 自己吃药 / 自己在弄）：这时候躺不下去
  const lib = Math.max(0, Math.min(1, Number(libido) || 0));
  if (lib >= 0.8) bump(55, '现在正烧着，躺下去也睡不着');
  else if (lib >= 0.5) bump(30, '有点燥，一时半会儿静不下来');
  else if (lib >= 0.25) bump(12, '心里有点痒');

  // ⑤ 今天的性致底子高（insatiable 那种日子）：停不下来
  const dr = Number(drive) || 0.8;
  if (dr >= 1.3) bump(35, '今天是停不下来那种日子');
  else if (dr >= 1.05) bump(18, '今天性致偏高');

  // ⑥ 提神的东西：咖啡/浓茶还在劲儿上，就是睡不着
  const su = Number(stimUntil) || 0;
  if (su > now) {
    const left = Math.round((su - now) / 60_000);
    const need = s.hour * 60 + left + 30;
    if (need > bedMin) {
      const why = `${stimName || '提神的东西'}还在劲儿上，还剩约 ${left} 分钟`;
      bedMin = need;
      reasons.push(`${why} → 最早也要 ${hhmmOfMinute(need)}`);
    }
  }

  // ⑦ 那几天：来之前敏感、晚睡；来的时候难受、早睡多睡
  if (cycle?.active) {
    if (cycle.phase === 'peak') bump(15, '这几天身体敏感，容易燥');
    else if (cycle.phase === 'low') { bump(-25, '这几天腰沉肚子坠'); addHours(0.6, '难受的时候'); }
  }

  // ⑧ 心情：难过会翻来覆去；开心聊得停不下来
  const m = String(mood || '');
  if (/难过|委屈|害怕/.test(m)) bump(15, '心里不好受，躺下会翻');
  else if (/开心|得意/.test(m)) bump(15, '今天高兴，话还没说完');
  else if (/疲惫|累/.test(m)) bump(-15, '情绪也累了');

  // ⑨ 今天最想干的那件事：正做到一半就不会想睡
  if (topInterest === 'sex') bump(20, '今天最想的就是那种事');
  else if (topInterest === 'read') bump(15, '书正看到一半');
  else if (topInterest === 'video') bump(15, '视频正刷到有意思的地方');
  else if (topInterest === 'idle') bump(5, '今天就想发呆');

  // ⑩ 困劲儿：越困越早躺下
  const sl = Math.max(0, Math.min(1, Number(sleepiness) || 0));
  if (sl >= 0.7) bump(-30, '今天特别困');
  else if (sl >= 0.5) bump(-15, '今天有点困');

  // ⑩½ 今晚日程里还有没做完的事（她自己的打算）：手上这事没完，躺不下去
  const late = (Array.isArray(lateTonight) ? lateTonight : [])
    .filter((x) => x && Number(x.at) >= 20)
    .sort((a, b) => Number(a.at) - Number(b.at))[0];
  if (late) bump(25, `今晚还有没做完的（${hhmmOfMinute(Number(late.at) * 60)} ${late.what || '那件事'}）`);

  // ⑪ 明天上午有事：必须早起，睡不够也得起来（所以反而要早睡）
  const early = (Array.isArray(tomorrowEarly) ? tomorrowEarly : [])
    .filter((x) => x && Number(x.at) >= 0 && Number(x.at) <= 11)
    .sort((a, b) => Number(a.at) - Number(b.at))[0];
  let mustWakeMin = 0;
  if (early) {
    const atMin = Number(early.at) * 60;
    mustWakeMin = Math.max(c.wakeFrom, atMin - 60);
    // 要早起 → 往前推，睡够那几小时（跨过 0 点时要当成 24:xx，不能当成 00:xx）
    let needBed = mustWakeMin - hours * 60;
    if (needBed < 12 * 60) needBed += 1440;
    if (needBed < bedMin) {
      reasons.push(`明天 ${hhmmOfMinute(atMin)} 有事（${early.what || '要早起'}）→ 得 ${hhmmOfMinute(mustWakeMin)} 起，所以要早点睡`);
      bedMin = needBed;
    } else {
      reasons.push(`明天 ${hhmmOfMinute(atMin)} 有事（${early.what || '要早起'}），${hhmmOfMinute(mustWakeMin)} 起`);
    }
  }

  // ── 收敛 ────────────────────────────────────────────────────────────────
  // 睡下去不可能早过 21:30，也不该拖到凌晨 3 点后（那不是作息，那是熬穿了）
  bedMin = Math.max(21 * 60 + 30, Math.min(27 * 60, bedMin));
  hours = Math.max(c.sleepMinH, Math.min(c.sleepMaxH, hours));

  // 她不能定到一个已经过去的时间：至少留 minLead
  const nowMin = s.hour * 60;
  let dayOffset = 0;
  if (bedMin <= nowMin + c.minLeadMin) {
    dayOffset = 1;
    reasons.push('这个点已经过了（或者太近），只能算明天');
  }
  const bedAt = bjAt(now, dayOffset, bedMin);
  let wakeAt = bedAt + hours * 3_600_000;

  // 醒来时间要落在允许区间（她定到下午就是熬穿了）
  const wm = shanghaiNow(wakeAt).hour * 60;
  if (wm < c.wakeFrom || wm > c.wakeTo) {
    const target = wm > c.wakeTo ? c.wakeTo : c.wakeFrom;
    const bedSh = shanghaiNow(bedAt);
    const off = target > bedSh.hour * 60 ? 0 : 1;
    let cand = bjAt(bedAt, off, target);
    // 不许把"睡够"砍掉：区间挪过去之后仍然至少睡 sleepMinH
    if (cand < bedAt + c.sleepMinH * 3_600_000) cand = bedAt + c.sleepMinH * 3_600_000;
    wakeAt = cand;
  }

  const realHours = (wakeAt - bedAt) / 3_600_000;
  return {
    bedAt,
    wakeAt,
    hours: Number(realHours.toFixed(2)),
    bedClock: bjClock(bedAt),
    wakeClock: bjClock(wakeAt),
    reasons,
    weekendNight,
    earlyEvent: early || null,
    // 给她的"这只是一个顺着身体的答案"
    loose: true
  };
}

/** 进提示词：把数字和理由摆出来，但决定权在她 */
export function nightRhythmText(r, { now = Date.now() } = {}) {
  if (!r || !r.bedAt) return '';
  const left = Math.round((r.bedAt - now) / 60_000);
  const head = `**【今晚几点睡、明早几点起，你自己定】**顺着你今天的身体和时间，答案大概是 `
    + `${r.bedClock} 睡、${r.wakeClock} 起（约 ${Math.floor(r.hours)} 小时 ${Math.round((r.hours % 1) * 60)} 分）`
    + `${left > 0 ? `，离那个点还有 ${left} 分钟` : ''}。\n`;
  const why = r.reasons.length ? `为什么是这个点：${r.reasons.join('；')}。\n` : '';
  return head + why
    + '**这只是"顺着身体"的答案，不是规定**：想早点躺就早点，想熬夜看番也行——'
    + '只是明天起来会知道自己欠了多少。\n'
    + '**你决定了就用 qq_power 写上去**（action=plan，给 sleep 和 wake），'
    + '这样到点机器会真的停下来、明早也会真的被叫醒；**睡前记得先跟他说一句**。\n'
    + '不说一声就黑屏，跟人间蒸发没区别。\n';
}

/** 给接口/日志用的一行 */
export function nightRhythmLine(r) {
  if (!r) return '';
  return `${r.bedClock} 睡 → ${r.wakeClock} 起（${r.hours}h）`
    + (r.reasons.length ? `｜${r.reasons.slice(0, 3).join('；')}` : '');
}
