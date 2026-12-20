#!/bin/bash
# Builds the Packages store (core/Packages.js) outside the shell: parsing,
# merging and sorting ~150k packages in QML's JS engine froze the shell for
# seconds. Prints three parts split by a line holding only \x03:
#   meta   "repos <repo>..." then "count <status|repo> <n>" lines
#   text   "\n" + one line per package + "\n", sorted
#   lower  the same text with ASCII letters lowered (offsets line up)
# A package line is: name \t repo \t version \t flags \t installedVersion \t description
# (flags: i installed, e explicitly installed, - neither), the same format as
# Packages.buildStore, which the tests compare this against.
#
# Inputs are pacman's own lists and the cached AUR name list
# ($OMACAST_AUR_LIST, from `yay -Sl aur`; missing or empty means no AUR).
# No user text reaches this script. OMACAST_PKG_FIXTURES=<dir> reads ss, qe,
# qm and aur files from <dir> instead, for the tests.
set -o pipefail
export LC_ALL=C

if [[ -n ${OMACAST_PKG_FIXTURES:-} ]]; then
  ss="$OMACAST_PKG_FIXTURES/ss" qe="$OMACAST_PKG_FIXTURES/qe" qm="$OMACAST_PKG_FIXTURES/qm" aur="$OMACAST_PKG_FIXTURES/aur"
else
  tmp=$(mktemp -d) || exit 1
  trap 'rm -rf "$tmp"' EXIT
  ss="$tmp/ss" qe="$tmp/qe" qm="$tmp/qm" aur="${OMACAST_AUR_LIST:-/dev/null}"
  pacman -Ss >"$ss" 2>/dev/null
  pacman -Qqe >"$qe" 2>/dev/null
  pacman -Qm >"$qm" 2>/dev/null
fi
[[ -r $aur ]] || aur=/dev/null

out=$(mktemp) meta=$(mktemp) || exit 1
trap 'rm -f "$out" "$meta"; [[ -n ${tmp:-} ]] && rm -rf "$tmp"' EXIT

gawk -v meta="$meta" '
  function valid(n) { return n ~ /^[A-Za-z0-9@_+][A-Za-z0-9@._+-]*$/ }
  function order(r) { return r == "aur" ? 1 : r == "local" ? 2 : 0 }
  function emit(name, repo, ver, inst, iver, desc,   ex, flags, key) {
    ex = inst && (name in explicit)
    flags = (inst ? "i" : "") (ex ? "e" : ""); if (flags == "") flags = "-"
    if (!(repo in seenRepo)) { seenRepo[repo] = 1; repoList[++nRepos] = repo }
    gsub(/[\t\r]+/, " ", desc)
    # Same sort key as Packages.buildStore: lowered name, source, list order.
    key = tolower(name) "\001" order(repo) "\001" sprintf("%07d", n++) "\002"
    print key name "\t" repo "\t" ver "\t" flags "\t" iver "\t" desc
    count["all|all"]++; count["all|" repo]++
    st = inst ? "installed" : "available"; count[st "|all"]++; count[st "|" repo]++
    if (ex) { count["explicit|all"]++; count["explicit|" repo]++ }
  }
  function flush() { if (pname != "") emit(pname, prepo, pver, pinst, piver, pdesc); pname = "" }
  # ARGIND, not FNR == 1: an empty file has no first record.
  { file = ARGIND }
  file == 1 { if ($1 != "") explicit[$1] = 1; next }
  file == 2 { if (valid($1)) foreign[$1] = $2; next }
  file == 3 {
    if (substr($0, 1, 1) == " ") { if (pname != "") { d = $0; sub(/^ +/, "", d); pdesc = d } ; next }
    flush()
    slash = index($1, "/"); if (!slash) next
    r = substr($1, 1, slash - 1); nm = substr($1, slash + 1)
    if (!valid(nm) || r == "" || $2 == "") next
    pname = nm; prepo = r; pver = $2; pdesc = ""; pinst = 0; piver = ""
    if (match($0, /\[installed(: ([^\]]+))?\]/, m)) { pinst = 1; piver = (m[2] != "" ? m[2] : $2); gsub(/^ +| +$/, "", piver) }
    next
  }
  file == 4 {
    if (pname != "") flush()
    if ($1 != "aur" || !valid($2) || ($2 in aurSeen)) next
    aurSeen[$2] = 1
    v = ($3 != "" && $3 != "unknown-version") ? $3 : ""
    inst = ($2 in foreign)
    emit($2, "aur", v, inst, inst ? foreign[$2] : "", "")
    next
  }
  END {
    flush()
    for (f in foreign) if (!(f in aurSeen)) local[f] = 1
    nl = asorti(local, names)
    for (i = 1; i <= nl; i++) emit(names[i], "local", foreign[names[i]], 1, foreign[names[i]], "")
    line = "repos"
    for (o = 0; o <= 2; o++) for (i = 1; i <= nRepos; i++) if (order(repoList[i]) == o) line = line " " repoList[i]
    print line > meta
    for (k in count) print "count " k " " count[k] > meta
  }
' "$qe" "$qm" "$ss" "$aur" | sort | sed 's/^[^\x02]*\x02//' >"$out" || exit 1

cat "$meta"
printf '\003\n\n'
cat "$out"
printf '\003\n\n'
tr 'A-Z' 'a-z' <"$out"
