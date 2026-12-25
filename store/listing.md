# Trading Pro-File on Google Play: store listing and Play Console answers

Package name: `studio.cedarlabs.tradingprofile` (cannot be changed after the first upload).
Replace `SITE` below with the site address (the Cloudflare Workers address of this repository).

## Store listing

**App name:** Trading Pro-File
**Category:** Business
**Contact email:** gm@technotouch.info
**Privacy policy:** https://SITE/privacy.html

### Arabic (ar)
**Short description (max 80):** إدارة شحنات المعادن والفواتير الضريبية والمدفوعات لشركات التجارة في الخليج

**Full description:**
Trading Pro-File تطبيق لشركات تجارة المعادن في الإمارات ودول الخليج: تسجّل كل شحنة من الشراء إلى البيع، وتصدر الفواتير الضريبية وعروض الأسعار وإذونات التسليم، وتتابع ما لك وما عليك.

• الشحنات البرية والبحرية والجوية: الأصناف والأوزان وأسعار الشراء والبيع والمصاريف والربح لكل شحنة.
• فواتير ضريبية حسب قواعد دول الخليج، وإشعارات دائنة، وعروض أسعار، وإذونات تسليم واستلام بشعار شركتك وختمها.
• العملاء والموردون والمدفوعات والأرصدة المستحقة، وكشوف حساب ترسلها على واتساب.
• تقارير شهرية ومساعد ذكي يجيب عن أسئلتك من بياناتك.
• حسابات للموظفين بصلاحيات مختلفة (محاسب، مبيعات) وسجل نشاط.
• بياناتك محفوظة في حسابك وتفتحها من أي هاتف.

الاشتراك: شهري أو سنوي عبر Google Play، مع تجربة مجانية 7 أيام لأول مرة. يتجدد الاشتراك تلقائياً حتى تلغيه من Google Play ← الاشتراكات.

### English (en-US)
**Short description (max 80):** Metal shipments, tax invoices and payments for GCC trading companies

**Full description:**
Trading Pro-File is built for metal trading companies in the UAE and the Gulf: record every shipment from purchase to sale, issue tax invoices, quotations and delivery notes, and keep track of what you are owed and what you owe.

• Land, sea and air shipments: items, weights, buy and sell prices, costs and profit per shipment.
• GCC tax invoices, credit notes, quotations, delivery and goods-received notes with your logo and stamp.
• Customers, suppliers, payments and balances due, with statements you can send on WhatsApp.
• Monthly reports and an AI assistant that answers questions from your own data.
• Employee accounts with different roles (accountant, sales) and an activity log.
• Your data is saved in your account and opens on any phone.

Subscription: monthly or yearly through Google Play, with a 7-day free trial the first time. It renews automatically until you cancel in Google Play → Subscriptions.

### Graphics
- App icon 512 × 512: `icon-512.png`
- Feature graphic 1024 × 500: to make
- Phone screenshots (at least 2, 9:16): to take from the app on a phone

## App content answers

- **Privacy policy:** https://SITE/privacy.html
- **Ads:** No, the app has no ads.
- **App access:** All functionality is behind a sign-in. Give the reviewers a test account (email + password) whose company has an active subscription (see "Free access" below), and write: "Sign in with email and password."
- **Content rating:** category "Utility, Productivity, Communication or Other"; no violence, sex, drugs, gambling, or user-to-user public communication (employee accounts only see their own company's data). Expected rating: Everyone / 3+.
- **Target audience:** 18 and over. Not designed for children.
- **News app:** No. **Government app:** No. **Health:** none.
- **Financial features:** "My app doesn't provide any financial features" (it records invoices and payments; it does not move money, lend, trade securities or crypto).
- **Account deletion:** in the app (Settings → Cloud account → Delete account and all data) and on the web: https://SITE/delete-account.html

### Data safety
- Collected, required, for **Account management** and **App functionality**: Email address; Name (employee names entered by the owner).
- Collected, for **App functionality**: Purchase history (subscription status from Google Play); Other financial info (invoices, payments and balances the user enters); Photos (invoice and shipment photos the user adds); Files and docs; Other user-generated content (shipments, customers, quotations, AI reports); Other actions (in-app activity log for the owner).
- Shared with third parties: **No** (Google Firebase, Google Play and Cloudflare process data as service providers; a user's own Anthropic key sends their request at the user's choice).
- Encrypted in transit: **Yes**. Users can request deletion: **Yes**, https://SITE/delete-account.html
- No location, contacts, device IDs or advertising data.

## Subscriptions (Monetize with Play → Products → Subscriptions)

The app asks Google Play for exactly these product IDs. Digital Goods API in a TWA uses each subscription's **backwards compatible** base plan and offer, so each plan is its own subscription.

| Product ID | Base plan | Billing | Price (UAE) | Offer |
|---|---|---|---|---|
| `pro_monthly` | `monthly` (auto-renewing, mark **backwards compatible**) | every month | AED 10 | `trial7`: free trial 7 days, "New customer acquisition → Never had any subscription", mark **backwards compatible** |
| `pro_yearly` | `yearly` (auto-renewing, mark **backwards compatible**) | every year | AED 100 | `trial7`: same as above |

Keep "trial" in the offer ID: the server uses it to show "free trial" in the app.

## SMS (off for now)

Sign-in and password reset by SMS are hidden in the app. To turn them on later: upgrade Firebase to Blaze, enable the Phone provider, then add the Cloudflare variable `PHONE_AUTH` = `1`. When you do, update Data safety: Phone number (optional) for Account management and Fraud prevention.

## Free access (owner, reviewers, friends)

In the Firebase console → Firestore, create the document `users/<uid>/billing/status` with fields `active` (boolean, true) and `source` (string, comp). The app treats it as an active subscription with no end date. Delete it to remove the access.
