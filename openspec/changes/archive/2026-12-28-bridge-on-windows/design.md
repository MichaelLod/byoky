# Design

## Context

A browser starts the bridge through a small file that names it. On macOS and Linux the browser looks in a folder of its own; on Windows it reads the file's path from the registry. The file names a program: on macOS and Linux a shell script that starts node with full paths, because browsers don't have the user's PATH.

## Decisions

**One file for all Chromium browsers, in `~/.byoky-bridge/hosts/`.** Each installed browser gets a key of its own under `HKCU`, which needs no administrator. Chromium builds without a key of their own fall back to Chrome's ([Microsoft documents it for Edge](https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/developer-guide/native-messaging)); Brave and Vivaldi document nothing, so Chrome's key is written for them too.

**A `.bat` starts node.** It switches to UTF-8 first: otherwise Windows reads the paths in it in an old character set, and a user called Jürgen has a bridge that never starts.

**No shell between `run` and the tool.** Tools installed by npm are `.cmd` files on Windows, which node can't start directly, and `cmd` would read quotes, `&` and `%` in the user's arguments its own way. Those files only start a script or program with node, so `run` reads which one and starts that. A `.cmd` that does something else goes through `cmd` with everything escaped. The folder the user is in isn't searched, unlike in `cmd`: a repository could hold a `claude.cmd`.

**The registry stays out of the shared file.** The OpenClaw plugin contains `native-manifest.ts`, and OpenClaw refuses plugins that start programs. The caller passes in how to write the registry; the plugin doesn't, and says which command to run instead.

## Risks / Trade-offs

- [No Windows computer here] → GitHub's Windows machines run the tests and the end-to-end flow with a real Chromium. Edge, Brave, Vivaldi and Firefox are covered by their documented or shared mechanism, not by a run.
