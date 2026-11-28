import assert from "node:assert/strict";
import vm from "node:vm";

async function loadScopes(handleRequest) {
  const source = await Deno.readTextFile(new URL("../project-scopes.js", import.meta.url));
  const locks = new Map();
  const context = {
    URL,
    navigator: { locks: { request(name, callback) {
      const pending = (locks.get(name) || Promise.resolve()).then(callback);
      locks.set(name, pending.catch(() => {}));
      return pending;
    } } },
    fetch: async (url, options) => {
      assert.equal(options.credentials, "include");
      return Response.json({ success: true, data: await handleRequest(new URL(url).pathname, JSON.parse(options.body)) });
    }
  };
  vm.runInNewContext(source, context);
  return context.PixmaxProjectScopes;
}

Deno.test("reads the signed-in Pixmax team's projects across pages and prefers the open workspace", async () => {
  const scopes = await loadScopes((path, request) => {
    assert.equal(path, "/user/api/project/v2/list");
    assert.equal(request.projectType, "TEAM");
    assert.equal(request.projectSetMode, "ALL");
    const data = request.pageIndex === 1
      ? [{ uuid: "iqoo", name: "iQOO 16", projectType: "TEAM" }]
      : [{ uuid: "vivo", name: "vivo Y700 PRO MAX", projectType: "TEAM" },
         { uuid: "personal", name: "Personal", projectType: "PERSONAL" }];
    return { data, totalPages: 2 };
  });

  const projects = await scopes.loadTeamProjects();
  const workspaceId = scopes.extractWorkspaceId("https://app.pixmax.cn/workspace/vivo?file=work");
  assert.equal(JSON.stringify(projects.map((project) => project.name)), '["iQOO 16","vivo Y700 PRO MAX"]');
  assert.equal(scopes.findProject(projects, workspaceId, "project-workspace-iqoo").name, "vivo Y700 PRO MAX");
  assert.equal(scopes.findProject(projects, "personal", "project-workspace-iqoo"), null);
});

Deno.test("selects the designated review canvas inside the project and preserves its member settings", async () => {
  const scopes = await loadScopes((path, request) => {
    assert.equal(path, "/user/api/project/file/tree");
    assert.equal(request.projectUuid, "vivo");
    return [
      { uuid: "ruby", name: "Ruby", type: "FILE" },
      { uuid: "folder", name: "Folder", type: "DIR", children: [
        { uuid: "review", name: "PixmaxHub 项目数据库-勿删", type: "FILE" }
      ] }
    ];
  });

  const project = await scopes.resolveProject({ id: "project-workspace-vivo", workspaceId: "vivo" }, {
    sharedLikesCanvasUrl: "https://app.pixmax.cn/workspace/iqoo?file=old",
    sharedLikesOwnerName: "Other project",
    sharedLikesProjectPreferences: { vivo: { ownerName: "Reviewer", color: "#123456" } }
  });
  assert.equal(project.canvasUrl, "https://app.pixmax.cn/workspace/vivo?file=review");
  assert.equal(project.ownerName, "Reviewer");
  assert.equal(project.color, "#123456");
});

Deno.test("ignores old links and similar names when the fixed review canvas is absent", async () => {
  const scopes = await loadScopes(() => [
    { uuid: "existing", name: "Old review board", type: "FILE" },
    { uuid: "similar", name: "PixmaxHub 项目数据库-勿删 副本", type: "FILE" },
    { uuid: "folder", name: "PixmaxHub 项目数据库-勿删", type: "DIR" }
  ]);
  const listed = { id: "project-workspace-vivo", workspaceId: "vivo" };
  const project = await scopes.resolveProject(listed, {
    sharedLikesProjects: [{
      workspaceId: "vivo", fileUuid: "existing", id: "project-file-existing",
      ownerName: "Reviewer", color: "#123456", enabled: false
    }]
  });
  assert.equal(project.fileUuid, "");
  assert.equal(project.canvasUrl, "");
  assert.equal(project.ownerName, "Reviewer");
  assert.match(project.canvasIssue, /当前项目没有/);
  assert.equal("enabled" in project, false);
});

