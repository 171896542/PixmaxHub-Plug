"use strict";

const MESSAGE = {
  EAGLE_LIST_FOLDERS: "pixmax-cloner:eagle-list-folders"
};

const API_ORIGIN = "https://app.pixmax.cn";
const SHARED_LIKES_MARKER = "PIXMAX_CANVAS_CLONER_LIKES_V1";
const LIKE_INDEX_MARKER = "PIXMAX_CANVAS_CLONER_LIKE_INDEX_V1";
const LIKE_INDEX_NODE_LABEL = "Pixmax Likes Index";
const SOCIAL_DATA_MARKER = "PIXMAX_LIKES_SOCIAL_V1";
const SOCIAL_DATA_NODE_LABEL = "Pixmax Likes Review Data";
const UPDATE_DIRECTORY_DB = "pixmax-canvas-cloner-update";
const UPDATE_DIRECTORY_STORE = "handles";
const UPDATE_DIRECTORY_KEY = "extensionDirectory";
const DEFAULT_GITHUB_UPDATE_URL = "https://github.com/SOKIMI/PixmaxHub-Plug/tree/main";
const DEFAULT_LIKE_COLOR = "#ff3864";
const CANVAS_REVISION_CONFLICT = "Canvas.Revision.Conflict";
const UPDATE_FILE_EXTENSIONS = new Set([
  ".css",
  ".gif",
  ".html",
  ".ico",
  ".jpeg",
  ".jpg",
  ".js",
  ".json",
  ".md",
  ".png",
  ".svg",
  ".txt",
  ".webp",
  ".woff",
  ".woff2"
]);
const IGNORED_UPDATE_DIRECTORIES = new Set([".git", ".github", "node_modules"]);

const DEFAULT_OPTIONS = {
  eagleFolderId: "",
  eagleFolderName: "",
  pixmaxDefaultUsername: "",
  sharedLikesCanvasUrl: "",
  sharedLikesFileUuid: "",
  sharedLikesOwnerName: "",
  sharedLikesColor: DEFAULT_LIKE_COLOR,
  sharedLikesProjects: [],
  sharedLikesProjectPreferences: {},
  sharedLikesActiveProjectId: "",
  githubUpdateUrl: DEFAULT_GITHUB_UPDATE_URL
};

const pixmaxTeamName = document.querySelector("#pixmaxTeamName");
const folderSelect = document.querySelector("#eagleFolder");
const refreshButton = document.querySelector("#refreshFolders");
const openLikesButton = document.querySelector("#openLikes");
const status = document.querySelector("#status");
const sharedLikesProject = document.querySelector("#sharedLikesProject");
const refreshTeamProjectsButton = document.querySelector("#refreshTeamProjects");
const databaseCard = document.querySelector(".database");
const databaseState = document.querySelector("#databaseState");
const databaseNotice = document.querySelector("#databaseNotice");
const teamProjectLink = document.querySelector("#teamProjectLink");
const createProjectDatabaseButton = document.querySelector("#createProjectDatabase");
const sharedLikesOwnerName = document.querySelector("#sharedLikesOwnerName");
const usernameLookupStatus = document.querySelector("#usernameLookupStatus");
const sharedLikesColor = document.querySelector("#sharedLikesColor");
const memberSummary = document.querySelector("#memberSummary");
const settingsCards = [...document.querySelectorAll(".settings-card")];
const settingsPanels = [...document.querySelectorAll(".settings-panel")];
const memberSettings = document.querySelector("#memberSettings");
const projectMembers = document.querySelector("#projectMembers");
const showProjectMembersButton = document.querySelector("#showProjectMembers");
const backToMemberSettingsButton = document.querySelector("#backToMemberSettings");
const eagleSummary = document.querySelector("#eagleSummary");
const updateSummary = document.querySelector("#updateSummary");
const updateCard = updateSummary.closest(".settings-card");
const saveSharedLikesButton = document.querySelector("#saveSharedLikes");
const sharedStatus = document.querySelector("#sharedStatus");
const refreshSharedUsersButton = document.querySelector("#refreshSharedUsers");
const sharedUsersList = document.querySelector("#sharedUsersList");
const githubUpdateUrl = document.querySelector("#githubUpdateUrl");
const checkUpdateButton = document.querySelector("#checkUpdate");
const applyUpdateButton = document.querySelector("#applyUpdate");
const chooseUpdateDirectoryButton = document.querySelector("#chooseUpdateDirectory");
const updateDirectory = document.querySelector("#updateDirectory");
const updateStatus = document.querySelector("#updateStatus");
let storedFolderId = "";
let storedFolderName = "";
let eagleFoldersRequested = false;
let pendingUpdatePackage = null;
let updateDirectoryHandle;
let sharedProjects = [];
let activeSharedProjectId = "";
let selectedProject = null;
let pixmaxProjectOptions = {};
let projectSelectionRequest = 0;
let teamNameRequest = 0;
let sharedUserRequest = 0;
let knownSharedUsers = null;
let colorEditedFor = null;

init();

function init() {
  chrome.storage.sync.get(DEFAULT_OPTIONS, (options) => {
    storedFolderId = options.eagleFolderId || "";
    storedFolderName = options.eagleFolderName || storedFolderId;
    if (storedFolderId) {
      folderSelect.textContent = "";
      folderSelect.append(
        new Option(storedFolderName, storedFolderId)
      );
      folderSelect.value = storedFolderId;
      eagleSummary.textContent = folderSelect.selectedOptions[0].textContent;
      setStatus("已读取保存的目录。", "success");
    }
    pixmaxProjectOptions = options;
    refreshTeamProjects();
    githubUpdateUrl.value = normalizeGithubUpdateUrl(options.githubUpdateUrl || DEFAULT_GITHUB_UPDATE_URL);
    if (githubUpdateUrl.value !== options.githubUpdateUrl) {
      storageSyncSet({ githubUpdateUrl: githubUpdateUrl.value }).catch(() => {});
    }
    checkForUpdate({ silent: true });
  });

  setUpdateSummary();
  for (const card of settingsCards) {
    card.addEventListener("click", () => {
      const open = card.getAttribute("aria-pressed") === "true";
      showSettingsPanel(open ? "" : card.getAttribute("aria-controls"));
    });
  }
  for (const panel of settingsPanels) {
    panel.querySelector(".close-panel").addEventListener("click", () => {
      showSettingsPanel();
      settingsCards.find((card) => card.getAttribute("aria-controls") === panel.id)?.focus();
    });
  }
  showProjectMembersButton.addEventListener("click", () => {
    showProjectMembers(true);
    backToMemberSettingsButton.focus();
  });
  backToMemberSettingsButton.addEventListener("click", () => {
    showProjectMembers(false);
    showProjectMembersButton.focus();
  });
  refreshButton.addEventListener("click", loadFolders);
  folderSelect.addEventListener("change", saveSelectedFolder);
  sharedLikesProject.addEventListener("change", selectSharedProject);
  refreshTeamProjectsButton.addEventListener("click", () => refreshTeamProjects(true));
  createProjectDatabaseButton.addEventListener("click", createSelectedProjectDatabase);
  sharedLikesOwnerName.addEventListener("input", updateUsernameLookup);
  sharedLikesColor.addEventListener("input", () => {
    colorEditedFor = sharedLikesOwnerName.value.trim();
  });
  saveSharedLikesButton.addEventListener("click", saveSharedLikesOptions);
  refreshSharedUsersButton.addEventListener("click", refreshSharedUsers);
  githubUpdateUrl.addEventListener("change", saveGithubUpdateUrl);
  checkUpdateButton.addEventListener("click", () => checkForUpdate());
  applyUpdateButton.addEventListener("click", applyPendingUpdate);
  chooseUpdateDirectoryButton.addEventListener("click", chooseUpdateDirectory);
  openLikesButton.addEventListener("click", openLikesPage);
  loadUpdateDirectory();
}

