/**
 * qq-intimacy.js —— **公开精简版**
 *
 * 只保留最基本的骨架：同意、门槛、开始与结束、次数与体力、事后照顾、四个经典动作。
 * 完整的动作库、台词、细节、场景与剧本不在这个文件里——
 * 需要完整版请到作者 QQ 群领取（见 README「资料领取」）。
 *
 * 这个文件是自动生成的，接口与完整版保持一致，因此桥接代码不用改。
 */

const DAY = 86400000;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));

export function intimacySystemDefaults(conf = {}) {
  const c = conf?.socialV2?.intimacy || {};
  return {
    enabled: c.enabled !== false,
    maxPerDay: Number(c.maxPerDay) || 2,
    minAffinity: Number(c.minAffinity) || 40,
    fatiguePerRound: Number(c.fatiguePerRound) || 0.18
  };
}

export function readIntimacy(file) {
  try { return JSON.parse(require("node:fs").readFileSync(file, "utf8")); } catch { return { partners: {} }; }
}

export function writeIntimacy(file, state) {
  try { require("node:fs").writeFileSync(file, JSON.stringify(state, null, 2), "utf8"); return true; } catch { return false; }
}

export function partnerOf(state, uid) {
  return state?.partners?.[String(uid)] || null;
}

export function refreshBody(p, now = Date.now()) {
  if (!p) return null;
  const dt = Math.max(0, now - (Number(p.updatedAt) || now)) / 3600000;
  p.fatigue = clamp((Number(p.fatigue) || 0) - dt * 0.12, 0, 1);
  p.arousal = clamp((Number(p.arousal) || 0) - dt * 0.35, 0, 1);
  p.updatedAt = now;
  return p;
}

export function ladderLevel({ sessions = 0, affinity = 0 } = {}) {
  const s = Number(sessions) || 0;
  const a = Number(affinity) || 0;
  if (s >= 40 && a >= 90) return 5;
  if (s >= 20 && a >= 75) return 4;
  if (s >= 8 && a >= 60) return 3;
  if (s >= 3 && a >= 45) return 2;
  return 1;
}

export function ladderGuide(level) {
  return {
    1: "刚熟，慢慢来；先问她愿不愿意",
    2: "知道彼此喜欢的节奏了，可以主动一点",
    3: "很熟，敢开口要，也敢拒绝",
    4: "几乎不用铺垫，一句话就知道要什么",
    5: "完全放开，但底线依然清楚"
  }[Number(level) || 1] || "";
}

export function dayQuotaOf(p, sys = intimacySystemDefaults()) {
  const used = Number(p?.todayCount) || 0;
  return { used, max: sys.maxPerDay, left: Math.max(0, sys.maxPerDay - used) };
}

export function sessionGate(p, now = Date.now(), sys = intimacySystemDefaults()) {
  const q = dayQuotaOf(p, sys);
  const fatigue = Number(p?.fatigue) || 0;
  if (q.left <= 0) return { ok: false, reason: "今天已经够了", waitMin: 0 };
  if (fatigue >= 0.9) return { ok: false, reason: "太累了，先歇着", waitMin: 30 };
  return { ok: true };
}

export function beginSession(p, now = Date.now()) {
  if (!p) return null;
  p.todayCount = (Number(p.todayCount) || 0) + 1;
  p.sessions = (Number(p.sessions) || 0) + 1;
  p.lastSessionAt = now;
  p.arousal = clamp((Number(p.arousal) || 0) + 0.25, 0, 1);
  return { startedAt: now, round: p.todayCount };
}

export function noteClimax(p, now = Date.now()) {
  if (!p) return null;
  p.climaxes = (Number(p.climaxes) || 0) + 1;
  p.lastClimaxAt = now;
  p.arousal = 0;
  p.fatigue = clamp((Number(p.fatigue) || 0) + 0.15, 0, 1);
  return { count: p.climaxes };
}

export function endSession(p, now = Date.now()) {
  if (!p) return null;
  p.lastEndAt = now;
  p.fatigue = clamp((Number(p.fatigue) || 0) + 0.12, 0, 1);
  return { endedAt: now, fatigue: p.fatigue };
}

export function bodyStateText(p) {
  const f = Number(p?.fatigue) || 0;
  const a = Number(p?.arousal) || 0;
  return "**【她的身体】**累 " + Math.round(f * 100) + "%，" + (a > 0.5 ? "身上热着" : "还算平静") + "。";
}

export function aftercareSteps(p) {
  return ["擦一下", "喝口水", "抱着说两句", "问问她哪里不舒服"];
}

