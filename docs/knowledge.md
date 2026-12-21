# Knowledge in Uno

An assistant can answer from a short FAQ, an imported website or a collection of documents. **Start with Local search.** It works immediately, keeps questions and evidence on your installation, and gives you a baseline for deciding whether a model improves the answers.

[Add sources](#add-sources) · [Schedule checks](#schedule-website-checks) · [Publish knowledge](#publish-knowledge-separately) · [Check answers](#check-answer-coverage) · [Choose a provider](#choose-a-provider) · [Run Ollama](#run-ollama) · [Connect OpenAI](#connect-openai) · [Remove hosted knowledge](#remove-hosted-knowledge)

## Add sources

Open the intended assistant and choose **Knowledge**. Check its name before importing. The draft, private Test and Live publication are separate versions.

| Source | How to add it | What to check |
| --- | --- | --- |
| FAQ | **FAQs → Add question** | Use the exact wording you want visitors to receive. A matching FAQ takes precedence over product results and generated answers. |
| Note | **Documents → Add source** | Give the passage a descriptive title. Include units, dates and exceptions alongside the relevant facts. |
| File | **Documents → Upload file** | Read the extracted text, correct errors and choose **Add to draft**. |
| One public page | **Website → Import website → Import page** | Review the first 16,000 characters of readable text. Use this for a specific page. |
| Related pages | **Website → Import website → Discover pages** | Set a page limit, review the results and exclusions, then add only the pages you want. |

**File limits.** Uno accepts UTF-8 `.txt`, `.md`, `.markdown` and unencrypted, text-based `.pdf` files. Each upload can be up to 2 MiB. PDFs can have up to 100 pages. Extraction runs on the app server. Scans need OCR before upload. Export other formats as text or PDF. Check columns, tables and prices carefully because PDF reading order can change.

**Library limits.** Each assistant can have 60 FAQs and 100 combined pages, notes and documents. Each source allows 256 KiB of UTF-8 text, with 25 MiB total across those sources. An FAQ allows 256 characters for the question and 4,000 for the answer. Split long documents at section boundaries. A character can occupy several bytes.

### How website discovery works

Enter a public HTTPS page without credentials, query parameters or a custom port. Only import material you have permission to use. The importer requests static HTML without a login, cookies or JavaScript execution. It prefers the main region, then article sections, then the page body. It checks the footer separately. A page that needs a browser session or client-side rendering may yield little useful text. Paste the approved text as a note instead.

Discovery defaults to 10 pages and accepts a limit from 1 to 100. It runs in the background and can be cancelled. Uno checks `robots.txt` separately for each origin, follows eligible same-site anchors and looks for sitemap entries. Only the original host and its matching `www` or bare-host variant are eligible. Each connection checks public DNS addresses again, including after redirects.

Discovery skips disallowed paths, excludes pages marked `noindex` and respects `nofollow` during link discovery. It can read up to four XML sitemaps. The crawler limits HTML responses to 1 MiB, follows at most three redirects per resource and stops after three minutes. Oversized text, inaccessible pages, blocked paths and unsupported responses can leave gaps. Review the reported issues. A completed job can contain fewer pages than requested.

A one-page import is a direct preview. It does not run discovery or check the site's crawl rules. Imports are snapshots. Reimport pages manually or [schedule website checks](#schedule-website-checks). Review, test and publish approved changes to update Live.

### Prepare knowledge

Save the draft, then choose **Prepare knowledge** and select up to 12 saved sources. The local option groups verbatim passages under Business, Products and services, Policies, Common questions and Contact. It removes exact duplicates after normalizing whitespace and case. It retains the source title for review. Read each passage in context, especially when sources disagree.

The installation owner can also approve **OpenAI** or **Ollama** for this operation. The classifier receives selected passages and returns topic numbers. It cannot introduce new prose into the note. This is a separate decision from the answer provider. The local path considers up to 100 retained passages. The optional model path uses up to 40 passages within a 24 KB budget. Short fragments and passages over 2,000 characters are skipped. Check coverage before adding the result. Nothing is added, uploaded to a vector store or published by preparing a note alone.

### Review before publication

1. Remove confidential material, irrelevant navigation, obsolete prices and instructions embedded in third-party text. Review links and source titles.
2. Choose **Answer provider**, then **Save draft**. Update the visitor notice to describe where questions and source text go.
3. Have the installation owner create a **Test**. File Search requires a separate upload approval at this step.
4. As owner, use **Questions to try** to see prompts and expected evidence for the current Test. Choosing a prompt puts it in the input so you can revise it before sending. Unsaved edits hide the suggestions. Ask an exact FAQ, a question worded differently, a follow-up and a question with no answer in your sources. Compare quotations, numbers, exceptions and links with the approved text.
5. Choose **Publish** only when the tested version is ready. Later draft edits require another Test. A provider or credential change also warrants a fresh test before accepting visitor traffic.

## Schedule website checks

A scheduled check discovers changes. It never saves, removes or publishes a page for you. Each assistant has one schedule for one exact HTTPS origin. The app and its background worker must be running when a check is due.

1. As the installation owner, open **Knowledge → Website → Schedule refresh**. Enter a starting page such as `https://studio.example.org/help`.
2. Under **Include paths**, enter one path per line. Each includes its child pages. For example, `/help` includes `/help/returns` and excludes `/helpdesk`. Use `/` for the entire site. The starting page must be in scope.
3. Add **Exclude paths** such as `/help/archive`. Exclusions take precedence. Scheduled checks reject redirects to another origin, including a different `www` variant. Use the final hostname. The crawler can read robots and sitemap files outside the selected page paths on that origin.
4. Choose a maximum of 1–100 pages and an interval of 15–10,080 minutes. For a daily check use 1,440 minutes. Enable **Check for changes automatically**, then **Save schedule**. Leave it off for manual runs. **Check now** starts a check using the saved scope.
5. Use **Refresh status** to see the latest check. Inspect issues and the **Added**, **Changed** and **Unchanged** labels. Choose **Review** on a changed page and expand **Compare saved text**. Missing pages can reflect access rules or crawl limits. Verify a removal separately before deleting any saved source.
6. Select the pages you want, choose **Add selected pages** and confirm. This can replace manual edits to the same URLs. Review your draft, then choose **Save draft**. [Test and publish the knowledge](#publish-knowledge-separately) when ready.

Changing the schedule cancels outstanding checks and pending reviews for the previous schedule. A new check can supersede a review. Reports expire after about a day. If a result is stale, refresh and review the current source text again. To pause checks, open **Edit schedule**, clear the automatic option and save.

## Publish knowledge separately

Use this after the first full assistant publication. A knowledge Test combines **all saved draft FAQs and sources** with **the current Live assistant settings**. The Live answer provider, appearance, access settings, instructions and capabilities stay in place. A different provider selected in the draft takes effect only through a full Test and publication.

1. Edit the knowledge and choose **Save draft**. Saving unrelated settings keeps those changes in the draft too.
2. In **Knowledge → Publish knowledge separately**, choose **Test knowledge only**. Inspect the proposed content. For example, check a revised return window and its exceptions while leaving a new greeting unpublished.
3. Choose **Create knowledge Test**. If Live uses OpenAI File Search, the installation owner must approve **Upload and test knowledge**. This uploads the reviewed text even if you never publish it. Wait for the private Test to be ready.
4. Use **Ask a question** if the Test dialog is closed. Enter a question, select **Ask privately** and compare the answer and evidence with the revised policy. A completed private question is required before publication. It cannot establish that the answer is correct.
5. Select **Publish knowledge only**, then confirm **Publish knowledge**. This creates a new Live version and ends existing visitor sessions. Your saved draft remains available. Create a fresh full Test before publishing other settings.

Changing saved sources or activating a different Live version invalidates the pending draft knowledge Test. An unrelated draft change, such as editing a greeting, can leave the knowledge Test available. Starting another knowledge Test replaces the previous one.

**Restore an earlier policy.** Use **Restore knowledge**, choose an available earlier version and review its complete FAQ and source list. Test and publish it using the same steps. This preserves the current Live settings and leaves the draft unchanged. Reconcile the draft before a later full publication so it does not reintroduce outdated content. The **Versions** screen restores the full assistant instead. Removed hosted indexes can make earlier releases unavailable for restoration.

### Recover from failed indexing

The active version stays in place until you publish a replacement. A failed job may identify the affected FAQ or source by position. Check that item, credentials, project and remote resources before retrying.

| Situation | Action |
| --- | --- |
| Full draft Test failed | Review the saved draft and use **Retry Test index** if offered. After a draft change, build a new full Test. |
| Separate draft knowledge Test failed | Choose **Retry knowledge Test**, review the material again and confirm a new upload. |
| Live File Search needs repair | Choose **Rebuild Live index**. It uses the current Live material, including when a different draft is in progress. Ask a private question on the replacement and publish only after checking the result. |
| A failed attempt left files | The owner can choose **Clean up failed upload** to remove that attempt’s recorded resources. Check the original provider project for files that may have been created before an interruption. |

Retries and rebuilds can create new hosted resources. [Removing all hosted indexes](#remove-hosted-knowledge) is a separate action that can affect rollback.

## Check answer coverage

Try asking “How long do I have to return a purchase? Do you cover international postage?” When Uno recognizes multiple questions, it checks up to four parts. If the evidence covers only the return window, the assistant can quote that policy and flag postage as unverified. Missing evidence does not establish that a service is unavailable.

If two sources give incompatible answers, the assistant can show both quotes and ask the visitor to confirm with the team. Check the date, location, customer type and exceptions before deciding which text to change. Then correct the source and run the same Test again.

These checks depend on what retrieval finds. Local search, ranking and composition use limited wording and number comparisons for conflicts. Ollama and File Search can compare excerpts from different titles using the configured model. An exact FAQ can answer directly without comparing other sources. Question splitting and conflict detection can miss cases. Include single questions, multi-part questions and conflicting policies in your review. See [Runtime coverage behavior](../runtime/README.md#partial-and-conflicting-evidence) for the precise conditions.

## Choose a provider

The choice belongs to the assistant version. Configuring a server makes an option available. New assistants start with **Local search**.

| Answer provider | How Uno answers | Data sent to a model service |
| --- | --- | --- |
| **Local search** · `local` | Ranks the approved text with BM25 and returns a matching passage. | None. |
| **OpenAI ranking** · `rank` | With at least two local matches, asks OpenAI to choose a passage or decline. | Current question, assistant instructions and up to three matches, including titles and available source metadata. |
| **OpenAI answers** · `compose` | With at least one local match, asks OpenAI to write up to four supported sentences. | The same limited inputs as ranking. |
| **Ollama** · `ollama` | Searches locally, optionally asks for additional search terms and composes from the best evidence. | The question, up to three recent questions, bounded style guidance and selected excerpts go to your private Ollama endpoint. |
| **OpenAI File Search** · `openai` | Builds a hosted index at Test time. Runtime plans searches, queries that index and writes an answer using verified matches. | All approved FAQ and source text during indexing. At question time, the question, up to three recent questions, search queries, instructions and retrieved evidence can go to OpenAI. |

When an exact FAQ or supplied storefront result answers the question, Runtime uses it directly. A configured action can also be suggested before retrieval. Multi-part questions and possible disagreements can use the [coverage checks](#check-answer-coverage) instead of ordinary ranking or composition. Optional channel and product lookups have their own data flows. See [Shopify and WhatsApp](integrations.md).

Choose **Ollama** if you want generated wording under your own infrastructure controls. Choose **OpenAI ranking** when preserving original wording matters and you accept sending matching passages. Try **OpenAI answers** for concise summaries. Reserve **OpenAI File Search** for cases where hosted retrieval improves your own test set enough to justify maintaining remote copies.

## Run Ollama

Use a private Ollama server with a locally installed model that supports [structured outputs](https://docs.ollama.com/capabilities/structured-outputs). Set `OLLAMA_NO_CLOUD=1` **on the Ollama daemon** and restart it. See [Ollama's local-only configuration](https://docs.ollama.com/faq). Keep its port off the public internet. Restrict access to trusted services and review the model license and resource requirements.

### With Docker Compose

The default stack connects to an existing server. To run Ollama beside Uno, use the included [optional Compose file](../compose.ollama.yaml). It keeps the service on the private Compose network and persists downloaded models in a separate volume.

In the private root `.env`, set `OLLAMA_IMAGE` to a reviewed tag or digest of the [official Ollama image](https://docs.ollama.com/docker). Set the following two values. [Qwen3 8B](https://ollama.com/library/qwen3:8b) is an example local model. Use a model that fits your machine.

```dotenv
OLLAMA_BASE_URL=http://ollama:11434
OLLAMA_MODEL=qwen3:8b
```

From the repository root, start the daemon, download the chosen model and recreate the services with the updated environment. The download needs registry access. Use the same pair of Compose files for subsequent operations.

```sh
docker compose -f compose.yaml -f compose.ollama.yaml up -d ollama
docker compose -f compose.yaml -f compose.ollama.yaml exec ollama ollama pull qwen3:8b
docker compose -f compose.yaml -f compose.ollama.yaml exec ollama ollama list
docker compose -f compose.yaml -f compose.ollama.yaml up -d --build --wait
```

The override publishes no Ollama host port. Runtime reaches it by the container service name. For an existing daemon, skip the override and set `OLLAMA_BASE_URL` to an origin reachable **from Runtime**. Inside a container, `localhost` points to that container. With native Runtime and Ollama on the same host, `http://127.0.0.1:11434` is appropriate.

Use a loopback address, private IP, single-label container name or trusted private DNS suffix. Use encrypted transport between hosts. Runtime rejects public provider hostnames, credentials in the URL, paths, redirects and cloud or remote model tags. Uno calls [Ollama chat](https://docs.ollama.com/api/chat) at `/api/chat`. There is no automatic cloud fallback. Configure private DNS and outbound firewall rules to keep traffic within your intended network.

## Connect OpenAI

Set `OPENAI_API_KEY` and `OPENAI_MODEL` for Runtime. Use a dedicated project key and a model that supports the [Responses API](https://developers.openai.com/api/docs/guides/text/) and [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs/). File Search also needs permission to create, read, search and delete the project's files and vector stores. Set `OPENAI_PROJECT_ID` before the first upload so you can rotate keys within the same project. Uno checks a project fingerprint before querying, updating or removing an index. Without a project ID, Uno binds the index to the original key. In that case remove the hosted index before changing keys, then rebuild it. Keep credentials out of the browser, documents, instructions and repository.

With the standard stack, update the private root `.env` and run `docker compose up -d --wait`. For a native installation, see [Runtime configuration](../runtime/README.md#provider-configuration).

**Ranking and answers** search the local snapshot first. They do not create a provider file or vector store. A request can still include the full text of a matching short source. Responses requests set `store: false`. Review [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data/) before sending personal or sensitive information.

### What File Search uploads

Only the installation owner can approve **Upload and test** for a full draft or **Upload and test knowledge** for a separate knowledge Test. This transmits the saved content even if the Test is never published. Uno creates a vector store for the candidate and sends one plain-text file per FAQ or source, in order. It combines the question with its answer or the source title with its extracted text. Original PDF bytes stay out of this upload. A title can contain a filename, so review titles too.

Wait for **Index ready**. Uno checks that the selected content is still current and all files finished indexing. A stale build cannot replace a newer draft. A new revision can create another index. Keep the project key available for cleanup.

For questions routed to File Search, Runtime uses Responses to plan up to three queries. An empty first search can trigger one rewrite when no earlier questions were supplied. It calls [vector store search](https://developers.openai.com/api/reference/resources/vector_stores/methods/search) directly against the exact store ID saved with that version. Each returned file ID must match the ordered list of approved files. Runtime checks retrieved text against the corresponding source and supplies up to eight distinct excerpts to a second Responses request. The model cannot pick a store, supply a citation URL or browse the web. See [OpenAI retrieval](https://developers.openai.com/api/docs/guides/retrieval/).

## Remove hosted knowledge

**Changing providers, editing a draft or disabling Live leaves previously uploaded files in the provider project.** Before rotating to another project, revoking the original key or removing the installation, complete cleanup for each assistant.

1. Switch to that assistant. If its Live version uses File Search, disable Live or publish a tested version using another provider.
2. As installation owner, open **Knowledge → Remove hosted index**. This requests deletion of **all recorded File Search indexes and files for this assistant**, including previous revisions. It clears a hosted Test. Local draft sources remain.
3. Wait for removal to finish. Check the original project for both [vector stores](https://developers.openai.com/api/reference/resources/vector_stores/methods/delete) and [uploaded files](https://developers.openai.com/api/reference/resources/files/methods/delete). A deleted index cannot serve an older version on rollback. Build a fresh Test to use hosted search again.
4. If a job failed or was interrupted, reconcile the original project against recorded resources before retrying. A request can succeed remotely before Uno records its ID. Check for orphaned resources and verify ownership before removing them. A missing-resource response in a different project cannot prove deletion from the original project.

Removing hosted resources leaves local publication history, database backups and any separately retained visitor conversations subject to your own retention policy.