function showSettingsPanel(panelId = "") {
  for (const panel of settingsPanels) panel.hidden = panel.id !== panelId;
  for (const card of settingsCards) {
    card.setAttribute("aria-pressed", String(card.getAttribute("aria-controls") === panelId));
  }
  if (panelId === "eaglePanel" && !eagleFoldersRequested) loadFolders();
}

function showProjectMembers(visible) {
  memberSettings.hidden = visible;
  projectMembers.hidden = !visible;
}

function getSelectedSharedProject() {
  return selectedProject;
}

async function refreshPixmaxTeamName() {
  const request = ++teamNameRequest;
  pixmaxTeamName.hidden = true;
  pixmaxTeamName.textContent = "";
  pixmaxTeamName.removeAttribute("title");
  try {
    const { success, data } = await apiPost("/enterprise/team/current-sub-user/list", {});
    if (request !== teamNameRequest || !success || !Array.isArray(data)) return;
    const name = data.find((team) => team.selected === true)?.teamName?.trim();
    if (!name) return;
    pixmaxTeamName.textContent = name;
    pixmaxTeamName.title = name;
    pixmaxTeamName.hidden = false;
  } catch {
    // Team identity is informational and can be unavailable for accounts without a selected team.
  }
}

async function refreshTeamProjects(refresh = false) {
  refreshPixmaxTeamName();
  refreshTeamProjectsButton.disabled = true;
  openLikesButton.disabled = true;
  sharedLikesProject.disabled = true;
  setDatabaseState("loading", "读取项目中…");
  try {
    const [projects, [tab]] = await Promise.all([
      PixmaxProjectScopes.loadTeamProjects({ refresh }),
      chrome.tabs.query({ active: true, currentWindow: true })
    ]);
    sharedProjects = projects;
    const workspaceId = PixmaxProjectScopes.extractWorkspaceId(tab?.url);
    activeSharedProjectId = (
      PixmaxProjectScopes.findProject(projects, workspaceId) ||
      PixmaxProjectScopes.findProject(projects, "", activeSharedProjectId || pixmaxProjectOptions.sharedLikesActiveProjectId, pixmaxProjectOptions) ||
      projects[0]
    )?.id || "";
    sharedLikesProject.replaceChildren(...(projects.length
      ? projects.map((project) => new Option(project.name, project.id))
      : [new Option("没有可用团队项目", "")]));
    sharedLikesProject.value = activeSharedProjectId;
    await loadSelectedTeamProject({ refresh });
  } catch (error) {
    sharedProjects = [];
    activeSharedProjectId = "";
    sharedLikesProject.replaceChildren(new Option("无法读取项目", ""));
    loadSelectedProjectIntoForm(null);
    setTeamProjectLink(null);
    setDatabaseState("error", "项目读取失败", error.message || String(error));
  } finally {
    refreshTeamProjectsButton.disabled = false;
    openLikesButton.disabled = false;
    sharedLikesProject.disabled = !sharedProjects.length;
  }
}

function loadSelectedProjectIntoForm(project) {
  sharedUserRequest += 1;
  knownSharedUsers = null;
  colorEditedFor = null;
  selectedProject = project;
  createProjectDatabaseButton.hidden = !project?.canvasMissing;
  createProjectDatabaseButton.disabled = false;
  sharedLikesOwnerName.value = project?.ownerName || (project ? pixmaxProjectOptions.pixmaxDefaultUsername : "") || "";
  sharedLikesOwnerName.disabled = !project?.fileUuid;
  updateUsernameLookup();
  sharedLikesColor.value = normalizeColor(project?.color);
  sharedLikesColor.disabled = !project?.fileUuid;
  showProjectMembersButton.disabled = !project?.fileUuid;
  showProjectMembers(false);
  saveSharedLikesButton.disabled = !project?.fileUuid;
  refreshSharedUsersButton.disabled = !project?.fileUuid;
  refreshSharedUsersButton.textContent = "刷新成员";
  renderSharedUsers([]);
  updateMemberSummary(project);
  if (!project?.fileUuid) {
    setSharedStatus("连接项目数据库后可设置共享成员。", "");
  } else {
    setSharedStatus(sharedLikesOwnerName.value ? "" : "填写用户名并保存，或选择已有成员。", "");
  }
}

async function loadSelectedTeamProject({ refresh = false } = {}) {
  const request = ++projectSelectionRequest;
  loadSelectedProjectIntoForm(null);
  const project = PixmaxProjectScopes.findProject(sharedProjects, "", activeSharedProjectId);
  setTeamProjectLink(project);
  if (!project) {
    setDatabaseState("idle", "未选择项目", "当前 Pixmax 账号没有可访问的团队项目。");
    return;
  }
  setDatabaseState("loading", "正在检测…");
  try {
    const resolved = await PixmaxProjectScopes.resolveProject(project, pixmaxProjectOptions, { refresh });
    if (request !== projectSelectionRequest) return;
    if (resolved.ownerName && !pixmaxProjectOptions.pixmaxDefaultUsername) {
      pixmaxProjectOptions.pixmaxDefaultUsername = resolved.ownerName;
      storageSyncSet({ pixmaxDefaultUsername: resolved.ownerName }).catch(() => {});
    }
    loadSelectedProjectIntoForm(resolved);
    if (resolved.fileUuid) {
      setDatabaseState("connected", "已连接");
    } else if (resolved.canvasMissing) {
      setDatabaseState("missing", "未创建", "在当前项目创建数据库后，可同步收藏和评审。");
    } else {
      setDatabaseState("error", "无法连接", resolved.canvasIssue);
    }
    if (resolved.fileUuid) refreshSharedUsers({ silent: true });
  } catch (error) {
    if (request === projectSelectionRequest) setDatabaseState("error", "检测失败", error.message || String(error));
  }
}

