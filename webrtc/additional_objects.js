(() => {
  const clearProperty = (target, prop) => {
    try {
      if (target && typeof target[prop] !== 'undefined') {
        target[prop] = undefined;
      }
    } catch (_) {}
  };

  clearProperty(window, 'RTCDataChannel');
  clearProperty(window, 'RTCIceCandidate');
  clearProperty(window, 'RTCConfiguration');
})();
