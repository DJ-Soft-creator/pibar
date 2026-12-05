// Which project a session belongs to: pure logic over the project list (AppConfig.projects). The cards are drawn in
// src/main/projects.ts, the chat view of a session follows its project (SessionTab.viewMode). Only main projects
// match by folder; a subproject takes sessions through their meta (src/shared/subprojects.ts).

import type { Project } from "./api";
import { inFolder } from "./format";

/**
 * Main project a session belongs to: same host and the working folder lies in the project's folder. With overlapping
 * projects the innermost (longest) folder wins. Subprojects share their main project's folder and never match here.
 */
export function projectAt(list: Project[], hostId: string, cwd: string): Project | undefined {
  let best: Project | undefined;
  for (const p of list) {
    if (p.parentId || p.hostId !== hostId || !inFolder(cwd, p.dir)) continue;
    if (!best || p.dir.length > best.dir.length) best = p;
  }
  return best;
}
