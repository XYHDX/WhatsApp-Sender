# WhatsApp Sender · مرسل واتساب

[Open WhatsApp Sender](https://whatsapp-sender-eight-sand.vercel.app/) and choose **العربية** or **English**. You can check contacts, preview messages, and simulate a batch in the browser. Start the desktop helper on your own computer to link WhatsApp Web with a QR code. No Meta access token is required.

[English Excel example](examples/contacts.xlsx) · [نموذج إكسل بالعربية](examples/contacts-ar.xlsx)

![Arabic contact preview with three fictional recipients](docs/preview.png)

Arabic text uses [Qomra Arabic](https://iwantype.com/product/qomra/) when installed on the device. Other devices use the bundled Noto Sans Arabic. English and phone numbers use DM Sans.

## البدء باللغة العربية

تستخدم الواجهة العربية خط «قمرة» عند تثبيته على الجهاز، وإلا تستخدم خط Noto Sans Arabic.

1. افتح [التطبيق](https://whatsapp-sender-eight-sand.vercel.app/) واضغط على **العربية**. لتجربة آمنة اختر **إرسال من إكسل** ثم **محاكاة**. راجع المثال وأدخل رمز التأكيد الظاهر في التطبيق. لن ترسل المحاكاة أي رسالة.
2. استخدم ملف إكسل بورقة واحدة ظاهرة وعمودين فقط، **الاسم** و**رقم الهاتف**. اختر تنسيق النص للأرقام وأدخل رمز البلد. يدعم التطبيق أرقام الجوال السورية التي تبدأ بـ 09 والأرقام العربية والغربية. يتحقق من الأرقام ويحتفظ بأول صف صالح لكل رقم ويعرض أرقام الصفوف المستبعدة.
3. اكتب الرسالة في التطبيق. أدرج `{{الاسم}}` لتخصيصها. أضف صورة أو ملفاً واختر المرفق للجميع أو لكل مستلم على حدة.
4. للإرسال الفعلي على ماك، شغّل **Start.command** واترك نافذة الطرفية مفتوحة. اختر **ربط واتساب** وامسح الرمز من **الأجهزة المرتبطة ← ربط جهاز** على هاتفك. جرّب **إلى نفسي** أولاً. تحقق من الرقم والرسالة قبل التأكيد.
5. يستخدم كل شخص علامة تبويب مستقلة ورمزه الخاص. ينتظر البرنامج المحلي 10 ثوانٍ على الأقل بعد كل محاولة إرسال لجميع المستخدمين على الجهاز. لا يضمن هذا التأخير تجنّب حظر الحساب. أرسل فقط لمن وافق على تلقي رسائلك. افصل الجهاز بعد الانتهاء.

## Test with your own phone

1. On macOS, double-click **Start.command** in the project folder and keep Terminal open. The first launch installs dependencies. Use [Node.js 22.12 or later](https://nodejs.org/) and [Google Chrome](https://www.google.com/chrome/). After an update, restart the helper and refresh the page.
2. Use [the local app](http://127.0.0.1:8765/) or the [Vercel site](https://whatsapp-sender-eight-sand.vercel.app/) on the same computer. If the browser asks about local network access, allowing it lets the Vercel page reach the helper.
3. Choose **To myself**, type a message and optionally attach a photo or file. Choose **Link WhatsApp**. On your phone open WhatsApp, then **Linked devices → Link a device**. Scan the QR displayed on your own computer. Never share a QR or WhatsApp login code.
4. Choose **Review message**, check the number and content, tick the box and type the six digits displayed in the app. Choose **Send to myself**. The helper gets the destination from the linked account. The six digits confirm this preview only.
5. Check your WhatsApp chat. When you finish, click your number and **Disconnect this device**. Check Linked devices on your phone and remove any session you no longer need. Close the helper with Ctrl+C when everyone has finished.

This [unofficial WhatsApp Web integration](https://wwebjs.dev/guide/) may stop working if WhatsApp changes its web client. WhatsApp can restrict automated messaging regardless of timing. Follow the [WhatsApp Messaging Guidelines](https://www.whatsapp.com/legal/messaging-guidelines). Only contact people who agreed to receive the message and remove anyone who opted out.

## Excel batches

Choose **Excel batch → Simulation**. Review and confirm to simulate three fictional contacts, including a [poster](examples/poster.png) and a [schedule](examples/schedule.txt). The example takes about 20 seconds. Simulations stay in the tab and stop if you reload it. Live mode blocks the example phone numbers.

Use a single visible `.xlsx` worksheet with exactly two column headers in either order. The English and Arabic examples work in both interface languages.

| English | العربية | Values |
| --- | --- | --- |
| Name | الاسم | Required name, up to 160 characters. |
| Phone | رقم الهاتف | Store as text with country code. Use +, 00 or country-code digits. Syrian 09 mobile numbers are also accepted. |

- Use plain values. Additional data columns, additional sheets, formulas and error cells are rejected. Limit each workbook to 500 contacts and 5 MB. Formatting phone cells as text preserves leading zeroes and the + sign.
- The app checks numbering rules, converts Arabic and Persian digits, removes common separators and normalizes phone numbers to international format. The first valid, visible row for each number wins regardless of the name or file. Rejected rows are identified by row number. The helper repeats the checks before confirmation.
- Write the message in the app. Insert `{{name}}` or `{{الاسم}}` to personalize it. You can attach one file to each message, set a default for everyone and override it per recipient. Adding one file selects it for everyone. Review the selections before sending.
- Use JPEG, PNG, PDF, TXT, DOCX, XLSX or PPTX. The limits are 50 selected files totaling 25 MB, 5 MB per image, 4,096 characters for text or 1,024 for captions.
- Choose **Live** after checking the simulation. Review the final recipients, confirm their permission, and enter the six digits in English or Arabic. The helper looks up each number on WhatsApp immediately before sending. It skips missing numbers and a second number that resolves to the same chat. Phone validation cannot establish the owner or consent.

## Multiple users and sending limits

Each user opens a separate tab and links their own phone. A helper supports up to eight sessions, each with its own temporary Chrome profile, QR code, preview, files and report. One linked number can have one active batch at a time. Each profile consumes local memory. Use separate computer accounts for people who should not have access to each other's open browser tabs.

The helper serializes live attempts from **all** its users, including self-tests. It waits at least **10 seconds after an attempt finishes**, including failures, before starting the next one. It also waits through the first 10 seconds after startup. Separate computers have independent limits. Deduplication applies per batch. Confirming a new batch can contact the same person again.

**Stop batch** cancels pending messages. An in-flight message may complete. Closing the tab does not stop a live batch. Failures halt the affected batch without automatic retries. Check WhatsApp before resending. **Save report** downloads a private JSON file with skipped row numbers, statuses, times, recipient numbers and message IDs. Sent means the web client returned a message ID. Check the chat for delivery.

## Run from a terminal

From the project root on macOS, Windows or Linux, use Node.js 22.12 or later.

```sh
npm ci --ignore-scripts
npm --prefix companion ci --omit=optional --ignore-scripts
npm test
npm start
```

Open [the local app](http://127.0.0.1:8765/). If Chrome is installed elsewhere, set `CHROME_PATH` to its executable. The test suite uses mock senders and includes a real 10-second timing check.

## Deployment and privacy

Vercel runs `npm run build` and serves only `dist`. The browser reads the workbook locally. The helper listens on loopback and keeps sessions and queues in memory. It accepts only the local app and the production origin in `companion/server.js`. Each session is bound to the browser origin and a random tab key. Unattended, idle links expire after approximately 15 minutes and unpaired links after 3 minutes. Running batches stay active. Restarting the helper requires a new QR scan.

The site does not post contacts, messages, attachments or QR codes to Vercel. Sending shares the intended content with WhatsApp. Keep real workbooks and reports outside the repository. Never publish credentials or expose port 8765 over a public tunnel. For your own deployment, set the exact trusted HTTPS origin in the helper.
