/** What a browser build gets for `@malleabo/ai/server`. It has none of the exports, so importing one fails the build. */
throw new Error("@malleabo/ai/server holds your model's secret key, so it only runs on a server. In the browser, use httpAsk from @malleabo/ai.");
export {};