export function nextDayDetails(p) {
  const f = Number(p?.fatigue) || 0;
  return f > 0.6 ? "第二天会有点酸，走路慢一点" : "第二天没什么事";
}

export function herFeeling(p) {
  const f = Number(p?.fatigue) || 0;
  return f > 0.7 ? "累，但满足" : f > 0.4 ? "有点软" : "还好";
}

export function addFatigue(p, d = 0.1) {
  if (!p) return 0;
  p.fatigue = clamp((Number(p.fatigue) || 0) + Number(d), 0, 1);
  return p.fatigue;
}

export function fatigueOf(p) { return Number(p?.fatigue) || 0; }

export function overloadOf(p, sys = intimacySystemDefaults()) {
  const f = Number(p?.fatigue) || 0;
  return f >= 0.9 ? { overloaded: true, text: "太累了，今天到此为止" } : { overloaded: false, text: "" };
}

export function actById(id) { return ACTS.find((a) => a.id === String(id)) || null; }

export function nextActs(p) {
  const lv = Number(p?.ladder) || 1;
  return ACTS.filter((a) => a.level <= Math.min(4, lv + 1));
}

export function noteAct(p, id) {
  if (!p) return null;
  p.lastActAt = Date.now();
  p.acts = (Number(p.acts) || 0) + 1;
  return { act: id, count: p.acts };
}

export const ACTS = [
  { id: 'kiss', name: '吻', level: 1, note: '凑近，慢慢来' },
  { id: 'hug', name: '抱', level: 1, note: '贴着，别急着下一步' },
  { id: 'touch', name: '摸', level: 2, note: '隔着衣服先，给她时间' },
  { id: 'slow', name: '慢', level: 3, note: '节奏由她点头才往下' }
];

export function eagernessOf(...args) {
  return 1;
}

export function justClimaxed(...args) {
  return false;
}

export function heatOf(...args) {
  return 1;
}

export function intensityGuide(...args) {
  return '';
}

export function unsatisfiedOf(...args) {
  return 1;
}

export function rampState(...args) {
  return null;
}

export function noteTease(...args) {
  return null;
}

export function enduranceStage(...args) {
  return null;
}

export function arousalStage(...args) {
  return null;
}

export function enduranceUp(...args) {
  return 1;
}

export function arousalUp(...args) {
  return 1;
}

export function noteComing(...args) {
  return null;
}

export function noteClimaxByArousal(...args) {
  return null;
}

export function noteHisClimax(...args) {
  return null;
}

export function hisComingText(...args) {
  return '';
}

export function spendingReactOf(...args) {
  return 1;
}

export function herClimaxEligible(...args) {
  return false;
}

export const SPENDING_ACTS = [];
export function squeezeOf(...args) {
  return 1;
}

export function intensityBonus(...args) {
  return 1;
}

export function freshnessFactor(...args) {
  return 1;
}

export function topLikes(...args) {
  return null;
}

export const HER_MOVES = [];
export function vulnerableNow(...args) {
  return null;
}

export function morningAfterText(...args) {
  return '';
}

export function beatOf(...args) {
  return 1;
}

export function pickDetails(...args) {
  return '';
}

export function edgeCheck(...args) {
  return null;
}

export function stageOf(...args) {
  return 1;
}

export function setStage(...args) {
  return null;
}

export function commandCompliance(...args) {
  return null;
}

export function beatDetails(...args) {
  return '';
}

export function voiceLadder(...args) {
  return null;
}

export function interruptFor(...args) {
  return null;
}

export function herViewOfHim(...args) {
  return null;
}

export function initiateThreshold(...args) {
  return null;
}

export function teaseQuality(...args) {
  return null;
}

export function detectStance(...args) {
  return null;
}

export function noteStance(...args) {
  return null;
}

export function stanceOf(...args) {
  return false;
}

export function stanceText(...args) {
  return '';
}

export function isHardStop(...args) {
  return false;
}

export function noteHardStop(...args) {
  return null;
}

export function hardStopOf(...args) {
  return false;
}

export function fatigueSorenessBonus(...args) {
  return 1;
}

export function cycleOf(...args) {
  return 1;
}

export function anchorCycle(...args) {
  return null;
}

export const HER_LINES = [];
export function herLine(...args) {
  return '';
}

export function rateSession(...args) {
  return null;
}

export function ratingHint(...args) {
  return '';
}

export function rememberPlace(...args) {
  return null;
}

export function placeLine(...args) {
  return '';
}

export const PLACES = [];
export function placeById(...args) {
  return null;
}

export function placeDetail(...args) {
  return '';
}

export function placeScene(...args) {
  return null;
}

export function placeMechanics(...args) {
  return null;
}

