// 沿一段谈话查看不同节点，共用一份笔记。笔记只留在当前页面。
(function () {
  document.documentElement.classList.remove('no-js');
  const tabs = Array.from(document.querySelectorAll('[data-ask]'));
  const choose = (tab, focus) => {
    for (const item of tabs) {
      const on = item === tab;
      item.setAttribute('aria-selected', String(on));
      item.tabIndex = on ? 0 : -1;
      document.getElementById(item.getAttribute('aria-controls')).hidden = !on;
    }
    document.querySelector('#try-question').textContent = tab.dataset.ask;
    if (focus) tab.focus();
  };
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => choose(tab, false));
    tab.addEventListener('keydown', (event) => {
      const keys = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };
      if (Object.hasOwn(keys, event.key)) {
        event.preventDefault();
        choose(tabs[(index + keys[event.key] + tabs.length) % tabs.length], true);
      } else if (event.key === 'Home') { event.preventDefault(); choose(tabs[0], true); }
      else if (event.key === 'End') { event.preventDefault(); choose(tabs.at(-1), true); }
    });
  });
  choose(tabs[0], false);
  document.querySelectorAll('[data-next]').forEach((button,index) => {
    button.addEventListener('click', () => choose(tabs[(index+1)%tabs.length], true));
  });
  const openFAQ = () => {
    if (['#desktop','#services', '#trust', '#respect'].includes(location.hash)) document.querySelector(location.hash).open = true;
  };
  window.addEventListener('hashchange', openFAQ);
  openFAQ();

  const note = document.querySelector('#note');
  const clear = document.querySelector('[data-clear]');
  const save = document.querySelector('[data-save]');
  function refresh() {
    clear.disabled = !note.value;
    save.disabled = !note.value.trim();
  }
  note.addEventListener('input', refresh);
  refresh();
  clear.addEventListener('click', () => {
    note.value = '';
    refresh();
    note.focus();
  });
  save.addEventListener('click', () => {
    const text = ['站台上的干伞 · 象外 WILDLIT 示例',document.querySelector('[data-origin]').textContent,'我的笔记',note.value].join('\n\n');
    const url = URL.createObjectURL(new Blob([text], { type:'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = '站台上的干伞-我的笔记.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  });

  const download = document.querySelector('[data-download]');
  const releaseNote = document.querySelector('[data-release-note]');
  const device = navigator.userAgentData?.platform || navigator.platform || navigator.userAgent;
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (/mac/i.test(device) && navigator.maxTouchPoints > 1);
  const platform = mobile ? '' : /mac/i.test(device) ? 'mac' : /win/i.test(device) ? 'windows' : '';
  const platformLabel = platform === 'mac' ? 'macOS' : 'Windows';
  fetch('https://api.github.com/repos/asxiuxiu/inkframe/releases/latest', { signal: AbortSignal.timeout(5000), credentials:'omit', referrerPolicy:'no-referrer' })
    .then((response) => {
      if (response.status === 404) {
        releaseNote.textContent = '首个桌面正式版尚未发布。可在 GitHub 的 Watch 中选择 Custom → Releases，接收发布提醒。';
      } else if (!response.ok) throw new Error('release unavailable');
      return response.ok ? response.json() : null;
    })
    .then((release) => {
      if (!release || release.draft || release.prerelease || typeof release.tag_name !== 'string' || !/^v\d+\.\d+\.\d+$/.test(release.tag_name)) return;
      if (!platform) {
        releaseNote.textContent = '正式版 ' + release.tag_name + ' 已发布，请在发布页选择桌面系统对应的安装包。';
        return;
      }
      const suffix = platform === 'mac' ? 'mac-x64.dmg' : 'windows-x64.exe';
      const name = `InkFrame-${release.tag_name.slice(1)}-${suffix}`;
      const file = release.assets?.find((asset) => asset.name === name);
      if (file?.browser_download_url !== `https://github.com/asxiuxiu/inkframe/releases/download/${release.tag_name}/${name}`) {
        releaseNote.textContent = `此版本暂无 ${platformLabel} 安装包，请查看其他版本。`;
        return;
      }
      releaseNote.textContent = `${platformLabel} · ${release.tag_name} · ${(file.size / (1024 * 1024)).toFixed(0)} MB`;
      document.querySelector('[data-release-details]').hidden = false;
      download.href = file.browser_download_url;
      download.textContent = `下载 ${platformLabel} 安装包`;
    }).catch(() => {
      releaseNote.textContent = '暂时无法查询版本，请到 GitHub 发布页查看安装包。';
    });
})();
