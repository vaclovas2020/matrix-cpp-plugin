// How Matrix finds, starts and installs clangd.
import type { ServerSpec } from "./matrix";

/**
 * clangd's own defaults index the project in the background and run clang-tidy where a
 * .clang-tidy asks for it. Its log goes to stderr, whose end Matrix shows when a server
 * fails, so only errors are logged.
 */
export const CLANGD_ARGS = ["--log=error"];

/**
 * Starts the clangd on PATH, else the newest versioned one: Debian and Ubuntu's clangd-18
 * package, for one, has no plain `clangd`. A Mac without the Command Line Tools has a
 * /usr/bin/clangd too, but it is a stub that only asks to install them, so it doesn't count.
 * Nothing found exits as a missing command does (127), so Matrix offers the install.
 */
export const LAUNCHER = [
  "c=$(command -v clangd)",
  'if [ "$c" = /usr/bin/clangd ] && [ "$(uname)" = Darwin ] && ! xcode-select -p >/dev/null 2>&1; then c=; fi',
  'if [ -n "$c" ]; then exec clangd "$@"; fi',
  "v=40",
  'while [ "$v" -ge 10 ]; do',
  '  if command -v "clangd-$v" >/dev/null 2>&1; then exec "clangd-$v" "$@"; fi',
  "  v=$((v - 1))",
  "done",
  "exit 127",
].join("\n");

/**
 * Installs clangd with what the machine has: the Command Line Tools on a Mac, else the
 * distribution's package. Matrix types it into a terminal, whose shell may be any, so it is
 * one line for sh, in single quotes, and so has none inside, nor a backslash or an
 * exclamation mark. The Mac's installer is a window of its own, so the script waits for it:
 * Matrix looks for clangd again when the terminal ends.
 */
export const INSTALL = `sh -c '${[
  "has() { command -v $1 >/dev/null 2>&1; }",
  "s=sudo",
  'if [ "$(id -u)" = 0 ]; then s=; fi',
  'if [ "$(uname)" = Darwin ]; then xcode-select --install; echo "Waiting for the Command Line Tools: follow the window that opened on the Mac."; until xcode-select -p >/dev/null 2>&1 && xcrun -f clangd >/dev/null 2>&1; do sleep 5; done',
  "elif has apt-get; then $s apt-get update; $s apt-get install -y clangd",
  "elif has dnf; then $s dnf install -y clang-tools-extra",
  "elif has pacman; then $s pacman -S --needed clang",
  "elif has zypper; then $s zypper install clang",
  "elif has apk; then $s apk add clang-extra-tools",
  'else echo "No known package manager here. See https://clangd.llvm.org/installation" >&2; exit 1; fi',
].join("; ")}'`;

/**
 * Debian rather than Alpine, as most projects are written for glibc, with g++ for the C and
 * C++ standard libraries' headers.
 */
export const DOCKERFILE = [
  "FROM docker.io/library/debian:stable-slim",
  "RUN apt-get update && apt-get install -y --no-install-recommends clangd g++ && rm -rf /var/lib/apt/lists/*",
  "",
].join("\n");

/**
 * clangd keeps its index in the project (.cache/clangd), and a container runs as root, so
 * on Linux root would own those files. It runs as the workspace's owner instead. That is
 * root already in Podman without root, where it stands for the user.
 */
export const DOCKER_LAUNCHER = [
  "u=$(stat -c %u .)",
  "g=$(stat -c %g .)",
  'if [ "$u" = 0 ]; then exec clangd "$@"; fi',
  "export HOME=/tmp",
  'exec setpriv --reuid "$u" --regid "$g" --clear-groups clangd "$@"',
].join("\n");

export const CLANGD = {
  id: "clangd",
  name: "clangd",
  // Monaco counts .h files as C. clangd goes by the file's name and compile command, not by
  // this, so C++ headers work.
  languages: ["c", "cpp"],
  command: "sh",
  // The word after the script is its $0.
  args: ["-c", LAUNCHER, "clangd", ...CLANGD_ARGS],
  install: { command: INSTALL, label: "Install clangd" },
  docker: {
    image: "matrix-lsp/clangd",
    dockerfile: DOCKERFILE,
    args: ["-c", DOCKER_LAUNCHER, "clangd", ...CLANGD_ARGS],
  },
} satisfies ServerSpec;
