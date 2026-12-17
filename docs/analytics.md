# Repository analytics

Analytics use the selected commit. Source views read only pinned Git blobs; they
never install, import, or execute the selected repository.

## Knowledge bus factor

- A replay commit carries its SHA, Git author display name, an opaque author ID,
  and changed paths. The server keys the ID to the normalized author email with
  a per-process secret; the raw email is not sent to the browser. If no email
  is present, the normalized name is a fallback, not a verified identity.
- A path maps to a top-level folder (or the repository root). Common monorepo
  containers use the next segment, such as `packages/core` or `apps/web`.
- For each commit through the selected frame, group changed paths by module.
  Count one touch per commit, per module, attributed to the Git author.
  A commit that touches 50 files in one module still contributes only one touch.
- Each module has a touch count and a sorted contributor list with per-author
  counts and shares. The estimated factor is the smallest number of authors
  accounting for **strictly more than half** of its touches. A factor of one
  highlights concentrated activity, not proof that only one person knows it.
  Unknown authors count toward the total and may make a factor indeterminate.
- First-parent history is bounded to the imported replay. Reviews, pair
  programming, merge-side commits, separate email aliases, and knowledge that
  never reached a commit are not measured. Treat sparse histories cautiously.

## Source coverage

The dependency and complexity panels sample a bounded set of eligible text files
from the selected snapshot. Coverage and unavailable files are displayed in the UI
so missing edges or unscored files are not mistaken for a clean result.

## Dependencies

Static inference recognizes relative JavaScript and TypeScript imports/re-exports,
`require` calls, and literal JavaScript dynamic imports. It skips type-only
imports, aliases, external packages, computed imports and TypeScript dynamic
imports, and leaves ambiguous resolutions unresolved. These links do not prove
that modules loaded in an actual run.

Under **Optional runtime trace**, load a JSON array (up to 1,000 links and 96 KiB)
such as `[{"from":"src/index.js","to":"src/worker.js"}]`. Both paths must be
in the selected snapshot. Trace data stays in the browser and is not verified
against an execution log. Circular groups can contain inferred, observed, or
both kinds of links; they are not proof of a runtime failure.

## Complexity heatmap

A lexical, dependency-free heuristic scores recognized JavaScript, TypeScript,
and Python functions. Each function scores its detected decision tokens plus
one point for every ten lines of code. A file uses its highest function score:
low 0–4, medium 5–9, high 10–19, very high 20+. Unsupported and unrecognized
syntax is not treated as low complexity. This is not a full parser or a formal
cyclomatic-complexity measurement.

Each source view reads at most 60 eligible files, sampled across modules, with
the existing 256 KiB server preview limit. Common generated and dependency
folders are excluded. No source text or trace is sent to a third-party service.
