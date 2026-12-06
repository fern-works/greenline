/** The dependency spine, executable (docs/CODE-STANDARDS.md §4).
 * Layers (dependencies point left): commons <- core <- shell, and
 * commons <- core <- corpus beside the shell: the corpus builds and
 * verifies the roster, and what runs in a workspace never imports it;
 * the readers module, greenline/readers, stands on the core alone.
 * This config binds; the book teaches it.
 */
module.exports = {
  forbidden: [
    {
      name: "no-circular",
      severity: "error",
      comment: "Circular dependencies hide ownership and break the spine.",
      from: {},
      to: { circular: true },
    },
    {
      name: "commons-depends-on-nothing",
      severity: "error",
      comment: "The commons layer is dependency-free within the tree.",
      from: { path: "^src/commons/" },
      to: { path: "^src/", pathNot: "^src/commons/" },
    },
    {
      name: "core-below-shell",
      severity: "error",
      comment: "Core is pure: it never imports the shell (I/O, process, CLI).",
      from: { path: "^src/core/" },
      to: { path: "^src/", pathNot: "^src/(commons|core)/" },
    },
    {
      name: "product-never-imports-corpus",
      severity: "error",
      comment: "What runs in a workspace (commons, core, shell) never imports the corpus code.",
      from: { path: "^src/(commons|core|shell)/" },
      to: { path: "^src/corpus/" },
    },
    {
      name: "readers-on-core",
      severity: "error",
      comment:
        "The readers module, greenline/readers, re-exports the core's pure readers: it imports only the core and the commons, never the shell or the corpus code.",
      from: { path: "^src/readers/" },
      to: { path: "^src/", pathNot: "^src/(commons|core|readers)/" },
    },
    {
      name: "corpus-above-core",
      severity: "error",
      comment: "The corpus code imports only commons, core and itself, never the shell.",
      from: { path: "^src/corpus/" },
      to: { path: "^src/", pathNot: "^src/(commons|core|corpus)/" },
    },
    {
      name: "processes-in-named-modules",
      severity: "error",
      comment:
        "A process starts only in the named shell modules (J-246): git in the store's shell half, src/shell/store.ts, and the other programs in src/shell/process.ts, processes.ts, browser.ts and inspect/view.ts; the gate's store-paths row holds that git starts in the store alone.",
      from: {
        path: "^src/(commons|core|shell|readers)/",
        pathNot: "^src/shell/(store|process|processes|browser|inspect/view)\\.ts$",
      },
      to: {
        dependencyTypes: ["core"],
        dependencyTypesNot: ["type-only"],
        path: "^(node:)?child_process$",
      },
    },
  ],
  options: { doNotFollow: { path: "node_modules" }, tsPreCompilationDeps: true },
};
