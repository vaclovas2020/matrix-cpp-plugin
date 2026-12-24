// The C/C++ plugin for Matrix: runs clangd where the workspace is, for errors, completion,
// hover, go to definition, signature help, formatting and the outline.
import { CLANGD } from "./clangd";
import type { MatrixPluginAPI } from "./matrix";

export function activate(api: MatrixPluginAPI) {
  api.languages.registerServer(CLANGD);
}
