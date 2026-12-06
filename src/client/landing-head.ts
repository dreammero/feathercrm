// Runs in the landing page's head before the first paint (no inline scripts under the CSP): the hero's words wait
// for motion.js (m-enter; after 700 ms they show anyway) and the moments' guard (mo-js; mo-safe after 2.5 s).
{
  const page = document.documentElement;
  page.classList.add('m-enter', 'mo-js');
  setTimeout(() => page.classList.add('m-enter-done'), 700);
  setTimeout(() => page.classList.add('mo-safe'), 2500);
}