async function createSelectedProjectDatabase() {
  const project = getSelectedSharedProject();
  if (!project?.canvasMissing || createProjectDatabaseButton.disabled) return;
  const request = projectSelectionRequest;
  createProjectDatabaseButton.disabled = true;
  setDatabaseState("loading", "正在创建…");
  try {
    await PixmaxProjectScopes.createProjectDatabase(project, pixmaxProjectOptions);
    if (request === projectSelectionRequest) await loadSelectedTeamProject();
  } catch (error) {
    if (request !== projectSelectionRequest) return;
    setDatabaseState("error", "创建失败", error.message || String(error));
    createProjectDatabaseButton.disabled = false;
  }
}

async function selectSharedProject() {
  activeSharedProjectId = sharedLikesProject.value;
  await Promise.all([
    loadSelectedTeamProject(),
    storageSyncSet({ sharedLikesActiveProjectId: activeSharedProjectId })
      .catch((error) => setDatabaseState("error", "项目切换失败", error.message || String(error)))
  ]);
}

async function saveProjectPreferences(project, patch) {
  const result = await chrome.storage.sync.get({ sharedLikesProjectPreferences: {} });
  const sharedLikesProjectPreferences = {
    ...result.sharedLikesProjectPreferences,
    [project.workspaceId]: {
      color: project.color,
      ownerName: project.ownerName,
      ...result.sharedLikesProjectPreferences[project.workspaceId],
      ...patch
    }
  };
  const settings = { sharedLikesProjectPreferences };
  if (patch.ownerName) settings.pixmaxDefaultUsername = patch.ownerName;
  await storageSyncSet(settings);
  pixmaxProjectOptions = { ...pixmaxProjectOptions, ...settings };
  if (selectedProject?.id === project.id) {
    selectedProject = { ...selectedProject, ...patch };
    updateMemberSummary(selectedProject);
  }
}

function openLikesPage() {
  const url = chrome.runtime.getURL(`likes.html?project=${encodeURIComponent(activeSharedProjectId)}`);
  window.open(url, "_blank", "noopener");
}

async function loadFolders() {
  eagleFoldersRequested = true;
  setBusy(true);
  setStatus("正在连接 Eagle...", "");

  try {
    const response = await sendRuntimeMessage({ type: MESSAGE.EAGLE_LIST_FOLDERS });
    if (!response?.ok) throw new Error(response?.error || "无法读取 Eagle 目录。");

    const folders = response.folders || [];
    renderFolders(folders);
    if (folderSelect.selectedOptions[0].disabled) {
      setStatus("当前 Eagle 资源库找不到已保存的目录。切回原资源库或选择新目录。", "error");
    } else if (!folders.length) {
      setStatus("Eagle 当前资源库没有目录。", "");
    } else {
      setStatus(folderSelect.value ? "" : "请选择归档目录。", "");
    }
  } catch (error) {
    setStatus(error.message || String(error), "error");
  } finally {
    setBusy(false);
  }
}

function renderFolders(folders) {
  folderSelect.textContent = "";
  folderSelect.append(new Option("选择 Eagle 目录", ""));

  for (const folder of folders) {
    folderSelect.append(new Option(folder.name, folder.id));
  }

  if (storedFolderId && !folders.some((folder) => folder.id === storedFolderId)) {
    const unavailable = new Option(storedFolderName, storedFolderId);
    unavailable.disabled = true;
    folderSelect.append(unavailable);
  }
  folderSelect.value = storedFolderId;
  eagleSummary.textContent = folderSelect.value ? folderSelect.selectedOptions[0].textContent : "未设置目录";
}

async function saveSelectedFolder() {
  const folderId = folderSelect.value;
  const folderName = folderId ? folderSelect.selectedOptions[0]?.textContent || folderId : "";
  setBusy(true);
  try {
    await storageSyncSet({ eagleFolderId: folderId, eagleFolderName: folderName });
    storedFolderId = folderId;
    storedFolderName = folderName;
    eagleSummary.textContent = folderName || "未设置目录";
    setStatus(folderName ? `已记住 Eagle 目录：${folderName}` : "请选择 Eagle 目录。", folderName ? "success" : "");
  } catch (error) {
    folderSelect.value = storedFolderId;
    setStatus(error.message || String(error), "error");
  } finally {
    setBusy(false);
  }
}

async function saveSharedLikesOptions() {
  const project = getSelectedSharedProject();
  if (!project?.fileUuid || saveSharedLikesButton.disabled) return;
  const ownerName = sharedLikesOwnerName.value.trim();
  if (!ownerName) {
    setSharedStatus("请填写用户名。", "error");
    sharedLikesOwnerName.focus();
    return;
  }

  const selectedColor = normalizeColor(sharedLikesColor.value);
  const useSelectedColor = colorEditedFor === ownerName;
  const request = projectSelectionRequest;
  saveSharedLikesButton.disabled = true;
  try {
    const color = await saveSharedUserNode(project.fileUuid, ownerName, selectedColor, useSelectedColor);
    await saveProjectPreferences(project, { ownerName, color });
    if (request !== projectSelectionRequest) return;
    knownSharedUsers?.set(ownerName, color);
    if (sharedLikesOwnerName.value.trim() === ownerName && sharedLikesColor.value === selectedColor) {
      colorEditedFor = null;
      sharedLikesColor.value = color;
    }
    updateUsernameLookup();
    setSharedStatus(`已记住用户名：${ownerName}`, "success");
    await refreshSharedUsers({ silent: true });
  } catch (error) {
    if (request === projectSelectionRequest) setSharedStatus(error.message || String(error), "error");
  } finally {
    if (request === projectSelectionRequest) saveSharedLikesButton.disabled = false;
  }
}

function saveGithubUpdateUrl() {
  githubUpdateUrl.value = normalizeGithubUpdateUrl(githubUpdateUrl.value);
  checkForUpdate();
}

async function saveSharedUserNode(fileUuid, ownerName, color, useSelectedColor, retryCount = 1) {
  const canvas = await fetchSharedCanvas(fileUuid);
  const nodes = canvas.nodes ?? [];
  const existing = findSharedLikesOwnerNode(nodes, ownerName);
  const parsed = existing && parseSharedLikeText(getRawNodeText(existing));
  if (parsed && (!useSelectedColor || parsed.color === color)) return parsed.color;

  const result = await apiPost("/canvas/node/batch", {
    fileUuid,
    baseRevision: canvas.revision,
    create: existing ? [] : [buildSharedUserNode(nodes, ownerName, color)],
    update: existing ? [{
      uuid: existing.uuid,
      metaData: existing.metaData || "{}",
      nodeText: buildSharedLikeText(ownerName, parsed?.items || [], color, parsed?.settings || {})
    }] : [],
    delete: []
  });

  if (!result.success) {
    if (result.errCode === CANVAS_REVISION_CONFLICT && retryCount > 0) {
      return saveSharedUserNode(fileUuid, ownerName, color, useSelectedColor, retryCount - 1);
    }
    throw new Error(result.errMessage || result.errCode || "保存共享成员失败。");
  }
  return color;
}

