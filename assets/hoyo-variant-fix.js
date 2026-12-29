/* HOYO 变体选择修正 —— 2026-10-26
   问题:切主选项(Region)后,子选项(Character)会保留一个在新地区不可用的值(例如 Kaeya)。
   做法:DOM 变化后检查每个选项组,若"已选值"的 data-option-available="false",
        自动点选第一个可用的值(触发主题自己的 change 流程,后续由主题重新渲染)。
   安全性:独立文件,不修改主题核心 JS;从 layout 引入,删掉 script 标签即完全回滚。 */
(function () {
  var busy = false;
  var timer = null;

  function fixOnce() {
    if (busy) return;
    var groups = Array.prototype.filter.call(
      document.querySelectorAll('fieldset'),
      function (fs) {
        return fs.querySelector('input[data-option-available]');
      }
    );

    for (var i = 0; i < groups.length; i++) {
      var g = groups[i];
      var checked = g.querySelector('input[data-option-available]:checked');
      if (!checked) continue;
      if (checked.getAttribute('data-option-available') !== 'false') continue;

      var candidates = g.querySelectorAll('input[data-option-available="true"]:not(:checked)');
      var target = candidates[0];
      if (!target) continue;

      busy = true;
      target.click();
      window.setTimeout(function () { busy = false; }, 600);
      return;
    }
  }

  function schedule() {
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(fixOnce, 250);
  }

  var observer = new MutationObserver(schedule);
  observer.observe(document.documentElement, { childList: true, subtree: true });

  document.addEventListener('change', function (e) {
    if (e.target && e.target.matches && e.target.matches('input[data-option-available]')) schedule();
  }, true);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', schedule);
  } else {
    schedule();
  }
})();