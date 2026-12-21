# Set up the workspace and assistant

Start with the [private setup link](../README.md#quick-start). Create an installation administrator, then choose a workspace for each business. Assign [workspace roles](roles.md#choose-a-role) before sharing access. Reviewers can read customer records. Editors can change drafts. Use separate installations for businesses that need independent administrators or model credentials.

## Build the first brief

1. Choose guided setup to work through the brief in steps, or **Set up manually** to edit it together. Enter a business name and one customer goal. For a pottery studio, try “Help visitors choose a class and ask to join.”
2. Add an FAQ or import a public website page if useful. Read imported text and approve it before using it for suggestions. Remove names, personal details and confidential information.
3. Select **Suggest a brief**. Local suggestions run on this server with no model key. If you configured [OpenAI or Ollama](knowledge.md#choose-a-provider), the installation owner can select that provider and approve a request. The request can include the business name, goal, FAQ and up to 6,000 characters of approved page text.
4. In **Review suggested changes**, check the quoted evidence, recommended task, profile, greeting and questions. Choose the fields to keep and select **Apply selected**. Edit the results freely. If the evidence or saved draft changes, request new suggestions. You can also skip suggestions entirely.
5. **Review brief** and **Create assistant**. A suggestion to use Shopify or WhatsApp still requires [a separate connection](integrations.md). Review every public answer in Knowledge. The brief alone cannot establish facts about a business.

## Match your website

![Willow Studio’s dark glass assistant, left-side launcher and private Test](assets/appearance.png)

In the assistant editor, open **Website appearance**. Choose the theme, material, launcher size, text and side. Upload a static PNG you have permission to publish, up to 1 MiB and 2,048 pixels per side. Uno reduces it to a small public logo and strips ancillary metadata. Check the sample against your website’s background. Use **Save draft**, then **Test** to check the saved appearance.

**Show a welcome beside the launcher** is optional. The local setting rotates published questions or uses a short greeting. A model welcome needs owner approval for the provider and eligible public lines. Editing those lines or changing provider can require fresh approval. The model can receive short public greetings and suggested questions before a visitor opens chat. Uno excludes visitor messages, page contents, private instructions and form responses from this request. Choose local welcomes if you want no model traffic when the launcher loads.

Model welcomes fall back to local wording when a request times out, a provider setting changes, the result fails validation or the assistant reaches 20 generation attempts in five minutes. Check a real page with the current Share snippet before inviting visitors.

## Go live

- Ask the same question in Test and on the standalone page after publication. Check the source, text size, launcher placement, keyboard focus and consent notice on narrow and wide screens.
- In **Share**, approve exact website origins. Include the installation origin to use the standalone link. Use the current embed snippet on each site. An older snippet may lack the launcher settings.
- Add [forms and offerings](actions.md) and configure [conversation review](conversations.md) when your team is ready to respond. Each full update requires a new Test and publication. For a policy change alone, use [knowledge-only publishing](knowledge.md#publish-knowledge-separately).
