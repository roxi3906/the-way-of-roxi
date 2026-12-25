(() => {
  const root = document.querySelector("[data-cleanup-app]");
  const indicator = document.getElementById("live-indicator");
  const i18nEl = document.getElementById("cleanup-i18n");
  if (!root || !i18nEl || typeof EventSource === "undefined") return;

  const planHash = root.dataset.planHash || "";
  const copy = JSON.parse(i18nEl.textContent);
  const events = new EventSource("/events");

  events.onmessage = (event) => {
    try {
      const update = JSON.parse(event.data);
      if (indicator) {
        indicator.textContent = update.error ? copy.liveError : copy.liveConnected;
        indicator.classList.toggle("is-warn", Boolean(update.error));
        indicator.classList.remove("is-offline");
      }
      if (update.planHash && update.planHash !== planHash) {
        location.reload();
      }
    } catch {
      if (indicator) {
        indicator.textContent = copy.liveError;
        indicator.classList.add("is-warn");
      }
    }
  };

  events.onerror = () => {
    if (indicator) {
      indicator.textContent = copy.liveDisconnected;
      indicator.classList.add("is-warn");
    }
  };
})();
