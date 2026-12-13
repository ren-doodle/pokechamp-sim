// ポケチャン対戦シミュレーター（シングル）
import * as C from './vendor/calc.mjs?v=2';

const gen = C.Generations.get(0); // gen 0 = ポケモンチャンピオンズ（Lv50・能力ポイント制）
const toID = C.toID;
// ライブラリ（v0.12.0）のチャンピオンズ用データはM-C時点のもので、M-D解禁分（ヒードラン・ラティオス等27体、
// こだわりハチマキ等の持ち物、一部の専用技）が無い。無いものだけ本編SV（第9世代）のデータで補う。
// ステータス計算は gen.num===0 の判定なのでチャンピオンズ式のまま。
const gen9 = C.Generations.get(9);
const PATCHED = { species: new Set(), moves: new Set(), items: new Set() };
for (const k of ['species', 'moves', 'items', 'abilities']) {
  const store = gen[k]; const orig = store.get.bind(store);
  store.get = id => { const v = orig(id); if (v) return v; const w = gen9[k].get(id); if (w && PATCHED[k]) PATCHED[k].add(w.name); return w; };
}
const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
const STAT_JA = { hp: 'HP', atk: 'こうげき', def: 'ぼうぎょ', spa: 'とくこう', spd: 'とくぼう', spe: 'すばやさ' };
const STAT_S = { hp: 'H', atk: 'A', def: 'B', spa: 'C', spd: 'D', spe: 'S' };
const STAT_FROM_EN = { 'Attack': 'atk', 'Defense': 'def', 'Sp. Atk': 'spa', 'Sp. Def': 'spd', 'Speed': 'spe' };
const TYPE_COLOR = { Normal: '#9fa19f', Fire: '#e62829', Water: '#2980ef', Electric: '#e0ac00', Grass: '#3fa129', Ice: '#3dcef3', Fighting: '#ff8000', Poison: '#9141cb', Ground: '#915121', Flying: '#81b9ef', Psychic: '#ef4179', Bug: '#91a119', Rock: '#afa981', Ghost: '#704170', Dragon: '#5060e1', Dark: '#624d4e', Steel: '#60a1b8', Fairy: '#ef70ef', Stellar: '#40b5a5' };

let RULES, RULE, USAGE, JA;
let usageById = {};
let view = 'title';
let mode = localStorage.getItem('pcs:mode2') || 'median'; // worst=不運 / median=中央値

// ---------------------------------------------------------------- 読み込み
async function loadJSON(p) { const r = await fetch(p, { cache: 'no-store' }); if (!r.ok) throw new Error(p); return r.json(); }

async function init() {
  RULES = await loadJSON('rules/index.json');
  const ruleId = localStorage.getItem('pcs:rule') || RULES.active;
  await loadRule(RULES.rules.includes(ruleId) ? ruleId : RULES.active);
  document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
  window.addEventListener('popstate', () => { const h = location.hash.slice(1); go(VIEWS.includes(h) ? h : 'title', true); });
  // スマホ幅⇔広い幅をまたいだら（横向き・iPad等）描き直す。畳んだカードが開けなくなるのを防ぐ
  matchMedia('(max-width:700px)').addEventListener('change', () => { const y = scrollY; go(view, true); scrollTo(0, y); });
  // 上のメニューの高さ（スマホで行動タブをその下に固定するため）
  const tbh = () => document.documentElement.style.setProperty('--tbh', (document.getElementById('topbar')?.offsetHeight || 0) + 'px');
  tbh(); addEventListener('resize', tbh);
  const h0 = location.hash.slice(1); go(VIEWS.includes(h0) ? h0 : 'title', true);
}

// ききかいひ・にげごし（シミュ側で処理する特性。アプデ一覧の「未反映」から外す）
const EXIT_ABILITIES = new Set(['Emergency Exit', 'Wimp Out']);
const SIM_HANDLED = new Set(['emergencyexit', 'wimpout', 'ejectbutton']);
async function loadRule(id) {
  RULE = await loadJSON(`rules/${id}.json`);
  localStorage.setItem('pcs:rule', id);
  JA = await loadJSON('data/ja_names.json').catch(() => ({ species: {}, moves: {}, abilities: {}, items: {}, types: {}, natures: {}, forms: {} }));
  USAGE = await loadJSON(`data/${id}/usage.json`).catch(() => ({ pokemon: [], fetchedAt: '未取得' }));
  usageById = {};
  for (const u of USAGE.pokemon) { u.name = calcName(u.name); usageById[toID(u.name)] = u; }
  LEARN = await loadJSON('data/learnsets.json').catch(() => ({}));
  // アプデ情報（チャンピオンズ独自の変更）：rules/<id>.patches.json
  PATCH = await loadJSON(`rules/${id}.patches.json`).catch(() => ({}));
  // 自動取得したアプデ情報（Showdownのチャンピオンズ用データ・毎朝更新）。手書きの patches.json が優先
  AUTO = await loadJSON('data/champ_changes.json').catch(() => ({ moves: {}, abilities: {}, items: {} }));
  AUTO.applied = [];
  for (const [mid, f] of Object.entries(AUTO.moves || {})) {
    const m = gen.moves.get(mid); if (!m) continue;
    for (const k of ['basePower', 'type', 'category', 'priority']) if (k in f && m[k] !== f[k]) { AUTO.applied.push(`${jaMove(m.name)}：${k === 'basePower' ? '威力' : k === 'type' ? 'タイプ' : k === 'category' ? '分類' : '優先度'} ${(v => k === 'type' ? jaType(v) : k === 'category' ? ({ Physical: '物理', Special: '特殊', Status: '変化' })[v] || v : v)(m[k])}→${(v => k === 'type' ? jaType(v) : k === 'category' ? ({ Physical: '物理', Special: '特殊', Status: '変化' })[v] || v : v)(f[k])}`); m[k] = f[k]; }
  }
  PATCH.abilityMods = { ...(PATCH.abilityMods || {}) };
  AUTO.unread = []; AUTO.simHandled = Object.keys(AUTO.abilities || {}).filter(a => SIM_HANDLED.has(a)).map(a => jaAbility(gen.abilities.get(a)?.name || a));
  for (const [aid, v] of Object.entries(AUTO.abilities || {})) {
    const ab = gen.abilities.get(aid); if (!ab) continue;
    if (PATCH.abilityMods[ab.name]) continue;               // 手書きで登録済み
    if (SIM_HANDLED.has(aid)) continue;                     // シミュ側で処理済み
    if (v.rule) PATCH.abilityMods[ab.name] = { ...v.rule, note: `${jaAbility(ab.name)}：倍率${v.rule.mult}倍（自動取得）` };
    else AUTO.unread.push(jaAbility(ab.name));               // 処理が変わっているが倍率は読めない＝要確認
  }
  globalThis.PCS_PATCH = PATCH;
  for (const [sp, v] of Object.entries(PATCH.learnsetRemove || {})) {
    const k = toID(sp), rm = new Set((v.moves || []).map(toID));
    if (LEARN[k]) LEARN[k] = LEARN[k].filter(m => !rm.has(m));
    const u = usageById[k]; if (u) u.moves = u.moves.filter(m => !rm.has(toID(m.name)));
  }
  for (const [sp, v] of Object.entries(PATCH.learnsetAdd || {})) {
    const k = toID(sp); LEARN[k] = [...new Set([...(LEARN[k] || []), ...(v.moves || []).map(toID)])];
  }
  buildDatalists();
  document.getElementById('rulebadge').innerHTML =
    `${esc(RULE.name)}<br>使用率 ${esc(USAGE.fetchedAt || '')} 取得（${USAGE.pokemon.length}体）`;
}

const K = name => `pcs:${RULE.id}:${name}`;
const save = (name, v) => localStorage.setItem(K(name), JSON.stringify(v));
const load = (name, d) => { try { const v = JSON.parse(localStorage.getItem(K(name))); return v ?? d; } catch { return d; } };

// ---------------------------------------------------------------- 日本語名
function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
const FORME_JA = { Bond: 'きずなへんげ', F: 'メス', M: 'オス', Alola: 'アローラ', Galar: 'ガラル', Hisui: 'ヒスイ', Paldea: 'パルデア', 'Paldea-Combat': 'パルデア・コンバット', 'Paldea-Blaze': 'パルデア・ブレイズ', 'Paldea-Aqua': 'パルデア・ウォーター', 'Low-Key': 'ローなすがた', Four: '4ひきかぞく', Fancy: 'ファンシーなもよう', Super: 'とくだいサイズ', Large: 'おおきいサイズ', Small: 'ちいさいサイズ', Yellow: 'イエローフェザー', Blue: 'ブルーフェザー', White: 'ホワイトフェザー', Dusk: 'たそがれのすがた', Midnight: 'まよなかのすがた', Droopy: 'たれたすがた', Stretchy: 'のびたすがた', Eternal: 'えいえんのはな', Wash: 'ウォッシュ', Heat: 'ヒート', Mow: 'カット', Frost: 'フロスト', Fan: 'スピン' };
// 使用率データの名前 → 計算ライブラリの名前（例: Aegislash → Aegislash-Shield）
function calcName(name) {
  if (gen.species.get(toID(name))) return gen.species.get(toID(name)).name;
  for (const suf of ['Both', 'Shield', 'Curly', 'Male', 'Disguised', 'Average']) { const sp = gen.species.get(toID(name + suf)); if (sp) return sp.name; }
  return name;
}
// フォルム名は短く・全角カッコに（例：ゾロアーク(ヒスイのすがた) → ゾロアーク（ヒスイ））
function jaSpecies(name) { const r = jaSpeciesRaw(name); return r.replace(/\((.+?)\)$/, (_, f) => `（${f.replace(/のすがた$|のもよう$|フォルム$/, '')}）`); }
function jaSpeciesRaw(name) {
  if (!name) return '';
  const id = toID(name);
  if (/^aegislash/.test(id)) return 'ギルガルド';
  const sp = gen.species.get(id);
  const baseName = sp?.baseSpecies && sp.baseSpecies !== sp.name ? sp.baseSpecies : null;
  const baseJa = baseName ? (JA.species[toID(baseName)] || baseName) : null;
  const f = JA.forms?.[id];
  if (f) return (!baseJa || f.includes(baseJa)) ? f : `${baseJa}(${f})`;
  if (JA.species[id]) return JA.species[id];
  if (baseName) {
    const forme = name.slice(baseName.length + 1);
    if (FORME_JA[forme]) return `${baseJa}(${FORME_JA[forme]})`;
    if (/^Mega/.test(forme)) return 'メガ' + baseJa + forme.replace(/^Mega-?/, '').replace(/-/g, '');
    return `${baseJa}(${forme})`;
  }
  return name;
}
const jaMove = n => n ? (JA.moves[toID(n)] || n) : '';
const ITEM_JA_EXTRA = { leek: 'ながねぎ' };
function jaItem(n) {
  if (!n) return 'なし';
  const id = toID(n);
  if (JA.items[id]) return JA.items[id];
  if (ITEM_JA_EXTRA[id]) return ITEM_JA_EXTRA[id];
  const z = n.match(/^(.*) ([XYZ])$/); // 新メガストーン「〇〇ナイトZ」など
  if (z && JA.items[toID(z[1])]) return JA.items[toID(z[1])] + z[2];
  return n;
}
const jaAbility = n => n ? (JA.abilities[toID(n)] || n) : '';
const jaType = n => JA.types[toID(n)] || n;
function jaNature(n) {
  const nat = gen.natures.get(toID(n || ''));
  if (!nat) return n || '';
  const j = JA.natures[toID(n)] || n;
  if (!nat.plus || nat.plus === nat.minus) return `${j}（補正なし）`;
  return `${j}（${STAT_S[nat.plus]}↑${STAT_S[nat.minus]}↓）`;
}
function typeTag(t) { if (!t || t === '???') return ''; return `<span class="type" style="background:${TYPE_COLOR[t] || '#666'}">${esc(jaType(t))}</span>`; }

// 入力候補（自作ドロップダウン）。ひらがな/カタカナ/英語の部分一致、空欄なら使用率順に全部出す
let SPECIES_LIST = [], ALL_MOVES = [], LEARN = {}, PATCH = {}, AUTO = {};
function buildDatalists() {
  const banned = new Set((RULE.bannedSpecies || []).map(toID));
  const spSet = new Set([...gen.species].filter(s => !/-Mega(-|$)/.test(s.name)).map(s => s.name)); // メガは持ち物で決まるので除外
  for (const u of USAGE.pokemon) if (gen.species.get(toID(u.name))) spSet.add(gen.species.get(toID(u.name)).name); // M-D解禁分
  SPECIES_LIST = [...spSet].filter(n => !banned.has(toID(n)) && !['Aegislash-Blade', 'Aegislash-Shield'].includes(n));
  SPECIES_LIST.sort((a, b) => (usageById[toID(a)]?.rank ?? 999) - (usageById[toID(b)]?.rank ?? 999) || jaSpecies(a).localeCompare(jaSpecies(b), 'ja'));
  const mvSet = new Set([...gen.moves].filter(m => m.name !== '(No Move)').map(m => m.name));
  for (const u of USAGE.pokemon) for (const m of u.moves) mvSet.add(m.name);
  ALL_MOVES = [...mvSet].sort((a, b) => jaMove(a).localeCompare(jaMove(b), 'ja'));
}
const kata = t => t.replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60));
const norm = t => kata(String(t || '').toLowerCase().normalize('NFKC')).replace(/[\s・\-]/g, '');

