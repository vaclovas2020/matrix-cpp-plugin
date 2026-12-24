// The part of Matrix's plugin API this plugin uses (docs/plugins.md in the Matrix repository).
// Matrix hands it to activate(); nothing here is bundled from the app.

/** A language server, which Matrix runs where the workspace is. */
export interface ServerSpec {
  id: string;
  /** Shown in the status bar and in messages. */
  name: string;
  /** Monaco's ids of the languages it serves. */
  languages: string[];
  command: string;
  args?: string[];
  /** How to install it, offered when it isn't found. */
  install?: { command: string; label?: string };
  /** How to run it in Docker or Podman, which Matrix offers too. */
  docker?: { image: string; dockerfile: string; command?: string; args?: string[] };
}

export interface MatrixPluginAPI {
  languages: { registerServer(server: ServerSpec): () => void };
}
