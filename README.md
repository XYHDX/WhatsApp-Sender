# WhatsApp Sender

Prepare a batch of WhatsApp messages in Excel, review each recipient and attachment, then confirm before sending. The app opens in **Test mode** and runs locally using Python’s standard library. Live mode uses the official WhatsApp Cloud API.

![Sample workbook with three ready messages and one skipped contact](docs/preview.png)

## Run the example

**Mac** — Double-click `Start.command` in the project folder. It chooses an installed Python with working XML and TLS support. From Terminal you can also run `sh Start.command`.

**Windows or Linux** — Install a current [Python 3](https://www.python.org/downloads/) with XML and TLS support. From the project folder run `py app.py` on Windows or `python3 app.py` on Linux. The code requires Python 3.9 or later. No pip install is needed.

1. Keep the terminal open. The app opens at [127.0.0.1:8765](http://127.0.0.1:8765). Use one tab on a trusted computer.
2. The [example workbook](examples/contacts.xlsx), [poster](examples/poster.png) and [schedule](examples/schedule.txt) load automatically. Click an attachment in the preview to inspect it.
3. Click **Review & verify**, tick the review box, type the six digits shown and click **Start test**. This is a local confirmation code. Never enter your WhatsApp sign-in code.
4. The first test starts immediately on a fresh server. Expect three simulations in about 20 seconds. Sam is skipped because Opt in is No. Test mode makes no WhatsApp API requests.
5. Choose **Report** for a JSON file with row numbers, phone numbers, statuses, UTC request times and any returned message IDs. Keep reports private. Use **New batch** to start over. Press Ctrl+C in the terminal to shut down.

## Prepare your own workbook

Save a copy of the example **outside the repo**, replace all sample rows and use the first worksheet. The first populated row contains column names. Use plain values and format phone numbers as Text so Excel preserves all digits. Header names are case-insensitive.

| Column | What to enter |
| --- | --- |
| Phone | Required. Include the country code. A leading + is optional. |
| Opt in | Required. Use Yes only with documented permission. No excludes every matching number in this workbook. Blank or unrecognized values skip that row. |
| Name | Optional. Use `{{name}}` in messages or template parameters. |
| Message | Text, or the caption for an attached file. Leave blank for a template. |
| Attachment | Exact filename including extension, such as `poster.png`. Add that file in the app. Paths and URLs cannot select files on your computer. |
| Template | Name of an approved Meta template for an outbound conversation. |
| Language | Required for a template. Use the approved locale, such as `en_US`. |
| Parameters | Optional positional body text values separated by a vertical bar in template order. |

For a shared message or file, expand **Defaults for blank cells**. A row with both text and a file sends one captioned message. Use separate rows for multiple messages or attachments to the same person. Extra columns can supply placeholders such as `{{order number}}`. The preview shows the actual text, or the template name, language and parameters for you to compare with WhatsApp Manager.

The app skips hidden rows and duplicate messages to the same number within a batch. A bad phone number, missing attachment or unresolved placeholder blocks the preview. Fix the sheet, save and select it again. Review all intended recipients, even when using filters.

| Local limits | Supported input |
| --- | --- |
| Workbook | Plain, unencrypted .xlsx, up to 5 MB and 500 data rows. Paste values in place of formulas. |
| Images | PNG or JPEG, up to 5 MB each |
| Documents | PDF, UTF-8 TXT, DOCX, XLSX or PPTX |
| Attachments | Up to 50 selected files and 25 MB combined |
| Text | 4,096 characters for a message, 1,024 for a caption |

## Use Live mode

Set up a business sender in [Meta for Developers](https://developers.facebook.com/documentation/business-messaging/whatsapp/overview). Have the **Phone Number ID** and a valid access token with `whatsapp_business_messaging` permission for that sender. Enter them only in the local live confirmation screen. Never put tokens in Excel, a chat or Git.

For a first live check, use a single consenting test recipient configured in Meta. If the pre-approved `hello_world` template is available on your test account, use the following layout and replace the phone placeholder with that recipient’s full number.

| Phone | Opt in | Template | Language |
| --- | --- | --- | --- |
| YOUR_TEST_NUMBER | Yes | hello_world | en_US |

1. Select **Live mode**, choose the workbook and add any referenced files. The fictional example numbers are blocked in live mode.
2. Check the preview, including template values and attachments. Click **Review & verify** and enter the sender credentials. Verify consent and the reply window where applicable. Type the code shown and click **Send live**. Live sends may incur charges.
3. Keep the computer awake and the terminal open. Closing a tab does not stop the queue. Use **Stop batch** to cancel outstanding items. A request already in progress can still succeed.
4. **Accepted** means Meta returned a message ID. Check delivery through your Meta integration or webhook. A request error halts the batch with no automatic retries. Check the report and Meta before resubmitting any uncertain rows.

Only send to people who opted in. Honor opt-outs across all future workbooks. Use free-form messages only within 24 hours of a recipient’s most recent message to your business. The operator confirms this window. The app does not read your chat history. Outside that window, use an approved template. Templates support positional text body values and an optional matching image or PDF header. Provide a way to reach a human for automated replies.

The queue starts message requests at least **10 seconds apart** across batches in the same process. Uploads, delays and API responses can extend that interval. Pacing cannot guarantee protection from account restrictions. Follow the [WhatsApp Business Messaging Policy](https://business.whatsapp.com/policy).

## Privacy and operation

The server binds only to the local loopback address. Do not expose it through a tunnel or deploy it as a public web app. The code confirms your intent to send. Meta authenticates the sender with the access token. A new preview replaces the prior one. Previews expire after 15 minutes, and submitting the correct code consumes the preview once. Only one batch runs at a time.

The app reads uploaded data in memory. In live mode it forwards the relevant message data and selected attachments to Meta after verification. It does not save the token or workbook to disk. Attachments are released after the run and the server clears results after one hour or on replacement. Close the tab and stop the server when finished. Downloaded reports remain on your computer. Keep private workbooks, media and reports outside the public repository.

The default Graph API version is `v27.0`. Set `WHATSAPP_GRAPH_VERSION` before starting to select another supported version. See Meta’s [message reference](https://developers.facebook.com/docs/whatsapp/cloud-api/reference/messages) and [media reference](https://developers.facebook.com/docs/whatsapp/cloud-api/reference/media).

## Run automated tests

```sh
python3 -m unittest discover -s tests -v
```

These tests use local fixtures and mocked API calls. They verify the workbook, opt-outs, confirmation, cancellation, pacing, message formats, media handling and failures without credentials or live traffic.
