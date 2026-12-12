#!/usr/bin/env python3
"""ポケチャン対戦シミュ: データ更新スクリプト

使い方:
  python3 scripts/update_data.py            # 有効なルールの使用率を更新
  python3 scripts/update_data.py --rule MD  # ルール指定

やること:
  1. 日本語名の対応表（PokeAPI）… 無ければ1回だけ作る
  2. 使用率（championsbattledata.com の公式ランクマ・シングル）… 毎回更新
  3. ポケモン画像 … 無いものだけ取得
データ提供: Pokémon Champions Battle Data (https://championsbattledata.com/)
"""
import csv, io, json, os, re, sys, time, urllib.request, urllib.parse
from datetime import datetime

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = "https://championsbattledata.com"
POKEAPI = "https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/"
UA = {"User-Agent": "pokechamp-sim/1.0 (personal use)"}


def get(url, binary=False, retries=3):
    for i in range(retries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=30) as r:
                b = r.read()
                return b if binary else b.decode("utf-8-sig")
        except Exception as e:
            if i == retries - 1:
                raise
            time.sleep(2)


def toid(s):
    return re.sub(r"[^a-z0-9]", "", s.lower())


def pct(s):
    try:
        return float(s.rstrip("%"))
    except Exception:
        return None


# ---------- 1. 日本語名 ----------
def build_ja_names():
    path = os.path.join(ROOT, "data", "ja_names.json")
    if os.path.exists(path):
        return
    print("日本語名の対応表を作成中…")

    def rows(name):
        return list(csv.DictReader(io.StringIO(get(POKEAPI + name))))

    def table(ident_file, names_file, id_col, langs=("11", "1")):
        idmap = {r["id"]: r["identifier"] for r in rows(ident_file)}
        best = {}
        for r in rows(names_file):
            lang = r["local_language_id"]
            if lang not in langs:
                continue
            key = toid(idmap.get(r[id_col], ""))
            if not key:
                continue
            rank = langs.index(lang)
            if key not in best or rank < best[key][0]:
                best[key] = (rank, r["name"])
        return {k: v[1] for k, v in best.items()}

    out = {
        "species": table("pokemon_species.csv", "pokemon_species_names.csv", "pokemon_species_id", ("1", "11")),
        "moves": table("moves.csv", "move_names.csv", "move_id"),
        "abilities": table("abilities.csv", "ability_names.csv", "ability_id"),
        "items": table("items.csv", "item_names.csv", "item_id"),
        "types": table("types.csv", "type_names.csv", "type_id"),
        "natures": table("natures.csv", "nature_names.csv", "nature_id"),
    }
    # フォルム名（「ウォッシュロトム」「メガガブリアス」のような完全名と、「アローラのすがた」のような形態名が混在）
    forms = {r["id"]: r["identifier"] for r in rows("pokemon_forms.csv")}
    fnames = {}
    for r in rows("pokemon_form_names.csv"):
        if r["local_language_id"] in ("1", "11") and r.get("form_name"):
            k = toid(forms.get(r["pokemon_form_id"], ""))
            if k and (k not in fnames or r["local_language_id"] == "1"):
                fnames[k] = r["form_name"]
    out["forms"] = fnames
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
    print("  → data/ja_names.json")


# ---------- 2. 使用率 ----------
def parse_battle_csv(text):
    d = {"moves": [], "items": [], "abilities": [], "natures": [], "spreads": [], "teammates": []}
    for r in csv.DictReader(io.StringIO(text)):
        c = r["category"]
        if c == "move":
            d["moves"].append({"name": r["name"], "pct": pct(r["percentage"])})
        elif c == "held_item":
            d["items"].append({"name": r["name"], "pct": pct(r["percentage"])})
        elif c == "ability":
            d["abilities"].append({"name": r["name"], "pct": pct(r["percentage"])})
        elif c == "stat_alignment":
            d["natures"].append({"name": r["name"], "pct": pct(r["percentage"])})
        elif c == "stat_points":
            keys = ["hp", "atk", "def", "spa", "spd", "spe"]
            cols = ["hp_points", "attack_points", "defense_points", "sp_atk_points", "sp_def_points", "speed_points"]
            d["spreads"].append({"pct": pct(r["percentage"]),
                                 "sp": {k: int(r[c2] or 0) for k, c2 in zip(keys, cols)}})
        elif c == "teammate":
            d["teammates"].append(r["name"])
    return d


