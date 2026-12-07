(() => {
  const clearProperty = (target, prop) => {
    try {
      if (target && typeof target[prop] !== 'undefined') {
        target[prop] = undefined;
      }
    } catch (_) {}
  };

  clearProperty(navigator, 'getUserMedia');
  clearProperty(window, 'MediaStreamTrack');
  clearProperty(window, 'RTCPeerConnection');
  clearProperty(window, 'RTCSessionDescription');

  clearProperty(navigator, 'mozGetUserMedia');
  clearProperty(window, 'mozMediaStreamTrack');
  clearProperty(window, 'mozRTCPeerConnection');
  clearProperty(window, 'mozRTCSessionDescription');

  clearProperty(navigator, 'webkitGetUserMedia');
  clearProperty(window, 'webkitMediaStreamTrack');
  clearProperty(window, 'webkitRTCPeerConnection');
  clearProperty(window, 'webkitRTCSessionDescription');
})();
