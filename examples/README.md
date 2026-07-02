# Punk SDK examples

Run these against a hosted or local Punk gateway.

```bash
export PUNK_BASE_URL=https://api.punktechnologies.com
export PUNK_API_KEY=...
```

For a local private gateway, use:

```bash
export PUNK_BASE_URL=http://localhost:4100
```

| Example | Shows |
| --- | --- |
| `openai-sdk.ts` | Existing OpenAI SDK app with `baseURL` pointed at Punk. |
| `anthropic-sdk.ts` | Existing Anthropic SDK app with `baseURL` pointed at Punk. |
| `vercel-ai-sdk.ts` | Vercel AI SDK provider using Punk as the OpenAI-compatible gateway. |
| `langchain.ts` | LangChain `ChatOpenAI` using Punk as the gateway. |
| `punk-sdk.ts` | Native SDK chat, tool tracing, feedback, SOM fetch, and savings. |
| `chorus-openai-sdk.ts` | `model: "punk/chorus"` through the OpenAI-style wire. |
| `curl.sh` | Raw HTTP route headers and run detail lookup. |

Install optional example dependencies as needed:

```bash
bun add openai @anthropic-ai/sdk ai @ai-sdk/openai @langchain/openai
```
