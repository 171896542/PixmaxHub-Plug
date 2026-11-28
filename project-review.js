"use strict";

(() => {
  const origin = "https://app.pixmax.cn";
  const boardName = "PixmaxHub · 团队评审";
  const ownerMarker = "PIXMAX_CANVAS_CLONER_LIKES_V1";
  const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

  function workspaceId(sourceUrl) {
    try {
      const url = new URL(sourceUrl);
      const id = url.pathname.split("/")[2];
      return url.origin === origin && url.pathname.startsWith("/workspace/") && uuidPattern.test(id) ? id : "";
    } catch {
      return "";
    }
  }

  function boardPage(sourceUrl) {
    const id = workspaceId(sourceUrl);
    return id ? `likes.html?workspace=${encodeURIComponent(id)}` : "likes.html";
  }

  function legacySettings(options, id, baseStorageKey) {
    const projects = options.sharedLikesProjects;
    if (!Array.isArray(projects) || !projects.length) return { ...options, localStorageKey: baseStorageKey };
    const project = id
      ? projects.find((entry) => (entry.workspaceId || workspaceId(entry.canvasUrl)) === id)
      : projects.find((entry) => entry.id === options.sharedLikesActiveProjectId) || projects[0];
    if (!project) {
      return { ...options, sharedLikesEnabled: false, localStorageKey: baseStorageKey + ":project:workspace-" + id };
    }
    return {
      ...options,
      sharedLikesEnabled: project.enabled,
      sharedLikesFileUuid: project.fileUuid,
      sharedLikesOwnerName: project.ownerName,
      sharedLikesColor: project.color,
      localStorageKey: baseStorageKey + ":project:" + project.id
    };
  }

  async function apiPost(path, body) {
    const response = await fetch(`${origin}/user/api${path}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    const result = await response.json();
    if (!response.ok || !result.success) {
      const error = new Error(result.errMessage || result.errCode || `Pixmax 请求失败：${path}`);
      error.code = result.errCode;
      throw error;
    }
    return result.data;
  }

  async function findBoard(id, post = apiPost) {
    if (!uuidPattern.test(id)) return null;
    const files = await post("/project/file/tree", { projectUuid: id });
    if (!Array.isArray(files)) throw new Error("无法识别 Pixmax 项目画布列表。");
    const boards = files.filter((file) => file.type === "FILE" && file.name === boardName
      && !file.parentUuid && uuidPattern.test(file.uuid));
    if (boards.length > 1) throw new Error("项目中有多个同名评审画布，请项目管理员核对。");
    return boards[0] || null;
  }

  async function enableBoard(id, post = apiPost) {
    const existing = await findBoard(id, post);
    if (existing) return existing;
    if (!uuidPattern.test(id)) throw new Error("请先打开 Pixmax 项目。");
    const project = await post("/project/get", { uuid: id });
    if (project?.currentUserProjectRole?.code !== "ADMIN") {
      throw new Error("请由 Pixmax 项目管理员启用团队评审。");
    }
    try {
      await post("/project/file/create", { projectUuid: id, name: boardName, type: "FILE" });
    } catch (error) {
      const created = await findBoard(id, post);
      if (created) return created;
      throw error;
    }
    const created = await findBoard(id, post);
    if (!created) throw new Error("已提交创建评审画布，刷新项目后检查。");
    return created;
  }

  async function loadTarget(id, color, post) {
    const board = await findBoard(id, post);
    if (!board) return null;
    const account = await post("/user/info", {});
    if (!account?.unionId) throw new Error("请登录 Pixmax 后再打开团队评审。");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(account.unionId));
    const accountKey = Array.from(new Uint8Array(digest).slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const fileUuid = board.uuid;
    const canvas = await post("/canvas/get", { fileUuid });
    const names = (canvas.nodes || []).map((node) => {
      const parts = String(node.nodeText || "").split(`\n${ownerMarker}\n`);
      if (parts.length !== 2) return "";
      try {
        const record = JSON.parse(parts[1]);
        return record.version === 1 && Array.isArray(record.items) ? String(record.ownerName || "") : "";
      } catch {
        return "";
      }
    });
    const suffix = ` · ${accountKey}`;
    const name = String(account.name || "Pixmax 成员").replace(/[\r\n]/g, " ").trim().slice(0, 32);
    const existingName = names.find((owner) => owner.endsWith(suffix));
    return {
      canvas,
      target: { enabled: true, fileUuid, ownerName: existingName || name + suffix, color, hasOwner: Boolean(existingName) }
    };
  }

  async function resolve(id, color, post = apiPost) {
    return (await loadTarget(id, color, post))?.target || null;
  }

  async function ensureOwner(id, color, post = apiPost) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const loaded = await loadTarget(id, color, post);
      if (!loaded) return null;
      const { target, canvas } = loaded;
      if (target.hasOwner) return target;
      const { fileUuid, ownerName } = target;
      const node = {
        uuid: crypto.randomUUID(),
        type: "BASE_TEXT",
        metaData: JSON.stringify({
          data: { label: ownerName },
          position: { x: 320, y: (canvas.nodes || []).length * 180 },
          measured: { width: 260, height: 140 },
          width: 260,
          height: 140
        }),
        nodeText: [ownerName, ownerMarker, JSON.stringify({
          version: 1, ownerName, color, settings: {}, items: [], updatedAt: new Date().toISOString()
        })].join("\n")
      };
      try {
        await post("/canvas/node/batch", {
          fileUuid, baseRevision: canvas.revision, create: [node], update: [], delete: []
        });
        return target;
      } catch (error) {
        if (error.code !== "Canvas.Revision.Conflict" || attempt === 2) throw error;
      }
    }
  }

  globalThis.PixmaxProjectReview = { workspaceId, boardPage, legacySettings, apiPost, findBoard, enableBoard, resolve, ensureOwner };
})();

