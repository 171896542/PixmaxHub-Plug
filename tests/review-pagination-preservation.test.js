Deno.test("preserves loaded Review Board pages after changing review status", async () => {
  const source = await Deno.readTextFile(new URL("../likes.js", import.meta.url));
  const captureStart = source.indexOf("function captureGridViewport()");
  const restoreStart = source.indexOf("function restoreGridViewport(viewport)");
  const restoreEnd = source.indexOf("async function loadLikesPreservingViewport()", restoreStart);
  const captureSource = source.slice(captureStart, restoreStart);
  const restoreSource = source.slice(restoreStart, restoreEnd);

  if (!captureSource.includes("renderedCount,")) {
    throw new Error("The viewport snapshot must remember how many cards were loaded");
  }
  if (!restoreSource.includes("while (renderedCount < targetRenderedCount) appendNextItems();")) {
    throw new Error("Previously loaded card batches must be restored before scroll position");
  }
  if (restoreSource.indexOf("appendNextItems()") > restoreSource.indexOf("const restore =")) {
    throw new Error("Card batches must be restored before looking up the scroll anchor");
  }
});
