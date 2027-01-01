import './style.css';
import { start, type View } from './app';

// The build that other sites load. The host page puts one empty box on the page:
//
//   <div data-job-script-helper data-view="explain" data-write-url="/tools/job-script-helper/write/"></div>
//
// data-view picks the view (write or explain). data-write-url, when set, is where "Edit it in the form" goes.
// The host page shows its own links between the views, so the app's tabs stay hidden. Every style lives
// under the .jsh class, so the app can't change the rest of the host page.
const root = document.querySelector<HTMLElement>('[data-job-script-helper]');
if (root) {
  root.classList.add('jsh');
  const view: View = root.dataset.view === 'explain' ? 'explain' : 'write';
  start(root, { view, tabs: false, writeUrl: root.dataset.writeUrl || undefined });
}
