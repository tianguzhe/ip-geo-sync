(() => {
  try {
    if (typeof navigator.mediaDevices !== 'undefined') {
      Object.defineProperty(navigator, 'mediaDevices', {
        value: null,
        writable: false,
        configurable: false
      });
    }
  } catch (_) {}

  try {
    const proto = Object.getPrototypeOf(navigator);
    if (proto) {
      Object.defineProperty(proto, 'mediaDevices', {
        get() {
          return null;
        },
        configurable: false
      });
    }
  } catch (_) {}
})();
