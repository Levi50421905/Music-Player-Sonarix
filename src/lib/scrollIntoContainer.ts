/**
 * Gulir elemen ke tengah (atau sekadar terlihat) HANYA di dalam kontainer
 * scroll terdekatnya. `Element.scrollIntoView` ikut menggulir semua leluhur,
 * termasuk dokumen, sehingga seluruh tampilan bisa bergeser beberapa piksel.
 */
export function scrollIntoContainer(
  el: HTMLElement | null | undefined,
  block: "center" | "nearest" = "center",
  behavior: ScrollBehavior = "smooth",
): void {
  if (!el) return;
  let parent = el.parentElement;
  while (parent) {
    const oy = getComputedStyle(parent).overflowY;
    if ((oy === "auto" || oy === "scroll") && parent.scrollHeight > parent.clientHeight) break;
    parent = parent.parentElement;
  }
  if (!parent) return;
  const pr = parent.getBoundingClientRect();
  const er = el.getBoundingClientRect();
  const offset = er.top - pr.top + parent.scrollTop;
  let top: number;
  if (block === "center") {
    top = offset - (parent.clientHeight - er.height) / 2;
  } else {
    if (er.top >= pr.top && er.bottom <= pr.bottom) return;
    top = er.top < pr.top ? offset : offset - parent.clientHeight + er.height;
  }
  parent.scrollTo({ top: Math.max(0, top), behavior });
}