Deno.test("selects each workspace's matching canvas independently and rejects duplicate matches", async () => {
  const teamFiles = {
    vivo: [{ uuid: "vivo-review", name: "PixmaxHub 项目数据库-勿删", type: "FILE" }],
    iqoo: [{ uuid: "iqoo-review", name: "PixmaxHub 项目数据库-勿删", type: "FILE" }]
  };
  const scopes = await loadScopes((_, request) => teamFiles[request.projectUuid]);
  const vivo = { id: "project-workspace-vivo", workspaceId: "vivo" };
  const iqoo = { id: "project-workspace-iqoo", workspaceId: "iqoo" };
  assert.equal((await scopes.resolveProject(vivo)).fileUuid, "vivo-review");
  assert.equal((await scopes.resolveProject(iqoo)).fileUuid, "iqoo-review");

  teamFiles.vivo.push({ uuid: "duplicate", name: "PixmaxHub 项目数据库-勿删", type: "FILE" });
  const duplicate = await scopes.resolveProject(vivo, {
    sharedLikesCanvasUrl: "https://app.pixmax.cn/workspace/vivo?file=vivo-review"
  }, { refresh: true });
  assert.equal(duplicate.fileUuid, "");
  assert.match(duplicate.canvasIssue, /多张/);
  assert.equal((await scopes.resolveProject(iqoo)).fileUuid, "iqoo-review");
});

Deno.test("creates the database in the selected project only when requested and reuses it on a second click", async () => {
  const old = { uuid: "old", name: "PixmaxHub · 团队评审", type: "FILE" };
  const canvases = [old];
  let createCount = 0;
  const scopes = await loadScopes((path, request) => {
    assert.equal(request.projectUuid, "vivo");
    if (path === "/user/api/project/file/tree") return canvases;
    assert.equal(path, "/user/api/project/file/create");
    assert.deepEqual(request, { projectUuid: "vivo", name: "PixmaxHub 项目数据库-勿删", type: "FILE" });
    createCount += 1;
    canvases.push({ uuid: "database", name: request.name, type: request.type });
    return "database";
  });
  const vivo = { id: "project-workspace-vivo", workspaceId: "vivo" };
  assert.equal((await scopes.resolveProject(vivo)).canvasMissing, true);
  assert.equal(createCount, 0);

  const created = await Promise.all([scopes.createProjectDatabase(vivo), scopes.createProjectDatabase(vivo)]);
  assert.equal(created[0].canvasUrl, "https://app.pixmax.cn/workspace/vivo?file=database");
  assert.equal(created[1].fileUuid, "database");
  assert.equal(createCount, 1);
  assert.deepEqual(canvases[0], old);
});

Deno.test("rechecks the file tree before creating and refuses to add a third matching canvas", async () => {
  const scopes = await loadScopes((path) => {
    assert.equal(path, "/user/api/project/file/tree");
    return [
      { uuid: "first", name: "PixmaxHub 项目数据库-勿删", type: "FILE" },
      { uuid: "second", name: "PixmaxHub 项目数据库-勿删", type: "FILE" }
    ];
  });
  await assert.rejects(() => scopes.createProjectDatabase({ workspaceId: "vivo" }), /多张/);
});

Deno.test("recognizes a database that was created even if the create request loses its response", async () => {
  const canvases = [];
  let creates = 0;
  const scopes = await loadScopes((path, request) => {
    if (path === "/user/api/project/file/tree") return canvases;
    creates += 1;
    canvases.push({ uuid: "database", name: request.name, type: request.type });
    throw new Error("response lost");
  });
  const result = await scopes.createProjectDatabase({ workspaceId: "vivo" });
  assert.equal(result.fileUuid, "database");
  assert.equal(creates, 1);
});