function buildSharedUserNode(nodes, ownerName, color) {
  const storageNodes = nodes.filter(isTextLikeNode);
  const positions = storageNodes.map((node) => parseNodeMetaData(node).position || {});
  const maxX = positions.reduce((value, position) => Math.max(value, Number(position.x) || 0), 0);
  const nextY = positions.length * 180;

  return {
    uuid: crypto.randomUUID(),
    type: "BASE_TEXT",
    metaData: JSON.stringify({
      data: { label: ownerName },
      position: {
        x: maxX + 320,
        y: nextY
      },
      measured: {
        width: 260,
        height: 140
      },
      width: 260,
      height: 140
    }),
    nodeText: buildSharedLikeText(ownerName, [], color)
  };
}

function updateUsernameLookup() {
  const username = sharedLikesOwnerName.value.trim();
  const savedColor = knownSharedUsers?.get(username);
  const notFound = Boolean(username && knownSharedUsers && !savedColor);
  if (colorEditedFor !== username) {
    colorEditedFor = null;
    if (knownSharedUsers) {
      const project = getSelectedSharedProject();
      sharedLikesColor.value = savedColor || normalizeColor(username === project?.ownerName ? project.color : "");
    }
  }
  usernameLookupStatus.textContent = notFound ? "未找到该成员，点击「保存用户名」创建。" : "";
  usernameLookupStatus.hidden = !notFound;
  if (notFound) sharedLikesOwnerName.setAttribute("aria-invalid", "true");
  else sharedLikesOwnerName.removeAttribute("aria-invalid");
}

async function refreshSharedUsers(options = {}) {
  const silent = Boolean(options.silent);
  const request = ++sharedUserRequest;
  const fileUuid = getSelectedSharedProject()?.fileUuid;
  if (!fileUuid) {
    if (!silent) setSharedStatus("请先连接项目数据库。", "error");
    return;
  }

  refreshSharedUsersButton.disabled = true;
  if (!silent) refreshSharedUsersButton.textContent = "刷新中...";
  try {
    const canvas = await fetchSharedCanvas(fileUuid);
    if (request !== sharedUserRequest) return;
    const users = getSharedUserSummaries(canvas.nodes ?? []);
    knownSharedUsers = new Map(users.map((user) => [user.ownerName, user.color]));
    updateUsernameLookup();
    renderSharedUsers(users);
    if (!silent) setSharedStatus("用户列表已刷新。", "success");
  } catch (error) {
    if (request !== sharedUserRequest) return;
    knownSharedUsers = null;
    updateUsernameLookup();
    renderSharedUsers([]);
    if (!silent) setSharedStatus(error.message || String(error), "error");
  } finally {
    if (request === sharedUserRequest) {
      refreshSharedUsersButton.disabled = false;
      refreshSharedUsersButton.textContent = "刷新成员";
    }
  }
}

function renderSharedUsers(users) {
  sharedUsersList.textContent = "";
  if (!users.length) {
    const empty = document.createElement("div");
    empty.className = "shared-user-empty";
    empty.textContent = "还没有共享用户。";
    sharedUsersList.append(empty);
    return;
  }

  const currentOwner = getSelectedSharedProject()?.ownerName || "";
  for (const user of users) {
    const row = document.createElement("div");
    row.className = "shared-user-row";
    row.style.setProperty("--shared-user-color", normalizeColor(user.color));

    const meta = document.createElement("div");
    meta.className = "shared-user-meta";

    const dot = document.createElement("span");
    dot.className = "shared-user-dot";
    dot.setAttribute("aria-hidden", "true");

    const name = document.createElement("span");
    name.className = "shared-user-name";
    name.textContent = user.ownerName;

    const count = document.createElement("span");
    count.className = "shared-user-count";
    count.textContent = `${user.itemCount} 个收藏${user.duplicateCount ? `，${user.duplicateCount + 1} 个同名节点` : ""}`;

    meta.append(dot, name, count);

    const useButton = document.createElement("button");
    useButton.type = "button";
    useButton.textContent = user.ownerName === currentOwner ? "当前" : "使用";
    useButton.disabled = user.ownerName === currentOwner;
    useButton.addEventListener("click", () => useSharedUser(user));

    const deleteButton = document.createElement("button");
    deleteButton.type = "button";
    deleteButton.className = "shared-user-delete";
    deleteButton.textContent = "删除";
    deleteButton.addEventListener("click", () => deleteSharedUser(user));

    row.append(meta, useButton, deleteButton);
    sharedUsersList.append(row);
  }
}

async function useSharedUser(user) {
  const project = getSelectedSharedProject();
  if (!project?.fileUuid) return;
  const color = normalizeColor(user.color);
  try {
    await saveProjectPreferences(project, { ownerName: user.ownerName, color });
    if (getSelectedSharedProject()?.id !== project.id) return;
    sharedLikesOwnerName.value = user.ownerName;
    colorEditedFor = null;
    updateUsernameLookup();
    sharedLikesColor.value = color;
    setSharedStatus(`已切换到用户：${user.ownerName}，继承 ${user.itemCount} 个收藏。`, "success");
    showProjectMembers(false);
    sharedLikesOwnerName.focus();
  } catch (error) {
    if (getSelectedSharedProject()?.id === project.id) setSharedStatus(error.message || String(error), "error");
  }
}

async function deleteSharedUser(user) {
  const project = getSelectedSharedProject();
  const fileUuid = project?.fileUuid;
  if (!fileUuid) {
    setSharedStatus("请先连接项目数据库。", "error");
    return;
  }
  const confirmed = confirm(
    `确定删除用户「${user.ownerName}」和他的 ${user.itemCount} 个收藏吗？这个操作会修改共享画布。`
  );
  if (!confirmed) return;

  refreshSharedUsersButton.disabled = true;
  try {
    await deleteSharedUserData(fileUuid, user.ownerName);
    if (project.ownerName === user.ownerName) {
      await saveProjectPreferences(project, { ownerName: "", color: DEFAULT_LIKE_COLOR });
    }
    if (getSelectedSharedProject()?.id !== project.id) return;
    if (sharedLikesOwnerName.value.trim() === user.ownerName) {
      sharedLikesOwnerName.value = "";
      sharedLikesColor.value = DEFAULT_LIKE_COLOR;
    }
    setSharedStatus(`已删除用户：${user.ownerName}`, "success");
    await refreshSharedUsers({ silent: true });
  } catch (error) {
    setSharedStatus(error.message || String(error), "error");
  } finally {
    refreshSharedUsersButton.disabled = false;
  }
}

function normalizeColor(value) {
  const color = String(value || "").trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : DEFAULT_LIKE_COLOR;
}

