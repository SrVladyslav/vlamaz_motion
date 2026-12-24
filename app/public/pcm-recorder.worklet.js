// AudioWorklet for dictation: hands the microphone's mono samples to the page in small blocks.
// Loaded from the app's own origin (script-src 'self'), so the CSP needs no exception.
class PcmRecorder extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor("pcm-recorder", PcmRecorder);
