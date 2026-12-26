# @malleabo/small

Optional English model for `@malleabo/ai`. It answers supported requests in the browser and leaves uncertain ones to your fallback.

```sh
npm install @malleabo/small @malleabo/ai
mkdir -p public
cp node_modules/@malleabo/small/model.bin public/malleabo.bin
```

```ts
import { httpAsk, loadSmall, smallFirst } from "@malleabo/ai";

const ask = smallFirst(loadSmall("/malleabo.bin"), httpAsk("/api/ask"));
```

Pass `ask` to `useMalleabo`. Requests go to your fallback until the 13 MB model is ready. See [browser-first setup](https://github.com/malleabo/malleabo/blob/main/docs/asking.md#answer-in-the-browser-first) for limits and loading guidance.

`model.bin` is derived from [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) (Apache 2.0). Malleabo fine-tuned it on synthetic requests for 158 apps, distilled it from a larger teacher, and quantized and repacked its weights. See [LICENSE-APACHE](LICENSE-APACHE) and the [training code](https://github.com/malleabo/model).