async function apiPost(path, body) {
  const response = await fetch(`${API_ORIGIN}/user/api${path}`, {
    method: "POST",
    credentials: "include",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
  const result = await response.json();
  if (!response.ok) {
    throw new Error(result.errMessage || result.errCode || `Pixmax API 请求失败：${path}`);
  }
  return result;
}

async function fetchSharedCanvas(fileUuid) {
  const result = await apiPost("/canvas/get", { fileUuid });
  if (!result.success) throw new Error(result.errMessage || result.errCode || "无法读取共享画布。");
  return result.data;
}

function parseSharedLikeText(value) {
  const text = String(value || "");
  const markerIndex = text.indexOf(SHARED_LIKES_MARKER);
  if (markerIndex < 0) return null;
  const jsonStart = text.indexOf("{", markerIndex + SHARED_LIKES_MARKER.length);
  if (jsonStart < 0) return null;

  try {
    const data = JSON.parse(text.slice(jsonStart).trim());
    if (!data || data.version !== 1 || !Array.isArray(data.items)) return null;
    return {
      color: normalizeColor(data.color),
      ownerName: String(data.ownerName || "").trim(),
      projectId: String(data.projectId || "").trim(),
      settings: data.settings && typeof data.settings === "object" ? data.settings : {},
      items: data.items.filter((item) => item && typeof item === "object")
    };
  } catch {
    return null;
  }
}

function parseLikeIndexText(value) {
  const text = String(value || "");
  const markerIndex = text.indexOf(LIKE_INDEX_MARKER);
  if (markerIndex < 0) return null;
  const jsonStart = text.indexOf("{", markerIndex + LIKE_INDEX_MARKER.length);
  if (jsonStart < 0) return null;

  try {
    const data = JSON.parse(text.slice(jsonStart).trim());
    if (!data || data.version !== 1 || !Array.isArray(data.owners)) return null;
    return normalizeLikeIndex(data);
  } catch {
    return null;
  }
}

function normalizeLikeIndex(data = {}) {
  return {
    owners: Array.isArray(data.owners)
      ? data.owners
          .filter((owner) => owner && typeof owner === "object")
          .map((owner) => ({
            color: normalizeColor(owner.color),
            keys: [...new Set((Array.isArray(owner.keys) ? owner.keys : []).map(String).filter(Boolean))],
            ownerName: String(owner.ownerName || "").trim()
          }))
          .filter((owner) => owner.ownerName)
      : []
  };
}

function buildLikeIndexText(data) {
  const normalized = normalizeLikeIndex(data);
  return [
    LIKE_INDEX_NODE_LABEL,
    LIKE_INDEX_MARKER,
    JSON.stringify(
      {
        version: 1,
        updatedAt: new Date().toISOString(),
        owners: normalized.owners
      },
      null,
      2
    )
  ].join("\n");
}

function parseSocialDataText(value) {
  const text = String(value || "");
  const markerIndex = text.indexOf(SOCIAL_DATA_MARKER);
  if (markerIndex < 0) return null;
  const jsonStart = text.indexOf("{", markerIndex + SOCIAL_DATA_MARKER.length);
  if (jsonStart < 0) return null;

  try {
    const data = JSON.parse(text.slice(jsonStart).trim());
    if (!data || data.version !== 1) return null;
    return normalizeSocialData(data);
  } catch {
    return null;
  }
}

function normalizeSocialData(data = {}) {
  return {
    comments: normalizeSocialEntries(data.comments, ["id", "text"]),
    likes: normalizeSocialEntries(data.likes),
    reviews: normalizeSocialEntries(data.reviews, ["status", "tags", "updatedAt"])
  };
}

function normalizeSocialEntries(entries, extraKeys = []) {
  return Array.isArray(entries)
    ? entries
        .filter((entry) => entry && typeof entry === "object")
        .map((entry) => {
          const normalized = {
            targetKey: String(entry.targetKey || ""),
            targetOwner: String(entry.targetOwner || ""),
            userName: String(entry.userName || "").trim(),
            color: normalizeColor(entry.color),
            createdAt: String(entry.createdAt || "")
          };
          for (const key of extraKeys) {
            if (key === "tags") normalized.tags = Array.isArray(entry.tags) ? entry.tags : [];
            else normalized[key] = entry[key];
          }
          return normalized;
        })
        .filter((entry) => entry.targetKey && entry.userName)
    : [];
}

function buildSocialDataText(data) {
  const normalized = normalizeSocialData(data);
  return [
    SOCIAL_DATA_NODE_LABEL,
    SOCIAL_DATA_MARKER,
    JSON.stringify(
      {
        version: 1,
        updatedAt: new Date().toISOString(),
        likes: normalized.likes,
        comments: normalized.comments,
        reviews: normalized.reviews
      },
      null,
      2
    )
  ].join("\n");
}

function getSharedUserSummaries(nodes) {
  const usersByName = new Map();
  for (const node of nodes.filter(isTextLikeNode)) {
    const parsed = parseSharedLikeText(getRawNodeText(node));
    if (!parsed?.ownerName) continue;

    const existing = usersByName.get(parsed.ownerName);
    const itemCount = parsed.items.length;
    if (existing) {
      existing.itemCount += itemCount;
      existing.duplicateCount += 1;
      existing.nodeUuids.push(node.uuid);
      continue;
    }

    usersByName.set(parsed.ownerName, {
      color: parsed.color,
      duplicateCount: 0,
      itemCount,
      nodeUuids: [node.uuid],
      ownerName: parsed.ownerName
    });
  }

  return [...usersByName.values()].sort((first, second) => {
    const countDelta = second.itemCount - first.itemCount;
    return countDelta || first.ownerName.localeCompare(second.ownerName);
  });
}

async function deleteSharedUserData(fileUuid, ownerName, retryCount = 1) {
  const canvas = await fetchSharedCanvas(fileUuid);
  const nodes = canvas.nodes ?? [];
  const update = [];

  for (const node of nodes.filter(isTextLikeNode)) {
    const text = getRawNodeText(node);
    const parsedOwner = parseSharedLikeText(text);
    if (parsedOwner?.ownerName === ownerName) {
      update.push({
        uuid: node.uuid,
        metaData: buildNodeMetaDataWithLabel(node, `已删除用户 - ${ownerName}`),
        nodeText: buildDeletedSharedUserText(ownerName)
      });
      continue;
    }

    const index = parseLikeIndexText(text);
    if (index?.owners.some((owner) => owner.ownerName === ownerName)) {
      const nextOwners = index.owners.filter((owner) => owner.ownerName !== ownerName);
      update.push({
        uuid: node.uuid,
        metaData: node.metaData || "{}",
        nodeText: buildLikeIndexText({ owners: nextOwners })
      });
      continue;
    }

    const socialData = parseSocialDataText(text);
    if (socialData) {
      const nextSocialData = removeUserFromSocialData(socialData, ownerName);
      if (JSON.stringify(nextSocialData) !== JSON.stringify(socialData)) {
        update.push({
          uuid: node.uuid,
          metaData: node.metaData || "{}",
          nodeText: buildSocialDataText(nextSocialData)
        });
      }
    }
  }

  if (!update.length) {
    throw new Error(`共享画布里没有找到用户「${ownerName}」。`);
  }

  const result = await apiPost("/canvas/node/batch", {
    fileUuid,
    baseRevision: canvas.revision,
    create: [],
    update,
    delete: []
  });

  if (!result.success) {
    if (result.errCode === CANVAS_REVISION_CONFLICT && retryCount > 0) {
      return deleteSharedUserData(fileUuid, ownerName, retryCount - 1);
    }
    throw new Error(result.errMessage || result.errCode || "删除共享用户失败。");
  }
}

function buildDeletedSharedUserText(ownerName) {
  return [
    `已删除用户：${ownerName}`,
    `Deleted at: ${new Date().toISOString()}`
  ].join("\n");
}

function buildNodeMetaDataWithLabel(node, label) {
  const metaData = parseNodeMetaData(node);
  return JSON.stringify({
    ...metaData,
    data: {
      ...(metaData.data || {}),
      label
    }
  });
}

function removeUserFromSocialData(data, ownerName) {
  const keepEntry = (entry) => entry.userName !== ownerName && entry.targetOwner !== ownerName;
  return {
    comments: data.comments.filter(keepEntry),
    likes: data.likes.filter(keepEntry),
    reviews: data.reviews.filter(keepEntry)
  };
}

function parseNodeMetaData(rawNode) {
  try {
    return JSON.parse(rawNode?.metaData || "{}");
  } catch {
    return {};
  }
}

function getRawNodeLabel(rawNode) {
  const metaData = parseNodeMetaData(rawNode);
  return String(metaData.data?.label || "").trim();
}

function getRawNodeText(rawNode) {
  return typeof rawNode?.nodeText === "string" ? rawNode.nodeText : "";
}

function isTextLikeNode(rawNode) {
  return typeof rawNode?.nodeText === "string";
}

function findSharedLikesOwnerNode(nodes, ownerName) {
  const normalizedOwner = ownerName.trim();
  const textNodes = nodes.filter(isTextLikeNode);
  const marked = textNodes.find((node) => {
    const parsed = parseSharedLikeText(getRawNodeText(node));
    return parsed?.ownerName === normalizedOwner;
  });
  if (marked) return marked;

  const unmarked = textNodes.filter((node) => !getRawNodeText(node).includes(SHARED_LIKES_MARKER));
  const byLabel = unmarked.find((node) => getRawNodeLabel(node) === normalizedOwner);
  if (byLabel) return byLabel;

  return unmarked.find((node) => {
    const text = getRawNodeText(node).trim();
    return text === normalizedOwner || text.split(/\r?\n/, 1)[0]?.trim() === normalizedOwner;
  });
}

function buildSharedLikeText(ownerName, items, color, settings = {}) {
  return [
    ownerName,
    SHARED_LIKES_MARKER,
    JSON.stringify(
        {
          version: 1,
          ownerName,
          projectId: getSelectedSharedProject()?.id || "",
        color: normalizeColor(color),
        settings,
        updatedAt: new Date().toISOString(),
        items
      },
      null,
      2
    )
  ].join("\n");
}

function setUpdateSummary(version = "") {
  updateSummary.textContent = version ? `可更新 · ${version}` : `v${chrome.runtime.getManifest().version}`;
  updateCard.dataset.updateAvailable = String(Boolean(version));
}

async function checkForUpdate({ silent = false } = {}) {
  if (checkUpdateButton.disabled) return;
  const updateSourceUrl = githubUpdateUrl.value.trim();
  pendingUpdatePackage = null;
  setUpdateSummary();
  if (!updateSourceUrl) {
    applyUpdateButton.disabled = true;
    if (!silent) setUpdateStatus("请先填写 GitHub 更新源。", "error");
    return;
  }

  setUpdateBusy(true);
  if (!silent) setUpdateStatus("正在检查更新…", "");
  try {
    if (!silent) await storageSyncSet({ githubUpdateUrl: updateSourceUrl });
    const source = resolveGithubUpdateSource(updateSourceUrl);
    const latest = await fetchGithubManifest(source);
    const currentVersion = chrome.runtime.getManifest().version;
    if (!isVersion(latest.version)) {
      throw new Error("GitHub 仓库里的 manifest.json 版本号格式不正确。");
    }
    if (compareVersions(latest.version, currentVersion) <= 0) {
      if (!silent) setUpdateStatus(`当前已是最新版本 ${currentVersion}。GitHub 版本：${latest.version}`, "success");
      return;
    }

    pendingUpdatePackage = { source, version: latest.version };
    setUpdateSummary(latest.version);
    setUpdateStatus(`新版本 ${latest.version} 可用，点击「安装更新」开始下载。`, "success");
  } catch (error) {
    setUpdateStatus(error.message || String(error), "error");
  } finally {
    setUpdateBusy(false);
  }
}

function parseGithubUpdateUrl(value) {
  const text = String(value || "")
    .trim()
    .replace(/^www\.github\.com\//i, "")
    .replace(/^github\.com\//i, "");
  if (!text) return null;

  let url;
  try {
    url = new URL(text.startsWith("http") ? text : `https://github.com/${text}`);
  } catch {
    return null;
  }

  if (url.hostname !== "github.com" && url.hostname !== "www.github.com") return null;

  const parts = url.pathname
    .replace(/^\/+|\/+$/g, "")
    .split("/")
    .filter(Boolean);
  if (parts.length < 2) return null;

  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, "");
  const treeIndex = parts.indexOf("tree");
  const branch = treeIndex >= 0 ? parts.slice(treeIndex + 1).join("/") : "";
  if (!/^[0-9A-Za-z_.-]+$/.test(owner) || !/^[0-9A-Za-z_.-]+$/.test(repo)) return null;

  return { owner, repo, branch };
}

function normalizeGithubUpdateUrl(value) {
  const source = parseGithubUpdateUrl(value);
  if (!source) return String(value || "").trim() || DEFAULT_GITHUB_UPDATE_URL;

  const isDefaultRepository =
    source.owner === "171896542" && source.repo.toLowerCase() === "pixmaxhub-plug";
  const branch = isDefaultRepository && (!source.branch || source.branch === "master")
    ? "main"
    : source.branch;

  return branch
    ? `https://github.com/${source.owner}/${source.repo}/tree/${branch}`
    : `https://github.com/${source.owner}/${source.repo}`;
}

function resolveGithubUpdateSource(value) {
  const source = parseGithubUpdateUrl(value);
  if (!source) {
    throw new Error("GitHub 更新源格式不正确，请填写 https://github.com/owner/repo。");
  }

  return { ...source, branch: source.branch || "main" };
}

async function fetchGithubManifest(source) {
  const url = `https://raw.githubusercontent.com/${encodeURIComponent(source.owner)}` +
    `/${encodeURIComponent(source.repo)}/${encodeGithubPath(source.branch)}/manifest.json`;
  const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(await githubResponseError(response, "检查 GitHub 更新失败"));
  return response.json();
}

async function fetchGithubUpdateFiles(source) {
  const response = await fetch(githubTarballUrl(source), { signal: AbortSignal.timeout(120000) });
  if (!response.ok) {
    throw new Error(await githubResponseError(response, "下载 GitHub 更新包失败"));
  }
  const total = Number(response.headers.get("content-length")) || 0;
  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  setUpdateProgress(null, "正在下载更新包…");
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.byteLength;
    const amount = `${(received / 1024).toFixed(0)} KB`;
    setUpdateProgress(total ? Math.min(99, received / total * 100) : null,
      `正在下载：${amount}${total ? ` / ${(total / 1024).toFixed(0)} KB` : "（总大小未知）"}，请保持此窗口打开`);
  }
  const compressedBytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    compressedBytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  setUpdateProgress(null, "下载完成，正在解压并校验更新包…");
  const archiveBytes = await ungzip(compressedBytes);
  return parseGithubTarArchive(archiveBytes);
}

function parseManifestFromUpdateFiles(files) {
  const bytes = files.get("manifest.json");
  if (!bytes) throw new Error("GitHub 更新包缺少 manifest.json。");
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("GitHub 更新包里的 manifest.json 无法解析。");
  }
}

async function githubResponseError(response, fallback) {
  try {
    const data = await response.json();
    if (data?.message) return `${fallback}：${data.message}`;
  } catch {
    // GitHub raw responses are not always JSON.
  }
  return `${fallback}（HTTP ${response.status}）`;
}

function encodeGithubPath(path) {
  return String(path || "")
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
}

function githubTarballUrl(source) {
  return (
    `https://codeload.github.com/${encodeURIComponent(source.owner)}` +
    `/${encodeURIComponent(source.repo)}/tar.gz/refs/heads/${encodeGithubPath(source.branch)}`
  );
}

async function applyPendingUpdate() {
  if (updateDirectoryHandle === undefined) return;
  if (!pendingUpdatePackage) {
    setUpdateStatus("请先检查更新。", "error");
    return;
  }
  try {
    setUpdateBusy(true, "正在获取更新目录权限…");
    const directory = await getWritableUpdateDirectory();
    if (!directory) return;
    setUpdateBusy(true, "安装中...");

    const files = await fetchGithubUpdateFiles(pendingUpdatePackage.source);
    validateUpdateFiles(files);
    const updateManifest = parseManifestFromUpdateFiles(files);
    if (updateManifest.version !== pendingUpdatePackage.version) {
      pendingUpdatePackage = null;
      setUpdateSummary();
      throw new Error("更新源版本已变化，请重新检查更新。");
    }
    if ((updateManifest.key || "") !== (chrome.runtime.getManifest().key || "")) {
      throw new Error("更新包会改变扩展身份，已停止安装以保留个人设置。");
    }
    await writeUpdateFiles(directory, files);

    setUpdateProgress(100, `已安装 ${pendingUpdatePackage.version}，正在重新加载扩展…`);
    window.setTimeout(() => chrome.runtime.reload(), 500);
  } catch (error) {
    setUpdateStatus(error.message || String(error), "error");
  } finally {
    setUpdateBusy(false);
  }
}

async function chooseUpdateDirectory() {
  try {
    setUpdateBusy(true, "请选择当前扩展所在的文件夹…");
    if (await pickUpdateDirectory()) setUpdateStatus("已记住本机更新目录。", "success");
  } catch (error) {
    setUpdateStatus(error.message || String(error), "error");
  } finally {
    setUpdateBusy(false);
  }
}

async function pickUpdateDirectory() {
  if (!globalThis.showDirectoryPicker) {
    throw new Error("当前 Chrome 不支持选择文件夹写入，无法安装更新。");
  }

  let directory;
  try {
    directory = await showDirectoryPicker({
      id: "pixmax-canvas-cloner-extension",
      mode: "readwrite"
    });
  } catch (error) {
    if (error.name !== "AbortError") throw error;
    document.querySelector("#updateProgress").hidden = true;
    setUpdateStatus("已取消选择目录。", "");
    return null;
  }

  await requestDirectoryPermission(directory);
  await validateUpdateDirectory(directory);
  await saveUpdateDirectoryHandle(directory);
  updateDirectoryHandle = directory;
  await refreshUpdateDirectoryStatus();
  return directory;
}

async function getWritableUpdateDirectory() {
  const directory = updateDirectoryHandle;
  if (!directory) return pickUpdateDirectory();

  try {
    await requestDirectoryPermission(directory);
    await validateUpdateDirectory(directory);
    return directory;
  } finally {
    await refreshUpdateDirectoryStatus();
  }
}

async function requestDirectoryPermission(directory) {
  const permission = await directory.requestPermission({ mode: "readwrite" });
  if (permission !== "granted") throw new Error("没有获得更新目录的写入权限。");
}

async function validateUpdateDirectory(directory) {
  let manifest;
  try {
    const fileHandle = await directory.getFileHandle("manifest.json");
    manifest = JSON.parse(await (await fileHandle.getFile()).text());
  } catch {
    throw new Error("所选目录中没有可读取的扩展清单。请选择当前扩展所在的文件夹。");
  }
  if (manifest.name !== chrome.runtime.getManifest().name) {
    throw new Error("所选目录不是 PixmaxHub 扩展目录，请重新选择。");
  }
}

async function openUpdateDirectoryDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(UPDATE_DIRECTORY_DB, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(UPDATE_DIRECTORY_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("无法打开更新目录存储。"));
  });
}

