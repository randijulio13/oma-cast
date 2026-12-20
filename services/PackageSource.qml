import QtQuick
import Quickshell
import Quickshell.Io
import "../core/Packages.js" as Packages

// Packages: the sync repos (`pacman -Ss`, ~170 ms for ~16k packages) plus the
// installed state (`pacman -Qqe`, `pacman -Qm`). Opening the view only checks
// pacman's database times and reloads when they changed (an install, a
// removal, a -Sy), because parsing and merging ~150k rows stalls the shell's
// UI thread. The AUR name list (`yay -Sl aur`, ~2.5 s for ~130k names) loads
// in the background and is kept for aurTtlMs. Details
// (`pacman -Si` / `yay -Si`) are fetched for the selected row only and kept
// until the next reload. Every command line here is constant apart from a
// package name taken from those lists.
Item {
  id: source

  readonly property int aurTtlMs: 12 * 60 * 60 * 1000

  property var packages: []
  // "repo/name" → package, so the selected row's lookup isn't a scan.
  property var byKey: ({})
  property var repoList: []
  property var info: ({})
  property bool aurAvailable: false
  readonly property bool loading: repoProc.running || explicitProc.running || foreignProc.running
  readonly property bool aurLoading: aurProc.running
  signal loaded()
  signal infoLoaded(string key)

  property var repoPkgs: []
  property var aurPkgs: []
  property real aurLoadedAt: 0
  property var explicit: ({})
  property var foreign: ({})
  property int pending: 0

  property string stamp: ""

  // Cheap: one stat. The lists reload only when pacman's databases changed.
  function refresh() {
    if (!stampProc.running) stampProc.running = true
    if (!aurProc.running && Date.now() - source.aurLoadedAt > source.aurTtlMs) aurProc.running = true
  }

  function reload() {
    if (source.loading) return
    source.pending = 3
    repoProc.running = true
    explicitProc.running = true
    foreignProc.running = true
  }

  function partDone() {
    source.pending = Math.max(0, source.pending - 1)
    if (source.pending === 0) source.rebuild()
  }

  function rebuild() {
    var merged = Packages.merge(source.repoPkgs, source.aurPkgs, source.foreign, source.explicit)
    source.byKey = Packages.index(merged)
    source.packages = merged
    source.repoList = Packages.repos(source.packages)
    source.info = ({})
    source.loaded()
  }

  property var queue: []
  property string fetching: ""

  // A package from the lists, never typed text. Called from the detail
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
    command: ["bash", "-c", "stat -c %Y /var/lib/pacman/local /var/lib/pacman/sync/*.db 2>/dev/null | tr '\\n' ' '"]
    stdout: StdioCollector {
      onStreamFinished: {
        var next = text.trim()
        if (next && next === source.stamp && source.packages.length) return
        source.stamp = next
        source.reload()
      }
    }
  }

  Process {
    id: repoProc
    command: ["pacman", "-Ss"]
    environment: ({ LC_ALL: "C" })
    stdout: StdioCollector {
      onStreamFinished: { source.repoPkgs = Packages.parseSearch(text); source.partDone() }
    }
  }

  Process {
    id: explicitProc
    command: ["pacman", "-Qqe"]
    environment: ({ LC_ALL: "C" })
    stdout: StdioCollector {
      onStreamFinished: {
        var names = {}
        text.split("\n").forEach(function(n) { if (n) names[n] = true })
        source.explicit = names
        source.partDone()
      }
    }
  }

  Process {
    id: foreignProc
    command: ["pacman", "-Qm"]
    environment: ({ LC_ALL: "C" })
    stdout: StdioCollector {
      onStreamFinished: { source.foreign = Packages.parseInstalled(text); source.partDone() }
    }
  }

  // No yay, no AUR: the filter then only offers the sync repos.
  Process {
    id: aurProc
    command: ["bash", "-c", "command -v yay >/dev/null || exit 127; exec yay -Sl aur"]
    environment: ({ LC_ALL: "C" })
    stdout: StdioCollector {
      onStreamFinished: {
        var list = Packages.parseAurList(text)
        source.aurAvailable = list.length > 0
        if (list.length) { source.aurPkgs = list; source.aurLoadedAt = Date.now() }
        if (!source.loading && source.pending === 0) source.rebuild()
      }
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
