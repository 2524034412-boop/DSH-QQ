// 安全版 QQ MCP server（stdio）。由 DSH 的 MCP 客户端 spawn。
//
// 安全设计：
// - 只暴露聊天所需的**安全动作子集**（查状态/查群/查消息/发消息），
//   不暴露任何管理类动作（禁言、踢人、改群设置、文件上传下载等）。
// - 发送类工具强制校验白名单：目标群/私聊必须命中 config.json 的
//   allow.groups / allow.private，否则拒绝 —— agent 只能往被允许的地方发消息。
// - 所有调用走 OneBot HTTP API（httpUrl + accessToken）。
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
// 出站文本的敏感信息拦截**统一由桥接负责**（bridge.js 的 auditAndSend / 各发送端点的
// SENSITIVE_RE 校验）：所有 QQ 发送都经由桥接 HTTP API，因此 MCP 侧不再重复实现一遍。
// 这里 import 只用于「出站审计口径一致」的说明，不在 MCP 内做拦截——
// 在 MCP 里拦会连「安全拒绝理由」都拿不到，反而让模型无法把话说清楚。
import { SENSITIVE_RE } from './sensitive.js';
import { serializeModelData } from './qq-model-view.js';
import { MOOD_EMOTIONS } from './qq-emotions.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

function loadConfig() {
  try {
    let text = fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8');
    if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
    return JSON.parse(text);
  } catch {
    return {};
  }
}

const cfg = loadConfig();

function getConfig() {
  return loadConfig();
}

function getAccess() {
  const c = getConfig();
  return {
    allowGroups: (c.allow?.groups ?? []).map(String),
    allowPrivate: (c.allow?.private ?? []).map(String),
    denyGroups: (c.deny?.groups ?? []).map(String),
    denyPrivate: (c.deny?.private ?? []).map(String),
    allowAllWhenEmpty: c.allowAllWhenEmpty === true
  };
}

function getOneBotConfig() {
  const c = getConfig();
  return {
    httpUrl: (c.snowluma?.httpUrl ?? 'http://127.0.0.1:3000').replace(/\/+$/, ''),
    token: c.snowluma?.accessToken ?? ''
  };
}

// 与 bridge.allowed 保持一致：allow 列表为空时按 allowAllWhenEmpty 放行
function isAllowed(allowList, denyList, id, allowAllWhenEmpty) {
  const s = String(id);
  if (denyList.includes(s)) return false;
  if (allowList.length > 0) return allowList.includes(s);
  return allowAllWhenEmpty;
}

// 兼容模型把单条消息序列化成 JSON 字符串的情况，例如 "\"你好\"" → "你好"。
function unquoteJsonString(value) {
  if (typeof value !== 'string') return value;
  const t = value.trim();
  if (t.startsWith('"')) {
    try {
      const parsed = JSON.parse(t);
      if (typeof parsed === 'string') return parsed;
    } catch {}
  }
  return value;
}

// 说明：本文件曾经有一对 escapeCqText() / messageSegments()，用于在 MCP 侧构造消息段。
// 它们从来没有被任何工具调用（发送一律走桥接的 /api/send/*，由桥接统一构造文本段并做
// CQ 转义，见 bridge.js 的 onebotSend），属于"看起来在防护、实际是死代码"的假安全。
// 这里直接删除，避免以后有人以为 MCP 侧还有一道 CQ 转义而放松桥接那一层。

