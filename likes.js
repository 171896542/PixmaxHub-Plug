"use strict";

const REVIEW_VIDEO_SOUND_KEY = "pixmaxReviewVideoSoundEnabled";
const FOCUS_PARAM = "pixmaxClonerFocus";
const FOCUS_RECT_PARAM = "pixmaxClonerFocusRect";
const FOCUS_ZOOM_PARAM = "pixmaxClonerFocusZoom";
const API_ORIGIN = "https://app.pixmax.cn";
const SHARED_LIKES_MARKER = "PIXMAX_CANVAS_CLONER_LIKES_V1";
const LIKE_INDEX_MARKER = "PIXMAX_CANVAS_CLONER_LIKE_INDEX_V1";
const LIKE_INDEX_NODE_LABEL = "Pixmax Likes Index";
const SOCIAL_DATA_MARKER = "PIXMAX_LIKES_SOCIAL_V1";
const SOCIAL_DATA_NODE_LABEL = "Pixmax Likes Review Data";
const CANVAS_REVISION_CONFLICT = "Canvas.Revision.Conflict";
const PAGE_SIZE = 60;
const REVIEW_STATUSES = {
  maybe: "待定",
  pick: "入选",
  reject: "淘汰"
};
const MESSAGE = {
  EAGLE_IMPORT_URL: "pixmax-cloner:eagle-import-url"
};
const DEFAULT_LIKE_COLOR = "#ff3864";
const SHARED_OPTIONS_DEFAULTS = {
  sharedLikesCanvasUrl: "",
  sharedLikesFileUuid: "",
  sharedLikesOwnerName: "",
  sharedLikesColor: DEFAULT_LIKE_COLOR,
  sharedLikesProjects: [],
  sharedLikesProjectPreferences: {},
  sharedLikesActiveProjectId: ""
};

function getRequestedProjectId() {
  return new URLSearchParams(location.search).get("project") || "";
}

const grid = document.querySelector("#likesGrid");
const count = document.querySelector("#count");
const ownerFilters = document.querySelector("#ownerFilters");
const searchLikesInput = document.querySelector("#searchLikes");
const statusFilterButtons = [...document.querySelectorAll("[data-status-filter]")];
const resolutionFilter = document.querySelector("#resolutionFilter");
const refreshLikesButton = document.querySelector("#refreshLikes");
const togglePromptsButton = document.querySelector("#togglePrompts");
const multiSelectButton = document.querySelector("#multiSelect");
const batchEagleButton = document.querySelector("#batchEagle");
const reviewProjectSelect = document.querySelector("#reviewProject");
const reviewCanvasNotice = document.querySelector("#reviewCanvasNotice");
const reviewCanvasStatus = document.querySelector("#reviewCanvasStatus");
const createReviewDatabaseButton = document.querySelector("#createReviewDatabase");
const template = document.querySelector("#likeTemplate");
let currentItems = [];
let allSharedItems = [];
let activeOwnerFilter = "";
let renderedCount = 0;
let sharedOptions = null;
let selectedLikeKeys = new Set();
let promptsVisible = false;
let multiSelectMode = false;
let activeSearchQuery = "";
let activeStatusFilter = "all";
let activeResolutionFilter = "all";
let activeSourceItems = [];
let reviewVideoSoundEnabled = true;
let expandedMediaPreview = null;
let watchedVideoKeys = new Set();
let knownVideoKeys = new Set();
let unreadVideoKeys = new Set();
let resolutionRenderTimer = 0;
let likesLoad = Promise.resolve();
let projectWithoutDatabase = null;

init();

function init() {
  document.body.classList.add("prompts-hidden");
  chrome.storage.local.get({ [REVIEW_VIDEO_SOUND_KEY]: true }, (result) => {
    reviewVideoSoundEnabled = result[REVIEW_VIDEO_SOUND_KEY] !== false;
    syncReviewVideoSoundPreference();
  });
  refreshLikesButton?.addEventListener("click", refreshLikes);
  reviewProjectSelect?.addEventListener("change", selectReviewProject);
  createReviewDatabaseButton.addEventListener("click", createReviewDatabase);
  togglePromptsButton.addEventListener("click", togglePrompts);
  multiSelectButton.addEventListener("click", toggleMultiSelect);
  batchEagleButton.addEventListener("click", importSelectedLikesToEagle);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && expandedMediaPreview) collapseReviewMediaPreview();
  });
  searchLikesInput?.addEventListener("input", () => {
    activeSearchQuery = searchLikesInput.value.trim().toLowerCase();
    renderFilteredItems();
  });
  for (const button of statusFilterButtons) {
    button.addEventListener("click", () => {
      activeStatusFilter = button.dataset.statusFilter || "all";
      for (const item of statusFilterButtons) {
        item.setAttribute("aria-pressed", String(item === button));
      }
      renderFilteredItems();
    });
  }
  ownerFilters.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-owner]");
    if (!button || button.dataset.owner === activeOwnerFilter) return;
    activeOwnerFilter = button.dataset.owner;
    for (const option of ownerFilters.children) {
      option.setAttribute("aria-pressed", String(option === button));
    }
    applyOwnerFilter();
  });
  resolutionFilter.addEventListener("change", () => {
    activeResolutionFilter = resolutionFilter.value;
    renderFilteredItems();
  });
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (
      areaName === "sync" &&
      (changes.sharedLikesFileUuid ||
        changes.sharedLikesOwnerName ||
        changes.sharedLikesColor ||
        changes.sharedLikesProjects ||
        changes.sharedLikesProjectPreferences)
    ) {
      loadLikes();
    }
  });
  loadLikes();
}

function loadLikes({ refresh = false } = {}) {
  likesLoad = likesLoad.then(async () => {
    try {
      const [settings, projects] = await Promise.all([
        chrome.storage.sync.get(SHARED_OPTIONS_DEFAULTS),
        PixmaxProjectScopes.loadTeamProjects({ refresh })
      ]);
      const requestedId = getRequestedProjectId();
      const workspaceId = new URLSearchParams(location.search).get("workspace") || "";
      const project = workspaceId
        ? PixmaxProjectScopes.findProject(projects, workspaceId)
        : requestedId
          ? PixmaxProjectScopes.findProject(projects, "", requestedId, settings)
          : PixmaxProjectScopes.findProject(projects, "", settings.sharedLikesActiveProjectId, settings) || projects[0];
      renderProjectSelector(projects, project?.id);
      if (!project && !workspaceId) {
        throw new Error(requestedId ? "当前 Pixmax 账号无法访问这个团队项目。" : "当前 Pixmax 账号没有可访问的团队项目。");
      }

      const resolved = await PixmaxProjectScopes.resolveProject(project, settings, { refresh });
      projectWithoutDatabase = resolved?.canvasMissing ? resolved : null;
      const notice = projectWithoutDatabase
        ? `${resolved.canvasIssue}要在「${resolved.name}」创建吗？`
        : resolved?.canvasIssue || (resolved?.ownerName ? "" : "在 PixmaxHub 的「共享成员」设置用户名后，即可收藏和评审。");
      reviewProjectSelect.title = resolved?.canvasIssue || resolved?.canvasName || "";
      reviewCanvasStatus.textContent = notice;
      reviewCanvasNotice.hidden = !notice;
      createReviewDatabaseButton.hidden = !projectWithoutDatabase;
      sharedOptions = resolved?.fileUuid ? getSharedOptions(resolved) : null;
      if (!sharedOptions) {
        renderError(resolved ? "项目数据库连接后会显示团队收藏。" : "当前画布不属于可访问的 Pixmax 团队项目。");
        return;
      }

      const result = await getSharedLikedItems(sharedOptions);
      allSharedItems = result.allItems.filter(isPixmaxReviewItem);
      if (sharedOptions.ownerName) await initializeSharedWatchedVideoBaseline(result);
      renderOwnerFilter(sharedOptions.ownerName);
    } catch (error) {
      reviewCanvasNotice.hidden = true;
      projectWithoutDatabase = null;
      renderError(error.message || String(error));
    }
  });
  return likesLoad;
}

async function createReviewDatabase() {
  const project = projectWithoutDatabase;
  if (!project || createReviewDatabaseButton.disabled) return;
  createReviewDatabaseButton.disabled = true;
  reviewCanvasStatus.textContent = `正在为「${project.name}」创建项目数据库…`;
  try {
    const settings = await chrome.storage.sync.get(SHARED_OPTIONS_DEFAULTS);
    await PixmaxProjectScopes.createProjectDatabase(project, settings);
    await loadLikes();
  } catch (error) {
    reviewCanvasStatus.textContent = error.message || String(error);
  } finally {
    createReviewDatabaseButton.disabled = false;
  }
}

function renderProjectSelector(projects = [], selectedId = "") {
  if (!reviewProjectSelect) return;
  reviewProjectSelect.textContent = "";
  for (const project of projects) {
    const option = new Option(project.name, project.id);
    reviewProjectSelect.append(option);
  }
  reviewProjectSelect.value = selectedId;
  reviewProjectSelect.disabled = !projects.length;
}

function selectReviewProject() {
  const projectId = reviewProjectSelect?.value || "";
  if (!projectId) return;
  const url = new URL(location.href);
  url.searchParams.delete("workspace");
  url.searchParams.set("project", projectId);
  location.assign(url.href);
}

async function refreshLikes() {
  if (!refreshLikesButton) return;
  refreshLikesButton.disabled = true;
  refreshLikesButton.textContent = "刷新中...";
  try {
    await loadLikes({ refresh: true });
    refreshLikesButton.textContent = "已刷新";
  } finally {
    window.setTimeout(() => {
      refreshLikesButton.textContent = "刷新收藏库";
      refreshLikesButton.disabled = false;
    }, 650);
  }
}

function renderOwnerFilter(preferredOwner = "") {
  const members = new Map();
  for (const item of allSharedItems) {
    const name = getItemOwner(item);
    const member = members.get(name) || { count: 0, color: normalizeColor(item.likedByColor) };
    member.count += 1;
    members.set(name, member);
  }
  const names = [...members.keys()].sort((first, second) => {
    if (first === preferredOwner) return -1;
    if (second === preferredOwner) return 1;
    return first.localeCompare(second);
  });
  if (!members.has(activeOwnerFilter)) activeOwnerFilter = "";
  ownerFilters.replaceChildren(
    createOwnerFilterButton("", allSharedItems.length),
    ...names.map((name) => {
      const { count, color } = members.get(name);
      return createOwnerFilterButton(name, count, color);
    })
  );
  ownerFilters.hidden = !names.length;
  applyOwnerFilter();
}

function createOwnerFilterButton(name, count, color) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.owner = name;
  button.setAttribute("aria-pressed", String(name === activeOwnerFilter));
  button.textContent = name || "全部成员";
  if (color) button.style.setProperty("--owner-color", color);
  const number = document.createElement("span");
  number.className = "filter-count";
  number.textContent = count.toLocaleString("zh-CN");
  button.append(number);
  return button;
}

