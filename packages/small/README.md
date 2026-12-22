# @malleabo/small

One file, `model.bin` (13 MB). It lets `@malleabo/ai` understand many requests in the browser, without asking a server. [How to use it](../../docs/asking.md#answer-in-the-browser-first).

It starts from [MiniLM](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) (Apache 2.0) and was trained on requests for 158 made-up apps, all written by AI. The `model` repo has the code. It only knows English.