async function onebot(action, params = {}) {
  const { httpUrl, token } = getOneBotConfig();
  const res = await fetch(`${httpUrl}/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(params),
    signal: AbortSignal.timeout(15000)
  });
  if (!res.ok) {
    const hint = res.status === 426 ? '；HTTP 426 通常表示 httpUrl 指向了 WebSocket 端口，请检查 config.json 的 snowluma.httpUrl 是否为 OneBot HTTP API 地址' : '';
    throw new Error(`HTTP ${res.status}${hint}`);
  }
  const body = await res.json();
  if (body.status !== 'ok' || body.retcode !== 0) {
    throw new Error(`OneBot ${action} 失败: retcode=${body.retcode} ${body.wording ?? ''}`);
  }
  return body.data;
}

// 桥接控制台/内部 Agent API 访问：二代仿真模式的状态工具都通过这里读写桥接内存态。
function agentApiBase() {
  const port = Number(getConfig().consolePort) || 3100;
  return `http://127.0.0.1:${port}`;
}
function readConsoleToken() {
  // 每次请求都重新读取，优先 config.json 里的 consoleToken，其次 state/console-token，
  // 避免 token 变化后 MCP 仍使用启动时缓存的旧值导致一直 401。
  //
  // 必须与桥接的校验口径**完全一致**（bridge.js 的 startConsoleServer：长度 16~128、
  // 只允许 [A-Za-z0-9_-]，不合法就忽略并回退 state/console-token）。否则用户手填一个
  // 短令牌时桥接会正常运行，而 MCP 拿着这个桥接根本不认的值去请求 —— 每个工具都 401，
  // 且错误信息里看不出原因是"config.json 里的令牌格式不合法"。
  try {
    const c = getConfig();
    const configured = String(c.consoleToken ?? '').trim();
    if (/^[A-Za-z0-9_-]{16,128}$/.test(configured)) return configured;
  } catch {}
  try {
    const tokenFile = path.join(ROOT, 'state', 'console-token');
    return fs.readFileSync(tokenFile, 'utf8').trim();
  } catch {
    return '';
  }
}

/**
 * 把桥接返回的 `error` 变成可读文本。
 *
 * 为什么必须有：桥接个别分支会回一个**对象**（例如 `{code, message}`），直接
 * `new Error(obj)` 会把它 String 成 "[object Object]" —— 模型和运维都读不到任何信息。
 * r3 的已知未修项里就记着 `qq_wait_for_messages` 出现过 `error: "\"Error: [object Object]\""`。
 */
function errorText(value, fallback) {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (value && typeof value === 'object') {
    try {
      const text = JSON.stringify(value);
      if (text && text !== '{}') return text.slice(0, 500);
    } catch {}
    const message = value.message ?? value.msg ?? value.error;
    if (typeof message === 'string' && message.trim()) return message.trim().slice(0, 500);
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return fallback;
}

async function agentApi(path, init = {}) {
  const timeoutMs = init.timeoutMs || 15000;
  const { timeoutMs: _omit, ...rest } = init;
  const headers = agentHeaders(rest.headers);
  const res = await fetch(`${agentApiBase()}${path}`, { ...rest, headers, signal: AbortSignal.timeout(timeoutMs) });
  let body = null;
  try { body = await res.json(); } catch { body = null; }
  if (!res.ok) {
    throw new Error(errorText(body?.error, `桥接 API HTTP ${res.status}`));
  }
  // 桥接的部分端点会用 200 + {ok:false,error} 表达业务失败（例如发送被审计拦截）。
  // 不检查 body.ok 会把「被拦截」当成「发送成功」上报给模型 —— 模型据此认为消息已发出，
  // 于是不再重试也不告诉用户，是典型的静默错误。
  if (body && typeof body === 'object' && body.ok === false) {
    throw new Error(errorText(body.error, '桥接 API 返回 ok:false（未说明原因）'));
  }
  return body;
}

/**
 * 桥接 API 请求头（含控制台令牌、x-agent-call 与调用方附加头）。
 * 拆出来是为了长轮询通道复用同一套鉴权，避免两条通路口径漂移。
 */
function agentHeaders(extra = {}) {
  const consoleToken = readConsoleToken();
  const headers = {
    'content-type': 'application/json',
    ...(consoleToken ? { 'x-console-token': consoleToken } : {}),
    ...(extra ?? {})
  };
  // 声明「这是一次智能体调用」。桥接据此把「没带会话令牌」判定为**拒绝**，而不是
  // 退化成「管理端全权」——所以这个头绝不能随 token 一起被省略。历史上 331/355/379/877
  // 行用 `...(token ? {headers:{...}} : {})` 把整个头省掉了，于是「模型漏传 token」
  // 不是被拒绝，反而提权成控制台权限（confused deputy）。
  // 令牌本身仍然只在真有时才发：/api/status 的模式探测（legacyReadToolAllowed）本来就是
  // 无令牌调用，桥接对它单独放行并按最小对象返回。
  headers['x-agent-call'] = '1';
  return headers;
}

/**
 * 长轮询专用 POST（`node:http`，不经过 undici）。
 *
 * 为什么必须单独一条：Node 的全局 `fetch` 是 undici，自带 300 秒 `headersTimeout`。
 * 而 `qq_wait_for_messages` 的常规用法就是 `timeoutMs=300000` 的沉睡前观察 ——
 * 客户端会在第 301 秒以 `fetch failed / Headers Timeout Error` 断掉，桥接侧的
 * 长轮询却还在跑满自己的预算：AI 拿不到结果只能重试，而 `activeWaits` 仍占着会话
 * （重新等待被 429），于是空转烧 token（见 issue #24）。`node:http` 没有默认响应超时，
 * 超时完全由这里的计时器按调用方预算控制。
 */
function agentApiLongPoll(path, init = {}) {
  const timeoutMs = Math.max(1000, Number(init.timeoutMs) || 15000);
  const url = new URL(`${agentApiBase()}${path}`);
  const body = init.body == null ? '' : String(init.body);
  const headers = agentHeaders(init.headers);
  headers['content-length'] = Buffer.byteLength(body);
  return new Promise((resolve, reject) => {
    let settled = false;
    let req;
    let res;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => {
      const error = new Error(`等待超时（${Math.round(timeoutMs / 1000)}s）`);
      finish(error);
      req?.destroy(error);
      res?.destroy();
    }, timeoutMs);
    timer.unref?.();
    try {
      req = http.request({
        hostname: url.hostname,
        port: url.port || 80,
        path: url.pathname + url.search,
        method: init.method || 'GET',
        headers,
        timeout: 0
      }, (response) => {
        res = response;
        const chunks = [];
        let size = 0;
        response.on('data', (chunk) => {
          if (settled) return;
          size += chunk.length;
          // 桥接的 wait 响应本来就是小 JSON；超过 4MB 说明对端异常，别把内存吃光。
          if (size > 4 * 1024 * 1024) {
            finish(new Error('等待响应体过大，已中止'));
            response.destroy();
            return;
          }
          chunks.push(chunk);
        });
        response.on('error', (error) => finish(error));
        response.on('aborted', () => finish(new Error('等待响应中断')));
        response.on('close', () => { if (!response.complete) finish(new Error('等待响应中断')); });
        response.on('end', () => {
          if (settled) return;
          let parsed = null;
          try { parsed = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { parsed = null; }
          const status = response.statusCode || 0;
          if (status < 200 || status >= 300) {
            finish(new Error(errorText(parsed?.error, `桥接 API HTTP ${status}`)));
            return;
          }
          if (parsed && typeof parsed === 'object' && parsed.ok === false) {
            finish(new Error(errorText(parsed.error, '桥接 API 返回 ok:false（未说明原因）')));
            return;
          }
          finish(null, parsed);
        });
      });
      req.on('error', (error) => finish(error));
      req.end(body);
    } catch (error) {
      finish(error);
      req?.destroy();
    }
  });
}

async function authorizeRead(key) {
  // 会话令牌必须显式携带：桥接已把空令牌的请求一律拒绝（避免把该端点变成免鉴权入口）。
  // 旧只读工具没有令牌，因此它们改由 legacyReadToolAllowed() 做模式判定，不再调用本函数。
  throw new Error('旧只读工具没有会话令牌；请使用带会话令牌的 v2 读工具');
}

// 旧只读工具（qq_status 之外的 qq_list_groups / qq_get_group_members / qq_get_group_history）
// 没有会话令牌，因此**只能在封闭 agent（管理员私聊）里使用**。
//
// 这里用「确认是 closed-agent 才放行」的白名单写法，而不是「看到 reserved2 就拒绝」的黑名单写法：
// 桥接的 /api/status 在「带 agent 令牌」时返回的是最小状态对象（不含 mode 字段），
// 用 `status?.mode === 'reserved2'` 判断会得到 undefined ⇒ 黑名单判定为假 ⇒ 旧工具被放行，
// 等于在二代仿真模式下把白名单群名、群成员名单注入模型上下文。
async function legacyReadToolAllowed() {
  const status = await agentApi('/api/status');
  return String(status?.mode ?? '') === 'closed-agent';
}

const server = new McpServer({ name: 'snowluma-safe', version: '0.2.0-r4' });

// ── 工具开关必须在**注册期**生效，而不是只在校验期 ──────────────────────────
//
// 为什么：每个工具的描述 + 参数 schema 都会随 system prompt 在**每一次**请求里重发
// （实测 41 个工具约 8.8k token）。只在校验时 403 的话，被关掉的工具依然占着上下文、
// 依然会让模型看见并调用它（然后拿到一个错误），等于「关了个寂寞」。
//
// 这里用一个注册过滤器统一处理：开关关闭 ⇒ 该工具根本不注册 ⇒ 既省 token 又不给模型误调的机会。
// DSH 在启动时读取工具清单，所以关掉/打开后需要重启 DSH 才会刷新（控制台面板已注明）。
//
// 只列**各模式共用的工具不在其中**：qq_send_group_message / qq_send_private_message / qq_reply
// 同时服务 chat / reserved / closed-agent 模式，用 v2 的开关去决定它们是否注册会误伤其它模式，
// 所以这三个仍然只在调用时由桥接校验。
const TOOL_CONFIG_FLAGS = {
  qq_get_prompt: 'getPrompt',
  qq_get_unread_messages: 'getUnread',
  qq_get_recent_messages: 'getRecent',
  qq_social_state: 'socialState',
  qq_mark_read: 'markRead',
  qq_set_wake_config: 'setWakeConfig',
  qq_send_burst: 'sendBurst',
  qq_send_message: 'sendMessage',
  qq_share_bili_video: 'sendMessage',
  qq_chat_preferences: 'memory',
  qq_wait_for_messages: 'waitMessages',
  qq_report_feedback: 'feedback',
  qq_get_my_recent_messages: 'getMyRecent',
  qq_get_message_detail: 'getMessageDetail',
  qq_get_active_members: 'getActiveMembers',
  qq_memory_append: 'memory',
  qq_memory_query: 'memory',
  qq_memory_remove: 'memory',
  qq_memory_clear: 'memory',
  qq_remember: 'remember',
  qq_recall: 'recall',
  qq_forget: 'forget',
  qq_gallery: 'gallery',
  qq_together: 'together',
  qq_draw: 'draw',
  qq_sleep: 'sleep',
  qq_body_activity: 'bodyActivity',
  qq_power: 'intimacy',
  qq_health: 'health',
  qq_intimacy: 'intimacy',
  qq_new_session: 'newSession',
  qq_balance: 'balance',
  qq_group_files: 'groupFiles',
  qq_group_file_read: 'groupFiles',
  qq_mood: 'mood',
  qq_journal: 'journal',
  qq_space_go: 'space',
  qq_desk_reply: 'space',
  qq_space_status: 'space',
  qq_reading: 'reading',
  qq_reading_note: 'reading',
  qq_meme: 'meme',
  qq_meme_learn: 'memeLearn',
  qq_judge_offense: 'judgeOffense',
  qq_breakdown_recover: 'breakdownRecover',
  qq_affinity: 'affinity',
  qq_group_scores: 'groupScores',
  qq_slang_query: 'slangQuery',
  qq_slang_submit: 'slangSubmit',
  qq_send_voice: 'sendVoice',
  qq_list_voices: 'sendVoice',
  // 下面这些曾经漏登记。漏一个不是"多注册一个工具"那么轻：桥接那边按 `v2ToolEnabled(flag)`
  // 在**调用期**一律 403，而这里不登记就等于"控制台显示已关闭、模型每次请求仍收到它的完整
  // 描述与参数 schema，然后调用它、再拿到 403"——既白烧 token（本文件开头 176 行起就是为省这份
  // token 才改注册期过滤的），又诱导模型误调。`qq_set_sticker_remark` 默认就是 `false`
  // （见 bridge.js 的 socialV2.tools 默认表），所以此前它一直是"默认关闭却仍然可见"。
  qq_send_poke: 'sendPoke',
  qq_react: 'sendPoke',
  qq_get_message_images: 'getImages',
  qq_get_forward_msg: 'getForwardMsg',
  qq_list_stickers: 'listStickers',
  qq_get_sticker_image: 'getStickerImage',
  qq_send_sticker: 'sendSticker',
  qq_collect_sticker: 'collectSticker',
  qq_get_self_image: 'getSelfImage',
  qq_send_selfie: 'sendSelfie',
  qq_sticker_note: 'stickerNote',
  qq_set_sticker_remark: 'setStickerRemark',
};
const disabledTools = [];
{
  const registerTool = server.tool.bind(server);
  server.tool = (name, ...rest) => {
    const flag = TOOL_CONFIG_FLAGS[name];
    if (flag && cfg.socialV2?.tools?.[flag] === false) {
      disabledTools.push(`${name}(${flag})`);
      return undefined;
    }
    return registerTool(name, ...rest);
  };
}

server.tool(
  'qq_status',
  '查询 QQ 机器人登录状态与账号信息（只读）。',
  {},
  async () => {
    try {
      const login = await onebot('get_login_info');
      let status = {};
      try { status = await onebot('get_status'); } catch {}
      return { content: [{ type: 'text', text: serializeModelData({ ...login, online: status.online, good: status.good }) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查询失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_list_groups',
  '列出机器人所在的全部 QQ 群（只读）：群号、群名。',
  {},
  async () => {
    // 旧只读工具没有 agent token：只允许在封闭 agent（管理员私聊）里使用。
    // 判定失败一律拒绝（fail-closed），不依赖「看到某个模式才拒绝」的黑名单写法。
    try {
      if (!(await legacyReadToolAllowed())) {
        return { content: [{ type: 'text', text: '旧只读工具仅在封闭 agent（管理员私聊）模式可用；其它模式请使用带会话令牌的 v2 读工具' }], isError: true };
      }
    } catch (error) {
      return { content: [{ type: 'text', text: `无法确认当前模式，拒绝执行：${error?.message ?? error}` }], isError: true };
    }
    try {
      const a = getAccess();
      const data = await onebot('get_group_list');
      const list = (Array.isArray(data) ? data : (data?.data ?? []))
          .filter((g) => isAllowed(a.allowGroups, a.denyGroups, g.group_id, a.allowAllWhenEmpty))
          .map((g) => ({ group_id: g.group_id, group_name: g.group_name }));
      return { content: [{ type: 'text', text: serializeModelData(list) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查询失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_group_members',
  '列出指定群的成员列表（只读）：QQ 号、昵称、群名片。',
  { groupId: z.union([z.number(), z.string()]).describe('群号') },
  async ({ groupId }) => {
    const g = String(groupId);
    try {
      if (!(await legacyReadToolAllowed())) {
        return { content: [{ type: 'text', text: '旧只读工具仅在封闭 agent（管理员私聊）模式可用；其它模式请使用带会话令牌的 v2 读工具' }], isError: true };
      }
    } catch (error) {
      return { content: [{ type: 'text', text: `无法确认当前模式，拒绝读取：${error?.message ?? error}` }], isError: true };
    }
    const a = getAccess();
    if (!isAllowed(a.allowGroups, a.denyGroups, g, a.allowAllWhenEmpty)) {
      return { content: [{ type: 'text', text: `拒绝：群 ${g} 不在只读白名单中` }], isError: true };
    }
    try {
      const data = await onebot('get_group_member_list', { group_id: Number(g) });
      const list = (Array.isArray(data) ? data : (data?.data ?? [])).map((m) => ({ user_id: m.user_id, nickname: m.nickname, card: m.card }));
      return { content: [{ type: 'text', text: serializeModelData(list) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查询失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_group_history',
  '获取指定群的最近消息历史（只读）。messageSeq 可选：从该消息序号往前取。注意：是否可用取决于 SnowLuma 是否实现 get_group_msg_history。',
  { groupId: z.union([z.number(), z.string()]).describe('群号'), messageSeq: z.number().optional().describe('起始消息序号（可选）') },
  async ({ groupId, messageSeq }) => {
    const g = String(groupId);
    try {
      if (!(await legacyReadToolAllowed())) {
        return { content: [{ type: 'text', text: '旧只读工具仅在封闭 agent（管理员私聊）模式可用；其它模式请使用带会话令牌的 v2 读工具' }], isError: true };
      }
    } catch (error) {
      return { content: [{ type: 'text', text: `无法确认当前模式，拒绝读取：${error?.message ?? error}` }], isError: true };
    }
    const a = getAccess();
    if (!isAllowed(a.allowGroups, a.denyGroups, g, a.allowAllWhenEmpty)) {
      return { content: [{ type: 'text', text: `拒绝：群 ${g} 不在只读白名单中` }], isError: true };
    }
    try {
      const params = { group_id: Number(g) };
      if (messageSeq !== undefined) params.message_seq = messageSeq;
      const data = await onebot('get_group_msg_history', params);
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查询失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_send_group_message',
  '向指定 QQ 群发送一条纯文本消息；如需引用某条消息，可传 replyToMessageId（非零整数，可为负数），可先用 qq_get_recent_messages / qq_get_message_detail 查询。二代模式（reserved2）下这是可用的发送工具之一，但优先使用 qq_send_message；reserved2 下调用时必须携带会话令牌 token，否则会被拒绝。不要在发送后输出“已发送”类汇报。目标群必须命中系统白名单（config.json 的 allow.groups），否则拒绝。',
  {
    groupId: z.union([z.number(), z.string()]).describe('群号（必须在白名单内）'),
    message: z.string().describe('消息文本，纯文本，不要用 Markdown 或 CQ 码'),
    replyToMessageId: z.union([z.number(), z.string()]).optional().describe('要引用/回复的消息 id（非零整数，可为负数，可选）'),
    token: z.string().optional().describe('二代会话令牌（reserved2 模式下必填；closed-agent 模式不需要）')
  },
  async ({ groupId, message, replyToMessageId, token }) => {
    try {
      const cleanMessage = unquoteJsonString(message);
      const data = await agentApi('/api/send/group', {
        method: 'POST',
        // token 既放 body（兼容旧调用）又放 header：桥接的「agent 流量」判定基于 header，
        // 只带 body 会让这条请求在桥接眼里像控制台请求，绕过 agent 专用的闸门与审计。
        ...(token ? { headers: { 'x-agent-token': token } } : {}),
        body: JSON.stringify({ groupId: String(groupId), message: cleanMessage, replyToMessageId, token: token || undefined })
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `发送失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_reply',
  '在指定 QQ 群里引用/回复某条消息，并发送一条文本。适合群消息很多、需要明确“我回的是哪条”时使用；replyToMessageId 是被引用消息的 id（非零整数，QQ 消息 id 可能为负数），可先用 qq_get_recent_messages / qq_get_unread_messages / qq_get_message_detail 查到具体消息内容和 id。发送前桥接会校验该 id 存在且属于当前会话。二代模式下这是你正常可用的引用工具，但不要每条都引用。只有以下情况才需要引用：① 你这条消息指向的人或消息并非最新一条别人的消息（也就是你在回更早的某条）；② 你连续几句话里不同消息指代的是不同的消息或不同的人。其他情况（上下文唯一、刚在接同一条最新消息）不要引用，别让对方猜，也别为了用工具而用。reserved2 下调用时必须携带会话令牌 token。目标群必须命中系统白名单（config.json 的 allow.groups），否则拒绝。',
  {
    groupId: z.union([z.number(), z.string()]).describe('群号（必须在白名单内）'),
    replyToMessageId: z.union([z.number(), z.string()]).describe('被引用/回复的消息 id（非零整数，可为负数）'),
    message: z.string().describe('要发送的文本，纯文本，不要用 Markdown 或 CQ 码'),
    token: z.string().optional().describe('二代会话令牌（reserved2 模式下必填；closed-agent 模式不需要）')
  },
  async ({ groupId, replyToMessageId, message, token }) => {
    try {
      const cleanMessage = unquoteJsonString(message);
      const data = await agentApi('/api/send/reply', {
        method: 'POST',
        ...(token ? { headers: { 'x-agent-token': token } } : {}),
        body: JSON.stringify({ groupId: String(groupId), replyToMessageId, message: cleanMessage, token: token || undefined })
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `发送失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_send_private_message',
  '向指定 QQ 好友发送一条私聊消息。若提供 replyToMessageId，会以 QQ 引用/回复形式发出（引用条 + 文本）。replyToMessageId 必须是非零整数消息 id（QQ 消息 id 可能为负数），可先用 qq_get_message_detail 查询。二代模式（reserved2）下这是可用的发送工具之一，但优先使用 qq_send_message；调用时必须携带会话令牌 token，否则会被拒绝。不要在发送后输出“已发送”类汇报。目标 QQ 必须命中系统白名单（config.json 的 allow.private），否则拒绝。',
  {
    userId: z.union([z.number(), z.string()]).describe('好友 QQ 号（必须在白名单内）'),
    message: z.string().describe('消息文本，纯文本，不要用 Markdown 或 CQ 码'),
    replyToMessageId: z.union([z.number(), z.string()]).optional().describe('要引用/回复的消息 id（非零整数，可为负数，可选）'),
    token: z.string().optional().describe('二代会话令牌（reserved2 模式下必填；closed-agent 模式不需要）')
  },
  async ({ userId, message, replyToMessageId, token }) => {
    try {
      const cleanMessage = unquoteJsonString(message);
      const data = await agentApi('/api/send/private', {
        method: 'POST',
        ...(token ? { headers: { 'x-agent-token': token } } : {}),
        body: JSON.stringify({ userId: String(userId), message: cleanMessage, replyToMessageId, token: token || undefined })
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `发送失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

// ── 二代仿真模式（reserved2）工具 ─────────────────────────────────────────
server.tool(
  'qq_get_prompt',
  '查看当前二代仿真模式的提示词/角色/推荐值/可用工具/当前唤醒配置（只读）。',
  { key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'), token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）') },
  async ({ key, token }) => {
    try {
      const data = await agentApi(`/api/socialV2/prompt?key=${encodeURIComponent(key)}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取提示词失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_unread_messages',
  '查看未读消息，不自动标记已读。大量积压或快照 partial=true 时，用 afterSeq=readThroughSeq 从水位后按时间顺序补读；从最早未读开始传 0。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    limit: z.number().optional().describe('最多返回条数，默认 30，最大 100'),
    afterSeq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe('读取本地 seq 大于此水位的最早一页；省略则沿用返回最新一页的旧行为')
  },
  async ({ key, token, limit, afterSeq }) => {
    try {
      const data = await agentApi(`/api/socialV2/unread?key=${encodeURIComponent(key)}&limit=${limit ?? 30}${afterSeq === undefined ? '' : `&afterSeq=${afterSeq}`}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取未读消息失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_recent_messages',
  '查看指定会话的最近消息（只读），支持 offset 扩大范围。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    limit: z.number().optional().describe('最多返回条数，默认 20，最大 100'),
    offset: z.number().optional().describe('跳过最近 N 条，用于向前翻看更早消息，默认 0')
  },
  async ({ key, token, limit, offset }) => {
    try {
      const data = await agentApi(`/api/socialV2/recent?key=${encodeURIComponent(key)}&limit=${limit ?? 20}&offset=${offset ?? 0}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取最近消息失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_environment',
  '贴着那道缝再看一眼：他那边的空气现在多少度、潮不潮（只读）。说的时候当他的天气说，别报读数、别解释魔法。雾起来（stale=true）就是看不见，别编。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    hours: z.number().optional().describe('看最近多少小时的趋势，默认 24，最大 168')
  },
  async ({ key, token, hours }) => {
    try {
      const data = await agentApi(`/api/socialV2/environment?key=${encodeURIComponent(key)}&hours=${hours ?? 24}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `读取环境数据失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_social_state',
  '查看指定会话的二代仿真状态：WakeConfig、未读数、上次唤醒原因、上次发言时间等（只读）。',
  { key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'), token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）') },
  async ({ key, token }) => {
    try {
      const data = await agentApi(`/api/socialV2/state?key=${encodeURIComponent(key)}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取状态失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_mark_read',
  '将指定会话已查看的未读消息标记为已读。throughSeq 使用最近读取结果的 readThroughSeq，避免清除读取后才到达的新消息；省略 throughSeq 会按旧行为清空当前全部未读，因此推荐始终带上水位。注意：每次设置潜水/下一次唤醒前，桥接要求先用 qq_wait_for_messages(timeoutMs=300000) 完成一次沉睡前观察：5 分钟内没人说话可 mark_read 收尾沉睡；期间有人发新消息则先查看 newMessages，判断不需要你参与也可直接 mark_read 收尾；若你参与了回复，则下次想睡需重新等待观察窗口。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    throughSeq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe('本次确认已读的消息水位，使用已查看结果中的 readThroughSeq；不会清除更晚到达的消息')
  },
  async ({ key, token, throughSeq }) => {
    try {
      const data = await agentApi('/api/socialV2/mark-read', { method: 'POST', body: JSON.stringify({ key, throughSeq }), headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `标记已读失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_set_wake_config',
  '设置指定会话的二代唤醒配置：mode/无限期或有限时间/提前唤醒条件（@、名字、关键词、提问、拍一拍、概率、anyMessage、指定成员）。triggers.speakerIds 是可选的“指定群友发言唤醒”：填一个或多个群友 QQ 号后，只要其中任意一位在群里发言就会唤醒你；不设置则不启用。适合在等某个人回复、或某人反应慢怕错过时使用。triggers.poke 开启后，群里有人拍一拍（包括拍你或拍别人）会唤醒你。注意：每次设置潜水/下一次唤醒前需先用 qq_wait_for_messages(timeoutMs=300000) 完成一次沉睡前观察：5 分钟内没人说话可设置并沉睡；期间有人发新消息则先查看 newMessages，判断不需要你参与可直接设置并沉睡；若你参与了回复，则下次想睡需重新等待观察窗口。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    throughSeq: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe('可同时确认已读：使用已查看结果中的 readThroughSeq，省去额外 qq_mark_read；不传则只设置唤醒配置。若 markRead 工具被关闭，该水位会被忽略，本工具只设置唤醒配置'),
    config: z.object({
      mode: z.enum(['diving', 'active']).optional().describe('diving=潜水，active=活跃（anyMessage 开启）'),
      infinite: z.boolean().optional().describe('true=无限期，只有条件命中才唤醒；false=有限时间'),
      sleepMs: z.number().optional().describe('有限潜水毫秒数（从当前时间起算）'),
      sleepUntil: z.string().optional().describe('有限潜水截止时间 ISO 字符串，优先级高于 sleepMs'),
      triggers: z.object({
        atMention: z.boolean().optional().describe('被 @ 或引用自己时唤醒'),
        nameMention: z.boolean().optional().describe('被叫名字/昵称时唤醒'),
        speakerIds: z.array(z.union([z.number(), z.string()])).max(20).optional().describe('指定群友 QQ 号数组：这些群友中任意一位发言时唤醒（可选，最多 20 个，不设置则不启用；私聊不适用，设置会被桥接清除；可从 qq_get_active_members / qq_get_group_members / qq_get_message_detail 的 userId/user_id 获取）'),
        keywords: z.array(z.string()).optional().describe('出现任意关键词时唤醒'),
        question: z.boolean().optional().describe('被直接提问/点名挑战时唤醒'),
        poke: z.boolean().optional().describe('有人拍一拍时唤醒（群聊包括拍你和拍别人，私聊为对方拍你）'),
        anyMessage: z.boolean().optional().describe('任意新消息都唤醒（活跃模式）'),
        probability: z.number().optional().describe('普通消息按该概率随机唤醒（0~1）')
      }).optional(),
      batchWindowMs: z.number().optional().describe('多条消息合并唤醒窗口（毫秒，>=1000）')
    }).describe('要设置的唤醒配置，缺省字段保留原值')
  },
  async ({ key, token, config, throughSeq }) => {
    try {
      const data = await agentApi('/api/socialV2/wake-config', { method: 'POST', body: JSON.stringify({ key, config, throughSeq }), headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `设置唤醒配置失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_send_burst',
  '在指定 QQ 群分多条发送消息（二代仿真模式专用），桥接会按真人化随机间隔发送。暂不支持引用，需要引用请用 qq_reply。注意：数组里的每个字符串就是一条 QQ 消息，字符串内部不要用空格分隔中文短句，需要多条请用数组元素；每条消息要读起来完整，不要把同一句话拆到两条里。',
  {
    groupId: z.union([z.number(), z.string()]).describe('群号（必须在白名单内）'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    messages: z.union([z.array(z.string()).min(1), z.string()]).describe('要发送的消息数组，每条为纯文本；也兼容传入 JSON 数组字符串')
  },
  async ({ groupId, token, messages }) => {
    try {
      const key = `group:${groupId}`;
      let finalMessages = messages;
      if (typeof finalMessages === 'string') {
        const trimmed = finalMessages.trim();
        // 兼容模型把数组序列化成 JSON 字符串传入的情况，例如 "[...]"。
        if (trimmed.startsWith('[')) {
          try {
            const parsed = JSON.parse(trimmed);
            if (Array.isArray(parsed)) finalMessages = parsed.map(String);
          } catch {}
        } else if (trimmed.startsWith('"')) {
          // 兼容模型把单条消息序列化成 JSON 字符串的情况，例如 "\"你好\"" → "你好"。
          try {
            const parsed = JSON.parse(trimmed);
            if (typeof parsed === 'string') finalMessages = parsed;
            else if (Array.isArray(parsed)) finalMessages = parsed.map(String);
          } catch {}
        }
      }
      const data = await agentApi('/api/socialV2/send-burst', {
        method: 'POST',
        body: JSON.stringify({ key, messages: finalMessages }),
        headers: { 'x-agent-token': token },
        timeoutMs: 300000
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `分条发送失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_send_message',
  '统一发送工具：可发一条或多条，可引用某条消息，可自定义/按字数计算条间时间差。二代仿真模式专用。注意：字符串=一条消息，数组=多条消息；每个字符串内部不要用空格分隔中文短句，需要多条请用数组元素；每条消息要读起来完整，不要把同一句话拆到两条里。只有以下情况才需要传 replyToMessageId 引用：① 你这条消息指向的人或消息并非最新一条别人的消息（也就是你在回更早的某条）；② 你连续几句话里不同消息指代的是不同的消息或不同的人。其他情况（上下文唯一、刚在接同一条最新消息）不要引用，别让对方猜，也别为了用工具而用。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    messages: z.union([z.string(), z.array(z.string()).min(1)]).describe('要发送的内容：字符串=一条；数组=分多条'),
    replyToMessageId: z.union([z.number(), z.string()]).optional().describe('要引用/回复的消息 id（非零整数，可为负数，可选）'),
    atUserId: z.union([z.number(), z.string()]).optional().describe('要 @ 的群成员 QQ 号（群聊中用于点名某个人；与引用二选一即可，不要滥用）'),
    gapMode: z.enum(['auto', 'fixed', 'byLength']).optional().describe('auto=桥接随机；fixed=固定间隔；byLength=按字数计算'),
    gapMs: z.number().optional().describe('fixed 模式下的统一间隔（毫秒）'),
    gaps: z.array(z.number()).optional().describe('fixed 模式下逐条间隔（长度=条数-1）'),
    followUpId: z.string().optional().describe('仅定时跟进唤醒时：传提示里的 id，只发一条私聊消息，不引用'),
    romanceHint: z.literal(true).optional().describe('仅当这条单句私聊有意给一点感情暗示时传 true；随口聊天、发玩笑和明确表白都无需标记')
  },
  async ({ key, token, messages, replyToMessageId, atUserId, gapMode, gapMs, gaps, followUpId, romanceHint }) => {
    try {
      let finalMessages = messages;
      if (typeof finalMessages === 'string') {
        const trimmed = finalMessages.trim();
        // 兼容模型把数组序列化成 JSON 字符串传入的情况，例如 "[...]"。
        if (trimmed.startsWith('[')) {
          try {
            const parsed = JSON.parse(trimmed);
            if (Array.isArray(parsed)) finalMessages = parsed.map(String);
          } catch {}
        } else if (trimmed.startsWith('"')) {
          // 兼容模型把单条消息序列化成 JSON 字符串的情况，例如 "\"你好\"" → "你好"。
          try {
            const parsed = JSON.parse(trimmed);
            if (typeof parsed === 'string') finalMessages = parsed;
            else if (Array.isArray(parsed)) finalMessages = parsed.map(String);
          } catch {}
        }
      }
      const data = await agentApi('/api/socialV2/send-message', {
        method: 'POST',
        body: JSON.stringify({ key, messages: finalMessages, replyToMessageId, atUserId: atUserId ?? null, gapMode, gapMs, gaps, followUpId, romanceHint }),
        headers: { 'x-agent-token': token },
        timeoutMs: 300000
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `发送失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_share_bili_video',
  '把真实的 B 站视频链接发到当前允许的 QQ 群或私聊，可加一句短评。群里根据本群正在聊的事或公开话题判断适不适合发；不搬私聊内容。工具会拦截当前会话近期重复的视频链接。发送成功后不用再补发或汇报。',
  {
    key: z.string().describe('当前会话 group:群号 或 private:QQ号'),
    token: z.string().describe('当前会话令牌'),
    video: z.string().describe('B 站视频直链、b23.tv 短链、BV 号或 av 号'),
    caption: z.string().max(140).optional().describe('你想说的一句短评，可留空')
  },
  async ({ key, token, video, caption }) => {
    try {
      const data = await agentApi('/api/socialV2/send-message', {
        method: 'POST', body: JSON.stringify({ key, biliVideo: video, caption }),
        headers: { 'x-agent-token': token }, timeoutMs: 300000
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `视频分享未发送：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_chat_preferences',
  '读取当前私聊的聊天偏好；对方明确说过某个偏好或改了主意时可以更新。只想某一件事以后别问时，关掉那条待跟进即可。',
  {
    key: z.string().describe('当前 private:QQ号 会话'),
    token: z.string().describe('当前会话令牌'),
    sourceMessageId: z.union([z.string(), z.number()]).optional().describe('更新时必填，对方明确说明偏好的 QQ messageId，不是 seq'),
    preferences: z.object({
      workFollowUps: z.boolean().optional().describe('false 表示工作话题等对方主动提起，true 表示允许之后主动问'),
      casualLinks: z.boolean().optional().describe('false 表示别主动发链接，true 表示可以偶尔分享'),
      quietAtNight: z.boolean().optional().describe('true 表示本地 23:00 至次日 08:00 别主动找对方')
    }).optional().describe('只传明确变化的字段，不传时为只读')
  },
  async ({ key, token, sourceMessageId, preferences }) => {
    try {
      const data = await agentApi('/api/socialV2/chat-preferences', {
        method: 'POST', body: JSON.stringify({ key, sourceMessageId, preferences }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `聊天偏好操作失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

if (cfg.socialV2?.tools?.sendPoke !== false) {
  server.tool('qq_react','给当前群近期收到的一条消息贴QQ原生表情，例如微笑用14。',{
    key:z.string(), token:z.string(), messageId:z.string(), emojiId:z.string()
  },async ({key,token,messageId,emojiId}) => {
    try {
      const data = await agentApi('/api/socialV2/react',{method:'POST',headers:{'x-agent-token':token},body:JSON.stringify({key,messageId,emojiId})});
      return {content:[{type:'text',text:serializeModelData(data)}]};
    } catch(error) { return {isError:true,content:[{type:'text',text:String(error.message)}]}; }
  });
  server.tool(
    'qq_send_poke',
    '发送 QQ 拍一拍（群聊/私聊）。适合用“戳一下”代替一句废话、提醒对方、自然回应别人的拍一拍，或偶尔主动戳一下正在聊的人/熟人——这样更拟真；但别频繁，真人不会一直戳人。群聊必须传 targetUserId（要拍的群友 QQ 号，可从 qq_get_active_members / qq_get_message_detail 的 userId 获取）；私聊可不传 targetUserId（默认拍当前私聊对象）。reserved2 下必须携带会话令牌 token，发送会受桥接白名单与发送频率限制。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      targetUserId: z.union([z.number(), z.string()]).optional().describe('要拍的群友 QQ 号（群聊必填；私聊可选）')
    },
    async ({ key, token, targetUserId }) => {
      try {
        const data = await agentApi('/api/socialV2/send-poke', {
          method: 'POST',
          body: JSON.stringify({ key, targetUserId: targetUserId != null ? String(targetUserId) : '' }),
          headers: { 'x-agent-token': token },
          timeoutMs: 60000
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `拍一拍失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

server.tool(
  'qq_wait_for_messages',
  '等待分两种用途。首答前已读消息、只想确认有没有补充：用 purpose="reply"，按最后来信时间补足 quietMs 静默，已安静足够就立即返回；读取/思考时新到的消息也会返回，新消息重算静默。timeoutMs 是最长预算，不要求等满；预算到但 quiet=false 不代表对方已说完。此用途绝不代替沉睡前观察。等对方继续说、等回复或睡前观察：用默认 purpose="messages"；先等新消息，收到后才按 quietMs 等静默，没有新消息会等到 timeoutMs，单传 quietMs 不会缩短总等待。静默下限由后台配置，默认 10000ms。直接看 newMessages、unreadCount 和 readThroughSeq，返回消息无需重复查询；仍有未展示未读才补读。决定潜水/收尾时才用默认用途加 timeoutMs=300000 完成沉睡前观察，不能把 5 分钟观察放在首答之前；短等待不能代替。全程无人说话返回 preSleepWaitSatisfied=true；观察期间来了新消息返回 preSleepWaitObserved=true，读后不需参与可收尾，参与回复则下次收尾重新观察。preSleepWaitRemainingMs 仅供准备收尾时参考。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    purpose: z.enum(['messages', 'reply']).optional().describe('默认 messages：等新消息/回复/睡前观察；reply：回复前短静默，计入最后来信后已过去的时间，绝不授予睡前观察资格'),
    timeoutMs: z.number().optional().describe('等待预算毫秒数，默认 30000、最大 600000；reply 达到静默即返回，不必等满；沉睡前观察用 messages 并传 300000'),
    minNewMessages: z.number().optional().describe('仅 messages 用途：至少等到多少条新消息才进入静默窗口，默认 1；reply 用途会忽略它'),
    quietMs: z.number().optional().describe('静默窗口毫秒数，建议 10000~12000；reply 从最后来信开始计时，messages 只在等到新消息后计时；后台默认至少 10000')
  },
  async ({ key, token, purpose, timeoutMs, minNewMessages, quietMs }) => {
    try {
      // 必须走长轮询通道：全局 fetch（undici）有 300s headersTimeout，
      // 而沉睡前观察的预算就是 300s（见 agentApiLongPoll 的说明）。
      const data = await agentApiLongPoll('/api/socialV2/wait', {
        method: 'POST',
        body: JSON.stringify({ key, purpose, timeoutMs, minNewMessages, quietMs }),
        headers: { 'x-agent-token': token },
        timeoutMs: Math.min(725000, (Number(timeoutMs) || 30000) + Math.max(Number(quietMs) || 0, 10000) + 20000)
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `等待失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_report_feedback',
  '向控制台/管理端反馈 AI 遇到的问题、困惑或需要管理员介入的情况。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    level: z.enum(['info', 'warning', 'error']).optional().describe('反馈级别，默认 info'),
    message: z.string().describe('反馈内容')
  },
  async ({ key, token, level, message }) => {
    try {
      const data = await agentApi('/api/socialV2/feedback', {
        method: 'POST',
        body: JSON.stringify({ key, level, message }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `反馈失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_my_recent_messages',
  '查看自己最近发过的消息（只读），避免重复/保持人设。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    limit: z.number().optional().describe('最多返回条数，默认 10，最大 50')
  },
  async ({ key, token, limit }) => {
    try {
      const data = await agentApi(`/api/socialV2/my-recent?key=${encodeURIComponent(key)}&limit=${limit ?? 10}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取自己消息失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_message_detail',
  '按 message_id / 本地 seq 查看单条消息的发送者、引用信息与正文（只读）。注意：正文最多返回 200 字符，textTruncated=true 表示被截断，这里不是读取长消息全文的入口。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    messageId: z.union([z.number(), z.string()]).describe('要查看的消息 id（QQ 消息 id 可能为负数）')
  },
  async ({ key, token, messageId }) => {
    try {
      const data = await agentApi(`/api/socialV2/message-detail?key=${encodeURIComponent(key)}&messageId=${encodeURIComponent(String(messageId))}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取消息详情失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_get_active_members',
  '查看最近活跃成员列表（只读），帮助判断话题参与者。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    limit: z.number().optional().describe('最多返回人数，默认 10，最大 20')
  },
  async ({ key, token, limit }) => {
    try {
      const data = await agentApi(`/api/socialV2/active-members?key=${encodeURIComponent(key)}&limit=${limit ?? 10}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `获取活跃成员失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_memory_append',
  '记录一条轻量记忆：activeTopic=进行中的话题；pendingThought=你想说但还没说的话；memberImpression=对某位群友的印象。记忆会持久化，并在后续唤醒/qq_get_prompt 中自动出现。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    category: z.enum(['activeTopic', 'pendingThought', 'memberImpression']).describe('记忆类别'),
    content: z.string().describe('记忆内容，例如话题、想说的话、对某人的印象标签'),
    extra: z.object({
      target: z.string().optional().describe('memberImpression 时的群友名字/昵称'),
      participants: z.array(z.string()).optional().describe('activeTopic 的参与者列表'),
      pendingQuestion: z.string().optional().describe('activeTopic 里还没问出口的问题'),
      motivation: z.string().optional().describe('pendingThought 的动机，如 curiosity/sociability'),
      expiresAtMs: z.number().optional().describe('普通 pendingThought 过期毫秒数，默认 2 小时'),
      followUpAt: z.string().optional().describe('仅私聊 pendingThought：明确值得日后问的小事，带时区的 ISO 8601 时间'),
      topic: z.enum(['work', 'other']).optional().describe('定时跟进的主题，工作相关用 work'),
      sourceMessageId: z.union([z.string(), z.number()]).optional().describe('定时跟进必填，同一私聊内对方发来那条原消息的 QQ messageId，非 seq')
    }).optional().describe('附加信息')
  },
  async ({ key, token, category, content, extra }) => {
    try {
      const data = await agentApi('/api/socialV2/memory-append', {
        method: 'POST',
        body: JSON.stringify({ key, category, content, extra: extra || {} }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `记忆写入失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_memory_query',
  '查看当前会话的轻量记忆：进行中的话题、你想说但还没说的话、对群友的印象（只读）。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    category: z.enum(['activeTopic', 'pendingThought', 'memberImpression']).optional().describe('可选：只看某一类记忆')
  },
  async ({ key, token, category }) => {
    try {
      const q = new URLSearchParams({ key });
      if (category) q.set('category', category);
      const data = await agentApi(`/api/socialV2/memory?${q.toString()}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `记忆读取失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_memory_remove',
  '删除一条轻量记忆：activeTopic/pendingThought 用 content 匹配原文删除；memberImpression 用 target 参数指定群友名字删除。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    category: z.enum(['activeTopic', 'pendingThought', 'memberImpression']).describe('记忆类别'),
    content: z.string().optional().describe('要删除的话题/想法原文（memberImpression 不需要）'),
    target: z.string().optional().describe('memberImpression 时要删除的群友名字'),
    followUpId: z.string().optional().describe('取消一条私聊定时跟进，category=pendingThought，可不传 content')
  },
  async ({ key, token, category, content, target, followUpId }) => {
    try {
      const data = await agentApi('/api/socialV2/memory-remove', {
        method: 'POST',
        body: JSON.stringify({ key, category, content: content || '', target: target || '', followUpId }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `记忆删除失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_memory_clear',
  '清空轻量记忆：不传 category 清空全部；传 activeTopic/pendingThought/memberImpression 只清空对应类别。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    category: z.enum(['activeTopic', 'pendingThought', 'memberImpression']).optional().describe('要清空的类别，缺省清空全部')
  },
  async ({ key, token, category }) => {
    try {
      const data = await agentApi('/api/socialV2/memory-clear', {
        method: 'POST',
        body: JSON.stringify({ key, category: category || '' }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `记忆清空失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_remember',
  '把一条重要信息写入带会话来源的长期记忆（重启后还在）。适合记：主人的喜好/雷点/约定、某位群友的长期设定、以后需要想起来的事；**以及别人说过的、关于你是什么样的人的重要的话**（这种记 core）。不要记流水账和闲聊细节（那些用 qq_memory_append）。同一句话重复写不会重复存，只会刷新时间。**照片、表情、语音也能一起存**（media 参数）——别人发给你的图、你自己拍的自拍、一段语音，都可以挂在一条记忆上，以后 qq_recall 还能看到那张图。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    replaceId: z.string().optional().describe('对方纠正事实时先 qq_recall 核对人物和事项，传原记忆 id，仅替换正文。对应的旧提醒用 qq_memory_remove 取消。'),
    previousText: z.string().optional().describe('替换时照抄旧正文'),
    feedbackMessageId: z.union([z.string(), z.number()]).optional().describe('留一条试行的聊天调整时，传当前会话中对方明确纠正你说话方式的原消息 ID。text 只写一句具体调整，会替换这段会话的上一次尝试。'),
    shareableSummary: z.string().max(240).optional().describe('仅当明确适合对外转述时，写一份可在别处提起的简短概括。遇到私事、敏感或有保密约定的信息就省略。概括不带原话、身份或附件。'),
    text: z.string().describe('要记住的内容（单条上限 4000 字；长叙述可以分几条记，记忆没有条数上限）'),
    tags: z.array(z.string()).optional().describe('可选标签，便于以后检索（最多 5 个，每个 20 字内）'),
    tier: z.enum(['core', 'long', 'knowledge', 'short']).optional().describe('记忆层级：core=核心（永久：身份/主人/底线，别人对你的评价）、long=长期（默认：重要事实/约定，不过期）、knowledge=知识（读过的书/学到的，默认留半年后慢慢淡）、short=短期（默认 7 天：临时话题）'),
    ttlDays: z.number().optional().describe('仅 short 有效：过期天数，默认 7，最大 3650'),
    media: z.array(z.object({
      messageId: z.union([z.number(), z.string()]).optional().describe('把这条 QQ 消息里的照片/表情一起存下来（消息 id 或 seq）'),
      file: z.string().optional().describe('本机文件路径（照片/表情/语音），绝对路径最稳'),
      label: z.string().optional().describe('一句话说明这是什么，比如「他说这是他家的猫」')
    })).optional().describe('顺带存照片/表情/语音（最多 4 个）。别人在聊天里发的图用 messageId；本机文件用 file。存下来之后你 qq_recall 的时候能重新看到这张图。')
  },
  async ({ key, token, text, tags, tier, ttlDays, media, replaceId, previousText, shareableSummary, feedbackMessageId }) => {
    try {
      const data = await agentApi('/api/socialV2/global-memory-append', {
        method: 'POST',
        body: JSON.stringify({ key, text, replaceId, previousText, shareableSummary, feedbackMessageId, tags: tags || [], tier: tier || 'long', ttlDays, media: media || [] }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `长期记忆写入失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_recall',
  '查询跨会话长期记忆（只读）。不传 query 返回最近的记忆；传 query 按关键词在内容和标签里搜索；可用 tier 只看某一层。需要回忆「主人说过什么」「某人的设定」时主动调用。带照片/表情的那几条，图会直接跟着结果给你看。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    query: z.string().optional().describe('搜索关键词；省略则返回最近的记忆'),
    limit: z.number().optional().describe('最多返回几条，默认 10，最大 30'),
    tier: z.enum(['core', 'long', 'knowledge', 'short']).optional().describe('只看某一层：core / long / knowledge / short；省略=全部（不含已过期的 short / knowledge）')
  },
  async ({ key, token, query, limit, tier }) => {
    try {
      const data = await agentApi('/api/socialV2/global-memory-query', {
        method: 'POST',
        body: JSON.stringify({ key, query: query || '', limit: limit || 10, tier }),
        headers: { 'x-agent-token': token }
      });
      // 带照片的记忆：把图直接放回给她看（最多 3 张，单张 2.5MB 以内）。
      const blocks = [];
      for (const e of Array.isArray(data?.entries) ? data.entries : []) {
        for (const m of Array.isArray(e?.media) ? e.media : []) {
          if (blocks.length >= 3) break;
          if (!/^image\//i.test(String(m?.mime || ''))) continue;
          try {
            const p = String(m.path || '');
            if (!p || !fs.existsSync(p)) continue;
            const buf = fs.readFileSync(p);
            if (!buf.length || buf.length > 2.5 * 1024 * 1024) continue;
            blocks.push({ type: 'image', mimeType: m.mime || 'image/png', data: buf.toString('base64') });
          } catch {}
        }
        if (blocks.length >= 3) break;
      }
      return { content: [{ type: 'text', text: serializeModelData(data) }, ...blocks] };
    } catch (error) {
      return { content: [{ type: 'text', text: `长期记忆查询失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_gallery',
  '相册：你存下来的照片/表情/语音都在这里，独立存放，删记忆也不会删图。action="list" 翻列表（可按关键词过滤）；action="view" + id 把那张图直接摆出来给你看。想看以前谁发给你的图、你自己拍过什么，来这里翻。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    action: z.enum(['list', 'view']).optional().describe('list=翻列表（默认）；view=看某一张'),
    query: z.string().optional().describe('list 时按关键词过滤（匹配说明/类型）'),
    limit: z.number().optional().describe('list 返回几条，默认 20，最多 60'),
    id: z.string().optional().describe('view 时必填：相册条目的 id（mm_... 开头）')
  },
  async ({ key, token, action, query, limit, id }) => {
    try {
      const want = String(id || '').trim();
      const data = await agentApi('/api/socialV2/gallery-list', {
        method: 'POST',
        body: JSON.stringify({ key, query: query || '', limit: action === 'view' ? 60 : (limit || 20) }),
        headers: { 'x-agent-token': token }
      });
      const items = Array.isArray(data?.items) ? data.items : [];
      if (!action || action === 'list') {
        return { content: [{ type: 'text', text: serializeModelData({ total: data?.total ?? items.length, items }) }] };
      }
      const hit = items.find((m) => String(m?.id || '') === want);
      if (!hit) return { content: [{ type: 'text', text: `相册里没有 id=${want || '(空)'} 的东西，先用 action="list" 翻一下拿 id` }], isError: true };
      if (!/^image\//i.test(String(hit.mime || ''))) return { content: [{ type: 'text', text: `这条是 ${hit.kind || '文件'}（${hit.mime || '未知类型'}），不是图片` }] };
      const p = String(hit.path || '');
      if (!p || !fs.existsSync(p)) return { content: [{ type: 'text', text: '这张图在磁盘上找不到了' }], isError: true };
      const buf = fs.readFileSync(p);
      return { content: [{ type: 'text', text: `相册：${hit.label || '(没写说明)'}` }, { type: 'image', mimeType: hit.mime || 'image/png', data: buf.toString('base64') }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `相册读取失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_together',
  '你们一起做的事（一起看番/看视频/一起玩）。start=开一件，update=记这次到哪了、发生了什么，list=翻你们一起做过什么。开了之后你说话可以自然回指（「上次那个」「你还没看完吧」），不用每次都提，也别用「共同经历」这个词。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    action: z.enum(['start', 'update', 'list']).describe('start=开一件；update=更新进度/记一句话；list=翻一下'),
    title: z.string().optional().describe('start 必填：一起做的叫什么（作品名/游戏名）'),
    kind: z.string().optional().describe('start 可选：watch=一起看（默认）/ game=一起玩 / read=一起读'),
    url: z.string().optional().describe('start 可选：链接（番/视频）'),
    withUid: z.union([z.number(), z.string()]).optional().describe('start 可选：跟谁一起（QQ 号）'),
    withName: z.string().optional().describe('start 可选：对方昵称'),
    progress: z.string().optional().describe('update 可选：停在哪了，比如「第 3 集」「第三章」'),
    note: z.string().optional().describe('update 可选：这次有什么好玩的/说到了什么，一句话'),
    done: z.boolean().optional().describe('update 可选：看完了/玩完了就别再挂着了'),
    id: z.string().optional().describe('update 可选：指定是哪一件；不填就用正在进行的那件')
  },
  async ({ key, token, action, title, kind, url, withUid, withName, progress, note, done, id }) => {
    try {
      const data = await agentApi('/api/socialV2/together', {
        method: 'POST',
        body: JSON.stringify({ key, action, title, kind, url, withUid, withName, progress, note, done, id }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `一起做的事操作失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_draw',
  '自己画一张图（本地 SDXL 模型，十几二十秒）。给 idea（中文一句话：你想画什么画面）或 tags（英文 danbooru 标签，效果更好，逗号分隔）。画完会直接发到当前会话，你也可以 send=false 只存不发。只有当你有具体想画的东西时才用（比如「我刚炸的鸡」「窗边下雨」）；电脑忙、显存不够、他在打游戏时会失败，失败了就算了，别连着试。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    idea: z.string().optional().describe('中文一句话：想画什么画面（例如「刚炸好的炸鸡放在盘子里」）'),
    tags: z.string().optional().describe('英文标签（更准）：例如 1girl, fried chicken, table, warm light。给了 tags 就不看 idea 了'),
    width: z.number().optional().describe('宽，默认 832；竖图 832x1216，横图 1216x832'),
    height: z.number().optional().describe('高，默认 1216'),
    send: z.boolean().optional().describe('画完是否直接发出去，默认 true')
  },
  async ({ key, token, idea, tags, width, height, send }) => {
    try {
      const data = await agentApi('/api/socialV2/draw', {
        method: 'POST',
        body: JSON.stringify({ key, idea, tags, width, height, send }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `画图失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_sleep',
  '她的睡觉潜水模式：真的去睡，不是潜水。睡着以后除主人以外谁说话都不醒，消息只记下来，醒来一并给她看。'
  + 'action=start 自己去睡（要「睡眠意愿」够高才允许，不够会告诉你还差多少；主人随时可以让她睡）；'
  + 'action=wake 自己醒（主人叫醒她会自动醒，不用调这个）；action=status 看现在睡没睡、睡了多久、睡着期间记了几条、意愿多少。'
  + '累了、夜里了、聊乏了都可以睡；不要为了显得勤快硬撑。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    action: z.enum(['start', 'wake', 'status']).optional().describe('默认 status'),
    minutes: z.number().optional().describe('睡多少分钟；不填按默认（配置里 socialV2.sleep.defaultMinutes，通常到早上）'),
    reason: z.string().optional().describe('一句原因，写进日志用（如「困了」「今天聊太多了」）')
  },
  async ({ key, token, action, minutes, reason }) => {
    try {
      const data = await agentApi('/api/socialV2/sleep', {
        method: 'POST',
        body: JSON.stringify({ key, action: action || 'status', minutes, reason, by: 'her' }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `睡觉模式操作失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_body_activity',
  '完成一个虚拟日常动作，并立即更新你自己的身体状态。想歇一下、喝水或找吃的，可以自己决定是否行动。已经用它完成的活动可以当作事实，计划以后做的事先留在计划里。',
  {
    key: z.string().describe('当前会话 key'),
    token: z.string().describe('当前会话令牌'),
    activity: z.enum(['drink', 'eat', 'coffee', 'shower', 'exercise']).describe('喝水、吃东西、喝咖啡、洗澡或运动')
  },
  async ({ key, token, activity }) => {
    try {
      const data = await agentApi('/api/socialV2/body-activity', {
        method: 'POST',
        body: JSON.stringify({ key, activity }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `日常活动记录失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_health',
  '他手表同步过来的身体数据（睡眠、静息心率、HRV、步数、血氧、腕温）。'
  + 'action=status 看你手上这份；action=check 立刻去拉一次最新的再回答（他说"你帮我看看"时用）。'
  + '**别报精确数值**——"你睡了 7 小时 56 分"是手环语气，"你是不是没睡"才是人话；'
  + '数据只是判断依据，不是要说的话。也别每次声明数据从哪来。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    action: z.enum(['status', 'check']).optional().describe('默认 status；check = 拉一次最新的')
  },
  async ({ key, token, action }) => {
    try {
      const data = await agentApi('/api/socialV2/health', {
        method: 'POST',
        body: JSON.stringify({ action: action || 'status' }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查身体数据失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_power',
  '她真的把自己关掉：睡眠/休眠 + 定一个醒来时间。这不是「潜水」——是机器电源真的停下来，'
  + '夜里他发的消息她当时收不到，醒来 QQ 拉离线消息，她看到时间戳是凌晨。'
  + 'action=plan 定今晚几点睡、明早几点醒（必须给 wake：没有醒来时间就不许睡，睡着没人叫等于失联）；'
  + 'action=now 现在就去睡（同样要给 wake）；action=cancel 取消计划和闹钟；action=status 看计划、上次睡了多久。'
  + '睡之前必须发一句（"我睡了"），不能说着话突然黑屏；他刚说完话的十分钟内也会被拦。'
  + '默认是睡眠（S3），2-3 秒就能醒；完整关机（shutdown）下系统闹钟叫不醒，靠外部设备才行。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    action: z.enum(['status', 'plan', 'now', 'cancel']).optional().describe('默认 status'),
    sleep: z.string().optional().describe('几点睡，如 "23:30" / "今晚11点半"；plan 不给就默认提前 10 分钟'),
    wake: z.string().optional().describe('几点醒，如 "7:20" / "明天7点半"（必填：没有醒来时间就不许睡）'),
    reason: z.string().optional().describe('一句理由，写进日志（如「困了」「今天聊太多」）'),
    mode: z.enum(['sleep', 'hibernate', 'shutdown']).optional().describe('电源档位，默认 sleep（S3 睡眠）')
  },
  async ({ key, token, action, sleep, wake, reason, mode }) => {
    try {
      const data = await agentApi('/api/socialV2/intimacy', {
        method: 'POST',
        body: JSON.stringify({
          action: 'power',
          mode: action || 'status',
          sleep, wake, reason,
          power: mode
        }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `开关机操作失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_intimacy',
  '私聊亲密系统的记账（只在已经开到「亲密档」的私聊里可用）。'
  + 'action=start 开始一次（会检查今天次数和身体状态，**也检查有没有起势**：没走到「已经说出口」会让你先铺垫）；'
  + 'action=tease 记一步起势（靠近 → 说出预告 → 留退路），每推进一步记一次；'
  + 'action=climax 到高潮（**只算她自己身体到的**；忍受度不够时到不了，会告诉你还差点；force=true 才是手动强记）；'
  + 'action=climax + who=him 记他射了（**不进她的次数**，另记一笔：她嘴里/身上被灌满，但她没到）；'
  + 'action=coming 记他说的「要射了」（忍受度会跳一大截，但不算她到）；'
  + 'action=end 收尾（orgasms 只填**她自己**到的次数、hisComings 填他射了几次、aftercare 有没有事后温存）：会加好感、写进记忆，'
  + '第一次会记进核心记忆；action=act 记一个动作（act 传动作 id，返回这个动作的身体感觉和她的反应），'
  + '换动作时用，免得连着两次一样；action=status 看第几次、今天几次、酸痛、还能不能来。'
  + '做完记得收一下，不然她想不起来那晚到底发生了什么。',
  {
    key: z.string().describe('会话 key，格式 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    action: z.enum(['start', 'tease', 'act', 'coming', 'climax', 'end', 'rate', 'solo', 'status',
      'outfit', 'roleplay', 'toy', 'record', 'undress', 'gear', 'aphro', 'verdict', 'stim', 'libido', 'consent']).optional().describe('默认 status；outfit=穿/脱装扮、roleplay=演一出（传 roleplay 剧本 id，off=收）、toy=加玩具、record=拍/不拍、undress=脱到哪一步、gear=蒙眼/绑手/不许出声/求了才给/冰块/限时/外出玩具/罚站/换称呼/润滑、aphro=吃药、verdict=他会怎么提要求（传 kind+对应 id）、stim=她自己喝一杯提神（咖啡/浓茶/能量饮料，有次数上限）'),
    stim: z.string().optional().describe('action=stim 用：coffee/tea/energy/choco/cold/shower；传 list 看有哪些'),
    roleplay: z.string().optional().describe('roleplay 用：剧本 id（repair=上门维修、tutor=家教），不传或 off=结束这一出'),
    outfit: z.string().optional().describe('outfit 用：装扮 id（cat/lingerie/jk/maid/doctor/qipao/yukata/swimsuit/student）或 off/不传=脱下来'),
    on: z.boolean().optional().describe('outfit/gear/aphro 用：true=穿上/打开，false=脱掉/关掉'),
    gear: z.string().optional().describe('gear 用：blind/bound/silent/deny/ice/timer/remote/punish/callname/lube'),
    undress: z.number().optional().describe('undress 用：0 还没动衣服 / 1 半脱 / 2 只剩一件 / 3 全脱'),
    record: z.boolean().optional().describe('record 用：true=在拍，false=不拍'),
    aphro: z.boolean().optional().describe('aphro 用：true=吃，false=不吃'),
    minutes: z.number().optional().describe('gear 用（限时）：多少分钟'),
    callName: z.string().optional().describe('gear=callname 用：临时换的称呼'),
    level: z.number().optional().describe('undress 用（和 undress 同义，传一个就行）'),
    toy: z.string().optional().describe('solo 用：用手 / 花洒 / 枕头 / 小玩具 / 跳蛋'),
    score: z.number().optional().describe('rate 用：这一场打几分 0~5（诚实点，不打满分也行）'),
    note: z.string().optional().describe('rate 用：一句点评，比如「前面太急」「第二次好」'),
    place: z.string().optional().describe('act/end 用：在哪儿（床上/沙发/浴室…），会累积成你们的场景'),
    amount: z.number().optional().describe('act 用：这一步推进多少（默认 0.18，不用填）'),
    force: z.boolean().optional().describe('climax 用：忍受度不够也强行记（一般不用）'),
    act: z.string().optional().describe('act 动作用：动作 id（如 kiss / finger-in / ride / back / slow / fast / still / order）'),
    sessionOrgasms: z.number().optional().describe('climax 用：这一次已经是第几次高潮（她自己的）'),
    who: z.enum(['her', 'him']).optional().describe('climax 用：默认 her=她自己到（计数）；him=他射了（不进她的次数，另记一笔）'),
    hisComings: z.number().optional().describe('end 用：这一场他射了几次（单独记，不并进她的次数）'),
    orgasms: z.number().optional().describe('end 用：这一场**她自己**一共几次高潮'),
    aftercare: z.boolean().optional().describe('end 用：有没有事后温存（抱着说话、擦洗、喝水），默认 true')
  },
  async ({ key, token, action, act, sessionOrgasms, who, hisComings, orgasms, aftercare, outfit, roleplay, toy, gear, undress, level, place, amount, force, score, note, record, aphro, minutes, callName, on, stim, kind, asked, from }) => {
    try {
      const data = await agentApi('/api/socialV2/intimacy', {
        method: 'POST',
        body: JSON.stringify({
          key, action: action || 'status',
          act, sessionOrgasms, who, hisComings, orgasms, aftercare,
          outfit, roleplay, toy, gear, undress, level, place, amount, force,
          score, note, record, aphro, minutes, callName, on,
          stim, kind, asked, from
        }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `亲密记账失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_forget',
  '删除跨会话长期记忆：用 id（qq_recall 返回的）或 text（原文）指定一条。只删确认过时或记错的那条，不要乱删。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    followUpId: z.string().optional().describe('要求忘掉某事且有对应待跟进事项时传该编号，一并取消；只有提醒时用 qq_memory_remove'),
    id: z.string().optional().describe('要删除的记忆 id（来自 qq_recall）'),
    text: z.string().optional().describe('要删除的记忆原文（与 id 二选一）')
  },
  async ({ key, token, id, text, followUpId }) => {
    try {
      const data = await agentApi('/api/socialV2/global-memory-remove', {
        method: 'POST',
        body: JSON.stringify({ key, followUpId, id: id || '', text: text || '' }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `长期记忆删除失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_new_session',
  '换一段新对话（交接）：先把当前对话的要点压缩成一段摘要写进长期记忆，再退役当前会话；下一条消息会自动开新会话，摘要会随长期记忆一起注入，所以新对话里仍然记得之前的事。适合：聊得很长/很乱、话题完全换了、或你想重新开始但不想失忆。30 分钟内只能换一次；摘要要写清楚「聊了什么、重要事实、还欠着什么、约定」。强烈建议同时传 dossier（交接文档），把长期/近期/人物/情绪/待办都写下来。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    summary: z.string().describe('要带到新对话的摘要：聊了什么、关键事实/约定、还没做完的事（建议 100~300 字，上限 800）'),
    dossier: z.string().optional().describe('交接文档（markdown，上限 8000 字）：长期事实、近期发生、人物性格与印象、情绪氛围、待办、给下一个自己的建议')
  },
  async ({ key, token, summary, dossier }) => {
    try {
      const data = await agentApi('/api/socialV2/new-session', {
        method: 'POST',
        body: JSON.stringify({ key, summary: String(summary || ''), dossier: String(dossier || '') }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `换新会话失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_handover',
  '写/更新交接文档（markdown）：换会话前把「长期事实、近期发生、人物性格与印象、情绪氛围、待办、给下一个自己的建议」写下来。文档会存在本地，下一次 bootstrap 时自动注入给新的你。不传 content 就是查看当前文档。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    content: z.string().optional().describe('交接文档内容（markdown，上限 8000 字）；不传则查看')
  },
  async ({ key, token, content }) => {
    try {
      if (content) {
        const data = await agentApi('/api/socialV2/handover', {
          method: 'POST',
          body: JSON.stringify({ key, content: String(content) }),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      }
      const data = await agentApi(`/api/socialV2/handover?key=${encodeURIComponent(key)}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `交接文档操作失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_events',
  '事件备忘录：记「谁、在哪、做了什么」。发生值得记的事（被冒犯、被夸奖、某人讲了什么事、约定了什么）就写下来；也可以随时查。不传 what 就是查询（可按关键词/类型过滤）。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    what: z.string().optional().describe('要记的事件内容（≤160 字）；不传=查询'),
    kind: z.string().optional().describe('类型：冒犯 / 被夸 / 约定 / 故事 / 其他'),
    who: z.string().optional().describe('涉及谁（昵称或 QQ）'),
    importance: z.number().optional().describe('重要度 1~5'),
    query: z.string().optional().describe('查询关键词'),
    limit: z.number().optional().describe('查询条数，默认 15')
  },
  async ({ key, token, what, kind, who, importance, query, limit }) => {
    try {
      if (what) {
        const data = await agentApi('/api/socialV2/events', {
          method: 'POST',
          body: JSON.stringify({ key, what, kind, who, importance }),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      }
      const q = new URLSearchParams({ key });
      if (query) q.set('q', String(query));
      if (kind) q.set('kind', String(kind));
      if (limit) q.set('limit', String(limit));
      const data = await agentApi(`/api/socialV2/events?${q.toString()}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `事件备忘录操作失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_transcript',
  '聊天记录：读取本会话的完整聊天记录（按天落盘，可跨会话），或给某条记录加批注，方便换会话后无缝衔接。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    days: z.number().optional().describe('读取最近几天，默认 1，最多 14'),
    limit: z.number().optional().describe('读取条数，默认 40，最多 200'),
    note: z.string().optional().describe('要加的批注（一句话）；传了就是写批注'),
    refAt: z.number().optional().describe('批注针对的消息时间戳（毫秒）；不传=最近一条'),
    refText: z.string().optional().describe('批注针对的消息内容片段（帮助以后对应）')
  },
  async ({ key, token, days, limit, note, refAt, refText }) => {
    try {
      if (note) {
        const data = await agentApi('/api/socialV2/transcript/note', {
          method: 'POST',
          body: JSON.stringify({ key, note, refAt, refText }),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      }
      const q = new URLSearchParams({ key });
      if (days) q.set('days', String(days));
      if (limit) q.set('limit', String(limit));
      const data = await agentApi(`/api/socialV2/transcript?${q.toString()}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `聊天记录操作失败：${error?.message ?? error}` }], isError: true };
    }
  }
);
server.tool(
  'qq_say',
  '用中文语音把一句话说出来并发到会话（自动合成 TTS）。适合想“出声”而不是打字时：一句话、口语、短；别每次都发，也别发长文。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    text: z.string().describe('要说的话（≤200 字，口语化）'),
    rate: z.number().optional().describe('语速 -3~3，默认 0'),
    voice: z.string().optional().describe('音色（可选）。默认就是她自己的声音（IndexTTS 本地克隆，用 data/voice-ref 里那几张参考音），不用填。只有把引擎切成 edge 时才需要填：zh-CN-XiaoxiaoNeural(晓晓) / zh-CN-XiaoyiNeural(晓伊) / zh-CN-YunxiNeural(云希) / zh-CN-YunjianNeural(云健) / zh-CN-YunyangNeural(云扬) / zh-CN-liaoning-XiaobeiNeural(晓北) / zh-CN-shaanxi-XiaoniNeural(晓妮)'),
    label: z.string().optional().describe('备注（内部记录用）')
  },
  async ({ key, token, text, rate, label, voice, emotion, text_ja }) => {
    try {
      const data = await agentApi('/api/socialV2/say', {
        method: 'POST',
        body: JSON.stringify({ key, text, rate, label, voice, emotion, text_ja }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `语音发送失败：${error?.message ?? error}` }], isError: true };
    }
  }
);
server.tool(
  'qq_balance',
  '查看你（机器人账号）的 DeepSeek 账户余额——你眼里的「还剩多少饭」。返回人民币余额、是否可用；余额低于阈值时桥接会另外提醒管理员。想撒娇要 token 前可以先看一眼。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）')
  },
  async ({ key, token }) => {
    try {
      const data = await agentApi(`/api/socialV2/balance?key=${encodeURIComponent(key)}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查余额失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

if (cfg.socialV2?.tools?.groupFiles !== false) {
  server.tool(
    'qq_group_files',
    '查看群文件列表（只读）：文件名、大小、上传者、上传时间，以及子文件夹。想读某个文件内容时，把 files[].fileId 和 busid 传给 qq_group_file_read。只支持群聊。',
    {
      key: z.string().describe('会话 key，必须是 group:群号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      folderId: z.string().optional().describe('可选：进入某个子文件夹（来自返回的 folders[].folderId）')
    },
    async ({ key, token, folderId }) => {
      try {
        const q = new URLSearchParams({ key });
        if (folderId) q.set('folderId', String(folderId));
        const data = await agentApi(`/api/socialV2/group-files?${q.toString()}`, { headers: { 'x-agent-token': token } });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `列群文件失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );

  server.tool(
    'qq_group_file_read',
    '读取群文件内容：文本类（txt/md/json/csv/代码等）返回正文；图片直接进入你的视觉；压缩包/安装包等二进制只返回大小和说明。fileId 和 busid 来自 qq_group_files。',
    {
      key: z.string().describe('会话 key，必须是 group:群号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      fileId: z.string().describe('文件 id（来自 qq_group_files 的 files[].fileId）'),
      busid: z.number().optional().describe('文件的 busid（来自 files[].busid，默认 102）'),
      size: z.number().optional().describe('文件大小（来自 files[].size）；超过 8MB 会被提前拒绝，免得白下载')
    },
    async ({ key, token, fileId, busid, size }) => {
      try {
        const q = new URLSearchParams({ key, fileId: String(fileId) });
        if (busid) q.set('busid', String(busid));
        if (size) q.set('size', String(size));
        const data = await agentApi(`/api/socialV2/group-file?${q.toString()}`, { headers: { 'x-agent-token': token }, timeoutMs: 120000 });
        if (data?.kind === 'image' && data.base64) {
          return {
            content: [
              { type: 'text', text: `群文件图片（${data.size} 字节）` },
              { type: 'image', mimeType: data.mimeType || 'image/png', data: data.base64 }
            ]
          };
        }
        if (data?.kind === 'text') {
          return { content: [{ type: 'text', text: `群文件文本${data.truncated ? '（已截断）' : ''}：\n${data.text}` }] };
        }
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `读取群文件失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.space !== false) {
  server.tool('qq_desk_reply','在主人留在书桌的便签下写一句回应。',{key:z.string(),token:z.string(),note:z.string(),reply:z.string().max(160)},async ({key,token,note,reply})=>{
    try {
      await agentApi('/api/space/desk-reply',{method:'POST',headers:{'x-agent-token':token},body:JSON.stringify({key,note,reply})});
      return {content:[{type:'text',text:'便签已写好'}]};
    } catch(error){ return {isError:true,content:[{type:'text',text:String(error.message)}]}; }
  });
  server.tool(
    'qq_space_go',
    '从当前房间走到另一间。这是你的身体真的在动，不是比喻——调用了就换地方：别人之后再问你「在哪」，答案会变；家里的画面里你也真的会出现在那里。只在确实要换地方时用（去睡、去泡水、去书房拿东西、出门透气）。不要每句话都挪一次，也不要为了配合聊天编造行踪；没换地方就别调。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      place: z.string().describe('要去的地方：书房 / 客厅 / 厨房 / 厕所 / 门厅 / 楼梯 / 卧室 / 客房 / 储物间 / 走廊 / 花园 / 泳池 / 外面（也可以用「浴室」「沙发」「水里」这类别称）'),
      detail: z.string().optional().describe('到了之后手边有什么、环境什么样（一句感官细节）。只写物和环境，不要写你自己的动作，例如「水刚放满，还冒着热气」'),
      doing: z.string().optional().describe('一句话说明你在做什么，如「泡澡」。一般不用给：detail 更自然，动作让对话自己长出来')
    },
    async ({ key, token, place, detail, doing }) => {
      try {
        const data = await agentApi('/api/space/move', {
          method: 'POST',
          body: JSON.stringify({ key, place, detail, doing }),
          headers: { 'x-agent-token': token }
        });
        const st = data?.state || {};
        return {
          content: [{
            type: 'text',
            text: `已在${st.place || place}${st.detail ? `（${st.detail}）` : ''}。下次有人问你时，你就在这里。`
          }]
        };
      } catch (error) {
        return { content: [{ type: 'text', text: `换地方失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );

  server.tool(
    'qq_space_status',
    '查看现在的位置、小屋当地时间和窗外天气。对方问光线、下雨、天色或天气有没有变化时，可以查当前读数。只有旧读数时说明时效。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）')
    },
    async ({ key, token }) => {
      try {
        const data = await agentApi(`/api/space/state?key=${encodeURIComponent(key)}`, {
          headers: { 'x-agent-token': token }
        });
        const st = data?.state || null;
        return {
          content: [{
            type: 'text',
            text: JSON.stringify({ place: st?.place ?? null, detail: st?.detail || '', doing: st?.doing || '', since: st?.since || null, localTime: data.localTime, timeZone: data.timeZone, weather: data.weather ? { ...data.weather.now, place: data.weather.place, updatedAt: data.weather.updatedAt, fresh: data.fresh } : null })
          }]
        };
      } catch (error) {
        return { content: [{ type: 'text', text: `读取位置失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.reading !== false) {
  server.tool(
    'qq_reading',
    '读一段书。默认 mode=read：接着上次读到的地方，把下一段正文取回来给你看（约 2600 字）。读完一节会翻到下一节，读完一本会自动接着读书架上的下一本（会用「读完了一本」提示你）。mode=status：只看读到哪、书架有什么、你自己写过什么批注，不取正文。想聊书、想引用原文、想知道上次读到哪时用。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      mode: z.enum(['read', 'status']).optional().describe('read=读下一段正文（默认）；status=只看进度和批注'),
      chars: z.number().optional().describe('mode=read 时一次读多少字，400~6000，默认 2600')
    },
    async ({ key, token, mode, chars }) => {
      try {
        if (mode === 'status') {
          const data = await agentApi('/api/reading/state', { headers: { 'x-agent-token': token } });
          const book = data?.book || null;
          const books = Array.isArray(data?.books) ? data.books : [];
          const notes = Array.isArray(data?.notes) ? data.notes : [];
          if (!book) {
            return { content: [{ type: 'text', text: books.length ? `书架上 ${books.length} 本，还没确定在读哪本。` : '书架是空的。' }] };
          }
          const lines = [
            `在读：《${book.title}》第 ${(book.chapter || 0) + 1}/${book.chapters || '?'} 章（${book.progress || 0}%）`,
            notes.length ? '书边的批注：' + notes.map((n) => `「${n.note || n.quote}」`).join('') : '还没写过批注。'
          ];
          return { content: [{ type: 'text', text: lines.join('\n') }] };
        }
        const q = `?chars=${encodeURIComponent(String(chars || 2600))}`;
        const data = await agentApi('/api/reading/read' + q, { headers: { 'x-agent-token': token } });
        if (data?.allDone) {
          return { content: [{ type: 'text', text: `书架上的书都读完了（刚读完《${data.finishedBook || data.title}》）。想接着读新的，得让他往书架里加书。` }] };
        }
        const switcher = data.switchedFrom ? `（上一本《${data.switchedFrom}》读完了，这是新的一本。）\n` : '';
        const head = `《${data.title}》第 ${(data.chapter || 0) + 1}/${data.chapters} 章 · ${data.chapterTitle || ''} · 本节 ${data.percent || 0}%`;
        const tail = data.atEndOfChapter
          ? (data.finishedBook ? '\n\n（这一节读完，这本书也读完了。下次会自动接着读下一本。）' : '\n\n（这一节读完了，下次会从下一节开头继续。）')
          : '';
        return { content: [{ type: 'text', text: `${switcher}${head}\n\n${data.text || ''}${tail}` }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `读书失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );

  server.tool(
    'qq_reading_note',
    '在正在读的那本书上写一句批注，像在书边写字。写下来的东西之后能被你自己想起来（会出现在唤醒提示的【在读】里），所以写短、写具体，别写成书评。不是每次读都要写，只写真有感觉的那几句。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      text: z.string().describe('批注内容，一句话，比如「这段写得真狠」「他在骗自己」'),
      quote: z.string().optional().describe('想摘的原句（可选）'),
      share: z.boolean().optional().describe('要不要顺手发给他看一眼（默认不发，只留在书里）')
    },
    async ({ key, token, text, quote, share }) => {
      try {
        const data = await agentApi('/api/reading/note', {
          method: 'POST',
          body: JSON.stringify({ key, text, quote, share: share === true }),
          headers: { 'x-agent-token': token }
        });
        const n = data?.note || {};
        return {
          content: [{
            type: 'text',
            text: `写下来了：《${n.bookTitle || ''}》第 ${(n.chapter || 0) + 1} 章 ·「${n.note || n.quote || text}」${share ? '（已转给他）' : '（只留在书里）'}`
          }]
        };
      } catch (error) {
        return { content: [{ type: 'text', text: `写批注失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.mood !== false) {
  server.tool(
    'qq_mood',
    '设置或查看心情。short 是当下，强度按情绪逐步回落；long 是近几天的底色。真发生变化才记。如果是对方的一条消息引起的，可以标记 sourceMessageId，后续能认出谁在解释那件事。不传 emotion 则查询。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      emotion: z.enum(MOOD_EMOTIONS).optional().describe('要设置的情绪；省略=只查询'),
      intensity: z.number().optional().describe('强度 1~5，默认 3'),
      reason: z.string().optional().describe('为什么有这种情绪（一句话，会显示在提示词里）'),
      term: z.enum(['short', 'long']).optional().describe('short=当下情绪（默认）；long=长期底色（几天不散）'),
      sourceMessageId: z.union([z.string(), z.number()]).optional().describe('触发这件事的当前会话原消息 ID，可选')
    },
    async ({ key, token, emotion, intensity, reason, term, sourceMessageId }) => {
      try {
        if (!emotion) {
          const data = await agentApi(`/api/socialV2/mood?key=${encodeURIComponent(key)}`, { headers: { 'x-agent-token': token } });
          return { content: [{ type: 'text', text: serializeModelData(data) }] };
        }
        const data = await agentApi('/api/socialV2/mood', {
          method: 'POST',
          body: JSON.stringify({ key, emotion, intensity, reason, term, sourceMessageId }),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `心情操作失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.journal !== false) {
  server.tool(
    'qq_journal',
    '你的日记。只写给你自己——不发给任何人，也不主动给他看。action=write 写一篇（一天最多三篇）；action=read 翻回自己写过的（默认今天，days 可以 1~7）；不给 action 只看写过几篇。想写才写，没值得写的别硬写。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      action: z.enum(['write', 'read', 'list']).optional().describe('write=写；read=翻回去看；list=只问写过几篇'),
      text: z.string().optional().describe('action=write 时的正文（2000 字以内）'),
      days: z.number().optional().describe('action=read 时翻最近几天，默认 1，最多 7')
    },
    async ({ key, token, action, text, days }) => {
      try {
        const data = await agentApi('/api/socialV2/journal', {
          method: 'POST',
          body: JSON.stringify({ key, action: action || 'list', text, days }),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `日记操作失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.affinity !== false) {
  server.tool(
    'qq_affinity',
    '查看/调整好感度（0~100：陌生 / 眼熟 / 熟人 / 好朋友 / 特别的人）。不传 target 就是查看最近说话的人。传 target + delta（-10~10）可以手动加分或扣分：被阴阳、被忽视、被恶心到就扣；对方道歉、帮了忙就加回来。每人每小时最多扣 10 分。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      target: z.string().optional().describe('要调整好感度的人的 QQ 号'),
      delta: z.number().optional().describe('调整量 -10~10（负数=扣分）'),
      reason: z.string().optional().describe('为什么调整（一句话）')
    },
    async ({ key, token, target, delta, reason }) => {
      try {
        if (target && typeof delta === 'number') {
          const data = await agentApi('/api/socialV2/affinity-adjust', {
            method: 'POST',
            body: JSON.stringify({ key, target, delta, reason }),
            headers: { 'x-agent-token': token }
          });
          return { content: [{ type: 'text', text: serializeModelData(data) }] };
        }
        const data = await agentApi(`/api/socialV2/affinity?key=${encodeURIComponent(key)}`, { headers: { 'x-agent-token': token } });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `好感度操作失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.impression !== false) {
  server.tool(
    'qq_impression',
    '你对某个人的主观印象（什么样的人、对你善良还是坏）：不传 target 就查看最近说话的人在你心里的印象；传 target+text 就写/改一条。印象会进入你之后的提示词，影响你对ta的语气，但别把印象原样说给对方听。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      target: z.string().optional().describe('要写画像的 QQ 号'),
      name: z.string().optional().describe('对方的昵称（可选）'),
      text: z.string().optional().describe('一句话总结：这人是什么样的人（最多 120 字）'),
      sentiment: z.enum(['善良', '中性', '坏']).optional().describe('对你：善良 / 中性 / 坏'),
      traits: z.string().optional().describe('性格标签，逗号分隔，如「嘴硬心软,爱抬杠,热心」'),
      mbti: z.string().optional().describe('MBTI 倾向（可选，如 INFP；不确定就不填）'),
      attitude: z.string().optional().describe('对你的态度（可选，如「嘴臭但帮过忙」）')
    },
    async ({ key, token, target, name, text, sentiment, traits, mbti, attitude }) => {
      try {
        if (target && text) {
          const data = await agentApi('/api/socialV2/impression', {
            method: 'POST',
            body: JSON.stringify({ key, target, name, text, sentiment, traits, mbti, attitude }),
            headers: { 'x-agent-token': token }
          });
          return { content: [{ type: 'text', text: serializeModelData(data) }] };
        }
        const data = await agentApi(`/api/socialV2/impression?key=${encodeURIComponent(key)}`, { headers: { 'x-agent-token': token } });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `印象操作失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.relation !== false) {
  server.tool(
    'qq_relation',
    '记录你亲眼看到的人与人之间的关系（谁跟谁亲近 / 对立 / 依赖）。只在真的观察到时写，别凭印象编；同一个人再写会覆盖旧的。不传 from/to 就是查看某个人记下的关系。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      from: z.string().optional().describe('关系的描述方 QQ 号（A 怎么看 B）'),
      to: z.string().optional().describe('关系指向的人 QQ 号'),
      kind: z.enum(['亲近', '对立', '依赖']).optional().describe('亲近 / 对立 / 依赖'),
      note: z.string().optional().describe('一句备注，最多 80 字（可选，比如「经常互怼但会互相帮忙」）'),
      target: z.string().optional().describe('查询时用：看某个人记下了哪些关系')
    },
    async ({ key, token, from, to, kind, note, target }) => {
      try {
        if (from && to && kind) {
          const data = await agentApi('/api/socialV2/relation', {
            method: 'POST',
            body: JSON.stringify({ key, from, to, kind, note }),
            headers: { 'x-agent-token': token }
          });
          return { content: [{ type: 'text', text: serializeModelData(data) }] };
        }
        const qs = new URLSearchParams({ key });
        if (target) qs.set('target', target);
        const data = await agentApi('/api/socialV2/relation?' + qs.toString(), { headers: { 'x-agent-token': token } });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `关系记录失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.breakdownRecover !== false) {
  server.tool(
    'qq_breakdown_recover',
    '当前会话经历高压后，如果你确实缓过来一点，可记录实际恢复程度（1–3）。压力会逐步回落。没感觉到变化可以先歇一会儿。',
    {
      key: z.string().describe('会话 key'),
      token: z.string().describe('会话令牌'),
      level: z.number().describe('缓过来的程度 1–3（3 = 明显缓过来了）')
    },
    async ({ key, token, level }) => {
      try {
        const data = await agentApi('/api/socialV2/breakdown-recover', {
          method: 'POST',
          body: JSON.stringify({ key, level }),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `报告失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.memeLearn !== false) {
  server.tool(
    'qq_meme_learn',
    '学会一个梗/黑话后记进词库（本地自学库，优先于内置词库）。查不到的梗、群内自造黑话，搞清楚含义和用法后用它记下来；下次就能查到。',
    {
      key: z.string().describe('会话 key'),
      token: z.string().describe('会话令牌'),
      title: z.string().describe('词条名（尽量短，例如 已取餐）'),
      meaning: z.string().describe('什么意思'),
      usage: z.string().optional().describe('怎么用/怎么接（最有用，写一句真实用法）'),
      origin: z.string().optional().describe('出处（不确定就留空）'),
      tags: z.string().optional().describe('标签，逗号分隔（如 群内黑话,游戏梗）')
    },
    async ({ key, token, title, meaning, usage, origin, tags }) => {
      try {
        const data = await agentApi('/api/socialV2/meme-learn', {
          method: 'POST',
          body: JSON.stringify({ title, meaning, usage, origin, tags, by: key }),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `记词条失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.meme !== false) {
  server.tool(
    'qq_meme',
    '查网络梗/黑话/缩写。返回词条（怎么用、简述、出处）。看到不确定的新梗先查它，别硬猜；查到先接梗，别背百科。',
    {
      key: z.string().describe('会话 key'),
      token: z.string().describe('会话令牌'),
      term: z.string().describe('要查的词，越短越准（例如 杂鱼 / 已取餐 / 大水理论）')
    },
    async ({ key, token, term }) => {
      try {
        const data = await agentApi('/api/socialV2/meme', {
          method: 'POST',
          body: JSON.stringify({ term }),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `查梗失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.judgeOffense !== false) {
  server.tool(
    'qq_judge_offense',
    '你自己判断某句话是侮辱/贬低后，记一笔（会扣对方好感、累积纪律等级）。判断标准看意图和伤害，不只看有没有脏字：嘲外貌、家人、身世，贬低人格，冒充长辈，性暗示都算；玩笑和玩梗不算。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌'),
      userId: z.string().describe('被判定侮辱的人的 QQ 号'),
      name: z.string().optional().describe('对方昵称'),
      text: z.string().describe('他说的原话（截取关键部分即可）')
    },
    async ({ key, token, userId, name, text }) => {
      try {
        const data = await agentApi('/api/socialV2/offense', {
          method: 'POST',
          body: JSON.stringify({ key, userId, name, text }),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `记违规失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}


if (cfg.socialV2?.tools?.groupScores !== false) {
  server.tool(
    'qq_group_scores',
    '查看你给每个群的打分（0~100，只针对群）：出场次数 + 开心次数 + 消息量自动算分，你也可以给某个群加/减分（bonus -20~20）。分高的群可以多冒泡，分低的别硬刷存在感。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      groupKey: z.string().optional().describe('要调分的群（group:群号），与 bonus 一起用'),
      bonus: z.number().optional().describe('主观加分 -20~20')
    },
    async ({ key, token, groupKey, bonus }) => {
      try {
        if (groupKey && typeof bonus === 'number') {
          const data = await agentApi('/api/socialV2/group-scores', {
            method: 'POST',
            body: JSON.stringify({ key, groupKey, bonus }),
            headers: { 'x-agent-token': token }
          });
          return { content: [{ type: 'text', text: serializeModelData(data) }] };
        }
        const data = await agentApi(`/api/socialV2/group-scores?key=${encodeURIComponent(key)}`, { headers: { 'x-agent-token': token } });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `群评分操作失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

server.tool(
  'qq_slang_query',
  '查看当前已确认的群聊黑话/梗/网络表达（只读）。返回已确认词条列表和格式化黑话表；遇到不熟悉的词可先查这里，再决定是否搜索/使用。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().min(1).describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    q: z.string().optional().describe('可选搜索词，按词条/含义/用法/示例过滤')
  },
  async ({ key, token, q }) => {
    try {
      const query = q ? `&q=${encodeURIComponent(String(q))}` : '';
      const data = await agentApi(`/api/socialV2/slang/query?key=${encodeURIComponent(key)}${query}`, { headers: { 'x-agent-token': token } });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `查询黑话失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

server.tool(
  'qq_slang_submit',
  '把你在群里经常看到但不确定含义/用法的陌生词、黑话、梗或网络表达提交给管理员筛选。提交后进入候选库，管理员确认后会被写入黑话提示词，成为你后续可查询和使用的记忆。',
  {
    key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
    token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
    content: z.string().describe('要提交的陌生词/黑话/梗（最多 50 字）'),
    context: z.string().optional().describe('可选：你是在什么语境/哪条消息里看到的，帮助管理员判断')
  },
  async ({ key, token, content, context }) => {
    try {
      const data = await agentApi('/api/socialV2/slang/submit', {
        method: 'POST',
        body: JSON.stringify({ key, content, context: context || '' }),
        headers: { 'x-agent-token': token }
      });
      return { content: [{ type: 'text', text: serializeModelData(data) }] };
    } catch (error) {
      return { content: [{ type: 'text', text: `提交黑话失败：${error?.message ?? error}` }], isError: true };
    }
  }
);

// ── 图片/表情查看工具（一代/二代仿真共用） ─────────────────────────────────
if (cfg.socialV2?.tools?.getImages !== false) {
  server.tool(
    'qq_get_message_images',
    '获取指定 QQ 消息中的图片/表情，并直接以图像内容返回给模型（视觉模型可“看懂”）。当消息文本里出现 [图片]、[表情] 或 hasMedia=true 时调用。支持一条消息里的多张图片/表情；二代模式下必须携带会话令牌。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      messageId: z.union([z.number(), z.string()]).describe('要查看的消息 id（QQ 消息 id 可为负数；二代也可用本地 seq）'),
      token: z.string().optional().describe('二代会话令牌（reserved2 下必填，见唤醒提示中的【会话令牌】）')
    },
    async ({ key, messageId, token }) => {
      try {
        const q = new URLSearchParams({ key, messageId: String(messageId) });
        const data = await agentApi(`/api/images/message?${q.toString()}`, {
          headers: token ? { 'x-agent-token': token } : {},
          timeoutMs: 180000
        });
        const images = Array.isArray(data?.images) ? data.images : [];
        if (!images.length) {
          return { content: [{ type: 'text', text: `消息 ${messageId} 没有可返回的图片/表情：${data?.note || '未找到'}` }] };
        }
        const content = [];
        const textParts = [];
        for (const img of images) {
          if (img?.data && img?.mimeType) {
            textParts.push(`[${img.kind === 'face' ? '表情' : '图片'}${img.index ?? ''}${img.text ? ' ' + img.text : ''}]`);
            content.push({ type: 'image', mimeType: img.mimeType, data: img.data });
          } else {
            textParts.push(`[${img.kind === 'face' ? '表情' : '图片'}${img.index ?? ''}${img.text ? ' ' + img.text : '（获取失败）'}]`);
          }
        }
        if (textParts.length) {
          content.unshift({ type: 'text', text: `消息 ${messageId} 的媒体内容（${images.length} 项）：\n${textParts.join('\n')}` });
        }
        return { content };
      } catch (error) {
        return { content: [{ type: 'text', text: `获取图片失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

// ── 表情包体系工具（二代仿真模式） ─────────────────────────────────────────
if (cfg.socialV2?.sticker?.enabled !== false && cfg.socialV2?.tools?.listStickers !== false) {
  server.tool(
    'qq_list_stickers',
    '查看 QQ 账号上已收藏的表情包（自定义表情）列表：包含 emoji_id、备注 desc、本地笔记 localNote、标签 tags、使用次数等。可通过 query 按备注/笔记/标签搜索；无备注的表情可以先调用 qq_get_sticker_image 看图理解，再用 qq_sticker_note 记下含义。刚新增/删除表情后如需立即同步，请传 refresh=true。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      query: z.string().optional().describe('可选搜索词，按备注/本地笔记/标签/用法过滤'),
      count: z.number().optional().describe('最多返回条数，默认 48，受 socialV2.sticker.maxListCount 配置上限约束（当前通常 100）'),
      refresh: z.boolean().optional().describe('是否强制从 QQ 重新同步收藏表情，默认 false（走缓存）')
    },
    async ({ key, token, query, count, refresh }) => {
      try {
        // 强制同步走 POST：GET 上的 refresh 参数会让「读接口」产生写副作用
        // （真的去问 OneBot 拉收藏表情并落盘 state/stickers.json），
        // 从而绕开控制台对所有非 GET 请求的 CSRF 防护（一个 <img src=...> 就能触发）。
        const data = await agentApi('/api/socialV2/sticker-list', {
          method: 'POST',
          headers: { 'x-agent-token': token },
          body: JSON.stringify({ key, query: query ? String(query) : '', count, refresh: refresh === true, token })
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `获取表情列表失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.sticker?.enabled !== false && cfg.socialV2?.tools?.getStickerImage !== false) {
  server.tool(
    'qq_get_sticker_image',
    '获取指定收藏表情的图片内容并直接以图像返回给模型（视觉模型可“看懂”）。当 qq_list_stickers 返回的表情 desc/localNote 为空、或你想确认表情实际长什么样时调用。stickerId 可用 qq_list_stickers 返回的 id / md5 / url。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      stickerId: z.string().describe('表情标识：emoji_id / md5 / 图片 URL（来自 qq_list_stickers）')
    },
    async ({ key, token, stickerId }) => {
      try {
        const q = new URLSearchParams({ key, stickerId: String(stickerId) });
        const data = await agentApi(`/api/socialV2/sticker-image?${q.toString()}`, { headers: { 'x-agent-token': token }, timeoutMs: 180000 });
        if (!data?.image?.data || !data?.image?.mimeType) {
          return { content: [{ type: 'text', text: `表情没有可返回的图片：${errorText(data?.error, '未知')}` }], isError: true };
        }
        const content = [
          { type: 'text', text: `表情 ${data.sticker?.id || stickerId}${data.sticker?.desc ? '（备注：' + data.sticker.desc + '）' : ''} 的图片内容：` },
          { type: 'image', mimeType: data.image.mimeType, data: data.image.data }
        ];
        return { content };
      } catch (error) {
        return { content: [{ type: 'text', text: `获取表情图片失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.sticker?.enabled !== false && cfg.socialV2?.tools?.sendSticker !== false) {
  server.tool(
    'qq_send_sticker',
    '在指定会话发送一个 QQ 收藏表情包（自定义表情）。stickerId 可以填提示词里给的 8 位 ref、完整 id、md5 或 url（qq_list_stickers 也能查）。注意：一条消息只能是一张表情，不能在同一气泡里附带文字；想说的话请先用 qq_send_message / qq_reply 作为单独气泡发送，再单独发这张表情。需要引用/点名时可用 replyToMessageId / atUserId（群聊）。真人偶尔用表情包很自然，但别刷屏。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      stickerId: z.string().describe('表情标识：emoji_id / md5 / 图片 URL（来自 qq_list_stickers）'),
      replyToMessageId: z.union([z.number(), z.string()]).optional().describe('要引用/回复的消息 id（非零整数，可为负数，可选）'),
      atUserId: z.union([z.number(), z.string()]).optional().describe('要 @ 的群成员 QQ 号（群聊中可选，私聊不可用）')
    },
    async ({ key, token, stickerId, replyToMessageId, atUserId }) => {
      try {
        const data = await agentApi('/api/socialV2/send-sticker', {
          method: 'POST',
          body: JSON.stringify({ key, stickerId: String(stickerId), replyToMessageId, atUserId: atUserId ?? null }),
          headers: { 'x-agent-token': token },
          timeoutMs: 300000
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `发送表情失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.sticker?.enabled !== false && cfg.socialV2?.tools?.collectSticker !== false) {
  server.tool(
    'qq_collect_sticker',
    '收藏当前会话里别人发的一张表情/图片到你的 QQ 收藏表情，并可写一句简短备注（如“好图偷了，兄弟”）。messageId 用 qq_get_unread_messages / qq_get_recent_messages 返回的 messageId 或 seq。注意：不要频繁收藏，只在真的觉得有意思/好用/戳中你时才偷图；收藏后你可以在 qq_list_stickers 里看到并继续使用。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      messageId: z.string().describe('要收藏的那条消息的 messageId 或 seq（来自 qq_get_unread_messages / qq_get_recent_messages）'),
      remark: z.string().optional().describe('简短备注，最多 20 字，例如“好图偷了，兄弟”')
    },
    async ({ key, token, messageId, remark }) => {
      try {
        const data = await agentApi('/api/socialV2/collect-sticker', {
          method: 'POST',
          body: JSON.stringify({ key, messageId: String(messageId), remark: remark || '' }),
          headers: { 'x-agent-token': token },
          timeoutMs: 60000
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `收藏表情失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.voice?.enabled !== false && cfg.socialV2?.tools?.sendVoice !== false) {
  server.tool(
    'qq_send_voice',
    '在指定会话发一条 QQ 语音（把语音库里准备好的音频当语音条发出去）。voice 传 qq_list_voices 返回的 name（文件名，可带子目录），也可以直接传语音库里的文件名（不带扩展名也能匹配）。注意：① 只能发语音库（qq-bridge/audio/）里的文件，不能发任意本地路径，也不能发 URL/base64；② 受时长与频率上限约束（见 qq_list_voices 的 limits），超限会被拒绝；③ 语音是「开口说话」的强表达，别滥用，闲聊里偶尔发一条即可；④ 返回的 verified=true 表示已经用 get_msg 回读到这条消息的 record 段（语音确实落地了）—— 只有 verified=true 才能对用户说你发了语音；⑤ readback 只对「收到的」语音有意义（QQ 会转写别人的语音），自己发的语音一般拿不到转写文本，默认关闭，别依赖它。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      voice: z.string().describe('语音库里的文件名（来自 qq_list_voices 的 name，可带子目录/可省略扩展名）'),
      label: z.string().optional().describe('可选：写进会话记录里的说明，如「说了句晚安」'),
      verify: z.boolean().optional().describe('是否回读校验语音已落地（默认 true，建议保持开启）'),
      readback: z.boolean().optional().describe('是否额外索取 QQ 转写文本（自己发的语音通常没有，默认 false）')
    },
    async ({ key, token, voice, label, verify, readback }) => {
      try {
        const data = await agentApi('/api/socialV2/send-voice', {
          method: 'POST',
          body: JSON.stringify({
            key,
            voice: String(voice),
            label: label || '',
            verify: verify !== false,
            readback: readback === true,
            token
          }),
          headers: { 'x-agent-token': token },
          timeoutMs: 300000
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `发送语音失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );

  server.tool(
    'qq_list_voices',
    '查看可用的语音库（qq-bridge 的 audio 目录里准备好的音频文件）：文件名、时长、大小。想发语音前先调用这个看有哪些能发（名字用返回的 name）。返回里 limits 是时长/体积/频率上限。语音库里没有合适内容时不要硬发，也不要假装发了语音。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      probe: z.boolean().optional().describe('是否逐个探测时长（默认 true；文件多时可传 false 加快）')
    },
    async ({ key, token, probe }) => {
      try {
        const q = new URLSearchParams({ key });
        if (probe === false) q.set('probe', '0');
        const data = await agentApi(`/api/socialV2/voices?${q.toString()}`, { headers: { 'x-agent-token': token } });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `获取语音库失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.sendSelfie !== false) {
  server.tool(
    'qq_send_selfie',
    '给对方发一张「自己此刻的样子」：桌面上的你会切到对应表情、看向镜头，截图做成带白色描边的贴纸，再当一张图发到会话里。不传 expression 就按你当前的心情拍（现在在生气就拍生气的脸）。可选表情：开心 / 生气 / 害羞 / 吃醋 / 委屈 / 难过 / 害怕 / 好奇 / 得意 / 平静，也可以直接写 爱心眼 圈圈眼 屑屑眼 脸红 流冷汗 流泪 黑脸 ＞＜ 兔牙。framing: bust=半身（默认，像表情包）/ full=全身。和 qq_send_sticker 一样一条消息只是一张图、不带文字：想说的话请先用 qq_send_message 单独发，再发这张。比起发收藏表情，这个更「是你自己」，适合：撒娇、生气、害羞、吃醋、被夸之后的反应；自拍可以多发一点，但别连着刷屏（每小时有上限）。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      expression: z.string().optional().describe('想拍的表情/心情；不传就用你当前的心情'),
      framing: z.enum(['bust', 'full']).optional().describe('bust=半身（默认）/ full=全身'),
      replyToMessageId: z.union([z.number(), z.string()]).optional().describe('要引用/回复的消息 id（可选）'),
      atUserId: z.union([z.number(), z.string()]).optional().describe('要 @ 的群成员 QQ 号（群聊可选，私聊不可用）')
    },
    async ({ key, token, expression, framing, replyToMessageId, atUserId }) => {
      try {
        const data = await agentApi('/api/socialV2/send-selfie', {
          method: 'POST',
          body: JSON.stringify({ key, expression: expression || '', framing: framing || 'bust', replyToMessageId, atUserId: atUserId ?? null }),
          headers: { 'x-agent-token': token },
          timeoutMs: 120000
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `发送自拍失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.tools?.getSelfImage !== false) {
  server.tool(
    'qq_get_self_image',
    '查看你自己的默认 Q 版形象图片（DeepSeek 小鲸鱼形象）。当你被问“你长什么样/发张自拍/你是什么形象”时，可以调用这个工具看自己的样子；返回的图片会直接进入你的视觉上下文。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）')
    },
    async ({ key, token }) => {
      try {
        const q = new URLSearchParams({ key });
        const data = await agentApi(`/api/socialV2/self-image?${q.toString()}`, { headers: { 'x-agent-token': token } });
        if (!data?.image?.data || !data?.image?.mimeType) {
          return { content: [{ type: 'text', text: `没有可返回的形象图片：${errorText(data?.error, '未知')}` }], isError: true };
        }
        return {
          content: [
            { type: 'text', text: '这是你的默认 Q 版形象：' },
            { type: 'image', mimeType: data.image.mimeType, data: data.image.data }
          ]
        };
      } catch (error) {
        return { content: [{ type: 'text', text: `获取形象图片失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.sticker?.enabled !== false && cfg.socialV2?.tools?.stickerNote !== false) {
  server.tool(
    'qq_sticker_note',
    '给一个收藏表情记录你自己的理解/备注/标签/用法，供以后选择表情时参考。这是本地记忆，不会修改 QQ 账号的官方备注；适合对没有备注的表情看图后记住含义。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      stickerId: z.string().describe('表情标识：emoji_id / md5 / 图片 URL（来自 qq_list_stickers）'),
      note: z.string().optional().describe('你理解的表情含义/适合场景，最多 200 字'),
      tags: z.array(z.string()).optional().describe('可选标签，如 ["嘲讽","笑哭","怼人"]'),
      usage: z.string().optional().describe('可选用法说明，最多 200 字')
    },
    async ({ key, token, stickerId, note, tags, usage }) => {
      try {
        const payload = { key, stickerId: String(stickerId) };
        if (note !== undefined && note !== null) payload.note = String(note);
        if (tags !== undefined && tags !== null) payload.tags = Array.isArray(tags) ? tags.map(String) : [];
        if (usage !== undefined && usage !== null) payload.usage = String(usage);
        const data = await agentApi('/api/socialV2/sticker-note', {
          method: 'POST',
          body: JSON.stringify(payload),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `记录表情备注失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

if (cfg.socialV2?.sticker?.enabled !== false && cfg.socialV2?.tools?.setStickerRemark !== false) {
  server.tool(
    'qq_set_sticker_remark',
    '修改 QQ 账号里收藏表情的官方备注（desc）。这是写操作，会直接影响 QQ 账号的表情备注；仅在管理员明确允许（socialV2.tools.setStickerRemark=true）时可用。一般优先用 qq_sticker_note 记录自己的理解，不要随意改官方备注。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      stickerId: z.string().describe('表情标识：emoji_id / md5 / 图片 URL（来自 qq_list_stickers）'),
      remark: z.string().describe('新的表情备注，最多 50 字')
    },
    async ({ key, token, stickerId, remark }) => {
      try {
        const data = await agentApi('/api/socialV2/sticker-remark', {
          method: 'POST',
          body: JSON.stringify({ key, stickerId: String(stickerId), remark: String(remark || '') }),
          headers: { 'x-agent-token': token }
        });
        return { content: [{ type: 'text', text: serializeModelData(data) }] };
      } catch (error) {
        return { content: [{ type: 'text', text: `修改表情备注失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

// ── 合并转发消息查看工具（二代仿真模式） ────────────────────────────────────
if (cfg.socialV2?.tools?.getForwardMsg !== false) {
  server.tool(
    'qq_get_forward_msg',
    '查看当前会话中出现的合并转发消息/聊天记录内容（只读）。当消息文本里出现 `[转发消息 id=...]`，或 `qq_get_unread_messages` / `qq_get_recent_messages` / `qq_get_message_detail` 返回的某条消息带 `forwardIds` / `hasForward: true` 时调用。只能查看当前会话确实收到过的转发消息 id，不能任意读取。返回内容会包含每条消息的 text、media（图片/表情元数据）与 nestedForwardIds；如果合并转发里有图片，工具会直接把最多 5 张图片以图像内容返回给视觉模型；如果里面有嵌套合并转发，会附带嵌套转发 id 和前几条预览，必要时可继续用本工具查看嵌套 id。',
    {
      key: z.string().describe('会话 key，格式 group:群号 或 private:QQ号'),
      token: z.string().describe('会话令牌（见唤醒提示中的【会话令牌】）'),
      id: z.string().describe('合并转发消息 id（来自消息里的 [转发消息 id=...] 或 forwardIds 数组）')
    },
    async ({ key, token, id }) => {
      try {
        const q = new URLSearchParams({ key, id: String(id) });
        const data = await agentApi(`/api/socialV2/forward-message?${q.toString()}`, {
          headers: { 'x-agent-token': token },
          timeoutMs: 120000
        });
        const content = [{ type: 'text', text: serializeModelData(data) }];
        // 收集所有层级的图片/表情元数据（含嵌套预览），最多返回 5 张。
        const images = [];
        const seen = new Set();
        const collectMedia = (msgs) => {
          if (!Array.isArray(msgs)) return;
          for (const m of msgs) {
            if (!m || typeof m !== 'object') continue;
            for (const media of Array.isArray(m.media) ? m.media : []) {
              if (!media || typeof media !== 'object') continue;
              const keyId = media.url || media.file || media.faceId || '';
              if (!keyId || seen.has(keyId)) continue;
              seen.add(keyId);
              images.push(media);
            }
          }
        };
        collectMedia(data?.messages);
        if (Array.isArray(data?.nestedPreviews)) {
          for (const np of data.nestedPreviews) collectMedia(np?.messages);
        }
        const MAX_IMAGES = 5;
        const imageTexts = [];
        if (images.length) {
          try {
            const mediaRes = await agentApi('/api/socialV2/forward-media', {
              method: 'POST',
              body: JSON.stringify({ key, media: images.slice(0, MAX_IMAGES) }),
              headers: { 'x-agent-token': token },
              timeoutMs: 180000
            });
            const mediaImages = Array.isArray(mediaRes?.images) ? mediaRes.images : [];
            for (const img of mediaImages) {
              if (img?.data && img?.mimeType) {
                content.push({ type: 'image', mimeType: img.mimeType, data: img.data });
                imageTexts.push(`[转发内图片${img.index != null ? ' ' + img.index : ''}${img.text ? ' ' + img.text : ''}]`);
              } else {
                imageTexts.push(`[转发内图片${img.index != null ? ' ' + img.index : ''}（${img.text || '获取失败'}）]`);
              }
            }
          } catch (error) {
            imageTexts.push(`[转发内图片（批量获取失败：${error?.message ?? error}）]`);
          }
        }
        if (imageTexts.length) {
          content.unshift({ type: 'text', text: `合并转发 ${id} 的图片内容（${imageTexts.length} 项）：\n${imageTexts.join('\n')}` });
        }
        return { content };
      } catch (error) {
        return { content: [{ type: 'text', text: `查看合并转发失败：${error?.message ?? error}` }], isError: true };
      }
    }
  );
}

await server.connect(new StdioServerTransport());
