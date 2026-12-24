// These transports can bypass ordinary URL requests. Keep both game
// modes and the log reader on the reviewed resource paths.
function offlineDocument() {
  for (const key of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) {
    if (key in window) Object.defineProperty(window, key, {
      value: undefined, writable: false, configurable: false
    })
  }
}
