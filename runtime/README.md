# Uno Runtime

Runtime answers questions against an assistant version selected by the Uno app. It also serves a stateless knowledge search tool and the private operations that manage an optional OpenAI index. The app owns accounts, publication, consent, storage and delivery.

**Setting up an assistant?** Start with the [knowledge guide](../docs/knowledge.md) for source limits, website discovery, provider choices and cleanup.

## Run privately

The [root Compose stack](../compose.yaml) starts Runtime on the internal network. The app connects at `http://runtime:8787`. Keep this port private. Runtime needs no database login, storefront token or messaging credential.

For a native development process, use Node.js 24 and pnpm 11.5.2. From this directory, set `UNO_SERVICE_TOKEN` to the same high-entropy secret as the app, with at least 32 non-whitespace characters. Supply it through your process environment or secret manager.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm verify
pnpm start
```

The default listener is `127.0.0.1:8787`. Override it with `UNO_RUNTIME_HOST` and `UNO_RUNTIME_PORT`. Set the app's `UNO_RUNTIME_URL` to the reachable Runtime origin. Protect traffic between machines with authentication, encryption and network controls.

## Provider configuration

The app sends the selected version's `snapshot.knowledgeProvider` with the question. New assistants start with `local`. Model credentials belong on Runtime. Availability flags belong on the app.

| Provider values | Runtime environment | Native app environment |
| --- | --- | --- |
| `local` | No provider settings | None |
| `rank`, `compose`, `openai` | `OPENAI_API_KEY`, `OPENAI_MODEL`. Set `OPENAI_PROJECT_ID` for explicit project routing. It is optional but recommended before indexing. | `UNO_MODEL_ENABLED=1` |
| `ollama` | `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | `UNO_OLLAMA_ENABLED=1` |

Compose derives each app flag when both required Runtime values are nonempty. Set the provider values in the private root `.env` and recreate the stack. An enabled selector indicates configuration only. Check connectivity, project access and model support by asking a question in Test. A missing provider or mismatched `X-Uno-Provider` can return HTTP 409.

For older publications without an explicit provider, the app uses local search unless OpenAI is enabled. With OpenAI enabled, `UNO_ANSWER_MODE` selects `rank` by default or `compose` when requested. Keep the legacy setting consistent across the two services. Use **Knowledge → Answer provider** for current versions.

## Answer path