export const POSES = [];
export function posesHere(...args) {
  return null;
}

export function markCrash(...args) {
  return null;
}

export function crashOf(...args) {
  return false;
}

export function crashText(...args) {
  return '';
}

export const TOYS = [];
export function toysHere(...args) {
  return null;
}

export function canSolo(...args) {
  return false;
}

export function noteSolo(...args) {
  return null;
}

export function soloHint(...args) {
  return '';
}

export function soloTellText(...args) {
  return '';
}

export function misfireRoll(...args) {
  return 1;
}

export function accidentText(...args) {
  return '';
}

export function misfireText(...args) {
  return '';
}

export const ACCIDENT_TEXTS = [];
export const PILLOW_TALK = [];
export function pillowTalk(...args) {
  return '';
}

export const IDLE_TALK = [];
export function idleTalk(...args) {
  return '';
}

export const OUTFITS = [];
export const ALL_OUTFITS = [];
export function outfitById(...args) {
  return null;
}

export function canWearOutfit(...args) {
  return false;
}

export function wearOutfit(...args) {
  return null;
}

export function dailyPrefOf(...args) {
  return 1;
}

export function prefFactor(...args) {
  return 1;
}

export function herRequest(...args) {
  return null;
}

export const SAYS_ABOUT_ACT = [];
export function saidAboutAct(...args) {
  return null;
}

export const SESSION_TOYS = [];
export function addSessionToy(...args) {
  return null;
}

export function sessionToyMul(...args) {
  return 1;
}

export function setRecording(...args) {
  return null;
}

export function recordingText(...args) {
  return '';
}

export function recordAfterText(...args) {
  return '';
}

export function dirtyPhrase(...args) {
  return null;
}

export function dirtyLevelOf(...args) {
  return 1;
}

export function freeSentence(...args) {
  return null;
}

export function sentenceSet(...args) {
  return null;
}

export function voiceStateText(...args) {
  return '';
}

export const ACT_SPEECH = {};
export function actSpeechOf(...args) {
  return '';
}

export function voiceTierForAct(...args) {
  return null;
}

export const ACT_PROCESS = {};
export function actProcessOf(...args) {
  return 1;
}

export const PLACE_PLAYS = [];
export function placePlays(...args) {
  return null;
}

export function sceneReactText(...args) {
  return '';
}

export const PROPS = [];
export function propsHere(...args) {
  return null;
}

export const CLOTHING = [];
export function undressOf(...args) {
  return 1;
}

export function setUndress(...args) {
  return null;
}

export function undressText(...args) {
  return '';
}

export const AMBIENT = [];
export function ambientEvent(...args) {
  return null;
}

export const OUTSIDERS = [];
export function outsiderEvent(...args) {
  return null;
}

export const GEARS = [];
export function gearById(...args) {
  return null;
}

export function setGear(...args) {
  return null;
}

export function gearMul(...args) {
  return 1;
}

export function gearText(...args) {
  return '';
}

export function isSafeWord(...args) {
  return false;
}

export function setCallName(...args) {
  return null;
}

export function setTimer(...args) {
  return null;
}

export function confessionText(...args) {
  return '';
}

export function lubeOn(...args) {
  return null;
}

export function reactionOf(...args) {
  return 1;
}

export const APHRO = [];
export function setAphro(...args) {
  return null;
}

export function aphroState(...args) {
  return null;
}

export function aphroMul(...args) {
  return 1;
}

export function aphroText(...args) {
  return '';
}

export function aphroAfterText(...args) {
  return '';
}

export function canTakeAphro(...args) {
  return false;
}

export function aphroVerdict(...args) {
  return null;
}

export function aphroBodyText(...args) {
  return '';
}

export function aphroSurge(...args) {
  return null;
}

export function aphroFlip(...args) {
  return null;
}

export const HIS_POSE_MOVES = [];
export function poseOfText(...args) {
  return '';
}

export function proactiveMoves(...args) {
  return null;
}

export const PHONE_STATES = [];
export function phoneStateOf(...args) {
  return 1;
}

export function typingAbility(...args) {
  return null;
}

export const CLIMAX_KINDS = [];
export function climaxKindOf(...args) {
  return 1;
}

export const TOY_STEPS = {};
export function toyStepsOf(...args) {
  return 1;
}

export const INITIATIVE = [];
export function initiativeLines(...args) {
  return null;
}

export const CLEANUP_STEPS = [];
export function cleanupSteps(...args) {
  return null;
}

export function rollbackToStart(...args) {
  return null;
}

export function rollbackText(...args) {
  return '';
}

export function exitsAuto(...args) {
  return null;
}

