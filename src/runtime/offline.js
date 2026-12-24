// Preload for offline game and log documents. Peer connections do not
// use ordinary URL requests. Remove both constructors before page scripts.
function offlineDocument() {
  for (const key of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
    if (key in window) Object.defineProperty(window, key, {
      value: undefined, writable: false, configurable: false
    })
  }
}