def update_usage(rule):
    fmt = rule.get("usageFormat", "Singles")
    print(f"使用率を取得中（{fmt}）…")
    rk = json.loads(get(f"{BASE}/api/rankings?format={fmt}"))
    out_dir = os.path.join(ROOT, "data", rule["id"])
    os.makedirs(out_dir, exist_ok=True)
    meta_dir = os.path.join(ROOT, "data", "metadata")
    os.makedirs(meta_dir, exist_ok=True)
    sprite_dir = os.path.join(ROOT, "data", "sprites")
    os.makedirs(sprite_dir, exist_ok=True)

    result = []
    fails = []
    for r in rk["rankings"]:
        name = r["battleName"]
        try:
            text = get(f"{BASE}/pokemon_champions_assets/battle_data/{fmt}/{urllib.parse.quote(name)}.csv")
            d = parse_battle_csv(text)
        except Exception as e:
            fails.append(name)
            continue
        d.update({"rank": r["position"], "name": name, "id": r["showdownId"]})
        result.append(d)

        # 画像（初回のみ）: metadata CSV から画像パスを得る
        sprite_path = os.path.join(sprite_dir, r["showdownId"] + ".png")
        if not os.path.exists(sprite_path):
            try:
                info = json.loads(get(f"{BASE}/api/pokemon/{r['showdownId']}"))
                meta = list(csv.DictReader(io.StringIO(get(BASE + "/" + info["metadataCsv"]))))
                row = meta[0]
                for m in meta:  # フォルム違いは名前一致を優先
                    if toid(m["saved_name"]) == toid(name) or toid(m["title"]) == toid(name):
                        row = m
                img = row["image_path"].replace("\\", "/")
                with open(sprite_path, "wb") as f:
                    f.write(get(BASE + "/" + urllib.parse.quote(img), binary=True))
            except Exception:
                pass
        time.sleep(0.15)

    usage = {
        "source": "Pokémon Champions Battle Data (championsbattledata.com) / 公式ランクマッチ",
        "format": fmt,
        "dataVersion": rk.get("dataVersion"),
        "sourceGeneratedAt": rk.get("generatedAt"),
        "fetchedAt": datetime.now().strftime("%Y-%m-%d %H:%M"),
        "pokemon": result,
    }
    # 取得元の不調で空・激減したデータで上書きしない（ネット版に空データが公開されるのを防ぐ）
    prev_path = os.path.join(out_dir, "usage.json")
    try: prev_n = len(json.load(open(prev_path, encoding="utf-8")).get("pokemon", []))
    except Exception: prev_n = 0
    if not result or len(result) < prev_n * 0.5:
        print(f"  ! 使用率の取得が{len(result)}体しかないため更新を見送り（前回{prev_n}体）")
        return
    with open(prev_path, "w", encoding="utf-8") as f:
        json.dump(usage, f, ensure_ascii=False)
    print(f"  → data/{rule['id']}/usage.json（{len(result)}体）")
    if fails:
        print("  取得失敗:", ", ".join(fails))


# ---------- 3. 覚える技（Pokémon Showdown のチャンピオンズ用データ）----------
def update_learnsets():
    url = "https://raw.githubusercontent.com/smogon/pokemon-showdown/master/data/mods/champions/learnsets.ts"
    try:
        text = get(url)
    except Exception as e:
        print("  覚える技データの取得に失敗（前回分を使用）:", e)
        return
    out, cur = {}, None
    for line in text.splitlines():
        m = re.match(r"^\t([a-z0-9]+): \{", line)
        if m:
            cur = m.group(1); out[cur] = []
            continue
        m = re.match(r"^\t\t\t([a-z0-9]+): \[", line)
        if m and cur:
            out[cur].append(m.group(1))
    out = {k: v for k, v in out.items() if v}
    if len(out) < 100:
        print(f"  ! 覚える技の取得が{len(out)}体しかないため更新を見送り"); return
    with open(os.path.join(ROOT, "data", "learnsets.json"), "w", encoding="utf-8") as f:
        json.dump(out, f)
    print(f"  → data/learnsets.json（{len(out)}体）")


sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

def main():
    rules = json.load(open(os.path.join(ROOT, "rules", "index.json"), encoding="utf-8"))
    rule_id = rules["active"]
    if "--rule" in sys.argv:
        rule_id = sys.argv[sys.argv.index("--rule") + 1]
    rule = json.load(open(os.path.join(ROOT, "rules", rule_id + ".json"), encoding="utf-8"))
    build_ja_names()
    update_learnsets()
    try:  # チャンピオンズ独自の変更（アプデ情報）を自動取得
        import update_patches
        update_patches.main()
    except Exception as e:
        print("  ! アプデ情報の取得に失敗（前回分を使います）:", e)
    update_usage(rule)
    print("完了:", datetime.now().strftime("%Y-%m-%d %H:%M"))
    publish()


def publish():
    """GitHub Pages（ネット版）へ送る：data と rules に変更があれば commit して push。未設定なら何もしない"""
    import subprocess
    run = lambda *a: subprocess.run(["git", *a], cwd=ROOT, capture_output=True, text=True)
    if not os.path.isdir(os.path.join(ROOT, ".git")) or not run("remote").stdout.strip():
        return
    run("add", "data", "rules")
    if run("diff", "--cached", "--quiet").returncode == 0:
        print("  ネット版：変更なし"); return
    c = run("commit", "-m", "データ自動更新 " + datetime.now().strftime("%Y-%m-%d"), "--", "data", "rules")
    if c.returncode != 0:
        print("  ! ネット版：commit に失敗: " + (c.stderr or c.stdout).strip()[:200]); return
    r = run("push", "-q", "origin", "main")
    print("  ネット版：公開しました" if r.returncode == 0 else "  ! ネット版への公開に失敗: " + r.stderr.strip()[:200])


if __name__ == "__main__":
    main()
