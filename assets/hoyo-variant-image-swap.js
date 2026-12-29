/* HOYO 变体图片即时切换 —— 2026-10-26(方案②:前端乐观换图)
   原理:点选项时用 data-variant-id 立刻换主图(0 延迟),主题自己的服务端请求照常跑
        用于校正价格/库存;若主题重新渲染后覆盖,以主题结果为准。
   安全:独立文件,删 layout 里的 <script> 即回滚。 */
(function () {
  var MAP = null;

  function getMap() {
    if (MAP) return MAP;
    var el = document.getElementById('hoyo-variant-images');
    if (!el) return null;
    try { MAP = JSON.parse(el.textContent); } catch (e) { MAP = null; }
    return MAP;
  }

  function mainImage() {
    var selectors = [
      'product-media img',
      '.product-media img',
      '[class*="product-media"] img',
      '.product__media img',
      '.media-gallery img',
      '.card-gallery img',
      'main img[srcset]',
    ];
    for (var i = 0; i < selectors.length; i++) {
      var list = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < list.length; j++) {
        var img = list[j];
        if (!img || img.closest('.thumbnail-list, [class*="thumbnail"]')) continue;
        if (img.getBoundingClientRect().width < 120) continue;
        return img;
      }
    }
    return null;
  }

  function swap(variantId) {
    var map = getMap();
    if (!map || !variantId || !map[variantId]) return;
    var img = mainImage();
    if (!img) return;
    var data = map[variantId];
    if (data.src) img.src = data.src;
    if (data.srcset) img.srcset = data.srcset;
    else img.removeAttribute('srcset');
    if (data.alt) img.alt = data.alt;
    img.setAttribute('data-hoyo-swapped', 'true');
    /* 图库把选中图排最前 ⇒ 高亮第 0 个,避免闪动 */ if (data.mediaIndex !== undefined) syncThumbHighlight(0);
    // 只改 aria-selected 同步高亮(不点击 ⇒ 无动画 ✓)
  }

  document.addEventListener(
    'change',
    function (e) {
      var input = e.target;
      if (!input || !input.matches || !input.matches('input[data-option-available]')) return;
      var vid = input.getAttribute('data-variant-id');
      if (vid) swap(vid);
    },
    true
  );

  document.addEventListener(
    'click',
    function (e) {
      var label = e.target && e.target.closest && e.target.closest('label');
      if (!label) return;
      var input = label.querySelector('input[data-variant-id]');
      if (input) {
        swap(input.getAttribute('data-variant-id'));
        // 同步 "Color Hyacine" 这类当前值文字(不等服务器)
        var fs = input.closest('fieldset');
        var labelSpan = fs ? fs.querySelector('legend .variant-option__swatch-value') : null;
        if (labelSpan && input.value) labelSpan.textContent = input.value;
      }
    },
    true
  );
})();

  // 同步缩略图选中态(避免等服务器)
  function selectThumb(mediaIndex) {
    if (mediaIndex === undefined || mediaIndex === null || mediaIndex < 0) return;
    var thumbs = document.querySelectorAll('.slideshow-controls__thumbnail');
    var t = thumbs[mediaIndex];
    if (t && t.getAttribute('aria-selected') !== 'true') {
      t.click();
    }
  }

  /* 缩略图高亮即时同步:只改 aria-selected 属性(不点击 ⇒ 没有滑动动画 ✓) */
  function syncThumbHighlight(mediaIndex) {
    if (mediaIndex === undefined || mediaIndex === null || mediaIndex < 0) return;
    var thumbs = document.querySelectorAll('.slideshow-controls__thumbnail');
    for (var i = 0; i < thumbs.length; i++) {
      if (i === mediaIndex) {
        if (thumbs[i].getAttribute('aria-selected') !== 'true') thumbs[i].setAttribute('aria-selected', 'true');
      } else if (thumbs[i].getAttribute('aria-selected') === 'true') {
        thumbs[i].setAttribute('aria-selected', 'false');
      }
    }
  }