function getItemOwner(item) {
  return item.likedBy || "未知成员";
}

function applyOwnerFilter() {
  activeSourceItems = activeOwnerFilter
    ? allSharedItems.filter((item) => getItemOwner(item) === activeOwnerFilter)
    : allSharedItems;
  renderStatusCounts(activeSourceItems);
  renderFilteredItems();
}

function renderFilteredItems() {
  render(filterItems(activeSourceItems));
}

function captureGridViewport() {
  const cards = [...grid.querySelectorAll(".card")];
  const anchor = cards.find((card) => {
    const rect = card.getBoundingClientRect();
    return rect.bottom > 0 && rect.top < window.innerHeight;
  });

  return {
    renderedCount,
    openDetailsKey: grid.querySelector(".card-tools[open]")?.closest(".card")?.dataset.likeKey,
    anchorKey: anchor?.dataset.likeKey || "",
    anchorTop: anchor?.getBoundingClientRect().top || 0,
    scrollY: window.scrollY
  };
}

function restoreGridViewport(viewport) {
  if (!viewport) return;

  const targetRenderedCount = Math.min(viewport.renderedCount, currentItems.length);
  while (renderedCount < targetRenderedCount) appendNextItems();
  if (viewport.openDetailsKey) {
    const details = [...grid.querySelectorAll(".card")].find((card) =>
      card.dataset.likeKey === viewport.openDetailsKey
    )?.querySelector(".card-tools");
    if (details) details.open = true;
  }

  const restore = () => {
    const anchor = viewport.anchorKey
      ? [...grid.querySelectorAll(".card")].find((card) => card.dataset.likeKey === viewport.anchorKey)
      : null;
    if (anchor) {
      window.scrollBy(0, anchor.getBoundingClientRect().top - viewport.anchorTop);
      return;
    }
    window.scrollTo(0, viewport.scrollY);
  };

  restore();
  window.requestAnimationFrame(restore);
}

async function loadLikesPreservingViewport() {
  const viewport = captureGridViewport();
  await loadLikes();
  restoreGridViewport(viewport);
}

function filterItems(items) {
  return items.filter((item) => matchesSearch(item) && matchesStatus(item) && matchesResolution(item));
}

function matchesSearch(item) {
  if (!activeSearchQuery) return true;
  const haystack = [
    item.name,
    item.annotation,
    item.archiveCode,
    item.url,
    item.originalUrl,
    item.previewUrl,
    item.website,
    item.likedBy,
    item.assetUuid,
    item.downloadCode,
    item.eagleCode,
    item.nodeId,
    item.pixmaxAssetName,
    item.pixmaxCanvasUrl,
    getItemDownloadCode(item),
    ...(Array.isArray(item.promptContent)
      ? item.promptContent.filter((segment) => segment?.type === "text").map((segment) => segment.text)
      : []),
    ...(Array.isArray(item.reviewTags) ? item.reviewTags : []),
    ...(Array.isArray(item.socialComments) ? item.socialComments.map((comment) => comment.text) : [])
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(activeSearchQuery);
}

function matchesStatus(item) {
  if (activeStatusFilter === "all") return true;
  if (activeStatusFilter === "unreviewed") return !hasReviewStatus(item.reviewStatus);
  return item.reviewStatus === activeStatusFilter;
}

function matchesResolution(item) {
  if (activeResolutionFilter === "all") return true;
  return getVideoResolution(item).key === activeResolutionFilter;
}

function getVideoDimensions(item) {
  const width = Number(item?.videoWidth || item?.mediaWidth || item?.pixelWidth || item?.width);
  const height = Number(item?.videoHeight || item?.mediaHeight || item?.pixelHeight || item?.height);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  return { width: Math.round(width), height: Math.round(height) };
}

function setVideoDimensions(item, width, height) {
  const nextWidth = Math.round(Number(width));
  const nextHeight = Math.round(Number(height));
  if (!Number.isFinite(nextWidth) || !Number.isFinite(nextHeight) || nextWidth <= 0 || nextHeight <= 0) {
    return false;
  }
  if (item.videoWidth === nextWidth && item.videoHeight === nextHeight) return false;
  item.videoWidth = nextWidth;
  item.videoHeight = nextHeight;
  return true;
}

function getVideoResolution(item) {
  if (!isVideoItem(item)) return { key: "", label: "", dimensions: null };
  const dimensions = getVideoDimensions(item);
  if (!dimensions) return { key: "", label: "", dimensions: null };
  const longEdge = Math.max(dimensions.width, dimensions.height);
  const shortEdge = Math.min(dimensions.width, dimensions.height);
  let key = "other";
  let label = `${dimensions.width}×${dimensions.height}`;
  if (longEdge >= 3800 && Math.abs(shortEdge - 2160) <= 24) {
    key = "4k";
    label = "4K";
  } else if (longEdge >= 1900 && Math.abs(shortEdge - 1080) <= 16) {
    key = "1080p";
    label = "1080p";
  } else if (longEdge >= 1260 && Math.abs(shortEdge - 720) <= 12) {
    key = "720p";
    label = "720p";
  }
  return { key, label, dimensions };
}

function renderResolutionBadge(item, badge) {
  if (!badge) return;
  const resolution = getVideoResolution(item);
  badge.hidden = !resolution.label;
  badge.textContent = resolution.label;
  badge.dataset.resolution = resolution.key;
  badge.title = resolution.dimensions
    ? `视频尺寸：${resolution.dimensions.width} × ${resolution.dimensions.height}`
    : "";
}

function scheduleResolutionRender() {
  if (activeResolutionFilter === "all" || resolutionRenderTimer) return;
  resolutionRenderTimer = window.setTimeout(() => {
    resolutionRenderTimer = 0;
    const viewport = captureGridViewport();
    renderFilteredItems();
    restoreGridViewport(viewport);
  }, 120);
}

function render(items) {
  collapseReviewMediaPreview();
  currentItems = items;
  selectedLikeKeys = new Set([...selectedLikeKeys].filter((key) => items.some((item) => getSocialTargetId(item) === key)));
  renderedCount = 0;
  grid.textContent = "";
  count.textContent = `${items.length.toLocaleString("zh-CN")} 条收藏`;
  updateSelectionActions();

  if (!items.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = allSharedItems.length ? "没有符合当前筛选条件的收藏。" : "当前项目还没有收藏。";
    grid.append(empty);
    return;
  }

  appendNextItems();
}

function appendNextItems() {
  const previousLoadMore = grid.querySelector(".load-more");
  previousLoadMore?.remove();

  const nextItems = currentItems.slice(renderedCount, renderedCount + PAGE_SIZE);
  renderedCount += nextItems.length;

  for (const item of nextItems) {
    grid.append(renderItem(item));
  }

  if (renderedCount < currentItems.length) {
    const wrapper = document.createElement("div");
    wrapper.className = "load-more";
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `加载更多 · ${Math.min(PAGE_SIZE, currentItems.length - renderedCount)} 条`;
    button.addEventListener("click", appendNextItems);
    wrapper.append(button);
    grid.append(wrapper);
  }
}

function renderStatusCounts(items) {
  const stats = { pick: 0, maybe: 0, reject: 0, unreviewed: 0 };
  for (const item of items) {
    const status = hasReviewStatus(item.reviewStatus) ? item.reviewStatus : "unreviewed";
    stats[status] += 1;
  }
  for (const button of statusFilterButtons) {
    const label = button.querySelector(".filter-count");
    if (label) label.textContent = items.length ? stats[button.dataset.statusFilter].toLocaleString("zh-CN") : "";
  }
}

function renderError(message) {
  collapseReviewMediaPreview();
  activeSourceItems = [];
  allSharedItems = [];
  ownerFilters.replaceChildren();
  ownerFilters.hidden = true;
  renderStatusCounts([]);
  currentItems = [];
  renderedCount = 0;
  updateSelectionActions();
  grid.textContent = "";
  count.textContent = "团队收藏暂不可用";
  const empty = document.createElement("p");
  empty.className = "empty";
  empty.textContent = message;
  grid.append(empty);
}

function renderItem(item) {
  const card = template.content.firstElementChild.cloneNode(true);
  const select = card.querySelector(".select-like");
  const preview = card.querySelector(".preview");
  const ribbon = card.querySelector(".review-ribbon");
  const resolutionBadge = card.querySelector(".resolution-badge");
  const eagle = card.querySelector(".eagle");
  const title = card.querySelector("h2");
  const prompt = card.querySelector(".prompt");
  const meta = card.querySelector(".meta");
  const open = card.querySelector(".open");
  const copy = card.querySelector(".copy");
  const remove = card.querySelector(".remove");

  const mediaUrl = getReviewMediaUrl(item);
  const copyUrl = normalizeUrl(item.url);
  const copyLabel = copy.textContent;
  const pageUrl = normalizeUrl(item.pixmaxCanvasUrl) || normalizeUrl(item.website) || mediaUrl;
  const isVideo = isVideoItem(item);
  const isAudio = isAudioUrl(mediaUrl);
  const isExpandableMedia = Boolean(mediaUrl && !isAudio);
  const likeColor = normalizeColor(item.likedByColor);
  const cardKey = getSocialTargetId(item);
  const downloadCode = getItemDownloadCode(item);
  const videoWatchKey = getItemVideoWatchKey(item);

  card.dataset.likeKey = cardKey;
  if (videoWatchKey) {
    card.dataset.watchKey = videoWatchKey;
    card.classList.toggle("video-unwatched", unreadVideoKeys.has(videoWatchKey));
  }
  card.style.setProperty("--like-color", likeColor);
  select.checked = selectedLikeKeys.has(cardKey);
  card.addEventListener("click", (event) => {
    if (!multiSelectMode) return;
    if (event.target.closest("button, a, label, input, textarea, form, summary, video, audio, .social, .card-toolbar")) return;
    event.preventDefault();
    select.checked = !select.checked;
    updateSelectedKey(cardKey, select.checked);
  });
  select.addEventListener("change", () => {
    updateSelectedKey(cardKey, select.checked);
  });
  if (isExpandableMedia) {
    preview.removeAttribute("href");
    preview.classList.add("media-preview");
    if (isVideo) preview.classList.add("video-preview");
    else preview.classList.add("image-preview");
    preview.setAttribute("role", "button");
    preview.setAttribute("aria-expanded", "false");
    preview.tabIndex = 0;
    preview.title = isVideo ? "点击画面放大/缩小视频" : "点击图片放大/缩小";
    preview.addEventListener("click", (event) => {
      event.preventDefault();
      if (isLikelyVideoControlClick(event)) return;
      toggleReviewMediaPreview(preview);
    });
    preview.addEventListener("keydown", (event) => {
      if (event.target !== preview || (event.key !== "Enter" && event.key !== " ")) return;
      event.preventDefault();
      toggleReviewMediaPreview(preview);
    });
  } else {
    preview.href = mediaUrl || pageUrl || "#";
  }
  preview.append(createPreview(item, () => renderResolutionBadge(item, resolutionBadge)));
  renderResolutionBadge(item, resolutionBadge);
  const originalName = item.name || filenameFromUrl(mediaUrl) || "Pixmax 素材";
  const eagleNumber = isVideo && (downloadCode || compactId(item.assetUuid) || compactId(item.nodeId));
  title.textContent = eagleNumber || originalName;
  title.title = eagleNumber && eagleNumber !== originalName ? `${eagleNumber}\n${originalName}` : originalName;
  title.classList.toggle("asset-number", Boolean(eagleNumber));
  renderPromptContent(item, prompt);
  const savedCodes = [item.archiveCode, downloadCode].filter((code) =>
    typeof code === "string" && code.trim() && !/^(undefined|null)$/i.test(code.trim())
  );
  const likedAt = new Date(item.likedAt);
  const dateLabel = item.likedAt && !Number.isNaN(likedAt.getTime()) ? likedAt.toLocaleDateString("zh-CN") : "";
  meta.textContent = [item.likedBy || "未知成员", dateLabel].filter(Boolean).join(" · ");
  meta.title = [meta.textContent, ...new Set(savedCodes)].join(" · ");
  open.href = buildFocusUrl(pageUrl, item.nodeId, item) || mediaUrl || "#";
  open.textContent = "定位";
  open.title = item.nodeId
    ? "打开 Pixmax 画布并定位到这个节点"
    : "此旧记录没有节点位置，将打开它保存的原始页面";
  if (item.storageProvider === "pixmax" && item.pixmaxCanvasUrl) {
    open.title = "打开归档画布并定位到这个视频节点";
  }
  renderReviewPanel(item, card, ribbon);
  if (eagle) {
    eagle.disabled = !mediaUrl;
    eagle.addEventListener("click", async () => {
      try {
        eagle.disabled = true;
        eagle.textContent = "存入中";
        const response = await sendRuntimeMessage({
          type: MESSAGE.EAGLE_IMPORT_URL,
          item
        });
        if (!response?.ok) throw new Error(response?.error || "Eagle import failed.");
        eagle.textContent = "已存";
      } catch (error) {
        eagle.textContent = "失败";
        eagle.title = error.message || "Eagle 导入失败";
      } finally {
        window.setTimeout(() => {
          eagle.textContent = "Eagle";
          eagle.title = "存入 Eagle";
          eagle.disabled = !mediaUrl;
        }, 1500);
      }
    });
  }

  copy.addEventListener("click", async () => {
    if (!copyUrl) {
      copy.textContent = "无链接";
      window.setTimeout(() => {
        copy.textContent = copyLabel;
      }, 1600);
      return;
    }
    try {
      await navigator.clipboard.writeText(copyUrl);
      copy.textContent = "已复制";
    } catch {
      copy.textContent = "复制失败";
    }
    window.setTimeout(() => {
      copy.textContent = copyLabel;
    }, 1200);
  });
  if (!sharedOptions.ownerName || (item.likedBy && item.likedBy !== sharedOptions.ownerName)) {
    remove.disabled = true;
    remove.title = "只有收藏者可以移除这条收藏";
  } else {
    remove.addEventListener("click", () => removeLike(item));
  }

  renderSocial(item, card);
  return card;
}

function renderPromptContent(item, container) {
  const content = Array.isArray(item.promptContent) ? item.promptContent : [];
  const text = content.filter((segment) => segment?.type === "text").map((segment) => segment.text).join("");
  container.textContent = text.trim() || item.annotation || "暂无提示词";
}

function renderReviewPanel(item, card, ribbon) {
  const panel = card.querySelector(".review-statuses");
  if (!panel) return;
  panel.hidden = false;

  const status = hasReviewStatus(item.reviewStatus) ? item.reviewStatus : "";
  const ownStatus = item.reviewByMe?.status || "";
  card.dataset.reviewStatus = status || "unreviewed";
  if (ribbon) {
    ribbon.hidden = !status;
    ribbon.textContent = status ? REVIEW_STATUSES[status] : "";
    ribbon.dataset.reviewStatus = status;
  }

  for (const button of panel.querySelectorAll("[data-review-status]")) {
    const nextStatus = button.dataset.reviewStatus;
    button.setAttribute("aria-pressed", String(nextStatus === ownStatus));
    button.disabled = !sharedOptions.ownerName;
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await setReviewStatus(item, nextStatus === ownStatus ? "" : nextStatus);
        await loadLikesPreservingViewport();
      } catch (error) {
        button.textContent = error.message || "Failed";
        window.setTimeout(loadLikesPreservingViewport, 1200);
      }
    });
  }

  const tagChips = card.querySelector(".review-tags");
  renderTagChips(item, tagChips);

  const editor = card.querySelector(".tag-editor");
  const form = editor.querySelector(".tag-form");
  const input = editor.querySelector(".tag-input");
  editor.hidden = !sharedOptions.ownerName;
  editor.addEventListener("toggle", () => {
    if (editor.open) input.focus();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const tags = parseTags(input.value);
    if (!tags.length) return;
    const submit = form.querySelector(".tag-submit");
    submit.disabled = true;
    try {
      await addReviewTags(item, tags);
      input.value = "";
      await loadLikesPreservingViewport();
    } catch (error) {
      input.value = error.message || input.value;
      window.setTimeout(() => {
        input.value = tags.join(", ");
      }, 1200);
    } finally {
      submit.disabled = false;
    }
  });
}

