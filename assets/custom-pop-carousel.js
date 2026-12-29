/**
 * 系列轮播（毛玻璃背景）—— 复刻 popmart.com/us 的移动端产品轮播
 *
 * 职责：
 *   1. 无限循环：两侧克隆 + 停稳后瞬间跳到等价真实卡片
 *   2. 判定哪张卡片停在正中间 → 换卡片激活态；**停稳后**才换背景图
 *   3. Tab 切换：面板显隐 + 下划线滑动 + 背景跟着换
 *   4. Tab 栏生成：按各 panel 的 data-title 建按钮
 *
 * ── 三个关键设计（都是踩过坑才定下来的）────────────────────
 *
 * ① 跳转后必须**立刻**同步 activeCard，不能等 scroll 事件。
 *    scrollend 可能先于下一帧 rAF 到达，那时 activeCard 还指向旧的克隆体，
 *    recenterLoop 会用旧状态再跳一次 → 来回震荡，两侧卡片疯狂闪。
 *
 * ② 背景只在**停稳后**换，滚动过程中不换。
 *    否则快速滑动时背景会逐张交叉淡入 → 整块背景闪。
 *
 * ③ 滚动过程中给根元素加 is-scrolling，CSS 里关掉卡片的过渡。
 *    否则每帧切换激活卡都会重启 0.35s 的 scale/opacity 动画，
 *    侧边卡片会不停缩放闪烁。
 *
 * ── 其它 ────────────────────────────────────────────────────
 * · Tab 栏要在这里生成：section 读不到 theme block 的 settings
 *   （实测循环次数对、settings 全空），series block 只能把系列名
 *   输出到 data-title。
 * · 面板显隐用 is-active 类而不是 hidden：面板由 theme block 渲染，
 *   不知道自己是第几个，没法在服务端标「第一个可见」。
 * · 判定「居中卡」不用 IntersectionObserver：桌面宽屏下多张卡同时
 *   100% 可见，ratio 会打平选不准。改成算离轨道中心最近的。
 */
