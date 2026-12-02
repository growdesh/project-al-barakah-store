# আল-বারাকাহ স্টোর (Al-Barakah Store)

বাংলায় পরিচালিত **নগদ ও বাকি (Cash-Only) পাইকারি ব্যবসা ব্যবস্থাপনা সফটওয়্যার**।

## শুরু করার নিয়ম (Node.js 22+)

```bash
npm install
npm run dev
```

- ডেভেলপমেন্ট মোডে API সার্ভার চলে `http://127.0.0.1:3301` পোর্টে এবং ওয়েব ইন্টারফেস চলে `http://localhost:3300` পোর্টে।
- প্রোডাকশন বিল্ড ও চালানো:

```bash
npm run build
npm start
```

- টাইপচেক ও ভেরিফিকেশন:

```bash
npm run typecheck
npm run verify
```

## ডিফল্ট লগইন তথ্য

- **অ্যাডমিন (Admin):** মোবাইল `01568304988`, পাসওয়ার্ড `01568304988`
- **স্টাফ (Staff):** অ্যাডমিন `/staff` পেজ থেকে নতুন স্টাফ অ্যাকাউন্ট তৈরি করতে পারবেন।

## ডেটা সংরক্ষণ

সকল তথ্য **Firebase Authentication (Email/Password)** এবং **Cloud Firestore** (Online-Only মোড)-এ সংরক্ষিত হয়।
