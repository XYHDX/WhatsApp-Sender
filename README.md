# WhatsApp Sender

[Open the app](https://whatsapp-sender-eight-sand.vercel.app/) to preview an Excel sheet or run a simulation. To send messages, start the helper on your own computer and link WhatsApp Web with a QR code. No Meta developer account, access token or Phone Number ID is needed.

![The message composer with a preview of a test message](docs/preview.png)

## Send a test to yourself

1. On a Mac, open the project folder and double-click **Start.command**. The first launch installs dependencies. Keep Terminal open. You need [Node.js 22.12 or newer](https://nodejs.org/) and [Google Chrome](https://www.google.com/chrome/).
2. Use the local page that opens or the [Vercel site](https://whatsapp-sender-eight-sand.vercel.app/) on the same computer. Use a single tab. If Chrome asks about local network access, this lets the site connect to the helper at [127.0.0.1:8765](http://127.0.0.1:8765/). You can instead use that local page directly.
3. Choose **To myself**, type your message and optionally select a photo or document. Click **Link WhatsApp**.
4. On your phone, open WhatsApp, then **Linked devices → Link a device**. Scan the QR displayed by your own helper. Check the connected number before continuing.
5. Click **Review message**. Verify the recipient, content and attachment. Check the box and type the six digits shown in the confirmation dialog. Click **Send to myself**. The destination always comes from the linked account.
6. Check your own WhatsApp chat for the result. When done, click your linked number and **Disconnect this device**. Close the helper with Ctrl+C. Check Linked devices on your phone and remove any session you no longer need.

**Only scan a code you requested on your own machine.** Linking grants the helper access as a WhatsApp Web device. Never share the QR or enter WhatsApp login codes here. The confirmation digits only approve the displayed batch.

This is an [unofficial WhatsApp Web integration](https://wwebjs.dev/guide/). WhatsApp can restrict automated use or change the web client. Follow the [WhatsApp Messaging Guidelines](https://www.whatsapp.com/legal/messaging-guidelines), respect opt-outs and avoid unsolicited messages. Timing alone cannot protect an account.

## Excel batches

Select **Excel batch → Simulation**. The [sample workbook](examples/contacts.xlsx), [poster](examples/poster.png) and [schedule](examples/schedule.txt) load together. Review and confirm to simulate three messages over about 20 seconds. The fourth row is skipped. Simulations run in the tab and stop if you reload it.

Save your own copy outside the repository. Replace the examples, upload the workbook and add the matching files. Choose **Live** only when you have checked the preview. Fictional example numbers are blocked in Live mode.

| Column | Use |
| --- | --- |
| Phone | Required. Format as text and include the country code. |
| Opt in | Required. Enter Yes only for consenting contacts. A No anywhere in the workbook excludes that number. Other values skip the row. |
| Name | Optional. Use `{{name}}` in the message. Extra columns work as placeholders too. |
| Message | Text or a file caption. You can set a default for blank cells in the app. |
| Attachment | Exact filename including extension. Add the file in the app. One attachment per row. |

The first worksheet must be visible. Use plain values with a single header row. The app skips hidden rows and exact duplicates. Limits are 500 data rows, 5 MB for the workbook, 50 attachments totaling 25 MB and 5 MB per image. Supported formats are PNG, JPEG, PDF, TXT, DOCX, XLSX and PPTX. A message can contain 4,096 characters and a caption can contain 1,024.

Live send attempts are spaced at least ten seconds apart in a running helper. Closing a tab does not cancel a live batch. **Stop batch** cancels pending messages. In-flight requests may still complete. Errors halt the queue with no automatic retry. Check WhatsApp before resubmitting any rows. **Save report** downloads a private JSON file with recipient numbers, statuses, times and any message IDs. Sent means the web client returned a message ID. Check the chat for delivery.

## Running from a terminal

From the project root on macOS, Windows or Linux, run the following commands with Node.js 22.12 or later.

```sh
npm ci --ignore-scripts
npm --prefix companion ci --omit=optional --ignore-scripts
npm test
npm start
```

Open [the local app](http://127.0.0.1:8765/). If Chrome is installed in a different location, set `CHROME_PATH` to its executable. The helper uses the installed Chrome with a separate temporary profile. It does not reuse your regular browser’s WhatsApp login. The helper has no saved login database. You may need to scan again after restarting it.

## Deployment and privacy

Vercel runs `npm run build` and serves only `dist`. The site reads XLSX files locally in the browser. The helper runs on your computer, keeps the browser session and queue in memory, and listens on the loopback interface. The QR, contacts, files and messages are never posted to a Vercel function. Sending shares the intended content with WhatsApp. No credentials belong in GitHub or Vercel environment variables.

The helper allows the local site and the single production origin in `companion/server.js`. It binds the session to the initiating origin and a random tab key. For your own deployment, change the production origin to your exact trusted HTTPS URL. Never use wildcard origins or expose port 8765 over a public tunnel. If another tab owns the link, return to that tab and disconnect, or restart the helper.

The browser automation code is confined to `companion/`. Its lockfile pins the browser library separately. Optional remote-session archive packages and package install scripts are disabled. To run just the static build, install the root dependencies and use `npm run build`.
