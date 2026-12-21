#!/bin/bash
# Plugins view: every shell plugin as one JSON array (core/Plugins.js parseList).
# Omarchy's catalog (every manifest) joined with the shell's state
# (omarchy-plugin-list --json) and the manifest fields the catalog leaves
# out: version, author, license and a homepage or the git remote. Takes no
# arguments and no user text; prints [] when Omarchy's commands fail.
set -o pipefail

catalog=$(omarchy-plugin-catalog 2>/dev/null) || catalog='[]'
state=$(omarchy-plugin-list --json 2>/dev/null) || state='[]'
jq -e 'type == "array"' >/dev/null 2>&1 <<<"$catalog" || catalog='[]'
jq -e 'type == "array"' >/dev/null 2>&1 <<<"$state" || state='[]'

extra='{}'
mapfile -t manifests < <(jq -r '.[].manifestPath // empty' <<<"$catalog")
if (( ${#manifests[@]} )); then
  extra=$(jq -s -c '
    def text: if type == "string" then . elif type == "object" then (.name // .url // "") else "" end;
    map(select(type == "object" and (.id | type) == "string")
      | { key: .id, value: {
          version: (.version | text), author: (.author | text), license: (.license | text),
          url: ((.homepage // .repository // .url) | text) } })
    | from_entries' "${manifests[@]}" 2>/dev/null) || extra='{}'
fi

# A plugin you installed from git: its remote, when the manifest names no URL.
remotes='{}'
while IFS=$'\t' read -r id dir; do
  [[ -n $id && -d $dir/.git ]] || continue
  url=$(git -C "$dir" remote get-url origin 2>/dev/null) || continue
  remotes=$(jq -c --arg id "$id" --arg url "$url" '. + {($id): $url}' <<<"$remotes")
done < <(jq -r '.[] | select(.firstParty | not) | [.id, .sourceDir] | @tsv' <<<"$catalog")

jq -c --argjson state "$state" --argjson extra "$extra" --argjson remotes "$remotes" '
  ($state | map({ key: .id, value: . }) | from_entries) as $s
  | map(. as $p | ($s[$p.id] // {}) as $st | ($extra[$p.id] // {}) as $x | {
      id: $p.id, name: $p.name, description: $p.description, kinds: $p.kinds,
      firstParty: $p.firstParty, sourceDir: $p.sourceDir,
      widgetDescription: ($p.barWidget.description // ""),
      enabled: ($st.enabled // false), active: ($st.active // false),
      canDisable: ($st.canDisable // true), clonedFrom: ($st.clonedFrom // ""),
      version: ($x.version // ""), author: ($x.author // ""), license: ($x.license // ""),
      url: ((if ($x.url // "") != "" then $x.url else ($remotes[$p.id] // "") end)
            | sub("^git@github.com:"; "https://github.com/") | sub("\\.git$"; ""))
    })' <<<"$catalog"
