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

  const dialog = document.querySelector('.demo-dialog');
  const video = dialog.querySelector('video');
  document.querySelector('[data-play]').addEventListener('click', event => {
    if (!dialog.showModal || !video.canPlayType('video/mp4')) return;
    event.preventDefault();
    dialog.showModal();
    video.play().catch(() => { /* 浏览器仍可用原生控件手动播放 */ });
  });
  dialog.addEventListener('close', () => video.pause());

  const questions = document.querySelectorAll('[data-ask]');
  questions.forEach(button => button.addEventListener('click', () => {
    questions.forEach(item => item.setAttribute('aria-pressed', String(item === button)));
    document.getElementById('try-question').textContent = button.dataset.ask;
  }));
  const note = document.querySelector('.try-card textarea');
  document.querySelector('[data-clear]').addEventListener('click', () => {
    note.value = '';
    note.focus();
  });

  const download = document.querySelector('[data-download]');
  const releaseNote = document.querySelector('[data-release-note]');
  const sourceText = `${navigator.userAgentData?.platform ?? ''} ${navigator.platform} ${navigator.userAgent}`;
  const platform = /mac/i.test(sourceText) ? 'mac' : 'windows';
  const platformLabel = platform === 'mac' ? 'macOS' : 'Windows';
  fetch('https://api.github.com/repos/asxiuxiu/inkframe/releases/latest', { signal: AbortSignal.timeout(5000) })
    .then((response) => {
      if (response.status === 404) {
        releaseNote.textContent = '首个桌面正式版尚未发布。可在 GitHub 的 Watch 中选择 Custom → Releases，接收发布提醒。';
        document.querySelectorAll('a[href="#start"]').forEach(link => { link.textContent = '查看发布进度'; });
      } else if (!response.ok) throw new Error('release unavailable');
      return response.ok ? response.json() : null;
    })
    .then((release) => {
      if (!release || release.draft || release.prerelease || !/^v\d+\.\d+\.\d+$/.test(release.tag_name)) return;
      const suffix = platform === 'mac' ? 'mac-x64.dmg' : 'windows-x64.exe';
      const name = `InkFrame-${release.tag_name.slice(1)}-${suffix}`;
      const file = release.assets?.find((asset) => asset.name === name);
      if (file?.browser_download_url !== `https://github.com/asxiuxiu/inkframe/releases/download/${release.tag_name}/${name}`) {
        releaseNote.textContent = `此版本暂无 ${platformLabel} 安装包，请查看其他版本。`;
        return;
      }
      releaseNote.textContent = `${platformLabel} · ${release.tag_name} · ${(file.size / (1024 * 1024)).toFixed(0)} MB`;
      document.querySelector('[data-release-details]').hidden = false;
      document.querySelectorAll('a[href="#start"]').forEach(link => {
        link.href = file.browser_download_url;
        link.textContent = `下载 ${platformLabel} 版`;
      });
      download.href = file.browser_download_url;
      download.textContent = `下载 ${platformLabel} 安装包`;
    }).catch(() => {
      releaseNote.textContent = '暂时无法查询版本，请到 GitHub 发布页查看安装包。';
    });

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
