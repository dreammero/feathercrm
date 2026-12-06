// The projects page as folders (src/routes/projects.tsx): the search box hides the folders whose name and
// client do not hold every word typed. The filters swap #project-folders, so the search runs again after.
function folderSearch(root: HTMLElement) {
  const search = root.querySelector<HTMLInputElement>('[data-folders-search]');
  const apply = () => {
    const terms = (search?.value ?? '').trim().toLowerCase().split(/\s+/).filter(Boolean);
    let shown = 0;
    root.querySelectorAll<HTMLElement>('[data-folder]').forEach((folder) => {
      const text = (folder.dataset.folderText ?? '').toLowerCase();
      const match = terms.every((t) => text.includes(t));
      folder.hidden = !match;
      if (match) shown++;
    });
    const empty = root.querySelector<HTMLElement>('[data-folders-empty]');
    if (empty) empty.hidden = shown > 0;
  };
  search?.addEventListener('input', apply);
  search?.form?.addEventListener('submit', (e) => e.preventDefault());
  document.body.addEventListener('htmx:afterSwap', apply);
}

const folders = document.querySelector<HTMLElement>('[data-folders]');
if (folders) folderSearch(folders);
