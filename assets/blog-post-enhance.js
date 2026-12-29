/*
 * Article reading enhancements.
 *
 * Loaded only on article pages (see layout/theme.liquid). Adds five things to
 * every blog post, without the merchant touching the editor:
 *
 *   1. a thin reading-progress bar pinned to the top of the viewport
 *   2. a table of contents built from the article's h2/h3 headings
 *   3. an estimated reading time, appended to the date/author line
 *   4. a click-to-zoom lightbox for the article images
 *   5. tables wrapped in a horizontal scroll container on narrow screens
 *
 * Everything is progressive: the progress bar is built first and every other
 * feature runs inside its own guard, so one failure can never take the rest
 * down. If the article body is missing, the whole script exits silently.
 */
(() => {
  const body = document.querySelector('.text-block.rte');
  if (!body) return;

  const attempt = (label, fn) => {
    try {
      fn();
    } catch (error) {
      console.warn(`[blog-enhance] ${label} skipped:`, error);
    }
  };

  // Table of contents is opt-in: theme.liquid passes `true` only when the post
  // carries the `toc` tag or the theme setting is switched on. Anything else —
  // including a missing attribute — leaves the table of contents off.
  const tocEnabled =
    document.querySelector('script[data-article-toc]')?.dataset.articleToc === 'true';

  const clamp01 = (value) => Math.min(1, Math.max(0, value));

  const slugify = (text, used) => {
    let base = text
      .toLowerCase()
      .trim()
      .replace(/[^\w\u4e00-\u9fa5]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60);
    if (!base) base = 'section';
    let slug = base;
    let i = 2;
    while (used.has(slug)) {
      slug = `${base}-${i}`;
      i += 1;
    }
    used.add(slug);
    return slug;
  };

  /* ------------------------------------------------- 1. reading progress bar */

  /*
   * The bar carries its own styles instead of relying on a stylesheet: the only
   * job it has is to be visible, and inline styles survive a stale cached CSS
   * file, a cascade surprise, or a stylesheet that fails to load.
   */
  const progress = document.createElement('div');
  progress.className = 'rte-progress';
  progress.setAttribute('aria-hidden', 'true');
  progress.style.cssText =
    'position:fixed;top:0;left:0;right:0;height:6px;z-index:2147483647;' +
    'display:block;opacity:1;visibility:visible;margin:0;padding:0;border:0;' +
    'background:rgba(128,128,128,0.35);pointer-events:none;';

  const bar = document.createElement('span');
  bar.className = 'rte-progress__bar';
  // Brand blue from the store's palette, so the fill reads on a light or a dark
  // header bar alike.
  bar.style.cssText =
    'display:block;width:100%;height:100%;transform:scaleX(0);transform-origin:0 50%;' +
    'background:var(--color-primary-button-background, #56b0f2);';

  progress.append(bar);
  document.body.append(progress);
  // Marker: `document.documentElement.dataset.blogEnhance` in the console tells
  // whether this script ran at all.
  document.documentElement.dataset.blogEnhance = 'ready';

  let ticking = false;

  const updateProgress = () => {
    ticking = false;

    const viewport = window.innerHeight;
    const rect = body.getBoundingClientRect();
    // Measured from the article's own box, so the progress is right whichever
    // element actually scrolls the page.
    const scrollable = rect.height - viewport;
    let ratio;

    if (scrollable > 40) {
      ratio = clamp01(-rect.top / scrollable);
    } else {
      // Article shorter than the viewport: fall back to whole-page progress.
      const scroller = document.scrollingElement || document.documentElement;
      const page = scroller.scrollHeight - viewport;
      ratio = page > 0 ? clamp01(scroller.scrollTop / page) : 0;
    }

    bar.style.transform = `scaleX(${ratio})`;
  };

  attempt('progress', () => {
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(updateProgress);
    };

    // Capture phase: also catches scrolling inside an inner container.
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('resize', updateProgress, { passive: true });
    updateProgress();
  });

  /* -------------------------------------------------------------- 2. the TOC */

  attempt('toc', () => {
    if (!tocEnabled) return;

    const headings = [...body.querySelectorAll('h2, h3')].filter(
      (heading) =>
        heading.textContent.trim() &&
        // Headings that only exist as a live example are not real sections.
        !heading.closest('.demo')
    );
    if (headings.length < 3) return;

    const usedIds = new Set([...document.querySelectorAll('[id]')].map((element) => element.id));

    const nav = document.createElement('nav');
    nav.className = 'rte-toc';
    nav.setAttribute('aria-label', 'Table of contents');

    const title = document.createElement('p');
    title.className = 'rte-toc__title';
    title.textContent = 'In this article';
    nav.append(title);

    const list = document.createElement('ol');
    list.className = 'rte-toc__list';

    headings.forEach((heading) => {
      if (!heading.id) heading.id = slugify(heading.textContent, usedIds);

      const item = document.createElement('li');
      item.className = `rte-toc__item rte-toc__item--${heading.tagName.toLowerCase()}`;

      const link = document.createElement('a');
      link.href = `#${heading.id}`;
      link.textContent = heading.textContent.trim();
      item.append(link);
      list.append(item);
    });

    nav.append(list);
    body.prepend(nav);

    // Highlight the section being read.
    if (!('IntersectionObserver' in window)) return;

    const links = new Map(
      [...nav.querySelectorAll('a')].map((link) => [link.getAttribute('href').slice(1), link])
    );
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          for (const link of links.values()) link.classList.remove('is-active');
          links.get(entry.target.id)?.classList.add('is-active');
        }
      },
      { rootMargin: '-10% 0px -75% 0px' }
    );
    headings.forEach((heading) => observer.observe(heading));
  });

  /* -------------------------------------------------------- 3. reading time */

  attempt('readingTime', () => {
    const words = (body.textContent || '').trim().split(/\s+/).filter(Boolean).length;
    const minutes = Math.max(1, Math.round(words / 200));

    const readingTime = document.createElement('span');
    readingTime.className = 'rte-reading-time';
    readingTime.textContent = `${minutes} min read`;

    const details = document.querySelector('.blog-post-details');
    if (details) {
      details.append(readingTime);
      return;
    }

    // No date/author row (it can be turned off in the editor): show the reading
    // time as its own line above the article body instead of dropping it.
    readingTime.classList.add('rte-reading-time--block');
    body.before(readingTime);
  });

  /* ------------------------------------------------------------ 4. lightbox */

  attempt('lightbox', () => {
    let lightbox = null;

    const closeLightbox = () => {
      lightbox?.classList.remove('is-open');
      document.documentElement.style.removeProperty('overflow');
    };

    const openLightbox = (image) => {
      if (!lightbox) {
        lightbox = document.createElement('div');
        lightbox.className = 'rte-lightbox';
        lightbox.setAttribute('role', 'dialog');
        lightbox.setAttribute('aria-modal', 'true');

        const picture = document.createElement('img');
        picture.className = 'rte-lightbox__image';

        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'rte-lightbox__close';
        close.setAttribute('aria-label', 'Close');
        close.textContent = '×';

        lightbox.append(picture, close);
        document.body.append(lightbox);

        lightbox.addEventListener('click', closeLightbox);
        document.addEventListener('keydown', (event) => {
          if (event.key === 'Escape') closeLightbox();
        });
      }

      const picture = lightbox.querySelector('.rte-lightbox__image');
      // Prefer the largest source the image already offers.
      picture.src = image.currentSrc || image.src;
      picture.alt = image.alt || '';
      lightbox.classList.add('is-open');
      document.documentElement.style.overflow = 'hidden';
    };

    body.addEventListener('click', (event) => {
      const image = event.target.closest('img');
      if (!image || !body.contains(image)) return;
      // Product cards injected into the post keep their own links and images.
      if (image.closest('.article-product')) return;
      // An image wrapped in a link navigates: the lightbox must not swallow it.
      if (image.closest('a')) return;
      event.preventDefault();
      openLightbox(image);
    });

    body.querySelectorAll('img').forEach((image) => {
      image.classList.add('rte-zoomable');
      if (!image.hasAttribute('tabindex')) image.tabIndex = 0;
    });

    body.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      const image = event.target.closest('img.rte-zoomable');
      if (image && !image.closest('a')) openLightbox(image);
    });
  });

  /* --------------------------------------------- 5. scrollable tables (mobile) */

  attempt('tables', () => {
    body.querySelectorAll('table').forEach((table) => {
      if (table.parentElement?.classList.contains('rte-table-scroll')) return;
      const wrapper = document.createElement('div');
      wrapper.className = 'rte-table-scroll';
      table.replaceWith(wrapper);
      wrapper.append(table);
    });
  });

  /* ------------------------------------------- 6. in-article product cards */

  /*
   * `<div class="article-product" data-handle="some-handle"></div>` is replaced by
   * the theme's own product card, so it looks exactly like the cards everywhere
   * else. The card cannot be built here: only the search template can reach
   * `all_products`, so sections/blog-tag-products-render.liquid draws them and this
   * script moves each one into its placeholder.
   */
  attempt('productCards', () => {
    const placeholders = [...document.querySelectorAll('.article-product[data-handle]')];
    if (!placeholders.length) return;

    const sectionId = document.querySelector('script[data-article-product-section]')?.dataset
      .articleProductSection;
    if (!sectionId) return;

    const handles = [
      ...new Set(placeholders.map((placeholder) => placeholder.dataset.handle.trim()).filter(Boolean)),
    ];
    if (!handles.length) return;

    const url =
      `/search?q=${encodeURIComponent(`apc|${handles.join('|')}`)}` +
      `&type=product&section_id=${encodeURIComponent(sectionId)}`;

    let requested = false;

    const load = async () => {
      if (requested) return;
      requested = true;
      try {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const rendered = new DOMParser().parseFromString(await response.text(), 'text/html');

        placeholders.forEach((placeholder) => {
          const handle = placeholder.dataset.handle.trim();
          const card = rendered.querySelector(
            `[data-article-product-handle="${CSS.escape(handle)}"]`
          );
          // A handle that no longer exists leaves nothing behind.
          if (card) placeholder.replaceChildren(...card.childNodes);
          else placeholder.remove();
        });
      } catch (error) {
        console.warn('[blog-enhance] product cards failed:', error);
      }
    };

    // Only pay for the request once a card is near the viewport.
    if (!('IntersectionObserver' in window)) {
      load();
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        load();
      },
      { rootMargin: '400px 0px' }
    );
    placeholders.forEach((placeholder) => observer.observe(placeholder));
  });

  /* -------------------------------------------- 7. copy button on code blocks */

  /*
   * Every code block gets a header bar with a copy button, so a snippet can be
   * lifted straight out of the post. The button sits outside the <pre>: the block
   * scrolls sideways on long lines, and the copied text must not pick up any
   * interface markup.
   */
  attempt('copyCode', () => {
    const blocks = [...body.querySelectorAll('pre')];
    if (!blocks.length) return;

    const copyText = async (text) => {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return;
      }
      // Fallback for browsers that need a selection first.
      const scratch = document.createElement('textarea');
      scratch.value = text;
      scratch.setAttribute('readonly', '');
      scratch.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0;';
      document.body.append(scratch);
      scratch.select();
      const ok = document.execCommand('copy');
      scratch.remove();
      if (!ok) throw new Error('execCommand("copy") was refused');
    };

    blocks.forEach((pre) => {
      if (pre.parentElement?.classList.contains('rte-code')) return;

      const source = pre.querySelector('code') ?? pre;
      const text = source.textContent.replace(/\s+$/, '');
      if (!text) return;

      const wrapper = document.createElement('div');
      wrapper.className = 'rte-code';

      const bar = document.createElement('div');
      bar.className = 'rte-code__bar';

      const label = document.createElement('span');
      label.className = 'rte-code__label';
      label.textContent = text.includes('<') ? 'HTML' : 'Code';

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'rte-copy';
      button.textContent = 'Copy';
      button.setAttribute('aria-label', 'Copy code');

      let reset;
      button.addEventListener('click', async () => {
        try {
          await copyText(text);
          button.textContent = 'Copied';
          button.classList.add('is-copied');
        } catch (error) {
          button.textContent = 'Copy failed';
          console.warn('[blog-enhance] copy failed:', error);
        }
        window.clearTimeout(reset);
        reset = window.setTimeout(() => {
          button.textContent = 'Copy';
          button.classList.remove('is-copied');
        }, 1800);
      });

      bar.append(label, button);
      pre.replaceWith(wrapper);
      wrapper.append(bar, pre);
    });
  });
})();