A normalized exact FAQ returns its approved answer first. Otherwise verified storefront matches supplied by the app take precedence. Runtime can then suggest an enabled form or offering. The app validates the proposed action and controls any submission. Remaining questions follow the configured knowledge provider. The table describes the ordinary single-question path. [Evidence checks](#partial-and-conflicting-evidence) can take precedence.

| Mode | Retrieval and answer behavior |
| --- | --- |
| `local` | Unicode tokenization and BM25 rank matching FAQs and documents within the supplied snapshot. Runtime returns the highest-ranked passage or a no-match response. |
| `rank` | With at least two local hits, one [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create) request selects among up to three passages or declines. Original source wording is preserved. |
| `compose` | With at least one local hit, one structured Responses request writes up to four sentences from the matching passages. |
| `ollama` | Search locally, optionally plan up to two additional queries, combine ranked results and send up to five excerpts to [Ollama chat](https://docs.ollama.com/api/chat). A model outage is identified explicitly and a matching excerpt is returned when available. |
| `openai` | Use Responses for a search plan, query the exact approved [vector store](https://developers.openai.com/api/reference/resources/vector_stores/methods/search) and use Responses again to compose from validated excerpts. No unrelated store is searched. |

Local search is lexical. Test synonyms and alternate spellings against your own material. Generated answers require source numbers and matching quotations. Runtime resolves titles and any citation URLs from the supplied evidence and checks for unsupported numbers and common link patterns. These checks cannot establish that a paraphrase preserves every condition. Use exact FAQs for wording that must be repeated verbatim.

Ranking and composition send the current question, instructions and matching passages. They do not upload the library or send question history. Invalid model output or a provider failure falls back to the best local passage. File Search and Ollama can also use up to three previous user questions to interpret follow-ups. File Search requires explicit upload approval during Test. An unavailable hosted index can fail the turn. Review [provider data flows and removal](../docs/knowledge.md#remove-hosted-knowledge) before enabling it.

### Partial and conflicting evidence

The app sends the immutable snapshot selected for this turn. The [coverage logic](src/knowledge/coverage.ts) recognizes question boundaries using punctuation and a limited set of English conjunctions and question words. It checks up to four recognized parts and asks for additional questions separately when returning a coverage result. Exact FAQ matches, supplied product results and configured action suggestions can return before this step.

- **Local, ranking and composition** search each recognized part locally. For multi-part questions or a detected direct conflict, Runtime returns the local evidence result before calling a model. The conflict check compares similarly worded claims in differently titled passages, allowing for number and simple negation differences. It cannot reliably interpret paraphrases or exceptions.
- **Ollama and OpenAI File Search** request structured evidence when there are hits and either multiple recognized questions or multiple distinct source titles. Runtime requests one ordered result per part. A supported part needs one exact quote. A conflict needs two different quotes with distinct source identities. Missing parts have no evidence. Runtime verifies each quote against the excerpt and resolves titles and URLs itself. Invalid evidence cannot authorize generated claims. A single question with evidence under one title can take the usual composition path.
- **File Search recovery** uses up to three search queries. Without prior questions, a 429 or server error from the planner can fall back to the original question parts. An empty first search can trigger one additional search with query rewriting. These shortcuts are disabled for follow-ups with history to avoid guessing what a visitor means. A transport or provider failure can still fail the turn.

The optional `coverage` field is present on evidence-checked replies. `conflict` takes priority when any part has a supported disagreement. With no verified citations the result is `missing`. If some evidence is available and another part is missing or the question list was truncated, the result is `partial`. Otherwise it is `answered`. An omitted field carries no coverage assessment. Neither a successful request nor a quoted passage proves the answer is complete or correct.

### Version and index ownership

The Uno app schedules scoped website checks, stores results for human review and controls [knowledge-only Tests and publication](../docs/knowledge.md#publish-knowledge-separately). Runtime receives the selected content and answers the question. A knowledge-only candidate uses the current Live settings even when the saved draft names a different provider. A Live index rebuild uses the retained Live evidence and requires a new private Test before activation. Earlier versions remain separate. Follow the [index recovery procedure](../docs/knowledge.md#recover-from-failed-indexing) for failed uploads.

## Private HTTP contract

| Endpoint | Access | Purpose |
| --- | --- | --- |
| `GET /readyz` | No bearer | Check that the process is listening. Provider connectivity is tested separately. |
| `POST /answer` | Service bearer | Answer from an authorized snapshot, message and optional context. |
| `POST /knowledge` | Service bearer | Prepare setup recommendations, classify source passages, create a store, upload text, attach a file, inspect indexing status or delete recorded resources. |
| `POST /mcp` | Service bearer | Stateless JSON-RPC initialization, ping, tool discovery and read-only `search_knowledge`. |

All three POST routes require `Content-Type: application/json` and `Authorization: Bearer <UNO_SERVICE_TOKEN>`. Browser-origin requests are rejected. A service credential can authorize remote file operations. **Never forward arbitrary visitor requests to these endpoints.** The app must choose the assistant, authorized version and resource IDs.

A minimal local request body for `/answer` looks like this.

```json
{
  "snapshot": {
    "name": "Willow",
    "instructions": "Answer briefly.",
    "knowledgeProvider": "local",
    "faqs": [
      { "question": "When do you open?", "answer": "We open at 10 am." }
    ],
    "sources": []
  },
  "message": "When do you open?"
}
```

The response includes `text`, `sources` and optional `citations` with a title, URL or supporting quote. It can include action suggestions or an optional [coverage result](#partial-and-conflicting-evidence). The app can supply verified `products`, a bounded `history` of earlier user questions and, for hosted retrieval, an `index` with a store ID, ordered file IDs and the opaque project `scope` returned at creation. Runtime checks the project fingerprint before using these resources. Without an explicit project, the scope is bound to the original key. FAQ files come first, followed by documents in snapshot order. The app records these IDs against the exact tested revision. Keep the original project accessible until all [hosted resources are removed](../docs/knowledge.md#remove-hosted-knowledge).

For an external client, use the [published assistant endpoint](../docs/mcp.md) on the app. Keep Runtime private. The internal MCP HTTP caller supplies `arguments.query` and `arguments.snapshot`. It has no automatic access to stored publications. Code calling `mcp(request, approvedSnapshot)` can bind the server-authorized snapshot directly. The tool then accepts only the query and rejects snapshot overrides. MCP search runs locally regardless of the answer provider.

## Verify changes

```sh
pnpm verify
pnpm exec playwright install chromium
pnpm test:ui
```

The service tests use synthetic evidence and mocked provider responses. The Chromium suite intercepts visitor requests and loads the full-page fixtures from the sibling `app/` directory. Run it from a complete Uno checkout. Tests cover consent, question suggestions, keyboard interaction, narrow screens, withdrawal and failed requests. They do not validate production credentials or model quality.

The app serves [the visitor widget](public/embed.js) at its public edge. The standalone page at `/assistant/<embedId>` uses the same widget and consent flow. Its public origin must be allowed by the Live version. No Runtime service credential belongs in an embed snippet.