function renderTagChips(item, wrapper) {
  if (!wrapper) return;
  wrapper.textContent = "";
  const tags = Array.isArray(item.reviewTags) ? item.reviewTags : [];

  for (const tag of tags) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tag-chip";
    button.textContent = `#${tag}`;
    button.title = "移除自己添加的标签";
    button.disabled = !sharedOptions.ownerName;
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await removeReviewTag(item, tag);
        await loadLikesPreservingViewport();
      } catch (error) {
        button.textContent = error.message || "Remove failed";
        window.setTimeout(loadLikesPreservingViewport, 1200);
      }
    });
    wrapper.append(button);
  }
}
function renderSocial(item, card) {
  const social = card.querySelector(".social");
  if (!social) return;
  social.hidden = false;

  const likeButton = social.querySelector(".social-like");
  const commentToggle = social.querySelector(".comment-toggle");
  const likers = social.querySelector(".social-likers");
  const commentPreview = social.querySelector(".comment-preview");
  const comments = social.querySelector(".comments");
  const form = social.querySelector(".comment-form");
  const input = social.querySelector(".comment-input");
  const myAvatar = social.querySelector(".my-avatar");
  const socialLikes = Array.isArray(item.socialLikes) ? item.socialLikes : [];
  const socialComments = Array.isArray(item.socialComments) ? item.socialComments : [];
  const latestComment = socialComments.at(-1);
  const canComment = Boolean(sharedOptions.ownerName);
  const commentLabel = socialComments.length ? `评论 ${socialComments.length}` : "评论";
  const ownColor = normalizeColor(sharedOptions?.color);

  likeButton.style.setProperty("--reaction-color", normalizeColor(
    item.socialLikedByMe ? ownColor : socialLikes[0]?.color
  ));
  likeButton.classList.toggle("has-reactions", Boolean(socialLikes.length));
  myAvatar.textContent = avatarInitial(sharedOptions.ownerName);
  myAvatar.style.setProperty("--avatar-color", ownColor);
  setSocialLikeButtonState(likeButton, item.socialLikedByMe, socialLikes.length);
  likeButton.disabled = !sharedOptions.ownerName;
  commentToggle.disabled = !canComment && !socialComments.length;
  commentToggle.querySelector("span").textContent = commentLabel;
  commentToggle.setAttribute("aria-expanded", "false");
  if (latestComment) {
    const name = createMemberName(latestComment, "strong");
    commentPreview.append(name, document.createTextNode(` ${latestComment.text || ""}`));
    commentPreview.title = commentPreview.textContent;
    commentPreview.hidden = false;
  }

  likers.textContent = "";
  if (socialLikes.length) likers.append(createLikeSummary(socialLikes));

  likeButton.addEventListener("click", async () => {
    likeButton.disabled = true;
    setSocialLikeButtonState(likeButton, item.socialLikedByMe, socialLikes.length, "提交中…");
    try {
      await toggleSocialLike(item);
      await loadLikesPreservingViewport();
    } catch (error) {
      likeButton.textContent = error.message || "Action failed";
      window.setTimeout(loadLikesPreservingViewport, 1200);
    }
  });

  commentToggle.addEventListener("click", () => {
    const open = commentToggle.getAttribute("aria-expanded") === "false";
    if (open && socialComments.length && !comments.hasChildNodes()) {
      const thread = document.createDocumentFragment();
      for (const comment of socialComments) thread.append(createCommentRow(comment));
      comments.append(thread);
    }
    commentPreview.hidden = open || !latestComment;
    comments.hidden = !open || !socialComments.length;
    form.hidden = !open || !canComment;
    commentToggle.setAttribute("aria-expanded", String(open));
    if (open && canComment) input.focus();
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    const submit = form.querySelector(".comment-submit");
    submit.disabled = true;
    try {
      await addSocialComment(item, text);
      input.value = "";
      await loadLikesPreservingViewport();
    } catch (error) {
      input.value = error.message || "Comment failed";
      window.setTimeout(() => {
        input.value = text;
      }, 1200);
    } finally {
      submit.disabled = false;
    }
  });
}

function thumbIconSvg() {
  return `<svg class="thumb-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M7.5 21H4.8a1.8 1.8 0 0 1-1.8-1.8v-7.4A1.8 1.8 0 0 1 4.8 10h2.7m0 11V9.4c1.8-1.4 3-3.5 3.2-5.8.1-1 .9-1.6 1.8-1.4 1.2.2 2 1.1 2 2.4V9h3.4c1.5 0 2.6 1.4 2.2 2.9l-1.4 5.6A4.5 4.5 0 0 1 14.4 21H7.5Z"/></svg>`;
}

function setSocialLikeButtonState(button, liked, count, overrideText = "") {
  button.setAttribute("aria-pressed", String(Boolean(liked)));
  const label = overrideText || (liked ? "已赞" : "赞");
  button.innerHTML = `${thumbIconSvg()}<span>${label}${count ? ` ${count}` : ""}</span>`;
}

function createLikeSummary(likes) {
  const summary = document.createElement("div");
  summary.className = "like-summary";
  summary.setAttribute("aria-label", "点赞成员");
  for (const like of likes) summary.append(createMemberName(like));
  return summary;
}

function createMemberName(member, tag = "span") {
  const name = document.createElement(tag);
  name.className = "social-member-name";
  name.textContent = member.userName || "未知成员";
  name.style.setProperty("--member-color", normalizeColor(member.color));
  return name;
}

