# Clip content lives in props, separate from code

Every generated clip keeps all its text, numbers, data, sizes and colors in a single `props` object, and the page renders from it. This lets the Props panel edit a clip instantly with no LLM call, and lets a duration change or style tweak never touch generated code. The cost is a stricter generation contract: clips that hard-code content are rejected by validation and retried.

## Considered Options

- **Free-form HTML with content inline**: rejected, because every small text or color change would need an LLM revision and would risk breaking the animation.
