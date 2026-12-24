# C/C++ for Matrix

A [Matrix](https://github.com/vaclovas2020/matrix) plugin for C and C++. It runs
[clangd](https://clangd.llvm.org) where the workspace is, on the SSH host when one is
connected, else on this Mac, and adds:

- errors and warnings, also clang-tidy's where the project has a `.clang-tidy`
- completion, hover and signature help
- go to definition, also into files that aren't open
- Format Document, in the project's `.clang-format` style
- the outline (⇧⌘O)

It serves the files Matrix knows as C or C++: `.c`, `.h`, `.cpp`, `.cc`, `.cxx`, `.hpp`, `.hh`
and `.hxx`. It needs Matrix 1.10.0 or later.

## Install

From the marketplace, on Matrix's Plugins page, once it is listed there. Or build it and pick
the `dist` folder, or the zip, in **Plugins › Install from File…**.

### clangd

The plugin runs the `clangd` in the login shell's `PATH`, else the newest versioned one, such
as `clangd-18`. When there is none, Matrix offers to:

- **Install clangd**: the Command Line Tools on a Mac, else the package of apt, dnf, pacman,
  zypper or apk, with `sudo` unless you are root.
- **Run in Docker** (or Podman): builds an image of Debian with clangd and g++. Only the
  workspace is in the container, so libraries installed elsewhere on the machine aren't found.
  Neither are a Mac's SDK headers: on a Mac, clangd on the machine itself is the better choice.

## Set up a project

clangd needs to know how the files are compiled. Without that it guesses, and `#include`s of
the project's own folders or of libraries show as errors. It looks for a
`compile_commands.json` in the folders above a file, and in a `build` folder in them:

- **CMake**: `cmake -B build -DCMAKE_EXPORT_COMPILE_COMMANDS=ON`
- **Meson**: `meson setup build` writes it by itself
- **Make** and others: `bear -- make`

A small project can have a `compile_flags.txt` instead, with a flag on each line:

```
-std=c++20
-Iinclude
```

For a build folder of another name, and other settings, add a
[`.clangd`](https://clangd.llvm.org/config) file:

```yaml
CompileFlags:
  CompilationDatabase: out/debug
```

clangd keeps its index of the project in `.cache/clangd`, which belongs in `.gitignore`.

## Develop

```sh
npm install
npm test           # vitest; the tests with a real clangd are skipped without one
npm run typecheck
npm run lint
npm run build      # dist/: plugin.json and index.js
npm run zip        # cpp-<version>.zip
```

`TEST_DOCKER=1 npm test` also builds the Docker image and runs clangd in it, as CI does.

`src/clangd.ts` says how clangd is found, started and installed. Matrix does the rest, through
`api.languages.registerServer`.

## Release

Raise `version` in `plugin.json` and `package.json`, then push a tag `v<version>`. The
release workflow tests, builds and publishes a GitHub release with `cpp-<version>.zip`
attached, which the marketplace picks up.