function createCommentRow(comment) {
  const row = document.createElement("div");
  row.className = "comment";
  const avatar = document.createElement("span");
  avatar.className = "avatar";
  avatar.textContent = avatarInitial(comment.userName);
  avatar.style.setProperty("--avatar-color", normalizeColor(comment.color));
  const body = document.createElement("div");
  body.className = "comment-body";
  const meta = document.createElement("div");
  meta.className = "comment-meta";
  const name = createMemberName(comment, "strong");
  const time = document.createElement("span");
  time.textContent = compactTime(comment.createdAt);
  const text = document.createElement("p");
  text.textContent = comment.text || "";
  meta.append(name, time);
  body.append(meta, text);
  if (comment.userName === sharedOptions?.ownerName) {
    const remove = document.createElement("button");
    remove.className = "remove-comment";
    remove.type = "button";
    remove.textContent = "删除";
    remove.setAttribute("aria-label", "删除这条评论");
    const feedback = document.createElement("p");
    feedback.className = "comment-error";
    feedback.setAttribute("role", "status");
    feedback.hidden = true;
    remove.addEventListener("click", async () => {
      if (!window.confirm("确定删除这条评论？")) return;
      remove.disabled = true;
      feedback.hidden = true;
      try {
        await removeOwnComment(comment);
        await loadLikesPreservingViewport();
      } catch (error) {
        feedback.textContent = error.message || "删除评论失败，请重试。";
        feedback.hidden = false;
        remove.disabled = false;
      }
    });
    meta.append(remove);
    body.append(feedback);
  }
  row.append(avatar, body);
  return row;
}

function avatarInitial(name) {
  return String(name || "?").trim().slice(0, 1).toUpperCase() || "?";
}

function togglePrompts() {
  promptsVisible = !promptsVisible;
  document.body.classList.toggle("prompts-hidden", !promptsVisible);
  togglePromptsButton.setAttribute("aria-pressed", String(promptsVisible));
  togglePromptsButton.textContent = promptsVisible ? "隐藏提示词" : "显示提示词";
}

function toggleMultiSelect() {
  multiSelectMode = !multiSelectMode;
  document.body.classList.toggle("multi-select", multiSelectMode);
  multiSelectButton.setAttribute("aria-pressed", String(multiSelectMode));
  multiSelectButton.textContent = multiSelectMode ? "完成多选" : "多选存入 Eagle";
  if (!multiSelectMode) {
    selectedLikeKeys.clear();
    syncRenderedSelection();
  }
  updateSelectionActions();
}

function updateSelectedKey(likeKey, selected) {
  if (!likeKey) return;
  if (selected) selectedLikeKeys.add(likeKey);
  else selectedLikeKeys.delete(likeKey);
  updateSelectionActions();
}

function syncRenderedSelection() {
  for (const checkbox of grid.querySelectorAll(".select-like")) {
    const card = checkbox.closest(".card");
    checkbox.checked = selectedLikeKeys.has(card?.dataset.likeKey || "");
  }
}

function updateSelectionActions() {
  const selectedCount = currentItems.filter((item) => selectedLikeKeys.has(getSocialTargetId(item))).length;
  batchEagleButton.disabled = !multiSelectMode || selectedCount === 0;
  batchEagleButton.textContent = selectedCount ? `批量存入 Eagle (${selectedCount})` : "批量存入 Eagle";
}

async function importSelectedLikesToEagle() {
  const items = currentItems.filter((item) => selectedLikeKeys.has(getSocialTargetId(item)));
  if (!items.length) return;

  batchEagleButton.disabled = true;
  try {
    let importedCount = 0;
    for (const item of items) {
      batchEagleButton.textContent = `导入中 ${importedCount + 1}/${items.length}`;
      const response = await sendRuntimeMessage({
        type: MESSAGE.EAGLE_IMPORT_URL,
        item
      });
      if (!response?.ok) throw new Error(response?.error || "Eagle 导入失败。");
      importedCount += 1;
    }
    batchEagleButton.textContent = `已存入 ${importedCount} 个`;
    selectedLikeKeys.clear();
    syncRenderedSelection();
    window.setTimeout(updateSelectionActions, 1400);
  } catch (error) {
    batchEagleButton.textContent = error.message || "导入失败";
    window.setTimeout(updateSelectionActions, 1800);
  } finally {
    batchEagleButton.disabled = false;
  }
}
function createPreview(item, onMetadata) {
  const url = getReviewMediaUrl(item);
  if (!url) return document.createTextNode("暂无预览");

  if (isVideoItem(item)) {
    const video = document.createElement("video");
    const poster = normalizeUrl(item.pixmaxPreviewUrl || item.poster || item.thumbnailUrl);
    video.controls = true;
    video.muted = !reviewVideoSoundEnabled;
    video.playsInline = true;
    video.preload = poster ? "none" : "metadata";
    video.dataset.reviewVideo = "true";
    video.dataset.watchKey = getItemVideoWatchKey(item);
    video.dataset.src = url;
    if (!poster) video.src = url;
    video.addEventListener("click", (event) => {
      if (video.hasAttribute("src")) return;
      event.stopPropagation();
      video.src = video.dataset.src;
      video.play().catch(() => {});
    });
    video.addEventListener("loadedmetadata", () => {
      if (setVideoDimensions(item, video.videoWidth, video.videoHeight)) scheduleResolutionRender();
      onMetadata?.();
    });
    video.addEventListener("play", () => {
      markItemVideoWatched(item).catch(() => {});
    });
    video.addEventListener("volumechange", () => {
      const enabled = !video.muted && video.volume > 0;
      if (enabled === reviewVideoSoundEnabled) return;
      setReviewVideoSoundPreference(enabled);
    });
    if (poster) {
      video.poster = poster;
      const posterProbe = new Image();
      posterProbe.addEventListener("error", () => {
        if (!video.isConnected || video.hasAttribute("src")) return;
        video.removeAttribute("poster");
        video.preload = "metadata";
        video.src = video.dataset.src;
      }, { once: true });
      posterProbe.src = poster;
    }
    return video;
  }

  if (isAudioUrl(url)) {
    const audio = document.createElement("audio");
    audio.src = url;
    audio.controls = true;
    audio.preload = "metadata";
    return audio;
  }

  const image = document.createElement("img");
  image.src = url;
  image.loading = "lazy";
  image.alt = "";
  image.addEventListener("error", () => {
    image.replaceWith(document.createTextNode("预览暂不可用"));
  });
  return image;
}

