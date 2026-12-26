#!/usr/bin/env node
// 生成timeline.mjs：字幕.json + 分镜.json → timeline.js（页面用 <script src="timeline.js"></script> 引入，得到 window.TL）。
// 出处：我们做风格测试时的生成timeline.mjs（写死了 Token 那段的文件名）；skill 版改成从参数或作品.json 读，
// Token 专用字段（例句、数据样例）变成可选，加了 标题 / 高亮 / 字幕强调 / 素材 几个通用字段。
//
// 用法：
//   node 生成timeline.mjs <作品目录>          读 作品目录/作品.json 里的 subtitles、storyboard、timeline（没有就用
//                                              字幕.json、分镜.json、timeline.js），写 作品目录/timeline.js
//   node 生成timeline.mjs --subs 字幕.json --storyboard 分镜.json -o timeline.js [--strict-marks]
// 分镜.json 字段见 SKILL.md「分镜.json 怎么写」；examples/token/分镜.json 是完整例子。
// --strict-marks：关键词短语跨了多条字幕时报错退出（默认只警告并保留全文匹配）。
import fs from 'node:fs';
import path from 'node:path';

const die = (m) => { console.error(`✗ ${m}`); process.exit(1); };
const args = process.argv.slice(2);
let subsPath, sbPath, outPath, dir, strictMarks = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i], v = () => args[++i] ?? die(`参数 ${a} 后面缺值`);
  if (a === '--subs') subsPath = v();
  else if (a === '--storyboard') sbPath = v();
  else if (a === '--strict-marks') strictMarks = true;
  else if (a === '-o' || a === '--out') outPath = v();
  else if (a === '-h' || a === '--help') { console.log(fs.readFileSync(new URL(import.meta.url), 'utf8').split('\n').slice(4, 10).join('\n')); process.exit(0); }
  else if (a.startsWith('-')) die(`不认识的参数：${a}`);
  else dir = a;
}
if (dir) {
  dir = path.resolve(dir);
  const cfgPath = path.join(dir, '作品.json');
  let cfg = {};
  if (fs.existsSync(cfgPath)) { try { cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')); } catch (e) { die(`${cfgPath} 不是合法的 JSON：${e.message}`); } }
  subsPath ??= path.join(dir, cfg.subtitles || '字幕.json');
  sbPath ??= path.join(dir, cfg.storyboard || '分镜.json');
  outPath ??= path.join(dir, cfg.timeline || 'timeline.js');
}
if (!subsPath || !sbPath || !outPath) die('用法：node 生成timeline.mjs <作品目录>，或 --subs 字幕.json --storyboard 分镜.json -o timeline.js');
for (const f of [subsPath, sbPath]) if (!fs.existsSync(f)) die(`找不到 ${f}`);
const read = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { die(`${f} 不是合法的 JSON：${e.message}`); } };
const subs = read(subsPath), sb = read(sbPath);

// ---------- 字幕 ----------
if (!Array.isArray(subs.cues) || !subs.cues.length) die(`${subsPath} 里没有 cues（字幕条）`);
if (!Array.isArray(subs.chars) || !subs.chars.length) die(`${subsPath} 里没有 chars（字级时间）`);
const duration = +(sb.duration ?? subs.duration);
if (!Number.isFinite(duration) || !(duration > 0)) die('分镜.json 或 字幕.json 里的 duration 要是大于 0 的有限秒数');
subs.chars.forEach((ch, i) => { if (!ch || typeof ch.text !== 'string' || !Number.isFinite(ch.start) || !Number.isFinite(ch.end)) die(`字幕.json chars 第 ${i + 1} 项不合法：text 要是字符串，start/end 要是有限秒数`); });
const cues = subs.cues.map((c, i, a) => {
  if (!c || !Number.isFinite(c.start) || !Number.isFinite(c.end)) die(`字幕第 ${c?.id ?? i + 1} 条的 start/end 要是有限秒数`);
  const show = c.show ?? Math.max(0, c.start - 0.05);
  const next = a[i + 1];
  let hide = c.hide ?? (next ? (next.show ?? Math.max(0, next.start - 0.05)) : duration);
  if (!next && hide < duration) hide = duration;   // v1.3：分镜.json 的 duration 比口播长（片尾多停一会儿）时，最后一条字幕留到片尾
  if (!Number.isFinite(show) || !Number.isFinite(hide)) die(`字幕第 ${c.id ?? i + 1} 条的 show/hide 要是有限秒数`);
  return { id: c.id ?? i + 1, text: c.text, start: c.start, end: c.end, show: +show.toFixed(3), hide: +hide.toFixed(3) };
});
cues.forEach((c, i) => { if (i && c.show < cues[i - 1].show) die(`字幕第 ${c.id} 条的时间比上一条早，检查 字幕.json`); });
const cueIds = new Set(cues.map((c) => c.id));

// ---------- 镜头（没写 shots 时按句子自动分：每个句子一个镜头，给快速试渲用） ----------
let shots = sb.shots;
if (!Array.isArray(shots) || !shots.length) {
  const groups = Array.isArray(subs.sentences) && subs.sentences.length ? subs.sentences.map((s) => s.cues) : cues.map((c) => [c.id]);
  shots = groups.map((ids, k) => ({ id: k + 1, cues: ids, title: ids.map((id) => cues.find((c) => c.id === id)?.text || '').join('') }));
  console.log(`  分镜.json 里没有 shots，按句子自动分了 ${shots.length} 个镜头（只适合试渲，正式做要自己写分镜）`);
}
shots.forEach((s, k) => {
  if (s.cues !== undefined && !Array.isArray(s.cues)) die(`镜头 ${s.id ?? k + 1} 的 cues 要是字幕编号数组`);
  const missing = (s.cues || []).filter((id) => !cueIds.has(id));
  if (missing.length) die(`镜头 ${s.id ?? k + 1} 的 cues 引用了不存在的字幕编号：${[...new Set(missing)].join('、')}（现有字幕编号：${cues.map((c) => c.id).join('、')}）`);
});
shots = shots.map((s, k) => {
  const cs = (s.cues || []).map((id) => cues.find((c) => c.id === id));
  const start = s.start ?? (k === 0 ? 0 : cs[0]?.show);
  const end = s.end ?? (k === shots.length - 1 ? duration : undefined);
  return { id: s.id ?? k + 1, start, end, title: s.title || '', cues: s.cues || [], keywords: s['关键字'] || s.keywords || [],
    ...(s['要讲清'] ? { 要讲清: s['要讲清'] } : {}), ...(s['运动设想'] ? { 运动设想: s['运动设想'] } : {}) };
});
shots.forEach((s, k) => { if (s.end === undefined) s.end = shots[k + 1]?.start ?? duration; });
shots.forEach((s, k) => {
  if (!Number.isFinite(s.start) || !Number.isFinite(s.end) || !(s.start >= 0) || !(s.end > s.start)) die(`镜头 ${s.id} 的起止不对：${s.start}–${s.end}`);
  if (k && Math.abs(s.start - shots[k - 1].end) > 0.02) console.log(`  注意：镜头 ${shots[k - 1].id} 结束 ${shots[k - 1].end} 和镜头 ${s.id} 开始 ${s.start} 没接上`);
});
if (shots[0] && shots[0].start > 0.001) console.log(`  注意：第一个镜头从 ${shots[0].start} 秒开始，0–${shots[0].start} 秒没有镜头覆盖（TL.shotAt 在片头会先返回第一个镜头）`);
if (Math.abs(shots[shots.length - 1].end - duration) > 0.05) console.log(`  注意：最后一个镜头到 ${shots[shots.length - 1].end} 秒结束，片长 ${duration} 秒`);

// ---------- 关键词时间：在指定字幕条（不写 cue 就在全文）里按字找短语，取第一个字的起点、最后一个字的终点 ----------
// 先按原样精确匹配；找不到再去掉空白与标点做一次映射匹配（例如 phrase 写 "hello world" 对应 chars 里的 hello、world）
// 与 字幕.mjs 的 units/PUNCT 同一套分词规则：独立句点/撇号/空格算分隔符忽略，英文词内部的 . '（5.5、don't）保留
const PUNCT_SEP = /[，。！？；：、,.!?;:…—“”"'‘’（）()《》「」『』【】〈〉\[\]\s]/;
function phraseTarget(phrase) {
  let t = '', m; const re = /[A-Za-z0-9]+(?:[.'][A-Za-z0-9]+)*|[\s\S]/gu;
  while ((m = re.exec(String(phrase)))) { const s = m[0]; if (s.length === 1 && PUNCT_SEP.test(s)) continue; t += s; }
  return t;
}
function findPhrase(phrase, cueId, nth = 1) {
  const scoped = cueId !== undefined && cueId !== null;
  const cs = scoped ? subs.chars.filter((c) => c.cue === cueId) : subs.chars;
  let hit = 0;
  for (let i = 0; i < cs.length; i++) {
    let s = '';
    for (let j = i; j < cs.length; j++) {
      s += cs[j].text;
      if (s === phrase) { if (++hit === nth) return { start: cs[i].start, end: cs[j].end, fromCue: cs[i].cue, toCue: cs[j].cue }; break; }
      if (!phrase.startsWith(s)) break;
    }
  }
  const target = phraseTarget(phrase);
  if (!target) return null;
  // 只忽略字与字之间的空白/标点；字 token 本身原样保留（. ' - + 等不动），并按 UTF-16 码元建立索引映射
  let joined = ''; const map = [];
  cs.forEach((c, idx) => { const s = String(c.text); for (let u = 0; u < s.length; u++) { joined += s[u]; map.push(idx); } });
  hit = 0; let from = 0;
  for (;;) {
    const pos = joined.indexOf(target, from);
    if (pos < 0) return null;
    from = pos + 1;
    const end = pos + target.length;
    // 必须落在完整 token 边界上：不能从某个 token 中间开始，也不能在某个 token 中间结束
    const atStartBoundary = pos === 0 || map[pos] !== map[pos - 1];
    const atEndBoundary = end === map.length || map[end] !== map[end - 1];
    if (!atStartBoundary || !atEndBoundary) continue;
    if (++hit === nth) {
      const a = cs[map[pos]], b = cs[map[end - 1]];
      return { start: a.start, end: b.end, fromCue: a.cue, toCue: b.cue };
    }
  }
}
const marks = {}, seenMarks = new Set();
for (const m of sb.marks || []) {
  if (!m || typeof m.name !== 'string' || !m.name.trim()) die('分镜.json 的 marks 每项都要有非空 name');
  if (seenMarks.has(m.name)) die(`marks 里有重复的名字：「${m.name}」（页面里 TL.mark 只会有一个，请改成不同名字）`);
  seenMarks.add(m.name);
  if (m.cue !== undefined && m.cue !== null && !cueIds.has(m.cue)) die(`关键词「${m.name}」指定的字幕编号 cue=${m.cue} 不存在`);
  const nth = m.nth ?? 1;
  if (!Number.isSafeInteger(nth) || nth < 1) die(`关键词「${m.name}」的 nth 要是正整数，收到：${m.nth}`);
  const phrase = m.phrase || m.name;
  const found = findPhrase(phrase, m.cue, nth);
  if (!found) {
    const where = m.cue !== undefined && m.cue !== null ? `第 ${m.cue} 条字幕「${cues.find((c) => c.id === m.cue)?.text ?? '（没有这条）'}」` : '全文';
    die(`关键词「${m.name}」：${where}里找不到「${phrase}」${nth > 1 ? `的第 ${nth} 次` : ''}（字级时间里英文词算一个字，例如 Token、AI）`);
  }
  if (found.fromCue !== undefined && found.toCue !== undefined && found.fromCue !== found.toCue) {
    const msg = `关键词「${m.name}」的短语「${phrase}」跨了第 ${found.fromCue} 条和第 ${found.toCue} 条字幕`;
    if (strictMarks) die(`${msg}（--strict-marks 禁止跨条匹配；请把 phrase 收窄到一条内或写 cue 指定字幕条）`);
    console.log(`  注意：${msg}，起止时间分别取两端字幕里的字；只想在一条内匹配请写 cue`);
  }
  marks[m.name] = { start: found.start, end: found.end };
}
// 各镜头的「时间点」（这个镜头要卡点的关键词）只给人看、不进 TL；名字要在 marks 里，不在就提醒（v1.1）
for (const s of Array.isArray(sb.shots) ? sb.shots : []) for (const k of s['时间点'] || [])
  if (!Object.prototype.hasOwnProperty.call(marks, k)) console.log(`  注意：镜头 ${s.id ?? '?'} 的时间点「${k}」不在 marks 里（marks 漏写了，或者名字写得不一样）`);

// ---------- 全片固定上色的词（强调色 A/B）和字幕里要强调的词 ----------
const hl = (sb['高亮'] || []).map((h, i) => (typeof h === 'string' ? { text: h, role: i === 0 ? 'A' : 'B' } : { text: h.text, role: h.role || (i === 0 ? 'A' : 'B') }));
const TL = {
  duration, fps: sb.fps || 30, size: sb.size || [1920, 1080],
  title: sb['标题'] || '',
  text: subs.text || cues.map((c) => c.text).join(''),
  cues, chars: subs.chars, shots, marks,
  highlights: hl,
  emphasis: sb['字幕强调'] || [],
  assets: sb['素材'] ?? null,
  // Token 例子专用的老字段（新内容里是 null）
  example: sb['例句'] ? { text: sb['例句'], tokens: sb['例句切分'] || [] } : null,
  data: sb['数据样例'] ? sb['数据样例']['句子'] : null,
};

const js = `// 自动生成，不要手改：改 字幕.json 或 分镜.json 后重跑 node 生成timeline.mjs <作品目录>
// 页面里用 <script src="timeline.js"></script> 引入（和页面放在同一个文件夹），得到 window.TL。时间单位秒。
window.TL = ${JSON.stringify(TL, null, 1)};
(function (TL) {
  // 当前该显示的字幕（按 show/hide），没有返回 null
  TL.cueAt = function (t) { for (const c of TL.cues) if (t >= c.show && t < c.hide) return c; return null; };
  // 当前镜头：区间内按顺序首个命中；片头未开始返回第一镜；间隙/片尾返回最近已开始的一镜
  TL.shotAt = function (t) {
    if (!TL.shots.length) return null;
    for (const s of TL.shots) if (t >= s.start && t < s.end) return s;
    if (t < TL.shots[0].start) return TL.shots[0];
    let prev = TL.shots[0];
    for (const s of TL.shots) { if (s.start <= t) prev = s; else break; }
    return prev;
  };
  // 关键词开始说的时间，例如 TL.mark('Token')；TL.markEnd('Token') 是说完的时间；没有这个词会抛错，不确定时先 TL.has('词')
  TL.has = function (name) { return Object.prototype.hasOwnProperty.call(TL.marks, name); };
  TL.mark = function (name) { const m = TL.marks[name]; if (!m) throw new Error('TL.marks 里没有 ' + name); return m.start; };
  TL.markEnd = function (name) { const m = TL.marks[name]; if (!m) throw new Error('TL.marks 里没有 ' + name); return m.end; };
})(window.TL);
`;
const summaryLines = [
  `已写 ${outPath}`,
  `  片长 ${duration} 秒，字幕 ${cues.length} 条，镜头 ${shots.length} 个，关键词 ${Object.keys(marks).length} 个${hl.length ? '，固定上色 ' + hl.map((h) => h.text + '=' + h.role).join('、') : ''}`,
  ...Object.entries(marks).map(([k, v]) => `  ${k.padEnd(10)} ${Number(v.start).toFixed(2)}–${Number(v.end).toFixed(2)}`),
];
fs.writeFileSync(outPath, js);
for (const l of summaryLines) console.log(l);
