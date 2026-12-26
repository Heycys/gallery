# The page's faces, cut to the letters it uses (../words.mjs, letters()). Run by hand when ../build.mjs says that a letter is missing:
#
#   node src/site/page/build.mjs --letters > letters.json
#   uv run --no-project --with fonttools --with brotli python src/site/page/fonts/make.py letters.json <Inter> <Noto Sans SC> <Geist Mono>
#
# The three are the variable fonts as their makers give them: github.com/rsms/inter (4.001), github.com/notofonts/noto-cjk (NotoSansSC-VF.ttf),
# github.com/vercel/geist-font. All under the SIL Open Font License 1.1, whose text stands beside them here.
#
#   latin.woff2      Inter, all of ASCII, so that an English sentence can change without this
#   mono.woff2       Geist Mono, the same
#   han.woff2        Noto Sans SC, every Chinese letter of the page
#   han-first.woff2  those of the first screen and the acts, which travel inside the page
#   han-other.woff2  those the English page has: the name of the other language
#   letters.json     what they have, for ../build.mjs to hold the words against
import json, pathlib, string, sys
from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

here = pathlib.Path(__file__).resolve().parent
wanted = json.loads(pathlib.Path(sys.argv[1]).read_text("utf8"))
inter, noto, geist = sys.argv[2:5]
WEIGHT = (340, 650)

def cut(source, letters, limits, features, name, missing_too=False):
    font = TTFont(source)
    missing = set(letters) - {chr(code) for code in font.getBestCmap()}
    if missing and not missing_too: raise SystemExit(f"{name}: the font has no {' '.join(sorted(missing))}")
    options = subset.Options()
    options.layout_features = features
    options.notdef_outline = True
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 11, 13, 14, 16, 17, 25]
    options.hinting = False
    options.drop_tables += ["DSIG", "vhea", "vmtx", "VORG", "VVAR"]
    cutter = subset.Subsetter(options)
    cutter.populate(text="".join(sorted(set(letters) - missing)))
    cutter.subset(font)
    axes = {axis.axisTag for axis in font["fvar"].axes} if "fvar" in font else set()
    limits = {axis: by for axis, by in limits.items() if axis in axes}
    if limits: font = instancer.instantiateVariableFont(font, limits)
    font.flavor = "woff2"
    font.save(here / name)
    print(name, (here / name).stat().st_size, "bytes,", len(set(letters) - missing), "letters")

latin = set(string.ascii_letters + string.digits + string.punctuation + " ") | set(wanted["latin"])
cut(inter, latin, {"wght": WEIGHT, "opsz": (14, 32)}, ["kern", "calt", "ccmp", "locl", "case", "tnum", "mark", "mkmk", "liga"], "latin.woff2")
cut(geist, latin, {}, ["kern", "ccmp"], "mono.woff2", missing_too=True)
for name, file in (("han", "han.woff2"), ("first", "han-first.woff2"), ("other", "han-other.woff2")):
    cut(noto, wanted[name], {"wght": WEIGHT}, ["ccmp", "locl", "halt", "palt", "kern"], file)
has = {"latin": "".join(sorted(latin)), **{name: wanted[name] for name in ("han", "first", "other")}}
(here / "letters.json").write_text(json.dumps(has, ensure_ascii=False, indent=1) + "\n", "utf8", newline="\n")
