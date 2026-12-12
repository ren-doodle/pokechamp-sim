#!/usr/bin/env python3
"""チャンピオンズ独自の変更（アプデ情報）を自動取得する。
取得元: Pokémon Showdown の data/mods/champions/（moves.ts / abilities.ts / items.ts）
出力:  data/champ_changes.json
  moves     … 技の数値変更（威力・命中・PP・タイプ・分類・優先度）→ アプリが自動で計算に反映
  abilities … 中身（処理）が変わった特性の一覧 → 倍率の変更は自動で読み取り、読めないものは「要確認」として表示
  items     … 中身が変わった持ち物の一覧（同上）
"""
import json, os, re, sys, urllib.request, datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = "https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data/mods/champions/"
UA = {"User-Agent": "pokechamp-sim (personal use)"}

def get(name):
    with urllib.request.urlopen(urllib.request.Request(BASE + name, headers=UA), timeout=30) as r:
        return r.read().decode("utf-8")

def blocks(src):
    """トップレベルの `\tkey: { ... },` を {key: 本文} にする（タブ1個のインデントで区切る）"""
    out = {}
    for m in re.finditer(r"^\t([a-z0-9]+): \{\n(.*?)^\t\},?$", src, re.S | re.M):
        out[m.group(1)] = m.group(2)
    return out

def top_fields(body):
    """本文のうちタブ2個の階層にある単純な値（数値・true・文字列）"""
    f = {}
    for m in re.finditer(r'^\t\t(basePower|accuracy|pp|priority|type|category|isNonstandard): ([^,\n]+),$', body, re.M):
        k, v = m.group(1), m.group(2).strip()
        if v == "true": v = True
        elif v == "null": v = None
        elif re.fullmatch(r"-?\d+(\.\d+)?", v): v = float(v) if "." in v else int(v)
        else: v = v.strip('"\'')
        f[k] = v
    return f

def code_changed(body):
    """isNonstandard 以外に中身があるか（処理の変更）"""
    lines = [l for l in body.splitlines() if l.strip() and not re.match(r"\t\t(inherit|isNonstandard):", l)]
    return bool(lines)

def ability_rule(body):
    """よくある形の倍率変更を自動で読み取る：onBasePower / onModifyAtk / onModifySpA で chainModify(x)"""
    hooks = re.findall(r"on(BasePower|ModifyAtk|ModifySpA)\(", body)
    if len(hooks) != 1: return None   # 複数のフックにまたがる処理は自動では読まない
    m = re.search(r"on(BasePower|ModifyAtk|ModifySpA)\(([^)]*)\) \{(.*?)\n\t\t\},", body, re.S)
    if not m: return None
    hook, code = m.group(1), m.group(3)
    if "||" in re.sub(r"\((attacker\.status === '\w+'( \|\| )?)+\)", "", code): return None  # 「または」条件は状態異常の列挙以外は読まない
    mult = re.findall(r"chainModify\(([\d.]+)(?:, *(\d+))?\)", code)
    if len(mult) != 1: return None
    a, b = mult[0]
    val = float(a) / float(b) if b else float(a)
    if val > 10: val = val / 4096  # chainModify([5325, 4096]) 形式
    rule = {"stage": "bp" if hook == "BasePower" else "at", "mult": round(val, 4)}
    t = re.search(r"move\.type === '(\w+)'", code)
    if t: rule["type"] = t.group(1)
    c = re.search(r"move\.category === '(\w+)'", code)
    if c: rule["category"] = c.group(1)
    elif hook == "ModifyAtk": rule["category"] = "Physical"   # こうげき補正＝物理技だけ
    elif hook == "ModifySpA": rule["category"] = "Special"    # とくこう補正＝特殊技だけ
    st = re.findall(r"attacker\.status === '(\w+)'", code)
    if st: rule["status"] = st
    # 読み取れない条件（HP・天気など）が含まれる場合は自動反映しない
    rest = re.sub(r"move\.(type|category) === '\w+'|attacker\.status === '\w+'|(this\.)?chainModify\([^)]*\)|this\.debug\([^)]*\);?|return|if|\(|\)|\{|\}|&&|\|\||;|\s", "", code)
    if rest: return None
    return rule

def library_handled():
    """計算ライブラリ（vendor/calc.mjs）のチャンピオンズ用関数がすでに扱っている特性＝自動ルールを付けない（二重がけ防止）"""
    try:
        src = open(os.path.join(ROOT, "vendor", "calc.mjs"), encoding="utf-8").read()
        names = set()
        for fn in re.findall(r"calculate(?:BPMods|AtMods)Champions=([A-Za-z0-9_$]+);", src):
            i = src.find("function " + fn + "(")
            names |= set(re.findall(r'hasAbility\("([^"]+)"', src[i:i + 12000]))
        return {re.sub(r"[^a-z0-9]", "", n.lower()) for n in names}
    except Exception:
        return set()

def main():
    out = {"source": BASE, "fetchedAt": datetime.datetime.now().strftime("%Y-%m-%d %H:%M"), "moves": {}, "abilities": {}, "items": {}}
    handled = library_handled()
    srcs = {k: get(k + ".ts") for k in ("moves", "abilities", "items")}
    for kind in ("moves", "abilities", "items"):
        src = srcs[kind]
        for key, body in blocks(src).items():
            if kind == "moves":
                f = {k: v for k, v in top_fields(body).items() if k != "isNonstandard"}
                if f: out["moves"][key] = f
            elif code_changed(body):
                entry = {"changed": True}
                if kind == "abilities" and key not in handled:
                    r = ability_rule(body)
                    if r: entry["rule"] = r
                out[kind][key] = entry
    # PP：本編の基本PP → チャンピオンズの規則（基本PPは最大20に制限、実際のPP＝(基本PP/5+1)×4）
    base = blocks(urllib.request.urlopen(urllib.request.Request(
        "https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data/moves.ts", headers=UA), timeout=60).read().decode("utf-8"))
    champ_moves = blocks(srcs["moves"])
    pp = {}
    for key, body in base.items():
        m = re.search(r"^\t\tpp: (\d+),", champ_moves.get(key, ""), re.M) or re.search(r"^\t\tpp: (\d+),", body, re.M)
        if not m: continue
        p = min(20, int(m.group(1)))
        pp[key] = p if re.search(r"noPPBoosts: true", body) else (p // 5 + 1) * 4
    if len(pp) < 500 or not out["abilities"]:
        raise RuntimeError(f"取得結果が少なすぎます（PP {len(pp)}件・特性 {len(out['abilities'])}件）。Showdown側の形式変更の可能性")
    out["pp"] = pp
    path = os.path.join(ROOT, "data", "champ_changes.json")
    with open(path, "w", encoding="utf-8") as fp:
        json.dump(out, fp, ensure_ascii=False, indent=1)
    print(f"  → data/champ_changes.json（PP{len(out['pp'])}技・技の変更{len(out['moves'])}・特性{len(out['abilities'])}・持ち物{len(out['items'])}）")

if __name__ == "__main__":
    main()
