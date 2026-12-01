// Chrome/Edge only expose `chrome`, not the promise-based `browser` global Firefox provides.
globalThis.browser ??= globalThis.chrome;
