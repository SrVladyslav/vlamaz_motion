# Clips are LLM-written HTML on a shared Motion SDK

Each clip is a self-contained HTML page written by the LLM, composed from an in-repo Motion SDK that the app provides: the active style template's design values and our own chart and data-science primitives. The SDK, not the prompt, carries brand consistency, so quality doesn't vary clip to clip, and the SDK grows as new visuals are needed.

## Considered Options

- **LLM writes everything from scratch, possibly with third-party animation or chart libraries**: rejected, because style and behaviour would depend entirely on the prompt.
- **LLM outputs a structured scene description that the app renders with fixed components**: rejected, because it limits what can be drawn and drops the "LLM generates web pages" idea.