function isVideoUrl(url) {
  return /\.(mp4|webm|mov)(\?|#|$)/i.test(String(url || ""));
}

function isVideoItem(item) {
  return item?.mediaType === "video" || isVideoUrl(normalizeUrl(item?.url));
}

function extractVideoWatchKeyFromUrl(value) {
  const url = String(value || "").trim();
  if (!url) return "";
  const resMatch = url.match(/RES-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (resMatch) return `res:${resMatch[0].toLowerCase()}`;
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    parsed.search = "";
    return `url:${parsed.href}`;
  } catch {
    return `url:${url.split(/[?#]/, 1)[0]}`;
  }
}

function getItemVideoWatchKey(item) {
  if (!isVideoItem(item)) return "";
  return (
    extractVideoWatchKeyFromUrl(item.url) ||
    extractVideoWatchKeyFromUrl(item.previewUrl) ||
    extractVideoWatchKeyFromUrl(item.poster) ||
    (getItemDownloadCode(item) ? `code:${getItemDownloadCode(item)}` : "") ||
    (item.assetUuid ? `asset:${String(item.assetUuid).toLowerCase()}` : "") ||
    (item.nodeId ? `node:${String(item.nodeId).toLowerCase()}` : "")
  );
}

function getWatchedVideoKeys(settings = {}) {
  const keys = Array.isArray(settings?.watchedVideoKeys) ? settings.watchedVideoKeys : [];
  return [...new Set(keys.map((key) => String(key || "").trim()).filter(Boolean))];
}

function getKnownVideoKeys(settings = {}) {
  const keys = Array.isArray(settings?.knownVideoKeys) ? settings.knownVideoKeys : [];
  return [...new Set(keys.map((key) => String(key || "").trim()).filter(Boolean))];
}

function getUnreadVideoKeys(settings = {}) {
  const keys = Array.isArray(settings?.unreadVideoKeys) ? settings.unreadVideoKeys : [];
  return [...new Set(keys.map((key) => String(key || "").trim()).filter(Boolean))];
}

function hasReviewWatchedVideoBaseline(settings = {}) {
  return Boolean(settings?.knownVideoReviewModelAt);
}

function getItemVideoWatchKeys(items) {
  return [
    ...new Set(
      (items || [])
        .map(getItemVideoWatchKey)
        .filter(Boolean)
    )
  ];
}

async function initializeSharedWatchedVideoBaseline(result) {
  const settings = result.currentOwnerSettings || {};
  const watchedKeys = new Set(getWatchedVideoKeys(settings));
  const knownKeys = new Set(getKnownVideoKeys(settings));
  const unreadKeys = new Set(getUnreadVideoKeys(settings).filter((key) => !watchedKeys.has(key)));
  let changed = unreadKeys.size !== getUnreadVideoKeys(settings).length;
  if (!hasReviewWatchedVideoBaseline(settings)) {
    unreadKeys.clear();
    for (const key of getItemVideoWatchKeys(result.allItems)) knownKeys.add(key);
    watchedVideoKeys = watchedKeys;
    knownVideoKeys = knownKeys;
    unreadVideoKeys = unreadKeys;
    const now = new Date().toISOString();
    await persistSharedVideoState({
      ...settings,
      knownVideoKeys: [...knownKeys],
      knownVideoReviewModelAt: now,
      unreadVideoKeys: [...unreadKeys],
      watchedVideoBaselineAt: settings.watchedVideoBaselineAt || now,
      watchedVideoReviewBaselineAt: now
    }).catch(() => {});
    return;
  }
  for (const key of getItemVideoWatchKeys(result.allItems)) {
    if (knownKeys.has(key)) continue;
    knownKeys.add(key);
    if (!watchedKeys.has(key)) unreadKeys.add(key);
    changed = true;
  }
  watchedVideoKeys = watchedKeys;
  knownVideoKeys = knownKeys;
  unreadVideoKeys = unreadKeys;
  if (changed) {
    persistSharedVideoState({
      ...settings,
      knownVideoKeys: [...knownKeys],
      knownVideoReviewModelAt: settings.knownVideoReviewModelAt || new Date().toISOString(),
      unreadVideoKeys: [...unreadKeys],
      watchedVideoKeys: [...watchedKeys]
    }).catch(() => {});
  }
}

async function markItemVideoWatched(item) {
  const watchKey = getItemVideoWatchKey(item);
  if (!watchKey) return;
  if (watchedVideoKeys.has(watchKey) && !unreadVideoKeys.has(watchKey)) return;
  watchedVideoKeys.add(watchKey);
  knownVideoKeys.add(watchKey);
  unreadVideoKeys.delete(watchKey);
  syncRenderedVideoWatchState(watchKey);
  if (sharedOptions?.ownerName) {
    await persistSharedVideoState({
      knownVideoKeys: [...knownVideoKeys],
      unreadVideoKeys: [...unreadVideoKeys],
      watchedVideoKeys: [...watchedVideoKeys]
    });
  }
}

function syncRenderedVideoWatchState(changedKey = "") {
  for (const card of grid.querySelectorAll(".card[data-watch-key]")) {
    const watchKey = card.dataset.watchKey || "";
    if (changedKey && watchKey !== changedKey) continue;
    card.classList.toggle("video-unwatched", Boolean(watchKey && unreadVideoKeys.has(watchKey)));
  }
}

function isAudioUrl(url) {
  return /\.(mp3|wav|m4a|aac|ogg)(\?|#|$)/i.test(String(url || ""));
}

function isLikelyVideoControlClick(event) {
  const video = event.currentTarget?.querySelector?.("video");
  if (!video) return false;
  const rect = video.getBoundingClientRect();
  if (!rect.width || !rect.height) return false;
  const controlHeight = Math.min(56, Math.max(38, rect.height * 0.18));
  return event.clientY >= rect.bottom - controlHeight;
}

function toggleReviewMediaPreview(preview) {
  if (!preview?.classList?.contains("media-preview")) return;
  if (expandedMediaPreview === preview) {
    collapseReviewMediaPreview();
    return;
  }
  expandReviewMediaPreview(preview);
}

function expandReviewMediaPreview(preview) {
  if (expandedMediaPreview && expandedMediaPreview !== preview) {
    collapseReviewMediaPreview();
  }
  expandedMediaPreview = preview;
  document.body.classList.add("media-expanded");
  preview.classList.add("expanded");
  preview.setAttribute("aria-expanded", "true");
  const video = preview.querySelector("video");
  if (video) applyReviewVideoSoundPreference(video);
}

function collapseReviewMediaPreview() {
  if (!expandedMediaPreview) return;
  expandedMediaPreview.classList.remove("expanded");
  expandedMediaPreview.setAttribute("aria-expanded", "false");
  expandedMediaPreview = null;
  document.body.classList.remove("media-expanded");
}

function setReviewVideoSoundPreference(enabled) {
  reviewVideoSoundEnabled = Boolean(enabled);
  chrome.storage.local.set({ [REVIEW_VIDEO_SOUND_KEY]: reviewVideoSoundEnabled }, () => {});
  syncReviewVideoSoundPreference();
}

function syncReviewVideoSoundPreference() {
  for (const video of document.querySelectorAll("video[data-review-video='true']")) {
    applyReviewVideoSoundPreference(video);
  }
}

function applyReviewVideoSoundPreference(video) {
  if (!video) return;
  video.muted = !reviewVideoSoundEnabled;
  if (reviewVideoSoundEnabled && video.volume === 0) video.volume = 1;
}

function getLikeKey(item) {
  return item?.likeKey || item?.nodeId || item?.url || "";
}

function removeLike(item) {
  if (!sharedOptions?.ownerName) return;
  removeSharedLike(item).then(loadLikes, (error) => renderError(error.message || String(error)));
}

function normalizeUrl(value) {
  const url = String(value || "").trim();
  return /^https?:\/\//i.test(url) ? url : "";
}

function isPixmaxReviewItem(item) {
  if (item?.pixmaxAssetUuid || item?.storageProvider === "pixmax") return true;
  if (!item?.website) return !item?.source || item.source === "pixmax";

  try {
    return new URL(item.website).origin === "https://app.pixmax.cn";
  } catch {
    return false;
  }
}

function getReviewMediaUrl(item) {
  return normalizeUrl(item?.url) || normalizeUrl(item?.previewUrl);
}

function buildFocusUrl(value, nodeId, item = {}) {
  const url = normalizeUrl(value);
  if (!url) return "";
  try {
    const parsed = new URL(url);
    parsed.searchParams.delete(FOCUS_PARAM);
    parsed.searchParams.delete(FOCUS_RECT_PARAM);
    parsed.searchParams.delete(FOCUS_ZOOM_PARAM);
    if (nodeId) parsed.searchParams.set(FOCUS_PARAM, nodeId);
    const rect = normalizeFocusRect(item.focusRect);
    if (rect) {
      parsed.searchParams.set(
        FOCUS_RECT_PARAM,
        [rect.x, rect.y, rect.width, rect.height].map(formatFocusNumber).join(",")
      );
      parsed.searchParams.set(FOCUS_ZOOM_PARAM, "1.15");
    }
    return parsed.href;
  } catch {
    return url;
  }
}

function formatFocusNumber(value) {
  return String(Math.round(Number(value) * 1000) / 1000);
}

function filenameFromUrl(value) {
  try {
    return decodeURIComponent(new URL(value).pathname.split("/").pop() || "");
  } catch {
    return "";
  }
}

function compactTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const delta = Date.now() - date.getTime();
  if (delta >= 0 && delta < 60_000) return "now";
  if (delta >= 0 && delta < 3_600_000) return `${Math.floor(delta / 60_000)}m`;
  if (delta >= 0 && delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h`;
  return date.toLocaleDateString();
}

function getSharedOptions(project) {
  const { fileUuid, ownerName } = project;
  return {
    color: normalizeColor(project.color),
    fileUuid,
    ownerName,
    projectId: project.id
  };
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
    throw new Error(result.errMessage || result.errCode || `Pixmax API failed: ${path}`);
  }
  return result;
}

async function fetchSharedCanvas() {
  const result = await apiPost("/canvas/get", { fileUuid: sharedOptions.fileUuid });
  if (!result.success) throw new Error(result.errMessage || result.errCode || "Could not read shared canvas.");
  return result.data;
}

async function fetchCanvas(fileUuid) {
  const result = await apiPost("/canvas/get", { fileUuid });
  if (!result.success) throw new Error(result.errMessage || result.errCode || "Could not read canvas.");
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

function normalizeSocialData(data = {}) {
  return {
    comments: Array.isArray(data.comments)
      ? data.comments
          .filter((comment) => comment && typeof comment === "object")
          .map((comment) => ({
            id: String(comment.id || ""),
            projectId: String(comment.projectId || "").trim(),
            targetKey: String(comment.targetKey || ""),
            targetOwner: String(comment.targetOwner || ""),
            userName: String(comment.userName || "").trim(),
            color: normalizeColor(comment.color),
            text: String(comment.text || "").trim().slice(0, 500),
            createdAt: String(comment.createdAt || "")
          }))
          .filter((comment) => comment.targetKey && comment.userName && comment.text)
      : [],
    likes: Array.isArray(data.likes)
      ? data.likes
          .filter((like) => like && typeof like === "object")
          .map((like) => ({
            projectId: String(like.projectId || "").trim(),
            targetKey: String(like.targetKey || ""),
            targetOwner: String(like.targetOwner || ""),
            userName: String(like.userName || "").trim(),
            color: normalizeColor(like.color),
            createdAt: String(like.createdAt || "")
          }))
          .filter((like) => like.targetKey && like.userName)
      : [],
    reviews: Array.isArray(data.reviews)
      ? data.reviews
          .filter((review) => review && typeof review === "object")
          .map((review) => ({
            projectId: String(review.projectId || "").trim(),
            targetKey: String(review.targetKey || ""),
            targetOwner: String(review.targetOwner || ""),
            userName: String(review.userName || "").trim(),
            color: normalizeColor(review.color),
            status: hasReviewStatus(review.status) ? review.status : "",
            tags: parseTags(Array.isArray(review.tags) ? review.tags.join(",") : review.tags),
            updatedAt: String(review.updatedAt || "")
          }))
          .filter((review) => review.targetKey && review.userName)
      : []
  };
}

function parseNodeMetaData(rawNode) {
  try {
    return JSON.parse(rawNode?.metaData || "{}");
  } catch {
    return {};
  }
}

function normalizeFocusRect(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const rect = {
    height: Number(value.height),
    width: Number(value.width),
    x: Number(value.x),
    y: Number(value.y)
  };
  if (![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return null;
  if (rect.width <= 0 || rect.height <= 0) return null;
  return rect;
}

function getNodeFocusRect(rawNode) {
  const metaData = parseNodeMetaData(rawNode);
  const position = metaData.position && typeof metaData.position === "object" ? metaData.position : {};
  const measured = metaData.measured && typeof metaData.measured === "object" ? metaData.measured : {};
  return normalizeFocusRect({
    height: metaData.height || measured.height || rawNode?.height || 260,
    width: metaData.width || measured.width || rawNode?.width || 360,
    x: position.x || 0,
    y: position.y || 0
  });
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

function compactId(value, length = 12) {
  return String(value || "").replace(/[^0-9a-z]/gi, "").slice(0, length);
}

function getAssetUuidFromNode(rawNode) {
  return String(
    rawNode?.defaultAsset?.assetsUuid ||
      rawNode?.defaultAsset?.assetUuid ||
      rawNode?.defaultAsset?.uuid ||
      rawNode?.defaultAsset?.id ||
      ""
  ).trim();
}

function buildDownloadCode(assetUuid, nodeId) {
  const assetCode = compactId(assetUuid);
  const nodeCode = compactId(nodeId);
  return assetCode && nodeCode ? `${assetCode}-${nodeCode}` : "";
}

function getItemDownloadCode(item) {
  const explicitCode = String(item?.downloadCode || item?.eagleCode || "").trim();
  if (/^[0-9a-z]{12}-[0-9a-z]{12}$/i.test(explicitCode)) return explicitCode;
  return buildDownloadCode(item?.assetUuid, item?.nodeId);
}

function buildAssetInfoByNodeId(nodes) {
  const map = new Map();
  for (const node of nodes || []) {
    if (!node?.uuid) continue;
    const assetUuid = getAssetUuidFromNode(node);
    const nodeMetaData = parseNodeMetaData(node)?.data || {};
    map.set(node.uuid, {
      annotation: String(nodeMetaData.annotation || nodeMetaData.prompt || nodeMetaData.description || "").trim(),
      assetUuid,
      downloadCode: buildDownloadCode(assetUuid, node.uuid),
      focusRect: getNodeFocusRect(node),
      mediaType: inferNodeMediaType(node),
      promptContent: Array.isArray(nodeMetaData.promptContent) ? nodeMetaData.promptContent : [],
      referenceImages: Array.isArray(nodeMetaData.referenceImages) ? nodeMetaData.referenceImages : [],
      ...getNodeVideoDimensions(node)
    });
  }
  return map;
}

function getNodeVideoDimensions(node) {
  if (inferNodeMediaType(node) !== "video") return {};
  const asset = node?.defaultAsset || {};
  const nodeMeta = parseNodeMetaData(node);
  const sources = [
    asset,
    asset.metadata,
    asset.metaData,
    asset.info,
    asset.data,
    nodeMeta.data?.asset,
    nodeMeta.data?.output,
    nodeMeta.data?.video,
    nodeMeta.video
  ];
  for (const rawSource of sources) {
    let source = rawSource;
    if (typeof source === "string") {
      try { source = JSON.parse(source); } catch { source = null; }
    }
    if (!source || typeof source !== "object") continue;
    const width = Number(source.videoWidth || source.pixelWidth || source.mediaWidth || source.width);
    const height = Number(source.videoHeight || source.pixelHeight || source.mediaHeight || source.height);
    if (Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0) {
      return { videoWidth: Math.round(width), videoHeight: Math.round(height) };
    }
  }
  return {};
}

function inferNodeMediaType(node) {
  const asset = node?.defaultAsset || {};
  const fields = [
    asset.fileType,
    asset.type,
    asset.mimeType,
    asset.mime,
    asset.contentType,
    asset.mediaType,
    asset.name,
    asset.fileName,
    asset.filename,
    asset.webUrl,
    asset.relativePath
  ].map((value) => String(value || "").toLowerCase());
  if (fields.some((value) => /video|\.mp4|\.webm|\.mov|\.m4v|\.avi|\.mkv/.test(value))) return "video";
  if (fields.some((value) => /audio|\.mp3|\.wav|\.m4a|\.aac|\.ogg/.test(value))) return "audio";
  if (fields.some((value) => /image|\.png|\.jpe?g|\.webp|\.gif|\.avif|\.bmp/.test(value))) return "image";
  return "";
}

function enrichItemWithAssetInfo(item, assetInfoByNodeId) {
  const info = assetInfoByNodeId.get(item?.nodeId);
  if (!info) return item;
  return {
    ...item,
    annotation: item.annotation || info.annotation,
    assetUuid: item.assetUuid || info.assetUuid,
    downloadCode: item.downloadCode || info.downloadCode,
    focusRect: normalizeFocusRect(item.focusRect) || info.focusRect,
    mediaType: item.mediaType || info.mediaType,
    promptContent: item.promptContent?.length ? item.promptContent : info.promptContent,
    referenceImages: item.referenceImages?.length ? item.referenceImages : info.referenceImages,
    videoWidth: item.videoWidth || info.videoWidth,
    videoHeight: item.videoHeight || info.videoHeight
  };
}

async function enrichItemsWithOriginalAssetInfo(items) {
  const pendingByFileUuid = new Map();
  let changed = false;
  for (const item of items || []) {
    if (
      getItemDownloadCode(item) &&
      normalizeFocusRect(item.focusRect) &&
      (!isVideoItem(item) || getVideoDimensions(item))
    ) continue;
    const fileUuid = String(item?.fileUuid || "").trim();
    const nodeId = String(item?.nodeId || "").trim();
    if (!fileUuid || !nodeId) continue;
    if (!pendingByFileUuid.has(fileUuid)) pendingByFileUuid.set(fileUuid, []);
    pendingByFileUuid.get(fileUuid).push(item);
  }

  await Promise.all(
    [...pendingByFileUuid.entries()].map(async ([fileUuid, fileItems]) => {
      try {
        const canvas = await fetchCanvas(fileUuid);
        const assetInfoByNodeId = buildAssetInfoByNodeId(canvas.nodes ?? []);
        for (const item of fileItems) {
          const info = assetInfoByNodeId.get(item.nodeId);
          if (!info) continue;
          if (!item.assetUuid && info.assetUuid) {
            item.assetUuid = info.assetUuid;
            changed = true;
          }
          if (!item.downloadCode && info.downloadCode) {
            item.downloadCode = info.downloadCode;
            changed = true;
          }
          if (!normalizeFocusRect(item.focusRect) && info.focusRect) {
            item.focusRect = info.focusRect;
            changed = true;
          }
          if (!item.mediaType && info.mediaType) {
            item.mediaType = info.mediaType;
            changed = true;
          }
          if (!item.annotation && info.annotation) {
            item.annotation = info.annotation;
            changed = true;
          }
          if (!item.promptContent?.length && info.promptContent?.length) {
            item.promptContent = info.promptContent;
            changed = true;
          }
          if (!item.referenceImages?.length && info.referenceImages?.length) {
            item.referenceImages = info.referenceImages;
            changed = true;
          }
          if (!getVideoDimensions(item) && info.videoWidth && info.videoHeight) {
            item.videoWidth = info.videoWidth;
            item.videoHeight = info.videoHeight;
            changed = true;
          }
        }
      } catch {
        // Some source canvases may be unavailable; keep the review board usable.
      }
    })
  );
  return changed;
}

function findSharedLikesOwnerNode(nodes, ownerName) {
  const textNodes = nodes.filter(isTextLikeNode);
  const marked = textNodes.find((node) => {
    const parsed = parseSharedLikeText(getRawNodeText(node));
    return parsed?.ownerName === ownerName;
  });
  if (marked) return marked;

  const byLabel = textNodes.find((node) => getRawNodeLabel(node) === ownerName);
  if (byLabel) return byLabel;

  return textNodes.find((node) => {
    const text = getRawNodeText(node).trim();
    return text === ownerName || text.split(/\r?\n/, 1)[0]?.trim() === ownerName;
  });
}

function findSocialDataNode(nodes) {
  const textNodes = nodes.filter(isTextLikeNode);
  const marked = textNodes.find((node) => parseSocialDataText(getRawNodeText(node)));
  if (marked) return marked;

  const byLabel = textNodes.find((node) => getRawNodeLabel(node) === SOCIAL_DATA_NODE_LABEL);
  if (byLabel) return byLabel;

  return textNodes.find((node) => {
    const text = getRawNodeText(node).trim();
    return text === SOCIAL_DATA_NODE_LABEL || text.split(/\r?\n/, 1)[0]?.trim() === SOCIAL_DATA_NODE_LABEL;
  });
}

function findLikeIndexNode(nodes) {
  const textNodes = nodes.filter(isTextLikeNode);
  const marked = textNodes.find((node) => parseLikeIndexText(getRawNodeText(node)));
  if (marked) return marked;
  return textNodes.find((node) => getRawNodeLabel(node) === LIKE_INDEX_NODE_LABEL);
}

function findLikeIndexNodes(nodes) {
  return nodes
    .filter(isTextLikeNode)
    .map((node) => ({ node, index: parseLikeIndexText(getRawNodeText(node)) }))
    .filter((entry) => entry.index);
}

function getOwnerLikeIndexLabel(ownerName) {
  return `${ownerName} 索引`;
}

function getLegacyOwnerLikeIndexLabel(ownerName) {
  return `${LIKE_INDEX_NODE_LABEL} - ${ownerName}`;
}

function findOwnerLikeIndexNode(nodes, ownerName) {
  const ownerLabel = getOwnerLikeIndexLabel(ownerName);
  const legacyOwnerLabel = getLegacyOwnerLikeIndexLabel(ownerName);
  const entries = findLikeIndexNodes(nodes);
  return (
    entries.find((entry) => getRawNodeLabel(entry.node) === ownerLabel)?.node ||
    entries.find((entry) => getRawNodeLabel(entry.node) === legacyOwnerLabel)?.node ||
    entries.find((entry) => {
      const owners = normalizeLikeIndex(entry.index).owners;
      return owners.length === 1 && owners[0].ownerName === ownerName;
    })?.node ||
    null
  );
}

function buildSharedLikeText(ownerName, items, color = DEFAULT_LIKE_COLOR, settings = {}) {
  return [
    ownerName,
    SHARED_LIKES_MARKER,
    JSON.stringify(
        {
          version: 1,
          ownerName,
          projectId: sharedOptions?.projectId || "",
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

function deriveLikeIndexFromCanvas(canvas) {
  const owners = [];

  for (const node of canvas.nodes ?? []) {
    if (!isTextLikeNode(node)) continue;
    const parsed = parseSharedLikeText(getRawNodeText(node));
    if (!parsed) continue;
    owners.push({
      color: parsed.color,
      keys: parsed.items.map(getLikeKey).filter(Boolean),
      ownerName: parsed.ownerName || getRawNodeLabel(node) || "Unknown"
    });
  }

  return normalizeLikeIndex({ owners });
}

function buildOwnerLikeIndex(ownerName, color, items) {
  const keys = [...new Set((items || []).map(getLikeKey).filter(Boolean))];
  return normalizeLikeIndex({
    owners: [
      {
        color: normalizeColor(color),
        keys,
        ownerName
      }
    ]
  });
}

function buildLikeIndexNode(nodes, ownerName, data) {
  const positions = nodes
    .filter(isTextLikeNode)
    .map((node) => parseNodeMetaData(node).position || {});
  const maxX = positions.reduce((value, position) => Math.max(value, Number(position.x) || 0), 0);

  return {
    uuid: crypto.randomUUID(),
    type: "BASE_TEXT",
    metaData: JSON.stringify({
      data: { label: getOwnerLikeIndexLabel(ownerName) },
      position: {
        x: maxX + 360,
        y: -520
      },
      measured: {
        width: 320,
        height: 180
      },
      width: 320,
      height: 180
    }),
    nodeText: buildLikeIndexText(data)
  };
}

function getSharedLikesFromCanvas(canvas, ownerName) {
  const allItems = [];
  let ownItems = [];
  let currentOwnerSettings = {};
  const ownerColors = new Map();
  const ownerRecords = [];
  const assetInfoByNodeId = buildAssetInfoByNodeId(canvas.nodes ?? []);
  let socialData = normalizeSocialData();
  const comments = new Map();

  for (const node of canvas.nodes ?? []) {
    if (!isTextLikeNode(node)) continue;
    const parsed = parseSharedLikeText(getRawNodeText(node));
    if (parsed) {
      const likedBy = parsed.ownerName || getRawNodeLabel(node) || "Unknown";
      const likedByColor = normalizeColor(parsed.color);
      ownerColors.set(likedBy, likedByColor);
      const items = parsed.items.map((item) =>
        enrichItemWithAssetInfo({ ...item, likedBy, likedByColor }, assetInfoByNodeId)
      );
      ownerRecords.push({
        color: likedByColor,
        items,
        node,
        ownerName: likedBy,
        settings: parsed.settings || {}
      });
      allItems.push(...items);
      if (likedBy === ownerName) {
        ownItems = items;
        currentOwnerSettings = parsed.settings || {};
      }
      continue;
    }

    const parsedSocialData = parseSocialDataText(getRawNodeText(node));
    if (parsedSocialData) {
      socialData = parsedSocialData;
      for (const comment of parsedSocialData.comments) {
        comments.set(getCommentKey(comment), comment);
      }
    }
  }

  socialData.comments = [...comments.values()];
  allItems.sort((first, second) => String(second.likedAt || "").localeCompare(String(first.likedAt || "")));
  return {
    allItems: attachSocialData(allItems, socialData, ownerName, ownerColors),
    ownItems,
    currentOwnerSettings,
    ownerRecords,
    socialData
  };
}

function attachSocialData(items, socialData, ownerName, ownerColors) {
  const likesByTarget = new Map();
  const commentsByTarget = new Map();
  const reviewsByTarget = new Map();

  for (const like of socialData.likes) {
    const targetId = getSocialEntryTargetId(like);
    const entry = {
      ...like,
      color: normalizeColor(ownerColors.get(like.userName) || like.color)
    };
    if (!likesByTarget.has(targetId)) likesByTarget.set(targetId, []);
    const existing = likesByTarget.get(targetId);
    if (!existing.some((item) => item.userName === entry.userName)) existing.push(entry);
  }

  for (const comment of socialData.comments) {
    const targetId = getSocialEntryTargetId(comment);
    const entry = {
      ...comment,
      color: normalizeColor(ownerColors.get(comment.userName) || comment.color)
    };
    if (!commentsByTarget.has(targetId)) commentsByTarget.set(targetId, []);
    commentsByTarget.get(targetId).push(entry);
  }

  for (const review of socialData.reviews) {
    const targetId = getSocialEntryTargetId(review);
    const entry = {
      ...review,
      color: normalizeColor(ownerColors.get(review.userName) || review.color)
    };
    if (!reviewsByTarget.has(targetId)) reviewsByTarget.set(targetId, []);
    reviewsByTarget.get(targetId).push(entry);
  }

  return items.map((item) => {
    const targetId = getSocialTargetId(item);
    const socialLikes = likesByTarget.get(targetId) || [];
    const socialComments = (commentsByTarget.get(targetId) || []).sort((first, second) =>
      String(first.createdAt || "").localeCompare(String(second.createdAt || ""))
    );
    const reviews = (reviewsByTarget.get(targetId) || []).sort((first, second) =>
      String(second.updatedAt || "").localeCompare(String(first.updatedAt || ""))
    );
    const ownReview = reviews.find((review) => review.userName === ownerName) || null;
    const pickedReview = reviews.find((review) => review.status === "pick");
    const maybeReview = reviews.find((review) => review.status === "maybe");
    const rejectReview = reviews.find((review) => review.status === "reject");
    const statusReview = pickedReview || maybeReview || rejectReview || ownReview;
    return {
      ...item,
      reviewStatus: statusReview?.status || "",
      reviewTags: mergeReviewTags(reviews),
      reviewByMe: ownReview,
      reviews,
      socialComments,
      socialLikedByMe: socialLikes.some((like) => like.userName === ownerName),
      socialLikes
    };
  });
}

function mergeReviewTags(reviews) {
  const output = [];
  const seen = new Set();
  for (const review of reviews) {
    for (const tag of review.tags || []) {
      const normalized = normalizeTag(tag);
      if (!normalized || seen.has(normalized)) continue;
      seen.add(normalized);
      output.push(normalized);
    }
  }
  return output;
}

function getSocialTargetId(item) {
  return JSON.stringify([String(item?.likedBy || ""), getLikeKey(item)]);
}

function getSocialEntryTargetId(entry) {
  return JSON.stringify([String(entry?.targetOwner || ""), String(entry?.targetKey || "")]);
}

function getCommentKey(comment) {
  return JSON.stringify([
    comment.targetOwner, comment.targetKey, comment.userName,
    comment.id || [comment.createdAt, comment.text]
  ]);
}

async function getSharedLikedItems(options) {
  sharedOptions = options;
  const canvas = await fetchSharedCanvas();
  const result = getSharedLikesFromCanvas(canvas, options.ownerName);
  const changedRecords = [];
  await Promise.all(
    result.ownerRecords.map(async (record) => {
      const [enriched, refreshed] = await Promise.all([
        enrichItemsWithOriginalAssetInfo(record.items),
        refreshPixmaxArchivedItemLinks(record.items)
      ]);
      const changed = enriched || refreshed;
      if (changed) changedRecords.push(record);
    })
  );
  syncSharedRuntimeItemsFromOwnerRecords(result);
  if (options.ownerName && changedRecords.length) {
    persistEnrichedSharedItems(canvas, changedRecords).catch(() => {});
  }
  return result;
}

function syncSharedRuntimeItemsFromOwnerRecords(result) {
  const updatedByIdentity = new Map();
  for (const record of result.ownerRecords || []) {
    for (const item of record.items || []) {
      updatedByIdentity.set(`${record.ownerName}\n${getLikeKey(item)}`, item);
    }
  }
  for (const runtimeItem of result.allItems || []) {
    const updated = updatedByIdentity.get(`${runtimeItem.likedBy || "Unknown"}\n${getLikeKey(runtimeItem)}`);
    if (updated) Object.assign(runtimeItem, updated);
  }
}

async function refreshPixmaxArchivedItemLinks(items) {
  const targets = (items || []).filter((item) =>
    (item?.storageProvider === "pixmax" || item?.pixmaxAssetUuid)
    && String(item?.pixmaxAssetUuid || item?.assetUuid || "").trim()
  );
  if (!targets.length) return false;
  const assetUuids = [...new Set(targets.map((item) =>
    String(item.pixmaxAssetUuid || item.assetUuid || "").trim()
  ))];
  let result;
  try {
    result = await apiPost("/assets/getAssetsLink", { assetUuids });
  } catch {
    return false;
  }
  if (!result.success || !Array.isArray(result.data)) return false;
  const byUuid = new Map(result.data.map((asset) => [
    String(asset?.assetsUuid || asset?.assetUuid || "").trim(),
    asset
  ]));
  let changed = false;
  for (const item of targets) {
    const assetUuid = String(item.pixmaxAssetUuid || item.assetUuid || "").trim();
    const asset = byUuid.get(assetUuid);
    if (!asset) continue;
    const url = resolvePixmaxArchivedAssetPath(asset, asset.webUrl || asset.relativePath);
    const previewUrl = resolvePixmaxArchivedAssetPath(
      asset,
      asset.previewWebUrl || asset.previewPath || asset.thumbnailWebUrl || asset.thumbnailPath
    );
    if (url && (item.url !== url || item.originalUrl !== url || item.pixmaxUrl !== url)) {
      item.url = url;
      item.originalUrl = url;
      item.pixmaxUrl = url;
      changed = true;
    }
    if (previewUrl && item.pixmaxPreviewUrl !== previewUrl) {
      item.pixmaxPreviewUrl = previewUrl;
      changed = true;
    }
    if (item.linkMayExpire !== false || item.storageProvider !== "pixmax") {
      item.linkMayExpire = false;
      item.storageProvider = "pixmax";
      changed = true;
    }
  }
  return changed;
}

function resolvePixmaxArchivedAssetPath(asset, rawPath) {
  const path = String(rawPath || "").trim();
  if (!path) return "";
  if (/^https?:\/\//i.test(path)) return path;
  const domain = String(asset?.ossDomain || "").trim().replace(/\/+$/, "");
  if (asset?.ossSynced && /^https?:\/\//i.test(domain)) {
    return `${domain}${path.startsWith("/") ? path : `/${path}`}`;
  }
  return "";
}

async function persistEnrichedSharedItems(canvas, records, retryCount = 1) {
  const update = records.map((record) => ({
    uuid: record.node.uuid,
    metaData: record.node.metaData || "{}",
    nodeText: buildSharedLikeText(
      record.ownerName,
      stripRuntimeFields(record.items),
      record.color,
      record.settings
    )
  }));
  if (!update.length) return;

  const result = await apiPost("/canvas/node/batch", {
    fileUuid: sharedOptions.fileUuid,
    baseRevision: canvas.revision,
    create: [],
    update,
    delete: []
  });

  if (!result.success) {
    if (result.errCode === CANVAS_REVISION_CONFLICT && retryCount > 0) {
      const nextCanvas = await fetchSharedCanvas();
      const nextRecords = records
        .map((record) => {
          const node = findSharedLikesOwnerNode(nextCanvas.nodes ?? [], record.ownerName);
          return node ? { ...record, node } : null;
        })
        .filter(Boolean);
      return persistEnrichedSharedItems(nextCanvas, nextRecords, retryCount - 1);
    }
    throw new Error(result.errMessage || result.errCode || "Could not persist Eagle codes.");
  }
}

function stripRuntimeFields(items) {
  return (items || []).map((item) => {
    const {
      likedBy,
      likedByColor,
      reviewStatus,
      reviewTags,
      reviewByMe,
      reviews,
      socialComments,
      socialLikedByMe,
      socialLikes,
      ...storedItem
    } = item;
    return storedItem;
  });
}

async function saveSharedOwnItems(items, retryCount = 1) {
  const canvas = await fetchSharedCanvas();
  const ownerNode = findSharedLikesOwnerNode(canvas.nodes ?? [], sharedOptions.ownerName);
  if (!ownerNode) {
    throw new Error(`Shared canvas has no text node named "${sharedOptions.ownerName}".`);
  }

  const result = await apiPost("/canvas/node/batch", {
    fileUuid: sharedOptions.fileUuid,
    baseRevision: canvas.revision,
    create: [],
    update: [
      {
        uuid: ownerNode.uuid,
        metaData: ownerNode.metaData || "{}",
        nodeText: buildSharedLikeText(
          sharedOptions.ownerName,
          items,
          sharedOptions.color || parseSharedLikeText(getRawNodeText(ownerNode))?.color,
          parseSharedLikeText(getRawNodeText(ownerNode))?.settings || {}
        )
      }
    ],
    delete: []
  });

  if (!result.success) {
    if (result.errCode === CANVAS_REVISION_CONFLICT && retryCount > 0) {
      return saveSharedOwnItems(items, retryCount - 1);
    }
    throw new Error(result.errMessage || result.errCode || "Could not update shared Likes.");
  }

  if (!sharedOptions.projectId) {
    try {
      const nextCanvas = await fetchSharedCanvas();
      await upsertLikeIndexForOwner(nextCanvas, sharedOptions.ownerName, sharedOptions.color, items);
    } catch {
      // Likes were saved successfully; the index can be repaired on the next write.
    }
  }
}

async function upsertLikeIndexForOwner(canvas, ownerName, color, items, retryCount = 1) {
  const indexNode = findOwnerLikeIndexNode(canvas.nodes ?? [], ownerName);
  const nextIndex = buildOwnerLikeIndex(ownerName, color, items);
  const payload = indexNode
    ? {
        create: [],
        update: [
          {
            uuid: indexNode.uuid,
            metaData: indexNode.metaData || "{}",
            nodeText: buildLikeIndexText(nextIndex)
          }
        ]
    }
    : {
        create: [buildLikeIndexNode(canvas.nodes ?? [], ownerName, nextIndex)],
        update: []
      };

  const result = await apiPost("/canvas/node/batch", {
    fileUuid: sharedOptions.fileUuid,
    baseRevision: canvas.revision,
    create: payload.create,
    update: payload.update,
    delete: []
  });

  if (!result.success) {
    if (result.errCode === CANVAS_REVISION_CONFLICT && retryCount > 0) {
      const nextCanvas = await fetchSharedCanvas();
      return upsertLikeIndexForOwner(nextCanvas, ownerName, color, items, retryCount - 1);
    }
    throw new Error(result.errMessage || result.errCode || "Could not update shared Likes index.");
  }
}

async function updateSocialData(mutator, retryCount = 1) {
  const canvas = await fetchSharedCanvas();
  const socialNode = findSocialDataNode(canvas.nodes ?? []);
  const previousData = socialNode ? parseSocialDataText(getRawNodeText(socialNode)) : null;
  const nextData = normalizeSocialData(mutator(previousData || normalizeSocialData()));
  const payload = socialNode
    ? {
        create: [],
        update: [
          {
            uuid: socialNode.uuid,
            metaData: socialNode.metaData || "{}",
            nodeText: buildSocialDataText(nextData)
          }
        ]
      }
    : {
        create: [buildSocialDataNode(canvas.nodes ?? [], nextData)],
        update: []
      };

  const result = await apiPost("/canvas/node/batch", {
    fileUuid: sharedOptions.fileUuid,
    baseRevision: canvas.revision,
    create: payload.create,
    update: payload.update,
    delete: []
  });

  if (!result.success) {
    if (result.errCode === CANVAS_REVISION_CONFLICT && retryCount > 0) {
      return updateSocialData(mutator, retryCount - 1);
    }
    throw new Error(result.errMessage || result.errCode || "Could not update Pixmax Likes comments.");
  }
}

function buildSocialDataNode(nodes, data) {
  const positions = nodes
    .filter(isTextLikeNode)
    .map((node) => parseNodeMetaData(node).position || {});
  const maxX = positions.reduce((value, position) => Math.max(value, Number(position.x) || 0), 0);

  return {
    uuid: crypto.randomUUID(),
    type: "BASE_TEXT",
    metaData: JSON.stringify({
      data: { label: SOCIAL_DATA_NODE_LABEL },
      position: {
        x: maxX + 360,
        y: 120
      },
      measured: {
        width: 360,
        height: 220
      },
      width: 360,
      height: 220
    }),
    nodeText: buildSocialDataText(data)
  };
}

async function toggleSocialLike(item) {
  const targetKey = getLikeKey(item);
  const targetOwner = String(item.likedBy || "");
  const userName = sharedOptions.ownerName;
  const color = normalizeColor(sharedOptions.color);
  if (!targetKey || !userName) return;

  await updateSocialData((data) => {
    const likes = data.likes.filter(
      (like) =>
        !(
          like.targetKey === targetKey &&
          like.targetOwner === targetOwner &&
          like.userName === userName
        )
    );
    if (likes.length === data.likes.length) {
      likes.push({
        projectId: sharedOptions.projectId,
        targetKey,
        targetOwner,
        userName,
        color,
        createdAt: new Date().toISOString()
      });
    }
    return {
      ...data,
      likes
    };
  });
}

async function addSocialComment(item, text) {
  const targetKey = getLikeKey(item);
  const targetOwner = String(item.likedBy || "");
  const userName = sharedOptions.ownerName;
  const color = normalizeColor(sharedOptions.color);
  const commentText = String(text || "").trim().slice(0, 500);
  if (!targetKey || !userName || !commentText) return;

  await updateSocialData((data) => ({
    ...data,
    comments: [
      ...data.comments,
      {
        id: crypto.randomUUID(),
        projectId: sharedOptions.projectId,
        targetKey,
        targetOwner,
        userName,
        color,
        text: commentText,
        createdAt: new Date().toISOString()
      }
    ]
  }));
}

async function removeOwnComment(comment, options = sharedOptions, retryCount = 1) {
  const { fileUuid, ownerName } = options || {};
  if (!fileUuid || !ownerName || comment.userName !== ownerName) {
    throw new Error("只能删除当前共享用户名发表的评论。");
  }
  const targetKey = getCommentKey(comment);
  const canvas = await fetchCanvas(fileUuid);
  const update = [];
  for (const node of canvas.nodes ?? []) {
    const data = parseSocialDataText(getRawNodeText(node));
    if (!data) continue;
    const comments = data.comments.filter((entry) => getCommentKey(entry) !== targetKey);
    if (comments.length === data.comments.length) continue;
    update.push({
      uuid: node.uuid,
      metaData: node.metaData || "{}",
      nodeText: buildSocialDataText({ ...data, comments })
    });
  }
  if (!update.length) return;

  const result = await apiPost("/canvas/node/batch", {
    fileUuid, baseRevision: canvas.revision, create: [], update, delete: []
  });
  if (!result.success) {
    if (result.errCode === CANVAS_REVISION_CONFLICT && retryCount > 0) {
      return removeOwnComment(comment, options, retryCount - 1);
    }
    throw new Error(result.errMessage || result.errCode || "删除评论失败，请重试。");
  }
}

async function setReviewStatus(item, status) {
  const normalizedStatus = hasReviewStatus(status) ? status : "";
  await updateReviewData(item, (review) => ({
    ...review,
    status: normalizedStatus
  }));
}

async function addReviewTags(item, tags) {
  const nextTags = parseTags(tags.join(","));
  if (!nextTags.length) return;
  await updateReviewData(item, (review) => ({
    ...review,
    tags: mergeTags(review.tags, nextTags)
  }));
}

async function removeReviewTag(item, tag) {
  const targetTag = normalizeTag(tag);
  if (!targetTag) return;
  await updateReviewData(item, (review) => ({
    ...review,
    tags: (review.tags || []).filter((itemTag) => normalizeTag(itemTag) !== targetTag)
  }));
}

async function updateReviewData(item, mutator) {
  const targetKey = getLikeKey(item);
  const targetOwner = String(item.likedBy || "");
  const userName = sharedOptions.ownerName;
  const color = normalizeColor(sharedOptions.color);
  if (!targetKey || !userName) return;

  await updateSocialData((data) => {
    const reviews = data.reviews.filter(
      (review) =>
        !(
          review.targetKey === targetKey &&
          review.targetOwner === targetOwner &&
          review.userName === userName
        )
    );
    const previous = data.reviews.find(
      (review) =>
        review.targetKey === targetKey &&
        review.targetOwner === targetOwner &&
        review.userName === userName
    ) || {
      targetKey,
      targetOwner,
      userName,
      projectId: sharedOptions.projectId,
      color,
      status: "",
      tags: []
    };
    const mutated = mutator(previous);
    const next = {
      ...mutated,
      targetKey,
      targetOwner,
      userName,
      projectId: sharedOptions.projectId,
      color,
      tags: parseTags((mutated.tags || []).join(",")),
      updatedAt: new Date().toISOString()
    };
    if (next.status || next.tags.length) reviews.push(next);
    return {
      ...data,
      reviews
    };
  });
}

async function persistSharedVideoState(nextSettings = null, retryCount = 1) {
  const canvas = await fetchSharedCanvas();
  const ownerNode = findSharedLikesOwnerNode(canvas.nodes ?? [], sharedOptions.ownerName);
  if (!ownerNode) throw new Error(`Shared canvas has no text node named "${sharedOptions.ownerName}".`);
  const parsed = parseSharedLikeText(getRawNodeText(ownerNode));
  const settings = parsed?.settings && typeof parsed.settings === "object" ? parsed.settings : {};
  const mergedWatchedKeys = getWatchedVideoKeys({
    watchedVideoKeys: [
      ...getWatchedVideoKeys(settings),
      ...getWatchedVideoKeys(nextSettings)
    ]
  });
  const mergedSettings = {
    ...settings,
    ...(nextSettings || {}),
    watchedVideoBaselineAt:
      nextSettings?.watchedVideoBaselineAt || settings.watchedVideoBaselineAt || new Date().toISOString(),
    watchedVideoReviewBaselineAt:
      nextSettings?.watchedVideoReviewBaselineAt || settings.watchedVideoReviewBaselineAt || "",
    knownVideoReviewModelAt:
      nextSettings?.knownVideoReviewModelAt || settings.knownVideoReviewModelAt || "",
    knownVideoKeys: getKnownVideoKeys({
      knownVideoKeys: [
        ...getKnownVideoKeys(settings),
        ...getKnownVideoKeys(nextSettings)
      ]
    }),
    unreadVideoKeys: getUnreadVideoKeys({
      unreadVideoKeys: [
        ...getUnreadVideoKeys(settings),
        ...getUnreadVideoKeys(nextSettings)
      ]
    }).filter((key) => !mergedWatchedKeys.includes(key)),
    watchedVideoKeys: mergedWatchedKeys
  };
  const result = await apiPost("/canvas/node/batch", {
    fileUuid: sharedOptions.fileUuid,
    baseRevision: canvas.revision,
    create: [],
    update: [
      {
        uuid: ownerNode.uuid,
        metaData: ownerNode.metaData || "{}",
        nodeText: buildSharedLikeText(
          sharedOptions.ownerName,
          parsed?.items || [],
          sharedOptions.color || parsed?.color,
          mergedSettings
        )
      }
    ],
    delete: []
  });

  if (!result.success) {
    if (result.errCode === CANVAS_REVISION_CONFLICT && retryCount > 0) {
      return persistSharedVideoState(nextSettings, retryCount - 1);
    }
    throw new Error(result.errMessage || result.errCode || "Could not update watched videos.");
  }
}

function parseTags(value) {
  const raw = Array.isArray(value) ? value.join(",") : String(value || "");
  const tags = raw
    .split(/[,\n,#\uFF0C\u3001]+/)
    .map(normalizeTag)
    .filter(Boolean);
  return [...new Set(tags)].slice(0, 12);
}

function normalizeTag(value) {
  return String(value || "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 28);
}

function mergeTags(first = [], second = []) {
  return parseTags([...first, ...second].join(","));
}

function hasReviewStatus(status) {
  return Object.prototype.hasOwnProperty.call(REVIEW_STATUSES, status);
}

async function removeSharedLike(item) {
  if (item.likedBy && item.likedBy !== sharedOptions.ownerName) return;
  const canvas = await fetchSharedCanvas();
  const ownerNode = findSharedLikesOwnerNode(canvas.nodes ?? [], sharedOptions.ownerName);
  if (!ownerNode) throw new Error(`Shared canvas has no text node named "${sharedOptions.ownerName}".`);
  const parsed = parseSharedLikeText(getRawNodeText(ownerNode));
  const targetKey = getLikeKey(item);
  const items = (parsed?.items || []).filter((likedItem) => getLikeKey(likedItem) !== targetKey);
  await saveSharedOwnItems(items);
}

function normalizeColor(value) {
  const color = String(value || "").trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : DEFAULT_LIKE_COLOR;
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
