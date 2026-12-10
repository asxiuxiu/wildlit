// 图谱示例、使用步骤和安装包入口。
(function () {
  document.documentElement.classList.remove('no-js');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const nav = document.querySelector('.nav');
  const onScroll = () => nav.setAttribute('data-scrolled', String(window.scrollY > 8));
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // 首屏样机：点卡片，左侧对应段落高亮
  const hero = document.querySelector('.hero .app');
  const cards = hero.querySelectorAll('.card');
  const paragraphs = hero.querySelectorAll('.reader p');
  const light = (card) => {
    cards.forEach((item) => item.setAttribute('aria-pressed', String(item === card)));
    const target = card.getAttribute('data-lit');
    paragraphs.forEach((p) => p.setAttribute('data-lit', String(p.getAttribute('data-p') === target)));
  };
  cards.forEach((card) => card.addEventListener('click', () => light(card)));
  light(cards[0]);

  const download = document.querySelector('[data-download]');
  const releaseNote = document.querySelector('[data-release-note]');
  fetch('https://api.github.com/repos/asxiuxiu/inkframe/releases/latest', { signal: AbortSignal.timeout(5000) })
    .then((response) => {
      if (response.status === 404) releaseNote.textContent = 'Windows 安装包尚未公开发布。';
      return response.ok ? response.json() : null;
    })
    .then((release) => {
      const file = release?.assets?.find((asset) => /^InkFrame-\d+\.\d+\.\d+-windows-x64\.exe$/.test(asset.name));
      if (!file || !file.browser_download_url?.startsWith('https://github.com/asxiuxiu/inkframe/releases/download/')) return;
      releaseNote.textContent = `${release.tag_name} · ${(file.size / (1024 * 1024)).toFixed(0)} MB`;
      download.href = file.browser_download_url;
      download.textContent = '下载安装程序';
    }).catch(() => { /* 发布页链接在 GitHub API 无法访问时仍可使用。 */ });

  // 使用步骤：标签页，上下 / 左右键切换
  const tabs = Array.from(document.querySelectorAll('.step'));
  const select = (tab, focus) => {
    tabs.forEach((item) => {
      const on = item === tab;
      item.setAttribute('aria-selected', String(on));
      item.tabIndex = on ? 0 : -1;
      document.getElementById(item.getAttribute('aria-controls')).setAttribute('data-active', String(on));
    });
    if (focus) tab.focus();
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab, false));
    tab.addEventListener('keydown', (event) => {
      const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
      if (event.key in keys) {
        event.preventDefault();
        select(tabs[(index + keys[event.key] + tabs.length) % tabs.length], true);
      } else if (event.key === 'Home') { event.preventDefault(); select(tabs[0], true); }
      else if (event.key === 'End') { event.preventDefault(); select(tabs[tabs.length - 1], true); }
    });
  });

  // 进入视野淡入
  const reveals = document.querySelectorAll('.reveal');
  if (reduced || !('IntersectionObserver' in window)) {
    reveals.forEach((item) => item.setAttribute('data-shown', 'true'));
  } else {
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.setAttribute('data-shown', 'true');
        observer.unobserve(entry.target);
      });
    }, { rootMargin: '0px 0px -8% 0px' });
    reveals.forEach((item) => observer.observe(item));
  }
})();