async function saveUpdateDirectoryHandle(directory) {
  const db = await openUpdateDirectoryDb();
  await new Promise((resolve, reject) => {
    const transaction = db.transaction(UPDATE_DIRECTORY_STORE, "readwrite");
    transaction.objectStore(UPDATE_DIRECTORY_STORE).put(directory, UPDATE_DIRECTORY_KEY);
    transaction.oncomplete = resolve;
    transaction.onerror = () => reject(transaction.error || new Error("无法保存更新目录。"));
  });
  db.close();
}

async function getUpdateDirectoryHandle() {
  const db = await openUpdateDirectoryDb();
  const directory = await new Promise((resolve, reject) => {
    const transaction = db.transaction(UPDATE_DIRECTORY_STORE, "readonly");
    const request = transaction.objectStore(UPDATE_DIRECTORY_STORE).get(UPDATE_DIRECTORY_KEY);
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () => reject(request.error || new Error("无法读取更新目录。"));
  });
  db.close();
  return directory;
}

async function loadUpdateDirectory() {
  try {
    updateDirectoryHandle = await getUpdateDirectoryHandle();
    await refreshUpdateDirectoryStatus();
  } catch {
    updateDirectoryHandle = null;
    updateDirectory.textContent = "无法读取已记住的目录，安装时可重新选择";
    updateDirectory.title = updateDirectory.textContent;
  } finally {
    updateDirectoryButtons();
  }
}

