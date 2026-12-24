import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activate } from ".";
import { CLANGD, DOCKERFILE, DOCKER_LAUNCHER, INSTALL, LAUNCHER } from "./clangd";
import type { MatrixPluginAPI } from "./matrix";
import { Server } from "./test/lsp";

let dir: string;
let bin: string;

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "matrix-cpp-")));
  bin = join(dir, "bin");
  mkdirSync(bin);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Puts a command on the PATH of `run`. */
function stub(name: string, body = `echo ${name} "$@"`) {
  writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
  chmodSync(join(bin, name), 0o755);
}

/** Runs a script as Matrix does, with only the stubs on PATH, and what `path` adds. */
function run(script: string, path = "") {
  const r = spawnSync("/bin/sh", ["-c", script, "clangd", "--log=error"], { env: { PATH: bin + path }, encoding: "utf8" });
  return { code: r.status, out: r.stdout.trim() };
}

it("registers clangd for C and C++", () => {
  const registerServer = vi.fn<MatrixPluginAPI["languages"]["registerServer"]>(() => () => {});
  activate({ languages: { registerServer } });
  expect(registerServer).toHaveBeenCalledExactlyOnceWith(CLANGD);
  expect(CLANGD.languages).toEqual(["c", "cpp"]);
});

it("has the same version in plugin.json and package.json", () => {
  const version = (f: string) => (JSON.parse(readFileSync(f, "utf8")) as { version: string }).version;
  expect(version("plugin.json")).toBe(version("package.json"));
});

describe("the launcher", () => {
  it("prefers the plain clangd", () => {
    stub("clangd");
    stub("clangd-19");
    expect(run(LAUNCHER)).toEqual({ code: 0, out: "clangd --log=error" });
  });

  it("falls back to the newest versioned one", () => {
    stub("clangd-9");
    stub("clangd-15");
    stub("clangd-18");
    expect(run(LAUNCHER)).toEqual({ code: 0, out: "clangd-18 --log=error" });
  });

  it("exits as a missing command does without any", () => {
    expect(run(LAUNCHER)).toEqual({ code: 127, out: "" });
  });

  it.skipIf(process.platform !== "darwin")("doesn't count a Mac's stub without the Command Line Tools", () => {
    stub("xcode-select", "exit 2");
    expect(run(LAUNCHER, ":/usr/bin").code).toBe(127);
  });
});

describe("the install command", () => {
  it("is one line that any shell takes as one quoted word", () => {
    expect(INSTALL).toMatch(/^sh -c '[^'\\!\n]*'$/);
  });

  it("fits in a line typed into a terminal, which macOS cuts at 1024 bytes", () => {
    // Matrix types "; exit" after it.
    expect(Buffer.byteLength(INSTALL)).toBeLessThan(1000);
  });

  it.each([
    ["apt-get", "apt-get update\napt-get install -y clangd"],
    ["dnf", "dnf install -y clang-tools-extra"],
    ["pacman", "pacman -S --needed clang"],
    ["zypper", "zypper install clang"],
    ["apk", "apk add clang-extra-tools"],
  ])("uses %s, without sudo for root", (manager, out) => {
    stub("sh", 'exec /bin/sh "$@"');
    stub("uname", "echo Linux");
    stub("id", "echo 0");
    stub(manager);
    expect(run(INSTALL)).toEqual({ code: 0, out });
  });

  it("uses sudo for anyone else", () => {
    stub("sh", 'exec /bin/sh "$@"');
    stub("uname", "echo Linux");
    stub("id", "echo 501");
    stub("sudo");
    stub("dnf");
    expect(run(INSTALL).out).toBe("sudo dnf install -y clang-tools-extra");
  });

  it("waits for the Command Line Tools on a Mac", () => {
    stub("sh", 'exec /bin/sh "$@"');
    stub("uname", "echo Darwin");
    stub("id", "echo 501");
    stub("sleep", `: > "${dir}/slept"`);
    stub("xcode-select", `case $1 in --install) echo asked;; -p) [ -e "${dir}/slept" ];; esac`);
    stub("xcrun", "exit 0");
    const r = run(INSTALL);
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/^asked\nWaiting/);
    expect(existsSync(join(dir, "slept"))).toBe(true);
  });

  it("says where to look without a package manager it knows", () => {
    stub("sh", 'exec /bin/sh "$@"');
    stub("uname", "echo Linux");
    stub("id", "echo 0");
    expect(run(INSTALL).code).toBe(1);
  });
});

