# PixmaxHub Plug

Chrome extension that adds helper actions to Pixmax's selected-node toolbar:

- Select linked nodes: keep the main node selected and add directly linked nodes.
- Create duplicate: run the same selection step, then trigger Pixmax's native copy and paste-with-links shortcuts.
- Repaired paste-with-links: add a fixed variant next to Pixmax's native context-menu paste-with-links action.
- Save to Eagle: send Pixmax's original asset URL to Eagle's local Web API.
- Like: save generated results to the current team project.
- Review Board: search shared Likes, filter by review status, mark results as Pick/Maybe/Reject, tag results, and keep team comments/likes in the shared canvas.

## Team Likes

Generated results with Pixmax's native download action get a heart Like button in the selected-node toolbar.

The extension reads team projects from your signed-in Pixmax account and selects the project of the open workspace. For shared Likes, each project must have exactly one canvas named **PixmaxHub 项目数据库-勿删**. When the canvas is missing, click **创建项目数据库** in the popup or Review Board to create it in the selected project. The extension requires a single matching canvas before it can save team Likes. In the **共享成员** card, select an existing member or enter a username and click **保存用户名**. The last saved username is offered when setting up another project. Each project keeps its own saved member. Team Likes start working once both the canvas and member are ready.

Open the extension popup and click **Open Likes** to view, copy, open, or remove saved results. In the Likes page, **Open** adds a focus hint so the Pixmax page can select and highlight the original node after the canvas renders.

On the review board, team members can filter by owner, search across names/prompts/tags/comments, mark each result as Pick/Maybe/Reject, add tags, and leave likes/comments. Review data is stored in the shared canvas text node marked `PIXMAX_LIKES_SOCIAL_V1`.


## Eagle Import

1. Open Eagle App.
2. Click the extension icon, refresh the Eagle folder list, and select a target folder.
3. Select a Pixmax image, video, or audio node that has Pixmax's native download action.
4. Click the Eagle import action in the selected-node toolbar.

The extension sends Pixmax's original asset URL to Eagle at `http://localhost:41595`. When the Pixmax node has a generation prompt, the extension saves that prompt as the Eagle item description.

## Install

1. Open `chrome://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select this extension folder.
5. Refresh an open `https://app.pixmax.cn/workspace/...` page.

## GitHub Online Update

This internal build can check a GitHub repository for a newer `manifest.json` version and install the allowed extension files into the local unpacked extension folder after the user clicks **安装更新**.

In the extension popup:

1. Enter a GitHub repository URL such as `https://github.com/owner/repo`, or a branch URL such as `https://github.com/owner/repo/tree/main`.
2. Click **检查更新**.
3. If a newer version is found, click **安装更新**. If prompted, select the same extension folder already loaded in Chrome. The update continues after permission is granted.

The updater replaces files in the selected extension folder. Eagle settings and usernames are kept in Chrome extension storage. The update directory is remembered on this device in IndexedDB. Chrome may ask again for write permission to the remembered directory.
