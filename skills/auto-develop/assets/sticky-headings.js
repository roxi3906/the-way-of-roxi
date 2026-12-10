(() => {
  const headings = [...document.querySelectorAll('.chapter-heading, .block-heading')].map(heading => {
    const anchor = document.createElement('span');
    anchor.className = 'sticky-anchor';
    heading.before(anchor);
    return { heading, anchor };
  });
  const outline = document.querySelector('.decision-outline');
  const links = outline ? [...outline.querySelectorAll('a')] : [];
  const decisions = links.map(link => document.getElementById(link.hash.slice(1)));
  let previous = -1;
  let scheduled = false;
  const update = () => {
    scheduled = false;
    const states = headings.map(({ heading, anchor }) => {
      const top = parseFloat(getComputedStyle(heading).top);
      return anchor.getBoundingClientRect().top < top - 0.5 &&
        Math.abs(heading.getBoundingClientRect().top - top) < 0.5;
    });
    const chapterTop = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--chapter-height'));
    let current = -1;
    decisions.forEach((decision, index) => {
      const rect = decision.getBoundingClientRect();
      if (rect.top <= chapterTop + 16 && rect.bottom > chapterTop) current = index;
    });
    headings.forEach(({ heading }, index) => heading.classList.toggle('is-stuck', states[index]));
    links.forEach((link, index) => {
      if (index === current) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
    if (current >= 0 && current !== previous && getComputedStyle(outline).position === 'sticky') {
      const list = outline.querySelector('ol');
      const bounds = list.getBoundingClientRect();
      const active = links[current].getBoundingClientRect();
      if (active.top < bounds.top) list.scrollTop += active.top - bounds.top;
      else if (active.bottom > bounds.bottom) list.scrollTop += active.bottom - bounds.bottom;
    }
    previous = current;
  };
  const schedule = () => {
    if (!scheduled) {
      scheduled = true;
      requestAnimationFrame(update);
    }
  };
  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  new ResizeObserver(schedule).observe(document.querySelector('.page'));
  schedule();

  // Optional user-journey interactions (no-op on reports without a journeys chapter).
  const journeysSection = document.getElementById('journeys');
  if (!journeysSection) return;

  const setStepExpanded = (button, expanded) => {
    const panelId = button.getAttribute('aria-controls');
    const panel = panelId ? document.getElementById(panelId) : null;
    if (!panel) return;
    button.setAttribute('aria-expanded', String(expanded));
    panel.hidden = !expanded;
    const label = button.querySelector('[data-step-toggle-label]');
    if (label) {
      label.textContent = expanded ? button.dataset.expandedLabel : button.dataset.collapsedLabel;
    }
  };

  const syncChainToggleAll = chain => {
    const allButton = chain?.querySelector('[data-chain-toggle-all]');
    if (!allButton) return;
    const toggles = [...chain.querySelectorAll('[data-step-toggle]')];
    const allExpanded = toggles.length > 0 && toggles.every(button => button.getAttribute('aria-expanded') === 'true');
    allButton.dataset.chainToggleAll = allExpanded ? 'collapse' : 'expand';
    allButton.textContent = allExpanded ? allButton.dataset.collapseLabel : allButton.dataset.expandLabel;
  };

  journeysSection.querySelectorAll('[data-step-toggle]').forEach(button => {
    button.addEventListener('click', () => {
      const expanded = button.getAttribute('aria-expanded') === 'true';
      setStepExpanded(button, !expanded);
      syncChainToggleAll(button.closest('.journey-chain'));
      schedule();
    });
  });

  journeysSection.querySelectorAll('[data-chain-toggle-all]').forEach(allButton => {
    allButton.addEventListener('click', () => {
      const chain = allButton.closest('.journey-chain');
      if (!chain) return;
      const expand = allButton.dataset.chainToggleAll !== 'collapse';
      chain.querySelectorAll('[data-step-toggle]').forEach(button => setStepExpanded(button, expand));
      syncChainToggleAll(chain);
      schedule();
    });
  });

  // Clipboard copy for journey headings with offscreen textarea fallback for local/offline files.
  let copyToastTimer = null;
  const copyTextToClipboard = async text => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    try {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand('copy');
      textarea.remove();
      return ok;
    } catch {
      return false;
    }
  };

  const toast = document.getElementById('journey-copy-toast');
  const showCopyToast = text => {
    if (!toast) return;
    const prefix = toast.dataset.prefix || '';
    toast.textContent = `${prefix}${prefix && !prefix.endsWith('：') && !prefix.endsWith(' ') ? ' ' : ''}${text}`;
    toast.dataset.lastCopied = text;
    toast.hidden = false;
    if (copyToastTimer) clearTimeout(copyToastTimer);
    copyToastTimer = setTimeout(() => { toast.hidden = true; }, 2400);
  };

  journeysSection.querySelectorAll('[data-copy-journey]').forEach(button => {
    button.addEventListener('click', async () => {
      const text = button.dataset.copyJourney || '';
      if (!text) return;
      await copyTextToClipboard(text);
      const label = button.querySelector('[data-copy-label]');
      button.classList.add('is-copied');
      if (label) label.textContent = button.dataset.copiedLabel || 'Copied';
      showCopyToast(text);
      setTimeout(() => {
        button.classList.remove('is-copied');
        if (label) label.textContent = button.dataset.copyLabel || 'Copy';
      }, 1800);
    });
  });

  // Fullscreen E2E screenshot inspection lightbox.
  const lightbox = document.getElementById('journey-lightbox');
  if (!lightbox) return;
  const triggers = [...journeysSection.querySelectorAll('.media-card-trigger')];
  if (!triggers.length) return;

  const lightboxJourney = document.getElementById('lightbox-journey-id');
  const lightboxSource = document.getElementById('lightbox-source-badge');
  const lightboxHeading = document.getElementById('lightbox-heading');
  const lightboxImage = document.getElementById('lightbox-image');
  const lightboxCaption = document.getElementById('lightbox-caption');
  const lightboxMeta = document.getElementById('lightbox-meta');
  const lightboxPrev = document.getElementById('lightbox-prev');
  const lightboxNext = document.getElementById('lightbox-next');
  let lightboxIndex = 0;

  const renderLightbox = index => {
    lightboxIndex = (index + triggers.length) % triggers.length;
    const trigger = triggers[lightboxIndex];
    lightboxJourney.textContent = trigger.dataset.lightboxJourney || '';
    lightboxSource.textContent = trigger.dataset.lightboxSourceLabel || '';
    lightboxSource.className = `badge ${trigger.dataset.lightboxSource === 'external' ? 'source-external' : 'source-internal'}`;
    lightboxHeading.textContent = trigger.dataset.lightboxTitle || '';
    lightboxImage.src = trigger.dataset.lightboxSrc || '';
    lightboxImage.alt = trigger.dataset.lightboxCaption || '';
    lightboxCaption.textContent = trigger.dataset.lightboxCaption || '';
    lightboxMeta.textContent = trigger.dataset.lightboxMeta || '';
    lightboxPrev.disabled = triggers.length <= 1;
    lightboxNext.disabled = triggers.length <= 1;
  };

  const closeLightbox = () => { lightbox.hidden = true; };

  triggers.forEach((trigger, index) => {
    trigger.addEventListener('click', () => {
      renderLightbox(index);
      lightbox.hidden = false;
    });
  });
  document.getElementById('lightbox-close')?.addEventListener('click', closeLightbox);
  lightboxPrev?.addEventListener('click', () => renderLightbox(lightboxIndex - 1));
  lightboxNext?.addEventListener('click', () => renderLightbox(lightboxIndex + 1));
  lightbox.addEventListener('click', event => { if (event.target === lightbox) closeLightbox(); });
  window.addEventListener('keydown', event => {
    if (lightbox.hidden) return;
    if (event.key === 'Escape') closeLightbox();
    else if (event.key === 'ArrowLeft') renderLightbox(lightboxIndex - 1);
    else if (event.key === 'ArrowRight') renderLightbox(lightboxIndex + 1);
  });
})();