(function () {
  var ROOT = '[data-pcarousel]';

  /* 停稳后多久算「滑完了」。必须大于 scroll-snap 的吸附动画时长，
     否则会和吸附打架。 */
  var SETTLE_MS = 220;

  /* 两次无缝拼接之间的最小间隔，防止异常情况下连续跳。 */
  var RECENTER_GUARD_MS = 200;

  function prefersReducedMotion() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function bgUrl(el) {
    if (!el) return '';
    var raw = el.style.backgroundImage || '';
    var m = /url\(["']?(.*?)["']?\)/.exec(raw);
    return m ? m[1] : '';
  }

  function indexOf(list, el) {
    return Array.prototype.indexOf.call(list, el);
  }

  function PopCarousel(root) {
    this.root = root;
    this.layers = Array.prototype.slice.call(root.querySelectorAll('[data-bg-layer]'));
    this.activeLayer = 0;
    this.bgToken = 0;
    this.currentBg = bgUrl(this.layers[0]);
    this.cards = Array.prototype.slice.call(root.querySelectorAll('[data-card]'));
    this.activeCard = null;
    this.tabs = Array.prototype.slice.call(root.querySelectorAll('[data-tab]'));
    this.panels = Array.prototype.slice.call(root.querySelectorAll('[data-panel]'));
    this.line = root.querySelector('[data-tab-line]');
    this.arrows = Array.prototype.slice.call(root.querySelectorAll('[data-arrow]'));
    this.track = null;
    this.raf = 0;
    this.settleTimer = 0;
    this.lastRecenter = 0;
    /* 上次拼接后的落点。用来识别「这次 recenterLoop 只是那一跳的回声」——
       回声是振荡的入口：时间守卫拦不住错开的情况，位置守卫能。 */
    this.expectedScrollLeft = null;
    this.suppressClick = false;
    this.onScroll = this.scheduleUpdate.bind(this);
    this.onScrollEnd = this.handleScrollEnd.bind(this);
    this.onResize = this.handleResize.bind(this);
  }

  /* ── 背景：双层交叉淡入 ─────────────────────────────────────
     把「当前隐藏的那层」换成新图 → 新层 0→1、旧层 1→0，等量交叉。
     两层的等量交叉之所以不变暗，是因为不透明度放在父容器
     .pcarousel__bg-stack 上，两层自身都是不透明的（见 CSS 注释）。

     ⚠️ 必须等图片**解码完**再开始淡入。
     直接设 background-image 就切类的话，图还没解码完，
     会「先淡出一片空白、图才出现」—— 看着就是一顿。 */
  PopCarousel.prototype.setBackground = function (url) {
    if (!url || url === this.currentBg || this.layers.length < 2) return;
    this.currentBg = url;

    var self = this;
    var token = ++this.bgToken;
    var nextIndex = 1 - this.activeLayer;
    var next = this.layers[nextIndex];
    var cur = this.layers[this.activeLayer];

    var apply = function () {
      // 等待期间又换了背景 → 丢弃这次，免得白闪一张中间图
      if (token !== self.bgToken) return;

      next.style.backgroundImage = 'url("' + url + '")';
      void next.offsetWidth; // 强制重排，保证 opacity 过渡真的跑起来

      next.classList.add('is-active'); // 0 → 1
      cur.classList.remove('is-active'); // 1 → 0
      self.activeLayer = nextIndex;
    };

    var probe = new Image();
    probe.src = url;
    if (probe.decode) {
      probe.decode().then(apply, apply); // 解码失败也照常切换
    } else {
      probe.onload = apply;
      probe.onerror = apply;
    }
  };

  /** 只在停稳后调用 —— 见文件头 ② */
  PopCarousel.prototype.applyBackground = function () {
    if (this.activeCard) this.setBackground(this.activeCard.getAttribute('data-bg'));
  };

  /* ── 面板 ─────────────────────────────────────────────────── */
  PopCarousel.prototype.activePanel = function () {
    for (var i = 0; i < this.panels.length; i++) {
      if (this.panels[i].classList.contains('is-active')) return this.panels[i];
    }
    return null;
  };

  PopCarousel.prototype.cardsIn = function (panel) {
    if (!panel) return [];
    return Array.prototype.slice.call(panel.querySelectorAll('[data-card]'));
  };

  /** 只切激活态，**不碰背景** —— 背景由 applyBackground 在停稳后处理 */
  PopCarousel.prototype.setActiveCard = function (card) {
    if (!card || card === this.activeCard) return;
    this.activeCard = card;

    var list = this.cardsIn(this.activePanel() || this.root);
    list.forEach(function (c) {
      c.classList.toggle('is-active', c === card);
    });
  };

  /* ══ 无限循环 ═══════════════════════════════════════════════
     两侧各克隆 K 张（前=末尾 K 张，后=开头 K 张），
     滚动停稳后若停在克隆区，就瞬间跳到等价的那张真实卡片上。
     克隆与本体像素级一致，所以这一跳看不见。

     为什么 K 不是 1：
     卡片是居中对齐的，第一张要能居中，它左边必须有足够内容撑出
     (视口宽 - 卡宽)/2 的空档，否则那个吸附位置根本到不了。
     所以 K 按「视口能放下几张」算。 */
  PopCarousel.prototype.cloneCard = function (card) {
    var clone = card.cloneNode(true);
    clone.setAttribute('data-clone', '1');
    clone.setAttribute('aria-hidden', 'true');
    clone.removeAttribute('id');

    // 克隆体不能进入 Tab 焦点顺序，否则键盘/读屏会把同一张卡遍历好几遍
    var focusables = clone.querySelectorAll('a, button');
    for (var i = 0; i < focusables.length; i++) {
      focusables[i].setAttribute('tabindex', '-1');
    }
    return clone;
  };

  PopCarousel.prototype.setupLoop = function (track) {
    if (!track || track.getAttribute('data-looped') === '1') return;

    var real = Array.prototype.slice.call(track.children);
    if (real.length < 2) return; // 只有一张，循环没有意义

    // 相邻两张卡的实际间距（含 gap）。
    // ⚠️ 必须用 offsetLeft（布局坐标），**不能用 getBoundingClientRect()** ——
    //    后者包含 transform，而激活卡是 scale:1、非激活卡是 scale:0.88，
    //    两张缩放不同的卡相减会多算 6% 卡宽（250px 时约 15px，占步距 5.6%）。
    //    误差随跳跃累积，跳 n 张就偏 n×15px → 落不到正确位置 → 浏览器重新吸附
    //    → 再触发一次拼接 → 来回震荡，接缝处疯狂闪。（2026-09-18 用户报的）
    //    跨多张取平均可以消掉 offsetLeft 的整数取整误差。
    var stride = (real[real.length - 1].offsetLeft - real[0].offsetLeft) / (real.length - 1);
    if (!stride) return;

    var need = Math.ceil(track.clientWidth / stride) + 1;
    var k = Math.max(1, Math.min(need, real.length - 1));

    // 前置：末尾 k 张，保持原顺序
    // ⚠️ 必须固定插在同一个参照物（原来的第一张）之前。
    //    若写成 insertBefore(clone, track.firstChild)，每插一张参照物就变成
    //    刚插进去的那张，顺序会整个反过来（滚出来变成 r5、r4 而不是 r4、r5）。
    var ref = track.firstChild;
    for (var i = real.length - k; i < real.length; i++) {
      track.insertBefore(this.cloneCard(real[i]), ref);
    }
    // 后置：开头 k 张
    for (var j = 0; j < k; j++) {
      track.appendChild(this.cloneCard(real[j]));
    }

    track.setAttribute('data-looped', '1');
    track.dataset.loopK = String(k);
    track.dataset.loopN = String(real.length);
    track.dataset.loopStride = String(stride);

    // 克隆出来的卡片也要参与背景预加载
    this.cards = Array.prototype.slice.call(this.root.querySelectorAll('[data-card]'));

    this.centerOn(track, track.children[k]);
  };

  PopCarousel.prototype.loopK = function (track) {
    return track && track.getAttribute('data-looped') === '1'
      ? parseInt(track.dataset.loopK, 10) || 0
      : 0;
  };

  PopCarousel.prototype.firstRealCard = function (track) {
    if (!track) return null;
    return track.children[this.loopK(track)] || null;
  };

  /** 把某张卡片滚到轨道正中间（瞬时，不做平滑） */
  PopCarousel.prototype.centerOn = function (track, card) {
    if (!track || !card) return;
    // ⚠️ 同样必须用 offsetLeft（布局坐标）而不是 getBoundingClientRect()。
    //    rect 含 transform：激活卡 scale:1、非激活卡 scale:0.88，
    //    直接相减会让定位偏 6% 卡宽。offsetLeft 不受 transform 影响。
    //    card 与 track 的 offsetParent 相同（都是最近的定位祖先 .pcarousel__inner），
    //    所以两者相减就是卡片在轨道内的布局位置。
    var x = card.offsetLeft - track.offsetLeft;
    track.scrollLeft = x - (track.clientWidth - card.offsetWidth) / 2;
  };

  /** 停在克隆区就瞬间跳到等价位置。
      必须先临时关掉 scroll-snap，否则浏览器会跟这一跳打架。 */
  PopCarousel.prototype.recenterLoop = function () {
    var track = this.track;
    var k = this.loopK(track);
    if (!k) return;

    var now = Date.now();
    if (now - this.lastRecenter < RECENTER_GUARD_MS) return;

    // ⚠️ 防线 1：位置跟上次跳完一模一样 → 这次调用只是那一跳的「回声」。
    //    正常情况下不该再跳。时间守卫（200ms）拦不住回声错开的情况，
    //    这道能 —— 只要 scrollLeft 没被用户真正动过，就绝不再跳。
    if (this.expectedScrollLeft !== null && Math.abs(track.scrollLeft - this.expectedScrollLeft) < 2) {
      return;
    }

    var n = parseInt(track.dataset.loopN, 10) || 0;
    var stride = parseFloat(track.dataset.loopStride) || 0;
    if (!n || !stride) return;

    var active = this.activeCard;
    if (!active || active.parentElement !== track) return;

    var idx = indexOf(track.children, active);
    if (idx < 0) return;

    var shift = 0;
    if (idx < k) {
      shift = n; // 落在前置克隆区 → 往后跳 N 张，落到等价真实卡片
    } else if (idx >= k + n) {
      shift = -n; // 落在后置克隆区 → 往前跳 N 张
    }
    if (!shift) return;

    var target = track.children[idx + shift];
    if (!target) return;

    this.lastRecenter = now;

    var prev = track.style.scrollSnapType;
    track.style.scrollSnapType = 'none';

    // ⚠️ 用**绝对定位**而不是 `scrollLeft += shift * stride`。
    //    相对累加会把 scrollLeft 的取整、stride 的小数误差一点点攒起来；
    //    跳偏一点点就够让 update() 选中相邻的那张**克隆体**，
    //    于是下一轮又跳 —— 看起来就是疯狂反复横跳。
    //    （和之前 centerOn 那次同一个教训：能用绝对就别用相对。）
    track.scrollLeft =
      target.offsetLeft - track.offsetLeft - (track.clientWidth - target.offsetWidth) / 2;

    void track.offsetWidth;
    track.style.scrollSnapType = prev;

    // 记下落点，供防线 1 判断「这次是不是回声」
    this.expectedScrollLeft = track.scrollLeft;

    // ⚠️ 关键：立刻把状态挪到等价的那张真实卡片上。
    //    不能等 scroll 事件里的 update() —— scrollend 可能先于下一帧 rAF 到达，
    //    那时 activeCard 还是旧的克隆体，本函数会被再调一次、又跳一次。
    this.activeCard = target;
    var list = this.cardsIn(this.activePanel());
    list.forEach(function (c) {
      c.classList.toggle('is-active', c === target);
    });

    // 返回「确实跳了」—— settle() 靠它决定要不要延后收起 is-scrolling
    return true;
  };

  /* ── 滑动停稳 ─────────────────────────────────────────────── */
  PopCarousel.prototype.settle = function () {
    window.clearTimeout(this.settleTimer);
    var jumped = this.recenterLoop();

    // 拼接之后位置变了，用最终位置重算一次激活态与插值
    this.update();
    this.applyBackground();

    // ⚠️ 拼接会移动 scrollLeft，从而**再引发一次 scroll 事件**，进而再走一次
    //    settle()。如果这里就把 is-scrolling 收掉，会变成
    //    「收起 → scroll 事件又加上 → 再收起」，依赖它的 CSS 动画被反复重启
    //    —— 标题会闪两下。所以跳过的这一轮先不收，交给下一次 settle()。
    //    另配一条兜底定时器，万一那次 scroll 事件没来也不会让类一直挂着。
    if (jumped) {
      var self = this;
      window.clearTimeout(this.classTimer);
      this.classTimer = window.setTimeout(function () {
        self.root.classList.remove('is-scrolling');
      }, 300);
    } else {
      this.root.classList.remove('is-scrolling');
    }
  };

  PopCarousel.prototype.handleScrollEnd = function () {
    this.settle();
  };

  /* ── 每帧更新：插值量 --pc-t + 判定居中卡 ───────────────────
     --pc-t = 本卡离轨道中心的归一化距离（0 = 正中，1 = 一张卡以外）。
     CSS 用它算 scale 与 opacity，于是缩放/淡出**跟着手指连续变化**，
     而不是等停稳后「啪」地跳一下。

     ⚠️ 必须「先全部读、再全部写」，中间不能穿插。
     原来拆成两个函数各遍历一遍，而且写 --pc-t 那遍是
     「读一张 → 写一张 → 再读下一张」—— 写 style 之后再读
     getBoundingClientRect 会**强制同步重排**，每张卡一次。
     3 个面板 + 克隆体十几张卡 = 每帧十几次强制重排，滚动明显发涩。
     （2026-09-18 优化：两次遍历合并成「一次读 + 一次写」）

     ⚠️ 不能改用 CSS transition 来做插值：
     滚动时激活卡每帧都在变，transition 会被不断打断重启 ——
     既卡顿又闪烁（2026-09-18 踩过）。过渡只在「非滚动」状态生效
     （见 CSS 里的 .is-scrolling 规则）。 */
  PopCarousel.prototype.update = function () {
    var track = this.track;
    if (!track) return;

    var list = this.cardsIn(this.activePanel());
    var n = list.length;
    if (!n) return;

    var trackRect = track.getBoundingClientRect();
    var centerX = trackRect.left + trackRect.width / 2;

    var stride = parseFloat(track.dataset.loopStride) || 0;
    if (!stride) stride = track.clientWidth || 1;

    /* ① 只读：一次把所有卡量完，中间不写任何样式 */
    var centers = new Array(n);
    var shown = new Array(n);
    var best = null;
    var bestDist = Infinity;

    for (var i = 0; i < n; i++) {
      var r = list[i].getBoundingClientRect();
      // 隐藏面板里的元素 rect 全为 0，跳过以免误判
      if (!r.width) {
        shown[i] = false;
        continue;
      }
      shown[i] = true;
      var c = r.left + r.width / 2;
      centers[i] = c;
      var d = Math.abs(c - centerX);
      if (d < bestDist) {
        bestDist = d;
        best = list[i];
      }
    }

    /* ② 只写：插值量 */
    for (var j = 0; j < n; j++) {
      if (!shown[j]) continue;
      var t = Math.abs(centers[j] - centerX) / stride;
      if (t > 1) t = 1;
      list[j].style.setProperty('--pc-t', t.toFixed(3));
    }

    if (!best) return;

    // ⚠️ 防线 2：迟滞。当前激活卡和「最近的那张」距离几乎相等（差 < 1px）时
    //    保持原状 —— 在两张卡之间来回翻会连带触发拼接震荡。
    //    这里复用 ① 已经量到的 centers，不再多读一次布局。
    var cur = this.activeCard;
    if (cur && cur !== best && cur.parentElement === track) {
      var curIdx = indexOf(list, cur);
      if (curIdx >= 0 && shown[curIdx]) {
        if (Math.abs(Math.abs(centers[curIdx] - centerX) - bestDist) < 1) return;
      }
    }

    this.setActiveCard(best);
  };

  PopCarousel.prototype.scheduleUpdate = function () {
    // 滚动中：关掉卡片过渡，免得每帧切激活态都在重启缩放动画（见文件头 ③）
    this.root.classList.add('is-scrolling');

    if (this.raf) return;
    var self = this;
    this.raf = window.requestAnimationFrame(function () {
      self.raf = 0;
      self.update();

      // 停稳后再做无缝拼接 + 换背景（不支持 scrollend 的浏览器靠这条）
      window.clearTimeout(self.settleTimer);
      self.settleTimer = window.setTimeout(function () {
        self.settle();
      }, SETTLE_MS);
    });
  };

  /* ── 下划线：独立元素，量出激活 tab 的位置后平移过去 ───────── */
  PopCarousel.prototype.moveLine = function () {
    if (!this.line) return;
    var active = this.root.querySelector('.pcarousel__tab.is-active');
    if (!active || !active.offsetWidth) {
      this.line.style.width = '0px';
      return;
    }
    // .pcarousel__tabs 是 position: relative，所以 offsetLeft 就是相对它的偏移
    this.line.style.width = active.offsetWidth + 'px';
    this.line.style.transform = 'translate3d(' + active.offsetLeft + 'px, 0, 0)';
  };

  PopCarousel.prototype.scrollTabIntoView = function (tab) {
    if (!tab || !tab.parentElement) return;
    var wrap = tab.parentElement;
    if (wrap.scrollWidth <= wrap.clientWidth) return;
    var target = tab.offsetLeft - (wrap.clientWidth - tab.offsetWidth) / 2;
    wrap.scrollTo({
      left: Math.max(0, target),
      behavior: prefersReducedMotion() ? 'auto' : 'smooth'
    });
  };

  /* ── 左右箭头（仅桌面端可见）──────────────────────────────────
     Pop Mart 的规则：slidesPerView: 3，且 seriesList.length < 3 时
     给箭头组件传 hidden。这里同样按**当前面板的真实卡片数**决定显隐。
     数的时候要排掉克隆体，否则循环开了之后永远 >= 3。 */
  PopCarousel.prototype.updateArrows = function () {
    var wrap = this.root.querySelector('.pcarousel__arrows');
    if (!wrap) return;

    var real = this.cardsIn(this.activePanel()).filter(function (c) {
      return c.getAttribute('data-clone') !== '1';
    });

    if (real.length < 3) {
      wrap.setAttribute('hidden', '');
    } else {
      wrap.removeAttribute('hidden');
    }
  };

  /** 走一张卡。滚动交给浏览器平滑处理，停稳后由 settle() 收尾（含无缝拼接）。 */
  PopCarousel.prototype.step = function (dir) {
    var track = this.track;
    if (!track) return;

    var stride = parseFloat(track.dataset.loopStride) || 0;
    if (!stride) {
      // 没开循环时的兜底。用 offsetWidth（布局宽），rect.width 会被 scale 影响。
      var first = track.children[0];
      stride = first ? first.offsetWidth + 16 : track.clientWidth;
    }

    track.scrollBy({
      left: dir * stride,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth'
    });
  };

  /* ── 鼠标拖拽 ────────────────────────────────────────────────
     overflow-x:auto 在鼠标下**原生不支持拖动**（只有触摸/触控板能滚），
     所以桌面端要自己实现。Pop Mart 用 Swiper，它默认就带鼠标拖。

     ⚠️ 只接管 pointerType === 'mouse'。
        触摸设备**绝不接管** —— 原生滚动自带惯性 + scroll-snap 吸附，
        自己模拟只会更差，而且在手机上会变成「拖不动」的灾难。

     ⚠️ 拖动期间必须临时关掉 scroll-snap：
        mandatory 吸附会在每次设置 scrollLeft 时把位置拽回最近的吸附点，
        拖起来是一卡一卡的。松手时恢复，让浏览器自己吸附到位。 */
  PopCarousel.prototype.bindDrag = function (track) {
    if (!track || track.getAttribute('data-drag-bound') === '1') return;
    track.setAttribute('data-drag-bound', '1');

    var self = this;
    var dragging = false;
    var startX = 0;
    var startScroll = 0;
    var moved = 0;

    function onMove(e) {
      if (!dragging) return;
      var dx = e.clientX - startX;
      if (Math.abs(dx) > moved) moved = Math.abs(dx);
      track.scrollLeft = startScroll - dx;
    }

    function onUp() {
      if (!dragging) return;
      dragging = false;
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onUp);
      track.style.scrollSnapType = '';
      track.style.cursor = '';
      // 拖过就不算点击，免得松手时误打开商品
      if (moved > 5) self.suppressClick = true;
    }

    track.addEventListener('pointerdown', function (e) {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      dragging = true;
      moved = 0;
      startX = e.clientX;
      startScroll = track.scrollLeft;
      track.style.scrollSnapType = 'none';
      track.style.cursor = 'grabbing';
      // 挂在 document 上：拖出轨道范围也不会断
      document.addEventListener('pointermove', onMove);
      document.addEventListener('pointerup', onUp);
      document.addEventListener('pointercancel', onUp);
    });

    // ⚠️ 卡片里是 <a>，而**链接默认就是可拖拽的**。
    //    不拦掉的话，在图片上按住会触发浏览器的原生 HTML5 拖放，
    //    pointermove 直接被抑制 → 我们的拖拽完全收不到事件。
    //    表现就是「只有图片外面的空白能拖，图片上拖不动」。
    //    （给 <img> 加 draggable="false" 只挡了图片本身，挡不住外层的链接。）
    track.addEventListener('dragstart', function (e) {
      e.preventDefault();
    });

    // 拖拽结束后抑制掉那一次 click（捕获阶段抢在链接之前）
    track.addEventListener(
      'click',
      function (e) {
        if (self.suppressClick) {
          self.suppressClick = false;
          e.preventDefault();
          e.stopPropagation();
        }
      },
      true
    );
  };

  /* ── 建 Tab 栏 ────────────────────────────────────────────────
     section 读不到 theme block 的 settings，所以只能按各 panel 的
     data-title 在这里生成。少于两个系列、或后台关掉了 Tab，就不显示。 */
  PopCarousel.prototype.buildTabs = function () {
    var wrap = this.root.querySelector('[data-tabs-wrap]');
    var bar = this.root.querySelector('[data-tabs]');
    if (!wrap || !bar) return;
    if (this.root.getAttribute('data-show-tabs') === 'false') return;
    if (this.panels.length < 2) return;

    var self = this;
    this.panels.forEach(function (panel, i) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'pcarousel__tab';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('data-tab', String(i));
      btn.setAttribute('aria-selected', i === 0 ? 'true' : 'false');

      var span = document.createElement('span');
      span.className = 'pcarousel__tab-title';
      span.textContent = panel.getAttribute('data-title') || 'Series';
      btn.appendChild(span);

      btn.addEventListener('click', function () {
        self.selectTab(i);
      });

      bar.appendChild(btn);
    });

    this.tabs = Array.prototype.slice.call(bar.querySelectorAll('[data-tab]'));
    wrap.hidden = false;
  };

  /* ── 切换 Tab ─────────────────────────────────────────────── */
  PopCarousel.prototype.selectTab = function (index) {
    if (!this.panels.length || index < 0 || index >= this.panels.length) return;

    this.panels.forEach(function (p, i) {
      p.classList.toggle('is-active', i === index);
    });

    this.tabs.forEach(function (t, i) {
      var on = i === index;
      t.classList.toggle('is-active', on);
      t.setAttribute('aria-selected', on ? 'true' : 'false');
    });

    var panel = this.panels[index];
    var track = panel.querySelector('[data-track]');

    if (track) {
      this.bindTrack(track); // 内部会 setupLoop 并定位到第一张真实卡
      this.centerOn(track, this.firstRealCard(track));
      this.update(); // centerOn 改了滚动位置，立刻重算插值与激活态
    }

    this.moveLine();
    this.scrollTabIntoView(this.tabs[index]);
    this.updateArrows();

    // 立刻把状态和背景都落到该系列第一张**真实**卡片
    // （注意不能用 cardsIn()[0] —— 开了循环之后第一个 child 是克隆体）
    var first = this.firstRealCard(track);
    if (first) {
      this.activeCard = null;
      this.setActiveCard(first);
      this.applyBackground();
    }
  };

  /* ── 绑定轨道滚动 ─────────────────────────────────────────── */
  PopCarousel.prototype.bindTrack = function (track) {
    if (this.track === track) return;

    if (this.track) {
      this.track.removeEventListener('scroll', this.onScroll);
      this.track.removeEventListener('scrollend', this.onScrollEnd);
    }

    this.track = track;

    if (track) {
      this.setupLoop(track);
      this.bindDrag(track);
      track.addEventListener('scroll', this.onScroll, { passive: true });
      if ('onscrollend' in window) {
        track.addEventListener('scrollend', this.onScrollEnd);
      }
    }

    this.update();
  };

  PopCarousel.prototype.handleResize = function () {
    this.moveLine();
    this.scheduleUpdate();
  };

  /* ── 预加载其余背景小图（每张只有几 KB，切起来才不闪）─────── */
  PopCarousel.prototype.preload = function () {
    var current = this.currentBg;
    var seen = {};
    var urls = [];

    this.cards.forEach(function (c) {
      var u = c.getAttribute('data-bg');
      if (!u || u === current || seen[u]) return;
      seen[u] = 1;
      urls.push(u);
    });

    var load = function () {
      urls.forEach(function (u) {
        var img = new Image();
        img.src = u;
      });
    };

    if ('requestIdleCallback' in window) {
      window.requestIdleCallback(load, { timeout: 2500 });
    } else {
      window.setTimeout(load, 400);
    }
  };

  PopCarousel.prototype.init = function () {
    var self = this;

    this.buildTabs();

    // 箭头：点一下走一张
    this.arrows.forEach(function (btn) {
      btn.addEventListener('click', function () {
        self.step(btn.getAttribute('data-arrow') === 'prev' ? -1 : 1);
      });
    });

    // 初始面板：HTML 里标了就用它，没标就第一个
    var startIndex = 0;
    for (var i = 0; i < this.panels.length; i++) {
      if (this.panels[i].classList.contains('is-active')) {
        startIndex = i;
        break;
      }
    }

    if (this.panels.length) {
      this.activeCard = null;
      this.selectTab(startIndex);
    }

    window.addEventListener('resize', this.onResize);

    // 字体加载完宽度会变，下划线要重新量一次
    if (document.fonts && document.fonts.ready && document.fonts.ready.then) {
      document.fonts.ready.then(function () {
        self.moveLine();
      });
    }

    this.preload();
  };

  /* ── 初始化（含主题编辑器重载）────────────────────────────── */
  function initAll(scope) {
    var host = scope && scope.querySelectorAll ? scope : document;
    var roots = Array.prototype.slice.call(host.querySelectorAll(ROOT));
    if (host !== document && host.matches && host.matches(ROOT)) roots.push(host);

    roots.forEach(function (root) {
      if (root.getAttribute('data-pc-ready') === '1') return;
      root.setAttribute('data-pc-ready', '1');
      new PopCarousel(root).init();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      initAll(document);
    });
  } else {
    initAll(document);
  }

  // 主题编辑器：section 重新渲染后要重新初始化
  document.addEventListener('shopify:section:load', function (event) {
    initAll(event.target);
  });
})();
