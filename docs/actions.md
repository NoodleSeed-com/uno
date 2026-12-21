# Forms and offerings

Use **Super powers** to show visitors what you offer and collect requests from your website or standalone assistant. A visitor can browse a class, ask to join, review their details and get a reference. The reference confirms that Uno received the request. Your team still needs to check availability and reply.

Start with a [running workspace](../README.md#quick-start) and an assistant you can test privately.

## Try a class enquiry

### 1. Build a request form

1. Open **Super powers → Custom requests → Add form**. Enter **Request a seat** as the form title.
2. Under **When to offer this form**, enter “When a visitor wants to join a class”. Runtime uses this guidance to suggest a form in chat. Use the title and field labels for instructions visitors should see.
3. Choose **One question at a time** under **How to collect answers**. Keep **Name** and **Email**. Rename the third question **Experience level** and set its type to **Choose one**. Under **Choices, one per line**, enter `Beginner` and `Experienced` on separate lines.
4. Check which fields are required. Leave **Enabled** on and choose **Apply to draft**.

**One form** displays all fields together. **One question at a time** uses the same fields and validation, with **Previous** and **Continue** controls. Visitors enter answers in the form controls. Uno does not extract answers from their chat history.

If you only need a name, email address and message, turn on **Collect contact requests** instead. This built-in form works independently of custom forms. With only the built-in form enabled, visitors use **Contact us**.

### 2. Connect the form to an offering

1. Under **Offerings**, choose **Add offering**. Set **Offering title** to **Wheel class**, set **Type** to **Class** and enter “Learn to throw a pot.” in **Description**.
2. Under **Next step**, choose **Open a form**. Select **Request a seat** as the **Request form** and enter **Ask to join** as the **Action label**.
3. Leave **Enabled** on, choose **Apply to draft**, then **Save draft**. Applying an edit updates the page. Saving persists the draft in your workspace.

You can also choose **No action** for an informational listing or **Website link** for a public HTTPS destination. The link opens in a new tab when a visitor selects it. A linked form must be an enabled custom form. Change or remove the link before disabling or deleting that form.

### 3. Test without collecting a request

Open **Test** for the saved revision. Choose **Explore offerings and forms** in a fresh preview, or ask “I want to book a Wheel class”. Select **Wheel class → Ask to join**.

Enter `Alex`, `alex@example.org` and `Beginner`. Choose **Review answers**. Check that the review shows the class, the form and all three answers. Use **Edit answers** to make a correction or **Done** to finish.

Test sends the answers to your Uno server for validation. It stops at review, with no saved request or live submission. Use sample data. Ordinary messages you type into chat still follow your configured [knowledge provider](knowledge.md) and conversation settings.

### 4. Publish and check the visitor experience

In **Share**, review the notice and allowed sites. Keep the installation origin if you want the standalone page. Publish the tested revision when ready. Subsequent changes need a new Test and publication before visitors see them.

1. Open the standalone page or an approved website in a fresh browser session. Agree to the notice and choose **Explore**, or ask the same question as in Test.
2. Choose the class and complete the form. **Review answers** validates the details without creating a request.
3. To create a real request, agree to share and retain the answers for 30 days and select **Submit request**. Look for **Request received** and a reference. Use sample details for a live smoke test and delete the test record afterwards.

Runtime can suggest enabled forms and offerings based on the visitor’s words, form titles, guidance and offering descriptions. An exact FAQ can answer a question first. **Explore** lets visitors choose directly. A suggestion cannot submit a form or open an external link on its own.

## Review requests and control access

| Who | What they can do |
| --- | --- |
| Visitor | Review, edit and confirm their own request. Use **Withdraw consent** to remove saved messages and request details for their current visitor session. |
| Workspace member | Edit, test and publish the assistant. Open **Results → Contact requests** and expand a request to read its details. |
| Workspace owner | All member actions, plus **Mark handled** and **Delete** on submitted requests. |
| Editor or reviewer | Editors can configure and test forms. Reviewers can view submitted requests. See [role permissions](roles.md#choose-a-role). |

Results pages through 20 requests at a time from the past 30 days. Filter by date or handling status. Custom requests include the reference, original field labels, answers and the linked offering when applicable. Marking a request handled updates its status. Your team handles follow-up separately. See [operations](operations.md) for retention and backups.

## Limits and recovery

- **Forms.** Up to three per assistant, counting disabled custom forms and the built-in form when enabled. Each custom form supports 1–20 questions. Choose short or detailed text, email, phone, number, date, yes or no, a single choice or multiple choices. Choice fields accept up to 30 options. A required **Yes or no** checkbox must be checked to continue.
- **Offerings.** Up to 30, including disabled items. Prices, photos and details come from your draft. Uno does not check stock, reserve seats, charge a card or send a confirmation email. A linked website handles its own transactions and privacy.
- **Privacy.** Ask only for details needed to respond. Keep passwords, payment credentials and sensitive personal data out of forms. The app validates form answers separately from chat and encrypts saved request details. Form answers are not sent to the language model as chat messages.
- **Confirmation.** A custom form review is valid for 15 minutes and tied to the visitor session, published version, request and exact answers. Review again after editing or expiry. If the connection drops during submission, use **Retry submission** on that request to check for the same receipt. Starting a new request can create a second record.
- **Pauses and updates.** While a person has taken over the conversation, assistant actions pause. If the published version changes, reopen the assistant and review the current form before submitting.
- **Channels.** These interactive controls run in Test and on the web. They are unavailable through WhatsApp and MCP. See [integrations](integrations.md) for channel-specific features. If the embedded assistant opens but forms fail to load, check that your proxy allows `/power-flow.js` alongside `/embed.js` and the visitor API routes in the [example proxy configuration](../deploy/Caddyfile.example).
