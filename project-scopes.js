"use strict";

(() => {
  const ORIGIN = "https://app.pixmax.cn";
  const REVIEW_CANVAS_NAME = "PixmaxHub 项目数据库-勿删";
  const CACHE_TTL = 30000;
  const fileRequests = new Map();
  let projectRequest;

  function extractWorkspaceId(value) {
    try {
      const url = new URL(String(value || ""));
      const match = url.origin === ORIGIN && url.pathname.match(/^\/workspace\/([^/]+)\/?$/i);
      return match ? decodeURIComponent(match[1]).trim() : "";
    } catch {
      return "";
    }
  }

  function extractFileUuid(value) {
    try {
      return new URL(String(value || "")).searchParams.get("file")?.trim() || "";
    } catch {
      return "";
    }
  }

  async function requestPixmax(path, body) {
    const response = await fetch(`${ORIGIN}/user/api${path}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (response.status === 401 || response.status === 403) {
      throw new Error("请先登录 Pixmax，并确认当前账号有团队项目的访问权限。");
    }
    const result = await response.json();
    if (!response.ok || !result.success) {
      throw new Error(result.errMessage || result.errCode || "Pixmax 请求失败，请稍后重试。");
    }
    return result.data;
  }

  function cacheRequest(load, previous) {
    if (previous && previous.expiresAt > Date.now()) return previous;
    const entry = { expiresAt: Infinity, result: null };
    entry.result = load().then(
      (data) => {
        entry.expiresAt = Date.now() + CACHE_TTL;
        return data;
      },
      (error) => {
        entry.expiresAt = 0;
        throw error;
      }
    );
    return entry;
  }

  async function fetchTeamProjects() {
    const pageSize = 50;
    const projects = new Map();
    for (let pageIndex = 1; ; pageIndex += 1) {
      const page = await requestPixmax("/project/v2/list", {
        pageIndex,
        pageSize,
        projectType: "TEAM",
        projectSetMode: "ALL",
        orderColumn: "UPDATE_TIME",
        orderType: "DESC"
      });
      if (!Array.isArray(page?.data)) throw new Error("无法读取 Pixmax 团队项目列表。");
      for (const entry of page.data) {
        if (!entry.uuid || (entry.projectType && entry.projectType !== "TEAM")) continue;
        const workspaceId = entry.uuid;
        projects.set(workspaceId, {
          id: `project-workspace-${workspaceId}`,
          workspaceId,
          name: entry.name?.trim() || workspaceId
        });
      }
      if (!page.data.length ||
          (Number(page.totalPages) > 0 ? pageIndex >= Number(page.totalPages) : page.data.length < pageSize)) {
        return [...projects.values()];
      }
    }
  }

  function loadTeamProjects({ refresh = false } = {}) {
    projectRequest = cacheRequest(fetchTeamProjects, refresh ? null : projectRequest);
    return projectRequest.result;
  }

  function findProject(projects, workspaceId = "", preferredProjectId = "", options = {}) {
    if (workspaceId) return projects.find((project) => project.workspaceId === workspaceId) || null;
    if (!preferredProjectId) return null;
    return projects.find((project) => {
      if (project.id === preferredProjectId) return true;
      const legacy = getLegacySettings(project, options);
      const legacyFileUuid = legacy.fileUuid || extractFileUuid(legacy.canvasUrl);
      return legacy.id === preferredProjectId ||
        (legacyFileUuid && `project-file-${legacyFileUuid}` === preferredProjectId);
    }) || null;
  }

  function listCanvases(tree) {
    if (!Array.isArray(tree)) throw new Error("无法读取团队项目的画布列表。");
    return tree.flatMap((entry) => [
      ...(entry.type === "FILE" && entry.uuid ? [entry] : []),
      ...listCanvases(entry.children ?? [])
    ]);
  }

  function getLegacySettings(project, options) {
    const previous = (Array.isArray(options.sharedLikesProjects) ? options.sharedLikesProjects : []).find((entry) =>
      (entry.workspaceId || extractWorkspaceId(entry.canvasUrl)) === project.workspaceId
    );
    if (previous) return previous;
    if (extractWorkspaceId(options.sharedLikesCanvasUrl) !== project.workspaceId) return {};
    return {
      canvasUrl: options.sharedLikesCanvasUrl,
      color: options.sharedLikesColor,
      fileUuid: options.sharedLikesFileUuid,
      id: options.sharedLikesActiveProjectId === "project-haiyue" ? options.sharedLikesActiveProjectId : "",
      ownerName: options.sharedLikesOwnerName
    };
  }

  async function resolveProject(project, options = {}, { refresh = false } = {}) {
    if (!project) return null;
    const { workspaceId } = project;
    const request = cacheRequest(
      () => requestPixmax("/project/file/tree", { projectUuid: workspaceId }).then(listCanvases),
      refresh ? null : fileRequests.get(workspaceId)
    );
    fileRequests.set(workspaceId, request);
    const canvases = await request.result;
    const legacy = getLegacySettings(project, options);
    const designated = canvases.filter((canvas) => canvas.name === REVIEW_CANVAS_NAME);
    const canvas = designated.length === 1 ? designated[0] : null;
    const fileUuid = canvas?.uuid || "";
    const preferences = options.sharedLikesProjectPreferences?.[workspaceId] || {};
    return {
      ...project,
      canvasUrl: fileUuid
        ? `${ORIGIN}/workspace/${encodeURIComponent(workspaceId)}?file=${encodeURIComponent(fileUuid)}`
        : "",
      canvasName: canvas?.name || "",
      canvasMissing: designated.length === 0,
      color: preferences.color ?? legacy.color ?? "#ff3864",
      fileUuid,
      ownerName: preferences.ownerName ?? legacy.ownerName ?? "",
      canvasIssue: fileUuid ? "" : designated.length > 1
        ? `项目里有多张「${REVIEW_CANVAS_NAME}」画布，请保留一个唯一名称。`
        : `当前项目没有名为「${REVIEW_CANVAS_NAME}」的画布。`
    };
  }

  async function createProjectDatabase(project, options = {}) {
    if (!project?.workspaceId) throw new Error("请先选择 Pixmax 团队项目。");

    return navigator.locks.request(`pixmaxhub-project-database:${project.workspaceId}`, async () => {
      const current = await resolveProject(project, options, { refresh: true });
      if (current.fileUuid) return current;
      if (!current.canvasMissing) throw new Error(current.canvasIssue);

      try {
        await requestPixmax("/project/file/create", {
          projectUuid: project.workspaceId,
          name: REVIEW_CANVAS_NAME,
          type: "FILE"
        });
      } catch (error) {
        // A lost response can still mean the platform created the canvas.
        const latest = await resolveProject(project, options, { refresh: true }).catch(() => null);
        if (latest?.fileUuid) return latest;
        if (latest && !latest.canvasMissing) throw new Error(latest.canvasIssue);
        throw error;
      }

      const updated = await resolveProject(project, options, { refresh: true });
      if (updated.fileUuid) return updated;
      throw new Error(updated.canvasMissing ? "已提交创建，请刷新项目列表确认结果。" : updated.canvasIssue);
    });
  }

  const api = { extractWorkspaceId, extractFileUuid, loadTeamProjects, findProject, resolveProject, createProjectDatabase };
  globalThis.PixmaxProjectScopes = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