export const PLAYBOOKS = [];
export function playbookFor(...args) {
  return null;
}

export function setFlow(...args) {
  return null;
}

export function flowOf(...args) {
  return 1;
}

export function flowText(...args) {
  return '';
}

export function herPreferenceText(...args) {
  return '';
}

export function herChoiceAct(...args) {
  return null;
}

export const SMALL_DETAILS = [];
export function smallDetails(...args) {
  return '';
}

export const OUTFIT_EXTRAS = [];
export function outfitExtras(...args) {
  return null;
}

export function changeOutfitText(...args) {
  return '';
}

export function invitePlayText(...args) {
  return '';
}

export const FLIRT_WORDS = [];
export function flirtWords(...args) {
  return '';
}

export const TERM_CARDS = [];
export function termCards(...args) {
  return '';
}

export const EXCITED_WORDS = [];
export function excitedSamples(...args) {
  return '';
}

export const DIRTY_RE = /$^/;
export function noteDirty(...args) {
  return null;
}

export const DIRTY_TIERS = [];
export function dirtyTierFor(...args) {
  return null;
}

export function dirtyTierText(...args) {
  return '';
}

export function voiceBandText(...args) {
  return '';
}

export function noteSaid(...args) {
  return null;
}

export function habitsFor(...args) {
  return null;
}

export function habitTopWords(...args) {
  return '';
}

export function sceneEventText(...args) {
  return '';
}

export function sceneEventsFor(...args) {
  return null;
}

export const CALL_NAMES = [];
export function callTiersFor(...args) {
  return null;
}

export function callNameText(...args) {
  return '';
}

export const ROLEPLAYS = [];
export function roleplayOf(...args) {
  return 1;
}

export function setRoleplay(...args) {
  return null;
}

export function clearRoleplay(...args) {
  return null;
}

export function roleplayText(...args) {
  return '';
}

export function roleplayConsentText(...args) {
  return '';
}

export function rollSetting(...args) {
  return null;
}

export function settingText(...args) {
  return '';
}

export function playMoodText(...args) {
  return '';
}

export const THEMES = [];
export function themeOf(...args) {
  return 1;
}

export function pairText(...args) {
  return '';
}

export function pairOf(...args) {
  return 1;
}

export function mixPlaysText(...args) {
  return '';
}

export function MIX_PLAYS(...args) {
  return null;
}

export function rollOutfit(...args) {
  return null;
}

export function outfitSetText(...args) {
  return '';
}

export function outfitUseText(...args) {
  return '';
}

export function homeLookText(...args) {
  return '';
}

export function homeLookAt(...args) {
  return null;
}

export function relationWordingRule(...args) {
  return null;
}

export function notEnoughText(...args) {
  return '';
}

export function stimText(...args) {
  return '';
}

export function toleranceText(...args) {
  return '';
}

export function noteTolerance(...args) {
  return null;
}

export function toleranceOf(...args) {
  return 1;
}

export function takeStimulant(...args) {
  return null;
}

export function stimOf(...args) {
  return 1;
}

export const STIMULANTS = [];
export function igniteText(...args) {
  return '';
}

export function igniteLibido(...args) {
  return null;
}

export function hapticText(...args) {
  return '';
}

export function setHaptic(...args) {
  return null;
}

export function hapticOf(...args) {
  return 1;
}

export function hapticResultText(...args) {
  return '';
}

export function hapticMul(...args) {
  return 1;
}

export function pressHaptic(...args) {
  return null;
}

export function hapticPulseText(...args) {
  return '';
}

export function hapticPulseOf(...args) {
  return 1;
}

export function hapticPressResultText(...args) {
  return '';
}

export const HAPTIC_LEVELS = [];
export const HAPTIC_SPOTS = [];
export const HAPTIC_PATTERNS = [];
export function libidoOf(...args) {
  return 1;
}

export function libidoMul(...args) {
  return 1;
}

export function libidoStrength(...args) {
  return 1;
}

export function stimStrength(...args) {
  return 1;
}

export function probRaise(...args) {
  return null;
}

export const IGNITE_SOURCES = [];
export function affinityOf(...args) {
  return 1;
}

export function askMoodText(...args) {
  return '';
}

export function askVerdict(...args) {
  return null;
}

export function askMoodOf(...args) {
  return 1;
}

export function nowStateOf(...args) {
  return 1;
}

export function nowStateText(...args) {
  return '';
}

export const BODY_BASE = {};
export function bodyStatsOf(...args) {
  return 1;
}

export function bodyGrowText(...args) {
  return '';
}

export function historyBias(...args) {
  return null;
}

