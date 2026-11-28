import "./../project-review.js";

const review = globalThis.PixmaxProjectReview;
const workspace = "e07c0760-a15d-4eb3-8c79-2de26bc452f5";
const file = "2a64426c-ea07-4bed-b2a9-5ac6855e824d";

Deno.test("binds two Pixmax identities to the same board with separate owner records", async () => {
  let board = null;
  let revision = 0;
  const nodes = [];
  const forAccount = (account, role) => async (path, body) => {
    switch (path) {
      case "/project/file/tree":
        if (body.projectUuid !== workspace) throw new Error("Unexpected workspace");
        return board ? [board] : [];
      case "/project/get":
        return { currentUserProjectRole: { code: role } };
      case "/project/file/create":
        board = { uuid: file, name: body.name, type: body.type };
        return board;
      case "/user/info":
        return { unionId: account, name: "同名成员" };
      case "/canvas/get":
        return { nodes: [...nodes], revision };
      case "/canvas/node/batch":
        if (body.fileUuid !== file || body.baseRevision !== revision) {
          throw Object.assign(new Error("Revision changed"), { code: "Canvas.Revision.Conflict" });
        }
        nodes.push(...body.create);
        revision++;
        return {};
      default:
        throw new Error(path);
    }
  };
  const admin = forAccount("admin", "ADMIN");
  const member = forAccount("member", "EDITOR");
  if (await review.resolve(workspace, "#ff3864", member) !== null) throw new Error("Legacy fallback was lost");
  await review.enableBoard(workspace, member).then(
    () => { throw new Error("Member enabled project review"); },
    (error) => { if (!error.message.includes("项目管理员")) throw error; }
  );
  const first = await review.enableBoard(workspace, admin);
  const again = await review.enableBoard(workspace, admin);
  if (first.uuid !== file || again.uuid !== file) throw new Error("Enable did not reuse the board");

  const identities = await Promise.all([
    review.ensureOwner(workspace, "#ff3864", admin),
    review.ensureOwner(workspace, "#ff3864", member)
  ]);
  if (identities.some((identity) => identity.fileUuid !== file) || identities[0].ownerName === identities[1].ownerName) {
    throw new Error("Accounts did not resolve to separate identities on the same board");
  }
  await review.ensureOwner(workspace, "#ff3864", member);
  if (nodes.length !== 2) throw new Error("Duplicate owner nodes were created");
});

Deno.test("opens project review from any canvas and leaves the legacy entry available elsewhere", () => {
  const base = "https://app.pixmax.cn/workspace/" + workspace;
  const expected = "likes.html?workspace=" + workspace;
  if (review.boardPage(base + "?file=" + file) !== expected || review.boardPage(base) !== expected) {
    throw new Error("The board is tied to the active canvas instead of the workspace");
  }
  if (review.boardPage("https://app.pixmax.cn/") !== "likes.html") throw new Error("Legacy entry was lost");
});


Deno.test("keeps existing global and per-project Like storage keys", () => {
  const original = { sharedLikesEnabled: true, sharedLikesFileUuid: "old-board" };
  const key = "pixmaxLikedItems";
  const global = review.legacySettings(original, workspace, key);
  if (global.localStorageKey !== key || global.sharedLikesFileUuid !== "old-board") {
    throw new Error("Global legacy settings changed");
  }
  const scoped = { ...original, sharedLikesProjects: [
    { id: "previous-haiyue", workspaceId: workspace, enabled: true, fileUuid: file, ownerName: "old" }
  ] };
  const prior = review.legacySettings(scoped, workspace, key);
  if (prior.localStorageKey !== key + ":project:previous-haiyue" || prior.sharedLikesFileUuid !== file) {
    throw new Error("Scoped settings changed");
  }
  const other = review.legacySettings(scoped, file, key);
  if (other.sharedLikesEnabled || other.localStorageKey !== key + ":project:workspace-" + file) {
    throw new Error("An unrelated project inherited scoped Likes");
  }
});
