import QtQuick
import Quickshell
import Quickshell.Io
import "../core/Packages.js" as Packages

// Packages: every sync package plus the installed state and the AUR names,
// as one Packages store (see Packages.js: ~150k live objects slowed every
// search in the shell). services/package-store.sh builds it in its own
// process (~1 s): parsing and sorting that many rows in the shell's JS engine
// froze the shell for seconds. Here the output is only cut into strings.
//
// Opening the view checks pacman's database times (one stat) and rebuilds
// only when they changed: an install, a removal, a -Sy. The AUR name list
// (`yay -Sl aur`, ~2.5 s) is cached in <cache>/aur-names.txt and refreshed in
// the background when it is over 12 hours old. Details (`pacman -Si` /
// `yay -Si`) are fetched for the selected row only and kept until the next
// rebuild. Every command line here is constant apart from a package name
// taken from the store; no user text reaches a process.
Item {
  id: source

  property string cacheDir: ""
  readonly property string aurList: source.cacheDir ? source.cacheDir + "/aur-names.txt" : ""

  property var store: Packages.emptyStore()
  property var info: ({})
  property bool aurAvailable: false
  readonly property bool loading: buildProc.running || stampProc.running
  readonly property bool aurLoading: aurProc.running
  signal loaded()
  signal infoLoaded(string key)

  property string stamp: ""
  property bool rebuildQueued: false

  // Cheap: one stat, plus the AUR list refresh when it is stale.
  function refresh() {
    if (!source.cacheDir) return
    if (!stampProc.running) stampProc.running = true
    if (!aurProc.running) aurProc.running = true
  }

  function rebuild() {
    if (buildProc.running) { source.rebuildQueued = true; return }
    buildProc.running = true
  }

  property var queue: []
  property string fetching: ""

  // A package from the store, never typed text. Called from the detail
  // pane's binding, so the state change waits for the binding to finish
  // (changing what it reads while it runs is a binding loop).
  function fetchInfo(pkg) {
    if (!pkg || pkg.repo === "local" || !Packages.NAME_PATTERN.test(pkg.name)) return
    var key = pkg.repo + "/" + pkg.name
    Qt.callLater(function() {
      if (source.info[key] || source.fetching === key) return
      // Only the latest selection matters: drop anything still waiting.
      source.queue = [key]
      if (!details.running) source.next()
    })
  }

  function next() {
    if (!source.queue.length) { source.fetching = ""; return }
    source.fetching = source.queue.shift()
    details.command = source.fetching.indexOf("aur/") === 0
      ? ["yay", "-Si", "--", source.fetching]
      : ["pacman", "-Si", "--", source.fetching]
    details.running = true
  }

  // Install, update or remove in Omarchy's presentation terminal.
  function run(action, pkg) {
    var cmd = Packages.command(action, pkg)
    if (!cmd) return false
    Quickshell.execDetached(["omarchy-launch-floating-terminal-with-presentation", cmd])
    return true
  }

  Process {
    id: stampProc
    environment: ({ OMACAST_AUR_LIST: source.aurList })
    command: ["bash", "-c", "stat -c %Y /var/lib/pacman/local /var/lib/pacman/sync/*.db \"$OMACAST_AUR_LIST\" 2>/dev/null | tr '\\n' ' '"]
    stdout: StdioCollector {
      onStreamFinished: {
        var next = text.trim()
        if (next && next === source.stamp && source.store.count) return
        source.stamp = next
        source.rebuild()
      }
    }
  }

  Process {
    id: buildProc
    command: ["bash", decodeURIComponent(Qt.resolvedUrl("package-store.sh").toString().replace(/^file:\/\//, ""))]
    environment: ({ OMACAST_AUR_LIST: source.aurList })
    stdout: StdioCollector {
      onStreamFinished: {
        var next = Packages.parseStore(text)
        if (next.count) {
          source.store = next
          source.aurAvailable = next.repos.indexOf("aur") >= 0
          source.info = ({})
          source.loaded()
        }
        if (source.rebuildQueued) { source.rebuildQueued = false; Qt.callLater(source.rebuild) }
      }
    }
  }

  // Refreshes the cached AUR list when it is missing or over 12 hours old,
  // and prints "updated" when it did. No yay: nothing, and no AUR.
  Process {
    id: aurProc
    environment: ({ OMACAST_AUR_LIST: source.aurList })
    command: ["bash", "-c", "f=$OMACAST_AUR_LIST; command -v yay >/dev/null || exit 0; [[ -s $f && -n $(find \"$f\" -mmin -720 2>/dev/null) ]] && exit 0; umask 077; LC_ALL=C yay -Sl aur >\"$f.tmp\" 2>/dev/null && [[ -s $f.tmp ]] && mv \"$f.tmp\" \"$f\" && echo updated; rm -f \"$f.tmp\""]
    stdout: StdioCollector {
      onStreamFinished: if (text.indexOf("updated") >= 0) source.rebuild()
    }
  }

  Process {
    id: details
    environment: ({ LC_ALL: "C" })
    stdout: StdioCollector {
      onStreamFinished: {
        var key = source.fetching
        if (key) {
          var next = Object.assign({}, source.info)
          next[key] = Packages.parseInfo(text)
          source.info = next
          source.infoLoaded(key)
        }
        Qt.callLater(source.next)
      }
    }
  }
}