describe("the launcher in Docker", () => {
  it("runs clangd as the workspace's owner", () => {
    stub("stat", "case $2 in %u) echo 1000;; %g) echo 100;; esac");
    stub("setpriv", 'echo "$HOME" "$@"');
    expect(run(DOCKER_LAUNCHER).out).toBe("/tmp --reuid 1000 --regid 100 --clear-groups clangd --log=error");
  });

  it("stays root when root owns it", () => {
    stub("stat", "echo 0");
    stub("clangd");
    expect(run(DOCKER_LAUNCHER).out).toBe("clangd --log=error");
  });
});

// ---------- with a real clangd ----------

const HEADER = "#pragma once\n#include <string>\nclass Greeter {\n public:\n  std::string greet(const std::string& name) const;\n};\n";
const SOURCE = '#include "greeter.h"\nstd::string Greeter::greet(const std::string& name) const { return "Hi " + name; }\n';
const MAIN = '#include "greeter.h"\nint main() {\n  Greeter g;\n  auto s = g.greet("Ada");\n  return undeclared;\n}\n';
const C = "#include <stdio.h>\nint main(void) { int *class = NULL; printf(\"%p\", (void *)class); return 0; }\n";

type Link = { uri?: string; targetUri?: string };

/** Checks what Matrix asks of a server, in a C and C++ project with a compile_commands.json. */
async function expectServed(server: Server) {
  const command = (file: string, compiler: string) => ({ directory: dir, file, arguments: [compiler, "-c", file] });
  writeFileSync(join(dir, "greeter.h"), HEADER);
  writeFileSync(join(dir, "greeter.cpp"), SOURCE);
  writeFileSync(join(dir, "main.cpp"), MAIN);
  writeFileSync(join(dir, "plain.c"), C);
  writeFileSync(join(dir, "compile_commands.json"), JSON.stringify([command("greeter.cpp", "c++"), command("main.cpp", "c++"), command("plain.c", "cc")]));
  try {
    const caps = await server.initialize();
    const offered = Object.keys(caps).filter((c) => caps[c]);
    expect(offered).toEqual(
      expect.arrayContaining(["completionProvider", "hoverProvider", "signatureHelpProvider", "definitionProvider", "documentFormattingProvider", "documentSymbolProvider"]),
    );

    const errors = (await server.open("main.cpp", "cpp", MAIN)).map((d) => d.message);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/undeclared/);
    // C, where `class` is a name like any other.
    expect(await server.open("plain.c", "c", C)).toEqual([]);
    // A C++ header, which Monaco calls C.
    expect(await server.open("greeter.h", "c", HEADER)).toEqual([]);

    const at = { textDocument: { uri: server.uri("main.cpp") }, position: { line: 3, character: 14 } };
    // Into a file that isn't open, which the background index finds.
    await vi.waitFor(
      async () => {
        const links = await server.request<Link[]>("textDocument/definition", at);
        expect(links.map((l) => l.targetUri ?? l.uri)).toEqual([server.uri("greeter.cpp")]);
      },
      { timeout: 30_000, interval: 250 },
    );
    const completion = await server.request<{ items: { label: string }[] }>("textDocument/completion", { ...at, position: { line: 3, character: 13 } });
    expect(completion.items.map((i) => i.label.trim())).toContainEqual(expect.stringMatching(/^greet\(/));
    expect(await server.stop()).toBe(0);
  } finally {
    server.kill();
  }
}

const hasClangd = spawnSync("sh", [...CLANGD.args.slice(0, 3), "--version"]).status === 0;

it.skipIf(!hasClangd)("serves a project", { timeout: 60_000 }, () => expectServed(new Server(CLANGD.command, CLANGD.args, dir)));

it.skipIf(!hasClangd)("reads a C++ header without a compile command as C++", { timeout: 60_000 }, async () => {
  const server = new Server(CLANGD.command, CLANGD.args, dir);
  try {
    await server.initialize();
    writeFileSync(join(dir, "greeter.h"), HEADER);
    expect(await server.open("greeter.h", "c", HEADER)).toEqual([]);
    await server.stop();
  } finally {
    server.kill();
  }
});

// Builds the image, so only where asked for, as in CI.
it.skipIf(!process.env.TEST_DOCKER)("serves a project in Docker, leaving no files of root's", { timeout: 600_000 }, async () => {
  const { image, args } = CLANGD.docker;
  execFileSync("docker", ["build", "--pull", "-t", image, "-"], { input: DOCKERFILE, stdio: ["pipe", "inherit", "inherit"] });
  // As Matrix runs it.
  await expectServed(new Server("docker", ["run", "--rm", "-i", "--init", "--security-opt", "label=disable", "-v", `${dir}:${dir}`, "-w", dir, image, CLANGD.command, ...args], dir));
  expect(statSync(join(dir, ".cache/clangd/index")).uid).toBe(statSync(dir).uid);
});
