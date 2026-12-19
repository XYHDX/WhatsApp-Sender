# WhatsApp Sender · مرسل واتساب

[Open WhatsApp Sender](https://whatsapp-sender-eight-sand.vercel.app/) to try the app in English or Arabic. Everything runs through the site. All you need is a browser and, for live sending, a phone with WhatsApp. You can try the simulation without an account.

[English Excel example](examples/contacts.xlsx) · [نموذج إكسل بالعربية](examples/contacts-ar.xlsx)

![Arabic preview of a simulated three-person batch](docs/preview.png)

## البدء باللغة العربية

1. افتح [التطبيق](https://whatsapp-sender-eight-sand.vercel.app/) واختر **العربية**. يمكنك تجربة **إرسال من إكسل** ثم **محاكاة** دون تسجيل الدخول. لن ترسل المحاكاة أي رسالة.
2. اختر **تسجيل الدخول** ثم **إنشاء حساب جديد**. احفظ اسم المستخدم وكلمة المرور في مكان آمن. لا يتوفر استرداد كلمة المرور عبر البريد الإلكتروني.
3. اختر **إلى نفسي** ثم **ربط واتساب**. افتح واتساب على هاتفك واختر **الأجهزة المرتبطة** ثم **ربط جهاز**. امسح الرمز الذي طلبته بنفسك. يتيح الربط للخدمة الوصول إلى محادثاتك من متصفح مؤقت على الخادم.
4. راجع رقمك والرسالة والمرفق. حدّد خانة التأكيد وأدخل الأرقام الستة الظاهرة في التطبيق ثم اختر **إرسال إلى نفسي**. لا تشارك رمز دخول واتساب مع أحد.
5. استخدم ورقة إكسل واحدة ظاهرة بعمودين فقط، **الاسم** و**رقم الهاتف**. اكتب الأرقام كنص مع رمز البلد أو استخدم رقم جوال سورياً يبدأ بـ 09. يعرض التطبيق أول صف صالح لكل رقم ويبيّن أرقام الصفوف المستبعدة. اكتب رسالتك في التطبيق وأدرج `{{الاسم}}` لتخصيصها. يمكنك اختيار صورة أو ملف لكل مستلم.
6. أرسل فقط لمن وافق على تلقي الرسائل. ينتظر التطبيق 10 ثوانٍ على الأقل بعد كل محاولة إرسال لجميع المستخدمين. لا يضمن هذا التأخير تجنّب حظر الحساب. راقب الوقت المتبقي للجلسة وافصل الجهاز بعد الانتهاء. تحتاج الجلسة الجديدة إلى مسح رمز جديد.

## Try a message to yourself

1. Choose **Sign in → Create an account**. Pick a username with 3–40 characters and a unique password with 12–128 characters. Keep them safe. There is no email recovery.
2. Select **To myself**. Enter a message and optionally attach a file or image. Click **Link WhatsApp**. The first sign-in can take a couple of minutes while the hosted browser starts.
3. On your phone, open WhatsApp and select **Linked devices → Link a device**. Scan only a QR code you requested yourself. This gives the hosted browser access to your WhatsApp chats while linked. Never share your QR code or a WhatsApp login code.
4. Choose **Review message**, check the linked number and content, tick the box and type the six digits displayed in the app. This confirms the current preview. Choose **Send to myself** when ready. The app gets the destination from the linked phone.
5. Check your chat. Click your number and choose **Disconnect this device**. Check Linked devices on your phone and remove any unwanted session. Select your username to sign out or delete your Sender account.

This [unofficial WhatsApp Web integration](https://wwebjs.dev/guide/) may stop working if WhatsApp changes its web client. WhatsApp can restrict automated messaging regardless of timing. Follow the [WhatsApp Messaging Guidelines](https://www.whatsapp.com/legal/messaging-guidelines). Only contact people who agreed to receive the message and remove anyone who opted out.

## Excel batches

Choose **Excel batch → Simulation**. Review and confirm to simulate three fictional contacts, including a [poster](examples/poster.png) and a [schedule](examples/schedule.txt). The example takes about 20 seconds. Simulations stay in the tab and stop if you reload it. Live mode blocks the example phone numbers.

Use a single visible `.xlsx` worksheet with exactly two column headers in either order. The English and Arabic examples work in both interface languages.

| English | العربية | Values |
| --- | --- | --- |
| Name | الاسم | Required name, up to 160 characters. |
| Phone | رقم الهاتف | Store as text with country code. Use +, 00 or country-code digits. Syrian 09 mobile numbers are also accepted. |

- Use plain values. Additional data columns, additional sheets, formulas and error cells are rejected. Limit each workbook to 500 contacts and 5 MB. Formatting phone cells as text preserves leading zeroes and the + sign.
- The app checks numbering rules, converts Arabic and Persian digits, removes common separators and normalizes phone numbers to international format. The first valid, visible row for each number wins regardless of the name or file. Rejected rows are identified by row number. The server repeats the checks before confirmation.
- Write the message in the app. Insert `{{name}}` or `{{الاسم}}` to personalize it. You can attach one file to each message, set a default for everyone and override it per recipient. Adding one file selects it for everyone. Review the selections before sending.
- Use JPEG, PNG, PDF, TXT, DOCX, XLSX or PPTX. The limits are 50 selected files totaling 25 MB, 5 MB per image, 4,096 characters for text or 1,024 for captions.
- Choose **Live** after checking the simulation. Review the final recipients, confirm their permission, and enter the six digits in English or Arabic. The server looks up each number on WhatsApp immediately before sending. It skips missing numbers and a second number that resolves to the same chat. Phone validation cannot establish the owner or consent.

## Sessions, timing and safety

- Each person signs into their own Sender account from their own browser profile. Tabs in one browser profile share the same app login. Each tab gets its own QR, temporary WhatsApp browser, attachments and batch. The service accepts up to eight simultaneous WhatsApp sessions, subject to available memory. Only one batch can run for any one linked number.
- Live sends, including self-tests, share a single queue. The queue waits **at least 10 seconds after each attempt finishes**, even after an error. New workers also wait 10 seconds before their first send. Simulations use a separate local timer. Duplicate filtering applies within a batch. A separately confirmed batch can contact the same recipient again.
- The app shows the remaining time on the shared worker. A worker runs for up to **44 minutes**. An existing worker can have less time left when you join. The app checks the time needed by your batch and other queued messages at review and confirmation. Slow connections and service interruptions can still cut a batch short. Use smaller batches, save your report and link again when needed.
- **Stop batch** cancels pending messages. An in-flight message may complete. Closing a tab does not stop a live batch. Failures halt that batch without automatic retries. Check WhatsApp before resending. **Save report** downloads a private JSON file with skipped row numbers, statuses, times, recipient numbers and message IDs. A message ID confirms submission. Check WhatsApp for delivery.

## Storage and privacy

The workbook is parsed in the browser. Simulations stay there. For a live **review**, the app sends contact rows, message content and selected files to the hosted service. It rechecks eligibility before confirmation. Files, previews, QR codes and batch reports use temporary storage. WhatsApp Web runs in a temporary Chrome profile. Only link your phone if you trust the service operator.

The app stores usernames, salted scrypt password hashes and expiring session digests in SQLite on a dedicated [Vercel Drive](https://vercel.com/docs/sandbox/concepts/drives) named `whatsapp-sender-accounts`. The drive also holds the pinned dependency cache. Account login expires after 12 hours. A new worker needs another QR scan. **Delete account** requires the password and confirmation, removes the Sender account and revokes its logins. Your WhatsApp account and messages already sent are unaffected.

## Deployment and development

- The personal production deployment serves `dist` and the same-origin function `api/sender.js`. Set the exact trusted production origin there if moving the app. The function uses the Vercel project's own identity to open the drive and start a [Vercel Sandbox](https://vercel.com/docs/sandbox/pricing) in `iad1`. A single writable mount keeps the queue shared across function instances. Monitor Vercel usage and quotas.
- The worker uses Node.js 24 and installs its pinned dependencies on first startup. The build packages only the required worker sources outside the public directory. Keep real contact sheets, reports, passwords, QR codes and session data out of Git.
- Arabic text uses [Qomra Arabic](https://iwantype.com/product/qomra/) where available and bundled Noto Sans Arabic elsewhere. Latin text and phone numbers use DM Sans.
- For development, use Node.js 24 and run the following from the repository root. Tests use simulated senders and include a real 10-second timing check.

```sh
npm ci --ignore-scripts
npm --prefix companion ci --omit=optional --ignore-scripts
npm test
```

The optional `npm start` development server uses local Chrome and accepts only its loopback origin. Keep it private. The production app works independently of it.