function speciesOptions() {
  return SPECIES_LIST.map(n => { const u = usageById[toID(n)]; return { value: n, label: jaSpecies(n), sub: u?.rank ? `${u.rank}位` : '', html: spriteHTML(n, 'small') + esc(jaSpecies(n)) + ' ' + typesHTML(n) }; });
}
function learnable(species) {
  let ls = LEARN[toID(species)];
  if (!ls) { const sp = gen.species.get(toID(species)); if (sp?.baseSpecies) ls = LEARN[toID(sp.baseSpecies)]; }
  if (!ls) return null;
  return ls.map(id => gen.moves.get(id)?.name).filter(Boolean);
}
function moveOptionsFor(species) {
  const u = usageById[toID(species)];
  const used = (u?.moves || []).map(m => ({ name: m.name, pct: m.pct }));
  const usedSet = new Set(used.map(m => m.name));
  const rest = (learnable(species) || ALL_MOVES).filter(n => !usedSet.has(n)).sort((a, b) => jaMove(a).localeCompare(jaMove(b), 'ja'));
  return [...used.map(m => ({ name: m.name, sub: `採用率${m.pct}%` })), ...rest.map(n => ({ name: n, sub: '' }))].map(o => {
    let mv; try { mv = new C.Move(gen, o.name); } catch { }
    const cat = mv ? { Physical: '物理', Special: '特殊', Status: '変化' }[mv.category] : '';
    return { value: o.name, label: jaMove(o.name), sub: [o.sub, cat, mv?.bp ? `威力${mv.bp}` : ''].filter(Boolean).join(' '), html: (mv ? typeTag(mv.type) : '') + esc(jaMove(o.name)) };
  });
}
function itemOptionsFor(species) {
  const u = usageById[toID(species)];
  const used = (u?.items || []).map(x => x.name);
  const usedSet = new Set(used);
  return [{ value: '', label: 'なし', sub: '' },
    ...(u?.items || []).map(x => ({ value: x.name, label: jaItem(x.name), sub: `採用率${x.pct}%` })),
    ...allowedItems().filter(n => !usedSet.has(n)).map(n => ({ value: n, label: jaItem(n), sub: '' }))];
}
function attachCombo(input, source, onPick) {
  let box = null, idx = -1, items = [];
  input.dataset.shown = input.value;
  input.setAttribute('autocomplete', 'off');
  const close = () => { box?.remove(); box = null; };
  const draw = () => {
    const raw = input.value === input.dataset.shown ? '' : input.value;
    const q = norm(raw);
    const all = source();
    const qid = /^[\x00-\x7f]+$/.test(raw.trim()) ? toID(raw) : ''; // 英字で入力したときだけ英語名でも探す
    let list = q ? all.filter(o => norm(o.label).includes(q) || (qid && toID(o.value).includes(qid))) : all;
    if (q) list = list.map((o, k) => [o, k]).sort((a, b) => (norm(b[0].label).startsWith(q) - norm(a[0].label).startsWith(q)) || a[1] - b[1]).map(x => x[0]);
    items = list.slice(0, 80);
    if (!box || !box.isConnected) { document.querySelectorAll('.combo').forEach(x => x.remove()); box = document.createElement('div'); box.className = 'combo'; document.body.appendChild(box); }
    const r = input.getBoundingClientRect();
    box.style.left = (r.left + scrollX) + 'px'; box.style.top = (r.bottom + scrollY + 2) + 'px'; box.style.minWidth = Math.max(r.width, 220) + 'px';
    box.innerHTML = items.length ? items.map((o, k) => `<div class="opt ${k === idx ? 'on' : ''}" data-k="${k}"><span>${o.html || esc(o.label)}</span>${o.sub ? `<span class="sub">${esc(o.sub)}</span>` : ''}</div>`).join('') + (list.length > items.length ? `<div class="opt muted">…ほか${list.length - items.length}件（文字を入力して絞り込み）</div>` : '') : '<div class="opt muted">候補なし</div>';
    box.querySelectorAll('.opt[data-k]').forEach(el => el.onmousedown = e => { e.preventDefault(); pick(items[+el.dataset.k]); });
    box.querySelector('.opt.on')?.scrollIntoView({ block: 'nearest' });
  };
  const pick = o => { close(); input.value = o.label; input.dataset.shown = o.label; input.blur(); onPick(o.value); };
  input.addEventListener('focus', () => { idx = -1; draw(); input.select(); });
  input.addEventListener('input', () => { idx = 0; draw(); });
  input.addEventListener('keydown', e => {
    if (e.isComposing || !box) return;
    if (e.key === 'ArrowDown') { idx = Math.min(items.length - 1, idx + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { idx = Math.max(0, idx - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') { const o = items[Math.max(0, idx)]; if (o) pick(o); e.preventDefault(); }
    else if (e.key === 'Escape') { input.value = input.dataset.shown; close(); input.blur(); }
  });
  input.addEventListener('blur', () => setTimeout(() => {
    if (document.activeElement === input) return;
    if (!box) return; close();
    if (input.value === input.dataset.shown) return;
    if (input.value.trim() === '' && input.dataset.allowEmpty) { input.dataset.shown = ''; onPick(''); return; }
    const vid = toID(input.value);
    const exact = source().find(o => norm(o.label) === norm(input.value) || (vid && toID(o.value) === vid));
    if (exact) { input.value = exact.label; input.dataset.shown = exact.label; onPick(exact.value); }
    else input.value = input.dataset.shown;
  }, 120));
}

function allowedItems() {
  // 計算ライブラリのチャンピオンズ持ち物リスト ＋ 使用率データに出てくる持ち物（ライブラリ側の登録漏れを補う）
  const set = new Set([...gen.items].map(i => i.name));
  for (const u of USAGE.pokemon) for (const it of u.items) set.add(it.name);
  const banned = new Set((RULE.bannedItems || []).map(toID));
  return [...set].filter(n => !banned.has(toID(n))).sort((a, b) => jaItem(a).localeCompare(jaItem(b), 'ja'));
}

// ---------------------------------------------------------------- 見た目（画像 or タイプ色の玉）
function orbHTML(species) {
  const sp = gen.species.get(toID(species));
  const t = sp?.types || ['Normal'];
  const c1 = TYPE_COLOR[t[0]] || '#777', c2 = TYPE_COLOR[t[1] || t[0]] || c1;
  return `<span class="orb" style="background:linear-gradient(90deg,${c1} 50%,${c2} 50%)"></span>`;
}
function spriteHTML(species, size = '') {
  if (!species) return `<span class="sprite ${size}"></span>`;
  const sp = gen.species.get(toID(species));
  // メガ等は元の姿の画像で代用
  const cands = [toID(species)];
  if (sp?.baseSpecies) cands.push(toID(sp.baseSpecies));
  const hit = cands.map(c => usageById[c]).find(Boolean);
  const id = hit ? hit.id : cands[0]; // 画像ファイル名は使用率データ側のID
  const orb = orbHTML(species).replace(/"/g, '&quot;');
  return `<span class="sprite ${size}" title="${esc(jaSpecies(species))}"><img src="data/sprites/${id}.png" alt="" onerror="this.outerHTML='${orb.replace(/'/g, "\\'")}'"></span>`;
}
function typesHTML(species) { const sp = gen.species.get(toID(species)); return (sp?.types || []).map(typeTag).join(''); }

// ---------------------------------------------------------------- 型（セット）
const emptySP = () => ({ hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 });
function speciesAbilities(name) {
  const sp = gen.species.get(toID(name));
  const s = new Set(Object.values(sp?.abilities || {}));
  for (const a of usageById[toID(name)]?.abilities || []) s.add(a.name);
  return [...s].filter(Boolean);
}
function usageSet(name) {
  const u = usageById[toID(name)];
  const set = {
    species: name,
    ability: u?.abilities?.[0]?.name || speciesAbilities(name)[0] || '',
    item: u?.items?.[0]?.name || '',
    nature: u?.natures?.[0]?.name || 'Serious',
    sp: u?.spreads?.[0]?.sp ? { ...u.spreads[0].sp } : emptySP(),
    moves: (u?.moves || []).slice(0, 4).map(m => m.name),
  };
  while (set.moves.length < 4) set.moves.push('');
  return set;
}
// 保存データの型チェック：壊れていたら使える形に直す／使えなければ null
function cleanSet(x) {
  if (!x || typeof x !== 'object' || typeof x.species !== 'string' || !gen.species.get(toID(x.species))) return null;
  const s = { ...x };
  const sp = emptySP(); for (const k of STATS) sp[k] = Math.max(0, Math.min(RULE.statPoints.perStat, parseInt(x.sp?.[k]) || 0));
  // 合計の上限を超えていたら、後ろ（すばやさ→とくぼう…）から削る
  let over = STATS.reduce((t, k) => t + sp[k], 0) - RULE.statPoints.total;
  for (const k of [...STATS].reverse()) { if (over <= 0) break; const d = Math.min(sp[k], over); sp[k] -= d; over -= d; }
  s.sp = sp;
  if (Array.isArray(x.pick4)) { s.pick4 = x.pick4.slice(0, 4).map(m => typeof m === 'string' && gen.moves.get(toID(m)) ? m : ''); while (s.pick4.length < 4) s.pick4.push(''); }
  s.moves = (Array.isArray(x.moves) ? x.moves : []).map(m => typeof m === 'string' && gen.moves.get(toID(m)) ? m : '');  // 相手の型は候補10技を持つので切らない
  while (s.moves.length < 4) s.moves.push('');
  for (const k of ['ability', 'item', 'nature']) if (typeof s[k] !== 'string') s[k] = '';
  if (s.nature && !gen.natures.get(toID(s.nature))) s.nature = 'Serious';
  if (s.boosts && typeof s.boosts !== 'object') s.boosts = zeroBoosts();
  return s;
}
function megaForm(set) { const st = C.MEGA_STONES[set.item]; return st ? (st[set.species] || null) : null; }
function statsOf(set, mega = false) {
  try {
    const species = mega && megaForm(set) ? megaForm(set) : set.species;
    const p = new C.Pokemon(gen, species, { nature: set.nature, evs: set.sp });
    return p.stats;
  } catch { return null; }
}
// 手入力の能力ポイント：0〜32、かつ合計66を超えない値に丸める
function clampSP(sp, k, raw) {
  const others = STATS.reduce((t, x) => t + (x === k ? 0 : (+sp[x] || 0)), 0);
  return Math.max(0, Math.min(RULE.statPoints.perStat, RULE.statPoints.total - others, parseInt(raw) || 0));
}
const spTotal = sp => STATS.reduce((s, k) => s + (+sp[k] || 0), 0);

function patchNotesHTML() {
  const notes = [...Object.values(PATCH.abilityMods || {}), ...Object.values(PATCH.learnsetRemove || {}), ...Object.values(PATCH.learnsetAdd || {})].map(v => v.note).filter(Boolean);
  const auto = AUTO.applied || [], unread = AUTO.unread || [], items = Object.keys(AUTO.items || {}).filter(i => !SIM_HANDLED.has(i)).map(i => jaItem(gen.items.get(i)?.name || i));
  if (!notes.length && !auto.length && !unread.length) return '';
  return noteHTML(`反映済みのアプデ情報（${notes.length + auto.length}件）`, [
    ...notes,
    ...auto.map(a => `技の数値変更：${a}`),
    ...((AUTO.simHandled || []).length ? [`シミュに反映済みの特性：${AUTO.simHandled.join('、')}（HPが半分以下になると手持ちに戻る）`] : []),
    ...(Object.keys(AUTO.items || {}).some(i => SIM_HANDLED.has(i)) ? ['シミュに反映済みの持ち物：だっしゅつボタン（攻撃を受けたらその場で交代・攻撃側の交代技も取り消されない）'] : []),
    ...(unread.length || items.length ? [`効果が変わったがシミュ未反映（ダメージ以外が中心）：${[...unread, ...items].join('、')}`] : []),
    `毎朝 Showdown のチャンピオンズ用データから自動取得（最終 ${AUTO.fetchedAt || '未取得'}）`]);
}
// ================================================================ 画面切り替え
const VIEWS = ['title', 'team', 'setup', 'battle', 'calc'];
function go(v, fromHistory = false) {
  if (v === 'play') v = getBattle() ? 'battle' : 'setup';
  if (v === 'battle' && !getBattle()) v = 'setup';
  view = v;
  // ブラウザの「戻る」（スマホのスワイプ）で前の画面に戻れるように、画面をURLの#に残す
  if (!fromHistory && location.hash.slice(1) !== v) history[location.hash ? 'pushState' : 'replaceState'](null, '', '#' + v);
  const tab = v === 'setup' || v === 'battle' ? 'play' : v;
  document.querySelectorAll('#topbar nav button').forEach(b => b.classList.toggle('on', b.dataset.go === tab));
  document.body.classList.remove('has-dock'); // 確定バーはシミュ画面だけ
  try { ({ title: renderTitle, team: renderTeam, setup: renderSetup, battle: renderBattle, calc: renderCalc })[v](); }
  catch (e) {
    // 保存データが壊れていて表示できないとき：その画面のデータだけ消して出し直す
    console.error(e);
    const key = { title: 'battle', team: 'team', setup: 'setup', battle: 'battle', calc: 'calc' }[v];
    document.getElementById('app').innerHTML = `<div class="panel"><b>この画面を表示できませんでした</b><p class="muted small">${esc(e.message)}</p>
      ${key ? `<button class="primary" id="x-reset">この画面のデータを消して開き直す</button>` : ''}</div>`;
    const b = document.getElementById('x-reset');
    if (b) b.onclick = () => { localStorage.removeItem(K(key)); go(v === 'battle' ? 'setup' : v); };
  }
  window.scrollTo(0, 0);
}

// ================================================================ タイトル
function renderTitle() {
  const top = USAGE.pokemon.slice(0, 6);
  const app = document.getElementById('app');
  app.innerHTML = `
  <div class="title">
    <div class="orbs">${top.map(u => spriteHTML(u.name, 'big')).join('')}</div>
    <div class="logo">ポケチャン対戦シミュレーター</div>
    <div class="sub">シングル 6→3 ／ 相手の動きを想定してターンを進める“机上対戦”</div>
    <div class="menu">
      ${(() => {
        const B = getBattle(); if (!B) return getTeam().some(Boolean) ? '<button class="primary" id="t-new">▶ シミュレーションを始める</button>' : '<button class="primary" id="t-team0">まずマイパーティを作る</button>';
        const h = B.history[B.cur] || B.history[B.history.length - 1];
        const nm = side => h.sides[side].team.map(m => jaSpecies(m.set.species)).join('・');
        return `<button class="primary" id="t-battle">▶ 続きから<div class="small" style="font-weight:400;opacity:.85">${esc(nm('me'))} vs ${esc(nm('opp'))}／${esc(h.label)}${h.over ? '（決着済み）' : ''}</div></button>
      <button id="t-new">＋ 新しくシミュを始める</button>`;
      })()}
      <button id="t-setup">選出・相手の想定を決める</button>
      ${getTeam().some(Boolean) ? '<button id="t-team">マイパーティを編集</button>' : ''}
    </div>
    <div class="panel small" style="text-align:left;max-width:560px">
      <div class="row"><b>ルール</b>
        <select id="t-rule">${RULES.rules.map(r => `<option value="${r}" ${r === RULE.id ? 'selected' : ''}>${r.length === 2 ? r[0] + '-' + r[1] : r}</option>`).join('')}</select>
        <span>${esc(RULE.name)}／シーズン ${esc(RULE.season)}</span></div>
      ${noteHTML('このルールの決まり', RULE.notes)}
      ${patchNotesHTML()}
      ${noteHTML('使っているデータ', [`使用率：${USAGE.source || ''}（${USAGE.fetchedAt} 取得・毎朝自動更新）`, '運が絡む要素（命中・ひるみ・ねむり等）は決め打ちで計算。詳しくは対戦画面の「ⓘ 計算モードと運の扱い」'])}
      ${USAGE.pokemon.length ? '' : '<div class="warnbox">⚠︎ 使用率データが未取得です（scripts/update_data.py を実行してください）</div>'}
    </div>
  </div>`;
  const tb = app.querySelector('#t-battle'); if (tb) tb.onclick = () => go('battle');
  const t0b = app.querySelector('#t-team0'); if (t0b) t0b.onclick = () => go('team');
  const tNew = app.querySelector('#t-new'); if (tNew) tNew.onclick = async () => {
    if (getBattle() && !await ask('進行中のシミュを終了して、新しく始めますか？（選出画面へ進みます。パーティと選出の設定は残ります）')) return;
    localStorage.removeItem(K('battle')); go('setup');
  };
  app.querySelector('#t-setup').onclick = () => go('setup');
  const tTeam = app.querySelector('#t-team'); if (tTeam) tTeam.onclick = () => go('team');
  app.querySelector('#t-rule').onchange = async e => { await loadRule(e.target.value); DMG_CACHE.clear(); go('title'); };
}

// ================================================================ マイパーティ
function getTeam() { const t = load('team', null); return Array.from({ length: 6 }, (_, i) => Array.isArray(t) ? cleanSet(t[i]) : null); }
function renderTeam() {
  const team = getTeam();
  const items = team.filter(Boolean).map(s => s.item).filter(Boolean);
  const dupItems = items.filter((x, i) => items.indexOf(x) !== i);
  const app = document.getElementById('app');
  app.innerHTML = `
    <div class="row" style="justify-content:space-between"><h2>マイパーティ（${team.filter(Boolean).length}/${RULE.teamSize}体）</h2>
      ${noteHTML('入力のしかた', ['ポケモン名は日本語・英語どちらでも入力できる', '入力した内容は自動で保存される（ルールごとに別々）', 'H＝HP　A＝こうげき　B＝ぼうぎょ　C＝とくこう　D＝とくぼう　S＝すばやさ', '能力ポイントは1つ最大32・合計66まで', '能力ポイントの欄をダブルクリックすると 0 ⇔ 最大 が切り替わる', '「A特化」などは性格も変える／「A全振り」などは性格はそのままでポイントだけ振る', '同じ技を別の欄に入れると、2つの欄が入れ替わる'])}</div>
    ${RULE.itemClause && dupItems.length ? `<div class="warnbox">⚠︎ 同じ持ち物を持たせられるのは1体だけです：${[...new Set(dupItems)].map(it => `${jaItem(it)}（${team.filter(t => t?.item === it).map(t => jaSpecies(t.species)).join('・')}）`).join('、')}（このルールでは不可）</div><br>` : ''}
    ${BOX_PICK != null ? `<div class="boxpick-bar">ボックスの<b>${esc(jaSpecies(getBox()[BOX_PICK]?.species || ''))}</b>と入れ替えるパーティのポケモンを押してください <button type="button" id="box-cancel" class="small">やめる</button></div>` : ''}
    <div class="import-bar"><button type="button" id="t-import">📷 ゲームのスクショから登録</button><input type="file" id="t-import-file" accept="image/*" multiple hidden>
      <span class="small muted">ゲームの「能力」と「ステータス」の画面を2枚まとめて選ぶ</span></div>
    <div id="import-out">${importHTML()}</div>
    <div class="grid teamgrid ${BOX_PICK != null ? 'picking' : ''}">${team.map((s, i) => teamCard(s, i)).join('')}</div>
    ${boxHTML(team)}`;
  team.forEach((s, i) => bindTeamCard(i, team));
  app.querySelectorAll('details.cbody').forEach(d => d.ontoggle = () => { if (isMob()) d.open ? CARD_OPEN.add(d.dataset.ck) : CARD_OPEN.delete(d.dataset.ck); });
  bindBox(team);
  bindImport(team);
}
// ================================================================ ゲームのスクショから登録（文字認識）
// 文字認識は Tesseract.js（無料のライブラリ）を、ボタンを押したときだけ jsDelivr から読み込む。画像はブラウザの中だけで処理し、どこにも送らない
const TESS_URL = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
let TESS_WORKER = null, IMPORT_DRAFT = null, IMPORT_RUN = 0;
async function getTessWorker(onMsg) {
  if (!window.Tesseract) await new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = TESS_URL; sc.onload = res; sc.onerror = () => rej(new Error('文字認識の部品を読み込めませんでした（ネットにつながっているか確認してください）')); document.head.appendChild(sc); });
  if (!TESS_WORKER) { onMsg?.('文字認識の準備中（初回だけ日本語データを読み込むので少しかかります）…'); TESS_WORKER = await window.Tesseract.createWorker('jpn'); }
  return TESS_WORKER;
}
// 白い文字だけを残して黒く、それ以外を白にする（紫の背景・黄色の背景を消す）
async function ocrCanvas(file) {
  if (!file.type.startsWith('image/')) throw new Error(`${file.name}：画像ではありません`);
  let bmp; try { bmp = await createImageBitmap(file); } catch { throw new Error(`${file.name}：画像を開けませんでした`); }
  if (bmp.width < 400 || bmp.height < 200) throw new Error(`${file.name}：画像が小さすぎます（${bmp.width}×${bmp.height}）`);
  const sc = Math.min(2600 / bmp.width, 1) * (bmp.width < 1600 ? 1600 / bmp.width : 1);
  const c = document.createElement('canvas'); c.width = Math.round(bmp.width * sc); c.height = Math.round(bmp.height * sc);
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(bmp, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height), p = d.data;
  for (let i = 0; i < p.length; i += 4) { const mn = Math.min(p[i], p[i + 1], p[i + 2]), mx = Math.max(p[i], p[i + 1], p[i + 2]); p[i] = p[i + 1] = p[i + 2] = mn > 185 && mx - mn < 45 ? 0 : 255; }
  x.putImageData(d, 0, 0); return c;
}
// ---- 名前のあいまい一致（カタカナ→ひらがな・濁点/半濁点/小さい字/伸ばし棒を無視して比べる）
const SMALL = { ぁ: 'あ', ぃ: 'い', ぅ: 'う', ぇ: 'え', ぉ: 'お', っ: 'つ', ゃ: 'や', ゅ: 'ゆ', ょ: 'よ', ゎ: 'わ' };
function normJa(s) {
  return (s || '').normalize('NFKC').replace(/[ァ-ヶ]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x60)).normalize('NFD').replace(/[゙゚]/g, '').normalize('NFC')
    .replace(/[ぁぃぅぇぉっゃゅょゎ]/g, ch => SMALL[ch]).replace(/[^ぁ-ゖ一-龯a-z0-9]/gi, '').toLowerCase();
}
function lev(a, b) { const m = a.length, n = b.length; let prev = Array.from({ length: n + 1 }, (_, j) => j); for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; } return prev[n]; }
function simIn(seg, name) { // 文字列 seg の中に name がどれくらい含まれているか（0〜1）
  const L = name.length; if (!L || !seg) return 0;
  if (seg.includes(name)) return 1;
  if (L <= 3) return 0; // 短い名前は完全一致だけ（誤爆防止）
  let best = 0;
  for (let w = Math.max(1, L - 1); w <= L + 1; w++) for (let i = 0; i + w <= seg.length; i++) best = Math.max(best, 1 - lev(seg.slice(i, i + w), name) / L);
  if (seg.length < L - 1) best = Math.max(best, 1 - lev(seg, name) / L);
  return best;
}
let OCR_DICT = null;
function ocrDict() {
  if (OCR_DICT) return OCR_DICT;
  const mk = (list, ja) => { const m = new Map(); for (const n of list) { const k = normJa(ja(n)); if (k.length >= 2) { if (!m.has(k)) m.set(k, []); m.get(k).push(n); } } return [...m.entries()]; };
  const baseJa = n => { const sp = gen.species.get(toID(n)); return JA.species[toID(sp?.baseSpecies || n)] || jaSpecies(n); };
  OCR_DICT = { species: mk(SPECIES_LIST, baseJa), move: mk(ALL_MOVES, jaMove), ability: mk([...gen.abilities].map(a => a.name), jaAbility), item: mk(allowedItems(), jaItem) };
  return OCR_DICT;
}
function bestMatch(text, kinds, only = null, min = 0.7) {
  const seg = normJa(text); if (seg.length < 2) return null;
  let best = null;
  for (const kind of kinds) for (const [k, names0] of ocrDict()[kind]) {
    const names = only ? names0.filter(n => only.has(n)) : names0; if (!names.length) continue;
    const s = simIn(seg, k); if (s < (k.length <= 4 ? Math.max(min, 0.75) : min)) continue;
    if (!best || s > best.score + 1e-9 || (Math.abs(s - best.score) < 1e-9 && k.length > best.len)) best = { kind, names, score: s, len: k.length };
  }
  return best;
}
// ---- 文字認識の結果を「同じ行で近い単語」ごとにまとめる
function ocrSegments(words) {
  const ws = words.filter(w => w.text.trim()).map(w => ({ t: w.text.trim(), x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1, yc: (w.bbox.y0 + w.bbox.y1) / 2, h: Math.max(8, w.bbox.y1 - w.bbox.y0) })).sort((a, b) => a.yc - b.yc || a.x0 - b.x0);
  // 同じ行＝縦の位置が半分以上重なる（文字の大きさが違う見出しと本文が混ざっても崩れないように）
  const lines = [];
  for (const w of ws) {
    const L = lines.find(l => Math.min(l.y1, w.y1) - Math.max(l.y0, w.y0) > 0.5 * Math.min(l.y1 - l.y0, w.h));
    if (L) { L.ws.push(w); const n = L.ws.length; L.y0 += (w.y0 - L.y0) / n; L.y1 += (w.y1 - L.y1) / n; } else lines.push({ y0: w.y0, y1: w.y1, ws: [w] });
  }
  const out = [];
  for (const l of lines) {
    l.ws.sort((a, b) => a.x0 - b.x0);
    const hs = l.ws.map(w => w.h).sort((a, b) => a - b), h = hs[hs.length >> 1], yc = (l.y0 + l.y1) / 2;
    let cur = null;
    for (const w of l.ws) { if (cur && w.x0 - cur.x1 < h * 0.8) { cur.t += w.t; cur.x1 = w.x1; } else { cur = { t: w.t, x0: w.x0, x1: w.x1, y: yc, h }; out.push(cur); } }
  }
  return out;
}
// ポケモン名の位置でカードを決める（2列×3段のレイアウトを想定。列や段の数は自動）
function ocrCards(segs, width) {
  const cards = [];
  // ポケモン名：特性・持ち物・技の名前より強く一致し、ほぼ完全に読めたものだけ（ゴミ文字の誤爆防止）
  const pre = [];
  for (const s of segs) {
    const m = bestMatch(s.t, ['species']); if (!m || !(m.score === 1 || (m.score >= 0.75 && m.len >= 4))) continue;
    const o = bestMatch(s.t, ['ability', 'item', 'move']); if (o && (o.score > m.score || (o.score === m.score && o.len >= m.len))) continue; // 技・特性・持ち物（ボーマンダナイト等）の方が合うなら名前ではない
    pre.push({ ...s, cand: m.names, name: s.t, sc: m.score });
  }
  // 名前の列は最大2列（技の欄に紛れた「ポケモン名っぽい技」を拾わない）。名前の多い2列だけ残す
  { const cl = []; for (const p of pre) { const k = cl.find(c => Math.abs(c.x - p.x0) < width * 0.12); if (k) k.n.push(p); else cl.push({ x: p.x0, n: [p] }); }
    if (cl.length > 2) { const keep = new Set(cl.sort((a, b) => b.n.length - a.n.length || b.n.reduce((t, p) => t + p.sc, 0) - a.n.reduce((t, p) => t + p.sc, 0)).slice(0, 2).flatMap(c => c.n)); for (let i = pre.length - 1; i >= 0; i--) if (!keep.has(pre[i])) pre.splice(i, 1); } }
  // 自信が低い候補は、同じ高さの別の列にもポケモン名があるときだけ採用（ラベルの読み間違いを拾わない）
  for (const p of pre) if (p.sc >= 0.85 || pre.some(q => q !== p && Math.abs(q.y - p.y) < p.h && Math.abs(q.x0 - p.x0) > width * 0.2))
    if (!cards.some(c => Math.abs(c.x0 - p.x0) < width * 0.1 && Math.abs(c.y - p.y) < p.h * 3)) cards.push(p);
  // 2列×3段のマス目に並べ、読めなかったマスは「名前不明のカード」として足す（ステータス画面や持ち物から名前を補う）
  const colX = [], rowY = [];
  for (const c of cards) { if (!colX.some(x => Math.abs(x - c.x0) < width * 0.12)) colX.push(c.x0); if (!rowY.some(y => Math.abs(y - c.y) < c.h * 3)) rowY.push(c.y); }
  colX.sort((a, b) => a - b); rowY.sort((a, b) => a - b);
  // 段の間隔：まるごと読めなかった段（間隔が2倍あいている所）にも段を足す
  const diffs = rowY.slice(1).map((y, i) => y - rowY[i]), pitch = diffs.length ? Math.min(...diffs) : Infinity;
  if (diffs.length) for (let i = rowY.length - 1; i > 0; i--) { const d = rowY[i] - rowY[i - 1], n = Math.round(d / pitch); for (let k = n - 1; k >= 1; k--) if (Math.abs(d / n - pitch) < pitch * 0.25) rowY.splice(i, 0, rowY[i - 1] + pitch * k); }
  const hMed = cards.length ? cards.map(c => c.h).sort((a, b) => a - b)[cards.length >> 1] : 20;
  if (cards.length >= 3) rowY.forEach((y, r) => colX.forEach((x, c) => { if (!cards.some(k => Math.abs(k.x0 - x) < width * 0.12 && Math.abs(k.y - y) < k.h * 3)) cards.push({ x0: x, x1: x, y, h: hMed, cand: [], name: '' }); }));
  for (const c of cards) c.grid = rowY.findIndex(y => Math.abs(y - c.y) < c.h * 3) * colX.length + colX.findIndex(x => Math.abs(x - c.x0) < width * 0.12);
  const xs = colX;
  const colGap = cards.length > 1 ? Math.max(...cards.map(c => c.x0)) - Math.min(...cards.map(c => c.x0)) : 0;
  const gap = colGap > width * 0.2 ? colGap : width * 0.4;
  cards.sort((a, b) => (Math.abs(a.y - b.y) < a.h ? a.x0 - b.x0 : a.y - b.y));
  return { cards, gap, cols: xs.length, pitch };
}
function cardOf(cards, s, gap, pitch = Infinity) {
  let best = null;
  for (const c of cards) { if (c.x0 > s.x0 + gap * 0.12 || s.y - c.y > pitch * 0.95 || c.y > s.y + c.h * 0.8 || s.x0 - c.x0 > gap * 0.95) continue; if (!best || c.y > best.y + 1 || (Math.abs(c.y - best.y) <= 1 && c.x0 > best.x0)) best = c; }
  return best;
}
function parseAbilityShot(words, width) {
  const segs = ocrSegments(words), { cards, gap, pitch } = ocrCards(segs, width);
  for (const c of cards) { c.moves = []; c.left = []; }
  for (const s of segs) {
    const c = cardOf(cards, s, gap, pitch); if (!c) continue;
    const rel = s.x0 - c.x0;
    if (rel > gap * 0.33) { c.raw = c.raw || []; c.raw.push(s); }
    else if (s.y > c.y + c.h * 0.5) {
      const abil = c.cand.length ? new Set(c.cand.flatMap(n => speciesAbilities(n))) : null;
      const m = (abil ? bestMatch(s.t, ['ability'], abil, 0.6) : bestMatch(s.t, ['ability'])) || bestMatch(s.t, ['item']); if (m) c.left.push({ ...m, y: s.y });
    }
  }
  // 技：そのポケモンが覚える技に絞ると、少し崩れた文字でも当てられる
  for (const c of cards) {
    const learn = new Set(c.cand.flatMap(n => learnable(n) || []));
    for (const s of c.raw || []) { const m = (learn.size ? bestMatch(s.t, ['move'], learn, 0.55) : null) || bestMatch(s.t, ['move']); if (m && c.moves.length < 4 && !c.moves.some(x => x.name === m.names[0])) c.moves.push({ name: m.names[0], y: s.y }); }
  }
  return cards.map(c => {
    c.left.sort((a, b) => a.y - b.y);
    const ab = c.left.find(m => m.kind === 'ability'), it = c.left.find(m => m.kind === 'item' && (!ab || m.y > ab.y));
    return { name: c.name, cand: c.cand, grid: c.grid, sc: c.sc || 0, ability: ab?.names || [], item: it?.names[0] || '', moves: c.moves.sort((a, b) => a.y - b.y).map(m => m.name) };
  });
}
// ステータス画面：数字の列（実数値・能力ポイント×2）を位置で拾う
function parseStatusShot(words, symbols, width) {
  const segs = ocrSegments(words), { cards, gap } = ocrCards(segs, width);
  const dg = symbols.filter(s => /^[0-9]$/.test(s.text)).map(s => ({ t: s.text, x: s.bbox.x0, yc: (s.bbox.y0 + s.bbox.y1) / 2, h: s.bbox.y1 - s.bbox.y0 }));
  if (!dg.length) return cards.map(c => ({ name: c.name, cand: c.cand, grid: c.grid, rows: [] }));
  const H = dg.map(d => d.h).sort((a, b) => a - b)[dg.length >> 1];
  return cards.map(c => {
    const below = cards.filter(o => o !== c && Math.abs(o.x0 - c.x0) < gap * 0.3 && o.y > c.y).map(o => o.y);
    const yEnd = below.length ? Math.min(...below) - c.h * 0.5 : Infinity;
    const mine = dg.filter(d => d.x > c.x0 - gap * 0.1 && d.x < c.x0 + gap * 0.9 && d.yc > c.y + c.h * 0.6 && d.yc < yEnd).sort((a, b) => a.x - b.x);
    // 列：x の間が数字2.2個ぶん以上あいたら別の列。数字の少ない列（ゴミ）は捨てて、多い順に4列
    const cols = []; for (const d of mine) { const last = cols[cols.length - 1]; if (last && d.x - last.lx < H * 2.2) { last.ds.push(d); last.lx = d.x; } else cols.push({ ds: [d], lx: d.x }); }
    const rowsY = []; for (const d of [...mine].sort((a, b) => a.yc - b.yc)) { if (!rowsY.length || d.yc - rowsY[rowsY.length - 1] > H * 0.9) rowsY.push(d.yc); }
    const rowCount = col => new Set(col.ds.map(d => rowsY.findIndex(y => Math.abs(y - d.yc) < H * 0.9))).size;
    const keep = cols.filter(cl => rowCount(cl) >= 2).sort((a, b) => rowCount(b) - rowCount(a)).slice(0, 4).sort((a, b) => a.ds[0].x - b.ds[0].x);
    const rows = rowsY.filter(y => keep.some(cl => cl.ds.some(d => Math.abs(d.yc - y) < H * 0.9))).slice(0, 3).map(y => keep.map(cl => { const t = cl.ds.filter(d => Math.abs(d.yc - y) < H * 0.9).sort((a, b) => a.x - b.x).map(d => d.t).join(''); return t ? +t : null; }));
    return { name: c.name, cand: c.cand, grid: c.grid, sc: c.sc || 0, rows, colsOk: keep.length === 4 };
  });
}
// 実数値から能力ポイントと性格を逆算（読み取った能力ポイントは答え合わせに使う）
const STAT_ORDER = [['hp', 'spa'], ['atk', 'spd'], ['def', 'spe']];
function inferSpread(species, rows) {
  const base = gen.species.get(toID(species))?.baseStats; if (!base || rows.length < 3) return null;
  const act = {}, pts = {};
  STAT_ORDER.forEach(([l, r], i) => { const row = rows[i] || []; act[l] = row[0]; pts[l] = row[1]; act[r] = row[2]; pts[r] = row[3]; });
  const calc = (k, p, m) => k === 'hp' ? base.hp + 75 + p : Math.floor((base[k] + 20 + p) * m);
  let best = null;
  for (const nat of gen.natures) {
    const sp = {}; let bad = 0, agree = 0;
    for (const k of STATS) {
      const m = nat.plus === k && nat.minus !== k ? 1.1 : nat.minus === k && nat.plus !== k ? 0.9 : 1;
      let p = null; for (let q = 0; q <= RULE.statPoints.perStat; q++) if (calc(k, q, m) === act[k]) { p = q; if (q === pts[k]) break; }
      if (p == null) { bad++; p = pts[k] >= 0 && pts[k] <= RULE.statPoints.perStat ? pts[k] : 0; } else if (p === pts[k]) agree++;
      sp[k] = p;
    }
    const total = STATS.reduce((t, k) => t + sp[k], 0), score = bad * 10 + (total > RULE.statPoints.total ? 20 : 0) - agree;
    if (!best || score < best.score) best = { nature: nat.name, sp, score, bad, total };
  }
  return best;
}
async function readScreenshots(files, onMsg) {
  const w = await getTessWorker(onMsg);
  const ab = [], st = [], errs = [];
  for (const [i, f] of [...files].entries()) {
    try {
      onMsg?.(`${i + 1}/${files.length}枚目を読み取り中…（大きい画像は1分ほどかかることがあります）`);
      const c = await ocrCanvas(f);
      if (c.height > c.width * 1.15) { errs.push(`${f.name}：縦長の画像です。ゲーム画面をそのまま（横向きで）撮ったスクショを選んでください`); continue; }
      const { data } = await w.recognize(c);
      if ((data.confidence ?? 100) < 35) { errs.push(`${f.name}：文字がほとんど読めませんでした。ゲームの「能力」か「ステータス」の画面のスクショか確認してください`); continue; }
      const digits = (data.symbols || []).filter(s => /^[0-9]$/.test(s.text)).length;
      const statusLike = digits >= 40 && /すばやさ|ほうぎょ|こうげき|HP/i.test(data.text.replace(/\s/g, ''));
      const res = statusLike ? parseStatusShot(data.words, data.symbols || [], c.width) : parseAbilityShot(data.words, c.width);
      if (!res.length) { errs.push(`${f.name}：ポケモンの名前が読み取れませんでした（ゲームの「能力」か「ステータス」の画面か確認してください）`); continue; }
      // ゲーム画面らしさ：名前・特性か持ち物・技2つ以上がそろったカードが、名前の読めたカードの半分以上
      if (!statusLike) { const named = res.filter(r => r.cand.length).length, strong = res.filter(r => r.cand.length && r.moves.length >= 2 && (r.ability.length || r.item)).length;
        if (!strong || strong * 2 < named) { errs.push(`${f.name}：ゲームの「能力」画面ではないようです（ポケモン名・特性・技がそろって読めませんでした）`); continue; } }
      (statusLike ? st : ab).push(...res);
    } catch (e) { errs.push(e.message); }
  }
  return { ab, st, errs };
}
// 2枚の結果をポケモン名で合わせ、フォルム（ヒスイ等）は実数値が合うものを選ぶ
function buildDraft({ ab, st, errs }) {
  const hadAb = ab.length > 0, hadSt = st.length > 0;
  // 名前が読めなかったカードは、もう1枚の同じマスのカード → メガストーン（ボーマンダナイト等）の順で名前を補う
  for (const r of ab) if (!r.cand.length) { const o = st.find(x => x.grid === r.grid && x.cand.length); const mega = r.item && C.MEGA_STONES[r.item] ? Object.keys(C.MEGA_STONES[r.item]) : []; r.cand = o ? o.cand : mega; }
  for (const r of st) if (!r.cand.length) { const o = ab.find(x => x.grid === r.grid && x.cand.length); if (o) r.cand = o.cand; }
  const unknown = [...ab, ...st].filter(r => !r.cand.length).length;
  ab = ab.filter(r => r.cand.length); st = st.filter(r => r.cand.length);
  const key = r => normJa(JA.species[toID(gen.species.get(toID(r.cand[0]))?.baseSpecies || r.cand[0])] || r.cand[0]);
  const order = [], byKey = new Map();
  for (const r of [...ab, ...st]) { const k = key(r); if (!byKey.has(k)) { byKey.set(k, { a: null, s: null }); order.push(k); } const e = byKey.get(k); if (ab.includes(r)) e.a = e.a || r; else e.s = e.s || r; }
  const warnTop = [...errs];
  if (unknown) warnTop.push(`名前が読み取れなかったポケモンが${unknown}か所あります（下の一覧にいなければ、登録したあとで手で足してください）`);
  // 7体以上：両方の画面で見つかった・名前がはっきり読めたものを優先（並び順は保つ）
  let use = order;
  if (order.length > 6) {
    const conf = k => { const e = byKey.get(k); return (e.a && e.s ? 2 : 0) + Math.max(e.a?.sc || 0, e.s?.sc || 0); };
    const keep = new Set([...order].sort((a, b) => conf(b) - conf(a)).slice(0, 6)); use = order.filter(k => keep.has(k));
    warnTop.push(`ポケモンが${order.length}体見つかったので、はっきり読めた6体にしました（${order.filter(k => !keep.has(k)).map(k => jaSpecies((byKey.get(k).a || byKey.get(k).s).cand[0])).join('、')}を外しました）`);
  }
  const list = use.map(k => {
    const { a, s } = byKey.get(k), warn = [];
    const cands = (a || s).cand;
    let species = cands[0], spread = null;
    if (s?.rows?.length === 3) { let best = null; for (const c of cands) { const sp = inferSpread(c, s.rows); if (sp && (!best || sp.score < best.spread.score)) best = { c, spread: sp }; } if (best) { species = best.c; spread = best.spread; } }
    else if (cands.length > 1) species = cands.find(c => usageById[toID(c)]) || cands[0];
    const legal = speciesAbilities(species);
    const set = usageSet(species);
    if (a) {
      const abName = a.ability.find(n => legal.includes(n));
      if (abName) set.ability = abName; else if (legal.length === 1) set.ability = legal[0]; else warn.push('特性が読めなかったので、よく使われる特性にしました');
      set.item = a.item || ''; if (!a.item) warn.push('持ち物が読めなかったので「なし」にしました（持っているなら登録後に直してください）');
      set.moves = [...new Set(a.moves)].slice(0, 4); while (set.moves.length < 4) set.moves.push('');
      { const n = set.moves.filter(Boolean).length; if (n < 4) warn.push(n ? `技が${n}つしか読めませんでした` : '技が読めませんでした'); }
    } else warn.push(hadAb ? '「能力」画面からこのポケモンを見つけられなかったので、特性・持ち物・技はよく使われる型を仮に入れました' : '「能力」画面が無いので、特性・持ち物・技はよく使われる型を仮に入れました');
    if (spread) {
      set.sp = spread.sp; set.nature = spread.nature;
      if (spread.bad) warn.push('実数値の一部が読めず、能力ポイントは読み取った数字をそのまま使いました');
      if (spread.total > RULE.statPoints.total) warn.push(`能力ポイントの合計が${spread.total}（上限${RULE.statPoints.total}）になったので確認してください`);
    } else warn.push(s ? 'ステータスの数字が読み取れず、能力ポイントと性格はよく使われる型を仮に入れました' : hadSt ? '「ステータス」画面からこのポケモンを見つけられなかったので、能力ポイントと性格はよく使われる型を仮に入れました' : '「ステータス」画面が無いので、能力ポイントと性格はよく使われる型を仮に入れました');
    return { set: cleanSet(set), warn, on: true };
  }).filter(x => x.set);
  return { list, warnTop };
}
function importHTML() {
  const D = IMPORT_DRAFT; if (!D) return '';
  if (D.busy) return `<div class="import-box"><div class="spinner-row">⏳ ${esc(D.busy)}</div></div>`;
  const spTxt = sp => STATS.map(k => `${({ hp: 'H', atk: 'A', def: 'B', spa: 'C', spd: 'D', spe: 'S' })[k]}${sp[k]}`).join(' ');
  return `<div class="import-box">
    <h3>${D.list.length ? `スクショから読み取った内容（${D.list.length}体）` : '読み取れませんでした'}</h3>
    ${D.warnTop.map(w => `<div class="warnbox">⚠︎ ${esc(w)}</div>`).join('')}
    ${D.list.length ? `<div class="small muted">チェックを外したポケモンは登録しません。登録したあと、いつもの画面で細かく直せます</div>
    <div class="import-list">${D.list.map((x, i) => { const s = x.set; return `<label class="import-row ${x.warn.length ? 'warn' : ''}"><input type="checkbox" class="imp-on" data-i="${i}" ${x.on ? 'checked' : ''}>
      ${spriteHTML(s.species, 'small')}<div class="imp-main"><b>${esc(jaSpecies(s.species))}</b>
      <div class="small">${esc(jaAbility(s.ability))}／${esc(jaItem(s.item) || 'もちものなし')}／${esc(jaNature(s.nature))}／${spTxt(s.sp)}</div>
      <div class="small">${s.moves.filter(Boolean).map(m => esc(jaMove(m))).join('・') || '技なし'}</div>
      ${x.warn.length === 1 ? `<div class="small warn-text">⚠︎ ${esc(x.warn[0])}</div>` : x.warn.length ? `<details class="small warn-text"><summary>⚠︎ 確認してほしい点が${x.warn.length}つ</summary><ul>${x.warn.map(w => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}</div></label>`; }).join('')}</div>
    <div class="row" style="gap:8px;margin-top:8px"><button type="button" class="primary" id="imp-ok">チェックしたポケモンをパーティに登録</button><button type="button" id="imp-cancel">やめる</button></div>
    <div class="small muted">パーティの空いている枠に入れます。枠が足りないときは、今のパーティのポケモンをボックスに移します（消えません）</div>`
    : `<div class="row" style="margin-top:6px"><button type="button" id="imp-cancel">閉じる</button></div>`}</div>`;
}
function bindImport(team) {
  const btn = document.getElementById('t-import'), inp = document.getElementById('t-import-file'); if (!btn) return;
  btn.disabled = !!IMPORT_DRAFT?.busy;
  btn.onclick = () => { if (!IMPORT_DRAFT?.busy) inp.click(); };
  inp.onchange = async () => {
    if (IMPORT_DRAFT?.busy) return;
    const run = ++IMPORT_RUN;
    const files = [...inp.files]; inp.value = ''; if (!files.length) return;
    if (files.length > 4) { IMPORT_DRAFT = { list: [], warnTop: ['一度に読み取れるのは4枚までです（「能力」と「ステータス」の2枚を選んでください）'] }; renderTeam(); return; }
    const msg = t => { IMPORT_DRAFT = { busy: t }; const box = document.getElementById('import-out'); if (box) box.innerHTML = importHTML(); };
    btn.disabled = true;
    let res;
    try { msg('準備中…'); const r = await readScreenshots(files, msg); res = buildDraft(r); }
    catch (e) { res = { list: [], warnTop: [e.message || String(e)] }; }
    if (run !== IMPORT_RUN) return;
    IMPORT_DRAFT = res; renderTeam();
  };
  const out = document.getElementById('import-out'); if (!out || !IMPORT_DRAFT || IMPORT_DRAFT.busy) return;
  out.querySelectorAll('.imp-on').forEach(c => c.onchange = () => { IMPORT_DRAFT.list[+c.dataset.i].on = c.checked; });
  const cancel = document.getElementById('imp-cancel'); if (cancel) cancel.onclick = () => { IMPORT_DRAFT = null; renderTeam(); };
  const ok = document.getElementById('imp-ok'); if (ok) ok.onclick = () => {
    const picked = IMPORT_DRAFT.list.filter(x => x.on).map(x => x.set); if (!picked.length) return;
    // 空いている枠に入れる。足りなければ前から順に入れ替え、外れたポケモンはボックスへ（同じ型がもうあれば重ねない）
    const same = (a, b) => a && b && JSON.stringify(a) === JSON.stringify(b);
    const next = team.slice(0, RULE.teamSize); while (next.length < RULE.teamSize) next.push(null);
    const add = picked.filter(p => !next.some(t => same(t, p))).slice(0, RULE.teamSize);
    const slots = [...next.map((t, i) => t ? -1 : i).filter(i => i >= 0), ...next.map((t, i) => t ? i : -1).filter(i => i >= 0)];
    const box = getBox();
    add.forEach((p, k) => { const i = slots[k]; if (next[i]) { if (!box.some(b => same(b, next[i]))) box.push(next[i]); dropPickSlot(i); } next[i] = p; });
    save('box', box); save('team', next); IMPORT_DRAFT = null; renderTeam();
  };
}
// ================================================================ ボックス（パーティに入れていないポケモンの保管庫）
let BOX_PICK = null; // ボックスから選んで、パーティの誰と入れ替えるか待っている状態
function getBox() { const b = load('box', []); return (Array.isArray(b) ? b : []).map(cleanSet).filter(Boolean); }
// パーティ外から試したポケモンをボックス用の型にする（技は決めた4つ。決めていなければ採用率の上位4つ）
function boxSetOf(o) {
  const four = (o.pick4 || []).filter(Boolean), mv = (four.length ? four : o.moves.filter(Boolean)).slice(0, 4);
  while (mv.length < 4) mv.push('');
  return { species: o.species, ability: o.ability, item: o.item, nature: o.nature, sp: { ...o.sp }, moves: mv };
}
const setSig = x => JSON.stringify([x.species, x.ability, x.item, x.nature, STATS.map(k => x.sp?.[k] || 0), [...x.moves].slice(0, 4)]);
const inBox = x => [...getBox(), ...getTeam().filter(Boolean)].some(b => setSig(b) === setSig(x));
function boxHTML(team) {
  const box = getBox();
  return `<h3 style="margin-top:18px">ボックス（${box.length}体）</h3>
    ${noteHTML('ボックスとは', ['パーティに入れていないポケモンの置き場所', '「パーティへ」でパーティと入れ替え', 'パソコンはドラッグでも入れ替えできる'])}
    <div class="boxgrid">${box.map((b, k) => `<div class="boxcard ${BOX_PICK === k ? 'on' : ''}" draggable="true" data-box="${k}">
      ${spriteHTML(b.species, 'small')}<div class="bx-main"><b>${esc(jaSpecies(b.species))}</b><div class="small muted">${esc(jaItem(b.item) || 'もちものなし')}・${b.moves.filter(Boolean).map(m => esc(jaMove(m))).join('／')}</div></div>
      <div class="bx-btns"><button type="button" class="small bx-in">パーティへ</button><button type="button" class="small danger bx-del">削除</button></div></div>`).join('') || '<div class="muted small box-empty">まだ空です。パーティのポケモンの「ボックスへ」を押すと、ここにしまえます</div>'}</div>`;
}
function bindBox(team) {
  const box = getBox();
  const saveBoth = () => { save('team', team); save('box', box); BOX_PICK = null; renderTeam(); };
  if (BOX_PICK != null && !box[BOX_PICK]) BOX_PICK = null;
  const swapIn = (k, slot) => { if (!Number.isInteger(k) || !box[k] || !Number.isInteger(slot)) return; dropPickSlot(slot); const out = team[slot]; team[slot] = box[k]; if (out) box[k] = out; else box.splice(k, 1); saveBoth(); };
  document.querySelectorAll('.boxcard').forEach(el => {
    const k = +el.dataset.box;
    el.querySelector('.bx-in').onclick = e => { e.stopPropagation(); if (e.currentTarget.disabled) return; e.currentTarget.disabled = true; const empty = team.findIndex(x => !x); if (empty >= 0) swapIn(k, empty); else { BOX_PICK = k; renderTeam(); } };
    el.querySelector('.bx-del').onclick = async () => { if (!await ask(`ボックスの${jaSpecies(box[k].species)}を削除しますか？（元に戻せません）`)) return; box.splice(k, 1); saveBoth(); };
    el.ondragstart = e => { e.dataTransfer.setData('text/plain', 'box:' + k); };
  });
  const cancel = document.getElementById('box-cancel'); if (cancel) cancel.onclick = () => { BOX_PICK = null; renderTeam(); };
  document.querySelectorAll('.teamgrid > .card').forEach((card, slot) => {
    // 入れ替え待ちの間は、カードの中のボタン・入力より先にクリックを受け取る（中のボタンは動かさない）
    if (BOX_PICK != null) card.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); swapIn(BOX_PICK, slot); }, true);
    card.ondragover = e => { e.preventDefault(); card.classList.add('over'); };
    card.ondragleave = () => card.classList.remove('over');
    card.ondrop = e => { e.preventDefault(); const v = e.dataTransfer.getData('text/plain'); if (v.startsWith('box:')) swapIn(+v.slice(4), slot); };
    const out = card.querySelector('.t-tobox'); if (out) out.onclick = e => { e.stopPropagation(); if (!team[slot]) return; dropPickSlot(slot); box.push(team[slot]); team[slot] = null; saveBoth(); };
  });
}
// ---- 特化ボタン（能力ポイントと性格をワンタッチで変更）
const NATURE_BY = { 'atk-spa': 'Adamant', 'spa-atk': 'Modest', 'def-atk': 'Bold', 'def-spa': 'Impish', 'spd-atk': 'Calm', 'spd-spa': 'Careful' };
const PRESETS = {
  def: [
    { id: 'hb', label: 'H+B特化', set: { hp: 32, def: 32, spd: 2 }, up: 'def' },
    { id: 'hd', label: 'H+D特化', set: { hp: 32, spd: 32, def: 2 }, up: 'spd' },
    { id: 'h', label: 'Hだけ全振り', set: { hp: 32 } },
    { id: 'b', label: 'B特化', set: { def: 32 }, up: 'def' },
    { id: 'd', label: 'D特化', set: { spd: 32 }, up: 'spd' },
  ],
  atk: [
    { id: 'A', label: 'A特化', set: { atk: 32 }, up: 'atk' },
    { id: 'C', label: 'C特化', set: { spa: 32 }, up: 'spa' },
    { id: 'a', label: 'A全振り', set: { atk: 32 } },
    { id: 'c', label: 'C全振り', set: { spa: 32 } },
    { id: '0', label: '無振り', set: { atk: 0, spa: 0 }, clearNature: true },
  ],
};
const PRESET_STATS = { def: ['hp', 'def', 'spd'], atk: ['atk', 'spa'] };
function applyPreset(set, group, id) {
  const p = PRESETS[group].find(x => x.id === id); if (!p) return;
  const sp = { ...emptySP(), ...set.sp };
  for (const k of PRESET_STATS[group]) sp[k] = p.set[k] ?? 0;
  // 合計66を超えたら、もう片方のグループ（少ない順・Hは最後）→素早さの順に削る
  const cap = RULE.statPoints.total;
  const order = [...PRESET_STATS[group === 'def' ? 'atk' : 'def']].sort((x, y) => (x === 'hp') - (y === 'hp') || (sp[x] || 0) - (sp[y] || 0)).concat('spe');
  let over = STATS.reduce((t, k) => t + (sp[k] || 0), 0) - cap;
  for (const k of order) { if (over <= 0) break; const d = Math.min(sp[k] || 0, over); sp[k] -= d; over -= d; }
  set.sp = sp;
  const base = gen.species.get(toID(set.species))?.baseStats || { atk: 100, spa: 100 };
  if (p.up) {
    const down = p.up === 'atk' ? 'spa' : p.up === 'spa' ? 'atk' : (base.atk >= base.spa ? 'spa' : 'atk');
    set.nature = NATURE_BY[`${p.up}-${down}`];
  } else if (p.clearNature) {
    // 無振り：攻撃を上げる性格なら無補正に戻す
    const nat = gen.natures.get(toID(set.nature));
    if (nat && ['atk', 'spa'].includes(nat.plus) && nat.plus !== nat.minus) set.nature = 'Serious';
  }
}
function presetHTML() {
  const row = (g, title) => `<div class="presets"><span class="small muted">${title}</span>${PRESETS[g].map(p => `<button type="button" class="ps" data-pg="${g}" data-pid="${p.id}" title="${p.up ? '性格も変更' : '性格はそのまま'}">${esc(p.label)}</button>`).join('')}</div>`;
  return row('def', '耐久') + row('atk', '攻撃');
}
function bindPresets(root, set, commit) {
  root.querySelectorAll('.ps').forEach(b => b.onclick = () => { applyPreset(set, b.dataset.pg, b.dataset.pid); commit(); });
}
function teamCard(s, i) {
  if (!s) return `<div class="card"><div class="head">${spriteHTML('', '')}<input data-i="${i}" class="t-species" placeholder="${i + 1}体目：押して選ぶ／名前で検索"></div></div>`;
  const st = statsOf(s);
  const mega = megaForm(s);
  const stM = mega ? statsOf(s, true) : null;
  const u = usageById[toID(s.species)];
  const total = spTotal(s.sp);
  const natures = [...gen.natures].map(n => n.name);
  return `<div class="card" data-i="${i}">
    <div class="head">${spriteHTML(s.species)}
      <div style="flex:1"><input class="t-species" data-i="${i}" value="${esc(jaSpecies(s.species))}">
      <div>${typesHTML(s.species)} ${u?.rank ? `<span class="pill">使用率${u.rank}位</span>` : ''}</div></div>
      <div class="grid" style="gap:4px">
        <button class="t-usage small" ${u ? '' : 'disabled'} title="使用率1位の型（特性・持ち物・性格・能力ポイント・技）を入れる">定番の型</button>
        <button class="t-tobox small" type="button" title="パーティから外してボックスにしまう">ボックスへ</button>
        <button class="t-clear small danger">削除</button></div>
    </div>
    ${cardBody('t' + i + s.species, s, `<div class="kv">
      <label>特性</label><select class="t-ability">${speciesAbilities(s.species).map(a => `<option value="${esc(a)}" ${a === s.ability ? 'selected' : ''}>${esc(jaAbility(a))}</option>`).join('')}</select>
      <label>持ち物</label><input class="t-item" value="${esc(s.item ? jaItem(s.item) : 'なし')}">
      <label>性格</label><select class="t-nature">${natures.map(n => `<option value="${n}" ${n === s.nature ? 'selected' : ''}>${esc(jaNature(n))}</option>`).join('')}</select>
    </div>
    <label>能力ポイント（合計 <b style="color:${total > RULE.statPoints.total ? 'var(--opp)' : 'inherit'}">${total}</b> / ${RULE.statPoints.total}、1つ最大${RULE.statPoints.perStat}）${stM ? '<span class="small muted">　灰色の数字＝メガシンカ後</span>' : ''}</label>
    <div class="sptable">
      ${STATS.map(k => `<div>${STAT_S[k]}<br><input type="number" min="0" max="${RULE.statPoints.perStat}" class="t-sp" data-k="${k}" value="${s.sp[k] || 0}"><div class="stat">${st ? st[k] : '-'}${stM ? `<div class="muted small" title="メガシンカ後">${stM[k]}</div>` : ''}</div></div>`).join('')}
    </div>
    ${presetHTML()}
    <label>技</label>
    <div class="movegrid">${[0, 1, 2, 3].map(j => `<input class="t-move" data-j="${j}" value="${esc(jaMove(s.moves[j]))}" placeholder="技${j + 1}">`).join('')}</div>
    ${mega ? `<div class="small muted">メガシンカ可：${esc(jaSpecies(mega))}（特性 ${esc(jaAbility(Object.values(gen.species.get(toID(mega))?.abilities || {})[0]))}）</div>` : ''}`)}
  </div>`;
}
// 選出はパーティの番号で覚えているので、その番号のポケモンが変わったら選出から外す
function dropPickSlot(slot) {
  const st = load('setup', null); if (!st || !Array.isArray(st.myPick)) return;
  const n = st.myPick.length; st.myPick = st.myPick.filter(p => p !== slot); if (st.myPick.length !== n) save('setup', st);
}
function bindTeamCard(i, team = getTeam()) {
  // パーティは全カード・ボックスで1つを共有（別々に読み込むと、先に変えたカードの内容が上書きで消える）
  const root = document.querySelector(`.teamgrid > :nth-child(${i + 1})`);
  const commit = (rerender = true) => { save('team', team); if (rerender) renderTeam(); };
  attachCombo(root.querySelector('.t-species'), speciesOptions, n => { if (!n) return; if (team[i]?.species !== n) dropPickSlot(i); team[i] = usageSet(n); commit(); });
  const s = team[i]; if (!s) return;
  root.querySelector('.t-usage').onclick = async () => { if (!await ask(`${jaSpecies(s.species)}の今の型を、使用率1位の型で上書きしますか？`)) return; team[i] = usageSet(s.species); commit(); };
  root.querySelector('.t-clear').onclick = async () => { if (!await ask(`${jaSpecies(s.species)}をパーティから外しますか？（型は消えます。残したいときは「ボックスへ」）`)) return; dropPickSlot(i); team[i] = null; commit(); };
  root.querySelector('.t-ability').onchange = e => { s.ability = e.target.value; commit(false); };
  root.querySelector('.t-nature').onchange = e => { s.nature = e.target.value; commit(); };
  bindPresets(root, s, () => commit());
  root.querySelector('.t-item').dataset.allowEmpty = 1; attachCombo(root.querySelector('.t-item'), () => itemOptionsFor(s.species), n => { s.item = n; commit(); });
  root.querySelectorAll('.t-sp').forEach(inp => inp.onchange = () => { s.sp[inp.dataset.k] = clampSP(s.sp, inp.dataset.k, inp.value); commit(); });
  // ダブルクリック：32（合計66を超えない範囲で最大）⇔ 0
  root.querySelectorAll('.t-sp').forEach(inp => inp.ondblclick = () => {
    const k = inp.dataset.k, cur = s.sp[k] || 0;
    const others = STATS.reduce((t, x) => t + (x === k ? 0 : (s.sp[x] || 0)), 0);
    const target = Math.max(0, Math.min(RULE.statPoints.perStat, RULE.statPoints.total - others));
    s.sp[k] = cur >= target ? 0 : target; commit();
  });
  root.querySelectorAll('.t-move').forEach(inp => (inp.dataset.allowEmpty = 1) && attachCombo(inp, () => moveOptionsFor(s.species), n => {
    const j = +inp.dataset.j, dup = n ? s.moves.findIndex((m, k) => k !== j && m === n) : -1;
    if (dup >= 0) { s.moves[dup] = s.moves[j]; s.moves[j] = n; commit(); return; } // 同じ技が別の欄にあれば入れ替え
    s.moves[j] = n; commit(false);
  }));
}

// ================================================================ ダメージ計算（単体ツール）
const CALC_RANK_KEYS = ['atk', 'def', 'spa', 'spd', 'spe'];
function calcSideDefault(name) { return { ...usageSet(name), mega: false, boosts: zeroBoosts(), status: '', hpPct: 100 }; }
function getCalc() {
  const c = load('calc', null);
  const atk = cleanSet(c?.atk), def = cleanSet(c?.def);
  if (atk && def) {
    const side = x => ({ ...x, boosts: { ...zeroBoosts(), ...(x.boosts || {}) }, hpPct: Math.max(1, Math.min(100, parseInt(x.hpPct) || 100)), status: typeof x.status === 'string' ? x.status : '' });
    const f = c.field && typeof c.field === 'object' ? c.field : {};
    return { atk: side(atk), def: side(def), field: { weather: '', terrain: '', reflect: false, light: false, veil: false, crit: false, ...f }, extra: Array.isArray(c.extra) ? c.extra.filter(m => typeof m === 'string') : [] };
  }
  const top = USAGE.pokemon;
  return { atk: calcSideDefault(top[0]?.name || 'Garchomp'), def: calcSideDefault(top[1]?.name || 'Primarina'), field: { weather: '', terrain: '', reflect: false, light: false, veil: false, crit: false }, extra: [] };
}
const calcSpecies = x => x.mega && megaForm(x) ? megaForm(x) : x.species;
const calcAbility = x => x.mega && megaForm(x) ? (Object.values(gen.species.get(toID(megaForm(x)))?.abilities || {})[0] || x.ability) : x.ability;
function calcPoke(x) {
  const sp = calcSpecies(x);
  const base = new C.Pokemon(gen, sp, { nature: x.nature, evs: x.sp });
  const curHP = Math.max(1, Math.floor(base.maxHP() * (x.hpPct ?? 100) / 100));
  return new C.Pokemon(gen, sp, { nature: x.nature, evs: x.sp, ability: calcAbility(x), item: x.item || undefined, boosts: { ...x.boosts }, status: x.status || '', curHP });
}
function calcOne(c, moveName) {
  try {
    const a = calcPoke(c.atk), d = calcPoke(c.def);
    const move = new C.Move(gen, moveName, { ability: a.ability, item: a.item, species: a.name, isCrit: !!c.field.crit });
    if (move.category === 'Status') return null;
    const f = c.field;
    const field = new C.Field({ gameType: 'Singles', weather: f.weather || undefined, terrain: f.terrain || undefined, defenderSide: { isReflect: f.reflect, isLightScreen: f.light, isAuroraVeil: f.veil } });
    const res = C.calculate(gen, a, d, move, field);
    const rolls = flatRolls(res.damage).sort((x, y) => x - y);
    return { move: res.move || move, rolls, min: rolls[0], max: rolls[rolls.length - 1], maxHP: d.maxHP(), curHP: d.curHP(), sash: c.def.item === 'Focus Sash' && (c.def.hpPct ?? 100) >= 100, desc: (() => { try { return res.desc(); } catch { return ''; } })() };
  } catch (e) { return null; }
}
function calcMoveList(c) {
  const u = usageById[toID(c.atk.species)];
  const names = [];
  const add = (n, tag) => { if (n && !names.some(x => x.n === n)) names.push({ n, tag }); };
  // マイパーティから選んだポケモン（同じポケモン・同じ技）なら、登録した技を上に並べる
  const own = (c.atk.moves || []).filter(Boolean);
  const fromTeam = own.length && getTeam().some(t => t && t.species === c.atk.species && own.every(n => t.moves.includes(n)));
  if (fromTeam) for (const n of own) add(n, `マイパーティの技${u?.moves.find(m => m.name === n) ? `（採用率${u.moves.find(m => m.name === n).pct}%）` : ''}`);
  for (const m of u?.moves || []) add(m.name, `${m.pct}%`);
  for (const n of own) add(n, '登録技');
  for (const n of c.extra || []) add(n, '追加');
  // 覚える技で一番ダメージが入る技（一覧に無ければ）
  let best = null, shown = 0;
  for (const x of names) { const r = calcOne(c, x.n); if (r) shown = Math.max(shown, r.max); }
  for (const n of learnable(calcSpecies(c.atk)) || learnable(c.atk.species) || []) {
    if (names.some(x => x.n === n)) continue;
    const mv = gen.moves.get(toID(n)); if (!mv || mv.category === 'Status' || !mv.basePower || ['explosion', 'selfdestruct', 'mistyexplosion', 'finalgambit'].includes(toID(n))) continue;
    const r = calcOne(c, n); if (r && r.max > (best?.v ?? shown)) best = { n, v: r.max };
  }
  if (best) add(best.n, 'データに無い最強技');
  return names;
}
function calcSideHTML(c, role) {
  const x = c[role], st = (() => { try { return calcPoke(x).stats; } catch { return null; } })();
  const mega = megaForm(x), total = spTotal(x.sp), u = usageById[toID(x.species)];
  const natures = [...gen.natures].map(n => n.name);
  const ranks = []; for (let v = 6; v >= -6; v--) ranks.push(v);
  const team = getTeam().filter(Boolean), opps = getSetup().opp || [];
  const chips = (arr, src) => arr.map((s, i) => `<span class="chip" data-load="${role}|${src}|${i}">${spriteHTML(s.species, 'small')}${esc(jaSpecies(s.species))}</span>`).join('');
  return `<div class="card calcside ${role === 'atk' ? 'mine' : 'opp'}" data-role="${role}">
    <b style="font-size:15px">${role === 'atk' ? '攻撃側' : '防御側'}</b>
    ${team.length || opps.length ? `<details class="callwrap" data-ck="call${role}" ${!isMob() || CARD_OPEN.has('call' + role) ? 'open' : ''}><summary class="small">▶ マイパーティ・相手の想定から呼び出す</summary><div class="callrow">
      ${team.length ? `<div><span class="small muted">マイパーティから</span><div class="chips">${chips(team, 'team')}</div></div>` : ''}
      ${opps.length ? `<div><span class="small muted">相手の想定から</span><div class="chips">${chips(opps, 'opp')}</div></div>` : ''}</div></details>` : ''}
    <div class="head">${spriteHTML(calcSpecies(x))}
      <div style="flex:1"><input class="c-species" value="${esc(jaSpecies(x.species))}">
      <div>${typesHTML(calcSpecies(x))} ${u?.rank ? `<span class="pill">使用率${u.rank}位</span>` : ''}</div></div>
      <button class="c-usage small" type="button" ${u ? '' : 'disabled'}>定番の型</button>
    </div>
    ${mega ? `<label class="megabtn ${x.mega ? 'on' : ''}"><input type="checkbox" class="c-mega" ${x.mega ? 'checked' : ''}><span>メガシンカ</span><span class="small">→ ${esc(jaSpecies(mega))}</span></label>` : ''}
    ${cardBody('calc' + role, x, `<div class="kv">
      <label>特性</label><select class="c-ability">${(x.mega && mega ? [calcAbility(x)] : speciesAbilities(x.species)).map(a => `<option value="${esc(a)}" ${a === calcAbility(x) ? 'selected' : ''}>${esc(jaAbility(a))}</option>`).join('')}</select>
      <label>持ち物</label><input class="c-item" value="${esc(x.item ? jaItem(x.item) : 'なし')}">
      <label>性格</label><select class="c-nature">${natures.map(n => `<option value="${n}" ${n === x.nature ? 'selected' : ''}>${esc(jaNature(n))}</option>`).join('')}</select>
      <label>状態</label><select class="c-status">${Object.entries(STJ_ALL).map(([v, l]) => `<option value="${v}" ${v === (x.status || '') ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label>残りHP</label><div><input type="number" class="c-hp" min="1" max="100" value="${x.hpPct ?? 100}" style="width:64px"> %</div>
    </div>
    <label class="small muted">能力ポイント（合計 <b style="color:${total > RULE.statPoints.total ? 'var(--opp)' : 'inherit'}">${total}</b> / ${RULE.statPoints.total}）</label>
    <div class="sptable">${STATS.map(k => `<div>${STAT_S[k]}<br><input type="number" min="0" max="${RULE.statPoints.perStat}" class="c-sp" data-k="${k}" value="${x.sp[k] || 0}"><div class="stat">${st ? st[k] : '-'}</div></div>`).join('')}</div>
    ${presetHTML()}
    <div class="ed-ranks" style="margin-top:4px"><span class="small muted" style="align-self:center">ランク</span>${CALC_RANK_KEYS.map(k => `<label>${STAT_JA[k]}<select class="c-rank" data-k="${k}">${ranks.map(v => `<option value="${v}" ${v === (x.boosts[k] || 0) ? 'selected' : ''}>${v > 0 ? '+' + v : v === 0 ? '±0' : v}</option>`).join('')}</select></label>`).join('')}</div>`,
      `${esc(jaAbility(calcAbility(x)))}・${esc(jaItem(x.item) || 'もちものなし')}・${esc(jaNature(x.nature))}<br>HP${x.hpPct ?? 100}%${x.status ? '・' + esc(STJ_ALL[x.status] || '') : ''}${CALC_RANK_KEYS.some(k => x.boosts[k]) ? '・ランク ' + CALC_RANK_KEYS.filter(k => x.boosts[k]).map(k => STAT_JA[k] + (x.boosts[k] > 0 ? '+' : '') + x.boosts[k]).join(' ') : ''}`)}
  </div>`;
}
function renderCalc() {
  const app = document.getElementById('app');
  const c = getCalc();
  const f = c.field;
  const list = calcMoveList(c);
  const rows = list.map(({ n, tag }) => ({ n, tag, r: calcOne(c, n) })).filter(x => x.r);
  const defName = jaSpecies(calcSpecies(c.def));
  const chk = (k, l) => `<label class="ck"><input type="checkbox" class="c-f" data-k="${k}" ${f[k] ? 'checked' : ''}>${l}</label>`;
  const sel = (k, opts) => `<select class="c-f" data-k="${k}">${Object.entries(opts).map(([v, l]) => `<option value="${v}" ${f[k] === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  app.innerHTML = `
  <div class="row" style="justify-content:space-between"><h2>ダメージ計算</h2>
    <span><button class="mobonly" type="button" onclick="document.getElementById('c-result').scrollIntoView({behavior:'smooth'})">結果へ↓</button> <button id="c-swap" type="button">⇄ 攻防交代</button> <button id="c-reset" type="button">リセット</button></span></div>
  <div class="calcgrid">${calcSideHTML(c, 'atk')}${calcSideHTML(c, 'def')}</div>
  <div class="panel" style="margin-top:12px"><div class="ed-row">
    <label>天候 ${sel('weather', { '': 'なし', Sun: 'はれ', Rain: 'あめ', Sand: 'すなあらし', Snow: 'ゆき' })}</label>
    <label>フィールド ${sel('terrain', { '': 'なし', Electric: 'エレキ', Grassy: 'グラス', Psychic: 'サイコ', Misty: 'ミスト' })}</label>
    <span class="small muted">防御側の場：</span>${chk('reflect', 'リフレクター')}${chk('light', 'ひかりのかべ')}${chk('veil', 'オーロラベール')}
    ${chk('crit', '急所')}
  </div></div>
  <div class="panel" id="c-result" style="margin-top:12px;scroll-margin-top:90px">
    <div class="row" style="justify-content:space-between"><h3>${esc(jaSpecies(calcSpecies(c.atk)))} → ${esc(defName)}（HP ${rows[0]?.r.curHP ?? '-'}/${rows[0]?.r.maxHP ?? '-'}）</h3>
      <div class="row" style="gap:6px"><input id="c-addmove" placeholder="技を追加（押すと候補）" style="width:220px"></div></div>
    <table class="moves calcres"><tr><th>技</th><th>採用率</th><th class="num">威力</th><th>${esc(defName)}の残りHP</th><th class="num">確定数</th><th class="num">ダメージ量</th></tr>
    ${rows.map(({ n, tag, r }) => {
      const lo = r.min / r.maxHP * 100, hi = r.max / r.maxHP * 100;
      const ko = koText(r.rolls, r.curHP, r.sash);
      return `<tr title="${esc(r.desc)}"><td>${typeTag(r.move.type)}${esc(jaMove(n))}${r.move.priority ? `<span class="pill">優先${r.move.priority > 0 ? '+' : ''}${r.move.priority}</span>` : ''}</td>
        <td class="small muted">${esc(tag)}${c.extra.includes(n) ? ` <a href="#" data-rm="${esc(n)}">×</a>` : ''}</td>
        <td class="num">${r.move.bp || '-'}</td>
        <td>${hpLeftHTML(r.curHP, r.maxHP, r.min, r.max)}</td>
        <td class="num ${ko.startsWith('確定1') || ko.startsWith('乱数1') ? 'ko' : ''}">${ko}</td>
        <td class="num small muted">${r.min}〜${r.max}</td></tr>`;
    }).join('') || '<tr><td colspan="6" class="muted">攻撃技がありません</td></tr>'}
    </table>
    ${noteHTML('計算について', ['残りHP＝その技を受けたあとに防御側のHPがどれだけ残るか。バーの濃い色＝最低でも残る分、薄い色＝乱数しだいで残る分（緑＝半分より上、黄＝2割〜半分、赤＝2割以下）', 'ダメージは乱数16段階すべてで計算', '確定数は残りHPに対して（きあいのタスキはHP満タンのときだけ考慮）', '行にカーソルを合わせると計算の内訳（英語）が出る'])}
  </div>`;

  const commit = () => { save('calc', c); renderCalc(); };
  app.querySelectorAll('details.cbody, details.callwrap').forEach(d => d.ontoggle = () => { if (isMob()) d.open ? CARD_OPEN.add(d.dataset.ck) : CARD_OPEN.delete(d.dataset.ck); });
  for (const role of ['atk', 'def']) {
    const x = c[role], root = app.querySelector(`.calcside[data-role="${role}"]`);
    attachCombo(root.querySelector('.c-species'), speciesOptions, n => { if (!n) return; c[role] = calcSideDefault(n); commit(); });
    root.querySelector('.c-usage').onclick = () => { c[role] = calcSideDefault(x.species); commit(); };
    const mg = root.querySelector('.c-mega'); if (mg) mg.onchange = () => { x.mega = mg.checked; commit(); };
    root.querySelector('.c-ability').onchange = e => { if (!x.mega) x.ability = e.target.value; commit(); };
    root.querySelector('.c-nature').onchange = e => { x.nature = e.target.value; commit(); };
    root.querySelector('.c-status').onchange = e => { x.status = e.target.value; commit(); };
    root.querySelector('.c-hp').onchange = e => { const v = parseInt(e.target.value); if (!isNaN(v)) x.hpPct = Math.max(1, Math.min(100, v)); commit(); };
    const it = root.querySelector('.c-item'); it.dataset.allowEmpty = 1; attachCombo(it, () => itemOptionsFor(x.species), n => { x.item = n; if (!megaForm(x)) x.mega = false; commit(); });
    root.querySelectorAll('.c-sp').forEach(inp => {
      inp.onchange = () => { x.sp[inp.dataset.k] = clampSP(x.sp, inp.dataset.k, inp.value); commit(); };
      inp.ondblclick = () => { const k = inp.dataset.k, cur = x.sp[k] || 0; const others = STATS.reduce((t, s2) => t + (s2 === k ? 0 : (x.sp[s2] || 0)), 0); const target = Math.max(0, Math.min(RULE.statPoints.perStat, RULE.statPoints.total - others)); x.sp[k] = cur >= target ? 0 : target; commit(); };
    });
    root.querySelectorAll('.c-rank').forEach(s2 => s2.onchange = () => { x.boosts[s2.dataset.k] = +s2.value; commit(); });
    bindPresets(root, x, commit);
    root.querySelectorAll('[data-load]').forEach(ch => ch.onclick = () => {
      const [r, src, i] = ch.dataset.load.split('|');
      const s = src === 'team' ? getTeam().filter(Boolean)[+i] : getSetup().opp[+i];
      if (s) { c[r] = { ...clone(s), mega: false, boosts: zeroBoosts(), status: '', hpPct: 100 }; delete c[r].useMega; delete c[r].spreadIdx; delete c[r].pickWhy; commit(); }
    });
  }
  app.querySelectorAll('.c-f').forEach(el => el.onchange = () => { f[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value; commit(); });
  app.querySelector('#c-swap').onclick = () => { [c.atk, c.def] = [c.def, c.atk]; c.extra = []; commit(); };
  app.querySelector('#c-reset').onclick = async () => { if (!(await ask('攻撃側・防御側の入力を両方とも最初の状態に戻しますか？', '戻す'))) return; localStorage.removeItem(K('calc')); renderCalc(); };
  const am = app.querySelector('#c-addmove'); am.dataset.allowEmpty = 1;
  attachCombo(am, () => moveOptionsFor(calcSpecies(c.atk)).filter(o => { const mv = gen.moves.get(toID(o.value)); return mv && mv.category !== 'Status'; }), n => { if (n && !c.extra.includes(n)) { c.extra.push(n); commit(); } });
  app.querySelectorAll('[data-rm]').forEach(a => a.onclick = e => { e.preventDefault(); c.extra = c.extra.filter(n => n !== a.dataset.rm); commit(); });
}

// ================================================================ 選出・相手の想定
// 選出画面で変えた技（この選出だけ。マイパーティ自体は変えない）。ポケモンが入れ替わっていたら無効
function partyMoves(setup, ti, mon) {
  const o = setup.myMoves?.[ti];
  return o && o.species === mon.species && Array.isArray(o.moves) ? [0, 1, 2, 3].map(k => o.moves[k] || '') : [0, 1, 2, 3].map(k => mon.moves[k] || '');
}
const withPartyMoves = (setup, ti, mon) => ({ ...clone(mon), moves: partyMoves(setup, ti, mon) });
function getSetup() {
  const s = load('setup', null), team = getTeam();
  const ok = s && typeof s === 'object' && !Array.isArray(s) ? s : {};
  return { ...ok,
    myPick: (Array.isArray(ok.myPick) ? ok.myPick : []).map(p => Number.isInteger(p) ? (team[p] ? p : null) : cleanSet(p)).filter(p => p !== null).slice(0, 3),
    opp: (Array.isArray(ok.opp) ? ok.opp : []).map(cleanSet).filter(Boolean).slice(0, 3).map(o => Array.isArray(o.pick4) ? o : { ...o, pick4: defaultPick4(o) }) };
}
function renderSetup() {
  const team = getTeam();
  const setup = getSetup();
  // myPick の要素：数値＝マイパーティの番号／オブジェクト＝使用率一覧から選んだ型
  { const before = setup.myPick.length; setup.myPick = setup.myPick.filter(p => typeof p === 'object' ? p && p.species : team[p]); if (setup.myPick.length !== before) save('setup', setup); }
  const app = document.getElementById('app');
  const q = (app.dataset.q || ''), qm = (app.dataset.qm || '');
  const ranked = USAGE.pokemon;
  const search = qq => qq ? ranked.filter(u => norm(jaSpecies(u.name)).includes(norm(qq)) || (toID(qq) && toID(u.name).includes(toID(qq)))).slice(0, 40) : ranked.slice(0, 30);
  const filtered = search(q), filteredMe = search(qm);
  const oppIds = setup.opp.map(o => toID(o.species));
  const myFree = setup.myPick.map((p, k) => typeof p === 'object' ? { p, k } : null).filter(Boolean);
  const myFreeIds = myFree.map(x => toID(x.p.species));
  const pickNo = p => setup.myPick.indexOf(p) + 1;
  const ongoing = getBattle();
  app.innerHTML = `
  <div class="row" style="justify-content:space-between"><h2>選出・相手の想定</h2>${ongoing ? '<button class="primary" id="s-back" type="button">▶ 進行中のシミュに戻る</button>' : ''}</div>
  <div class="grid two">
    <div class="panel">
      <h3>こちらの選出（1〜${RULE.pickSize}体・最初に選んだのが先発）</h3>
      <div class="small muted">マイパーティから</div>
      <div class="chips">${team.some(Boolean) ? team.map((s, i) => s ? `<span class="chip mine ${setup.myPick.includes(i) ? 'sel' : ''}" data-i="${i}">${spriteHTML(s.species, 'small')}<b class="pno">${setup.myPick.includes(i) ? ['①','②','③','④','⑤','⑥'][pickNo(i) - 1] : ''}</b> ${esc(jaSpecies(s.species))}</span>` : '').join('') : '<button type="button" class="small" onclick="document.querySelector(\'[data-go=team]\').click()">マイパーティを作る</button>'}</div>
      <details class="note freepick" id="s-free" ${qm || FREE_OPEN ? 'open' : ''}><summary>ⓘ パーティ外のポケモンで試す</summary><div class="small muted" style="margin:6px 0">使用率の一覧から選ぶと、よく使われる型で入ります</div>
      <div class="row"><input id="s-qm" placeholder="ポケモンを検索（全${ranked.length}体）" value="${esc(qm)}" style="flex:1"><span class="muted small">${qm ? `検索結果 ${filteredMe.length}件${filteredMe.length >= 40 ? '（多いので先頭40件）' : ''}` : '使用率トップ30'}</span></div>
      <div class="chips" style="margin-top:8px">${filteredMe.map(u => { const x = myFree.find(f => toID(f.p.species) === toID(u.name)); return `<span class="chip mine ${x ? 'sel' : ''}" data-mn="${esc(u.name)}"><span class="rk">${u.rank}位</span>${spriteHTML(u.name, 'small')}<b class="pno">${x ? ['①','②','③','④','⑤','⑥'][x.k] : ''}</b>${esc(jaSpecies(u.name))}</span>`; }).join('')}</div></details>
    </div>
    <div class="panel">
      <div class="row" style="justify-content:space-between"><h3>相手の選出の想定（1〜${RULE.pickSize}体・最初に選んだのが先発）</h3>
        <button id="s-rand" type="button" title="${setup.opp.length && setup.opp.length < RULE.pickSize ? '選んだポケモンとよく一緒に使われ、弱点を補えるポケモンを入れます' : '使用率トップ30からランダムに選びます'}">🎲 ${setup.opp.length && setup.opp.length < RULE.pickSize ? '相性補完で残りを埋める' : setup.opp.length ? 'ランダムに選び直す' : 'ランダムに選ぶ'}</button></div>
      <div class="small warn-text" id="s-full"></div>
      <details class="opplist" ${setup.opp.length < RULE.pickSize || q ? 'open' : ''}><summary class="small muted">${setup.opp.length < RULE.pickSize || q ? 'ポケモン一覧' : `${RULE.pickSize}体選び済み（入れ替えるときは一覧を開く）`}</summary>
      <div class="row"><input id="s-q" placeholder="ポケモンを検索（全${ranked.length}体）" value="${esc(q)}" style="flex:1"><span class="muted small">${q ? `検索結果 ${filtered.length}件${filtered.length >= 40 ? '（多いので先頭40件）' : ''}` : '使用率トップ30'}</span></div>
      <div class="chips" style="margin-top:8px">${filtered.map(u => `<span class="chip ${oppIds.includes(toID(u.name)) ? 'sel' : ''}" data-n="${esc(u.name)}"><span class="rk">${u.rank}位</span>${spriteHTML(u.name, 'small')}<b class="pno">${oppIds.includes(toID(u.name)) ? ['①','②','③','④','⑤','⑥'][oppIds.indexOf(toID(u.name))] : ''}</b>${esc(jaSpecies(u.name))}</span>`).join('')}</div></details>
    </div>
  </div>
  ${setup.myPick.length ? `<h3 class="sec me">こちらの${setup.myPick.length}体<span class="small muted">（並び順＝出す順）</span></h3>
  <div class="grid teamgrid">${setup.myPick.map((p, k) => typeof p === 'object' ? oppCard(p, k, true) : team[p] ? partyPickCard(team[p], k, p, setup) : '').join('')}</div>` : ''}
  <h3 class="sec opp">相手の${setup.opp.length || ''}体<span class="small muted">（最初は一番使われている型）</span></h3>
  <div class="grid teamgrid">${setup.opp.map((o, i) => oppCard(o, i)).join('') || '<div class="muted">相手のポケモンを選ぶとここに型が出ます</div>'}</div>
  ${(() => {
    const w = [], cnt = (arr) => { const m = {}; arr.filter(Boolean).forEach(x => m[x] = (m[x] || 0) + 1); return Object.keys(m).filter(k => m[k] > 1); };
    const mySp = setup.myPick.map(p => typeof p === 'object' ? p.species : team[p]?.species).filter(Boolean);
    const dupMy = cnt(mySp.map(x => jaSpecies(x))); if (dupMy.length) w.push(`こちらの選出に同じポケモンが2体います：${dupMy.join('、')}`);
    if (RULE.itemClause) {
      const dupMi = cnt(setup.myPick.map(p => typeof p === 'object' ? p.item : team[p]?.item)); if (dupMi.length) w.push(`こちらの選出で同じ持ち物が2体：${dupMi.map(jaItem).join('、')}`);
      const dupOi = cnt(setup.opp.map(o => o.item)); if (dupOi.length) w.push(`相手の想定で同じ持ち物が2体：${dupOi.map(jaItem).join('、')}（実際の対戦ではありえない組み合わせ）`);
    }
    return w.length ? `<div class="warnbox">⚠︎ ${w.join('<br>⚠︎ ')}</div>` : '';
  })()}
  <h3 class="sec">1対1の相性<span class="small muted">（だれを選出するかの目安）</span></h3>
  ${noteHTML('表の見方', ['有利＝お互い一番強い技を撃ち合うと、こちらが先に倒せる。不利＝先に倒される。五分＝同じ発数で同速など', '「こちら2発・相手3発で倒す」＝こちらは2回当てれば倒せて、相手はこちらを倒すのに3回かかる。同じ発数なら素早さが速いほうが勝つ', '小さい字＝それぞれの一番強い技と、1回で削れるHPの割合（こちらの技／相手の技）', '一番右＝有利な相手の数。多いほど選出しやすい', '交代・積み技・状態異常・持ち物の効果（きあいのタスキ等）は入れていないので、あくまで目安', `ダメージは${modeLabel()}・メガシンカ前の状態で計算`])}
  ${matrixHTML(team, setup)}
  ${(() => {
    const ready = setup.myPick.length && setup.opp.length, vs = `${setup.myPick.length || '?'} vs ${setup.opp.length || '?'}`;
    return `<div class="modecards">
    <div class="modecard">
      <div class="mc-title">▶ 自分で進める</div>
      <div class="mc-desc">1ターンずつ、こちらと相手の行動を選んで進めます。</div>
      <div class="mc-spacer"></div>
      <button class="primary mc-btn" id="s-start" ${ready ? '' : 'disabled'}>${ready ? `${vs} でシミュを始める` : 'まず両方のポケモンを選んでください'}</button>

    </div>
    <div class="modecard ai">
      <div class="mc-title">🧠 自動で決着まで（勝敗予測）</div>
      <div class="mc-desc">お互いが最善手を選び続けたら、どちらが勝つかを最後まで計算します。</div>
      <label class="mc-opt">相手の動き ${oppModeSelect()}</label>
      <label class="mc-opt">読みの深さ ${depthSelect()}</label>
      <button class="primary mc-btn" id="s-solve" ${ready ? '' : 'disabled'}>${ready ? `${vs} の勝敗を予測する` : 'まず両方のポケモンを選んでください'}</button>
    </div></div>
    `;
  })()}
  <div id="s-solve-out"></div>`;
  { const b = app.querySelector('#s-solve'); if (b) b.onclick = () => { b.disabled = true; runSolver(app.querySelector('#s-solve-out'), initialState(team, setup)).finally(() => { b.disabled = false; }); }; }

  app.querySelectorAll('.chip.mine').forEach(c => c.onclick = () => {
    const i = +c.dataset.i; const k = setup.myPick.indexOf(i);
    if (k >= 0) setup.myPick.splice(k, 1); else if (setup.myPick.length < RULE.pickSize) setup.myPick.push(i);
    save('setup', setup); renderSetup();
  });
  app.querySelectorAll('.chip[data-mn]').forEach(c => c.onclick = () => {
    const n = c.dataset.mn; const k = setup.myPick.findIndex(p => typeof p === 'object' && toID(p.species) === toID(n));
    if (k >= 0) setup.myPick.splice(k, 1); else if (setup.myPick.length < RULE.pickSize) { const st = oppDefaultSet(n); delete st.useMega; setup.myPick.push(st); delete app.dataset.qm; } // 追加したら検索欄は空に戻す
    save('setup', setup); renderSetup();
  });
  app.querySelectorAll('.chip[data-n]').forEach(c => c.onclick = () => {
    const n = c.dataset.n; const k = setup.opp.findIndex(o => toID(o.species) === toID(n));
    if (k >= 0) setup.opp.splice(k, 1); else if (setup.opp.length < RULE.pickSize) { setup.opp.push(oppDefaultSet(n)); delete app.dataset.q; }
    else { c.animate?.([{ transform: 'translateX(-4px)' }, { transform: 'translateX(4px)' }, { transform: 'none' }], 200); const hint = app.querySelector('#s-full'); if (hint) hint.textContent = `相手は${RULE.pickSize}体まで。入れ替えるときは、選んだポケモンを押して外してから選んでください`; return; }
    save('setup', setup); renderSetup();
  });
  for (const [id, key] of [['s-q', 'q'], ['s-qm', 'qm']]) {
    const qi = app.querySelector('#' + id);
    const onQ = () => { app.dataset[key] = qi.value; const pos = qi.selectionStart; renderSetup(); const n = document.getElementById(id); n.focus(); n.setSelectionRange(pos, pos); };
    qi.oninput = e => { if (!e.isComposing) onQ(); };
    qi.addEventListener('compositionend', onQ);
  }
  setup.opp.forEach((o, i) => bindOppCard(setup, i));
  myFree.forEach(x => bindOppCard(setup, x.k, true));
  app.querySelectorAll('.go-team').forEach(b => b.onclick = () => go('team'));
  app.querySelectorAll('details.cbody').forEach(d => d.ontoggle = () => { if (isMob()) d.open ? CARD_OPEN.add(d.dataset.ck) : CARD_OPEN.delete(d.dataset.ck); });
  { const fr = app.querySelector('#s-free'); if (fr) fr.ontoggle = () => { FREE_OPEN = fr.open; }; }
  app.querySelectorAll('.pick-rm').forEach(b => b.onclick = () => { const L = b.dataset.side === 'me' ? setup.myPick : setup.opp; L.splice(+b.dataset.k, 1); save('setup', setup); renderSetup(); });
  // こちらの3体：技をこの選出だけ変える（マイパーティは変えない）
  app.querySelectorAll('.card[data-ti]').forEach(card => {
    const ti = +card.dataset.ti, m = team[ti]; if (!m) return;
    const a = partyMoves(setup, ti, m), base = [0, 1, 2, 3].map(k => m.moves[k] || '');
    const put = v => { setup.myMoves = { ...(setup.myMoves || {}) }; if (!v || v.join('|') === base.join('|')) delete setup.myMoves[ti]; else setup.myMoves[ti] = { species: m.species, moves: v }; save('setup', setup); renderSetup(); };
    bindPick4(card, usageById[toID(m.species)], () => a, () => put(a));
    const rs = card.querySelector('.pp-reset'); if (rs) rs.onclick = () => put(null);
  });
  app.querySelector('#s-rand').onclick = () => {
    const n = setup.opp.length;
    if (!n || n >= RULE.pickSize) setup.opp = randomPicks(RULE.pickSize);
    else fillComplement(setup.opp, RULE.pickSize);
    save('setup', setup); renderSetup();
  };
  const sb = app.querySelector('#s-back'); if (sb) sb.onclick = () => go('battle');
  app.querySelector('#s-start').onclick = async () => {
    if (getBattle() && !await ask('進行中のシミュレーションを破棄して新しく始めますか？')) return;
    startBattle(team, setup); go('battle');
  };
}
// ---- 相手選出のランダム／相性補完
const baseOf = name => gen.species.get(toID(name))?.baseSpecies || name;
function randomPicks(k) {
  const pool = USAGE.pokemon.slice(0, 30).map(u => u.name); const out = [];
  while (out.length < k && pool.length) {
    const n = pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
    if (out.some(o => baseOf(o.species) === baseOf(n))) continue;
    const st = oppDefaultSet(n); st.pickWhy = '使用率トップ30からランダム'; out.push(st);
  }
  return out;
}
const ALL_TYPES = () => [...gen.types].map(t => t.name).filter(t => t !== '???' && t !== 'Stellar');
function effAgainst(atkType, species) { const t = gen.types.get(toID(atkType)); let m = 1; for (const x of gen.species.get(toID(species))?.types || []) m *= t?.effectiveness[x] ?? 1; return m; }
function fillComplement(opp, k) {
  const top = USAGE.pokemon.slice(0, 40).map(u => u.name);
  while (opp.length < k) {
    const picked = opp.map(o => o.species);
    const mates = new Set(picked.flatMap(p => (usageById[toID(p)]?.teammates || []).slice(0, 15)));
    const cands = [...new Set([...mates, ...top])].filter(n => usageById[toID(n)] && !picked.some(p => baseOf(p) === baseOf(n)));
    // チームの弱点：誰かが2倍以上で、誰も半減以下で受けられないタイプ
    const types = ALL_TYPES();
    const holes = types.filter(T => picked.some(p => effAgainst(T, p) >= 2) && !picked.some(p => effAgainst(T, p) <= 0.5));
    const scored = cands.map(n => {
      let sc = 0; const why = [];
      for (const p of picked) { const list = usageById[toID(p)]?.teammates || []; const i = list.indexOf(n); if (i >= 0 && i < 15) { sc += (15 - i) / 5; if (i < 6) why.push(`${jaSpecies(p)}とよく一緒に使われる`); } }
      const covers = holes.filter(T => effAgainst(T, n) <= 0.5); sc += covers.length * 1.5;
      if (covers.length) why.push(`${covers.map(jaType).join('・')}弱点を補う`);
      const newWeak = types.filter(T => effAgainst(T, n) >= 2 && picked.some(p => effAgainst(T, p) >= 2)); sc -= newWeak.length * 1.2;
      const shared = (gen.species.get(toID(n))?.types || []).filter(t => picked.some(p => gen.species.get(toID(p))?.types.includes(t))); sc -= shared.length;
      sc += (300 - (usageById[toID(n)]?.rank || 300)) / 150;
      return { n, sc, why };
    }).sort((a, b) => b.sc - a.sc).slice(0, 5);
    if (!scored.length) break;
    // 上位5体から、点数に応じた重みでランダム（毎回少し違う構成になる）
    const min = Math.min(...scored.map(x => x.sc)); const ws = scored.map(x => x.sc - min + 0.5); let r = Math.random() * ws.reduce((a, b) => a + b, 0);
    const pick = scored.find((x, i) => (r -= ws[i]) <= 0) || scored[0];
    const st = oppDefaultSet(pick.n); st.pickWhy = pick.why.length ? pick.why.join('／') : '使用率が高い'; opp.push(st);
  }
}
// 選出画面で相手の技を4つに決めていれば、その4つだけを持つ型にする（決めていなければ採用率TOP10を全部候補に）
function oppAsSet(o) {
  const c = clone(o), four = (o.pick4 || []).filter(Boolean);
  if (four.length) { c.moves = four; c.fixed = true; }
  return c;
}
// 相手の技は最初から採用率の上位4つで埋めておく
const defaultPick4 = o => [0, 1, 2, 3].map(k => (usageById[toID(o.species)]?.moves || [])[k]?.name || '');
function oppDefaultSet(name) {
  const s = usageSet(name);
  s.moves = (usageById[toID(name)]?.moves || []).map(m => m.name); // 相手は技TOP10を全部候補として持つ
  s.useMega = !!megaForm(s);
  s.spreadIdx = 0;
  s.pick4 = defaultPick4(s);
  return s;
}
// スマホではカードの中身を畳む（見出しと1行の要約だけ出す）。パソコンは常に開く
const CARD_OPEN = new Set();
let FREE_OPEN = false;
function cardBody(key, set, body, line = null) {
  const mv = (set.pick4 && set.pick4.some(Boolean) ? set.pick4 : set.moves).filter(Boolean).slice(0, 4).map(jaMove).join('・');
  return `<details class="cbody" data-ck="${key}" ${!isMob() || CARD_OPEN.has(key) ? 'open' : ''}><summary><span class="cb-line">${line != null ? line : `${esc(jaItem(set.item) || 'もちものなし')}・${esc(jaAbility(set.ability))}<br>${esc(mv || '技なし')}`}</span><span class="cb-tap">変更</span></summary>${body}</details>`;
}
// マイパーティから選んだポケモンの型（技はこの選出だけ変えられる。ほかはマイパーティ画面で）
function partyPickCard(base, k, ti, setup) {
  const s = withPartyMoves(setup, ti, base), changed = s.moves.join('|') !== [0, 1, 2, 3].map(j => base.moves[j] || '').join('|');
  const st = statsOf(s), mega = megaForm(s), stM = mega ? statsOf(s, true) : null;
  const line = x => STATS.map(q => `${STAT_S[q]}${x?.[q] ?? '-'}`).join(' ');
  return `<div class="card mine" data-ti="${ti}">
    <div class="head">${spriteHTML(s.species)}<div style="flex:1"><b>${k + 1}番目${k === 0 ? '（先発）' : ''} ${esc(jaSpecies(s.species))}</b>
      <div>${typesHTML(s.species)} <span class="pill">マイパーティ</span></div></div>
      <div class="head-btns"><button type="button" class="small go-team" title="マイパーティ画面で編集">編集</button><button type="button" class="small pick-rm" data-side="me" data-k="${k}" title="選出から外す（マイパーティはそのまま）">外す</button></div></div>
    ${cardBody('ti' + ti, s, `<div class="kv">
      <label>特性</label><div>${esc(jaAbility(s.ability))}</div>
      <label>持ち物</label><div>${esc(s.item ? jaItem(s.item) : 'なし')}</div>
      <label>性格</label><div>${esc(jaNature(s.nature))}</div>
      <label>能力ポイント</label><div>${line(s.sp)}</div>
    </div>
    <div class="small"><b>実数値</b> ${line(st)}</div>
    ${stM ? `<div class="small muted">メガシンカ後（${esc(jaSpecies(mega))}） ${line(stM)}</div>` : ''}
    ${pick4HTML(s, usageById[toID(s.species)] || { moves: [] }, 'party', changed)}`)}
  </div>`;
}
function oppCard(o, i, mine = false) {
  const u = usageById[toID(o.species)] || { abilities: [], items: [], natures: [], spreads: [], moves: [] };
  const st = statsOf(o);
  const mega = megaForm(o);
  const opt = (arr, cur, fn) => arr.map(x => `<option value="${esc(x.name)}" ${x.name === cur ? 'selected' : ''}>${esc(fn(x.name))}（${x.pct}%）</option>`).join('');
  const moveSel = k => `<select class="o-move" data-k="${k}"><option value="">（なし）</option>${u.moves.map(m => `<option value="${esc(m.name)}" ${o.moves[k] === m.name ? 'selected' : ''}>${esc(jaMove(m.name))} ${Math.round(m.pct)}%</option>`).join('')}${o.moves[k] && !u.moves.some(m => m.name === o.moves[k]) ? `<option selected value="${esc(o.moves[k])}">${esc(jaMove(o.moves[k]))}</option>` : ''}</select>`;
  return `<div class="card ${mine ? 'mine' : ''}" data-${mine ? 'mi' : 'oi'}="${i}">
    <div class="head">${spriteHTML(o.species)}<div style="flex:1"><b>${`${i + 1}番目${i === 0 ? '（先発）' : ''} `}${esc(jaSpecies(o.species))}</b><div>${typesHTML(o.species)} <span class="pill">使用率${u.rank}位</span></div></div><div class="head-btns">${mine ? (inBox(boxSetOf(o)) ? '<button type="button" class="small" disabled>保存済み（マイパーティかボックス）</button>' : '<button type="button" class="small o-tobox" title="この型（いま選んでいる技）をマイパーティのボックスにしまう">ボックスに保存</button>') : ''}<button type="button" class="small pick-rm" data-side="${mine ? 'me' : 'opp'}" data-k="${i}" title="選出から外す">外す</button></div></div>
    ${cardBody((mine ? 'mi' : 'oi') + i + o.species, o, `<div class="kv">
      <label>特性</label><select class="o-ability">${opt(u.abilities, o.ability, jaAbility)}</select>
      <label>持ち物</label><select class="o-item">${opt(u.items, o.item, jaItem)}</select>
      <label>性格</label><select class="o-nature">${opt(u.natures, o.nature, jaNature)}${u.natures.some(x => x.name === o.nature) ? '' : `<option value="${esc(o.nature)}" selected>${esc(jaNature(o.nature))}</option>`}</select>
      <label>能力ポイント</label><select class="o-spread">${o.spreadIdx === -1 ? `<option value="-1" selected>${STATS.map(x => STAT_S[x] + (o.sp[x] || 0)).join(' ')}（特化ボタン）</option>` : ''}${u.spreads.map((s, k) => `<option value="${k}" ${k === o.spreadIdx ? 'selected' : ''}>${STATS.map(x => STAT_S[x] + s.sp[x]).join(' ')}（${s.pct}%）</option>`).join('')}</select>
    </div>
    ${presetHTML()}
    ${o.pickWhy ? `<div class="small" style="color:var(--accent)">🎲 ${esc(o.pickWhy)}</div>` : ''}
    <div class="small">実数値 ${st ? STATS.map(k => `${STAT_S[k]}${st[k]}`).join(' ') : '-'}</div>
    ${mine ? `${mega ? `<div class="small muted">メガシンカ可：${esc(jaSpecies(mega))}（対戦画面で選ぶ）</div>` : ''}
    ${pick4HTML(o, u, 'free')}` : `${mega ? `<label class="small"><input type="checkbox" class="o-mega" ${o.useMega ? 'checked' : ''}> メガシンカしてくる想定（${esc(jaSpecies(mega))}）</label>` : ''}
    ${pick4HTML(o, u)}`}`)}
  </div>`;
}
// 選んでいない技を採用率順に並べる。採用率4位と10ポイント以内の技には「4位と近い」の印を付ける
// 押すと、選んだ4つの中で採用率が一番低い技と入れ替える
function pick4CloseHTML(p, u) {
  const rest = u.moves.filter(m => !p.includes(m.name));
  if (!rest.length) return '';
  const pct = n => u.moves.find(m => m.name === n)?.pct ?? 0;
  const picked = p.filter(Boolean), low = picked.length === 4 ? picked.reduce((a, n) => (pct(n) < pct(a) ? n : a), picked[0]) : null;
  const m4 = u.moves[3]?.pct ?? 0;
  return `<div class="pick4-rest"><div class="small muted">ほかの技（採用率順・押すと入れ替え）</div>
    <div class="chips">${rest.map(m => { const near = p.filter(Boolean).length === 4 && m.pct >= m4 - 10; return `<button type="button" draggable="true" class="chip o-pick-swap ${near ? 'near' : ''}" data-from="${esc(low || '')}" data-to="${esc(m.name)}">${esc(jaMove(m.name))} ${m.pct}%${near ? '<span class="near-tag">採用率が近い</span>' : ''}</button>`; }).join('')}</div></div>`;
}
// mode：'opp'＝相手の想定／'party'＝マイパーティ（技そのものを変える）／'free'＝パーティ外から試すこちらのポケモン
function pick4HTML(o, u, mode = 'opp', changed = false) {
  const mineSpecies = mode === 'opp' ? null : o.species;
  const p = mode === 'party' ? [0, 1, 2, 3].map(k => o.moves[k] || '') : o.pick4 || ['', '', '', ''], on = p.some(Boolean);
  // マイパーティ：採用率に無い技（覚える技すべて）も選べるように
  const used = new Set(u.moves.map(m => m.name));
  const others = mineSpecies ? (learnable(mineSpecies) || ALL_MOVES).filter(n => !used.has(n)).sort((a, b) => jaMove(a).localeCompare(jaMove(b), 'ja')) : [];
  const sel = k => `<select class="o-pick" data-k="${k}"><option value="">（なし）</option>${u.moves.map(m => `<option value="${esc(m.name)}" ${p[k] === m.name ? 'selected' : ''}>${esc(jaMove(m.name))} ${Math.round(m.pct)}%</option>`).join('')}${others.length ? `<optgroup label="ほかの覚える技">${others.map(n => `<option value="${esc(n)}" ${p[k] === n ? 'selected' : ''}>${esc(jaMove(n))}</option>`).join('')}</optgroup>` : p[k] && !used.has(p[k]) ? `<option value="${esc(p[k])}" selected>${esc(jaMove(p[k]))}</option>` : ''}</select>`;
  return `<div class="pick4"><div class="pick4-head">${mode === 'party' ? `<b>技</b> <span class="small muted">${changed ? 'この選出だけ変更中（マイパーティはそのまま）' : 'この選出だけ変えられる（マイパーティはそのまま）'}</span>` : mode === 'free' ? `<b>技</b> <span class="small muted">${on ? '決めた技で対戦' : '技を決めないと、採用率TOP10を全部持っている扱い'}</span>` : `<b>相手の技</b> <span class="small muted">${on ? '決めた技だけを持っている想定で計算' : 'おまかせ：採用率TOP10を全部候補にして、場面ごとに打ちそうな技を選ぶ'}</span>`}</div>
    <div class="pick4-grid">${[0, 1, 2, 3].map(k => `<div class="pick4-slot" data-slot="${k}">${sel(k)}</div>`).join('')}</div>${pick4CloseHTML(p, u)}
    ${mode === 'party' ? (changed ? '<div class="row" style="gap:6px;margin-top:4px"><button type="button" class="small pp-reset">マイパーティの技に戻す</button></div>' : '') : [0, 1, 2, 3].every(k => p[k] === (u.moves[k]?.name || '')) ? '' : '<div class="row" style="gap:6px;margin-top:4px"><button type="button" class="small o-pick-top">採用率の上位4つに戻す</button></div>'}
    ${noteHTML('技の選び方', ['「採用率が近い」＝4番目に多い技と採用率の差が10ポイント以内。どちらを持っている型もほぼ同じくらいいるので、入れ替えて勝率を比べるのがおすすめ', '下の「ほかの技」を押すと、選んだ中で一番採用率の低い技と入れ替わる（空いている欄があればそこに入る）', 'パソコンでは、下の技を上の欄にドラッグして入れ替えもできる'])}</div>`;
}
function bindOppCard(setup, i, mine = false) {
  const root = document.querySelector(`[data-${mine ? 'mi' : 'oi'}="${i}"]`); const o = mine ? setup.myPick[i] : setup.opp[i];
  root.querySelectorAll('.o-move').forEach(sel => sel.onchange = () => { o.moves[+sel.dataset.k] = sel.value; save('setup', setup); renderSetup(); });
  const u = usageById[toID(o.species)];
  const commit = () => { save('setup', setup); renderSetup(); };
  root.querySelector('.o-ability').onchange = e => { o.ability = e.target.value; commit(); };
  root.querySelector('.o-item').onchange = e => { o.item = e.target.value; o.useMega = !!megaForm(o); commit(); };
  root.querySelector('.o-nature').onchange = e => { o.nature = e.target.value; commit(); };
  root.querySelector('.o-spread').onchange = e => { const v = +e.target.value; if (v < 0 || !u?.spreads?.[v]) return; o.spreadIdx = v; o.sp = { ...u.spreads[v].sp }; commit(); };
  bindPresets(root, o, () => { o.spreadIdx = -1; commit(); });
  const m = root.querySelector('.o-mega'); if (m) m.onchange = e => { o.useMega = e.target.checked; commit(); };
  const tb = root.querySelector('.o-tobox'); if (tb) tb.onclick = () => { const box = getBox(), x = boxSetOf(o); if (!inBox(x)) { box.push(x); save('box', box); } commit(); };
  bindPick4(root, u, () => (o.pick4 = o.pick4 || ['', '', '', '']), commit);
  const top = root.querySelector('.o-pick-top'); if (top) top.onclick = () => { o.pick4 = [0, 1, 2, 3].map(k => u?.moves[k]?.name || ''); commit(); };
}
// 技4つの選択欄（相手の想定・マイパーティ共通）。arr() は書き換える配列、commit() で保存
function bindPick4(root, u, arr, commit) {
  root.querySelectorAll('.o-pick').forEach(sel => sel.onchange = () => { const a = arr(); const v = sel.value, k = +sel.dataset.k; const dup = a.indexOf(v); if (v && dup >= 0 && dup !== k) a[dup] = a[k]; a[k] = v; commit(); });
  root.querySelectorAll('.o-pick-swap').forEach(b => b.onclick = () => { const a = arr(); const k = b.dataset.from ? a.indexOf(b.dataset.from) : a.indexOf(''); if (k >= 0) { a[k] = b.dataset.to; commit(); } });
  // ドラッグ＆ドロップ：下の技を上の欄に落とすと、その欄の技と入れ替え（パソコン向け。スマホは押して入れ替え）
  root.querySelectorAll('.o-pick-swap').forEach(b => b.ondragstart = e => { e.dataTransfer.setData('text/plain', b.dataset.to); e.dataTransfer.effectAllowed = 'move'; });
  root.querySelectorAll('.pick4-slot').forEach(sl => {
    sl.ondragover = e => { e.preventDefault(); sl.classList.add('over'); };
    sl.ondragleave = () => sl.classList.remove('over');
    sl.ondrop = e => { e.preventDefault(); sl.classList.remove('over'); const v = e.dataTransfer.getData('text/plain'); if (!v || !(u?.moves || []).some(m => m.name === v)) return; const a = arr(); const k = +sl.dataset.slot, dup = a.indexOf(v); if (dup >= 0) a[dup] = a[k]; a[k] = v; commit(); };
  });
}
// 1対1の有利・不利：お互い一番強い技を撃ち合ったら、どちらが先に倒れるか（何発で倒せるか＋素早さ）
function duel(st, me, op) {
  const give = bestHit(st, 'me', me, op), take = bestHit(st, 'opp', op, me);
  const ms = speedOf(st, 'me', me), os = speedOf(st, 'opp', op);
  const n = give.dmg > 0 ? Math.ceil(op.maxHP / give.dmg) : Infinity, m = take.dmg > 0 ? Math.ceil(me.maxHP / take.dmg) : Infinity;
  const pm = give.move ? priorityOf(st, 'me', me, give.move) : 0, po = take.move ? priorityOf(st, 'opp', op, take.move) : 0;
  const first = pm !== po ? (pm > po ? 'me' : 'opp') : ms > os ? 'me' : ms < os ? 'opp' : 'tie';
  let v = n === Infinity && m === Infinity ? 'even' : n < m ? 'good' : n > m ? 'bad' : first === 'me' ? 'good' : first === 'opp' ? 'bad' : 'even';
  return { give, take, ms, os, n, m, first, v };
}
function matrixHTML(team, setup) {
  const mine = [...team.map((m, i) => m && withPartyMoves(setup, i, m)).filter(Boolean), ...setup.myPick.filter(p => typeof p === 'object').map(oppAsSet)];
  if (!setup.opp.length || !mine.length) return '<div class="muted small">（相手を選ぶと表示）</div>';
  const st = newState(mine, setup.opp.map(oppAsSet));
  const LBL = { good: '有利', even: '五分', bad: '不利' };
  const hits = x => x === Infinity ? '倒せない' : `${x}発`;
  const teamL = team.filter(Boolean), pickOrder = [];
  setup.myPick.forEach(p => { if (typeof p === 'object') pickOrder.push(teamL.length + setup.myPick.filter(q => typeof q === 'object').indexOf(p)); else if (team[p]) pickOrder.push(teamL.indexOf(team[p])); });
  const pickedIdx = new Set(pickOrder);
  const dupName = new Set(mine.map(m => m.species).filter((x, i, a) => a.indexOf(x) !== i));
  const rowName = i => esc(jaSpecies(mine[i].species)) + (dupName.has(mine[i].species) ? (i < teamL.length ? '（パーティ）' : '（一覧から）') : '');
  const rows = st.sides.me.team.map((me, idx) => { const ds = st.sides.opp.team.map(op => duel(st, me, op)); return { me, idx, ds, wins: ds.filter(d => d.v === 'good').length, loses: ds.filter(d => d.v === 'bad').length }; });
  const rank = [...rows].sort((a, b) => b.wins - a.wins || a.loses - b.loses).filter(r => r.wins > 0).slice(0, 3);
  let h = `<div class="mx-sumline">${rank.length ? `有利な相手が多い順：${rank.map(r => `<b>${rowName(r.idx)}</b>（${r.wins}/${r.ds.length}）`).join('、')}` : 'タイマンで有利な組み合わせはありません（交代や積み技で崩す必要あり）'}</div>
  <div class="mx-wrap"><table class="matrix"><tr><th>こちら ＼ 相手</th>${setup.opp.map(o => `<th>${spriteHTML(o.species, 'small')}<br><span class="nw">${esc(jaSpecies(o.species))}</span></th>`).join('')}<th class="nw">有利数</th></tr>`;
  // 選出中のポケモンを選んだ順に一番上へ。そのあとに残り
  const shown = [...pickOrder.map(i => rows[i]).filter(Boolean), ...rows.filter(r => !pickedIdx.has(r.idx))];
  shown.forEach(({ me, idx, ds, wins }, n) => {
    h += `<tr class="${n === pickOrder.length && n ? 'mx-gap ' : ''}"${pickedIdx.has(idx) ? 'picked' : ''}"><th style="text-align:left">${spriteHTML(me.set.species, 'small')} <span class="nw">${rowName(idx)}</span>${pickedIdx.has(idx) ? '<span class="pill">選出中</span>' : ''}</th>`;
    ds.forEach(d => {
      h += `<td class="${d.v}"><div class="mx-v">${LBL[d.v]}</div>
        <div class="mx-why"><span class="nw">${d.n === Infinity ? 'こちら倒せない' : `こちら${d.n}発`}</span>・<span class="nw">${d.m === Infinity ? '相手倒せない' : `相手${d.m}発`}</span>${d.n !== Infinity && d.m !== Infinity ? `<br><span class="nw">${d.first === 'me' ? 'こちらが先' : d.first === 'opp' ? '相手が先' : '同速'}</span>` : ''}</div>
        <div class="mx-detail">${d.give.move ? `${esc(jaMove(d.give.move))} ${d.give.pct}%` : '攻撃技なし'}／${d.take.move ? `${esc(jaMove(d.take.move))} ${d.take.pct}%` : '攻撃技なし'}</div></td>`;
    });
    h += `<td class="mx-sum"><b>${wins}</b>/${ds.length}</td></tr>`;
  });
  return h + '</table></div>';
}
function bestHit(st, side, atk, def) {
  let best = { pct: 0, move: '' };
  for (const mv of atk.set.moves.filter(Boolean)) {
    const r = damageInfo(st, side, atk, def, mv);
    if (r && r.value / def.maxHP * 100 > best.pct) best = { pct: Math.round(r.value / def.maxHP * 1000) / 10, move: mv, dmg: r.value };
  }
  return best;
}

// ================================================================ 対戦エンジン
const other = s => s === 'me' ? 'opp' : 'me';
const clone = o => JSON.parse(JSON.stringify(o));
const sideJa = s => s === 'me' ? 'こちら' : '相手';
const zeroBoosts = () => ({ atk: 0, def: 0, spa: 0, spd: 0, spe: 0 });

function makeMon(set) {
  const p = new C.Pokemon(gen, set.species, { nature: set.nature, evs: set.sp, ability: set.ability, item: set.item });
  return { set, maxHP: p.maxHP(), hp: p.maxHP(), boosts: zeroBoosts(), status: '', toxN: 0, sleep: 0, mega: false, fainted: false, itemGone: false, disguise: set.ability === 'Disguise' };
}
function newState(myTeam, oppTeam) {
  return {
    turn: 0, label: '1ターン目の前',
    field: { weather: '', weatherT: 0, terrain: '', terrainT: 0, trickRoom: 0 },
    sides: {
      me: { team: myTeam.map(makeMon), active: 0, sr: false, spikes: 0, reflect: 0, lightscreen: 0, auroraveil: 0, tailwind: 0 },
      opp: { team: oppTeam.map(makeMon), active: 0, sr: false, spikes: 0, reflect: 0, lightscreen: 0, auroraveil: 0, tailwind: 0 },
    },
    megaUsed: { me: false, opp: false }, pending: null, over: null, log: [],
  };
}
function initialState(team, setup) {
  const my = setup.myPick.map(p => typeof p === 'object' ? { fixed: false, ...oppAsSet(p) } : { ...withPartyMoves(setup, p, team[p]), fixed: true });
  const opp = setup.opp.map(oppAsSet);
  const s = newState(my, opp);
  s.log.push(`バトル開始！ ${jaSpecies(my[0].species)} vs ${jaSpecies(opp[0].species)}`);
  entryBoth(s, ['me', 'opp']);
  return s;
}
function startBattle(team, setup) { save('battle', { history: [initialState(team, setup)], cur: 0, plan: {} }); }

// ================================================================ 最善手読み（お互いが最善を選び続けたときの勝敗予測）
// 考え方：毎ターン、こちらと相手の全行動の組み合わせ（技4つ＋交代）を総当たりして N ターン先まで読み、
// 「お互い同時に選ぶ」ゲームとして均衡（相手に読まれても損しない混ぜ方）を求め、一番比重の高い手を採用して1ターン進める。
// ダメージは選択中の計算モード（中央値／不運）で固定、急所・命中ミス・追加効果は無し＝シミュと同じ前提。
let OPP_MOVE_LIMIT = 4, TOP_CACHE = new Map();
function oppTopMoves(s) {
  const key = solveKey(s); if (TOP_CACHE.has(key)) return TOP_CACHE.get(key);
  const names = active(s, 'opp').set.moves.filter(Boolean);
  let r = names;
  try { const opts = moveOptions(s, 'opp', names); if (opts.length) { const p = useProb(opts); r = opts.map(o => o.name).sort((a, b) => p[b] - p[a]); } } catch { }
  if (TOP_CACHE.size > 200000) TOP_CACHE = new Map();
  TOP_CACHE.set(key, r); return r;
}
function solverActions(s, side) {
  const sd = s.sides[side];
  const bench = sd.team.map((m, i) => (!m.fainted && i !== sd.active) ? { type: 'switch', to: i } : null).filter(Boolean);
  if (s.pending) return s.pending[side] ? bench : [{ type: 'none' }];
  const mon = active(s, side);
  const mega = canMega(s, side) && (side === 'me' || mon.set.useMega !== false);
  const used = s.ppUsed?.[side]?.[sd.active] || {};
  // 固定（はかいこうせんの反動・あばれる・溜め技）は交代もできない／こだわりは技だけ固定
  if (mon.recharge || mon.rampage > 0 || mon.charging) return [{ type: 'move', move: forcedMove(mon) || mon.lastMove || mon.set.moves.find(Boolean) || 'Struggle', mega: false }];
  const lock = forcedMove(mon);
  // 相手の想定は採用率の高い技が10個前後並ぶ。読みに入れるのは、その局面で「打つ確率（推定）」が高い上位4つ（こちらは登録した4つ）
  const moves = side === 'opp' && !mon.set.fixed ? oppTopMoves(s).filter(m => (used[m] || 0) < movePP(m)).slice(0, OPP_MOVE_LIMIT)
    : mon.set.moves.filter(Boolean).slice(0, 4).filter(m => (used[m] || 0) < movePP(m));
  let ms = moves.filter(m => !(mon.disabled && toID(mon.disabled.move) === toID(m)));
  if (curItem(mon) === 'Assault Vest' || mon.taunt > 0) ms = ms.filter(m => { try { return new C.Move(gen, m).category !== 'Status'; } catch { return true; } });
  if (lock) ms = (used[lock] || 0) < movePP(lock) ? [lock] : [];
  if (!ms.length) ms.push('Struggle');   // PP切れ・出せる技がない：わるあがき
  // メガシンカ：こちらは「する／しない」の両方を候補に（メガストーン持ちが2体いるとき、先に出た方が必ず使ってしまわないように）
  const otherMega = sd.team.some((m, i) => i !== sd.active && !m.fainted && megaForm(m.set));
  const megaOpts = mega && side === 'me' && otherMega ? [true, false] : [mega];
  return [...ms.flatMap(m => megaOpts.flatMap(mg => isPivotMove(m) && bench.length ? bench.map(b => ({ type: 'move', move: m, mega: mg, pivotTo: b.to })) : [{ type: 'move', move: m, mega: mg }])), ...bench];
}
const movePP = m => toID(m) === 'struggle' ? Infinity : (AUTO.pp?.[toID(m)] ?? 16);
// 行動を1手進める（PPの消費も記録）
function solverStep(s, acts) { return resolve1(s, acts); }
const solveKey = s => JSON.stringify([s.sides, s.field, s.pending, s.megaUsed, s.ppUsed, s.over, s.oppFail]);
function evalState(s) {
  if (s.over) return s.over === 'me' ? 1000 - s.turn : s.over === 'opp' ? -1000 + s.turn : 0;
  const hp = side => s.sides[side].team.reduce((t, m) => t + (m.fainted ? 0 : m.hp / m.maxHP), 0);
  return (hp('me') - hp('opp')) * 100 + (alive(s, 'me') - alive(s, 'opp')) * 150;
}
// 同時手番の行列ゲーム：仮想プレイ（fictitious play）で混合戦略の近似均衡を求める
function matrixGame(M) {
  const n = M.length, m = M[0].length;
  if (n === 1 || m === 1) {
    if (n === 1 && m === 1) return { v: M[0][0], a: [1], b: [1] };
    if (n === 1) { let j = 0; M[0].forEach((x, k) => { if (x < M[0][j]) j = k; }); return { v: M[0][j], a: [1], b: M[0].map((_, k) => +(k === j)) }; }
    let i = 0; M.forEach((r, k) => { if (r[0] > M[i][0]) i = k; }); return { v: M[i][0], a: M.map((_, k) => +(k === i)), b: [1] };
  }
  const ca = Array(n).fill(0), cb = Array(m).fill(0), ra = Array(n).fill(0), rb = Array(m).fill(0);
  let i = 0, j = 0; const T = 300;
  for (let t = 0; t < T; t++) {
    ca[i]++; cb[j]++;
    for (let k = 0; k < n; k++) ra[k] += M[k][j];
    for (let k = 0; k < m; k++) rb[k] += M[i][k];
    i = ra.indexOf(Math.max(...ra)); j = rb.indexOf(Math.min(...rb));
  }
  const a = ca.map(x => x / T), b = cb.map(x => x / T);
  let v = 0; for (let x = 0; x < n; x++) for (let y = 0; y < m; y++) v += a[x] * b[y] * M[x][y];
  return { v, a, b };
}
// 1手先の価値：「すぐ得られる点」を少し上乗せ（倒せるときに倒さず先延ばしする・回復連打で読みの外へ逃げるのを防ぐ）
// さらに、何も変わらない手（もう張ってある壁・上限まで積んだ積み技・回復とダメージが釣り合うだけ等）は少し減点
const NOW_W = 0.15;
const progressKey = st => JSON.stringify([st.sides.me.team.map(m => [m.hp, m.status, m.boosts, m.fainted, m.sub]), st.sides.opp.team.map(m => [m.hp, m.status, m.boosts, m.fainted, m.sub]), st.sides.me.active, st.sides.opp.active, SCREEN_KEYS.map(k => [st.sides.me[k] > 0, st.sides.opp[k] > 0]), st.sides.me.sr, st.sides.opp.sr, st.field.weather, st.field.terrain]);
function childValue(s, next, sub) {
  if (next.over) return sub;
  let v = (1 - NOW_W) * sub + NOW_W * evalState(next);
  if (next.stall) v -= 12 * next.stall; // 何も変わらないターンが続くほど大きく減点
  // 回復技の連打（はねやすめ→削られる→はねやすめ…）は、続けるほど減点（読みの外へ問題を先送りするだけになりやすい）
  for (const [side, sg] of [['me', -1], ['opp', 1]]) { const m = active(next, side); if (m && !m.fainted && (m.recStreak || 0) > 1) v += sg * 15 * (m.recStreak - 1); }
  return v;
}
function solveNode(s, depth, memo) {
  if (s.over || depth <= 0) return { v: evalState(s) };
  const key = depth + '|' + solveKey(s);
  if (memo.has(key)) return memo.get(key);
  const A = solverActions(s, 'me'), B = solverActions(s, 'opp');
  const M = A.map(a => B.map(b => { const nx = solverStep(s, { me: a, opp: b }); return childValue(s, nx, solveNode(nx, s.pending ? depth : depth - 1, memo).v); }));
  const r = { ...matrixGame(M), A, B, M };
  memo.set(key, r);
  return r;
}
const actJa = (s, side, a) => a.type === 'move' ? `${a.mega && canMega(s, side) ? 'メガシンカ＋' : ''}${jaMove(a.move)}${a.pivotTo != null ? `→${jaSpecies(curSpecies(s.sides[side].team[a.pivotTo]))}` : ''}` : a.type === 'switch' ? `${jaSpecies(curSpecies(s.sides[side].team[a.to]))}に交代` : '—';
// 「誰が何をしたか」付きの表示（最善手読みの表用）
function actWho(s, side, a) {
  const cur = active(s, side), nm = esc(jaSpecies(curSpecies(cur)));
  if (a.type === 'move') {
    const cat = gen.moves.get(toID(a.move))?.category || (() => { try { return new C.Move(gen, a.move).category; } catch { return ''; } })(), kind = cat === 'Status' ? '変化' : '攻撃';
    const who = a.mega && canMega(s, side) ? `${nm}<span class="pill">メガシンカ→${esc(jaSpecies(megaForm(cur.set)))}</span>` : `<b>${nm}</b>`;
    return `<span class="muted">${kind}：</span>${who} の <b>${esc(jaMove(a.move))}</b>${a.pivotTo != null ? ` → <b>${esc(jaSpecies(curSpecies(s.sides[side].team[a.pivotTo])))}</b> に交代` : ''}`;
  }
  if (a.type === 'switch') {
    const to = esc(jaSpecies(curSpecies(s.sides[side].team[a.to])));
    return cur.fainted ? `<span class="muted">繰り出し：</span><b>${to}</b>` : `<span class="muted">交代：</span>${nm} → <b>${to}</b>`;
  }
  return '<span class="muted">—</span>';
}
let SOLVE_DEPTH = +(localStorage.getItem('pcs:solveDepth') || 2);
const depthSelect = () => `<select class="solve-depth" title="読みの深さ" onchange="localStorage.setItem('pcs:solveDepth', this.value)">
  <option value="2" ${SOLVE_DEPTH === 2 ? 'selected' : ''}>標準（2ターン先・数秒）</option>
  <option value="3" ${SOLVE_DEPTH === 3 ? 'selected' : ''}>じっくり（3ターン先・数十秒〜1分）</option></select>`;
// こちらが交代を選び、相手の技が「居残った場合の最善手」と違う＝交代を読んだ手。その説明を1行で
function readNote(s, r, acts) {
  const me = acts.me;
  if (s.pending || !(me.type === 'switch' || me.pivotTo != null) || acts.opp.type !== 'move') return null;
  const stay = r.A.map((a, i) => a.type === 'move' && a.pivotTo == null ? i : -1).filter(i => i >= 0);
  if (!stay.length) return null;
  // 相手の各手に対して、こちらが居残って一番いい技を選んだときの評価。相手はこれが一番低くなる手を選ぶはず
  const vs = r.B.map((b, j) => Math.max(...stay.map(i => r.M[i][j])));
  const bj = vs.indexOf(Math.min(...vs)), best = r.B[bj];
  if (!best || JSON.stringify(best) === JSON.stringify(acts.opp)) return null;
  const to = jaSpecies(curSpecies(s.sides.me.team[me.type === 'switch' ? me.to : me.pivotTo]));
  return `こちらの交代（${to}）を読んだ手。居残りなら${actJa(s, 'opp', best)}`;
}
async function solveGame(s0, depth, onProgress, mode = 'eq', isCancelled = null) {
  let s = clone(s0); s.ppUsed = s.ppUsed || { me: {}, opp: {} };
  const line = [{ state: s, acts: null }];
  for (let step = 0; step < 150 && !s.over; step++) {
    if (isCancelled?.()) throw new Error('CANCELLED');
    const memo = new Map();
    if (mode === 'greedy') {
      const g = greedyNode(s, depth, memo);
      const acts = { me: g.best, opp: g.o };
      // こちらの次点（評価の差が小さい手）を参考に出す
      const alts = g.A.map((a, i) => [a, g.vals[i]]).filter(([a]) => a !== g.best).sort((x, y) => y[1] - x[1]);
      const next = solverStep(s, acts);
      line.push({ state: next, acts, note: { me: [], opp: [], alt: alts.length && g.vals.length > 1 && g.v - alts[0][1] < 15 ? alts[0][0] : null, v: g.v }, from: s });
      s = next; onProgress?.(step + 1, s); await new Promise(res => setTimeout(res, 0)); continue;
    }
    const r = solveNode(s, depth, memo);
    const pick = (p, acts) => acts[p.indexOf(Math.max(...p))];
    const acts = { me: pick(r.a, r.A), opp: pick(r.b, r.B) };
    const mix = side => { const p = side === 'me' ? r.a : r.b, L = side === 'me' ? r.A : r.B; return L.map((x, k) => [x, p[k]]).filter(x => x[1] >= 0.15).sort((x, y) => y[1] - x[1]); };
    const note = { me: mix('me'), opp: mix('opp'), v: r.v, read: readNote(s, r, acts) };
    const next = solverStep(s, acts);
    line.push({ state: next, acts, note, from: s });
    s = next;
    onProgress?.(step + 1, s);
    await new Promise(res => setTimeout(res, 0));
  }
  return { line, final: s };
}
// ================================================================ 相手決め打ちモード
// 相手は毎ターン「打つ確率（推定）」が一番高い技を出す（相手の想定の技の中から）。自分からは交代しない。
// 倒れたときの交代先は、こちらの一番強い技を一番軽く受けられる控え。こちらはそれを知ったうえで最善手を探す。
let OPP_MODE = localStorage.getItem('pcs:oppMode') || 'eq';
const oppModeSelect = () => `<select class="opp-mode" title="相手の動き" onchange="localStorage.setItem('pcs:oppMode', this.value)">
  <option value="eq" ${OPP_MODE === 'eq' ? 'selected' : ''}>読み合い（強い相手）</option>
  <option value="greedy" ${OPP_MODE === 'greedy' ? 'selected' : ''}>一番打ちそうな技に決め打ち</option></select>`;
let GREEDY_CACHE = new Map();
function oppGreedyAct(s) {
  if (s.over) return { type: 'none' };
  const key = solveKey(s); if (GREEDY_CACHE.has(key)) return GREEDY_CACHE.get(key);
  let act;
  const B = solverActions(s, 'opp');
  if (s.pending) {
    if (!s.pending.opp) act = { type: 'none' };
    else { const best = switchOptions(s, 'opp')[0]; act = B.find(b => b.to === best?.idx) || B[0]; }
  } else {
    let moves = B.filter(b => b.type === 'move');
    // 前のターンに失敗した技（ふいうちが空振り等）は、人間の相手なら続けて選ばない
    const failed = new Set(Object.keys(s.oppFail || {}));
    if (failed.size && moves.some(b => !failed.has(jaMove(b.move)))) moves = moves.filter(b => !failed.has(jaMove(b.move)));
    const names = [...new Set(moves.map(b => b.move))];
    const opts = names.length ? moveOptions(s, 'opp', names) : [];
    let name = names[0];
    if (opts.length) { const p = useProb(opts); name = opts.reduce((a, o) => (p[o.name] > p[a.name] ? o : a), opts[0]).name; }
    const cand = moves.filter(b => b.move === name);
    if (cand.length > 1) { const sd = s.sides.opp, bench = sd.team.map((m, k) => (!m.fainted && k !== sd.active) ? k : -1).filter(k => k >= 0); const d = pivotDefault(s, 'opp', bench); act = cand.find(b => b.pivotTo === d) || cand[0]; }
    else act = cand[0] || B[0];
  }
  if (GREEDY_CACHE.size > 200000) GREEDY_CACHE = new Map();
  GREEDY_CACHE.set(key, act);
  return act;
}
// 相手の手が決まっているので、こちらは一番評価が高くなる手を選ぶだけ（読み合いなし）
function greedyNode(s, depth, memo) {
  if (s.over || depth <= 0) return { v: evalState(s) };
  const key = 'g' + depth + '|' + solveKey(s);
  if (memo.has(key)) return memo.get(key);
  const A = solverActions(s, 'me'), o = oppGreedyAct(s);
  const vals = A.map(a => { const nx = solverStep(s, { me: a, opp: o }); return childValue(s, nx, greedyNode(nx, s.pending ? depth : depth - 1, memo).v); });
  let k = 0; vals.forEach((v, i) => { if (v > vals[k]) k = i; });
  const r = { v: vals[k], A, vals, best: A[k], o };
  memo.set(key, r);
  return r;
}

// ================================================================ 勝率（運ありで N 戦自動対戦）
// 結果だけサイコロを振る（命中・急所・乱数16段階・まひ・ねむりのターン数・こおり・追加効果・同速）。
// 手の選び方は運なしの読み（深さ depth）で、読み合いの場面は均衡の割合どおりにくじ引きで選ぶ。
const LUCK_JA = { crit: '急所に当てられた', miss: 'こちらの技が外れた', para: 'まひで動けなかった', flinch: 'ひるまされた', frz: 'こおって動けなかった', status: '追加効果で状態異常にされた', drop: '追加効果で能力を下げられた' };
async function winRate(s0, depth, N, onProgress, isCancelled, mode = 'eq') {
  const R = { n: 0, me: 0, opp: 0, draw: 0, none: 0, turns: 0, luckLost: {}, luck: {} };
  const pickBy = (p, L, r) => { let x = r(), k = 0; for (; k < p.length - 1; k++) { x -= p[k]; if (x < 0) break; } return L[k]; };
  // 高速化：読みの結果を全試合で使い回す。HPは5%刻みにまとめて「ほぼ同じ局面」は同じ判断にする（近似）
  let memo = new Map(); const policy = new Map();
  // まとめるのはHP（5%刻み）だけ。壁・ステルスロック・持ち物・固定・PPなどの違いはすべて区別する
  const monK = m => { const { set, hp, maxHP, enteredTurn, lastMove, ...rest } = m; return [Math.ceil(hp / maxHP * 20), set.item, m.encore > 0 || m.disabled ? lastMove : '', enteredTurn === undefined ? 0 : 1, rest]; };
  const sideK = sd => { const { team, ...rest } = sd; return [team.map(monK), rest]; };
  // PPは「残りわずか（2以下）」の技だけ区別（毎ターン数字が変わると使い回しが効かなくなるため）
  const ppK = st => ['me', 'opp'].map(x => Object.entries(st.ppUsed?.[x] || {}).map(([i, u]) => [i, Object.entries(u).filter(([m, n]) => movePP(m) - n <= 2).map(([m, n]) => [m, movePP(m) - n])]));
  const bucketKey = st => JSON.stringify([sideK(st.sides.me), sideK(st.sides.opp), st.field, st.pending, st.megaUsed, ppK(st), st.oppFail, st.stall]);
  const legal = (st, side, a) => { const L = solverActions(st, side).map(x => JSON.stringify(x)); return L.includes(JSON.stringify(a)); };
  // 画面が固まらないよう、計算を細かく区切って画面に操作を返す（止めるボタン・開閉がすぐ効くように）
  let lastYield = performance.now(), lastDraw = 0, cut = false;
  for (let g = 0; g < N && !cut; g++) {
    const r = mulberry32(1000 + g), lk = { me: new Set(), opp: new Set() }, cnt = { me: {}, opp: {} }, ex = { me: {}, opp: {} };
    let s = clone(s0); s.ppUsed = s.ppUsed || { me: {}, opp: {} };
    for (let step = 0; step < 150 && !s.over; step++) {
      if (performance.now() - lastYield > 40) { await new Promise(res => setTimeout(res, 0)); lastYield = performance.now(); if (isCancelled?.()) { cut = true; break; } }
      if (memo.size > 300000) memo = new Map();
      // 決め打ちモード：相手の手は前のターンの失敗にも左右されるので、相手の手ごとに分けて使い回す
      const og = mode === 'greedy' ? oppGreedyAct(s) : null;
      const pk = bucketKey(s) + (og ? JSON.stringify(og) : ''); let node = policy.get(pk);
      if (!node || (og && JSON.stringify(node.o) !== JSON.stringify(og)) || (mode === 'greedy' ? !legal(s, 'me', node.best) : !node.A.every(a => legal(s, 'me', a)))) { node = mode === 'greedy' ? greedyNode(s, depth, memo) : solveNode(s, depth, memo); policy.set(pk, node); }
      const acts = mode === 'greedy' ? { me: node.best, opp: og } : { me: pickBy(node.a, node.A, r), opp: pickBy(node.b, node.B, r) };
      RNG = { r, luck: lk, cnt, exp: ex }; try { s = solverStep(s, acts); } finally { RNG = null; }
    }
    if (cut) break; // 途中で止めた試合は数えない
    R.n++; R[s.over || 'none']++; R.turns += s.turn;
    if (s.over === 'opp') for (const t of lk.me) R.luckLost[t] = (R.luckLost[t] || 0) + 1;
    // こちらに不利な運の回数と、普通に起きる回数（期待値）を全試合で合計（勝ち負け別）
    const bucket = s.over === 'opp' ? 'lost' : 'all';
    for (const b of bucket === 'lost' ? ['all', 'lost'] : ['all']) { const T = R.luck[b] || (R.luck[b] = { n: 0, cnt: {}, exp: {} }); T.n++;
      for (const k in cnt.me) T.cnt[k] = (T.cnt[k] || 0) + cnt.me[k]; for (const k in ex.me) T.exp[k] = (T.exp[k] || 0) + ex.me[k]; }
    if (performance.now() - lastDraw > 250 || g === N - 1) { lastDraw = performance.now(); onProgress?.(R); await new Promise(res => setTimeout(res, 0)); lastYield = performance.now(); }
    if (isCancelled?.()) break;
  }
  return R;
}
// 補足説明は畳んでおき、見たい人だけ開く
const NOTE_OPEN = new Set();
document.addEventListener('toggle', e => { const d = e.target; if (d.tagName === 'DETAILS' && d.dataset.note) (d.open ? NOTE_OPEN.add(d.dataset.note) : NOTE_OPEN.delete(d.dataset.note)); }, true);
const noteHTML = (title, items) => `<details class="note" data-note="${esc(title)}" ${NOTE_OPEN.has(title) ? 'open' : ''}><summary>ⓘ ${esc(title)}</summary><ul>${items.map(t => `<li>${esc(t)}</li>`).join('')}</ul></details>`;
// 運が絡む要素の扱い（シミュも勝敗予測も同じ。サイコロは振らず、毎回同じ結果になる）
const RANDOM_NOTES = [
  '運が絡む要素はサイコロを振らず、毎回同じ結果になるように決め打ちしています（勝敗予測の「勝率」だけは、サイコロを振って200戦回して計算）',
  '命中：すべての技が必ず当たる（さいみんじゅつ等も）',
  'ひるみ：ねこだましだけ必ずひるむ。確率でひるむ技（いわなだれ等）はひるまない',
  'ねむり：必ず2ターン眠る（実際は1/3で1ターン、2/3で2ターン）',
  'まひ：素早さ半分だけ反映。しびれて動けない判定（1/8）はなし',
  'こおり・やけど等の「◯%で起きる追加効果」：起きない。必ず起きる効果（技の後の能力ダウン等）は反映',
  '急所：出ない',
  '同じ素早さ：こちらが先に動く扱い（実際は50%）',
];
function solveResultHTML(res) {
  const f = res.final;
  const head = '参考：運なし・お互い最善の1パターン（' + (f.over ? { me: 'こちらの勝ち', opp: '相手の勝ち', draw: '引き分け' }[f.over] : '決着せず（150手で打ち切り）');
  const hpTxt = (s, side) => s.sides[side].team.map((m, i) => { const t = `${esc(jaSpecies(curSpecies(m)))} ${m.fainted ? '×' : Math.round(m.hp / m.maxHP * 100) + '%'}`; return i === s.sides[side].active && !m.fainted ? `<b>${t}</b>` : t; }).join('・');
  // 同じ展開が続くターン（はねやすめで回復→同じダメージ…）は1行にまとめる
  const sig = x => JSON.stringify([actJa(x.from, 'me', x.acts.me), actJa(x.from, 'opp', x.acts.opp), x.state.log.filter(l => typeof l === 'string' && !/――/.test(l)).map(l => l.replace(/\d+ターン目/g, '')), hpTxt(x.state, 'me'), hpTxt(x.state, 'opp')]);
  const groups = [];
  for (const x of res.line.slice(1)) { const g = groups[groups.length - 1]; if (g && !x.state.pending && !g.last.state.pending && sig(x) === g.sig) { g.n++; g.last = x; } else groups.push({ x, last: x, n: 1, sig: sig(x) }); }
  const rows = groups.map(({ x, last, n }) => {
    const label = n > 1 ? `${esc(x.state.label)}〜${esc(last.state.label)}<div class="rep">同じ展開を${n}回くり返し</div>` : esc(x.state.label);
    const alt = side => (side === 'opp' && x.note.read ? `<div class="small muted">💡 ${esc(x.note.read)}</div>` : '') + (side === 'me' && x.note.alt ? `<div class="small muted">次点：${esc(actJa(x.from, 'me', x.note.alt))}</div>` : x.note[side].length > 1 ? `<div class="small muted">読み合い：${x.note[side].map(([a, p]) => `${esc(actJa(x.from, side, a))} ${Math.round(p * 100)}%`).join('／')}</div>` : '');
    // 起きたこと：ログからダメージ・ひんし・回復・行動できなかった等を抜き出して短く
    // ダメージの行には「どの技で」を前に付ける（例：ラスターカノン → こちらのメガボーマンダに87ダメージ）
    let lastMove = '';
    const ev = x.state.log.filter(l => typeof l === 'string').map(l => { const m = l.match(/^(こちら|相手)の.+?の(.+)！$/); if (m) { lastMove = m[2]; return null; } return (/^\s+(効果はばつぐんだ！ |効果はいまひとつ… )?(こちら|相手)の.+に\d+ダメージ/.test(l) || /^\s+(効果がない|しかし)/.test(l)) && lastMove ? `${lastMove} → ${l.trim()}` : l; })
      .filter(l => l && /ダメージ|たおれた|回復|動けない|眠っている|目を覚ました|わるあがき|メガシンカした|上がった|下がった|↑|↓|しかし|まもり|みがわり|状態になった|手持ちに戻|効果がない|外れた/.test(l))
      .map(l => l.trim().replace(/［乱数幅[^］]*］/g, '').replace(/→ 残り \d+\/\d+/g, '').replace(/効果は(ばつぐんだ！|いまひとつ…) /g, m => m.startsWith('効果はば') ? '◎' : '△').replace(/\s+/g, ' ').trim());
    // 左の線の色＝そのことが起きたポケモンの側（青＝こちら、赤＝相手）
    const evHTML = e => { const a = e.indexOf('こちら'), b = e.indexOf('相手'); const side = a < 0 ? 'opp' : b < 0 ? 'me' : a < b ? 'me' : 'opp'; return `<div class="ev ev-${side}">${esc(e)}</div>`; };
    return `<tr class="${n > 1 ? 'reprow' : ''}"><td class="small">${label}</td><td>${actWho(x.from, 'me', x.acts.me)}${alt('me')}</td><td>${actWho(x.from, 'opp', x.acts.opp)}${alt('opp')}</td>
      <td class="small">${ev.length ? ev.map(evHTML).join('') : '<span class="muted">—</span>'}
        <div class="muted" style="margin-top:3px">こちら：${hpTxt(x.state, 'me')}<br>相手：${hpTxt(x.state, 'opp')}</div></td></tr>`;
  }).join('');
  return `<div class="result ref" style="margin-top:8px">${head}・${f.turn}ターン）</div>
    <details class="solvewrap" ${isMob() ? '' : 'open'}><summary>▶ この流れを1ターンずつ見る（${res.line.length - 1}手）</summary>
    <table class="moves solve"><tr><th>手順</th><th>こちらが選んだ行動</th><th>相手が選んだ行動</th><th>起きたこと（◎ばつぐん △いまひとつ）</th></tr>${rows}</table>
    ${noteHTML('表の見方と計算の前提', [
      '選んだ行動でも、ひるみ等で実際には出なかった場合は「起きたこと」に書かれる', '読み合い＝正解が1つに決まらない場面で、相手に読まれないよう混ぜて使うべき手とその割合（じゃんけんと同じ理屈）。表は割合が一番高い手を選んだ流れ',
      '💡＝相手がこちらの交代を読んで選んだ手（こちらが居残っていたら別の技を選んでいた）',
      '残りHPの太字＝場に出ているポケモン、×＝ひんし',
      `ダメージは${modeLabel()}`,
      ...RANDOM_NOTES,
      '相手の型は「相手の想定」のとおり',
      'PPはチャンピオンズの規則で減り、切れたらわるあがき',
      `毎ターン${SOLVE_DEPTH}ターン先まで全パターンを読んで手を決める（近似）`])}</details>
    <div class="confirm"><button class="primary" id="solve-load">この流れをシミュに読み込む（1手ずつ見返せる）</button></div>`;
}
// ボタンから呼ぶ：結果を el に表示
// 勝率の表示（200戦を少しずつ回し、途中経過を出し続ける）
const WR_GAMES = 200;
function winRateHTML(R, running, mode = 'eq', title = '') {
  const pct = k => R.n ? Math.round(R[k] / R.n * 100) : 0;
  const p = R.n ? R.me / R.n : 0, err = R.n ? Math.round(1.96 * Math.sqrt(Math.max(p * (1 - p), 0.0025) / R.n) * 100) : 0;
  const lost = R.opp, causes = Object.entries(R.luckLost).sort((a, b) => b[1] - a[1]).filter(([, v]) => lost && v / lost >= 0.05);
  return `<div class="wr-head"><span class="wr-label">${title ? esc(title) + '：' : ''}勝率（運ありで${R.n}戦${running ? ` / ${WR_GAMES}戦中` : R.stopped ? `・途中で停止（${R.n}/${WR_GAMES}戦）` : ''}）</span>
</div>
    <div class="wr-big">こちら <b>${pct('me')}%</b><span class="wr-err">誤差 ±${err}%くらい</span></div>
    <div class="wr-bar"><span class="me" style="width:${pct('me')}%"></span><span class="draw" style="width:${pct('draw') + pct('none')}%"></span><span class="opp" style="width:${pct('opp')}%"></span></div>
    <div class="wr-sub">こちらの勝ち ${R.me}・相手の勝ち ${R.opp}${R.draw ? `・引き分け ${R.draw}` : ''}${R.none ? `・決着せず ${R.none}` : ''}｜平均 ${R.n ? (R.turns / R.n).toFixed(1) : '-'}ターン</div>
    ${luckTableHTML(R)}
    ${noteHTML('勝率の計算方法', [
      '命中・急所・ダメージ乱数・まひ・ねむりのターン数・こおり・追加効果・同速をサイコロで決めて、決着まで自動対戦するのを繰り返す',
      ...(mode === 'greedy' ? ['相手の手は毎ターン「打つ確率（推定）」が一番高い技（表に並んでいる技すべてから）。前のターンに失敗した技（ふいうちの空振り等）は続けて選ばない。倒れたとき以外は交代しない。倒れたら、こちらの技を一番軽く受けられる控えを出す',
        'こちらの手は、相手の手がわかっている前提で、運なしで先まで読んで一番よくなる手',
        '相手が読みと違う手を打つと、この勝率より下がることがある（下の「相手が読み合いで最善を返す場合」の勝率と比べる）']
        : ['お互いの手は「運なしで2ターン先まで読んだ最善手」。読み合いの場面は、その割合どおりにくじ引きで選ぶ']),
      '運を見越した選び方（外れにくい技を選ぶ等）まではしない',
      '時間短縮のため、HPが5%以内しか違わない似た局面は同じ判断を使い回す（読み合いモードは「じっくり」でも勝率は2ターン先まで。決め打ちモードは選んだ深さのまま）',
      '相手の型は「相手の想定」のとおり',
      '誤差＝この試合数だと、本当の勝率がこの幅に入る見込み（95%）。試合数が増えるほど小さくなる',
      '運の回数＝こちらに不利な運が1試合あたり何回起きたか。「普通なら」＝確率どおりなら起きる回数（その試合で受けた攻撃の回数×確率の合計）',
      '試合が長い（壁・受けの構築など）ほど攻撃を受ける回数が増えるので、急所なども「普通なら」の回数自体が増える',
      '「多め」＝普通より25%以上多く、0.2回以上多い。負けた試合で多めなら、その運で負けた試合が混ざっている目安'])}`;
}
const LUCK_SHORT = { crit: '急所に当てられた', miss: 'こちらの技が外れた', para: 'まひで動けなかった', flinch: 'ひるまされた', frz: 'こおって動けなかった', status: '追加効果で状態異常', drop: '追加効果で能力ダウン' };
function luckTableHTML(R) {
  const A = R.luck?.all, L = R.luck?.lost; if (!A || !A.n) return '';
  const keys = Object.keys(LUCK_SHORT).filter(k => (A.cnt[k] || 0) / A.n >= 0.05 || (A.exp[k] || 0) / A.n >= 0.05);
  if (!keys.length) return '';
  const f = x => x.toFixed(1);
  const cell = (T, k) => { if (!T || !T.n) return '<td class="muted">-</td>'; const c = (T.cnt[k] || 0) / T.n, e = T.exp[k] != null ? T.exp[k] / T.n : null;
    const many = e != null && c >= e * 1.25 && c - e >= 0.2;
    return `<td class="num"><b>${f(c)}回</b>${e != null ? `<div class="small muted">普通なら ${f(e)}回</div>` : ''}${many ? '<div class="small ko">多め</div>' : ''}</td>`; };
  return `<div class="wr-causes"><div class="wr-label">こちらに不利な運（1試合あたりの回数）</div>
    <table class="moves luck"><tr><th></th><th class="num">全試合（${A.n}）</th><th class="num">負けた試合（${L?.n || 0}）</th></tr>
    ${keys.map(k => `<tr><td>${esc(LUCK_SHORT[k])}</td>${cell(A, k)}${cell(L, k)}</tr>`).join('')}</table></div>`;
}
async function runWinRate(box, s0, mode = 'eq', title = '', isCancelled = () => false, onTick = null) {
  if (!box) return { stopped: true };
  const stopped = () => isCancelled() || !box.isConnected;
  const draw = (R, running) => { box.innerHTML = winRateHTML(R, running, mode, title); };
  draw({ n: 0, me: 0, opp: 0, draw: 0, none: 0, turns: 0, luckLost: {}, luck: {} }, true);
  try {
    const R = await winRate(s0, mode === 'greedy' ? SOLVE_DEPTH : Math.min(SOLVE_DEPTH, 2), WR_GAMES, R => { if (box.isConnected) draw(R, true); onTick?.(R); }, stopped, mode);
    if (box.isConnected) draw({ ...R, stopped: stopped() && R.n < WR_GAMES }, false);
  } catch (e) { console.error(e); box.innerHTML = `<div class="muted">勝率を計算できませんでした：${esc(e.message)}</div>`; }
  return { stopped: stopped() };
}
async function runSolver(el, s0, before = null) {
  SOLVE_DEPTH = +(document.querySelector('.solve-depth')?.value || SOLVE_DEPTH);
  OPP_MODE = document.querySelector('.opp-mode')?.value || OPP_MODE;
  const mode = OPP_MODE; GREEDY_CACHE = new Map();
  const t0 = performance.now();
  let res, cancel = false;
  // 止めるボタンは1つだけ。最善の流れ→勝率（→参考の勝率）まで全部まとめて止める。押したらすぐ表示が変わる
  el.innerHTML = `<div class="solve-busy" id="solve-ctl"><span class="sb-txt"></span><button type="button" class="small solve-stop">■ 予測を止める</button></div><div class="solve-body"></div>`;
  const ctl = el.querySelector('#solve-ctl'), body = el.querySelector('.solve-body'), stopBtn = ctl.querySelector('.solve-stop');
  const txt = t => { ctl.querySelector('.sb-txt').textContent = t; };
  const isCancelled = () => cancel || !el.isConnected;
  stopBtn.onclick = () => { cancel = true; stopBtn.disabled = true; stopBtn.textContent = '止めています…'; ctl.classList.add('stopping'); };
  const finish = msg => { ctl.classList.remove('stopping'); ctl.classList.add('done'); txt(msg); stopBtn.remove(); };
  txt(`⏳ 最善の流れを計算中…（${SOLVE_DEPTH}ターン先まで総当たり）`);
  try { res = await solveGame(s0, SOLVE_DEPTH, (n, s) => txt(`⏳ 最善の流れを計算中…（${s.label}まで）`), mode, isCancelled); }
  catch (e) { if (e.message === 'CANCELLED') { if (el.isConnected) finish('■ 止めました（最善の流れは途中なので表示しません）'); return; } console.error(e); el.innerHTML = `<div class="muted">計算できませんでした：${esc(e.message)}</div>`; return; }
  if (!el.isConnected) return;
  body.innerHTML = (mode === 'greedy' ? `<div class="mode-banner">相手が毎ターン「一番打ちそうな技」を出してくる想定での、こちらの勝ち筋</div>` : '')
    + `<div class="winrate" id="wr-box"></div>` + (mode === 'greedy' ? `<div class="winrate" id="wr-box2"></div>` : '') + solveResultHTML(res) + `<div class="small muted sv-time"></div>`;
  { const y = ctl.getBoundingClientRect().top + window.scrollY - (document.getElementById('topbar')?.offsetHeight || 0) - 8; window.scrollTo(0, y); }
  bindSolveLoad();
  const tick = label => R => txt(`⏳ ${label}を計算中…（${R.n}/${WR_GAMES}戦）`);
  txt('⏳ 勝率を計算中…');
  await runWinRate(el.querySelector('#wr-box'), s0, mode === 'greedy' ? 'greedy' : 'eq', mode === 'greedy' ? '相手が決め打ちの場合' : '', isCancelled, tick('勝率'));
  const b2 = el.querySelector('#wr-box2');
  if (b2) { if (isCancelled()) b2.remove(); else await runWinRate(b2, s0, 'eq', '参考：相手が読み合いで最善を返す場合', isCancelled, tick('参考の勝率')); }
  if (!el.isConnected) return;
  const sec = ((performance.now() - t0) / 1000).toFixed(1);
  finish(cancel ? `■ 止めました（止めた時点までの結果を表示・${sec}秒）` : `✓ 計算が終わりました（${sec}秒）`);
  function bindSolveLoad() {
  el.querySelector('#solve-load').onclick = async () => {
    if (getBattle() && !await ask('進行中のシミュレーションを、この最善手の流れで上書きしますか？')) return;
    // before＝シミュ途中から読んだ場合、その局面までの履歴と選択を前に付ける
    const hist = before ? before.history.slice(0, before.cur) : [], plan = {};
    if (before) for (let i = 0; i < before.cur; i++) if (before.plan[i]) plan[i] = before.plan[i];
    res.line.slice(0, -1).forEach((x, i) => { plan[hist.length + i] = clone(res.line[i + 1].acts); });
    save('battle', { history: [...hist, ...res.line.map(x => x.state)], cur: hist.length, plan });
    go('battle');
  };
  }
}
const active = (s, side) => s.sides[side].team[s.sides[side].active];
const monName = (s, side, mon) => `${sideJa(side)}の${jaSpecies(curSpecies(mon))}`;
const curSpecies = mon => mon.mega && megaForm(mon.set) ? megaForm(mon.set) : mon.set.species;
function curAbility(mon) {
  if (mon.mega && megaForm(mon.set)) return Object.values(gen.species.get(toID(megaForm(mon.set)))?.abilities || {})[0] || mon.set.ability;
  return mon.set.ability;
}
const curItem = mon => mon.itemGone ? '' : mon.set.item;
const roostTypes = t => { const r = t.filter(x => x !== 'Flying'); return r.length ? r : ['Normal']; };
const curTypes = mon => { const t = gen.species.get(toID(curSpecies(mon)))?.types || []; return mon.roosted ? roostTypes(t) : t; };

function calcMon(s, side, mon) {
  const opts = {
    nature: mon.set.nature, evs: mon.set.sp, ability: curAbility(mon), item: curItem(mon) || undefined, ...(mon.qpBoost ? { boostedStat: mon.qpBoost } : {}), ...(mon.roosted ? { overrides: { types: (t => t.length > 1 ? [roostTypes(t)[0], '???'] : roostTypes(t))(gen.species.get(toID(curSpecies(mon)))?.types || []) } } : {}),
    boosts: { ...mon.boosts }, curHP: mon.hp, status: mon.status || '',
    alliesFainted: s.sides[side].team.filter(m => m.fainted).length,
  };
  return new C.Pokemon(gen, curSpecies(mon), opts);
}
function makeField(s, atkSide) {
  const sideOpts = x => ({ isReflect: x.reflect > 0, isLightScreen: x.lightscreen > 0, isAuroraVeil: x.auroraveil > 0, isTailwind: x.tailwind > 0, isSR: x.sr });
  return new C.Field({
    gameType: 'Singles', weather: s.field.weather || undefined, terrain: s.field.terrain || undefined,
    attackerSide: sideOpts(s.sides[atkSide]), defenderSide: sideOpts(s.sides[other(atkSide)]),
  });
}
function flatRolls(d) {
  if (typeof d === 'number') return Array(16).fill(d);
  if (Array.isArray(d[0])) { const n = d[0].length; return Array.from({ length: n }, (_, i) => d.reduce((t, a) => t + a[i], 0)); }
  return d.slice();
}
// モード別の採用値：不運モード＝自分の攻撃は最低乱数・相手の攻撃は最高乱数／中央値モード＝両方中央値
function pickRoll(rolls, atkSide) {
  const r = [...rolls].sort((a, b) => a - b);
  if (mode === 'worst') return atkSide === 'me' ? r[0] : r[r.length - 1];
  const n = r.length; return Math.floor((r[Math.floor((n - 1) / 2)] + r[Math.ceil((n - 1) / 2)]) / 2);
}
const modeLabel = () => mode === 'worst' ? '不運モード（自分=最低乱数／相手=最高乱数）' : '中央値モード（両者とも乱数の中央値）';
// 同じ条件のダメージ計算は使い回す（最善手読み・勝率計算の高速化）。画面の数値には影響しない
const DMG_CACHE = new Map();
function damageInfo(s, atkSide, atk, def, moveName, isCrit) {
  const side = k => { const { team, ...rest } = s.sides[k]; return rest; };
  const key = JSON.stringify([atkSide, atk, def, moveName, !!isCrit, s.field, side('me'), side('opp'), mode]);
  if (DMG_CACHE.has(key)) return DMG_CACHE.get(key);
  if (DMG_CACHE.size > 200000) DMG_CACHE.clear();
  const r = damageInfoRaw(s, atkSide, atk, def, moveName, isCrit);
  DMG_CACHE.set(key, r);
  return r;
}
function damageInfoRaw(s, atkSide, atk, def, moveName, isCrit) {
  try {
    const a = calcMon(s, atkSide, atk), d = calcMon(s, other(atkSide), def);
    const move = new C.Move(gen, moveName, { ability: a.ability, item: a.item, species: a.name, ...(isCrit ? { isCrit: true } : {}) });
    if (move.category === 'Status') return { move, status: true, rolls: [0], value: 0, min: 0, max: 0 };
    const res = C.calculate(gen, a, d, move, makeField(s, atkSide));
    let rolls = flatRolls(res.damage);
    const hits = Array.isArray(res.damage) && Array.isArray(res.damage[0]) ? res.damage.length : 1;
    let note = '';
    // ばけのかわ：1発目だけ最大HPの1/8に置き換え（連続技なら2発目以降はそのまま当たる）
    if (def.disguise && rolls[rolls.length - 1] > 0 && !moveIgnoresAbility(atk)) { const first = hits > 1 ? res.damage[0] : rolls; rolls = rolls.map((r, i) => Math.floor(def.maxHP / 8) + (hits > 1 ? r - first[i] : 0)); note = 'ばけのかわ'; }
    const sorted = [...rolls].sort((x, y) => x - y);
    return { move: res.move || move, rolls, value: pickRoll(rolls, atkSide), min: sorted[0], max: sorted[sorted.length - 1], note, hits };
  } catch (e) { return null; }
}
const moveIgnoresAbility = mon => ['Mold Breaker', 'Teravolt', 'Turboblaze'].includes(curAbility(mon));
function koText(rolls, hp, sash) {
  const max = Math.max(...rolls), min = Math.min(...rolls);
  if (max <= 0) return '—';
  const n = rolls.length;
  const one = rolls.filter(r => r >= hp).length;
  if (one === n && !sash) return '確定1発';
  if (one > 0 && !sash) return `乱数1発(${Math.round(one / n * 1000) / 10}%)`;
  let two = 0; for (const a of rolls) for (const b of rolls) if (a + b >= hp) two++;
  if (two === n * n) return sash && one ? '確定2発（タスキ）' : '確定2発';
  if (two > 0) return `乱数2発(${Math.round(two / (n * n) * 1000) / 10}%)`;
  const lo = Math.ceil(hp / max), hi = Math.ceil(hp / min);
  return lo === hi ? `確定${lo}発` : `乱数${lo}〜${hi}発`;
}

// 素早さ
const boostMult = b => b >= 0 ? (2 + b) / 2 : 2 / (2 - b);
function speedOf(s, side, mon) {
  let v;
  try { v = calcMon(s, side, mon).stats.spe; } catch { return 0; }
  v = Math.floor(v * boostMult(mon.boosts.spe));
  const ab = curAbility(mon), it = curItem(mon), w = s.field.weather;
  if (it === 'Choice Scarf') v = Math.floor(v * 1.5);
  if (it === 'Iron Ball') v = Math.floor(v * 0.5);
  // こだいかっせい・クォークチャージ：晴れ/エレキフィールドかブーストエナジーで、一番高い能力が素早さなら1.5倍
  if (mon.qpBoost) { if (mon.qpBoost === 'spe') v = Math.floor(v * 1.5); }
  else if ((ab === 'Protosynthesis' && w === 'Sun') || (ab === 'Quark Drive' && s.field.terrain === 'Electric')) {
    try { const st = calcMon(s, side, mon).stats; if (['atk', 'def', 'spa', 'spd'].every(k => st.spe >= st[k])) v = Math.floor(v * 1.5); } catch { }
  }
  if ((ab === 'Swift Swim' && w === 'Rain') || (ab === 'Chlorophyll' && w === 'Sun') || (ab === 'Sand Rush' && w === 'Sand') || (ab === 'Slush Rush' && w === 'Snow') || (ab === 'Surge Surfer' && s.field.terrain === 'Electric')) v *= 2;
  if (s.sides[side].tailwind > 0) v *= 2;
  if (mon.status === 'par' && ab !== 'Quick Feet') v = Math.floor(v * 0.5);
  return v;
}
// 計算ライブラリのデータに入っていないマイナスの先制度
const PRIO_FIX = { whirlwind: -6, roar: -6, dragontail: -6, circlethrow: -6, teleport: -6, trickroom: -7, counter: -5, mirrorcoat: -5, avalanche: -4, revenge: -4, focuspunch: -3, vitalthrow: -1, beakblast: -3, shelltrap: -3 };
function priorityOf(s, side, mon, moveName) {
  const mv = new C.Move(gen, moveName);
  let p = PRIO_FIX[toID(moveName)] ?? (mv.priority || 0);
  if (curAbility(mon) === 'Prankster' && mv.category === 'Status') p += 1;
  if (curAbility(mon) === 'Gale Wings' && mv.type === 'Flying' && mon.hp === mon.maxHP) p += 1;
  if (toID(moveName) === 'grassyglide' && s.field.terrain === 'Grassy') p += 1;
  if (curAbility(mon) === 'Triage' && mv.drain) p += 3;
  return p;
}

// 技の追加効果（主要なもののみ）
const PROTECT = new Set(['protect', 'detect', 'kingsshield', 'spikyshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct']);
const SETUP = { swordsdance: { atk: 2 }, dragondance: { atk: 1, spe: 1 }, nastyplot: { spa: 2 }, calmmind: { spa: 1, spd: 1 }, quiverdance: { spa: 1, spd: 1, spe: 1 }, bulkup: { atk: 1, def: 1 }, irondefense: { def: 2 }, acidarmor: { def: 2 }, amnesia: { spd: 2 }, shellsmash: { atk: 2, spa: 2, spe: 2, def: -1, spd: -1 }, agility: { spe: 2 }, rockpolish: { spe: 2 }, autotomize: { spe: 2 }, coil: { atk: 1, def: 1 }, workup: { atk: 1, spa: 1 }, growth: { atk: 1, spa: 1 }, cosmicpower: { def: 1, spd: 1 }, victorydance: { atk: 1, def: 1, spe: 1 }, tidyup: { atk: 1, spe: 1 }, curse: { atk: 1, def: 1, spe: -1 }, shiftgear: { spe: 2, atk: 1 }, tailglow: { spa: 3 }, cottonguard: { def: 3 }, howl: { atk: 1 }, meditate: { atk: 1 }, sharpen: { atk: 1 }, honeclaws: { atk: 1 }, takeheart: { spa: 1, spd: 1 }, filletaway: { atk: 2, spa: 2, spe: 2 }, bellydrum: { atk: 6 } };
const RECOVER = new Set(['recover', 'roost', 'slackoff', 'softboiled', 'moonlight', 'morningsun', 'synthesis', 'shoreup', 'milkdrink', 'healorder', 'junglehealing', 'lunarblessing']);
const SELF_AFTER = { dracometeor: { spa: -2 }, overheat: { spa: -2 }, leafstorm: { spa: -2 }, fleurcannon: { spa: -2 }, psychoboost: { spa: -2 }, makeitrain: { spa: -1 }, closecombat: { def: -1, spd: -1 }, superpower: { atk: -1, def: -1 }, armorcannon: { def: -1, spd: -1 }, headlongrush: { def: -1, spd: -1 }, vcreate: { def: -1, spd: -1, spe: -1 }, hammerarm: { spe: -1 }, icehammer: { spe: -1 }, spinout: { spe: -2 }, dragonascent: { def: -1, spd: -1 }, clangingscales: { def: -1 }, flamecharge: { spe: 1 }, trailblaze: { spe: 1 }, rapidspin: { spe: 1 }, aquastep: { spe: 1 }, torchsong: { spa: 1 }, poweruppunch: { atk: 1 }, esperwing: { spe: 1 }, scaleshot: { def: -1, spe: 1 } };
const FOE_AFTER = { icywind: { spe: -1 }, electroweb: { spe: -1 }, snarl: { spa: -1 }, strugglebug: { spa: -1 }, mudshot: { spe: -1 }, rocktomb: { spe: -1 }, bulldoze: { spe: -1 }, lunge: { atk: -1 }, breakingswipe: { atk: -1 }, tropkick: { atk: -1 }, spiritbreak: { spa: -1 }, skittersmack: { spa: -1 }, firelash: { def: -1 }, thunderouskick: { def: -1 }, acidspray: { spd: -2 }, mysticalfire: { spa: -1 }, chillingwater: { atk: -1 }, pounce: { spe: -1 }, lowsweep: { spe: -1 }, bitterchill: {} };
const FOE_STATUS_DROP = { charm: { atk: -2 }, featherdance: { atk: -2 }, screech: { def: -2 }, faketears: { spd: -2 }, metalsound: { spd: -2 }, scaryface: { spe: -2 }, partingshot: { atk: -1, spa: -1 }, nobleroar: { atk: -1, spa: -1 }, tickle: { atk: -1, def: -1 }, eerieimpulse: { spa: -2 }, captivate: {}, growl: { atk: -1 } };
const INFLICT = { willowisp: 'brn', thunderwave: 'par', toxic: 'tox', spore: 'slp', sleeppowder: 'slp', hypnosis: 'slp', glare: 'par', stunspore: 'par', poisonpowder: 'psn', darkvoid: 'slp', lovelykiss: 'slp', sing: 'slp' };
const INFLICT_HIT = { nuzzle: 'par', zapcannon: 'par', inferno: 'brn', mortalspin: 'psn', direclaw: '' };
const EXPLODE = new Set(['explosion', 'selfdestruct', 'mistyexplosion']);
const RECHARGE = new Set(['hyperbeam', 'gigaimpact', 'blastburn', 'frenzyplant', 'hydrocannon', 'rockwrecker', 'roaroftime', 'prismaticlaser', 'eternabeam', 'meteorassault']);
const RAMPAGE = new Set(['outrage', 'thrash', 'petaldance', 'ragingfury']);
const CRASH = new Set(['highjumpkick', 'jumpkick', 'axekick', 'supercellslam']);
const CHARGE = { solarbeam: 'Sun', solarblade: 'Sun', meteorbeam: '', electroshot: 'Rain', skyattack: '', freezeshock: '', iceburn: '', razorwind: '', skullbash: '' };
const COUNTER = { counter: ['Physical', 2], mirrorcoat: ['Special', 2], metalburst: ['', 1.5], comeuppance: ['', 1.5] };
const SPIN = new Set(['rapidspin', 'mortalspin']);
const FORCE_OUT_HIT = new Set(['dragontail', 'circlethrow']);
const ITEM_STEAL = new Set(['knockoff', 'thief', 'covet', 'bugbite', 'pluck', 'incinerate']);
// 相手を対象にする変化技（いたずらごころ×あくタイプ・おうごんのからだで失敗する）
const FOE_TARGET_STATUS = () => new Set([...Object.keys(INFLICT), ...Object.keys(FOE_STATUS_DROP), 'taunt', 'encore', 'yawn', 'leechseed', 'painsplit', 'trick', 'switcheroo', 'whirlwind', 'roar', 'memento', 'disable', 'toxicspikes_never']);
const PIVOT = new Set(['uturn', 'voltswitch', 'flipturn', 'partingshot', 'teleport', 'chillyreception', 'shedtail']);
const WEATHER_MOVE = { sunnyday: 'Sun', raindance: 'Rain', sandstorm: 'Sand', snowscape: 'Snow', chillyreception: 'Snow' };
const WEATHER_ROCK = { Sun: 'Heat Rock', Rain: 'Damp Rock', Sand: 'Smooth Rock', Snow: 'Icy Rock' };
const TERRAIN_MOVE = { electricterrain: 'Electric', grassyterrain: 'Grassy', psychicterrain: 'Psychic', mistyterrain: 'Misty' };
const WEATHER_AB = { Drought: 'Sun', Drizzle: 'Rain', 'Sand Stream': 'Sand', 'Snow Warning': 'Snow', 'Orichalcum Pulse': 'Sun', 'Mega Sol': 'Sun' };
const TERRAIN_AB = { 'Electric Surge': 'Electric', 'Grassy Surge': 'Grassy', 'Psychic Surge': 'Psychic', 'Misty Surge': 'Misty', 'Hadron Engine': 'Electric' };
const WEATHER_JA = { Sun: 'にほんばれ', Rain: 'あめ', Sand: 'すなあらし', Snow: 'ゆき' };
const TERRAIN_JA = { Electric: 'エレキフィールド', Grassy: 'グラスフィールド', Psychic: 'サイコフィールド', Misty: 'ミストフィールド' };
const INTIMIDATE_IMMUNE = new Set(['Clear Body', 'Inner Focus', 'Oblivious', 'Own Tempo', 'Scrappy', 'Hyper Cutter', 'Full Metal Body', 'White Smoke', 'Mirror Armor', 'Guard Dog']);

function applyBoosts(s, side, mon, b, by = '') {
  const parts = [];
  for (const [k, v] of Object.entries(b)) {
    if (!v) continue;
    let d = v;
    if (curAbility(mon) === 'Contrary') d = -d;
    if (d < 0 && by === 'foe' && ['Clear Body', 'White Smoke', 'Full Metal Body'].includes(curAbility(mon))) continue;
    if (d < 0 && by === 'foe' && curAbility(mon) === 'Mirror Armor') { const src = active(s, other(side)); parts.push('ミラーアーマーではね返した'); if (src && !src.fainted && curAbility(src) !== 'Mirror Armor') applyBoosts(s, other(side), src, { [k]: d }, 'foe'); continue; }
    const before = mon.boosts[k];
    mon.boosts[k] = k === 'atk' && v === 6 ? 6 : Math.max(-6, Math.min(6, before + d));
    if (mon.boosts[k] !== before) parts.push(`${STAT_JA[k]}${mon.boosts[k] > before ? '↑' : '↓'}${Math.abs(mon.boosts[k] - before)}`);
    if (d < 0 && by === 'foe' && mon.boosts[k] !== before) {
      if (curAbility(mon) === 'Defiant') { mon.boosts.atk = Math.min(6, mon.boosts.atk + 2); parts.push('まけんき:こうげき↑2'); }
      if (curAbility(mon) === 'Competitive') { mon.boosts.spa = Math.min(6, mon.boosts.spa + 2); parts.push('かちき:とくこう↑2'); }
    }
  }
  if (parts.length) s.log.push(`  ${monName(s, side, mon)}：${parts.join(' ')}`);
}
function heal(s, side, mon, amt, why) {
  if (mon.fainted || amt <= 0 || mon.hp >= mon.maxHP) return;
  const before = mon.hp; mon.hp = Math.min(mon.maxHP, mon.hp + amt);
  s.log.push(`  ${monName(s, side, mon)}は${why}で${mon.hp - before}回復（${mon.hp}/${mon.maxHP}）`);
}
function hurt(s, side, mon, amt, why) {
  if (mon.fainted || amt <= 0) return;
  if (curAbility(mon) === 'Magic Guard') return;
  const before = mon.hp;
  mon.hp = Math.max(0, mon.hp - amt);
  s.log.push(`  ${monName(s, side, mon)}は${why}で${amt}ダメージ（${mon.hp}/${mon.maxHP}）`);
  checkFaint(s, side, mon);
  if (!mon.fainted && !mon.itemGone && mon.set.item === 'Sitrus Berry' && mon.hp <= mon.maxHP / 2) { mon.itemGone = true; heal(s, side, mon, Math.floor(mon.maxHP / 4), 'オボンのみ'); }
  exitCheck(s, side, mon, before);
}
// ききかいひ・にげごし：ダメージでHPが半分以上→半分以下になったら手持ちに戻る（チャンピオンズ仕様。控えがいるときだけ）
// 近似：まだ行動していなければそのターンは行動せず、ターン終了後に交代先を選ぶ（交代技と同じ扱い）
function exitCheck(s, side, mon, before) {
  if (!EXIT_ABILITIES.has(curAbility(mon)) || mon.fainted || mon.exiting || active(s, side) !== mon) return;
  if (before <= mon.maxHP / 2 || mon.hp > mon.maxHP / 2) return;
  const sd = s.sides[side]; if (!sd.team.some((m, i) => !m.fainted && i !== sd.active)) return;
  mon.exiting = true; (s.exitNeed || (s.exitNeed = {}))[side] = true;
  s.log.push(`  ${monName(s, side, mon)}の${jaAbility(curAbility(mon))}！ 手持ちに戻る`);
}
function checkFaint(s, side, mon) {
  if (mon.hp <= 0 && !mon.fainted) { mon.fainted = true; mon.hp = 0; s.log.push(`  ▼ ${monName(s, side, mon)}はたおれた！`); }
}
function canInflict(mon, st, moveId) {
  if (mon.status || mon.fainted) return false;
  const t = curTypes(mon);
  if (st === 'brn' && t.includes('Fire')) return false;
  if (st === 'frz' && (t.includes('Ice') || curAbility(mon) === 'Magma Armor')) return false;
  if (st === 'par' && (t.includes('Electric') || (moveId === 'thunderwave' && t.includes('Ground')))) return false;
  if ((st === 'psn' || st === 'tox') && (t.includes('Poison') || t.includes('Steel'))) return false;
  if (st === 'slp' && ['spore', 'sleeppowder', 'stunspore', 'poisonpowder'].includes(moveId) && t.includes('Grass')) return false;
  if (st === 'slp' && ['Insomnia', 'Vital Spirit', 'Sweet Veil'].includes(curAbility(mon))) return false;
  if (st === 'brn' && ['Water Veil', 'Water Bubble', 'Thermal Exchange'].includes(curAbility(mon))) return false;
  if (st === 'par' && curAbility(mon) === 'Limber') return false;
  if ((st === 'psn' || st === 'tox') && curAbility(mon) === 'Immunity') return false;
  if (curAbility(mon) === 'Purifying Salt' || curAbility(mon) === 'Comatose') return false;
  return true;
}
// ================================================================ 運あり（勝率計算のときだけ。RNG が null なら今までどおり決め打ち）
let RNG = null; // { r: 0〜1の乱数, luck: { me: Set, opp: Set } 起きた不運の記録 }
const rnd = () => RNG.r();
// 運の記録：luck＝その試合で1回以上起きたか／cnt＝起きた回数／exp＝起きる見込みの回数（確率の合計＝期待値）
const luck = (side, tag) => { if (RNG) { RNG.luck[side].add(tag); if (RNG.cnt) RNG.cnt[side][tag] = (RNG.cnt[side][tag] || 0) + 1; } };
const expect = (side, tag, p) => { if (RNG?.exp && p > 0) RNG.exp[side][tag] = (RNG.exp[side][tag] || 0) + Math.min(1, p); };
const chanceOf = id => (AUTO.chance || {})[id] || {};
function mulberry32(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
// 命中判定（ノーガード・ふくがん・はりきり・こうかくレンズ・雨のかみなり等・どく持ちのどくどく）
function accuracyHits(s, side, atk, def, id, mv) {
  let acc = chanceOf(id).acc;
  if (acc === true || acc == null) return true;
  if ([curAbility(atk), curAbility(def)].includes('No Guard')) return true;
  const w = s.field.weather;
  if (['thunder', 'hurricane'].includes(id) && w === 'Rain') return true;
  if (id === 'blizzard' && w === 'Snow') return true;
  if (id === 'toxic' && curTypes(atk).includes('Poison')) return true;
  if (['thunder', 'hurricane'].includes(id) && w === 'Sun') acc = 50;
  if (curAbility(atk) === 'Compound Eyes') acc *= 1.3;
  if (curAbility(atk) === 'Hustle' && mv.category === 'Physical') acc *= 0.8;
  if (curItem(atk) === 'Wide Lens') acc *= 1.1;
  const stg = Math.max(-6, Math.min(6, (atk.boosts.accuracy || 0) - (def.boosts.evasion || 0)));
  acc *= stg >= 0 ? (3 + stg) / 3 : 3 / (3 - stg);
  expect(side, 'miss', 1 - Math.min(100, acc) / 100);
  return rnd() * 100 < acc;
}
function critRate(atk, id) {
  let st = chanceOf(id).crit || 1;
  if (st >= 9) return 1;
  if (curAbility(atk) === 'Super Luck') st++;
  if (['Scope Lens', 'Razor Claw'].includes(curItem(atk))) st++;
  return [0, 1 / 24, 1 / 8, 1 / 2, 1][Math.min(st, 4)];
}
// 追加効果（確率100%のものは既存の処理で入っているので、100%未満だけサイコロを振る）
function applySecondaries(s, side, atk, def, id, flags) {
  const secs = chanceOf(id).sec; if (!secs || curAbility(atk) === 'Sheer Force') return;
  const foe = other(side), blocked = ['Shield Dust'].includes(curAbility(def)) || curItem(def) === 'Covert Cloak';
  for (const x of secs) {
    if (x.c >= 100) continue;
    const c = curAbility(atk) === 'Serene Grace' ? x.c * 2 : x.c;
    if (!blocked && !def.fainted) {
      if (x.b && Object.values(x.b).some(v => v < 0) && !['Clear Body', 'White Smoke', 'Full Metal Body'].includes(curAbility(def))) expect(foe, 'drop', c / 100);
      // ひるみは相手がまだ動いていないときだけ起こり得る／状態異常はかかる相手のときだけ
      if (x.fl && curAbility(def) !== 'Inner Focus' && !flags.acted?.[foe]) expect(foe, 'flinch', c / 100);
      const sts = x.st ? [x.st] : (x.rs || []);
      if (sts.length && !(s.field.terrain === 'Misty' && isGrounded(def))) { const ok = sts.filter(st => canInflict(def, st, id) && !(st === 'frz' && s.field.weather === 'Sun')).length / sts.length; if (ok > 0) expect(foe, 'status', c / 100 * ok); }
    }
    if (rnd() * 100 >= c) continue;
    if (x.sb && !atk.fainted) applyBoosts(s, side, atk, x.sb);
    if (blocked || def.fainted) continue;
    const st = x.st || (x.rs && x.rs[Math.floor(rnd() * x.rs.length)]);
    if (st && canInflict(def, st, id) && !(st === 'frz' && s.field.weather === 'Sun') && !(s.field.terrain === 'Misty' && isGrounded(def))) { setStatus(s, foe, def, st); luck(foe, 'status'); }
    if (x.fl && curAbility(def) !== 'Inner Focus' && !flags.acted?.[foe]) { flags.flinch[foe] = true; flags.flinchLuck = { ...(flags.flinchLuck || {}), [foe]: true }; }
    if (x.b) { const b0 = JSON.stringify(def.boosts); applyBoosts(s, foe, def, x.b, 'foe'); if (JSON.stringify(def.boosts) !== b0 && Object.values(x.b).some(v => v < 0)) luck(foe, 'drop'); }
  }
}
function setStatus(s, side, mon, st) {
  mon.status = st; if (st === 'tox') mon.toxN = 1;
  if (st === 'slp') mon.sleep = RNG ? (rnd() < 1 / 3 ? 1 : 2) : 2; // チャンピオンズ：1/3で1ターン、2/3で2ターン
  if (st === 'frz') mon.frzT = 3;                                   // チャンピオンズ：毎ターン1/4で解凍、最長2ターン
  const J = { brn: 'やけど', par: 'まひ', tox: 'もうどく', psn: 'どく', slp: RNG ? 'ねむり' : 'ねむり（2ターン動けない想定）', frz: 'こおり' };
  s.log.push(`  ${monName(s, side, mon)}は${J[st]}状態になった`);
}

function onEntry(s, side) {
  const mon = active(s, side), sd = s.sides[side], foe = active(s, other(side));
  if (!mon || mon.fainted) return;
  // ステルスロック・まきびし
  if (sd.sr && curItem(mon) !== 'Heavy-Duty Boots') {
    const eff = gen.types.get(toID('Rock'));
    let m = 1; for (const t of curTypes(mon)) m *= eff.effectiveness[t] ?? 1;
    hurt(s, side, mon, Math.floor(mon.maxHP * m / 8), 'ステルスロック');
  }
  const grounded = !curTypes(mon).includes('Flying') && curAbility(mon) !== 'Levitate' && curItem(mon) !== 'Air Balloon';
  if (sd.spikes && grounded && curItem(mon) !== 'Heavy-Duty Boots') hurt(s, side, mon, Math.floor(mon.maxHP / [0, 8, 6, 4][sd.spikes]), 'まきびし');
  if (sd.tspikes && grounded && !mon.fainted) {
    if (curTypes(mon).includes('Poison')) { sd.tspikes = 0; s.log.push(`  ${monName(s, side, mon)}がどくびしを吸収した`); }
    else if (curItem(mon) !== 'Heavy-Duty Boots' && canInflict(mon, sd.tspikes >= 2 ? 'tox' : 'psn') && !(s.field.terrain === 'Misty')) setStatus(s, side, mon, sd.tspikes >= 2 ? 'tox' : 'psn');
  }
  mon.enteredTurn = s.turn;
  entryAbility(s, side, mon, foe);
}
function entryAbility(s, side, mon, foe) {
  if (mon.fainted) return;
  const ab = curAbility(mon);
  // ブーストエナジー：出た時に使い切り、一番高い能力が上がる（引っ込むまで続く）
  if (['Protosynthesis', 'Quark Drive'].includes(ab) && curItem(mon) === 'Booster Energy' && !mon.qpBoost) {
    try { const st = calcMon(s, side, mon).stats; mon.qpBoost = ['atk', 'def', 'spa', 'spd', 'spe'].reduce((b, k) => st[k] > st[b] ? k : b, 'atk'); mon.itemGone = true; s.log.push(`  ${monName(s, side, mon)}はブーストエナジーで${STAT_JA[mon.qpBoost]}が上がった`); } catch { }
  }
  if (ab === 'Intimidate' && foe && !foe.fainted) {
    s.log.push(`  ${monName(s, side, mon)}のいかく！`);
    if (curAbility(foe) === 'Guard Dog') applyBoosts(s, other(side), foe, { atk: 1 });
    else if (curAbility(foe) === 'Mirror Armor') applyBoosts(s, other(side), foe, { atk: -1 }, 'foe');
    else if (INTIMIDATE_IMMUNE.has(curAbility(foe))) s.log.push(`  ${monName(s, other(side), foe)}には効かない`);
    else { applyBoosts(s, other(side), foe, { atk: -1 }, 'foe'); if (curAbility(foe) === 'Rattled') applyBoosts(s, other(side), foe, { spe: 1 }); }
  }
  if (WEATHER_AB[ab]) { const w = WEATHER_AB[ab]; s.field.weather = w; s.field.weatherT = curItem(mon) === WEATHER_ROCK[w] ? 8 : 5; s.log.push(`  ${jaAbility(ab)}で天気が${WEATHER_JA[w]}になった`); }
  if (TERRAIN_AB[ab]) { const t = TERRAIN_AB[ab]; s.field.terrain = t; s.field.terrainT = curItem(mon) === 'Terrain Extender' ? 8 : 5; s.log.push(`  ${jaAbility(ab)}で${TERRAIN_JA[t]}になった`); }
}
function doSwitch(s, side, to, entry = true) {
  const sd = s.sides[side]; const out = active(s, side);
  if (out) { delete out.exiting; out.sub = 0; out.taunt = 0; out.encore = 0; out.seeded = false; out.perish = 0; out.yawn = 0; out.lastMove = ''; out.choiceLock = ''; out.protectN = 0; out.recharge = false; out.rampage = 0; out.charging = ''; out.confused = 0; out.dbond = false; out.disabled = null; out.recStreak = 0; out.qpBoost = ''; }
  if (out && !out.fainted) {
    if (sd.passBoosts) { sd.passBoostsFrom = { ...out.boosts }; }
    out.boosts = zeroBoosts(); if (out.status === 'tox') out.toxN = 1;
    if (curAbility(out) === 'Regenerator') { out.hp = Math.min(out.maxHP, out.hp + Math.floor(out.maxHP / 3)); }
    if (curAbility(out) === 'Natural Cure') out.status = '';
  }
  sd.active = to; sd.stayed = false;
  s.log.push(`${sideJa(side)}は${jaSpecies(curSpecies(active(s, side)))}をくりだした`);
  if (sd.passBoosts && sd.passBoostsFrom) { active(s, side).boosts = sd.passBoostsFrom; s.log.push('  バトンタッチで能力変化を引き継いだ'); }
  sd.passBoosts = false; sd.passBoostsFrom = null;
  if (entry) onEntry(s, side);
}
// 両方が同時に出てくるとき：先に両方を場に出してから、素早さの順に登場時の効果（いかく・天気など）
function entryBoth(s, sides) {
  const ord = [...sides].sort((a, b) => speedOf(s, b, active(s, b)) - speedOf(s, a, active(s, a)));
  for (const x of ord) onEntry(s, x);
}
function doMega(s, side) {
  const mon = active(s, side);
  mon.mega = true; s.megaUsed[side] = true;
  s.log.push(`${sideJa(side)}の${jaSpecies(mon.set.species)}は${jaSpecies(curSpecies(mon))}にメガシンカした！（特性：${jaAbility(curAbility(mon))}）`);
  entryAbility(s, side, mon, active(s, other(side)));
}
const canMega = (s, side) => { const m = active(s, side); return m && !m.mega && !s.megaUsed[side] && !!megaForm(m.set) && !m.itemGone; };

function runMove(s, side, moveName, flags) {
  const atk = active(s, side);
  runMoveInner(s, side, moveName, flags);
  flags.acted[side] = true;
  // だいばくはつ・じばく：外れても守られても使った側はたおれる
  if (flags.exploded?.[side] && !atk.fainted) { atk.hp = 0; checkFaint(s, side, atk); }
}
function crashDamage(s, side, atk, id) { if (CRASH.has(id) && !atk.fainted) hurt(s, side, atk, Math.floor(atk.maxHP / 2), 'はずれた反動'); }
// 技を出す前の固定（こだわり・あばれる系・はかいこうせんの反動・溜め技）
function forcedMove(mon) {
  if (mon.charging) return mon.charging;
  if (mon.rampage > 0 && mon.lastMove) return mon.lastMove;
  if (mon.choiceLock && curItem(mon)?.startsWith('Choice')) return mon.choiceLock;
  return '';
}
function runMoveInner(s, side, moveName, flags) {
  const foe = other(side); const atk = active(s, side), def = active(s, foe);
  if (atk.fainted) return;
  if (atk.recharge) { atk.recharge = false; s.log.push(`${monName(s, side, atk)}は反動で動けない`); return; }
  { const f = forcedMove(atk); if (f && toID(f) !== toID(moveName || '')) { moveName = f; } }
  if (atk.exiting) { s.log.push(`${monName(s, side, atk)}は手持ちに戻るので行動できない`); return; }
  if (!moveName) moveName = 'Struggle';
  let id = toID(moveName);
  if (atk.status === 'slp') {
    if (atk.sleep > 0) {
      atk.sleep--; s.log.push(`${monName(s, side, atk)}はぐうぐう眠っている`);
      // ねごと：眠ったまま、ほかの技を1つ出す（運なし計算は一番ダメージの大きい技・運ありはランダム）
      if (id === 'sleeptalk') {
        const def0 = active(s, other(side));
        const c = atk.set.moves.filter(m => m && !['sleeptalk', 'rest'].includes(toID(m)) && !CHARGE[toID(m)] && !RECHARGE.has(toID(m)));
        if (!c.length || !def0) { s.log.push('  しかしうまくきまらなかった'); return; }
        const pick = RNG ? c[Math.floor(rnd() * c.length)] : c.map(m => [m, (() => { try { return damageInfo(s, side, atk, def0, m)?.value || 0; } catch { return 0; } })()]).sort((a, b) => b[1] - a[1])[0][0];
        s.log.push(`  ねごとで${jaMove(pick)}が出た`);
        const sv = atk.sleep; atk.status = ''; runMoveInner(s, side, pick, flags); if (!atk.fainted && !atk.status) { atk.status = 'slp'; atk.sleep = sv; }
      }
      return;
    }
    atk.status = ''; s.log.push(`${monName(s, side, atk)}は目を覚ました`);
  }
  if (atk.status === 'frz') {
    const defrost = gen.moves.get(id)?.flags?.defrost;
    if (RNG && !defrost && atk.frzT > 1) expect(side, 'frz', 0.75);
    if (defrost || --atk.frzT <= 0 || (RNG && rnd() < 0.25)) { atk.status = ''; s.log.push(`${monName(s, side, atk)}のこおりがとけた`); }
    else { s.log.push(`${monName(s, side, atk)}はこおって動けない`); luck(side, 'frz'); return; }
  }
  if (flags.flinch[side]) { s.log.push(`${monName(s, side, atk)}はひるんで動けない`); if (flags.flinchLuck?.[side]) luck(side, 'flinch'); if (curAbility(atk) === 'Steadfast') applyBoosts(s, side, atk, { spe: 1 }); return; }
  atk.dbond = false;
  if (atk.confused > 0) {
    atk.confused--; s.log.push(`${monName(s, side, atk)}はこんらんしている`);
    if (RNG && rnd() < 1 / 3) { const st = calcMon(s, side, atk).stats; const A = Math.floor(st.atk * boostMult(atk.boosts.atk)), D = Math.floor(st.def * boostMult(atk.boosts.def)); const d = Math.floor(Math.floor(Math.floor(2 * 50 / 5 + 2) * 40 * A / D) / 50) + 2; hurt(s, side, atk, d, 'こんらんで自分を攻撃した'); return; }
    if (atk.confused === 0) s.log.push(`  ${monName(s, side, atk)}のこんらんがとけた`);
  }
  if (RNG && atk.status === 'par') expect(side, 'para', 1 / 8);
  if (RNG && atk.status === 'par' && rnd() < 1 / 8) { s.log.push(`${monName(s, side, atk)}はからだがしびれて動けない`); luck(side, 'para'); return; }
  if (atk.encore > 0 && atk.lastMove && toID(atk.lastMove) !== id) { s.log.push(`  （アンコール中：${jaMove(atk.lastMove)}しか出せない）`); moveName = atk.lastMove; }
  if (atk.disabled?.move && toID(atk.disabled.move) === toID(moveName)) { s.log.push(`${monName(s, side, atk)}の${jaMove(moveName)}はかなしばりで出せない`); return; }
  id = toID(moveName);
  // 溜め技（ソーラービーム等）：1ターン目は力をためる（晴れのソーラービーム等は即発動）
  if (CHARGE[id] !== undefined && atk.charging !== moveName && !(CHARGE[id] && s.field.weather === CHARGE[id]) && curItem(atk) !== 'Power Herb') {
    atk.charging = moveName; atk.lastMove = moveName; s.log.push(`${monName(s, side, atk)}は${jaMove(moveName)}の力をためている`);
    if (id === 'meteorbeam' || id === 'electroshot') applyBoosts(s, side, atk, { spa: 1 });
    return;
  }
  if (atk.charging === moveName) atk.charging = '';
  s.log.push(`${monName(s, side, atk)}の${jaMove(moveName)}！`);
  const mv = new C.Move(gen, moveName);
  const wasRampage = atk.rampage > 0;
  atk.prevMove = atk.lastMove; atk.lastMove = moveName;
  atk.recStreak = RECOVER.has(id) ? (atk.recStreak || 0) + 1 : 0;
  if (EXPLODE.has(id)) (flags.exploded || (flags.exploded = {}))[side] = true;
  if (!PROTECT.has(id) && id !== 'endure') atk.protectN = 0;
  if (mv.category === 'Status' && atk.taunt > 0) { s.log.push('  ちょうはつされていて変化技が出せない'); return; }
  if (mv.category === 'Status' && curItem(atk) === 'Assault Vest') { s.log.push('  とつげきチョッキで変化技が出せない'); return; }
  if (curItem(atk)?.startsWith('Choice') && id !== 'struggle') atk.choiceLock = moveName;
  if (RAMPAGE.has(id) && !wasRampage) atk.rampage = RNG ? (rnd() < 0.5 ? 2 : 3) : 2;

  if (PROTECT.has(id)) {
    // まもる系の連続使用：2回目以降は 1/3^n でしか成功しない（決め打ちでは失敗扱い）
    const n = atk.protectN || 0, ok = n === 0 || (RNG && rnd() < Math.pow(1 / 3, n));
    if (!ok) { atk.protectN = 0; s.log.push('  しかしうまくきまらなかった（連続で使うと失敗しやすい）'); return; }
    atk.protectN = n + 1; flags.protect[side] = true; s.log.push('  まもりの体勢に入った'); return;
  }
  if (RNG && def && !def.fainted && !flags.protect[foe] && !accuracyHits(s, side, atk, def, id, mv)) { s.log.push('  しかし外れた！'); luck(side, 'miss'); crashDamage(s, side, atk, id); endRampage(s, side, atk); return; }
  // サイコフィールド：地面にいる相手へは先制技が効かない
  if (s.field.terrain === 'Psychic' && def && !def.fainted && isGrounded(def) && priorityOf(s, side, atk, moveName) > 0 && (mv.category !== 'Status' || FOE_TARGET_STATUS().has(id))) { s.log.push('  しかしサイコフィールドに守られて効かなかった'); return; }
  if (mv.category === 'Status') {
    // いたずらごころで速くなった変化技はあくタイプに効かない／おうごんのからだは相手からの変化技を受けない
    if (def && !def.fainted && FOE_TARGET_STATUS().has(id)) {
      if (curAbility(atk) === 'Prankster' && curTypes(def).includes('Dark')) { s.log.push(`  しかし${monName(s, foe, def)}には効かなかった（いたずらごころの技はあくタイプに効かない）`); return; }
      if (curAbility(def) === 'Good as Gold' && !moveIgnoresAbility(atk)) { s.log.push(`  しかし${monName(s, foe, def)}のおうごんのからだで効かなかった`); return; }
    }
    return statusMove(s, side, atk, def, id, mv, flags);
  }
  if (def.fainted) { s.log.push('  しかし相手がいない'); endRampage(s, side, atk); return; }
  if (flags.protect[foe]) { s.log.push(`  ${monName(s, foe, def)}はまもった`); crashDamage(s, side, atk, id); endRampage(s, side, atk); return; }
  if (FIRST_TURN_ONLY.has(id) && !flags.firstTurn[side]) { s.log.push(`  しかしうまくきまらなかった（${jaMove(moveName)}は出た最初のターンのみ）`); return; }
  if (id === 'suckerpunch' && !flags.foeAttacking) { s.log.push('  しかしうまくきまらなかった（相手が攻撃技でない）'); return; }

  // かわらわり・サイコファング・レイジングブル：ダメージの前に相手の壁を壊す（効果がない相手には壊せない）
  if (SCREEN_BREAK.has(id) && typeEff(mv.type, def) > 0) {
    const fsd = s.sides[foe], gone = SCREEN_KEYS.filter(k => fsd[k] > 0).map(k => SCREEN_JA[k]);
    if (gone.length) { SCREEN_KEYS.forEach(k => { fsd[k] = 0; }); s.log.push(`  ${foe === 'me' ? 'こちら' : '相手'}の${gone.join('・')}を壊した！`); }
  }
  let info = damageInfo(s, side, atk, def, moveName);
  if (!info) { s.log.push('  （計算できない技）'); return; }
  let fixed = false;
  if (COUNTER[id]) {
    // カウンター・ミラーコート・メタルバースト：このターンに受けたダメージを倍返し（先に攻撃を受けていないと失敗）
    const [cat, mult] = COUNTER[id], t = flags.took?.[side];
    if (!t || (cat && t.cat !== cat) || typeEff(mv.type, def) === 0) { s.log.push('  しかしうまくきまらなかった'); return; }
    const v = Math.floor(t.dmg * mult); info = { ...info, rolls: [v], value: v, min: v, max: v }; fixed = true;
  }
  let dmg = info.value;
  if (RNG && dmg > 0 && !fixed) {
    let r = info;
    if (!['Battle Armor', 'Shell Armor'].includes(curAbility(def))) expect(foe, 'crit', critRate(atk, id));
    if (rnd() < critRate(atk, id) && !['Battle Armor', 'Shell Armor'].includes(curAbility(def))) { const ci = damageInfo(s, side, atk, def, moveName, true); if (ci) { r = ci; s.log.push('  急所に当たった！'); luck(foe, 'crit'); } }
    dmg = r.rolls[Math.floor(rnd() * r.rolls.length)];
  }
  if (dmg <= 0) { s.log.push('  効果がないようだ…'); crashDamage(s, side, atk, id); endRampage(s, side, atk); return; }
  if (def.sub > 0 && !mv.flags?.sound && curAbility(atk) !== 'Infiltrator') {
    if (PIVOT.has(id) && !atk.fainted && s.sides[side].team.some((m, i) => !m.fainted && i !== s.sides[side].active)) flags.pivot[side] = true;
    if (RECHARGE.has(id)) atk.recharge = true;
    tickRampage(s, side, atk, wasRampage);
    const d = Math.min(dmg, def.sub); def.sub -= d;
    s.log.push(`  みがわりに${d}ダメージ${def.sub <= 0 ? '（みがわりは消えた）' : `（残り${def.sub}）`}`);
    if (mv.drain) heal(s, side, atk, Math.max(1, Math.floor(d * mv.drain[0] / mv.drain[1])), '吸収');
    if (mv.recoil && curAbility(atk) !== 'Rock Head') hurt(s, side, atk, Math.max(1, Math.floor(d * mv.recoil[0] / mv.recoil[1])), '反動');
    if (curItem(atk) === 'Life Orb') hurt(s, side, atk, Math.floor(atk.maxHP / 10), 'いのちのたま');
    if (SELF_AFTER[id] && !atk.fainted) applyBoosts(s, side, atk, SELF_AFTER[id]);
    return;
  }
  if (def.disguise && info.note === 'ばけのかわ') { def.disguise = false; s.log.push('  ばけのかわがはがれた！'); }
  if (flags.endure[foe] && dmg >= def.hp) { dmg = def.hp - 1; s.log.push('  こらえた！'); }
  // きあいのタスキ・がんじょう：連続技は1発目で耐えても2発目以降で倒れる
  const multi = (info.hits || 1) > 1;
  if (dmg >= def.hp && def.hp === def.maxHP && !def.itemGone && def.set.item === 'Focus Sash') { def.itemGone = true; if (multi) s.log.push('  きあいのタスキで1発目は耐えたが…'); else { dmg = def.hp - 1; s.log.push('  きあいのタスキでもちこたえた！'); } }
  else if (dmg >= def.hp && def.hp === def.maxHP && curAbility(def) === 'Sturdy' && !moveIgnoresAbility(atk)) { if (multi) s.log.push('  がんじょうで1発目は耐えたが…'); else { dmg = def.hp - 1; s.log.push('  がんじょうでもちこたえた！'); } }
  dmg = Math.min(dmg, def.hp);
  def.hp -= dmg;
  (flags.took || (flags.took = {}))[foe] = { dmg, cat: mv.category };
  const eff = typeEff(mv.type, def);
  s.log.push(`  ${eff > 1 ? '効果はばつぐんだ！ ' : eff < 1 ? '効果はいまひとつ… ' : ''}${monName(s, foe, def)}に${dmg}ダメージ（${Math.round(dmg / def.maxHP * 1000) / 10}%）→ 残り ${def.hp}/${def.maxHP}　［乱数幅 ${info.min}〜${info.max}］`);
  if (curItem(def) === 'Air Balloon') { def.itemGone = true; s.log.push('  ふうせんが割れた'); }
  checkFaint(s, foe, def);
  if (def.fainted && (flags.dbond[foe] || def.dbond) && !atk.fainted) { s.log.push(`  ${monName(s, foe, def)}のみちづれ！`); atk.hp = 0; checkFaint(s, side, atk); }
  if (!def.fainted && !def.itemGone && def.set.item === 'Sitrus Berry' && def.hp <= def.maxHP / 2) { def.itemGone = true; heal(s, foe, def, Math.floor(def.maxHP / 4), 'オボンのみ'); }
  exitCheck(s, foe, def, def.hp + dmg);
  // だっしゅつボタン：攻撃技を受けたら（ひんしでなければ）その場で交代。チャンピオンズでは攻撃側の交代技も取り消されない
  if (!def.fainted && !def.exiting && !def.itemGone && def.set.item === 'Eject Button' && active(s, foe) === def && s.sides[foe].team.some((m, k) => !m.fainted && k !== s.sides[foe].active)) {
    def.itemGone = true; def.exiting = true; (s.exitNeed || (s.exitNeed = {}))[foe] = true;
    s.log.push(`  ${monName(s, foe, def)}のだっしゅつボタン！ 手持ちに戻る`);
  }
  if (id === 'fakeout' && !def.fainted && !['Inner Focus', 'Shield Dust'].includes(curAbility(def)) && curItem(def) !== 'Covert Cloak') flags.flinch[foe] = true;
  // 受けた側の持ち物・特性
  if (!def.fainted && eff > 1 && !def.itemGone && curItem(def) === 'Weakness Policy') { def.itemGone = true; s.log.push(`  ${monName(s, foe, def)}のじゃくてんほけん！`); applyBoosts(s, foe, def, { atk: 2, spa: 2 }); }
  if (!def.fainted && curAbility(def) === 'Stamina') applyBoosts(s, foe, def, { def: (info.hits || 1) });
  if (!def.fainted && curAbility(def) === 'Weak Armor' && mv.category === 'Physical') applyBoosts(s, foe, def, { def: -(info.hits || 1), spe: 2 * (info.hits || 1) });
  if (!def.fainted && curAbility(def) === 'Rattled' && ['Bug', 'Ghost', 'Dark'].includes(mv.type)) applyBoosts(s, foe, def, { spe: 1 });
  if (!def.fainted && ITEM_STEAL.has(id) && curItem(def) && !C.MEGA_STONES[curItem(def)] && curAbility(def) !== 'Sticky Hold') { s.log.push(`  ${monName(s, foe, def)}の${jaItem(curItem(def))}がなくなった`); def.itemGone = true; def.choiceLock = ''; }
  if (id === 'clearsmog' && !def.fainted) { def.boosts = zeroBoosts(); s.log.push(`  ${monName(s, foe, def)}の能力変化が元に戻った`); }
  if (def.status === 'frz' && !def.fainted && (mv.type === 'Fire' || id === 'scald')) { def.status = ''; s.log.push(`  ${monName(s, foe, def)}のこおりがとけた`); }
  if (RNG) applySecondaries(s, side, atk, def, id, flags);
  // 吸収・反動・いのちのたま・接触ダメージ
  if (mv.drain) heal(s, side, atk, Math.max(1, Math.floor(dmg * mv.drain[0] / mv.drain[1])), '吸収');
  if (id === 'struggle') hurt(s, side, atk, Math.max(1, Math.floor(atk.maxHP / 4)), 'わるあがきの反動');
  else if (mv.recoil && curAbility(atk) !== 'Rock Head') hurt(s, side, atk, Math.max(1, Math.floor(dmg * mv.recoil[0] / mv.recoil[1])), '反動');
  const sheer = curAbility(atk) === 'Sheer Force' && hasSecondary(id);
  if (curItem(atk) === 'Life Orb' && !sheer) hurt(s, side, atk, Math.floor(atk.maxHP / 10), 'いのちのたま');
  if (mv.flags?.contact && curItem(atk) !== 'Protective Pads' && curAbility(atk) !== 'Long Reach') {
    const n = info.hits || 1;
    for (let h = 0; h < n && !atk.fainted; h++) {
      if (['Rough Skin', 'Iron Barbs'].includes(curAbility(def))) hurt(s, side, atk, Math.floor(atk.maxHP / 8), jaAbility(curAbility(def)));
      if (curItem(def) === 'Rocky Helmet' && !def.itemGone) hurt(s, side, atk, Math.floor(atk.maxHP / 6), 'ゴツゴツメット');
    }
    if (!atk.fainted && ['Gooey', 'Tangling Hair'].includes(curAbility(def))) applyBoosts(s, side, atk, { spe: -1 }, 'foe');
    if (RNG && !atk.fainted && curAbility(def) === 'Static' && canInflict(atk, 'par')) { if (rnd() < 0.3) setStatus(s, side, atk, 'par'); }
    if (RNG && !atk.fainted && curAbility(def) === 'Flame Body' && canInflict(atk, 'brn')) { if (rnd() < 0.3) setStatus(s, side, atk, 'brn'); }
  }
  if (RNG && !def.fainted && curAbility(def) === 'Cursed Body' && !atk.fainted && !atk.disabled && rnd() < 0.3) { atk.disabled = { move: moveName, t: 4 }; s.log.push(`  ${monName(s, foe, def)}ののろわれボディ！ ${jaMove(moveName)}が出せなくなった`); }
  if (SELF_AFTER[id] && !atk.fainted && !(sheer && Object.values(SELF_AFTER[id]).every(v => v > 0))) applyBoosts(s, side, atk, SELF_AFTER[id]);
  if (FOE_AFTER[id] && !def.fainted && curAbility(def) !== 'Shield Dust' && !sheer) applyBoosts(s, foe, def, FOE_AFTER[id], 'foe');
  if (SPIN.has(id) && !atk.fainted) { const sd = s.sides[side]; if (sd.sr || sd.spikes || sd.tspikes) { sd.sr = false; sd.spikes = 0; sd.tspikes = 0; s.log.push('  こちらの場のステルスロック・まきびし・どくびしが消えた'.replace('こちら', sideJa(side))); } }
  if (RECHARGE.has(id)) atk.recharge = true;
  tickRampage(s, side, atk, wasRampage);
  if (FORCE_OUT_HIT.has(id) && !def.fainted && !atk.fainted) { const fs = s.sides[foe]; const k = fs.team.findIndex((m, i) => !m.fainted && i !== fs.active); if (k >= 0) { s.log.push('  （ふきとばして強制交代：控えの先頭を出す想定）'); doSwitch(s, foe, k); } }
  if (!def.fainted && !atk.fainted && active(s, foe) === def && active(s, side) === atk && !def.itemGone && curItem(def) === 'Red Card') { const as = s.sides[side]; const k = as.team.findIndex((m, i) => !m.fainted && i !== as.active); if (k >= 0) { def.itemGone = true; s.log.push(`  ${monName(s, foe, def)}のレッドカード！`); doSwitch(s, side, k); return; } }
  if (INFLICT_HIT[id] && !def.fainted && canInflict(def, INFLICT_HIT[id], id)) setStatus(s, foe, def, INFLICT_HIT[id]);
  if (def.fainted && curAbility(atk) === 'Moxie') applyBoosts(s, side, atk, { atk: 1 });
  if (def.fainted && ['Chilling Neigh', 'As One (Glastrier)'].includes(curAbility(atk))) applyBoosts(s, side, atk, { atk: 1 });
  if (def.fainted && curAbility(atk) === 'Beast Boost') { const st = calcMon(s, side, atk).stats; const k = ['atk', 'def', 'spa', 'spd', 'spe'].reduce((a, b) => st[b] > st[a] ? b : a); applyBoosts(s, side, atk, { [k]: 1 }); }
  if (curItem(atk)?.startsWith('Choice') && active(s, side) === atk) s.log.push(`  （${jaItem(curItem(atk))}：交代するまで${jaMove(moveName)}しか出せない）`);
  if (active(s, side) === atk && PIVOT.has(id) && !atk.fainted && s.sides[side].team.some((m, i) => !m.fainted && i !== s.sides[side].active)) flags.pivot[side] = true;
}
const hasSecondary = id => !!(chanceOf(id).sec?.length || FOE_AFTER[id] || INFLICT_HIT[id] || (SELF_AFTER[id] && Object.values(SELF_AFTER[id]).every(v => v > 0)));
// あばれる系：2〜3ターン同じ技を出し続け、終わるとこんらん
function tickRampage(s, side, atk, was) {
  if (!RAMPAGE.has(toID(atk.lastMove || '')) || atk.rampage <= 0) return;
  if (was || true) { atk.rampage--; if (atk.rampage === 0) confuse(s, side, atk); }
}
function endRampage(s, side, atk) { if (atk.rampage > 0) { atk.rampage = 0; } }
function confuse(s, side, mon) { if (mon.fainted || curAbility(mon) === 'Own Tempo') return; mon.confused = RNG ? 2 + Math.floor(rnd() * 4) : 2; s.log.push(`  ${monName(s, side, mon)}はつかれはててこんらんした`); }
const isGrounded = mon => !curTypes(mon).includes('Flying') && curAbility(mon) !== 'Levitate' && !(curItem(mon) === 'Air Balloon' && !mon.itemGone);
function typeEff(type, mon) { const t = gen.types.get(toID(type)); if (!t) return 1; let m = 1; for (const x of curTypes(mon)) m *= t.effectiveness[x] ?? 1; return m; }
function statusMove(s, side, atk, def, id, mv, flags) {
  const sd = s.sides[side], fsd = s.sides[other(side)];
  const blocked = () => flags.protect[other(side)] && !['stealthrock', 'spikes', 'toxicspikes'].includes(id);
  if (id === 'tidyup') { for (const x of ['me', 'opp']) { const d = s.sides[x]; d.sr = false; d.spikes = 0; d.tspikes = 0; } }
  if (SETUP[id]) {
    if (id === 'bellydrum') { if (atk.hp <= atk.maxHP / 2) { s.log.push('  しかしHPが足りない'); return; } hurt(s, side, atk, Math.floor(atk.maxHP / 2), 'はらだいこ'); }
    applyBoosts(s, side, atk, SETUP[id]); return;
  }
  if (RECOVER.has(id)) {
    let frac = 0.5;
    if (['moonlight', 'morningsun', 'synthesis'].includes(id)) frac = s.field.weather === 'Sun' ? 2 / 3 : s.field.weather ? 0.25 : 0.5;
    if (id === 'shoreup' && s.field.weather === 'Sand') frac = 2 / 3;
    if (atk.hp >= atk.maxHP) { s.log.push('  しかしHPが満タンで回復しなかった'); return; }
    if (id === 'roost' && curTypes(atk).includes('Flying')) atk.roosted = true; // はねやすめ：そのターンはひこうタイプが消える
    heal(s, side, atk, Math.floor(atk.maxHP * frac), jaMove(mv.name)); return;
  }
  const bounce = !def.fainted && curAbility(def) === 'Magic Bounce' && !moveIgnoresAbility(atk) && (INFLICT[id] || FOE_STATUS_DROP[id] || ['stealthrock', 'spikes', 'taunt', 'encore'].includes(id));
  if (bounce) {
    s.log.push(`  ${monName(s, other(side), def)}のマジックミラーではね返された！`);
    if (id === 'stealthrock') { sd.sr = true; s.log.push('  こちら側の場にステルスロック'.replace('こちら', sideJa(side))); return; }
    if (id === 'spikes') { sd.spikes = Math.min(3, sd.spikes + 1); return; }
    if (INFLICT[id]) { if (canInflict(atk, INFLICT[id], id)) setStatus(s, side, atk, INFLICT[id]); else s.log.push('  しかし効かなかった'); return; }
    if (FOE_STATUS_DROP[id]) { applyBoosts(s, side, atk, FOE_STATUS_DROP[id], 'foe'); return; }
    s.log.push('  （効果は計算外）'); return;
  }
  if (id === 'stealthrock') { if (fsd.sr) { s.log.push('  しかし失敗した（もう設置されている）'); return; } fsd.sr = true; s.log.push('  相手の場にステルスロック'.replace('相手', sideJa(other(side)))); return; }
  if (id === 'spikes') { if (fsd.spikes >= 3) { s.log.push('  しかし失敗した（もう3層ある）'); return; } fsd.spikes++; s.log.push(`  ${sideJa(other(side))}の場にまきびし（${fsd.spikes}層）`); return; }
  if (id === 'toxicspikes') { if ((fsd.tspikes || 0) >= 2) { s.log.push('  しかし失敗した（もう2層ある）'); return; } fsd.tspikes = (fsd.tspikes || 0) + 1; s.log.push(`  ${sideJa(other(side))}の場にどくびし（${fsd.tspikes}層）`); return; }
  if (id === 'haze') { for (const m of [atk, def]) if (m && !m.fainted) m.boosts = zeroBoosts(); s.log.push('  全員の能力変化が元に戻った'); return; }
  if (['reflect', 'lightscreen', 'auroraveil', 'tailwind'].includes(id) && sd[id] > 0) { s.log.push(`  しかし失敗した（${jaMove(mv.name)}はまだ残り${sd[id]}ターン続いている）`); return; }
  if (id === 'defog') {
    const gone = SCREEN_KEYS.filter(k => fsd[k] > 0).map(k => SCREEN_JA[k]); SCREEN_KEYS.forEach(k => { fsd[k] = 0; });
    const hz = ['me', 'opp'].some(x => s.sides[x].sr || s.sides[x].spikes || s.sides[x].tspikes); ['me', 'opp'].forEach(x => { s.sides[x].sr = false; s.sides[x].spikes = 0; s.sides[x].tspikes = 0; });
    s.log.push(`  ${[gone.length ? `${side === 'me' ? '相手' : 'こちら'}の${gone.join('・')}が消えた` : '', hz ? 'お互いの場のステルスロック・まきびし・どくびしが消えた' : ''].filter(Boolean).join('／') || '（消すものがなかった）'}`); return;
  }
  if (['reflect', 'lightscreen'].includes(id)) { sd[id] = curItem(atk) === 'Light Clay' ? 8 : 5; s.log.push(`  ${jaMove(mv.name)}を張った`); return; }
  if (id === 'auroraveil') { if (s.field.weather !== 'Snow') { s.log.push('  しかし雪でないので失敗'); return; } sd.auroraveil = curItem(atk) === 'Light Clay' ? 8 : 5; s.log.push('  オーロラベールを張った'); return; }
  if (id === 'tailwind') { sd.tailwind = 4; s.log.push('  おいかぜが吹いた（4ターン）'); return; }
  if (id === 'trickroom') { s.field.trickRoom = s.field.trickRoom ? 0 : 5; s.log.push(s.field.trickRoom ? '  トリックルーム（5ターン）' : '  トリックルームが解除された'); return; }
  if (WEATHER_MOVE[id] && s.field.weather === WEATHER_MOVE[id] && id !== 'chillyreception') { s.log.push('  しかし失敗した（もうその天気）'); return; }
  if (TERRAIN_MOVE[id] && s.field.terrain === TERRAIN_MOVE[id]) { s.log.push('  しかし失敗した（もうそのフィールド）'); return; }
  if (WEATHER_MOVE[id]) { const w = WEATHER_MOVE[id]; s.field.weather = w; s.field.weatherT = curItem(atk) === WEATHER_ROCK[w] ? 8 : 5; s.log.push(`  天気が${WEATHER_JA[w]}になった`); if (id === 'chillyreception') flags.pivot[side] = true; return; }
  if (TERRAIN_MOVE[id]) { const t = TERRAIN_MOVE[id]; s.field.terrain = t; s.field.terrainT = curItem(atk) === 'Terrain Extender' ? 8 : 5; s.log.push(`  ${TERRAIN_JA[t]}になった`); return; }
  // 自分にかかる技
  if (id === 'substitute') { if (atk.sub > 0 || atk.hp <= Math.floor(atk.maxHP / 4)) { s.log.push('  しかしうまくきまらなかった'); return; } const c = Math.floor(atk.maxHP / 4); atk.hp -= c; atk.sub = c; s.log.push(`  みがわりを出した（HP${c}消費 → ${atk.hp}/${atk.maxHP}）`); return; }
  if (id === 'rest') { if (atk.hp === atk.maxHP) { s.log.push('  しかしHPが満タン'); return; } atk.hp = atk.maxHP; atk.status = 'slp'; atk.sleep = 2; atk.toxN = 0; s.log.push(`  HPが全回復して眠った（2ターン動けない）`); return; }
  if (id === 'wish') { if (sd.wish) { s.log.push('  しかしうまくきまらなかった（ねがいごと待ち）'); return; } sd.wish = { t: 2, amt: Math.floor(atk.maxHP / 2) }; s.log.push('  ねがいごとをした（次のターンの終わりに回復）'); return; }
  if (id === 'endure') { flags.endure[side] = true; s.log.push('  こらえる体勢に入った'); return; }
  if (id === 'destinybond' && atk.prevMove === 'Destiny Bond') { s.log.push('  しかし失敗した（連続では使えない）'); return; }
  if (id === 'destinybond') { flags.dbond[side] = true; atk.dbond = true; s.log.push('  相手をみちづれにしようとしている（次に自分が動くまで）'); return; }
  if (id === 'batonpass') { if (sd.team.some((m, i) => !m.fainted && i !== sd.active)) { sd.passBoosts = true; flags.pivot[side] = true; } else s.log.push('  しかし控えがいない'); return; }
  if (id === 'revivalblessing') { const k = sd.team.findIndex(m => m.fainted); if (k < 0) { s.log.push('  しかしうまくきまらなかった'); return; } const m = sd.team[k]; m.fainted = false; m.hp = Math.floor(m.maxHP / 2); s.log.push(`  ${jaSpecies(curSpecies(m))}がHP半分で復活した`); return; }
  if (id === 'perishsong') { for (const [x, m] of [[side, atk], [other(side), def]]) if (!m.fainted && !m.perish && curAbility(m) !== 'Soundproof') m.perish = 4; s.log.push('  ほろびのうた（3ターン後に場の両者がたおれる）'); return; }
  if (def.fainted) { s.log.push('  しかし相手がいない'); return; }
  if (blocked()) { s.log.push(`  ${monName(s, other(side), def)}はまもった`); return; }
  const subBlocks = def.sub > 0 && curAbility(atk) !== 'Infiltrator' && !mv.flags?.sound;
  if (id === 'yawn') { if (subBlocks || def.yawn || !canInflict(def, 'slp', id)) { s.log.push('  しかしうまくきまらなかった'); return; } def.yawn = 2; s.log.push(`  ${monName(s, other(side), def)}はねむけをさそわれた（次のターンの終わりに眠る）`); return; }
  if (id === 'disable') { if (!def.lastMove || def.disabled) { s.log.push('  しかしうまくきまらなかった'); return; } def.disabled = { move: def.lastMove, t: 4 }; s.log.push(`  ${monName(s, other(side), def)}の${jaMove(def.lastMove)}をかなしばりにした`); return; }
  if (id === 'taunt') { if (curAbility(def) === 'Oblivious' || def.taunt > 0) { s.log.push('  しかし効かなかった'); return; } def.taunt = flags.acted?.[other(side)] ? 4 : 3; s.log.push(`  ${monName(s, other(side), def)}はちょうはつに乗った（3ターン変化技が出せない）`); return; }
  if (id === 'encore') { if (!def.lastMove) { s.log.push('  しかしうまくきまらなかった'); return; } def.encore = 3; s.log.push(`  ${monName(s, other(side), def)}はアンコールを受けた（3ターン${jaMove(def.lastMove)}しか出せない）`); return; }
  if (id === 'leechseed') { if (subBlocks || curTypes(def).includes('Grass') || def.seeded) { s.log.push('  しかし効かなかった'); return; } def.seeded = true; s.log.push(`  ${monName(s, other(side), def)}にやどりぎのタネを植えつけた`); return; }
  if (id === 'painsplit') { if (subBlocks) { s.log.push('  しかし効かなかった'); return; } const avg = Math.floor((atk.hp + def.hp) / 2); atk.hp = Math.min(atk.maxHP, avg); def.hp = Math.min(def.maxHP, avg); s.log.push(`  おたがいのHPを分け合った（こちら側${atk.hp}/${atk.maxHP}・相手側${def.hp}/${def.maxHP}）`.replace('こちら側', sideJa(side) + '側').replace('相手側', sideJa(other(side)) + '側')); return; }
  if (id === 'trick' || id === 'switcheroo') {
    const ia = curItem(atk), ib = curItem(def);
    if (subBlocks || (!ia && !ib) || C.MEGA_STONES[ia] || C.MEGA_STONES[ib]) { s.log.push('  しかしうまくきまらなかった'); return; }
    atk.set = { ...atk.set, item: ib }; def.set = { ...def.set, item: ia }; atk.itemGone = !ib; def.itemGone = !ia;
    s.log.push(`  持ち物を入れ替えた（${sideJa(side)}：${jaItem(ib)}／${sideJa(other(side))}：${jaItem(ia)}）`); return;
  }
  if (id === 'whirlwind' || id === 'roar') {
    const fs = s.sides[other(side)]; const k = fs.team.findIndex((m, i) => !m.fainted && i !== fs.active);
    if (k < 0) { s.log.push('  しかし控えがいない'); return; }
    s.log.push('  （強制交代：控えの先頭を出す想定）'); doSwitch(s, other(side), k); return;
  }
  if (id === 'memento') { applyBoosts(s, other(side), def, { atk: -2, spa: -2 }, 'foe'); atk.hp = 0; checkFaint(s, side, atk); return; }
  if (subBlocks && (INFLICT[id] || FOE_STATUS_DROP[id])) { s.log.push('  みがわりに防がれた'); return; }
  if (INFLICT[id]) {
    const st = INFLICT[id];
    if (s.field.terrain === 'Misty' && isGrounded(def)) { s.log.push('  ミストフィールドで防がれた'); return; }
    if (s.field.terrain === 'Electric' && st === 'slp' && isGrounded(def)) { s.log.push('  エレキフィールドで防がれた'); return; }
    if (canInflict(def, st, id)) setStatus(s, other(side), def, st); else s.log.push('  しかし効かなかった');
    return;
  }
  if (FOE_STATUS_DROP[id]) {
    const before = JSON.stringify(def.boosts); applyBoosts(s, other(side), def, FOE_STATUS_DROP[id], 'foe');
    // すてゼリフ：能力がひとつも下がらなかったら交代しない
    if (id === 'partingshot') { if (JSON.stringify(def.boosts) !== before || curAbility(def) === 'Mirror Armor') flags.pivot[side] = true; else s.log.push('  しかし能力が下がらなかったので交代しない'); }
    return;
  }
  if (PIVOT.has(id)) { flags.pivot[side] = true; return; }
  s.log.push('  （この技の効果はシミュレーション対象外）');
}

function endOfTurn(s) {
  const order = ['me', 'opp'].sort((a, b) => { const x = active(s, a), y = active(s, b); return (y && !y.fainted ? speedOf(s, b, y) : 0) - (x && !x.fainted ? speedOf(s, a, x) : 0); });
  // ねがいごと：場のポケモンがひんしでもカウントは進む
  for (const side of order) { const sd = s.sides[side]; if (sd.wish && --sd.wish.t === 0) { const m = active(s, side); if (m && !m.fainted) heal(s, side, m, sd.wish.amt, 'ねがいごと'); sd.wish = null; } }
  for (const side of order) {
    const mon = active(s, side); if (!mon || mon.fainted || mon.exiting) continue;
    const w = s.field.weather, ab = curAbility(mon), t = curTypes(mon);
    if (w === 'Sand' && !t.some(x => ['Rock', 'Ground', 'Steel'].includes(x)) && !['Overcoat', 'Sand Veil', 'Sand Rush', 'Sand Force'].includes(ab) && curItem(mon) !== 'Safety Goggles') hurt(s, side, mon, Math.floor(mon.maxHP / 16), 'すなあらし');
    const grounded = !t.includes('Flying') && ab !== 'Levitate' && curItem(mon) !== 'Air Balloon';
    if (s.field.terrain === 'Grassy' && grounded) heal(s, side, mon, Math.floor(mon.maxHP / 16), 'グラスフィールド');
    if (curItem(mon) === 'Leftovers') heal(s, side, mon, Math.floor(mon.maxHP / 16), 'たべのこし');
    if (curItem(mon) === 'Black Sludge') { if (t.includes('Poison')) heal(s, side, mon, Math.floor(mon.maxHP / 16), 'くろいヘドロ'); else hurt(s, side, mon, Math.floor(mon.maxHP / 8), 'くろいヘドロ'); }
    if (ab === 'Poison Heal' && (mon.status === 'psn' || mon.status === 'tox')) heal(s, side, mon, Math.floor(mon.maxHP / 8), 'ポイズンヒール');
    else if (mon.status === 'psn') hurt(s, side, mon, Math.floor(mon.maxHP / 8), 'どく');
    else if (mon.status === 'tox') { hurt(s, side, mon, Math.floor(mon.maxHP * mon.toxN / 16), 'もうどく'); mon.toxN = Math.min(15, mon.toxN + 1); }
    if (mon.status === 'brn') hurt(s, side, mon, Math.floor(mon.maxHP / 16), 'やけど');
    if (!mon.fainted && !mon.status && curItem(mon) === 'Toxic Orb' && canInflict(mon, 'tox')) setStatus(s, side, mon, 'tox');
    if (!mon.fainted && !mon.status && curItem(mon) === 'Flame Orb' && canInflict(mon, 'brn')) setStatus(s, side, mon, 'brn');
    if (!mon.fainted && ab === 'Speed Boost' && mon.enteredTurn !== s.turn) applyBoosts(s, side, mon, { spe: 1 });
    if (!mon.fainted && mon.seeded) { const foeMon = active(s, other(side)); const d = Math.min(mon.hp, Math.floor(mon.maxHP / 8)); hurt(s, side, mon, d, 'やどりぎのタネ'); if (foeMon && !foeMon.fainted) heal(s, other(side), foeMon, d, 'やどりぎのタネ'); }
    if (mon.disabled && --mon.disabled.t <= 0) mon.disabled = null;
    if (!mon.fainted && mon.yawn) { if (--mon.yawn === 0 && canInflict(mon, 'slp', 'yawn')) setStatus(s, side, mon, 'slp'); }
    if (!mon.fainted && mon.perish) { mon.perish--; s.log.push(`  ${monName(s, side, mon)}のほろびのカウント ${mon.perish}`); if (mon.perish === 0) { mon.hp = 0; checkFaint(s, side, mon); } }
    if (mon.taunt > 0) mon.taunt--;
    if (mon.encore > 0) mon.encore--;
  }
  for (const side of order) for (const k of ['reflect', 'lightscreen', 'auroraveil', 'tailwind']) if (s.sides[side][k] > 0 && --s.sides[side][k] === 0) s.log.push(`${side === 'me' ? 'こちら' : '相手'}の${SCREEN_JA[k]}が消えた`);
  for (const x of ['me', 'opp']) for (const m of s.sides[x].team) if (m.roosted) m.roosted = false;
  if (s.field.trickRoom > 0 && --s.field.trickRoom === 0) s.log.push('トリックルームが解除された');
  if (s.field.weatherT > 0 && --s.field.weatherT === 0) { s.log.push(`天気（${WEATHER_JA[s.field.weather]}）がおさまった`); s.field.weather = ''; }
  if (s.field.terrainT > 0 && --s.field.terrainT === 0) { s.log.push(`${TERRAIN_JA[s.field.terrain]}が消えた`); s.field.terrain = ''; }
}
function alive(s, side) { return s.sides[side].team.filter(m => !m.fainted).length; }
function settle(s) {
  const meOut = alive(s, 'me') === 0, oppOut = alive(s, 'opp') === 0;
  if (meOut || oppOut) s.over = meOut && oppOut ? 'draw' : meOut ? 'opp' : 'me';
  if (s.over) { s.pending = null; s.log.push({ me: '★ こちらの勝ち！', opp: '★ 相手の勝ち…', draw: '★ 同時ひんしで引き分け（実戦では最後に倒れた側の判定あり・未再現）' }[s.over]); return; }
  const need = {};
  for (const side of ['me', 'opp']) if (active(s, side).fainted) need[side] = 'faint';
  const hasBench = side => s.sides[side].team.some((m, i) => !m.fainted && i !== s.sides[side].active);
  if (s.pivotNeed) for (const side of Object.keys(s.pivotNeed)) if (!need[side] && hasBench(side)) need[side] = 'pivot';
  if (s.exitNeed) for (const side of Object.keys(s.exitNeed)) if (!need[side] && hasBench(side)) { need[side] = 'exit'; s.log.push(`（${sideJa(side)}は${jaAbility(curAbility(active(s, side)))}で交代：次の手順で交代先を選択）`); }
  delete s.pivotNeed; delete s.exitNeed;
  for (const side of ['me', 'opp']) if (need[side] !== 'exit' && active(s, side)) delete active(s, side).exiting;
  s.pending = Object.keys(need).length ? need : null;
}

function order(s, acts) {
  const movers = ['me', 'opp'].filter(x => acts[x]?.type === 'move');
  const info = {};
  for (const x of movers) {
    const mon = active(s, x);
    let pr = priorityOf(s, x, mon, acts[x].move);
    if (PROTECT.has(toID(acts[x].move)) || toID(acts[x].move) === 'endure') pr = 4;
    info[x] = { pr, spe: speedOf(s, x, mon) };
  }
  movers.sort((a, b) => {
    if (info[a].pr !== info[b].pr) return info[b].pr - info[a].pr;
    if (info[a].spe !== info[b].spe) return s.field.trickRoom ? info[a].spe - info[b].spe : info[b].spe - info[a].spe;
    return RNG ? (rnd() < 0.5 ? -1 : 1) : 0; // 同速：決め打ちではこちら先攻（勝率計算では50%）
  });
  return { movers, info };
}

// 交代技の交代先を指定していないとき：残りHPの割合が一番高い控え
function pivotDefault(s, side, bench) {
  const T = s.sides[side].team;
  return bench.reduce((a, b) => (T[b].hp / T[b].maxHP > T[a].hp / T[a].maxHP ? b : a), bench[0]);
}
// ききかいひ・にげごし：技の途中で発動したら、その技が終わった直後にその場で交代（交代先は事前に指定、なければ残りHP割合が一番高い控え）
// ターン終了時のダメージで発動した場合は、ターン後に交代先を選ぶ（ひんしの交代と同じ）
function processExits(s, acts, flags) {
  for (let n = 0; n < 4 && s.exitNeed; n++) {
    const ex = s.exitNeed; delete s.exitNeed;
    for (const side of Object.keys(ex)) {
      const sd = s.sides[side], cur = active(s, side);
      if (!cur || cur.fainted || !cur.exiting) continue;
      const bench = sd.team.map((m, k) => (!m.fainted && k !== sd.active) ? k : -1).filter(k => k >= 0);
      if (!bench.length) { delete cur.exiting; continue; }
      const want = acts[side]?.exitTo, to = bench.includes(want) ? want : pivotDefault(s, side, bench);
      doSwitch(s, side, to); flags.exited = { ...(flags.exited || {}), [side]: true };
    }
  }
}
const SCREEN_KEYS = ['reflect', 'lightscreen', 'auroraveil'];
const SCREEN_JA = { reflect: 'リフレクター', lightscreen: 'ひかりのかべ', auroraveil: 'オーロラベール', tailwind: 'おいかぜ' };
const SCREEN_BREAK = new Set(['brickbreak', 'psychicfangs', 'ragingbull']);
// ダメージを「受けたあとの残りHP」で見せるバー（濃い色＝最低でも残る分、薄い色＝乱数しだいで残る分、灰色＝削られる分）
function hpLeftHTML(curHP, maxHP, minD, maxD, midD) {
  const pc = x => Math.max(0, Math.min(100, x / maxHP * 100)), r1 = x => Math.round(x * 10) / 10;
  const remHi = pc(curHP - minD), remLo = pc(curHP - maxD), remMid = midD == null ? null : pc(curHP - midD);
  const ref = remMid ?? (remLo + remHi) / 2, col = ref > 50 ? 'var(--hp-hi)' : ref > 20 ? 'var(--hp-mid)' : 'var(--hp-lo)';
  if (maxD <= 0) return '<div class="small muted">効果なし</div>';
  const txt = remHi <= 0 ? '<b class="ko">倒せる</b>' : remLo <= 0 ? `残り <b>0〜${r1(remHi)}%</b> <span class="ko">乱数で倒せる</span>`
    : `残り <b>${remMid != null ? r1(remMid) + '%' : `${r1(remLo)}〜${r1(remHi)}%`}</b>${remMid != null && r1(remLo) !== r1(remHi) ? `<span class="nw">（${r1(remLo)}〜${r1(remHi)}%）</span>` : ''}`;
  return `<div class="hpleft"><i style="width:${remLo}%;background:${col}"></i><i style="width:${remHi - remLo}%;background:${col};opacity:.4"></i></div>
    <div class="small">${txt}</div><div class="small muted dmgline">ダメージ ${r1(minD / maxHP * 100) === r1(maxD / maxHP * 100) ? r1(maxD / maxHP * 100) : `${r1(minD / maxHP * 100)}〜${r1(maxD / maxHP * 100)}`}%</div>`;
}
// 相手がその技を打つ確率（推定）＝「その技を持っている確率（採用率）」×「持っていたら選ぶ度合い（判断のスコア）」を合計100%にならしたもの
function useProb(opts) {
  const w = opts.map(o => ((o.pct ?? 2) / 100) * Math.exp(Math.min(o.score, 140) / 20));
  const sum = w.reduce((a, b) => a + b, 0) || 1;
  return Object.fromEntries(opts.map((o, k) => [o.name, w[k] / sum]));
}
// 場に出た最初のターンしか成功しない技（ねこだまし・であいがしら）
const FIRST_TURN_ONLY = new Set(['fakeout', 'firstimpression']);
const isPivotMove = n => PIVOT.has(toID(n || '')) || toID(n || '') === 'batonpass';
function resolve1(prev, acts) {
  const s = clone(prev); s.log = [];
  // PP消費の記録（チャンピオンズの規則。シミュ・最善手読みの両方で共通）
  s.ppUsed = clone(prev.ppUsed || { me: {}, opp: {} });
  acts = { ...acts };
  const ppOut = [];
  if (!prev.pending) for (const side of ['me', 'opp']) {
    const a = acts[side]; if (a?.type !== 'move' || !a.move) continue;
    const idx = prev.sides[side].active, u = s.ppUsed[side][idx] || (s.ppUsed[side][idx] = {});
    const pm = prev.sides[side].team[idx]; if (pm && (pm.recharge || pm.charging || pm.rampage > 0)) continue; // 反動・ため・あばれる中はPPを使わない
    if ((u[a.move] || 0) >= movePP(a.move)) { ppOut.push(`（${sideJa(side)}の${jaMove(a.move)}はPP切れ → わるあがき）`); acts[side] = { ...a, move: 'Struggle' }; continue; }
    const foeM = prev.sides[other(side)].team[prev.sides[other(side)].active];
    u[a.move] = (u[a.move] || 0) + (foeM && !foeM.fainted && curAbility(foeM) === 'Pressure' ? 2 : 1); // プレッシャー：PPを2使う
  }
  if (prev.pending) {
    const sw = Object.keys(prev.pending); for (const side of sw) doSwitch(s, side, acts[side].to, false); entryBoth(s, sw);
    s.label = `${prev.turn}ターン目のあと 交代`; s.pending = null; settle(s); return s;
  }
  s.turn = prev.turn + 1; s.label = `${s.turn}ターン目`;
  s.log.push(`―― ${s.turn}ターン目 ――`);
  s.log.push(...ppOut);
  const flags = { protect: {}, flinch: {}, pivot: {}, firstTurn: {}, endure: {}, dbond: {}, acted: {}, took: {}, foeAttacking: false };
  for (const side of ['me', 'opp']) flags.firstTurn[side] = !s.sides[side].stayed;
  // 交代が先（両方交代なら、出し終わってから素早さ順に登場時の効果）
  { const sw = ['me', 'opp'].filter(x => acts[x].type === 'switch'); for (const x of sw) doSwitch(s, x, acts[x].to, sw.length < 2); if (sw.length === 2) entryBoth(s, sw); }
  // 固定された技（こだわり・あばれる・溜め技の2ターン目）は、その技として順番を決める
  for (const side of ['me', 'opp']) if (acts[side].type === 'move') { const f = forcedMove(active(s, side)); if (f) acts[side] = { ...acts[side], move: f }; }
  // メガシンカ（素早さは進化後で判定）
  for (const side of ['me', 'opp']) if (acts[side].type === 'move' && acts[side].mega && canMega(s, side)) doMega(s, side);
  const { movers, info } = order(s, acts);
  const startActive = { me: s.sides.me.active, opp: s.sides.opp.active };
  if (!RNG && movers.length === 2 && info.me.pr === info.opp.pr && info.me.spe === info.opp.spe) s.log.push('（同速：こちら先攻として計算。実際は50%）');
  movers.forEach((side, i) => {
    if (flags.exited?.[side]) return; // ききかいひで交代済み：出てきたポケモンはこのターン行動しない
    if (s.sides[side].active !== startActive[side]) return; // ふきとばし等で入れ替えられた：出てきたポケモンは行動しない
    const foeAct = acts[other(side)];
    flags.foeAttacking = i === 0 && foeAct.type === 'move' && new C.Move(gen, foeAct.move).category !== 'Status';
    runMove(s, side, acts[side].move, flags);
    // とんぼがえり・すてゼリフ等：技の直後にその場で交代（後から動く相手の技は、出てきたポケモンが受ける）
    if (flags.pivot[side]) {
      delete flags.pivot[side];
      const sd = s.sides[side], cur = active(s, side);
      const bench = sd.team.map((m, k) => (!m.fainted && k !== sd.active) ? k : -1).filter(k => k >= 0);
      if (!cur.fainted && !cur.exiting && bench.length) {
        const want = acts[side].pivotTo, to = bench.includes(want) ? want : pivotDefault(s, side, bench);
        doSwitch(s, side, to); flags.pivoted = { ...(flags.pivoted || {}), [side]: true };
      }
    }
    processExits(s, acts, flags);
  });
  endOfTurn(s);
  // 相手が失敗した技（ふいうちの空振り等）を3ターン覚えておく（決め打ちモードの相手は、しばらく同じ失敗をしない）
  { const of = {}; for (const [k, v] of Object.entries(prev.oppFail || {})) if (v > 1) of[k] = v - 1;
    const L = s.log.filter(l => typeof l === 'string'); L.forEach((l, i) => { const m = l.match(/^相手の.+?の(.+)！$/); if (m && /^\s+しかし(うまくきまらなかった|失敗|効かなかった)/.test(L[i + 1] || '')) of[m[1]] = 3; });
    if (s.sides.opp.active !== prev.sides.opp.active) for (const k in of) delete of[k]; // 交代したら忘れる（別のポケモンには関係ない）
    if (Object.keys(of).length) s.oppFail = of; else delete s.oppFail; }
  { const st = progressKey(s) === progressKey(prev) ? (prev.stall || 0) + 1 : 0; if (st) s.stall = st; else delete s.stall; }
  for (const side of ['me', 'opp']) s.sides[side].stayed = acts[side].type === 'move' && !flags.pivoted?.[side] && !flags.exited?.[side] && s.sides[side].active === startActive[side];
  // （交代技はその場で処理済み。ここに残るのは控えがいない等で交代しなかったもの）
  const piv = [];
  if (piv.length) { s.pivotNeed = {}; for (const x of piv) { s.pivotNeed[x] = true; s.log.push(`（${sideJa(x)}は交代技：次の手順で交代先を選択。※本来は技の直後に交代）`); } }
  settle(s);
  return s;
}

// ---------------------------------------------------------------- 推奨（相手AI・こちらの候補）
// 守る側が、この技より先に壁（リフレクター・ひかりのかべ・オーロラベール）を張れるか。張れるならその技名
function screenMoveFor(s, dside, def, mv) {
  const sd = s.sides[dside], cat = mv?.category;
  const want = cat === 'Physical' ? ['Reflect', 'Aurora Veil'] : cat === 'Special' ? ['Light Screen', 'Aurora Veil'] : [];
  return want.find(w => def.set.moves.includes(w) && !(sd[toID(w)] > 0) && (w !== 'Aurora Veil' || s.field.weather === 'Snow')) || null;
}
function wallOrder(s, side, atk, def, n, mv) {
  const w = screenMoveFor(s, other(side), def, mv); if (!w) return null;
  const pa = priorityOf(s, side, atk, n), pd = priorityOf(s, other(side), def, w);
  const defFaster = speedOf(s, other(side), def) > speedOf(s, side, atk) !== !!s.field.trickRoom;
  return { w, first: pd > pa || (pd === pa && defFaster) };
}
const screenFirst = (...a) => { const o = wallOrder(...a); return o?.first ? o.w : null; };
const beatsScreen = (...a) => { const o = wallOrder(...a); return !!o && !o.first; };
function moveOptions(s, side, override = null) {
  const atk = active(s, side), def = active(s, other(side));
  const usage = usageById[toID(atk.set.species)];
  const pctOf = n => usage?.moves.find(m => m.name === n)?.pct ?? null;
  let names = override || atk.set.moves.filter(Boolean);
  { const lock = forcedMove(atk); if (lock) names = [lock]; }
  if (!names.length) names = ['Struggle'];
  const threat = maxThreat(s, other(side), def, atk); // 相手からの最大被ダメ割合
  const iAmFaster = speedOf(s, side, atk) > speedOf(s, other(side), def) !== !!s.field.trickRoom;
  return names.map(n => {
    const info = damageInfo(s, side, atk, def, n);
    const mv = info?.move || new C.Move(gen, n);
    const id = toID(n);
    let score = 0, why = '';
    if (!info) { why = '計算不可'; }
    else if (!info.status) {
      let frac = def.hp ? info.value / def.hp : 0;
      // 相手が先に壁（いたずらごころのリフレクター等）を張れるなら、張られた後のダメージも半々で見込む。
      // 壁より先に動ける技（であいがしら等）はこの割引なし＝「張られる前に削る」択が選ばれやすくなる
      const wall = screenFirst(s, side, atk, def, n, mv);
      if (wall) frac *= 0.75;
      score = Math.min(frac, 1) * 100;
      why = frac >= 1 ? '倒せる' : '';
      if (frac >= 1) {
        const koProb = info.rolls.filter(r => r >= def.hp).length / info.rolls.length; // 乱数込みで倒せる確率
        score = 100 + 20 * koProb + (priorityOf(s, side, atk, n) > 0 && !iAmFaster ? 15 : 0);
        why = koProb === 1 ? '確実に倒せる' : `倒せる（乱数${Math.round(koProb * 100)}%）`;
        if (!iAmFaster && priorityOf(s, side, atk, n) > 0) why = '先制技で倒せる';
      }
      if (wall) why = why || `${jaMove(wall)}を先に張られるかも`;
      else if (frac > 0 && beatsScreen(s, side, atk, def, n, mv)) why = why || '壁より先に打てる';
      if (FIRST_TURN_ONLY.has(id) && s.sides[side].stayed) { score = 0; why = '初ターン以外は失敗'; }
      if (PIVOT.has(id) && threat >= 0.5) { score += 15; why += '・不利なので引き'; }
      if (SELF_AFTER[id] && Object.values(SELF_AFTER[id]).some(v => v < 0)) score -= 3;
    } else {
      const physFoe = (() => { try { const st = calcMon(s, other(side), def).stats; return st.atk >= st.spa; } catch { return true; } })();
      if (SETUP[id]) {
        const up = Object.entries(SETUP[id]).filter(([, v]) => v > 0).map(([k]) => k);
        const useful = up.filter(k => atk.boosts[k] < 6 && (k === 'def' ? physFoe : k === 'spd' ? !physFoe : true));
        score = !useful.length ? 0 : threat < 0.4 ? 70 : threat < 0.7 ? 35 : 5;
        why = !useful.length ? (up.every(k => atk.boosts[k] >= 6) ? 'もう上がらない' : '相手に合わない積み技') : threat < 0.4 ? '余裕があるので積み技' : '積み技を使う余裕なし';
      }
      else if (RECOVER.has(id)) { score = atk.hp >= atk.maxHP ? 0 : atk.hp < atk.maxHP * 0.55 && threat < 0.5 ? 75 : 5; why = atk.hp >= atk.maxHP ? 'HP満タン' : '回復'; }
      else if (PROTECT.has(id)) { score = 8; why = '様子見'; }
      else if (id === 'stealthrock' || id === 'spikes' || id === 'toxicspikes') {
        const fs = s.sides[other(side)], full = id === 'stealthrock' ? fs.sr : id === 'spikes' ? fs.spikes >= 3 : (fs.tspikes || 0) >= 2;
        score = full ? 0 : threat >= 1 ? 5 : threat < 0.6 ? 55 : 25; why = full ? 'もう置いてある' : '設置';
      }
      else if (INFLICT[id]) {
        const st = INFLICT[id]; const ok = canInflict(def, st, id);
        score = !ok ? 0 : st === 'slp' ? 80 : st === 'brn' ? (physFoe ? 70 : 30) : st === 'par' ? (!iAmFaster ? 60 : 30) : 45;
        why = ok ? (st === 'brn' && physFoe ? '物理アタッカーにやけど' : '状態異常') : '効かない';
      }
      else if (id === 'trickroom') { score = !iAmFaster && !s.field.trickRoom ? 65 : 5; why = '素早さ逆転'; }
      else if (id === 'tailwind') { score = !iAmFaster && !s.sides[side].tailwind ? 55 : 5; why = '素早さ逆転'; }
      else if (['reflect', 'lightscreen', 'auroraveil'].includes(id)) { const up = s.sides[side][id] > 0 || (id === 'auroraveil' && s.field.weather !== 'Snow'); score = up ? 0 : (id === 'reflect' ? (physFoe ? 45 : 10) : id === 'lightscreen' ? (physFoe ? 10 : 45) : 45); why = up ? (s.sides[side][id] > 0 ? 'もう張ってある' : '雪でないと失敗') : '壁'; }
      else if (WEATHER_MOVE[id] && s.field.weather === WEATHER_MOVE[id]) { score = 0; why = 'もうその天気'; }
      else if (TERRAIN_MOVE[id] && s.field.terrain === TERRAIN_MOVE[id]) { score = 0; why = 'もうそのフィールド'; }
      else if (FOE_STATUS_DROP[id]) { score = 30; why = '能力ダウン'; }
      else if (id === 'yawn') { score = !def.yawn && canInflict(def, 'slp', id) ? 50 : 0; why = 'ねむけ'; }
      else if (id === 'substitute') { score = !atk.sub && threat < 0.25 ? 45 : 5; why = 'みがわり'; }
      else if (id === 'taunt' && def.taunt > 0) { score = 0; why = 'ちょうはつ済み'; }
      else if (id === 'taunt') { score = def.set.moves.some(n => { try { return new C.Move(gen, n).category === 'Status'; } catch { return false; } }) ? 35 : 10; why = '変化技封じ'; }
      else if (id === 'encore') { let st = false; try { st = !!def.lastMove && new C.Move(gen, def.lastMove).category === 'Status'; } catch { } score = st ? 60 : 5; why = st ? '変化技を縛る' : '縛り不要'; }
      else if (id === 'leechseed') { score = !def.seeded && !curTypes(def).includes('Grass') ? 40 : 0; why = '削り＋回復'; }
      else if (id === 'destinybond') { score = threat >= 1 && iAmFaster ? 65 : 5; why = '倒される前に道連れ'; }
      else if (id === 'painsplit') { score = atk.hp / atk.maxHP < def.hp / def.maxHP - 0.2 ? 55 : 5; why = 'HP分け'; }
      else if (id === 'rest') { score = atk.hp < atk.maxHP * 0.5 ? 60 : 0; why = '全回復'; }
      else if (id === 'wish') { score = s.sides[side].wish ? 0 : atk.hp < atk.maxHP * 0.6 ? 45 : 10; why = '次ターン回復'; }
      else if (id === 'whirlwind' || id === 'roar') { const b = Object.values(def.boosts).reduce((x, y) => x + Math.max(0, y), 0); score = b > 0 ? 60 : 10; why = b > 0 ? '積みを流す' : '強制交代'; }
      else if (id === 'batonpass') { const b = Object.values(atk.boosts).reduce((x, y) => x + Math.max(0, y), 0); score = b > 0 ? 50 : 5; why = '能力を引き継ぐ'; }
      else { score = 10; why = '補助'; }
      if (atk.taunt > 0) { score = -1; why = 'ちょうはつ中'; }
    }
    if (atk.encore > 0 && atk.lastMove && toID(atk.lastMove) !== id) { score = -2; why = 'アンコール中'; }
    return { name: n, info, mv, score: Math.round(score), why, pct: pctOf(n) };
  }).sort((a, b) => b.score - a.score || (b.pct ?? 0) - (a.pct ?? 0));
}
// 表示用の技リスト：登録した型（マイパーティ）は登録4技→その他を採用率順／それ以外は採用率順。
// 最後に「覚える技の中で一番ダメージが入る技」がリストに無ければ追加
function displayMoves(s, side) {
  const atk = active(s, side), def = active(s, other(side));
  const usage = usageById[toID(atk.set.species)];
  const usageNames = (usage?.moves || []).map(m => m.name);
  const own = atk.set.moves.filter(Boolean);
  let names, splitAt = -1;
  if (atk.set.fixed) { names = [...own]; splitAt = names.length; for (const n of usageNames) if (!names.includes(n)) names.push(n); }
  else { names = [...usageNames]; for (const n of own) if (!names.includes(n)) names.push(n); }
  const tags = {};
  if (!def.fainted) {
    let best = null, shown = 0;
    for (const n of names) { const r = damageInfo(s, side, atk, def, n); if (r && !r.status) shown = Math.max(shown, r.value); }
    const pool = learnable(curSpecies(atk)) || learnable(atk.set.species) || [];
    for (const n of pool) {
      if (names.includes(n)) continue;
      const mv = gen.moves.get(toID(n)); if (!mv || mv.category === 'Status' || !mv.basePower || ['explosion', 'selfdestruct', 'mistyexplosion', 'finalgambit', 'struggle'].includes(toID(n))) continue;
      const r = damageInfo(s, side, atk, def, n); if (r && !r.status && r.value > (best?.v ?? shown)) best = { n, v: r.value };
    }
    if (best) { names.push(best.n); tags[best.n] = 'データに無い最強技'; }
  }

  if (!names.length) names = ['Struggle'];
  return { names, tags, splitAt };
}
function maxThreat(s, side, atk, def) {
  let m = 0;
  for (const n of atk.set.moves.filter(Boolean)) { const r = damageInfo(s, side, atk, def, n); if (r && def.hp) m = Math.max(m, r.value / def.hp); }
  return m;
}

// ================================================================ 対戦画面
function getBattle() {
  const b = load('battle', null);
  if (!b || !Array.isArray(b.history) || !b.history.length) return null;
  if (!b.history.every(h => h && h.field && typeof h.field === 'object' && ['me', 'opp'].every(x => Number.isInteger(h.sides?.[x]?.active) && h.sides[x].active >= 0 && h.sides[x].active < (h.sides[x].team?.length || 0) && Array.isArray(h.sides?.[x]?.team) && h.sides[x].team.length && h.sides[x].team.every(m => m && m.set && typeof m.set.species === 'string')))) return null; // 形が壊れていたら無かったことにする
  if (!Number.isInteger(b.cur) || b.cur < 0 || b.cur >= b.history.length) b.cur = b.history.length - 1;
  if (!b.plan || typeof b.plan !== 'object') b.plan = {};
  return b;
}
function renderBattle() {
  const app = document.getElementById('app');
  const B = getBattle();
  if (!B) { app.innerHTML = `<div class="panel">まだシミュレーションがありません。<button id="b-setup" class="primary">選出・相手の想定へ</button></div>`; app.querySelector('#b-setup').onclick = () => go('setup'); return; }
  const s = B.history[B.cur];
  const plan = B.plan[B.cur] || (B.plan[B.cur] = defaultPlan(s));
  const me = active(s, 'me'), op = active(s, 'opp');

  const tl = B.history.map((h, i) => `<button data-t="${i}" class="${i === B.cur ? 'cur' : i > B.cur ? 'future' : ''}">${esc(/^\d+ターン目$/.test(h.label) ? h.label + 'のあと' : h.label)}${h.over ? ' 🏁' : ''}</button>`).join('');
  const sp = { me: speedOf(s, 'me', me), opp: speedOf(s, 'opp', op) };
  let firstTxt = '';
  if (!s.pending && !s.over) {
    const acts = actsFromPlan(s, plan);
    const sw = ['me', 'opp'].filter(x => acts[x].type === 'switch');
    const sim = clone(s); for (const x of sw) sim.sides[x].active = acts[x].to;
    for (const x of ['me', 'opp']) if (acts[x].type === 'move' && acts[x].mega && canMega(sim, x)) active(sim, x).mega = true;
    const { movers, info } = order(sim, acts);
    firstTxt = movers.length === 2 ? `<div class="first" style="color:var(--${movers[0] === 'me' ? 'me' : 'opp'})">${sideJa(movers[0])}が先に動く</div>
      <div class="speed">素早さ ${info.me.spe} vs ${info.opp.spe}${['me', 'opp'].some(x => acts[x].type === 'move' && acts[x].mega && canMega(s, x)) ? '（メガ後）' : ''}${info.me.pr || info.opp.pr ? `<br><span class="sp-dot">・</span>優先度 ${info.me.pr} vs ${info.opp.pr}` : ''}${info.me.spe === info.opp.spe && info.me.pr === info.opp.pr ? '<br><span class="sp-dot">・</span>同速（こちら先攻として計算）' : ''}${s.field.trickRoom ? '<br><span class="sp-dot">・</span>トリックルーム中' : ''}</div>`
      : sw.length ? `<div class="speed">交代が先に行われる</div>` : '';
  }
  const toolsOpen = !isMob() || TOOLS_OPEN;
  const tab = s.pending && !s.pending[B_TAB] ? other(B_TAB) : B_TAB;
  const lastEv = s.label && !/前$/.test(s.label) ? turnEvents(s.log) : [];
  app.innerHTML = `
  <details class="b-tools" id="b-tools" ${toolsOpen ? 'open' : ''}><summary>⚙ 計算モード・手動変更・終了 <span class="muted small">（${mode === 'median' ? '中央値' : '不運'}モード）</span></summary>
  <div class="row" style="justify-content:space-between">
    <div class="modes">計算モード：<button data-m="median" class="${mode === 'median' ? 'on' : ''}">中央値モード</button><button data-m="worst" class="${mode === 'worst' ? 'on' : ''}">不運モード</button></div>
    <span><button id="b-setup2" type="button">選出・相手の想定を見る</button> ${s.over ? '' : '<button id="b-end" type="button">■ このシミュを終了</button>'}</span>
  </div>
  ${noteHTML('計算モードと運の扱い', ['中央値モード＝両者とも乱数の真ん中のダメージ', '不運モード＝こちらの攻撃は最低乱数・相手の攻撃は最高乱数（最悪のケース）', ...RANDOM_NOTES])}
  ${s.over ? '' : editorHTML(s)}
  </details>
  <div class="timeline">${tl}</div>
  ${B.cur < B.history.length - 1 ? `<div class="warnbox">過去のターンを表示中。ここから別の行動で確定すると、これより後の${B.history.length - 1 - B.cur}ターン分は置き換わります。</div>` : ''}
  <div class="fieldbar">${fieldText(s)}</div>
  <div class="arena" style="margin-top:8px">
    ${sideHTML(s, 'me')}
    <div class="vs panel ${firstTxt ? '' : 'vs-empty'}">${firstTxt || '<div class="muted">—</div>'}</div>
    ${sideHTML(s, 'opp')}
  </div>
  ${lastEv.length ? `<div class="lastturn"><div class="small muted">${esc(s.label)}に起きたこと</div>${lastEv.map(e => `<div class="ev ev-${evSide(e)}">${esc(e)}</div>`).join('')}</div>` : ''}
  ${s.over ? `<div class="result">${{ me: '🎉 こちらの勝ち', opp: '相手の勝ち', draw: '引き分け' }[s.over]}（${s.turn}ターン）<div style="margin-top:10px"><button class="primary" id="b-new" type="button">新しいシミュへ ▶</button></div></div>` : `
  <div class="b-tabs">${['me', 'opp'].filter(x => !s.pending || s.pending[x]).map(x => `<button type="button" data-tab="${x}" class="${tab === x ? 'on' : ''} ${x}"><span class="small">${x === 'me' ? 'こちらの行動' : '相手の行動（想定）'}</span><b>${esc(planLabel(s, x, plan[x]))}</b></button>`).join('')}</div>
  ${actionsHTML(s, plan, tab)}`}
  ${!s.over ? `<div class="modecards">
    <div class="modecard">
      <div class="mc-title">▶ 自分で進める</div>
      <div class="mc-desc">上の表で選んだ行動（●の行）で${s.pending ? '交代を確定します' : `${s.turn + 1}ターン目を進めます`}。</div>
      <div class="mc-spacer"></div>
      <button class="primary mc-btn" id="b-go">${s.pending ? '交代を確定する' : B.cur < B.history.length - 1 ? `ここから別の行動で進める（後の${B.history.length - 1 - B.cur}ターン分は置き換わります）` : `この選択で${s.turn + 1}ターン目を確定`}</button>
    </div>
    <div class="modecard ai">
      <div class="mc-title">🧠 この局面から自動で決着まで（勝敗予測）</div>
      <div class="mc-desc">上で選んだ行動とは関係なく、ここからお互いが最善手を選び続けたらどうなるかを計算します。</div>
      <label class="mc-opt">相手の動き ${oppModeSelect()}</label>
      <label class="mc-opt">読みの深さ ${depthSelect()}</label>
      <button class="primary mc-btn" id="b-solve" type="button">この局面からの勝敗を予測する</button>
    </div></div><div id="b-solve-out"></div>` : ''}
  <details class="logwrap" ${isMob() ? '' : 'open'}><summary><h3 style="display:inline">ログ（${esc(s.label)}）</h3></summary>
  <div class="log">${esc(s.log.join('\n'))}</div></details>
  ${!s.over ? `<div class="b-dock"><div class="dk-txt">${['me', 'opp'].filter(x => plan[x]).map(x => `<div class="dk-${x}"><span class="small">${x === 'me' ? 'こちら' : '相手'}</span> ${esc(planLabel(s, x, plan[x]))}</div>`).join('')}</div>
    <button class="primary" type="button" id="b-go2">${s.pending ? '交代を確定' : B.cur < B.history.length - 1 ? 'ここから進める' : `${s.turn + 1}ターン目を確定`}</button></div>` : ''}`;
  document.body.classList.toggle('has-dock', !s.over);

  app.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { B.cur = +b.dataset.t; save('battle', B); renderBattle(); });
  app.querySelector('#b-tools').ontoggle = e => { if (isMob()) TOOLS_OPEN = e.target.open; };
  app.querySelectorAll('button[data-tab]').forEach(b => b.onclick = () => { B_TAB = b.dataset.tab; renderBattle(); });
  app.querySelectorAll('[data-extra]').forEach(b => b.onclick = () => { EXTRA_OPEN[b.dataset.extra] = !EXTRA_OPEN[b.dataset.extra]; renderBattle(); });
  { const g2 = app.querySelector('#b-go2'); if (g2) g2.onclick = () => app.querySelector('#b-go')?.click(); }
  app.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { mode = b.dataset.m; localStorage.setItem('pcs:mode2', mode); renderBattle(); });
  app.querySelectorAll('[data-act]').forEach(el => el.onclick = e => {
    if (e.target.tagName === 'INPUT' && e.target.type === 'checkbox') return;
    const [side, kind, val] = el.dataset.act.split('|');
    plan[side] = { ...plan[side], type: kind, [kind === 'move' ? 'move' : 'to']: kind === 'move' ? val : +val };
    save('battle', B); renderBattle();
  });
  app.querySelectorAll('[data-exit]').forEach(sel => sel.onchange = () => { plan[sel.dataset.exit].exitTo = +sel.value; save('battle', B); renderBattle(); });
  app.querySelectorAll('[data-pivot]').forEach(sel => sel.onchange = () => { plan[sel.dataset.pivot].pivotTo = +sel.value; save('battle', B); renderBattle(); });
  app.querySelectorAll('[data-mega]').forEach(cb => cb.onchange = () => { plan[cb.dataset.mega].mega = cb.checked; save('battle', B); renderBattle(); });
  const ed = app.querySelector('#ed');
  if (ed) {
    ed.ontoggle = () => { editorOpen = ed.open; };
    ed.querySelectorAll('[data-e]').forEach(el => el.onchange = async () => {
      if (B.cur < B.history.length - 1 && !await ask(`${B.history[B.cur + 1].label}以降のターンは消えます。この局面を書き換えますか？`)) { renderBattle(); return; }
      applyEdit(s, el.dataset.e, el.type === 'checkbox' ? el.checked : el.value);
      B.history = B.history.slice(0, B.cur + 1);
      for (const k of Object.keys(B.plan)) if (+k >= B.cur) delete B.plan[k];
      save('battle', B); renderBattle();
    });
    const rs = ed.querySelector('#ed-reset');
    if (rs) rs.onclick = () => {
      for (const side of ['me', 'opp']) active(s, side).boosts = zeroBoosts();
      s.log.push('（手動変更：両者のランクを±0に戻した）');
      B.history = B.history.slice(0, B.cur + 1);
      for (const k of Object.keys(B.plan)) if (+k >= B.cur) delete B.plan[k];
      save('battle', B); renderBattle();
    };
  }
  const endBattle = () => { localStorage.removeItem(K('battle')); go('setup'); };
  const be = app.querySelector('#b-end'); if (be) be.onclick = async () => { if (s.over || await ask('このシミュを終了して、選出画面に戻りますか？（選出と相手の想定はそのまま残ります）')) endBattle(); };
  const nb = app.querySelector('#b-new'); if (nb) nb.onclick = endBattle;
  const sb = app.querySelector('#b-solve'); if (sb) sb.onclick = () => { sb.disabled = true; runSolver(app.querySelector('#b-solve-out'), s, B).finally(() => { sb.disabled = false; }); };
  app.querySelector('#b-setup2').onclick = () => go('setup');
  const goBtn = app.querySelector('#b-go');
  if (goBtn) goBtn.onclick = async () => {
    if (goBtn.disabled) return; goBtn.disabled = true; // ダブルクリックで2ターン進まないように
    const next = resolve1(s, actsFromPlan(s, plan));
    // 先のターンがあり、同じ結果になるなら（読み込んだ流れの見返しなど）そのまま1手進むだけ
    const ahead = B.history[B.cur + 1];
    if (ahead && JSON.stringify(ahead.sides) === JSON.stringify(next.sides) && ahead.over === next.over) { B.cur++; B_TAB = 'me'; save('battle', B); renderBattle(); toTop(); return; }
    if (ahead && !await ask(`${ahead.label}以降のターンを置き換えます。よろしいですか？`)) { goBtn.disabled = false; return; }
    B.history = B.history.slice(0, B.cur + 1); B.history.push(next); B.cur++;
    for (const k of Object.keys(B.plan)) if (+k >= B.cur) delete B.plan[k];
    B_TAB = 'me'; save('battle', B); renderBattle(); toTop();
  };
}
// 確定したら画面の一番上（HPと場の状態・結果）に戻す
const toTop = () => window.scrollTo({ top: 0, behavior: 'smooth' });
// ---- 画面内の確認ダイアログ（アプリ内ブラウザでも動くよう confirm() の代わり）
function ask(msg) {
  return new Promise(res => {
    const bg = document.createElement('div'); bg.className = 'ask-bg';
    bg.innerHTML = `<div class="ask"><div class="ask-msg">${esc(msg)}</div><div class="ask-btns"><button type="button" data-a="0">キャンセル</button><button type="button" class="primary" data-a="1">OK</button></div></div>`;
    const done = v => { bg.remove(); document.removeEventListener('keydown', key); res(v); };
    const key = e => { if (e.key === 'Escape') done(false); if (e.key === 'Enter') done(true); };
    bg.onclick = e => { if (e.target === bg) done(false); const a = e.target.dataset?.a; if (a) done(a === '1'); };
    document.addEventListener('keydown', key);
    document.body.appendChild(bg); bg.querySelector('.primary').focus();
  });
}
// ---- 局面の手動変更（天気・フィールド・壁・ランク・HP・状態異常）
let editorOpen = false;
// スマホ表示の状態（設定の開閉・行動タブ・ほかの技の開閉）
const isMob = () => matchMedia('(max-width:700px)').matches;
let TOOLS_OPEN = false, B_TAB = 'me';
const EXTRA_OPEN = { me: false, opp: false };
// 1ターンのログから「起きたこと」を短く抜き出す（勝敗予測の表・直前のターン表示で共通）
function turnEvents(log) {
  let lastMove = '';
  return log.filter(l => typeof l === 'string').map(l => { const m = l.match(/^(こちら|相手)の.+?の(.+)！$/); if (m) { lastMove = m[2]; return null; } return (/^\s+(効果はばつぐんだ！ |効果はいまひとつ… )?(こちら|相手)の.+に\d+ダメージ/.test(l) || /^\s+(効果がない|しかし)/.test(l)) && lastMove ? `${lastMove} → ${l.trim()}` : l; })
    .filter(l => l && /ダメージ|たおれた|回復|動けない|眠っている|目を覚ました|わるあがき|メガシンカした|上がった|下がった|↑|↓|しかし|まもり|みがわり|状態になった|手持ちに戻|効果がない|外れた|くりだした/.test(l))
    .map(l => l.trim().replace(/［乱数幅[^］]*］/g, '').replace(/→ 残り \d+\/\d+/g, '').replace(/効果は(ばつぐんだ！|いまひとつ…) /g, m => m.startsWith('効果はば') ? '◎' : '△').replace(/\s+/g, ' ').trim());
}
const evSide = e => { const a = e.indexOf('こちら'), b = e.indexOf('相手'); return a < 0 ? 'opp' : b < 0 ? 'me' : a < b ? 'me' : 'opp'; };
// 選んでいる行動を短い文字に（下のバー用）
function planLabel(s, side, p) {
  if (!p) return '—';
  if (p.type === 'switch') return `${jaSpecies(curSpecies(s.sides[side].team[p.to]))}に交代`;
  if (p.type === 'move' && p.move) return `${p.mega && canMega(s, side) ? 'メガシンカ＋' : ''}${jaMove(p.move)}`;
  return '未選択';
}
const STJ_ALL = { '': 'なし', brn: 'やけど', par: 'まひ', psn: 'どく', tox: 'もうどく', slp: 'ねむり' };
function editorHTML(s) {
  const sel = (key, opts, cur) => `<select data-e="${key}">${Object.entries(opts).map(([v, l]) => `<option value="${v}" ${String(cur) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const chk = (key, on, label) => `<label class="ck"><input type="checkbox" data-e="${key}" ${on ? 'checked' : ''}>${esc(label)}</label>`;
  const turns = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map(n => [n, `あと${n}ターン`]));
  const ranks = {}; for (let v = 6; v >= -6; v--) ranks[v] = v > 0 ? `+${v}` : v === 0 ? '±0' : String(v);
  const f = s.field;
  const sideBlock = side => {
    const d = s.sides[side], m = active(s, side);
    const fainted = m.fainted;
    return `<div class="ed-side ${side}">
      <div class="ed-h">${side === 'me' ? 'こちら' : '相手'}：${esc(jaSpecies(curSpecies(m)))}</div>
      ${fainted ? '<div class="muted small">ひんし中（交代後に変更できます）</div>' : `
      <div class="ed-ranks">${['atk', 'def', 'spa', 'spd', 'spe'].map(k => `<label>${STAT_JA[k]}${sel(`${side}.boost.${k}`, ranks, m.boosts[k])}</label>`).join('')}</div>
      <div class="ed-row"><label>HP <input type="number" data-e="${side}.hp" min="1" max="${m.maxHP}" value="${m.hp}" style="width:64px">/${m.maxHP}</label>
        <label>状態 ${sel(`${side}.status`, STJ_ALL, m.status)}</label>
        ${m.set.item && !C.MEGA_STONES?.[m.set.item] ? chk(`${side}.itemGone`, m.itemGone, '持ち物消費済') : ''}</div>`}
      <div class="ed-row">${chk(`${side}.sr`, d.sr, 'ステルスロック')}<label>まきびし ${sel(`${side}.spikes`, { 0: 'なし', 1: '1層', 2: '2層', 3: '3層' }, d.spikes)}</label><label>どくびし ${sel(`${side}.tspikes`, { 0: 'なし', 1: '1層', 2: '2層' }, d.tspikes || 0)}</label></div>
      <div class="ed-row">${chk(`${side}.reflect`, d.reflect > 0, 'リフレクター')}${chk(`${side}.lightscreen`, d.lightscreen > 0, 'ひかりのかべ')}${chk(`${side}.auroraveil`, d.auroraveil > 0, 'オーロラベール')}${chk(`${side}.tailwind`, d.tailwind > 0, 'おいかぜ')}</div>
    </div>`;
  };
  return `<details class="editor" id="ed" ${editorOpen ? 'open' : ''}>
    <summary>⚙ 天候・フィールド・ランクなどを手動で変える（いまの局面に反映）</summary>
    <div class="ed-row">
      <label>天候 ${sel('weather', { '': 'なし', Sun: 'はれ', Rain: 'あめ', Sand: 'すなあらし', Snow: 'ゆき' }, f.weather)}</label>
      ${f.weather ? sel('weatherT', turns, f.weatherT) : ''}
      <label>フィールド ${sel('terrain', { '': 'なし', Electric: 'エレキ', Grassy: 'グラス', Psychic: 'サイコ', Misty: 'ミスト' }, f.terrain)}</label>
      ${f.terrain ? sel('terrainT', turns, f.terrainT) : ''}
      ${chk('trickRoom', f.trickRoom > 0, 'トリックルーム')}
      <button id="ed-reset" type="button">ランクを全部±0に</button>
    </div>
    <div class="ed-sides">${sideBlock('me')}${sideBlock('opp')}</div>
    ${noteHTML('手動変更について', ['変更するとダメージ・素早さ・おすすめ行動がすぐ計算し直される', 'ログに「手動変更」と残る'])}
  </details>`;
}
function applyEdit(s, key, val) {
  const f = s.field; const note = t => s.log.push(`（手動変更：${t}）`);
  const p = key.split('.');
  if (key === 'weather') { f.weather = val; f.weatherT = val ? 5 : 0; return note(`天候→${val ? WEATHER_JA[val] : 'なし'}`); }
  if (key === 'weatherT') { f.weatherT = +val; return note(`天候の残り→${val}ターン`); }
  if (key === 'terrain') { f.terrain = val; f.terrainT = val ? 5 : 0; return note(`フィールド→${val ? TERRAIN_JA[val] : 'なし'}`); }
  if (key === 'terrainT') { f.terrainT = +val; return note(`フィールドの残り→${val}ターン`); }
  if (key === 'trickRoom') { f.trickRoom = val ? 5 : 0; return note(`トリックルーム${val ? 'あり' : 'なし'}`); }
  const [side, k, sub] = p; const d = s.sides[side], m = active(s, side), who = sideJa(side);
  if (k === 'boost') { m.boosts[sub] = +val; return note(`${who}の${STAT_JA[sub]}ランク→${+val > 0 ? '+' : ''}${val}`); }
  if (k === 'hp') { if (String(val).trim() === '' || isNaN(+val)) return; const v = Math.max(1, Math.min(m.maxHP, Math.round(+val) || 1)); m.hp = v; return note(`${who}のHP→${v}/${m.maxHP}`); }
  if (k === 'status') { m.status = val; m.sleep = val === 'slp' ? 2 : 0; m.toxN = val === 'tox' ? 1 : 0; return note(`${who}の状態→${STJ_ALL[val]}`); }
  if (k === 'itemGone') { m.itemGone = !!val; return note(`${who}の持ち物${val ? '消費済' : 'あり'}`); }
  if (k === 'sr') { d.sr = !!val; return note(`${who}の場のステルスロック${val ? 'あり' : 'なし'}`); }
  if (k === 'spikes') { d.spikes = +val; return note(`${who}の場のまきびし→${val}層`); }
  if (k === 'tspikes') { d.tspikes = +val; return note(`${who}の場のどくびし→${val}層`); }
  if (['reflect', 'lightscreen', 'auroraveil'].includes(k)) { d[k] = val ? 5 : 0; return note(`${who}の${{ reflect: 'リフレクター', lightscreen: 'ひかりのかべ', auroraveil: 'オーロラベール' }[k]}${val ? 'あり' : 'なし'}`); }
  if (k === 'tailwind') { d.tailwind = val ? 4 : 0; return note(`${who}のおいかぜ${val ? 'あり' : 'なし'}`); }
}
function fieldText(s) {
  const f = [];
  if (s.field.weather) f.push(`天気：${WEATHER_JA[s.field.weather]}（あと${s.field.weatherT}ターン）`);
  if (s.field.terrain) f.push(`${TERRAIN_JA[s.field.terrain]}（あと${s.field.terrainT}ターン）`);
  if (s.field.trickRoom) f.push(`トリックルーム（あと${s.field.trickRoom}ターン）`);
  for (const side of ['me', 'opp']) {
    const d = s.sides[side], x = [];
    if (d.sr) x.push('ステルスロック'); if (d.tspikes) x.push(`どくびし${d.tspikes}層`); if (d.spikes) x.push(`まきびし${d.spikes}`); if (d.reflect) x.push(`リフレクター${d.reflect}`); if (d.lightscreen) x.push(`ひかりのかべ${d.lightscreen}`); if (d.auroraveil) x.push(`オーロラベール${d.auroraveil}`); if (d.tailwind) x.push(`おいかぜ${d.tailwind}`);
    if (x.length) f.push(`${sideJa(side)}の場：${x.join('・')}`);
  }
  return f.length ? f.map(t => `<span class="pill">${esc(t)}</span>`).join('') : '<span class="muted">場の状態：なし</span>';
}
function hpBar(mon) { const r = mon.hp / mon.maxHP; return `<div class="hpbar"><i class="${r <= 0.25 ? 'low' : r <= 0.5 ? 'mid' : ''}" style="width:${r * 100}%"></i></div>`; }
function sideHTML(s, side) {
  const sd = s.sides[side], mon = active(s, side);
  const st = (() => { try { return calcMon(s, side, mon).stats; } catch { return null; } })();
  const boosts = Object.entries(mon.boosts).filter(([, v]) => v).map(([k, v]) => `${STAT_JA[k]}${v > 0 ? '+' : ''}${v}`).join(' ');
  const STJ = { brn: 'やけど', par: 'まひ', tox: 'もうどく', psn: 'どく', slp: 'ねむり', frz: 'こおり' };
  return `<div class="side ${side}">
    <div class="small muted">${side === 'me' ? 'こちら' : '相手（想定）'}</div>
    <div class="active">${spriteHTML(curSpecies(mon), 'big')}
      <div style="flex:1">
        <b class="sd-name" style="font-size:16px">${esc(jaSpecies(curSpecies(mon)))}</b> <span class="sd-types">${typesHTML(curSpecies(mon))}</span>
        ${hpBar(mon)}
        <div class="sd-hp">HP <b>${mon.hp}</b>/${mon.maxHP}（${Math.round(mon.hp / mon.maxHP * 1000) / 10}%）${mon.status ? ` <span class="pill" style="color:var(--warn)">${STJ[mon.status]}</span>` : ''}${mon.fainted ? ' <span class="ko">ひんし</span>' : ''}</div>
        <div class="small muted sd-abil">${esc(jaAbility(curAbility(mon)))}／${esc(jaItem(curItem(mon)))}${mon.itemGone ? '（消費済）' : ''}／${esc(jaNature(mon.set.nature))}</div>
        <div class="small muted sd-stats">${st ? STATS.map(k => `${STAT_S[k]}${st[k]}`).join(' ') : ''}</div>
        ${boosts ? `<div class="boosts">${esc(boosts)}</div>` : ''}
      </div></div>
    <div class="bench">${sd.team.map((m, i) => `<div class="b ${m.fainted ? 'ko' : ''}" style="${i === sd.active ? 'outline:1px solid var(--line);border-radius:6px' : ''}">${spriteHTML(curSpecies(m), 'small')}<span class="bn">${esc(jaSpecies(curSpecies(m)))}</span><span>${Math.round(m.hp / m.maxHP * 100)}%</span></div>`).join('')}</div>
  </div>`;
}
function defaultPlan(s) {
  const p = {};
  for (const side of ['me', 'opp']) {
    const sd = s.sides[side];
    const firstAlive = sd.team.findIndex((m, i) => !m.fainted && i !== sd.active);
    if (s.pending) { if (s.pending[side]) p[side] = { type: 'switch', to: firstAlive }; continue; }
    p[side] = { type: 'move', move: '', mega: canMega(s, side) && (side === 'me' || active(s, side).set.useMega !== false) };
  }
  if (!s.pending) { const sim = previewState(s, p); for (const side of ['me', 'opp']) p[side].move = moveOptions(sim, side)[0]?.name || ''; }
  // 交代先の推奨：相手の最有力技を一番軽く受ける控え
  if (s.pending) for (const side of Object.keys(s.pending)) { const r = switchOptions(s, side, null)[0]; if (r) p[side].to = r.idx; }
  return p;
}
function actsFromPlan(s, plan) {
  const a = {};
  for (const side of ['me', 'opp']) a[side] = plan[side] || { type: 'none' };
  return a;
}
// 控えに交代した場合、相手の（選択中の）技を受けるとどうなるか
function switchOptions(s, side, foeMove) {
  const sd = s.sides[side], foe = other(side);
  const foeMon = active(s, foe);
  const out = [];
  sd.team.forEach((m, idx) => {
    if (m.fainted || idx === sd.active) return;
    const sim = clone(s); sim.log = [];
    if (!foeMon.fainted) doSwitch(sim, side, idx); else sim.sides[side].active = idx; // いかく・天気・ステロ等の登場時の処理込み
    const incoming = active(sim, side), foeNow = active(sim, foe);
    let mv = foeMove;
    if (!mv && !foeNow.fainted) mv = moveOptions(sim, foe)[0]?.name;
    const r = mv && !foeNow.fainted ? damageInfo(sim, foe, foeNow, incoming, mv) : null;
    const best = !foeNow.fainted ? bestHit(sim, side, incoming, foeNow) : { pct: 0, move: '' };
    const entry = sim.log.filter(l => typeof l === 'string' && !/くりだした/.test(l)).map(l => l.trim().replace(/^(こちら|相手)の/, ''));
    out.push({ idx, mon: m, hpIn: incoming.hp, entry, mv, r, best, taken: r ? r.value / incoming.maxHP : 0 });
  });
  return out.sort((a, b) => a.taken - b.taken);
}
// 計画中のメガシンカを反映した状態（ダメージ表示用）
function previewState(s, plan) {
  const sim = clone(s);
  for (const x of ['me', 'opp']) if (!s.pending && plan[x]?.type === 'move' && plan[x].mega && canMega(sim, x)) active(sim, x).mega = true;
  return sim;
}
function actionsHTML(s0, plan, tab = 'me') {
  const s = previewState(s0, plan);
  const col = side => {
    const p = plan[side] || {};
    const mon = active(s, side), foe = active(s, other(side));
    const title = side === 'me' ? 'こちらの行動' : '相手の行動（想定）';
    let h = `<div class="panel col-${side}" style="border-top:3px solid var(--${side})"><h3>${title}</h3>`;
    if (s.pending && !s.pending[side]) return h + '<div class="muted">待機（相手の交代先選び）</div></div>';
    if (!s.pending) {
      if (canMega(s0, side)) h += `<label class="megabtn ${p.mega ? 'on' : ''}"><input type="checkbox" data-mega="${side}" ${p.mega ? 'checked' : ''}><span>メガシンカ</span><span class="small">→ ${esc(jaSpecies(megaForm(mon.set)))}</span></label>`;
      const rec = moveOptions(s, side)[0]?.name;
      const dm = displayMoves(s, side);
      const byName = Object.fromEntries(moveOptions(s, side, dm.names).map(o => [o.name, o]));
      let opts = dm.names.map(n => byName[n]).filter(Boolean);
      // 相手側：使ってくる確率（推定）の高い順に並べる
      const fixedOwn = mon.set.fixed ? opts.slice(0, Math.max(0, dm.splitAt)) : null;
      const prob = side === 'opp' ? useProb(fixedOwn || opts) : null;
      if (prob) { opts.forEach(o => { if (prob[o.name] == null) prob[o.name] = 0; }); const own = fixedOwn || opts; opts = [...[...own].sort((a, b) => prob[b.name] - prob[a.name]), ...opts.filter(o => !own.includes(o))]; }
      h += (side === 'opp' ? '' : noteHTML('表の見方', ['● いま選んでいる行動（行を押すと選べる）　★ おすすめの行動', 'メガシンカにチェックを入れると、そのターンの最初にメガシンカする。下の表もメガシンカ後の能力で計算', '相手の表は「打つ確率（推定）」の高い順。採用率（その技を持っている確率）と、持っていたらこの場面で選びそうかを掛け合わせて合計100%にした目安で、実際の対戦データではない', '残りHP＝その技を受けたあとに相手のHPがどれだけ残るか。バーの濃い色＝最低でも残る分、薄い色＝乱数しだいで残る分（緑＝半分より上、黄＝2割〜半分、赤＝2割以下）', '採用率＝そのポケモンの使用者のうち、この技を入れている人の割合', '確定数＝あと何回当てれば倒せるか。「確定2発」は必ず2回、「乱数2発」はダメージの振れ幅しだいで2回（運が悪いと3回）', 'ひとこと＝この技を選ぶ（選ばない）理由', '交代の表：受けるダメージ＝相手の一番強い技を交代先が受けたときの量。交代後の一番強い技＝交代先が次に出せる一番強い技']))
        + `<table class="moves ${prob ? 'oppmoves' : ''}"><tr><th></th><th>技</th><th>${prob ? '打つ確率<div class="small muted">（推定）</div>' : '採用率'}</th><th>${esc(jaSpecies(curSpecies(foe)))}の残りHP</th><th class="num nw">確定数</th><th>ひとこと</th></tr>`;
      // 登録していない技（決めた4つ以外）は畳んでおく。選んでいる技がそこにあれば開いたまま
      const nExtra = mon.set.fixed && dm.splitAt > 0 ? opts.length - dm.splitAt : 0;
      const extraOpen = EXTRA_OPEN[side] || (p.type === 'move' && opts.findIndex(o => o.name === p.move) >= dm.splitAt && nExtra > 0);
      opts.forEach((o, k) => {
        const sel = p.type === 'move' && p.move === o.name;
        const i = o.info;
        const dmgCell = !i ? '-' : i.status ? `<span class="muted">変化技</span>` : (() => {
          const lo = i.min / foe.maxHP * 100, hi = i.max / foe.maxHP * 100, v = i.value / foe.maxHP * 100;
          return hpLeftHTML(foe.hp, foe.maxHP, i.min, i.max, i.value) + (i.note ? `<span class="small"> ${esc(i.note)}</span>` : '');
        })();
        const ko = i && !i.status ? koText(i.rolls, foe.hp, !foe.itemGone && foe.set.item === 'Focus Sash' && foe.hp === foe.maxHP) : '';
        if (mon.set.fixed && dm.splitAt > 0 && k === 0) h += `<tr class="sep own ${side}"><td colspan="6">${side === 'me' ? 'マイパーティで登録した技' : '相手の技（選出画面で決めた4つ）'}</td></tr>`;
        if (nExtra > 0 && k === dm.splitAt) h += `<tr class="sep other xtoggle" data-extra="${side}"><td colspan="6">${extraOpen ? '▼' : '▶'} ${side === 'me' ? '登録していない技' : '決めた4つ以外の技'}（${nExtra}個）<span class="small muted">${extraOpen ? '押すと閉じる' : '押すと開く・試しに選ぶ用'}</span></td></tr>`;
        if (nExtra > 0 && k >= dm.splitAt && !extraOpen) return;
        const tag = dm.tags[o.name];
        h += `<tr class="${sel ? 'sel' : ''} ${tag ? 'extra' : ''}" data-act="${side}|move|${esc(o.name)}">
          <td>${sel ? '●' : '○'}${o.name === rec ? '<span class="star" title="推奨">★</span>' : ''}</td>
          <td>${typeTag(o.mv.type)}${esc(jaMove(o.name))}${o.mv.priority ? `<span class="pill">優先${o.mv.priority > 0 ? '+' : ''}${o.mv.priority}</span>` : ''}${(() => { const used = s0.ppUsed?.[side]?.[s0.sides[side].active]?.[o.name] || 0, max = movePP(o.name); return used && max !== Infinity ? `<span class="pill ${used >= max ? 'ppout' : ''}">PP ${max - used}/${max}</span>` : ''; })()}${tag ? `<div><span class="pill">${esc(tag)}</span></div>` : ''}${prob ? `<div class="mob-line small">打つ確率 ${prob[o.name] > 0 ? Math.round(prob[o.name] * 100) + '%' : '—'}</div>` : ''}</td>
          <td class="num">${prob ? (prob[o.name] > 0 ? `<b>${Math.round(prob[o.name] * 100)}%</b><div class="small muted">採用率 ${o.pct != null ? o.pct + '%' : '-'}</div>` : `<span class="muted">—</span><div class="small muted">採用率 ${o.pct != null ? o.pct + '%' : '-'}</div>`) : o.pct != null ? o.pct + '%' : '-'}</td>
          <td>${dmgCell}</td><td class="num ${ko.startsWith('確定1') || ko.startsWith('乱数1') ? 'ko' : ''}">${ko}</td><td class="small muted">${esc(o.why)}</td></tr>`;
      });
      h += '</table>';
      const ejectHolder = curItem(mon) === 'Eject Button';
      if (p.type === 'move' && (EXIT_ABILITIES.has(curAbility(mon)) || ejectHolder)) {
        const sd = s.sides[side], bench = sd.team.map((m, k) => (!m.fainted && k !== sd.active) ? k : -1).filter(k => k >= 0);
        if (bench.length) {
          const cur = bench.includes(p.exitTo) ? p.exitTo : pivotDefault(s, side, bench);
          h += `<div class="pivotsel"><b>${ejectHolder ? 'だっしゅつボタン' : esc(jaAbility(curAbility(mon)))}で戻るときの交代先</b><select data-exit="${side}">${bench.map(k => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(jaSpecies(curSpecies(sd.team[k])))}（HP${Math.round(sd.team[k].hp / sd.team[k].maxHP * 100)}%）</option>`).join('')}</select>
            <span class="small muted">${ejectHolder ? '相手の攻撃技を受けたら' : '相手の技でHPが半分以下になったら'}、その場でこのポケモンに交代します（出てきたポケモンはこのターン行動しません）</span></div>`;
        }
      }
      if (p.type === 'move' && isPivotMove(p.move)) {
        const sd = s.sides[side], bench = sd.team.map((m, k) => (!m.fainted && k !== sd.active) ? k : -1).filter(k => k >= 0);
        if (bench.length) {
          const cur = bench.includes(p.pivotTo) ? p.pivotTo : pivotDefault(s, side, bench);
          h += `<div class="pivotsel"><b>${esc(jaMove(p.move))}のあとの交代先</b><select data-pivot="${side}">${bench.map(k => `<option value="${k}" ${k === cur ? 'selected' : ''}>${esc(jaSpecies(curSpecies(sd.team[k])))}（HP${Math.round(sd.team[k].hp / sd.team[k].maxHP * 100)}%）</option>`).join('')}</select>
            <span class="small muted">技を出した直後にその場で交代し、このターンに後から動く相手の技は交代先が受けます</span></div>`;
        }
      }
    }
    // 交代
    const foeAct = plan[other(side)];
    const foeMove = !s.pending && foeAct?.type === 'move' ? foeAct.move : null;
    const sw = switchOptions(s, side, foeMove);
    if (sw.length) {
      h += `<h3 style="margin-top:10px">${s.pending ? '交代先を選ぶ' : '交代'}</h3><table class="moves swtbl">
        <tr><th></th><th>控え</th><th>受けるダメージ${foeMove ? `（${esc(jaMove(foeMove))}）` : ''}</th><th>交代後の一番強い技</th></tr>`;
      sw.forEach((o, k) => {
        const sel = p.type === 'switch' && p.to === o.idx;
        const pctTaken = o.r ? Math.round(o.r.value / o.mon.maxHP * 1000) / 10 : 0;
        h += `<tr class="${sel ? 'sel' : ''}" data-act="${side}|switch|${o.idx}"><td>${sel ? '●' : '○'}${k === 0 ? '<span class="star" title="一番軽く受けられる">★</span>' : ''}</td>
          <td>${spriteHTML(curSpecies(o.mon), 'small')} ${esc(jaSpecies(curSpecies(o.mon)))} <span class="muted small">HP${Math.round(o.mon.hp / o.mon.maxHP * 100)}%</span>${o.entry.length ? `<div class="small muted">出たとき：${esc(o.entry.join('／'))}</div>` : ''}</td>
          <td>${o.r ? `${o.r.status ? '変化技' : `<b>${pctTaken}%</b>（残り${Math.max(0, Math.round((o.hpIn - o.r.value) / o.mon.maxHP * 100))}%）${o.r.value >= o.hpIn ? ' <span class="ko">倒される</span>' : ''}`}` : '-'}${o.mv && !foeMove ? `<div class="small muted">${esc(jaMove(o.mv))}想定</div>` : ''}</td>
          <td>${o.best.move ? `${esc(jaMove(o.best.move))} ${o.best.pct}%` : '-'}</td></tr>`;
      });
      h += '</table>';
    }
    return h + '</div>';
  };
  return `<div class="actions" id="b-actions" data-tab="${tab}">${col('me')}${col('opp')}</div>`;
}

init().catch(e => { document.getElementById('app').innerHTML = `<div class="warnbox">読み込みに失敗しました：${esc(e.message)}<br>起動用のファイル（起動.command）から開いてください。</div>`; console.error(e); });

// テスト用に内部関数を公開
// 数字の入力欄は、押したら中身が全選択される（そのまま打てば上書きできる）。全画面共通
document.addEventListener('focusin', e => { const t = e.target; if (t.matches?.('input[type=number]')) setTimeout(() => { if (document.activeElement === t) t.select(); }, 0); });
window.PCS = { readScreenshots, buildDraft, ocrCanvas, ocrSegments, ocrCards, bestMatch, getTessWorker, parseAbilityShot, parseStatusShot, mulberry32, setRng: x => { RNG = x; }, setOppLimit: n => { OPP_MOVE_LIMIT = n; }, oppGreedyAct, greedyNode, withRng: (r, fn) => { RNG = { r, luck: { me: new Set(), opp: new Set() } }; try { return [fn(), RNG.luck]; } finally { RNG = null; } }, solveGame, winRate, solveNode, initialState, getTeam, getSetup,  gen, C, calcOne, getCalc, applyPreset, displayMoves, resolve1, newState, onEntry, moveOptions, switchOptions, defaultPlan, actsFromPlan, usageSet, oppDefaultSet, active, damageInfo, speedOf, previewState, canMega, megaForm, jaSpecies, jaMove, jaItem, speciesOptions, moveOptionsFor, itemOptionsFor, setMode: m => { mode = m; }, getUsage: () => USAGE, clone };