async function refreshUpdateDirectoryStatus() {
  const directory = updateDirectoryHandle;
  try {
    if (!directory) {
      updateDirectory.textContent = "首次安装更新时会请你选择扩展目录";
      updateDirectory.classList.remove("success");
    } else {
      const permission = await directory.queryPermission?.({ mode: "readwrite" });
      updateDirectory.textContent = permission === "granted"
        ? `已记住目录：${directory.name}`
        : `已记住目录：${directory.name}（安装时需授权）`;
      updateDirectory.classList.toggle("success", permission === "granted");
    }
  } catch {
    updateDirectory.textContent = "无法检查本机更新目录权限";
    updateDirectory.classList.remove("success");
  }
  updateDirectory.title = updateDirectory.textContent;
}

function isVersion(value) {
  return /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(String(value || ""));
}

function compareVersions(first, second) {
  const firstParts = String(first || "").split(/[.+-]/).map((part) => Number(part) || 0);
  const secondParts = String(second || "").split(/[.+-]/).map((part) => Number(part) || 0);
  const length = Math.max(firstParts.length, secondParts.length, 3);
  for (let index = 0; index < length; index += 1) {
    const delta = (firstParts[index] || 0) - (secondParts[index] || 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

function validateUpdateFiles(files) {
  if (!files.size) throw new Error("更新包里没有文件。");
  if (!files.has("manifest.json")) throw new Error("更新包缺少 manifest.json。");

  for (const path of files.keys()) {
    if (!isUpdatableRepositoryPath(path)) {
      throw new Error(`更新包包含不允许写入的文件：${path}`);
    }
  }
}

async function writeUpdateFiles(directory, files) {
  let completed = 0;
  const entries = [...files].sort(([a], [b]) => Number(a === "manifest.json") - Number(b === "manifest.json"));
  for (const [path, bytes] of entries) {
    setUpdateProgress(completed / files.size * 100, `正在写入 ${completed + 1}/${files.size}：${path}`);
    const handle = await getNestedFileHandle(directory, path);
    const writable = await handle.createWritable();
    await writable.write(bytes);
    await writable.close();
    completed += 1;
    setUpdateProgress(completed / files.size * 100, `已写入 ${completed}/${files.size}：${path}`);
  }
}

async function getNestedFileHandle(rootDirectory, path) {
  const parts = String(path || "").split("/").filter(Boolean);
  const filename = parts.pop();
  let directory = rootDirectory;
  for (const part of parts) {
    directory = await directory.getDirectoryHandle(part, { create: true });
  }
  return directory.getFileHandle(filename, { create: true });
}

async function ungzip(bytes) {
  if (!globalThis.DecompressionStream) {
    throw new Error("当前 Chrome 不支持 gzip 解压。");
  }
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function parseGithubTarArchive(bytes) {
  const files = new Map();
  let offset = 0;

  while (offset + 512 <= bytes.length) {
    const header = bytes.slice(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;

    const name = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    const rawPath = prefix ? `${prefix}/${name}` : name;
    const path = stripTarRootDirectory(rawPath);
    const sizeText = readTarString(header, 124, 12).trim();
    const size = parseInt(sizeText || "0", 8);
    const type = String.fromCharCode(header[156] || 0);
    offset += 512;

    if ((type === "0" || type === "\0" || type === "") && isUpdatableRepositoryPath(path)) {
      files.set(path, bytes.slice(offset, offset + size));
    }
    offset += Math.ceil(size / 512) * 512;
  }

  return files;
}

function stripTarRootDirectory(path) {
  const parts = String(path || "").split("/").filter(Boolean);
  parts.shift();
  return parts.join("/");
}

function readTarString(bytes, start, length) {
  let output = "";
  for (let index = start; index < start + length; index += 1) {
    const byte = bytes[index];
    if (!byte) break;
    output += String.fromCharCode(byte);
  }
  return output;
}

function isUpdatableRepositoryPath(path) {
  const normalized = String(path || "").replace(/\\/g, "/");
  const parts = normalized.split("/");
  if (!normalized || normalized.startsWith("/") || normalized.endsWith("/")) return false;
  if (
    parts.some(
      (part) => !part || part === "." || part === ".." || part.startsWith(".") || IGNORED_UPDATE_DIRECTORIES.has(part)
    )
  ) {
    return false;
  }

  const filename = parts[parts.length - 1] || "";
  if (filename === "manifest.json") return true;

  const dotIndex = filename.lastIndexOf(".");
  const extension = dotIndex >= 0 ? filename.slice(dotIndex).toLowerCase() : "";
  return UPDATE_FILE_EXTENSIONS.has(extension);
}

function updateDirectoryButtons() {
  const blocked = checkUpdateButton.disabled || updateDirectoryHandle === undefined;
  chooseUpdateDirectoryButton.disabled = blocked;
  applyUpdateButton.disabled = blocked || !pendingUpdatePackage;
}

function setUpdateBusy(busy, text = "") {
  checkUpdateButton.disabled = busy;
  updateDirectoryButtons();
  githubUpdateUrl.disabled = busy;
  if (text) setUpdateProgress(null, text);
}

function setUpdateProgress(value, message) {
  const progress = document.querySelector("#updateProgress");
  progress.hidden = false;
  if (value === null) progress.removeAttribute("value");
  else progress.value = Math.max(0, Math.min(100, value));
  setUpdateStatus(message, value === 100 ? "success" : "");
}

function setUpdateStatus(message, state) {
  if (state === "error" && /timeout|timed out/i.test(message)) {
    message = "连接或下载超过两分钟，请检查网络后重新检查更新。";
  }
  if (state === "error") document.querySelector("#updateProgress").hidden = true;
  updateStatus.textContent = message;
  updateStatus.title = message;
  updateStatus.classList.toggle("success", state === "success");
  updateStatus.classList.toggle("error", state === "error");
}

function storageSyncSet(values) {
  return new Promise((resolve, reject) => {
    chrome.storage.sync.set(values, () => {
      const runtimeError = chrome.runtime.lastError;
      if (runtimeError) reject(new Error(runtimeError.message));
      else resolve();
    });
  });
}

function setBusy(busy) {
  refreshButton.disabled = busy;
  folderSelect.disabled = busy;
}

function setStatus(message, state) {
  status.textContent = message;
  status.classList.toggle("success", state === "success");
  status.classList.toggle("error", state === "error");
}

function setTeamProjectLink(project) {
  if (project?.workspaceId) {
    teamProjectLink.href = `${API_ORIGIN}/workspace/${encodeURIComponent(project.workspaceId)}`;
    teamProjectLink.hidden = false;
  } else {
    teamProjectLink.hidden = true;
    teamProjectLink.removeAttribute("href");
  }
}

function setDatabaseState(state, label, message = "") {
  databaseCard.dataset.state = state;
  databaseState.textContent = label;
  databaseNotice.textContent = message;
  databaseNotice.hidden = !message;
  databaseNotice.classList.toggle("error", state === "error");
}

function updateMemberSummary(project) {
  memberSummary.textContent = project?.ownerName || "未设置";
}

function setSharedStatus(message, state) {
  sharedStatus.textContent = message;
  sharedStatus.classList.toggle("success", state === "success");
  sharedStatus.classList.toggle("error", state === "error");
}

function sendRuntimeMessage(message) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}
